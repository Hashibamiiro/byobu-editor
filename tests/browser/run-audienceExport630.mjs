// Isolated fresh headless Chrome runner for the P1 audience export PNG/JSON leak checks.
// Starts its own Vite dev server on localhost:5271 (strictPort) and never contacts external hosts.
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = 5271;
const APP_URL = `http://localhost:${PORT}/`;
const ORIGIN = `http://localhost:${PORT}`;
const scratchRoot = process.env.TMPDIR && existsSync(process.env.TMPDIR) ? process.env.TMPDIR : os.tmpdir();
const reportDir = process.argv[2] || path.join(scratchRoot, 'audienceExport630');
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
const vite = await createServer({root:repoRoot,logLevel:'error',server:{host:new URL(APP_URL).hostname,port:Number(new URL(APP_URL).port),strictPort: true}});
await vite.listen();

const profile = mkdtempSync(path.join(scratchRoot, 'byobu-audienceExport630-'));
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
let externalRequests = [];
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
  await send('Network.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
      try { localStorage.setItem('byobu.lang', 'ja'); } catch {}
      class FakeWS { constructor() { this.readyState = 3; } addEventListener() {} removeEventListener() {} send() {} close() {} dispatchEvent() { return false; } }
      Object.assign(FakeWS, {CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3});
      try { Object.defineProperty(window, 'WebSocket', {value: FakeWS, writable: true, configurable: true}); } catch {}
      window.__audience630RealFetch = window.fetch.bind(window);
      window.fetch = (...args) => {
        const raw = args[0] && typeof args[0] === 'object' && 'url' in args[0] ? args[0].url : args[0];
        const url = String(raw ?? '');
        let resolved = url;
        try { resolved = new URL(url, location.href).href; } catch {}
        if (/^https?:/i.test(resolved) && new URL(resolved).origin !== location.origin) {
          return Promise.reject(new Error('External network is disabled for audienceExport630: ' + resolved));
        }
        return window.__audience630RealFetch(...args);
      };
      window.__audience630NavigateGuard = true;
    })();`,
  });
  const exceptions = () => [...new Set(events
    .filter(e => e.method === 'Runtime.exceptionThrown')
    .map(e => e.params?.exceptionDetails?.exception?.description ?? e.params?.exceptionDetails?.text))];
  const collectExternal = () => {
    const urls = [];
    for (const e of events) {
      if (e.method === 'Network.requestWillBeSent') urls.push(e.params?.request?.url ?? '');
      else if (e.method === 'Network.webSocketCreated') urls.push(e.params?.url ?? '');
    }
    return [...new Set(urls.filter(u => /^(https?|wss?):/i.test(u) && !u.startsWith(APP_URL) && u !== ORIGIN))];
  };
  const callModule = async fn => {
    const expression = `import('/tests/browser/audienceExport630.js?t=${Date.now()}').then(m => m.${fn}())`;
    const evaluated = await send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true, timeout: 120000});
    if (evaluated.exceptionDetails) {
      return {
        failed: ['exception: ' + (evaluated.exceptionDetails.exception?.description ?? evaluated.exceptionDetails.text)],
        checks: [], notes: [], exceptions: exceptions(),
      };
    }
    return {...evaluated.result.value, exceptions: exceptions()};
  };

  try { await send('Storage.clearDataForOrigin', {origin: ORIGIN, storageTypes: 'indexeddb,localstorage'}); } catch { /* ignore */ }
  await send('Emulation.setDeviceMetricsOverride', {width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false, screenWidth: 1280, screenHeight: 1000});
  events = [];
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

  events = [];
  const main = await callModule('run');
  const failClosed = await callModule('runFailClosed');
  externalRequests = collectExternal();
  const results = [
    {name: 'main', ...main},
    {name: 'failClosed', ...failClosed},
  ];
  const allFailed = results.flatMap(r => (r.failed || []).map(f => `${r.name}: ${f}`));
  const allExceptions = [...new Set(results.flatMap(r => r.exceptions || []))];
  if (externalRequests.length) allFailed.push('external network requests detected: ' + externalRequests.join(', '));
  if (allExceptions.length) allFailed.push('page exceptions: ' + allExceptions.join(' | '));
  const report = {
    label: 'SYNTHETIC P1 audience export verification (no external network)',
    origin: ORIGIN,
    passed: results.reduce((n, r) => n + (r.checks?.length ?? 0), 0),
    failed: allFailed,
    exceptions: allExceptions,
    externalRequests,
    checks: results.flatMap(r => (r.checks || []).map(c => `${r.name}: ${c}`)),
    notes: results.flatMap(r => r.notes || []),
    summary: main.summary ?? null,
    failClosedError: failClosed.error ?? null,
  };
  const reportPath = path.join(reportDir, 'report.json');
  writeFileSync(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    passed: report.passed,
    failed: report.failed,
    exceptions: report.exceptions,
    externalRequests: report.externalRequests,
    summary: report.summary,
    failClosedError: report.failClosedError,
    report: reportPath,
  }, null, 2));
  if (report.failed.length > 0) process.exitCode = 1;
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  try { chrome.kill(); } catch { /* ignore */ }
  await sleep(300);
  try { rmSync(profile, {recursive: true, force: true}); } catch { /* ignore */ }
  try { await vite.close(); } catch { /* ignore */ }
}