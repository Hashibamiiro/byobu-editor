// Fresh isolated headless Chrome runner for compact 音声を再採用 dialog (readopt289) on localhost:4185.
import http from 'node:http';
import {createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const APP_URL = 'http://localhost:4185/';
const ORIGIN = 'http://localhost:4185';
const fixturePath = 'E:/byobu-viewer/qa-astra/bell-287-qa.charx';
const shotsDir = process.argv[2] || 'E:/byobu-viewer/qa-astra/ui289';
mkdirSync(shotsDir, {recursive: true});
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
    'content-type': 'application/octet-stream', 'content-length': stat.size,
    'access-control-allow-origin': '*', 'cache-control': 'no-store',
  });
  createReadStream(fixturePath).pipe(res);
});
await new Promise(resolve => fixtureServer.listen(0, '127.0.0.1', resolve));
const fixtureUrl = `http://127.0.0.1:${fixtureServer.address().port}/bell.charx`;

const profile = mkdtempSync(path.join(os.tmpdir(), 'readopt289-'));
const chrome = spawn(chromePath, [
  '--headless=new', '--disable-gpu', '--disable-background-networking', '--disable-component-update',
  '--disable-sync', '--metrics-recording-only', '--no-first-run', '--no-default-browser-check',
  '--autoplay-policy=user-gesture-required', '--user-data-dir=' + profile,
  '--remote-debugging-port=0', '--window-size=1280,1000', 'about:blank',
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
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
      class FakeWS { constructor() { this.readyState = 3; } addEventListener() {} removeEventListener() {} send() {} close() {} dispatchEvent() { return false; } }
      Object.assign(FakeWS, {CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3});
      try { Object.defineProperty(window, 'WebSocket', {value: FakeWS, writable: true, configurable: true}); } catch {}
    })();`,
  });

  async function waitReady() {
    for (let i = 0; i < 150; i += 1) {
      const state = await send('Runtime.evaluate', {expression: 'document.readyState', returnByValue: true});
      if (state.result?.value === 'complete') break;
      await sleep(100);
    }
    await sleep(800);
  }
  const exceptions = () => events
    .filter(e => e.method === 'Runtime.exceptionThrown')
    .map(e => e.params?.exceptionDetails?.exception?.description ?? e.params?.exceptionDetails?.text);
  const evaluate = async (expression, userGesture = true) => {
    const result = await send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true, userGesture});
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result?.value;
  };
  async function evaluateModule(fnName) {
    try {
      const value = await evaluate(`import('/tests/browser/readopt289.js?t=${Date.now()}').then(m=>m.${fnName}(${JSON.stringify(fixtureUrl)}))`);
      if (value && Array.isArray(value.failed)) {
        return {name: fnName, failed: value.failed, notes: Array.isArray(value.notes) ? value.notes : [], exceptions: exceptions()};
      }
      return {name: fnName, value, exceptions: exceptions()};
    } catch (e) {
      return {name: fnName, failed: ['exception: ' + (e?.message ?? String(e))], notes: [], exceptions: exceptions()};
    }
  }
  const shot = async name => {
    const res = await send('Page.captureScreenshot', {format: 'png', captureBeyondViewport: false});
    writeFileSync(path.join(shotsDir, name), Buffer.from(res.data, 'base64'));
  };
  const resetOriginForMobile = async () => {
    try { await send('Storage.clearDataForOrigin', {origin: ORIGIN, storageTypes: 'indexeddb,localstorage'}); } catch {}
    await send('Emulation.setDeviceMetricsOverride', {width: 390, height: 844, deviceScaleFactor: 2, mobile: true});
    await send('Page.navigate', {url: APP_URL});
    await waitReady();
  };

  try { await send('Storage.clearDataForOrigin', {origin: ORIGIN, storageTypes: 'indexeddb,localstorage'}); } catch {}
  events = [];
  await send('Page.navigate', {url: APP_URL});
  await waitReady();

  const results = [];
  // ---------- desktop: assertions ----------
  const desktop = await evaluateModule('execute');
  results.push(desktop);
  events = [];
  // ---------- desktop: after screenshots + measurements ----------
  const desktopSetup = await evaluateModule('setupShot');
  await sleep(120);
  const desktopMeasure = await evaluateModule('measure');
  await shot('after-desktop.png');
  const desktopPlay = await evaluateModule('startLongShot');
  await sleep(80);
  await shot('after-desktop-playing.png');
  await evaluateModule('stopLongShot');

  // ---------- mobile: assertions + screenshots ----------
  events = [];
  await resetOriginForMobile();
  const mobile = await evaluateModule('executeMobile');
  results.push(mobile);
  events = [];
  await resetOriginForMobile();
  await evaluateModule('setupShot');
  await sleep(120);
  const mobileMeasure = await evaluateModule('measure');
  await shot('after-mobile.png');
  const mobilePlay = await evaluateModule('startLongShot');
  await sleep(80);
  await shot('after-mobile-playing.png');
  await evaluateModule('stopLongShot');

  const measures = {desktop: desktopMeasure.value, mobile: mobileMeasure.value};
  writeFileSync(path.join(shotsDir, 'after.json'), JSON.stringify(measures, null, 2));

  console.log(JSON.stringify({
    results,
    measures,
    shots: ['after-desktop.png', 'after-desktop-playing.png', 'after-mobile.png', 'after-mobile-playing.png'],
    desktopSetup: desktopSetup.failed ?? 'ok',
    desktopMeasure: desktopMeasure.failed ?? 'ok',
    desktopPlay: desktopPlay.value ?? desktopPlay.failed,
    mobilePlay: mobilePlay.value ?? mobilePlay.failed,
  }, null, 2));
  if (results.some(r => (r.failed?.length ?? 0) || (r.exceptions?.length ?? 0))) process.exitCode = 1;
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  try { chrome.kill(); } catch { /* ignore */ }
  await sleep(300);
  try { rmSync(profile, {recursive: true, force: true}); } catch { /* ignore */ }
  fixtureServer.close();
}
