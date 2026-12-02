import os
from functools import lru_cache
from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT_ENV = Path(__file__).resolve().parents[2] / ".env"


def _default_origin(local_origin: str) -> str:
    render_origin = os.getenv("RENDER_EXTERNAL_URL")
    if render_origin:
        return render_origin
    if os.getenv("VERCEL_ENV") == "production":
        production_url = os.getenv("VERCEL_PROJECT_PRODUCTION_URL")
        if production_url:
            return f"https://{production_url}"
    vercel_url = os.getenv("VERCEL_URL")
    if vercel_url:
        return f"https://{vercel_url}"
    return local_origin


def _default_environment() -> str:
    vercel_environment = os.getenv("VERCEL_ENV")
    if vercel_environment:
        return vercel_environment
    return "production" if os.getenv("VERCEL") else "development"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=str(ROOT_ENV), env_file_encoding="utf-8", extra="ignore")

    app_name: str = "DevOps Intelligence"
    app_origin: str = Field(default_factory=lambda: _default_origin("http://localhost:5173"))
    api_origin: str = Field(default_factory=lambda: _default_origin("http://localhost:8000"))
    environment: str = Field(default_factory=_default_environment)
    port: int = 8000
    auto_migrate: bool = True

    # Database (Supabase PostgreSQL or standalone PostgreSQL)
    database_url: str = "postgresql://postgres:postgres@127.0.0.1:5432/devops_intelligence"
    db_pool_min: int = 2
    db_pool_max: int = 20

    # Supabase integration (optional for Supabase Auth JWT, Storage & Realtime)
    supabase_url: str = ""
    supabase_anon_key: str = ""
    supabase_service_role_key: str = ""
    supabase_jwt_secret: str = ""

    # Redis (optional for caching, rate limiting, and worker wakeup)
    redis_url: str = ""

    # Security & encryption
    connector_encryption_key: str = ""
    session_secret: str = ""
    job_secret: str = ""
    cookie_secure: bool = False  # Set True in production HTTPS

    # Object storage fallback directory (when Supabase Storage is not configured)
    object_storage_dir: str = "data/storage"

    # Auth & Email Recovery
    google_client_id: str = ""
    google_client_secret: str = ""
    reset_email_api_key: str = ""
    reset_email_from: str = ""

    # OAuth Connectors
    github_client_id: str = ""
    github_client_secret: str = ""
    github_webhook_secret: str = ""
    gitlab_client_id: str = ""
    gitlab_client_secret: str = ""
    bitbucket_client_id: str = ""
    bitbucket_client_secret: str = ""
    azure_client_id: str = ""
    azure_client_secret: str = ""
    azure_organization: str = ""
    gmail_client_id: str = ""
    gmail_client_secret: str = ""

    # Guided / Infrastructure / Notification Connectors
    telegram_bot_token: str = ""
    telegram_webhook_secret: str = ""
    jenkins_url: str = ""
    docker_url: str = "https://registry-1.docker.io"
    kubernetes_url: str = ""
    kubernetes_namespace: str = "default"
    redis_connector_url: str = ""


@lru_cache
def get_settings() -> Settings:
    return Settings()
