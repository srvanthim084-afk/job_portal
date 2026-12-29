-- 0185 - candidates copied from the TeamLink ATS are "TeamLink ATS", not "TeamLink Website" (founder 2026-12-29)
-- candidate_source_canonical('TeamLink ATS') matched "teamlink", so every ATS person was counted as a website applicant.
create or replace function candidate_source_values() returns text[]
language sql immutable as $$
  select array[
    'Direct Registration', 'Referral', 'LinkedIn', 'Naukri', 'Indeed', 'Shine', 'External Jobs', 'TeamLink Website', 'TeamLink ATS',
    'Walk-in Application', 'Career Site', 'Job Board', 'Employee Referral', 'Agency/Vendor', 'Campus/Event', 'Social Media',
    'Talent Community Signup', 'Manual Entry', 'Bulk Import', 'Other'
  ]::text[];
$$;

update candidates set source = 'TeamLink ATS'
 where source = 'TeamLink Website' and source_details in ('TeamLink ATS', 'Chatbot');
