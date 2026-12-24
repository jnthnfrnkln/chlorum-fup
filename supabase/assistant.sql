-- Admin-only conversation and task relationships, separate from report updates.
begin;
create table if not exists equipe.ai_turns (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references equipe.items on delete cascade,
  admin_slug text not null references equipe.people,
  created_at timestamptz not null default now(),
  instruction text not null,
  proposal jsonb not null,
  revision text not null,
  context_ids uuid[] not null default '{}',
  applied_at timestamptz
);
create index if not exists ai_turns_lookup on equipe.ai_turns(item_id,admin_slug,created_at desc);
create table if not exists equipe.ai_links (
  source uuid not null references equipe.items on delete cascade,
  target uuid not null references equipe.items on delete cascade,
  kind text not null check(kind in ('created','reassigned','related')),
  primary key(source,target), check(source<>target)
);
create index if not exists ai_link_target on equipe.ai_links(target);
alter table equipe.ai_turns enable row level security;
alter table equipe.ai_links enable row level security;
revoke all on equipe.ai_turns,equipe.ai_links from public,anon,authenticated,equipe_sync;
-- Last acknowledged Obsidian values for conflict detection. NULL means unmanaged.
alter table equipe.items add column if not exists ai_vault_base jsonb;
alter table equipe.items add column if not exists ai_reassigned boolean not null default false;
commit;
