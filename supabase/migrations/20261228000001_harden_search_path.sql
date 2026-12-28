-- =============================================================================
-- MediNexora — Migration 011: Pin search_path on Trigger & Helper Functions
-- Forward-only, idempotent. Resolves Supabase Advisor 0011
-- (function_search_path_mutable) without modifying frozen migrations 001-010.
-- =============================================================================

alter function public.is_valid_storage_key(uuid, uuid, text) set search_path = public;
alter function public.enforce_dose_log_medicine_ownership() set search_path = public;
alter function public.enforce_optional_folder_ownership() set search_path = public;
alter function public.handle_updated_at() set search_path = public;
alter function public.enforce_profile_ownership() set search_path = public;
alter function public.enforce_folder_hierarchy() set search_path = public;
alter function public.enforce_file_folder_ownership() set search_path = public;
