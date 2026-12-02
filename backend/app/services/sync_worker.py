from __future__ import annotations

import logging
import uuid
from datetime import timedelta
from urllib.parse import quote

import httpx

from app.db import db_conn
from app.security import utcnow
from app.services.notifications import get_provider_token
from app.services.providers import fetch_provider_runs, provider_fetch_json
from app.services.realtime import realtime_hub

logger = logging.getLogger("devops.sync")


async def schedule_periodic_syncs() -> int:
    async with db_conn() as conn:
        cur = await conn.execute(
            """
            insert into public.sync_jobs (organization_id, provider, project_id, repo, phase)
            select p.organization_id, p.provider, p.id, p.name,
                   case when p.provider = 'github' then 'workflows' else 'runs' end
            from public.projects p
            join public.integrations i
              on i.organization_id = p.organization_id
             and i.provider = p.provider
             and i.status = 'connected'
            where p.monitored = true
              and p.status = 'Active'
              and p.provider in ('github', 'azure', 'jenkins', 'gitlab', 'bitbucket')
              and not exists (
                select 1 from public.sync_jobs j
                where j.project_id = p.id
                  and (j.state in ('queued', 'processing') or j.available_at > now() - interval '6 hours')
              )
            limit 100
            on conflict do nothing
            returning id
            """
        )
        rows = await cur.fetchall()
        return len(rows)


async def process_one_sync_job() -> bool:
    lease = str(uuid.uuid4())
    async with db_conn() as conn:
        cur = await conn.execute(
            """
            update public.sync_jobs
            set state = 'processing',
                tries = tries + 1,
                lease = %s::uuid,
                available_at = now() + interval '3 minutes'
            where id = (
              select id from public.sync_jobs
              where state in ('queued', 'processing') and available_at <= now()
              order by available_at asc
              limit 1
            )
            returning id::text as id, organization_id::text as org_id, provider, repo,
                      project_id::text as project_id, phase, page, cursor, tries
            """,
            (lease,),
        )
        job = await cur.fetchone()
        if not job:
            return False

    try:
        token_data = await get_provider_token(job["org_id"], job["provider"])
        if not token_data:
            raise RuntimeError(f"Connect {job['provider']} before synchronizing.")

        if job["provider"] == "github" and job["phase"] == "workflows":
            repo_path = "/".join(quote(p, safe="") for p in job["repo"].split("/"))
            feed = await provider_fetch_json(
                f"https://api.github.com/repos/{repo_path}/actions/workflows?per_page=50&page={job['page']}",
                token_data["access_token"],
            )
            workflows = feed.get("workflows", [])
            async with db_conn() as conn:
                for wf in workflows:
                    await conn.execute(
                        """
                        insert into public.pipelines (organization_id, project_id, external_id, name, path, provider, enabled)
                        values (%s::uuid, %s::uuid, %s, %s, %s, 'github', %s)
                        on conflict (project_id, external_id) do update
                          set name = excluded.name, path = excluded.path, enabled = excluded.enabled, updated_at = now()
                        """,
                        (job["org_id"], job["project_id"], str(wf["id"]), wf["name"], wf.get("path"), wf.get("state") == "active"),
                    )
                more_wf = len(workflows) == 50
                await conn.execute(
                    """
                    update public.sync_jobs
                    set state = 'queued',
                        phase = %s,
                        page = %s,
                        tries = 0,
                        lease = null,
                        available_at = now()
                    where id = %s::uuid and lease = %s::uuid
                    """,
                    ("workflows" if more_wf else "runs", job["page"] + 1 if more_wf else 1, job["id"], lease),
                )
            return True

        runs, next_cursor = await fetch_provider_runs(
            job["provider"],
            job["repo"],
            token_data,
            page=job["page"],
            cursor=job["cursor"],
        )
        more_runs = bool(next_cursor) if job["provider"] == "azure" else len(runs) == 50

        async with db_conn() as conn:
            # Map existing workflows by external_id and name so every run links to public.pipelines
            wf_cur = await conn.execute(
                "select id::text as id, external_id, name from public.pipelines where project_id = %s::uuid",
                (job["project_id"],),
            )
            wf_rows = await wf_cur.fetchall()
            by_ext = {row["external_id"]: row["id"] for row in wf_rows}
            by_name = {row["name"]: row["id"] for row in wf_rows}

            for r in runs:
                wf_ext = r.get("workflow_external_id") or r["pipeline"]
                pipeline_uuid = by_ext.get(wf_ext) or by_name.get(r["pipeline"])
                if not pipeline_uuid:
                    p_cur = await conn.execute(
                        """
                        insert into public.pipelines (organization_id, project_id, external_id, name, provider, enabled)
                        values (%s::uuid, %s::uuid, %s, %s, %s, true)
                        on conflict (project_id, external_id) do update
                          set name = excluded.name, updated_at = now()
                        returning id::text as id
                        """,
                        (job["org_id"], job["project_id"], wf_ext, r["pipeline"], job["provider"]),
                    )
                    pipeline_uuid = (await p_cur.fetchone())["id"]
                    by_ext[wf_ext] = pipeline_uuid
                    by_name[r["pipeline"]] = pipeline_uuid

                await conn.execute(
                    """
                    insert into public.pipeline_runs (
                      organization_id, project_id, pipeline_id, external_id, run_number, pipeline, branch,
                      commit_sha, commit_message, status, started_at, ended_at, duration_s, actor, trigger_type, source_url
                    ) values (
                      %s::uuid, %s::uuid, %s::uuid, %s, %s, %s, %s, %s, %s, %s, %s::timestamptz, %s::timestamptz, %s, %s, %s, %s
                    )
                    on conflict (project_id, external_id) do update
                      set pipeline_id = coalesce(excluded.pipeline_id, public.pipeline_runs.pipeline_id),
                          commit_message = coalesce(excluded.commit_message, public.pipeline_runs.commit_message),
                          status = excluded.status,
                          ended_at = excluded.ended_at,
                          duration_s = excluded.duration_s,
                          source_url = excluded.source_url
                    """,
                    (
                        job["org_id"], job["project_id"], pipeline_uuid, r["external_id"], r.get("run_number"),
                        r["pipeline"], r.get("branch"), r.get("commit_sha"), r.get("commit_message"), r["status"],
                        r["started_at"], r.get("ended_at"), r.get("duration_s"), r.get("actor"),
                        r.get("trigger_type"), r.get("source_url"),
                    ),
                )
            await conn.execute(
                """
                update public.sync_jobs
                set state = %s, cursor = %s, page = %s, tries = 0, last_error = null, lease = null, available_at = now()
                where id = %s::uuid and lease = %s::uuid
                """,
                ("queued" if more_runs else "done", next_cursor, job["page"] + 1, job["id"], lease),
            )
            if not more_runs:
                await conn.execute(
                    "update public.integrations set last_sync_at = now(), last_error = null where organization_id = %s::uuid and provider = %s",
                    (job["org_id"], job["provider"]),
                )
        await realtime_hub.publish(job["org_id"], "sync_progress", {"project_id": job["project_id"], "provider": job["provider"], "runs_imported": len(runs), "done": not more_runs})
    except Exception as exc:
        err = str(exc)[:300]
        next_state = "failed" if job["tries"] >= 5 else "queued"
        backoff = utcnow() + timedelta(seconds=60 * (2 ** min(job["tries"], 6)))
        async with db_conn() as conn:
            await conn.execute(
                "update public.sync_jobs set state = %s, lease = null, last_error = %s, available_at = %s where id = %s::uuid and lease = %s::uuid",
                (next_state, err, backoff, job["id"], lease),
            )
    return True


async def process_one_execution() -> bool:
    async with db_conn() as conn:
        await conn.execute(
            "update public.execution_requests set state = 'uncertain', updated_at = now() where state = 'dispatching' and updated_at < now() - interval '5 minutes'"
        )
        cur = await conn.execute(
            """
            update public.execution_requests
            set state = 'dispatching', updated_at = now()
            where id = (
              select r.id
              from public.execution_requests r
              join public.execution_batches b on b.id = r.batch_id
              where r.state = 'queued'
                and b.scheduled_at <= now()
                and (
                  select count(*) from public.execution_requests x
                  where x.batch_id = b.id and x.state = 'dispatching'
                ) < b.concurrency
              order by b.queued_at asc, r.id asc
              limit 1
            )
            returning id::text as id, organization_id::text as org_id, workflow_id::text as workflow_id, branch
            """
        )
        req = await cur.fetchone()
        if not req:
            return False

        wcur = await conn.execute(
            """
            select w.external_id, w.enabled, p.name as repo_name, p.branch as default_branch, p.status as project_status, p.provider
            from public.pipelines w
            join public.projects p on p.id = w.project_id
            where w.id = %s::uuid
            """,
            (req["workflow_id"],),
        )
        wf = await wcur.fetchone()

    state = "failed"
    detail = "Workflow unavailable or project paused."
    if wf and wf["enabled"] and wf["project_status"] == "Active" and wf["provider"] == "github":
        token_data = await get_provider_token(req["org_id"], "github")
        if token_data:
            repo_path = "/".join(quote(p, safe="") for p in wf["repo_name"].split("/"))
            dest = f"https://api.github.com/repos/{repo_path}/actions/workflows/{quote(wf['external_id'], safe='')}/dispatches"
            ref = req["branch"] or wf["default_branch"] or "main"
            try:
                async with httpx.AsyncClient(timeout=15.0, follow_redirects=False) as client:
                    resp = await client.post(
                        dest,
                        headers={"Authorization": f"Bearer {token_data['access_token']}", "User-Agent": "DevOps-Intelligence"},
                        json={"ref": ref},
                    )
                if resp.is_success:
                    state, detail = "accepted", f"GitHub HTTP {resp.status_code}"
                elif resp.status_code >= 500:
                    state, detail = "uncertain", f"GitHub HTTP {resp.status_code}; verify provider run before retrying."
                else:
                    state, detail = "failed", f"GitHub HTTP {resp.status_code}"
            except Exception as exc:
                state, detail = "uncertain", f"Dispatch error: {str(exc)[:180]}"

    async with db_conn() as conn:
        await conn.execute(
            "update public.execution_requests set state = %s, detail = %s, updated_at = now() where id = %s::uuid",
            (state, detail, req["id"]),
        )
    return True
