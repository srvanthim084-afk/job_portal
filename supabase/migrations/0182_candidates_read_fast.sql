-- The Talent Pool / Find Candidates list took ~16 s with 66,000 candidates (founder 2026-12-28): the read rules on
-- `candidates` asked "who is signing in?" again for EVERY row. Wrapping those calls in (select ...) makes Postgres ask once
-- per statement. WHO MAY SEE WHOM IS UNCHANGED: these are the rules of 0010 and 0091, word for word otherwise.
drop policy if exists candidates_read on candidates;
create policy candidates_read on candidates for select using (
  (select app_is_admin())
  or id = (select app_candidate_id())
  or ((select app_role()) = 'recruiter' and (
        not coalesce(is_private, false)
        or owner_recruiter_id = (select app_recruiter_id())
        or app_candidate_is_mine(candidates.id)))
  or ((select app_role()) = 'client'
        and app_candidate_at_company(candidates.id, (select app_client_company()),
                                     (select app_client_visible_stages())))
);

drop policy if exists candidates_read_bde on candidates;
create policy candidates_read_bde on candidates for select using (
  (select app_role()) = 'bde' and (
    not is_private
    or app_candidate_at_company(candidates.id, (select app_bde_company())))
);
