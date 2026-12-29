// Fresh isolated headless Chrome runner for r3safe draft protections.
// Starts an inline Vite dev server on localhost:5297 and loads only synthetic
// fixtures; external network is rejected and PLaMo is an in-page fetch double.
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const PORT = 5297;
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const APP_URL = `http://localhost:${PORT}/`;
const scratchRoot = process.env.TMPDIR && existsSync(process.env.TMPDIR) ? process.env.TMPDIR : os.tmpdir();
const reportDir = process.argv[2] || path.join(scratchRoot, 'r3safeDraftProtectionUi5297');
mkdirSync(reportDir, {recursive: true});
const chromeCandidates = [
  process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
];
const chromePath = chromeCandidates.filter(Boolean).find(existsSync);
if (!chromePath) throw Error('Chrome/Edge not found');

const {createServer} = await import('vite');
const vite = await createServer({
  root: repoRoot, logLevel: 'error',
  server: {host: new URL(APP_URL).hostname, port: Number(new URL(APP_URL).port), strictPort: true},
});
await vite.listen();

const profile = mkdtempSync(path.join(scratchRoot, 'byobu-r3safeDraft-'));
const chrome = spawn(chromePath, [
  '--headless=new', '--lang=ja',
  '--disable-gpu',
  '--disable-background-networking',
  '--disable-component-update',
  '--disable-sync',
  '--metrics-recording-only',
  '--no-first-run',
  '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',
  '--user-data-dir=' + profile,
  '--remote-debugging-port=0',
  '--window-size=1280,1000',
  'about:blank',
], {stdio: 'ignore'});

let ws;
try {
  const portFile = path.join(profile, 'DevToolsActivePort');
  let port = '';
  for (let i = 0; i < 150; i += 1) {
    if (existsSync(portFile)) {
      port = readFileSync(portFile, 'utf8').trim().split(/\r?\n/)[0];
      if (port) break;
    }
    await sleep(100);
  }
  if (!port) throw Error('Chrome did not open a DevTools port');
  const base = `http://127.0.0.1:${port}`;
  let page;
  for (let i = 0; i < 50; i += 1) {
    const targets = await (await fetch(base + '/json/list')).json();
    page = targets.find(t => t.type === 'page');
    if (page) break;
    await sleep(100);
  }
  if (!page?.webSocketDebuggerUrl) throw Error('No page target');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let nextId = 0;
  const pending = new Map();
  let events = [];
  ws.onmessage = ev => {
    const msg = JSON.parse(ev.data);
    if (msg.id) {
      const item = pending.get(msg.id);
      if (!item) return;
      pending.delete(msg.id);
      msg.error ? item.reject(new Error(msg.error.message)) : item.resolve(msg.result);
    } else events.push(msg);
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, {resolve, reject});
    ws.send(JSON.stringify({id, method, params}));
  });
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
      window.__r3safeRealFetch = window.fetch.bind(window);
      window.__r3safeExternalFetches = [];
      window.fetch = (...args) => {
        const raw = args[0] && typeof args[0] === 'object' && 'url' in args[0] ? args[0].url : args[0];
        const url = String(raw ?? '');
        if (/^(https?:)?\\/\\//i.test(url) && !url.startsWith(location.origin + '/') && url !== location.origin) {
          window.__r3safeExternalFetches.push(url);
          return Promise.reject(new Error('External network is disabled for r3safeDraftProtectionUi'));
        }
        return window.__r3safeRealFetch(...args);
      };
    })();`,
  });
  await send('Network.enable');
  await send('Network.setBlockedURLs', {urls: ['https://*/*']});
  await send('Page.navigate', {url: APP_URL});
  for (let i = 0; i < 240; i += 1) {
    const state = await send('Runtime.evaluate', {
      expression: `(() => document.readyState === 'complete'
        && !!document.querySelector('#root')?.childElementCount
        && performance.getEntriesByType('resource').some(e => e.name.includes('/src/store/useViewerStore.ts'))
        && performance.getEntriesByType('resource').some(e => e.name.includes('/src/db/database.ts')))()`,
      returnByValue: true,
    });
    if (state.result?.value === true) break;
    await sleep(100);
  }
  await sleep(500);

  const exceptions = () => [...new Set(events
    .filter(e => e.method === 'Runtime.exceptionThrown')
    .map(e => e.params?.exceptionDetails?.exception?.description ?? e.params?.exceptionDetails?.text))];
  const evaluate = async (expression, timeout = 240000) => {
    const result = await send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true, userGesture: true, timeout});
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result?.value;
  };
  const setViewport = async (width, height) => {
    await send('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor: 1, mobile: false, screenWidth: width, screenHeight: height});
    await sleep(250);
  };

  events = [];
  await setViewport(1366, 850);
  const value = await evaluate(`import('/tests/browser/r3safeDraftProtectionUi.mjs?t=${Date.now()}').then(m => m.run())`);
  const checks = value?.checks ?? [];
  const failed = value?.failed ?? [];
  const notes = value?.notes ?? [];
  const external = await evaluate('window.__r3safeExternalFetches || []');
  const exc = [...new Set((value?.exceptions ?? []).concat(exceptions()))];
  if (external.length) failed.push('external requests attempted: ' + JSON.stringify(external));

  // Real CDP keyboard input against the confirmation focus trap: Tab x2 then Enter must cancel, not navigate.
  const key = async (keyName, code, vk, modifiers = 0, text) => {
    const base = {key: keyName, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers};
    await send('Input.dispatchKeyEvent', {type: text ? 'keyDown' : 'rawKeyDown', ...base, ...(text ? {text, unmodifiedText: text} : {})});
    await send('Input.dispatchKeyEvent', {type: 'keyUp', ...base});
    await sleep(90);
  };
  try {
    const pre = await evaluate(`(async () => { const m = await import('/tests/browser/r3safeDraftProtectionUi.mjs?real=${Date.now()}'); window.__r3real = m; return m.prepareRealKeyTrap(); })()`);
    const realChecks = [];
    const realOk = (name, cond, detail = '') => {
      if (cond) { checks.push(name); realChecks.push(name); }
      else failed.push(`${name}: ${JSON.stringify(detail)}`);
    };
    realOk('real CDP keys: confirmation opens with focus on cancel', pre.dialog && pre.activeCancel && pre.inside && pre.snapshotSame, pre);
    await key('Tab', 'Tab', 9);
    const c1 = await evaluate('window.__r3real.checkRealKeyTrap("tab1")');
    realOk('real CDP Tab moves from cancel to the confirm control inside the dialog', c1.dialog && c1.activeConfirm && c1.inside, c1);
    await key('Tab', 'Tab', 9);
    const c2 = await evaluate('window.__r3real.checkRealKeyTrap("tab2")');
    realOk('real CDP second Tab cycles back to cancel without reaching the shelf', c2.dialog && c2.activeCancel && c2.inside, c2);
    await key('Enter', 'Enter', 13, 0, '\r');
    const c3 = await evaluate('window.__r3real.checkRealKeyTrap("enter")');
    realOk('real CDP Enter on cancel closes confirmation, restores editor focus and keeps drafts; no navigation',
      !c3.dialog && c3.editorFocus && c3.snapshotSame && c3.pathname === '/', c3);
    const pre2 = await evaluate('window.__r3real.prepareRealKeyTrap()');
    await key('Tab', 'Tab', 9, 8);
    const r1 = await evaluate('window.__r3real.checkRealKeyTrap("shift1")');
    realOk('real CDP Shift+Tab moves in reverse order inside the dialog', pre2.dialog && r1.activeConfirm && r1.inside, {pre2, r1});
    await key('Tab', 'Tab', 9, 8);
    const r2 = await evaluate('window.__r3real.checkRealKeyTrap("shift2")');
    realOk('real CDP reverse cycle wraps back to cancel', r2.dialog && r2.activeCancel && r2.inside, r2);
    await key('Enter', 'Enter', 13, 0, '\r');
    const r3 = await evaluate('window.__r3real.checkRealKeyTrap("reverse-enter")');
    realOk('real CDP reverse-order Enter also cancels safely and keeps drafts', !r3.dialog && r3.editorFocus && r3.snapshotSame && r3.pathname === '/', r3);
    await evaluate('window.__r3real.cleanupRealKeyTrap()');
  } catch (e) {
    failed.push('real CDP keyboard check: ' + (e?.message ?? String(e)));
  }
  const report = {
    passed: checks.length,
    failed,
    exceptions: exc,
    notes,
    checks,
    externalRequests: external,
  };
  const reportPath = path.join(reportDir, 'report.json');
  writeFileSync(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    passed: report.passed,
    failed: report.failed,
    exceptions: report.exceptions,
    notes: report.notes,
    externalRequests: external,
    report: reportPath,
  }, null, 2));
  if (failed.length + exc.length > 0) process.exitCode = 1;
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  try { chrome.kill(); } catch { /* ignore */ }
  await sleep(300);
  try { rmSync(profile, {recursive: true, force: true}); } catch { /* ignore */ }
  try { await vite.close(); } catch { /* ignore */ }
}
