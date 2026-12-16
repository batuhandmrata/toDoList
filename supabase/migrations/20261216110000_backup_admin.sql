begin;

create schema if not exists backup_admin_private;
revoke all on schema backup_admin_private from public, anon, authenticated;

create table if not exists backup_admin_private.attempts (
  key text primary key,
  attempts integer not null,
  reset_at timestamptz not null
);
create table if not exists backup_admin_private.sessions (
  token_hash text primary key,
  auth_session_id uuid not null,
  user_id uuid not null,
  expires_at timestamptz not null
);
revoke all on backup_admin_private.attempts, backup_admin_private.sessions from public, anon, authenticated;

create or replace function public.backup_admin_attempt(p_key text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
  v_reset timestamptz;
begin
  if p_key !~ '^[a-f0-9]{64}$' then
    raise exception 'Invalid rate limit key';
  end if;
  delete from backup_admin_private.attempts where reset_at < now() - interval '1 day';
  insert into backup_admin_private.attempts as a (key, attempts, reset_at)
  values (p_key, 1, now() + interval '15 minutes')
  on conflict (key) do update
  set attempts = case when a.reset_at <= now() then 1 else a.attempts + 1 end,
      reset_at = case when a.reset_at <= now() then now() + interval '15 minutes' else a.reset_at end
  returning attempts, reset_at into v_count, v_reset;
  if v_count > 5 then
    return greatest(1, ceil(extract(epoch from (v_reset - now())))::integer);
  end if;
  return 0;
end;
$$;

create or replace function public.backup_admin_create_session(p_token_hash text, p_auth_session_id uuid, p_user_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_expiry timestamptz := now() + interval '30 minutes';
begin
  if p_token_hash !~ '^[a-f0-9]{64}$' or p_auth_session_id is null or p_user_id is null then
    raise exception 'Invalid session';
  end if;
  if not exists (
    select 1 from auth.sessions s where s.id = p_auth_session_id and s.user_id = p_user_id
      and (s.not_after is null or s.not_after > now())
  ) then
    raise exception 'Auth session is not active';
  end if;
  delete from backup_admin_private.sessions where expires_at <= now();
  insert into backup_admin_private.sessions (token_hash, auth_session_id, user_id, expires_at)
  values (p_token_hash, p_auth_session_id, p_user_id, v_expiry);
  return v_expiry;
end;
$$;

create or replace function public.backup_admin_session(p_token_hash text, p_auth_session_id uuid, p_user_id uuid)
returns timestamptz
language sql
security definer
set search_path = ''
as $$
  select a.expires_at from backup_admin_private.sessions a
  where a.token_hash = p_token_hash and a.auth_session_id = p_auth_session_id
    and a.user_id = p_user_id and a.expires_at > now()
    and exists (
      select 1 from auth.sessions s where s.id = a.auth_session_id and s.user_id = a.user_id
        and (s.not_after is null or s.not_after > now())
    );
$$;

create or replace function public.backup_admin_end_session(p_token_hash text, p_auth_session_id uuid, p_user_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from backup_admin_private.sessions
  where token_hash = p_token_hash and auth_session_id = p_auth_session_id and user_id = p_user_id;
$$;

revoke all on function public.backup_admin_attempt(text) from public, anon, authenticated;
revoke all on function public.backup_admin_create_session(text, uuid, uuid) from public, anon, authenticated;
revoke all on function public.backup_admin_session(text, uuid, uuid) from public, anon, authenticated;
revoke all on function public.backup_admin_end_session(text, uuid, uuid) from public, anon, authenticated;
grant execute on function public.backup_admin_attempt(text) to service_role;
grant execute on function public.backup_admin_create_session(text, uuid, uuid) to service_role;
grant execute on function public.backup_admin_session(text, uuid, uuid) to service_role;
grant execute on function public.backup_admin_end_session(text, uuid, uuid) to service_role;

notify pgrst, 'reload schema';
commit;
