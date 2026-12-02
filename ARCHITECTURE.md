# DevOps Intelligence — Architecture Documentation

## System Overview

DevOps Intelligence is a multi-tenant CI/CD observability, customization, failure diagnostics, and notification platform built with:

- **Frontend (`frontend/`)**: React 19, TypeScript, Vite, Tailwind CSS v4, Lucide icons, dark charcoal & gold theme (`#0B0B10` / `#FFD166`), dynamic Supabase Realtime client (`frontend/src/lib/supabase.ts`), and SSE fallback.
- **Backend API (`backend/app/`)**: Python 3.11 + FastAPI, async connection pooling (`psycopg_pool`), AES-256-GCM encrypted provider credentials, PBKDF2-SHA256 salted password hashes, HttpOnly session cookies, Supabase Auth JWT compatibility, RBAC (`owner`, `administrator`, `developer`, `viewer`), bulk workflow customization & execution controls, and SSE real-time updates (`/api/stream`).
- **Database (`supabase/migrations/`)**: PostgreSQL 16 / Supabase schema with Row-Level Security (`current_actor_uuid()` + `is_org_member()`), versioned SQL migrations (`0001_core_schema.sql`, `0002_rls_storage_realtime.sql`), triggers (`trg_pipeline_run_failed`), and stored procedures (`daily_activity`, `order_projects`).
- **Background Worker (`backend/worker.py`)**: Asynchronous sync job processor (GitHub Actions workflows & runs, Azure DevOps builds, GitLab pipelines, Bitbucket pipelines, Jenkins jobs/builds) with automatic `public.pipelines` linking, execution batch dispatcher, repeating due reminder ticker, and Gmail/Telegram/In-App notification delivery respecting quiet hours, severity thresholds, and exponential backoff.
- **Object Storage (`backend/app/services/storage.py`)**: Stores raw retrieved provider logs (`pipeline-logs`), artifacts, and reports in private Supabase Storage buckets (or local filesystem volume `OBJECT_STORAGE_DIR` in standalone Docker deployments) while keeping only metadata and SHA-256 hashes in PostgreSQL.
- **ML & Optimization Engine (`backend/app/services/ml_engine.py`)**:
  - Leak-free chronological logistic regression failure predictor (`logreg-v2`) requiring at least 12 chronological training samples with both pass and fail outcomes.
  - 10-category log root-cause analyzer with explicit line evidence and `uncertain` fallback when evidence is insufficient.
  - Bottleneck & optimization recommendation engine covering build caching, parallel test execution, shallow checkout, and flaky-test oscillation detection.

## Architectural Changes from Baseline

The original baseline (`index.html`, `console.js`, `server/*.mjs`, SQLite `data/workspace.sqlite`) was upgraded to:
1. Replace vanilla JS DOM string templates with a modular React + TypeScript + Vite SPA covering all 13 enterprise modules plus Legal pages (`/privacy`, `/terms`).
2. Replace SQLite/D1 REST emulation with a Python FastAPI service backed by PostgreSQL / Supabase migrations and Row-Level Security.
3. Preserve all brand SVGs, `favicon.svg`, dark charcoal & gold palette, legal compliance pages, and leak-free chronological ML logic.
