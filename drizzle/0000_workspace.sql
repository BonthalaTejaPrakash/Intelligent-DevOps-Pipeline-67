create table users(id text primary key,email text not null unique,password text,google_id text unique);
--> statement-breakpoint
create table sessions(digest text primary key,user_id text not null references users(id) on delete cascade,expires integer not null);
--> statement-breakpoint
create table resets(digest text primary key,user_id text not null references users(id) on delete cascade,expires integer not null);
--> statement-breakpoint
create table reports(id text primary key,user_id text not null references users(id) on delete cascade,document text not null);
--> statement-breakpoint
create table login_limits(key text primary key,until integer not null,attempts integer not null);
--> statement-breakpoint
create table organizations (
 id text primary key references users(id) on delete cascade,
 name text not null default 'Personal workspace'
);
--> statement-breakpoint
create table organization_members (
 organization_id text references organizations on delete cascade,
 user_id text references users on delete cascade,
 role text not null check(role in ('owner','editor','viewer')),
 primary key(organization_id,user_id)
);
--> statement-breakpoint
create index idx_7 on organization_members(user_id);
--> statement-breakpoint
create table projects (
 id text primary key default (lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-8'||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))), organization_id text not null references organizations on delete cascade,
 name text not null, provider text not null, external_id text not null, repository_url text, description text, branch text,
 status text not null default 'Active' check(status in ('Active','Paused','Rollback Required','Archived')),
 priority text not null default 'Medium' check(priority in ('Critical','High','Medium','Low')),
 pinned boolean not null default false, monitored boolean not null default true, position integer not null default 0,
 reviewed_at text, unique(organization_id,provider,external_id),unique(organization_id,id)
);
--> statement-breakpoint
create table pipeline_runs (
 id text primary key default (lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-8'||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))),organization_id text not null,project_id text not null,
 external_id text not null,pipeline text not null,branch text, commit_sha text,status text not null,
 started_at text not null,ended_at text,duration_s double precision check(duration_s>=0),
 actor text,trigger_type text, source_url text, stages text not null default '{}',test_failures integer,deploy_errors integer,
 unique(project_id,external_id), foreign key(organization_id,project_id) references projects(organization_id,id) on delete cascade
);
--> statement-breakpoint
create index idx_10 on pipeline_runs(organization_id,started_at desc);
--> statement-breakpoint
create index idx_11 on pipeline_runs(project_id,started_at desc);
--> statement-breakpoint
create table workspace_preferences (
 organization_id text references organizations on delete cascade, user_id text references users on delete cascade,
 key text not null, value text not null, primary key(organization_id,user_id,key)
);
--> statement-breakpoint
create table calendar_events (
 id text primary key default (lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-8'||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))), organization_id text not null, project_id text not null,
 title text not null,kind text not null,scheduled_at text not null,completed_at text,created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 foreign key(organization_id,project_id) references projects(organization_id,id) on delete cascade
);
--> statement-breakpoint
create index idx_14 on calendar_events(organization_id,scheduled_at);
--> statement-breakpoint
create table integrations (
 organization_id text references organizations on delete cascade,provider text not null,
 account text not null,verified_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')), last_sync_at text,
 primary key(organization_id,provider)
);
--> statement-breakpoint
create table connector_secrets (
 organization_id text not null, provider text not null,ciphertext text not null,
 primary key(organization_id,provider),foreign key(organization_id,provider) references integrations on delete cascade
);
--> statement-breakpoint
create table sync_jobs (
 id text primary key default (lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-8'||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))),organization_id text not null,provider text not null,
 repo text not null, project_id text not null, page integer not null default 1, state text not null default 'queued',
 tries integer not null default 0, available_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),lease text,last_error text,
 foreign key(organization_id,project_id) references projects(organization_id,id) on delete cascade,
 foreign key(organization_id,provider) references integrations on delete cascade
);
--> statement-breakpoint
create unique index one_active_sync on sync_jobs(project_id) where state in ('queued','processing');
--> statement-breakpoint
create index idx_19 on sync_jobs(state,available_at);
--> statement-breakpoint
alter table sync_jobs add column cursor text;
--> statement-breakpoint
create table notification_events (
 id text primary key default (lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-8'||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))), organization_id text not null references organizations on delete cascade,
 event_key text not null,kind text not null,title text not null,detail text,created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),read_at text,
 unique(organization_id,event_key)
);
--> statement-breakpoint
create table notification_deliveries (
 id text primary key default (lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-8'||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))), event_id text not null references notification_events on delete cascade,
 channel text not null, state text not null default 'queued', tries int not null default 0, available_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')), lease text,last_error text,
 unique(event_id,channel)
);
--> statement-breakpoint
create table telegram_links(code text primary key,organization_id text not null references organizations on delete cascade,expires_at text not null);
--> statement-breakpoint
create index idx_24 on notification_events(organization_id,created_at desc);
--> statement-breakpoint
create index idx_25 on notification_deliveries(state,available_at);
--> statement-breakpoint
create table pipelines(
 id text primary key default (lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-8'||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))),organization_id text not null,project_id text not null,external_id text not null,
 name text not null,path text,enabled boolean not null default true,unique(project_id,external_id),
 foreign key(organization_id,project_id) references projects(organization_id,id) on delete cascade
);
--> statement-breakpoint
create table audit_logs(
 id text primary key default (lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-8'||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))),organization_id text references organizations on delete cascade,
 action text not null,target text not null,result text not null default 'requested',created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
--> statement-breakpoint
create table webhook_receipts(id text primary key,received_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
--> statement-breakpoint
create index idx_29 on pipelines(organization_id,name);
--> statement-breakpoint
alter table sync_jobs add column phase text not null default 'runs';
--> statement-breakpoint
create table execution_batches (
 id text primary key, organization_id text not null references organizations on delete cascade,
 queued_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),scheduled_at text not null,
 concurrency integer not null check(concurrency between 1 and 4)
);
--> statement-breakpoint
create table execution_requests (
 id text primary key default (lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-8'||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))), batch_id text not null references execution_batches on delete cascade,
 workflow_id text not null references pipelines on delete cascade,state text not null default 'queued',
 detail text,updated_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),unique(batch_id,workflow_id)
);
--> statement-breakpoint
create index idx_33 on execution_requests(state,updated_at);
--> statement-breakpoint
create trigger failure_insert after insert on pipeline_runs when new.status='failed' and julianday(new.started_at)>julianday('now','-1 day') begin
 insert or ignore into notification_events(organization_id,event_key,kind,title,detail) values(new.organization_id,'failed:'||new.id,'failure','Pipeline failed',new.pipeline||' · Run '||new.external_id); end;
--> statement-breakpoint
create trigger failure_update after update of status on pipeline_runs when new.status='failed' and julianday(new.started_at)>julianday('now','-1 day') begin
 insert or ignore into notification_events(organization_id,event_key,kind,title,detail) values(new.organization_id,'failed:'||new.id,'failure','Pipeline failed',new.pipeline||' · Run '||new.external_id); end;
--> statement-breakpoint
create trigger notify_channels after insert on notification_events begin
 insert or ignore into notification_deliveries(event_id,channel) select new.id,j.value from workspace_preferences p,json_each(p.value,'$.'||new.kind) j where p.organization_id=new.organization_id and p.user_id=p.organization_id and p.key='notifications' and j.value in ('gmail','telegram'); end;