/**
 * Behavioural test suite running the REAL shared reminder dispatcher handler
 * (`supabase/functions/_shared/dispatch-handler.ts`) against REAL local PostgreSQL 17!
 * Hard Rule #2: Refuses any non-localhost host.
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
const OUT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'mnx-dispatch-test-'));

// Transpile real shared handler + rules cleanly (strip .ts import extension in temp copy)
const rulesSrc = fs.readFileSync(path.join(REPO_ROOT, 'supabase/functions/_shared/reminder-rules.ts'), 'utf8');
const handlerSrc = fs
  .readFileSync(path.join(REPO_ROOT, 'supabase/functions/_shared/dispatch-handler.ts'), 'utf8')
  .replace("'./reminder-rules.ts'", "'./reminder-rules'");
const tempSrcDir = path.join(OUT_DIR, 'src');
fs.mkdirSync(tempSrcDir, { recursive: true });
fs.writeFileSync(path.join(tempSrcDir, 'reminder-rules.ts'), rulesSrc);
fs.writeFileSync(path.join(tempSrcDir, 'dispatch-handler.ts'), handlerSrc);
fs.writeFileSync(
  path.join(tempSrcDir, 'tsconfig.json'),
  JSON.stringify({
    compilerOptions: {
      target: 'ES2022',
      module: 'CommonJS',
      moduleResolution: 'Node',
      outDir: path.join(OUT_DIR, 'dist'),
      esModuleInterop: true,
      skipLibCheck: true,
      strict: false,
    },
    include: ['reminder-rules.ts', 'dispatch-handler.ts'],
  }),
);
execSync(`npx.cmd tsc -p "${path.join(tempSrcDir, 'tsconfig.json')}"`, { cwd: REPO_ROOT, stdio: 'pipe' });

const rules = req(path.join(OUT_DIR, 'dist/reminder-rules.js'));
const { runDispatchJob, defaultSendUserPush } = req(path.join(OUT_DIR, 'dist/dispatch-handler.js'));

/**
 * Lightweight Supabase-JS query builder backed by a REAL PostgreSQL 17 pool,
 * with fault injection hooks for read/write failure testing!
 */
function makePgSupabaseAdapter(pool, hooks = {}) {
  const storageRemove = async (bucket, keys) => {
    if (hooks.onStorageRemove) return hooks.onStorageRemove(bucket, keys);
    return { data: keys, error: null };
  };

  function makeBuilder(table) {
    let op = 'select';
    let selectCols = '*';
    let selectCalled = false;
    let payload = null;
    let conflictCols = null;
    let ignoreDup = false;
    let headOnly = false;
    let wantCount = false;
    const wheres = [];
    let orderSpec = null;
    let limitNum = null;
    let singleMode = null;

    const buildWhere = (params) => {
      if (wheres.length === 0) return '';
      const parts = wheres.map((w) => {
        if (w.op === 'is') return w.val === null ? `${w.col} is null` : `${w.col} is not null`;
        if (w.op === 'in') {
          params.push(w.val);
          return `${w.col} = any($${params.length})`;
        }
        if (w.op === 'not_null') return `${w.col} is not null`;
        params.push(w.val);
        return `${w.col} ${w.op} $${params.length}`;
      });
      return `where ${parts.join(' and ')}`;
    };

    const exec = async () => {
      if (hooks.shouldFail?.(op, table)) {
        return { data: null, count: null, error: { message: `Injected ${op} failure on ${table}` } };
      }
      if (hooks.beforeExec) await hooks.beforeExec(op, table, payload);

      const params = [];
      if (op === 'select') {
        const whereSql = buildWhere(params);
        const ordSql = orderSpec ? `order by ${orderSpec.col} ${orderSpec.asc ? 'asc' : 'desc'}` : '';
        const limSql = limitNum !== null ? `limit ${limitNum}` : '';
        if (wantCount && headOnly) {
          const r = await pool.query(`select count(*)::int as cnt from public.${table} ${whereSql}`, params);
          return { data: null, count: r.rows[0].cnt, error: null };
        }
        const r = await pool.query(`select ${selectCols} from public.${table} ${whereSql} ${ordSql} ${limSql}`, params);
        if (singleMode === 'single') {
          if (r.rows.length !== 1) return { data: null, error: { message: 'Row not found' } };
          return { data: r.rows[0], error: null };
        }
        if (singleMode === 'maybeSingle') {
          return { data: r.rows[0] ?? null, error: null };
        }
        return { data: r.rows, error: null };
      }

      if (op === 'insert' || op === 'upsert') {
        const cols = Object.keys(payload);
        const vals = cols.map((c) => {
          params.push(payload[c]);
          return `$${params.length}`;
        });
        const conflictSql =
          op === 'upsert' && ignoreDup && conflictCols
            ? `on conflict (${conflictCols}) do nothing`
            : '';
        const retSql = singleMode ? 'returning *' : selectCalled ? `returning ${selectCols}` : '';
        const r = await pool.query(
          `insert into public.${table} (${cols.join(',')}) values (${vals.join(',')}) ${conflictSql} ${retSql}`,
          params,
        );
        return { data: singleMode ? r.rows[0] ?? null : r.rows, error: null };
      }

      if (op === 'update') {
        const sets = Object.keys(payload).map((c) => {
          params.push(payload[c]);
          return `${c} = $${params.length}`;
        });
        const whereSql = buildWhere(params);
        await pool.query(`update public.${table} set ${sets.join(',')} ${whereSql}`, params);
        return { data: null, error: null };
      }

      if (op === 'delete') {
        const whereSql = buildWhere(params);
        await pool.query(`delete from public.${table} ${whereSql}`, params);
        return { data: null, error: null };
      }
      return { data: null, error: null };
    };

    const b = {
      select(cols = '*', opts = {}) {
        selectCols = cols;
        selectCalled = true;
        if (opts.count === 'exact') wantCount = true;
        if (opts.head) headOnly = true;
        return b;
      },
      insert(row) { op = 'insert'; payload = row; return b; },
      upsert(row, opts = {}) { op = 'upsert'; payload = row; conflictCols = opts.onConflict ?? null; ignoreDup = Boolean(opts.ignoreDuplicates); return b; },
      update(row) { op = 'update'; payload = row; return b; },
      delete() { op = 'delete'; return b; },
      eq(col, val) { wheres.push({ col, op: '=', val }); return b; },
      gt(col, val) { wheres.push({ col, op: '>', val }); return b; },
      lte(col, val) { wheres.push({ col, op: '<=', val }); return b; },
      in(col, val) { wheres.push({ col, op: 'in', val }); return b; },
      is(col, val) { wheres.push({ col, op: 'is', val }); return b; },
      not(col, _op, val) { if (val === null) wheres.push({ col, op: 'not_null' }); return b; },
      order(col, opts = {}) { orderSpec = { col, asc: opts.ascending !== false }; return b; },
      limit(n) { limitNum = n; return b; },
      single() { singleMode = 'single'; return exec(); },
      maybeSingle() { singleMode = 'maybeSingle'; return exec(); },
      then(resolve, reject) { return exec().then(resolve, reject); },
    };
    return b;
  }

  return {
    from: (table) => makeBuilder(table),
    rpc: async (name, args = {}) => {
      if (hooks.shouldFail?.('rpc', name)) {
        return { data: null, error: { message: `Injected rpc failure on ${name}` } };
      }
      const keys = Object.keys(args);
      const params = keys.map((k) => args[k]);
      const argSql = keys.map((k, i) => `${k} := $${i + 1}`).join(', ');
      const r = await pool.query(`select * from public.${name}(${argSql})`, params);
      return { data: r.rows, error: null };
    },
    storage: {
      from: (bucket) => ({
        remove: (keys) => storageRemove(bucket, keys),
      }),
    },
  };
}

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
    passed += 1;
  } catch (err) {
    console.error(`FAIL: ${name}\n  -> ${err?.message || err}`);
    failed += 1;
  }
}

async function main() {
  const migrations = readMigrationFiles(REPO_ROOT);
  const pgEnv = await startLocalPostgres();
  assertLocalDatabaseHost(pgEnv.host);

  try {
    const db = await pgEnv.createDisposableDb('mnx_reminders_suite');
    const pool = await db.pool(6);
    try {
      const c = await pool.connect();
      try {
        for (const m of migrations) await applyMigrationInTx(c, m.sql);
      } finally {
        c.release();
      }

      // Seed base synthetic patient
      await pool.query(`
        insert into auth.users (id, email, encrypted_password, email_confirmed_at)
        values ('a0000000-0000-0000-0000-000000000001', 'rem@example.invalid', 'hash', now());
        insert into public.accounts (user_id, email, timezone, adult_attested_at, dpdp_consented_at)
        values ('a0000000-0000-0000-0000-000000000001', 'rem@example.invalid', 'Asia/Kolkata', now(), now());
        insert into public.patient_profiles (id, owner_user_id, patient_id, profile_type, full_name, date_of_birth, gender, blood_group)
        values ('b0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'MNX-REMD-2222', 'self', 'Reminder Patient', '1990-01-01', 'female', 'O+');
        insert into public.notification_preferences (user_id, push_enabled, medicine_reminders_enabled, appointment_reminders_enabled)
        values ('a0000000-0000-0000-0000-000000000001', true, true, true);
      `);

      // Test R6: All 20 wellness messages restored
      await test('R6: shared reminder-rules exports all 20 wellness messages', async () => {
        const total = Object.values(rules.LIFESTYLE_POOLS).reduce(
          (sum, cat) => sum + cat.simple.length + cat.funny.length,
          0,
        );
        assert.equal(total, 20, `Expected 20 wellness messages, got ${total}`);
      });

      // Test 1: Evening IST medicine schedules next slot accurately + records attempt BEFORE send (R3)
      await test('Dispatch: IST 8 PM medicine sends once, records attempt=1 before send, advances to next evening', async () => {
        // Use a real past evening slot (Dec 24 20:00 IST) while passing fakeNow = Dec 24 20:01 IST so PG now() also claims it!
        const slot = fromZonedTime('2026-12-24T20:00:00', 'Asia/Kolkata');
        const medId = 'c0000000-0000-0000-0000-000000000001';
        await pool.query(
          `insert into public.medicines (id, owner_user_id, patient_profile_id, name, dosage, times_of_day, days_of_week, start_date, status, next_run_at)
           values ($1, 'a0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'Night Tab', '1 tab', array['20:00'], array[0,1,2,3,4,5,6]::smallint[], '2026-01-01', 'active', $2)`,
          [medId, slot.toISOString()],
        );

        let attemptsDuringSend = 0;
        let sentCount = 0;
        const supa = makePgSupabaseAdapter(pool);
        const res = await runDispatchJob(
          {
            supabase: supa,
            zonedToUtc: (localIso, tz) => fromZonedTime(localIso, tz),
            now: () => new Date(slot.getTime() + 60_000), // Dec 24 20:01 IST
            sendUserPush: async () => {
              const r = await pool.query(`select delivery_attempts from public.dose_logs where medicine_id = $1`, [medId]);
              attemptsDuringSend = r.rows[0]?.delivery_attempts ?? 0;
              sentCount += 1;
              return { sent: 1, failed: 0, lastError: null, hasActiveSubs: true };
            },
          },
          'dispatch',
        );

        assert.equal(res.body.status, 'succeeded');
        assert.equal(sentCount, 1);
        assert.equal(attemptsDuringSend, 1, 'R3: attempt must be persisted BEFORE push send!');
        const medAfter = (await pool.query(`select next_run_at from public.medicines where id = $1`, [medId])).rows[0];
        const expectedNext = fromZonedTime('2026-12-25T20:00:00', 'Asia/Kolkata').toISOString();
        assert.equal(new Date(medAfter.next_run_at).toISOString(), expectedNext, 'Must advance to NEXT evening 20:00 IST (not +2 days!)');
        await pool.query(`update public.medicines set status = 'paused' where id = $1`, [medId]);
      });

      // Test 2: Early Taken before reminder time -> NO push sent, Taken preserved!
      await test('N2: Early Taken dose prevents push send and stays Taken', async () => {
        const slot = fromZonedTime('2026-12-24T20:00:00', 'Asia/Kolkata');
        const medId = 'c0000000-0000-0000-0000-000000000002';
        await pool.query(
          `insert into public.medicines (id, owner_user_id, patient_profile_id, name, dosage, times_of_day, days_of_week, start_date, status, next_run_at)
           values ($1, 'a0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'Early Med', '1 tab', array['20:00'], array[0,1,2,3,4,5,6]::smallint[], '2026-01-01', 'active', $2)`,
          [medId, slot.toISOString()],
        );
        await pool.query(
          `insert into public.dose_logs (owner_user_id, patient_profile_id, medicine_id, scheduled_for, status, delivery_status, responded_at)
           values ('a0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', $1, $2, 'taken', 'in_app_only', now())`,
          [medId, slot.toISOString()],
        );
        let sentCount = 0;
        await runDispatchJob(
          {
            supabase: makePgSupabaseAdapter(pool),
            zonedToUtc: (localIso, tz) => fromZonedTime(localIso, tz),
            now: () => new Date(slot.getTime() + 60_000),
            sendUserPush: async () => { sentCount += 1; return { sent: 1, failed: 0, lastError: null, hasActiveSubs: true }; },
          },
          'dispatch',
        );
        assert.equal(sentCount, 0, 'Must NOT push a dose already marked Taken early');
        const dl = (await pool.query(`select status from public.dose_logs where medicine_id = $1`, [medId])).rows[0];
        assert.equal(dl.status, 'taken');
        await pool.query(`update public.medicines set status = 'paused' where id = $1`, [medId]);
      });

      // Test 3: Patient answers Taken during retry -> delivery_failed NEVER overwrites Taken!
      await test('N2: Patient Taken answer during retry is NEVER overwritten by delivery failure', async () => {
        const medId = 'c0000000-0000-0000-0000-000000000003';
        const slot = new Date(Date.now() - 10 * 60_000);
        await pool.query(
          `insert into public.medicines (id, owner_user_id, patient_profile_id, name, dosage, times_of_day, days_of_week, start_date, status, next_run_at)
           values ($1, 'a0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'Retry Race', '1 tab', array['08:00'], array[0,1,2,3,4,5,6]::smallint[], '2026-01-01', 'active', now() + interval '1 day')`,
          [medId],
        );
        await pool.query(
          `insert into public.dose_logs (owner_user_id, patient_profile_id, medicine_id, scheduled_for, status, delivery_status, delivery_attempts, next_retry_at)
           values ('a0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', $1, $2, 'unconfirmed', 'retry_scheduled', 1, now() - interval '1 minute')`,
          [medId, slot.toISOString()],
        );
        await runDispatchJob(
          {
            supabase: makePgSupabaseAdapter(pool),
            zonedToUtc: (localIso, tz) => fromZonedTime(localIso, tz),
            now: () => new Date(),
            sendUserPush: async () => {
              // Simulate patient clicking Taken mid-send!
              await pool.query(`update public.dose_logs set status = 'taken', responded_at = now() where medicine_id = $1`, [medId]);
              return { sent: 0, failed: 1, lastError: 'HTTP 503', hasActiveSubs: true };
            },
          },
          'dispatch',
        );
        const dl = (await pool.query(`select status from public.dose_logs where medicine_id = $1`, [medId])).rows[0];
        assert.equal(dl.status, 'taken', 'Retry failure MUST NOT overwrite Taken!');
      });

      // Test 4: Paused medicine cancels retry without sending
      await test('N6: Paused medicine cancels retry without sending', async () => {
        const medId = 'c0000000-0000-0000-0000-000000000004';
        await pool.query(
          `insert into public.medicines (id, owner_user_id, patient_profile_id, name, dosage, times_of_day, days_of_week, start_date, status, next_run_at)
           values ($1, 'a0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'Paused Med', '1 tab', array['08:00'], array[0,1,2,3,4,5,6]::smallint[], '2026-01-01', 'paused', null)`,
          [medId],
        );
        await pool.query(
          `insert into public.dose_logs (owner_user_id, patient_profile_id, medicine_id, scheduled_for, status, delivery_status, delivery_attempts, next_retry_at)
           values ('a0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', $1, now() - interval '10 minutes', 'unconfirmed', 'retry_scheduled', 1, now() - interval '1 minute')`,
          [medId],
        );
        let sentCount = 0;
        await runDispatchJob(
          {
            supabase: makePgSupabaseAdapter(pool),
            zonedToUtc: (localIso, tz) => fromZonedTime(localIso, tz),
            now: () => new Date(),
            sendUserPush: async () => { sentCount += 1; return { sent: 1, failed: 0, lastError: null, hasActiveSubs: true }; },
          },
          'dispatch',
        );
        assert.equal(sentCount, 0);
        const dl = (await pool.query(`select delivery_status from public.dose_logs where medicine_id = $1`, [medId])).rows[0];
        assert.equal(dl.delivery_status, 'cancelled');
      });

      // Test 5: Read failure on accounts NEVER guesses IST, never sends, never advances schedule!
      await test('N7: Failed accounts read reports failure, does not send, does not advance next_run_at', async () => {
        const medId = 'c0000000-0000-0000-0000-000000000005';
        const due = new Date(Date.now() - 2 * 60_000).toISOString();
        await pool.query(
          `insert into public.medicines (id, owner_user_id, patient_profile_id, name, dosage, times_of_day, days_of_week, start_date, status, next_run_at)
           values ($1, 'a0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'Read Fail Med', '1 tab', array['08:00'], array[0,1,2,3,4,5,6]::smallint[], '2026-01-01', 'active', $2);`,
          [medId, due],
        );
        let sentCount = 0;
        const res = await runDispatchJob(
          {
            supabase: makePgSupabaseAdapter(pool, { shouldFail: (op, tbl) => op === 'select' && tbl === 'accounts' }),
            zonedToUtc: (localIso, tz) => fromZonedTime(localIso, tz),
            now: () => new Date(),
            sendUserPush: async () => { sentCount += 1; return { sent: 1, failed: 0, lastError: null, hasActiveSubs: true }; },
          },
          'dispatch',
        );
        assert.equal(sentCount, 0);
        assert.notEqual(res.body.status, 'succeeded');
        const med = (await pool.query(`select next_run_at, dispatch_claim_token from public.medicines where id = $1`, [medId])).rows[0];
        assert.equal(new Date(med.next_run_at).toISOString(), new Date(due).toISOString(), 'next_run_at must stay unchanged');
        assert.equal(med.dispatch_claim_token, null, 'claim must be released');
      });

      // Test 6: Failed dose_logs insert -> never sends push, never advances next_run_at
      await test('N7: Failed dose_logs write stops send and leaves next_run_at unchanged', async () => {
        const medId = 'c0000000-0000-0000-0000-000000000005';
        const dueBefore = (await pool.query(`select next_run_at from public.medicines where id = $1`, [medId])).rows[0].next_run_at;
        let sentCount = 0;
        const res = await runDispatchJob(
          {
            supabase: makePgSupabaseAdapter(pool, { shouldFail: (op, tbl) => (op === 'insert' || op === 'upsert') && tbl === 'dose_logs' }),
            zonedToUtc: (localIso, tz) => fromZonedTime(localIso, tz),
            now: () => new Date(),
            sendUserPush: async () => { sentCount += 1; return { sent: 1, failed: 0, lastError: null, hasActiveSubs: true }; },
          },
          'dispatch',
        );
        assert.equal(sentCount, 0);
        assert.notEqual(res.body.status, 'succeeded');
        const dueAfter = (await pool.query(`select next_run_at from public.medicines where id = $1`, [medId])).rows[0].next_run_at;
        assert.equal(new Date(dueAfter).toISOString(), new Date(dueBefore).toISOString());
        await pool.query(`update public.medicines set status = 'paused' where id = $1`, [medId]);
      });

      // Test 7: Outage > 4 hours creates outage_missed records and NEVER pushes old doses
      await test('Outage > 4h: never pushes stale doses, records outage_missed slots without losing them', async () => {
        const medId = 'c0000000-0000-0000-0000-000000000006';
        const firstMissed = fromZonedTime('2026-12-23T08:00:00', 'Asia/Kolkata');
        const fakeNow = fromZonedTime('2026-12-25T10:00:00', 'Asia/Kolkata');
        await pool.query(
          `insert into public.medicines (id, owner_user_id, patient_profile_id, name, dosage, times_of_day, days_of_week, start_date, status, next_run_at)
           values ($1, 'a0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'Outage Med', '1 tab', array['08:00'], array[0,1,2,3,4,5,6]::smallint[], '2026-01-01', 'active', $2);`,
          [medId, firstMissed.toISOString()],
        );
        let sentCount = 0;
        const res = await runDispatchJob(
          {
            supabase: makePgSupabaseAdapter(pool),
            zonedToUtc: (localIso, tz) => fromZonedTime(localIso, tz),
            now: () => fakeNow,
            sendUserPush: async () => { sentCount += 1; return { sent: 1, failed: 0, lastError: null, hasActiveSubs: true }; },
          },
          'dispatch',
        );
        assert.equal(sentCount, 0, 'Must never push doses > 4h old');
        assert.equal(res.body.outageMissedCount, 2, 'Dec 23 08:00 & Dec 24 08:00 (>4h old) recorded as outage_missed');
        const rows = (await pool.query(`select delivery_status from public.dose_logs where medicine_id = $1`, [medId])).rows;
        assert.equal(rows.every((r) => r.delivery_status === 'outage_missed'), true);
      });

      // Test 8: Storage deletion queue drain (1 missing file = done, 1 failing file doesn't block other)
      await test('Purge queue: missing object counts done, 1 failing object does not block others, honest partial_failure', async () => {
        await pool.query(`
          insert into public.storage_deletion_queue (id, bucket, storage_key, status)
          values
            ('d0000000-0000-0000-0000-000000000001', 'medical-records', 'a0000000-0000-0000-0000-000000000001/b0000000-0000-0000-0000-000000000001/11111111-1111-1111-1111-111111111111.pdf', 'pending'),
            ('d0000000-0000-0000-0000-000000000002', 'medical-records', 'a0000000-0000-0000-0000-000000000001/b0000000-0000-0000-0000-000000000001/22222222-2222-2222-2222-222222222222.pdf', 'pending');
        `);
        const res = await runDispatchJob(
          {
            supabase: makePgSupabaseAdapter(pool, {
              onStorageRemove: async (_b, keys) => {
                if (keys[0].includes('11111111')) return { error: { statusCode: 404, message: 'Object not found' } };
                return { error: { statusCode: 500, message: 'Temporary storage error' } };
              },
            }),
            zonedToUtc: (localIso, tz) => fromZonedTime(localIso, tz),
            now: () => new Date(),
            sendUserPush: async () => ({ sent: 0, failed: 0, readError: false, updateErrors: 0, lastError: null, hasActiveSubs: false }),
          },
          'purge',
        );
        assert.equal(res.body.status, 'partial_failure');
        assert.equal(res.body.queuedDeleted, 1, 'Already-missing object must succeed');
        assert.equal(res.body.failedFiles, 1, 'Transient error must stay retryable and reported');
        const q2 = (await pool.query(`select status, attempts from public.storage_deletion_queue where id = 'd0000000-0000-0000-0000-000000000002'`)).rows[0];
        assert.equal(q2.status, 'pending');
        assert.equal(q2.attempts, 1);
      });

      // Test 9 (L3): defaultSendUserPush returns explicit readError & updateErrors; wellness push readError fails job
      await test('L3: defaultSendUserPush reports readError/updateErrors and wellness read error marks job failed', async () => {
        const readFailRes = await defaultSendUserPush(
          makePgSupabaseAdapter(pool, { shouldFail: (op, tbl) => op === 'select' && tbl === 'push_subscriptions' }),
          'a0000000-0000-0000-0000-000000000001',
          { title: 'T', body: 'B', tag: 'tag', url: '/notifications', category: 'lifestyle' },
          async () => {},
          new Date().toISOString(),
          true,
        );
        assert.equal(readFailRes.readError, true);

        await pool.query(`
          update public.notification_preferences
          set lifestyle_enabled = true, lifestyle_delivery_mode = 'push', push_enabled = true,
              morning_enabled = true, afternoon_enabled = true, evening_enabled = true, night_enabled = true, water_enabled = true,
              wake_time = '00:00', bedtime = '23:59', max_lifestyle_per_day = 8,
              next_lifestyle_at = now() - interval '1 minute'
          where user_id = 'a0000000-0000-0000-0000-000000000001';
        `);
        const jobRes = await runDispatchJob(
          {
            supabase: makePgSupabaseAdapter(pool),
            zonedToUtc: (localIso, tz) => fromZonedTime(localIso, tz),
            now: () => new Date(),
            sendUserPush: async () => ({ sent: 0, failed: 0, readError: true, updateErrors: 0, lastError: 'push_subscriptions_read_error', hasActiveSubs: true }),
          },
          'dispatch',
        );
        assert.equal(jobRes.body.status, 'partial_failure');
        await pool.query(`update public.notification_preferences set lifestyle_enabled = false where user_id = 'a0000000-0000-0000-0000-000000000001'`);
      });

      // Test 10 (L4): 8 consecutive result-save failures -> at most 4 sends! Push+save fail once -> retries!
      await test('L4: 8 consecutive save failures send at most 4 times; push+save failure stays retryable', async () => {
        const medId = 'c0000000-0000-0000-0000-000000000010';
        const slot = new Date(Date.now() - 5 * 60_000).toISOString();
        await pool.query(
          `insert into public.medicines (id, owner_user_id, patient_profile_id, name, dosage, times_of_day, days_of_week, start_date, status, next_run_at)
           values ($1, 'a0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'Cap Med', '1 tab', array['08:00'], array[0,1,2,3,4,5,6]::smallint[], '2026-01-01', 'active', $2)`,
          [medId, slot],
        );
        let sends = 0;
        for (let i = 0; i < 8; i++) {
          await pool.query(`update public.dose_logs set next_retry_at = now() - interval '1 minute', claimed_at = null where medicine_id = $1`, [medId]);
          await pool.query(`update public.medicines set dispatch_claimed_at = null where id = $1`, [medId]);
          await runDispatchJob(
            {
              supabase: makePgSupabaseAdapter(pool, {
                shouldFail: (op, tbl) => op === 'update' && tbl === 'dose_logs' && i === 0 && false,
                beforeExec: async (op, tbl, payload) => {
                  if (op === 'update' && tbl === 'dose_logs' && payload?.delivery_status === 'sent') {
                    // Simulate failing result save AFTER push succeeded!
                    throw new Error('simulated post-send result save failure');
                  }
                },
              }),
              zonedToUtc: (localIso, tz) => fromZonedTime(localIso, tz),
              now: () => new Date(),
              sendUserPush: async () => {
                sends += 1;
                return { sent: 1, failed: 0, readError: false, updateErrors: 0, lastError: null, hasActiveSubs: true };
              },
            },
            'dispatch',
          );
        }
        assert.equal(sends <= 4, true, `L4 violated: sent ${sends} times across 8 runs (max 4!)`);

        // Both push AND result save fail once -> dose stays retry_scheduled with next_retry_at!
        const med2 = 'c0000000-0000-0000-0000-000000000011';
        await pool.query(
          `insert into public.medicines (id, owner_user_id, patient_profile_id, name, dosage, times_of_day, days_of_week, start_date, status, next_run_at)
           values ($1, 'a0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'Retry Both Fail', '1 tab', array['08:00'], array[0,1,2,3,4,5,6]::smallint[], '2026-01-01', 'active', now() - interval '2 minutes')`,
          [med2],
        );
        await runDispatchJob(
          {
            supabase: makePgSupabaseAdapter(pool, {
              beforeExec: async (op, tbl, payload) => {
                if (op === 'update' && tbl === 'dose_logs' && payload?.last_delivery_error === 'HTTP 503') {
                  throw new Error('simulated result save failure');
                }
              },
            }),
            zonedToUtc: (localIso, tz) => fromZonedTime(localIso, tz),
            now: () => new Date(),
            sendUserPush: async () => ({ sent: 0, failed: 1, readError: false, updateErrors: 0, lastError: 'HTTP 503', hasActiveSubs: true }),
          },
          'dispatch',
        );
        const dl2 = (await pool.query(`select delivery_status, next_retry_at, delivery_attempts from public.dose_logs where medicine_id = $1`, [med2])).rows[0];
        assert.equal(dl2.delivery_status, 'retry_scheduled');
        assert.ok(dl2.next_retry_at, 'next_retry_at must remain scheduled even when post-send save failed!');
        assert.equal(dl2.delivery_attempts, 1);
      });

      // Test 11 (L5): Follow-up waits 30m from last_sent_at (NOT created_at); NULL last_sent_at ignored!
      await test('L5: Follow-up measures 30m from last_sent_at; older NULL rows ignored; max 1 accepted', async () => {
        const medId = 'c0000000-0000-0000-0000-000000000012';
        await pool.query(
          `insert into public.medicines (id, owner_user_id, patient_profile_id, name, dosage, times_of_day, days_of_week, start_date, status, next_run_at)
           values ($1, 'a0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'FU Med', '1 tab', array['08:00'], array[0,1,2,3,4,5,6]::smallint[], '2026-01-01', 'active', now() + interval '1 day')`,
          [medId],
        );
        // Legacy row created 65m ago, last_sent_at NULL -> MUST NOT trigger follow-up!
        await pool.query(
          `insert into public.dose_logs (owner_user_id, patient_profile_id, medicine_id, scheduled_for, status, delivery_status, created_at, last_sent_at)
           values ('a0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', $1, now() - interval '65 minutes', 'unconfirmed', 'sent', now() - interval '65 minutes', null)`,
          [medId],
        );
        // Retry accepted just NOW (65m after dose!) -> NO follow-up yet!
        await pool.query(
          `insert into public.dose_logs (owner_user_id, patient_profile_id, medicine_id, scheduled_for, status, delivery_status, created_at, last_sent_at)
           values ('a0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', $1, now() - interval '60 minutes', 'unconfirmed', 'sent', now() - interval '65 minutes', now())`,
          [medId],
        );
        let fuSends = 0;
        await runDispatchJob(
          {
            supabase: makePgSupabaseAdapter(pool),
            zonedToUtc: (localIso, tz) => fromZonedTime(localIso, tz),
            now: () => new Date(),
            sendUserPush: async () => { fuSends += 1; return { sent: 1, failed: 0, readError: false, updateErrors: 0, lastError: null, hasActiveSubs: true }; },
          },
          'dispatch',
        );
        assert.equal(fuSends, 0, 'No follow-up immediately after retry accepted or for NULL last_sent_at');

        // Advance last_sent_at to 31m ago -> exactly 1 follow-up fires!
        await pool.query(
          `update public.dose_logs set last_sent_at = now() - interval '31 minutes', claimed_at = null where medicine_id = $1 and last_sent_at is not null`,
          [medId],
        );
        await runDispatchJob(
          {
            supabase: makePgSupabaseAdapter(pool),
            zonedToUtc: (localIso, tz) => fromZonedTime(localIso, tz),
            now: () => new Date(),
            sendUserPush: async () => { fuSends += 1; return { sent: 1, failed: 0, readError: false, updateErrors: 0, lastError: null, hasActiveSubs: true }; },
          },
          'dispatch',
        );
        assert.equal(fuSends, 1, 'Exactly one follow-up must fire 30m after last_sent_at');

        // Run a SECOND time -> still 1 (never repeats accepted follow-up!)
        await pool.query(`update public.dose_logs set claimed_at = null where medicine_id = $1`, [medId]);
        await runDispatchJob(
          {
            supabase: makePgSupabaseAdapter(pool),
            zonedToUtc: (localIso, tz) => fromZonedTime(localIso, tz),
            now: () => new Date(),
            sendUserPush: async () => { fuSends += 1; return { sent: 1, failed: 0, readError: false, updateErrors: 0, lastError: null, hasActiveSubs: true }; },
          },
          'dispatch',
        );
        assert.equal(fuSends, 1, 'L5: Accepted follow-up must NEVER send a second time');

        // Paused medicine follow-up must NOT send!
        await pool.query(`update public.medicines set status = 'paused' where id = $1`, [medId]);
        await pool.query(`update public.dose_logs set followup_sent_at = null, claimed_at = null where medicine_id = $1 and last_sent_at is not null`, [medId]);
        await runDispatchJob(
          {
            supabase: makePgSupabaseAdapter(pool),
            zonedToUtc: (localIso, tz) => fromZonedTime(localIso, tz),
            now: () => new Date(),
            sendUserPush: async () => { fuSends += 1; return { sent: 1, failed: 0, readError: false, updateErrors: 0, lastError: null, hasActiveSubs: true }; },
          },
          'dispatch',
        );
        assert.equal(fuSends, 1, 'L5: Paused medicine must NEVER receive a follow-up push');
      });

      // Test 12 (L6 + L14): 300 queued files drain cleanly; permanently failed stays degraded; active file untouched!
      await test('L6 & L14: 300 queued files clear across batches; active file untouched; permanent failure prevents succeeded', async () => {
        await pool.query(`delete from public.storage_deletion_queue`);
        // Queue 300 items
        await pool.query(`
          insert into public.storage_deletion_queue (bucket, storage_key, status)
          select 'medical-records', 'a0000000-0000-0000-0000-000000000001/b0000000-0000-0000-0000-000000000001/' || gen_random_uuid()::text || '.pdf', 'pending'
          from generate_series(1, 300);
        `);
        // Add 1 active medical_files row + queue its exact key (L14!)
        const activeKey = 'a0000000-0000-0000-0000-000000000001/b0000000-0000-0000-0000-000000000001/99999999-9999-9999-9999-999999999999.pdf';
        await pool.query(`
          insert into public.folders (id, owner_user_id, patient_profile_id, name)
          values ('f0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'Active Folder')
        `);
        await pool.query(`
          insert into public.medical_files (id, owner_user_id, patient_profile_id, folder_id, original_name, display_name, mime_type, size_bytes, storage_key, upload_state)
          values ('99999999-9999-9999-9999-999999999999', 'a0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-000000000001', 'keep.pdf', 'keep.pdf', 'application/pdf', 100, $1, 'active')
        `, [activeKey]);
        await pool.query(`insert into public.storage_deletion_queue (bucket, storage_key, status) values ('medical-records', $1, 'pending')`, [activeKey]);
        // Add 1 permanently failed item (L6)
        await pool.query(`
          insert into public.storage_deletion_queue (bucket, storage_key, status, attempts, max_attempts)
          values ('medical-records', 'a0000000-0000-0000-0000-000000000001/b0000000-0000-0000-0000-000000000001/88888888-8888-8888-8888-888888888888.pdf', 'failed', 10, 10);
        `);

        const removedKeys = [];
        const res = await runDispatchJob(
          {
            supabase: makePgSupabaseAdapter(pool, {
              onStorageRemove: async (_b, keys) => {
                removedKeys.push(...keys);
                return { data: keys, error: null };
              },
            }),
            zonedToUtc: (localIso, tz) => fromZonedTime(localIso, tz),
            now: () => new Date(),
            sendUserPush: async () => ({ sent: 0, failed: 0, readError: false, updateErrors: 0, lastError: null, hasActiveSubs: false }),
          },
          'purge',
        );
        assert.equal(res.body.queuedDeleted, 300, 'All 300 queued files must clear in one multi-batch purge run');
        assert.equal(res.body.skippedActiveRefs, 1, 'L14: active file must be skipped');
        assert.equal(removedKeys.includes(activeKey), false, 'L14: active file blob MUST NOT be removed!');
        assert.equal(res.body.permanentlyFailedItems, 1, 'L6: permanently failed item must be reported');
        assert.equal(res.body.remainingQueueItems, 0);
        assert.equal(res.body.status, 'partial_failure', 'L6: permanent failure must NEVER report succeeded');
      });

      // Test 13: defaultSendUserPush returns hasActiveSubs: false when all subscriptions are revoked or invalid
      await test('Revoked or invalid push subscriptions return hasActiveSubs: false', async () => {
        const revSessionId = 'e0000000-0000-0000-0000-000000000001';
        const liveSessionId = 'e0000000-0000-0000-0000-000000000002';
        await pool.query(`
          insert into public.device_sessions (id, user_id, auth_session_id, device_label, revoked_at, expires_at)
          values
            ('${revSessionId}', 'a0000000-0000-0000-0000-000000000001', 'auth-rev-1', 'Old Phone', now() - interval '5 minutes', now() + interval '10 days'),
            ('${liveSessionId}', 'a0000000-0000-0000-0000-000000000001', 'auth-live-1', 'Laptop', null, now() + interval '10 days');
          insert into public.push_subscriptions (user_id, device_session_id, endpoint, p256dh, auth, is_active)
          values
            ('a0000000-0000-0000-0000-000000000001', '${revSessionId}', 'https://fcm.googleapis.com/fcm/send/revoked-1', 'p256dh-key-1', 'auth-key-1', true),
            ('a0000000-0000-0000-0000-000000000001', '${liveSessionId}', 'https://evil.example.invalid/push', 'p256dh-key-2', 'auth-key-2', true);
        `);

        let rawSent = 0;
        const res = await defaultSendUserPush(
          makePgSupabaseAdapter(pool),
          'a0000000-0000-0000-0000-000000000001',
          { title: 'T', body: 'B', tag: 'tag', url: '/medicines', category: 'medicine' },
          async () => { rawSent += 1; },
          new Date().toISOString(),
          true,
        );
        assert.equal(rawSent, 0, 'Must not send to revoked session or disallowed endpoint');
        assert.equal(res.hasActiveSubs, false, 'Must report hasActiveSubs: false when every sub is revoked/invalid');
        assert.equal(res.sent, 0);
        assert.equal(res.failed, 0);
      });

      // Test 14: dispatch-notifications wrapper uses current time (not request start time) for device session expiry check
      await test('dispatch-notifications passes current time (not captured start time) to defaultSendUserPush', async () => {
        const idxSrc = fs.readFileSync(path.join(REPO_ROOT, 'supabase/functions/dispatch-notifications/index.ts'), 'utf8');
        assert.equal(
          /\bconst\s+now\s*=\s*new\s+Date\s*\(\)/.test(idxSrc),
          false,
          'index.ts must not capture a single request-start now timestamp',
        );
        assert.equal(
          /defaultSendUserPush\([\s\S]*?new\s+Date\(\)\.toISOString\(\)/.test(idxSrc),
          true,
          'index.ts must pass new Date().toISOString() per push call',
        );
      });

      // Test 15: outageMissedCount counts ONLY newly inserted outage_missed rows (skips existing duplicates)
      await test('Outage > 4h: outageMissedCount counts only newly inserted rows', async () => {
        const medId = 'c0000000-0000-0000-0000-000000000015';
        const slot1 = fromZonedTime('2026-12-23T08:00:00', 'Asia/Kolkata');
        const slot2 = fromZonedTime('2026-12-24T08:00:00', 'Asia/Kolkata');
        const fakeNow = fromZonedTime('2026-12-25T10:00:00', 'Asia/Kolkata');
        await pool.query(
          `insert into public.medicines (id, owner_user_id, patient_profile_id, name, dosage, times_of_day, days_of_week, start_date, status, next_run_at)
           values ($1, 'a0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'Outage Dup Med', '1 tab', array['08:00'], array[0,1,2,3,4,5,6]::smallint[], '2026-01-01', 'active', $2);`,
          [medId, slot1.toISOString()],
        );
        // Pre-insert slot1 as already recorded (Taken)
        await pool.query(
          `insert into public.dose_logs (owner_user_id, patient_profile_id, medicine_id, scheduled_for, status, delivery_status, responded_at)
           values ('a0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', $1, $2, 'taken', 'in_app_only', now())`,
          [medId, slot1.toISOString()],
        );
        const res = await runDispatchJob(
          {
            supabase: makePgSupabaseAdapter(pool),
            zonedToUtc: (localIso, tz) => fromZonedTime(localIso, tz),
            now: () => fakeNow,
            sendUserPush: async () => ({ sent: 0, failed: 0, readError: false, updateErrors: 0, lastError: null, hasActiveSubs: false }),
          },
          'dispatch',
        );
        assert.equal(res.body.outageMissedCount, 1, 'Only slot2 was inserted; existing slot1 must not be counted');
        const rows = (await pool.query(`select scheduled_for, status, delivery_status from public.dose_logs where medicine_id = $1 order by scheduled_for asc`, [medId])).rows;
        assert.equal(rows.length, 2);
        assert.equal(rows[0].status, 'taken', 'Existing taken row must remain untouched');
        assert.equal(new Date(rows[1].scheduled_for).toISOString(), slot2.toISOString());
        assert.equal(rows[1].delivery_status, 'outage_missed');
      });
    } finally {
      await pool.end();
    }
  } finally {
    await pgEnv.stop();
    fs.rmSync(OUT_DIR, { recursive: true, force: true });
  }

  console.log(`\nReminder & purge handler PG17 suite: ${passed} passed, ${failed} failed.`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
