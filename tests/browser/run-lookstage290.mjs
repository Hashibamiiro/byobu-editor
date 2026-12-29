// Fresh isolated headless Chrome runner for lookstage290 (localhost:4185, fresh profile).
import http from 'node:http';
import {createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const APP_URL = 'http://localhost:4185/';
const fixturePath = 'E:/byobu-viewer/qa-astra/bell-287-qa.charx';
const chromeCandidates = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
];
const chromePath = chromeCandidates.find(existsSync);
if (!chromePath) throw Error('Chrome/Edge not found');
if (!existsSync(fixturePath)) throw Error('Fixture not found: ' + fixturePath);

const outDir = 'E:/byobu-viewer/qa-astra/lookstage290';
const shots = process.env.LOOK290_SHOTS === '1';
if (shots) mkdirSync(outDir, {recursive: true});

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

const profile = mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'byobu-lookstage290-'));
const chrome = spawn(chromePath, [
  '--headless=new',
  '--disable-gpu',
  '--disable-background-networking',
  '--disable-component-update',
  '--disable-sync',
  '--metrics-recording-only',
  '--no-first-run',
  '--no-default-browser-check',
  '--autoplay-policy=user-gesture-required',
  '--user-data-dir=' + profile,
  '--remote-debugging-port=0',
  '--window-size=1440,900',
  'about:blank',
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
  await send('Emulation.setEmulatedMedia', {features: [{name: 'prefers-reduced-motion', value: 'reduce'}]});
  // Block HMR reloads so this isolated run keeps its test state on the shared dev server.
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
      class FakeWS { constructor() { this.readyState = 3; } addEventListener() {} removeEventListener() {} send() {} close() {} dispatchEvent() { return false; } }
      Object.assign(FakeWS, {CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3});
      try { Object.defineProperty(window, 'WebSocket', {value: FakeWS, writable: true, configurable: true}); } catch {}
    })();`,
  });

  async function navigateReset(viewport) {
    if (viewport) {
      await send('Emulation.setDeviceMetricsOverride', {
        width: viewport.width,
        height: viewport.height,
        deviceScaleFactor: viewport.width <= 600 ? 2 : 1,
        mobile: !!viewport.mobile,
      });
    } else {
      await send('Emulation.clearDeviceMetricsOverride');
    }
    try {
      await send('Storage.clearDataForOrigin', {origin: 'http://localhost:4185', storageTypes: 'indexeddb,localstorage'});
    } catch { /* ignore */ }
    events = [];
    await send('Page.navigate', {url: APP_URL});
    for (let i = 0; i < 150; i += 1) {
      const state = await send('Runtime.evaluate', {expression: 'document.readyState', returnByValue: true});
      if (state.result?.value === 'complete') break;
      await sleep(100);
    }
    await sleep(800);
  }

  async function runModule(testName, fnName, viewport, screenshotName) {
    const out = {name: testName, failed: ['runner did not execute'], notes: [], exceptions: []};
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        await navigateReset(viewport);
        const expression = `import('/tests/browser/lookstage290.js?t=${Date.now()}').then(m=>m.${fnName}(${JSON.stringify(fixtureUrl)}))`;
        const result = await send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true});
        const exceptions = events
          .filter(e => e.method === 'Runtime.exceptionThrown')
          .map(e => e.params?.exceptionDetails?.exception?.description ?? e.params?.exceptionDetails?.text);
        if (result.exceptionDetails) {
          out.failed = ['exception: ' + (result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)];
          out.exceptions = exceptions;
        } else {
          const value = result.result?.value;
          if (value && Array.isArray(value.failed)) {
            out.failed = value.failed;
            out.notes = Array.isArray(value.notes) ? value.notes : [];
            out.exceptions = exceptions;
          } else {
            out.failed = ['unexpected result: ' + JSON.stringify(value)];
            out.exceptions = exceptions;
          }
        }
        const transient = out.failed.length === 1 && /timeout: (active cartridge|shelf file input|viewer bar after drop)/.test(out.failed[0]);
        if (transient && attempt < 3) {
          await sleep(700);
          continue;
        }
        if (shots && screenshotName) {
          try {
            const shot = await send('Page.captureScreenshot', {format: 'png'});
            if (shot?.data) writeFileSync(path.join(outDir, screenshotName + '.png'), Buffer.from(shot.data, 'base64'));
          } catch { /* screenshot is best-effort */ }
        }
        return out;
      } catch (error) {
        const message = String(error?.message ?? error);
        if (attempt >= 3 || !/navigated|closed|Target closed/i.test(message)) throw error;
        await sleep(800);
      }
    }
    return out;
  }

  const results = [];
  results.push(await runModule('desktop-lookstage', 'desktopLookStage', null, 'desktop-final'));
  results.push(await runModule('mobile-lookstage', 'mobileLookStage', {width: 390, height: 844, mobile: true}, 'mobile-final'));

  const failed = results.filter(r => r.failed.length);
  console.log(JSON.stringify(results, null, 2));
  console.log(failed.length ? `FAILED: ${failed.map(r => r.name).join(', ')}` : `ALL PASS (${results.length} runs)`);
  process.exitCode = failed.length ? 1 : 0;
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  try { chrome.kill(); } catch { /* ignore */ }
  try { fixtureServer.close(); } catch { /* ignore */ }
  try { rmSync(profile, {recursive: true, force: true}); } catch { /* ignore */ }
}
