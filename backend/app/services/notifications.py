from __future__ import annotations

import base64
import logging
import uuid
from datetime import datetime, time as dt_time, timedelta, timezone
from typing import Any
from zoneinfo import ZoneInfo

import httpx

from app.config import get_settings
from app.db import db_conn
from app.security import decrypt_secret, encrypt_secret, utcnow
from app.services.providers import exchange_oauth_code

logger = logging.getLogger("devops.notifications")


async def get_provider_token(organization_id: str, provider: str) -> dict[str, Any] | None:
    async with db_conn() as conn:
        cur = await conn.execute(
            "select ciphertext from public.encrypted_credentials where organization_id = %s::uuid and provider = %s",
            (organization_id, provider),
        )
        row = await cur.fetchone()
        if not row:
            return None
        data = decrypt_secret(row["ciphertext"])
        expires_at = data.get("expires_at")
        if expires_at and expires_at < int(datetime.now(timezone.utc).timestamp() * 1000) + 60_000:
            if data.get("refresh_token") and provider in ("github", "gitlab", "bitbucket", "azure", "gmail"):
                refreshed = await exchange_oauth_code(
                    provider,
                    {"grant_type": "refresh_token", "refresh_token": data["refresh_token"]},
                )
                merged = {**data, **refreshed}
                await conn.execute(
                    "update public.encrypted_credentials set ciphertext = %s, updated_at = now() where organization_id = %s::uuid and provider = %s",
                    (encrypt_secret(merged), organization_id, provider),
                )
                return merged
        return data


async def send_telegram_message(chat_id: int | str, text: str) -> None:
    settings = get_settings()
    if not settings.telegram_bot_token:
        raise RuntimeError("TELEGRAM_BOT_TOKEN is not configured.")
    async with httpx.AsyncClient(timeout=12.0) as client:
        resp = await client.post(
            f"https://api.telegram.org/bot{settings.telegram_bot_token}/sendMessage",
            json={"chat_id": chat_id, "text": text},
        )
        if not resp.is_success or not resp.json().get("ok"):
            raise RuntimeError(f"Telegram delivery failed (HTTP {resp.status_code}).")


async def send_gmail_message(organization_id: str, to_email: str, subject: str, body: str) -> None:
    token_data = await get_provider_token(organization_id, "gmail")
    if not token_data or not token_data.get("access_token"):
        raise RuntimeError("Gmail integration is disconnected.")
    if "\r" in to_email or "\n" in to_email:
        raise RuntimeError("Invalid recipient email.")
    mime = f"To: {to_email}\r\nSubject: {subject}\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n{body}"
    raw = base64.urlsafe_b64encode(mime.encode("utf-8")).rstrip(b"=").decode("ascii")
    async with httpx.AsyncClient(timeout=15.0) as client:
        resp = await client.post(
            "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
            headers={"Authorization": f"Bearer {token_data['access_token']}"},
            json={"raw": raw},
        )
        if not resp.is_success:
            raise RuntimeError(f"Gmail API returned HTTP {resp.status_code}.")


_SEVERITY_RANK = {"info": 0, "warning": 1, "critical": 2}


def _next_repeat_time(current: datetime, repeat_interval: str) -> datetime | None:
    if repeat_interval == "daily":
        return current + timedelta(days=1)
    if repeat_interval == "weekly":
        return current + timedelta(days=7)
    if repeat_interval == "monthly":
        return current + timedelta(days=30)
    if repeat_interval == "quarterly":
        return current + timedelta(days=90)
    return None


def _is_in_quiet_hours(now_utc: datetime, start_str: str | None, end_str: str | None, tz_name: str | None) -> bool:
    if not start_str or not end_str:
        return False
    try:
        tz = ZoneInfo(tz_name or "UTC")
    except Exception:
        tz = timezone.utc
    try:
        sh, sm = (int(x) for x in start_str.split(":", 1))
        eh, em = (int(x) for x in end_str.split(":", 1))
        start_t = dt_time(sh, sm)
        end_t = dt_time(eh, em)
    except Exception:
        return False
    local_t = now_utc.astimezone(tz).time()
    if start_t <= end_t:
        return start_t <= local_t < end_t
    return local_t >= start_t or local_t < end_t


async def tick_due_reminders() -> int:
    """Create non-duplicate review/reminder notification events for overdue items."""
    count = 0
    async with db_conn() as conn:
        cur = await conn.execute(
            """
            select r.id::text as id, r.organization_id::text as org_id, r.project_id::text as project_id,
                   r.title, r.remind_at, r.channels, r.repeat_interval, p.name as project_name, p.reviewed_at
            from public.reminders r
            join public.projects p on p.id = r.project_id
            where r.completed_at is null
              and r.remind_at <= now()
              and (r.snoozed_until is null or r.snoozed_until <= now())
              and (r.last_notified_at is null or r.last_notified_at < r.remind_at)
              and (p.reviewed_at is null or p.reviewed_at < r.created_at)
            limit 100
            """
        )
        due_rows = await cur.fetchall()
        for row in due_rows:
            event_key = f"reminder:{row['id']}:{row['remind_at'].isoformat()}"
            last_rev = row["reviewed_at"].isoformat() if row["reviewed_at"] else "Never reviewed"
            detail = f"Project: {row['project_name']} · Last reviewed: {last_rev}"
            ev_cur = await conn.execute(
                """
                insert into public.notification_events (organization_id, project_id, event_key, kind, severity, title, detail, action_url)
                values (%s::uuid, %s::uuid, %s, 'project_reminder', 'warning', %s, %s, %s)
                on conflict (organization_id, event_key) do nothing
                returning id::text as id
                """,
                (row["org_id"], row["project_id"], event_key, row["title"], detail, f"/projects?highlight={row['project_id']}"),
            )
            ev = await ev_cur.fetchone()
            if ev:
                count += 1
                for ch in row["channels"] or ["in_app"]:
                    if ch in ("in_app", "gmail", "telegram"):
                        await conn.execute(
                            """
                            insert into public.notification_deliveries (event_id, organization_id, channel)
                            values (%s::uuid, %s::uuid, %s)
                            on conflict do nothing
                            """,
                            (ev["id"], row["org_id"], ch),
                        )
            next_at = _next_repeat_time(row["remind_at"], row.get("repeat_interval") or "none")
            if next_at:
                await conn.execute(
                    "update public.reminders set last_notified_at = now(), remind_at = %s where id = %s::uuid",
                    (next_at, row["id"]),
                )
            else:
                await conn.execute("update public.reminders set last_notified_at = now() where id = %s::uuid", (row["id"],))
    return count


async def process_one_delivery() -> bool:
    lease = str(uuid.uuid4())
    async with db_conn() as conn:
        cur = await conn.execute(
            """
            update public.notification_deliveries
            set state = 'processing',
                tries = tries + 1,
                lease = %s::uuid,
                available_at = now() + interval '3 minutes'
            where id = (
              select id from public.notification_deliveries
              where state in ('queued', 'processing') and available_at <= now()
              order by available_at asc
              limit 1
            )
            returning id::text as id, event_id::text as event_id, organization_id::text as org_id, channel, tries
            """,
            (lease,),
        )
        job = await cur.fetchone()
        if not job:
            return False

        ev_cur = await conn.execute(
            "select title, detail, action_url, severity, kind from public.notification_events where id = %s::uuid",
            (job["event_id"],),
        )
        event = await ev_cur.fetchone()
        if not event:
            await conn.execute("update public.notification_deliveries set state = 'failed', lease = null, last_error = 'Missing event' where id = %s::uuid", (job["id"],))
            return True

        p_cur = await conn.execute(
            """
            select min_severity, quiet_hours_start, quiet_hours_end, timezone, max_retries
            from public.notification_preferences
            where organization_id = %s::uuid
            order by updated_at desc
            limit 1
            """,
            (job["org_id"],),
        )
        pref = await p_cur.fetchone() or {}

    max_retries = int(pref.get("max_retries") or 5)
    min_sev = _SEVERITY_RANK.get(str(pref.get("min_severity") or "info"), 0)
    ev_sev = _SEVERITY_RANK.get(str(event.get("severity") or "info"), 0)
    if event.get("kind") != "test" and ev_sev < min_sev:
        async with db_conn() as conn:
            await conn.execute(
                "update public.notification_deliveries set state = 'skipped', lease = null, last_error = 'Below minimum severity threshold' where id = %s::uuid and lease = %s::uuid",
                (job["id"], lease),
            )
        return True

    if job["channel"] in ("gmail", "telegram") and event.get("kind") != "test":
        if _is_in_quiet_hours(utcnow(), pref.get("quiet_hours_start"), pref.get("quiet_hours_end"), pref.get("timezone")):
            async with db_conn() as conn:
                await conn.execute(
                    "update public.notification_deliveries set state = 'queued', tries = greatest(0, tries - 1), lease = null, available_at = now() + interval '15 minutes', last_error = 'Deferred by quiet hours' where id = %s::uuid and lease = %s::uuid",
                    (job["id"], lease),
                )
            return True

    text_body = f"{event['title']}\n{event['detail'] or ''}".strip()
    if event.get("action_url"):
        text_body += f"\nOpen: {get_settings().app_origin.rstrip('/')}{event['action_url']}"

    try:
        if job["channel"] == "in_app":
            pass
        elif job["channel"] == "telegram":
            cred = await get_provider_token(job["org_id"], "telegram")
            if not cred or not cred.get("chat_id"):
                raise RuntimeError("Telegram chat is not linked.")
            await send_telegram_message(cred["chat_id"], text_body)
        elif job["channel"] == "gmail":
            async with db_conn() as conn:
                icur = await conn.execute(
                    "select account_label from public.integrations where organization_id = %s::uuid and provider = 'gmail' and status = 'connected'",
                    (job["org_id"],),
                )
                integ = await icur.fetchone()
            if not integ:
                raise RuntimeError("Gmail integration is not connected.")
            await send_gmail_message(job["org_id"], integ["account_label"], f"[DevOps Intelligence] {event['title']}", text_body)

        async with db_conn() as conn:
            await conn.execute(
                "update public.notification_deliveries set state = 'sent', lease = null, last_error = null, delivered_at = now() where id = %s::uuid and lease = %s::uuid",
                (job["id"], lease),
            )
    except Exception as exc:
        err = str(exc)[:300]
        next_state = "failed" if job["tries"] >= max_retries else "queued"
        backoff = utcnow() + timedelta(seconds=60 * (2 ** min(job["tries"], 6)))
        async with db_conn() as conn:
            await conn.execute(
                "update public.notification_deliveries set state = %s, lease = null, last_error = %s, available_at = %s where id = %s::uuid and lease = %s::uuid",
                (next_state, err, backoff, job["id"], lease),
            )
    return True
