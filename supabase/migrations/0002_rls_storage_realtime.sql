-- DevOps Intelligence: Row-Level Security, Storage Buckets, and Realtime

-- Context helper: works seamlessly with both Supabase GoTrue (auth.uid())
-- and FastAPI Postgres connections via SET LOCAL app.current_user_id = '<uuid>'.
create or replace function public.current_actor_uuid()
returns uuid
language sql stable
as $$
  select coalesce(
    nullif(current_setting('app.current_user_id', true), '')::uuid,
    auth.uid()
  );
$$;

create or replace function public.is_org_member(p_org_id uuid, p_roles text[] default array['owner','administrator','developer','viewer'])
returns boolean
language sql stable security definer
as $$
  select exists (
    select 1
    from public.organization_members m
    join public.users u on u.id = m.user_id
    where m.organization_id = p_org_id
      and (u.id = public.current_actor_uuid() or u.auth_user_id = public.current_actor_uuid())
      and m.role = any(p_roles)
  );
$$;

-- Enable RLS across all tenant-scoped tables
alter table public.users enable row level security;
alter table public.profiles enable row level security;
alter table public.organizations enable row level security;
alter table public.organization_members enable row level security;
alter table public.integrations enable row level security;
alter table public.integration_accounts enable row level security;
alter table public.encrypted_credentials enable row level security;
alter table public.repositories enable row level security;
alter table public.projects enable row level security;
alter table public.project_priorities enable row level security;
alter table public.pinned_projects enable row level security;
alter table public.project_reviews enable row level security;
alter table public.pipelines enable row level security;
alter table public.pipeline_runs enable row level security;
alter table public.pipeline_stages enable row level security;
alter table public.pipeline_log_metadata enable row level security;
alter table public.pipeline_metrics enable row level security;
alter table public.failure_analyses enable row level security;
alter table public.optimization_recommendations enable row level security;
alter table public.ml_predictions enable row level security;
alter table public.custom_pipeline_selections enable row level security;
alter table public.dashboard_preferences enable row level security;
alter table public.execution_batches enable row level security;
alter table public.execution_requests enable row level security;
alter table public.rollback_history enable row level security;
alter table public.calendar_events enable row level security;
alter table public.reminders enable row level security;
alter table public.notification_preferences enable row level security;
alter table public.notification_events enable row level security;
alter table public.notification_deliveries enable row level security;
alter table public.sync_jobs enable row level security;
alter table public.saved_reports enable row level security;
alter table public.audit_logs enable row level security;

-- Self policies
drop policy if exists users_self_select on public.users;
create policy users_self_select on public.users
  for select using (id = public.current_actor_uuid() or auth_user_id = public.current_actor_uuid());

drop policy if exists profiles_self_all on public.profiles;
create policy profiles_self_all on public.profiles
  for all using (id = public.current_actor_uuid())
  with check (id = public.current_actor_uuid());

-- Organizations & Memberships
drop policy if exists orgs_member_select on public.organizations;
create policy orgs_member_select on public.organizations
  for select using (public.is_org_member(id));

drop policy if exists orgs_owner_update on public.organizations;
create policy orgs_owner_update on public.organizations
  for update using (public.is_org_member(id, array['owner','administrator']))
  with check (public.is_org_member(id, array['owner','administrator']));

drop policy if exists org_members_select on public.organization_members;
create policy org_members_select on public.organization_members
  for select using (public.is_org_member(organization_id));

drop policy if exists org_members_manage on public.organization_members;
create policy org_members_manage on public.organization_members
  for all using (public.is_org_member(organization_id, array['owner','administrator']))
  with check (public.is_org_member(organization_id, array['owner','administrator']));

-- Strict secret isolation: never allow client/anon key reads on encrypted_credentials
drop policy if exists encrypted_credentials_deny_all on public.encrypted_credentials;
create policy encrypted_credentials_deny_all on public.encrypted_credentials
  for all using (false) with check (false);

-- Standard organization-scoped policies (Read for all members, Write for non-viewers)
do $$
declare
  tbl text;
  read_only_write_admin text[] := array[
    'integrations', 'integration_accounts', 'repositories', 'projects',
    'project_priorities', 'pinned_projects', 'project_reviews', 'pipelines',
    'pipeline_runs', 'pipeline_stages', 'pipeline_log_metadata', 'pipeline_metrics',
    'failure_analyses', 'optimization_recommendations', 'ml_predictions',
    'custom_pipeline_selections', 'dashboard_preferences', 'execution_batches',
    'execution_requests', 'rollback_history', 'calendar_events', 'reminders',
    'notification_preferences', 'notification_events', 'notification_deliveries',
    'sync_jobs', 'saved_reports', 'audit_logs'
  ];
begin
  foreach tbl in array read_only_write_admin loop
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

-- Supabase Storage Private Buckets (runs safely when storage schema exists)
do $$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'storage' and table_name = 'buckets') then
    insert into storage.buckets (id, name, public, file_size_limit)
    values
      ('pipeline-logs', 'pipeline-logs', false, 52428800),
      ('pipeline-artifacts', 'pipeline-artifacts', false, 104857600),
      ('reports', 'reports', false, 20971520)
    on conflict (id) do nothing;
  end if;
end $$;

-- Supabase Realtime Publication (runs safely when publication exists)
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.pipeline_runs;
    alter publication supabase_realtime add table public.notification_events;
    alter publication supabase_realtime add table public.sync_jobs;
    alter publication supabase_realtime add table public.execution_requests;
  end if;
exception when duplicate_object then
  null;
end $$;
