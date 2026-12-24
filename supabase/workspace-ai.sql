begin;
create table if not exists equipe.workspace_turns (
 id uuid primary key default gen_random_uuid(),
 admin_slug text not null references equipe.people,
 instruction text not null,
 proposal jsonb not null,
 created_at timestamptz not null default now(),
 applied_at timestamptz,
 created_ids uuid[] not null default '{}'
);
create index if not exists workspace_turns_lookup on equipe.workspace_turns(admin_slug,created_at desc);
alter table equipe.workspace_turns enable row level security;
revoke all on equipe.workspace_turns from public,anon,authenticated,equipe_sync;
commit;
