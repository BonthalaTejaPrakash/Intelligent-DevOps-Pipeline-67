from __future__ import annotations

import hashlib
from pathlib import Path

import httpx

from app.config import get_settings


class ObjectStorageService:
    """Stores large pipeline logs, artifacts, and reports in Supabase Storage or local disk."""

    def __init__(self) -> None:
        self.settings = get_settings()

    @property
    def supabase_enabled(self) -> bool:
        return bool(self.settings.supabase_url and self.settings.supabase_service_role_key)

    def _supabase_headers(self, content_type: str | None = None) -> dict[str, str]:
        key = self.settings.supabase_service_role_key
        headers: dict[str, str] = {"apikey": key}
        # Legacy JWT service_role keys require Bearer auth; newer sb_secret_ keys use apikey only.
        if not key.startswith("sb_secret_"):
            headers["Authorization"] = f"Bearer {key}"
        if content_type:
            headers["Content-Type"] = content_type
            headers["x-upsert"] = "true"
        return headers

    def _local_path(self, bucket: str, key: str) -> Path:
        base = Path(self.settings.object_storage_dir).resolve()
        safe_bucket = "".join(c for c in bucket if c.isalnum() or c in ("-", "_"))
        target = (base / safe_bucket / key).resolve()
        if not str(target).startswith(str(base)):
            raise ValueError("Invalid object storage path")
        target.parent.mkdir(parents=True, exist_ok=True)
        return target

    async def put_object(self, bucket: str, key: str, data: bytes, content_type: str = "text/plain; charset=utf-8") -> dict[str, str | int]:
        digest = hashlib.sha256(data).hexdigest()
        if self.supabase_enabled:
            url = f"{self.settings.supabase_url.rstrip('/')}/storage/v1/object/{bucket}/{key}"
            async with httpx.AsyncClient(timeout=20.0) as client:
                resp = await client.post(
                    url,
                    content=data,
                    headers=self._supabase_headers(content_type),
                )
                if resp.is_success:
                    return {"bucket": bucket, "path": key, "byte_size": len(data), "sha256": digest}
        # Local object storage fallback
        local_file = self._local_path(bucket, key)
        local_file.write_bytes(data)
        return {"bucket": bucket, "path": key, "byte_size": len(data), "sha256": digest}

    async def get_object(self, bucket: str, key: str) -> bytes | None:
        if self.supabase_enabled:
            url = f"{self.settings.supabase_url.rstrip('/')}/storage/v1/object/{bucket}/{key}"
            async with httpx.AsyncClient(timeout=20.0) as client:
                resp = await client.get(
                    url,
                    headers=self._supabase_headers(),
                )
                if resp.is_success:
                    return resp.content
        local_file = self._local_path(bucket, key)
        if local_file.exists():
            return local_file.read_bytes()
        return None

    async def create_signed_url(self, bucket: str, key: str, expires_in: int = 300) -> str | None:
        if not self.supabase_enabled:
            return None
        url = f"{self.settings.supabase_url.rstrip('/')}/storage/v1/object/sign/{bucket}/{key}"
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.post(
                url,
                json={"expiresIn": expires_in},
                headers=self._supabase_headers(),
            )
            if resp.is_success:
                data = resp.json()
                signed = data.get("signedURL") or data.get("signedUrl")
                if signed:
                    return f"{self.settings.supabase_url.rstrip('/')}/storage/v1{signed}"
        return None


storage_service = ObjectStorageService()
