from __future__ import annotations

import json
import uuid
from datetime import datetime, timezone
from urllib.parse import quote

import httpx
from fastapi import APIRouter, BackgroundTasks, HTTPException, Query
from pydantic import BaseModel, Field

from app.db import db_conn
from app.deps import CurrentAuth
from app.security import assert_uuid, require_permission
from app.services.notifications import get_provider_token
from app.services.sync_worker import process_one_execution

router = APIRouter(prefix="/api", tags=["customization"])


class SelectionSaveReq(BaseModel):
    profile_name: str = Field(default="default", min_length=1, max_length=80)
    pipeline_ids: list[str] = Field(default_factory=list, max_length=5000)
    capacity_limit: int = Field(default=50, ge=1, le=10000)
    max_concurrency: int = Field(default=1, ge=1, le=10)


class WorkflowPatchReq(BaseModel):
    priority: str | None = Field(default=None, pattern="^(Critical|High|Medium|Low)$")
    selected_for_monitoring: bool | None = None
    enabled: bool | None = None
    position: int | None = Field(default=None, ge=0)


class ExecutionBatchReq(BaseModel):
    ids: list[str] = Field(min_length=1, max_length=50)
    scheduled_at: str | None = None
    concurrency: int = Field(default=1, ge=1, le=4)
    confirm: bool


class SingleExecuteReq(BaseModel):
    action: str = Field(pattern="^(dispatch|rerun|cancel)$")
    id: str
    ref: str | None = Field(default=None, max_length=255)
    confirm: bool


class WorkflowBulkReq(BaseModel):
    ids: list[str] = Field(min_length=1, max_length=5000)
    selected_for_monitoring: bool | None = None
    enabled: bool | None = None
    priority: str | None = Field(default=None, pattern="^(Critical|High|Medium|Low)$")


class WorkflowOrderReq(BaseModel):
    ids: list[str] = Field(min_length=1, max_length=5000)


class BulkRunActionReq(BaseModel):
    action: str = Field(pattern="^(rerun|cancel)$")
    workflow_ids: list[str] = Field(min_length=1, max_length=50)
    confirm: bool


@router.get("/workflows")
async def list_workflows(
    auth: CurrentAuth,
    search: str | None = Query(default=None),
    project_id: str | None = Query(default=None),
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=500, ge=1, le=5000),
):
    conditions = ["w.organization_id = %s::uuid"]
    params: list[object] = [auth.organization_id]
    if project_id:
        assert_uuid(project_id, "project_id")
        conditions.append("w.project_id = %s::uuid")
        params.append(project_id)
    if search:
        q = f"%{search.strip()}%"
        conditions.append("(w.name ilike %s or p.name ilike %s)")
        params.extend([q, q])
    where_sql = " and ".join(conditions)

    async with db_conn(auth.user_id) as conn:
        tcur = await conn.execute(
            f"select count(*) as total from public.pipelines w join public.projects p on p.id = w.project_id where {where_sql}",
            tuple(params),
        )
        total = (await tcur.fetchone())["total"]
        cur = await conn.execute(
            f"""
            select w.id::text as id, w.project_id::text as project_id, w.external_id, w.name, w.path,
                   w.provider, w.enabled, w.selected_for_monitoring, w.priority, w.position,
                   p.name as project_name, p.branch as default_branch, p.status as project_status
            from public.pipelines w
            join public.projects p on p.id = w.project_id
            where {where_sql}
            order by w.position asc, w.name asc
            limit %s offset %s
            """,
            (*params, limit, offset),
        )
        items = await cur.fetchall()
    return {"items": items, "total": total, "offset": offset, "limit": limit}


@router.patch("/workflows/{workflow_id}")
async def update_workflow(workflow_id: str, payload: WorkflowPatchReq, auth: CurrentAuth):
    require_permission(auth.role, "pipelines.customize")
    assert_uuid(workflow_id, "workflow_id")
    updates = []
    params: list[object] = []
    if payload.priority is not None:
        updates.append("priority = %s")
        params.append(payload.priority)
    if payload.selected_for_monitoring is not None:
        updates.append("selected_for_monitoring = %s")
        params.append(payload.selected_for_monitoring)
    if payload.enabled is not None:
        updates.append("enabled = %s")
        params.append(payload.enabled)
    if payload.position is not None:
        updates.append("position = %s")
        params.append(payload.position)
    if not updates:
        return {"ok": True}
    updates.append("updated_at = now()")
    async with db_conn(auth.user_id) as conn:
        await conn.execute(
            f"update public.pipelines set {', '.join(updates)} where organization_id = %s::uuid and id = %s::uuid",
            (*params, auth.organization_id, workflow_id),
        )
    return {"ok": True}


@router.post("/workflows/bulk")
async def bulk_update_workflows(payload: WorkflowBulkReq, auth: CurrentAuth):
    require_permission(auth.role, "pipelines.customize")
    for wid in payload.ids:
        assert_uuid(wid, "workflow_id")
    updates: list[str] = []
    params: list[object] = []
    if payload.selected_for_monitoring is not None:
        updates.append("selected_for_monitoring = %s")
        params.append(payload.selected_for_monitoring)
    if payload.enabled is not None:
        updates.append("enabled = %s")
        params.append(payload.enabled)
    if payload.priority is not None:
        updates.append("priority = %s")
        params.append(payload.priority)
    if not updates:
        return {"ok": True, "updated": 0}
    updates.append("updated_at = now()")
    async with db_conn(auth.user_id) as conn:
        cur = await conn.execute(
            f"update public.pipelines set {', '.join(updates)} where organization_id = %s::uuid and id = any(%s::uuid[])",
            (*params, auth.organization_id, payload.ids),
        )
    return {"ok": True, "updated": cur.rowcount}


@router.post("/workflows/order")
async def reorder_workflows(payload: WorkflowOrderReq, auth: CurrentAuth):
    require_permission(auth.role, "pipelines.customize")
    for wid in payload.ids:
        assert_uuid(wid, "workflow_id")
    async with db_conn(auth.user_id) as conn:
        await conn.execute(
            """
            update public.pipelines as pl
            set position = ord.pos - 1, updated_at = now()
            from unnest(%s::uuid[]) with ordinality as ord(id, pos)
            where pl.organization_id = %s::uuid and pl.id = ord.id
            """,
            (payload.ids, auth.organization_id),
        )
    return {"ok": True}


@router.get("/selection-profiles")
async def list_selection_profiles(auth: CurrentAuth):
    async with db_conn(auth.user_id) as conn:
        cur = await conn.execute(
            """
            select id::text as id, profile_name, cardinality(pipeline_ids) as selected_count,
                   pipeline_ids::text[] as pipeline_ids, capacity_limit, max_concurrency, is_active, updated_at
            from public.custom_pipeline_selections
            where organization_id = %s::uuid and user_id = %s::uuid
            order by updated_at desc
            """,
            (auth.organization_id, auth.user_id),
        )
        return await cur.fetchall()


@router.post("/selection-profiles")
async def save_selection_profile(payload: SelectionSaveReq, auth: CurrentAuth):
    require_permission(auth.role, "pipelines.customize")
    for pid in payload.pipeline_ids:
        assert_uuid(pid, "pipeline_id")
    async with db_conn(auth.user_id) as conn:
        await conn.execute(
            """
            insert into public.custom_pipeline_selections (
              organization_id, user_id, profile_name, pipeline_ids, capacity_limit, max_concurrency, is_active
            ) values (%s::uuid, %s::uuid, %s, %s::uuid[], %s, %s, true)
            on conflict (organization_id, user_id, profile_name) do update
              set pipeline_ids = excluded.pipeline_ids,
                  capacity_limit = excluded.capacity_limit,
                  max_concurrency = excluded.max_concurrency,
                  is_active = true,
                  updated_at = now()
            """,
            (auth.organization_id, auth.user_id, payload.profile_name.strip(), payload.pipeline_ids, payload.capacity_limit, payload.max_concurrency),
        )
    return {"ok": True, "selected_count": len(payload.pipeline_ids)}


@router.delete("/selection-profiles/{profile_name}")
async def delete_selection_profile(profile_name: str, auth: CurrentAuth):
    require_permission(auth.role, "pipelines.customize")
    async with db_conn(auth.user_id) as conn:
        await conn.execute(
            "delete from public.custom_pipeline_selections where organization_id = %s::uuid and user_id = %s::uuid and profile_name = %s",
            (auth.organization_id, auth.user_id, profile_name),
        )
    return {"ok": True}


@router.get("/execution-queue")
async def list_execution_queue(auth: CurrentAuth):
    async with db_conn(auth.user_id) as conn:
        cur = await conn.execute(
            """
            select r.id::text as id, r.state, r.detail, r.branch, r.updated_at,
                   w.name as workflow_name, p.name as project_name,
                   b.id::text as batch_id, b.scheduled_at, b.concurrency
            from public.execution_requests r
            join public.pipelines w on w.id = r.workflow_id
            join public.projects p on p.id = w.project_id
            join public.execution_batches b on b.id = r.batch_id
            where b.organization_id = %s::uuid
            order by r.updated_at desc
            limit 100
            """,
            (auth.organization_id,),
        )
        return await cur.fetchall()


@router.post("/execution-queue")
async def enqueue_execution_batch(payload: ExecutionBatchReq, background_tasks: BackgroundTasks, auth: CurrentAuth):
    require_permission(auth.role, "pipelines.execute")
    if not payload.confirm:
        raise HTTPException(status_code=400, detail="Explicit confirmation is required before queuing bulk executions.")
    for wid in payload.ids:
        assert_uuid(wid, "workflow_id")
    sched = datetime.fromisoformat(payload.scheduled_at.replace("Z", "+00:00")) if payload.scheduled_at else datetime.now(timezone.utc)
    batch_id = str(uuid.uuid4())

    async with db_conn(auth.user_id) as conn:
        wcur = await conn.execute(
            """
            select w.id::text as id, p.branch
            from public.pipelines w
            join public.projects p on p.id = w.project_id
            where w.id = any(%s::uuid[])
              and w.organization_id = %s::uuid
              and p.status = 'Active'
              and p.provider = 'github'
              and w.enabled = true
            """,
            (payload.ids, auth.organization_id),
        )
        eligible = await wcur.fetchall()
        if len(eligible) != len(payload.ids):
            raise HTTPException(status_code=409, detail="One or more selected workflows are disabled, paused, or not GitHub Actions workflows.")

        await conn.execute(
            """
            insert into public.execution_batches (id, organization_id, created_by, scheduled_at, concurrency, confirmed_by_user)
            values (%s::uuid, %s::uuid, %s::uuid, %s, %s, true)
            """,
            (batch_id, auth.organization_id, auth.user_id, sched, payload.concurrency),
        )
        for wf in eligible:
            await conn.execute(
                """
                insert into public.execution_requests (batch_id, organization_id, workflow_id, branch, state)
                values (%s::uuid, %s::uuid, %s::uuid, %s, 'queued')
                """,
                (batch_id, auth.organization_id, wf["id"], wf["branch"] or "main"),
            )
        await conn.execute(
            "insert into public.audit_logs (organization_id, actor_user_id, action, target, result, metadata) values (%s::uuid, %s::uuid, 'execution.batch_queue', %s, 'queued', %s::jsonb)",
            (auth.organization_id, auth.user_id, batch_id, json.dumps({"count": len(eligible), "concurrency": payload.concurrency})),
        )
    background_tasks.add_task(process_one_execution)
    return {"ok": True, "batch_id": batch_id, "queued": len(eligible)}


@router.post("/execute")
async def execute_single(payload: SingleExecuteReq, auth: CurrentAuth):
    require_permission(auth.role, "pipelines.execute")
    if not payload.confirm:
        raise HTTPException(status_code=400, detail="Explicit confirmation is required.")
    assert_uuid(payload.id, "target_id")
    is_dispatch = payload.action == "dispatch"

    async with db_conn(auth.user_id) as conn:
        if is_dispatch:
            cur = await conn.execute(
                """
                select w.id::text as id, w.external_id, w.enabled, p.provider, p.name as repo_name, p.branch, p.status as project_status
                from public.pipelines w
                join public.projects p on p.id = w.project_id
                where w.organization_id = %s::uuid and w.id = %s::uuid
                """,
                (auth.organization_id, payload.id),
            )
        else:
            cur = await conn.execute(
                """
                select r.id::text as id, r.external_id, r.status as run_status, p.provider, p.name as repo_name, p.branch, p.status as project_status
                from public.pipeline_runs r
                join public.projects p on p.id = r.project_id
                where r.organization_id = %s::uuid and r.id = %s::uuid
                """,
                (auth.organization_id, payload.id),
            )
        target = await cur.fetchone()
        if not target or target["provider"] != "github" or target["project_status"] != "Active":
            raise HTTPException(status_code=409, detail="An active GitHub project is required.")
        if is_dispatch and not target["enabled"]:
            raise HTTPException(status_code=409, detail="Workflow is disabled.")
        if payload.action == "rerun" and target["run_status"] != "failed":
            raise HTTPException(status_code=409, detail="Only failed runs can be retried.")
        if payload.action == "cancel" and target["run_status"] not in ("queued", "running"):
            raise HTTPException(status_code=409, detail="Only queued or running executions can be cancelled.")

    token_data = await get_provider_token(auth.organization_id, "github")
    if not token_data:
        raise HTTPException(status_code=409, detail="Connect GitHub before executing actions.")

    repo_path = "/".join(quote(p, safe="") for p in target["repo_name"].split("/"))
    if is_dispatch:
        dest = f"https://api.github.com/repos/{repo_path}/actions/workflows/{quote(target['external_id'], safe='')}/dispatches"
        body = {"ref": payload.ref or target["branch"] or "main"}
    else:
        dest = f"https://api.github.com/repos/{repo_path}/actions/runs/{quote(target['external_id'], safe='')}/{payload.action}"
        body = None

    async with httpx.AsyncClient(timeout=15.0) as client:
        resp = await client.post(
            dest,
            headers={"Authorization": f"Bearer {token_data['access_token']}", "User-Agent": "DevOps-Intelligence"},
            json=body,
        )
    result_str = "accepted" if resp.is_success else f"HTTP {resp.status_code}"
    async with db_conn(auth.user_id) as conn:
        await conn.execute(
            "insert into public.audit_logs (organization_id, actor_user_id, action, target, result) values (%s::uuid, %s::uuid, %s, %s, %s)",
            (auth.organization_id, auth.user_id, f"execute.{payload.action}", payload.id, result_str),
        )
    if not resp.is_success:
        raise HTTPException(status_code=409, detail=f"GitHub declined this action (HTTP {resp.status_code}). Check workflow triggers and Actions write permission.")
    return {"ok": True, "result": result_str}


@router.post("/execute/bulk-action")
async def execute_bulk_run_action(payload: BulkRunActionReq, auth: CurrentAuth):
    require_permission(auth.role, "pipelines.execute")
    if not payload.confirm:
        raise HTTPException(status_code=400, detail="Explicit confirmation is required.")
    for wid in payload.workflow_ids:
        assert_uuid(wid, "workflow_id")

    target_statuses = ("failed",) if payload.action == "rerun" else ("queued", "running")
    async with db_conn(auth.user_id) as conn:
        cur = await conn.execute(
            """
            select distinct on (r.pipeline_id) r.id::text as id, r.external_id, p.name as repo_name
            from public.pipeline_runs r
            join public.projects p on p.id = r.project_id
            where r.organization_id = %s::uuid
              and r.pipeline_id = any(%s::uuid[])
              and p.provider = 'github'
              and p.status = 'Active'
              and r.status = any(%s)
            order by r.pipeline_id, r.started_at desc
            limit 25
            """,
            (auth.organization_id, payload.workflow_ids, list(target_statuses)),
        )
        runs = await cur.fetchall()
    if not runs:
        raise HTTPException(status_code=409, detail=f"No eligible {'failed' if payload.action == 'rerun' else 'queued/running'} GitHub runs found for the selected pipelines.")

    token_data = await get_provider_token(auth.organization_id, "github")
    if not token_data:
        raise HTTPException(status_code=409, detail="Connect GitHub before executing actions.")

    accepted = 0
    failed = 0
    async with httpx.AsyncClient(timeout=15.0) as client:
        for run in runs:
            repo_path = "/".join(quote(p, safe="") for p in run["repo_name"].split("/"))
            dest = f"https://api.github.com/repos/{repo_path}/actions/runs/{quote(run['external_id'], safe='')}/{payload.action}"
            resp = await client.post(
                dest,
                headers={"Authorization": f"Bearer {token_data['access_token']}", "User-Agent": "DevOps-Intelligence"},
            )
            if resp.is_success:
                accepted += 1
            else:
                failed += 1

    async with db_conn(auth.user_id) as conn:
        await conn.execute(
            "insert into public.audit_logs (organization_id, actor_user_id, action, target, result) values (%s::uuid, %s::uuid, %s, %s, %s)",
            (auth.organization_id, auth.user_id, f"execute.bulk_{payload.action}", f"{len(runs)} runs", f"accepted:{accepted},failed:{failed}"),
        )
    return {"ok": True, "attempted": len(runs), "accepted": accepted, "failed": failed}
