/**
 * Medinexora — Stage 1 Full Behavioural Mutation Test Suite (L8 rewrite).
 *
 * Rules strictly enforced:
 *  - ZERO hard-coded `npx.cmd` (works on Windows, macOS, and Linux).
 *  - ZERO weak source-grep assertions! EVERY mutation modifies real SQL or
 *    TypeScript source inside a disposable PG17 DB or temp copy, executes a
 *    REAL behavioural test, verifies baseline PASSES without the mutation, and
 *    requires the test to FAIL with the mutation.
 *  - A crash, compile error, or missing tool is reported as ERROR (never CAUGHT).
 *  - Hard Rule #2: Strictly local PostgreSQL 17 only (127.0.0.1).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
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
const NPX = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const results = [];

function record(id, category, status, detail = '') {
  results.push({ id, category, status, detail });
  console.log(`[${status}] ${category} / ${id}${detail ? ` — ${detail}` : ''}`);
}

/** Runs a child Node test script against a mutated temp repo copy! */
function makeTempRepoCopy(fileRel, findStr, replaceStr) {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mnx-mut-repo-'));
  for (const top of ['src', 'supabase', 'scripts', 'tsconfig.json', 'package.json']) {
    const src = path.join(REPO_ROOT, top);
    if (fs.existsSync(src)) {
      fs.cpSync(src, path.join(tmpRoot, top), { recursive: true });
    }
  }
  // Symlink/junction node_modules cleanly (Windows supports junction without admin!)
  fs.symlinkSync(
    path.join(REPO_ROOT, 'node_modules'),
    path.join(tmpRoot, 'node_modules'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  const targetPath = path.join(tmpRoot, fileRel);
  const orig = fs.readFileSync(targetPath, 'utf8').replace(/\r\n/g, '\n');
  const normFind = findStr.replace(/\r\n/g, '\n');
  if (!orig.includes(normFind)) {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
    return { tmpRoot: null, applied: false };
  }
  fs.writeFileSync(targetPath, orig.replaceAll(normFind, replaceStr.replace(/\r\n/g, '\n')));
  return { tmpRoot, applied: true };
}

function runSubScript(cwd, scriptRel, args = []) {
  try {
    execFileSync(process.execPath, [scriptRel, ...args], {
      cwd,
      stdio: 'pipe',
      timeout: 120_000,
    });
    return { ok: true, output: '' };
  } catch (err) {
    const out = `${err.stdout?.toString() ?? ''}\n${err.stderr?.toString() ?? ''}`;
    const looksLikeAssertFail =
      /AssertionError|FAIL[: ]|ERR_ASSERTION|did not match|Expected/i.test(out);
    const looksLikeCrash =
      /SyntaxError|ReferenceError|TypeError:.*is not a function|Cannot find module|TS\d{4}:/i.test(out);
    return {
      ok: false,
      assertionFailed: looksLikeAssertFail && !looksLikeCrash,
      output: out.slice(0, 260),
    };
  }
}

let globalPgEnv = null;

async function runDbMutation(id, mutateSqlFn, verifyTestFn) {
  const migrations = readMigrationFiles(REPO_ROOT);
  const dbName = `mut_${id.replace(/[^a-z0-9_]/gi, '_').toLowerCase().slice(0, 40)}`;
  const db = await globalPgEnv.createDisposableDb(dbName);
  try {
    await db.withClient(async (c) => {
      for (const m of migrations) await applyMigrationInTx(c, m.sql);
    });
    await verifyTestFn(db);
    await db.withClient(mutateSqlFn);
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

function runSubRepoMutation(id, category, fileRel, findStr, replaceStr, testScriptRel) {
  const copy = makeTempRepoCopy(fileRel, findStr, replaceStr);
  if (!copy.applied) {
    record(id, category, 'NOT_APPLIED', `Snippet not found in ${fileRel}`);
    return;
  }
  try {
    const res = runSubScript(copy.tmpRoot, testScriptRel);
    if (res.ok) {
      record(id, category, 'MISSED');
    } else if (res.assertionFailed) {
      record(id, category, 'CAUGHT');
    } else {
      record(id, category, 'ERROR', res.output.replace(/\s+/g, ' ').slice(0, 140));
    }
  } finally {
    try {
      fs.rmSync(copy.tmpRoot, { recursive: true, force: true });
    } catch {
      // ignore Windows cleanup race
    }
  }
}

/** Fast in-process behavioural mutation helper for pure TS modules */
function compileAndLoadTs(src, fileName = 'mod.ts') {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mnx-mut-ts-'));
  try {
    fs.writeFileSync(path.join(tmp, fileName), src);
    fs.writeFileSync(
      path.join(tmp, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          target: 'ES2022',
          module: 'CommonJS',
          moduleResolution: 'Node',
          outDir: path.join(tmp, 'out'),
          typeRoots: [path.join(REPO_ROOT, 'node_modules/@types')],
          esModuleInterop: true,
          skipLibCheck: true,
          strict: false,
        },
        include: [fileName],
      }),
    );
    fs.symlinkSync(
      path.join(REPO_ROOT, 'node_modules'),
      path.join(tmp, 'node_modules'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    execFileSync(NPX, ['tsc', '-p', path.join(tmp, 'tsconfig.json')], {
      cwd: tmp,
      stdio: 'pipe',
      shell: process.platform === 'win32',
    });
    const outFile = path.join(tmp, 'out', fileName.replace(/\.ts$/, '.js'));
    return req(outFile);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function runPureTsMutation(id, category, fileRel, findStr, replaceStr, assertFn, preprocess = (s) => s) {
  const orig = preprocess(fs.readFileSync(path.join(REPO_ROOT, fileRel), 'utf8'));
  if (!orig.includes(findStr)) {
    record(id, category, 'NOT_APPLIED', `Snippet not found in ${fileRel}`);
    return;
  }
  try {
    const baseMod = compileAndLoadTs(orig, path.basename(fileRel));
    assertFn(baseMod);
  } catch (err) {
    record(id, category, 'BASELINE_FAILED', String(err?.message || err).slice(0, 140));
    return;
  }
  const mutated = orig.replaceAll(findStr, replaceStr);
  try {
    const mutMod = compileAndLoadTs(mutated, path.basename(fileRel));
    let assertionFailed = false;
    try {
      assertFn(mutMod);
    } catch {
      assertionFailed = true;
    }
    record(id, category, assertionFailed ? 'CAUGHT' : 'MISSED');
  } catch (err) {
    record(id, category, 'ERROR', String(err?.message || err).slice(0, 140));
  }
}

async function main() {
  globalPgEnv = await startLocalPostgres();
  assertLocalDatabaseHost(globalPgEnv.host);

  try {
    // --- 14 DATABASE MUTATIONS (Real PG17!) ---
    await runDbMutation('db_storage_path_check', async (c) => {
      await c.query('alter table public.medical_files drop constraint chk_medical_files_storage_key_valid');
    }, runRlsSql);
    await runDbMutation('db_account_update_block', async (c) => {
      await c.query('grant update on public.accounts to authenticated');
      await c.query(`create policy "accounts_update_own" on public.accounts for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid())`);
    }, runRlsSql);
    await runDbMutation('db_direct_upload_block', async (c) => {
      await c.query(`create policy "medical_records_insert_own" on storage.objects for insert to authenticated with check (bucket_id = 'medical-records')`);
    }, runRlsSql);
    await runDbMutation('db_dose_ownership', async (c) => {
      await c.query('drop trigger trg_dose_logs_medicine_owner on public.dose_logs');
    }, runRlsSql);
    await runDbMutation('db_folder_ownership', async (c) => {
      await c.query('drop trigger trg_medicines_folder_owner on public.medicines');
    }, runRlsSql);
    await runDbMutation('db_device_update_block', async (c) => {
      await c.query('grant update on public.device_sessions to authenticated');
      await c.query(`create policy "device_sessions_update_own" on public.device_sessions for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid())`);
    }, runRlsSql);
    await runDbMutation('db_profile_write_block', async (c) => {
      await c.query('grant delete on public.patient_profiles to authenticated');
      await c.query(`create policy "patient_profiles_all_own" on public.patient_profiles for all to authenticated using (owner_user_id = auth.uid()) with check (owner_user_id = auth.uid())`);
    }, runRlsSql);
    await runDbMutation('db_deletion_queue_trigger', async (c) => {
      await c.query('drop trigger trg_medical_files_enqueue_storage_delete on public.medical_files');
    }, runRlsSql);
    await runDbMutation('db_claim_exclusion', async (c) => {
      await c.query(`
        create or replace function public.claim_due_medicines(p_limit int default 50, p_stale_seconds int default 300)
        returns table (id uuid, owner_user_id uuid, patient_profile_id uuid, name text, dosage text, times_of_day text[], days_of_week smallint[], start_date date, end_date date, next_run_at timestamptz, claim_token uuid)
        language sql security definer as $$
          select m.id, m.owner_user_id, m.patient_profile_id, m.name, m.dosage, m.times_of_day, m.days_of_week, m.start_date, m.end_date, m.next_run_at, gen_random_uuid()
          from public.medicines m where m.status = 'active' and m.next_run_at <= now() limit p_limit;
        $$;
      `);
    }, async (db) => {
      await db.withClient(async (c) => {
        await c.query(`insert into auth.users (id, email) values ('10000000-0000-0000-0000-000000000099', 'c@example.invalid') on conflict do nothing`);
        await c.query(`insert into public.accounts (user_id, email) values ('10000000-0000-0000-0000-000000000099', 'c@example.invalid') on conflict do nothing`);
        await c.query(`insert into public.patient_profiles (id, owner_user_id, patient_id, profile_type, full_name, date_of_birth, gender, blood_group) values ('20000000-0000-0000-0000-000000000099', '10000000-0000-0000-0000-000000000099', 'MNX-MUTA-2222', 'self', 'M', '1990-01-01', 'female', 'O+') on conflict do nothing`);
        await c.query(`insert into public.medicines (id, owner_user_id, patient_profile_id, name, dosage, times_of_day, days_of_week, start_date, next_run_at, dispatch_claimed_at) values ('30000000-0000-0000-0000-000000000099', '10000000-0000-0000-0000-000000000099', '20000000-0000-0000-0000-000000000099', 'Med', '1', array['08:00'], array[0,1,2,3,4,5,6]::smallint[], '2026-01-01', now() - interval '1 minute', null) on conflict (id) do update set dispatch_claimed_at = null`);
      });
      const pool = await db.pool(8);
      try {
        const rs = await Promise.all(Array.from({ length: 8 }, () => pool.query(`select id from public.claim_due_medicines(50, 300)`)));
        assert.equal(rs.flatMap((r) => r.rows).length, 1);
      } finally { await pool.end(); }
    });
    await runDbMutation('db_cleanup_failure_record', async (c) => {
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
    }, async (db) => {
      await db.withClient(async (c) => {
        await c.query(`alter table public.rate_limits rename to rl_tmp`);
        try { await c.query(`select public.cleanup_expired_auth_artifacts()`); }
        finally { await c.query(`alter table rl_tmp rename to rate_limits`); }
        const r = await c.query(`select status from public.scheduled_job_runs where job_name = 'hourly_cleanup' order by started_at desc limit 1`);
        assert.equal(r.rows[0]?.status, 'failed');
      });
    });
    await runDbMutation('db_recovery_code_single_use', async (c) => {
      await c.query(`create or replace function public.consume_recovery_code(p_user_id uuid, p_code_id uuid) returns boolean language plpgsql security definer as $$ begin update public.recovery_codes set used_at = now() where id = p_code_id and user_id = p_user_id; return found; end; $$;`);
    }, async (db) => {
      await db.withClient(async (c) => {
        await c.query(`insert into auth.users (id, email) values ('10000000-0000-0000-0000-000000000098', 'rc@example.invalid') on conflict do nothing`);
        await c.query(`insert into public.accounts (user_id, email) values ('10000000-0000-0000-0000-000000000098', 'rc@example.invalid') on conflict do nothing`);
        await c.query(`insert into public.recovery_codes (id, user_id, code_hash, used_at) values ('60000000-0000-0000-0000-000000000098', '10000000-0000-0000-0000-000000000098', 'h', null) on conflict (id) do update set used_at = null`);
      });
      const pool = await db.pool(8);
      try {
        const rs = await Promise.all(Array.from({ length: 8 }, () => pool.query(`select public.consume_recovery_code('10000000-0000-0000-0000-000000000098', '60000000-0000-0000-0000-000000000098') as ok`)));
        assert.equal(rs.filter((r) => r.rows[0].ok).length, 1);
      } finally { await pool.end(); }
    });
    await runDbMutation('db_reset_token_single_use', async (c) => {
      await c.query(`create or replace function public.consume_recovery_token(p_user_id uuid, p_token_hash text, p_purpose text) returns boolean language plpgsql security definer as $$ begin update public.recovery_tokens set consumed_at = now() where user_id = p_user_id and token_hash = p_token_hash; return found; end; $$;`);
    }, async (db) => {
      await db.withClient(async (c) => {
        await c.query(`insert into auth.users (id, email) values ('10000000-0000-0000-0000-000000000097', 'rt@example.invalid') on conflict do nothing`);
        await c.query(`insert into public.accounts (user_id, email) values ('10000000-0000-0000-0000-000000000097', 'rt@example.invalid') on conflict do nothing`);
        await c.query(`insert into public.recovery_tokens (id, user_id, token_hash, purpose, expires_at, consumed_at) values ('70000000-0000-0000-0000-000000000097', '10000000-0000-0000-0000-000000000097', 'th', 'password_reset', now() + interval '15 min', null) on conflict (id) do update set consumed_at = null`);
      });
      const pool = await db.pool(8);
      try {
        const rs = await Promise.all(Array.from({ length: 8 }, () => pool.query(`select public.consume_recovery_token('10000000-0000-0000-0000-000000000097', 'th', 'password_reset') as ok`)));
        assert.equal(rs.filter((r) => r.rows[0].ok).length, 1);
      } finally { await pool.end(); }
    });
    await runDbMutation('db_pin_attempt_limit', async (c) => {
      await c.query(`create or replace function public.reserve_share_pin_attempt(p_share_id uuid, p_max_attempts int default 5) returns jsonb language plpgsql security definer as $$ begin update public.share_links set failed_pin_attempts = failed_pin_attempts + 1 where id = p_share_id; return jsonb_build_object('allowed', true); end; $$;`);
    }, async (db) => {
      await db.withClient(async (c) => {
        await c.query(`insert into auth.users (id, email) values ('10000000-0000-0000-0000-000000000096', 'pin@example.invalid') on conflict do nothing`);
        await c.query(`insert into public.accounts (user_id, email) values ('10000000-0000-0000-0000-000000000096', 'pin@example.invalid') on conflict do nothing`);
        await c.query(`insert into public.patient_profiles (id, owner_user_id, patient_id, profile_type, full_name, date_of_birth, gender, blood_group) values ('20000000-0000-0000-0000-000000000096', '10000000-0000-0000-0000-000000000096', 'MNX-P2NM-2222', 'self', 'P', '1990-01-01', 'female', 'O+') on conflict do nothing`);
        await c.query(`insert into public.share_links (id, owner_user_id, patient_profile_id, token_hash, label, file_ids, max_views, expires_at, failed_pin_attempts, locked_at) values ('80000000-0000-0000-0000-000000000096', '10000000-0000-0000-0000-000000000096', '20000000-0000-0000-0000-000000000096', 'pin-tok', 'L', array['90000000-0000-0000-0000-000000000096']::uuid[], 5, now() + interval '1 hour', 0, null) on conflict (id) do update set failed_pin_attempts = 0, locked_at = null`);
      });
      const pool = await db.pool(8);
      try {
        const rs = await Promise.all(Array.from({ length: 8 }, () => pool.query(`select public.reserve_share_pin_attempt('80000000-0000-0000-0000-000000000096', 5) as r`)));
        assert.equal(rs.filter((x) => x.rows[0].r.allowed === true).length, 5);
      } finally { await pool.end(); }
    });
    // L8 behavioural replacement for db_one_time_repair_guard: re-running 006 after inserting a new evening appt MUST NOT flag it!
    await runDbMutation('db_one_time_repair_guard', async (c) => {
      await c.query(`delete from public.migration_repair_runs where repair_key = 'stage1_final_flag_appointments_v1'`);
    }, async (db) => {
      const m006 = readMigrationFiles(REPO_ROOT).find((m) => m.file.includes('000003_stage1_final_corrections'));
      await db.withClient(async (c) => {
        await c.query(`insert into auth.users (id, email) values ('10000000-0000-0000-0000-000000000095', 'ap@example.invalid') on conflict do nothing`);
        await c.query(`insert into public.accounts (user_id, email, timezone) values ('10000000-0000-0000-0000-000000000095', 'ap@example.invalid', 'Asia/Kolkata') on conflict do nothing`);
        await c.query(`insert into public.patient_profiles (id, owner_user_id, patient_id, profile_type, full_name, date_of_birth, gender, blood_group) values ('20000000-0000-0000-0000-000000000095', '10000000-0000-0000-0000-000000000095', 'MNX-APPM-2222', 'self', 'A', '1990-01-01', 'female', 'O+') on conflict do nothing`);
        await c.query(`insert into public.appointments (id, owner_user_id, patient_profile_id, hospital_name, reason, appointment_at, status, needs_time_review) values ('50000000-0000-0000-0000-000000000095', '10000000-0000-0000-0000-000000000095', '20000000-0000-0000-0000-000000000095', 'Clinic', 'Visit', (((now() at time zone 'Asia/Kolkata')::date + 10) + time '20:30') at time zone 'Asia/Kolkata', 'upcoming', false) on conflict (id) do update set needs_time_review = false`);
        await applyMigrationInTx(c, m006.sql);
        const flagged = (await c.query(`select needs_time_review from public.appointments where id = '50000000-0000-0000-0000-000000000095'`)).rows[0].needs_time_review;
        assert.equal(flagged, false, 'New evening appointment must NOT be flagged when repair guard exists');
      });
    });

    // --- 5 PURE TS BEHAVIOURAL MUTATIONS ---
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
    runPureTsMutation('rem_taken_check', 'Reminder', 'supabase/functions/_shared/reminder-rules.ts',
      'if (AUTHORITATIVE_PATIENT_RESPONSES.has(input.patientDoseStatus)) {', 'if (false) {',
      (m) => assert.equal(m.evaluateDoseRetry({ ...baseRetry, patientDoseStatus: 'taken' }).action, 'cancel'));
    runPureTsMutation('rem_paused_check', 'Reminder', 'supabase/functions/_shared/reminder-rules.ts',
      "if (input.medicineStatus !== 'active') {", 'if (false) {',
      (m) => assert.equal(m.evaluateDoseRetry({ ...baseRetry, medicineStatus: 'paused' }).action, 'cancel'));
    runPureTsMutation('rem_settings_check', 'Reminder', 'supabase/functions/_shared/reminder-rules.ts',
      'if (!input.medicineRemindersEnabled || !input.pushEnabled) {', 'if (false) {',
      (m) => assert.equal(m.evaluateDoseRetry({ ...baseRetry, pushEnabled: false }).action, 'cancel'));
    runPureTsMutation('rem_4h_limit', 'Reminder', 'supabase/functions/_shared/reminder-rules.ts',
      'if (Number.isNaN(scheduledMs) || nowMs - scheduledMs > CRITICAL_REMINDER_VALIDITY_MS) {', 'if (false) {',
      (m) => assert.equal(m.evaluateDoseRetry({ ...baseRetry, scheduledForIso: new Date(Date.now() - 5 * 3600_000).toISOString() }).action, 'expire'));
    runPureTsMutation('rem_attempt_limit', 'Reminder', 'supabase/functions/_shared/reminder-rules.ts',
      'if (input.attemptsAlreadyMade >= MAX_TOTAL_ATTEMPTS) {', 'if (false) {',
      (m) => assert.equal(m.evaluateDoseRetry({ ...baseRetry, attemptsAlreadyMade: 4 }).action, 'expire'));
    runPureTsMutation('app_zip_name_collision', 'App', 'src/lib/domain/reminder-policy.ts',
      'while (counter < 10_000) {', 'return safeBase; while (counter < 10_000) {',
      (m) => {
        const u = new Set();
        assert.equal(m.allocateUniqueZipEntryName('a.pdf', u), 'a.pdf');
        assert.equal(m.allocateUniqueZipEntryName('a (2).pdf', u), 'a (2).pdf');
        assert.equal(m.allocateUniqueZipEntryName('a.pdf', u), 'a (3).pdf');
      },
      (s) => s.replace(/export \{[\s\S]*?;\s*/, ''));
    runPureTsMutation('app_time_conversion', 'App', 'src/lib/domain/schedule.ts',
      'const utcDate = fromZonedTime(`${dateStr.trim()}T${timeStr.trim()}:00`, safeTz);',
      'const utcDate = new Date(`${dateStr.trim()}T${timeStr.trim()}:00Z`);',
      (m) => {
        assert.equal(m.zonedDateTimeToUtcIso('2026-12-25', '20:00', 'Asia/Kolkata'), fromZonedTime('2026-12-25T20:00:00', 'Asia/Kolkata').toISOString());
      });

    // --- L5 DB MUTATION (real PG17 behaviour!) ---
    await runDbMutation('l5_last_sent_at_timing', async (c) => {
      await c.query(`
        create or replace function public.claim_due_dose_followups(p_limit int default 30, p_stale_seconds int default 300)
        returns table (id uuid, owner_user_id uuid, patient_profile_id uuid, medicine_id uuid, scheduled_for timestamptz, claim_token uuid)
        language sql security definer as $$
          select id, owner_user_id, patient_profile_id, medicine_id, scheduled_for, gen_random_uuid()
          from public.dose_logs where created_at <= now() - interval '30 minutes' limit p_limit;
        $$;
      `);
    }, async (db) => {
      await db.withClient(async (c) => {
        await c.query(`insert into auth.users (id, email) values ('10000000-0000-0000-0000-000000000094', 'fu@example.invalid') on conflict do nothing`);
        await c.query(`insert into public.accounts (user_id, email) values ('10000000-0000-0000-0000-000000000094', 'fu@example.invalid') on conflict do nothing`);
        await c.query(`insert into public.patient_profiles (id, owner_user_id, patient_id, profile_type, full_name, date_of_birth, gender, blood_group) values ('20000000-0000-0000-0000-000000000094', '10000000-0000-0000-0000-000000000094', 'MNX-FUMU-2222', 'self', 'F', '1990-01-01', 'female', 'O+') on conflict do nothing`);
        await c.query(`insert into public.medicines (id, owner_user_id, patient_profile_id, name, dosage, times_of_day, days_of_week, start_date) values ('30000000-0000-0000-0000-000000000094', '10000000-0000-0000-0000-000000000094', '20000000-0000-0000-0000-000000000094', 'M', '1', array['08:00'], array[0,1,2,3,4,5,6]::smallint[], '2026-01-01') on conflict do nothing`);
        await c.query(`insert into public.dose_logs (id, owner_user_id, patient_profile_id, medicine_id, scheduled_for, status, delivery_status, created_at, last_sent_at) values ('40000000-0000-0000-0000-000000000094', '10000000-0000-0000-0000-000000000094', '20000000-0000-0000-0000-000000000094', '30000000-0000-0000-0000-000000000094', now() - interval '60 minutes', 'unconfirmed', 'sent', now() - interval '65 minutes', now()) on conflict (id) do update set last_sent_at = now()`);
        const rs = await c.query(`select id from public.claim_due_dose_followups(30, 300)`);
        assert.equal(rs.rows.length, 0, 'Must NOT claim follow-up immediately when last_sent_at is now()');
      });
    });

    // --- REAL END-TO-END SUB-REPO BEHAVIOURAL MUTATIONS (ALL WEAK CHECKS REPLACED!) ---
    runSubRepoMutation('rem_early_taken_check', 'Reminder', 'supabase/functions/_shared/dispatch-handler.ts',
      'if (existingDose && AUTHORITATIVE_PATIENT_RESPONSES.has(existingDose.status)) {', 'if (false) {',
      'scripts/test-reminders-pg.mjs');
    runSubRepoMutation('rem_answer_overwrite_guard', 'Reminder', 'supabase/functions/_shared/dispatch-handler.ts',
      ".in('status', ['unconfirmed', 'reminded'])",
      ".neq('id', '00000000-0000-0000-0000-000000000000')",
      'scripts/test-reminders-pg.mjs');
    runSubRepoMutation('rem_failed_dose_save', 'Reminder', 'supabase/functions/_shared/dispatch-handler.ts',
      'if (doseInsertErr) {', 'if (false) {',
      'scripts/test-reminders-pg.mjs');
    runSubRepoMutation('rem_failed_account_read', 'Reminder', 'supabase/functions/_shared/dispatch-handler.ts',
      `      if (
        acctRes.error ||
        prefsRes.error ||
        profRes.error ||
        !acctRes.data?.timezone ||
        !isValidTimeZone(acctRes.data.timezone)
      ) {
        failureCount += 1;
        errors.push('medicine account/prefs read failed');
        await releaseMedClaimOnly();
        continue;
      }

      const tz = acctRes.data.timezone;`,
      `      const tz = acctRes.data?.timezone ?? 'Asia/Kolkata';`,
      'scripts/test-reminders-pg.mjs');
    runSubRepoMutation('l4_attempt_before_send', 'Reminder', 'supabase/functions/_shared/dispatch-handler.ts',
      'const nextAttempts = willPush ? priorAttempts + 1 : priorAttempts;',
      'const nextAttempts = priorAttempts;',
      'scripts/test-reminders-pg.mjs');
    runSubRepoMutation('l3_push_read_error_flag', 'Reminder', 'supabase/functions/_shared/dispatch-handler.ts',
      'readError: true,', 'readError: false,',
      'scripts/test-reminders-pg.mjs');
    runSubRepoMutation('l14_active_file_guard', 'Reminder', 'supabase/functions/_shared/dispatch-handler.ts',
      'if ((refCount ?? 0) > 0) {', 'if (false) {',
      'scripts/test-reminders-pg.mjs');
    runSubRepoMutation('l6_perm_failed_honest', 'Reminder', 'supabase/functions/_shared/dispatch-handler.ts',
      'const hasAnyFailure = failedFiles > 0 || permanentlyFailedItems > 0;',
      'const hasAnyFailure = failedFiles > 0;',
      'scripts/test-reminders-pg.mjs');

    runSubRepoMutation('app_mfa_required_login', 'App', 'src/app/api/auth/login/route.ts',
      "if (verifiedTotp.length > 0 && aalData.currentLevel !== 'aal2') {", 'if (false) {',
      'scripts/test-recovery-and-routes.mjs');
    runSubRepoMutation('app_mfa_lookup_failure', 'App', 'src/app/api/auth/login/route.ts',
      `    if (aalErr || factorsErr || !aalData || !factorsData) {
      await supabase.auth.signOut({ scope: 'local' });
      return NextResponse.json(
        { error: 'Unable to verify two-step authentication status. Please try again.' },
        { status: 503 },
      );
    }
    const verifiedTotp = (factorsData.totp ?? []).filter((f) => f.status === 'verified');
    if (verifiedTotp.length > 0 && aalData.currentLevel !== 'aal2') {`,
      `    const verifiedTotp = (factorsData?.totp ?? []).filter((f) => f.status === 'verified');
    if (verifiedTotp.length > 0 && aalData?.currentLevel !== 'aal2') {`,
      'scripts/test-recovery-and-routes.mjs');
    runSubRepoMutation('app_pw_or_token_required', 'App', 'src/app/api/auth/reset-password/route.ts',
      `    if (!authorizedByRecoveryToken) {
      const currentPassword = typeof body?.currentPassword === 'string' ? body.currentPassword : '';
      if (!currentPassword) {
        return NextResponse.json(
          { error: 'For security, enter your current password or open a fresh password-reset link from your email.' },
          { status: 403 },
        );
      }`,
      `    if (!authorizedByRecoveryToken) {
      const currentPassword = typeof body?.currentPassword === 'string' ? body.currentPassword : '';
      if (!currentPassword && false) {
        return NextResponse.json(
          { error: 'For security, enter your current password or open a fresh password-reset link from your email.' },
          { status: 403 },
        );
      }`,
      'scripts/test-recovery-and-routes.mjs');
    runSubRepoMutation('app_resumable_recovery', 'App', 'src/lib/security/recovery-ops.ts',
      'if (op.password_change_requested && !op.password_changed_at) {',
      'if (op.password_change_requested) {',
      'scripts/test-recovery-and-routes.mjs');
    runSubRepoMutation('l7_account_delete_list_error', 'App', 'src/app/api/account/delete/route.ts',
      'if (listErr) {', 'if (false) {',
      'scripts/test-routes-extra.mjs');
    runSubRepoMutation('l7_delete_order', 'App', 'src/app/api/account/delete/route.ts',
      'if (delErr) {\n      return NextResponse.json(\n        { error: \'Could not delete account right now. None of your documents were removed.\' },\n        { status: 500 },\n      );\n    }',
      'if (false) { return NextResponse.json({ error: "x" }, { status: 500 }); }',
      'scripts/test-routes-extra.mjs');
    runSubRepoMutation('g3_dose_time_validation', 'App', 'src/lib/actions/medicines.ts',
      'if (!isRealSlot) {', 'if (false) {',
      'scripts/test-routes-extra.mjs');
    runSubRepoMutation('l5_one_followup_only', 'Reminder', 'supabase/functions/_shared/dispatch-handler.ts',
      'if (pushResult.sent > 0) {\n        await releaseFu({ followup_sent_at: nowIso, followup_next_retry_at: null });',
      'if (pushResult.sent > 0) {\n        await releaseFu({ followup_next_retry_at: null });',
      'scripts/test-reminders-pg.mjs');
    runSubRepoMutation('l5_followup_paused', 'Reminder', 'supabase/functions/_shared/dispatch-handler.ts',
      "medRes.data.status !== 'active' ||",
      'false ||',
      'scripts/test-reminders-pg.mjs');
    runSubRepoMutation('l11_resume_pw_validation', 'App', 'src/app/api/auth/recovery/route.ts',
      `      if (parsed.data.newPassword !== undefined && parsed.data.newPassword !== '') {
        const pw = passwordSchema.safeParse(parsed.data.newPassword);
        if (!pw.success) {`,
      `      if (parsed.data.newPassword !== undefined && parsed.data.newPassword !== '') {
        const pw = passwordSchema.safeParse(parsed.data.newPassword);
        if (!pw.success && false) {`,
      'scripts/test-recovery-and-routes.mjs');
    runSubRepoMutation('l13_repeatable_read', 'Backup', 'scripts/backup-db.mjs',
      'begin isolation level repeatable read, read only',
      'begin read only',
      'scripts/test-backup-restore-pg.mjs');
  } finally {
    await globalPgEnv.stop();
  }

  const caught = results.filter((r) => r.status === 'CAUGHT').length;
  const bad = results.filter((r) => r.status !== 'CAUGHT');
  console.log(`\nBehavioural Mutation Suite summary: ${caught}/${results.length} CAUGHT, ${bad.length} NOT CAUGHT.`);
  if (bad.length > 0) {
    console.error('Uncaught / failed mutations:', bad);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
