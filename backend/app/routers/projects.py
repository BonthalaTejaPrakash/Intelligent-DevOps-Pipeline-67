from __future__ import annotations

from urllib.parse import quote

import httpx
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.db import db_conn
from app.deps import CurrentAuth
from app.security import assert_uuid, require_permission
from app.services.notifications import get_provider_token

router = APIRouter(prefix="/api/projects", tags=["projects"])


class ProjectUpdateReq(BaseModel):
    status: str | None = Field(default=None, pattern="^(Active|Paused|Rollback Required|Archived)$")
    priority: str | None = Field(default=None, pattern="^(Critical|High|Medium|Low)$")
    pinned: bool | None = None
    monitored: bool | None = None
    position: int | None = Field(default=None, ge=0)
    description: str | None = Field(default=None, max_length=1000)
    deployment_environment: str | None = Field(default=None, max_length=120)
    rollback_policy: str | None = Field(default=None, pattern="^(manual_approval|disabled)$")
    review: bool = False
    review_summary: str | None = Field(default=None, max_length=500)
    review_health: str = Field(default="healthy", pattern="^(healthy|attention|critical)$")


class OrderProjectsReq(BaseModel):
    ids: list[str] = Field(min_length=1, max_length=3000)


class RollbackReq(BaseModel):
    target_run_id: str
    target_environment: str = Field(default="production", min_length=1, max_length=120)
    confirm: bool


class ProjectCreateReq(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    repository: str = Field(min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=1000)
    priority: str = Field(default="Medium", pattern="^(Critical|High|Medium|Low)$")
    status: str = Field(default="Active", pattern="^(Active|Paused|Rollback Required|Archived)$")
    pinned: bool = False


@router.post("")
async def create_project(payload: ProjectCreateReq, auth: CurrentAuth):
    require_permission(auth.role, "projects.write")
    clean_name = payload.name.strip()
    clean_repo = payload.repository.strip()
    ext_id = f"manual:{clean_repo.lower()}"
    async with db_conn(auth.user_id) as conn:
        cur = await conn.execute(
            """
            insert into public.projects (
              organization_id, name, provider, external_id, description, branch, status, priority, pinned
            ) values (%s::uuid, %s, 'manual', %s, %s, 'main', %s, %s, %s)
            on conflict (organization_id, provider, external_id) do update
              set name = excluded.name, description = excluded.description, status = excluded.status,
                  priority = excluded.priority, pinned = excluded.pinned, updated_at = now()
            returning id::text as id
            """,
            (auth.organization_id, clean_name, ext_id, payload.description or clean_repo, payload.status, payload.priority, payload.pinned),
        )
        proj_id = (await cur.fetchone())["id"]
        await conn.execute(
            "insert into public.audit_logs (organization_id, actor_user_id, action, target, result) values (%s::uuid, %s::uuid, 'project.create', %s, 'succeeded')",
            (auth.organization_id, auth.user_id, clean_name),
        )
    return {"ok": True, "id": proj_id}


@router.get("")
async def list_projects(auth: CurrentAuth):
    async with db_conn(auth.user_id) as conn:
        cur = await conn.execute(
            """
            select p.id::text as id, p.name, p.provider, p.external_id, p.repository_url, p.description, p.branch,
                   p.status, p.priority, p.pinned, p.monitored, p.position, p.deployment_environment, p.rollback_policy,
                   p.reviewed_at, p.next_review_at,
                   (select max(r.started_at) from public.pipeline_runs r where r.project_id = p.id) as last_run_at,
                   (select max(r.started_at) from public.pipeline_runs r where r.project_id = p.id and r.status = 'success') as last_success_at,
                   (select max(r.started_at) from public.pipeline_runs r where r.project_id = p.id and r.status = 'failed') as last_failed_at,
                   (select count(*) from public.pipeline_runs r where r.project_id = p.id) as total_runs,
                   (select count(*) from public.pipeline_runs r where r.project_id = p.id and r.status = 'success') as successful_runs,
                   (select count(*) from public.pipeline_runs r where r.project_id = p.id and r.status = 'failed') as failed_runs
            from public.projects p
            where p.organization_id = %s::uuid
            order by p.pinned desc, p.position asc, p.name asc
            limit 1000
            """,
            (auth.organization_id,),
        )
        rows = await cur.fetchall()
    for r in rows:
        completed = (r["successful_runs"] or 0) + (r["failed_runs"] or 0)
        r["success_rate"] = round(r["successful_runs"] / completed, 4) if completed else None
        r["failure_rate"] = round(r["failed_runs"] / completed, 4) if completed else None
    return rows


@router.patch("/{project_id}")
async def update_project(project_id: str, payload: ProjectUpdateReq, auth: CurrentAuth):
    require_permission(auth.role, "projects.write")
    assert_uuid(project_id, "project_id")
    updates: list[str] = []
    params: list[object] = []

    for col in ("status", "priority", "pinned", "monitored", "position", "description", "deployment_environment", "rollback_policy"):
        val = getattr(payload, col)
        if val is not None:
            updates.append(f"{col} = %s")
            params.append(val)

    if payload.review:
        updates.append("reviewed_at = now()")

    async with db_conn(auth.user_id) as conn:
        if updates:
            updates.append("updated_at = now()")
            cur = await conn.execute(
                f"update public.projects set {', '.join(updates)} where organization_id = %s::uuid and id = %s::uuid returning id::text as id",
                (*params, auth.organization_id, project_id),
            )
            if not await cur.fetchone():
                raise HTTPException(status_code=404, detail="Project not found.")

        if payload.priority is not None:
            await conn.execute(
                """
                insert into public.project_priorities (organization_id, project_id, priority_group, updated_by)
                values (%s::uuid, %s::uuid, %s, %s::uuid)
                on conflict (organization_id, project_id) do update
                  set priority_group = excluded.priority_group, updated_by = excluded.updated_by, updated_at = now()
                """,
                (auth.organization_id, project_id, payload.priority, auth.user_id),
            )

        if payload.pinned is not None:
            if payload.pinned:
                await conn.execute(
                    "insert into public.pinned_projects (organization_id, project_id, user_id) values (%s::uuid, %s::uuid, %s::uuid) on conflict do nothing",
                    (auth.organization_id, project_id, auth.user_id),
                )
            else:
                await conn.execute(
                    "delete from public.pinned_projects where organization_id = %s::uuid and project_id = %s::uuid and user_id = %s::uuid",
                    (auth.organization_id, project_id, auth.user_id),
                )

        if payload.review:
            await conn.execute(
                """
                insert into public.project_reviews (organization_id, project_id, reviewer_id, summary, health_status)
                values (%s::uuid, %s::uuid, %s::uuid, %s, %s)
                """,
                (auth.organization_id, project_id, auth.user_id, payload.review_summary or "Verified review", payload.review_health),
            )
            await conn.execute(
                "update public.reminders set completed_at = now() where organization_id = %s::uuid and project_id = %s::uuid and completed_at is null",
                (auth.organization_id, project_id),
            )

    return {"ok": True}


@router.post("/order")
async def reorder_projects(payload: OrderProjectsReq, auth: CurrentAuth):
    require_permission(auth.role, "projects.write")
    for pid in payload.ids:
        assert_uuid(pid, "project_id")
    async with db_conn(auth.user_id) as conn:
        await conn.execute("select public.order_projects(%s::uuid, %s::uuid[])", (auth.organization_id, payload.ids))
    return {"ok": True}


@router.get("/{project_id}/rollback")
async def get_rollback_options(project_id: str, auth: CurrentAuth):
    assert_uuid(project_id, "project_id")
    async with db_conn(auth.user_id) as conn:
        pcur = await conn.execute(
            """
            select id::text as id, name, provider, branch, status, deployment_environment, rollback_policy
            from public.projects
            where organization_id = %s::uuid and id = %s::uuid
            """,
            (auth.organization_id, project_id),
        )
        project = await pcur.fetchone()
        if not project:
            raise HTTPException(status_code=404, detail="Project not found.")

        rcur = await conn.execute(
            """
            select id::text as id, external_id, pipeline, branch, commit_sha, started_at, ended_at, actor, source_url
            from public.pipeline_runs
            where organization_id = %s::uuid and project_id = %s::uuid and status = 'success' and commit_sha is not null
            order by started_at desc
            limit 20
            """,
            (auth.organization_id, project_id),
        )
        candidates = await rcur.fetchall()

        hcur = await conn.execute(
            """
            select h.id::text as id, h.target_version, h.target_environment, h.impact_summary, h.status, h.provider_response,
                   h.created_at, h.completed_at, u.email as initiated_by_email
            from public.rollback_history h
            left join public.users u on u.id = h.initiated_by
            where h.organization_id = %s::uuid and h.project_id = %s::uuid
            order by h.created_at desc
            limit 25
            """,
            (auth.organization_id, project_id),
        )
        history = await hcur.fetchall()

    return {
        "project": project,
        "supported": project["provider"] == "github" and project["rollback_policy"] != "disabled",
        "candidates": candidates,
        "history": history,
    }


@router.post("/{project_id}/rollback")
async def execute_rollback(project_id: str, payload: RollbackReq, auth: CurrentAuth):
    require_permission(auth.role, "projects.rollback")
    assert_uuid(project_id, "project_id")
    assert_uuid(payload.target_run_id, "target_run_id")
    if not payload.confirm:
        raise HTTPException(status_code=400, detail="Explicit confirmation is required to execute a rollback.")

    async with db_conn(auth.user_id) as conn:
        pcur = await conn.execute(
            "select id::text as id, name, provider, rollback_policy, deployment_environment from public.projects where organization_id = %s::uuid and id = %s::uuid",
            (auth.organization_id, project_id),
        )
        project = await pcur.fetchone()
        if not project:
            raise HTTPException(status_code=404, detail="Project not found.")
        if project["rollback_policy"] == "disabled":
            raise HTTPException(status_code=409, detail="Rollback policy is disabled for this project.")

        rcur = await conn.execute(
            "select id::text as id, external_id, pipeline, commit_sha, branch from public.pipeline_runs where organization_id = %s::uuid and project_id = %s::uuid and id = %s::uuid and status = 'success'",
            (auth.organization_id, project_id, payload.target_run_id),
        )
        run = await rcur.fetchone()
        if not run or not run["commit_sha"]:
            raise HTTPException(status_code=404, detail="Eligible successful deployment version with commit SHA not found.")

    if project["provider"] != "github":
        raise HTTPException(status_code=409, detail="Automated provider rollback dispatch currently supports GitHub repositories with GitHub Deployments/Actions.")

    token_data = await get_provider_token(auth.organization_id, "github")
    if not token_data:
        raise HTTPException(status_code=409, detail="Connect GitHub before executing a rollback.")

    repo_path = "/".join(quote(p, safe="") for p in project["name"].split("/"))
    # Create a real GitHub Deployment pointing at the verified historical commit SHA
    async with httpx.AsyncClient(timeout=15.0) as client:
        resp = await client.post(
            f"https://api.github.com/repos/{repo_path}/deployments",
            headers={"Authorization": f"Bearer {token_data['access_token']}", "User-Agent": "DevOps-Intelligence"},
            json={
                "ref": run["commit_sha"],
                "environment": payload.target_environment,
                "description": f"Rollback via DevOps Intelligence to run #{run['external_id']}",
                "auto_merge": False,
                "required_contexts": [],
            },
        )
    status_val = "accepted" if resp.is_success else "failed"
    provider_msg = f"GitHub Deployment HTTP {resp.status_code}"
    impact = f"Targets commit {run['commit_sha'][:8]} in environment '{payload.target_environment}'."

    async with db_conn(auth.user_id) as conn:
        await conn.execute(
            """
            insert into public.rollback_history (
              organization_id, project_id, initiated_by, target_run_id, target_version,
              target_environment, impact_summary, status, provider_response, completed_at
            ) values (%s::uuid, %s::uuid, %s::uuid, %s::uuid, %s, %s, %s, %s, %s, case when %s = 'accepted' then now() else null end)
            """,
            (
                auth.organization_id, project_id, auth.user_id, run["id"],
                run["commit_sha"], payload.target_environment, impact, status_val, provider_msg, status_val,
            ),
        )
        await conn.execute(
            "insert into public.audit_logs (organization_id, actor_user_id, action, target, result) values (%s::uuid, %s::uuid, 'project.rollback', %s, %s)",
            (auth.organization_id, auth.user_id, project_id, f"{status_val}:{run['commit_sha'][:8]}"),
        )
    if not resp.is_success:
        raise HTTPException(status_code=409, detail=f"GitHub declined rollback deployment ({provider_msg}). Verify repo deployment permissions.")
    return {"ok": True, "status": status_val, "target_version": run["commit_sha"], "provider_response": provider_msg}
