from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from app.db import db_conn
from app.deps import CurrentAuth
from app.security import assert_uuid, require_permission

router = APIRouter(prefix="/api", tags=["calendar"])


class CalendarEventReq(BaseModel):
    project_id: str
    title: str = Field(min_length=1, max_length=200)
    kind: str = Field(default="Review", pattern="^(Deadline|Schedule|Maintenance|Review|Reminder)$")
    description: str | None = Field(default=None, max_length=500)
    scheduled_at: str


class ReminderReq(BaseModel):
    project_id: str
    title: str = Field(min_length=1, max_length=200)
    preset: str = Field(default="custom", pattern="^(3_months|6_months|custom)$")
    remind_at: str | None = None
    channels: list[str] = Field(default_factory=lambda: ["in_app"])
    repeat_interval: str = Field(default="none", pattern="^(none|daily|weekly|monthly|quarterly)$")


class SnoozeReq(BaseModel):
    hours: int = Field(default=24, ge=1, le=720)


@router.get("/calendar")
async def list_calendar(
    auth: CurrentAuth,
    from_ts: str | None = Query(default=None, alias="from"),
    until_ts: str | None = Query(default=None, alias="until"),
):
    conditions = ["c.organization_id = %s::uuid"]
    params: list[object] = [auth.organization_id]
    if from_ts and until_ts:
        try:
            a = datetime.fromisoformat(from_ts.replace("Z", "+00:00"))
            b = datetime.fromisoformat(until_ts.replace("Z", "+00:00"))
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="Invalid calendar date period.") from exc
        if a >= b or (b - a).days > 45:
            raise HTTPException(status_code=400, detail="Calendar period must be <= 45 days.")
        conditions.append("c.scheduled_at >= %s and c.scheduled_at < %s")
        params.extend([a, b])

    where_sql = " and ".join(conditions)
    async with db_conn(auth.user_id) as conn:
        ecur = await conn.execute(
            f"""
            select c.id::text as id, c.project_id::text as project_id, c.title, c.kind, c.description,
                   c.scheduled_at, c.completed_at, p.name as project_name
            from public.calendar_events c
            join public.projects p on p.id = c.project_id
            where {where_sql}
            order by c.scheduled_at asc
            limit 1000
            """,
            tuple(params),
        )
        events = await ecur.fetchall()

        rcur = await conn.execute(
            """
            select r.id::text as id, r.project_id::text as project_id, r.title, r.preset, r.remind_at,
                   r.channels, r.repeat_interval, r.snoozed_until, r.completed_at, p.name as project_name
            from public.reminders r
            join public.projects p on p.id = r.project_id
            where r.organization_id = %s::uuid
            order by r.remind_at asc
            limit 500
            """,
            (auth.organization_id,),
        )
        reminders = await rcur.fetchall()

        scur = await conn.execute(
            """
            select r.id::text as id, b.scheduled_at, b.concurrency, r.state, r.branch,
                   w.name as workflow_name, p.name as project_name
            from public.execution_requests r
            join public.execution_batches b on b.id = r.batch_id
            join public.pipelines w on w.id = r.workflow_id
            join public.projects p on p.id = w.project_id
            where b.organization_id = %s::uuid
            order by b.scheduled_at asc
            limit 200
            """,
            (auth.organization_id,),
        )
        scheduled_executions = await scur.fetchall()
    return {"events": events, "reminders": reminders, "scheduled_executions": scheduled_executions}


@router.post("/calendar")
async def create_calendar_event(payload: CalendarEventReq, auth: CurrentAuth):
    require_permission(auth.role, "projects.write")
    assert_uuid(payload.project_id, "project_id")
    try:
        sched = datetime.fromisoformat(payload.scheduled_at.replace("Z", "+00:00"))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid scheduled_at timestamp.") from exc

    async with db_conn(auth.user_id) as conn:
        cur = await conn.execute(
            """
            insert into public.calendar_events (organization_id, project_id, created_by, title, kind, description, scheduled_at)
            values (%s::uuid, %s::uuid, %s::uuid, %s, %s, %s, %s)
            returning id::text as id
            """,
            (auth.organization_id, payload.project_id, auth.user_id, payload.title.strip(), payload.kind, payload.description, sched),
        )
        ev_id = (await cur.fetchone())["id"]
    return {"ok": True, "id": ev_id}


@router.post("/calendar/{event_id}/complete")
async def complete_calendar_event(event_id: str, auth: CurrentAuth):
    require_permission(auth.role, "projects.write")
    assert_uuid(event_id, "event_id")
    async with db_conn(auth.user_id) as conn:
        await conn.execute(
            "update public.calendar_events set completed_at = now() where organization_id = %s::uuid and id = %s::uuid",
            (auth.organization_id, event_id),
        )
    return {"ok": True}


@router.delete("/calendar/{event_id}")
async def delete_calendar_event(event_id: str, auth: CurrentAuth):
    require_permission(auth.role, "projects.write")
    assert_uuid(event_id, "event_id")
    async with db_conn(auth.user_id) as conn:
        await conn.execute(
            "delete from public.calendar_events where organization_id = %s::uuid and id = %s::uuid",
            (auth.organization_id, event_id),
        )
    return {"ok": True}


@router.post("/reminders")
async def create_reminder(payload: ReminderReq, auth: CurrentAuth):
    require_permission(auth.role, "projects.write")
    assert_uuid(payload.project_id, "project_id")
    now = datetime.now(timezone.utc)
    if payload.preset == "3_months":
        remind_dt = now + timedelta(days=90)
    elif payload.preset == "6_months":
        remind_dt = now + timedelta(days=180)
    else:
        if not payload.remind_at:
            raise HTTPException(status_code=400, detail="Custom date and time required for custom reminder.")
        try:
            remind_dt = datetime.fromisoformat(payload.remind_at.replace("Z", "+00:00"))
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="Invalid reminder date/time.") from exc

    channels = [c for c in payload.channels if c in ("in_app", "gmail", "telegram")] or ["in_app"]
    reminder_key = f"{payload.preset}:{remind_dt.strftime('%Y-%m-%dT%H:%M')}:{payload.title.strip().lower()[:40]}"

    async with db_conn(auth.user_id) as conn:
        cur = await conn.execute(
            """
            insert into public.reminders (
              organization_id, project_id, user_id, reminder_key, title, preset, remind_at, channels, repeat_interval
            ) values (%s::uuid, %s::uuid, %s::uuid, %s, %s, %s, %s, %s, %s)
            on conflict (organization_id, project_id, reminder_key) do nothing
            returning id::text as id
            """,
            (
                auth.organization_id, payload.project_id, auth.user_id, reminder_key,
                payload.title.strip(), payload.preset, remind_dt, channels, payload.repeat_interval,
            ),
        )
        row = await cur.fetchone()
        if not row:
            raise HTTPException(status_code=409, detail="An identical reminder is already scheduled for this project and time.")
        await conn.execute(
            "update public.projects set next_review_at = %s where organization_id = %s::uuid and id = %s::uuid",
            (remind_dt, auth.organization_id, payload.project_id),
        )
    return {"ok": True, "id": row["id"], "remind_at": remind_dt.isoformat()}


@router.post("/reminders/{reminder_id}/snooze")
async def snooze_reminder(reminder_id: str, payload: SnoozeReq, auth: CurrentAuth):
    assert_uuid(reminder_id, "reminder_id")
    until = datetime.now(timezone.utc) + timedelta(hours=payload.hours)
    async with db_conn(auth.user_id) as conn:
        await conn.execute(
            "update public.reminders set snoozed_until = %s where organization_id = %s::uuid and id = %s::uuid",
            (until, auth.organization_id, reminder_id),
        )
    return {"ok": True, "snoozed_until": until.isoformat()}


@router.post("/reminders/{reminder_id}/complete")
async def complete_reminder(reminder_id: str, auth: CurrentAuth):
    assert_uuid(reminder_id, "reminder_id")
    async with db_conn(auth.user_id) as conn:
        await conn.execute(
            "update public.reminders set completed_at = now() where organization_id = %s::uuid and id = %s::uuid",
            (auth.organization_id, reminder_id),
        )
    return {"ok": True}
