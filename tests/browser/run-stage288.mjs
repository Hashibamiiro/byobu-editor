// Fresh isolated headless Chrome runner for stage288 (localhost:4185, fresh profile).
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

const outDir = 'E:/byobu-viewer/qa-astra/ui288';
const shots = process.env.STAGE288_SHOTS === '1';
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

const profile = mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'byobu-stage288-'));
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

  async function evaluateJson(expression) {
    const result = await send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true});
    if (result.exceptionDetails) {
      throw Error('evaluate failed: ' + (result.exceptionDetails.exception?.description ?? result.exceptionDetails.text));
    }
    return result.result?.value;
  }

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
        const expression = `import('/tests/browser/offstageStage288.js?t=${Date.now()}').then(m=>m.${fnName}(${JSON.stringify(fixtureUrl)}))`;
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
        // The dev server is shared with other isolated agents; retry only
        // fixture-load timeouts caused by a transient module reload.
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

  async function key(type, key, code, vk, modifiers = 0, text) {
    const params = {type, key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers};
    if (text !== undefined) params.text = text;
    await send('Input.dispatchKeyEvent', params);
  }
  async function press(keyName, code, vk, modifiers = 0) {
    await key('rawKeyDown', keyName, code, vk, modifiers);
    await key('keyUp', keyName, code, vk, modifiers);
    await sleep(45);
  }

  async function runKeyboard() {
    const out = {name: 'desktop-keyboard-real', failed: [], notes: [], exceptions: []};
    try {
      await navigateReset(null);
      await evaluateJson(`import('/tests/browser/offstageStage288.js?t=${Date.now()}').then(m=>m.keyboardSetup(${JSON.stringify(fixtureUrl)}))`);
      const snap = async () => evaluateJson(`import('/tests/browser/offstageStage288.js?t=${Date.now()}').then(m=>m.keyboardSnapshot())`);
      const initial = await snap();
      if (!initial.modalOpen || !initial.activeInside) out.failed.push('move modal opens with focus inside cancel: ' + JSON.stringify(initial));
      if (!initial.shellInert) out.failed.push('background shell is inert while move dialog open');
      if (!initial.activeAttr.includes('data-move-cancel')) out.failed.push('initial focus is move cancel: ' + initial.activeAttr);

      const seen = new Set();
      for (let i = 0; i < 12; i += 1) {
        await press('Tab', 'Tab', 9, 0);
        const s = await snap();
        seen.add(s.activeText + '|' + s.activeTag);
        if (!s.modalOpen) out.failed.push(`dialog closed during Tab ${i + 1}`);
        if (!s.activeInside) out.failed.push(`Tab ${i + 1} escaped modal: ${JSON.stringify(s)}`);
      }
      for (let i = 0; i < 8; i += 1) {
        await press('Tab', 'Tab', 9, 8);
        const s = await snap();
        if (!s.activeInside) out.failed.push(`Shift+Tab ${i + 1} escaped modal: ${JSON.stringify(s)}`);
      }
      const selectFocused = await evaluateJson(`import('/tests/browser/offstageStage288.js?t=${Date.now()}').then(m=>m.keyboardFocusSelect())`);
      if (!selectFocused) out.failed.push('could not focus select inside modal before background attempt');
      const bg = await evaluateJson(`import('/tests/browser/offstageStage288.js?t=${Date.now()}').then(m=>m.keyboardTryBackgroundPlay())`);
      if (bg.attempted && !bg.activeInside) out.failed.push('background play button took focus: ' + JSON.stringify(bg));
      // Real Enter must not start playback behind the dialog.
      await key('rawKeyDown', 'Enter', 'Enter', 13, 0);
      await key('char', 'Enter', 'Enter', 13, 0, '\r');
      await key('keyUp', 'Enter', 'Enter', 13, 0);
      await sleep(650);
      const afterEnter = await snap();
      if (!afterEnter.modalOpen) out.failed.push('dialog closed unexpectedly on Enter');
      if (afterEnter.castTurn !== null) out.failed.push('Enter behind modal started playback: ' + JSON.stringify(afterEnter.castTurn));
      if (!afterEnter.activeInside) out.failed.push('focus left modal after Enter');
      if (!afterEnter.shellInert) out.failed.push('background inert dropped after Enter');

      await press('Escape', 'Escape', 27, 0);
      await sleep(260);
      const afterEsc = await snap();
      if (afterEsc.modalOpen) out.failed.push('Escape did not close move dialog');
      if (!afterEsc.editorOpen) out.failed.push('Escape closed the script editor as well');
      if (!afterEsc.focusRestoredToMove) out.failed.push('focus was not restored to move trigger: ' + JSON.stringify(afterEsc));
      if (afterEsc.shellInert) out.failed.push('background inert was not released after closing modal');
      if (afterEsc.castTurn !== null) out.failed.push('playback started during keyboard cycle');
      if (!out.failed.length) out.notes.push(`real Tab/Shift+Tab trapped across ${seen.size} focus stops; Enter did not play; Esc restored focus`);
    } catch (e) {
      out.failed.push('exception: ' + (e?.stack || e));
    }
    if (shots) {
      try {
        const shot = await send('Page.captureScreenshot', {format: 'png'});
        if (shot?.data) writeFileSync(path.join(outDir, 'keyboard-final.png'), Buffer.from(shot.data, 'base64'));
      } catch { /* ignore */ }
    }
    return out;
  }

  const results = [];
  const only = process.env.STAGE288_FILTER || '';
  const pushRun = async (...args) => { if (!only || args[0] === only || args[1] === only) results.push(await runModule(...args)); };
  await pushRun('desktop-move-warning', 'desktopMoveWarning', null, 'desktop-move-warning');
  await pushRun('desktop-delete-warning', 'desktopDeleteWarning', null, 'desktop-delete-warning');
  await pushRun('desktop-restore-warning', 'desktopRestoreWarning', null, 'desktop-restore-warning');
  await pushRun('desktop-modal-cycle', 'desktopModalCycle', null, 'desktop-modal-cycle');
  await pushRun('desktop-trash-nested', 'desktopTrashNested', null, 'desktop-trash-nested');
  if (!only || only === 'desktop-keyboard-real') results.push(await runKeyboard());
  await pushRun('mobile-320', 'mobileLayout', {width: 320, height: 568, mobile: true}, 'mobile-320');
  await pushRun('mobile-360', 'mobileLayout', {width: 360, height: 640, mobile: true}, 'mobile-360');
  await pushRun('mobile-600', 'mobileLayout', {width: 600, height: 800, mobile: true}, 'mobile-600');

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
