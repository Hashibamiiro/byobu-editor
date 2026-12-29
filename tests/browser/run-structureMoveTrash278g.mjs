// Fresh isolated headless Chrome runner for structureMoveTrash278g against localhost:4184.
import http from 'node:http';
import {createReadStream, existsSync, mkdtempSync, readFileSync, rmSync, statSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const APP_URL = 'http://localhost:4184/';
const fixturePath = 'E:/byobu-viewer/qa-astra/bell-278f-qa.charx';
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
await new Promise((resolve) => fixtureServer.listen(0, '127.0.0.1', resolve));
const fixtureUrl = `http://127.0.0.1:${fixtureServer.address().port}/bell.charx`;
const profile = mkdtempSync(path.join(os.tmpdir(), 'byobu-structureMoveTrash278g-'));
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
    page = targets.find((t) => t.type === 'page');
    if (page) break;
    await sleep(100);
  }
  if (!page?.webSocketDebuggerUrl) throw Error('No page target');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let nextId = 0;
  const pending = new Map();
  let events = [];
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
  // Keep this isolated page from reloading when other agents touch shared dev files.
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
      class FakeWS { constructor() { this.readyState = 3; } addEventListener() {} removeEventListener() {} send() {} close() {} dispatchEvent() { return false; } }
      Object.assign(FakeWS, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
      try { Object.defineProperty(window, 'WebSocket', { value: FakeWS, writable: true, configurable: true }); } catch {}
    })();`,
  });
  await send('Emulation.setDeviceMetricsOverride', {width: 1440, height: 900, deviceScaleFactor: 1, mobile: false, screenWidth: 1440, screenHeight: 900});

  async function run(fnName) {
    let result;
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      try {
        try {
          await send('Storage.clearDataForOrigin', {origin: 'http://localhost:4184', storageTypes: 'indexeddb,localstorage'});
        } catch { /* ignore */ }
        events = [];
        await send('Page.navigate', {url: APP_URL});
        for (let i = 0; i < 150; i += 1) {
          const state = await send('Runtime.evaluate', {expression: 'document.readyState', returnByValue: true});
          if (state.result?.value === 'complete') break;
          await sleep(100);
        }
        await sleep(800);
        const expression = `import('/tests/browser/structureMoveTrash278g.js?t=${Date.now()}').then(m=>m.${fnName}(${JSON.stringify(fixtureUrl)}))`;
        result = await send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true});
        break;
      } catch (error) {
        const message = String(error?.message ?? error);
        if (attempt >= 4 || !/navigated|closed|Target closed/i.test(message)) throw error;
        console.error(`${fnName} attempt ${attempt} interrupted (${message}); retrying`);
        await sleep(1000);
      }
    }
    const exceptions = events
      .filter((e) => e.method === 'Runtime.exceptionThrown')
      .map((e) => e.params?.exceptionDetails?.exception?.description ?? e.params?.exceptionDetails?.text);
    if (result?.exceptionDetails) {
      return {name: fnName, failed: ['exception: ' + (result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)], exceptions};
    }
    const value = result?.result?.value;
    return {name: fnName, failed: value?.failed ?? ['unexpected result: ' + JSON.stringify(value)], notes: value?.notes ?? [], exceptions};
  }

  const results = [];
  results.push(await run('exerciseMove'));
  results.push(await run('exerciseTrash'));
  console.log(JSON.stringify(results, null, 2));
  if (results.some((r) => r.failed.length || r.exceptions.length)) process.exitCode = 1;
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  try { chrome.kill(); } catch { /* ignore */ }
  await sleep(300);
  try { rmSync(profile, {recursive: true, force: true}); } catch { /* ignore */ }
  fixtureServer.close();
}
