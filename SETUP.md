# Medinexora — Step-by-Step Deployment & External Setup Guide

Keep all real secrets **strictly inside** `.env.local` (gitignored) and your Vercel / Supabase dashboards. Never commit keys to Git.

---

## 1. Create Your Supabase Project (`ap-south-1` Mumbai) & Apply Tracked Migrations

> **IMPORTANT:** Do **NOT** paste migration files manually into the Supabase SQL Editor. Pasting SQL bypasses `supabase_migrations.schema_migrations` and makes history tracking unreliable. Always use the **Supabase CLI** so every applied migration is recorded and verified.

1. Sign in to https://supabase.com and create a new project:
   - **Name:** `medinexora`
   - **Region:** **South Asia (Mumbai) — `ap-south-1`**
   - **Plan:** Free (no credit card required)
2. **Pre-flight check (mandatory for any pre-existing database with no migration history):**
   Run this read-only check before pushing any migration to an existing database:
   ```sql
   -- 1. Check recorded migrations
   select version, name from supabase_migrations.schema_migrations order by version;

   -- 2. Check existing tables & policies
   select tablename, policyname, cmd, roles
   from pg_policies
   where schemaname in ('public', 'storage')
   order by tablename, policyname;

   -- 3. Check for any active medicines due immediately or legacy invalid storage keys
   select count(*) as active_due_now from public.medicines where status = 'active' and next_run_at <= now();
   select id, storage_key from public.medical_files
   where not public.is_valid_storage_key(owner_user_id, patient_profile_id, storage_key);
   ```
   If an older database already has tables without entries in `supabase_migrations.schema_migrations`, reconcile the history carefully before pushing anything.
3. **Apply tracked migrations using Supabase CLI (list → dry run → push):**
   ```powershell
   npx.cmd supabase login
   npx.cmd supabase link --project-ref YOUR_PROJECT_REF
   npx.cmd supabase migration list
   npx.cmd supabase db push --dry-run
   npx.cmd supabase db push
   ```
   The 11 tracked forward-only migrations applied in order are:
   - `20261224000001_initial_schema.sql`
   - `20261224000002_rls_and_storage.sql`
   - `20261224000003_functions_and_cron.sql`
   - `20261225000001_stage1_security_and_reliability.sql`
   - `20261225000002_stage1_corrections.sql`
   - `20261225000003_stage1_final_corrections.sql`
   - `20261225000004_stage1_last_fixes.sql`
   - `20261227000001_phase1_core_features.sql`
   - `20261227000002_phase2_features.sql`
   - `20261227000003_multilingual_preference.sql`
   - `20261228000001_harden_search_path.sql`

   > Never edit migrations 001–007 after they are frozen. All future schema changes require a new forward-only timestamped migration file (`npx.cmd supabase migration new <name>`).
4. **Read-only post-push verification query:**
   Confirm that **zero** `INSERT`, `UPDATE`, `DELETE`, or `ALL` policies exist for `anon`/`authenticated` on `public` tables or `storage.objects`:
   ```sql
   select schemaname, tablename, policyname, cmd, roles
   from pg_policies
   where schemaname in ('public', 'storage')
     and cmd <> 'SELECT'
     and (roles && array['anon','authenticated','public']::name[]);
   -- Expected: 0 rows
   ```
   Also confirm `recalculate_account_storage` is not executable by `anon` or `authenticated`:
   ```sql
   select has_function_privilege('authenticated', 'public.recalculate_account_storage(uuid)', 'EXECUTE');
   -- Expected: false
   ```
5. Copy from **Project Settings → API**:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY` *(server-only — NEVER prefix with `NEXT_PUBLIC_`)*
6. Go to **Authentication → URL Configuration**:
   - **Site URL:** `https://medinexora.xyz`
   - **Redirect URLs:**
     - `https://medinexora.xyz/api/auth/callback`
     - `http://localhost:3000/api/auth/callback`
7. Go to **Authentication → Providers → Email**:
   - Enable **Confirm email**
   - Enable **Secure password change**
8. Go to **Authentication → Sessions / JWT** (if available on your dashboard):
   - Set a short JWT expiry (e.g., `900`–`3600` seconds). Note: Medinexora revokes disconnected devices immediately via `device_sessions` + RLS regardless of JWT lifetime.

---

## 2. Configure Resend Custom SMTP (`medinexora.xyz`)
> Supabase's built-in sender only allows 2 emails/hour to team members. Resend Custom SMTP is **required** for real signups and password resets.

1. Sign in to https://resend.com (Free plan: 3,000 emails/month, 100/day).
2. Go to **Domains → Add Domain** → enter `medinexora.xyz`.
3. Add all DNS records Resend shows (`SPF`, `DKIM`, and recommended `DMARC`: `_dmarc` TXT `v=DMARC1; p=quarantine; rua=mailto:dmarc@medinexora.xyz`) at your domain registrar's DNS panel.
4. Once verified, create an **API key** in Resend.
5. In **Supabase → Project Settings → Authentication → SMTP Settings**:
   - Enable **Custom SMTP**
   - Sender email: `noreply@medinexora.xyz`, Sender name: `Medinexora`
   - Host: `smtp.resend.com`, Port: `465`, User: `resend`, Password: `<your Resend API key>`
6. Go to **Authentication → Rate Limits** and keep email rate safely under Resend's 100/day free cap while testing/growing.

---

## 3. Generate Secrets & VAPID Web Push Keys
Run locally in PowerShell (do NOT commit outputs):
```powershell
node -e "console.log('TOMBSTONE_PEPPER=' + require('crypto').randomBytes(32).toString('hex'))"
node -e "console.log('CRON_DISPATCH_SECRET=' + require('crypto').randomBytes(32).toString('hex'))"
npx.cmd web-push generate-vapid-keys
```

Copy values into `.env.local` (for local dev) and **Vercel Environment Variables** (for production). Note: in **Supabase Edge Function Secrets**, map `NEXT_PUBLIC_VAPID_PUBLIC_KEY` to `VAPID_PUBLIC_KEY`.

---

## 4. Deploy the Notification & Storage-Purge Edge Function + Vault Cron Jobs
1. Set Edge Function secrets:
   ```powershell
   npx.cmd supabase secrets set CRON_DISPATCH_SECRET=<secret> VAPID_PUBLIC_KEY=<pub> VAPID_PRIVATE_KEY=<priv> VAPID_SUBJECT=mailto:support@medinexora.xyz STORAGE_BUCKET=medical-records
   ```
2. Deploy:
   ```powershell
   npx.cmd supabase functions deploy dispatch-notifications --no-verify-jwt
   ```
3. **Vault secrets can be added either BEFORE or AFTER migrations:**
   - Add them in the database Vault (note: `edge_function_url` is already stored on `ljoslbulmcrpjrdzvwoz`; only `cron_dispatch_secret` remains):
     ```sql
     -- Already configured on ljoslbulmcrpjrdzvwoz (skip if present):
     -- select vault.create_secret('https://YOUR_PROJECT_REF.supabase.co/functions/v1/dispatch-notifications', 'edge_function_url');
     select vault.create_secret('<YOUR_CRON_DISPATCH_SECRET>', 'cron_dispatch_secret');
     ```
   - If you added Vault secrets **after** running migrations, explicitly schedule the two jobs safely (idempotent — unschedules existing copies first):
     ```sql
     select cron.unschedule(jobname)
     from cron.job
     where jobname in ('medinexora_dispatch_notifications', 'medinexora_daily_recycle_purge');

     select cron.schedule(
       'medinexora_dispatch_notifications',
       '* * * * *',
       $$select net.http_post(
         url := (select decrypted_secret from vault.decrypted_secrets where name = 'edge_function_url'),
         headers := jsonb_build_object(
           'Content-Type', 'application/json',
           'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_dispatch_secret')
         ),
         body := '{"mode":"dispatch"}'::jsonb
       );$$
     );

     select cron.schedule(
       'medinexora_daily_recycle_purge',
       '30 20 * * *',
       $$select net.http_post(
         url := (select decrypted_secret from vault.decrypted_secrets where name = 'edge_function_url'),
         headers := jsonb_build_object(
           'Content-Type', 'application/json',
           'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_dispatch_secret')
         ),
         body := '{"mode":"purge"}'::jsonb
       );$$
     );
     ```
   - Verify scheduled jobs exist:
     ```sql
     select jobname, schedule, active from cron.job order by jobname;
     ```
   - Check `/api/health` — it returns HTTP `200` (`ok`) only when all scheduled jobs have recently succeeded, and HTTP `503` (`degraded`) when missing, stale, `partial_failure`, or `failed`.
   - **Safe retry procedure for permanently failed storage deletions (L6):**
     Failed queue rows remain in `public.storage_deletion_queue` until removed safely and keep `/api/health` degraded. After resolving the storage issue:
     ```sql
     select id, bucket, storage_key, attempts, last_error
     from public.storage_deletion_queue
     where status = 'failed'
     order by created_at asc;

     -- Re-queue failed items safely (never deletes queue records blindly):
     select public.requeue_failed_storage_deletions(30);
     ```
     The next `daily_recycle_purge` run drains up to 10 batches of 50 items per run within a 25-second budget and reports `remainingQueueItems` and `permanentlyFailedItems`.

---

## 5. Cloudflare Turnstile (Bot Protection)
- Approved external stack: **Supabase** (PostgreSQL, Auth, Storage 1 GB free allowance, Edge Functions), **Vercel** (Hosting), **Resend** (Custom SMTP), **Cloudflare Turnstile** (Bot protection), and **Web Push** (VAPID).
- **Cloudflare R2 is permanently excluded.** Supabase Storage is the only medical document storage provider.
1. In Cloudflare Dashboard → **Turnstile → Add Site** with domains: `localhost`, `medinexora.vercel.app`, and `medinexora.xyz`.
2. Add `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (public) and `TURNSTILE_SECRET_KEY` (Sensitive, server-only) to Vercel Environment Variables (Preview & Production) and local `.env.local`. Production auth fails closed if `TURNSTILE_SECRET_KEY` is missing.

---

## 6. Deploy on Vercel & Connect `medinexora.xyz`
1. Push `C:\Projects\Medinexora` to GitHub (`https://github.com/Muppalla-Niharika/MediNexora`, branch `feat/frontend-foundation`).
2. Import or reuse the project in **Vercel (Hobby plan — non-commercial use)**.
3. Add all variables from `.env.example` (initially using `NEXT_PUBLIC_APP_URL=https://medinexora.vercel.app`, then `https://medinexora.xyz` after domain cutover). Keep server-only keys (`SUPABASE_SERVICE_ROLE_KEY`, `TOMBSTONE_PEPPER`, `TURNSTILE_SECRET_KEY`, `VAPID_PRIVATE_KEY`, `RESEND_API_KEY`) strictly unprefixed and marked **Sensitive**.
4. Verify a preview deployment and confirm `/api/health` returns HTTP `200` before promoting to production.
5. Before modifying DNS for `medinexora.xyz`, inspect existing `A`, `AAAA`, `MX`, and `TXT` records at your registrar and confirm it is safe to replace the existing `A` record (`54.67.87.110`). Point records to Vercel and add Resend `SPF`/`DKIM`/`DMARC` records without deleting unrelated entries.

---

## 7. Automated Verification & Encrypted Backups
- **Full Stage 1 verification:** `npm.cmd run verify:stage1`
- **Encrypted DB backup (public + auth login/MFA records, AES-256-GCM):**
  ```powershell
  $env:BACKUP_DATABASE_URL="postgresql://postgres:PASSWORD@db.PROJECT_REF.supabase.co:5432/postgres"
  $env:BACKUP_ENCRYPTION_KEY="your-strong-passphrase-16-plus-chars"
  npm.cmd run backup:db
  ```
- **Encrypted file backup (all pages, fails on any missing file, AES-256-GCM + SHA-256 manifest):**
  ```powershell
  $env:BACKUP_ENCRYPTION_KEY="your-strong-passphrase-16-plus-chars"
  npm.cmd run backup:files
  ```
- **Restore drill (default dry-run, schema from tracked migrations + data-only load):**
  ```powershell
  $env:BACKUP_ENCRYPTION_KEY="your-strong-passphrase-16-plus-chars"
  node scripts/restore-backup.mjs --manifest backups/backup-manifest.json
  ```
  Restoring into a non-empty target is refused. Restoring into any non-local host requires explicitly typing the target host name after reviewing the warning.
- **Safe retry procedure for failed storage deletions (L6):**
  Permanently failed rows remain visible in `public.storage_deletion_queue` with `status = 'failed'` (causing `/api/health` to stay degraded until resolved). After fixing the underlying storage issue, re-queue them safely using the `service_role`-only RPC:
  ```sql
  select public.requeue_failed_storage_deletions(30);
  ```
  Then trigger the purge job (or wait for the nightly run) and confirm `status = 'succeeded'` and zero remaining `failed` items.
- **Free-tier operational note (₹0 budget):** Free Supabase projects pause after **7 days of low/zero activity**, which stops reminders until resumed from the Supabase dashboard. Monitor `/api/health`. Upgrading to a paid tier is purely **optional**.
