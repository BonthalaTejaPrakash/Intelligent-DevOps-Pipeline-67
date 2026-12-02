-- DevOps Intelligence: Prototype Feature Parity Tables
-- Adds custom ML models, workspace settings (custom domain, dormant threshold, login policy),
-- dormant pipeline review acknowledgements, and persisted AI workspace chat messages.

create table if not exists public.custom_ml_models (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  created_by uuid references public.users(id) on delete set null,
  name text not null,
  model_type text not null default 'Heuristic' check (model_type in ('Heuristic', 'Regression', 'Classifier')),
  description text,
  version text not null default 'v1',
  status text not null default 'Not trained' check (status in ('Not trained', 'Trained', 'Insufficient data')),
  is_active boolean not null default false,
  trained_samples integer not null default 0,
  accuracy double precision,
  precision_score double precision,
  recall_score double precision,
  f1_score double precision,
  confusion_matrix jsonb not null default '{}'::jsonb,
  last_trained_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_custom_ml_models_org on public.custom_ml_models(organization_id, created_at desc);

create table if not exists public.workspace_settings (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  custom_domain text,
  domain_verified boolean not null default false,
  domain_verified_at timestamptz,
  dormant_days integer not null default 14 check (dormant_days between 1 and 365),
  allow_email_login boolean not null default true,
  allow_google_login boolean not null default true,
  require_password boolean not null default true,
  updated_by uuid references public.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

create table if not exists public.dormant_reviews (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  pipeline_id uuid not null references public.pipelines(id) on delete cascade,
  marked_by uuid references public.users(id) on delete set null,
  note text,
  marked_at timestamptz not null default now()
);
create index if not exists idx_dormant_reviews_org on public.dormant_reviews(organization_id, marked_at desc);

create table if not exists public.ai_chat_messages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  thread_id text not null default 'default',
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  context_project_id uuid references public.projects(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists idx_ai_chat_org_thread on public.ai_chat_messages(organization_id, thread_id, created_at asc);

-- Enable Row-Level Security
alter table public.custom_ml_models enable row level security;
alter table public.workspace_settings enable row level security;
alter table public.dormant_reviews enable row level security;
alter table public.ai_chat_messages enable row level security;

do $$
declare
  tbl text;
  new_tables text[] := array['custom_ml_models', 'workspace_settings', 'dormant_reviews', 'ai_chat_messages'];
begin
  foreach tbl in array new_tables loop
    execute format('drop policy if exists %I_org_select on public.%I', tbl, tbl);
    execute format(
      'create policy %I_org_select on public.%I for select using (public.is_org_member(organization_id))',
      tbl, tbl
    );
    execute format('drop policy if exists %I_org_write on public.%I', tbl, tbl);
    execute format(
      'create policy %I_org_write on public.%I for all using (public.is_org_member(organization_id, array[''owner'',''administrator'',''developer''])) with check (public.is_org_member(organization_id, array[''owner'',''administrator'',''developer'']))',
      tbl, tbl
    );
  end loop;
end $$;
