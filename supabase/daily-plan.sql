-- The portal has one personal list ("mine"). A null bucket remembers an
-- explicit removal so a second browser cannot resurrect it during import.
create table equipe.daily_picks (
  item_id uuid primary key references equipe.items(id) on delete cascade,
  bucket text check (bucket in ('Critical','Important','Minor')),
  planned_on date not null,
  placed_at timestamptz not null default clock_timestamp()
);
alter table equipe.daily_picks enable row level security;
revoke all on equipe.daily_picks from public, anon, authenticated, equipe_sync;

-- Serialize capacity checks and apply only the requested task changes.
create function equipe.daily_plan(changes jsonb default '[]', importing boolean default false)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  today date := (now() at time zone 'America/Sao_Paulo')::date;
  change jsonb;
  task uuid;
  target text;
  planned date;
  task_status text;
  skipped integer := 0;
  result jsonb;
begin
  perform pg_advisory_xact_lock(135, 1);
  update equipe.daily_picks p set bucket = null from equipe.items i
    where p.item_id = i.id and p.bucket is not null and
      (i.person_slug <> 'mine' or i.status in ('dropped','gone_from_vault') or
        (i.status = 'done' and (coalesce(
          (select max(u.created_at) from equipe.updates u where u.item_id=i.id and u.status='done'),
          i.updated_at) at time zone 'America/Sao_Paulo')::date < today));

  for change in select value from jsonb_array_elements(changes) loop
    task := (change->>'id')::uuid;
    target := nullif(change->>'bucket','');
    select status into task_status from equipe.items where id=task and person_slug='mine';
    if not found or task_status in ('dropped','gone_from_vault') then
      skipped := skipped + 1;
      continue;
    end if;
    planned := today;
    if importing then
      if exists(select from equipe.daily_picks where item_id=task) then continue; end if;
      planned := least((change->>'date')::date,today);
      if task_status='done' and (change->>'finished') is distinct from today::text then continue; end if;
    elsif task_status='done' then
      skipped := skipped + 1;
      continue;
    end if;
    if (select count(*) from equipe.daily_picks where bucket=target and item_id<>task)
       >= (case target when 'Critical' then 1 when 'Important' then 3 else 5 end) then
      skipped := skipped + 1;
      continue;
    end if;
    insert into equipe.daily_picks(item_id,bucket,planned_on) values(task,target,planned)
      on conflict(item_id) do update set bucket=excluded.bucket, placed_at=clock_timestamp(),
        planned_on=case when daily_picks.bucket is null then excluded.planned_on else daily_picks.planned_on end;
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object('id',item_id,'bucket',bucket,'date',planned_on)
         order by placed_at),'[]'::jsonb) into result from equipe.daily_picks where bucket is not null;
  return jsonb_build_object('day',today,'picks',result,'skipped',skipped);
end;
$$;
revoke execute on function equipe.daily_plan(jsonb,boolean) from public, anon, authenticated, equipe_sync;
