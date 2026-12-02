# Deployment & Operations Guide

## 1. Local Development on Windows & VS Code

### Prerequisites
- Node.js 22+ (tested on Node 26)
- Python 3.11+ (`backend/.venv` already created if using workspace setup)
- PostgreSQL 16 (local Docker `docker compose up -d postgres redis` or Supabase Cloud `DATABASE_URL`)

### Steps
1. Copy `.env.example` to `.env` and set `CONNECTOR_ENCRYPTION_KEY`:
   ```powershell
   python -c "import os, base64; print(base64.b64encode(os.urandom(32)).decode())"
   ```
2. Start PostgreSQL & Redis (or set `DATABASE_URL` to your Supabase PostgreSQL connection string):
   ```powershell
   docker compose up -d postgres redis
   ```
3. Run the FastAPI backend:
   ```powershell
   cd backend
   .\.venv\Scripts\python.exe run_api.py
   ```
4. Run the background worker (in a second terminal):
   ```powershell
   cd backend
   .\.venv\Scripts\python.exe worker.py
   ```
5. Run the React Vite frontend (in a third terminal):
   ```powershell
   cd frontend
   npm run dev
   ```
6. Open `http://localhost:5173`.

## 2. Connecting Supabase Cloud

1. Create a project in Supabase and copy the **PostgreSQL Connection String** (`DATABASE_URL`).
2. Apply migrations (`supabase/migrations/0001_core_schema.sql` and `0002_rls_storage_realtime.sql`) either via `supabase db push` or automatically on FastAPI startup (`AUTO_MIGRATE=true`).
3. Set `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, and `SUPABASE_JWT_SECRET` in `.env` (server-side only; never expose service-role keys to `frontend/`).

## 3. OAuth & Integration Callback URLs

Register exact callback URLs on each provider:
- Google Login: `https://YOUR_DOMAIN/api/auth/callback`
- GitHub OAuth / App: `https://YOUR_DOMAIN/api/connect/github/callback` (Webhook: `https://YOUR_DOMAIN/api/github/webhook`)
- Azure DevOps (Microsoft Entra): `https://YOUR_DOMAIN/api/connect/azure/callback`
- GitLab: `https://YOUR_DOMAIN/api/connect/gitlab/callback`
- Bitbucket: `https://YOUR_DOMAIN/api/connect/bitbucket/callback`
- Gmail Notifications: `https://YOUR_DOMAIN/api/connect/gmail/callback`
- Telegram Webhook: `https://YOUR_DOMAIN/api/telegram/hook`

## 4. Production Deployment on Linux VPS (Docker Compose + HTTPS)

1. Provision a Linux VPS (Ubuntu 24.04, 2+ vCPU, 4 GB+ RAM, Docker & Docker Compose v2).
2. Point your custom domain `A` / `AAAA` DNS record to the VPS public IP.
3. Clone the repository and configure `.env` with `COOKIE_SECURE=true`, `APP_ORIGIN=https://your-domain.com`, `API_ORIGIN=https://your-domain.com`, strong `POSTGRES_PASSWORD`, `CONNECTOR_ENCRYPTION_KEY`, and `JOB_SECRET`.
4. Launch the stack:
   ```bash
   docker compose up -d --build
   ```
5. Place `Caddyfile` in front of `127.0.0.1:8080` (or run Caddy on host) for automatic Let's Encrypt HTTPS certificates.
6. Verify `/api/health` returns `{"status":"ok","database":"up"}`.

## 5. Backups & Rollback

- **Backup**: Run `DATABASE_URL=... ./scripts/backup.sh` via cron daily.
- **Restore**: Run `DATABASE_URL=... ./scripts/restore.sh backups/<file>.sql.gz`.
- **Application Rollback**: Check out the previous release git tag and run `docker compose up -d --build`.
