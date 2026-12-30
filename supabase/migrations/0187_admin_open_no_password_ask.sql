-- 0187 — an administrator opening a recruiter's portal is not asked for a password
--
-- A recruiter still on a temporary password is made to choose their own. An
-- administrator using Login As landed on that same screen and could not get in:
-- they do not know the password, and it is not theirs to choose. This lets the
-- server see that a session was opened by an administrator (0093 marks it).

create or replace function session_is_impersonated(p_token_hash text)
returns boolean
language sql security definer stable set search_path = public as $$
  select exists (select 1 from sessions s
                  where s.token_hash = p_token_hash and s.impersonated_by is not null);
$$;

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'app_api') then
    grant execute on function session_is_impersonated(text) to app_api;
  end if;
end $$;
