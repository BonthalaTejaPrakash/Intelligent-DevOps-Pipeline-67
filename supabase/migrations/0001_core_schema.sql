-- DevOps Intelligence: Complete Supabase PostgreSQL Schema
-- Covers multi-tenant organizations, RBAC, encrypted credentials, CI/CD pipelines,
-- customization profiles, calendar/reminders, AI/ML analytics, notifications, and audit logs.

create extension if not exists pgcrypto;

-- 1. Roles & Permissions
create table if not exists public.roles (
  name text primary key check (name in ('owner', 'administrator', 'developer', 'viewer')),
  description text not null
);

insert into public.roles (name, description) values
  ('owner', 'Full organization ownership, billing/org deletion, member role management, and execution/rollback authority'),
  ('administrator', 'Manage integrations, members (except owners), pipelines, rollbacks, and notification channels'),
  ('developer', 'Connect repositories, customize pipelines, dispatch/retry/cancel runs, manage projects and reviews'),
  ('viewer', 'Read-only access to dashboards, pipeline runs, logs, analytics, and reports')
on conflict (name) do nothing;

create table if not exists public.permissions (
  code text primary key,
  description text not null
);

insert into public.permissions (code, description) values
  ('org.manage', 'Update organization settings and manage members/roles'),
  ('integrations.manage', 'Connect, sync, and disconnect CI/CD and notification integrations'),
  ('projects.write', 'Update project status, priority, pins, ordering, and reviews'),
  ('projects.rollback', 'Execute authorized deployment rollbacks'),
  ('pipelines.customize', 'Create and edit pipeline selection profiles'),
  ('pipelines.execute', 'Dispatch, retry, cancel, and schedule pipeline executions'),
  ('notifications.manage', 'Configure notification channels, quiet hours, and rules'),
  ('workspace.read', 'Read organization projects, runs, logs, analytics, and reports')
on conflict (code) do nothing;

create table if not exists public.role_permissions (
  role_name text not null references public.roles(name) on delete cascade,
  permission_code text not null references public.permissions(code) on delete cascade,
  primary key (role_name, permission_code)
);

insert into public.role_permissions (role_name, permission_code) values
  ('owner', 'org.manage'), ('owner', 'integrations.manage'), ('owner', 'projects.write'), ('owner', 'projects.rollback'),
  ('owner', 'pipelines.customize'), ('owner', 'pipelines.execute'), ('owner', 'notifications.manage'), ('owner', 'workspace.read'),
  ('administrator', 'org.manage'), ('administrator', 'integrations.manage'), ('administrator', 'projects.write'), ('administrator', 'projects.rollback'),
  ('administrator', 'pipelines.customize'), ('administrator', 'pipelines.execute'), ('administrator', 'notifications.manage'), ('administrator', 'workspace.read'),
  ('developer', 'integrations.manage'), ('developer', 'projects.write'), ('developer', 'pipelines.customize'),
  ('developer', 'pipelines.execute'), ('developer', 'notifications.manage'), ('developer', 'workspace.read'),
  ('viewer', 'workspace.read')
on conflict do nothing;

-- 2. Users, Profiles, Sessions & Auth Security
create table if not exists public.users (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique, -- optional link to Supabase auth.users.id
  email text not null unique,
  full_name text,
  password_hash text,
  google_sub text unique,
  email_verified boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.profiles (
  id uuid primary key references public.users(id) on delete cascade,
  email text not null,
  display_name text,
  avatar_url text,
  timezone text not null default 'UTC',
  default_organization_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.sessions (
  digest text primary key,
  user_id uuid not null references public.users(id) on delete cascade,
  active_organization_id uuid,
  user_agent text,
  ip_address text,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists idx_sessions_user on public.sessions(user_id, expires_at);

create table if not exists public.password_resets (
  digest text primary key,
  user_id uuid not null references public.users(id) on delete cascade,
  expires_at timestamptz not null,
  used_at timestamptz
);

create table if not exists public.login_limits (
  limit_key text primary key,
  attempts integer not null default 1,
  until_at timestamptz not null
);

-- 3. Organizations & Memberships
create table if not exists public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'Personal Workspace',
  slug text unique,
  owner_id uuid not null references public.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.organization_members (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  role text not null references public.roles(name) default 'developer',
  invited_by uuid references public.users(id) on delete set null,
  joined_at timestamptz not null default now(),
  primary key (organization_id, user_id)
);
create index if not exists idx_org_members_user on public.organization_members(user_id);

-- 4. Integrations, Accounts & Encrypted Credentials
create table if not exists public.integrations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  provider text not null check (provider in (
    'github', 'github_actions', 'gitlab', 'bitbucket', 'jenkins',
    'azure', 'circleci', 'redis', 'docker', 'kubernetes', 'gmail', 'telegram'
  )),
  category text not null default 'cicd' check (category in ('scm', 'cicd', 'infrastructure', 'notification')),
  status text not null default 'connected' check (status in ('connected', 'error', 'disconnected', 'pending')),
  account_label text not null,
  workspace_url text,
  scopes text[] not null default '{}',
  metadata jsonb not null default '{}'::jsonb,
  verified_at timestamptz not null default now(),
  last_sync_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, provider)
);
create index if not exists idx_integrations_org on public.integrations(organization_id, provider);

create table if not exists public.integration_accounts (
  id uuid primary key default gen_random_uuid(),
  integration_id uuid not null references public.integrations(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  external_account_id text not null,
  login text not null,
  display_name text,
  account_type text not null default 'user',
  avatar_url text,
  raw_meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (integration_id, external_account_id)
);

create table if not exists public.encrypted_credentials (
  id uuid primary key default gen_random_uuid(),
  integration_id uuid not null references public.integrations(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  provider text not null,
  ciphertext text not null,
  key_version integer not null default 1,
  expires_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (organization_id, provider)
);

-- 5. Repositories, Projects, Priorities, Pins & Reviews
create table if not exists public.repositories (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  integration_id uuid references public.integrations(id) on delete set null,
  provider text not null,
  external_id text not null,
  full_name text not null,
  owner_name text,
  description text,
  default_branch text default 'main',
  branches text[] not null default '{}',
  web_url text,
  is_private boolean not null default false,
  imported boolean not null default true,
  last_commit_sha text,
  last_commit_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, provider, external_id)
);
create index if not exists idx_repositories_org on public.repositories(organization_id, provider);

create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  repository_id uuid references public.repositories(id) on delete set null,
  name text not null,
  provider text not null,
  external_id text not null,
  repository_url text,
  description text,
  branch text default 'main',
  status text not null default 'Active' check (status in ('Active', 'Paused', 'Rollback Required', 'Archived')),
  priority text not null default 'Medium' check (priority in ('Critical', 'High', 'Medium', 'Low')),
  pinned boolean not null default false,
  monitored boolean not null default true,
  position integer not null default 0,
  deployment_environment text default 'production',
  rollback_policy text not null default 'manual_approval' check (rollback_policy in ('manual_approval', 'disabled')),
  reviewed_at timestamptz,
  next_review_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, provider, external_id),
  unique (organization_id, id)
);
create index if not exists idx_projects_org_order on public.projects(organization_id, pinned desc, position asc, name asc);

create table if not exists public.project_priorities (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  priority_group text not null check (priority_group in ('Critical', 'High', 'Medium', 'Low')),
  sort_order integer not null default 0,
  updated_by uuid references public.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (organization_id, project_id)
);

create table if not exists public.pinned_projects (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  pinned_at timestamptz not null default now(),
  primary key (organization_id, project_id, user_id)
);

create table if not exists public.project_reviews (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  reviewer_id uuid not null references public.users(id) on delete cascade,
  summary text,
  health_status text not null default 'healthy' check (health_status in ('healthy', 'attention', 'critical')),
  reviewed_at timestamptz not null default now()
);
create index if not exists idx_project_reviews_proj on public.project_reviews(project_id, reviewed_at desc);

-- 6. Pipelines, Runs, Stages, Logs Metadata & Metrics
create table if not exists public.pipelines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid not null,
  external_id text not null,
  name text not null,
  path text,
  provider text not null default 'github',
  enabled boolean not null default true,
  selected_for_monitoring boolean not null default true,
  priority text not null default 'Medium' check (priority in ('Critical', 'High', 'Medium', 'Low')),
  position integer not null default 0,
  cron_schedule text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, external_id),
  foreign key (organization_id, project_id) references public.projects(organization_id, id) on delete cascade
);
create index if not exists idx_pipelines_org_name on public.pipelines(organization_id, name);

create table if not exists public.pipeline_runs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  project_id uuid not null,
  pipeline_id uuid references public.pipelines(id) on delete set null,
  external_id text not null,
  run_number integer,
  pipeline text not null,
  branch text,
  commit_sha text,
  commit_message text,
  status text not null check (status in ('success', 'failed', 'running', 'cancelled', 'queued', 'unknown')),
  started_at timestamptz not null,
  ended_at timestamptz,
  duration_s double precision check (duration_s is null or duration_s >= 0),
  actor text,
  trigger_type text,
  environment text default 'ci',
  source_url text,
  stages jsonb not null default '{}'::jsonb,
  test_failures integer,
  deploy_errors integer,
  retry_of_run_id uuid references public.pipeline_runs(id) on delete set null,
  artifacts jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  unique (project_id, external_id),
  foreign key (organization_id, project_id) references public.projects(organization_id, id) on delete cascade
);
create index if not exists idx_runs_org_started on public.pipeline_runs(organization_id, started_at desc);
create index if not exists idx_runs_project_started on public.pipeline_runs(project_id, started_at desc);
create index if not exists idx_runs_org_status on public.pipeline_runs(organization_id, status, started_at desc);

create table if not exists public.pipeline_stages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  run_id uuid not null references public.pipeline_runs(id) on delete cascade,
  external_job_id text,
  stage_name text not null,
  status text not null,
  started_at timestamptz,
  ended_at timestamptz,
  duration_s double precision,
  steps jsonb not null default '[]'::jsonb,
  unique (run_id, stage_name, external_job_id)
);
create index if not exists idx_stages_run on public.pipeline_stages(run_id);

create table if not exists public.pipeline_log_metadata (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  run_id uuid not null references public.pipeline_runs(id) on delete cascade,
  job_id text not null default 'main',
  job_name text,
  storage_bucket text not null default 'pipeline-logs',
  storage_path text not null,
  byte_size integer not null default 0,
  line_count integer not null default 0,
  sha256 text,
  truncated boolean not null default false,
  fetched_at timestamptz not null default now(),
  expires_at timestamptz,
  unique (run_id, job_id)
);

create table if not exists public.pipeline_metrics (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  pipeline_name text not null,
  window_days integer not null default 30,
  total_runs integer not null default 0,
  successful_runs integer not null default 0,
  failed_runs integer not null default 0,
  cancelled_runs integer not null default 0,
  running_runs integer not null default 0,
  avg_duration_s double precision,
  median_duration_s double precision,
  p95_duration_s double precision,
  max_duration_s double precision,
  retry_count integer not null default 0,
  computed_at timestamptz not null default now(),
  unique (project_id, pipeline_name, window_days)
);

-- 7. Failure Analyses, Optimization Recommendations & ML Models
create table if not exists public.failure_analyses (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  run_id uuid not null references public.pipeline_runs(id) on delete cascade,
  category text not null check (category in (
    'compilation_error', 'test_failure', 'dependency_error', 'configuration_error',
    'infrastructure_failure', 'network_failure', 'authentication_failure',
    'resource_exhaustion', 'deployment_error', 'timeout_error', 'uncertain'
  )),
  confidence double precision not null check (confidence >= 0 and confidence <= 1),
  summary text not null,
  evidence_lines jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  unique (run_id, category)
);

create table if not exists public.optimization_recommendations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  pipeline_name text not null,
  category text not null,
  problem_detected text not null,
  evidence text not null,
  recommended_solution text not null,
  implementation_steps jsonb not null default '[]'::jsonb,
  expected_improvement text not null,
  potential_risk text not null,
  before_metric_s double precision,
  after_metric_s double precision,
  status text not null default 'Pending' check (status in ('Pending', 'Accepted', 'Rejected', 'Implemented')),
  updated_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, pipeline_name, category)
);

create table if not exists public.ml_predictions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  pipeline_name text not null,
  failure_probability double precision not null,
  model_version text not null,
  trained_samples integer not null,
  test_samples integer not null,
  accuracy double precision,
  precision_score double precision,
  recall_score double precision,
  f1_score double precision,
  false_positive_rate double precision,
  top_factors jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

-- 8. Pipeline Customization, Preferences, Execution Queue & Rollbacks
create table if not exists public.custom_pipeline_selections (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  profile_name text not null default 'default',
  pipeline_ids uuid[] not null default '{}',
  capacity_limit integer not null default 50 check (capacity_limit between 1 and 10000),
  max_concurrency integer not null default 1 check (max_concurrency between 1 and 10),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, user_id, profile_name)
);

create table if not exists public.dashboard_preferences (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  pref_key text not null,
  pref_value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (organization_id, user_id, pref_key)
);

create table if not exists public.execution_batches (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  created_by uuid references public.users(id) on delete set null,
  queued_at timestamptz not null default now(),
  scheduled_at timestamptz not null default now(),
  concurrency integer not null default 1 check (concurrency between 1 and 4),
  confirmed_by_user boolean not null default false
);

create table if not exists public.execution_requests (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.execution_batches(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  workflow_id uuid not null references public.pipelines(id) on delete cascade,
  branch text,
  state text not null default 'queued' check (state in ('queued', 'dispatching', 'accepted', 'uncertain', 'failed', 'cancelled')),
  detail text,
  updated_at timestamptz not null default now(),
  unique (batch_id, workflow_id)
);
create index if not exists idx_exec_requests_state on public.execution_requests(state, updated_at);

create table if not exists public.rollback_history (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  initiated_by uuid not null references public.users(id) on delete cascade,
  target_run_id uuid references public.pipeline_runs(id) on delete set null,
  target_version text not null,
  target_environment text not null default 'production',
  impact_summary text,
  status text not null default 'requested' check (status in ('requested', 'accepted', 'completed', 'failed', 'rejected')),
  provider_response text,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

-- 9. Calendar Events & Reminders
create table if not exists public.calendar_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid not null,
  created_by uuid references public.users(id) on delete set null,
  title text not null,
  kind text not null default 'Review' check (kind in ('Deadline', 'Schedule', 'Maintenance', 'Review', 'Reminder')),
  description text,
  scheduled_at timestamptz not null,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (organization_id, project_id) references public.projects(organization_id, id) on delete cascade
);
create index if not exists idx_calendar_org_time on public.calendar_events(organization_id, scheduled_at);

create table if not exists public.reminders (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  reminder_key text not null,
  title text not null,
  preset text not null default 'custom' check (preset in ('3_months', '6_months', 'custom')),
  remind_at timestamptz not null,
  channels text[] not null default '{in_app}',
  repeat_interval text not null default 'none' check (repeat_interval in ('none', 'daily', 'weekly', 'monthly', 'quarterly')),
  snoozed_until timestamptz,
  completed_at timestamptz,
  last_notified_at timestamptz,
  created_at timestamptz not null default now(),
  unique (organization_id, project_id, reminder_key)
);
create index if not exists idx_reminders_due on public.reminders(remind_at) where completed_at is null;

-- 10. Notifications, Preferences, Deliveries & Telegram Links
create table if not exists public.notification_preferences (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  event_channels jsonb not null default '{
    "pipeline_failure": ["in_app", "gmail", "telegram"],
    "pipeline_success": ["in_app"],
    "deployment_failure": ["in_app", "gmail", "telegram"],
    "deployment_success": ["in_app"],
    "critical_error": ["in_app", "gmail", "telegram"],
    "repeated_failure": ["in_app", "gmail", "telegram"],
    "performance_degradation": ["in_app"],
    "project_reminder": ["in_app", "gmail", "telegram"],
    "unreviewed_project": ["in_app", "gmail"],
    "integration_disconnected": ["in_app", "gmail", "telegram"],
    "scheduled_pipeline": ["in_app"]
  }'::jsonb,
  min_severity text not null default 'info' check (min_severity in ('info', 'warning', 'critical')),
  quiet_hours_start text,
  quiet_hours_end text,
  timezone text not null default 'UTC',
  frequency text not null default 'immediate' check (frequency in ('immediate', 'hourly_digest', 'daily_digest')),
  max_retries integer not null default 5 check (max_retries between 1 and 10),
  updated_at timestamptz not null default now(),
  primary key (organization_id, user_id)
);

create table if not exists public.notification_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  event_key text not null,
  kind text not null,
  severity text not null default 'info' check (severity in ('info', 'warning', 'critical')),
  title text not null,
  detail text,
  action_url text,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  snoozed_until timestamptz,
  dismissed_at timestamptz,
  unique (organization_id, event_key)
);
create index if not exists idx_notif_events_org on public.notification_events(organization_id, created_at desc);

create table if not exists public.notification_deliveries (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.notification_events(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  channel text not null check (channel in ('gmail', 'telegram', 'in_app')),
  state text not null default 'queued' check (state in ('queued', 'processing', 'sent', 'failed', 'skipped')),
  tries integer not null default 0,
  available_at timestamptz not null default now(),
  lease uuid,
  last_error text,
  delivered_at timestamptz,
  unique (event_id, channel)
);
create index if not exists idx_notif_deliveries_queue on public.notification_deliveries(state, available_at);

create table if not exists public.telegram_links (
  code text primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  expires_at timestamptz not null
);

-- 11. Background Sync Jobs, Webhooks, Reports & Audit Logs
create table if not exists public.sync_jobs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  provider text not null,
  repo text not null,
  project_id uuid not null,
  phase text not null default 'runs',
  page integer not null default 1,
  cursor text,
  state text not null default 'queued' check (state in ('queued', 'processing', 'done', 'failed')),
  tries integer not null default 0,
  available_at timestamptz not null default now(),
  lease uuid,
  last_error text,
  foreign key (organization_id, project_id) references public.projects(organization_id, id) on delete cascade
);
create unique index if not exists idx_one_active_sync on public.sync_jobs(project_id) where state in ('queued', 'processing');
create index if not exists idx_sync_jobs_queue on public.sync_jobs(state, available_at);

create table if not exists public.webhook_receipts (
  id text primary key,
  provider text not null default 'github',
  received_at timestamptz not null default now()
);

create table if not exists public.saved_reports (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  title text not null,
  document jsonb not null,
  storage_path text,
  created_at timestamptz not null default now()
);

create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid references public.organizations(id) on delete cascade,
  actor_user_id uuid references public.users(id) on delete set null,
  action text not null,
  target text not null,
  result text not null default 'requested',
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists idx_audit_org_time on public.audit_logs(organization_id, created_at desc);

-- 12. Stored Procedures / Helper Functions
create or replace function public.daily_activity(
  p_org_id uuid,
  p_start_day date,
  p_end_day date
)
returns table (
  day date,
  total bigint,
  successful bigint,
  failed bigint,
  running bigint,
  cancelled bigint
)
language sql stable
as $$
  select
    (started_at at time zone 'UTC')::date as day,
    count(*) as total,
    count(*) filter (where status = 'success') as successful,
    count(*) filter (where status = 'failed') as failed,
    count(*) filter (where status = 'running') as running,
    count(*) filter (where status = 'cancelled') as cancelled
  from public.pipeline_runs
  where organization_id = p_org_id
    and (started_at at time zone 'UTC')::date between p_start_day and p_end_day
  group by 1
  order by 1;
$$;

create or replace function public.order_projects(p_org_id uuid, p_ids uuid[])
returns void
language sql
as $$
  update public.projects as pr
  set position = ord.pos - 1, updated_at = now()
  from unnest(p_ids) with ordinality as ord(id, pos)
  where pr.organization_id = p_org_id and pr.id = ord.id;
$$;

create or replace function public.notify_on_failed_run()
returns trigger
language plpgsql
as $$
declare
  v_event_id uuid;
begin
  if new.status = 'failed' and new.started_at > now() - interval '24 hours' then
    insert into public.notification_events (
      organization_id, project_id, event_key, kind, severity, title, detail, action_url
    ) values (
      new.organization_id,
      new.project_id,
      'failed:' || new.id::text,
      'pipeline_failure',
      'critical',
      'Pipeline run failed: ' || new.pipeline,
      'Run #' || new.external_id || coalesce(' on ' || new.branch, ''),
      '/pipelines/' || new.id::text
    )
    on conflict (organization_id, event_key) do nothing
    returning id into v_event_id;

    if v_event_id is not null then
      insert into public.notification_deliveries (event_id, organization_id, channel)
      select distinct v_event_id, new.organization_id, ch
      from public.notification_preferences np,
           lateral jsonb_array_elements_text(coalesce(np.event_channels -> 'pipeline_failure', '["in_app"]'::jsonb)) as ch
      where np.organization_id = new.organization_id
        and ch in ('gmail', 'telegram', 'in_app')
      on conflict do nothing;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_pipeline_run_failed on public.pipeline_runs;
create trigger trg_pipeline_run_failed
after insert or update of status on public.pipeline_runs
for each row execute function public.notify_on_failed_run();
