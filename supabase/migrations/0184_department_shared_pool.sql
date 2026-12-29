-- ---------------------------------------------------------------------
-- 0184 - one pool per department, shared by everyone who works for it (founder 2026-12-29: "kalisi chudali"; replaces
-- "BDE's data is BDE's only" for data imported for a department).
--   A person's department: the one chosen at import, else that of whoever imported or holds them.
--   Education / Medical / Manufacturing recruiter: also sees what a BDE imported FOR that department.
--   BDE whose HRMS seat names a department (BDE-EDU-1, BDE-MED, BDE-MFG-2): sees that department's people, plus their own as before.
--   BDE with no department seat: own (a BDE team lead: the BDE team's) only, as before.
--   Data a BDE imported with no department stays with the BDEs.
-- ---------------------------------------------------------------------
create or replace function recruiter_departments(p_recruiter_id text) returns setof text
language sql stable security definer set search_path = public as $$
  select d from recruiters r
   cross join lateral (values ('Education', 'EDU'), ('Medical', 'MED'), ('Manufacturing', 'MFG')) v(d, code)
   where r.id = p_recruiter_id
     and (r.department = v.d or (r.department = 'BDE' and upper(coalesce(r.position_code, '')) ~ ('(^|[^A-Z])' || v.code || '($|[^A-Z])')));
$$;
revoke all on function recruiter_departments(text) from public;

create or replace function pool_visible_ids(p_recruiter_id text) returns setof text
language sql stable security definer set search_path = public as $$
  select bde_visible_ids(p_recruiter_id) where exists (select 1 from recruiters where id = p_recruiter_id and department = 'BDE')
  union all
  select x.id from (
    with me as materialized (
      select id, coalesce(department, '') as dept from recruiters where id = p_recruiter_id
    ), mine as materialized (
      select recruiter_departments(p_recruiter_id) as dept
    ), staff as materialized (
      select id, coalesce(department, '') as dept from recruiters
    ), applied as materialized (
      select a.candidate_id from applications a where a.recruiter_id = p_recruiter_id
      union
      select a.candidate_id from jobs j join applications a on a.job_id = j.id where j.recruiter_id = p_recruiter_id
    )
    select c.id
      from me
      cross join candidates c
      left join candidate_imports i on i.id = c.import_id
      left join staff h on h.id = coalesce(i.recruiter_id, c.owner_recruiter_id)
      left join applied ap on ap.candidate_id = c.id
     where -- the department's people, whoever brought them in (BDEs too)
           coalesce(nullif(c.pool_department, ''), case when h.dept in ('Education', 'Medical', 'Manufacturing') then h.dept end)
             in (select dept from mine)
        -- and, for everyone who is not a BDE, as before
        or (me.dept <> 'BDE' and (
              ap.candidate_id is not null
              or c.owner_recruiter_id = p_recruiter_id or i.recruiter_id = p_recruiter_id
              or (coalesce(h.dept, '') <> 'BDE'
                  and (me.dept not in ('Education', 'Medical', 'Manufacturing')
                       or coalesce(nullif(c.pool_department, ''),
                                   case when h.dept in ('Education', 'Medical', 'Manufacturing') then h.dept end,
                                   me.dept) = me.dept))))
  ) x
  union all
  select my_imported_ids(p_recruiter_id);
$$;

-- "how much data is there for Education": people per department, for the departments this login works for (an Admin: all three)
create or replace function department_totals(p_recruiter_id text) returns table (department text, people int)
language sql stable security definer set search_path = public as $$
  with n as (
    select coalesce(nullif(c.pool_department, ''), h.department) as d, count(*)::int as people
      from candidates c
      left join candidate_imports i on i.id = c.import_id
      left join recruiters h on h.id = coalesce(i.recruiter_id, c.owner_recruiter_id)
     group by 1
  )
  select v.d, coalesce(n.people, 0)
    from (values ('Education'), ('Medical'), ('Manufacturing')) v(d) left join n on n.d = v.d
   where p_recruiter_id = '' or v.d in (select recruiter_departments(p_recruiter_id));
$$;
revoke all on function department_totals(text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'app_api') then
    grant execute on function recruiter_departments(text), department_totals(text) to app_api;
  end if;
end $$;
