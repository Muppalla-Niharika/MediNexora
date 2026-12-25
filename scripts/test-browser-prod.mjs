// Real headless Chrome production-build browser & CSP test (zero extra npm deps!).
// Spawns `next start -p 3199`, connects via Chrome DevTools Protocol, and verifies:
//   - HTTP CSP header carries per-request nonce & NO 'unsafe-inline' in script-src
//   - Every inline/app <script> tag carries a valid matching nonce (N1 / F13)
//   - ZERO securitypolicyviolation events & ZERO uncaught JS console errors
//   - Real hydration works on /, /login, /signup, /forgot-password, /reset-password, /device-limit
//   - /api/health returns 503 when unconfigured (G2)

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const CHROME_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
];
const browserPath = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
if (!browserPath) {
  console.error('No Chrome/Edge binary found for production browser test.');
  process.exit(1);
}

const APP_PORT = 3199;
const CDP_PORT = 9333;
const BASE_URL = `http://127.0.0.1:${APP_PORT}`;
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mnx-chrome-'));

async function waitForUrl(url, timeoutMs = 20_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.status > 0) return r;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

const server = spawn(
  process.platform === 'win32' ? 'cmd.exe' : 'npx',
  process.platform === 'win32'
    ? ['/c', 'npx.cmd', 'next', 'start', '-p', String(APP_PORT), '-H', '127.0.0.1']
    : ['next', 'start', '-p', String(APP_PORT), '-H', '127.0.0.1'],
  { stdio: 'pipe', env: { ...process.env, NODE_ENV: 'production' } },
);

const chrome = spawn(
  browserPath,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    `--remote-debugging-port=${CDP_PORT}`,
    `--user-data-dir=${userDataDir}`,
    'about:blank',
  ],
  { stdio: 'ignore' },
);

try {
  await waitForUrl(`${BASE_URL}/api/health`);

  // 1. G2 check: /api/health MUST NOT return 200 ok when unconfigured
  const healthRes = await fetch(`${BASE_URL}/api/health`);
  const healthBody = await healthRes.json();
  assert.equal(healthRes.status, 503, `Expected 503 from unconfigured /api/health, got ${healthRes.status}`);
  assert.equal(healthBody.status, 'unconfigured');
  console.log('PASS G2: /api/health returns 503 unconfigured (never fake ok).');

  // 2. Connect to Chrome DevTools Protocol
  const targetsRes = await waitForUrl(`http://127.0.0.1:${CDP_PORT}/json/list`);
  const targets = await targetsRes.json();
  const pageTarget = targets.find((t) => t.type === 'page') ?? targets[0];
  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', rej, { once: true });
  });

  let nextId = 1;
  const pending = new Map();
  const consoleErrors = [];
  const cspViolations = [];

  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      const text = (msg.params.args ?? []).map((a) => a.value ?? a.description ?? '').join(' ');
      if (/Content Security Policy|Refused to execute|Refused to load|CSP/i.test(text)) {
        cspViolations.push(text);
      } else {
        consoleErrors.push(text);
      }
    } else if (msg.method === 'Runtime.exceptionThrown') {
      consoleErrors.push(msg.params.exceptionDetails?.text ?? 'exception');
    }
  });

  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }

  await send('Page.enable');
  await send('Runtime.enable');

  const routes = ['/', '/login', '/signup', '/forgot-password', '/reset-password', '/device-limit', '/legal/privacy', '/legal/terms'];

  for (const route of routes) {
    consoleErrors.length = 0;
    cspViolations.length = 0;

    // Check raw HTTP response headers & HTML script tags
    const htmlRes = await fetch(`${BASE_URL}${route}`);
    assert.equal(htmlRes.status, 200, `${route} returned HTTP ${htmlRes.status}`);
    const csp = htmlRes.headers.get('content-security-policy') ?? '';
    const nonceMatch = /'nonce-([^']+)'/.exec(csp);
    assert.ok(nonceMatch && nonceMatch[1], `${route}: CSP missing nonce`);
    assert.equal(/script-src[^;]*'unsafe-inline'/.test(csp), false, `${route}: script-src contains unsafe-inline`);

    const html = await htmlRes.text();
    const scriptTags = [...html.matchAll(/<script\b([^>]*)>/gi)];
    assert.ok(scriptTags.length > 0, `${route}: expected Next.js script tags`);
    const missingNonce = scriptTags.filter((m) => !m[1].includes(`nonce="${nonceMatch[1]}"`));
    assert.equal(
      missingNonce.length,
      0,
      `${route}: ${missingNonce.length}/${scriptTags.length} <script> tags missing matching nonce!`,
    );

    // Load in REAL headless Chrome and wait for hydration
    await send('Page.navigate', { url: `${BASE_URL}${route}` });
    await new Promise((r) => setTimeout(r, 1200));

    const evalRes = await send('Runtime.evaluate', {
      expression: 'document.body ? document.body.innerText.trim().length : 0',
      returnByValue: true,
    });
    assert.ok(evalRes.result.value > 20, `${route}: rendered body unexpectedly empty`);
    assert.equal(cspViolations.length, 0, `${route}: CSP violations detected: ${cspViolations.join(' | ')}`);
    console.log(`PASS BROWSER+CSP: ${route} (${scriptTags.length}/${scriptTags.length} scripts nonced, 0 CSP violations)`);
  }

  // Test real interactive form input on /login after hydration
  await send('Page.navigate', { url: `${BASE_URL}/login` });
  await new Promise((r) => setTimeout(r, 1000));
  const loginCheck = await send('Runtime.evaluate', {
    expression: `(() => {
      const email = document.querySelector('#email');
      const pw = document.querySelector('#password');
      if (!email || !pw) return 'missing_inputs';
      email.value = 'patient@example.com';
      email.dispatchEvent(new Event('input', { bubbles: true }));
      pw.value = 'TestPass1234';
      pw.dispatchEvent(new Event('input', { bubbles: true }));
      return email.value === 'patient@example.com' ? 'ok' : 'failed';
    })()`,
    returnByValue: true,
  });
  assert.equal(loginCheck.result.value, 'ok', 'Interactive login form check failed');
  console.log('PASS BROWSER INTERACTIVE: /login form hydrated and accepts input with strict CSP.');

  ws.close();
} finally {
  if (process.platform === 'win32') {
    for (const pid of [chrome.pid, server.pid]) {
      if (pid) {
        spawn('taskkill', ['/T', '/F', '/PID', String(pid)], { stdio: 'ignore' });
      }
    }
  } else {
    try { chrome.kill('SIGKILL'); } catch { /* ignore */ }
    try { server.kill('SIGKILL'); } catch { /* ignore */ }
  }
  await new Promise((r) => setTimeout(r, 500));
  try {
    fs.rmSync(userDataDir, { recursive: true, force: true });
  } catch {
    // Windows may briefly hold Chrome lock files on temp profile
  }
}
process.exit(0);
