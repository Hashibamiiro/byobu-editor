// Fresh isolated Chrome runner for r2gold translation UI fixes.
// Vite dev server uses synthetic port 5272. No real APIs/TTS/LLM providers:
// tests/browser/r2goldTranslationUi.mjs installs a local fetch double.
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const PORT = 5272;
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const APP_URL = `http://localhost:${PORT}/`;
const scratchRoot = process.env.TMPDIR && existsSync(process.env.TMPDIR) ? process.env.TMPDIR : os.tmpdir();
const reportDir = process.argv[2] || path.join(scratchRoot, 'r2goldTranslationUi5272');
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

const profile = mkdtempSync(path.join(scratchRoot, 'byobu-r2goldUI5272-'));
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
      class FakeWS { constructor() { this.readyState = 3; } addEventListener() {} removeEventListener() {} send() {} close() {} dispatchEvent() { return false; } }
      Object.assign(FakeWS, {CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3});
      try { Object.defineProperty(window, 'WebSocket', {value: FakeWS, writable: true, configurable: true}); } catch {}
      window.__r2goldRealFetch = window.fetch.bind(window);
      window.__r2goldExternalFetches = [];
      window.fetch = (...args) => {
        const raw = args[0] && typeof args[0] === 'object' && 'url' in args[0] ? args[0].url : args[0];
        const url = String(raw ?? '');
        if (/^(https?:)?\\/\\//i.test(url) && !url.startsWith(location.origin + '/') && url !== location.origin) {
          if (!url.includes('/mock-llm/') && !url.includes(':8093/v1/chat/completions')) {
            window.__r2goldExternalFetches.push(url);
          }
          return Promise.reject(new Error('External network is disabled for r2goldTranslationUi'));
        }
        return window.__r2goldRealFetch(...args);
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
  const evaluate = async (expression, timeout = 180000) => {
    const result = await send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true, userGesture: true, timeout});
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result?.value;
  };
  const setViewport = async (width, height) => {
    await send('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor: 1, mobile: false, screenWidth: width, screenHeight: height});
    await sleep(250);
  };
  const runModule = async (fnName) => {
    try {
      const value = await evaluate(`import('/tests/browser/r2goldTranslationUi.mjs?t=${Date.now()}').then(m => m.${fnName}())`);
      return {...value, exceptions: exceptions()};
    } catch (e) {
      return {checks: [], failed: ['exception: ' + (e?.message ?? String(e))], notes: [], exceptions: exceptions()};
    }
  };

  const results = [];
  for (const [name, width, height] of [['desktop', 1366, 850], ['tablet', 800, 850], ['narrow', 390, 844]]) {
    await setViewport(width, height);
    events = [];
    results.push({name: `${name}-${width}x${height}`, ...(await runModule('run'))});
  }

  const external = await evaluate('window.__r2goldExternalFetches || []');
  const checks = results.flatMap(r => r.checks ?? []);
  const failed = results.flatMap(r => r.failed ?? []);
  const exc = [...new Set(results.flatMap(r => r.exceptions ?? []).concat(exceptions()))];
  if (external.length) failed.push('external requests attempted: ' + JSON.stringify(external));
  const report = {
    passed: checks.length,
    failed,
    exceptions: exc,
    notes: results.flatMap(r => r.notes ?? []),
    checks,
    externalRequests: external,
    results: results.map(r => ({name: r.name, passed: (r.checks ?? []).length, failed: r.failed ?? [], exceptions: r.exceptions ?? []})),
  };
  const reportPath = path.join(reportDir, 'report.json');
  writeFileSync(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    passed: report.passed,
    failed: report.failed,
    exceptions: report.exceptions,
    notes: report.notes,
    externalRequests: external,
    results: report.results,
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