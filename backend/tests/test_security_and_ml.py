import base64
import os
import time

import pytest
from fastapi import HTTPException

from app.config import get_settings
from app.security import (
    decrypt_secret,
    encrypt_secret,
    has_permission,
    hash_password,
    pkce_challenge,
    verify_password,
)
from app.services.ml_engine import (
    analyze_failure_logs,
    analyze_pipeline_runs,
    generate_optimizations,
)
from app.services.notifications import _is_in_quiet_hours, _next_repeat_time
from app.services.storage import ObjectStorageService


@pytest.fixture(autouse=True)
def _env_key(monkeypatch, tmp_path):
    key = base64.b64encode(os.urandom(32)).decode("ascii")
    monkeypatch.setenv("CONNECTOR_ENCRYPTION_KEY", key)
    monkeypatch.setenv("OBJECT_STORAGE_DIR", str(tmp_path / "storage"))
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


def test_password_hashing_and_verification():
    pw = "SuperSecurePassword!2026"
    stored = hash_password(pw)
    assert stored.startswith("pbkdf2_sha256$")
    assert pw not in stored
    assert verify_password(pw, stored) is True
    assert verify_password("WrongPassword!2026", stored) is False
    with pytest.raises(HTTPException):
        hash_password("short")


def test_aes_gcm_encryption_roundtrip_and_tamper():
    payload = {"access_token": "gho_secret_token_123", "refresh_token": "ghr_refresh_456"}
    ct = encrypt_secret(payload)
    assert "gho_secret_token_123" not in ct
    assert decrypt_secret(ct) == payload

    tampered = ct[:-2] + ("AA" if not ct.endswith("AA") else "BB")
    with pytest.raises(HTTPException):
        decrypt_secret(tampered)


def test_pkce_and_rbac():
    ch = pkce_challenge("verifier-123456")
    assert len(ch) > 20
    assert has_permission("owner", "projects.rollback") is True
    assert has_permission("administrator", "org.manage") is True
    assert has_permission("developer", "pipelines.execute") is True
    assert has_permission("developer", "projects.rollback") is False
    assert has_permission("viewer", "workspace.read") is True
    assert has_permission("viewer", "pipelines.execute") is False


def test_ml_insufficient_data_returns_honest_null_model():
    now_ms = time.time() * 1000.0
    rows = [
        {"id": f"r-{i}", "time": now_ms - (10 - i) * 60_000, "status": i % 2, "duration": 20.0, "stages": {}}
        for i in range(8)
    ]
    res = analyze_pipeline_runs(rows)
    assert res["model"] is None
    assert "at least 12" in res["reason"]


def test_ml_chronological_training_and_metrics():
    base_ms = 1_700_000_000_000.0
    rows = []
    for i in range(40):
        failed = 1 if (i % 4 == 0 or i >= 35) else 0
        rows.append({
            "id": f"run-{i}",
            "time": base_ms + i * 3_600_000,
            "status": failed,
            "duration": 180.0 if failed else 45.0,
            "commit_sha": "abc12345" if i in (0, 1) else f"sha{i:05d}",
            "stages": {"checkout": 20.0, "build": 65.0, "test": 80.0, "deploy": 15.0},
            "tests": 3 if failed else 0,
            "errors": 1 if failed else 0,
        })
    res = analyze_pipeline_runs(rows)
    model = res["model"]
    assert model is not None
    assert model["model_version"] == "logreg-v2"
    assert 0.0 <= model["failure_probability"] <= 1.0
    assert model["train_samples"] >= 12
    assert model["test_samples"] >= 1
    assert 0.0 <= model["accuracy"] <= 1.0

    recs = generate_optimizations(rows, res["stages"])
    cats = {r["category"] for r in recs}
    assert {"build_caching", "parallel_execution", "reduced_unnecessary_steps", "flaky_test_detection"}.issubset(cats)


def test_failure_log_root_cause_and_uncertain():
    sample_log = "\n".join([
        "2026-11-26T10:00:01Z Starting build",
        "2026-11-26T10:00:05Z error TS2345: Argument of type 'string' is not assignable",
        "2026-11-26T10:00:08Z AssertionError: expected 200 to equal 500",
        "2026-11-26T10:00:12Z ECONNRESET while reaching registry",
        "2026-11-26T10:00:20Z JavaScript heap out of memory",
    ])
    findings = analyze_failure_logs(sample_log)
    categories = {f["category"] for f in findings}
    assert {"compilation_error", "test_failure", "network_failure", "resource_exhaustion"}.issubset(categories)

    uncertain = analyze_failure_logs("Step completed cleanly without recognizable errors.")
    assert len(uncertain) == 1
    assert uncertain[0]["category"] == "uncertain"


@pytest.mark.asyncio
async def test_object_storage_roundtrip_and_traversal_guard(tmp_path):
    svc = ObjectStorageService()
    meta = await svc.put_object("pipeline-logs", "org1/run1/job1.log", b"line 1\nline 2\n")
    assert meta["byte_size"] == 14
    loaded = await svc.get_object("pipeline-logs", "org1/run1/job1.log")
    assert loaded == b"line 1\nline 2\n"
    with pytest.raises(ValueError):
        await svc.put_object("pipeline-logs", "../../outside.txt", b"bad")


def test_notification_quiet_hours_and_repeat_intervals():
    from datetime import datetime, timezone

    # 22:30 UTC falls inside 22:00..06:00 overnight quiet window
    late = datetime(2026, 11, 26, 22, 30, tzinfo=timezone.utc)
    midday = datetime(2026, 11, 26, 12, 0, tzinfo=timezone.utc)
    assert _is_in_quiet_hours(late, "22:00", "06:00", "UTC") is True
    assert _is_in_quiet_hours(midday, "22:00", "06:00", "UTC") is False
    assert _is_in_quiet_hours(late, None, None, "UTC") is False

    assert _next_repeat_time(midday, "none") is None
    assert _next_repeat_time(midday, "daily") == datetime(2026, 11, 27, 12, 0, tzinfo=timezone.utc)
    assert _next_repeat_time(midday, "weekly") == datetime(2026, 12, 3, 12, 0, tzinfo=timezone.utc)
