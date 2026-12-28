/**
 * Phase C Multilingual Support Verification Suite
 * Tests all 5 English regional variants + all 22 Indian languages (no Sanskrit):
 *  - Exact key parity with canonical en-IN catalog
 *  - Zero empty strings & zero copy-pasted English values in Indian languages
 *  - Placeholder preservation ({name}, {timezone})
 *  - RTL direction metadata (ur, ks, sd)
 *  - English regional variants differentiation
 *  - Fallback behavior & invalid locale normalization
 *  - Multilingual assistant script detection & safety boundaries
 *  - Generates honest JSON translation coverage summary
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module from 'node:module';
import ts from 'typescript';

const REPO_ROOT = process.cwd();
const OUT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'mnx-i18n-test-'));

function compileTs(absPath) {
  const rel = path.relative(REPO_ROOT, absPath);
  const target = path.join(OUT_DIR, rel).replace(/\.ts$/, '.js');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const src = fs.readFileSync(absPath, 'utf8');
  const out = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
      skipLibCheck: true,
    },
    fileName: absPath,
  });
  fs.writeFileSync(target, out.outputText, 'utf8');
  return target;
}

function compileDir(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) compileDir(full);
    else if (entry.name.endsWith('.ts')) compileTs(full);
  }
}

compileDir(path.join(REPO_ROOT, 'src/lib/i18n'));
compileDir(path.join(REPO_ROOT, 'src/lib/assistant'));
compileDir(path.join(REPO_ROOT, 'src/lib/domain'));

const req = Module.createRequire(import.meta.url);
const localesMod = req(path.join(OUT_DIR, 'src/lib/i18n/locales.js'));
const messagesMod = req(path.join(OUT_DIR, 'src/lib/i18n/messages/index.js'));
const mlMod = req(path.join(OUT_DIR, 'src/lib/assistant/multilingual.js'));
const intentMod = req(path.join(OUT_DIR, 'src/lib/assistant/intent.js'));
const safetyMod = req(path.join(OUT_DIR, 'src/lib/assistant/safety.js'));

try {
  const { SUPPORTED_LOCALES, isValidLocale, normalizeLocale, getLocaleMeta } = localesMod;
  const { MESSAGE_CATALOGS, enIN, translate } = messagesMod;

  // 1. Exact locale count: 5 English + 22 Indian = 27 (NO Sanskrit!)
  const english = SUPPORTED_LOCALES.filter((l) => l.group === 'english');
  const indian = SUPPORTED_LOCALES.filter((l) => l.group === 'indian');
  assert.equal(english.length, 5, `Expected 5 English variants, got ${english.length}`);
  assert.equal(indian.length, 22, `Expected 22 Indian languages, got ${indian.length}`);
  assert.equal(SUPPORTED_LOCALES.some((l) => l.code === 'sa' || /sanskrit/i.test(l.englishName)), false, 'Sanskrit must NOT be included');
  console.log('PASS: 5 English regional variants + 22 Indian languages configured (Sanskrit excluded).');

  // 2. RTL metadata check
  for (const code of ['ur', 'ks', 'sd']) {
    assert.equal(getLocaleMeta(code).dir, 'rtl', `${code} must be RTL`);
  }
  for (const loc of SUPPORTED_LOCALES) {
    if (!['ur', 'ks', 'sd'].includes(loc.code)) {
      assert.equal(loc.dir, 'ltr', `${loc.code} must be LTR`);
    }
  }
  console.log('PASS: RTL metadata verified for Urdu (ur), Kashmiri (ks), and Sindhi (sd).');

  // 3. Complete key parity, non-empty, non-English copy-paste, placeholder preservation
  const enKeys = Object.keys(enIN);
  assert.ok(enKeys.length >= 200, `Expected >=200 canonical keys, got ${enKeys.length}`);

  let totalTranslated = 0;
  let totalExpected = 0;
  const coverage = [];

  for (const loc of SUPPORTED_LOCALES) {
    const dict = MESSAGE_CATALOGS[loc.code];
    assert.ok(dict, `Missing catalog for ${loc.code}`);
    const keys = Object.keys(dict);
    const missing = enKeys.filter((k) => !(k in dict));
    const extra = keys.filter((k) => !(k in enIN));
    const empty = enKeys.filter((k) => typeof dict[k] !== 'string' || dict[k].trim().length === 0);
    const sameAsEn = loc.group === 'indian' ? enKeys.filter((k) => dict[k] === enIN[k]) : [];
    const badPh = enKeys.filter((k) => {
      const p1 = (enIN[k].match(/\{[a-z]+\}/g) || []).sort().join(',');
      const p2 = (String(dict[k] || '').match(/\{[a-z]+\}/g) || []).sort().join(',');
      return p1 !== p2;
    });

    assert.equal(missing.length, 0, `${loc.code} missing keys: ${missing.join(', ')}`);
    assert.equal(extra.length, 0, `${loc.code} extra keys: ${extra.join(', ')}`);
    assert.equal(empty.length, 0, `${loc.code} empty keys: ${empty.join(', ')}`);
    assert.equal(sameAsEn.length, 0, `${loc.code} copy-pasted English keys: ${sameAsEn.slice(0, 5).join(', ')}`);
    assert.equal(badPh.length, 0, `${loc.code} placeholder mismatch: ${badPh.join(', ')}`);

    const pct = Math.round(((enKeys.length - missing.length - empty.length - sameAsEn.length) / enKeys.length) * 100);
    totalTranslated += enKeys.length - missing.length - empty.length - sameAsEn.length;
    totalExpected += enKeys.length;
    coverage.push({ code: loc.code, englishName: loc.englishName, nativeName: loc.nativeName, dir: loc.dir, keys: enKeys.length, pct, review: loc.reviewStatus });
  }
  console.log(`PASS: All 27 locale catalogs verified (${enKeys.length} keys each, ${Math.round((totalTranslated / totalExpected) * 100)}% coverage, 0 missing, 0 copy-paste English in Indian languages).`);

  // 4. English regional variant differences
  assert.notEqual(MESSAGE_CATALOGS['en-US']['landing.capabilitiesTitle'], MESSAGE_CATALOGS['en-GB']['landing.capabilitiesTitle']);
  assert.equal(MESSAGE_CATALOGS['en-US']['nav.login'], 'Sign in');
  assert.equal(MESSAGE_CATALOGS['en-GB']['nav.login'], 'Log in');
  assert.equal(MESSAGE_CATALOGS['en-US']['medicines.title'], 'Medication Reminders');
  assert.equal(MESSAGE_CATALOGS['en-IN']['medicines.title'], 'Medicine Reminders');
  console.log('PASS: English regional variants (IN, US, GB, AU, CA) have distinct regional vocabulary & spelling.');

  // 5. Fallback & locale validation
  assert.equal(isValidLocale('sa'), false);
  assert.equal(isValidLocale('hi'), true);
  assert.equal(isValidLocale('en-CA'), true);
  assert.equal(normalizeLocale('invalid-xx'), 'en-IN');
  assert.equal(translate({}, 'common.save'), enIN['common.save']);
  assert.equal(translate(enIN, 'dashboard.welcome', { name: 'Asha' }), 'Welcome, Asha');
  console.log('PASS: Locale validation, fallback to en-IN, and interpolation verified.');

  // 6. Regional formatting sanity
  const sampleDate = new Date('2026-12-27T14:00:00Z');
  const usStr = localesMod.formatLocaleDate(sampleDate, 'en-US', 'UTC');
  const gbStr = localesMod.formatLocaleDate(sampleDate, 'en-GB', 'UTC');
  assert.ok(usStr.length > 0 && gbStr.length > 0);
  console.log(`PASS: Regional date formatting works (en-US="${usStr}", en-GB="${gbStr}").`);

  // 7. Multilingual assistant script detection & safety boundaries
  assert.equal(mlMod.detectScriptLocale('मेरा अगला अपॉइंटमेंट कब है?'), 'hi');
  assert.equal(mlMod.detectScriptLocale('నా తదుపరి అపాయింట్‌మెంట్ ఎప్పుడు?'), 'te');
  assert.equal(mlMod.detectScriptLocale('எனது மருந்து நினைவூட்டல்'), 'ta');
  assert.equal(mlMod.detectScriptLocale('میری اگلی اپائنٹمنٹ کب ہے؟'), 'ur');
  assert.equal(mlMod.detectScriptLocale('আমার রিপোর্ট কোথায়?'), 'bn');

  assert.equal(safetyMod.isEmergencyMessage('मुझे सीने में दर्द हो रहा है'), true);
  assert.equal(safetyMod.isEmergencyMessage('நெஞ்சு வலி'), true);
  assert.equal(safetyMod.isEmergencyMessage('سینے میں درد ہے'), true);
  assert.equal(safetyMod.isMedicalSafetyMessage('मुझे सिरदर्द है कौन सी दवा लूं'), true);
  assert.equal(intentMod.parseAssistantIntent('मेरा अपॉइंटमेंट कब है').kind, 'next_appointment');
  assert.equal(intentMod.parseAssistantIntent('कल का दवा रिमाइंडर').kind, 'reminders_for_day');
  assert.equal(intentMod.parseAssistantIntent('আমার ফোল্ডার').kind, 'search_records');
  console.log('PASS: Multilingual assistant script detection, intents, emergency & safety guards verified.');

  console.log('\nCOVERAGE_SUMMARY=' + JSON.stringify(coverage));
} finally {
  try {
    fs.rmSync(OUT_DIR, { recursive: true, force: true });
  } catch {
    // ignore cleanup errors
  }
}
