from __future__ import annotations

import re
from datetime import timedelta
from urllib.parse import urlencode

import httpx
from fastapi import APIRouter, HTTPException, Query, Request, Response
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, EmailStr, Field

from app.config import get_settings
from app.db import db_conn, health_check as db_health
from app.deps import CurrentAuth
from app.security import (
    clear_secure_cookie,
    decrypt_secret,
    encrypt_secret,
    expires_in,
    google_cookie_name,
    hash_password,
    pkce_challenge,
    random_token,
    session_cookie_name,
    set_secure_cookie,
    sha256_digest,
    utcnow,
    verify_password,
)
from app.services.providers import ALL_CONNECTORS, is_provider_configured

router = APIRouter(prefix="/api", tags=["auth"])


class AuthCreds(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=256)
    full_name: str | None = Field(default=None, max_length=120)


class RecoverReq(BaseModel):
    email: EmailStr


class ResetReq(BaseModel):
    token: str = Field(min_length=20, max_length=128)
    password: str = Field(min_length=8, max_length=256)


class UpdatePasswordReq(BaseModel):
    password: str = Field(min_length=8, max_length=256)


class ProfilePatchReq(BaseModel):
    display_name: str | None = Field(default=None, max_length=120)
    timezone: str | None = Field(default=None, max_length=64)


async def _rate_limit(conn, key: str, max_attempts: int = 12) -> None:
    digest = sha256_digest(key)
    cur = await conn.execute(
        """
        insert into public.login_limits (limit_key, attempts, until_at)
        values (%s, 1, now() + interval '15 minutes')
        on conflict (limit_key) do update
          set attempts = case when public.login_limits.until_at < now() then 1 else public.login_limits.attempts + 1 end,
              until_at = case when public.login_limits.until_at < now() then excluded.until_at else public.login_limits.until_at end
        returning attempts
        """,
        (digest,),
    )
    row = await cur.fetchone()
    if row and row["attempts"] > max_attempts:
        raise HTTPException(status_code=429, detail="Too many attempts. Try again in 15 minutes.")


async def _start_session(conn, request: Request, response: Response, user_id: str, org_id: str) -> None:
    token = random_token(32)
    ua = (request.headers.get("user-agent") or "")[:240]
    ip = request.client.host if request.client else "local"
    await conn.execute(
        """
        insert into public.sessions (digest, user_id, active_organization_id, user_agent, ip_address, expires_at)
        values (%s, %s::uuid, %s::uuid, %s, %s, %s)
        """,
        (sha256_digest(token), user_id, org_id, ua, ip, expires_in(30 * 86400)),
    )
    set_secure_cookie(response, session_cookie_name(), token, 30 * 86400)


async def _provision_user_with_org(conn, email: str, password_hash_val: str | None, google_sub: str | None, full_name: str | None = None) -> tuple[str, str]:
    cur = await conn.execute(
        """
        insert into public.users (email, full_name, password_hash, google_sub, email_verified)
        values (%s, %s, %s, %s, %s)
        returning id::text as id
        """,
        (email, full_name, password_hash_val, google_sub, bool(google_sub)),
    )
    user_id = (await cur.fetchone())["id"]

    org_cur = await conn.execute(
        "insert into public.organizations (name, owner_id) values ('Personal Workspace', %s::uuid) returning id::text as id",
        (user_id,),
    )
    org_id = (await org_cur.fetchone())["id"]

    await conn.execute(
        "insert into public.profiles (id, email, display_name, default_organization_id) values (%s::uuid, %s, %s, %s::uuid)",
        (user_id, email, full_name or email.split("@")[0], org_id),
    )
    await conn.execute(
        "insert into public.organization_members (organization_id, user_id, role) values (%s::uuid, %s::uuid, 'owner')",
        (org_id, user_id),
    )
    await conn.execute(
        "insert into public.notification_preferences (organization_id, user_id) values (%s::uuid, %s::uuid) on conflict do nothing",
        (org_id, user_id),
    )
    return user_id, org_id


@router.get("/status")
async def capability_status():
    settings = get_settings()
    db_up = await db_health()
    connector_flags = {c["id"]: is_provider_configured(c["id"], settings) for c in ALL_CONNECTORS}
    connector_flags["gmail"] = is_provider_configured("gmail", settings)
    connector_flags["telegram"] = is_provider_configured("telegram", settings)
    google_on = bool(settings.google_client_id and settings.google_client_secret)
    supa_on = bool(settings.supabase_url and settings.supabase_anon_key)
    return {
        "authReady": db_up,
        "database_connected": db_up,
        "googleEnabled": google_on,
        "google_oauth_configured": google_on,
        "recoveryEmailEnabled": bool(settings.reset_email_api_key and settings.reset_email_from),
        "supabaseConfigured": supa_on,
        "supabase_configured": supa_on,
        "supabaseUrl": settings.supabase_url or None,
        "supabaseAnonKey": settings.supabase_anon_key or None,
        "connectors": connector_flags,
    }


@router.post("/auth/signup")
async def signup(payload: AuthCreds, request: Request, response: Response):
    email = payload.email.lower().strip()
    pw_hash = hash_password(payload.password)
    async with db_conn() as conn:
        await _rate_limit(conn, f"signup:{email}", 12)
        cur = await conn.execute("select id from public.users where email = %s", (email,))
        if await cur.fetchone():
            raise HTTPException(status_code=409, detail="This email is already registered.")
        user_id, org_id = await _provision_user_with_org(conn, email, pw_hash, None, payload.full_name)
        await _start_session(conn, request, response, user_id, org_id)
        await conn.execute(
            "insert into public.audit_logs (organization_id, actor_user_id, action, target, result) values (%s::uuid, %s::uuid, 'auth.signup', %s, 'succeeded')",
            (org_id, user_id, email),
        )
    return {"signedIn": True, "user_id": user_id, "organization_id": org_id}


@router.post("/auth/login")
async def login(payload: AuthCreds, request: Request, response: Response):
    email = payload.email.lower().strip()
    async with db_conn() as conn:
        await _rate_limit(conn, f"login:{email}", 12)
        cur = await conn.execute(
            "select id::text as id, password_hash from public.users where email = %s",
            (email,),
        )
        user = await cur.fetchone()
        if not user or not verify_password(payload.password, user["password_hash"]):
            raise HTTPException(status_code=401, detail="Incorrect email or password.")
        mcur = await conn.execute(
            "select organization_id::text as org_id from public.organization_members where user_id = %s::uuid order by joined_at asc limit 1",
            (user["id"],),
        )
        org = await mcur.fetchone()
        org_id = org["org_id"] if org else None
        if not org_id:
            raise HTTPException(status_code=403, detail="No workspace assigned to this account.")
        await _start_session(conn, request, response, user["id"], org_id)
        await conn.execute(
            "insert into public.audit_logs (organization_id, actor_user_id, action, target, result) values (%s::uuid, %s::uuid, 'auth.login', %s, 'succeeded')",
            (org_id, user["id"], email),
        )
    return {"ok": True, "signedIn": True}


@router.post("/auth/logout")
async def logout(request: Request, response: Response):
    token = request.cookies.get(session_cookie_name())
    if token:
        async with db_conn() as conn:
            await conn.execute("delete from public.sessions where digest = %s", (sha256_digest(token),))
    clear_secure_cookie(response, session_cookie_name())
    return {"ok": True}


@router.post("/auth/recover")
async def recover_password(payload: RecoverReq):
    settings = get_settings()
    if not settings.reset_email_api_key or not settings.reset_email_from:
        raise HTTPException(status_code=503, detail="The administrator must configure password recovery email.")
    email = payload.email.lower().strip()
    async with db_conn() as conn:
        await _rate_limit(conn, f"recover:{email}", 8)
        cur = await conn.execute("select id::text as id, password_hash from public.users where email = %s", (email,))
        user = await cur.fetchone()
        if user and user["password_hash"]:
            token = random_token(32)
            await conn.execute(
                "insert into public.password_resets (digest, user_id, expires_at) values (%s, %s::uuid, %s)",
                (sha256_digest(token), user["id"], utcnow() + timedelta(minutes=15)),
            )
            reset_link = f"{settings.app_origin.rstrip('/')}/reset-password?token={token}"
            async with httpx.AsyncClient(timeout=12.0) as client:
                resp = await client.post(
                    "https://api.resend.com/emails",
                    headers={"Authorization": f"Bearer {settings.reset_email_api_key}", "Content-Type": "application/json"},
                    json={
                        "from": settings.reset_email_from,
                        "to": email,
                        "subject": "Reset your DevOps Intelligence password",
                        "text": f"Open this link within 15 minutes to set a new password: {reset_link}",
                    },
                )
                if not resp.is_success:
                    raise HTTPException(status_code=503, detail="Recovery email delivery is unavailable.")
    return {"ok": True}


@router.post("/auth/reset")
async def reset_password(payload: ResetReq):
    digest = sha256_digest(payload.token)
    pw_hash = hash_password(payload.password)
    async with db_conn() as conn:
        cur = await conn.execute(
            "select user_id::text as user_id from public.password_resets where digest = %s and expires_at > now() and used_at is null",
            (digest,),
        )
        row = await cur.fetchone()
        if not row:
            raise HTTPException(status_code=400, detail="Reset link expired. Request another link.")
        await conn.execute("update public.users set password_hash = %s, updated_at = now() where id = %s::uuid", (pw_hash, row["user_id"]))
        await conn.execute("update public.password_resets set used_at = now() where digest = %s", (digest,))
        await conn.execute("delete from public.sessions where user_id = %s::uuid", (row["user_id"],))
    return {"ok": True}


@router.post("/auth/google")
async def start_google_oauth(request: Request, response: Response):
    settings = get_settings()
    if not settings.google_client_id or not settings.google_client_secret:
        raise HTTPException(status_code=503, detail="Google OAuth is not configured on the server.")
    state = random_token(24)
    verifier = random_token(32)
    callback = f"{settings.api_origin.rstrip('/')}/api/auth/callback"
    if settings.connector_encryption_key:
        cookie_val = encrypt_secret({"state": state, "verifier": verifier, "expires": int((utcnow() + timedelta(minutes=10)).timestamp())})
    else:
        cookie_val = f"{state}.{verifier}"
    set_secure_cookie(response, google_cookie_name(), cookie_val, 600)
    url = "https://accounts.google.com/o/oauth2/v2/auth?" + urlencode({
        "client_id": settings.google_client_id,
        "redirect_uri": callback,
        "response_type": "code",
        "scope": "openid email profile",
        "state": state,
        "code_challenge": pkce_challenge(verifier),
        "code_challenge_method": "S256",
    })
    return {"url": url}


@router.get("/auth/callback")
async def google_callback(
    request: Request,
    response: Response,
    code: str | None = Query(default=None),
    state: str | None = Query(default=None),
):
    settings = get_settings()
    raw_cookie = request.cookies.get(google_cookie_name())
    if not raw_cookie or not code or not state:
        raise HTTPException(status_code=400, detail="Google authorization expired or cancelled.")

    if settings.connector_encryption_key:
        flow = decrypt_secret(raw_cookie)
        expected_state, verifier = flow.get("state"), flow.get("verifier")
    else:
        parts = raw_cookie.split(".", 1)
        expected_state, verifier = (parts[0], parts[1]) if len(parts) == 2 else (None, None)

    clear_secure_cookie(response, google_cookie_name())
    if not verifier or state != expected_state:
        raise HTTPException(status_code=400, detail="Invalid Google OAuth state.")

    callback = f"{settings.api_origin.rstrip('/')}/api/auth/callback"
    async with httpx.AsyncClient(timeout=15.0) as client:
        tok_resp = await client.post(
            "https://oauth2.googleapis.com/token",
            data={
                "client_id": settings.google_client_id,
                "client_secret": settings.google_client_secret,
                "redirect_uri": callback,
                "grant_type": "authorization_code",
                "code": code,
                "code_verifier": verifier,
            },
        )
        if not tok_resp.is_success:
            raise HTTPException(status_code=401, detail="Google token exchange failed.")
        access_token = tok_resp.json().get("access_token")
        info_resp = await client.get(
            "https://openidconnect.googleapis.com/v1/userinfo",
            headers={"Authorization": f"Bearer {access_token}"},
        )
        info = info_resp.json()
        if not info_resp.is_success or not info.get("email_verified") or not info.get("sub"):
            raise HTTPException(status_code=401, detail="Google email verification failed.")

    email = info["email"].lower().strip()
    sub = str(info["sub"])
    full_name = info.get("name")

    async with db_conn() as conn:
        cur = await conn.execute("select id::text as id from public.users where google_sub = %s", (sub,))
        existing = await cur.fetchone()
        if existing:
            user_id = existing["id"]
        else:
            ecur = await conn.execute("select id::text as id, password_hash from public.users where email = %s", (email,))
            by_email = await ecur.fetchone()
            if by_email:
                await conn.execute("update public.users set google_sub = %s, email_verified = true where id = %s::uuid", (sub, by_email["id"]))
                user_id = by_email["id"]
            else:
                user_id, _ = await _provision_user_with_org(conn, email, None, sub, full_name)

        mcur = await conn.execute(
            "select organization_id::text as org_id from public.organization_members where user_id = %s::uuid order by joined_at asc limit 1",
            (user_id,),
        )
        org_id = (await mcur.fetchone())["org_id"]
        redir = RedirectResponse(url=f"{settings.app_origin.rstrip('/')}/dashboard", status_code=303)
        await _start_session(conn, request, redir, user_id, org_id)
        return redir


@router.get("/me")
async def get_me(auth: CurrentAuth):
    async with db_conn(auth.user_id) as conn:
        pcur = await conn.execute(
            "select display_name, avatar_url, timezone from public.profiles where id = %s::uuid",
            (auth.user_id,),
        )
        profile = await pcur.fetchone() or {}
        ocur = await conn.execute(
            """
            select o.id::text as id, o.name, m.role
            from public.organization_members m
            join public.organizations o on o.id = m.organization_id
            where m.user_id = %s::uuid
            order by m.joined_at asc
            """,
            (auth.user_id,),
        )
        orgs = await ocur.fetchall()
    return {
        "user_id": auth.user_id,
        "email": auth.email,
        "full_name": profile.get("display_name") or auth.full_name,
        "timezone": profile.get("timezone") or "UTC",
        "organization_id": auth.organization_id,
        "organization_name": auth.organization_name,
        "role": auth.role,
        "organizations": orgs,
    }


@router.patch("/me/profile")
async def update_profile(payload: ProfilePatchReq, auth: CurrentAuth):
    async with db_conn(auth.user_id) as conn:
        await conn.execute(
            """
            update public.profiles
            set display_name = coalesce(%s, display_name),
                timezone = coalesce(%s, timezone),
                updated_at = now()
            where id = %s::uuid
            """,
            (payload.display_name, payload.timezone, auth.user_id),
        )
        if payload.display_name is not None:
            await conn.execute("update public.users set full_name = %s, updated_at = now() where id = %s::uuid", (payload.display_name, auth.user_id))
    return {"ok": True}


@router.post("/auth/password")
async def update_password(payload: UpdatePasswordReq, auth: CurrentAuth):
    pw_hash = hash_password(payload.password)
    async with db_conn(auth.user_id) as conn:
        await conn.execute("update public.users set password_hash = %s, updated_at = now() where id = %s::uuid", (pw_hash, auth.user_id))
        if auth.session_digest:
            await conn.execute(
                "delete from public.sessions where user_id = %s::uuid and digest <> %s",
                (auth.user_id, auth.session_digest),
            )
    return {"ok": True}


@router.get("/auth/sessions")
async def list_sessions(auth: CurrentAuth):
    async with db_conn(auth.user_id) as conn:
        cur = await conn.execute(
            """
            select left(digest, 12) as id_prefix, digest, user_agent, ip_address, created_at, last_seen_at, expires_at
            from public.sessions
            where user_id = %s::uuid and expires_at > now()
            order by last_seen_at desc
            """,
            (auth.user_id,),
        )
        rows = await cur.fetchall()
    return [
        {
            "id": r["id_prefix"],
            "user_agent": r["user_agent"] or "Browser session",
            "ip_address": r["ip_address"] or "unknown",
            "created_at": r["created_at"],
            "last_seen_at": r["last_seen_at"],
            "expires_at": r["expires_at"],
            "current": r["digest"] == auth.session_digest,
        }
        for r in rows
    ]


@router.delete("/auth/sessions/{id_prefix}")
async def revoke_session(id_prefix: str, auth: CurrentAuth):
    if not re.match(r"^[A-Za-z0-9_-]{6,20}$", id_prefix):
        raise HTTPException(status_code=400, detail="Invalid session id.")
    async with db_conn(auth.user_id) as conn:
        await conn.execute(
            "delete from public.sessions where user_id = %s::uuid and left(digest, 12) = %s",
            (auth.user_id, id_prefix),
        )
    return {"ok": True}
