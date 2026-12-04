-- Календарь тренеров: прочие работы (разработка, хозработы, отсутствие и т.д.)
-- Выполнить один раз в Supabase SQL Editor: сначала на тестовой базе, потом на боевой.
-- Повторный запуск безопасен (if not exists / drop policy if exists).

create table if not exists activities (
  id          uuid primary key default gen_random_uuid(),
  date        date not null,          -- начало периода
  date_to     date,                   -- конец периода (для одного дня равен date)
  instructor  text not null,
  kind        text not null,          -- dev | household | methodology | other | absence
  note        text,
  deleted     boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz
);
create index if not exists activities_date_idx on activities (date);

-- Для таблицы, созданной первой версией скрипта (без периода)
alter table activities add column if not exists date_to date;
update activities set date_to = date where date_to is null;
alter table activities alter column date_to set not null;

-- Свои инициалы тренера (запасной вариант, если автоматические совпадут)
create table if not exists trainer_labels (
  name      text primary key,
  initials  text not null
);

-- Доступ такой же, как у остальных таблиц дашборда: через anon-ключ.
alter table activities enable row level security;
alter table trainer_labels enable row level security;
drop policy if exists activities_anon_all on activities;
create policy activities_anon_all on activities for all to anon using (true) with check (true);
drop policy if exists trainer_labels_anon_all on trainer_labels;
create policy trainer_labels_anon_all on trainer_labels for all to anon using (true) with check (true);
