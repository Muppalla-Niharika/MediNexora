// Real headless Chrome/Edge production-build browser & CSP test (zero extra npm deps!).
// Cross-platform binary discovery (Windows, macOS, Linux).
// Spawns `next start -p 3199`, connects via Chrome DevTools Protocol, and verifies:
//   - HTTP CSP header carries per-request nonce & NO 'unsafe-inline' in script-src
//   - Every inline/app <script> tag carries a valid matching nonce (N1 / F13)
//   - ZERO securitypolicyviolation events & ZERO uncaught JS page errors
//   - Submits the real /login form and confirms an HTTP POST to /api/auth/login was sent
//     (proves React really hydrated & executed — cannot pass with JavaScript disabled!)
//   - /api/health returns 503 when unconfigured (G2)

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const CHROME_CANDIDATES = [
  // Windows
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  // macOS
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  // Linux
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/microsoft-edge',
];
const browserPath = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
if (!browserPath) {
  console.error('BLOCKED: No Chrome/Edge/Chromium binary found for production browser test.');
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
  const networkRequests = [];

  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    } else if (msg.method === 'Network.requestWillBeSent') {
      networkRequests.push({
        method: msg.params.request.method,
        url: msg.params.request.url,
      });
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
  await send('Network.enable');

  const routes = ['/', '/emergency', '/login', '/signup', '/forgot-password', '/reset-password', '/device-limit', '/legal/privacy', '/legal/terms'];

  for (const route of routes) {
    consoleErrors.length = 0;
    cspViolations.length = 0;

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

    await send('Page.navigate', { url: `${BASE_URL}${route}` });
    await new Promise((r) => setTimeout(r, 1200));

    const evalRes = await send('Runtime.evaluate', {
      expression: 'document.body ? document.body.innerText.trim().length : 0',
      returnByValue: true,
    });
    assert.ok(evalRes.result.value > 20, `${route}: rendered body unexpectedly empty`);
    assert.equal(cspViolations.length, 0, `${route}: CSP violations detected: ${cspViolations.join(' | ')}`);
    assert.equal(consoleErrors.length, 0, `${route}: JS page/console errors detected: ${consoleErrors.join(' | ')}`);
    console.log(`PASS BROWSER+CSP: ${route} (${scriptTags.length}/${scriptTags.length} scripts nonced, 0 CSP violations, 0 page errors)`);
  }

  // 3. Submit the REAL /login form after hydration and prove POST /api/auth/login fires!
  networkRequests.length = 0;
  consoleErrors.length = 0;
  cspViolations.length = 0;
  await send('Page.navigate', { url: `${BASE_URL}/login` });
  await new Promise((r) => setTimeout(r, 1500));

  await send('Runtime.evaluate', {
    expression: `(() => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      const email = document.querySelector('#email');
      const pw = document.querySelector('#password');
      setter.call(email, 'hydrated-check@example.invalid');
      email.dispatchEvent(new Event('input', { bubbles: true }));
      setter.call(pw, 'TestPass1234');
      pw.dispatchEvent(new Event('input', { bubbles: true }));
      const btn = document.querySelector('button[type="submit"]');
      btn.click();
      return true;
    })()`,
    returnByValue: true,
  });
  await new Promise((r) => setTimeout(r, 1500));

  const loginPost = networkRequests.find(
    (r) => r.method === 'POST' && r.url.endsWith('/api/auth/login'),
  );
  assert.ok(
    loginPost,
    `Login form submit did NOT send POST /api/auth/login (JS may not have hydrated!). Saw: ${JSON.stringify(networkRequests.slice(-10))}`,
  );
  assert.equal(cspViolations.length, 0, `CSP violations on login submit: ${cspViolations.join(' | ')}`);
  console.log('PASS BROWSER INTERACTIVE: /login form hydrated and dispatched real POST /api/auth/login with strict CSP.');

  // 4. L9: /signup has EXACTLY ONE timezone select (#timezone) and submits its chosen value
  networkRequests.length = 0;
  let signupPostBody = null;
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.method === 'Network.requestWillBeSent' && msg.params.request.url.endsWith('/api/auth/signup')) {
      signupPostBody = msg.params.request.postData ?? null;
    }
  });
  await send('Page.navigate', { url: `${BASE_URL}/signup` });
  await new Promise((r) => setTimeout(r, 1200));
  const tzCheck = await send('Runtime.evaluate', {
    expression: `(() => {
      const tzEls = document.querySelectorAll('#timezone');
      const selects = document.querySelectorAll('main select');
      if (tzEls.length !== 1 || selects.length !== 1) {
        return { ok: false, count: tzEls.length, selectCount: selects.length };
      }
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      const selSetter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
      setter.call(document.querySelector('#name'), 'Test Person');
      document.querySelector('#name').dispatchEvent(new Event('input', { bubbles: true }));
      setter.call(document.querySelector('#email'), 'tz-browser@example.invalid');
      document.querySelector('#email').dispatchEvent(new Event('input', { bubbles: true }));
      setter.call(document.querySelector('#password'), 'ValidPass1234');
      document.querySelector('#password').dispatchEvent(new Event('input', { bubbles: true }));
      setter.call(document.querySelector('#confirmPassword'), 'ValidPass1234');
      document.querySelector('#confirmPassword').dispatchEvent(new Event('input', { bubbles: true }));
      selSetter.call(tzEls[0], 'America/New_York');
      tzEls[0].dispatchEvent(new Event('change', { bubbles: true }));
      document.querySelectorAll('input[type="checkbox"]').forEach((cb) => cb.click());
      document.querySelector('button[type="submit"]').click();
      return { ok: true, count: tzEls.length, value: tzEls[0].value };
    })()`,
    returnByValue: true,
  });
  assert.equal(tzCheck.result.value.ok, true, `L9 failed: duplicate or missing timezone select: ${JSON.stringify(tzCheck.result.value)}`);
  await new Promise((r) => setTimeout(r, 1000));
  assert.ok(signupPostBody && JSON.parse(signupPostBody).timezone === 'America/New_York', `L9 failed: expected America/New_York in signup POST body, got ${signupPostBody}`);
  console.log('PASS BROWSER L9: /signup has exactly 1 #timezone select and submits selected timezone.');

  // 5. L12: /login displays low-recovery-codes warning & /reset-password link when 2 codes remain
  await send('Page.navigate', { url: `${BASE_URL}/login` });
  await new Promise((r) => setTimeout(r, 1200));
  const l12Check = await send('Runtime.evaluate', {
    expression: `(async () => {
      const origFetch = window.fetch;
      window.fetch = async (url, opts) => {
        if (String(url).includes('/api/auth/login')) {
          return new Response(JSON.stringify({ ok: true, status: 'mfa_required', factorId: 'f1111111-1111-1111-1111-111111111111' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (String(url).includes('/api/auth/mfa/verify')) {
          return new Response(JSON.stringify({ ok: true, status: 'authenticated', redirectTo: '/dashboard', remainingCodes: 2, lowRecoveryCodesWarning: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return origFetch(url, opts);
      };
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(document.querySelector('#email'), 'l12@example.invalid');
      document.querySelector('#email').dispatchEvent(new Event('input', { bubbles: true }));
      setter.call(document.querySelector('#password'), 'ValidPass1234');
      document.querySelector('#password').dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('button[type="submit"]').click();
      await new Promise((r) => setTimeout(r, 300));
      const buttons = [...document.querySelectorAll('button')];
      const recBtn = buttons.find((b) => /recovery code/i.test(b.textContent || ''));
      if (recBtn) recBtn.click();
      await new Promise((r) => setTimeout(r, 200));
      setter.call(document.querySelector('#mfa-code'), 'ALPHA-12345');
      document.querySelector('#mfa-code').dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('button[type="submit"]').click();
      await new Promise((r) => setTimeout(r, 400));
      const text = document.body.innerText;
      const link = document.querySelector('a[href="/reset-password"]');
      window.fetch = origFetch;
      return {
        hasWarning: /Low recovery codes \\(2 remaining\\)/i.test(text),
        hasResetLink: Boolean(link),
      };
    })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  assert.equal(l12Check.result.value.hasWarning, true, `L12 warning missing: ${JSON.stringify(l12Check.result.value)}`);
  assert.equal(l12Check.result.value.hasResetLink, true, 'L12 /reset-password link missing');
  console.log('PASS BROWSER L12: /login displays low recovery-code warning and /reset-password link.');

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
