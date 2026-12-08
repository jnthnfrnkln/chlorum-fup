-- Six more people for the team portal (JF, 2026-12-08). Run once in the SQL
-- editor; safe to re-run. Each gets a personal link token automatically.
-- Edit a name, role or language here before running if it is wrong.
insert into equipe.people (slug, name, role, email, lang) values
  ('juliano',  'Juliano Albuquerque',  'Reliability (Duque''s team)',   'juliano.albuquerque@chlorumsolutions.com', 'pt'),
  ('eduardo',  'Eduardo Kfouri Forero', 'Tenório''s team',              null,                                      'pt'),
  ('revoredo', 'Ricardo Revoredo',     'TO, external (Tenório''s team)', 'ext.ricardo.revoredo@chlorumsolutions.com', 'pt'),
  ('sol',      'Sol',                  'Team lead',                     null,                                      'pt'),
  ('karina',   'Karina Cavalcanti',    'Suprimentos (Sol''s team)',     'karina.cavalcanti@chlorumsolutions.com',  'pt'),
  ('jessica',  'Jéssica Hurtado',      'Sol''s team',                   null,                                      'pt')
on conflict (slug) do nothing;

-- Check: six rows.
select slug, name, role, lang from equipe.people where slug in ('juliano','eduardo','revoredo','sol','karina','jessica') order by slug;
