-- =============================================================================
-- Medinexora — Migration 003: Atomic RPC Functions & Scheduled Maintenance Jobs
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Atomic 2-Device Session Registration (called strictly by service_role)
-- Uses row lock on accounts to eliminate login race conditions!
-- Returns JSONB: { status: 'registered', session_id } or { status: 'limit_reached', devices: [...] }
-- ---------------------------------------------------------------------------
create or replace function public.register_device_session(
  p_user_id uuid,
  p_auth_session_id text,
  p_device_label text,
  p_device_type text,
  p_browser_family text,
  p_os_family text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_max_devices int := 2;
  v_idle_days int := 30;
  v_active_count int;
  v_new_id uuid;
  v_devices jsonb;
begin
  -- Serialize concurrent logins for this user
  perform 1 from public.accounts where user_id = p_user_id for update;

  select coalesce(value_bigint, 2)::int into v_max_devices
  from public.system_settings where key = 'max_active_devices';

  select coalesce(value_bigint, 30)::int into v_idle_days
  from public.system_settings where key = 'idle_session_days';

  -- Auto-expire sessions idle for > 30 days so lost devices release slots
  update public.device_sessions
  set revoked_at = now(),
      revoke_reason = 'idle_expired_30d'
  where user_id = p_user_id
    and revoked_at is null
    and expires_at <= now();

  -- Deactivate push subscriptions tied to newly expired sessions
  update public.push_subscriptions ps
  set is_active = false
  from public.device_sessions ds
  where ps.device_session_id = ds.id
    and ds.user_id = p_user_id
    and ds.revoked_at is not null
    and ps.is_active = true;

  -- If this auth_session_id is already registered & active, touch it
  select id into v_new_id
  from public.device_sessions
  where user_id = p_user_id
    and auth_session_id = p_auth_session_id
    and revoked_at is null;

  if v_new_id is not null then
    update public.device_sessions
    set last_active_at = now(),
        expires_at = now() + make_interval(days => v_idle_days)
    where id = v_new_id;
    return jsonb_build_object('status', 'registered', 'session_id', v_new_id);
  end if;

  select count(*) into v_active_count
  from public.device_sessions
  where user_id = p_user_id
    and revoked_at is null
    and expires_at > now();

  if v_active_count >= v_max_devices then
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', ds.id,
      'device_label', ds.device_label,
      'device_type', ds.device_type,
      'browser_family', ds.browser_family,
      'os_family', ds.os_family,
      'last_active_at', ds.last_active_at,
      'created_at', ds.created_at
    ) order by ds.last_active_at desc), '[]'::jsonb)
    into v_devices
    from public.device_sessions ds
    where ds.user_id = p_user_id
      and ds.revoked_at is null
      and ds.expires_at > now();

    return jsonb_build_object('status', 'limit_reached', 'devices', v_devices);
  end if;

  insert into public.device_sessions (
    user_id, auth_session_id, device_label, device_type,
    browser_family, os_family, last_active_at, expires_at
  )
  values (
    p_user_id, p_auth_session_id, p_device_label, p_device_type,
    p_browser_family, p_os_family, now(), now() + make_interval(days => v_idle_days)
  )
  returning id into v_new_id;

  return jsonb_build_object('status', 'registered', 'session_id', v_new_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Atomic 3rd-Device Swap RPC (called strictly by service_role)
-- ---------------------------------------------------------------------------
create or replace function public.swap_device_session(
  p_token_hash text,
  p_revoke_device_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_swap public.pending_device_swaps%rowtype;
  v_revoked_count int;
  v_new_id uuid;
  v_idle_days int := 30;
begin
  select * into v_swap
  from public.pending_device_swaps
  where token_hash = p_token_hash
    and consumed_at is null
    and expires_at > now()
  for update;

  if v_swap.id is null then
    return jsonb_build_object('status', 'invalid_token');
  end if;

  -- Lock account row
  perform 1 from public.accounts where user_id = v_swap.user_id for update;

  -- Revoke the chosen old device session
  update public.device_sessions
  set revoked_at = now(),
      revoke_reason = 'replaced_by_new_login'
  where id = p_revoke_device_id
    and user_id = v_swap.user_id
    and revoked_at is null;

  get diagnostics v_revoked_count = row_count;
  if v_revoked_count = 0 then
    return jsonb_build_object('status', 'device_not_found');
  end if;

  -- Immediately deactivate any push subscriptions tied to revoked device
  update public.push_subscriptions
  set is_active = false
  where device_session_id = p_revoke_device_id;

  select coalesce(value_bigint, 30)::int into v_idle_days
  from public.system_settings where key = 'idle_session_days';

  -- Insert the new device session
  insert into public.device_sessions (
    user_id, auth_session_id, device_label, device_type,
    browser_family, os_family, last_active_at, expires_at
  )
  values (
    v_swap.user_id, v_swap.new_auth_session_id, v_swap.new_device_label,
    v_swap.new_device_type, v_swap.new_browser_family, v_swap.new_os_family,
    now(), now() + make_interval(days => v_idle_days)
  )
  returning id into v_new_id;

  -- Consume swap token
  update public.pending_device_swaps
  set consumed_at = now()
  where id = v_swap.id;

  -- Audit log (no PHI)
  insert into public.audit_logs (user_id, event_type, entity_type, entity_id, metadata)
  values (
    v_swap.user_id,
    'device_replaced',
    'device_session',
    p_revoke_device_id::text,
    jsonb_build_object('new_device_type', v_swap.new_device_type)
  );

  return jsonb_build_object(
    'status', 'swapped',
    'user_id', v_swap.user_id,
    'new_session_id', v_new_id
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Global Storage Usage & Quota Verification Helper
-- ---------------------------------------------------------------------------
create or replace function public.check_upload_quota(
  p_user_id uuid,
  p_incoming_bytes bigint
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_used bigint;
  v_user_pending bigint;
  v_user_quota bigint;
  v_global_used bigint;
  v_global_cap bigint;
begin
  select storage_used_bytes, storage_quota_bytes
  into v_user_used, v_user_quota
  from public.accounts where user_id = p_user_id;

  if v_user_quota is null then
    return jsonb_build_object('allowed', false, 'reason', 'account_not_found');
  end if;

  select coalesce(sum(size_bytes), 0) into v_user_pending
  from public.medical_files
  where owner_user_id = p_user_id
    and upload_state = 'pending'
    and created_at > now() - interval '30 minutes';

  if (v_user_used + v_user_pending + p_incoming_bytes) > v_user_quota then
    return jsonb_build_object(
      'allowed', false,
      'reason', 'user_quota_exceeded',
      'used_bytes', v_user_used,
      'quota_bytes', v_user_quota
    );
  end if;

  select coalesce(sum(storage_used_bytes), 0) into v_global_used from public.accounts;
  select coalesce(value_bigint, 943718400) into v_global_cap
  from public.system_settings where key = 'global_storage_hard_stop_bytes';

  if (v_global_used + p_incoming_bytes) > v_global_cap then
    return jsonb_build_object(
      'allowed', false,
      'reason', 'global_quota_reached'
    );
  end if;

  return jsonb_build_object(
    'allowed', true,
    'used_bytes', v_user_used,
    'quota_bytes', v_user_quota
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Database-Backed Rate Limiter (works across serverless Vercel instances)
-- ---------------------------------------------------------------------------
create or replace function public.consume_rate_limit(
  p_bucket_key text,
  p_max_hits int,
  p_window_seconds int
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.rate_limits%rowtype;
begin
  select * into v_row from public.rate_limits where bucket_key = p_bucket_key for update;

  if v_row.bucket_key is null or v_row.window_start + make_interval(secs => p_window_seconds) <= now() then
    insert into public.rate_limits (bucket_key, window_start, hit_count)
    values (p_bucket_key, now(), 1)
    on conflict (bucket_key) do update
    set window_start = now(), hit_count = 1;
    return true;
  end if;

  if v_row.hit_count >= p_max_hits then
    return false;
  end if;

  update public.rate_limits
  set hit_count = hit_count + 1
  where bucket_key = p_bucket_key;

  return true;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Lock down RPC execution strictly to service_role (never browser anon!)
-- ---------------------------------------------------------------------------
revoke all on function public.register_device_session(uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.register_device_session(uuid, text, text, text, text, text) to service_role;

revoke all on function public.swap_device_session(text, uuid) from public, anon, authenticated;
grant execute on function public.swap_device_session(text, uuid) to service_role;

revoke all on function public.check_upload_quota(uuid, bigint) from public, anon, authenticated;
grant execute on function public.check_upload_quota(uuid, bigint) to service_role;

revoke all on function public.consume_rate_limit(text, int, int) from public, anon, authenticated;
grant execute on function public.consume_rate_limit(text, int, int) to service_role;

-- ---------------------------------------------------------------------------
-- 6. Daily Cleanup Functions (called via pg_cron)
-- ---------------------------------------------------------------------------
create or replace function public.cleanup_expired_auth_artifacts()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Expire idle device sessions (> 30 days)
  update public.device_sessions
  set revoked_at = now(), revoke_reason = 'idle_expired_30d'
  where revoked_at is null and expires_at <= now();

  -- Deactivate push subscriptions for revoked sessions
  update public.push_subscriptions ps
  set is_active = false
  from public.device_sessions ds
  where ps.device_session_id = ds.id
    and ds.revoked_at is not null
    and ps.is_active = true;

  -- Clean expired pending swaps & old rate limit windows
  delete from public.pending_device_swaps where expires_at < now() - interval '1 hour';
  delete from public.rate_limits where window_start < now() - interval '1 day';

  -- Clean stale pending uploads older than 6 hours (never confirmed)
  delete from public.medical_files
  where upload_state = 'pending' and created_at < now() - interval '6 hours';
end;
$$;

revoke all on function public.cleanup_expired_auth_artifacts() from public, anon, authenticated;
grant execute on function public.cleanup_expired_auth_artifacts() to service_role;

-- Schedule hourly cleanup inside Postgres (safe, lightweight, zero cost)
select cron.unschedule('medinexora_hourly_cleanup')
where exists (select 1 from cron.job where jobname = 'medinexora_hourly_cleanup');

select cron.schedule(
  'medinexora_hourly_cleanup',
  '15 * * * *',
  $$select public.cleanup_expired_auth_artifacts();$$
);

-- NOTE: After deploying the Supabase Edge Function `dispatch-notifications` and
-- setting vault secrets `edge_function_url` and `cron_dispatch_secret`,
-- run the commented command below in the Supabase SQL Editor to enable 1-min
-- push dispatching + daily 30-day Recycle Bin blob purge:
--
-- select cron.schedule(
--   'medinexora_dispatch_notifications',
--   '* * * * *',
--   $$select net.http_post(
--       url := (select decrypted_secret from vault.decrypted_secrets where name = 'edge_function_url'),
--       headers := jsonb_build_object(
--         'Content-Type', 'application/json',
--         'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_dispatch_secret')
--       ),
--       body := '{"mode":"dispatch"}'::jsonb
--     );$$
-- );
--
-- select cron.schedule(
--   'medinexora_daily_recycle_purge',
--   '30 20 * * *', -- 02:00 AM IST
--   $$select net.http_post(
--       url := (select decrypted_secret from vault.decrypted_secrets where name = 'edge_function_url'),
--       headers := jsonb_build_object(
--         'Content-Type', 'application/json',
--         'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_dispatch_secret')
--       ),
--       body := '{"mode":"purge"}'::jsonb
--     );$$
-- );
