-- A candidate number already in use is passed over (2026-12-31). The counter once fell behind the numbers given out, and every new
-- candidate then failed with a duplicate (851 Shine mails). Now the next number is one nobody has, whatever the counter says.
create or replace function next_candidate_code()
returns text
language plpgsql security definer set search_path = public as $$
declare v_n int; v_code text;
begin
  loop
    update candidate_code_seq set n = n + 1 where id = 1 returning n into v_n;
    if v_n is null then
      insert into candidate_code_seq (id, n) values (1, 1)
        on conflict (id) do update set n = candidate_code_seq.n + 1
        returning n into v_n;
    end if;
    v_code := 'TL-CAN-' || lpad(v_n::text, 6, '0');
    exit when not exists (select 1 from candidates where candidate_code = v_code);
  end loop;
  return v_code;
end $$;
