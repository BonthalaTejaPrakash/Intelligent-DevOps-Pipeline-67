from __future__ import annotations

import csv
import io
import json
from datetime import date, datetime, timezone
from typing import Any

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import Response
from pydantic import BaseModel, Field

from app.db import db_conn
from app.deps import CurrentAuth
from app.security import assert_uuid, require_permission
from app.services.ml_engine import analyze_failure_logs, analyze_pipeline_runs, generate_optimizations
from app.services.storage import storage_service

router = APIRouter(prefix="/api", tags=["intelligence"])


class CustomModelReq(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    model_type: str = Field(default="Heuristic", pattern="^(Heuristic|Regression|Classifier)$")
    description: str | None = Field(default=None, max_length=400)


class TeammateAskReq(BaseModel):
    teammate: str = Field(pattern="^(failure_explainer|optimizer|log_analyst|release_guard)$")
    run_id: str | None = None
    external_id: str | None = Field(default=None, max_length=120)
    project_id: str | None = None
    question: str | None = Field(default=None, max_length=600)


class ChatPostReq(BaseModel):
    thread_id: str = Field(default="default", min_length=1, max_length=64)
    message: str = Field(min_length=1, max_length=1200)
    project_id: str | None = None


class TelemetryRow(BaseModel):
    id: str = Field(min_length=1, max_length=150)
    time: float
    status: int = Field(ge=0, le=1)
    duration: float = Field(ge=0)
    seconds: list[float | None] = Field(default_factory=lambda: [None, None, None, None])
    tests: float | None = None
    errors: float | None = None


class ImportReq(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    rows: list[TelemetryRow] = Field(min_length=1, max_length=2000)


class RecommendationPatchReq(BaseModel):
    status: str = Field(pattern="^(Pending|Accepted|Rejected|Implemented)$")


class SaveReportReq(BaseModel):
    project_id: str | None = None
    title: str = Field(min_length=1, max_length=160)
    document: dict[str, Any]


@router.get("/intelligence/analysis")
async def get_intelligence_analysis(
    auth: CurrentAuth,
    project: str = Query(...),
    pipeline: str | None = Query(default=None),
):
    assert_uuid(project, "project")
    async with db_conn(auth.user_id) as conn:
        cur = await conn.execute(
            """
            select id::text as id, external_id, pipeline, status, started_at, duration_s,
                   commit_sha, stages, test_failures, deploy_errors, retry_of_run_id::text as retry_of_run_id
            from public.pipeline_runs
            where organization_id = %s::uuid
              and project_id = %s::uuid
            order by started_at desc
            limit 2000
            """,
            (auth.organization_id, project),
        )
        all_rows = await cur.fetchall()
        pipeline_names = sorted({r["pipeline"] for r in all_rows})
        chosen = pipeline if (pipeline and pipeline in pipeline_names) else (pipeline_names[0] if pipeline_names else "")
        filtered_all = [r for r in all_rows if r["pipeline"] == chosen] if chosen else []
        filtered = [r for r in filtered_all if r["status"] in ("success", "failed") and r["duration_s"] is not None]

        cancelled_count = sum(1 for r in filtered_all if r["status"] == "cancelled")
        running_count = sum(1 for r in filtered_all if r["status"] in ("running", "queued"))
        retry_count = sum(1 for r in filtered_all if r["retry_of_run_id"] is not None)

        trend_map: dict[str, dict[str, int]] = {}
        for r in filtered_all:
            day_key = r["started_at"].date().isoformat()
            bucket = trend_map.setdefault(day_key, {"total": 0, "failed": 0, "successful": 0})
            bucket["total"] += 1
            if r["status"] == "failed":
                bucket["failed"] += 1
            elif r["status"] == "success":
                bucket["successful"] += 1
        failure_trends = [
            {
                "day": d,
                "total": v["total"],
                "failed": v["failed"],
                "successful": v["successful"],
                "failure_rate": round(v["failed"] / (v["successful"] + v["failed"]), 4) if (v["successful"] + v["failed"]) else 0.0,
            }
            for d, v in sorted(trend_map.items())[-30:]
        ]

        ml_input = [
            {
                "id": r["external_id"],
                "time": r["started_at"].timestamp() * 1000.0,
                "status": 1 if r["status"] == "failed" else 0,
                "duration": float(r["duration_s"]),
                "commit_sha": r["commit_sha"],
                "stages": r["stages"] if isinstance(r["stages"], dict) else {},
                "tests": r["test_failures"],
                "errors": r["deploy_errors"],
            }
            for r in filtered
        ]
        result = analyze_pipeline_runs(ml_input)
        result["summary"]["total_all_runs"] = len(filtered_all)
        result["summary"]["cancelled_runs"] = cancelled_count
        result["summary"]["running_runs"] = running_count
        result["summary"]["retry_count"] = retry_count
        recs = generate_optimizations(ml_input, result["stages"])

        recent_failures: list[dict[str, Any]] = []
        if chosen:
            facur = await conn.execute(
                """
                select fa.category, fa.confidence, fa.summary, fa.evidence_lines, r.external_id, r.started_at
                from public.failure_analyses fa
                join public.pipeline_runs r on r.id = fa.run_id
                where fa.organization_id = %s::uuid and r.project_id = %s::uuid and r.pipeline = %s
                order by fa.created_at desc
                limit 10
                """,
                (auth.organization_id, project, chosen),
            )
            recent_failures = await facur.fetchall()

        if chosen:
            for rec in recs:
                await conn.execute(
                    """
                    insert into public.optimization_recommendations (
                      organization_id, project_id, pipeline_name, category, problem_detected, evidence,
                      recommended_solution, implementation_steps, expected_improvement, potential_risk,
                      before_metric_s, after_metric_s
                    ) values (%s::uuid, %s::uuid, %s, %s, %s, %s, %s, %s::jsonb, %s, %s, %s, %s)
                    on conflict (project_id, pipeline_name, category) do update
                      set problem_detected = excluded.problem_detected,
                          evidence = excluded.evidence,
                          before_metric_s = excluded.before_metric_s,
                          after_metric_s = excluded.after_metric_s,
                          updated_at = now()
                    """,
                    (
                        auth.organization_id, project, chosen, rec["category"], rec["problem_detected"],
                        rec["evidence"], rec["recommended_solution"], json.dumps(rec["implementation_steps"]),
                        rec["expected_improvement"], rec["potential_risk"], rec["before_metric_s"], rec["after_metric_s"],
                    ),
                )

            rcur = await conn.execute(
                """
                select id::text as id, category, problem_detected, evidence, recommended_solution,
                       implementation_steps, expected_improvement, potential_risk, before_metric_s,
                       after_metric_s, status, updated_at
                from public.optimization_recommendations
                where organization_id = %s::uuid and project_id = %s::uuid and pipeline_name = %s
                order by created_at asc
                """,
                (auth.organization_id, project, chosen),
            )
            saved_recs = await rcur.fetchall()

            pcur = await conn.execute(
                """
                select id::text as id, failure_probability, model_version, trained_samples, test_samples,
                       accuracy, precision_score, recall_score, f1_score, false_positive_rate, created_at
                from public.ml_predictions
                where organization_id = %s::uuid and project_id = %s::uuid and pipeline_name = %s
                order by created_at desc
                limit 15
                """,
                (auth.organization_id, project, chosen),
            )
            pred_history = await pcur.fetchall()
        else:
            saved_recs = []
            pred_history = []

    return {
        "pipeline_names": pipeline_names,
        "selected_pipeline": chosen,
        **result,
        "failure_trends": failure_trends,
        "recent_failure_analyses": recent_failures,
        "recommendations": saved_recs,
        "prediction_history": pred_history,
    }


@router.post("/intelligence/predictions")
async def save_prediction_snapshot(
    auth: CurrentAuth,
    project: str = Query(...),
    pipeline: str = Query(...),
):
    assert_uuid(project, "project")
    analysis = await get_intelligence_analysis(auth=auth, project=project, pipeline=pipeline)
    model = analysis.get("model")
    if not model:
        raise HTTPException(status_code=409, detail="Insufficient training data to save a prediction.")
    async with db_conn(auth.user_id) as conn:
        await conn.execute(
            """
            insert into public.ml_predictions (
              organization_id, project_id, pipeline_name, failure_probability, model_version,
              trained_samples, test_samples, accuracy, precision_score, recall_score, f1_score,
              false_positive_rate, top_factors
            ) values (%s::uuid, %s::uuid, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb)
            """,
            (
                auth.organization_id, project, pipeline, model["failure_probability"], model["model_version"],
                model["train_samples"], model["test_samples"], model["accuracy"], model["precision"],
                model["recall"], model["f1_score"], model["false_positive_rate"], json.dumps(model["impacts"]),
            ),
        )
    return {"ok": True}


@router.patch("/intelligence/recommendations/{rec_id}")
async def update_recommendation_status(rec_id: str, payload: RecommendationPatchReq, auth: CurrentAuth):
    require_permission(auth.role, "projects.write")
    assert_uuid(rec_id, "recommendation_id")
    async with db_conn(auth.user_id) as conn:
        await conn.execute(
            """
            update public.optimization_recommendations
            set status = %s, updated_by = %s::uuid, updated_at = now()
            where organization_id = %s::uuid and id = %s::uuid
            """,
            (payload.status, auth.user_id, auth.organization_id, rec_id),
        )
    return {"ok": True}


@router.post("/import")
async def import_telemetry(payload: ImportReq, auth: CurrentAuth):
    require_permission(auth.role, "projects.write")
    name = payload.name.strip()
    async with db_conn(auth.user_id) as conn:
        pcur = await conn.execute(
            """
            insert into public.projects (organization_id, name, provider, external_id)
            values (%s::uuid, %s, 'file', %s)
            on conflict (organization_id, provider, external_id) do update set updated_at = now()
            returning id::text as id
            """,
            (auth.organization_id, name, name),
        )
        project_id = (await pcur.fetchone())["id"]

        plcur = await conn.execute(
            """
            insert into public.pipelines (organization_id, project_id, external_id, name, provider, enabled)
            values (%s::uuid, %s::uuid, %s, %s, 'file', true)
            on conflict (project_id, external_id) do update set updated_at = now()
            returning id::text as id
            """,
            (auth.organization_id, project_id, name, name),
        )
        pipeline_id = (await plcur.fetchone())["id"]

        seen = {}
        for r in payload.rows:
            seen[r.id] = r
        for r in seen.values():
            stages = {
                s: r.seconds[idx] if idx < len(r.seconds) else None
                for idx, s in enumerate(["checkout", "build", "test", "deploy"])
            }
            started_dt = datetime.fromtimestamp(r.time / 1000.0, tz=timezone.utc)
            await conn.execute(
                """
                insert into public.pipeline_runs (
                  organization_id, project_id, pipeline_id, external_id, pipeline, status, started_at, duration_s,
                  stages, test_failures, deploy_errors
                ) values (%s::uuid, %s::uuid, %s::uuid, %s, %s, %s, %s, %s, %s::jsonb, %s, %s)
                on conflict (project_id, external_id) do update
                  set pipeline_id = excluded.pipeline_id, duration_s = excluded.duration_s, stages = excluded.stages, status = excluded.status
                """,
                (
                    auth.organization_id, project_id, pipeline_id, r.id, name,
                    "failed" if r.status else "success", started_dt, r.duration,
                    json.dumps(stages), r.tests, r.errors,
                ),
            )
    return {"count": len(seen), "project_id": project_id}


@router.post("/reports/save")
async def save_report(payload: SaveReportReq, auth: CurrentAuth):
    if payload.project_id:
        assert_uuid(payload.project_id, "project_id")
    async with db_conn(auth.user_id) as conn:
        cur = await conn.execute(
            """
            insert into public.saved_reports (organization_id, user_id, project_id, title, document)
            values (%s::uuid, %s::uuid, %s::uuid, %s, %s::jsonb)
            returning id::text as id
            """,
            (auth.organization_id, auth.user_id, payload.project_id, payload.title.strip(), json.dumps(payload.document)),
        )
        rid = (await cur.fetchone())["id"]
    return {"id": rid}


@router.get("/reports")
async def list_reports(auth: CurrentAuth):
    async with db_conn(auth.user_id) as conn:
        cur = await conn.execute(
            "select id::text as id, title, project_id::text as project_id, created_at from public.saved_reports where organization_id = %s::uuid order by created_at desc limit 100",
            (auth.organization_id,),
        )
        return await cur.fetchall()


@router.get("/reports/export")
async def export_report(
    auth: CurrentAuth,
    kind: str = Query(default="execution", pattern="^(execution|failure|dormant|project_performance)$"),
    format: str = Query(default="csv", pattern="^(csv|json)$"),
    start: str | None = Query(default=None),
    end: str | None = Query(default=None),
):
    date_cond = ""
    params: list[object] = [auth.organization_id]
    if start and end:
        try:
            s_d = date.fromisoformat(start)
            e_d = date.fromisoformat(end)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="Invalid date format.") from exc
        date_cond = " and (r.started_at at time zone 'UTC')::date between %s::date and %s::date"
        params.extend([s_d, e_d])

    async with db_conn(auth.user_id) as conn:
        if kind in ("execution", "failure"):
            extra = " and r.status = 'failed'" if kind == "failure" else ""
            cur = await conn.execute(
                f"""
                select r.external_id as run_id, p.name as project, r.pipeline, r.branch, r.commit_sha,
                       r.status, r.started_at, r.ended_at, r.duration_s, r.actor, r.trigger_type
                from public.pipeline_runs r
                join public.projects p on p.id = r.project_id
                where r.organization_id = %s::uuid {extra} {date_cond}
                order by r.started_at desc
                limit 5000
                """,
                tuple(params),
            )
            rows = await cur.fetchall()
        elif kind == "dormant":
            cur = await conn.execute(
                """
                with latest_runs as (
                  select distinct on (r.pipeline_id) r.pipeline_id, r.started_at, r.status
                  from public.pipeline_runs r
                  where r.organization_id = %s::uuid and r.pipeline_id is not null
                  order by r.pipeline_id, r.started_at desc
                )
                select w.name as pipeline, p.name as project, w.provider, w.enabled,
                       lr.started_at as last_execution, lr.status as previous_status,
                       extract(day from (now() - coalesce(lr.started_at, w.created_at)))::int as days_since_activity
                from public.pipelines w
                join public.projects p on p.id = w.project_id
                left join latest_runs lr on lr.pipeline_id = w.id
                where w.organization_id = %s::uuid
                  and (lr.started_at is null or lr.started_at < now() - interval '14 days')
                order by days_since_activity desc
                """,
                (auth.organization_id, auth.organization_id),
            )
            rows = await cur.fetchall()
        else:
            cur = await conn.execute(
                """
                select p.name as project, p.provider, p.status, p.priority, p.reviewed_at,
                       count(r.id) as total_runs,
                       count(r.id) filter (where r.status = 'success') as successful_runs,
                       count(r.id) filter (where r.status = 'failed') as failed_runs,
                       round(avg(r.duration_s)::numeric, 2) as avg_duration_s
                from public.projects p
                left join public.pipeline_runs r on r.project_id = p.id
                where p.organization_id = %s::uuid
                group by p.id
                order by total_runs desc, p.name asc
                """,
                (auth.organization_id,),
            )
            rows = await cur.fetchall()

    if format == "json":
        serializable = [{k: (v.isoformat() if hasattr(v, "isoformat") else v) for k, v in row.items()} for row in rows]
        return {"kind": kind, "count": len(serializable), "rows": serializable}

    buf = io.StringIO()
    if rows:
        headers = list(rows[0].keys())
        writer = csv.DictWriter(buf, fieldnames=headers)
        writer.writeheader()
        for row in rows:
            writer.writerow({k: (v.isoformat() if hasattr(v, "isoformat") else v) for k, v in row.items()})
    else:
        buf.write("message\nNo records matched the selected report criteria.\n")
    return Response(
        content=buf.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{kind}-report.csv"'},
    )


@router.get("/reports/{report_id}")
async def get_report(report_id: str, auth: CurrentAuth):
    assert_uuid(report_id, "report_id")
    async with db_conn(auth.user_id) as conn:
        cur = await conn.execute(
            "select id::text as id, title, document, created_at from public.saved_reports where organization_id = %s::uuid and id = %s::uuid",
            (auth.organization_id, report_id),
        )
        row = await cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Report unavailable.")
        return row


class ModelPredictReq(BaseModel):
    pipeline_name: str = Field(min_length=1, max_length=200)
    project_id: str | None = None


class ModelRollbackReq(BaseModel):
    version: str = Field(min_length=1, max_length=32)


@router.get("/intelligence/models")
async def list_custom_models(auth: CurrentAuth):
    async with db_conn(auth.user_id) as conn:
        cur = await conn.execute(
            """
            select id::text as id, name, model_type, description, version, status, is_active,
                   trained_samples, accuracy, precision_score, recall_score, f1_score,
                   confusion_matrix, last_trained_at, created_at
            from public.custom_ml_models
            where organization_id = %s::uuid
            order by created_at asc
            """,
            (auth.organization_id,),
        )
        rows = await cur.fetchall()
    return rows


@router.post("/intelligence/models")
async def create_custom_model(payload: CustomModelReq, auth: CurrentAuth):
    require_permission(auth.role, "projects.write")
    async with db_conn(auth.user_id) as conn:
        cur = await conn.execute(
            """
            insert into public.custom_ml_models (organization_id, created_by, name, model_type, description)
            values (%s::uuid, %s::uuid, %s, %s, %s)
            returning id::text as id, name, model_type, description, version, status, is_active, created_at
            """,
            (auth.organization_id, auth.user_id, payload.name.strip(), payload.model_type, payload.description),
        )
        return await cur.fetchone()


@router.post("/intelligence/models/{model_id}/train")
async def train_custom_model(model_id: str, auth: CurrentAuth, project_id: str | None = Query(default=None)):
    require_permission(auth.role, "projects.write")
    assert_uuid(model_id, "model_id")
    if project_id:
        assert_uuid(project_id, "project_id")
    async with db_conn(auth.user_id) as conn:
        mcur = await conn.execute(
            "select name, version from public.custom_ml_models where organization_id = %s::uuid and id = %s::uuid",
            (auth.organization_id, model_id),
        )
        existing = await mcur.fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Model not found.")

        cond = "organization_id = %s::uuid and status in ('success', 'failed') and duration_s is not null"
        params: list[object] = [auth.organization_id]
        if project_id:
            cond += " and project_id = %s::uuid"
            params.append(project_id)
        rcur = await conn.execute(
            f"""
            select external_id, status, started_at, duration_s, commit_sha, stages, test_failures, deploy_errors
            from public.pipeline_runs
            where {cond}
            order by started_at desc
            limit 2000
            """,
            tuple(params),
        )
        rows = await rcur.fetchall()
        ml_input = [
            {
                "id": r["external_id"],
                "time": r["started_at"].timestamp() * 1000.0,
                "status": 1 if r["status"] == "failed" else 0,
                "duration": float(r["duration_s"]),
                "commit_sha": r["commit_sha"],
                "stages": r["stages"] if isinstance(r["stages"], dict) else {},
                "tests": r["test_failures"],
                "errors": r["deploy_errors"],
            }
            for r in rows
        ]
        res = analyze_pipeline_runs(ml_input)
        m = res.get("model")
        try:
            ver_num = int(str(existing["version"]).lstrip("v")) + 1
        except Exception:
            ver_num = 2
        next_ver = f"v{ver_num}"

        if not m:
            await conn.execute(
                """
                update public.custom_ml_models
                set status = 'Insufficient data', trained_samples = %s, last_trained_at = now(), updated_at = now()
                where organization_id = %s::uuid and id = %s::uuid
                """,
                (len(ml_input), auth.organization_id, model_id),
            )
            await conn.execute(
                "insert into public.audit_logs (organization_id, actor_user_id, action, target, result, metadata) values (%s::uuid, %s::uuid, 'model.train', %s, 'insufficient_data', %s::jsonb)",
                (auth.organization_id, auth.user_id, existing["name"], json.dumps({"version": existing["version"], "samples": len(ml_input)})),
            )
            return {"ok": False, "status": "Insufficient data", "reason": res.get("reason"), "trained_samples": len(ml_input)}

        await conn.execute(
            """
            update public.custom_ml_models
            set status = 'Trained',
                version = %s,
                trained_samples = %s,
                accuracy = %s,
                precision_score = %s,
                recall_score = %s,
                f1_score = %s,
                confusion_matrix = %s::jsonb,
                last_trained_at = now(),
                updated_at = now()
            where organization_id = %s::uuid and id = %s::uuid
            """,
            (
                next_ver, m["train_samples"] + m["test_samples"], m["accuracy"], m["precision"], m["recall"],
                m["f1_score"], json.dumps(m["confusion_matrix"]), auth.organization_id, model_id,
            ),
        )
        await conn.execute(
            "insert into public.audit_logs (organization_id, actor_user_id, action, target, result, metadata) values (%s::uuid, %s::uuid, 'model.train', %s, 'succeeded', %s::jsonb)",
            (auth.organization_id, auth.user_id, existing["name"], json.dumps({"version": next_ver, "samples": m["train_samples"] + m["test_samples"], "accuracy": m["accuracy"]})),
        )
    return {"ok": True, "status": "Trained", "version": next_ver, "model": m}


@router.post("/intelligence/models/{model_id}/predict")
async def predict_with_custom_model(model_id: str, payload: ModelPredictReq, auth: CurrentAuth):
    assert_uuid(model_id, "model_id")
    if payload.project_id:
        assert_uuid(payload.project_id, "project_id")
    async with db_conn(auth.user_id) as conn:
        cond = "organization_id = %s::uuid and pipeline = %s"
        params: list[object] = [auth.organization_id, payload.pipeline_name]
        if payload.project_id:
            cond += " and project_id = %s::uuid"
            params.append(payload.project_id)
        rcur = await conn.execute(
            f"""
            select external_id, status, started_at, duration_s, commit_sha, stages, test_failures, deploy_errors
            from public.pipeline_runs
            where {cond}
            order by started_at desc
            limit 400
            """,
            tuple(params),
        )
        rows = await rcur.fetchall()
    total = len(rows)
    failed = sum(1 for r in rows if r["status"] == "failed")
    if total == 0:
        return {"pipeline_name": payload.pipeline_name, "risk_pct": 0.0, "total_runs": 0, "failed_runs": 0, "confidence": "None", "summary": "No recorded executions for this pipeline yet."}
    fail_rate = failed / total
    ml_input = [
        {
            "id": r["external_id"],
            "time": r["started_at"].timestamp() * 1000.0,
            "status": 1 if r["status"] == "failed" else 0,
            "duration": float(r["duration_s"]),
            "commit_sha": r["commit_sha"],
            "stages": r["stages"] if isinstance(r["stages"], dict) else {},
            "tests": r["test_failures"],
            "errors": r["deploy_errors"],
        }
        for r in rows
        if r["status"] in ("success", "failed") and r["duration_s"] is not None
    ]
    res = analyze_pipeline_runs(ml_input)
    model_prob = res.get("model", {}).get("failure_probability") if res.get("model") else None
    risk_pct = round(float(model_prob if model_prob is not None else fail_rate) * 100.0, 1)
    confidence = "High" if total >= 12 else ("Medium" if total >= 5 else "Low")
    tier = "High" if risk_pct >= 50 else ("Moderate" if risk_pct >= 20 else "Low")
    return {
        "pipeline_name": payload.pipeline_name,
        "risk_pct": risk_pct,
        "risk_tier": tier,
        "total_runs": total,
        "failed_runs": failed,
        "failure_rate_pct": round(fail_rate * 100.0, 1),
        "confidence": confidence,
        "summary": f"{payload.pipeline_name} — Risk {tier} {risk_pct}% — {failed} failed of {total} runs ({round(fail_rate * 100.0, 1)}% failure rate) — Confidence {confidence}",
    }


@router.get("/intelligence/models/{model_id}/history")
async def get_model_version_history(model_id: str, auth: CurrentAuth):
    assert_uuid(model_id, "model_id")
    async with db_conn(auth.user_id) as conn:
        mcur = await conn.execute(
            "select name from public.custom_ml_models where organization_id = %s::uuid and id = %s::uuid",
            (auth.organization_id, model_id),
        )
        row = await mcur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Model not found.")
        lcur = await conn.execute(
            """
            select id::text as id, action, result, metadata, created_at
            from public.audit_logs
            where organization_id = %s::uuid and target = %s and action in ('model.train', 'model.rollback')
            order by created_at desc
            limit 20
            """,
            (auth.organization_id, row["name"]),
        )
        return await lcur.fetchall()


@router.post("/intelligence/models/{model_id}/rollback")
async def rollback_custom_model(model_id: str, payload: ModelRollbackReq, auth: CurrentAuth):
    require_permission(auth.role, "projects.write")
    assert_uuid(model_id, "model_id")
    async with db_conn(auth.user_id) as conn:
        cur = await conn.execute(
            """
            update public.custom_ml_models
            set version = %s, updated_at = now()
            where organization_id = %s::uuid and id = %s::uuid
            returning name
            """,
            (payload.version.strip(), auth.organization_id, model_id),
        )
        row = await cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Model not found.")
        await conn.execute(
            "insert into public.audit_logs (organization_id, actor_user_id, action, target, result, metadata) values (%s::uuid, %s::uuid, 'model.rollback', %s, 'succeeded', %s::jsonb)",
            (auth.organization_id, auth.user_id, row["name"], json.dumps({"version": payload.version.strip()})),
        )
    return {"ok": True, "version": payload.version.strip()}


@router.post("/intelligence/models/{model_id}/activate")
async def activate_custom_model(model_id: str, auth: CurrentAuth):
    require_permission(auth.role, "projects.write")
    assert_uuid(model_id, "model_id")
    async with db_conn(auth.user_id) as conn:
        await conn.execute("update public.custom_ml_models set is_active = false where organization_id = %s::uuid", (auth.organization_id,))
        await conn.execute("update public.custom_ml_models set is_active = true where organization_id = %s::uuid and id = %s::uuid", (auth.organization_id, model_id))
    return {"ok": True}


@router.delete("/intelligence/models/{model_id}")
async def delete_custom_model(model_id: str, auth: CurrentAuth):
    require_permission(auth.role, "projects.write")
    assert_uuid(model_id, "model_id")
    async with db_conn(auth.user_id) as conn:
        await conn.execute("delete from public.custom_ml_models where organization_id = %s::uuid and id = %s::uuid", (auth.organization_id, model_id))
    return {"ok": True}


async def _answer_workspace_query(conn, org_id: str, question: str, project_id: str | None = None) -> tuple[str, list[dict[str, Any]]]:
    q = question.lower()
    stats_cur = await conn.execute(
        """
        select
          count(*) as total,
          count(*) filter (where status = 'failed') as failed,
          count(*) filter (where status = 'success') as passed,
          round(avg(duration_s)::numeric, 1) as avg_s
        from public.pipeline_runs
        where organization_id = %s::uuid
        """,
        (org_id,),
    )
    st = await stats_cur.fetchone()
    if st["total"] == 0:
        return (
            "No pipeline runs exist in your workspace records yet. Connect a provider in Integrations and synchronize a repository to analyze runs, failures, and dormant pipelines.",
            [],
        )

    if "dormant" in q:
        dcur = await conn.execute(
            """
            with lr as (
              select distinct on (pipeline_id) pipeline_id, started_at
              from public.pipeline_runs where organization_id = %s::uuid and pipeline_id is not null
              order by pipeline_id, started_at desc
            )
            select w.name, p.name as project_name, lr.started_at
            from public.pipelines w
            join public.projects p on p.id = w.project_id
            left join lr on lr.pipeline_id = w.id
            where w.organization_id = %s::uuid
              and (lr.started_at is null or lr.started_at < now() - interval '14 days')
            limit 8
            """,
            (org_id, org_id),
        )
        drows = await dcur.fetchall()
        if not drows:
            return "No dormant pipelines (14+ days without execution) were found in your workspace records.", []
        names = ", ".join(f"{r['name']} ({r['project_name']})" for r in drows)
        return f"Found {len(drows)} dormant pipeline(s) inactive for 14+ days: {names}.", drows

    if "fail" in q or "error" in q or "why" in q or "explain" in q:
        fcur = await conn.execute(
            """
            select r.id::text as run_id, r.external_id, r.pipeline, r.branch, r.started_at, p.name as project_name,
                   fa.category, fa.summary
            from public.pipeline_runs r
            join public.projects p on p.id = r.project_id
            left join public.failure_analyses fa on fa.run_id = r.id
            where r.organization_id = %s::uuid and r.status = 'failed'
            order by r.started_at desc
            limit 5
            """,
            (org_id,),
        )
        frows = await fcur.fetchall()
        if not frows:
            return f"Workspace records show {st['total']} run(s) with 0 failures.", []
        top = frows[0]
        cause = f" Cause: {top['category'].replace('_', ' ')} — {top['summary']}" if top.get("category") else " Open the run detail and retrieve provider logs to classify root cause."
        return (
            f"Latest failed run: {top['pipeline']} #{top['external_id']} on {top['project_name']} (branch {top['branch'] or 'unknown'}).{cause}",
            frows,
        )

    if "slow" in q or "optim" in q or "fast" in q or "duration" in q:
        ocur = await conn.execute(
            """
            select pipeline_name, category, problem_detected, expected_improvement
            from public.optimization_recommendations
            where organization_id = %s::uuid
            order by updated_at desc
            limit 4
            """,
            (org_id,),
        )
        orows = await ocur.fetchall()
        if orows:
            items = "; ".join(f"{r['pipeline_name']}: {r['problem_detected']} ({r['expected_improvement']})" for r in orows)
            return f"Average run duration is {st['avg_s']}s across {st['total']} run(s). Optimization findings: {items}", orows
        return f"Average run duration is {st['avg_s']}s across {st['total']} run(s). Open Analytics & Optimization to evaluate stage bottlenecks.", []

    return (
        f"Workspace summary from PostgreSQL records: {st['total']} total run(s), {st['passed']} successful, {st['failed']} failed, average duration {st['avg_s']}s.",
        [],
    )


@router.post("/teammates/ask")
async def ask_teammate(payload: TeammateAskReq, auth: CurrentAuth):
    async with db_conn(auth.user_id) as conn:
        if payload.teammate == "failure_explainer":
            if payload.run_id:
                assert_uuid(payload.run_id, "run_id")
                rcur = await conn.execute(
                    """
                    select r.id::text as id, r.external_id, r.pipeline, r.branch, r.status, r.started_at, p.name as project_name
                    from public.pipeline_runs r join public.projects p on p.id = r.project_id
                    where r.organization_id = %s::uuid and r.id = %s::uuid
                    """,
                    (auth.organization_id, payload.run_id),
                )
            elif payload.external_id:
                rcur = await conn.execute(
                    """
                    select r.id::text as id, r.external_id, r.pipeline, r.branch, r.status, r.started_at, p.name as project_name
                    from public.pipeline_runs r join public.projects p on p.id = r.project_id
                    where r.organization_id = %s::uuid and r.external_id = %s
                    order by r.started_at desc limit 1
                    """,
                    (auth.organization_id, payload.external_id.strip()),
                )
            else:
                rcur = await conn.execute(
                    """
                    select r.id::text as id, r.external_id, r.pipeline, r.branch, r.status, r.started_at, p.name as project_name
                    from public.pipeline_runs r join public.projects p on p.id = r.project_id
                    where r.organization_id = %s::uuid and r.status = 'failed'
                    order by r.started_at desc limit 1
                    """,
                    (auth.organization_id,),
                )
            run = await rcur.fetchone()
            if not run:
                return {"teammate": payload.teammate, "answer": "No failed runs in records to explain.", "evidence": [], "run": None}

            fcur = await conn.execute(
                "select category, confidence, summary, evidence_lines from public.failure_analyses where run_id = %s::uuid order by confidence desc",
                (run["id"],),
            )
            analyses = await fcur.fetchall()
            if analyses:
                top = analyses[0]
                return {
                    "teammate": payload.teammate,
                    "run": run,
                    "answer": f"{run['pipeline']} #{run['external_id']} ({run['project_name']}) failed with {top['category'].replace('_', ' ')} ({int(top['confidence']*100)}% confidence): {top['summary']}",
                    "evidence": top["evidence_lines"],
                }
            return {
                "teammate": payload.teammate,
                "run": run,
                "answer": f"Run {run['pipeline']} #{run['external_id']} failed, but no log evidence is cached yet. Open the run detail page and click Retrieve Provider Logs.",
                "evidence": [],
            }

        if payload.teammate == "log_analyst":
            lcur = await conn.execute(
                """
                select m.run_id::text as run_id, m.job_id, m.storage_bucket, m.storage_path, r.pipeline, r.external_id
                from public.pipeline_log_metadata m
                join public.pipeline_runs r on r.id = m.run_id
                where m.organization_id = %s::uuid
                order by m.fetched_at desc limit 1
                """,
                (auth.organization_id,),
            )
            meta = await lcur.fetchone()
            if not meta:
                return {"teammate": payload.teammate, "answer": "Log Analyst: No fetched logs in records yet. Retrieve logs on any pipeline run first.", "evidence": []}
            raw = await storage_service.get_object(meta["storage_bucket"], meta["storage_path"])
            if not raw:
                return {"teammate": payload.teammate, "answer": "Log Analyst: Log metadata found, but object file is unavailable.", "evidence": []}
            text = raw.decode("utf-8", errors="replace")
            findings = analyze_failure_logs(text)
            err_lines = [l for l in text.splitlines() if any(tok in l.lower() for tok in ("error", "failed", "fatal", "exception"))][:8]
            return {
                "teammate": payload.teammate,
                "answer": f"Log Analyst inspected {meta['pipeline']} #{meta['external_id']} ({len(text.splitlines())} lines). Primary classification: {findings[0]['category'].replace('_', ' ')}.",
                "evidence": [{"line_number": i + 1, "text": l} for i, l in enumerate(err_lines)],
            }

        if payload.teammate == "release_guard":
            rcur = await conn.execute(
                """
                select count(*) filter (where status = 'failed' and started_at >= now() - interval '24 hours') as recent_fails,
                       count(*) filter (where status = 'running') as active_runs,
                       count(*) as total
                from public.pipeline_runs where organization_id = %s::uuid
                """,
                (auth.organization_id,),
            )
            rg = await rcur.fetchone()
            status_msg = "Clean in records over the last 24 hours." if rg["recent_fails"] == 0 else f"{rg['recent_fails']} failed run(s) detected in the last 24 hours — review before deploying."
            return {
                "teammate": payload.teammate,
                "answer": f"Release Guard: {status_msg} Active running executions: {rg['active_runs']}. Total recorded runs: {rg['total']}.",
                "evidence": [],
            }

        answer, ev = await _answer_workspace_query(conn, auth.organization_id, payload.question or "optimize slow pipelines", payload.project_id)
        return {"teammate": payload.teammate, "answer": answer, "evidence": ev}


@router.get("/chat/threads")
async def list_chat_threads(auth: CurrentAuth):
    async with db_conn(auth.user_id) as conn:
        cur = await conn.execute(
            """
            select thread_id, count(*) as message_count, max(created_at) as last_message_at,
                   min(content) filter (where role = 'user') as first_prompt
            from public.ai_chat_messages
            where organization_id = %s::uuid
            group by thread_id
            order by max(created_at) desc
            limit 40
            """,
            (auth.organization_id,),
        )
        return await cur.fetchall()


@router.get("/chat")
async def list_chat_messages(auth: CurrentAuth, thread_id: str = Query(default="default")):
    async with db_conn(auth.user_id) as conn:
        cur = await conn.execute(
            """
            select id::text as id, thread_id, role, content, created_at
            from public.ai_chat_messages
            where organization_id = %s::uuid and thread_id = %s
            order by created_at asc
            limit 200
            """,
            (auth.organization_id, thread_id),
        )
        return await cur.fetchall()


@router.post("/chat")
async def post_chat_message(payload: ChatPostReq, auth: CurrentAuth):
    if payload.project_id:
        assert_uuid(payload.project_id, "project_id")
    async with db_conn(auth.user_id) as conn:
        await conn.execute(
            """
            insert into public.ai_chat_messages (organization_id, user_id, thread_id, role, content, context_project_id)
            values (%s::uuid, %s::uuid, %s, 'user', %s, %s::uuid)
            """,
            (auth.organization_id, auth.user_id, payload.thread_id, payload.message.strip(), payload.project_id),
        )
        answer, _ = await _answer_workspace_query(conn, auth.organization_id, payload.message, payload.project_id)
        cur = await conn.execute(
            """
            insert into public.ai_chat_messages (organization_id, user_id, thread_id, role, content, context_project_id)
            values (%s::uuid, %s::uuid, %s, 'assistant', %s, %s::uuid)
            returning id::text as id, thread_id, role, content, created_at
            """,
            (auth.organization_id, auth.user_id, payload.thread_id, answer, payload.project_id),
        )
        return await cur.fetchone()


@router.delete("/chat")
async def clear_chat_thread(auth: CurrentAuth, thread_id: str = Query(default="default")):
    async with db_conn(auth.user_id) as conn:
        await conn.execute(
            "delete from public.ai_chat_messages where organization_id = %s::uuid and thread_id = %s",
            (auth.organization_id, thread_id),
        )
    return {"ok": True}
