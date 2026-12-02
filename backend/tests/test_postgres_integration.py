import base64
import os
from datetime import datetime, timezone

import httpx
import psycopg
import pytest

from app.config import get_settings
from app.db import close_pool, init_pool
from app.main import create_app


def _pg_available(dsn: str) -> bool:
    try:
        with psycopg.connect(dsn, connect_timeout=2) as conn:
            conn.execute("select 1")
        return True
    except Exception:
        return False


TEST_DSN = os.environ.get(
    "TEST_DATABASE_URL",
    "postgresql://postgres:postgres@127.0.0.1:5432/devops_intelligence",
)


@pytest.mark.asyncio
@pytest.mark.skipif(not _pg_available(TEST_DSN), reason="PostgreSQL test instance is not reachable at TEST_DATABASE_URL")
async def test_end_to_end_postgres_auth_rls_and_workflows(monkeypatch, tmp_path):
    monkeypatch.setenv("DATABASE_URL", TEST_DSN)
    monkeypatch.setenv("CONNECTOR_ENCRYPTION_KEY", base64.b64encode(os.urandom(32)).decode("ascii"))
    monkeypatch.setenv("OBJECT_STORAGE_DIR", str(tmp_path / "storage"))
    monkeypatch.setenv("AUTO_MIGRATE", "true")
    get_settings.cache_clear()

    app = create_app()
    await init_pool()
    email_a = f"owner-{int(datetime.now(timezone.utc).timestamp()*1000)}@example.com"
    email_b = f"other-{int(datetime.now(timezone.utc).timestamp()*1000)}@example.com"
    try:
        async with (
            httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://127.0.0.1:8000") as client_a,
            httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://127.0.0.1:8000") as client_b,
        ):
            r = await client_a.post("/api/auth/signup", json={"email": email_a, "password": "Password123!"})
            assert r.status_code == 200
            org_a = r.json()["organization_id"]

            r_b = await client_b.post("/api/auth/signup", json={"email": email_b, "password": "Password123!"})
            assert r_b.status_code == 200

            # Import telemetry runs into Org A for November 8
            imp = await client_a.post(
                "/api/import",
                json={
                    "name": "core-pipeline",
                    "rows": [
                        {
                            "id": "run-nov8-1",
                            "time": datetime(2026, 11, 8, 12, 0, tzinfo=timezone.utc).timestamp() * 1000,
                            "status": 1,
                            "duration": 95.0,
                            "seconds": [10.0, 40.0, 35.0, 10.0],
                            "tests": 2,
                            "errors": 0,
                        }
                    ],
                },
            )
            assert imp.status_code == 200
            project_id = imp.json()["project_id"]

            # Org B cannot see Org A's projects or runs (strict org isolation)
            assert (await client_b.get("/api/projects")).json() == []
            assert (await client_b.get("/api/runs")).json()["total"] == 0
            assert (await client_b.get("/api/projects", headers={"X-Organization-Id": org_a})).status_code == 403

            # Overview + Nov 8 drilldown in Org A
            ov = (await client_a.get("/api/overview?start=2026-11-01&end=2026-11-15")).json()
            assert ov["stats"]["total_runs"] >= 1
            assert ov["stats"]["failed_runs"] >= 1

            nov8_runs = (await client_a.get("/api/runs?day=2026-11-08")).json()
            assert nov8_runs["total"] >= 1
            run_id = nov8_runs["items"][0]["id"]
            assert (await client_a.get(f"/api/runs/{run_id}")).status_code == 200

            # Pin & mark project reviewed
            assert (await client_a.patch(f"/api/projects/{project_id}", json={"pinned": True, "priority": "Critical", "review": True})).status_code == 200

            # Save 3000 capacity selection profile
            assert (await client_a.post(
                "/api/selection-profiles",
                json={"profile_name": "prod-3000", "pipeline_ids": [], "capacity_limit": 3000, "max_concurrency": 3},
            )).status_code == 200

            # Schedule reminder & verify duplicate prevention
            rem_payload = {
                "project_id": project_id,
                "title": "December 20 Review",
                "preset": "custom",
                "remind_at": "2026-12-20T09:00:00Z",
                "channels": ["in_app"],
            }
            assert (await client_a.post("/api/reminders", json=rem_payload)).status_code == 200
            assert (await client_a.post("/api/reminders", json=rem_payload)).status_code == 409

            # Workflows list + bulk update + ordering + intelligence trends
            wfs = (await client_a.get("/api/workflows")).json()
            assert wfs["total"] >= 1
            wf_id = wfs["items"][0]["id"]
            assert (await client_a.post("/api/workflows/bulk", json={"ids": [wf_id], "priority": "High", "enabled": True})).status_code == 200
            assert (await client_a.post("/api/workflows/order", json={"ids": [wf_id]})).status_code == 200

            intel = (await client_a.get(f"/api/intelligence/analysis?project={project_id}")).json()
            assert "failure_trends" in intel
            assert intel["summary"]["total_all_runs"] >= 1

            cal = (await client_a.get("/api/calendar")).json()
            assert "scheduled_executions" in cal
            assert len(cal["reminders"]) >= 1

            # Prototype 0003 endpoints: manual project, dormant, workspace settings, custom models, teammates, chat, exports
            created_proj = await client_a.post(
                "/api/projects",
                json={
                    "name": "manual-edge-service",
                    "repository": "acme/manual-edge-service",
                    "description": "Created directly in Projects UI",
                    "priority": "High",
                    "status": "Active",
                    "pinned": True,
                },
            )
            assert created_proj.status_code == 200
            assert created_proj.json()["ok"] is True

            dorm = await client_a.get("/api/dormant?days=14")
            assert dorm.status_code == 200
            assert "items" in dorm.json()
            assert "never_run" in dorm.json()["summary"]

            ws_get = await client_a.get("/api/organizations/workspace-settings")
            assert ws_get.status_code == 200
            ws_patch = await client_a.patch(
                "/api/organizations/workspace-settings",
                json={
                    "custom_domain": "devops.example.com",
                    "dormant_days": 21,
                    "allow_email_login": True,
                    "allow_google_login": True,
                    "require_password": True,
                    "verify_domain": False,
                },
            )
            assert ws_patch.status_code == 200
            assert ws_patch.json()["dormant_days"] == 21
            assert ws_patch.json()["custom_domain"] == "devops.example.com"

            cm_create = await client_a.post(
                "/api/intelligence/models",
                json={"name": "Latency Guard v1", "model_type": "Regression", "description": "Holdout validator"},
            )
            assert cm_create.status_code == 200
            cm_id = cm_create.json()["id"]
            assert (await client_a.get("/api/intelligence/models")).status_code == 200
            assert (await client_a.post(f"/api/intelligence/models/{cm_id}/predict", json={"pipeline_name": "ci"})).status_code == 200
            assert (await client_a.get(f"/api/intelligence/models/{cm_id}/history")).status_code == 200
            assert (await client_a.post(f"/api/intelligence/models/{cm_id}/rollback", json={"version": "v1"})).status_code == 200
            assert (await client_a.post(f"/api/intelligence/models/{cm_id}/activate")).status_code == 200
            assert (await client_a.delete(f"/api/intelligence/models/{cm_id}")).status_code == 200

            tm = await client_a.post(
                "/api/teammates/ask",
                json={"teammate": "release_guard", "question": "Ready for deployment?"},
            )
            assert tm.status_code == 200
            assert "Release Guard" in tm.json()["answer"]

            ch_post = await client_a.post(
                "/api/chat",
                json={"thread_id": "default", "message": "How many runs failed?"},
            )
            assert ch_post.status_code == 200
            assert (await client_a.get("/api/chat/threads")).status_code == 200
            ch_list = await client_a.get("/api/chat?thread_id=default")
            assert ch_list.status_code == 200
            assert len(ch_list.json()) >= 2
            # Strict org isolation: Org B cannot read Org A's chat messages or models
            assert (await client_b.get("/api/chat?thread_id=default")).json() == []
            assert (await client_b.get("/api/intelligence/models")).json() == []
            assert (await client_a.delete("/api/chat?thread_id=default")).status_code == 200

            exp_json = await client_a.get("/api/reports/export?kind=execution&format=json")
            assert exp_json.status_code == 200
            assert exp_json.json()["kind"] == "execution"
            exp_csv = await client_a.get("/api/reports/export?kind=project_performance&format=csv")
            assert exp_csv.status_code == 200
            assert "text/csv" in exp_csv.headers["content-type"]
    finally:
        await close_pool()
        with psycopg.connect(TEST_DSN) as cleanup_conn:
            cleanup_conn.execute("delete from public.users where email in (%s, %s)", (email_a, email_b))
            cleanup_conn.commit()
        get_settings.cache_clear()
