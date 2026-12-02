from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
from datetime import timedelta
from typing import Any
from urllib.parse import quote, urlencode

import httpx
from fastapi import APIRouter, BackgroundTasks, HTTPException, Query, Request, Response
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field

from app.config import get_settings
from app.db import db_conn
from app.deps import CurrentAuth
from app.security import (
    clear_secure_cookie,
    decrypt_secret,
    encrypt_secret,
    flow_cookie_name,
    pkce_challenge,
    random_token,
    require_permission,
    set_secure_cookie,
    utcnow,
)
from app.services.notifications import get_provider_token
from app.services.providers import (
    ALL_CONNECTORS,
    GUIDED_PROVIDERS,
    OAUTH_PROVIDERS,
    TOKEN_FALLBACK_PROVIDERS,
    discover_repositories,
    exchange_oauth_code,
    fetch_oauth_identity,
    is_provider_configured,
    revoke_oauth_token,
    validate_guided_connection,
)
from app.services.sync_worker import process_one_sync_job

router = APIRouter(prefix="/api", tags=["connectors"])


class GuidedValidateReq(BaseModel):
    url: str | None = None
    host: str | None = None
    port: int | None = 6379
    tls: bool = True
    namespace: str | None = None
    username: str | None = None
    token: str = ""


class SyncSelectionReq(BaseModel):
    ids: list[str] = Field(default_factory=list, max_length=300)
    page: int = Field(default=1, ge=1)
    import_all: bool = False


async def _store_integration(
    conn,
    org_id: str,
    provider: str,
    category: str,
    account_label: str,
    secret_payload: dict[str, Any],
    identity: dict[str, Any] | None = None,
    workspace_url: str | None = None,
    scopes: list[str] | None = None,
) -> str:
    cur = await conn.execute(
        """
        insert into public.integrations (organization_id, provider, category, status, account_label, workspace_url, scopes, verified_at, last_error)
        values (%s::uuid, %s, %s, 'connected', %s, %s, %s, now(), null)
        on conflict (organization_id, provider) do update
          set status = 'connected',
              account_label = excluded.account_label,
              workspace_url = excluded.workspace_url,
              scopes = excluded.scopes,
              verified_at = now(),
              last_error = null,
              updated_at = now()
        returning id::text as id
        """,
        (org_id, provider, category, account_label, workspace_url, scopes or []),
    )
    integration_id = (await cur.fetchone())["id"]

    await conn.execute(
        """
        insert into public.encrypted_credentials (integration_id, organization_id, provider, ciphertext)
        values (%s::uuid, %s::uuid, %s, %s)
        on conflict (organization_id, provider) do update
          set ciphertext = excluded.ciphertext, updated_at = now()
        """,
        (integration_id, org_id, provider, encrypt_secret(secret_payload)),
    )

    if identity and identity.get("external_id"):
        await conn.execute(
            """
            insert into public.integration_accounts (integration_id, organization_id, external_account_id, login, display_name, avatar_url)
            values (%s::uuid, %s::uuid, %s, %s, %s, %s)
            on conflict (integration_id, external_account_id) do update
              set login = excluded.login, display_name = excluded.display_name, avatar_url = excluded.avatar_url
            """,
            (
                integration_id, org_id, identity["external_id"], identity["login"],
                identity.get("display_name"), identity.get("avatar_url"),
            ),
        )
    return integration_id


@router.get("/connectors")
async def list_connectors(auth: CurrentAuth):
    settings = get_settings()
    async with db_conn(auth.user_id) as conn:
        icur = await conn.execute(
            """
            select i.id::text as id, i.provider, i.category, i.status, i.account_label, i.workspace_url,
                   i.verified_at, i.last_sync_at, i.last_error,
                   (select count(*) from public.projects p where p.organization_id = i.organization_id and p.provider = i.provider) as project_count
            from public.integrations i
            where i.organization_id = %s::uuid
            """,
            (auth.organization_id,),
        )
        connected = {r["provider"]: r for r in await icur.fetchall()}

    # GitHub Actions derives from GitHub authorization when GitHub is connected
    github_conn = connected.get("github")
    cards = []
    for item in ALL_CONNECTORS:
        pid = item["id"]
        conn_row = github_conn if pid == "github_actions" else connected.get(pid)
        cards.append({
            **item,
            "configured": is_provider_configured(pid, settings),
            "connected": bool(conn_row and conn_row["status"] == "connected"),
            "status": conn_row["status"] if conn_row else "disconnected",
            "account_label": conn_row["account_label"] if conn_row else None,
            "workspace_url": conn_row["workspace_url"] if conn_row else None,
            "verified_at": conn_row["verified_at"] if conn_row else None,
            "last_sync_at": conn_row["last_sync_at"] if conn_row else None,
            "last_error": conn_row["last_error"] if conn_row else None,
            "imported_count": int(conn_row["project_count"]) if conn_row else 0,
        })
    return cards


@router.get("/integrations")
async def list_raw_integrations(auth: CurrentAuth):
    async with db_conn(auth.user_id) as conn:
        cur = await conn.execute(
            """
            select id::text as id, provider, category, status, account_label, verified_at, last_sync_at, last_error
            from public.integrations
            where organization_id = %s::uuid
            order by provider asc
            """,
            (auth.organization_id,),
        )
        return await cur.fetchall()


@router.post("/connect/{provider}/start")
async def start_oauth(provider: str, response: Response, auth: CurrentAuth):
    require_permission(auth.role, "integrations.manage")
    if provider == "github_actions":
        provider = "github"
    defn = OAUTH_PROVIDERS.get(provider)
    if not defn:
        raise HTTPException(status_code=400, detail="Use guided validation for this provider.")
    settings = get_settings()
    if not is_provider_configured(provider, settings):
        raise HTTPException(status_code=503, detail=f"The administrator must configure {provider} OAuth credentials first.")

    state = random_token(24)
    verifier = random_token(32)
    callback = f"{settings.api_origin.rstrip('/')}/api/connect/{provider}/callback"
    flow_token = encrypt_secret({
        "org": auth.organization_id,
        "user_id": auth.user_id,
        "provider": provider,
        "state": state,
        "verifier": verifier,
        "expires": int((utcnow() + timedelta(minutes=10)).timestamp()),
    })
    set_secure_cookie(response, flow_cookie_name(), flow_token, 600)

    client_id = getattr(settings, f"{provider}_client_id")
    params: dict[str, str] = {
        "client_id": client_id,
        "redirect_uri": callback,
        "response_type": "code",
        "state": state,
    }
    if defn["scope"]:
        params["scope"] = defn["scope"]
    if provider != "bitbucket":
        params["code_challenge"] = pkce_challenge(verifier)
        params["code_challenge_method"] = "S256"
    if provider == "gmail":
        params["access_type"] = "offline"
        params["prompt"] = "consent"

    return {"url": f"{defn['auth']}?{urlencode(params)}"}


@router.get("/connect/{provider}/callback")
async def oauth_callback(
    provider: str,
    request: Request,
    auth: CurrentAuth,
    code: str | None = Query(default=None),
    state: str | None = Query(default=None),
):
    if provider == "github_actions":
        provider = "github"
    if provider not in OAUTH_PROVIDERS:
        raise HTTPException(status_code=404, detail="Unknown OAuth provider.")
    settings = get_settings()
    raw_flow = request.cookies.get(flow_cookie_name())
    if not raw_flow or not code or not state:
        msg = quote(
            f"OAuth for {provider} did not complete. Verify Callback URL is {settings.api_origin.rstrip('/')}/api/connect/{provider}/callback or use Configure Token."
        )
        redir = RedirectResponse(url=f"{settings.app_origin.rstrip('/')}/connectors?oauth_error={msg}", status_code=303)
        clear_secure_cookie(redir, flow_cookie_name())
        return redir
    flow = decrypt_secret(raw_flow)
    if (
        flow.get("org") != auth.organization_id
        or flow.get("provider") != provider
        or flow.get("state") != state
        or int(flow.get("expires", 0)) < int(utcnow().timestamp())
    ):
        msg = quote("OAuth state expired or mismatched. Try connecting again or use Configure Token.")
        redir = RedirectResponse(url=f"{settings.app_origin.rstrip('/')}/connectors?oauth_error={msg}", status_code=303)
        clear_secure_cookie(redir, flow_cookie_name())
        return redir

    callback = f"{settings.api_origin.rstrip('/')}/api/connect/{provider}/callback"
    token_params = {"grant_type": "authorization_code", "code": code, "redirect_uri": callback}
    if provider != "bitbucket":
        token_params["code_verifier"] = flow["verifier"]

    token_data = await exchange_oauth_code(provider, token_params, settings)
    identity = await fetch_oauth_identity(provider, token_data["access_token"], settings)

    raw_scope = str(token_data.get("scope") or OAUTH_PROVIDERS[provider].get("scope") or "")
    granted_scopes = [s.strip() for s in raw_scope.replace(",", " ").split() if s.strip()]

    async with db_conn(auth.user_id) as conn:
        await _store_integration(
            conn,
            auth.organization_id,
            provider,
            OAUTH_PROVIDERS[provider]["category"],
            identity["login"],
            token_data,
            identity=identity,
            scopes=granted_scopes,
        )
        await conn.execute(
            "insert into public.audit_logs (organization_id, actor_user_id, action, target, result) values (%s::uuid, %s::uuid, 'connector.connect', %s, 'succeeded')",
            (auth.organization_id, auth.user_id, provider),
        )

    dest = "/notifications" if provider == "gmail" else "/connectors"
    redir = RedirectResponse(url=f"{settings.app_origin.rstrip('/')}{dest}?connected={provider}", status_code=303)
    clear_secure_cookie(redir, flow_cookie_name())
    return redir


@router.post("/connect/{provider}/validate")
async def validate_guided(provider: str, payload: GuidedValidateReq, auth: CurrentAuth):
    require_permission(auth.role, "integrations.manage")
    if provider == "github_actions":
        provider = "github"
    if provider not in GUIDED_PROVIDERS and provider not in TOKEN_FALLBACK_PROVIDERS:
        raise HTTPException(status_code=404, detail="Unknown guided provider.")
    account_label, secret_payload = await validate_guided_connection(provider, payload.model_dump())
    granted_scopes = secret_payload.pop("scopes", None)
    if provider in OAUTH_PROVIDERS:
        category = OAUTH_PROVIDERS[provider]["category"]
    else:
        category = "infrastructure" if provider in ("redis", "docker", "kubernetes") else "cicd"
    workspace_url = secret_payload.get("url")
    async with db_conn(auth.user_id) as conn:
        await _store_integration(
            conn,
            auth.organization_id,
            provider,
            category,
            account_label,
            secret_payload,
            workspace_url=workspace_url,
            scopes=granted_scopes if isinstance(granted_scopes, list) else None,
        )
        await conn.execute(
            "insert into public.audit_logs (organization_id, actor_user_id, action, target, result) values (%s::uuid, %s::uuid, 'connector.validate', %s, 'succeeded')",
            (auth.organization_id, auth.user_id, provider),
        )
    return {"ok": True, "account_label": account_label}


@router.post("/connect/{provider}/disconnect")
async def disconnect_provider(provider: str, auth: CurrentAuth):
    require_permission(auth.role, "integrations.manage")
    if provider == "github_actions":
        provider = "github"
    revoked = False
    token_data = await get_provider_token(auth.organization_id, provider)
    if token_data and provider in ("github", "gitlab", "gmail"):
        revoked = await revoke_oauth_token(provider, token_data)
    async with db_conn(auth.user_id) as conn:
        await conn.execute(
            "delete from public.integrations where organization_id = %s::uuid and provider = %s",
            (auth.organization_id, provider),
        )
        await conn.execute(
            "insert into public.audit_logs (organization_id, actor_user_id, action, target, result) values (%s::uuid, %s::uuid, 'connector.disconnect', %s, 'succeeded')",
            (auth.organization_id, auth.user_id, provider),
        )
    return {"ok": True, "revoked": revoked}


@router.get("/connect/{provider}/repos")
async def list_provider_repos(provider: str, auth: CurrentAuth, page: int = Query(default=1, ge=1)):
    if provider == "github_actions":
        provider = "github"
    token_data = await get_provider_token(auth.organization_id, provider)
    if not token_data:
        raise HTTPException(status_code=409, detail=f"Connect {provider} first.")
    return await discover_repositories(provider, token_data, page=page)


@router.post("/connect/{provider}/sync")
async def sync_selected_repos(provider: str, payload: SyncSelectionReq, background_tasks: BackgroundTasks, auth: CurrentAuth):
    require_permission(auth.role, "integrations.manage")
    if provider == "github_actions":
        provider = "github"
    token_data = await get_provider_token(auth.organization_id, provider)
    if not token_data:
        raise HTTPException(status_code=409, detail=f"Connect {provider} first.")

    if payload.import_all:
        selected: list[dict[str, Any]] = []
        for p in range(1, 11):
            batch = await discover_repositories(provider, token_data, page=p)
            selected.extend(batch)
            if len(batch) < 30:
                break
    else:
        if not payload.ids:
            raise HTTPException(status_code=400, detail="Select at least one accessible repository.")
        repos = await discover_repositories(provider, token_data, page=payload.page)
        selected = [r for r in repos if r["external_id"] in set(payload.ids)]

    if not selected:
        raise HTTPException(status_code=400, detail="Select at least one accessible repository.")

    queued = 0
    async with db_conn(auth.user_id) as conn:
        icur = await conn.execute(
            "select id::text as id from public.integrations where organization_id = %s::uuid and provider = %s",
            (auth.organization_id, provider),
        )
        integ = await icur.fetchone()
        integ_id = integ["id"] if integ else None

        for repo in selected:
            rcur = await conn.execute(
                """
                insert into public.repositories (
                  organization_id, integration_id, provider, external_id, full_name, description, default_branch, web_url
                ) values (%s::uuid, %s::uuid, %s, %s, %s, %s, %s, %s)
                on conflict (organization_id, provider, external_id) do update
                  set full_name = excluded.full_name, description = excluded.description, default_branch = excluded.default_branch, updated_at = now()
                returning id::text as id
                """,
                (
                    auth.organization_id, integ_id, provider, repo["external_id"],
                    repo["name"], repo.get("description"), repo.get("branch") or "main", repo.get("repository_url"),
                ),
            )
            repo_id = (await rcur.fetchone())["id"]

            pcur = await conn.execute(
                """
                insert into public.projects (
                  organization_id, repository_id, name, provider, external_id, repository_url, description, branch
                ) values (%s::uuid, %s::uuid, %s, %s, %s, %s, %s, %s)
                on conflict (organization_id, provider, external_id) do update
                  set name = excluded.name, description = excluded.description, branch = excluded.branch, updated_at = now()
                returning id::text as id
                """,
                (
                    auth.organization_id, repo_id, repo["name"], provider, repo["external_id"],
                    repo.get("repository_url"), repo.get("description"), repo.get("branch") or "main",
                ),
            )
            project_id = (await pcur.fetchone())["id"]

            jcur = await conn.execute(
                """
                insert into public.sync_jobs (organization_id, provider, repo, project_id, phase)
                values (%s::uuid, %s, %s, %s::uuid, %s)
                on conflict do nothing
                returning id
                """,
                (auth.organization_id, provider, repo["name"], project_id, "workflows" if provider == "github" else "runs"),
            )
            if await jcur.fetchone():
                queued += 1

    # Kick off initial background sync pass without blocking HTTP response
    background_tasks.add_task(process_one_sync_job)
    return {"queued": queued, "imported": len(selected)}


@router.post("/connect/{provider}/sync-now")
async def trigger_provider_sync_now(provider: str, background_tasks: BackgroundTasks, auth: CurrentAuth):
    require_permission(auth.role, "integrations.manage")
    if provider == "github_actions":
        provider = "github"
    token_data = await get_provider_token(auth.organization_id, provider)
    if not token_data:
        raise HTTPException(status_code=409, detail=f"Connect {provider} first.")

    queued = 0
    async with db_conn(auth.user_id) as conn:
        pcur = await conn.execute(
            """
            select id::text as id, name
            from public.projects
            where organization_id = %s::uuid and provider = %s and monitored = true and status = 'Active'
            limit 200
            """,
            (auth.organization_id, provider),
        )
        projects = await pcur.fetchall()
        for proj in projects:
            jcur = await conn.execute(
                """
                insert into public.sync_jobs (organization_id, provider, repo, project_id, phase)
                values (%s::uuid, %s, %s, %s::uuid, %s)
                on conflict do nothing
                returning id
                """,
                (auth.organization_id, provider, proj["name"], proj["id"], "workflows" if provider == "github" else "runs"),
            )
            if await jcur.fetchone():
                queued += 1
        await conn.execute(
            "insert into public.audit_logs (organization_id, actor_user_id, action, target, result) values (%s::uuid, %s::uuid, 'connector.sync_now', %s, %s)",
            (auth.organization_id, auth.user_id, provider, f"queued:{queued}"),
        )
    if queued:
        background_tasks.add_task(process_one_sync_job)
    return {"ok": True, "queued": queued, "projects": len(projects)}


@router.post("/connect/{provider}/test")
async def test_connector_connection(provider: str, auth: CurrentAuth):
    require_permission(auth.role, "integrations.manage")
    effective = "github" if provider == "github_actions" else provider
    settings = get_settings()
    token_data = await get_provider_token(auth.organization_id, effective)
    if not token_data:
        raise HTTPException(status_code=409, detail=f"{provider} is not connected.")

    ok = False
    detail = "Verified"
    try:
        if effective in OAUTH_PROVIDERS:
            ident = await fetch_oauth_identity(effective, token_data["access_token"], settings)
            ok = bool(ident.get("login"))
            detail = f"Verified account {ident.get('login')}"
        elif effective == "telegram":
            if not settings.telegram_bot_token:
                raise HTTPException(status_code=503, detail="TELEGRAM_BOT_TOKEN is not configured.")
            async with httpx.AsyncClient(timeout=10.0) as client:
                r = await client.get(f"https://api.telegram.org/bot{settings.telegram_bot_token}/getMe")
                ok = r.is_success and bool(r.json().get("ok"))
                detail = f"Bot reachable ({r.status_code})"
        elif effective in GUIDED_PROVIDERS:
            label, _ = await validate_guided_connection(effective, token_data, settings)
            ok = True
            detail = f"Verified {label}"
    except HTTPException as exc:
        async with db_conn(auth.user_id) as conn:
            await conn.execute(
                "update public.integrations set last_error = %s, updated_at = now() where organization_id = %s::uuid and provider = %s",
                (str(exc.detail)[:300], auth.organization_id, effective),
            )
        raise
    except Exception as exc:
        msg = str(exc)[:300]
        async with db_conn(auth.user_id) as conn:
            await conn.execute(
                "update public.integrations set last_error = %s, updated_at = now() where organization_id = %s::uuid and provider = %s",
                (msg, auth.organization_id, effective),
            )
        raise HTTPException(status_code=502, detail=f"Connection test failed: {msg}") from exc

    async with db_conn(auth.user_id) as conn:
        await conn.execute(
            "update public.integrations set status = 'connected', verified_at = now(), last_error = null, updated_at = now() where organization_id = %s::uuid and provider = %s",
            (auth.organization_id, effective),
        )
    return {"ok": ok, "detail": detail}


@router.get("/connect/{provider}/details")
async def get_connector_details(provider: str, auth: CurrentAuth):
    effective = "github" if provider == "github_actions" else provider
    settings = get_settings()
    async with db_conn(auth.user_id) as conn:
        icur = await conn.execute(
            """
            select id::text as id, provider, category, status, account_label, workspace_url,
                   scopes, verified_at, last_sync_at, last_error
            from public.integrations
            where organization_id = %s::uuid and provider = %s
            """,
            (auth.organization_id, effective),
        )
        integ = await icur.fetchone()
        if not integ:
            raise HTTPException(status_code=404, detail=f"{provider} is not connected.")
        pcur = await conn.execute(
            "select count(*) as cnt from public.projects where organization_id = %s::uuid and provider = %s",
            (auth.organization_id, effective),
        )
        proj_count = (await pcur.fetchone())["cnt"]
        jcur = await conn.execute(
            """
            select id::text as id, repo, phase, state, last_error, available_at
            from public.sync_jobs
            where organization_id = %s::uuid and provider = %s
            order by available_at desc
            limit 10
            """,
            (auth.organization_id, effective),
        )
        jobs = await jcur.fetchall()

    oauth_defn = OAUTH_PROVIDERS.get(effective)
    webhook_url = f"{settings.api_origin.rstrip('/')}/api/github/webhook" if effective == "github" else None
    return {
        "integration": integ,
        "project_count": proj_count,
        "required_scopes": oauth_defn["scope"].split() if oauth_defn and oauth_defn.get("scope") else [],
        "webhook_url": webhook_url,
        "webhook_configured": bool(settings.github_webhook_secret) if effective == "github" else False,
        "recent_jobs": jobs,
    }


@router.get("/jobs")
async def list_sync_jobs(auth: CurrentAuth):
    async with db_conn(auth.user_id) as conn:
        cur = await conn.execute(
            """
            select id::text as id, provider, repo, phase, page, state, tries, last_error, available_at
            from public.sync_jobs
            where organization_id = %s::uuid
            order by available_at desc
            limit 100
            """,
            (auth.organization_id,),
        )
        return await cur.fetchall()


@router.post("/github/webhook")
async def github_webhook(request: Request, background_tasks: BackgroundTasks):
    settings = get_settings()
    sig = request.headers.get("X-Hub-Signature-256") or ""
    delivery = request.headers.get("X-GitHub-Delivery") or ""
    if not settings.github_webhook_secret or not sig.startswith("sha256=") or not delivery or len(delivery) > 100:
        raise HTTPException(status_code=403, detail="Webhook verification failed.")
    raw = await request.body()
    if len(raw) > 2_000_000:
        raise HTTPException(status_code=413, detail="Payload too large.")
    expected = "sha256=" + hmac.new(settings.github_webhook_secret.encode("utf-8"), raw, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, sig):
        raise HTTPException(status_code=403, detail="Webhook signature mismatch.")
    payload = json.loads(raw.decode("utf-8"))
    repo_id = (payload.get("repository") or {}).get("id")
    if repo_id:
        async with db_conn() as conn:
            rcur = await conn.execute(
                "insert into public.webhook_receipts (id, provider) values (%s, 'github') on conflict do nothing returning id",
                (delivery,),
            )
            if await rcur.fetchone():
                await conn.execute(
                    """
                    insert into public.sync_jobs (organization_id, provider, repo, project_id, phase)
                    select p.organization_id, 'github', p.name, p.id, 'runs'
                    from public.projects p
                    where p.provider = 'github' and p.external_id = %s and p.monitored = true and p.status = 'Active'
                    on conflict do nothing
                    """,
                    (str(repo_id),),
                )
        background_tasks.add_task(process_one_sync_job)
    return {"ok": True}


@router.post("/telegram/start")
async def start_telegram_link(auth: CurrentAuth):
    require_permission(auth.role, "notifications.manage")
    settings = get_settings()
    if not settings.telegram_bot_token or not settings.telegram_webhook_secret:
        raise HTTPException(status_code=503, detail="Configure TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET on the server.")
    async with httpx.AsyncClient(timeout=12.0) as client:
        resp = await client.get(f"https://api.telegram.org/bot{settings.telegram_bot_token}/getMe")
        data = resp.json()
        if not resp.is_success or not data.get("ok"):
            raise HTTPException(status_code=502, detail="Telegram Bot API check failed.")
        username = data["result"]["username"]

    code = random_token(24)
    async with db_conn(auth.user_id) as conn:
        await conn.execute(
            "insert into public.telegram_links (code, organization_id, user_id, expires_at) values (%s, %s::uuid, %s::uuid, now() + interval '10 minutes')",
            (code, auth.organization_id, auth.user_id),
        )
    return {"url": f"https://t.me/{username}?start={code}"}


@router.post("/telegram/hook")
async def telegram_webhook(request: Request):
    settings = get_settings()
    if not settings.telegram_webhook_secret or request.headers.get("X-Telegram-Bot-Api-Secret-Token") != settings.telegram_webhook_secret:
        raise HTTPException(status_code=403, detail="Webhook authorization required.")
    body = await request.json()
    msg = body.get("message") or {}
    text = (msg.get("text") or "").strip()
    if text.startswith("/start ") and (msg.get("chat") or {}).get("type") == "private":
        code = text.split(" ", 1)[1].strip()
        async with db_conn() as conn:
            cur = await conn.execute(
                "delete from public.telegram_links where code = %s and expires_at > now() returning organization_id::text as org_id",
                (code,),
            )
            link = await cur.fetchone()
            if link:
                chat_id = msg["chat"]["id"]
                label = (msg.get("from") or {}).get("username") or (msg.get("from") or {}).get("first_name") or "Private chat"
                await _store_integration(conn, link["org_id"], "telegram", "notification", label, {"chat_id": chat_id})
    return {"ok": True}


@router.post("/telegram/disconnect")
async def disconnect_telegram(auth: CurrentAuth):
    require_permission(auth.role, "notifications.manage")
    async with db_conn(auth.user_id) as conn:
        await conn.execute(
            "delete from public.integrations where organization_id = %s::uuid and provider = 'telegram'",
            (auth.organization_id,),
        )
    return {"ok": True}
