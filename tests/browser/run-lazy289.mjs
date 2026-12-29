// Isolated production-preview Chrome runner for lazy ScriptEditor + heavy ZIP modules.
// Requires disposable preview server on http://localhost:43898 (vite preview of dist/).
import http from 'node:http';
import {createReadStream, existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const appDir = 'E:/byobu-viewer/app-phase287a';
const fixturePath = 'E:/byobu-viewer/qa-astra/bell-287-qa.charx';
const outDir = 'E:/byobu-viewer/qa-astra/lazy289';
const origin = 'http://localhost:43898';
const INITIAL_JS_BUDGET = 600 * 1024;

const chromeCandidates = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
];
const chromePath = chromeCandidates.find(existsSync);
if (!chromePath) throw Error('Chrome/Edge not found');
if (!existsSync(fixturePath)) throw Error('Fixture not found: ' + fixturePath);

const assetsDir = path.join(appDir, 'dist', 'assets');
if (!existsSync(assetsDir)) throw Error('Production build missing: dist/assets');
const assetFiles = readdirSync(assetsDir);
const findChunk = prefix => {
  const file = assetFiles.find(name => name.startsWith(prefix + '-') && name.endsWith('.js'));
  if (!file) throw Error(`Production chunk not found for ${prefix} in dist/assets`);
  return file;
};
const chunks = {
  index: findChunk('index'),
  scriptEditor: findChunk('ScriptEditor'),
  charxParser: findChunk('charxParser'),
  project: findChunk('project'),
  backup: findChunk('backup'),
  packAudio: findChunk('packAudio'),
};
const indexSize = statSync(path.join(assetsDir, chunks.index)).size;
const fflateChunk = assetFiles.find(name => /^browser-[^/]+\.js$/.test(name)) || null;
const lazyChunks = [chunks.scriptEditor, chunks.charxParser, chunks.project, chunks.backup, chunks.packAudio, fflateChunk].filter(Boolean);

try {
  const probe = await fetch(origin + '/');
  if (!probe.ok) throw Error('Preview origin not ready: ' + probe.status);
} catch (e) {
  throw Error(`Preview origin ${origin} is not reachable; start: npm run preview -- --host 127.0.0.1 --port 43898 --strictPort (${e.message})`);
}

mkdirSync(outDir, {recursive: true});

// Fixture HTTP server (fresh import source, cross-origin CORS allowed for the page).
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

const profile = mkdtempSync(path.join(os.tmpdir(), 'byobu-lazy289-'));
const chrome = spawn(chromePath, [
  '--headless=new',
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
  '--window-size=1440,900',
  'about:blank',
], {stdio: 'ignore'});

let ws;
const failed = [];
const errors = [];
const exceptions = [];
const notes = [];
const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); return cond; };

let phase = 'initial';
const requests = [];
const loaded = [];
const held = [];
const rules = [];
let send;

try {
  const portFile = path.join(profile, 'DevToolsActivePort');
  let port = '';
  for (let i = 0; i < 150; i++) {
    if (existsSync(portFile)) { port = readFileSync(portFile, 'utf8').trim().split(/\r?\n/)[0]; if (port) break; }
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
  const requestInfo = new Map();
  const addRule = (match, action, remaining = 1) => {
    const rule = {match, action, remaining, done: false};
    rules.push(rule);
    return rule;
  };
  const handlePaused = msg => {
    const {requestId, request} = msg.params;
    const url = request.url;
    const rule = rules.find(r => !r.done && url.includes(r.match));
    if (!rule) { send('Fetch.continueRequest', {requestId}).catch(() => {}); return; }
    if (rule.remaining !== Infinity && rule.remaining !== undefined) {
      rule.remaining--;
      if (rule.remaining <= 0) rule.done = true;
    }
    if (rule.action === 'fail') {
      notes.push(`intercept fail [${phase}]: ${url.replace(origin, '')}`);
      send('Fetch.failRequest', {requestId, errorReason: 'Failed'}).catch(() => {});
    } else if (rule.action === 'hold') {
      notes.push(`intercept hold [${phase}]: ${url.replace(origin, '')}`);
      held.push({requestId, url, match: rule.match});
    } else {
      send('Fetch.continueRequest', {requestId}).catch(() => {});
    }
  };
  ws.onmessage = ev => {
    const msg = JSON.parse(ev.data);
    if (msg.id) {
      const item = pending.get(msg.id);
      if (!item) return;
      pending.delete(msg.id);
      msg.error ? item.reject(new Error(msg.error.message)) : item.resolve(msg.result);
    } else if (msg.method === 'Network.requestWillBeSent') {
      const url = msg.params.request.url;
      requests.push({url, phase});
      requestInfo.set(msg.params.requestId, {url, phase});
    } else if (msg.method === 'Network.loadingFinished') {
      const info = requestInfo.get(msg.params.requestId);
      if (info) loaded.push({...info, bytes: msg.params.encodedDataLength});
    } else if (msg.method === 'Fetch.requestPaused') {
      handlePaused(msg);
    } else if (msg.method === 'Page.javascriptDialogOpening') {
      send?.('Page.handleJavaScriptDialog', {accept: true}).catch(() => {});
    } else if (msg.method === 'Runtime.exceptionThrown') {
      exceptions.push(msg.params?.exceptionDetails?.exception?.description ?? msg.params?.exceptionDetails?.text);
    }
  };
  send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, {resolve, reject});
    ws.send(JSON.stringify({id, method, params}));
  });
  const evaluate = async (expression, awaitPromise = false) => {
    const result = await send('Runtime.evaluate', {expression, awaitPromise, returnByValue: true});
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result?.value;
  };
  const waitFor = async (fn, label, timeout = 15000) => {
    const start = Date.now();
    let last;
    while (Date.now() - start < timeout) {
      try { last = await fn(); } catch (e) { last = undefined; }
      if (last) return last;
      await sleep(80);
    }
    throw Error('timeout: ' + label + (last !== undefined ? ` (last=${JSON.stringify(last)})` : ''));
  };
  const pressKey = async (key, code, vk) => {
    await send('Input.dispatchKeyEvent', {type: 'keyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk});
    await send('Input.dispatchKeyEvent', {type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk});
    await sleep(250);
  };
  const capture = async name => {
    const shot = await send('Page.captureScreenshot', {format: 'png', fromSurface: true});
    writeFileSync(path.join(outDir, name), Buffer.from(shot.data, 'base64'));
  };
  const reqCount = match => requests.filter(r => r.url.includes(match)).length;
  const phaseReqCount = (match, when) => requests.filter(r => r.phase === when && r.url.includes(match)).length;
  const waitHeld = async match => waitFor(() => held.find(h => h.url.includes(match)), 'held request ' + match);
  const releaseHeld = async match => {
    const idx = held.findIndex(h => h.url.includes(match));
    if (idx < 0) throw Error('no held request for ' + match);
    const [item] = held.splice(idx, 1);
    await send('Fetch.continueRequest', {requestId: item.requestId});
    return item;
  };
  const releaseAllHeld = async match => {
    const items = held.filter(h => h.url.includes(match));
    for (const item of items) {
      const idx = held.indexOf(item);
      if (idx >= 0) held.splice(idx, 1);
      await send('Fetch.continueRequest', {requestId: item.requestId}).catch(() => {});
    }
    return items.length;
  };
  const assetName = url => url.split('/').pop().split('?')[0];

  await send('Network.enable');
  await send('Fetch.enable', {patterns: lazyChunks.map(name => ({urlPattern: `*${name}*`}))});
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', {width: 1440, height: 900, deviceScaleFactor: 1, mobile: false, screenWidth: 1440, screenHeight: 900});

  let checkpoint = 'start';
  const mark = name => { checkpoint = name; };

  try {
    // ---------- Initial network measurement (production build) ----------
    mark('initial-load');
    await send('Page.navigate', {url: origin + '/'});
    for (let i = 0; i < 150; i++) {
      const state = await evaluate('document.readyState');
      if (state === 'complete') break;
      await sleep(100);
    }
    await waitFor(() => evaluate(`!!document.querySelector('input[type=file][accept*=".charx"]') && document.body.innerText.includes('屏風エディタ')`), 'empty shelf ready', 20000);
    await sleep(700);

    const initialRequests = requests.filter(r => r.phase === 'initial');
    const initialJsRequests = initialRequests.filter(r => /\/assets\/[^/]+\.js(?:\?|$)/.test(r.url));
    const initialLoadedJs = loaded.filter(r => r.phase === 'initial' && /\/assets\/[^/]+\.js(?:\?|$)/.test(r.url));
    const initialJsDecoded = await evaluate(`performance.getEntriesByType('resource').filter(e=>/\\/assets\\/[^/]+\\.js(?:\\?|$)/.test(e.name)).map(e=>({name:e.name.split('/').pop(),transferSize:e.transferSize,encodedBodySize:e.encodedBodySize,decodedBodySize:e.decodedBodySize}))`);
    const initialJsDecodedBytes = initialJsDecoded.reduce((sum, e) => sum + (e.decodedBodySize || 0), 0);
    const initialJsNetworkBytes = initialLoadedJs.reduce((sum, e) => sum + (e.bytes || 0), 0);
    notes.push('initial network: ' + JSON.stringify({initialJsRequests: initialJsRequests.map(r => assetName(r.url)), initialJsNetworkBytes, initialJsDecodedBytes, initialJsDecoded, indexSize, budget: INITIAL_JS_BUDGET}));
    ok('initial: only the entry JS chunk is fetched', initialJsRequests.length === 1 && assetName(initialJsRequests[0].url) === chunks.index, JSON.stringify(initialJsRequests.map(r => assetName(r.url))));
    for (const file of lazyChunks) {
      ok(`initial: lazy chunk not requested (${file})`, phaseReqCount(file, 'initial') === 0, `requests=${phaseReqCount(file, 'initial')}`);
    }
    ok('initial: decoded JS stays under the fixed 600 KiB budget', initialJsDecodedBytes > 0 && initialJsDecodedBytes < INITIAL_JS_BUDGET, `decoded=${initialJsDecodedBytes} budget=${INITIAL_JS_BUDGET}`);
    ok('initial: built entry chunk stays under the fixed 600 KiB budget', indexSize > 0 && indexSize < INITIAL_JS_BUDGET, `index=${indexSize} budget=${INITIAL_JS_BUDGET}`);
    await capture('initial.png');

    // ---------- Fresh charx import: chunk failure recovery + fresh import ----------
    mark('import-failure');
    phase = 'import';
    addRule(chunks.charxParser, 'fail', Infinity);
    await evaluate(`(async()=>{
      const res=await fetch(${JSON.stringify(fixtureUrl)},{cache:'no-store'});
      const bytes=await res.arrayBuffer();
      const file=new File([bytes],'bell-287-qa.charx',{type:'application/octet-stream'});
      const input=document.querySelector('input[type=file][accept*=".charx"]');
      const dt=new DataTransfer();dt.items.add(file);input.files=dt.files;
      input.dispatchEvent(new Event('change',{bubbles:true}));
      return true;
    })()`, true);
    const importError = await waitFor(() => evaluate(`(()=>{const el=document.querySelector('[role="alert"]');return el&&el.textContent.trim()?el.textContent.trim():null})()`), 'charx import error UI', 12000);
    for (const rule of rules) if (!rule.done && chunks.charxParser.includes(rule.match)) rule.done = true;
    ok('charx import chunk failure surfaces an error and keeps the shelf', !!importError && !(await evaluate(`!!document.querySelector('.byobu-viewer-bar')`)), importError);
    ok('charx import failure was a real failed lazy chunk fetch', reqCount(chunks.charxParser) >= 1 && phaseReqCount(chunks.charxParser, 'import') >= 1, `count=${reqCount(chunks.charxParser)}`);

    mark('fresh-import');
    // Retry the same fresh import without reloading the page.
    await evaluate(`(async()=>{
      const input=document.querySelector('input[type=file][accept*=".charx"]');
      if(!input||input.disabled) throw Error('fixture input unavailable for retry');
      const res=await fetch(${JSON.stringify(fixtureUrl)},{cache:'no-store'});
      const bytes=await res.arrayBuffer();
      const file=new File([bytes],'bell-287-qa.charx',{type:'application/octet-stream'});
      const dt=new DataTransfer();dt.items.add(file);input.files=dt.files;
      input.dispatchEvent(new Event('change',{bubbles:true}));
      return true;
    })()`, true);
    await waitFor(() => evaluate(`!!document.querySelector('.byobu-viewer-bar') && !!document.querySelector('button[aria-label="台本"]')`), 'viewer bar + script button after fresh import', 25000);
    await sleep(400);
    const viewer = await evaluate(`({
      name:document.querySelector('.byobu-viewer-bar .work-name span')?.textContent?.trim()??'',
      lines:document.querySelectorAll('.audio-line').length,
      scriptButton:!!document.querySelector('.byobu-viewer-bar button[aria-label="台本"]'),
      error:document.querySelector('[role="alert"]')?.textContent?.trim()??''
    })`);
    notes.push('viewer after fresh import: ' + JSON.stringify(viewer));
    ok('fresh import succeeds after the failed chunk fetch', !!viewer.name && viewer.lines > 0 && viewer.scriptButton && !viewer.error, JSON.stringify(viewer));
    ok('fresh import refetched the charx chunk after failure', reqCount(chunks.charxParser) >= 2, `charx requests=${reqCount(chunks.charxParser)} ${JSON.stringify(requests.filter(r => r.url.includes(chunks.charxParser)).map(r => ({phase:r.phase,url:assetName(r.url)})))}`);
    ok('fresh import loaded the charx ZIP parser lazily', phaseReqCount(chunks.charxParser, 'import') >= 2, JSON.stringify(requests.filter(r => r.phase === 'import').map(r => assetName(r.url))));
    for (const file of [chunks.scriptEditor, chunks.project, chunks.backup, chunks.packAudio]) {
      ok(`after import: ${file} still not requested`, reqCount(file) === 0, `requests=${reqCount(file)}`);
    }

    // ---------- Lazy ScriptEditor: preload failure, error UI, retry/loading/cancel/stale ----------
    mark('script-preload-error');
    phase = 'script-error';
    const preloadRule = addRule(chunks.scriptEditor, 'fail', Infinity);
    await evaluate(`(()=>{const b=document.querySelector('.byobu-viewer-bar button[aria-label="台本"]');b.focus();if(document.activeElement===b)b.dispatchEvent(new FocusEvent('focusin',{bubbles:true}));return document.activeElement===b;})()`);
    await waitFor(() => reqCount(chunks.scriptEditor) >= 1, 'ScriptEditor preload request');
    await sleep(350);
    let scriptState = await evaluate(`({
      open:document.querySelector('.byobu-viewer-bar button[aria-label="台本"]').getAttribute('aria-expanded'),
      loading:!!document.querySelector('[data-lazy-loading="script-editor"]'),
      error:!!document.querySelector('[data-lazy-error="script-editor"]'),
      dialog:!!document.querySelector('dialog.script-editor')
    })`);
    preloadRule.done = true;
    ok('ScriptEditor focus preload failure is silent (no dialog/loading/error)', scriptState.open === 'false' && !scriptState.loading && !scriptState.error && !scriptState.dialog, JSON.stringify(scriptState));

    const firstClickRule = addRule(chunks.scriptEditor, 'fail', Infinity);
    await evaluate(`document.querySelector('.byobu-viewer-bar button[aria-label="台本"]').click()`);
    await waitFor(() => evaluate(`!!document.querySelector('[data-lazy-error="script-editor"]')`), 'ScriptEditor error UI', 10000);
    firstClickRule.done = true;
    const scriptErrorUi = await evaluate(`(()=>{const el=document.querySelector('[data-lazy-error="script-editor"]');return {role:el?.getAttribute('role')??'',text:el?.textContent?.trim().replace(/\\s+/g,' ')??'',buttons:[...el?.querySelectorAll('button')??[]].map(b=>b.textContent.trim()),cls:el?.className??'',expanded:document.querySelector('.byobu-viewer-bar button[aria-label="台本"]')?.getAttribute('aria-expanded')}})()`);
    notes.push('ScriptEditor error UI: ' + JSON.stringify(scriptErrorUi));
    ok('ScriptEditor first-use failure shows alert with retry and close', scriptErrorUi.role === 'alert' && scriptErrorUi.text.includes('台本編集を読み込めませんでした') && scriptErrorUi.buttons.includes('再試行') && scriptErrorUi.buttons.includes('閉じる') && scriptErrorUi.expanded === 'true', JSON.stringify(scriptErrorUi));
    await capture('script-error.png');

    // Close button dismisses the failed editor and clears loading state.
    await evaluate(`(()=>{const el=document.querySelector('[data-lazy-error="script-editor"]');const b=[...el.querySelectorAll('button')].find(b=>b.textContent.trim()==='閉じる');b.click();})()`);
    await waitFor(() => evaluate(`!document.querySelector('[data-lazy-error="script-editor"]') && !document.querySelector('[data-lazy-loading="script-editor"]') && document.querySelector('.byobu-viewer-bar button[aria-label="台本"]').getAttribute('aria-expanded')==='false'`), 'ScriptEditor error dismissed', 6000);

    mark('script-retry-hold-cancel');
    phase = 'script-retry';
    const retryFailRule = addRule(chunks.scriptEditor, 'fail', Infinity);
    await evaluate(`document.querySelector('.byobu-viewer-bar button[aria-label="台本"]').click()`);
    await waitFor(() => evaluate(`!!document.querySelector('[data-lazy-error="script-editor"]')`), 'ScriptEditor error UI again', 10000);
    retryFailRule.done = true;
    const holdRule = addRule(chunks.scriptEditor, 'hold', Infinity);
    await evaluate(`(()=>{const el=document.querySelector('[data-lazy-error="script-editor"]');[...el.querySelectorAll('button')].find(b=>b.textContent.trim()==='再試行').click();})()`);
    await waitFor(() => evaluate(`!!document.querySelector('[data-lazy-loading="script-editor"]')`), 'ScriptEditor loading fallback', 10000);
    const loadingUi = await evaluate(`(()=>{const el=document.querySelector('[data-lazy-loading="script-editor"]');return {role:el?.getAttribute('role')??'',text:el?.textContent?.trim().replace(/\\s+/g,' ')??'',buttons:[...el?.querySelectorAll('button')??[]].map(b=>b.textContent.trim()),expanded:document.querySelector('.byobu-viewer-bar button[aria-label="台本"]')?.getAttribute('aria-expanded'),dialog:!!document.querySelector('dialog.script-editor')}})()`);
    notes.push('ScriptEditor loading UI: ' + JSON.stringify(loadingUi));
    ok('ScriptEditor retry shows loading status with cancel and no editor yet', loadingUi.role === 'status' && loadingUi.text.includes('台本編集を読み込み中') && loadingUi.buttons.includes('キャンセル') && loadingUi.expanded === 'true' && !loadingUi.dialog, JSON.stringify(loadingUi));
    await waitHeld(chunks.scriptEditor);
    await capture('script-loading.png');

    // Escape cancels loading; late resolution must not reopen stale editor.
    const scriptRequestsBeforeCancel = reqCount(chunks.scriptEditor);
    await pressKey('Escape', 'Escape', 27);
    await waitFor(() => evaluate(`!document.querySelector('[data-lazy-loading="script-editor"]') && document.querySelector('.byobu-viewer-bar button[aria-label="台本"]').getAttribute('aria-expanded')==='false'`), 'ScriptEditor loading cancelled', 6000);
    holdRule.done = true;
    await releaseAllHeld(chunks.scriptEditor);
    await sleep(900);
    scriptState = await evaluate(`({
      loading:!!document.querySelector('[data-lazy-loading="script-editor"]'),
      error:!!document.querySelector('[data-lazy-error="script-editor"]'),
      dialog:!!document.querySelector('dialog.script-editor'),
      expanded:document.querySelector('.byobu-viewer-bar button[aria-label="台本"]').getAttribute('aria-expanded')
    })`);
    ok('late ScriptEditor chunk resolution does not reopen a cancelled editor', !scriptState.loading && !scriptState.error && !scriptState.dialog && scriptState.expanded === 'false', JSON.stringify(scriptState));

    // Reopen from cache: no duplicate chunk fetch, editor opens immediately.
    await evaluate(`document.querySelector('.byobu-viewer-bar button[aria-label="台本"]').click()`);
    await waitFor(() => evaluate(`!!document.querySelector('dialog.script-editor[open]')`), 'ScriptEditor dialog after cancelled load', 10000);
    await sleep(300);
    const editorOpen = await evaluate(`(()=>{const d=document.querySelector('dialog.script-editor');return {
      open:!!d?.open,
      label:d?.getAttribute('aria-label')??'',
      line:d?.getAttribute('data-line')??'',
      dirty:d?.getAttribute('data-dirty')??'',
      hasTextarea:!!d?.querySelector('textarea[aria-label="本文"]'),
      textareaValue:d?.querySelector('textarea[aria-label="本文"]')?.value??''
    }})()`);
    notes.push('ScriptEditor open: ' + JSON.stringify(editorOpen));
    ok('ScriptEditor opens from the cancelled load cache without another fetch', editorOpen.open && editorOpen.label === '台本編集' && editorOpen.hasTextarea && reqCount(chunks.scriptEditor) === scriptRequestsBeforeCancel, JSON.stringify({editorOpen, requests: reqCount(chunks.scriptEditor), before: scriptRequestsBeforeCancel}));
    await capture('script-editor.png');

    // ---------- Dirty navigation guard ----------
    mark('script-dirty-guard');
    await evaluate(`(()=>{
      const ta=document.querySelector('dialog.script-editor textarea[aria-label="本文"]');
      const setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;
      setter.call(ta,ta.value+'（テスト）');
      ta.dispatchEvent(new Event('input',{bubbles:true}));
      return true;
    })()`);
    await waitFor(() => evaluate(`document.querySelector('dialog.script-editor')?.getAttribute('data-dirty')==='true'`), 'ScriptEditor dirty state', 6000);
    const dirtyState = await evaluate(`({
      dirty:document.querySelector('dialog.script-editor')?.getAttribute('data-dirty'),
      saveDisabled:document.querySelector('dialog.script-editor button[data-script-save]')?.disabled,
      value:document.querySelector('dialog.script-editor textarea[aria-label="本文"]')?.value??''
    })`);
    notes.push('dirty state: ' + JSON.stringify(dirtyState));
    ok('editing marks ScriptEditor dirty and enables save', dirtyState.dirty === 'true' && dirtyState.saveDisabled === false && dirtyState.value.includes('（テスト）'), JSON.stringify(dirtyState));

    await evaluate(`document.querySelector('.byobu-viewer-bar button[aria-label="素材"]').click()`);
    await waitFor(() => evaluate(`!!document.querySelector('dialog.script-editor .script-confirm[role="alertdialog"]')`), 'ScriptEditor unsaved confirm', 6000);
    const confirmState = await evaluate(`(()=>{const c=document.querySelector('dialog.script-editor .script-confirm');return {
      label:c?.getAttribute('aria-label')??'',
      text:c?.textContent?.trim().replace(/\\s+/g,' ')??'',
      materials:!!document.querySelector('.material-pane'),
      soundOpen:!!document.querySelector('dialog.sound-editor'),
      editorOpen:!!document.querySelector('dialog.script-editor[open]'),
      dirty:document.querySelector('dialog.script-editor')?.getAttribute('data-dirty')
    }})()`);
    notes.push('dirty navigation confirm: ' + JSON.stringify(confirmState));
    ok('dirty navigation to another tool asks before discarding and keeps the editor', confirmState.label === '未保存の変更' && confirmState.text.includes('未保存の変更があります') && !confirmState.materials && !confirmState.soundOpen && confirmState.editorOpen && confirmState.dirty === 'true', JSON.stringify(confirmState));

    await evaluate(`document.querySelector('dialog.script-editor .script-confirm [data-confirm-cancel]').click()`);
    await waitFor(() => evaluate(`!document.querySelector('dialog.script-editor .script-confirm') && document.querySelector('dialog.script-editor')?.getAttribute('data-dirty')==='true'`), 'ScriptEditor confirm cancelled', 6000);
    ok('cancelling dirty navigation keeps the editor and draft', await evaluate(`!!document.querySelector('dialog.script-editor[open]') && document.querySelector('dialog.script-editor').getAttribute('data-dirty')==='true'`));

    // Dirty close -> discard navigates away cleanly.
    await evaluate(`document.querySelector('dialog.script-editor button[data-script-cancel]').click()`);
    await waitFor(() => evaluate(`!!document.querySelector('dialog.script-editor .script-confirm')`), 'ScriptEditor close confirm', 6000);
    await evaluate(`document.querySelector('dialog.script-editor .script-confirm [data-confirm-discard]').click()`);
    await waitFor(() => evaluate(`!document.querySelector('dialog.script-editor') && document.querySelector('.byobu-viewer-bar button[aria-label="台本"]').getAttribute('aria-expanded')==='false'`), 'ScriptEditor discarded close', 6000);
    ok('discarding dirty close closes ScriptEditor without opening another editor', !(await evaluate(`!!document.querySelector('.material-pane') || !!document.querySelector('dialog.sound-editor')`)));

    // ---------- Shortcut entry (line long-press/context event) reopens cached editor ----------
    mark('script-shortcut-entry');
    const scriptRequestsAfterCancel = reqCount(chunks.scriptEditor);
    await evaluate(`window.dispatchEvent(new CustomEvent('byobu-line-edit',{detail:{index:2,script:true,voice:()=>{}}}))`);
    await waitFor(() => evaluate(`!!document.querySelector('dialog.script-editor[open]') && document.querySelector('dialog.script-editor').getAttribute('data-line')==='2'`), 'ScriptEditor opened from byobu-line-edit shortcut entry', 10000);
    const shortcutOpen = await evaluate(`({
      line:document.querySelector('dialog.script-editor')?.getAttribute('data-line'),
      value:document.querySelector('dialog.script-editor textarea[aria-label="本文"]')?.value??'',
      dirty:document.querySelector('dialog.script-editor')?.getAttribute('data-dirty')
    })`);
    notes.push('shortcut entry: ' + JSON.stringify(shortcutOpen));
    ok('shortcut entry opens the cached editor at the requested line with discarded draft', shortcutOpen.line === '2' && !shortcutOpen.value.includes('（テスト）') && shortcutOpen.dirty === 'false' && reqCount(chunks.scriptEditor) === scriptRequestsAfterCancel, JSON.stringify({shortcutOpen, requests: reqCount(chunks.scriptEditor), before: scriptRequestsAfterCancel}));
    await evaluate(`document.querySelector('dialog.script-editor button[aria-label="台本編集を閉じる"]').click()`);
    await waitFor(() => evaluate(`!document.querySelector('dialog.script-editor')`), 'ScriptEditor closed cleanly', 6000);

    // ---------- Back to shelf: project save failure recovery + backup ZIP lazy load ----------
    mark('zip-project-backup');
    await evaluate(`document.querySelector('.byobu-viewer-bar button[aria-label="屏風に戻る"]').click()`);
    await waitFor(() => evaluate(`!!document.querySelector('input[type=file][accept*=".charx"]') && document.body.innerText.includes('ブラウザに保存済みのモジュール')`), 'shelf ready after closing cartridge', 12000);
    for (const file of [chunks.project, chunks.backup, chunks.packAudio]) {
      ok(`before shelf actions: ${file} still not requested`, reqCount(file) === 0, `requests=${reqCount(file)}`);
    }
    phase = 'zip-project';
    ok('project chunk is not requested until project save', phaseReqCount(chunks.project, 'import') === 0 && reqCount(chunks.project) === 0);

    // First project save fails at the lazy chunk, retry succeeds.
    await evaluate(`(()=>{[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='制作保存').click();})()`);
    await waitFor(() => evaluate(`document.body.innerText.includes('制作ファイルに保存')`), 'project save panel', 6000);
    addRule(chunks.project, 'fail', Infinity);
    await evaluate(`(()=>{[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='.byobu を保存').click();})()`);
    await waitFor(() => reqCount(chunks.project) >= 1, 'project chunk request', 8000);
    const projectFailInfo = await waitFor(() => evaluate(`(()=>{const s=[...document.querySelectorAll('small[role="status"]')].map(e=>e.textContent.trim()).find(t=>t&&!t.includes('準備中'));return s||null})()`), 'project save failure info', 8000);
    for (const rule of rules) if (!rule.done && chunks.project.includes(rule.match)) rule.done = true;
    notes.push('project failure info: ' + JSON.stringify(projectFailInfo));
    ok('project save chunk failure reports an error in the shelf', !!projectFailInfo && !projectFailInfo.includes('ダウンロードを開始しました'), String(projectFailInfo));
    await evaluate(`(()=>{[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='.byobu を保存').click();})()`);
    const projectInfo = await waitFor(() => evaluate(`(()=>{const s=[...document.querySelectorAll('small[role="status"]')].map(e=>e.textContent.trim()).find(t=>t.includes('ダウンロードを開始しました'));return s||null})()`), 'project save success info', 10000);
    ok('project save retries the failed lazy chunk and succeeds', !!projectInfo && reqCount(chunks.project) >= 2, `info=${projectInfo} requests=${reqCount(chunks.project)}`);
    ok('project save loads the project ZIP module lazily', phaseReqCount(chunks.project, 'zip-project') >= 2, JSON.stringify(requests.filter(r => r.url.includes(chunks.project)).map(r => assetName(r.url))));

    phase = 'zip-backup';
    await evaluate(`(()=>{[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='全選択').click();})()`);
    await sleep(150);
    await evaluate(`(()=>{[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='選択した作品を書き出す').click();})()`);
    const backupRegion = await waitFor(() => evaluate(`(()=>{const el=document.querySelector('[role="region"][aria-label="書き出したバックアップ"]');return el?el.textContent.trim().replace(/\\s+/g,' ').slice(0,160):null})()`), 'backup export result', 20000);
    await sleep(300);
    notes.push('backup export region: ' + JSON.stringify(backupRegion));
    const exportError = await evaluate(`document.querySelector('[role="alert"]')?.textContent?.trim()??''`);
    ok('backup ZIP export renders a result using the lazy backup module', !!backupRegion && backupRegion.includes('書き出し結果') && !exportError, `${backupRegion} err=${exportError}`);
    ok('backup export loaded the backup ZIP chunk lazily only on use', reqCount(chunks.backup) >= 1 && phaseReqCount(chunks.backup, 'zip-backup') >= 1, `requests=${reqCount(chunks.backup)}`);
    if (fflateChunk) {
      ok('backup export loaded the shared fflate chunk lazily only on use', reqCount(fflateChunk) >= 1 && phaseReqCount(fflateChunk, 'initial') === 0, `requests=${reqCount(fflateChunk)}`);
    }
    ok('packAudio ZIP writer chunk stays unrequested when not used', reqCount(chunks.packAudio) === 0, `requests=${reqCount(chunks.packAudio)}`);
    await capture('shelf-backup.png');
  } catch (e) {
    errors.push('flow @' + checkpoint + ': ' + (e.stack ?? e.message ?? e));
  }

  const uniqueFailed = [...new Set(failed)];
  const result = {
    origin,
    fixture: fixturePath,
    chunks,
    fflateChunk,
    budgetBytes: INITIAL_JS_BUDGET,
    initialJsNetworkBytes: loaded.filter(r => r.phase === 'initial' && /\/assets\/[^/]+\.js(?:\?|$)/.test(r.url)).reduce((sum, e) => sum + (e.bytes || 0), 0),
    indexSize,
    failed: uniqueFailed,
    errors,
    exceptions: [...new Set(exceptions)],
    notes,
    requests: {
      total: requests.length,
      byPhase: Object.fromEntries(['initial', 'import', 'script-error', 'script-retry', 'zip-project', 'zip-backup'].map(p => [p, requests.filter(r => r.phase === p).map(r => assetName(r.url))])),
      counts: Object.fromEntries([...Object.entries(chunks), ...(fflateChunk ? [['fflate', fflateChunk]] : [])].map(([key, file]) => [key, reqCount(file)])),
    },
  };
  writeFileSync(path.join(outDir, 'result.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
  if (uniqueFailed.length || errors.length || exceptions.length) process.exitCode = 1;
} finally {
  try { ws?.close(); } catch {}
  try { chrome.kill(); } catch {}
  await sleep(300);
  try { rmSync(profile, {recursive: true, force: true}); } catch {}
  fixtureServer.close();
}
