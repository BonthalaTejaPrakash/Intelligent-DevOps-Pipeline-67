import base64
import hashlib
import hmac
import json
import os
from urllib.parse import urlparse

import httpx
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.config import get_settings
from app.main import create_app
from app.services.providers import (
    ALL_CONNECTORS,
    discover_repositories,
    fetch_provider_runs,
    is_provider_configured,
    validate_guided_connection,
)


@pytest.fixture(autouse=True)
def _env(monkeypatch):
    monkeypatch.setenv("CONNECTOR_ENCRYPTION_KEY", base64.b64encode(os.urandom(32)).decode("ascii"))
    monkeypatch.setenv("GITHUB_CLIENT_ID", "gh-client")
    monkeypatch.setenv("GITHUB_CLIENT_SECRET", "gh-secret")
    monkeypatch.setenv("GITHUB_WEBHOOK_SECRET", "wh-secret-123")
    monkeypatch.setenv("AZURE_CLIENT_ID", "az-client")
    monkeypatch.setenv("AZURE_CLIENT_SECRET", "az-secret")
    monkeypatch.setenv("AZURE_ORGANIZATION", "my-org")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


def test_connector_catalog_covers_all_10_platforms():
    ids = {c["id"] for c in ALL_CONNECTORS}
    assert {
        "github", "github_actions", "jenkins", "azure", "gitlab",
        "circleci", "bitbucket", "redis", "docker", "kubernetes",
    }.issubset(ids)
    assert is_provider_configured("github") is True
    assert is_provider_configured("github_actions") is True
    assert is_provider_configured("azure") is True


@pytest.mark.asyncio
async def test_guided_url_credential_rejection():
    with pytest.raises(HTTPException) as exc:
        await validate_guided_connection("jenkins", {"url": "https://user:pass@jenkins.example.com", "username": "u", "token": "t"})
    assert exc.value.status_code == 400

    with pytest.raises(HTTPException) as exc2:
        await validate_guided_connection("docker", {"url": "http://insecure.registry.local", "token": "t"})
    assert exc2.value.status_code == 400


@pytest.mark.asyncio
async def test_provider_discover_and_fetch_runs_with_mock_transport(monkeypatch):
    class MockClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def request(self, method, url, headers=None, json=None):
            u = urlparse(url)
            if u.path == "/user/repos":
                return httpx.Response(
                    200,
                    json=[{"id": 101, "full_name": "acme/core-api", "description": "API", "default_branch": "main", "html_url": "https://github.com/acme/core-api"}],
                    request=httpx.Request(method, url),
                )
            if u.path == "/repos/acme/core-api/actions/runs":
                return httpx.Response(
                    200,
                    json={
                        "workflow_runs": [{
                            "id": 9991,
                            "workflow_id": 555,
                            "run_number": 42,
                            "name": "CI",
                            "head_branch": "main",
                            "head_sha": "deadbeef1234",
                            "display_title": "fix: handle timeout",
                            "conclusion": "failure",
                            "run_started_at": "2026-11-08T10:00:00Z",
                            "updated_at": "2026-11-08T10:03:20Z",
                            "actor": {"login": "alice"},
                            "event": "push",
                            "html_url": "https://github.com/acme/core-api/actions/runs/9991",
                        }]
                    },
                    request=httpx.Request(method, url),
                )
            return httpx.Response(404, json={}, request=httpx.Request(method, url))

    monkeypatch.setattr(httpx, "AsyncClient", MockClient)
    repos = await discover_repositories("github", {"access_token": "tok"}, page=1)
    assert len(repos) == 1
    assert repos[0]["name"] == "acme/core-api"

    runs, cursor = await fetch_provider_runs("github", "acme/core-api", {"access_token": "tok"}, page=1)
    assert cursor is None
    assert len(runs) == 1
    assert runs[0]["status"] == "failed"
    assert runs[0]["duration_s"] == 200.0
    assert runs[0]["commit_sha"] == "deadbeef1234"
    assert runs[0]["workflow_external_id"] == "555"
    assert runs[0]["commit_message"] == "fix: handle timeout"


def test_github_webhook_hmac_verification():
    app = create_app()
    app.router.lifespan_context = None  # type: ignore[assignment]
    client = TestClient(app)

    # Payload without repository id triggers no DB call after HMAC validation
    payload = json.dumps({"zen": "Keep it logically awesome."}).encode("utf-8")
    good_sig = "sha256=" + hmac.new(b"wh-secret-123", payload, hashlib.sha256).hexdigest()

    bad = client.post(
        "/api/github/webhook",
        content=payload,
        headers={"X-Hub-Signature-256": "sha256=" + "0" * 64, "X-GitHub-Delivery": "deliv-1"},
    )
    assert bad.status_code == 403

    ok = client.post(
        "/api/github/webhook",
        content=payload,
        headers={"X-Hub-Signature-256": good_sig, "X-GitHub-Delivery": "deliv-2"},
    )
    assert ok.status_code == 200
    assert ok.json() == {"ok": True}


def test_unauthenticated_connector_and_bulk_endpoints_require_auth():
    app = create_app()
    app.router.lifespan_context = None  # type: ignore[assignment]
    client = TestClient(app)

    # All protected endpoints fail closed (503 when DB down / 401 when unauthenticated)
    for path in ("/api/workflows", "/api/connectors", "/api/calendar"):
        resp = client.get(path)
        assert resp.status_code in (401, 503)


@pytest.mark.asyncio
async def test_github_pat_fallback_validation(monkeypatch):
    class MockClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def get(self, url, headers=None):
            return httpx.Response(
                200,
                json={"login": "teja-gh", "id": 7},
                headers={"X-OAuth-Scopes": "repo, workflow, read:user"},
                request=httpx.Request("GET", url),
            )

    monkeypatch.setattr(httpx, "AsyncClient", MockClient)
    label, secret = await validate_guided_connection("github", {"token": "ghp_testtoken123"})
    assert label == "teja-gh"
    assert secret["access_token"] == "ghp_testtoken123"
    assert "workflow" in secret["scopes"]
