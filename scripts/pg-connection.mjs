// Connection settings shared by the backup and restore scripts.
// Any database that is not on this machine must use TLS, whatever the URI says.
import fs from 'node:fs';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);
const SSL_PARAMS = ['ssl', 'sslmode', 'sslcert', 'sslkey', 'sslrootcert', 'uselibpqcompat'];

/**
 * - Local host: plain connection (disposable test databases).
 * - Remote host with BACKUP_DB_CA_FILE: TLS, server certificate fully verified.
 * - Remote host without it: TLS, but the server's identity is not verified (warns).
 */
export function pgConnectionConfig(rawUrl, { caFile = process.env.BACKUP_DB_CA_FILE, warn = console.warn } = {}) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    // Never include the URI in the message: it contains the password.
    throw new Error('The database connection string is not a valid URI.');
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (LOCAL_HOSTS.has(host)) return { connectionString: rawUrl };

  // pg lets URI parameters override the ssl option, so sslmode=disable must be removed.
  for (const p of SSL_PARAMS) url.searchParams.delete(p);
  if (url.searchParams.has('host')) {
    throw new Error('The database connection string must not override the host in its parameters.');
  }

  if (caFile) {
    return {
      connectionString: url.toString(),
      ssl: { rejectUnauthorized: true, ca: fs.readFileSync(caFile, 'utf8') },
    };
  }
  warn(
    'WARNING: Connection is encrypted, but the server certificate is not verified. Set BACKUP_DB_CA_FILE to the database CA certificate to verify it.',
  );
  return { connectionString: url.toString(), ssl: { rejectUnauthorized: false } };
}
