alter table users add column display_name text;
--> statement-breakpoint
alter table users add column github_id text;
--> statement-breakpoint
create unique index users_github_id on users(github_id);
