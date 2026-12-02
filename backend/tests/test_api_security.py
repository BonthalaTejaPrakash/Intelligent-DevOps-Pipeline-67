from pathlib import Path

from fastapi.testclient import TestClient

from app.config import Settings, get_settings
from app.main import create_app


def _client_without_lifespan() -> TestClient:
    app = create_app()
    # Skip DB pool startup in stateless security middleware / public endpoint tests
    app.router.lifespan_context = None  # type: ignore[assignment]
    return TestClient(app)


def test_status_discloses_flags_only_no_secrets(monkeypatch):
    monkeypatch.setenv("GITHUB_CLIENT_ID", "gh-id-123")
    monkeypatch.setenv("GITHUB_CLIENT_SECRET", "super-secret-value-never-leak")
    get_settings.cache_clear()
    client = _client_without_lifespan()
    resp = client.get("/api/status")
    assert resp.status_code == 200
    body = resp.text
    assert "super-secret-value-never-leak" not in body
    data = resp.json()
    assert isinstance(data["authReady"], bool)
    assert "connectors" in data
    get_settings.cache_clear()


def test_login_returns_clean_503_when_db_unconnected():
    client = _client_without_lifespan()
    resp = client.post("/api/auth/login", json={"email": "a@b.com", "password": "password123"})
    assert resp.status_code == 503
    assert "PostgreSQL" in resp.json()["detail"]


def test_cross_origin_mutation_rejected():
    client = _client_without_lifespan()
    resp = client.post(
        "/api/auth/login",
        headers={"Origin": "https://evil.example.com"},
        json={"email": "a@b.com", "password": "password123"},
    )
    assert resp.status_code == 403


def test_render_external_url_is_used_when_origins_are_not_configured(monkeypatch):
    monkeypatch.delenv("APP_ORIGIN", raising=False)
    monkeypatch.delenv("API_ORIGIN", raising=False)
    monkeypatch.delenv("VERCEL_URL", raising=False)
    monkeypatch.delenv("VERCEL_ENV", raising=False)
    monkeypatch.delenv("VERCEL_PROJECT_PRODUCTION_URL", raising=False)
    monkeypatch.setenv("RENDER_EXTERNAL_URL", "https://devops.example.onrender.com")

    settings = Settings(_env_file=None)

    assert settings.app_origin == "https://devops.example.onrender.com"
    assert settings.api_origin == "https://devops.example.onrender.com"


def test_vercel_url_is_used_when_origins_are_not_configured(monkeypatch):
    monkeypatch.delenv("APP_ORIGIN", raising=False)
    monkeypatch.delenv("API_ORIGIN", raising=False)
    monkeypatch.delenv("RENDER_EXTERNAL_URL", raising=False)
    monkeypatch.delenv("VERCEL_ENV", raising=False)
    monkeypatch.delenv("VERCEL_PROJECT_PRODUCTION_URL", raising=False)
    monkeypatch.setenv("VERCEL_URL", "devops.example.vercel.app")

    settings = Settings(_env_file=None)

    assert settings.app_origin == "https://devops.example.vercel.app"
    assert settings.api_origin == "https://devops.example.vercel.app"


def test_vercel_production_origin_uses_project_domain(monkeypatch):
    monkeypatch.delenv("APP_ORIGIN", raising=False)
    monkeypatch.delenv("API_ORIGIN", raising=False)
    monkeypatch.delenv("RENDER_EXTERNAL_URL", raising=False)
    monkeypatch.setenv("VERCEL_ENV", "production")
    monkeypatch.setenv("VERCEL_URL", "deployment-hash.vercel.app")
    monkeypatch.setenv("VERCEL_PROJECT_PRODUCTION_URL", "devops.example.vercel.app")

    settings = Settings(_env_file=None)

    assert settings.app_origin == "https://devops.example.vercel.app"
    assert settings.api_origin == "https://devops.example.vercel.app"


def test_vercel_environment_uses_platform_environment(monkeypatch):
    monkeypatch.delenv("ENVIRONMENT", raising=False)
    monkeypatch.setenv("VERCEL", "1")
    monkeypatch.setenv("VERCEL_ENV", "preview")

    settings = Settings(_env_file=None)

    assert settings.environment == "preview"


def test_unsigned_webhooks_and_jobs_tick_rejected():
    client = _client_without_lifespan()
    assert client.post("/api/github/webhook", content=b"{}").status_code == 403
    assert client.post("/api/telegram/hook", json={}).status_code == 403
    assert client.post("/api/jobs/tick").status_code == 403


def test_frontend_bundle_contains_no_demo_generators_or_ai_watermarks():
    dist_dir = Path(__file__).resolve().parents[2] / "frontend" / "dist"
    if not dist_dir.exists():
        return
    files = list(dist_dir.glob("*.html")) + list((dist_dir / "assets").glob("*.js")) + list((dist_dir / "assets").glob("*.css"))
    combined = "\n".join(f.read_text(encoding="utf-8", errors="ignore") for f in files)
    assert "Made with AI" not in combined
    assert "Open sample pipeline" not in combined
    assert "#7c5cff" not in combined.lower()
    assert "#25186a" not in combined.lower()
    assert "#0b0b10" not in combined.lower()
    assert "#12121a" not in combined.lower()
    assert "rounded-full" not in combined
