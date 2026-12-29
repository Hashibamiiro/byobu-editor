// Fresh isolated headless Chrome runner for 台本「表情・衣装」look editor (lookui290) on localhost:4185.
// Usage: node tests/browser/run-lookUi290.mjs [outDir]
import http from 'node:http';
import {createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const APP_URL = 'http://localhost:4185/';
const ORIGIN = 'http://localhost:4185';
const fixtures = {
  bell: 'E:/byobu-viewer/qa-astra/bell-287-qa.charx',
  outfits: 'E:/byobu-viewer/qa-astra/qaOutfits.charx',
};
const shotsDir = process.argv[2] || 'E:/byobu-viewer/qa-astra/lookui290';
mkdirSync(shotsDir, {recursive: true});
const chromeCandidates = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
];
const chromePath = chromeCandidates.find(existsSync);
if (!chromePath) throw Error('Chrome/Edge not found');
for (const [key, file] of Object.entries(fixtures)) {
  if (!existsSync(file)) throw Error(`Fixture not found (${key}): ${file}`);
}

const fixtureServer = http.createServer((req, res) => {
  const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
  const key = pathname === '/bell.charx' ? 'bell' : pathname === '/outfits.charx' ? 'outfits' : '';
  if (!key) { res.writeHead(404); res.end('not found'); return; }
  const file = fixtures[key];
  const stat = statSync(file);
  res.writeHead(200, {
    'content-type': 'application/octet-stream', 'content-length': stat.size,
    'access-control-allow-origin': '*', 'cache-control': 'no-store',
  });
  createReadStream(file).pipe(res);
});
await new Promise(resolve => fixtureServer.listen(0, '127.0.0.1', resolve));
const baseFixture = `http://127.0.0.1:${fixtureServer.address().port}`;
const bellUrl = `${baseFixture}/bell.charx`;
const outfitsUrl = `${baseFixture}/outfits.charx`;

const profile = mkdtempSync(path.join(os.tmpdir(), 'lookui290-'));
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
  const exceptions = () => [...new Set(events
    .filter(e => e.method === 'Runtime.exceptionThrown')
    .map(e => e.params?.exceptionDetails?.exception?.description ?? e.params?.exceptionDetails?.text))];
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true, userGesture: true});
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result?.value;
  };
  async function evaluateModule(fnName, args = []) {
    const argList = args.map(a => JSON.stringify(a)).join(',');
    try {
      const value = await evaluate(`import('/tests/browser/lookUi290.js?t=${Date.now()}').then(m=>m.${fnName}(${argList}))`);
      if (value && Array.isArray(value.failed)) {
        return {name: fnName, passed: value.checks?.length ?? 0, failed: value.failed, exceptions: exceptions()};
      }
      return {name: fnName, value, exceptions: exceptions()};
    } catch (e) {
      return {name: fnName, failed: ['exception: ' + (e?.message ?? String(e))], exceptions: exceptions()};
    }
  }
  const shot = async name => {
    const res = await send('Page.captureScreenshot', {format: 'png', captureBeyondViewport: false});
    writeFileSync(path.join(shotsDir, name), Buffer.from(res.data, 'base64'));
  };
  const desktop = async () => {
    try { await send('Storage.clearDataForOrigin', {origin: ORIGIN, storageTypes: 'indexeddb,localstorage'}); } catch {}
    await send('Emulation.setDeviceMetricsOverride', {width: 1280, height: 900, deviceScaleFactor: 1, mobile: false, screenWidth: 1280, screenHeight: 900});
    await send('Page.navigate', {url: APP_URL});
    await waitReady();
  };
  const mobile = async () => {
    try { await send('Storage.clearDataForOrigin', {origin: ORIGIN, storageTypes: 'indexeddb,localstorage'}); } catch {}
    await send('Emulation.setDeviceMetricsOverride', {width: 390, height: 844, deviceScaleFactor: 2, mobile: true, screenWidth: 390, screenHeight: 844});
    await send('Page.navigate', {url: APP_URL});
    await waitReady();
  };

  const results = [];
  const measures = {};

  // ---------- desktop assertions (bell-287) ----------
  await desktop();
  events = [];
  results.push(await evaluateModule('execute', [bellUrl]));

  // ---------- desktop screenshots ----------
  await desktop();
  events = [];
  const dSetup = await evaluateModule('setupShot', [bellUrl]);
  await sleep(1200);
  await shot('desktop-look-preview.png');
  measures.desktop = await evaluate('import("/tests/browser/lookUi290.js").then(m=>m.measure())');
  const dProbe = await evaluate('import("/tests/browser/lookUi290.js").then(m=>m.probe())');
  results.push(await evaluateModule('dragMove'));
  await sleep(120);
  await shot('desktop-look-dragged.png');
  results.push(await evaluateModule('dragTest'));
  const dMin = await evaluateModule('minimizeShot');
  await shot('desktop-look-minimized.png');
  measures.desktopMinimized = await evaluate('import("/tests/browser/lookUi290.js").then(m=>m.measure())');
  await evaluateModule('restoreShot');
  results.push(await evaluateModule('executeOutfits', [outfitsUrl]));
  await sleep(50);

  // ---------- desktop: script editor entry button screenshot ----------
  await desktop();
  events = [];
  const edSetup = await evaluateModule('editorShot', [bellUrl]);
  await shot('desktop-script-editor-entry.png');

  // ---------- mobile assertions + screenshots ----------
  await mobile();
  events = [];
  results.push(await evaluateModule('executeMobile', [bellUrl]));
  await mobile();
  events = [];
  const mSetup = await evaluateModule('setupMobileShot', [bellUrl]);
  await sleep(150);
  await shot('mobile-look-preview.png');
  measures.mobile = await evaluate('import("/tests/browser/lookUi290.js").then(m=>m.measure())');
  const mProbe = await evaluate('import("/tests/browser/lookUi290.js").then(m=>m.probe())');
  const mMin = await evaluateModule('minimizeMobileShot');
  await shot('mobile-look-minimized.png');
  measures.mobileMinimized = await evaluate('import("/tests/browser/lookUi290.js").then(m=>m.measure())');

  writeFileSync(path.join(shotsDir, 'report.json'), JSON.stringify({results, measures, probes: {desktop: dProbe, mobile: mProbe}, desktopSetup: dSetup, mobileSetup: mSetup, desktopMinimize: dMin, mobileMinimize: mMin}, null, 2));

  const failed = results.filter(r => (r.failed?.length ?? 0) || (r.exceptions?.length ?? 0));
  console.log(JSON.stringify({
    summary: results.map(r => ({name: r.name, passed: r.passed ?? null, failed: r.failed ?? [], exceptions: r.exceptions ?? []})),
    shots: ['desktop-look-preview.png', 'desktop-look-dragged.png', 'desktop-look-minimized.png', 'desktop-script-editor-entry.png', 'mobile-look-preview.png', 'mobile-look-minimized.png'],
    editorEntry: edSetup.value ?? edSetup.failed,
    measures,
    desktopMinimize: dMin.value,
    mobileMinimize: mMin.value,
  }, null, 2));
  if (failed.length) process.exitCode = 1;
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  try { chrome.kill(); } catch { /* ignore */ }
  await sleep(300);
  try { rmSync(profile, {recursive: true, force: true}); } catch { /* ignore */ }
  fixtureServer.close();
}
