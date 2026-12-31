# Free Encrypted Off-Machine Backup Scheduling (₹0)

MediNexora reuses its existing AES-256-GCM backup scripts (`scripts/backup-db.mjs`, `scripts/backup-files.mjs`, and `scripts/restore-backup.mjs` dry-run verification).

> **CRITICAL:** `Muppalla-Niharika/MediNexora` is a **PUBLIC** repository. **Never** add a backup upload workflow to `.github/workflows/` inside this public repo — GitHub Actions artifacts on public repositories are downloadable by anyone with a GitHub account.

## Option 1 — Separate Private GitHub Repository (Recommended, ₹0, Fully Off-Machine)
1. Create a **PRIVATE** repository (e.g., `medinexora-ops-private`).
2. Copy [private-repo-backup.yml](./private-repo-backup.yml) into `.github/workflows/backup.yml` inside that **private** repo.
   - The workflow refuses to run if `repos/<owner>/<repo>` is not private.
   - Runs nightly at `21:00 UTC` (`02:30 IST`, 30 min after `medinexora_daily_recycle_purge`).
   - Runs `backup:db`, `backup:files`, and dry-run SHA-256 verification before uploading.
   - Retains encrypted artifacts for **14 days** (private repo only).
3. Add repository **Secrets** (never commit values):
   - `BACKUP_DATABASE_URL` (Session pooler URI for Windows/IPv4 or direct URI)
   - `BACKUP_ENCRYPTION_KEY` (32+ random chars; keep an offline copy in a password manager — without it backups cannot be decrypted)
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `BACKUP_DB_CA_CERT` (text of the CA certificate from Supabase → Database → SSL Configuration)
4. Add the repository **Variable** `MEDINEXORA_COMMIT`: the full commit SHA whose backup scripts you reviewed. Update it on purpose when the scripts or the database tables change; the workflow refuses a branch name.

## Option 2 — Local Windows Task Scheduler + Encrypted Off-Machine Sync Folder (₹0)
Use [run-scheduled-backup.ps1](../../scripts/run-scheduled-backup.ps1):
- Wraps `backup:db`, `backup:files`, and dry-run `restore-backup.mjs` verification.
- Copies **only `.enc` encrypted files** to `$env:BACKUP_OFFSITE_DIR` (e.g., a dedicated folder outside `C:\Projects\Medinexora` synced by Google Drive/OneDrive).
- Prunes encrypted snapshots older than `-RetentionDays` (default: `14`).
- Logs non-PHI status lines to `backups/backup-status.log` (gitignored).
- Note: Free-tier Supabase pauses after 7 days of inactivity, and local scheduling requires your PC to be powered on.

## Verification & Restore Drills
- Run a quarterly full restore drill against a disposable **local** PostgreSQL 17 instance (`npm run test:backup-rt` verifies the tooling continuously; practice restoring your real encrypted snapshot into a temporary local database with `restore-backup.mjs --restore-db --apply` and deleting it afterward).
- Never store `BACKUP_ENCRYPTION_KEY` in the same folder or cloud drive as the `.enc` backup files.
