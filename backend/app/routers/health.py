from __future__ import annotations

from fastapi import APIRouter, Header, HTTPException

from app.config import get_settings
from app.db import health_check as db_health
from app.services.notifications import process_one_delivery, tick_due_reminders
from app.services.sync_worker import process_one_execution, process_one_sync_job, schedule_periodic_syncs

router = APIRouter(tags=["health"])


@router.get("/api/health")
async def health():
    ok_db = await db_health()
    return {
        "status": "ok" if ok_db else "degraded",
        "database": "up" if ok_db else "down",
    }


@router.post("/api/jobs/tick")
async def jobs_tick(authorization: str | None = Header(default=None)):
    settings = get_settings()
    if not settings.job_secret or authorization != f"Bearer {settings.job_secret}":
        raise HTTPException(status_code=403, detail="Worker authorization required.")
    reminders = await tick_due_reminders()
    scheduled = await schedule_periodic_syncs()
    delivered = await process_one_delivery()
    executed = await process_one_execution()
    synced = await process_one_sync_job()
    return {
        "reminders_queued": reminders,
        "syncs_scheduled": scheduled,
        "processed": int(delivered or executed or synced),
    }
