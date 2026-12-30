/**
 * Local-only PostgreSQL 17 harness using embedded-postgres.
 * Hard Rule #2: Strictly refuses any host other than localhost, 127.0.0.1, or ::1.
 * Installs minimal stand-ins for Supabase's auth, storage, cron, net, and vault schemas.
 * Stand-ins are ONLY for local testing — live Supabase behaviour must still be verified
 * later on a disposable Supabase project.
 */
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import net from 'node:net';
import { execSync } from 'node:child_process';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';

const ALLOWED_LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

export function assertLocalDatabaseHost(host) {
  const normalized = String(host || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!ALLOWED_LOCAL_HOSTS.has(normalized)) {
    throw new Error(
      `REFUSED: Database host "${host}" is not allowed. Only localhost, 127.0.0.1, or ::1 are permitted.`,
    );
  }
}

export function assertLocalConnectionUrl(connectionUrl) {
  const parsed = new URL(connectionUrl);
  assertLocalDatabaseHost(parsed.hostname);
}

async function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      server.close(() => resolve(addr.port));
    });
    server.on('error', reject);
  });
}

export function readMigrationFiles(repoRoot) {
  const dir = path.join(repoRoot, 'supabase', 'migrations');
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .map((file) => ({
      file,
      sql: fs.readFileSync(path.join(dir, file), 'utf8'),
    }));
}

export function readOriginal004FromGit(repoRoot) {
  return execSync(
    'git show 98a670e:supabase/migrations/20261225000001_stage1_security_and_reliability.sql',
    { cwd: repoRoot, encoding: 'utf8' },
  );
}

export function readBroken005FromGit(repoRoot) {
  return execSync(
    'git show 172829e:supabase/migrations/20261225000002_stage1_corrections.sql',
    { cwd: repoRoot, encoding: 'utf8' },
  );
}

/**
 * Stand-in DDL replacing Supabase-managed extensions/schemas (auth, storage,
 * pg_cron, pg_net, vault) so real PostgreSQL 17 can execute migrations verbatim.
 */
export const SUPABASE_STANDIN_SQL = `
do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
do $$ begin create role service_role nologin bypassrls; exception when duplicate_object then null; end $$;
do $$ begin create role supabase_auth_admin nologin; exception when duplicate_object then null; end $$;

create schema if not exists auth;
create table if not exists auth.users (
  id uuid primary key,
  email text,
  encrypted_password text,
  email_confirmed_at timestamptz,
  raw_app_meta_data jsonb default '{}'::jsonb,
  raw_user_meta_data jsonb default '{}'::jsonb,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create table if not exists auth.mfa_factors (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  factor_type text not null,
  status text not null,
  friendly_name text,
  secret text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create or replace function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb;
$$;
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(auth.jwt() ->> 'sub', '')::uuid;
$$;
grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.jwt() to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;

create schema if not exists storage;
create table if not exists storage.buckets (
  id text primary key,
  name text not null,
  public boolean not null default false,
  file_size_limit bigint,
  allowed_mime_types text[]
);
create table if not exists storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text not null references storage.buckets(id),
  name text not null,
  owner uuid,
  created_at timestamptz default now(),
  unique (bucket_id, name)
);
alter table storage.objects enable row level security;
create or replace function storage.foldername(name text) returns text[] language sql immutable as $$
  select string_to_array(regexp_replace(name, '/[^/]*$', ''), '/');
$$;
grant usage on schema storage to anon, authenticated, service_role;
grant all on all tables in schema storage to service_role;
grant select, insert, update, delete on storage.objects to authenticated;

create schema if not exists cron;
create table if not exists cron.job (
  jobid bigserial primary key,
  jobname text unique,
  schedule text,
  command text
);
create or replace function cron.schedule(p_name text, p_schedule text, p_command text)
returns bigint language plpgsql as $$
declare v_id bigint;
begin
  insert into cron.job (jobname, schedule, command) values (p_name, p_schedule, p_command)
  on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command
  returning jobid into v_id;
  return v_id;
end; $$;
create or replace function cron.unschedule(p_name text) returns boolean language plpgsql as $$
begin
  delete from cron.job where jobname = p_name;
  return found;
end; $$;

create schema if not exists net;
create or replace function net.http_post(url text, headers jsonb default '{}'::jsonb, body jsonb default '{}'::jsonb)
returns bigint language sql as $$ select 1::bigint; $$;

create schema if not exists vault;
create table if not exists vault.decrypted_secrets (
  id uuid primary key default gen_random_uuid(),
  name text unique not null,
  decrypted_secret text not null
);

grant usage on schema public to anon, authenticated, service_role;
`;

export function stripSupabaseExtensions(sql) {
  return sql
    .replace(/create\s+extension\s+if\s+not\s+exists\s+pg_cron\s*;/gi, '-- [stand-in] pg_cron')
    .replace(/create\s+extension\s+if\s+not\s+exists\s+pg_net\s*;/gi, '-- [stand-in] pg_net');
}

export async function startLocalPostgres() {
  const port = await getFreePort();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mnx-pg17-'));
  const pgServer = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: 'postgres',
    password: 'local_test_password',
    port,
    persistent: false,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    onLog: () => {},
    onError: () => {},
  });

  await pgServer.initialise();
  await pgServer.start();

  const host = '127.0.0.1';
  assertLocalDatabaseHost(host);

  const baseConfig = {
    host,
    port,
    user: 'postgres',
    password: 'local_test_password',
    database: 'postgres',
  };

  async function withAdminClient(dbName, fn) {
    assertLocalDatabaseHost(baseConfig.host);
    const client = new pg.Client({ ...baseConfig, database: dbName });
    await client.connect();
    try {
      return await fn(client);
    } finally {
      await client.end().catch(() => {});
    }
  }

  async function createDisposableDb(dbName) {
    if (!/^[a-z0-9_]+$/.test(dbName)) {
      throw new Error(`Invalid test db name: ${dbName}`);
    }
    await withAdminClient('postgres', async (c) => {
      await c.query(`drop database if exists ${dbName} with (force)`);
      await c.query(`create database ${dbName}`);
    });
    await withAdminClient(dbName, async (c) => {
      await c.query('create extension if not exists pgcrypto');
      await c.query(SUPABASE_STANDIN_SQL);
    });
    return {
      dbName,
      config: { ...baseConfig, database: dbName },
      url: `postgresql://${baseConfig.user}:${baseConfig.password}@${host}:${port}/${dbName}`,
      async withClient(fn) {
        return withAdminClient(dbName, fn);
      },
      async pool(max = 12) {
        assertLocalDatabaseHost(host);
        const pool = new pg.Pool({ ...baseConfig, database: dbName, max });
        // pool.end() can resolve before its sockets close; ignore only that late shutdown notice.
        pool.on('error', (err) => {
          if (pool.ending && err.code === '57P01') return;
          throw err;
        });
        return pool;
      },
    };
  }

  async function stop() {
    const proc = pgServer.process;
    if (proc && proc.exitCode === null && proc.signalCode === null) {
      if (process.platform === 'win32') {
        // Avoid embedded-postgres's Windows stop() which spawns an unmanaged taskkill
        // child and leaves stdio Socket handles keeping Node's event loop alive.
        await new Promise((resolve) => {
          let settled = false;
          const done = () => {
            if (settled) return;
            settled = true;
            resolve();
          };
          proc.once('exit', done);
          const timer = setTimeout(done, 3000);
          timer.unref?.();
          try {
            proc.kill();
          } catch {
            clearTimeout(timer);
            done();
          }
        });
      } else {
        await Promise.race([
          pgServer.stop().catch(() => {}),
          new Promise((resolve) => {
            const timer = setTimeout(resolve, 3000);
            timer.unref?.();
          }),
        ]);
      }
    }
    if (proc) {
      try {
        proc.stdout?.destroy();
        proc.stderr?.destroy();
        proc.stdin?.destroy();
        proc.removeAllListeners?.();
        proc.unref?.();
      } catch {
        // ignore handle cleanup errors
      }
    }
    pgServer.process = undefined;
    try {
      fs.rmSync(dataDir, { recursive: true, force: true });
    } catch {
      // ignore Windows handle release race
    }
  }

  return { host, port, baseConfig, createDisposableDb, withAdminClient, stop };
}

/**
 * Runs a single SQL migration file cleanly in its own transaction if it doesn't
 * already wrap itself in BEGIN ... COMMIT.
 */
export async function applyMigrationInTx(client, sql) {
  const cleaned = stripSupabaseExtensions(sql);
  const alreadyWrapped = /^\s*begin\s*;/im.test(cleaned.replace(/--.*$/gm, '').trim());
  const hasAlterTypeAddValue = /alter\s+type\s+.*\s+add\s+value/i.test(cleaned);
  if (alreadyWrapped || hasAlterTypeAddValue) {
    // PG allows ALTER TYPE ... ADD VALUE inside a transaction as long as the new
    // enum value is not used in the same transaction; wrap non-wrapped safely too.
    if (alreadyWrapped) {
      await client.query(cleaned);
    } else {
      await client.query('begin');
      try {
        await client.query(cleaned);
        await client.query('commit');
      } catch (err) {
        await client.query('rollback').catch(() => {});
        throw err;
      }
    }
    return;
  }
  await client.query('begin');
  try {
    await client.query(cleaned);
    await client.query('commit');
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  }
}
