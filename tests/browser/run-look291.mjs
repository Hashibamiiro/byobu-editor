// Fresh isolated headless Chrome runner for look editor 291 checks on localhost:4185.
// Usage: node tests/browser/run-look291.mjs [outDir]
import http from 'node:http';
import {createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const APP_URL = 'http://localhost:4185/';
const ORIGIN = 'http://localhost:4185';
const FIXTURE = 'E:/byobu-viewer/qa-astra/bell-287-qa.charx';
const shotsDir = process.argv[2] || 'E:/byobu-viewer/qa-astra/look291';
mkdirSync(shotsDir, {recursive: true});
const chromeCandidates = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
];
const chromePath = chromeCandidates.find(existsSync);
if (!chromePath) throw Error('Chrome/Edge not found');
if (!existsSync(FIXTURE)) throw Error('Fixture not found: ' + FIXTURE);

const fixtureServer = http.createServer((req, res) => {
  const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
  if (pathname !== '/bell.charx') { res.writeHead(404); res.end('not found'); return; }
  const stat = statSync(FIXTURE);
  res.writeHead(200, {
    'content-type': 'application/octet-stream', 'content-length': stat.size,
    'access-control-allow-origin': '*', 'cache-control': 'no-store',
  });
  createReadStream(FIXTURE).pipe(res);
});
await new Promise(resolve => fixtureServer.listen(0, '127.0.0.1', resolve));
const bellUrl = `http://127.0.0.1:${fixtureServer.address().port}/bell.charx`;

const profile = mkdtempSync(path.join(os.tmpdir(), 'look291-'));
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
  await send('DOM.enable');
  await send('CSS.enable');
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
  async function ensureMod() {
    await evaluate(`(async () => { if (!window.__L) window.__L = await import('/tests/browser/look291.js?t=${Date.now()}'); return true; })()`);
  }
  const call = async (fn, args = []) => {
    await ensureMod();
    try {
      return await evaluate(`window.__L.${fn}(${args.map(a => JSON.stringify(a)).join(',')})`);
    } catch (e) {
      return {failed: ['exception: ' + (e?.message ?? String(e))], checks: []};
    }
  };
  const shot = async (name, clip) => {
    const params = {format: 'png', captureBeyondViewport: false};
    if (clip) params.clip = {x: Math.max(0, clip.x), y: Math.max(0, clip.y), width: clip.width, height: clip.height, scale: clip.scale ?? 2};
    const res = await send('Page.captureScreenshot', params);
    writeFileSync(path.join(shotsDir, name), Buffer.from(res.data, 'base64'));
  };
  const viewport = async (width, height, mobile = false, scale = 1) => {
    await send('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor: scale, mobile, screenWidth: width, screenHeight: height});
  };
  const desktop = async () => {
    try { await send('Storage.clearDataForOrigin', {origin: ORIGIN, storageTypes: 'indexeddb,localstorage'}); } catch {}
    await viewport(1280, 900, false, 1);
    await send('Page.navigate', {url: APP_URL});
    await waitReady();
    await ensureMod();
  };
  const mobile = async (width = 390, height = 844) => {
    try { await send('Storage.clearDataForOrigin', {origin: ORIGIN, storageTypes: 'indexeddb,localstorage'}); } catch {}
    await viewport(width, height, true, 2);
    await send('Page.navigate', {url: APP_URL});
    await waitReady();
    await ensureMod();
  };
  const panelClip = async () => {
    const r = await call('panelRect');
    if (!r) return null;
    return {x: r.left - 6, y: r.top - 6, width: r.width + 12, height: r.height + 12, scale: 2};
  };
  async function mouseMove(x, y) {
    await send('Input.dispatchMouseEvent', {type: 'mouseMoved', x, y, button: 'none', buttons: 0});
  }
  async function mouseClick(x, y) {
    await send('Input.dispatchMouseEvent', {type: 'mouseMoved', x, y, button: 'none', buttons: 0});
    await send('Input.dispatchMouseEvent', {type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1});
    await send('Input.dispatchMouseEvent', {type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1});
    await sleep(90);
  }
  async function nodeFor(selector) {
    const doc = await send('DOM.getDocument', {depth: 0});
    const found = await send('DOM.querySelector', {nodeId: doc.root.nodeId, selector});
    return found.nodeId || 0;
  }
  async function forcePseudo(selector, states) {
    const nodeId = await nodeFor(selector);
    if (!nodeId) return false;
    await send('CSS.forcePseudoState', {nodeId, forcedPseudoClasses: states});
    return true;
  }

  const report = {results: [], hoverMatrix: [], hoverFailures: [], realHover: [], themesShots: [], faceShots: [], drag: null, mobile: {}, safeArea: {}, exceptions: []};

  // ================= desktop: hover / focus / pressed contrast across all themes =================
  await desktop();
  events = [];
  const openInfo = await call('openAt', [bellUrl, 1]);
  report.open = openInfo;
  const prepared = await call('preparePressed');
  report.prepared = prepared;
  await sleep(200);
  const targetInfo = await call('targets');
  if (!targetInfo?.items) {
    writeFileSync(path.join(shotsDir, 'debug.json'), JSON.stringify({openInfo, prepared, targetInfo, exceptions: exceptions()}, null, 2));
    throw Error('targets failed: ' + JSON.stringify({openInfo, prepared, targetInfo}));
  }
  const themeNames = ['Tankin', 'nEverforest', 'One Dark Pro', 'Tokyo Night', 'Everforest', 'Gruvbox', 'Nord', 'Catppuccin', 'Kanagawa', 'Rose Pine', 'Default'];
  const stateSets = [
    {key: 'normal', states: []},
    {key: 'hover', states: ['hover']},
    {key: 'focus-visible', states: ['focus', 'focus-visible']},
    {key: 'hover+active', states: ['hover', 'active']},
    {key: 'hover+focus-visible', states: ['hover', 'focus', 'focus-visible']},
  ];
  for (const theme of themeNames) {
    await call('applyTheme', [theme]);
    await sleep(60);
    for (const item of targetInfo.items) {
      if (!item.selector) { report.hoverFailures.push(`${theme}/${item.key}: missing target`); continue; }
      for (const st of stateSets) {
        const set = await forcePseudo(item.selector, st.states);
        if (!set) { report.hoverFailures.push(`${theme}/${item.key}/${st.key}: missing node`); continue; }
        await sleep(12);
        const res = await call('contrastOf', [item.selector, item.text]);
        await forcePseudo(item.selector, []);
        const row = {theme, target: item.key, state: st.key, contrast: res?.contrast ?? null, fg: res?.fg ?? null, bg: res?.bg ?? null};
        report.hoverMatrix.push(row);
        if (!(typeof row.contrast === 'number' && row.contrast >= 4.5)) {
          report.hoverFailures.push(`${theme}/${item.key}/${st.key}: contrast ${row.contrast} (${row.fg} on ${row.bg})`);
        }
      }
    }
  }

  // Real pointer hover checks + per-theme screenshots with the selected thumbnail really hovered.
  for (const theme of themeNames) {
    await call('applyTheme', [theme]);
    await sleep(60);
    const pt = await call('centerOf', [targetInfo.pressedCard]);
    if (!pt) { report.hoverFailures.push(`${theme}: no pressed card point`); continue; }
    await mouseMove(pt.x, pt.y);
    await sleep(140);
    const res = await call('contrastOf', [targetInfo.pressedCard, '.look-card-label']);
    report.realHover.push({theme, target: 'pressedCard', hovered: res?.hovered, contrast: res?.contrast, fg: res?.fg, bg: res?.bg});
    if (!(res?.hovered && typeof res?.contrast === 'number' && res.contrast >= 4.5)) {
      report.hoverFailures.push(`real hover ${theme}/pressedCard: hovered=${res?.hovered} contrast=${res?.contrast} (${res?.fg} on ${res?.bg})`);
    }
    const clip = await panelClip();
    const file = `theme-${String(report.themesShots.length + 1).padStart(2, '0')}-${theme.replace(/[^a-zA-Z0-9]+/g, '-')}.png`;
    if (clip) { await shot(file, clip); report.themesShots.push(file); }
  }
  await call('applyTheme', ['Tankin']);
  await mouseMove(5, 5);
  await sleep(80);

  // Real hover on pressed actor, pressed view and primary (no forced pseudo states).
  for (const [key, selector] of [['pressedCard', targetInfo.pressedCard], ['pressedActor', targetInfo.pressedActor], ['pressedView', targetInfo.pressedView], ['primary', targetInfo.primary], ['idleCard', targetInfo.idleCard]]) {
    const pt = await call('centerOf', [selector]);
    if (!pt) { report.hoverFailures.push(`real hover missing ${key}`); continue; }
    await mouseMove(pt.x, pt.y);
    await sleep(120);
    const res = await call('contrastOf', [selector, key === 'pressedCard' || key === 'idleCard' ? '.look-card-label' : '']);
    report.realHover.push({theme: 'Tankin', target: key, hovered: res?.hovered, contrast: res?.contrast, fg: res?.fg, bg: res?.bg});
    if (!(res?.hovered && typeof res?.contrast === 'number' && res.contrast >= 4.5)) {
      report.hoverFailures.push(`real hover Tankin/${key}: hovered=${res?.hovered} contrast=${res?.contrast} (${res?.fg} on ${res?.bg})`);
    }
    const clip = await panelClip();
    if (clip) await shot(`hover-${key}.png`, clip);
  }
  await mouseMove(5, 5);
  await sleep(100);

  // ================= desktop: 顔 mode assertions, geometry & screenshots =================
  await desktop();
  events = [];
  report.results.push({name: 'executeFace', ...(await call('executeFace', [bellUrl]))});

  // Screenshots for Saphir and the other on-stage actors in 顔 mode.
  await desktop();
  events = [];
  await call('openAt', [bellUrl, 1, {actor: 'saphir'}]);
  let facePt = await call('centerOf', ['dialog.look-editor [data-look-view="face"]']);
  if (facePt) await mouseClick(facePt.x, facePt.y);
  await sleep(320);
  const realFaceView = await evaluate(`document.querySelector('dialog.look-editor')?.getAttribute('data-view')`);
  report.faceRealClickView = realFaceView;
  await sleep(200);
  for (const actor of ['saphir', 'rubi', 'ametista', 'shinju']) {
    await call('switchActor', [actor]);
    await sleep(260);
    const clip = await panelClip();
    const file = `face-${actor}.png`;
    if (clip) { await shot(file, clip); report.faceShots.push(file); }
    if (actor === 'saphir') await shot('face-saphir-full.png');
  }
  // Onyx (line 7, enters) and Cuilu (line 10, padded transparent margins).
  for (const [index, actor, file] of [[6, 'onyx', 'face-onyx.png'], [9, 'cuilu', 'face-cuilu.png']]) {
    await call('openAt', [bellUrl, index]);
    if (actor) await call('switchActor', [actor]);
    const m = await call('measureFaceHere');
    report.results.push({name: `face-${actor}`, checks: ['allLoaded', 'zoomOk', 'topFlush', 'covers', 'centered'].filter(k => m?.[k]), failed: ['allLoaded', 'zoomOk', 'topFlush', 'covers', 'centered'].filter(k => !m?.[k]).map(k => `${actor}: ${k}`), value: m});
    const clip = await panelClip();
    if (clip) { await shot(file, clip); report.faceShots.push(file); }
  }
  report.results.push({name: 'face-real-click', checks: realFaceView === 'face' ? ['real mouse click switches to 顔'] : [], failed: realFaceView === 'face' ? [] : [`real click view=${realFaceView}`]});

  // ================= desktop: drag to y=0, reset, minimize =================
  await desktop();
  events = [];
  const dragChecks = await (async () => {
    const checks = [], failed = [];
    const ok = (n, c, d = '') => c ? checks.push(n) : failed.push(d ? `${n}: ${d}` : n);
    try {
      await call('openAt', [bellUrl, 1]);
      await sleep(200);
      const before = await call('panelRect');
      const hp = await call('panelHeadPoint');
      ok('reset button visible on PC', await call('resetVisible'));
      ok('panel starts docked in viewport', !!before && before.top > 0 && before.left >= 0 && before.right <= 1281 && before.bottom <= 901, JSON.stringify(before));
      // Real pointer drag far above the viewport top.
      await mouseMove(hp.x, hp.y);
      await send('Input.dispatchMouseEvent', {type: 'mousePressed', x: hp.x, y: hp.y, button: 'left', buttons: 1, clickCount: 1});
      for (let i = 1; i <= 8; i++) {
        await send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: hp.x - i * 6, y: hp.y - i * 60, button: 'left', buttons: 1});
        await sleep(18);
      }
      await send('Input.dispatchMouseEvent', {type: 'mouseReleased', x: hp.x - 48, y: 0, button: 'left', buttons: 0, clickCount: 1});
      await sleep(200);
      const dragged = await call('panelRect');
      ok('PC drag reaches top flush y=0', !!dragged && Math.abs(dragged.top) <= 0.5, `top=${dragged?.top}`);
      ok('panel stays inside viewport after drag', !!dragged && dragged.left >= 0 && dragged.right <= 1280 && dragged.bottom <= 900, JSON.stringify(dragged));
      await shot('desktop-drag-top.png');
      const resetRect = await call('clickReset');
      const pane = await evaluate(`(() => { const p = document.querySelector('.byobu-right').getBoundingClientRect(); return {right: p.right, bottom: p.bottom}; })()`);
      const sizeW = resetRect.width, sizeH = resetRect.height;
      const dockLeft = Math.min(1280 - sizeW - 8, pane.right - sizeW - 12);
      const dockTop = Math.min(900 - sizeH - 8, pane.bottom - sizeH - 12);
      ok('位置を戻す re-docks the panel after dragging to top', !!resetRect && Math.abs(resetRect.left - dockLeft) < 3 && Math.abs(resetRect.top - dockTop) < 3, `${JSON.stringify(resetRect)} vs dock ${Math.round(dockLeft)},${Math.round(dockTop)}`);
      await shot('desktop-reset.png');
      const min = await call('minimizeLook');
      ok('minimize still collapses the panel to its header', !!(min?.minimized && min.height < 80), JSON.stringify(min));
      await shot('desktop-minimized.png');
      const rest = await call('restoreLook');
      ok('restore from minimized still works', !!(rest && !rest.minimized && rest.height > 200), JSON.stringify(rest));
      report.drag = {before, dragged, resetRect};
    } catch (e) { failed.push('exception: ' + (e?.message ?? String(e))); }
    return {checks, failed};
  })();
  report.results.push({name: 'drag-controls', ...dragChecks});

  // ================= mobile: dock under work-header with no gap =================
  async function mobileRun(width, height, tag, withSafeArea = 0) {
    events = [];
    if (withSafeArea) {
      try { await send('Emulation.setSafeAreaInsetsOverride', {insets: {top: withSafeArea, bottom: 0, left: 0, right: 0}}); }
      catch (e) { return {supported: false, error: e?.message ?? String(e)}; }
    } else {
      try { await send('Emulation.setSafeAreaInsetsOverride', {insets: {top: 0, bottom: 0, left: 0, right: 0}}); } catch {}
    }
    await mobile(width, height);
    await call('openAt', [bellUrl, 1]);
    await sleep(240);
    const m = await call('measureDock');
    const checks = [], failed = [];
    const ok = (n, c, d = '') => c ? checks.push(n) : failed.push(d ? `${n}: ${d}` : n);
    ok(`${tag}: panel sits directly under work-header with no gap`, m && m.gap !== null && Math.abs(m.gap - (withSafeArea || 0)) <= 1.0, JSON.stringify({gap: m?.gap, top: m?.panelTop, headerBottom: m?.headerBottom, safe: withSafeArea}));
    ok(`${tag}: panel fits horizontally in viewport`, m && m.panelLeft >= 0 && m.panelRight <= width + 0.5, JSON.stringify({l: m?.panelLeft, r: m?.panelRight, w: width}));
    ok(`${tag}: header keeps its measured height variable`, m && m.headerVar !== '' && m.headerVar !== '0px', `var=${m?.headerVar} h=${m?.headerHeight}`);
    if (withSafeArea) {
      ok(`${tag}: safe-area inset preserved (env=override, panel below inset)`, m && m.safeTop === withSafeArea && m.panelTop >= withSafeArea, JSON.stringify({safeTop: m?.safeTop, top: m?.panelTop}));
    }
    const out = {measures: m, checks, failed, supported: true};
    try { await send('Emulation.setSafeAreaInsetsOverride', {insets: {top: 0, bottom: 0, left: 0, right: 0}}); } catch {}
    return out;
  }

  await mobile(390, 844);
  events = [];
  await call('openAt', [bellUrl, 1]);
  await sleep(240);
  let m390 = await call('measureDock');
  const mFails = [];
  const mChecks = [];
  const mok = (n, c, d = '') => c ? mChecks.push(n) : mFails.push(d ? `${n}: ${d}` : n);
  mok('mobile 390: panel flush under work-header (gap 0)', m390.gap !== null && Math.abs(m390.gap) <= 0.5, `gap=${m390.gap} top=${m390.panelTop} headerBottom=${m390.headerBottom}`);
  mok('mobile 390: panel fits viewport', m390.panelLeft >= 0 && m390.panelRight <= 390.5 && m390.panelBottom <= 844.5, JSON.stringify(m390));
  await shot('mobile-top-390.png');
  await call('clickMode', ['face']);
  await sleep(260);
  await call('switchActor', ['saphir']);
  await sleep(300);
  await shot('mobile-face-saphir.png');
  const mFace = await call('measureFaceHere');
  mok('mobile 390: 顔 mode geometry holds', !!(mFace.allLoaded && mFace.zoomOk && mFace.topFlush && mFace.covers && mFace.centered), JSON.stringify({loaded: mFace.allLoaded, zoom: mFace.zoomOk, top: mFace.topFlush, covers: mFace.covers, centered: mFace.centered}));
  const mMobMin = await call('minimizeLook');
  mok('mobile 390: minimize works', !!(mMobMin.minimized && mMobMin.height < 80), JSON.stringify(mMobMin));
  await shot('mobile-minimized.png');
  const mMobRest = await call('restoreLook');
  mok('mobile 390: restore works', !!(mMobRest && !mMobRest.minimized && mMobRest.height > 200), JSON.stringify(mMobRest));
  report.mobile['390'] = {measures: m390, checks: mChecks, failed: mFails};

  // Wrapped header at 340px: header grows, panel must still sit flush under it.
  await mobile(340, 844);
  events = [];
  await call('openAt', [bellUrl, 1]);
  await sleep(240);
  const m340 = await call('measureDock');
  const c340 = [], f340 = [];
  const ok340 = (n, c, d = '') => c ? c340.push(n) : f340.push(d ? `${n}: ${d}` : n);
  ok340('mobile 340: wrapped header grows beyond single bar', m340.headerHeight > 44.5, `header=${m340.headerHeight} var=${m340.headerVar}`);
  ok340('mobile 340: panel remains flush under the taller wrapped header', m340.gap !== null && Math.abs(m340.gap) <= 1.0, `gap=${m340.gap} top=${m340.panelTop} headerBottom=${m340.headerBottom}`);
  await shot('mobile-top-340.png');
  report.mobile['340'] = {measures: m340, checks: c340, failed: f340};

  // Safe area emulation (kept separate; skipped cleanly if Chrome lacks the CDP override).
  const safe = await mobileRun(390, 844, 'mobile safe-area 24', 24);
  report.safeArea = safe;
  if (safe.supported) await shot('mobile-safearea-24.png');
  try { await send('Emulation.clearDeviceMetricsOverride'); } catch {}

  // ================= report =================
  report.exceptions = exceptions();
  const allFailed = [
    ...report.results.flatMap(r => (r.failed ?? []).map(f => `${r.name}: ${f}`)),
    ...report.hoverFailures,
    ...(report.mobile['390']?.failed ?? []).map(f => `mobile390: ${f}`),
    ...(report.mobile['340']?.failed ?? []).map(f => `mobile340: ${f}`),
    ...((report.safeArea?.failed ?? []).map(f => `safeArea: ${f}`)),
    ...report.exceptions.map(e => 'exception: ' + e),
  ];
  report.failed = allFailed;
  writeFileSync(path.join(shotsDir, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    summary: report.results.map(r => ({name: r.name, passed: r.checks?.length ?? 0, failed: r.failed ?? []})),
    hoverRows: report.hoverMatrix.length,
    hoverFailures: report.hoverFailures,
    minContrast: report.hoverMatrix.reduce((m, r) => (typeof r.contrast === 'number' ? Math.min(m, r.contrast) : m), 99),
    realHover: report.realHover,
    drag: report.drag,
    mobile: report.mobile,
    safeArea: report.safeArea,
    failedCount: allFailed.length,
    failed: allFailed,
    shotsDir,
    themeShots: report.themesShots.length,
    faceShots: report.faceShots,
  }, null, 2));
  if (allFailed.length) process.exitCode = 1;
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  try { chrome.kill(); } catch { /* ignore */ }
  await sleep(300);
  try { rmSync(profile, {recursive: true, force: true}); } catch { /* ignore */ }
  fixtureServer.close();
}
