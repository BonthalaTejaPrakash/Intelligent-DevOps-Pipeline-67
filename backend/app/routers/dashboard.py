from __future__ import annotations

import asyncio
import base64
import json
from datetime import date, datetime, timedelta, timezone
from urllib.parse import quote

import httpx
from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from app.db import db_conn
from app.deps import CurrentAuth
from app.security import assert_uuid, require_permission
from app.services.ml_engine import analyze_failure_logs
from app.services.notifications import get_provider_token
from app.services.providers import provider_fetch_json
from app.services.realtime import realtime_hub
from app.services.storage import storage_service

router = APIRouter(prefix="/api", tags=["dashboard"])


class WakeUpReq(BaseModel):
    note: str | None = Field(default=None, max_length=300)


@router.get("/overview")
async def overview_stats(
    auth: CurrentAuth,
    start: str | None = Query(default=None),
    end: str | None = Query(default=None),
    provider: str | None = Query(default=None),
    project: str | None = Query(default=None),
    status: str | None = Query(default=None),
):
    end_d = date.fromisoformat(end) if end else datetime.now(timezone.utc).date()
    start_d = date.fromisoformat(start) if start else (end_d - timedelta(days=29))
    if start_d > end_d or (end_d - start_d).days > 366:
        raise HTTPException(status_code=400, detail="Choose a date range of up to 366 days.")

    run_conds = ["r.organization_id = %s::uuid", "(r.started_at at time zone 'UTC')::date between %s::date and %s::date"]
    run_params: list[object] = [auth.organization_id, start_d, end_d]
    if provider:
        run_conds.append("p.provider = %s")
        run_params.append(provider)
    if project:
        assert_uuid(project, "project")
        run_conds.append("r.project_id = %s::uuid")
        run_params.append(project)
    if status:
        run_conds.append("r.status = %s")
        run_params.append(status)
    run_where = " and ".join(run_conds)

    async with db_conn(auth.user_id) as conn:
        counts_cur = await conn.execute(
            f"""
            select
              (select count(*) from public.projects where organization_id = %s::uuid) as total_projects,
              (select count(*) from public.repositories where organization_id = %s::uuid) as total_repositories,
              (select count(*) from public.pipelines where organization_id = %s::uuid) as total_pipelines,
              count(*) as total_runs,
              count(*) filter (where r.status = 'success') as successful_runs,
              count(*) filter (where r.status = 'failed') as failed_runs,
              count(*) filter (where r.status = 'running') as running_runs,
              count(*) filter (where r.status = 'cancelled') as cancelled_runs,
              avg(r.duration_s) filter (where r.duration_s is not null) as avg_duration_s,
              percentile_cont(0.95) within group (order by r.duration_s) filter (where r.duration_s is not null) as p95_duration_s
            from public.pipeline_runs r
            join public.projects p on p.id = r.project_id
            where {run_where}
            """,
            (auth.organization_id, auth.organization_id, auth.organization_id, *run_params),
        )
        stats = dict(await counts_cur.fetchone())
        completed = (stats["successful_runs"] or 0) + (stats["failed_runs"] or 0)
        stats["success_rate"] = round(stats["successful_runs"] / completed, 4) if completed else None
        stats["failure_rate"] = round(stats["failed_runs"] / completed, 4) if completed else None
        stats["avg_duration_s"] = round(float(stats["avg_duration_s"]), 2) if stats["avg_duration_s"] is not None else None
        stats["p95_duration_s"] = round(float(stats["p95_duration_s"]), 2) if stats["p95_duration_s"] is not None else None

        # Last 7 days vs prior 7 days duration trend
        trend_cur = await conn.execute(
            """
            select
              avg(duration_s) filter (where started_at >= now() - interval '7 days' and duration_s is not null) as recent_7d,
              avg(duration_s) filter (where started_at >= now() - interval '14 days' and started_at < now() - interval '7 days' and duration_s is not null) as prior_7d
            from public.pipeline_runs
            where organization_id = %s::uuid
            """,
            (auth.organization_id,),
        )
        tr = await trend_cur.fetchone()
        if tr and tr["recent_7d"] is not None and tr["prior_7d"] is not None:
            stats["avg_duration_trend_s"] = round(float(tr["recent_7d"]) - float(tr["prior_7d"]), 2)
        else:
            stats["avg_duration_trend_s"] = None

        daily_cur = await conn.execute(
            f"""
            select
              (r.started_at at time zone 'UTC')::date::text as day,
              count(*) as total,
              count(*) filter (where r.status = 'success') as successful,
              count(*) filter (where r.status = 'failed') as failed,
              count(*) filter (where r.status = 'running') as running,
              count(*) filter (where r.status = 'cancelled') as cancelled
            from public.pipeline_runs r
            join public.projects p on p.id = r.project_id
            where {run_where}
            group by 1
            order by 1
            """,
            tuple(run_params),
        )
        daily = await daily_cur.fetchall()

        proj_cur = await conn.execute(
            f"""
            select p.name as project_name, count(*) as runs,
                   avg(r.duration_s) filter (where r.duration_s is not null) as avg_duration_s,
                   count(*) filter (where r.status = 'failed') as failed_runs
            from public.pipeline_runs r
            join public.projects p on p.id = r.project_id
            where {run_where}
            group by p.name
            order by runs desc
            limit 10
            """,
            tuple(run_params),
        )
        by_project = await proj_cur.fetchall()

        st_cur = await conn.execute(
            f"""
            select r.status, count(*) as runs,
                   avg(r.duration_s) filter (where r.duration_s is not null) as avg_duration_s
            from public.pipeline_runs r
            join public.projects p on p.id = r.project_id
            where {run_where}
            group by r.status
            order by runs desc
            """,
            tuple(run_params),
        )
        by_status = await st_cur.fetchall()

        stage_cur = await conn.execute(
            f"""
            select k as stage, avg((v)::double precision) as avg_duration_s, count(*) as samples
            from public.pipeline_runs r
            join public.projects p on p.id = r.project_id
            cross join lateral jsonb_each_text(r.stages) as kv(k, v)
            where {run_where} and v ~ '^[0-9]+(\\.[0-9]+)?$'
            group by k
            order by avg_duration_s desc
            """,
            tuple(run_params),
        )
        by_stage = await stage_cur.fetchall()

    return {
        "stats": stats,
        "daily": daily,
        "breakdown": {
            "by_project": by_project,
            "by_status": by_status,
            "by_stage": by_stage,
        },
        "start": start_d.isoformat(),
        "end": end_d.isoformat(),
    }


@router.get("/activity")
async def daily_activity(
    auth: CurrentAuth,
    start: str = Query(...),
    end: str = Query(...),
):
    try:
        start_d = date.fromisoformat(start)
        end_d = date.fromisoformat(end)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid date format (YYYY-MM-DD required).") from exc
    if start_d > end_d or (end_d - start_d).days > 366:
        raise HTTPException(status_code=400, detail="Choose a date range of up to 366 days.")
    async with db_conn(auth.user_id) as conn:
        cur = await conn.execute(
            "select day::text as day, total, successful, failed, running, cancelled from public.daily_activity(%s::uuid, %s::date, %s::date)",
            (auth.organization_id, start_d, end_d),
        )
        return await cur.fetchall()


@router.get("/runs")
async def list_runs(
    auth: CurrentAuth,
    project: str | None = Query(default=None),
    provider: str | None = Query(default=None),
    pipeline: str | None = Query(default=None),
    day: str | None = Query(default=None),
    status: str | None = Query(default=None),
    branch: str | None = Query(default=None),
    search: str | None = Query(default=None),
    sort: str = Query(default="started_desc"),
    page: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=200),
):
    conditions = ["r.organization_id = %s::uuid"]
    params: list[object] = [auth.organization_id]

    if project:
        assert_uuid(project, "project")
        conditions.append("r.project_id = %s::uuid")
        params.append(project)
    if provider:
        conditions.append("p.provider = %s")
        params.append(provider)
    if pipeline:
        conditions.append("r.pipeline = %s")
        params.append(pipeline)
    if status:
        conditions.append("r.status = %s")
        params.append(status)
    if branch:
        conditions.append("r.branch ilike %s")
        params.append(f"%{branch}%")
    if day:
        try:
            d = date.fromisoformat(day)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="Invalid day filter.") from exc
        conditions.append("(r.started_at at time zone 'UTC')::date = %s::date")
        params.append(d)
    if search:
        q = f"%{search.strip()}%"
        conditions.append("(r.pipeline ilike %s or r.external_id ilike %s or coalesce(r.commit_sha,'') ilike %s or p.name ilike %s)")
        params.extend([q, q, q, q])

    where_sql = " and ".join(conditions)
    order_map = {
        "started_desc": "r.started_at desc, r.id desc",
        "started_asc": "r.started_at asc, r.id asc",
        "duration_desc": "r.duration_s desc nulls last, r.started_at desc",
        "duration_asc": "r.duration_s asc nulls last, r.started_at desc",
    }
    order_sql = order_map.get(sort, "r.started_at desc, r.id desc")

    async with db_conn(auth.user_id) as conn:
        count_cur = await conn.execute(
            f"select count(*) as total from public.pipeline_runs r join public.projects p on p.id = r.project_id where {where_sql}",
            tuple(params),
        )
        total = (await count_cur.fetchone())["total"]

        cur = await conn.execute(
            f"""
            select r.id::text as id, r.project_id::text as project_id, r.external_id, r.run_number,
                   r.pipeline, r.branch, r.commit_sha, r.commit_message, r.status, r.started_at, r.ended_at, r.duration_s,
                   r.actor, r.trigger_type, r.environment, r.source_url, r.stages, r.test_failures, r.deploy_errors,
                   p.name as project_name, coalesce(repo.full_name, p.name) as repository_name, p.provider, p.repository_url
            from public.pipeline_runs r
            join public.projects p on p.id = r.project_id
            left join public.repositories repo on repo.id = p.repository_id
            where {where_sql}
            order by {order_sql}
            limit %s offset %s
            """,
            (*params, limit, page * limit),
        )
        items = await cur.fetchall()
    return {"items": items, "total": total, "page": page, "limit": limit}


@router.get("/runs/{run_id}")
async def get_run_detail(run_id: str, auth: CurrentAuth):
    assert_uuid(run_id, "run_id")
    async with db_conn(auth.user_id) as conn:
        cur = await conn.execute(
            """
            select r.id::text as id, r.project_id::text as project_id, r.external_id, r.run_number,
                   r.pipeline, r.branch, r.commit_sha, r.commit_message, r.status, r.started_at, r.ended_at, r.duration_s,
                   r.actor, r.trigger_type, r.environment, r.source_url, r.stages, r.test_failures, r.deploy_errors,
                   r.artifacts, p.name as project_name, p.provider, p.repository_url
            from public.pipeline_runs r
            join public.projects p on p.id = r.project_id
            where r.organization_id = %s::uuid and r.id = %s::uuid
            """,
            (auth.organization_id, run_id),
        )
        run = await cur.fetchone()
        if not run:
            raise HTTPException(status_code=404, detail="Pipeline run unavailable.")

        scur = await conn.execute(
            "select id::text as id, external_job_id, stage_name, status, started_at, ended_at, duration_s, steps from public.pipeline_stages where run_id = %s::uuid order by started_at asc nulls last",
            (run_id,),
        )
        stages = await scur.fetchall()

        fcur = await conn.execute(
            "select category, confidence, summary, evidence_lines from public.failure_analyses where run_id = %s::uuid order by confidence desc",
            (run_id,),
        )
        analyses = await fcur.fetchall()

        lcur = await conn.execute(
            "select job_id, job_name, byte_size, line_count, truncated, fetched_at from public.pipeline_log_metadata where run_id = %s::uuid order by fetched_at desc",
            (run_id,),
        )
        log_meta = await lcur.fetchall()

    return {
        "run": run,
        "stages": stages,
        "failure_analyses": analyses,
        "log_metadata": log_meta,
    }


@router.get("/runs/{run_id}/logs")
async def get_run_logs(run_id: str, auth: CurrentAuth, job: str | None = Query(default=None)):
    assert_uuid(run_id, "run_id")
    async with db_conn(auth.user_id) as conn:
        cur = await conn.execute(
            """
            select r.id::text as id, r.external_id, r.status, r.project_id::text as project_id,
                   p.provider, p.name as repo_name
            from public.pipeline_runs r
            join public.projects p on p.id = r.project_id
            where r.organization_id = %s::uuid and r.id = %s::uuid
            """,
            (auth.organization_id, run_id),
        )
        run = await cur.fetchone()
        if not run:
            raise HTTPException(status_code=404, detail="Run unavailable.")

    provider = run["provider"]
    if provider not in ("github", "jenkins", "gitlab"):
        raise HTTPException(status_code=404, detail="Use the provider run link to inspect retained logs for this provider.")

    token_data = await get_provider_token(auth.organization_id, provider)
    if not token_data:
        raise HTTPException(status_code=409, detail=f"Connect {provider} to retrieve provider logs.")

    # Check object storage cache first for specific job
    job_key = job or ("main" if provider == "jenkins" else "")
    if job_key:
        storage_key = f"{auth.organization_id}/{run_id}/{job_key}.log"
        cached = await storage_service.get_object("pipeline-logs", storage_key)
        if cached is not None:
            text = cached.decode("utf-8", errors="replace")
            analyses = analyze_failure_logs(text) if run["status"] == "failed" else []
            return {"text": text, "truncated": len(cached) >= 512_000, "cached": True, "failure_analyses": analyses}

    text_out = ""
    truncated = False
    jobs_list: list[dict[str, str]] | None = None

    if provider == "jenkins":
        base = token_data["url"]
        basic = base64.b64encode(f"{token_data['username']}:{token_data['token']}".encode("utf-8")).decode("ascii")
        async with httpx.AsyncClient(timeout=20.0) as client:
            resp = await client.get(
                f"{base}/job/{quote(run['repo_name'], safe='')}/{quote(run['external_id'], safe='')}/logText/progressiveText?start=0",
                headers={"Authorization": f"Basic {basic}"},
            )
            if not resp.is_success:
                raise HTTPException(status_code=404, detail="Jenkins log unavailable.")
            raw = resp.content[:512_000]
            truncated = len(resp.content) > 512_000
            text_out = raw.decode("utf-8", errors="replace")
    else:
        token = token_data["access_token"]
        is_gh = provider == "github"
        repo_path = "/".join(quote(p, safe="") for p in run["repo_name"].split("/"))
        base = f"https://api.github.com/repos/{repo_path}" if is_gh else f"https://gitlab.com/api/v4/projects/{quote(run['repo_name'], safe='')}"
        jobs_url = f"{base}/actions/runs/{quote(run['external_id'], safe='')}/jobs" if is_gh else f"{base}/pipelines/{quote(run['external_id'], safe='')}/jobs"
        found = await provider_fetch_json(jobs_url, token)
        jobs = found.get("jobs", []) if is_gh else found

        if not job:
            stage_totals: dict[str, float] = {}
            async with db_conn(auth.user_id) as conn:
                for j in jobs:
                    jid = str(j["id"])
                    jname = j.get("name") or jid
                    jstatus = j.get("conclusion") or j.get("status") or "unknown"
                    s_at = j.get("started_at")
                    e_at = j.get("completed_at") or j.get("finished_at")
                    dur = None
                    if s_at and e_at:
                        try:
                            dur = max(0.0, (datetime.fromisoformat(e_at.replace("Z", "+00:00")) - datetime.fromisoformat(s_at.replace("Z", "+00:00"))).total_seconds())
                        except Exception:
                            dur = None
                    await conn.execute(
                        """
                        insert into public.pipeline_stages (organization_id, run_id, external_job_id, stage_name, status, started_at, ended_at, duration_s)
                        values (%s::uuid, %s::uuid, %s, %s, %s, %s::timestamptz, %s::timestamptz, %s)
                        on conflict (run_id, stage_name, external_job_id) do update
                          set status = excluded.status, ended_at = excluded.ended_at, duration_s = excluded.duration_s
                        """,
                        (auth.organization_id, run_id, jid, jname, jstatus, s_at, e_at, dur),
                    )
                    if dur is not None:
                        for st in ("checkout", "build", "test", "deploy"):
                            if st in jname.lower():
                                stage_totals[st] = stage_totals.get(st, 0.0) + dur
                if stage_totals:
                    await conn.execute(
                        "update public.pipeline_runs set stages = %s::jsonb where id = %s::uuid",
                        (json.dumps(stage_totals), run_id),
                    )
            jobs_list = [{"id": str(j["id"]), "name": j.get("name") or str(j["id"]), "status": j.get("conclusion") or j.get("status") or "unknown"} for j in jobs]
            return {"jobs": jobs_list, "stages": stage_totals}

        if not any(str(j["id"]) == job for j in jobs):
            raise HTTPException(status_code=404, detail="Job unavailable for this run.")

        log_url = f"{base}/actions/jobs/{quote(job, safe='')}/logs" if is_gh else f"{base}/jobs/{quote(job, safe='')}/trace"
        async with httpx.AsyncClient(timeout=20.0, follow_redirects=False) as client:
            resp = await client.get(log_url, headers={"Authorization": f"Bearer {token}", "User-Agent": "DevOps-Intelligence"})
            if is_gh and resp.status_code == 302:
                loc = resp.headers.get("Location") or ""
                if not loc.startswith("https://"):
                    raise HTTPException(status_code=502, detail="Invalid provider log redirect URL.")
                resp = await client.get(loc)
            if not resp.is_success:
                raise HTTPException(status_code=404, detail="Log unavailable. Verify provider permissions and log retention.")
            raw = resp.content[:512_000]
            truncated = len(resp.content) > 512_000
            text_out = raw.decode("utf-8", errors="replace")

    # Persist retrieved log in Object Storage + metadata + Failure Analysis in PostgreSQL
    key_id = job or "main"
    storage_key = f"{auth.organization_id}/{run_id}/{key_id}.log"
    stored = await storage_service.put_object("pipeline-logs", storage_key, text_out.encode("utf-8"))
    analyses = analyze_failure_logs(text_out) if run["status"] == "failed" else []

    async with db_conn(auth.user_id) as conn:
        await conn.execute(
            """
            insert into public.pipeline_log_metadata (
              organization_id, run_id, job_id, storage_bucket, storage_path, byte_size, line_count, sha256, truncated
            ) values (%s::uuid, %s::uuid, %s, %s, %s, %s, %s, %s, %s)
            on conflict (run_id, job_id) do update
              set byte_size = excluded.byte_size, line_count = excluded.line_count, sha256 = excluded.sha256, truncated = excluded.truncated, fetched_at = now()
            """,
            (
                auth.organization_id, run_id, key_id, stored["bucket"], stored["path"],
                stored["byte_size"], len(text_out.splitlines()), stored["sha256"], truncated,
            ),
        )
        for item in analyses:
            await conn.execute(
                """
                insert into public.failure_analyses (organization_id, run_id, category, confidence, summary, evidence_lines)
                values (%s::uuid, %s::uuid, %s, %s, %s, %s::jsonb)
                on conflict (run_id, category) do update
                  set confidence = excluded.confidence, summary = excluded.summary, evidence_lines = excluded.evidence_lines
                """,
                (auth.organization_id, run_id, item["category"], item["confidence"], item["summary"], json.dumps(item["evidence_lines"])),
            )

    return {"text": text_out, "truncated": truncated, "cached": False, "failure_analyses": analyses}


@router.get("/stream")
async def realtime_stream(auth: CurrentAuth):
    queue = realtime_hub.subscribe(auth.organization_id)

    async def event_gen():
        try:
            yield f"data: {json.dumps({'type': 'connected', 'organization_id': auth.organization_id})}\n\n"
            while True:
                try:
                    msg = await asyncio.wait_for(queue.get(), timeout=25.0)
                    yield f"data: {msg}\n\n"
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
        finally:
            realtime_hub.unsubscribe(auth.organization_id, queue)

    return StreamingResponse(event_gen(), media_type="text/event-stream")


@router.get("/dormant")
async def list_dormant_pipelines(auth: CurrentAuth, days: int | None = Query(default=None, ge=1, le=365)):
    async with db_conn(auth.user_id) as conn:
        if days is None:
            wcur = await conn.execute(
                "select dormant_days from public.workspace_settings where organization_id = %s::uuid",
                (auth.organization_id,),
            )
            wrow = await wcur.fetchone()
            threshold = int(wrow["dormant_days"]) if wrow and wrow.get("dormant_days") else 14
        else:
            threshold = days

        cur = await conn.execute(
            """
            with latest_runs as (
              select distinct on (r.pipeline_id)
                     r.pipeline_id, r.id::text as last_run_id, r.started_at, r.status, r.actor
              from public.pipeline_runs r
              where r.organization_id = %s::uuid and r.pipeline_id is not null
              order by r.pipeline_id, r.started_at desc
            ),
            latest_reviews as (
              select distinct on (dr.pipeline_id)
                     dr.pipeline_id, dr.marked_at
              from public.dormant_reviews dr
              where dr.organization_id = %s::uuid
              order by dr.pipeline_id, dr.marked_at desc
            )
            select w.id::text as id, w.name as pipeline_name, w.provider, w.enabled,
                   w.selected_for_monitoring, p.id::text as project_id, p.name as project_name,
                   coalesce(repo.full_name, p.name) as repository_name,
                   coalesce(lr.actor, repo.full_name, p.name) as owner,
                   lr.last_run_id, lr.started_at as last_execution, lr.status as previous_status,
                   extract(day from (now() - coalesce(lr.started_at, w.created_at)))::int as days_since_activity,
                   rev.marked_at as last_wake_review_at
            from public.pipelines w
            join public.projects p on p.id = w.project_id
            left join public.repositories repo on repo.id = p.repository_id
            left join latest_runs lr on lr.pipeline_id = w.id
            left join latest_reviews rev on rev.pipeline_id = w.id
            where w.organization_id = %s::uuid
              and (
                lr.started_at is null
                or lr.started_at < now() - make_interval(days => %s)
              )
            order by days_since_activity desc, w.name asc
            limit 500
            """,
            (auth.organization_id, auth.organization_id, auth.organization_id, threshold),
        )
        items = await cur.fetchall()

        scur = await conn.execute(
            """
            with latest_runs as (
              select distinct on (r.pipeline_id)
                     r.pipeline_id, r.started_at
              from public.pipeline_runs r
              where r.organization_id = %s::uuid and r.pipeline_id is not null
              order by r.pipeline_id, r.started_at desc
            )
            select
              count(*) filter (where lr.started_at is null) as never_run,
              count(*) filter (where lr.started_at is null or lr.started_at < now() - interval '7 days') as dormant_7,
              count(*) filter (where lr.started_at is null or lr.started_at < now() - interval '15 days') as dormant_15,
              count(*) filter (where lr.started_at is null or lr.started_at < now() - interval '30 days') as dormant_30,
              count(*) filter (where lr.started_at is null or lr.started_at < now() - interval '60 days') as dormant_60,
              count(*) filter (where lr.started_at is null or lr.started_at < now() - interval '90 days') as dormant_90,
              count(*) filter (where lr.started_at < now() - make_interval(days => %s)) as inactive_over_threshold,
              count(*) filter (where lr.started_at >= now() - interval '7 days' and w.selected_for_monitoring = true) as recently_reactivated
            from public.pipelines w
            left join latest_runs lr on lr.pipeline_id = w.id
            where w.organization_id = %s::uuid
            """,
            (auth.organization_id, threshold, auth.organization_id),
        )
        summary = dict(await scur.fetchone())
    return {"days_threshold": threshold, "summary": summary, "items": items}


@router.post("/dormant/{pipeline_id}/wake-up")
async def wake_up_dormant_pipeline(pipeline_id: str, payload: WakeUpReq, auth: CurrentAuth):
    require_permission(auth.role, "projects.write")
    assert_uuid(pipeline_id, "pipeline_id")
    async with db_conn(auth.user_id) as conn:
        pcur = await conn.execute(
            "select id::text as id, name from public.pipelines where organization_id = %s::uuid and id = %s::uuid",
            (auth.organization_id, pipeline_id),
        )
        wf = await pcur.fetchone()
        if not wf:
            raise HTTPException(status_code=404, detail="Pipeline not found.")
        await conn.execute(
            """
            insert into public.dormant_reviews (organization_id, pipeline_id, marked_by, note)
            values (%s::uuid, %s::uuid, %s::uuid, %s)
            """,
            (auth.organization_id, pipeline_id, auth.user_id, payload.note or "Marked for review (wake up)"),
        )
        await conn.execute(
            "insert into public.audit_logs (organization_id, actor_user_id, action, target, result) values (%s::uuid, %s::uuid, 'pipeline.dormant_wake_up', %s, 'marked_for_review')",
            (auth.organization_id, auth.user_id, wf["name"]),
        )
    return {"ok": True, "note": "Marked for review. No build was executed."}
