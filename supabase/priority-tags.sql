-- Priorities and tags on portal items (2026-12-07).
-- The vault is the master copy: the morning sync writes them into the to-do
-- line as Obsidian tags (#p1-#p3, then #tag ...) and reads them back from there.
alter table equipe.items
  add column if not exists priority smallint check (priority between 1 and 3),
  add column if not exists tags text[] not null default '{}',
  add column if not exists meta_pending boolean not null default false;  -- JF changed them in the portal; the sync has not written them to the vault yet

-- Check: three rows.
select column_name from information_schema.columns
where table_schema = 'equipe' and table_name = 'items' and column_name in ('priority', 'tags', 'meta_pending');
