// Fresh isolated headless Chrome runner for legacy FUF UI gating QA.
// Synthetic fixtures only: no real APIs, TTS, LLM providers, services or external network.
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PORT = 5396;
const APP_URL = `http://localhost:${PORT}/`;
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const scratchRoot = process.env.TMPDIR && existsSync(process.env.TMPDIR) ? process.env.TMPDIR : os.tmpdir();
const reportDir = process.argv[2] || path.join(scratchRoot, 'fufCompat630r3-5396');
mkdirSync(reportDir, {recursive: true});
const chromeCandidates = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
];
const chromePath = chromeCandidates.filter(Boolean).find(existsSync);
if (!chromePath) throw Error('Chrome/Edge not found');

const {createServer} = await import('vite');
const vite = await createServer({
  root: repoRoot,
  logLevel: 'error',
  server: {host: 'localhost', port: PORT, strictPort: true},
});
await vite.listen();

const profile = mkdtempSync(path.join(scratchRoot, 'byobu-fufCompat630r3-'));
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
  '--window-size=1366,850',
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
    page = targets.find((t) => t.type === 'page');
    if (page) break;
    await sleep(100);
  }
  if (!page?.webSocketDebuggerUrl) throw Error('No page target');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let nextId = 0;
  const pending = new Map();
  const events = [];
  ws.onmessage = (ev) => {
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
  await send('Network.setBlockedURLs', {urls: ['https://*/*']});
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
      class FakeWS { constructor() { this.readyState = 3; } addEventListener() {} removeEventListener() {} send() {} close() {} dispatchEvent() { return false; } }
      Object.assign(FakeWS, {CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3});
      try { Object.defineProperty(window, 'WebSocket', {value: FakeWS, writable: true, configurable: true}); } catch {}
      window.__fufCompatFetchCalls = [];
      window.__fufCompatRealFetch = window.fetch.bind(window);
      window.fetch = (...args) => {
        const raw = args[0] && typeof args[0] === 'object' && 'url' in args[0] ? args[0].url : args[0];
        const url = String(raw ?? '');
        if (/^(https?:)?\\/\\//i.test(url) && !url.startsWith('http://localhost:${PORT}/') && url !== 'http://localhost:${PORT}') {
          window.__fufCompatFetchCalls.push(url);
          return Promise.reject(new Error('External network is disabled for fufCompat630r3'));
        }
        return window.__fufCompatRealFetch(...args);
      };
    })();`,
  });

  const report = [];
  for (const task of [
    {name: 'desktop1366x850', mobile: false, width: 1366, height: 850, mobileEmulation: false},
    {name: 'mobile390x844', mobile: true, width: 390, height: 844, mobileEmulation: true},
  ]) {
    await send('Emulation.setDeviceMetricsOverride', {
      width: task.width, height: task.height, deviceScaleFactor: task.mobileEmulation ? 2 : 1, mobile: task.mobileEmulation,
    });
    try {
      await send('Storage.clearDataForOrigin', {origin: `http://localhost:${PORT}`, storageTypes: 'indexeddb,localstorage'});
    } catch { /* ignore */ }
    events.length = 0;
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
    let result;
    try {
      const evaluated = await send('Runtime.evaluate', {
        expression: `import('/tests/browser/fufCompat630r3.js?t=${Date.now()}').then(m => m.run(${task.mobile}))`,
        awaitPromise: true,
        returnByValue: true,
        timeout: 180000,
      });
      if (evaluated.exceptionDetails) {
        result = {
          failed: ['exception: ' + (evaluated.exceptionDetails.exception?.description ?? evaluated.exceptionDetails.text)],
          checks: [],
          notes: [],
          exceptions: [],
        };
      } else {
        result = evaluated.result.value ?? {failed: ['no result returned'], checks: [], notes: []};
        result.exceptions = [...new Set(events
          .filter((e) => e.method === 'Runtime.exceptionThrown')
          .map((e) => e.params?.exceptionDetails?.exception?.description ?? e.params?.exceptionDetails?.text))];
      }
    } catch (error) {
      result = {failed: ['runner exception: ' + (error?.message ?? String(error))], checks: [], notes: [], exceptions: []};
    }
    const netUrls = events
      .filter((e) => e.method === 'Network.requestWillBeSent')
      .map((e) => e.params?.request?.url)
      .filter((url) => typeof url === 'string' && /^https?:/i.test(url)
        && !url.startsWith(`http://localhost:${PORT}/`) && url !== `http://localhost:${PORT}`);
    result.externalNetworkRequests = [...new Set(netUrls)];
    result.name = task.name;
    report.push(result);
  }

  const reportPath = path.join(reportDir, 'report.json');
  writeFileSync(reportPath, JSON.stringify(report, null, 2));
  const summary = report.map((r) => ({
    name: r.name,
    passed: r.checks?.length ?? 0,
    failed: r.failed ?? [],
    exceptions: r.exceptions ?? [],
    externalNetworkRequests: r.externalNetworkRequests ?? [],
    notes: r.notes ?? [],
  }));
  console.log(JSON.stringify({reports: summary, report: reportPath}, null, 2));
  if (report.some((r) => (r.failed?.length ?? 0) + (r.exceptions?.length ?? 0) + (r.externalNetworkRequests?.length ?? 0) > 0)) {
    process.exitCode = 1;
  }
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  try { chrome.kill(); } catch { /* ignore */ }
  await sleep(300);
  try { rmSync(profile, {recursive: true, force: true}); } catch { /* ignore */ }
  try { await vite.close(); } catch { /* ignore */ }
}
