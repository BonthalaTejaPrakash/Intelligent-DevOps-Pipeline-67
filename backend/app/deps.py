from __future__ import annotations

from dataclasses import dataclass
from typing import Annotated

from fastapi import Depends, Header, HTTPException, Request

from app.db import db_conn
from app.security import (
    assert_uuid,
    require_permission,
    session_cookie_name,
    sha256_digest,
    utcnow,
    verify_supabase_jwt,
)


@dataclass
class AuthContext:
    user_id: str
    email: str
    full_name: str | None
    organization_id: str
    organization_name: str
    role: str
    session_digest: str | None


async def _resolve_user_and_org(
    request: Request,
    authorization: str | None = Header(default=None),
    x_organization_id: str | None = Header(default=None),
) -> AuthContext:
    cookie_token = request.cookies.get(session_cookie_name())
    bearer = None
    if authorization and authorization.lower().startswith("bearer "):
        bearer = authorization[7:].strip()

    async with db_conn() as conn:
        user_row = None
        session_org_id = None
        session_digest = None

        if cookie_token:
            digest = sha256_digest(cookie_token)
            cur = await conn.execute(
                """
                select u.id::text as id, u.email, u.full_name, s.active_organization_id::text as active_org_id
                from public.sessions s
                join public.users u on u.id = s.user_id
                where s.digest = %s and s.expires_at > %s
                """,
                (digest, utcnow()),
            )
            user_row = await cur.fetchone()
            if user_row:
                session_digest = digest
                session_org_id = user_row["active_org_id"]
                await conn.execute(
                    "update public.sessions set last_seen_at = %s where digest = %s",
                    (utcnow(), digest),
                )

        if not user_row and bearer:
            claims = verify_supabase_jwt(bearer)
            if claims and claims.get("sub"):
                sub = claims["sub"]
                email = (claims.get("email") or "").lower().strip()
                cur = await conn.execute(
                    "select id::text as id, email, full_name from public.users where auth_user_id = %s::uuid or email = %s",
                    (sub, email),
                )
                user_row = await cur.fetchone()
                if not user_row and email:
                    # Provision synced local record for Supabase GoTrue user
                    cur = await conn.execute(
                        """
                        insert into public.users (auth_user_id, email, full_name, email_verified)
                        values (%s::uuid, %s, %s, true)
                        returning id::text as id, email, full_name
                        """,
                        (sub, email, claims.get("user_metadata", {}).get("full_name")),
                    )
                    user_row = await cur.fetchone()
                    await conn.execute(
                        "insert into public.profiles (id, email, display_name) values (%s::uuid, %s, %s) on conflict do nothing",
                        (user_row["id"], email, user_row["full_name"]),
                    )
                    cur_org = await conn.execute(
                        "insert into public.organizations (name, owner_id) values ('Personal Workspace', %s::uuid) returning id::text as id",
                        (user_row["id"],),
                    )
                    org_id = (await cur_org.fetchone())["id"]
                    await conn.execute(
                        "insert into public.organization_members (organization_id, user_id, role) values (%s::uuid, %s::uuid, 'owner')",
                        (org_id, user_row["id"]),
                    )

        if not user_row:
            raise HTTPException(status_code=401, detail="Sign in to your workspace.")

        requested_org = x_organization_id or session_org_id
        if requested_org:
            assert_uuid(requested_org, "organization_id")
            cur = await conn.execute(
                """
                select m.organization_id::text as org_id, o.name as org_name, m.role
                from public.organization_members m
                join public.organizations o on o.id = m.organization_id
                where m.user_id = %s::uuid and m.organization_id = %s::uuid
                """,
                (user_row["id"], requested_org),
            )
            org_row = await cur.fetchone()
            if not org_row:
                raise HTTPException(status_code=403, detail="Organization access denied.")
        else:
            cur = await conn.execute(
                """
                select m.organization_id::text as org_id, o.name as org_name, m.role
                from public.organization_members m
                join public.organizations o on o.id = m.organization_id
                where m.user_id = %s::uuid
                order by m.joined_at asc
                limit 1
                """,
                (user_row["id"],),
            )
            org_row = await cur.fetchone()
            if not org_row:
                raise HTTPException(status_code=403, detail="No organization membership found.")

        return AuthContext(
            user_id=user_row["id"],
            email=user_row["email"],
            full_name=user_row["full_name"],
            organization_id=org_row["org_id"],
            organization_name=org_row["org_name"],
            role=org_row["role"],
            session_digest=session_digest,
        )


CurrentAuth = Annotated[AuthContext, Depends(_resolve_user_and_org)]


def require_role_permission(permission: str):
    async def _checker(auth: CurrentAuth) -> AuthContext:
        require_permission(auth.role, permission)
        return auth

    return Depends(_checker)
