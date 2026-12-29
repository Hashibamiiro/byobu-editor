// Fresh isolated headless Chrome runner for the floating two-pane lore window
// (tests/browser/loreTranslateWindow630.js). Starts its own Vite dev server on
// localhost:4189 when one is not already listening. External network is blocked:
// no LLM/API/TTS calls are ever made.
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const APP_URL = 'http://localhost:4189/';
const scratchRoot = process.env.TMPDIR && existsSync(process.env.TMPDIR) ? process.env.TMPDIR : os.tmpdir();
const reportDir = process.argv[2] || path.join(scratchRoot, 'loreTranslateWindow630');
mkdirSync(reportDir, {recursive: true});
const chromeCandidates = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
];
const chromePath = chromeCandidates.find(existsSync);
if (!chromePath) throw Error('Chrome/Edge not found');

async function serverReady() {
  try {
    const response = await fetch(APP_URL);
    return response.ok;
  } catch {
    return false;
  }
}

let vite = null;
if (!(await serverReady())) {
  vite = spawn(process.execPath, [path.join(repoRoot, 'node_modules/vite/bin/vite.js'), '--port', '4189', '--strictPort'], {
    cwd: repoRoot,
    stdio: 'ignore',
  });
  let ready = false;
  for (let i = 0; i < 150; i += 1) {
    if (await serverReady()) { ready = true; break; }
    await sleep(200);
  }
  if (!ready) {
    try { vite.kill(); } catch { /* ignore */ }
    throw Error('Vite dev server did not start on localhost:4189');
  }
}

const profile = mkdtempSync(path.join(scratchRoot, 'byobu-loreWindow630-'));
const chrome = spawn(chromePath, [
  '--headless=new',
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
      class FakeWS { constructor() { this.readyState = 3; } addEventListener() {} removeEventListener() {} send() {} close() {} dispatchEvent() { return false; } }
      Object.assign(FakeWS, {CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3});
      try { Object.defineProperty(window, 'WebSocket', {value: FakeWS, writable: true, configurable: true}); } catch {}
      window.__loreWindowRealFetch = window.fetch.bind(window);
      window.__loreWindowExternalFetches = [];
      window.fetch = (...args) => {
        const raw = args[0] && typeof args[0] === 'object' && 'url' in args[0] ? args[0].url : args[0];
        const url = String(raw ?? '');
        if (/^(https?:)?\\/\\//i.test(url) && !url.startsWith(location.origin + '/') && url !== location.origin) {
          window.__loreWindowExternalFetches.push(url);
          return Promise.reject(new Error('External network is disabled for loreTranslateWindow630'));
        }
        return window.__loreWindowRealFetch(...args);
      };
    })();`,
  });
  // Also block external HTTPS at the CDP level (defense in depth).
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
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true, userGesture: true, timeout: 120000});
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result?.value;
  };
  const evaluateModule = async (fnName, args = []) => {
    const argList = args.map(a => JSON.stringify(a)).join(',');
    try {
      const value = await evaluate(`import('/tests/browser/loreTranslateWindow630.js').then(m => m.${fnName}(${argList}))`);
      if (value && Array.isArray(value.failed)) {
        return {name: fnName, passed: value.checks?.length ?? 0, failed: value.failed, checks: value.checks, notes: value.notes, exceptions: exceptions()};
      }
      return {name: fnName, value, exceptions: exceptions()};
    } catch (e) {
      return {name: fnName, failed: ['exception: ' + (e?.message ?? String(e))], checks: [], exceptions: exceptions()};
    }
  };
  const setViewport = async (width, height) => {
    await send('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor: 1, mobile: false, screenWidth: width, screenHeight: height});
    await sleep(200);
  };
  const shot = async name => {
    const res = await send('Page.captureScreenshot', {format: 'png', captureBeyondViewport: false});
    writeFileSync(path.join(reportDir, name), Buffer.from(res.data, 'base64'));
  };

  await setViewport(1280, 900);
  events = [];
  const results = [];
  results.push(await evaluateModule('run'));
  await evaluate(`import('/tests/browser/loreTranslateWindow630.js').then(m => m.showcase())`);
  await sleep(300);
  await shot('desktop-1280.png');
  await setViewport(800, 900);
  await sleep(250);
  await shot('tablet-800.png');
  await setViewport(420, 820);
  await sleep(250);
  await shot('narrow-420.png');
  await setViewport(800, 900);
  results.push(await evaluateModule('runWidth', [800, 900]));
  await setViewport(420, 820);
  results.push(await evaluateModule('runWidth', [420, 820]));
  await setViewport(1280, 900);

  const external = await evaluate('window.__loreWindowExternalFetches || []');
  const allChecks = results.flatMap(r => r.checks ?? []);
  const allFailed = results.flatMap(r => r.failed ?? []);
  const allExceptions = [...new Set(results.flatMap(r => r.exceptions ?? []).concat(exceptions()))];
  if (external.length) allFailed.push('external requests attempted: ' + JSON.stringify(external));
  const report = {
    passed: allChecks.length,
    failed: allFailed,
    exceptions: allExceptions,
    notes: results.flatMap(r => r.notes ?? []),
    checks: allChecks,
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
  if (allFailed.length + allExceptions.length > 0) process.exitCode = 1;
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  try { chrome.kill(); } catch { /* ignore */ }
  await sleep(300);
  try { rmSync(profile, {recursive: true, force: true}); } catch { /* ignore */ }
  try { vite?.kill(); } catch { /* ignore */ }
}
