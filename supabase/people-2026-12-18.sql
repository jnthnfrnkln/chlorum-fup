-- Two people under Hersch Klaff for the team portal (JF, 2026-12-18). Run once
-- in the SQL editor; safe to re-run. Each gets a personal link token automatically.
-- Edit a role, email or language here before running if it is wrong.
insert into equipe.people (slug, name, role, email, lang) values
  ('daniel', 'Daniel Croce',  'Hersch''s team', null, 'en'),
  ('neil',   'Neil Ackerman', 'Hersch''s team', null, 'en')
on conflict (slug) do nothing;

-- Check: two rows.
select slug, name, role, lang from equipe.people where slug in ('daniel','neil') order by slug;
