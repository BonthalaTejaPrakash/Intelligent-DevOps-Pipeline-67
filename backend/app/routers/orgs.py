from __future__ import annotations

import socket

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, EmailStr, Field

from app.db import db_conn
from app.deps import CurrentAuth
from app.security import ROLE_PERMISSIONS, assert_uuid, require_permission

router = APIRouter(prefix="/api/organizations", tags=["organizations"])


class WorkspaceSettingsReq(BaseModel):
    custom_domain: str | None = Field(default=None, max_length=255)
    dormant_days: int | None = Field(default=None, ge=1, le=365)
    allow_email_login: bool | None = None
    allow_google_login: bool | None = None
    require_password: bool | None = None
    verify_domain: bool = False


class CreateOrgReq(BaseModel):
    name: str = Field(min_length=2, max_length=120)


class SwitchOrgReq(BaseModel):
    organization_id: str


class AddMemberReq(BaseModel):
    email: EmailStr
    role: str = Field(pattern="^(owner|administrator|developer|viewer)$")


class UpdateRoleReq(BaseModel):
    role: str = Field(pattern="^(owner|administrator|developer|viewer)$")


@router.get("")
async def list_organizations(auth: CurrentAuth):
    async with db_conn(auth.user_id) as conn:
        cur = await conn.execute(
            """
            select o.id::text as id, o.name, o.created_at, m.role,
                   (select count(*) from public.organization_members om where om.organization_id = o.id) as member_count
            from public.organization_members m
            join public.organizations o on o.id = m.organization_id
            where m.user_id = %s::uuid
            order by o.created_at asc
            """,
            (auth.user_id,),
        )
        return await cur.fetchall()


@router.post("")
async def create_organization(payload: CreateOrgReq, auth: CurrentAuth):
    async with db_conn(auth.user_id) as conn:
        cur = await conn.execute(
            "insert into public.organizations (name, owner_id) values (%s, %s::uuid) returning id::text as id, name, created_at",
            (payload.name.strip(), auth.user_id),
        )
        org = await cur.fetchone()
        await conn.execute(
            "insert into public.organization_members (organization_id, user_id, role) values (%s::uuid, %s::uuid, 'owner')",
            (org["id"], auth.user_id),
        )
        await conn.execute(
            "insert into public.notification_preferences (organization_id, user_id) values (%s::uuid, %s::uuid) on conflict do nothing",
            (org["id"], auth.user_id),
        )
        await conn.execute(
            "insert into public.audit_logs (organization_id, actor_user_id, action, target, result) values (%s::uuid, %s::uuid, 'org.create', %s, 'succeeded')",
            (org["id"], auth.user_id, org["name"]),
        )
        return org


@router.post("/switch")
async def switch_organization(payload: SwitchOrgReq, auth: CurrentAuth):
    org_id = assert_uuid(payload.organization_id, "organization_id")
    async with db_conn(auth.user_id) as conn:
        cur = await conn.execute(
            "select role from public.organization_members where organization_id = %s::uuid and user_id = %s::uuid",
            (org_id, auth.user_id),
        )
        member = await cur.fetchone()
        if not member:
            raise HTTPException(status_code=403, detail="You are not a member of that organization.")
        if auth.session_digest:
            await conn.execute(
                "update public.sessions set active_organization_id = %s::uuid where digest = %s",
                (org_id, auth.session_digest),
            )
    return {"ok": True, "organization_id": org_id, "role": member["role"]}


@router.get("/members")
async def list_members(auth: CurrentAuth):
    async with db_conn(auth.user_id) as conn:
        cur = await conn.execute(
            """
            select u.id::text as user_id, u.email, u.full_name, m.role, m.joined_at
            from public.organization_members m
            join public.users u on u.id = m.user_id
            where m.organization_id = %s::uuid
            order by m.joined_at asc
            """,
            (auth.organization_id,),
        )
        members = await cur.fetchall()
    return {
        "members": members,
        "roles": {r: sorted(list(perms)) for r, perms in ROLE_PERMISSIONS.items()},
    }


@router.post("/members")
async def add_member(payload: AddMemberReq, auth: CurrentAuth):
    require_permission(auth.role, "org.manage")
    if payload.role == "owner" and auth.role != "owner":
        raise HTTPException(status_code=403, detail="Only an owner can grant the owner role.")
    email = payload.email.lower().strip()
    async with db_conn(auth.user_id) as conn:
        ucur = await conn.execute("select id::text as id from public.users where email = %s", (email,))
        user = await ucur.fetchone()
        if not user:
            raise HTTPException(status_code=404, detail="No registered account found with that email. Ask the user to create an account first.")
        await conn.execute(
            """
            insert into public.organization_members (organization_id, user_id, role, invited_by)
            values (%s::uuid, %s::uuid, %s, %s::uuid)
            on conflict (organization_id, user_id) do update set role = excluded.role
            """,
            (auth.organization_id, user["id"], payload.role, auth.user_id),
        )
        await conn.execute(
            "insert into public.notification_preferences (organization_id, user_id) values (%s::uuid, %s::uuid) on conflict do nothing",
            (auth.organization_id, user["id"]),
        )
        await conn.execute(
            "insert into public.audit_logs (organization_id, actor_user_id, action, target, result) values (%s::uuid, %s::uuid, 'org.member_add', %s, %s)",
            (auth.organization_id, auth.user_id, email, payload.role),
        )
    return {"ok": True}


@router.patch("/members/{member_user_id}")
async def update_member_role(member_user_id: str, payload: UpdateRoleReq, auth: CurrentAuth):
    require_permission(auth.role, "org.manage")
    assert_uuid(member_user_id, "user_id")
    if payload.role == "owner" and auth.role != "owner":
        raise HTTPException(status_code=403, detail="Only an owner can assign owner role.")
    async with db_conn(auth.user_id) as conn:
        cur = await conn.execute(
            "select role from public.organization_members where organization_id = %s::uuid and user_id = %s::uuid",
            (auth.organization_id, member_user_id),
        )
        existing = await cur.fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Member not found.")
        if existing["role"] == "owner" and payload.role != "owner":
            owners_cur = await conn.execute(
                "select count(*) as cnt from public.organization_members where organization_id = %s::uuid and role = 'owner'",
                (auth.organization_id,),
            )
            if (await owners_cur.fetchone())["cnt"] <= 1:
                raise HTTPException(status_code=409, detail="Organization must retain at least one owner.")
        await conn.execute(
            "update public.organization_members set role = %s where organization_id = %s::uuid and user_id = %s::uuid",
            (payload.role, auth.organization_id, member_user_id),
        )
        await conn.execute(
            "insert into public.audit_logs (organization_id, actor_user_id, action, target, result) values (%s::uuid, %s::uuid, 'org.member_role', %s, %s)",
            (auth.organization_id, auth.user_id, member_user_id, payload.role),
        )
    return {"ok": True}


@router.delete("/members/{member_user_id}")
async def remove_member(member_user_id: str, auth: CurrentAuth):
    require_permission(auth.role, "org.manage")
    assert_uuid(member_user_id, "user_id")
    async with db_conn(auth.user_id) as conn:
        cur = await conn.execute(
            "select role from public.organization_members where organization_id = %s::uuid and user_id = %s::uuid",
            (auth.organization_id, member_user_id),
        )
        existing = await cur.fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Member not found.")
        if existing["role"] == "owner":
            owners_cur = await conn.execute(
                "select count(*) as cnt from public.organization_members where organization_id = %s::uuid and role = 'owner'",
                (auth.organization_id,),
            )
            if (await owners_cur.fetchone())["cnt"] <= 1:
                raise HTTPException(status_code=409, detail="Cannot remove the last organization owner.")
        await conn.execute(
            "delete from public.organization_members where organization_id = %s::uuid and user_id = %s::uuid",
            (auth.organization_id, member_user_id),
        )
        await conn.execute(
            "insert into public.audit_logs (organization_id, actor_user_id, action, target, result) values (%s::uuid, %s::uuid, 'org.member_remove', %s, 'succeeded')",
            (auth.organization_id, auth.user_id, member_user_id),
        )
    return {"ok": True}


@router.get("/audit-logs")
async def get_audit_logs(auth: CurrentAuth):
    async with db_conn(auth.user_id) as conn:
        cur = await conn.execute(
            """
            select a.id::text as id, a.action, a.target, a.result, a.metadata, a.created_at, u.email as actor_email
            from public.audit_logs a
            left join public.users u on u.id = a.actor_user_id
            where a.organization_id = %s::uuid
            order by a.created_at desc
            limit 200
            """,
            (auth.organization_id,),
        )
        return await cur.fetchall()


@router.get("/workspace-settings")
async def get_workspace_settings(auth: CurrentAuth):
    async with db_conn(auth.user_id) as conn:
        cur = await conn.execute(
            """
            select custom_domain, domain_verified, domain_verified_at, dormant_days,
                   allow_email_login, allow_google_login, require_password, updated_at
            from public.workspace_settings
            where organization_id = %s::uuid
            """,
            (auth.organization_id,),
        )
        row = await cur.fetchone()
        if row:
            return row
    return {
        "custom_domain": None,
        "domain_verified": False,
        "domain_verified_at": None,
        "dormant_days": 14,
        "allow_email_login": True,
        "allow_google_login": True,
        "require_password": True,
        "updated_at": None,
    }


@router.patch("/workspace-settings")
async def update_workspace_settings(payload: WorkspaceSettingsReq, auth: CurrentAuth):
    require_permission(auth.role, "org.manage")
    clean_domain = payload.custom_domain.strip().lower() if payload.custom_domain is not None else None
    if clean_domain == "":
        clean_domain = None

    domain_verified = None
    verified_at_sql = "public.workspace_settings.domain_verified_at"
    if payload.verify_domain and clean_domain:
        try:
            socket.getaddrinfo(clean_domain, 443)
            domain_verified = True
        except Exception:
            domain_verified = False

    custom_domain_set = "custom_domain" in payload.model_fields_set

    async with db_conn(auth.user_id) as conn:
        cur = await conn.execute(
            """
            insert into public.workspace_settings (
              organization_id, custom_domain, domain_verified, domain_verified_at,
              dormant_days, allow_email_login, allow_google_login, require_password, updated_by
            ) values (
              %s::uuid, %s::text, coalesce(%s::boolean, false), case when %s::boolean = true then now() else null end,
              coalesce(%s::int, 14), coalesce(%s::boolean, true), coalesce(%s::boolean, true), coalesce(%s::boolean, true), %s::uuid
            )
            on conflict (organization_id) do update
              set custom_domain = case when %s::boolean then excluded.custom_domain else public.workspace_settings.custom_domain end,
                  domain_verified = case when %s::boolean is not null then %s::boolean else (case when %s::boolean and excluded.custom_domain is distinct from public.workspace_settings.custom_domain then false else public.workspace_settings.domain_verified end) end,
                  domain_verified_at = case when %s::boolean = true then now() else public.workspace_settings.domain_verified_at end,
                  dormant_days = coalesce(%s::int, public.workspace_settings.dormant_days),
                  allow_email_login = coalesce(%s::boolean, public.workspace_settings.allow_email_login),
                  allow_google_login = coalesce(%s::boolean, public.workspace_settings.allow_google_login),
                  require_password = coalesce(%s::boolean, public.workspace_settings.require_password),
                  updated_by = %s::uuid,
                  updated_at = now()
            returning custom_domain, domain_verified, domain_verified_at, dormant_days,
                      allow_email_login, allow_google_login, require_password, updated_at
            """,
            (
                auth.organization_id, clean_domain, domain_verified, domain_verified,
                payload.dormant_days, payload.allow_email_login, payload.allow_google_login, payload.require_password, auth.user_id,
                custom_domain_set,
                domain_verified, domain_verified, custom_domain_set, domain_verified,
                payload.dormant_days, payload.allow_email_login, payload.allow_google_login, payload.require_password, auth.user_id,
            ),
        )
        row = await cur.fetchone()
    return row
