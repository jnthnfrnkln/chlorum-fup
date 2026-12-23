-- Only the portal can issue or redeem an installation ticket. Rotating the
-- personal link also invalidates all sessions derived from the old link.
create table equipe.device_sessions (
  secret_hash bytea primary key,
  person_slug text not null references equipe.people(slug) on delete cascade,
  link_hash bytea not null,
  pending boolean not null default true,
  expires_at timestamptz not null default now() + interval '15 minutes'
);
alter table equipe.device_sessions enable row level security;
revoke all on equipe.device_sessions from public, anon, authenticated, equipe_sync;
