from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, AsyncIterator

import psycopg
from fastapi import HTTPException
from psycopg.rows import dict_row
from psycopg_pool import AsyncConnectionPool

from app.config import get_settings

logger = logging.getLogger("devops.db")

_pool: AsyncConnectionPool | None = None


async def init_pool() -> AsyncConnectionPool | None:
    global _pool
    if _pool is not None:
        return _pool
    settings = get_settings()
    candidate = AsyncConnectionPool(
        conninfo=settings.database_url,
        min_size=settings.db_pool_min,
        max_size=settings.db_pool_max,
        kwargs={"row_factory": dict_row},
        open=False,
    )
    try:
        await candidate.open(wait=True, timeout=15.0)
        _pool = candidate
        if settings.auto_migrate:
            await apply_migrations(_pool)
        return _pool
    except Exception as exc:
        logger.warning("PostgreSQL not reachable at startup (%s). Waiting for configuration.", exc)
        try:
            await candidate.close()
        except Exception:
            pass
        _pool = None
        return None


async def close_pool() -> None:
    global _pool
    if _pool is not None:
        await _pool.close()
        _pool = None


def get_pool() -> AsyncConnectionPool:
    if _pool is None:
        raise HTTPException(
            status_code=503,
            detail="PostgreSQL database is not connected. Set DATABASE_URL (Supabase or PostgreSQL) in .env and restart the API.",
        )
    return _pool


async def apply_migrations(pool: AsyncConnectionPool) -> None:
    root = Path(__file__).resolve().parents[2]
    migrations_dir = root / "supabase" / "migrations"
    if not migrations_dir.exists():
        logger.warning("Migrations directory not found at %s", migrations_dir)
        return
    files = sorted(migrations_dir.glob("*.sql"))
    async with pool.connection() as conn:
        await conn.execute(
            """
            create table if not exists public._schema_migrations (
              filename text primary key,
              applied_at timestamptz not null default now()
            );
            """
        )
        cur = await conn.execute("select filename from public._schema_migrations")
        applied = {row["filename"] for row in await cur.fetchall()}
        for f in files:
            if f.name in applied:
                continue
            sql = f.read_text(encoding="utf-8")
            logger.info("Applying migration %s", f.name)
            async with conn.transaction():
                await conn.execute(sql)
                await conn.execute(
                    "insert into public._schema_migrations (filename) values (%s)",
                    (f.name,),
                )


@asynccontextmanager
async def db_conn(actor_user_id: str | None = None) -> AsyncIterator[psycopg.AsyncConnection[Any]]:
    pool = get_pool()
    async with pool.connection() as conn:
        async with conn.transaction():
            if actor_user_id:
                await conn.execute("select set_config('app.current_user_id', %s, true)", (actor_user_id,))
            yield conn


async def health_check() -> bool:
    try:
        pool = get_pool()
        async with pool.connection() as conn:
            cur = await conn.execute("select 1 as ok")
            row = await cur.fetchone()
            return bool(row and row["ok"] == 1)
    except Exception as exc:
        logger.warning("Database health check failed: %s", exc)
        return False
