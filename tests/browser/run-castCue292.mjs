// Fresh isolated headless Chrome runner for castCue292 (localhost:4185, fixture bell-287-qa.charx only).
import http from 'node:http';
import {createReadStream, existsSync, mkdtempSync, readFileSync, rmSync, statSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const APP_URL = 'http://localhost:4185/';
const ORIGIN = 'http://localhost:4185';
const fixturePath = 'E:/byobu-viewer/qa-astra/bell-287-qa.charx';
const scratchRoot = process.env.TMPDIR && existsSync(process.env.TMPDIR) ? process.env.TMPDIR : os.tmpdir();
const chromeCandidates = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
];
const chromePath = chromeCandidates.find(existsSync);
if (!chromePath) throw Error('Chrome/Edge not found');
if (!existsSync(fixturePath)) throw Error('Fixture not found: ' + fixturePath);

const fixtureServer = http.createServer((req, res) => {
  const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
  if (pathname !== '/bell.charx') { res.writeHead(404); res.end('not found'); return; }
  const stat = statSync(fixturePath);
  res.writeHead(200, {
    'content-type': 'application/octet-stream',
    'content-length': stat.size,
    'access-control-allow-origin': '*',
    'cache-control': 'no-store',
  });
  createReadStream(fixturePath).pipe(res);
});
await new Promise(resolve => fixtureServer.listen(0, '127.0.0.1', resolve));
const fixtureUrl = `http://127.0.0.1:${fixtureServer.address().port}/bell.charx`;
const profile = mkdtempSync(path.join(scratchRoot, 'byobu-castCue292-'));
const chrome = spawn(chromePath, [
  '--headless=new', '--disable-gpu', '--disable-background-networking', '--disable-component-update',
  '--disable-sync', '--metrics-recording-only', '--no-first-run', '--no-default-browser-check',
  '--user-data-dir=' + profile, '--remote-debugging-port=0', '--window-size=1280,1000', 'about:blank',
], {stdio: 'ignore'});

let ws;
try {
  const portFile = path.join(profile, 'DevToolsActivePort');
  let port = '';
  for (let i = 0; i < 150; i++) {
    if (existsSync(portFile)) {
      port = readFileSync(portFile, 'utf8').trim().split(/\r?\n/)[0];
      if (port) break;
    }
    await sleep(100);
  }
  if (!port) throw Error('Chrome did not open a DevTools port');
  const base = `http://127.0.0.1:${port}`;
  let page;
  for (let i = 0; i < 50; i++) {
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
      window.__castCue292RealFetch = window.fetch.bind(window);
      window.fetch = (...args) => {
        const url = String(args[0]?.url ?? args[0] ?? '');
        if (url.includes('/v1/audio/speech') || url.includes(':8092')) {
          return Promise.reject(new Error('External TTS is disabled in castCue292'));
        }
        return window.__castCue292RealFetch(...args);
      };
    })();`,
  });
  const exceptions = () => events
    .filter(e => e.method === 'Runtime.exceptionThrown')
    .map(e => e.params?.exceptionDetails?.exception?.description ?? e.params?.exceptionDetails?.text);
  async function waitReady() {
    for (let i = 0; i < 240; i += 1) {
      const state = await send('Runtime.evaluate', {
        expression: `(() => document.readyState === 'complete'
          && !!document.querySelector('#root')?.childElementCount
          && performance.getEntriesByType('resource').some(e => e.name.includes('/src/store/useViewerStore.ts')))()`,
        returnByValue: true,
      });
      if (state.result?.value === true) break;
      await sleep(100);
    }
    await sleep(500);
  }
  async function evaluateModule(fnName) {
    const expression = `import('/tests/browser/castCue292.js?t=${Date.now()}').then(m=>m.${fnName}(${JSON.stringify(fixtureUrl)}))`;
    const result = await send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true, timeout: 120000});
    if (result.exceptionDetails) {
      return {name: fnName, failed: ['exception: ' + (result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)], notes: []};
    }
    const value = result.result?.value;
    if (value && Array.isArray(value.failed)) return {name: fnName, failed: value.failed, notes: value.notes ?? []};
    return {name: fnName, failed: ['unexpected result: ' + JSON.stringify(value)], notes: []};
  }

  try { await send('Storage.clearDataForOrigin', {origin: ORIGIN, storageTypes: 'indexeddb,localstorage'}); } catch {}
  await send('Emulation.setDeviceMetricsOverride', {width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false, screenWidth: 1280, screenHeight: 1000});
  events = [];
  await send('Page.navigate', {url: APP_URL});
  await waitReady();
  const results = [];
  events = [];
  results.push(await evaluateModule('exercise'));
  events = [];
  await send('Page.reload', {ignoreCache: false});
  await waitReady();
  results.push(await evaluateModule('verifyReload'));
  console.log(JSON.stringify({profile: path.basename(profile), results, exceptions: exceptions()}, null, 2));
  if (results.some(r => r.failed.length)) process.exitCode = 1;
  if (exceptions().length) process.exitCode = 1;
} finally {
  try { ws?.close(); } catch {}
  try { chrome.kill(); } catch {}
  await sleep(300);
  try { rmSync(profile, {recursive: true, force: true}); } catch {}
  fixtureServer.close();
}
