-- ---------------------------------------------------------------------
-- 0181 - a candidate's department for the Talent Pool filter: the one their list was imported for, and when none was
-- chosen, the department of the recruiter who imported (or holds) them. Read once as a set, not once per candidate.
-- ---------------------------------------------------------------------
create or replace function department_candidate_ids(p_department text) returns setof text
language sql stable security definer set search_path = public as $$
  select c.id
    from candidates c
    left join candidate_imports i on i.id = c.import_id
    left join recruiters h on h.id = coalesce(i.recruiter_id, c.owner_recruiter_id)
   where coalesce(nullif(c.pool_department, ''), h.department) = p_department;
$$;
revoke all on function department_candidate_ids(text) from public;
grant execute on function department_candidate_ids(text) to app_api;
