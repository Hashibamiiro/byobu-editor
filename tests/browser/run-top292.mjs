// Fresh isolated headless Chrome runner for floating titlebar geometry (top292) on localhost:4185.
// Usage: node tests/browser/run-top292.mjs [outDir]
import http from 'node:http';
import {createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const APP_URL = 'http://localhost:4185/';
const ORIGIN = 'http://localhost:4185';
const fixturePath = 'E:/byobu-viewer/qa-astra/bell-287-qa.charx';
const shotsDir = process.argv[2] || 'E:/byobu-viewer/qa-astra/top292';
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
const bellUrl = `http://127.0.0.1:${fixtureServer.address().port}/bell.charx`;

const profile = mkdtempSync(path.join(os.tmpdir(), 'top292-'));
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
    events = [];
    const argList = args.map(a => JSON.stringify(a)).join(',');
    try {
      const value = await evaluate(`import('/tests/browser/top292.js?t=${Date.now()}').then(m=>m.${fnName}(${argList}))`);
      if (value && Array.isArray(value.failed)) {
        return {name: fnName, passed: value.checks?.length ?? 0, failed: value.failed, notes: value.notes ?? [], exceptions: exceptions()};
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
  const setViewport = async (width, height, mobile) => {
    await send('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor: mobile ? 2 : 1, mobile, screenWidth: width, screenHeight: height});
    await sleep(400);
  };
  const freshLoad = async (width, height, mobile) => {
    try { await send('Storage.clearDataForOrigin', {origin: ORIGIN, storageTypes: 'indexeddb,localstorage'}); } catch { /* ignore */ }
    await send('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor: mobile ? 2 : 1, mobile, screenWidth: width, screenHeight: height});
    await send('Page.navigate', {url: APP_URL});
    await waitReady();
  };
  const realDrag = async (kind, label) => {
    events = [];
    let start;
    try {
      start = await evaluate(`import('/tests/browser/top292.js').then(m=>m.realDragStart(${JSON.stringify(kind)}))`);
    } catch (e) {
      return {name: 'realDragStart:' + kind, failed: ['start: ' + (e?.message ?? e)], exceptions: exceptions()};
    }
    await send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: start.x, y: start.y});
    await send('Input.dispatchMouseEvent', {type: 'mousePressed', x: start.x, y: start.y, button: 'left', buttons: 1, clickCount: 1});
    await sleep(40);
    await send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: start.x - 40, y: start.y - 40, button: 'left', buttons: 1});
    await sleep(40);
    await send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: 2, y: 2, button: 'left', buttons: 1});
    await sleep(60);
    await send('Input.dispatchMouseEvent', {type: 'mouseReleased', x: 2, y: 2, button: 'left', buttons: 0, clickCount: 1});
    await sleep(120);
    const res = await evaluateModule('realDragEnd', [kind]);
    res.name = `realDrag(${kind}): ${label}`;
    return res;
  };

  const results = [];
  const measures = {};

  // ---------- desktop 1280x900: script geometry ----------
  await freshLoad(1280, 900, false);
  results.push(await evaluateModule('desktopScript', [bellUrl]));
  await shot('desktop-script-default.png');
  measures.scriptDesktop = await evaluate(`(() => { const p=document.querySelector('dialog.script-editor'); if(!p) return null; const r=p.getBoundingClientRect(); return {left:r.left, top:r.top, right:r.right, bottom:r.bottom, width:r.width, height:r.height, z:getComputedStyle(p).zIndex, headerZ:getComputedStyle(document.querySelector('.work-header')).zIndex}; })()`);

  // real mouse drag with pointer capture to flush top-left
  results.push(await realDrag('script', 'real pointer drag to top-left'));
  results.push(await evaluateModule('resetFloating', ['script']));

  // resize desktop shrink / expand, cross to mobile and back
  await setViewport(900, 620, false);
  results.push(await evaluateModule('scriptResizeCheck', ['desktop script shrink 900x620']));
  await shot('desktop-script-shrink-flush.png');
  await setViewport(1280, 900, false);
  results.push(await evaluateModule('scriptResizeCheck', ['desktop script expand 1280x900']));
  await setViewport(390, 844, true);
  results.push(await evaluateModule('scriptMobileCrossCheck', ['desktop→mobile script']));
  await shot('mobile-script-after-cross.png');
  await setViewport(1280, 900, false);
  results.push(await evaluateModule('scriptBackDesktopCheck', ['mobile→desktop script']));
  const closedScript = await evaluate(`import('/tests/browser/top292.js').then(m=>m.closeFloating('script'))`).catch(e => 'close error: ' + e.message);
  measureNote('script closed before sound phase', closedScript);

  // ---------- desktop 1280x900: sound geometry ----------
  // Reload fresh so module-level stores are re-imported after the script phase
  // (and so concurrent edits by other agents cannot leave a stale store instance).
  await freshLoad(1280, 900, false);
  results.push(await evaluateModule('desktopSound', [bellUrl]));
  await shot('desktop-sound-default.png');
  measures.soundDesktop = await evaluate(`(() => { const p=document.querySelector('dialog.sound-editor'); if(!p) return null; const r=p.getBoundingClientRect(); return {left:r.left, top:r.top, right:r.right, bottom:r.bottom, width:r.width, height:r.height, z:getComputedStyle(p).zIndex, headerZ:getComputedStyle(document.querySelector('.work-header')).zIndex}; })()`);
  results.push(await realDrag('sound', 'real pointer drag to top-left'));
  results.push(await evaluateModule('resetFloating', ['sound']));

  await setViewport(900, 620, false);
  results.push(await evaluateModule('soundResizeCheck', ['desktop sound shrink 900x620']));
  await shot('desktop-sound-shrink-flush.png');
  await setViewport(1280, 900, false);
  results.push(await evaluateModule('soundResizeCheck', ['desktop sound expand 1280x900']));
  await setViewport(390, 844, true);
  results.push(await evaluateModule('soundMobileCrossCheck', ['desktop→mobile sound']));
  await shot('mobile-sound-after-cross.png');
  await setViewport(1280, 900, false);
  results.push(await evaluateModule('soundBackDesktopCheck', ['mobile→desktop sound']));
  await evaluate(`import('/tests/browser/top292.js').then(m=>m.closeFloating('sound'))`).catch(() => null);

  // ---------- mobile fresh 390x844: script ----------
  await freshLoad(390, 844, true);
  results.push(await evaluateModule('mobileScript', [bellUrl]));
  measures.scriptMobile = await evaluate(`(() => { const p=document.querySelector('dialog.script-editor'); const h=document.querySelector('.work-header')?.getBoundingClientRect(); if(!p) return null; const r=p.getBoundingClientRect(); return {left:r.left, top:r.top, right:r.right, bottom:r.bottom, headerBottom:h?.bottom, overflow:p.scrollWidth-p.clientWidth}; })()`);
  await shot('mobile-script-390.png');
  await setViewport(320, 568, true);
  results.push(await evaluateModule('mobileNarrowScriptCheck', ['mobile script 320x568 wrapped header']));
  await shot('mobile-script-320.png');

  // ---------- mobile fresh 390x844: sound ----------
  await freshLoad(390, 844, true);
  results.push(await evaluateModule('mobileSound', [bellUrl]));
  measures.soundMobile = await evaluate(`(() => { const p=document.querySelector('dialog.sound-editor'); const h=document.querySelector('.work-header')?.getBoundingClientRect(); if(!p) return null; const r=p.getBoundingClientRect(); return {left:r.left, top:r.top, right:r.right, bottom:r.bottom, headerBottom:h?.bottom, overflow:p.scrollWidth-p.clientWidth}; })()`);
  await shot('mobile-sound-390.png');
  await setViewport(320, 568, true);
  results.push(await evaluateModule('mobileNarrowSoundCheck', ['mobile sound 320x568 wrapped header']));
  await shot('mobile-sound-320.png');

  function measureNote(name, value) {
    measures[name] = value;
  }

  writeFileSync(path.join(shotsDir, 'report.json'), JSON.stringify({results, measures}, null, 2));

  const failed = results.filter(r => (r.failed?.length ?? 0) || (r.exceptions?.length ?? 0));
  const totalPassed = results.reduce((n, r) => n + (r.passed ?? 0), 0);
  console.log(JSON.stringify({
    summary: results.map(r => ({name: r.name, passed: r.passed ?? null, failed: r.failed ?? [], exceptions: r.exceptions ?? []})),
    totalPassed,
    failedGroups: failed.length,
    measures,
    shotsDir,
  }, null, 2));
  if (failed.length) process.exitCode = 1;
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  try { chrome.kill(); } catch { /* ignore */ }
  await sleep(300);
  try { rmSync(profile, {recursive: true, force: true}); } catch { /* ignore */ }
  fixtureServer.close();
}
