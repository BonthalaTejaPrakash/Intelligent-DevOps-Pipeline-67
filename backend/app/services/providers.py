from __future__ import annotations

import base64
import time
from datetime import datetime, timezone
from typing import Any
from urllib.parse import quote, urlencode, urlparse

import httpx
import redis.asyncio as aioredis
from fastapi import HTTPException

from app.config import Settings, get_settings

OAUTH_PROVIDERS: dict[str, dict[str, str]] = {
    "github": {
        "auth": "https://github.com/login/oauth/authorize",
        "token": "https://github.com/login/oauth/access_token",
        "scope": "read:user user:email repo workflow",
        "api": "https://api.github.com",
        "me": "/user",
        "category": "scm",
    },
    "gitlab": {
        "auth": "https://gitlab.com/oauth/authorize",
        "token": "https://gitlab.com/oauth/token",
        "scope": "read_api",
        "api": "https://gitlab.com/api/v4",
        "me": "/user",
        "category": "cicd",
    },
    "bitbucket": {
        "auth": "https://bitbucket.org/site/oauth2/authorize",
        "token": "https://bitbucket.org/site/oauth2/access_token",
        "scope": "account repository pipeline",
        "api": "https://api.bitbucket.org/2.0",
        "me": "/user",
        "category": "cicd",
    },
    "azure": {
        "auth": "https://login.microsoftonline.com/organizations/oauth2/v2.0/authorize",
        "token": "https://login.microsoftonline.com/organizations/oauth2/v2.0/token",
        "scope": "499b84ac-1321-427f-aa17-267ca6975798/.default offline_access",
        "api": "https://dev.azure.com",
        "me": "",
        "category": "cicd",
    },
    "gmail": {
        "auth": "https://accounts.google.com/o/oauth2/v2/auth",
        "token": "https://oauth2.googleapis.com/token",
        "scope": "openid email https://www.googleapis.com/auth/gmail.send",
        "api": "https://openidconnect.googleapis.com",
        "me": "/v1/userinfo",
        "category": "notification",
    },
}

GUIDED_PROVIDERS = {"jenkins", "circleci", "redis", "docker", "kubernetes"}
TOKEN_FALLBACK_PROVIDERS = {"github", "gitlab"}

ALL_CONNECTORS = [
    {"id": "github", "name": "GitHub", "category": "scm", "mode": "oauth", "description": "One-click OAuth & repository import"},
    {"id": "github_actions", "name": "GitHub Actions", "category": "cicd", "mode": "derived_github", "description": "Workflows, jobs, logs, dispatch & reruns via GitHub"},
    {"id": "jenkins", "name": "Jenkins", "category": "cicd", "mode": "guided", "description": "Jenkins controller jobs, build history & progressive logs"},
    {"id": "azure", "name": "Azure DevOps", "category": "cicd", "mode": "oauth", "description": "Microsoft Entra OAuth organizations, projects & builds"},
    {"id": "gitlab", "name": "GitLab", "category": "cicd", "mode": "oauth", "description": "GitLab projects, CI/CD pipelines & job traces"},
    {"id": "circleci", "name": "CircleCI", "category": "cicd", "mode": "guided", "description": "CircleCI account & pipeline integration"},
    {"id": "bitbucket", "name": "Bitbucket", "category": "cicd", "mode": "oauth", "description": "Bitbucket repositories & Pipelines execution history"},
    {"id": "redis", "name": "Redis", "category": "infrastructure", "mode": "guided", "description": "TLS/auth validated Redis cache & queue infrastructure"},
    {"id": "docker", "name": "Docker", "category": "infrastructure", "mode": "guided", "description": "Container Registry V2 catalog & artifact verification"},
    {"id": "kubernetes", "name": "Kubernetes", "category": "infrastructure", "mode": "guided", "description": "Scoped namespace cluster & pod health verification"},
]


def is_provider_configured(provider: str, settings: Settings | None = None) -> bool:
    s = settings or get_settings()
    if not s.connector_encryption_key:
        return False
    if provider == "github_actions":
        return bool(s.github_client_id and s.github_client_secret)
    if provider in OAUTH_PROVIDERS:
        prefix = provider.upper()
        cid = getattr(s, f"{prefix.lower()}_client_id", "")
        csec = getattr(s, f"{prefix.lower()}_client_secret", "")
        if provider == "azure" and not s.azure_organization:
            return False
        return bool(cid and csec)
    if provider == "circleci":
        return True  # Scoped token validated directly against https://circleci.com
    if provider == "docker":
        return bool(s.docker_url or True)
    if provider == "redis":
        return True  # Supports user-supplied Redis TLS host/port or REST URL
    if provider == "jenkins":
        return True  # Supports admin JENKINS_URL or guided HTTPS URL
    if provider == "kubernetes":
        return True  # Supports admin KUBERNETES_URL or guided HTTPS URL
    if provider == "telegram":
        return bool(s.telegram_bot_token and s.telegram_webhook_secret)
    return False


def _validate_https_url(raw_url: str, allow_redis_scheme: bool = False) -> str:
    parsed = urlparse(raw_url.strip())
    allowed_schemes = {"https", "rediss"} if allow_redis_scheme else {"https"}
    if parsed.scheme not in allowed_schemes or not parsed.netloc:
        raise HTTPException(status_code=400, detail=f"A valid {'HTTPS/rediss' if allow_redis_scheme else 'HTTPS'} endpoint URL is required.")
    if parsed.username or parsed.password:
        raise HTTPException(status_code=400, detail="Do not embed credentials directly in the endpoint URL.")
    return raw_url.strip().rstrip("/")


async def provider_fetch_json(url: str, token: str, method: str = "GET", headers: dict[str, str] | None = None, body: Any = None) -> Any:
    req_headers = {
        "User-Agent": "DevOps-Intelligence",
        "Accept": "application/json",
        "Authorization": f"Bearer {token}",
    }
    if headers:
        req_headers.update(headers)
    async with httpx.AsyncClient(timeout=15.0, follow_redirects=False) as client:
        resp = await client.request(method, url, headers=req_headers, json=body)
        if not resp.is_success:
            hint = " (check installation, permissions or quota)" if resp.status_code == 403 else ""
            raise HTTPException(status_code=502, detail=f"Provider returned HTTP {resp.status_code}{hint}.")
        return resp.json()


async def exchange_oauth_code(provider: str, params: dict[str, str], settings: Settings | None = None) -> dict[str, Any]:
    s = settings or get_settings()
    defn = OAUTH_PROVIDERS.get(provider)
    if not defn:
        raise HTTPException(status_code=404, detail="Unknown OAuth provider.")
    client_id = getattr(s, f"{provider}_client_id", "")
    client_secret = getattr(s, f"{provider}_client_secret", "")
    if not client_id or not client_secret:
        raise HTTPException(status_code=503, detail=f"{provider} OAuth credentials are not configured on the server.")

    form = dict(params)
    headers = {"Accept": "application/json"}
    if provider == "bitbucket":
        basic = base64.b64encode(f"{client_id}:{client_secret}".encode("utf-8")).decode("ascii")
        headers["Authorization"] = f"Basic {basic}"
    else:
        form["client_id"] = client_id
        form["client_secret"] = client_secret

    async with httpx.AsyncClient(timeout=15.0, follow_redirects=False) as client:
        resp = await client.post(defn["token"], data=form, headers=headers)
        data = resp.json() if resp.content else {}
        if not resp.is_success or not data.get("access_token"):
            raise HTTPException(status_code=401, detail="Provider authorization failed. Reconnect and verify callback configuration.")
        expires_in = data.get("expires_in")
        if expires_in:
            data["expires_at"] = int(time.time() * 1000) + int(expires_in) * 1000
        return data


async def fetch_oauth_identity(provider: str, access_token: str, settings: Settings | None = None) -> dict[str, Any]:
    s = settings or get_settings()
    defn = OAUTH_PROVIDERS[provider]
    if provider == "azure":
        org = quote(s.azure_organization, safe="")
        data = await provider_fetch_json(f"https://dev.azure.com/{org}/_apis/connectionData", access_token)
        user = data.get("authenticatedUser", {})
        return {
            "external_id": str(user.get("id", "")),
            "login": user.get("providerDisplayName") or user.get("customDisplayName") or "azure-user",
            "display_name": user.get("providerDisplayName"),
        }
    me = await provider_fetch_json(defn["api"] + defn["me"], access_token)
    if provider == "gmail" and not me.get("email_verified"):
        raise HTTPException(status_code=403, detail="Verify your Google account email before linking Gmail.")
    return {
        "external_id": str(me.get("id") or me.get("uuid") or me.get("sub") or ""),
        "login": me.get("login") or me.get("username") or me.get("display_name") or me.get("email") or "account",
        "display_name": me.get("name") or me.get("display_name") or me.get("email"),
        "avatar_url": me.get("avatar_url") or me.get("picture"),
    }


async def revoke_oauth_token(provider: str, token_data: dict[str, Any], settings: Settings | None = None) -> bool:
    s = settings or get_settings()
    client_id = getattr(s, f"{provider}_client_id", "")
    client_secret = getattr(s, f"{provider}_client_secret", "")
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            if provider == "github" and client_id and client_secret:
                basic = base64.b64encode(f"{client_id}:{client_secret}".encode("utf-8")).decode("ascii")
                resp = await client.request(
                    "DELETE",
                    f"https://api.github.com/applications/{quote(client_id, safe='')}/token",
                    headers={"Authorization": f"Basic {basic}", "User-Agent": "DevOps-Intelligence"},
                    json={"access_token": token_data.get("access_token")},
                )
                return resp.is_success
            if provider == "gitlab" and client_id and client_secret:
                resp = await client.post(
                    "https://gitlab.com/oauth/revoke",
                    data={
                        "client_id": client_id,
                        "client_secret": client_secret,
                        "token": token_data.get("refresh_token") or token_data.get("access_token"),
                    },
                )
                return resp.is_success
            if provider == "gmail":
                resp = await client.post(
                    "https://oauth2.googleapis.com/revoke",
                    data={"token": token_data.get("refresh_token") or token_data.get("access_token")},
                )
                return resp.is_success
    except Exception:
        return False
    return False


async def validate_guided_connection(provider: str, payload: dict[str, Any], settings: Settings | None = None) -> tuple[str, dict[str, Any]]:
    s = settings or get_settings()
    token = str(payload.get("token") or "").strip()
    username = str(payload.get("username") or "").strip()
    raw_url = str(payload.get("url") or "").strip()

    if provider == "redis":
        # Support either Redis host/port/TLS or HTTPS REST endpoint (/ping)
        host = str(payload.get("host") or "").strip()
        port = int(payload.get("port") or 6379)
        use_tls = bool(payload.get("tls", True))
        endpoint = raw_url or s.redis_connector_url
        if endpoint and endpoint.startswith("https://"):
            clean = _validate_https_url(endpoint)
            if not token:
                raise HTTPException(status_code=400, detail="Redis credential token is required.")
            async with httpx.AsyncClient(timeout=10.0) as client:
                r = await client.get(f"{clean}/ping", headers={"Authorization": f"Bearer {token}"})
                if not r.is_success or r.json().get("result") != "PONG":
                    raise HTTPException(status_code=400, detail="Redis HTTPS PING validation failed.")
            return urlparse(clean).netloc, {"mode": "rest", "url": clean, "token": token}
        if not host:
            if not endpoint:
                raise HTTPException(status_code=400, detail="Provide a Redis host or HTTPS endpoint.")
            parsed = urlparse(endpoint)
            host = parsed.hostname or ""
            port = parsed.port or port
            use_tls = parsed.scheme == "rediss"
        client = aioredis.Redis(
            host=host,
            port=port,
            username=username or None,
            password=token or None,
            ssl=use_tls,
            socket_connect_timeout=5.0,
            socket_timeout=5.0,
        )
        try:
            pong = await client.ping()
            if not pong:
                raise HTTPException(status_code=400, detail="Redis PING did not succeed.")
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Redis connection failed: {exc}") from exc
        finally:
            await client.aclose()
        return f"{host}:{port}", {"mode": "tcp", "host": host, "port": port, "tls": use_tls, "username": username, "token": token}

    if not token or len(token) > 16000:
        raise HTTPException(status_code=400, detail="A provider API credential is required.")

    if provider == "circleci":
        me = await provider_fetch_json("https://circleci.com/api/v2/me", token, headers={"Circle-Token": token})
        return str(me.get("login") or me.get("name") or "circleci"), {"token": token}

    if provider == "jenkins":
        base = _validate_https_url(raw_url or s.jenkins_url)
        if not username:
            raise HTTPException(status_code=400, detail="Enter your Jenkins username.")
        basic = base64.b64encode(f"{username}:{token}".encode("utf-8")).decode("ascii")
        async with httpx.AsyncClient(timeout=12.0, follow_redirects=False) as client:
            who_resp = await client.get(f"{base}/whoAmI/api/json", headers={"Authorization": f"Basic {basic}", "Accept": "application/json"})
            if not who_resp.is_success:
                raise HTTPException(status_code=400, detail=f"Jenkins validation returned HTTP {who_resp.status_code}.")
            who = who_resp.json()
            if not who.get("authenticated") or who.get("anonymous"):
                raise HTTPException(status_code=401, detail="Jenkins requires an authenticated identity.")
            jobs_resp = await client.get(f"{base}/api/json?tree=jobs[name]", headers={"Authorization": f"Basic {basic}", "Accept": "application/json"})
            if not jobs_resp.is_success:
                raise HTTPException(status_code=403, detail="Jenkins job discovery denied.")
        return str(who.get("name") or username), {"url": base, "username": username, "token": token}

    if provider == "docker":
        base = _validate_https_url(raw_url or s.docker_url or "https://registry-1.docker.io")
        auth_header = f"Basic {base64.b64encode(f'{username}:{token}'.encode('utf-8')).decode('ascii')}" if username else f"Bearer {token}"
        async with httpx.AsyncClient(timeout=12.0, follow_redirects=False) as client:
            resp = await client.get(f"{base}/v2/_catalog?n=1", headers={"Authorization": auth_header, "Accept": "application/json"})
            if not resp.is_success:
                raise HTTPException(status_code=400, detail=f"Docker registry returned HTTP {resp.status_code}.")
            body = resp.json()
            if not isinstance(body.get("repositories"), list):
                raise HTTPException(status_code=400, detail="Docker registry catalog unavailable.")
        return urlparse(base).netloc, {"url": base, "username": username, "token": token}

    if provider == "kubernetes":
        base = _validate_https_url(raw_url or s.kubernetes_url)
        ns = str(payload.get("namespace") or s.kubernetes_namespace or "default").strip()
        async with httpx.AsyncClient(timeout=12.0, follow_redirects=False) as client:
            resp = await client.get(
                f"{base}/api/v1/namespaces/{quote(ns, safe='')}/pods?limit=1",
                headers={"Authorization": f"Bearer {token}", "Accept": "application/json"},
            )
            if not resp.is_success:
                raise HTTPException(status_code=400, detail=f"Kubernetes API returned HTTP {resp.status_code}.")
            body = resp.json()
            if body.get("kind") != "PodList":
                raise HTTPException(status_code=400, detail="Kubernetes PodList validation failed.")
        return f"{urlparse(base).netloc}/{ns}", {"url": base, "namespace": ns, "token": token}

    if provider == "github":
        async with httpx.AsyncClient(timeout=12.0, follow_redirects=False) as client:
            resp = await client.get(
                "https://api.github.com/user",
                headers={
                    "Authorization": f"Bearer {token}",
                    "Accept": "application/vnd.github+json",
                    "User-Agent": "DevOps-Intelligence",
                },
            )
            if not resp.is_success:
                raise HTTPException(status_code=400, detail=f"GitHub token validation failed (HTTP {resp.status_code}).")
            me = resp.json()
            raw_scopes = resp.headers.get("X-OAuth-Scopes") or ""
            scopes = [item.strip() for item in raw_scopes.split(",") if item.strip()]
        return str(me.get("login") or me.get("name") or "github-user"), {
            "access_token": token,
            "token_type": "bearer",
            "scopes": scopes,
        }

    if provider == "gitlab":
        base = _validate_https_url(raw_url or "https://gitlab.com") if raw_url else "https://gitlab.com"
        async with httpx.AsyncClient(timeout=12.0, follow_redirects=False) as client:
            resp = await client.get(
                f"{base}/api/v4/user",
                headers={"Authorization": f"Bearer {token}", "Accept": "application/json"},
            )
            if not resp.is_success:
                raise HTTPException(status_code=400, detail=f"GitLab token validation failed (HTTP {resp.status_code}).")
            me = resp.json()
        return str(me.get("username") or me.get("name") or "gitlab-user"), {
            "url": base,
            "access_token": token,
            "token_type": "bearer",
        }

    raise HTTPException(status_code=404, detail="Unknown guided provider.")


async def discover_repositories(provider: str, token_data: dict[str, Any], page: int = 1, settings: Settings | None = None) -> list[dict[str, Any]]:
    s = settings or get_settings()
    if provider == "jenkins":
        base = token_data.get("url") or s.jenkins_url.rstrip("/")
        basic = base64.b64encode(f"{token_data['username']}:{token_data['token']}".encode("utf-8")).decode("ascii")
        start = (page - 1) * 30
        async with httpx.AsyncClient(timeout=12.0) as client:
            resp = await client.get(
                f"{base}/api/json?tree={quote(f'jobs[name,description,url,color]{{{start},{start+30}}}', safe='')}",
                headers={"Authorization": f"Basic {basic}", "Accept": "application/json"},
            )
            if not resp.is_success:
                raise HTTPException(status_code=502, detail=f"Jenkins discovery failed (HTTP {resp.status_code}).")
            jobs = resp.json().get("jobs", [])
        return [
            {
                "external_id": j["name"],
                "name": j["name"],
                "description": j.get("description") or "",
                "repository_url": j.get("url"),
                "branch": "main",
            }
            for j in jobs
            if j.get("color")
        ]

    access_token = token_data["access_token"]
    if provider == "azure":
        org = quote(s.azure_organization, safe="")
        data = await provider_fetch_json(
            f"https://dev.azure.com/{org}/_apis/projects?api-version=7.1&$top=30&$skip={(page - 1) * 30}",
            access_token,
        )
        return [
            {
                "external_id": str(p["id"]),
                "name": p["name"],
                "description": p.get("description") or "",
                "repository_url": f"https://dev.azure.com/{org}/{quote(p['name'], safe='')}",
                "branch": "main",
            }
            for p in data.get("value", [])
        ]

    urls = {
        "github": f"https://api.github.com/user/repos?per_page=30&sort=updated&page={page}",
        "gitlab": f"https://gitlab.com/api/v4/projects?membership=true&per_page=30&page={page}",
        "bitbucket": f"https://api.bitbucket.org/2.0/repositories?role=member&pagelen=30&page={page}",
    }
    raw = await provider_fetch_json(urls[provider], access_token)
    items = raw.get("values", raw) if isinstance(raw, dict) else raw
    out = []
    for r in items:
        branch = r.get("default_branch") or (r.get("mainbranch") or {}).get("name") or "main"
        out.append({
            "external_id": str(r.get("id") or r.get("uuid")),
            "name": r.get("full_name") or r.get("path_with_namespace"),
            "description": r.get("description") or "",
            "branch": branch,
            "repository_url": r.get("html_url") or r.get("web_url") or ((r.get("links") or {}).get("html") or {}).get("href"),
        })
    return out


def _normalize_status(raw_status: str | None) -> str:
    val = str(raw_status or "unknown").lower()
    mapping = {
        "success": "success",
        "succeeded": "success",
        "successful": "success",
        "passed": "success",
        "failure": "failed",
        "failed": "failed",
        "partiallysucceeded": "failed",
        "error": "failed",
        "unstable": "failed",
        "timed_out": "failed",
        "aborted": "cancelled",
        "canceled": "cancelled",
        "cancelled": "cancelled",
        "stopped": "cancelled",
        "in_progress": "running",
        "inprogress": "running",
        "running": "running",
        "building": "running",
        "pending": "queued",
        "queued": "queued",
        "notstarted": "queued",
    }
    return mapping.get(val, "unknown")


async def fetch_provider_runs(
    provider: str,
    repo: str,
    token_data: dict[str, Any],
    page: int = 1,
    cursor: str | None = None,
    settings: Settings | None = None,
) -> tuple[list[dict[str, Any]], str | None]:
    s = settings or get_settings()
    if provider == "jenkins":
        base = token_data.get("url") or s.jenkins_url.rstrip("/")
        basic = base64.b64encode(f"{token_data['username']}:{token_data['token']}".encode("utf-8")).decode("ascii")
        offset = (page - 1) * 50
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.get(
                f"{base}/job/{quote(repo, safe='')}/api/json?tree={quote(f'builds[number,timestamp,duration,result,building,url]{{{offset},{offset+50}}}', safe='')}",
                headers={"Authorization": f"Basic {basic}", "Accept": "application/json"},
            )
            if not resp.is_success:
                raise HTTPException(status_code=502, detail=f"Jenkins returned HTTP {resp.status_code}.")
            builds = resp.json().get("builds", [])
        runs = []
        for b in builds:
            ts = b.get("timestamp", 0) / 1000.0
            started = datetime.fromtimestamp(ts, tz=timezone.utc).isoformat()
            building = bool(b.get("building"))
            dur_ms = b.get("duration") or 0
            ended = None if building else datetime.fromtimestamp(ts + dur_ms / 1000.0, tz=timezone.utc).isoformat()
            runs.append({
                "external_id": str(b["number"]),
                "run_number": int(b["number"]),
                "pipeline": repo,
                "branch": "main",
                "commit_sha": None,
                "status": "running" if building else _normalize_status(b.get("result")),
                "started_at": started,
                "ended_at": ended,
                "duration_s": None if building else round(dur_ms / 1000.0, 2),
                "actor": None,
                "trigger_type": "jenkins",
                "source_url": b.get("url"),
            })
        return runs, None

    token = token_data["access_token"]
    if provider == "azure":
        org = quote(s.azure_organization, safe="")
        url = f"https://dev.azure.com/{org}/{quote(repo, safe='')}/_apis/build/builds?api-version=7.1&$top=50"
        if cursor:
            url += f"&continuationToken={quote(cursor, safe='')}"
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.get(url, headers={"Authorization": f"Bearer {token}"})
            if not resp.is_success:
                raise HTTPException(status_code=502, detail=f"Azure DevOps returned HTTP {resp.status_code}.")
            v = resp.json()
            next_cursor = resp.headers.get("x-ms-continuationtoken")
        runs = []
        for b in v.get("value", []):
            start_str = b.get("startTime") or b.get("queueTime")
            end_str = b.get("finishTime")
            dur = None
            if start_str and end_str:
                try:
                    dur = max(0.0, (datetime.fromisoformat(end_str.replace("Z", "+00:00")) - datetime.fromisoformat(start_str.replace("Z", "+00:00"))).total_seconds())
                except Exception:
                    dur = None
            runs.append({
                "external_id": str(b["id"]),
                "pipeline": (b.get("definition") or {}).get("name") or repo,
                "branch": b.get("sourceBranch"),
                "commit_sha": b.get("sourceVersion"),
                "status": _normalize_status(b.get("result") or b.get("status")),
                "started_at": start_str,
                "ended_at": end_str,
                "duration_s": dur,
                "actor": (b.get("requestedFor") or {}).get("displayName"),
                "trigger_type": b.get("reason"),
                "source_url": ((b.get("_links") or {}).get("web") or {}).get("href"),
            })
        return runs, next_cursor

    repo_path = "/".join(quote(p, safe="") for p in repo.split("/"))
    suffixes = {
        "github": f"/repos/{repo_path}/actions/runs?per_page=50&page={page}",
        "gitlab": f"/projects/{quote(repo, safe='')}/pipelines?per_page=50&page={page}",
        "bitbucket": f"/repositories/{repo_path}/pipelines/?pagelen=50&page={page}",
    }
    res = await provider_fetch_json(OAUTH_PROVIDERS[provider]["api"] + suffixes[provider], token)
    raw_rows = res.get("workflow_runs") or res.get("values") or (res if isinstance(res, list) else [])
    runs = []
    for r in raw_rows:
        st_raw = r.get("conclusion") or ((r.get("state") or {}).get("result") or {}).get("name") or (r.get("state") or {}).get("name") or r.get("status")
        start_str = r.get("run_started_at") or r.get("created_at") or r.get("created_on")
        end_str = r.get("completed_on") or (r.get("updated_at") if r.get("conclusion") else None)
        dur = r.get("duration_in_seconds")
        if dur is None and start_str and end_str:
            try:
                dur = max(0.0, (datetime.fromisoformat(end_str.replace("Z", "+00:00")) - datetime.fromisoformat(start_str.replace("Z", "+00:00"))).total_seconds())
            except Exception:
                dur = None
        runs.append({
            "external_id": str(r.get("id") or r.get("uuid")),
            "run_number": r.get("run_number"),
            "workflow_external_id": str(r["workflow_id"]) if r.get("workflow_id") is not None else None,
            "pipeline": r.get("name") or ((r.get("target") or {}).get("selector") or {}).get("pattern") or r.get("ref") or repo,
            "branch": r.get("head_branch") or r.get("ref") or ((r.get("target") or {}).get("ref_name")),
            "commit_sha": r.get("head_sha") or r.get("sha") or (((r.get("target") or {}).get("commit") or {}).get("hash")),
            "commit_message": (r.get("head_commit") or {}).get("message") or r.get("display_title"),
            "status": _normalize_status(st_raw),
            "started_at": start_str,
            "ended_at": end_str,
            "duration_s": dur,
            "actor": (r.get("actor") or {}).get("login") or (r.get("creator") or {}).get("display_name"),
            "trigger_type": r.get("event") or r.get("source"),
            "source_url": r.get("html_url") or r.get("web_url") or ((r.get("links") or {}).get("html") or {}).get("href"),
        })
    return runs, None
