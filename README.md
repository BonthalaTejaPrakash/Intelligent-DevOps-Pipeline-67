# DevOps Intelligence

## Application database

The application owns its SQLite schema, accounts, sessions, reports and pipeline records. Node uses a persistent file and the hosted Worker uses its own D1 binding. Each deployment starts with a separate empty database. Register a new account in that deployment. Existing records from other systems are not automatically imported.

## Run locally

Use Node 24 or later. Run `npm run build`, `npm test`, then `npm start`. Open http://127.0.0.1:4080. The start command runs both the local API and the background scheduler (when JOB_SECRET is configured), so queued repository imports and later sync pages continue processing. The server initializes data/workspace.sqlite and applies versioned migrations automatically. DATABASE_FILE overrides the location. Docker Compose mounts a named volume at /app/data. For backups use SQLite's online backup facility, or stop the server before copying the database and associated WAL files.

For HTTPS deployment configure APP_ORIGIN. On Render, the public service URL is used as the origin by default; remove any incorrect APP_ORIGIN override or set it to the exact public URL. Copy .env.example to .env if using optional integrations. Set CONNECTOR_ENCRYPTION_KEY to 32 random bytes encoded as Base64 and JOB_SECRET to a separate random secret for the worker. Run the scheduler with node --env-file=.env server/runner.mjs. Back up the encryption key separately.

Email/password accounts use salted PBKDF2 hashes and revocable HttpOnly sessions. Password registration signs the user in immediately. Optional password recovery uses RESET_EMAIL_API_KEY (Resend) and RESET_EMAIL_FROM (a verified sender). Optional Google sign-in uses GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET with /api/auth/callback. If the Google email already belongs to an account, sign in with that account first, then connect Google from Account; linking requires a verified matching email and an authenticated session. Saved reports require the owner's session. Access checks are performed on the server.

## Containerized frontend and API

Start the PostgreSQL, Redis, FastAPI, worker, and frontend containers with `docker compose -f docker-compose.yml up --build -d`. Open http://localhost:8080. The API's app origin defaults to this local URL; set `DEPLOY_APP_ORIGIN` when deploying behind a different HTTPS domain. On Render, `RENDER_EXTERNAL_URL` is used as the default for both origins when the frontend and API share one service. If they use separate services, set `APP_ORIGIN` to the frontend URL and `API_ORIGIN` to the API URL. For a public deployment, also configure secure cookies, provider callback URLs, and production secrets in `.env`.

## Vercel Services

`vercel.json` deploys the Vite frontend at `/`, routes `/api/*` to FastAPI, and runs the Python queue worker as a private Vercel daemon. The frontend service rewrites client-side routes to `index.html` so direct links such as `/login` and `/signup` work. The FastAPI service is pinned to Python 3.13 because the project's pinned `psycopg` binary package does not provide a Python 3.14 wheel. The separate root Node/SQLite app is intentionally not included in this layout. Frontend requests already use same-origin `/api` paths, and FastAPI routes keep the `/api` prefix; no service binding is needed for this browser-to-public-route flow.

Configure `DATABASE_URL`, `APP_ORIGIN`, `API_ORIGIN`, `ENVIRONMENT=production`, `COOKIE_SECURE=true`, and the required auth/encryption secrets in Vercel's environment settings. Set both origins to the public Vercel project URL when the frontend and API share a domain. Configure a durable object-storage provider if the app must persist uploaded artifacts. The worker daemon runs only in production; its provisional region is `bom1` and should be aligned with the database region.

## Hosted deployment

The Sites manifest binds DB to the site's D1 database. Build output includes schema migrations under dist/.openai/drizzle. Production and local records are independent. The deployed worker requires no database URL or database service key.

## Provider setup

All OAuth callbacks have the form `https://YOUR-HOST/api/connect/PROVIDER/callback`. Store client secrets in server environment variables. Register the exact origin and callback at each provider.

| Provider | Operator setup | Available path |
| --- | --- | --- |
| GitHub + Actions | Install a GitHub App on selected repositories. Configure the App's user authorization client ID and secret. Grant metadata and Actions read access. Grant Actions write only for approved dispatch, rerun or cancellation. | Authorize, discover repositories, select, queue workflows/runs, inspect jobs/logs, dispatch or retry eligible runs. A workflow must declare workflow_dispatch and support its default inputs. |
| GitLab.com | OAuth application with read_api and the gitlab callback | Discover member projects, select and synchronize pipelines, inspect jobs and traces |
| Bitbucket Cloud | OAuth consumer with account, repository and pipeline read permissions and the bitbucket callback | Discover member repositories and synchronize executions |
| Azure DevOps | Microsoft Entra application with delegated Azure DevOps permissions, configurable client ID/secret and AZURE_ORGANIZATION | Authorize in Microsoft, enumerate projects in the configured organization and synchronize builds |
| Jenkins | Administrator-approved HTTPS JENKINS_URL. User supplies their Jenkins username and scoped API token. | Verify identity, enumerate top-level jobs, import builds and inspect logs |
| CircleCI | A scoped CircleCI API credential | Validate the account identity |
| Redis | REDIS_URL points to an approved managed Redis HTTPS REST endpoint compatible with the /ping response contract | Verify PONG with a scoped credential |
| Docker | DOCKER_URL points to an approved HTTPS Registry V2 supporting catalog reads and the supplied Basic or Bearer credentials | Validate catalog access |
| Kubernetes | Set KUBERNETES_URL and KUBERNETES_NAMESPACE. Use a token restricted to listing pods in that namespace. | Validate namespace pod-list access |
| Gmail | Separate Google OAuth client and gmail callback, Gmail API enabled, consent for email identity and gmail.send | Link sender and send configured failure/review notifications to the verified linked address |
| Telegram | Set TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET. Register /api/telegram/hook with Telegram setWebhook using the matching secret_token | Link private chat via expiring start link and receive selected notifications |

Select repositories after authorization. The first sync step is started after selection. The recurring worker drains subsequent pages and retries. The GitHub webhook endpoint is `/api/github/webhook`. Configure a matching GITHUB_WEBHOOK_SECRET and subscribe to workflow events. Sync uses durable database leases, expiring leases and unique run IDs. Uncertain dispatch outcomes require provider inspection before another attempt. Queue concurrency limits simultaneous API dispatch requests. Provider configuration controls the number of active builds.

