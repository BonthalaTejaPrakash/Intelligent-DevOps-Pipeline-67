# Verification & Test Report

## Automated Test Results

- **Frontend TypeScript & Vite Production Build (`npm run build`)**: Passed (`dist/index.html` and bundled assets built).
- **Backend Pytest Suite (`pytest -v` with `TEST_DATABASE_URL` pointing to Supabase Cloud PostgreSQL)**: **`19 passed, 0 skipped`**.
  - `tests/test_api_security.py` (5/5 passed): status secret redaction, clean 503 when database disconnected, cross-origin mutation rejection, unsigned webhook & `/api/jobs/tick` rejection, and production bundle verification (no demo generators, purple gradients, or AI watermarks).
  - `tests/test_postgres_integration.py` (1/1 passed against live Supabase Cloud PostgreSQL): account signup, telemetry import, cross-organization data isolation (`403` and empty tenant lists), Overview & November 8 drilldown, run detail retrieval, project pinning/priority/review, 3,000-capacity selection profile persistence, duplicate reminder prevention, bulk workflow updates & ordering, failure trends analytics, and calendar reminders/scheduled executions.
  - `tests/test_providers_and_workflows.py` (5/5 passed): 10-platform connector catalog, guided URL credential/HTTPS guards, GitHub repository discovery & run normalization (`workflow_external_id`, `commit_message`), GitHub webhook HMAC-SHA256 verification, and unauthenticated endpoint rejection.
  - `tests/test_security_and_ml.py` (8/8 passed): PBKDF2-SHA256 hashing, AES-256-GCM encryption & tamper detection, PKCE & RBAC permissions, leak-free chronological logistic regression (`logreg-v2`) & insufficient-data null model guard, 10-category log root-cause analysis + `uncertain` fallback, local object storage traversal guard, and notification quiet hours + repeating reminder intervals.

## Scope Limitations

- Live OAuth callbacks against external providers (GitHub, Google, Azure DevOps, GitLab, Bitbucket, Gmail, Telegram) require registered callback URLs on each provider matching `API_ORIGIN`.
- 10,000-user load capacity is not claimed as measured until executed against a provisioned load-test environment.
