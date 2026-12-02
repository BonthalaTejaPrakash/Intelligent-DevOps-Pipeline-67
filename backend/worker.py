from __future__ import annotations

import asyncio
import logging
import signal
import sys

if sys.platform == "win32":
    asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())

from app.db import close_pool, init_pool
from app.services.notifications import process_one_delivery, tick_due_reminders
from app.services.sync_worker import process_one_execution, process_one_sync_job, schedule_periodic_syncs

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
logger = logging.getLogger("devops.worker")


async def run_worker() -> None:
    await init_pool()
    stop_event = asyncio.Event()

    def _stop(*_args):
        stop_event.set()

    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            signal.signal(sig, _stop)
        except Exception:
            pass

    logger.info("Background worker started")
    try:
        while not stop_event.is_set():
            did_work = False
            try:
                await tick_due_reminders()
                await schedule_periodic_syncs()
                d = await process_one_delivery()
                e = await process_one_execution()
                s = await process_one_sync_job()
                did_work = d or e or s
            except Exception as exc:
                logger.exception("Worker loop error: %s", exc)
            try:
                await asyncio.wait_for(stop_event.wait(), timeout=1.0 if did_work else 10.0)
            except asyncio.TimeoutError:
                pass
    finally:
        await close_pool()
        logger.info("Background worker stopped gracefully")


if __name__ == "__main__":
    asyncio.run(run_worker())
