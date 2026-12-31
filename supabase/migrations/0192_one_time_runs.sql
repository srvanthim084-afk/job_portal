-- A one-off data job runs inside the portal once; this is its "done" mark and the list of what it changed.
create table if not exists one_time_runs (
  name    text primary key,
  detail  jsonb,
  ran_at  timestamptz not null default now()
);
alter table one_time_runs enable row level security;
drop policy if exists one_time_runs_admin on one_time_runs;
create policy one_time_runs_admin on one_time_runs for all
  using (app_is_admin()) with check (app_is_admin());
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'app_api') then
    grant select, insert on one_time_runs to app_api;
  end if;
end $$;
