from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.config import get_settings
from app.db import close_pool, init_pool
from app.routers import (
    auth,
    calendar_router,
    connectors,
    customization,
    dashboard,
    health,
    intelligence,
    notifications_router,
    orgs,
    projects,
)
from app.security import verify_origin

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    await init_pool()
    try:
        yield
    finally:
        await close_pool()


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(title="DevOps Intelligence API", version="2.0.0", lifespan=lifespan)

    cors_origins = [
        settings.app_origin.rstrip("/"),
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ]
    if settings.environment == "development":
        cors_origins.extend(["http://localhost:5174", "http://127.0.0.1:5174", "http://localhost:4173"])

    app.add_middleware(
        CORSMiddleware,
        allow_origins=cors_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["*"],
    )

    @app.middleware("http")
    async def security_middleware(request: Request, call_next):
        try:
            if request.url.path.startswith("/api/") and request.url.path not in ("/api/github/webhook", "/api/telegram/hook", "/api/jobs/tick"):
                verify_origin(request)
        except Exception as exc:
            status_code = getattr(exc, "status_code", 403)
            detail = getattr(exc, "detail", "Forbidden")
            return JSONResponse({"detail": detail}, status_code=status_code)

        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        if request.url.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        return response

    app.include_router(health.router)
    app.include_router(auth.router)
    app.include_router(orgs.router)
    app.include_router(connectors.router)
    app.include_router(dashboard.router)
    app.include_router(customization.router)
    app.include_router(projects.router)
    app.include_router(calendar_router.router)
    app.include_router(intelligence.router)
    app.include_router(notifications_router.router)

    return app


app = create_app()
