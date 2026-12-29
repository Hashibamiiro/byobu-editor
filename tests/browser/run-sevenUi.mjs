// Isolated synthetic browser verification for the seven-actor UI.
// - starts Vite on 127.0.0.1:5397 (strict)
// - launches Chrome with an isolated temp profile and remote debugging on port 5398
// - uses only in-page synthetic IndexedDB data and generated PNG portraits
// Usage: node tests/browser/run-sevenUi.mjs [artifactDir]
import {spawn} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const APP_PORT = Number(process.env.SEVEN_UI_APP_PORT || 5397);
const CDP_PORT = Number(process.env.SEVEN_UI_CDP_PORT || 5398);
const APP_URL = `http://127.0.0.1:${APP_PORT}/`;
const ORIGIN = `http://127.0.0.1:${APP_PORT}`;
const outDir = path.resolve(process.argv[2] || path.join(here, 'seven-ui-out'));
mkdirSync(outDir, {recursive: true});

const chromeCandidates = [
  process.env.CHROME_PATH,
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
];
const chromePath = chromeCandidates.find(p => p && existsSync(p));
if (!chromePath) throw Error('Chrome/Edge not found');
const viteBin = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');
if (!existsSync(viteBin)) throw Error('Vite CLI not found: ' + viteBin);

const NAMES = ['ヤンタリ', 'プルプラ', 'セリュレアン', '胡粉', 'アトラメント', 'ロッビア', 'シーリュ'];
const NAMES_AFTER_SAVE = NAMES.map((n, i) => i === 5 ? 'ロッビア改' : n);

function probePort(port) {
  return new Promise(resolve => {
    const req = http.get({host: '127.0.0.1', port, path: '/', timeout: 800}, res => {
      res.resume();
      resolve(true);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}

// Fail clearly instead of silently testing a different service on the requested CDP port.
if (await probePort(CDP_PORT)) throw Error(`CDP port ${CDP_PORT} is already in use; refusing to reuse it`);
if (await probePort(APP_PORT)) throw Error(`App port ${APP_PORT} is already in use; refusing to reuse it`);

const vite = spawn(process.execPath, [viteBin, '--host', '127.0.0.1', '--port', String(APP_PORT), '--strictPort'], {
  cwd: root, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let viteLog = '';
vite.stdout.on('data', d => { viteLog += d; });
vite.stderr.on('data', d => { viteLog += d; });
let viteReady = false;
for (let i = 0; i < 150; i += 1) {
  if (vite.exitCode !== null) throw Error('Vite exited early: ' + viteLog.slice(-1200));
  if (await probePort(APP_PORT)) { viteReady = true; break; }
  await sleep(120);
}
if (!viteReady) {
  try { vite.kill(); } catch { /* ignore */ }
  throw Error('Vite did not start: ' + viteLog.slice(-1200));
}

const profile = mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'seven-ui-chrome-'));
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
  `--remote-debugging-port=${CDP_PORT}`,
  '--remote-debugging-address=127.0.0.1',
  '--window-size=1440,900',
  'about:blank',
], {stdio: 'ignore', windowsHide: true});

let ws;
let nextId = 0;
const pending = new Map();
let events = [];
let send;

async function connect() {
  let page = null;
  const base = `http://127.0.0.1:${CDP_PORT}`;
  for (let i = 0; i < 150; i += 1) {
    if (chrome.exitCode !== null) throw Error('Chrome exited early');
    try {
      const targets = await (await fetch(base + '/json/list')).json();
      page = targets.find(t => t.type === 'page');
      if (page?.webSocketDebuggerUrl) break;
    } catch { /* opening */ }
    await sleep(100);
  }
  if (!page?.webSocketDebuggerUrl) throw Error(`No Chrome DevTools page target on port ${CDP_PORT}`);
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  ws.onmessage = ev => {
    const msg = JSON.parse(ev.data);
    if (msg.id) {
      const item = pending.get(msg.id);
      if (!item) return;
      pending.delete(msg.id);
      msg.error ? item.reject(new Error(msg.error.message)) : item.resolve(msg.result);
    } else {
      events.push(msg);
      if (msg.method === 'Page.javascriptDialogOpening') {
        send('Page.handleJavaScriptDialog', {accept: true}).catch(() => {});
      }
    }
  };
  send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, {resolve, reject});
    ws.send(JSON.stringify({id, method, params}));
  });
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setEmulatedMedia', {features: [{name: 'prefers-reduced-motion', value: 'reduce'}]});
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
      try { localStorage.setItem('byobu.lang','ja'); } catch {}
      class FakeWS { constructor() { this.readyState = 3; } addEventListener() {} removeEventListener() {} send() {} close() {} dispatchEvent() { return false; } }
      Object.assign(FakeWS, {CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3});
      try { Object.defineProperty(window, 'WebSocket', {value: FakeWS, writable: true, configurable: true}); } catch {}
    })();`,
  });
}

async function waitReady() {
  for (let i = 0; i < 200; i += 1) {
    const state = await send('Runtime.evaluate', {expression: 'document.readyState', returnByValue: true});
    if (state.result?.value === 'complete') break;
    await sleep(100);
  }
  await sleep(1000);
}

const exceptions = () => [...new Set(events
  .filter(e => e.method === 'Runtime.exceptionThrown')
  .map(e => e.params?.exceptionDetails?.exception?.description ?? e.params?.exceptionDetails?.text))];

async function evaluate(expression) {
  const result = await send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true, userGesture: true});
  if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
  return result.result?.value;
}

async function shot(name) {
  try {
    const {data} = await send('Page.captureScreenshot', {format: 'png', fromSurface: true});
    writeFileSync(path.join(outDir, name), Buffer.from(data, 'base64'));
  } catch (e) {
    return 'screenshot failed: ' + (e?.message ?? e);
  }
  return path.join(outDir, name);
}

const groups = [];
async function call(name, fn, args = []) {
  events = [];
  let value;
  try {
    const argList = args.map(a => JSON.stringify(a)).join(',');
    value = await evaluate(`import('/tests/browser/sevenUi.js?t=${Date.now()}').then(m => m.${fn}(${argList}))`);
  } catch (e) {
    value = {checks: [], failed: [{name: fn, pass: false, detail: 'exception: ' + (e?.message ?? String(e))}], metrics: {}};
  }
  const failed = [...(value?.failed ?? [])];
  const ex = exceptions();
  if (ex.length) failed.push({name: fn, pass: false, detail: 'page exceptions: ' + ex.join(' | ')});
  groups.push({group: name, passed: (value?.checks ?? []).filter(c => c.pass).length, total: (value?.checks ?? []).length, failed, metrics: value?.metrics ?? {}});
  const status = failed.length ? 'FAIL' : 'PASS';
  console.log(`[${status}] ${name}: ${(value?.checks ?? []).length - failed.length}/${(value?.checks ?? []).length}`);
  for (const f of failed) console.log('  - ' + f.name + ': ' + (typeof f.detail === 'string' ? f.detail : JSON.stringify(f.detail)));
  return value;
}

try {
  await connect();
  await send('Emulation.setDeviceMetricsOverride', {width: 1440, height: 900, deviceScaleFactor: 1, mobile: false, screenWidth: 1440, screenHeight: 900});
  await send('Page.navigate', {url: APP_URL});
  await waitReady();

  await call('seed synthetic works', 'seedAll');
  await send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: 2, y: 2});
  await sleep(160);
  const stage = await call('desktop seven stage layout', 'measureDesktopStage', [NAMES]);
  await shot('01-desktop-stage.png');
  await call('shortcut controls 1-7', 'verifyShortcutControls');
  await call('TheatreStage editor (seven equal panels)', 'openTheatreEditorAndMeasure', [NAMES]);
  await send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: 2, y: 2});
  await call('desktop cut-in seven equal panels', 'switchCutAndMeasure', [NAMES]);
  await shot('02-desktop-cutin.png');
  const cast = await call('CastManager editor + save', 'castEditorSaveFlow', [NAMES]);
  await shot('03-desktop-castmanager.png');

  await send('Page.navigate', {url: APP_URL});
  await waitReady();
  await call('save reload verification', 'verifyReload', [NAMES, cast?.newActorId ?? '']);
  await shot('04-desktop-reloaded-stage.png');
  await call('legacy five-actor compatibility', 'verifyLegacyFive');

  await send('Emulation.setDeviceMetricsOverride', {width: 390, height: 844, deviceScaleFactor: 2, mobile: true, screenWidth: 390, screenHeight: 844});
  await send('Page.navigate', {url: APP_URL});
  await waitReady();
  await call('mobile responsive controls + stage/cut-in', 'mobileMeasure', [NAMES_AFTER_SAVE]);
  await shot('05-mobile-cast-editor.png');

  const totalChecks = groups.reduce((n, g) => n + g.total, 0);
  const failedChecks = groups.reduce((n, g) => n + g.failed.length, 0);
  const summary = {
    ok: failedChecks === 0,
    app: APP_URL,
    cdpPort: CDP_PORT,
    profile,
    artifacts: outDir,
    checks: totalChecks,
    failed: failedChecks,
    groups: groups.map(g => ({group: g.group, passed: g.passed, total: g.total, failed: g.failed, metrics: g.metrics})),
  };
  writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify({ok: summary.ok, checks: totalChecks, failed: failedChecks, metrics: {
    stage: stage?.metrics,
  }}, null, 2));
  if (failedChecks) process.exitCode = 1;
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  try { chrome.kill(); } catch { /* ignore */ }
  try { vite.kill(); } catch { /* ignore */ }
  await sleep(400);
  try { rmSync(profile, {recursive: true, force: true}); } catch { /* ignore */ }
}
