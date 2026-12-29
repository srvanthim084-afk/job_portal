-- THE SERVER'S HEARING OF AN ANSWER REPLACES THE BROWSER'S CAPTION (founder 2026-12-29).
-- Only the candidate's own saved answer, only its words (the time it was submitted stays), and never
--   * an answer the interview translated from Telugu / Hindi,
--   * when the server heard much less than the browser did (something of the answer was lost),
--   * after the interview has been graded.
create or replace function ai_interview_part_reheard(
  p_id text, p_candidate_id text, p_seq int, p_part text, p_text text
) returns text
language plpgsql security definer set search_path = public as $$
declare v_old text; v_new text := btrim(left(coalesce(p_text, ''), 20000));
begin
  if not exists (select 1 from ai_interviews where id = p_id and candidate_id = p_candidate_id and status <> 'completed') then
    return 'closed';
  end if;
  select coalesce(transcript, '') into v_old from ai_interview_answer_parts
    where interview_id = p_id and seq = p_seq and part = p_part and submitted_at is not null;
  if not found then return 'not-saved'; end if;
  if v_new = '' or v_old like '%(Spoken in %'
     or cardinality(regexp_split_to_array(v_new, '\s+')) < 0.7 * cardinality(regexp_split_to_array(nullif(btrim(v_old), ''), '\s+')) then
    return 'kept';
  end if;

  update ai_interview_answer_parts
     set transcript = v_new, answered = true, transcript_confidence = null
   where interview_id = p_id and seq = p_seq and part = p_part;

  update ai_interview_answers a
     set answered = true,
         answer_summary = nullif(left(coalesce((
           select string_agg(btrim(p.transcript), ' ' order by case p.part when 'main' then 0 else 1 end)
             from ai_interview_answer_parts p
            where p.interview_id = p_id and p.seq = p_seq
              and p.transcript is not null and btrim(p.transcript) <> ''), ''), 4000), ''),
         transcription_confidence = (
           select min(p.transcript_confidence) from ai_interview_answer_parts p
            where p.interview_id = p_id and p.seq = p_seq and p.transcript_confidence is not null)
   where a.ai_interview_id = p_id and a.seq = p_seq;

  update ai_interviews
     set questions_answered = (select count(*) from ai_interview_answers where ai_interview_id = p_id and answered)
   where id = p_id;
  return 'replaced';
end $$;

grant execute on function ai_interview_part_reheard(text, text, int, text, text) to app_api;
