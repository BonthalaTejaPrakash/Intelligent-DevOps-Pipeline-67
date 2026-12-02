from __future__ import annotations

import json
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, BackgroundTasks, HTTPException
from pydantic import BaseModel, Field

from app.db import db_conn
from app.deps import CurrentAuth
from app.security import assert_uuid, require_permission
from app.services.notifications import process_one_delivery

router = APIRouter(prefix="/api/notifications", tags=["notifications"])


class NotificationPrefsReq(BaseModel):
    event_channels: dict[str, list[str]]
    min_severity: str = Field(default="info", pattern="^(info|warning|critical)$")
    quiet_hours_start: str | None = None
    quiet_hours_end: str | None = None
    timezone: str = Field(default="UTC", max_length=64)
    frequency: str = Field(default="immediate", pattern="^(immediate|hourly_digest|daily_digest)$")
    max_retries: int = Field(default=5, ge=1, le=10)


class SnoozeNoteReq(BaseModel):
    hours: int = Field(default=4, ge=1, le=168)


@router.get("")
async def list_notifications(auth: CurrentAuth):
    async with db_conn(auth.user_id) as conn:
        cur = await conn.execute(
            """
            select id::text as id, project_id::text as project_id, kind, severity, title, detail,
                   action_url, created_at, read_at, snoozed_until, dismissed_at
            from public.notification_events
            where organization_id = %s::uuid and dismissed_at is null
            order by created_at desc
            limit 150
            """,
            (auth.organization_id,),
        )
        return await cur.fetchall()


@router.post("/{event_id}/read")
async def mark_read(event_id: str, auth: CurrentAuth):
    assert_uuid(event_id, "event_id")
    async with db_conn(auth.user_id) as conn:
        await conn.execute(
            "update public.notification_events set read_at = now() where organization_id = %s::uuid and id = %s::uuid",
            (auth.organization_id, event_id),
        )
    return {"ok": True}


@router.post("/{event_id}/snooze")
async def snooze_notification(event_id: str, payload: SnoozeNoteReq, auth: CurrentAuth):
    assert_uuid(event_id, "event_id")
    until = datetime.now(timezone.utc) + timedelta(hours=payload.hours)
    async with db_conn(auth.user_id) as conn:
        await conn.execute(
            "update public.notification_events set snoozed_until = %s where organization_id = %s::uuid and id = %s::uuid",
            (until, auth.organization_id, event_id),
        )
    return {"ok": True}


@router.post("/{event_id}/dismiss")
async def dismiss_notification(event_id: str, auth: CurrentAuth):
    assert_uuid(event_id, "event_id")
    async with db_conn(auth.user_id) as conn:
        await conn.execute(
            "update public.notification_events set dismissed_at = now() where organization_id = %s::uuid and id = %s::uuid",
            (auth.organization_id, event_id),
        )
    return {"ok": True}


@router.get("/preferences")
async def get_preferences(auth: CurrentAuth):
    async with db_conn(auth.user_id) as conn:
        cur = await conn.execute(
            """
            select event_channels, min_severity, quiet_hours_start, quiet_hours_end, timezone, frequency, max_retries
            from public.notification_preferences
            where organization_id = %s::uuid and user_id = %s::uuid
            """,
            (auth.organization_id, auth.user_id),
        )
        row = await cur.fetchone()
        if row:
            return row
    return {
        "event_channels": {
            "pipeline_failure": ["in_app", "gmail", "telegram"],
            "pipeline_success": ["in_app"],
            "deployment_failure": ["in_app", "gmail", "telegram"],
            "deployment_success": ["in_app"],
            "critical_error": ["in_app", "gmail", "telegram"],
            "repeated_failure": ["in_app", "gmail", "telegram"],
            "performance_degradation": ["in_app"],
            "project_reminder": ["in_app", "gmail", "telegram"],
            "unreviewed_project": ["in_app", "gmail"],
            "integration_disconnected": ["in_app", "gmail", "telegram"],
            "scheduled_pipeline": ["in_app"],
        },
        "min_severity": "info",
        "quiet_hours_start": None,
        "quiet_hours_end": None,
        "timezone": "UTC",
        "frequency": "immediate",
        "max_retries": 5,
    }


@router.post("/preferences")
async def save_preferences(payload: NotificationPrefsReq, auth: CurrentAuth):
    require_permission(auth.role, "notifications.manage")
    clean_channels = {
        k: [c for c in v if c in ("in_app", "gmail", "telegram")]
        for k, v in payload.event_channels.items()
    }
    async with db_conn(auth.user_id) as conn:
        await conn.execute(
            """
            insert into public.notification_preferences (
              organization_id, user_id, event_channels, min_severity, quiet_hours_start, quiet_hours_end, timezone, frequency, max_retries
            ) values (%s::uuid, %s::uuid, %s::jsonb, %s, %s, %s, %s, %s, %s)
            on conflict (organization_id, user_id) do update
              set event_channels = excluded.event_channels,
                  min_severity = excluded.min_severity,
                  quiet_hours_start = excluded.quiet_hours_start,
                  quiet_hours_end = excluded.quiet_hours_end,
                  timezone = excluded.timezone,
                  frequency = excluded.frequency,
                  max_retries = excluded.max_retries,
                  updated_at = now()
            """,
            (
                auth.organization_id, auth.user_id, json.dumps(clean_channels), payload.min_severity,
                payload.quiet_hours_start, payload.quiet_hours_end, payload.timezone, payload.frequency, payload.max_retries,
            ),
        )
    return {"ok": True}


@router.get("/deliveries")
async def list_deliveries(auth: CurrentAuth):
    async with db_conn(auth.user_id) as conn:
        cur = await conn.execute(
            """
            select d.id::text as id, d.channel, d.state, d.tries, d.last_error, d.delivered_at, d.available_at,
                   e.title, e.kind, e.severity
            from public.notification_deliveries d
            join public.notification_events e on e.id = d.event_id
            where d.organization_id = %s::uuid
            order by d.available_at desc
            limit 100
            """,
            (auth.organization_id,),
        )
        return await cur.fetchall()


@router.post("/test")
async def send_test_notification(background_tasks: BackgroundTasks, auth: CurrentAuth):
    require_permission(auth.role, "notifications.manage")
    event_key = f"test:{uuid.uuid4()}"
    async with db_conn(auth.user_id) as conn:
        icur = await conn.execute(
            "select provider from public.integrations where organization_id = %s::uuid and status = 'connected' and provider in ('gmail', 'telegram')",
            (auth.organization_id,),
        )
        connected_channels = ["in_app"] + [r["provider"] for r in await icur.fetchall()]
        ecur = await conn.execute(
            """
            insert into public.notification_events (organization_id, event_key, kind, severity, title, detail)
            values (%s::uuid, %s, 'test', 'info', 'DevOps Intelligence test notification', %s)
            returning id::text as id
            """,
            (auth.organization_id, event_key, f"Triggered by {auth.email}"),
        )
        event_id = (await ecur.fetchone())["id"]
        for ch in connected_channels:
            await conn.execute(
                "insert into public.notification_deliveries (event_id, organization_id, channel) values (%s::uuid, %s::uuid, %s)",
                (event_id, auth.organization_id, ch),
            )
    for _ in connected_channels:
        background_tasks.add_task(process_one_delivery)
    return {"ok": True, "channels": connected_channels}
