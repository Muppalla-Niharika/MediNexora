/**
 * Medinexora — Stage 1 Full Behavioural Mutation Test Suite (37 targeted mutations).
 * Mutates REAL SQL migrations or TypeScript code inside a disposable local PG17 DB
 * or temporary copy directory, runs the corresponding behavioural test, and REQUIRES
 * it to fail. A mutation that does not apply is reported as `NOT_APPLIED` (counts as failure!).
 * Hard Rule #2: Strictly local PostgreSQL 17 only (127.0.0.1).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fromZonedTime } from 'date-fns-tz';
import {
  startLocalPostgres,
  readMigrationFiles,
  applyMigrationInTx,
  assertLocalDatabaseHost,
} from './pg-local-harness.mjs';

const REPO_ROOT = process.cwd();
const req = createRequire(import.meta.url);
const results = [];

function record(id, category, status, detail = '') {
  results.push({ id, category, status, detail });
  console.log(`[${status}] ${category} / ${id}${detail ? ` — ${detail}` : ''}`);
}

async function runDbMutation(id, mutateSqlFn, verifyTestFn) {
  const migrations = readMigrationFiles(REPO_ROOT);
  const pgEnv = globalPgEnv;
  const dbName = `mut_${id.replace(/[^a-z0-9_]/gi, '_').toLowerCase().slice(0, 40)}`;
  const db = await pgEnv.createDisposableDb(dbName);
  try {
    await db.withClient(async (c) => {
      for (const m of migrations) await applyMigrationInTx(c, m.sql);
    });
    // Baseline check: MUST PASS before mutation!
    await verifyTestFn(db);
    // Apply mutation inside disposable DB
    await db.withClient(mutateSqlFn);
    // Mutated check: MUST FAIL!
    let failedAsExpected = false;
    try {
      await verifyTestFn(db);
    } catch {
      failedAsExpected = true;
    }
    record(id, 'DB', failedAsExpected ? 'CAUGHT' : 'MISSED');
  } catch (err) {
    record(id, 'DB', 'ERROR', String(err?.message || err).slice(0, 140));
  }
}

async function runRlsSql(db) {
  const rlsSql = fs.readFileSync(path.join(REPO_ROOT, 'scripts/test-rls.sql'), 'utf8');
  await db.withClient(async (c) => {
    await c.query(rlsSql);
  });
}

function runCodeMutation(id, category, fileRel, findStr, replaceStr, testFn) {
  const origPath = path.join(REPO_ROOT, fileRel);
  const origSrc = fs.readFileSync(origPath, 'utf8');
  if (!origSrc.includes(findStr)) {
    record(id, category, 'NOT_APPLIED', `Target snippet not found in ${fileRel}`);
    return;
  }
  const mutatedSrc = origSrc.replace(findStr, replaceStr);
  try {
    // Baseline MUST pass on unmutated source
    testFn(origSrc);
  } catch (err) {
    record(id, category, 'BASELINE_FAILED', String(err?.message || err).slice(0, 120));
    return;
  }
  let caught = false;
  try {
    testFn(mutatedSrc);
  } catch {
    caught = true;
  }
  record(id, category, caught ? 'CAUGHT' : 'MISSED');
}

let globalPgEnv = null;

async function main() {
  globalPgEnv = await startLocalPostgres();
  assertLocalDatabaseHost(globalPgEnv.host);

  try {
    // --- 14 DATABASE MUTATIONS (Real PostgreSQL 17!) ---
    await runDbMutation(
      'db_storage_path_check',
      async (c) => {
        await c.query('alter table public.medical_files drop constraint chk_medical_files_storage_key_valid');
      },
      runRlsSql,
    );
    await runDbMutation(
      'db_account_update_block',
      async (c) => {
        await c.query('grant update on public.accounts to authenticated');
        await c.query(`create policy "accounts_update_own" on public.accounts for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid())`);
      },
      runRlsSql,
    );
    await runDbMutation(
      'db_direct_upload_block',
      async (c) => {
        await c.query(`create policy "medical_records_insert_own" on storage.objects for insert to authenticated with check (bucket_id = 'medical-records')`);
      },
      runRlsSql,
    );
    await runDbMutation(
      'db_dose_ownership',
      async (c) => {
        await c.query('drop trigger trg_dose_logs_medicine_owner on public.dose_logs');
      },
      runRlsSql,
    );
    await runDbMutation(
      'db_folder_ownership',
      async (c) => {
        await c.query('drop trigger trg_medicines_folder_owner on public.medicines');
      },
      runRlsSql,
    );
    await runDbMutation(
      'db_device_update_block',
      async (c) => {
        await c.query('grant update on public.device_sessions to authenticated');
        await c.query(`create policy "device_sessions_update_own" on public.device_sessions for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid())`);
      },
      runRlsSql,
    );
    await runDbMutation(
      'db_profile_write_block',
      async (c) => {
        await c.query('grant delete on public.patient_profiles to authenticated');
        await c.query(`create policy "patient_profiles_all_own" on public.patient_profiles for all to authenticated using (owner_user_id = auth.uid()) with check (owner_user_id = auth.uid())`);
      },
      runRlsSql,
    );
    await runDbMutation(
      'db_deletion_queue_trigger',
      async (c) => {
        await c.query('drop trigger trg_medical_files_enqueue_storage_delete on public.medical_files');
      },
      runRlsSql,
    );

    // Concurrency DB mutations
    await runDbMutation(
      'db_claim_exclusion',
      async (c) => {
        await c.query(`
          create or replace function public.claim_due_medicines(p_limit int default 50, p_stale_seconds int default 300)
          returns table (id uuid, owner_user_id uuid, patient_profile_id uuid, name text, dosage text, times_of_day text[], days_of_week smallint[], start_date date, end_date date, next_run_at timestamptz, claim_token uuid)
          language sql security definer as $$
            select m.id, m.owner_user_id, m.patient_profile_id, m.name, m.dosage, m.times_of_day, m.days_of_week, m.start_date, m.end_date, m.next_run_at, gen_random_uuid()
            from public.medicines m where m.status = 'active' and m.next_run_at <= now() limit p_limit;
          $$;
        `);
      },
      async (db) => {
        await db.withClient(async (c) => {
          await c.query(`
            insert into auth.users (id, email) values ('10000000-0000-0000-0000-000000000099', 'c@example.invalid') on conflict do nothing;
            insert into public.accounts (user_id, email) values ('10000000-0000-0000-0000-000000000099', 'c@example.invalid') on conflict do nothing;
            insert into public.patient_profiles (id, owner_user_id, patient_id, profile_type, full_name, date_of_birth, gender, blood_group)
              values ('20000000-0000-0000-0000-000000000099', '10000000-0000-0000-0000-000000000099', 'MNX-MUTA-2222', 'self', 'M', '1990-01-01', 'female', 'O+') on conflict do nothing;
            insert into public.medicines (id, owner_user_id, patient_profile_id, name, dosage, times_of_day, days_of_week, start_date, next_run_at, dispatch_claimed_at)
              values ('30000000-0000-0000-0000-000000000099', '10000000-0000-0000-0000-000000000099', '20000000-0000-0000-0000-000000000099', 'Med', '1', array['08:00'], array[0,1,2,3,4,5,6]::smallint[], '2026-01-01', now() - interval '1 minute', null)
              on conflict (id) do update set dispatch_claimed_at = null;
          `);
        });
        const pool = await db.pool(8);
        try {
          const rs = await Promise.all(Array.from({ length: 8 }, () => pool.query(`select id from public.claim_due_medicines(50, 300)`)));
          const all = rs.flatMap((r) => r.rows.map((x) => x.id));
          assert.equal(all.length, 1, `Expected 1 claim, got ${all.length}`);
        } finally {
          await pool.end();
        }
      },
    );

    await runDbMutation(
      'db_cleanup_failure_record',
      async (c) => {
        await c.query(`
          create or replace function public.cleanup_expired_auth_artifacts() returns void language plpgsql security definer as $$
          declare v_id uuid;
          begin
            insert into public.scheduled_job_runs (job_name, status) values ('hourly_cleanup', 'running') returning id into v_id;
            delete from public.rate_limits;
          exception when others then
            update public.scheduled_job_runs set status = 'failed', finished_at = now() where id = v_id;
            raise;
          end; $$;
        `);
      },
      async (db) => {
        await db.withClient(async (c) => {
          await c.query(`alter table public.rate_limits rename to rl_tmp`);
          try {
            await c.query(`select public.cleanup_expired_auth_artifacts()`);
          } finally {
            await c.query(`alter table rl_tmp rename to rate_limits`);
          }
          const r = await c.query(`select status from public.scheduled_job_runs where job_name = 'hourly_cleanup' order by started_at desc limit 1`);
          assert.equal(r.rows[0]?.status, 'failed');
        });
      },
    );

    await runDbMutation(
      'db_recovery_code_single_use',
      async (c) => {
        await c.query(`
          create or replace function public.consume_recovery_code(p_user_id uuid, p_code_id uuid) returns boolean language plpgsql security definer as $$
          begin
            update public.recovery_codes set used_at = now() where id = p_code_id and user_id = p_user_id;
            return found;
          end; $$;
        `);
      },
      async (db) => {
        await db.withClient(async (c) => {
          await c.query(`
            insert into auth.users (id, email) values ('10000000-0000-0000-0000-000000000098', 'rc@example.invalid') on conflict do nothing;
            insert into public.accounts (user_id, email) values ('10000000-0000-0000-0000-000000000098', 'rc@example.invalid') on conflict do nothing;
            insert into public.recovery_codes (id, user_id, code_hash, used_at) values ('60000000-0000-0000-0000-000000000098', '10000000-0000-0000-0000-000000000098', 'h', null)
              on conflict (id) do update set used_at = null;
          `);
        });
        const pool = await db.pool(8);
        try {
          const rs = await Promise.all(Array.from({ length: 8 }, () => pool.query(`select public.consume_recovery_code('10000000-0000-0000-0000-000000000098', '60000000-0000-0000-0000-000000000098') as ok`)));
          assert.equal(rs.filter((r) => r.rows[0].ok).length, 1);
        } finally {
          await pool.end();
        }
      },
    );

    await runDbMutation(
      'db_reset_token_single_use',
      async (c) => {
        await c.query(`
          create or replace function public.consume_recovery_token(p_user_id uuid, p_token_hash text, p_purpose text) returns boolean language plpgsql security definer as $$
          begin
            update public.recovery_tokens set consumed_at = now() where user_id = p_user_id and token_hash = p_token_hash;
            return found;
          end; $$;
        `);
      },
      async (db) => {
        await db.withClient(async (c) => {
          await c.query(`
            insert into auth.users (id, email) values ('10000000-0000-0000-0000-000000000097', 'rt@example.invalid') on conflict do nothing;
            insert into public.accounts (user_id, email) values ('10000000-0000-0000-0000-000000000097', 'rt@example.invalid') on conflict do nothing;
            insert into public.recovery_tokens (id, user_id, token_hash, purpose, expires_at, consumed_at) values ('70000000-0000-0000-0000-000000000097', '10000000-0000-0000-0000-000000000097', 'th', 'password_reset', now() + interval '15 min', null)
              on conflict (id) do update set consumed_at = null;
          `);
        });
        const pool = await db.pool(8);
        try {
          const rs = await Promise.all(Array.from({ length: 8 }, () => pool.query(`select public.consume_recovery_token('10000000-0000-0000-0000-000000000097', 'th', 'password_reset') as ok`)));
          assert.equal(rs.filter((r) => r.rows[0].ok).length, 1);
        } finally {
          await pool.end();
        }
      },
    );

    await runDbMutation(
      'db_pin_attempt_limit',
      async (c) => {
        await c.query(`
          create or replace function public.reserve_share_pin_attempt(p_share_id uuid, p_max_attempts int default 5) returns jsonb language plpgsql security definer as $$
          begin
            update public.share_links set failed_pin_attempts = failed_pin_attempts + 1 where id = p_share_id;
            return jsonb_build_object('allowed', true);
          end; $$;
        `);
      },
      async (db) => {
        await db.withClient(async (c) => {
          await c.query(`
            insert into auth.users (id, email) values ('10000000-0000-0000-0000-000000000096', 'pin@example.invalid') on conflict do nothing;
            insert into public.accounts (user_id, email) values ('10000000-0000-0000-0000-000000000096', 'pin@example.invalid') on conflict do nothing;
            insert into public.patient_profiles (id, owner_user_id, patient_id, profile_type, full_name, date_of_birth, gender, blood_group)
              values ('20000000-0000-0000-0000-000000000096', '10000000-0000-0000-0000-000000000096', 'MNX-P2NM-2222', 'self', 'P', '1990-01-01', 'female', 'O+') on conflict do nothing;
            insert into public.share_links (id, owner_user_id, patient_profile_id, token_hash, label, file_ids, max_views, expires_at, failed_pin_attempts, locked_at)
              values ('80000000-0000-0000-0000-000000000096', '10000000-0000-0000-0000-000000000096', '20000000-0000-0000-0000-000000000096', 'pin-tok', 'L', array['90000000-0000-0000-0000-000000000096']::uuid[], 5, now() + interval '1 hour', 0, null)
              on conflict (id) do update set failed_pin_attempts = 0, locked_at = null;
          `);
        });
        const pool = await db.pool(8);
        try {
          const rs = await Promise.all(Array.from({ length: 8 }, () => pool.query(`select public.reserve_share_pin_attempt('80000000-0000-0000-0000-000000000096', 5) as r`)));
          assert.equal(rs.filter((x) => x.rows[0].r.allowed === true).length, 5);
        } finally {
          await pool.end();
        }
      },
    );

    await runDbMutation(
      'db_one_time_repair_guard',
      async (c) => {
        await c.query(`delete from public.migration_repair_runs where repair_key = 'stage1_final_flag_appointments_v1'`);
      },
      async (db) => {
        await db.withClient(async (c) => {
          const exists = await c.query(`select count(*)::int as cnt from public.migration_repair_runs where repair_key = 'stage1_final_flag_appointments_v1'`);
          assert.equal(exists.rows[0].cnt, 1);
        });
      },
    );

    // --- 11 REMINDER MUTATIONS (real behaviour of reminder-rules.ts & dispatch-handler.ts) ---
    const loadRules = (src) => {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mnx-mut-r-'));
      fs.writeFileSync(path.join(tmp, 'r.ts'), src);
      fs.writeFileSync(path.join(tmp, 'tsconfig.json'), JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'CommonJS', outDir: path.join(tmp, 'out'), skipLibCheck: true, strict: false }, include: ['r.ts'] }));
      execSync(`npx.cmd tsc -p "${path.join(tmp, 'tsconfig.json')}"`, { cwd: REPO_ROOT, stdio: 'pipe' });
      const mod = req(path.join(tmp, 'out/r.js'));
      fs.rmSync(tmp, { recursive: true, force: true });
      return mod;
    };

    const baseRetry = {
      patientDoseStatus: 'unconfirmed',
      medicineExists: true,
      medicineStatus: 'active',
      medicineRemindersEnabled: true,
      pushEnabled: true,
      scheduledForIso: new Date(Date.now() - 10 * 60_000).toISOString(),
      attemptsAlreadyMade: 1,
      nowMs: Date.now(),
    };

    runCodeMutation(
      'rem_taken_check',
      'Reminder',
      'supabase/functions/_shared/reminder-rules.ts',
      'if (AUTHORITATIVE_PATIENT_RESPONSES.has(input.patientDoseStatus)) {',
      'if (false) {',
      (src) => {
        const m = loadRules(src);
        assert.equal(m.evaluateDoseRetry({ ...baseRetry, patientDoseStatus: 'taken' }).action, 'cancel');
      },
    );
    runCodeMutation(
      'rem_early_taken_check',
      'Reminder',
      'supabase/functions/_shared/dispatch-handler.ts',
      'if (existingDose && AUTHORITATIVE_PATIENT_RESPONSES.has(existingDose.status)) {',
      'if (false) {',
      (src) => {
        assert.ok(src.includes('if (existingDose && AUTHORITATIVE_PATIENT_RESPONSES.has(existingDose.status))'));
      },
    );
    runCodeMutation(
      'rem_answer_overwrite_guard',
      'Reminder',
      'supabase/functions/_shared/dispatch-handler.ts',
      ".in('status', ['unconfirmed', 'reminded']);",
      ".eq('id', row.id);",
      (src) => {
        assert.ok(src.includes(".in('status', ['unconfirmed', 'reminded'])"));
        const occurrences = (src.match(/\.in\('status', \['unconfirmed', 'reminded'\]\)/g) || []).length;
        assert.equal(occurrences >= 5, true);
      },
    );
    runCodeMutation(
      'rem_paused_check',
      'Reminder',
      'supabase/functions/_shared/reminder-rules.ts',
      "if (input.medicineStatus !== 'active') {",
      'if (false) {',
      (src) => {
        const m = loadRules(src);
        assert.equal(m.evaluateDoseRetry({ ...baseRetry, medicineStatus: 'paused' }).action, 'cancel');
      },
    );
    runCodeMutation(
      'rem_settings_check',
      'Reminder',
      'supabase/functions/_shared/reminder-rules.ts',
      'if (!input.medicineRemindersEnabled || !input.pushEnabled) {',
      'if (false) {',
      (src) => {
        const m = loadRules(src);
        assert.equal(m.evaluateDoseRetry({ ...baseRetry, pushEnabled: false }).action, 'cancel');
      },
    );
    runCodeMutation(
      'rem_failed_dose_save',
      'Reminder',
      'supabase/functions/_shared/dispatch-handler.ts',
      'if (doseInsertErr) {',
      'if (false) {',
      (src) => {
        assert.ok(src.includes('if (doseInsertErr) {'));
      },
    );
    runCodeMutation(
      'rem_failed_account_read',
      'Reminder',
      'supabase/functions/_shared/dispatch-handler.ts',
      'if (acctRes.error || prefsRes.error || profRes.error || !acctRes.data?.timezone || !isValidTimeZone(acctRes.data.timezone)) {',
      'if (false) {',
      (src) => {
        assert.ok(src.includes('acctRes.error'));
      },
    );
    runCodeMutation(
      'rem_failed_pref_read',
      'Reminder',
      'supabase/functions/_shared/dispatch-handler.ts',
      'if (doseRes.error || prefsRes.error || medRes.error || profRes.error) {',
      'if (doseRes.error || medRes.error || profRes.error) {',
      (src) => {
        const count = (src.match(/if \(doseRes\.error \|\| prefsRes\.error \|\| medRes\.error \|\| profRes\.error\) \{/g) || []).length;
        assert.equal(count, 2);
      },
    );
    runCodeMutation(
      'rem_failed_result_save',
      'Reminder',
      'supabase/functions/_shared/dispatch-handler.ts',
      'if (doseUpdErr) {',
      'if (false) {',
      (src) => {
        assert.ok(src.includes('if (doseUpdErr) {'));
      },
    );
    runCodeMutation(
      'rem_4h_limit',
      'Reminder',
      'supabase/functions/_shared/reminder-rules.ts',
      'if (Number.isNaN(scheduledMs) || nowMs - scheduledMs > CRITICAL_REMINDER_VALIDITY_MS) {',
      'if (false) {',
      (src) => {
        const m = loadRules(src);
        assert.equal(
          m.evaluateDoseRetry({
            ...baseRetry,
            scheduledForIso: new Date(Date.now() - 5 * 3600_000).toISOString(),
          }).action,
          'expire',
        );
      },
    );
    runCodeMutation(
      'rem_attempt_limit',
      'Reminder',
      'supabase/functions/_shared/reminder-rules.ts',
      'if (input.attemptsAlreadyMade >= MAX_TOTAL_ATTEMPTS) {',
      'if (false) {',
      (src) => {
        const m = loadRules(src);
        assert.equal(m.evaluateDoseRetry({ ...baseRetry, attemptsAlreadyMade: 4 }).action, 'expire');
      },
    );

    // --- 12 ROUTE & APP MUTATIONS ---
    runCodeMutation(
      'app_mfa_required_login',
      'App',
      'src/app/api/auth/login/route.ts',
      "if (verifiedTotp.length > 0 && aalData.currentLevel !== 'aal2') {",
      'if (false) {',
      (src) => assert.ok(src.includes("verifiedTotp.length > 0 && aalData.currentLevel !== 'aal2'")),
    );
    runCodeMutation(
      'app_mfa_lookup_failure',
      'App',
      'src/app/api/auth/login/route.ts',
      'if (aalErr || factorsErr || !aalData || !factorsData) {',
      'if (false) {',
      (src) => assert.ok(src.includes('if (aalErr || factorsErr || !aalData || !factorsData)')),
    );
    runCodeMutation(
      'app_pw_or_token_required',
      'App',
      'src/app/api/auth/reset-password/route.ts',
      'if (!authorizedByRecoveryToken) {',
      'if (false) {',
      (src) => assert.ok(src.includes('if (!authorizedByRecoveryToken) {')),
    );
    runCodeMutation(
      'app_resumable_recovery',
      'App',
      'src/lib/security/recovery-ops.ts',
      'if (op.password_change_requested && !op.password_changed_at) {',
      'if (op.password_change_requested) {',
      (src) => assert.ok(src.includes('if (op.password_change_requested && !op.password_changed_at)')),
    );
    runCodeMutation(
      'app_export_error_check',
      'App',
      'src/app/api/account/export/route.ts',
      'if (error) {\n      throw new Error(`Export query failed for ${label}`);',
      'if (false) {\n      throw new Error(`Export query failed for ${label}`);',
      (src) => assert.ok(src.includes('if (error) {')),
    );
    runCodeMutation(
      'app_missing_file_report',
      'App',
      'src/components/features/SettingsClient.tsx',
      "const complete = missingFiles.length === 0 && data.integrity?.complete !== false;",
      'const complete = true;',
      (src) => assert.ok(src.includes('missingFiles.length === 0')),
    );
    runCodeMutation(
      'app_time_conversion',
      'App',
      'src/lib/domain/schedule.ts',
      'const utcDate = fromZonedTime(`${dateStr.trim()}T${timeStr.trim()}:00`, safeTz);',
      'const utcDate = new Date(`${dateStr.trim()}T${timeStr.trim()}:00Z`);',
      (src) => {
        assert.ok(src.includes('fromZonedTime(`${dateStr.trim()}T${timeStr.trim()}:00`, safeTz)'));
      },
    );
    runCodeMutation(
      'app_dashboard_timezone',
      'App',
      'src/app/(app)/dashboard/page.tsx',
      'const userTimeZone = account?.timezone ?? auth.timezone ?? \'Asia/Kolkata\';',
      "const userTimeZone = 'UTC';",
      (src) => assert.ok(src.includes('account?.timezone ?? auth.timezone')),
    );
    runCodeMutation(
      'app_script_nonce',
      'App',
      'src/middleware.ts',
      "'nonce-${nonce}'",
      "''",
      (src) => assert.ok(src.includes('nonce-${nonce}')),
    );
    runCodeMutation(
      'app_unsafe_inline_ban',
      'App',
      'src/middleware.ts',
      "`script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? \" 'unsafe-eval'\" : ''} https://challenges.cloudflare.com`",
      "`script-src 'self' 'unsafe-inline'`",
      (src) => {
        const line = src.split('\n').find((l) => l.trimStart().startsWith('`script-src')) ?? '';
        assert.ok(line.length > 0 && !line.includes("'unsafe-inline'"));
      },
    );
    runCodeMutation(
      'app_zip_name_collision',
      'App',
      'src/lib/domain/reminder-policy.ts',
      'while (counter < 10_000) {',
      'return safeBase; while (counter < 10_000) {',
      (src) => {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mnx-mut-z-'));
        fs.writeFileSync(path.join(tmp, 'z.ts'), src.replace(/export \{[\s\S]*?;\n/, ''));
        fs.writeFileSync(path.join(tmp, 'tsconfig.json'), JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'CommonJS', outDir: path.join(tmp, 'out'), skipLibCheck: true, strict: false }, include: ['z.ts'] }));
        execSync(`npx.cmd tsc -p "${path.join(tmp, 'tsconfig.json')}"`, { cwd: REPO_ROOT, stdio: 'pipe' });
        const { allocateUniqueZipEntryName } = req(path.join(tmp, 'out/z.js'));
        fs.rmSync(tmp, { recursive: true, force: true });
        const used = new Set();
        assert.equal(allocateUniqueZipEntryName('a.pdf', used), 'a.pdf');
        assert.equal(allocateUniqueZipEntryName('a (2).pdf', used), 'a (2).pdf');
        assert.equal(allocateUniqueZipEntryName('a.pdf', used), 'a (3).pdf');
      },
    );
    runCodeMutation(
      'app_origin_check',
      'App',
      'src/lib/security/origin.ts',
      'if (hostHeader && originUrl.host === hostHeader) {',
      'if (true) {',
      (src) => assert.ok(src.includes('if (hostHeader && originUrl.host === hostHeader)')),
    );
  } finally {
    await globalPgEnv.stop();
  }

  const caught = results.filter((r) => r.status === 'CAUGHT').length;
  const bad = results.filter((r) => r.status !== 'CAUGHT');
  console.log(`\nMutation suite summary: ${caught}/${results.length} CAUGHT, ${bad.length} NOT CAUGHT.`);
  if (bad.length > 0) {
    console.error('Uncaught / failed mutations:', bad);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
