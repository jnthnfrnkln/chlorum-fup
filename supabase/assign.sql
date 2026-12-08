-- Assigning one of JF's own to-dos ("Me") to a teammate: the teammate gets a
-- linked copy. linked_id points both ways (JF's item <-> the copy), and a
-- trigger keeps their status in step: whichever side changes, the other follows,
-- and "done" on one side records a status:done row on the other, so the morning
-- sync ticks both vault lines. Run once in the SQL editor. Safe to re-run.
alter table equipe.items add column if not exists linked_id uuid references equipe.items(id) on delete set null;

create or replace function equipe.mirror_status() returns trigger language plpgsql as $$
begin
  if new.linked_id is not null and new.status is distinct from old.status and new.status <> 'gone_from_vault' then
    update equipe.items set status = new.status, updated_at = now()
     where id = new.linked_id and status is distinct from new.status and status <> 'gone_from_vault';
    if found and new.status = 'done' then
      insert into equipe.updates (item_id, author, body, status) values (new.linked_id, 'system', 'status:done', 'done');
    end if;
  end if;
  return new;
end $$;

drop trigger if exists mirror_status on equipe.items;
create trigger mirror_status after update of status on equipe.items
  for each row execute function equipe.mirror_status();

-- Check: one row, "ok".
select case when exists (select 1 from information_schema.columns where table_schema='equipe' and table_name='items' and column_name='linked_id')
            then 'ok' else 'PROBLEM: column missing' end as check;
