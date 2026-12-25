import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  calculateExactAge,
  isAdult18Plus,
  isMinor0To17,
  isTeen15To17,
} from '../src/lib/domain/age.ts';
import {
  computeNextMedicineRunUtc,
  isWithinQuietHours,
} from '../src/lib/domain/schedule.ts';
import {
  detectMimeFromMagicBytes,
  sanitizeDisplayFileName,
  validateFileSizeForMime,
} from '../src/lib/security/file-validation.ts';
import {
  generatePatientId,
  generateRecoveryCodes,
  hashSecret,
  verifySecret,
} from '../src/lib/security/crypto.ts';

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

// 1. Exact Age Calculation tests (including user's exact Oct/Dec 2007 vs Dec 2026 examples)
test('Age: Oct 2007 on Dec 2026 is 19', () => {
  assert.equal(calculateExactAge('2007-10-15', '2026-12-24'), 19);
});

test('Age: Late Dec 2007 before birthday on Dec 24, 2026 is still 18', () => {
  assert.equal(calculateExactAge('2007-12-29', '2026-12-24'), 18);
});

test('Age: Exact birthday flips on the day itself', () => {
  assert.equal(calculateExactAge('2007-12-24', '2026-12-24'), 19);
});

test('Age: Feb 29 leap-year birthday turns older on Mar 1 in non-leap year', () => {
  assert.equal(calculateExactAge('2008-02-29', '2026-02-28'), 17);
  assert.equal(calculateExactAge('2008-02-29', '2026-03-01'), 18);
});

test('Age boundaries: 18+ adult vs 0-17 minor vs 15-17 teen', () => {
  assert.equal(isAdult18Plus('2000-01-01'), true);
  assert.equal(isAdult18Plus('2012-01-01'), false);
  assert.equal(isMinor0To17('2012-01-01'), true);
  assert.equal(isMinor0To17('2010-01-01'), true);
  assert.equal(isTeen15To17('2010-01-01'), true);
  assert.equal(isTeen15To17('2018-01-01'), false);
});

// 2. Magic-byte validation (blocks SVG/HTML/fake PDFs)
test('File validation accepts valid PDF/JPEG/PNG/WebP headers', () => {
  assert.equal(detectMimeFromMagicBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0, 0, 0, 0])), 'application/pdf');
  assert.equal(detectMimeFromMagicBytes(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])), 'image/jpeg');
  assert.equal(detectMimeFromMagicBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])), 'image/png');
  assert.equal(detectMimeFromMagicBytes(new TextEncoder().encode('RIFFxxxxWEBP')), 'image/webp');
});

test('File validation rejects SVG, HTML, and spoofed extensions', () => {
  assert.equal(detectMimeFromMagicBytes(new TextEncoder().encode('<svg onload=x>')), null);
  assert.equal(detectMimeFromMagicBytes(new TextEncoder().encode('<!DOCTYPE html>')), null);
  assert.equal(detectMimeFromMagicBytes(new TextEncoder().encode('MZ\x90\x00exe_payload')), null);
});

test('File size limits enforced per MIME type', () => {
  assert.equal(validateFileSizeForMime('application/pdf', 10 * 1024 * 1024).ok, true);
  assert.equal(validateFileSizeForMime('application/pdf', 10 * 1024 * 1024 + 1).ok, false);
  assert.equal(validateFileSizeForMime('image/jpeg', 5 * 1024 * 1024).ok, true);
  assert.equal(validateFileSizeForMime('image/jpeg', 5 * 1024 * 1024 + 1).ok, false);
});

test('Display filename sanitizer strips path traversal & control characters', () => {
  assert.equal(sanitizeDisplayFileName('../../etc/passwd'), 'passwd');
  assert.equal(sanitizeDisplayFileName('report<script>.pdf'), 'reportscript.pdf');
});

// 3. Crypto & Patient ID tests
test('CSPRNG Patient ID format and uniqueness across 1,000 IDs', () => {
  const seen = new Set();
  for (let i = 0; i < 1000; i++) {
    const id = generatePatientId();
    assert.match(id, /^MNX-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    seen.add(id);
  }
  assert.equal(seen.size, 1000);
});

test('PIN hashing (scrypt) and recovery codes', () => {
  const hash = hashSecret('482910');
  assert.equal(verifySecret('482910', hash), true);
  assert.equal(verifySecret('000000', hash), false);
  const codes = generateRecoveryCodes(8);
  assert.equal(codes.length, 8);
  assert.match(codes[0], /^[A-F0-9]{5}-[A-F0-9]{5}$/);
});

// 4. Weekly schedule & quiet hours
test('Medicine schedule picks next valid day in Asia/Kolkata', () => {
  // 2026-12-24 is Thursday (day 4). 17:00 UTC = 22:30 IST.
  const next = computeNextMedicineRunUtc({
    now: new Date('2026-12-24T17:00:00Z'),
    timeZone: 'Asia/Kolkata',
    timesOfDay: ['09:00'],
    daysOfWeek: [1, 3, 5], // Mon, Wed, Fri -> Fri Dec 25 at 09:00 IST (03:30 UTC)
    startDate: '2026-12-01',
  });
  assert.equal(next, '2026-12-25T03:30:00.000Z');
});

test('Quiet hours respect overnight sleep window', () => {
  assert.equal(isWithinQuietHours(23 * 60, '07:00', '22:30'), true);
  assert.equal(isWithinQuietHours(6 * 60, '07:00', '22:30'), true);
  assert.equal(isWithinQuietHours(10 * 60, '07:00', '22:30'), false);
});

// 5. Static security scan: service_role / admin client NEVER in client components
test('No client component imports service_role or supabase/admin', () => {
  const srcRoot = path.resolve(process.cwd(), 'src');
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(entry.name)) {
        const content = fs.readFileSync(full, 'utf8');
        if (content.startsWith("'use client'") || content.startsWith('"use client"')) {
          assert.equal(content.includes('SUPABASE_SERVICE_ROLE_KEY'), false, `Leak in ${full}`);
          assert.equal(content.includes('supabase/admin'), false, `Admin import in ${full}`);
        }
      }
    }
  }
  walk(srcRoot);
});

console.log(`\nAll ${passed} security & domain tests passed.`);
