-- HR'S JOB PORTAL WAS A BLANK PAGE (2026-12-30): an HR login belongs to no sharing department, so it was handed the WHOLE candidate
-- database (about 15 MB on every page load) and the screen stayed empty until that arrived. HR sees its own, as it was meant to
-- (backend utils/jobPortalRecruiters.js: "imports and sees its own"). Nobody else's view changes.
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
              -- HR sees only HR's own people: what HR imported, holds, or who applied to HR's posts
              or (upper(me.dept) <> 'HR' and coalesce(h.dept, '') <> 'BDE'
                  and (me.dept not in ('Education', 'Medical', 'Manufacturing')
                       or coalesce(nullif(c.pool_department, ''),
                                   case when h.dept in ('Education', 'Medical', 'Manufacturing') then h.dept end,
                                   me.dept) = me.dept))))
  ) x
  union all
  select my_imported_ids(p_recruiter_id);
$$;
