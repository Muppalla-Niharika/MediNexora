-- =============================================================================
-- MediNexora Migration 009 — Phase 2 Important Healthcare Features (Forward-Only)
--
-- Covers:
--   1. Revocable Emergency Health Card & QR tokens (public.emergency_cards)
--   2. Atomic view counter RPC for Emergency Health Cards (service_role only)
--   3. Document sharing access history (public.share_access_events)
--   4. Refill & caregiver alert toggles on notification_preferences
--
-- Safety guarantees:
--   - Forward-only, idempotent (safe to re-run), single transaction.
--   - Does NOT touch frozen 001-007 or Phase 1 migration 008.
--   - Stores ONLY SHA-256 token_hash for QR cards (never raw tokens).
--   - Browser roles (anon/authenticated) have ZERO write grants on new tables.
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. Notification preferences: refill & caregiver alert toggles
-- ---------------------------------------------------------------------------
alter table public.notification_preferences
  add column if not exists refill_alerts_enabled boolean not null default true,
  add column if not exists caregiver_alerts_enabled boolean not null default true;

-- ---------------------------------------------------------------------------
-- 2. Revocable Emergency Health Card & QR (strict data minimisation)
-- ---------------------------------------------------------------------------
create table if not exists public.emergency_cards (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references public.accounts(user_id) on delete cascade,
  patient_profile_id uuid not null unique references public.patient_profiles(id) on delete cascade,
  token_hash text not null unique,
  include_blood_group boolean not null default true,
  include_allergies boolean not null default true,
  include_medicines boolean not null default true,
  include_conditions boolean not null default false,
  include_surgeries boolean not null default false,
  include_emergency_contact boolean not null default true,
  emergency_note text check (emergency_note is null or char_length(emergency_note) <= 400),
  expires_at timestamptz,
  view_count int not null default 0 check (view_count >= 0),
  last_viewed_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_emergency_cards_owner
  on public.emergency_cards (owner_user_id, patient_profile_id);

drop trigger if exists trg_emergency_cards_owner on public.emergency_cards;
create trigger trg_emergency_cards_owner
  before insert or update on public.emergency_cards
  for each row execute function public.enforce_profile_ownership();

drop trigger if exists trg_emergency_cards_updated_at on public.emergency_cards;
create trigger trg_emergency_cards_updated_at
  before update on public.emergency_cards
  for each row execute function public.handle_updated_at();

create or replace function public.record_emergency_card_view(p_card_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.emergency_cards%rowtype;
begin
  update public.emergency_cards
  set view_count = view_count + 1,
      last_viewed_at = now()
  where id = p_card_id
    and revoked_at is null
    and (expires_at is null or expires_at > now())
  returning * into v_row;

  if not found then
    return jsonb_build_object('allowed', false);
  end if;

  return jsonb_build_object(
    'allowed', true,
    'view_count', v_row.view_count,
    'last_viewed_at', v_row.last_viewed_at
  );
end;
$$;

revoke all on function public.record_emergency_card_view(uuid) from public, anon, authenticated;
grant execute on function public.record_emergency_card_view(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 3. Secure document sharing access history
-- ---------------------------------------------------------------------------
create table if not exists public.share_access_events (
  id uuid primary key default gen_random_uuid(),
  share_link_id uuid not null references public.share_links(id) on delete cascade,
  owner_user_id uuid not null references public.accounts(user_id) on delete cascade,
  patient_profile_id uuid not null references public.patient_profiles(id) on delete cascade,
  event_type text not null check (event_type in ('viewed', 'pin_failed', 'locked', 'revoked', 'expired_attempt')),
  accessed_at timestamptz not null default now(),
  viewer_hint text check (viewer_hint is null or char_length(viewer_hint) <= 120),
  created_at timestamptz not null default now()
);

create index if not exists idx_share_access_events_share
  on public.share_access_events (share_link_id, accessed_at desc);

create index if not exists idx_share_access_events_owner
  on public.share_access_events (owner_user_id, accessed_at desc);

drop trigger if exists trg_share_access_owner on public.share_access_events;
create trigger trg_share_access_owner
  before insert or update on public.share_access_events
  for each row execute function public.enforce_profile_ownership();

-- ---------------------------------------------------------------------------
-- 4. RLS & least-privilege grants
-- ---------------------------------------------------------------------------
alter table public.emergency_cards enable row level security;
alter table public.share_access_events enable row level security;

drop policy if exists "emergency_cards_select_own" on public.emergency_cards;
create policy "emergency_cards_select_own" on public.emergency_cards
  for select to authenticated
  using (owner_user_id = auth.uid() and public.is_active_device_session());

drop policy if exists "share_access_events_select_own" on public.share_access_events;
create policy "share_access_events_select_own" on public.share_access_events
  for select to authenticated
  using (owner_user_id = auth.uid() and public.is_active_device_session());

revoke all on public.emergency_cards from anon, authenticated;
revoke all on public.share_access_events from anon, authenticated;

grant select on public.emergency_cards, public.share_access_events to authenticated;
grant all on public.emergency_cards, public.share_access_events to service_role;

commit;
