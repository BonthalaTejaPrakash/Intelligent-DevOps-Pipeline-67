from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import re
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any

import jwt
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import HTTPException, Request, Response

from app.config import get_settings

UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.I)

ROLE_PERMISSIONS: dict[str, set[str]] = {
    "owner": {
        "org.manage", "integrations.manage", "projects.write", "projects.rollback",
        "pipelines.customize", "pipelines.execute", "notifications.manage", "workspace.read",
    },
    "administrator": {
        "org.manage", "integrations.manage", "projects.write", "projects.rollback",
        "pipelines.customize", "pipelines.execute", "notifications.manage", "workspace.read",
    },
    "developer": {
        "integrations.manage", "projects.write", "pipelines.customize",
        "pipelines.execute", "notifications.manage", "workspace.read",
    },
    "viewer": {"workspace.read"},
}


def b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def b64url_decode(text: str) -> bytes:
    pad = "=" * ((4 - len(text) % 4) % 4)
    return base64.urlsafe_b64decode((text + pad).encode("ascii"))


def random_token(nbytes: int = 32) -> str:
    return b64url_encode(secrets.token_bytes(nbytes))


def sha256_digest(value: str) -> str:
    return b64url_encode(hashlib.sha256(value.encode("utf-8")).digest())


def hash_password(password: str, salt: str | None = None) -> str:
    if not isinstance(password, str) or len(password) < 8 or len(password) > 256:
        raise HTTPException(status_code=400, detail="Choose a password between 8 and 256 characters.")
    salt_str = salt or random_token(16)
    salt_bytes = b64url_decode(salt_str)
    derived = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt_bytes, 120_000, dklen=32)
    return f"pbkdf2_sha256${salt_str}${b64url_encode(derived)}"


def verify_password(password: str, stored_hash: str | None) -> bool:
    if not stored_hash or "$" not in stored_hash:
        return False
    parts = stored_hash.split("$")
    if len(parts) != 3 or parts[0] != "pbkdf2_sha256":
        return False
    _, salt_str, expected = parts
    candidate = hash_password(password, salt=salt_str).split("$")[2]
    return hmac.compare_digest(candidate, expected)


def _encryption_key_bytes() -> bytes:
    settings = get_settings()
    raw_key = settings.connector_encryption_key.strip()
    if not raw_key:
        raise HTTPException(status_code=503, detail="Deployment setup required: CONNECTOR_ENCRYPTION_KEY")
    try:
        key = base64.b64decode(raw_key)
    except Exception:
        key = b""
    if len(key) != 32:
        try:
            key = b64url_decode(raw_key)
        except Exception:
            key = b""
    if len(key) != 32:
        raise HTTPException(status_code=503, detail="CONNECTOR_ENCRYPTION_KEY must be 32 random bytes encoded in Base64.")
    return key


def encrypt_secret(payload: dict[str, Any]) -> str:
    key = _encryption_key_bytes()
    iv = os.urandom(12)
    aes = AESGCM(key)
    ciphertext = aes.encrypt(iv, json.dumps(payload).encode("utf-8"), None)
    return f"{b64url_encode(iv)}.{b64url_encode(ciphertext)}"


def decrypt_secret(token: str) -> dict[str, Any]:
    key = _encryption_key_bytes()
    try:
        iv_b64, ct_b64 = token.split(".", 1)
        aes = AESGCM(key)
        raw = aes.decrypt(b64url_decode(iv_b64), b64url_decode(ct_b64), None)
        return json.loads(raw.decode("utf-8"))
    except Exception as exc:
        raise HTTPException(status_code=500, detail="Stored credential could not be decrypted.") from exc


def session_cookie_name() -> str:
    settings = get_settings()
    return "__Host-di-session" if settings.cookie_secure else "di_session"


def flow_cookie_name() -> str:
    settings = get_settings()
    return "__Host-di-flow" if settings.cookie_secure else "di_flow"


def google_cookie_name() -> str:
    settings = get_settings()
    return "__Host-di-google" if settings.cookie_secure else "di_google"


def set_secure_cookie(response: Response, name: str, value: str, max_age: int) -> None:
    settings = get_settings()
    response.set_cookie(
        key=name,
        value=value,
        max_age=max_age,
        path="/",
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
    )


def clear_secure_cookie(response: Response, name: str) -> None:
    settings = get_settings()
    response.delete_cookie(
        key=name,
        path="/",
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
    )


def verify_origin(request: Request) -> None:
    settings = get_settings()
    if request.method not in ("POST", "PUT", "PATCH", "DELETE"):
        return
    origin = request.headers.get("origin")
    if not origin:
        return
    allowed = {
        settings.app_origin.rstrip("/"),
        settings.api_origin.rstrip("/"),
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:8000",
        "http://127.0.0.1:8000",
    }
    if settings.environment == "development":
        allowed.update({"http://localhost:5174", "http://127.0.0.1:5174"})
    if settings.environment == "development":
        allowed.update({
            "http://localhost:5174",
            "http://127.0.0.1:5174",
            "http://localhost:4173",
            "http://127.0.0.1:4173",
        })
    if origin.rstrip("/") not in allowed:
        raise HTTPException(status_code=403, detail="Origin verification failed.")


def verify_supabase_jwt(token: str) -> dict[str, Any] | None:
    settings = get_settings()
    if not settings.supabase_jwt_secret:
        return None
    try:
        return jwt.decode(
            token,
            settings.supabase_jwt_secret,
            algorithms=["HS256"],
            audience="authenticated",
        )
    except jwt.PyJWTError:
        return None


def assert_uuid(value: str, label: str = "identifier") -> str:
    if not value or not UUID_RE.match(value):
        raise HTTPException(status_code=400, detail=f"Invalid {label}.")
    return value


def has_permission(role: str, permission: str) -> bool:
    return permission in ROLE_PERMISSIONS.get(role, set())


def require_permission(role: str, permission: str) -> None:
    if not has_permission(role, permission):
        raise HTTPException(status_code=403, detail=f"Insufficient permissions ({permission} required for role '{role}').")


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def pkce_challenge(verifier: str) -> str:
    return sha256_digest(verifier)


def expires_in(seconds: int) -> datetime:
    return utcnow() + timedelta(seconds=seconds)
