# Medinexora — Step-by-Step Deployment & External Setup Guide

Keep all real secrets **strictly inside** `.env.local` (gitignored) and your Vercel / Supabase dashboards. Never commit keys to Git.

---

## 1. Create Your Supabase Project (`ap-south-1` Mumbai)
1. Sign in to https://supabase.com and create a new project:
   - **Name:** `medinexora`
   - **Region:** **South Asia (Mumbai) — `ap-south-1`**
   - **Plan:** Free (no credit card required)
2. Once provisioned, run the 5 SQL migrations in order inside **SQL Editor** (or via Supabase CLI `supabase db push`):
   - `supabase/migrations/20261224000001_initial_schema.sql`
   - `supabase/migrations/20261224000002_rls_and_storage.sql`
   - `supabase/migrations/20261224000003_functions_and_cron.sql`
   - `supabase/migrations/20261225000001_stage1_security_and_reliability.sql` *(Stage 1 critical repairs)*
   - `supabase/migrations/20261225000002_stage1_corrections.sql` *(Stage 1 correction round: atomic locking, recovery tokens, N2–N10)*
3. Verify RLS isolation by pasting `scripts/test-rls.sql` into **SQL Editor** and running it (it rolls back automatically and prints `PASS` notices).
4. Copy from **Project Settings → API**:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY` *(server-only — NEVER prefix with `NEXT_PUBLIC_`)*
5. Go to **Authentication → URL Configuration**:
   - **Site URL:** `https://medinexora.xyz`
   - **Redirect URLs:**
     - `https://medinexora.xyz/api/auth/callback`
     - `http://localhost:3000/api/auth/callback`
6. Go to **Authentication → Providers → Email**:
   - Enable **Confirm email**
   - Enable **Secure password change**
7. Go to **Authentication → Sessions / JWT** (if available on your dashboard):
   - Set a short JWT expiry (e.g., `900`–`3600` seconds). Note: Medinexora revokes disconnected devices immediately via `device_sessions` + RLS regardless of JWT lifetime.

---

## 2. Configure Resend Custom SMTP (`medinexora.xyz`)
> Supabase's built-in sender only allows 2 emails/hour to team members. Resend Custom SMTP is **required** for real signups and password resets.

1. Sign in to https://resend.com (Free plan: 3,000 emails/month, 100/day).
2. Go to **Domains → Add Domain** → enter `medinexora.xyz`.
3. Add all DNS records Resend shows (`SPF`, `DKIM`, and recommended `DMARC`: `_dmarc` TXT `v=DMARC1; p=quarantine; rua=mailto:dmarc@medinexora.xyz`) at your domain registrar / Cloudflare DNS.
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
node -e "console.log('SESSION_SIGNING_SECRET=' + require('crypto').randomBytes(32).toString('hex'))"
node -e "console.log('TOMBSTONE_PEPPER=' + require('crypto').randomBytes(32).toString('hex'))"
node -e "console.log('CRON_DISPATCH_SECRET=' + require('crypto').randomBytes(32).toString('hex'))"
npx.cmd web-push generate-vapid-keys
```

Copy values into `.env.local` (for local dev) and **Vercel Environment Variables** (for production).

---

## 4. Deploy the Notification & Recycle-Bin Purge Edge Function
1. Install/login Supabase CLI (`npx.cmd supabase login`) and link your project.
2. Set Edge Function secrets:
   ```powershell
   npx.cmd supabase secrets set CRON_DISPATCH_SECRET=<secret> VAPID_PUBLIC_KEY=<pub> VAPID_PRIVATE_KEY=<priv> VAPID_SUBJECT=mailto:support@medinexora.xyz STORAGE_BUCKET=medical-records
   ```
3. Deploy:
   ```powershell
   npx.cmd supabase functions deploy dispatch-notifications --no-verify-jwt
   ```
4. In **Supabase SQL Editor**, store the secrets in Vault and uncomment the two `cron.schedule(...)` statements at the bottom of `20261224000003_functions_and_cron.sql`:
   ```sql
   select vault.create_secret('https://YOUR_PROJECT_REF.supabase.co/functions/v1/dispatch-notifications', 'edge_function_url');
   select vault.create_secret('<YOUR_CRON_DISPATCH_SECRET>', 'cron_dispatch_secret');
   ```
   - `medinexora_dispatch_notifications` runs every minute for medicine, appointment & opt-in lifestyle/funny alerts.
   - `medinexora_daily_recycle_purge` runs nightly at 02:00 AM IST to delete expired 30-day Recycle Bin blobs first, then DB rows.

---

## 5. Cloudflare Turnstile (Bot Protection)
1. In Cloudflare Dashboard → **Turnstile → Add Site** for `medinexora.xyz` (and `localhost` for testing).
2. Add `NEXT_PUBLIC_TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` to Vercel env vars.

---

## 6. Deploy on Vercel & Connect `medinexora.xyz`
1. Push `C:\Projects\Medinexora` to a **private GitHub repository**.
2. Import the repo into **Vercel (Hobby plan — non-commercial use)**.
3. Add all variables from `.env.example` with `NEXT_PUBLIC_APP_URL=https://medinexora.xyz`.
4. Deploy and add `medinexora.xyz` + `www.medinexora.xyz` (redirect `www` → root) in **Vercel → Settings → Domains**.
5. Point DNS records at your registrar to Vercel as instructed.

---

## 7. Automated Verification & Encrypted Backups
- **Security & domain unit tests:** `npm.cmd run test:security`
- **Type check:** `npm.cmd run typecheck`
- **Production build:** `npm.cmd run build`
- **Encrypted DB backup (AES-256-GCM):**
  ```powershell
  $env:BACKUP_DATABASE_URL="postgresql://postgres:PASSWORD@db.PROJECT_REF.supabase.co:5432/postgres"
  $env:BACKUP_ENCRYPTION_KEY="your-strong-passphrase-16-plus-chars"
  npm.cmd run backup:db
  ```
- **Encrypted file backup (AES-256-GCM + SHA-256 manifest):**
  ```powershell
  $env:BACKUP_ENCRYPTION_KEY="your-strong-passphrase-16-plus-chars"
  node scripts/backup-files.mjs
  ```
- **Verify / restore drill (AES-256-GCM):**
  ```powershell
  $env:BACKUP_ENCRYPTION_KEY="your-strong-passphrase-16-plus-chars"
  node scripts/restore-backup.mjs --file backups/medinexora-TIMESTAMP.sql.enc --dry-run
  ```
- **Free-tier operational note (₹0 budget):** Free Supabase projects pause after **7 days of low/zero activity**, which stops reminders until resumed from the Supabase dashboard. Monitor `/api/health` (which also reports scheduled job health). Upgrading to a paid tier is purely **optional** and only relevant later if you decide to move beyond the ₹0 free-tier test group (~18 full 50 MB accounts).
