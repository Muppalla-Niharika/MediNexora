-- =============================================================================
-- MediNexora: Migration 013: Login lockout
-- Forward-only, idempotent, runs in a single transaction.
-- Rules:
--   * 5 wrong passwords within 24 hours: password login locks for 24 hours.
--   * 5 locks (25 wrong tries) with no correct login in between: password login
--     stays off until the password is reset by email (or support clears it).
--   * A correct password or a completed password reset clears everything.
-- Keyed by a hash of the email, so unknown addresses behave exactly the same.
-- Devices that are already signed in are never affected.
-- =============================================================================

begin;

create table if not exists public.login_lockouts (
  email_key text primary key check (length(email_key) between 32 and 128),
  fail_count int not null default 0 check (fail_count between 0 and 5),
  window_started_at timestamptz not null default now(),
  lock_count int not null default 0 check (lock_count between 0 and 5),
  locked_until timestamptz,
  blocked_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.login_lockouts enable row level security;
revoke all on table public.login_lockouts from public, anon, authenticated;
grant select, insert, update, delete on table public.login_lockouts to service_role;

-- Reserves one try BEFORE the password is checked, so parallel guesses cannot
-- slip past the limit.
create or replace function public.begin_login_attempt(p_email_key text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c_max_tries constant int := 5;
  c_max_locks constant int := 5;
  c_window constant interval := interval '24 hours';
  v public.login_lockouts%rowtype;
  v_now timestamptz := clock_timestamp();
begin
  if p_email_key is null then
    raise exception 'p_email_key is required';
  end if;

  insert into public.login_lockouts (email_key) values (p_email_key)
  on conflict (email_key) do nothing;
  select * into v from public.login_lockouts where email_key = p_email_key for update;
  if not found then
    raise exception 'Login lockout row could not be reserved';
  end if;
  v_now := clock_timestamp();

  if v.blocked_at is not null then
    return jsonb_build_object('status', 'blocked', 'tries_left', 0, 'locked_until', null);
  end if;
  if v.locked_until is not null and v.locked_until > v_now then
    return jsonb_build_object('status', 'locked', 'tries_left', 0, 'locked_until', v.locked_until);
  end if;

  -- A finished lock, or a day without reaching 5, starts a fresh set of tries.
  if v.locked_until is not null or v.fail_count = 0 or v.window_started_at <= v_now - c_window then
    v.fail_count := 0;
    v.locked_until := null;
    v.window_started_at := v_now;
  end if;

  v.fail_count := v.fail_count + 1;
  if v.fail_count >= c_max_tries then
    v.lock_count := v.lock_count + 1;
    v.locked_until := v_now + c_window;
    if v.lock_count >= c_max_locks then
      v.blocked_at := v_now;
    end if;
  end if;

  update public.login_lockouts
  set fail_count = v.fail_count, window_started_at = v.window_started_at, lock_count = v.lock_count,
      locked_until = v.locked_until, blocked_at = v.blocked_at, updated_at = v_now
  where email_key = p_email_key;

  return jsonb_build_object(
    'status', 'allowed',
    'tries_left', c_max_tries - v.fail_count,
    'locked_until', case when v.blocked_at is null then v.locked_until end,
    'blocks', v.blocked_at is not null
  );
end;
$$;

-- Gives a reserved try back when the password was never judged wrong
-- (for example, the sign-in service was unavailable).
create or replace function public.cancel_login_attempt(p_email_key text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.login_lockouts
  set lock_count = case when fail_count = 5 and locked_until is not null then greatest(lock_count - 1, 0) else lock_count end,
      blocked_at = case when fail_count = 5 then null else blocked_at end,
      locked_until = case when fail_count = 5 then null else locked_until end,
      fail_count = greatest(fail_count - 1, 0),
      updated_at = now()
  where email_key = p_email_key;
end;
$$;

create or replace function public.clear_login_lockout(p_email_key text)
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.login_lockouts where email_key = p_email_key;
$$;

-- Housekeeping: forget stray tries after 2 days and old, unblocked history after 90.
create or replace function public.purge_login_lockouts()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count int;
begin
  delete from public.login_lockouts
  where blocked_at is null
    and ((lock_count = 0 and updated_at < now() - interval '2 days')
      or updated_at < now() - interval '90 days');
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.begin_login_attempt(text) from public, anon, authenticated;
revoke all on function public.cancel_login_attempt(text) from public, anon, authenticated;
revoke all on function public.clear_login_lockout(text) from public, anon, authenticated;
revoke all on function public.purge_login_lockouts() from public, anon, authenticated;
grant execute on function public.begin_login_attempt(text) to service_role;
grant execute on function public.cancel_login_attempt(text) to service_role;
grant execute on function public.clear_login_lockout(text) to service_role;
grant execute on function public.purge_login_lockouts() to service_role;

select cron.schedule(
  'medinexora_login_lockout_purge',
  '45 21 * * *',
  $$select public.purge_login_lockouts();$$
);

commit;
