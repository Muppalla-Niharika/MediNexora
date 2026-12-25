/**
 * Section 2.2.5: Freeze migrations 001-006 with line-ending-normalized SHA-256 checksums.
 * Any future database change MUST be added in a new forward-only migration file.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

export const FROZEN_MIGRATION_CHECKSUMS = {
  '20261224000001_initial_schema.sql':
    '3db7bd51a6a756dceb5eb931a050129b8fa2d52ad3aa7256f2c0863ec7ccf858',
  '20261224000002_rls_and_storage.sql':
    'dc8e0ad24105b27eaffbbfe41268ac66f15906783edeabb99e932ba62b7e9817',
  '20261224000003_functions_and_cron.sql':
    '06d5cf34bccc5143ec9efc3202e363df51594b91ac642051dd03aed2971f25d6',
  '20261225000001_stage1_security_and_reliability.sql':
    '9bd00b6761f3d303010ded160177956c2c118bf39aff79005f9073bd09381ad4',
  '20261225000002_stage1_corrections.sql':
    'b207178cfa3877d41ba7184250b473365902274e55cf97cfdb4b59234442a4a0',
  '20261225000003_stage1_final_corrections.sql':
    'd898dd87e701d58c6f01bf926ae9e0d414e4b59dde0dbe69fc89f2003bc66b67',
  '20261225000004_stage1_last_fixes.sql':
    '46d7a76b195e8cb3e3b25278a884affb66804ff899a68c7ebcaeec7a652e28c7',
};

const dir = path.join(process.cwd(), 'supabase', 'migrations');
for (const [file, expected] of Object.entries(FROZEN_MIGRATION_CHECKSUMS)) {
  const fullPath = path.join(dir, file);
  assert.ok(fs.existsSync(fullPath), `Frozen migration missing: ${file}`);
  const content = fs.readFileSync(fullPath, 'utf8').replace(/\r\n/g, '\n');
  const actual = crypto.createHash('sha256').update(content).digest('hex');
  assert.equal(actual, expected, `Frozen migration ${file} was modified! Expected ${expected}, got ${actual}`);
}
console.log(`PASS: All ${Object.keys(FROZEN_MIGRATION_CHECKSUMS).length} frozen migration checksums verified.`);
