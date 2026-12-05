create table teams(id text primary key,name text not null,owner_id text not null references users(id),created_at text not null default current_timestamp);
--> statement-breakpoint
create table team_members(team_id text not null references teams(id) on delete cascade,user_id text not null references users(id) on delete cascade,role text not null check(role in ('owner','administrator','devops_engineer','developer','viewer')),primary key(team_id,user_id));
--> statement-breakpoint
create index team_members_user on team_members(user_id);
--> statement-breakpoint
create table team_invites(digest text primary key,team_id text not null references teams(id) on delete cascade,email text not null,role text not null check(role in ('administrator','devops_engineer','developer','viewer')),expires integer not null,accepted_at integer);
--> statement-breakpoint
create index team_invites_team on team_invites(team_id,email);
--> statement-breakpoint
create table team_audit(id integer primary key,team_id text not null references teams(id) on delete cascade,actor_id text not null references users(id),action text not null,resource text not null,created_at text not null default current_timestamp);
--> statement-breakpoint
create index team_audit_events on team_audit(team_id,id desc);
