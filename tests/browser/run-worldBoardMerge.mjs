// Isolated two-tab headless Chrome QA runner for concurrent WorldBoardEditorModal saves.
// Synthetic fixtures only: no external network, LLM, TTS, or app services.
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const PORT = 5298;
const APP_URL = `http://localhost:${PORT}/`;
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const scratchRoot = process.env.TMPDIR && existsSync(process.env.TMPDIR) ? process.env.TMPDIR : os.tmpdir();
const reportDir = process.argv[2] || path.join(scratchRoot, 'worldBoardMerge5298');
mkdirSync(reportDir, {recursive: true});
const chromeCandidates = [
  process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
];
const chromePath = chromeCandidates.filter(Boolean).find(existsSync);
if (!chromePath) throw Error('Chrome/Edge not found');

const {createServer} = await import('vite');
const vite = await createServer({root:repoRoot,logLevel:'error',server:{host:'localhost',port:PORT,strictPort:true}});
await vite.listen();

const profile = mkdtempSync(path.join(scratchRoot, 'byobu-worldBoardMerge5298-'));
const chrome = spawn(chromePath, [
  '--headless=new', '--lang=ja', '--accept-lang=ja,ja-JP',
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
  '--window-size=1280,1000',
  'about:blank',
], {stdio: 'ignore'});

const INIT_SOURCE = `(() => {
  try { localStorage.setItem('byobu.lang', 'ja'); } catch {}
  try { Object.defineProperty(Navigator.prototype, 'language', {get: () => 'ja', configurable: true}); } catch {}
  try { Object.defineProperty(Navigator.prototype, 'languages', {get: () => ['ja', 'ja-JP'], configurable: true}); } catch {}
  try { Object.defineProperty(navigator, 'language', {get: () => 'ja', configurable: true}); } catch {}
  try { Object.defineProperty(navigator, 'languages', {get: () => ['ja', 'ja-JP'], configurable: true}); } catch {}
  class FakeWS { constructor() { this.readyState = 3; } addEventListener() {} removeEventListener() {} send() {} close() {} dispatchEvent() { return false; } }
  Object.assign(FakeWS, {CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3});
  try { Object.defineProperty(window, 'WebSocket', {value: FakeWS, writable: true, configurable: true}); } catch {}
  window.__mergeFetchCalls = [];
  window.__mergeRealFetch = window.fetch.bind(window);
  window.fetch = (...args) => {
    const raw = args[0] && typeof args[0] === 'object' && 'url' in args[0] ? args[0].url : args[0];
    const url = String(raw ?? '');
    if (/^(https?:)?\\/\\//i.test(url) && !url.startsWith(location.origin + '/') && url !== location.origin) {
      window.__mergeFetchCalls.push(url);
      return Promise.reject(new Error('External network is disabled for worldBoardMerge'));
    }
    return window.__mergeRealFetch(...args);
  };
})();`;

const clients = [];
let browserPort = '';
let tab1;
let tab2;

async function attachClient(wsUrl, label) {
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let nextId = 0;
  const pending = new Map();
  const events = [];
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
  const client = {label, ws, send, events};
  clients.push(client);
  return client;
}

async function waitApp(tab) {
  for (let i = 0; i < 240; i += 1) {
    const state = await tab.send('Runtime.evaluate', {
      expression: `(() => document.readyState === 'complete'
        && !!document.querySelector('#root')?.childElementCount
        && performance.getEntriesByType('resource').some(e => e.name.includes('/src/store/useViewerStore.ts'))
        && performance.getEntriesByType('resource').some(e => e.name.includes('/src/db/database.ts')))()`,
      returnByValue: true,
    });
    if (state.result?.value === true) break;
    await sleep(100);
  }
  await sleep(400);
}

async function setupTab(tab, target, label) {
  await tab.send('Runtime.enable');
  await tab.send('Page.enable');
  await tab.send('Page.addScriptToEvaluateOnNewDocument', {source: INIT_SOURCE});
  await tab.send('Network.enable');
  await tab.send('Network.setBlockedURLs', {urls: ['https://*/*']});
  await tab.send('Page.navigate', {url: APP_URL});
  await waitApp(tab);
  tab.label = label;
  return tab;
}

let callSeq = 0;
async function call(tab, fn, ...args) {
  const serializedArgs = args.map(a => JSON.stringify(a)).join(', ');
  const expr = `import('/tests/browser/worldBoardMerge.js?t=${Date.now()}_${++callSeq}').then(m => m.${fn}(${serializedArgs}))`;
  const evaluated = await tab.send('Runtime.evaluate', {
    expression: expr,
    awaitPromise: true,
    returnByValue: true,
    timeout: 120000,
  });
  if (evaluated.exceptionDetails) {
    const desc = evaluated.exceptionDetails.exception?.description
      ?? evaluated.exceptionDetails.exception?.value
      ?? evaluated.exceptionDetails.text;
    throw Error(`tab ${tab.label} ${fn}: ${desc}`);
  }
  return evaluated.result?.value;
}

async function reloadTab(tab) {
  await tab.send('Page.reload', {ignoreCache: true});
  await waitApp(tab);
}

function clientExceptions(tab) {
  return [...new Set(tab.events
    .filter(e => e.method === 'Runtime.exceptionThrown')
    .map(e => e.params?.exceptionDetails?.exception?.description ?? e.params?.exceptionDetails?.text))];
}

try {
  const portFile = path.join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 150; i += 1) {
    if (existsSync(portFile)) {
      browserPort = readFileSync(portFile, 'utf8').trim().split(/\r?\n/)[0];
      if (browserPort) break;
    }
    await sleep(100);
  }
  if (!browserPort) throw Error('Chrome did not open a DevTools port');
  const base = `http://127.0.0.1:${browserPort}`;
  let page;
  for (let i = 0; i < 50; i += 1) {
    const targets = await (await fetch(base + '/json/list')).json();
    page = targets.find(t => t.type === 'page');
    if (page) break;
    await sleep(100);
  }
  if (!page?.webSocketDebuggerUrl) throw Error('No first page target');
  tab1 = await attachClient(page.webSocketDebuggerUrl, 'A');
  const created = await (await fetch(base + '/json/new?about:blank', {method: 'PUT'})).json();
  if (!created?.webSocketDebuggerUrl) throw Error('No second page target');
  tab2 = await attachClient(created.webSocketDebuggerUrl, 'B');
  await setupTab(tab1, page, 'A');
  await setupTab(tab2, created, 'B');

  const checks = [];
  const failed = [];
  const notes = [];
  const ok = (name, cond, detail = '') => {
    if (cond) checks.push(name);
    else failed.push(detail ? `${name}: ${detail}` : name);
  };
  const short = value => {
    const s = typeof value === 'string' ? value : JSON.stringify(value);
    return s.length > 700 ? s.slice(0, 700) + '…' : s;
  };
  const boards = snap => snap?.workA?.boards ?? [];
  const boardById = (snap, id) => boards(snap).find(b => b.id === id);
  const keyCount = (snap, key) => boards(snap).filter(b => b.hotkey === key).length;
  const ids = snap => boards(snap).map(b => b.id);
  const bi = (snap, index) => boards(snap)[index];
  const canon = value => {
    if (Array.isArray(value)) return value.map(canon);
    if (value && typeof value === 'object') {
      const out = {};
      for (const k of Object.keys(value).sort()) out[k] = canon(value[k]);
      return out;
    }
    return value;
  };
  const same = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));

  const boot0 = await call(tab1, 'snapshot');
  ok('runner: browser boots in Japanese before any fixture reset',
    boot0.navigatorLanguage === 'ja' && boot0.docLang === 'ja',
    short({navigatorLanguage: boot0.navigatorLanguage, docLang: boot0.docLang}));

  const skipEarlyScenarios = process.env.WORLD_MERGE_ONLY === 'r5';
  if (!skipEarlyScenarios) {
  // ---------------- Scenario 1: A edits I, B saves 3rd board, A saves last ----------------
  await call(tab1, 'resetAndSeed');
  const seed1 = await call(tab1, 'snapshot');
  const workB0 = JSON.stringify(seed1.workB);
  const baseB1 = JSON.stringify(boardById(seed1, 'b1'));
  const baseB2 = JSON.stringify(boardById(seed1, 'b2'));
  ok('runner: Japanese UI locale is fixed even on a non-Japanese browser',
    seed1.navigatorLanguage === 'ja' && seed1.docLang === 'ja',
    short({navigatorLanguage: seed1.navigatorLanguage, docLang: seed1.docLang}));
  ok('S1 base has 2 boards and no I/M hotkeys',
    same(ids(seed1), ['b1', 'b2']) && keyCount(seed1, 'I') === 0 && keyCount(seed1, 'M') === 0,
    short(boards(seed1)));

  await call(tab1, 'bootWork', 'work-a');
  await call(tab2, 'bootWork', 'work-a');
  await call(tab1, 'openEditor');
  await call(tab2, 'openEditor');
  const opened1 = await call(tab1, 'snapshot');
  const opened2 = await call(tab2, 'snapshot');
  ok('S1 both tabs open the world editor on the same base (2 boards)',
    opened1.editorOpen && opened2.editorOpen && same(opened1.editorIds, ['b1', 'b2']) && same(opened2.editorIds, ['b1', 'b2']),
    short({a: opened1.editorIds, b: opened2.editorIds}));

  await call(tab1, 'setBoardHotkey', 'b1', 'I');
  const added = await call(tab2, 'addBoardWith', {
    label: '三番目のボード',
    hotkey: 'M',
    timeOptions: '朝, 夜',
  });
  const b3Id = added?.boardId ?? '';
  ok('S1 B adds a distinct 3rd board with label/M shortcut/time options',
    !!b3Id && !['b1', 'b2'].includes(b3Id), short(added));
  const saveB1 = await call(tab2, 'clickSave');
  const afterB1 = await call(tab2, 'snapshot');
  ok('S1 B saves first without conflict: 3 boards stored',
    saveB1.error === '' && same(ids(afterB1), ['b1', 'b2', b3Id]) && boardById(afterB1, b3Id)?.label === '三番目のボード'
      && boardById(afterB1, b3Id)?.hotkey === 'M' && same(boardById(afterB1, b3Id)?.timeOptions, ['朝', '夜']),
    short({save: saveB1, ids: ids(afterB1), b3: boardById(afterB1, b3Id)}));

  const saveA1 = await call(tab1, 'clickSave');
  const afterA1 = await call(tab1, 'snapshot');
  ok('S1 A stale save merges: no error and merge notice shown',
    saveA1.error === '' && saveA1.status === '他のタブの変更を引き継いで保存しました。',
    short(saveA1));
  ok('S1 merged DB keeps all 3 board ids in order with B content and A I shortcut',
    same(ids(afterA1), ['b1', 'b2', b3Id])
      && boardById(afterA1, 'b1')?.hotkey === 'I'
      && boardById(afterA1, 'b1')?.label === '王都の地図'
      && same(boardById(afterA1, 'b1')?.pins, JSON.parse(baseB1).pins)
      && same(boardById(afterA1, 'b2'), JSON.parse(baseB2))
      && boardById(afterA1, b3Id)?.label === '三番目のボード'
      && boardById(afterA1, b3Id)?.hotkey === 'M'
      && same(boardById(afterA1, b3Id)?.timeOptions, ['朝', '夜']),
    short(boards(afterA1)));
  ok('S1 I/M shortcuts are unique after merge',
    keyCount(afterA1, 'I') === 1 && keyCount(afterA1, 'M') === 1
      && boardById(afterA1, 'b1')?.hotkey === 'I' && boardById(afterA1, b3Id)?.hotkey === 'M',
    short({I: keyCount(afterA1, 'I'), M: keyCount(afterA1, 'M')}));
  ok('S1 unrelated work B is byte-for-byte unchanged',
    JSON.stringify(afterA1.workB) === workB0, short({before: workB0, after: afterA1.workB}));
  ok('S1 A editor adopts merged draft (3 board buttons, selected b1 hotkey I)',
    same(afterA1.editorIds, ['b1', 'b2', b3Id]) && afterA1.editorHotkey === 'I'
      && afterA1.activeWorld && same(afterA1.activeWorld, afterA1.workA),
    short({ids: afterA1.editorIds, hotkey: afterA1.editorHotkey, active: afterA1.activeWorld}));

  await reloadTab(tab2);
  await call(tab2, 'bootWork', 'work-a');
  const reloaded1 = await call(tab2, 'snapshot');
  ok('S1 after reload tab B reads the merged 3 boards and I/M from IndexedDB',
    same(ids(reloaded1), ['b1', 'b2', b3Id])
      && reloaded1.activeWorld && same(reloaded1.activeWorld, afterA1.workA)
      && boardById(reloaded1, 'b1')?.hotkey === 'I'
      && boardById(reloaded1, b3Id)?.hotkey === 'M'
      && same(reloaded1.workB, JSON.parse(workB0)),
    short({ids: ids(reloaded1), active: reloaded1.activeWorld}));

  // ---------------- Scenario 2: reverse save order (A saves first, then B saves) ----------------
  await call(tab1, 'resetAndSeed');
  await call(tab2, 'resetClientOnly');
  const seed2 = await call(tab2, 'snapshot');
  ok('S2 reset restores the clean 2-board base', same(ids(seed2), ['b1', 'b2']) && keyCount(seed2, 'I') === 0);
  await call(tab1, 'bootWork', 'work-a');
  await call(tab2, 'bootWork', 'work-a');
  await call(tab1, 'openEditor');
  await call(tab2, 'openEditor');
  await call(tab1, 'setBoardHotkey', 'b1', 'I');
  const saveA2 = await call(tab1, 'clickSave');
  const afterA2 = await call(tab1, 'snapshot');
  ok('S2 A saves its I change first',
    saveA2.error === '' && same(ids(afterA2), ['b1', 'b2']) && boardById(afterA2, 'b1')?.hotkey === 'I',
    short(saveA2));
  const added2 = await call(tab2, 'addBoardWith', {
    label: '逆順の三番目',
    hotkey: 'M',
    timeOptions: '昼, 夕方',
  });
  const b3Id2 = added2?.boardId ?? '';
  const saveB2 = await call(tab2, 'clickSave');
  const afterB2 = await call(tab2, 'snapshot');
  ok('S2 B save (stale base) merges A I change with B 3rd board and reports merge',
    saveB2.error === '' && saveB2.status === '他のタブの変更を引き継いで保存しました。'
      && same(ids(afterB2), ['b1', 'b2', b3Id2])
      && boardById(afterB2, 'b1')?.hotkey === 'I'
      && boardById(afterB2, b3Id2)?.hotkey === 'M'
      && boardById(afterB2, b3Id2)?.label === '逆順の三番目'
      && same(boardById(afterB2, b3Id2)?.timeOptions, ['昼', '夕方']),
    short({save: saveB2, ids: ids(afterB2), b1: boardById(afterB2, 'b1'), b3: boardById(afterB2, b3Id2)}));
  ok('S2 reverse order yields the same 3-board I/M-unique state and leaves work B unchanged',
    keyCount(afterB2, 'I') === 1 && keyCount(afterB2, 'M') === 1
      && same(afterB2.editorIds, ['b1', 'b2', b3Id2])
      && JSON.stringify(afterB2.workB) === workB0,
    short({ids: afterB2.editorIds, workB: afterB2.workB}));

  // ---------------- Scenario 3: same field conflict stops the whole save ----------------
  await call(tab1, 'resetAndSeed');
  await call(tab2, 'resetClientOnly');
  const seed3 = await call(tab1, 'snapshot');
  const workB3 = JSON.stringify(seed3.workB);
  await call(tab1, 'bootWork', 'work-a');
  await call(tab2, 'bootWork', 'work-a');
  await call(tab1, 'openEditor');
  await call(tab2, 'openEditor');
  await call(tab1, 'setBoardLabel', 'b1', 'A改名');
  const saveA3 = await call(tab1, 'clickSave');
  const afterA3 = await call(tab1, 'snapshot');
  ok('S3 A saves its board1 label change first',
    saveA3.error === '' && boardById(afterA3, 'b1')?.label === 'A改名', short(saveA3));
  await call(tab2, 'setBoardLabel', 'b1', 'B改名');
  const conflictAdd = await call(tab2, 'addBoardWith', {label: '競合で保存されない追加'});
  const conflictAddId = conflictAdd?.boardId ?? '';
  const saveB3 = await call(tab2, 'clickSave');
  const afterB3 = await call(tab2, 'snapshot');
  ok('S3 B same-field label conflict notifies and stops the save',
    saveB3.error.includes('他のタブと競合したため保存を停止しました。')
      && saveB3.details.includes('ボード「b1」の名前')
      && saveB3.status === '',
    short(saveB3));
  ok('S3 conflict stops the entire save: DB keeps A label, 2 boards, no B additions, work B untouched',
    same(ids(afterB3), ['b1', 'b2'])
      && !boards(afterB3).some(b => b.id === conflictAddId)
      && boardById(afterB3, 'b1')?.label === 'A改名'
      && JSON.stringify(afterB3.workB) === workB3,
    short({ids: ids(afterB3), b1: boardById(afterB3, 'b1'), workB: afterB3.workB}));
  ok('S3 B editor keeps the unsaved draft after conflict (3 buttons, still dirty)',
    same(afterB3.editorIds, ['b1', 'b2', conflictAddId]) && afterB3.dirty === true,
    short({ids: afterB3.editorIds, dirty: afterB3.dirty}));

  // ---------------- Scenario 4: same shortcut conflict (A saved I on b1, B assigns I to b2) ----------------
  await call(tab1, 'resetAndSeed');
  await call(tab2, 'resetClientOnly');
  const seed4 = await call(tab1, 'snapshot');
  const workB4 = JSON.stringify(seed4.workB);
  await call(tab1, 'bootWork', 'work-a');
  await call(tab2, 'bootWork', 'work-a');
  await call(tab1, 'openEditor');
  await call(tab2, 'openEditor');
  await call(tab1, 'setBoardHotkey', 'b1', 'I');
  const saveA4 = await call(tab1, 'clickSave');
  const afterA4 = await call(tab1, 'snapshot');
  ok('S4 A saves I on b1 first', saveA4.error === '' && boardById(afterA4, 'b1')?.hotkey === 'I', short(saveA4));
  await call(tab2, 'setBoardHotkey', 'b2', 'I');
  const added4 = await call(tab2, 'addBoardWith', {label: 'ショートカット競合で停止'});
  const added4Id = added4?.boardId ?? '';
  const saveB4 = await call(tab2, 'clickSave');
  const afterB4 = await call(tab2, 'snapshot');
  ok('S4 same I shortcut on another board conflicts and notifies',
    saveB4.error.includes('他のタブと競合したため保存を停止しました。')
      && saveB4.details.includes('ショートカット I')
      && saveB4.details.includes('複数のボード'),
    short(saveB4));
  ok('S4 shortcut conflict stops all B writes: I stays unique on b1, b2 unassigned, no 3rd board',
    keyCount(afterB4, 'I') === 1
      && boardById(afterB4, 'b1')?.hotkey === 'I'
      && boardById(afterB4, 'b2') && !Object.hasOwn(boardById(afterB4, 'b2'), 'hotkey')
      && same(ids(afterB4), ['b1', 'b2'])
      && !boards(afterB4).some(b => b.id === added4Id)
      && JSON.stringify(afterB4.workB) === workB4,
    short({ids: ids(afterB4), b1: boardById(afterB4, 'b1'), b2: boardById(afterB4, 'b2')}));

  // ---------------- Scenario 5: reverse shortcut conflict (B saved I on b2, A assigns I to b1) ----------------
  await call(tab1, 'resetAndSeed');
  await call(tab2, 'resetClientOnly');
  const seed5 = await call(tab1, 'snapshot');
  const workB5 = JSON.stringify(seed5.workB);
  await call(tab1, 'bootWork', 'work-a');
  await call(tab2, 'bootWork', 'work-a');
  await call(tab1, 'openEditor');
  await call(tab2, 'openEditor');
  await call(tab2, 'setBoardHotkey', 'b2', 'I');
  const saveB5 = await call(tab2, 'clickSave');
  const afterB5 = await call(tab2, 'snapshot');
  ok('S5 B saves I on b2 first', saveB5.error === '' && boardById(afterB5, 'b2')?.hotkey === 'I', short(saveB5));
  await call(tab1, 'setBoardHotkey', 'b1', 'I');
  const saveA5 = await call(tab1, 'clickSave');
  const afterA5 = await call(tab1, 'snapshot');
  ok('S5 reverse-order duplicate I shortcut conflicts and leaves only B assignment in DB',
    saveA5.error.includes('他のタブと競合したため保存を停止しました。')
      && saveA5.details.includes('ショートカット I')
      && keyCount(afterA5, 'I') === 1
      && boardById(afterA5, 'b2')?.hotkey === 'I'
      && boardById(afterA5, 'b1') && !Object.hasOwn(boardById(afterA5, 'b1'), 'hotkey')
      && JSON.stringify(afterA5.workB) === workB5,
    short({save: saveA5, ids: ids(afterA5), b1: boardById(afterA5, 'b1'), b2: boardById(afterA5, 'b2')}));

  // ---------------- Scenario 6: over-cap merge stops instead of dropping the first tab's items ----------------
  const nearLimitSeed = {boardCount: 11, pinCount: 63, axisCount: 23, statusCount: 15, buttonCount: 31};
  const addedIds = (before, after) => {
    const prev = new Set((before ?? []).map((x) => x?.id));
    return (after ?? []).filter((x) => x && !prev.has(x.id)).map((x) => x.id);
  };
  const countsOf = (world) => ({
    boards: world?.boards?.length ?? 0,
    pins: world?.boards?.[0]?.pins?.length ?? 0,
    axes: world?.axes?.length ?? 0,
    statusItems: world?.statusItems?.length ?? 0,
    buttons: world?.buttons?.length ?? 0,
  });
  const addAllFive = async (tab) => {
    const pin = await call(tab, 'addPinByClick');
    const board = await call(tab, 'addBoardWith', {label: `${tab.label}の追加ボード`});
    const axis = await call(tab, 'addAxisByButton');
    const status = await call(tab, 'addStatusByButton');
    const button = await call(tab, 'addButtonByButton');
    return {pin, board, axis, status, button};
  };

  async function runCapacityOrder(firstTab, secondTab, tag) {
    await call(tab1, 'resetAndSeed', nearLimitSeed);
    await call(tab2, 'resetClientOnly');
    const seed = await call(tab1, 'snapshot');
    const workB0 = JSON.stringify(seed.workB);
    ok(`S6-${tag} base is at 11 boards / 63 pins / 23 axes / 15 status / 31 buttons`,
      same(countsOf(seed.workA), {boards: 11, pins: 63, axes: 23, statusItems: 15, buttons: 31}),
      short(countsOf(seed.workA)));
    await call(tab1, 'bootWork', 'work-a');
    await call(tab2, 'bootWork', 'work-a');
    await call(tab1, 'openEditor');
    await call(tab2, 'openEditor');
    await addAllFive(firstTab);
    const firstSave = await call(firstTab, 'clickSave');
    const afterFirst = await call(firstTab, 'snapshot');
    ok(`S6-${tag} first tab reaches 12/64/24/16/32 and saves`,
      firstSave.error === '' && same(countsOf(afterFirst.workA), {boards: 12, pins: 64, axes: 24, statusItems: 16, buttons: 32}),
      short({save: firstSave, counts: countsOf(afterFirst.workA)}));
    const firstAdded = {
      board: addedIds(seed.workA.boards, afterFirst.workA.boards)[0] ?? '',
      pin: addedIds(seed.workA.boards[0].pins, afterFirst.workA.boards[0].pins)[0] ?? '',
      axis: addedIds(seed.workA.axes, afterFirst.workA.axes)[0] ?? '',
      status: addedIds(seed.workA.statusItems, afterFirst.workA.statusItems)[0] ?? '',
      button: addedIds(seed.workA.buttons, afterFirst.workA.buttons)[0] ?? '',
    };
    const firstWorld = JSON.parse(JSON.stringify(afterFirst.workA));
    ok(`S6-${tag} first tab saved one item in each of the five collections`,
      Object.values(firstAdded).every(Boolean), short(firstAdded));

    const secondAdded = await addAllFive(secondTab);
    ok(`S6-${tag} second tab draft holds its own additions before saving`,
      secondAdded.board.boardId !== firstAdded.board && secondAdded.pin.newPinId !== firstAdded.pin,
      short({second: {board: secondAdded.board.boardId, pin: secondAdded.pin.newPinId}, first: firstAdded}));
    const secondSave = await call(secondTab, 'clickSave');
    const afterSecond = await call(secondTab, 'snapshot');
    const expected = [
      `ボード「${firstAdded.board}」が件数の上限を超えるため保存できません。`,
      `ボード「b1」のピン「${firstAdded.pin}」が件数の上限を超えるため保存できません。`,
      `カスタム軸「${firstAdded.axis}」が件数の上限を超えるため保存できません。`,
      `ステータス項目「${firstAdded.status}」が件数の上限を超えるため保存できません。`,
      `汎用ボタン「${firstAdded.button}」が件数の上限を超えるため保存できません。`,
    ];
    ok(`S6-${tag} second tab over-cap save stops with the five specific category notices`,
      secondSave.error.includes('他のタブと競合したため保存を停止しました。')
        && secondSave.status === ''
        && expected.every((line) => secondSave.details.includes(line)),
      short({save: secondSave, expected}));
    ok(`S6-${tag} rejected save never drops the first tab's stored items (DB unchanged)`,
      same(afterSecond.workA, firstWorld)
        && same(countsOf(afterSecond.workA), {boards: 12, pins: 64, axes: 24, statusItems: 16, buttons: 32})
        && !afterSecond.workA.boards.some((b) => b.id === secondAdded.board.boardId)
        && !afterSecond.workA.boards[0].pins.some((p) => p.id === secondAdded.pin.newPinId)
        && JSON.stringify(afterSecond.workB) === workB0,
      short({counts: countsOf(afterSecond.workA), save: secondSave}));
    ok(`S6-${tag} second tab keeps its unsaved draft after the limit conflict`,
      same(afterSecond.editorCounts, {boards: 12, axes: 24, statusItems: 16, buttons: 32, pins: 64})
        && afterSecond.editorIds.includes(secondAdded.board.boardId)
        && !afterSecond.editorIds.includes(firstAdded.board)
        && afterSecond.dirty === true,
      short({counts: afterSecond.editorCounts, ids: afterSecond.editorIds, dirty: afterSecond.dirty}));

    await reloadTab(secondTab);
    await call(secondTab, 'bootWork', 'work-a');
    const reloaded = await call(secondTab, 'snapshot');
    ok(`S6-${tag} after reload the DB still has the first tab's five items, not the rejected ones`,
      same(reloaded.workA, firstWorld)
        && boardById(reloaded, firstAdded.board)?.label === `${firstTab.label}の追加ボード`
        && !reloaded.workA.boards.some((b) => b.id === secondAdded.board.boardId)
        && reloaded.docLang === 'ja',
      short({counts: countsOf(reloaded.workA), ids: ids(reloaded)}));
  }

  await runCapacityOrder(tab1, tab2, 'A-first');
  await runCapacityOrder(tab2, tab1, 'B-first');

  // ---------------- Scenario 7: exact-limit merge succeeds and keeps both tabs' additions ----------------
  {
    await call(tab1, 'resetAndSeed', {boardCount: 10, pinCount: 62, axisCount: 22, statusCount: 14, buttonCount: 30});
    await call(tab2, 'resetClientOnly');
    const seed = await call(tab1, 'snapshot');
    const workB0 = JSON.stringify(seed.workB);
    await call(tab1, 'bootWork', 'work-a');
    await call(tab2, 'bootWork', 'work-a');
    await call(tab1, 'openEditor');
    await call(tab2, 'openEditor');
    const addA = await addAllFive(tab1);
    const saveA = await call(tab1, 'clickSave');
    const afterA = await call(tab1, 'snapshot');
    ok('S7 first tab saves 11/63/23/15/31 below the caps',
      saveA.error === '' && same(countsOf(afterA.workA), {boards: 11, pins: 63, axes: 23, statusItems: 15, buttons: 31}),
      short({save: saveA, counts: countsOf(afterA.workA)}));
    const addB = await addAllFive(tab2);
    const saveB = await call(tab2, 'clickSave');
    const afterB = await call(tab2, 'snapshot');
    ok('S7 stale second tab reaches each cap exactly and succeeds with merge notice',
      saveB.error === '' && saveB.status === '他のタブの変更を引き継いで保存しました。'
        && same(countsOf(afterB.workA), {boards: 12, pins: 64, axes: 24, statusItems: 16, buttons: 32}),
      short({save: saveB, counts: countsOf(afterB.workA)}));
    const finalBoardIds = (afterB.workA.boards ?? []).map((b) => b.id);
    const finalPinIds = (afterB.workA.boards?.[0]?.pins ?? []).map((p) => p.id);
    ok('S7 exact-limit merge keeps both tabs board and pin additions without loss',
      finalBoardIds.includes(addA.board.boardId) && finalBoardIds.includes(addB.board.boardId)
        && finalPinIds.includes(addA.pin.newPinId) && finalPinIds.includes(addB.pin.newPinId)
        && (afterB.workA.axes ?? []).length === 24 && (afterB.workA.statusItems ?? []).length === 16
        && (afterB.workA.buttons ?? []).length === 32
        && JSON.stringify(afterB.workB) === workB0,
      short({boards: finalBoardIds, pins: finalPinIds.slice(-3), counts: countsOf(afterB.workA)}));
    ok('S7 second tab modal adopts the exact-limit merged draft and clears dirty',
      afterB.editorIds.includes(addA.board.boardId) && afterB.editorIds.includes(addB.board.boardId)
        && afterB.editorIds.length === 12
        && same(afterB.editorCounts, {boards: 12, axes: 24, statusItems: 16, buttons: 32, pins: 64})
        && afterB.dirty === false,
      short({ids: afterB.editorIds, counts: afterB.editorCounts, dirty: afterB.dirty}));
    await reloadTab(tab2);
    await call(tab2, 'bootWork', 'work-a');
    const reloaded = await call(tab2, 'snapshot');
    ok('S7 after reload DB persists the exact-limit 12/64/24/16/32 manifest',
      same(countsOf(reloaded.workA), {boards: 12, pins: 64, axes: 24, statusItems: 16, buttons: 32})
        && boardById(reloaded, addA.board.boardId) && boardById(reloaded, addB.board.boardId)
        && reloaded.activeWorld && same(reloaded.activeWorld, reloaded.workA),
      short({counts: countsOf(reloaded.workA), ids: ids(reloaded)}));
  }

  // ---------------- Scenario 8: Lua-only save syncs the latest boards into the open modal ----------------
  {
    await call(tab1, 'resetAndSeed');
    await call(tab2, 'resetClientOnly');
    const seed = await call(tab1, 'snapshot');
    const workB0 = JSON.stringify(seed.workB);
    await call(tab1, 'bootWork', 'work-a');
    await call(tab2, 'bootWork', 'work-a');
    await call(tab1, 'openEditor');
    await call(tab2, 'openEditor');
    const addedA = await call(tab1, 'addBoardWith', {label: 'Lua同期テスト用ボード'});
    const saveA = await call(tab1, 'clickSave');
    const afterA = await call(tab1, 'snapshot');
    ok('S8 A adds a third board and saves while B still has the 2-board draft',
      saveA.error === '' && afterA.workA.boards.length === 3
        && afterA.workA.boards.some((b) => b.id === addedA.boardId),
      short({save: saveA, ids: ids(afterA)}));
    const beforeB = await call(tab2, 'snapshot');
    ok('S8 B modal is still stale with 2 boards before the Lua-only save',
      beforeB.editorIds.length === 2 && !beforeB.editorIds.includes(addedA.boardId),
      short(beforeB.editorIds));
    const lua = "const marker = 'r4-lua-sync'\nfunction on_init(ctx) return {} end";
    await call(tab2, 'setLuaSource', lua);
    const saveLua = await call(tab2, 'clickSave');
    const afterLua = await call(tab2, 'snapshot');
    ok('S8 Lua-only save succeeds and reports merging the other tab boards',
      saveLua.error === '' && saveLua.status === '他のタブの変更を引き継いで保存しました。',
      short(saveLua));
    ok('S8 DB keeps the other tab board and stores B Lua engine',
      afterLua.workA.boards.length === 3
        && afterLua.workA.boards.some((b) => b.id === addedA.boardId)
        && afterLua.workAEngine?.api === 1 && afterLua.workAEngine?.lua === lua
        && JSON.stringify(afterLua.workB) === workB0,
      short({ids: ids(afterLua), engine: afterLua.workAEngine}));
    ok('S8 modal immediately shows the latest 3 boards and becomes clean',
      afterLua.editorIds.length === 3 && afterLua.editorIds.includes(addedA.boardId)
        && afterLua.editorCounts.boards === 3 && afterLua.dirty === false,
      short({ids: afterLua.editorIds, counts: afterLua.editorCounts, dirty: afterLua.dirty}));
    ok('S8 B active cartridge is synced with the latest world and engine',
      afterLua.activeWorld?.boards?.length === 3
        && afterLua.activeWorld.boards.some((b) => b.id === addedA.boardId)
        && afterLua.activeEngine?.lua === lua,
      short({active: ids(afterLua), engine: afterLua.activeEngine}));
    await reloadTab(tab2);
    await call(tab2, 'bootWork', 'work-a');
    const reloaded = await call(tab2, 'snapshot');
    ok('S8 after reload DB still has the synced boards and Lua engine',
      reloaded.workA.boards.length === 3
        && reloaded.workA.boards.some((b) => b.id === addedA.boardId)
        && reloaded.workAEngine?.lua === lua,
      short({ids: ids(reloaded), engine: reloaded.workAEngine}));
  }

  }

  // ---------------- Scenario 9: save in-flight (real DB wait) blocks edits/double save/close; failure recovers ----------------
  {
    await call(tab1, 'resetAndSeed');
    await call(tab2, 'resetClientOnly');
    await call(tab1, 'bootWork', 'work-a');
    await call(tab1, 'openEditor');
    await call(tab1, 'setBoardLabel', 'b1', 'A保存名');
    const before9 = await call(tab1, 'snapshot');
    ok('S9-1 base draft label set before save',
      before9.boardLabelValue === 'A保存名' && before9.dirty === true,
      short({label: before9.boardLabelValue, dirty: before9.dirty}));

    await call(tab1, 'installDbSaveGate');
    await call(tab1, 'installConfirmSpy', false);
    await call(tab1, 'holdDbPut');
    const started9 = await call(tab1, 'startSave');
    await sleep(200);
    const pending9 = await call(tab1, 'snapshot', {skipDb: true});
    ok('S9-2 save waits on simulated DB write: status, disabled fieldset, inert, disabled save/inputs',
      pending9.editorOpen === true && pending9.editorSaving === true
        && pending9.saveDisabled === true && pending9.saveText === '保存中…'
        && pending9.modalDisabled === true && pending9.modalBusy === 'true' && pending9.modalInert === true
        && pending9.boardLabelDisabled === true && pending9.addBoardDisabled === true
        && pending9.savingStatusVisible === true && started9.putCalls === 0,
      short({editorSaving: pending9.editorSaving, saveDisabled: pending9.saveDisabled, saveText: pending9.saveText,
        modalDisabled: pending9.modalDisabled, modalBusy: pending9.modalBusy, modalInert: pending9.modalInert,
        boardLabelDisabled: pending9.boardLabelDisabled, addBoardDisabled: pending9.addBoardDisabled,
        savingStatusVisible: pending9.savingStatusVisible, putCalls: started9.putCalls}));

    await call(tab1, 'setBoardLabel', 'b1', '保存中B');
    await call(tab1, 'startSave');
    const double9 = await call(tab1, 'dbPutCount');
    ok('S9-3 double save during pending wait does not start another DB put',
      double9.calls === 0, short(double9));

    await call(tab1, 'pressEscape');
    await call(tab1, 'clickEditorCloseButton');
    const closedTry9 = await call(tab1, 'snapshot', {skipDb: true});
    const confirmTry9 = await call(tab1, 'confirmState');
    ok('S9-4 Escape and header close during saving keep the editor open without any confirm',
      closedTry9.editorOpen === true && confirmTry9.calls.length === 0,
      short({editorOpen: closedTry9.editorOpen, confirm: confirmTry9}));

    await call(tab1, 'releaseDbPut');
    await call(tab1, 'waitSaveSettled');
    const done9 = await call(tab1, 'snapshot');
    const confirmDone9 = await call(tab1, 'confirmState');
    const putDone9 = await call(tab1, 'dbPutCount');
    ok('S9-5 release completes single save: A stored, input A restored, editing re-enabled, no pending B leaked',
      done9.editorOpen === true && done9.editorSaving === false && done9.modalDisabled === false
        && done9.modalBusy === 'false' && done9.modalInert === false
        && done9.saveDisabled === false && done9.saveText === '保存'
        && done9.boardLabelValue === 'A保存名' && done9.dirty === false
        && boardById(done9, 'b1')?.label === 'A保存名'
        && putDone9.calls === 1 && confirmDone9.calls.length === 0,
      short({editorSaving: done9.editorSaving, modalDisabled: done9.modalDisabled, saveText: done9.saveText,
        label: done9.boardLabelValue, dbLabel: boardById(done9, 'b1')?.label, dirty: done9.dirty,
        putCalls: putDone9.calls, confirm: confirmDone9.calls.length}));

    await call(tab1, 'setBoardLabel', 'b1', '失敗後も残る名前');
    await call(tab1, 'holdDbPut');
    await call(tab1, 'startSave');
    await sleep(180);
    const pendingFail9 = await call(tab1, 'snapshot', {skipDb: true});
    ok('S9-6 second pending save freezes editing again',
      pendingFail9.editorSaving === true && pendingFail9.modalDisabled === true
        && pendingFail9.saveDisabled === true && pendingFail9.boardLabelDisabled === true,
      short({editorSaving: pendingFail9.editorSaving, modalDisabled: pendingFail9.modalDisabled}));
    await call(tab1, 'pressEscape');
    const pendingFailClose9 = await call(tab1, 'snapshot', {skipDb: true});
    const confirmFail9 = await call(tab1, 'confirmState');
    ok('S9-7 close during second pending save is still blocked',
      pendingFailClose9.editorOpen === true && confirmFail9.calls.length === 0,
      short({editorOpen: pendingFailClose9.editorOpen, confirm: confirmFail9.calls.length}));

    await call(tab1, 'releaseDbPut', {fail: true});
    await call(tab1, 'waitSaveSettled');
    const failed9 = await call(tab1, 'snapshot');
    const putFailed9 = await call(tab1, 'dbPutCount');
    ok('S9-8 DB failure restores editing and keeps the unsaved draft in the input; DB still has A',
      failed9.editorOpen === true && failed9.editorSaving === false && failed9.modalDisabled === false
        && failed9.saveDisabled === false && failed9.boardLabelValue === '失敗後も残る名前'
        && failed9.errorText.includes('模擬DB保存失敗') && failed9.dirty === true
        && boardById(failed9, 'b1')?.label === 'A保存名' && putFailed9.calls === 2,
      short({editorSaving: failed9.editorSaving, modalDisabled: failed9.modalDisabled, label: failed9.boardLabelValue,
        error: failed9.errorText, dirty: failed9.dirty, dbLabel: boardById(failed9, 'b1')?.label, putCalls: putFailed9.calls}));

    await call(tab1, 'pressEscape');
    const confirmAfterFail9 = await call(tab1, 'confirmState');
    const afterEscFail9 = await call(tab1, 'snapshot');
    ok('S9-9 after failure Escape asks the dirty-discard confirm and cancel keeps the modal open',
      afterEscFail9.editorOpen === true && confirmAfterFail9.calls.length === 1
        && confirmAfterFail9.calls[0].includes('未保存'),
      short({editorOpen: afterEscFail9.editorOpen, confirm: confirmAfterFail9}));

    const retry9 = await call(tab1, 'clickSave');
    const retried9 = await call(tab1, 'snapshot');
    const putRetry9 = await call(tab1, 'dbPutCount');
    ok('S9-10 retry after failure saves the recovered draft cleanly',
      retry9.error === '' && retried9.editorSaving === false && retried9.boardLabelValue === '失敗後も残る名前'
        && retried9.dirty === false && boardById(retried9, 'b1')?.label === '失敗後も残る名前'
        && putRetry9.calls === 3,
      short({save: retry9.error, label: retried9.boardLabelValue, dbLabel: boardById(retried9, 'b1')?.label,
        dirty: retried9.dirty, putCalls: putRetry9.calls}));
    await call(tab1, 'installConfirmSpy', false);
    await call(tab1, 'pressEscape');
    const closedClean9 = await call(tab1, 'snapshot');
    const cleanConfirm9 = await call(tab1, 'confirmState');
    ok('S9-11 clean editor closes with Escape after successful retry without confirm',
      closedClean9.editorOpen === false && cleanConfirm9.calls.length === 0,
      short({open: closedClean9.editorOpen, confirm: cleanConfirm9}));
    await call(tab1, 'resetConfirmSpy');
  }

  // ---------------- Scenario 10: roster count, 64 pre-check, empty/orphan exclusion ----------------
  {
    // (a) Existing 65 valid cast memos: UI shows the real overflow and blocks
    // before sanitize with its own explicit message; DB is left untouched.
    await call(tab1, 'resetAndSeed', {castCount: 65, rosterNoteCount: 65});
    await call(tab2, 'resetClientOnly');
    await call(tab1, 'bootWork', 'work-a');
    await call(tab1, 'openEditor');
    const opened10 = await call(tab1, 'snapshot');
    await call(tab1, 'selectEditorTabByData', 'roster');
    const roster10 = await call(tab1, 'rosterState');
    ok('S10-1 over-cap cast memos show the real count 65 / 64 with a limit warning',
      opened10.rosterCount === 65 && opened10.rosterLimit === 64 && opened10.rosterNoteIds.length === 65
        && roster10.tabLabel.includes('65 / 64') && roster10.overLimitVisible === true,
      short({count: opened10.rosterCount, limit: opened10.rosterLimit, ids: opened10.rosterNoteIds.length,
        tab: roster10.tabLabel, warning: roster10.overLimitVisible}));

    await call(tab1, 'setEditorLanguage', 'ja');
    await call(tab1, 'setRosterNote', 'actor1', '変更後');
    const blockedSave10 = await call(tab1, 'clickSave');
    const afterBlocked10 = await call(tab1, 'snapshot');
    ok('S10-2 save over 64 stops before sanitize with the UI roster error and leaves DB untouched',
      blockedSave10.error.includes('人物名簿のメモは最大 64 人分までです。')
        && afterBlocked10.editorSaving === false && afterBlocked10.modalDisabled === false
        && afterBlocked10.saveDisabled === false && afterBlocked10.dirty === true
        && Object.keys(afterBlocked10.workA?.rosterNotes ?? {}).length === 65,
      short({save: blockedSave10.error, count: afterBlocked10.rosterCount,
        dbCount: Object.keys(afterBlocked10.workA?.rosterNotes ?? {}).length}));

    // r6: following the on-screen instruction (empty one memo) must be enough.
    await call(tab1, 'clearRosterNote', 'actor1');
    const reduced10 = await call(tab1, 'rosterState');
    const reducedSave10 = await call(tab1, 'clickSave');
    const reducedDone10 = await call(tab1, 'snapshot');
    const reducedNotes10 = reducedDone10.workA?.rosterNotes ?? {};
    ok('S10-2b emptying one of 65 stored memos saves the other 64 exactly',
      reduced10.rosterCount === 64 && reducedSave10.error === '' && reducedDone10.dirty === false
        && Object.keys(reducedNotes10).length === 64 && !Object.hasOwn(reducedNotes10, 'actor1')
        && Object.entries(reducedNotes10).every(([id, n]) => n.role === `役 ${id.slice(5)}` && n.profile === `紹介 ${id.slice(5)}`),
      short({save: reducedSave10.error, count: reduced10.rosterCount, db: Object.keys(reducedNotes10).length,
        has65: Object.hasOwn(reducedNotes10, 'actor65'), dirty: reducedDone10.dirty}));
    await call(tab1, 'installConfirmSpy', true);
    await call(tab1, 'pressEscape');
    await call(tab1, 'resetConfirmSpy');

    // (b) 64 real memos + an empty memo for a 65th actor: the empty one is not
    // counted, the 65th input is blocked until a slot is freed, then save works.
    await call(tab1, 'resetAndSeed', {
      castCount: 65,
      rosterNoteCount: 64,
      rosterNotes: { actor65: { role: '   ', profile: '' } },
    });
    await call(tab2, 'resetClientOnly');
    await call(tab1, 'bootWork', 'work-a');
    await call(tab1, 'openEditor');
    const openedEmpty10 = await call(tab1, 'snapshot');
    await call(tab1, 'selectEditorTabByData', 'roster');
    const rosterEmpty10 = await call(tab1, 'rosterState');
    ok('S10-3 empty cast memo is excluded from count and slots (64 / 64)',
      openedEmpty10.rosterCount === 64 && openedEmpty10.rosterNoteIds.length === 64
        && !openedEmpty10.rosterNoteIds.includes('actor65')
        && rosterEmpty10.tabLabel.includes('64 / 64') && rosterEmpty10.overLimitVisible === false,
      short({count: openedEmpty10.rosterCount, has65: openedEmpty10.rosterNoteIds.includes('actor65'),
        tab: rosterEmpty10.tabLabel, warning: rosterEmpty10.overLimitVisible}));

    await call(tab1, 'setRosterNote', 'actor65', '追加できない');
    const afterDenied10 = await call(tab1, 'rosterState');
    ok('S10-4 adding a 65th memo is rejected before it enters the draft',
      afterDenied10.rosterCount === 64 && !afterDenied10.rosterIds.includes('actor65')
        && afterDenied10.errorText.includes('最大 64 人分'),
      short({count: afterDenied10.rosterCount, has65: afterDenied10.rosterIds.includes('actor65'),
        error: afterDenied10.errorText}));

    await call(tab1, 'clearRosterNote', 'actor1');
    const afterClear10 = await call(tab1, 'rosterState');
    ok('S10-5 clearing one memo drops the count to 63 and removes the emptied entry',
      afterClear10.rosterCount === 63 && !afterClear10.rosterIds.includes('actor1'),
      short({count: afterClear10.rosterCount, hasActor1: afterClear10.rosterIds.includes('actor1')}));

    await call(tab1, 'setRosterNote', 'actor65', '追加', '追加プロフィール');
    const afterAdd10 = await call(tab1, 'rosterState');
    ok('S10-6 the freed slot accepts actor65 and returns to 64',
      afterAdd10.rosterCount === 64 && afterAdd10.rosterIds.includes('actor65')
        && afterAdd10.actor65Value === '追加',
      short({count: afterAdd10.rosterCount, has65: afterAdd10.rosterIds.includes('actor65'),
        value: afterAdd10.actor65Value}));

    const saveOk10 = await call(tab1, 'clickSave');
    const saved10 = await call(tab1, 'snapshot');
    const dbNotes10 = saved10.workA?.rosterNotes ?? {};
    ok('S10-7 saving at exactly 64 succeeds, stores actor65 and drops the cleared actor1',
      saveOk10.error === '' && saved10.editorSaving === false
        && Object.keys(dbNotes10).length === 64
        && dbNotes10.actor65?.role === '追加' && dbNotes10.actor65?.profile === '追加プロフィール'
        && !Object.hasOwn(dbNotes10, 'actor1'),
      short({save: saveOk10.error, dbCount: Object.keys(dbNotes10).length,
        actor65: dbNotes10.actor65, hasActor1: Object.hasOwn(dbNotes10, 'actor1')}));
    await call(tab1, 'installConfirmSpy', false);
    await call(tab1, 'pressEscape');
    const closedSaved10 = await call(tab1, 'snapshot');
    const closedConfirm10 = await call(tab1, 'confirmState');
    ok('S10-7b clean editor closes after saving without confirm',
      closedSaved10.editorOpen === false && closedConfirm10.calls.length === 0,
      short({open: closedSaved10.editorOpen, confirm: closedConfirm10}));
    await call(tab1, 'resetConfirmSpy');

    // (c) Orphan memos (actor not in cast) and empty memos stay out of draft/count;
    // the store archives the orphan memo instead of keeping it in byobuWorld.
    await call(tab1, 'resetAndSeed', {
      castCount: 2,
      rosterNotes: { actor1: { role: '主人公' }, ghost: { role: '孤立' }, empty: { role: '  ' } },
    });
    await call(tab2, 'resetClientOnly');
    await call(tab1, 'bootWork', 'work-a');
    await call(tab1, 'openEditor');
    const orphanOpen10 = await call(tab1, 'snapshot');
    ok('S10-8 orphan and empty memos are excluded from the editor draft and count',
      orphanOpen10.rosterCount === 1 && same(orphanOpen10.rosterNoteIds, ['actor1']),
      short({count: orphanOpen10.rosterCount, ids: orphanOpen10.rosterNoteIds}));
    await call(tab1, 'setRosterNote', 'actor1', '主人公', '孤立メモ確認');
    const orphanSave10 = await call(tab1, 'clickSave');
    const orphanSaved10 = await call(tab1, 'snapshot');
    const archive10 = orphanSaved10.workAArchive ?? [];
    ok('S10-9 saving keeps orphan/empty memos out of the editor draft and archives the orphan',
      orphanSave10.error === '' && same(orphanSaved10.rosterNoteIds, ['actor1'])
        && orphanSaved10.workA?.rosterNotes?.actor1?.profile === '孤立メモ確認'
        && !Object.hasOwn(orphanSaved10.workA?.rosterNotes ?? {}, 'ghost')
        && archive10.some((entry) => entry?.actorId === 'ghost' && entry?.note?.role === '孤立'),
      short({save: orphanSave10.error, ids: orphanSaved10.rosterNoteIds,
        actor1: orphanSaved10.workA?.rosterNotes?.actor1,
        rosterKeys: Object.keys(orphanSaved10.workA?.rosterNotes ?? {}),
        archive: archive10.map((entry) => entry?.actorId)}));
    await call(tab1, 'installConfirmSpy', true);
    await call(tab1, 'pressEscape');
    await call(tab1, 'resetConfirmSpy');
  }

  // ---------------- Scenario 11: multiple conflicts render one localized line each ----------------
  {
    await call(tab1, 'resetAndSeed');
    await call(tab2, 'resetClientOnly');
    await call(tab1, 'bootWork', 'work-a');
    await call(tab2, 'bootWork', 'work-a');
    await call(tab1, 'openEditor');
    await call(tab2, 'openEditor');
    await call(tab1, 'setBoardLabel', 'b1', 'A改名1');
    await call(tab1, 'setBoardLabel', 'b2', 'A改名2');
    const saveA11 = await call(tab1, 'clickSave');
    await call(tab2, 'setBoardLabel', 'b1', 'B改名1');
    await call(tab2, 'setBoardLabel', 'b2', 'B改名2');
    const saveB11 = await call(tab2, 'clickSave');
    const ja11 = await call(tab2, 'conflictDisplayState');
    ok('S11-1 same-field conflicts on two boards render as separate Japanese lines',
      saveA11.error === '' && saveB11.error.includes('他のタブと競合したため保存を停止しました。')
        && ja11.detailLines.length === 2
        && ja11.detailLines.some((line) => line.includes('ボード「b1」の名前'))
        && ja11.detailLines.some((line) => line.includes('ボード「b2」の名前')),
      short({save: saveB11.error, lines: ja11.detailLines}));
    for (const lang of ['en', 'zh-CN', 'zh-TW', 'ko']) {
      await call(tab2, 'setEditorLanguage', lang);
      const shown11 = await call(tab2, 'conflictDisplayState');
      ok(`S11-2 conflict notice and both item lines translate in ${lang}`,
        shown11.detailLines.length === 2
          && shown11.errorText.trim().length > 0
          && !/[\u3040-\u30ff]/.test(shown11.errorText)
          && !/ボード|名前|他のタブ/.test(shown11.detailLines.join(' '))
          && shown11.detailLines.some((line) => /Board|面板|보드/.test(line)),
        short({lang, error: shown11.errorText, lines: shown11.detailLines}));
    }
    await call(tab2, 'setEditorLanguage', 'ja');
    await call(tab1, 'resetConfirmSpy');
  }


  // ---------------- Scenario 12: image upload and save/close exclude each other (r6) ----------------
  {
    await call(tab1, 'resetAndSeed');
    await call(tab2, 'resetClientOnly');
    await call(tab1, 'bootWork', 'work-a');
    await call(tab1, 'openEditor');
    await call(tab1, 'setBoardLabel', 'b1', '読込中の保存');
    await call(tab1, 'installConfirmSpy', true);
    await call(tab1, 'holdDbPut');
    const picked12 = await call(tab1, 'pickBoardBackground', 'forest.png');
    await call(tab1, 'startSave');
    await call(tab1, 'pressEscape');
    const pending12 = await call(tab1, 'snapshot', {skipDb: true});
    const confirm12 = await call(tab1, 'confirmState');
    ok('S12-1 save and close are blocked while the background image is still being stored',
      picked12.saveDisabled === true && pending12.saveDisabled === true && pending12.editorSaving === false
        && pending12.editorOpen === true && confirm12.calls.length === 0,
      short({picked12, save: pending12.saveDisabled, saving: pending12.editorSaving, open: pending12.editorOpen, confirm: confirm12.calls}));
    await call(tab1, 'releaseDbPut');
    await call(tab1, 'waitSaveSettled');
    await sleep(300);
    const save12 = await call(tab1, 'clickSave');
    const done12 = await call(tab1, 'snapshot');
    ok('S12-2 after the upload the assigned background is saved with the label',
      save12.error === '' && done12.dirty === false && boardById(done12, 'b1')?.label === '読込中の保存'
        && !!boardById(done12, 'b1')?.backgroundImage,
      short({save: save12, board: boardById(done12, 'b1'), dirty: done12.dirty}));
    await call(tab1, 'pressEscape');
    await call(tab1, 'resetConfirmSpy');
  }

  const finalA = await call(tab1, 'snapshot');
  const finalB = await call(tab2, 'snapshot');
  ok('runner: no external fetch was attempted in either tab',
    finalA.fetchCalls.length === 0 && finalB.fetchCalls.length === 0,
    short({A: finalA.fetchCalls, B: finalB.fetchCalls}));
  const exceptions = [...clientExceptions(tab1).map(e => 'A: ' + e), ...clientExceptions(tab2).map(e => 'B: ' + e)];
  notes.push(`checks: ${checks.length}, failed: ${failed.length}, exceptions: ${exceptions.length}`);

  const report = {checks, failed, exceptions, notes};
  const reportPath = path.join(reportDir, 'report.json');
  writeFileSync(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    passed: checks.length,
    failed,
    exceptions,
    notes,
    report: reportPath,
  }, null, 2));
  if (failed.length || exceptions.length) process.exitCode = 1;
} catch (e) {
  const reportPath = path.join(reportDir, 'report.json');
  const exceptions = [];
  for (const tab of [tab1, tab2]) {
    if (!tab) continue;
    for (const event of tab.events ?? []) {
      if (event.method === 'Runtime.exceptionThrown') {
        const detail = event.params?.exceptionDetails;
        exceptions.push(`tab ${tab.label}: ${detail?.exception?.description ?? detail?.text ?? 'exception'}`);
      }
      if (event.method === 'Runtime.consoleAPICalled' && event.params?.type === 'error') {
        const text = (event.params.args ?? []).map((arg) => arg.value ?? arg.description ?? '').join(' ');
        exceptions.push(`tab ${tab.label} console.error: ${text}`);
      }
    }
  }
  const report = {checks: [], failed: ['runner exception: ' + (e?.stack ?? e?.message ?? String(e))], exceptions, notes: []};
  writeFileSync(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({passed: 0, failed: report.failed, exceptions, report: reportPath}, null, 2));
  process.exitCode = 1;
} finally {
  for (const client of clients) {
    try { client.ws.close(); } catch { /* ignore */ }
  }
  try { chrome.kill(); } catch { /* ignore */ }
  await sleep(300);
  try { rmSync(profile, {recursive: true, force: true}); } catch { /* ignore */ }
  await vite.close();
}
