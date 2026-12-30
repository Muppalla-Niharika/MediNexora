-- =============================================================================
-- MediNexora — Migration 012: Phase 4 Security & Atomicity Hardening
-- Forward-only, idempotent, runs in a single transaction.
-- Never modifies frozen migrations 001-011.
-- Adds:
--   1. public.replace_recovery_codes(uuid, text[]) — atomic delete+insert so a
--      failed insert can never wipe a user's recovery codes to zero.
--   2. public.adjust_medicine_quantity(uuid, uuid, uuid, numeric) — atomic
--      decrement/increment preventing lost updates across concurrent tabs.
-- Both RPCs are SECURITY DEFINER with search_path = public and strictly
-- locked to service_role (zero browser execute access).
-- =============================================================================

begin;

create or replace function public.replace_recovery_codes(
  p_user_id uuid,
  p_code_hashes text[]
)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count int;
  v_hash text;
begin
  if p_user_id is null then
    raise exception 'p_user_id is required';
  end if;

  if p_code_hashes is null or coalesce(array_length(p_code_hashes, 1), 0) = 0 then
    raise exception 'p_code_hashes must contain at least one code hash';
  end if;

  -- Reject blank hashes before deleting any existing codes
  foreach v_hash in array p_code_hashes loop
    if v_hash is null or length(trim(v_hash)) = 0 then
      raise exception 'Recovery code hash cannot be empty';
    end if;
  end loop;

  -- Serialize concurrent recovery-code replacements for the same account
  perform 1 from public.accounts where user_id = p_user_id for update;
  if not found then
    raise exception 'Account not found for recovery-code replacement';
  end if;

  delete from public.recovery_codes where user_id = p_user_id;

  insert into public.recovery_codes (user_id, code_hash)
  select p_user_id, h
  from unnest(p_code_hashes) as h;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.replace_recovery_codes(uuid, text[]) from public, anon, authenticated;
grant execute on function public.replace_recovery_codes(uuid, text[]) to service_role;

create or replace function public.adjust_medicine_quantity(
  p_user_id uuid,
  p_profile_id uuid,
  p_medicine_id uuid,
  p_delta numeric
)
returns numeric
language plpgsql
security definer
set search_path = public
as $$
declare
  v_new_qty numeric;
begin
  if p_user_id is null or p_profile_id is null or p_medicine_id is null or p_delta is null then
    raise exception 'All parameters are required';
  end if;

  update public.medicines
  set quantity_remaining = greatest(0, round((quantity_remaining + p_delta)::numeric, 2))
  where id = p_medicine_id
    and owner_user_id = p_user_id
    and patient_profile_id = p_profile_id
    and quantity_remaining is not null
  returning quantity_remaining into v_new_qty;

  return v_new_qty;
end;
$$;

revoke all on function public.adjust_medicine_quantity(uuid, uuid, uuid, numeric) from public, anon, authenticated;
grant execute on function public.adjust_medicine_quantity(uuid, uuid, uuid, numeric) to service_role;

commit;
