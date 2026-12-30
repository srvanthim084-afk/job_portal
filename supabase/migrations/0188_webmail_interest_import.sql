-- 0188 — company (cPanel) webmail: import only interested candidates with a resume
--
-- An administrator connects the mailbox with its password (sealed by the application, as Naukri / Shine are).
-- It is an ordinary mailbox (source is null): the strict rule is applied when its mail is read.
-- A skipped email keeps only who sent it, the subject and why: its content is not held.

create or replace function webmail_mailbox_save(
  p_id text, p_address text, p_recruiter_id text, p_config jsonb, p_sealed text)
returns text
language plpgsql security definer set search_path = public as $$
declare v_row email_mailboxes; v_id text;
begin
  if not app_is_admin() then raise exception 'ADMIN_ONLY'; end if;
  if not exists (select 1 from recruiters where id = p_recruiter_id) then raise exception 'NO_SUCH_RECRUITER'; end if;
  select * into v_row from email_mailboxes where address = lower(p_address);
  if found then
    if v_row.source is not null then raise exception 'MAILBOX_OTHER_SOURCE'; end if;
    update email_mailboxes set
      provider = 'imap', recruiter_id = p_recruiter_id, config = coalesce(p_config, '{}'::jsonb),
      secrets_sealed = p_sealed, auth_method = 'app_password', status = 'connected', last_error = null,
      auto_sync = true, connected_at = now(), connected_by = app_user_id(), updated_at = now()
     where id = v_row.id returning id into v_id;
  else
    insert into email_mailboxes
      (id, address, provider, recruiter_id, display_name, auto_sync, rules, config,
       secrets_sealed, auth_method, status, connected_at, connected_by)
    values (p_id, lower(p_address), 'imap', p_recruiter_id, 'Company webmail', true, '{}'::jsonb,
       coalesce(p_config, '{}'::jsonb), p_sealed, 'app_password', 'connected', now(), app_user_id())
    returning id into v_id;
  end if;
  perform audit_write('intake.mailbox_connected', 'mailbox', v_id,
    jsonb_build_object('source', 'webmail', 'recruiterId', p_recruiter_id, 'address', lower(p_address)));
  return v_id;
end $$;

create or replace function email_message_redact(p_id text)
returns void
language sql security definer set search_path = public as $$
  update email_messages set raw = null, snippet = null, attachment_name = null
   where id = p_id and status = 'ignored';
$$;

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'app_api') then
    grant execute on function webmail_mailbox_save(text, text, text, jsonb, text), email_message_redact(text) to app_api;
  end if;
end $$;
