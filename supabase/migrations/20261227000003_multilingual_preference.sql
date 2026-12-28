-- Forward-only migration 010: Multilingual user preference
-- Does NOT modify frozen migrations 001-007 or completed migrations 008-009.
-- Safe to run multiple times (idempotent).

begin;

alter table public.accounts
  add column if not exists preferred_language text not null default 'en-IN';

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'accounts_preferred_language_check'
  ) then
    alter table public.accounts
      add constraint accounts_preferred_language_check
      check (
        preferred_language in (
          'en-IN', 'en-US', 'en-GB', 'en-AU', 'en-CA',
          'as', 'bn', 'brx', 'doi', 'gu', 'hi', 'kn', 'ks', 'kok', 'mai',
          'ml', 'mni', 'mr', 'ne', 'or', 'pa', 'sat', 'sd', 'ta', 'te', 'ur', 'bho'
        )
      );
  end if;
end $$;

commit;
