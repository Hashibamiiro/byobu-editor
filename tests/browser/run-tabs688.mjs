// Real tabs of Chrome: what is written about a material belongs to that one, not to its name; and what is asked before everything is replaced can be read in every language.
// Usage: node tests/browser/run-tabs688.mjs [reportDir]   (localhost:5545, a fresh profile, no request leaves this machine)
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const PORT = 5545, APP = `http://localhost:${PORT}/`, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const scratch = process.env.TMPDIR && existsSync(process.env.TMPDIR) ? process.env.TMPDIR : os.tmpdir();
const chromePath = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].filter(Boolean).find(existsSync);
if (!chromePath) throw Error('Chrome/Edge not found');
const { createServer } = await import('vite');
const vite = await createServer({ root, logLevel: 'error', server: { host: 'localhost', port: PORT, strictPort: true } });
await vite.listen();
const profile = mkdtempSync(path.join(scratch, 'byobu-tabs688-'));
const chrome = spawn(chromePath, ['--headless=new', '--lang=ja', '--disable-gpu', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--no-first-run', '--no-default-browser-check', '--user-data-dir=' + profile, '--remote-debugging-port=0', '--window-size=1280,1000', 'about:blank'], { stdio: 'ignore' });

const failed = []; let passed = 0;
const ok = (name, yes, more) => { if (yes) { passed += 1; console.log('ok ' + name); } else { failed.push(name); console.log(`FAIL ${name}${more === undefined ? '' : ` — ${JSON.stringify(more)}`}`); } };
const HELP = `(() => { try { localStorage.setItem('byobu.lang', 'ja'); } catch {}
  window.__type = (el, value) => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); };
  window.__at = (when, job) => new Promise((r, no) => { const go = () => { if (Date.now() < when) { setTimeout(go, 0); return; } try { job(); r(true); } catch (e) { no(e); } }; go(); }); })();`;
/** One tab, over a connection of its own; in a window of its own, so that both are on screen. */
async function open(base) {
  const whole = new WebSocket((await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { whole.onopen = resolve; whole.onerror = reject; });
  const target = await new Promise((resolve) => { whole.onmessage = (e) => resolve(JSON.parse(e.data).result.targetId); whole.send(JSON.stringify({ id: 1, method: 'Target.createTarget', params: { url: 'about:blank', newWindow: true } })); });
  whole.close();
  const made = (await (await fetch(`${base}/json/list`)).json()).find((t) => t.id === target), ws = new WebSocket(made.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let id = 0; const waits = new Map(), errors = [];
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) { const w = waits.get(m.id); waits.delete(m.id); m.error ? w.reject(Error(m.error.message)) : w.resolve(m.result); } else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description); else if (m.method === 'Page.javascriptDialogOpening') void send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {}); };
  const send = (method, params = {}) => new Promise((resolve, reject) => { waits.set(++id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
  const run = async (expression) => { const r = await send('Runtime.evaluate', { expression: `(async () => { ${expression} })()`, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value; };
  const load = async () => { await run('window.__old = true'); await send('Page.navigate', { url: APP }); for (let i = 0; i < 300; i += 1) { if (await Promise.race([sleep(1000), run(`return !window.__old && document.readyState === 'complete' && !!document.querySelector('#root')?.childElementCount && performance.getEntriesByType('resource').some((e) => e.name.includes('/src/store/useViewerStore.ts'))`).catch(() => false)])) break; await sleep(100); } await sleep(400); await run(`window.__store = (await import('/src/store/useViewerStore.ts')).useViewerStore; const { db } = await import('/src/db/database.ts');
    if (!(await db.cartridges.get('t'))) await db.cartridges.put({ id: 't', name: '二つのタブ', fileName: 't.charx', importedAt: 1, assetCount: 0, card: { spec: 'chara_card_v3', data: { name: '二つのタブ', extensions: { byobu: { cast: { narrator: { name: '地の文', slot: 0 }, a: { name: 'アリス', slot: 1 } }, initialCast: ['a'], lines: [{ lineId: 'l1', speaker: 'a', text: 'はい' }] } } } } });
    const s = () => window.__store.getState(); await s().bootstrap(); await s().selectCartridge('t'); for (let i = 0; i < 100 && (s().activeCartridge?.id !== 't' || s().loading); i += 1) await new Promise((r) => setTimeout(r, 50));`); };
  await send('Runtime.enable'); await send('Page.enable'); await send('Network.enable'); await send('Network.setBlockedURLs', { urls: ['https://*/*'] }); await send('Page.addScriptToEvaluateOnNewDocument', { source: HELP });
  await load();
  return { run, load, errors, close: () => ws.close() };
}
const LLM = 'byobu:llm-config:v1', PEOPLE = 'byobu:personas:v1';
let code = 0;
try {
  let port = ''; for (let i = 0; i < 150 && !port; i += 1) { const f = path.join(profile, 'DevToolsActivePort'); if (existsSync(f)) port = readFileSync(f, 'utf8').trim().split(/\r?\n/)[0]; if (!port) await sleep(100); }
  const base = `http://127.0.0.1:${port}`, a = await open(base), b = await open(base), tabs = [a, b];
  const stored = (key) => a.run(`return JSON.parse(localStorage.getItem(${JSON.stringify(key)}))`), field = `document.querySelector('[data-llm-field="name"]')`;
  const setting = `window.__store.getState().llmConfig`, inPreset = (change) => `window.__store.getState().updateLlmConfig({ ...${setting}, presets: ${setting}.presets.map((p) => ({ ...p, ${change} })) })`;
  const slots = (on) => `customPrompts: [{ id: 's', label: 'S', role: 'system', content: 'SECRET', enabled: ${on}, position: 'after_system' }]`;
  const both = async (one, two) => { const when = Date.now() + 250; await Promise.all([a.run(`return window.__at(${when}, () => { ${one} })`), b.run(`return window.__at(${when}, () => { ${two} })`)]); await sleep(500); };

  const c = await open(base); tabs.push(c);
  const hold = () => c.run(`await new Promise((r) => { void navigator.locks.request('byobu-settings', () => new Promise((free) => { window.__free = free; r(); })); })`), free = async (ms = 700) => { await c.run('window.__free()'); await sleep(ms); };
  const leave = async (tab) => { await tab.run(`location.href = 'about:blank'`).catch(() => {}); await sleep(400); };
  const reset = async () => { await b.run('localStorage.clear()'); await Promise.all([a.load(), b.load()]); await sleep(100); };
  const notes = () => b.run(`return Object.keys(localStorage).filter((k) => k.startsWith('byobu:setting-left:')).length`), S = 'window.__store.getState()';
  const LORE = Object.keys(await a.run(`const was = localStorage.length; ${S}.updateGlobalLorebook([{ id: 'x', name: 'x', keys: ['x'], secondaryKeys: [], content: 'x', enabled: true, constant: false, caseSensitive: false, position: 'before_history', depth: 2, order: 0 }]); await new Promise((r) => setTimeout(r, 300)); return Object.fromEntries(Object.entries(localStorage).filter(([k, v]) => /lore/i.test(k) && v.includes('"x"')));`))[0];
  const entry = (id, more = '') => `{ id: '${id}', name: '${id}', keys: ['${id}'], secondaryKeys: [], content: '${id}', enabled: true, constant: false, caseSensitive: false, position: 'before_history', depth: 2, order: 0${more} }`;

  const LOREWAIT = `await new Promise((r) => setTimeout(r, 0));`, reopen = async (tab) => { await tab.run(`history.back()`).catch(() => {}); await sleep(900); };

  void both; void hold; void notes; void LOREWAIT; void LORE; void PEOPLE; void field; void slots; void stored;
  const lore = `${S}.openLlmSettings(); await new Promise((r) => setTimeout(r, 400)); document.querySelector('#llm-tab-lorebook').click(); await new Promise((r) => setTimeout(r, 150)); document.querySelector('[data-lore-scope="global"]').click(); await new Promise((r) => setTimeout(r, 150));`;
  const fillAs = (who) => `let n = 0; for (let size = 1 << 22; size >= 1; size >>= 1) { try { localStorage.setItem('filler-${who}' + n, 'x'.repeat(size)); n += 1; size <<= 1; } catch {} } return n;`, fill = fillAs('b'), empty = `for (const k of Object.keys(localStorage)) if (k.startsWith('filler')) localStorage.removeItem(k);`;
  const inWork = `return JSON.stringify((await (await import('/src/db/database.ts')).db.cartridges.get('t')).card)`, given = (name, wait) => `const file = new File([JSON.stringify(${name})], 'f.json', { type: 'application/json' }), text = file.text.bind(file); if (${wait}) file.text = () => new Promise((r) => { window.__read = () => r(text()); }); Object.defineProperty(input, 'files', { configurable: true, get: () => [file] }); input.dispatchEvent(new Event('change', { bubbles: true })); await new Promise((r) => setTimeout(r, 400));`;
  const SIGN = 'byobu:setting-wipe-generation:v1', wait = (ms) => `await new Promise((r) => setTimeout(r, ${ms}));`, DB = `const { db } = await import('/src/db/database.ts');`;
  const picture = (color) => `await new Promise((r) => { const c = document.createElement('canvas'); c.width = c.height = 16; const g = c.getContext('2d'); g.fillStyle = '${color}'; g.fillRect(0, 0, 16, 16); c.toBlob(r, 'image/png'); })`;
  const shown = `${DB} const row = await db.assets.get(['t', 'pic.png']), bmp = await createImageBitmap(row.blob), c = document.createElement('canvas'), g = c.getContext('2d'); g.drawImage(bmp, 0, 0); return [...g.getImageData(4, 4, 1, 1).data].slice(0, 3).join();`, BLUE = '0,0,255', GREEN = '0,255,0';
  const mount = (path, props) => `const module = await import('${path}'), dep = async (name) => { const m = await import(performance.getEntriesByType('resource').find((e) => e.name.includes('/deps/' + name + '.js')).name); return m.default ?? m; }, React = await dep('react'), { createRoot } = await dep('react-dom_client'); const host = document.createElement('div'); host.id = 'mounted'; document.body.append(host); ${props}; ${wait(300)}`;
  const say = (text) => `[...document.querySelectorAll('#mounted button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent).includes('${text}')).click(); ${wait(500)}`, told = `return [...document.querySelectorAll('#mounted [role=alert], #mounted [data-st-error]')].map((e) => e.textContent).join('|');`;
  void inWork; void given; void SIGN; void picture; void shown; void BLUE; void GREEN; void mount; void say; void told; void entry;
  const PNG = `const PNG = async (color) => { const c = document.createElement('canvas'); c.width = c.height = 16; const g = c.getContext('2d'); g.fillStyle = color; g.fillRect(0, 0, 16, 16); return new Blob([await (await new Promise((r) => c.toBlob(r, 'image/png'))).arrayBuffer()], { type: 'image/png' }); };`;
  const TAKE = `{ id: 'k1', createdAt: 1, line: 0, voice: 'v', text: 'はい', seed: 1, seconds: 1 }`, TTS = `const { ttsClient } = await import('/src/core/ttsClient.ts');`, TRASH = `const trash = await import('/src/core/assetTrash.ts');`;
  // One row, at least, in every table that belongs to a work.
  const rows = `${DB} ${PNG} const bytes = (t) => new TextEncoder().encode(t).buffer, blob = await PNG('#0000ff');
    await db.assets.bulkPut([{ cartridgeId: 't', name: 'pic.png', mime: 'image/png', blob }]);
    await db.sessions.put({ id: 's1', cartridgeId: 't', kind: 'chat', title: 'KEPT', updatedAt: 1, fmIndex: 0, messages: [{ id: 'm1', role: 'user', data: 'KEPT', time: 1 }], scriptstate: {} });
    await db.audio.bulkPut([{ owner: 't', key: 'enabled', data: new ArrayBuffer(0) }, { owner: 't', key: 'take:' + JSON.stringify(${TAKE}), data: bytes('sound') }, { owner: 't', key: 'note:k1', data: bytes('KEPT') }]);
    await db.assetTrash.bulkPut([{ id: 'tr1', owner: 't', name: 'old.png', blob, created: 1, reason: 'delete' }, ...['pic.png', 'g2.png'].map((name, n) => ({ id: 'g' + n, owner: 't', name, blob, created: 2, reason: 'replace', groupId: 'g', groupSize: 2, groupIndex: n }))]);
    await db.assets.put({ cartridgeId: 't', name: 'g2.png', mime: 'image/png', blob }); await db.cartridges.update('t', { assetCount: 2, 'card.data.extensions.byobu.cast': { narrator: { name: '地の文', slot: 0, voice: '' }, a: { name: 'アリス', slot: 1, voice: '', expressions: { normal: 'g2.png' } } } });
    await db.lineTrash.put({ id: 'lt1', owner: 't', index: 1, created: 1, speaker: 'a', text: 'gone', line: { lineId: 'l9', speaker: 'a', text: 'gone' }, lineId: 'l9', prevLineId: 'l1', takeCount: 0, memoCount: 1 });
    await db.lineTrashAudio.put({ trashId: 'lt1', owner: 't', key: 'note:k9', data: bytes('KEPT') });`;
  const digest = `${DB} const flat = async (v) => v instanceof Blob ? 'blob:' + [...new Uint8Array(await v.arrayBuffer())].join() : v instanceof ArrayBuffer ? 'bytes:' + [...new Uint8Array(v)].join() : Array.isArray(v) ? Promise.all(v.map(flat)) : v && typeof v === 'object' ? Object.fromEntries(await Promise.all(Object.keys(v).sort().map(async (k) => [k, await flat(v[k])]))) : v; const all = {}; for (const t of ['cartridges', 'assets', 'sessions', 'audio', 'assetTrash', 'lineTrash', 'lineTrashAudio']) all[t] = JSON.stringify(await flat(await db[t].toArray())); return all;`;
  const differs = (x, y) => Object.keys(x).filter((k) => x[k] !== y[k]);
  const putBack = `const { openBackup } = await import('/src/core/backup.ts'); const how = await ${S}.restoreBackup(await openBackup(new File([window.__zip], 'all.zip')), { mode: 'replace', confirm: () => true }); return how?.mode ?? ${S}.error;`;
  const clean = `${DB} for (const t of db.tables) await t.clear();`;
  const seed = async () => {
    await b.run(clean); await reset(); await b.run(`${rows} await db.cartridges.update('t', { name: 'NEW' }); const { exportFullBackup } = await import('/src/core/backup.ts'); window.__zip = await exportFullBackup(); await db.cartridges.update('t', { name: 'OLD' });`); await a.load();
    // With deleted lines kept here, everything cannot be replaced.
    await b.run(`${DB} await db.lineTrash.clear(); await db.lineTrashAudio.clear();`); const how = await b.run(putBack); if (how !== 'replace') throw Error('not restored: ' + how); await b.run(rows);
  };
  const shelf = `${S}.closeCartridge(); ${wait(200)}`, again = `${S}.closeCartridge(); await ${S}.selectCartridge('t'); ${wait(500)}`;
  const ways = [
    ['deleted from the shelf', `${shelf} await ${S}.deleteCartridge('t');`, `${shelf} await ${S}.deleteCartridge('t');`],
    ['the words of a translation', `await ${S}.saveWorkTerms('t', 'en', [{ source: 'STALE', target: 'STALE' }]);`],
    ['a note on a take', `${TTS} await ttsClient.memo('k1', 'STALE');`],
    ['a take chosen', `${TTS} await ttsClient.choose(0, 'k1');`],
    ['a take deleted', `${TTS} await ttsClient.removeTake(ttsClient.takes[0]);`],
    ['all of the sound deleted', `${TTS} await ttsClient.setSaving(false, true);`],
    ['no more sound stored', `${TTS} await ttsClient.setSaving(false);`],
    ['a material deleted for good', `${TRASH} await trash.purgeTrash('t', 'tr1');`],
    ['a material taken out of the trash', `${TRASH} await trash.restoreTrash('t', 'tr1');`],
    ['a material thrown away', `${TRASH} await trash.deleteUnusedAsset('t', 'pic.png');`],
    ['several materials as they were', `const m = await import('/src/core/batchAssets.ts'); await m.restoreBatch('t', 'g');`],
    ['a deleted line, for good', `const m = await import('/src/core/lineTrash.ts'); await m.purgeDeletedLine('t', 'lt1');`],
    ['a new chat', `await ${S}.createChatSession('STALE');`],
    ['a chat deleted', `await ${S}.deleteChatSession('s1');`],
    ['a chat read from a file', `await ${S}.importChatLog(new File([JSON.stringify({ type: 'risuChat', ver: 2, data: { name: 'STALE', message: [{ role: 'user', data: 'STALE', time: 1 }], fmIndex: -1, scriptstate: {} } })], 'c.json'));`],
    ['a lorebook edited', `await ${S}.saveWorkLorebook({ appendItems: [${entry('STALE')}] });`],
    ['regex rules edited', `await ${S}.saveWorkRegex({ appendItems: [{ id: 'STALE', name: 'STALE', pattern: 'STALE', replacement: 'x', flags: 'g', enabled: true, order: 10, scopes: ['display'] }] });`],
    ['a line marked', `await ${S}.setLineInfoOnly(0, true);`],
  ];
  void SIGN; void hold; void free; void leave; void notes; void both; void inPreset;
  const pane = `document.querySelector('button[aria-label="素材"]').click(); for (let i = 0; i < 60 && !document.querySelector('[data-asset-name="pic.png"]'); i += 1) { ${wait(100)} }`, write = () => `document.querySelector('[aria-label="表示名・メモを編集：pic.png"]').click(); ${wait(300)}`, fillIn = (text) => `const box = document.querySelector('.sound-annotation'); window.__type(box.querySelector('input'), '${text}'); ${wait(100)} [...box.querySelectorAll('button')].find((e) => e.textContent === '保存').click(); ${wait(600)} return document.querySelector('.sound-annotation [role=alert]')?.textContent ?? '';`;
  const meta = `return JSON.stringify((await import('/src/core/assetMeta.ts')).assetMeta('t', 'pic.png'))`;
  void fillIn;
  void again; void SIGN; void hold; void free; void leave; void notes; void both; void inPreset; void ways; void differs; void digest; void shelf; void seed; void putBack;
  const start = async () => { await b.run(clean); await reset(); await b.run(`${rows} await db.lineTrash.clear(); await db.lineTrashAudio.clear(); await db.assetTrash.clear(); await ${S}.bootstrap(); await ${S}.selectCartridge('t');`); await a.load(); };
  const META = `const { assetMeta, saveAssetMeta } = await import('/src/core/assetMeta.ts');`, of = `${META} return assetMeta('t', 'pic.png').memo;`;
  const note = (text) => `${META} saveAssetMeta('t', 'pic.png', { alias: '${text}', memo: '${text}' });`;
  const drop = `${TRASH} await trash.deleteUnusedAsset('t', 'pic.png');`, add = (color) => `${PNG} const added = await ${S}.addImageAsset(new File([await PNG('${color}')], 'pic.png', { type: 'image/png' }));`;
  const back = (reason) => `${TRASH} ${DB} const all = (await db.assetTrash.where('owner').equals('t').toArray()).sort((x, y) => y.created - x.created), row = all.find((r) => r.reason === '${reason}') ?? all[0]; await trash.restoreTrash('t', row.id);`;
  const state = `${META} ${DB} const now = await db.assets.get(['t', 'pic.png']); return [now ? now.blob.size && await (async () => { const g = document.createElement('canvas').getContext('2d'); g.drawImage(await createImageBitmap(now.blob), 0, 0); return [...g.getImageData(4, 4, 1, 1).data].slice(0, 3).join(); })() : null, assetMeta('t', 'pic.png').memo, (await db.assetTrash.where('owner').equals('t').toArray()).map((r) => r.memo ?? '').sort().join()];`;

  /* ---------- a note belongs to the material ---------- */
  await start(); await b.run(note('FIRST')); await b.run(drop); const thrown = await b.run(state); ok('a material goes to the trash with its note', thrown[0] === null && thrown[1] === '' && thrown[2] === 'FIRST', thrown);
  const name = await b.run(`${add('#00ff00')} return added;`), other = await b.run(state); ok('another picture of the same name starts without one', name === 'pic.png' && other[0] === GREEN && other[1] === '' && other[2] === 'FIRST', [name, other]);
  await b.run(note('SECOND')); await b.run(back('delete')); const first = await b.run(state); ok('taken out of the trash, the first one has its own note again, and the other one takes its own along', first[0] === BLUE && first[1] === 'FIRST' && first[2] === 'SECOND', first);
  await b.run(back('delete')); const second = await b.run(state); ok('and the other way round', second[0] === GREEN && second[1] === 'SECOND' && second[2] === 'FIRST', second);
  await start(); await b.run(note('FIRST')); await b.run(drop); await b.run(back('delete')); const plain = await b.run(state); ok('deleted and taken back, all is as it was', plain[0] === BLUE && plain[1] === 'FIRST' && plain[2] === '', plain);
  await start(); await b.run(`${drop} ${note('LEFT')}`); await b.run(add('#00ff00')); const legacy = await b.run(of); ok('what an earlier version left under the name is not taken over', legacy === '', legacy);
  await start(); await b.run(`${drop} ${note('LEFT')} ${DB} await db.assetTrash.toCollection().modify((r) => { delete r.alias; delete r.memo; delete r.materialFamily; });`); await b.run(back('delete')); const older = await b.run(of); ok('but the material itself, thrown away by an earlier version, still finds it', older === 'LEFT', older);
  await start(); await b.run(note('FIRST')); await b.run(`${TRASH} ${PNG} await trash.replaceAsset('t', 'pic.png', { blob: await PNG('#00ff00'), mime: 'image/png' });`); const kept = await b.run(state); await b.run(note('LATER')); await b.run(back('replace')); const undone = await b.run(state);
  ok('a file that is only replaced leaves the note where it is, and so does putting the old one back', kept[0] === GREEN && kept[1] === 'FIRST' && undone[0] === BLUE && undone[1] === 'LATER', [kept, undone]);
  await start(); await b.run(note('FIRST')); await b.run(`${TRASH} ${PNG} await trash.replaceAsset('t', 'pic.png', { blob: await PNG('#00ff00'), mime: 'image/png' });`); await b.run(note('LATER')); await b.run(drop); await b.run(add('#ff0000')); await b.run(note('THIRD')); await b.run(back('replace')); const chain = await b.run(state); ok('an older file of a material that was deleted since does not take the note of the one there now, but the latest of its own', chain[0] === BLUE && chain[1] === 'LATER' && chain[2] === 'LATER,THIRD', chain);
  await start(); await b.run(note('FIRST')); await b.run(`${TRASH} ${PNG} await trash.replaceAsset('t', 'pic.png', { blob: await PNG('#ff0000'), mime: 'image/png' });`); await b.run(drop); await b.run(add('#00ff00')); await b.run(note('THIRD'));
  await b.run(`${TRASH} ${DB} const archived = (await db.assetTrash.where('owner').equals('t').toArray()).find(r => r.name === 'pic.png' && r.reason === 'delete'); await trash.purgeTrash('t', archived.id);`);
  await b.run(back('replace')); const purged = await b.run(state); ok('permanent deletion of a sibling does not erase the remaining archive note', purged[0] === BLUE && purged[1] === 'FIRST' && purged[2] === 'THIRD', purged);
  await start(); await b.run(note('FIRST')); await b.run(`${TRASH} ${PNG} await trash.replaceAsset('t', 'pic.png', { blob: await PNG('#ff0000'), mime: 'image/png' });`); await b.run(drop); await b.run(add('#00ff00')); await b.run(note('THIRD')); await b.run(back('delete')); await b.run(note('LATEST')); await b.run(back('replace')); const returnedFamily = await b.run(state); ok('restoring another version of the same returned material keeps the latest note', returnedFamily[0] === BLUE && returnedFamily[1] === 'LATEST' && returnedFamily[2] === 'LATEST,THIRD', returnedFamily);
  await start(); await b.run(note('FIRST')); await b.run(drop); const full = await b.run(`${fill.replace('return n;', '')} let said = ''; try { ${back('delete')} } catch (e) { said = e.message; } ${empty} return said;`), safe = await b.run(state); ok('with storage full either all comes back or nothing, and the note is not lost', (safe[0] === null && safe[1] === '' && safe[2] === 'FIRST' && !!full) || (safe[0] === BLUE && safe[1] === 'FIRST'), [full, safe]);
  await start(); await b.run(note('FIRST')); await b.run(drop); await b.run(add('#00ff00')); const zip = await b.run(`const { exportBackup, openBackup } = await import('/src/core/backup.ts'), { manifest } = await openBackup(new File([(await exportBackup('full', { mode: 'single', includeMeta: true })).parts[0].blob], 'a.zip')); return JSON.stringify(manifest.meta ?? []);`); ok('nor is it in a backup under the new one', !zip.includes('FIRST'), zip);

  await start(); await b.run(`${TRASH} ${PNG} await trash.replaceAsset('t', 'pic.png', { blob: await PNG('#ff0000'), mime: 'image/png' });`); await b.run(note('LATER')); await b.run(drop); await b.run(back('replace')); const wrote = await b.run(state); ok('what was written after a replacement comes back with the older file too', wrote[0] === BLUE && wrote[1] === 'LATER', wrote);
  await start(); await b.run(`localStorage.setItem('byobu:asset-meta:v1:"t":pic.png', JSON.stringify({ alias: '', memo: 'x'.repeat(4001) }));`); const key = await b.run(`${META} return assetMeta('t', 'pic.png').memo.length;`); await b.run(drop); const tooLong = await b.run(`let said = ''; try { ${back('delete')} } catch (e) { said = e.message; } ${META} return [said, assetMeta('t', 'pic.png').memo.length];`); ok('a note longer than may be written today comes back too', key === 4001 && tooLong[0] === '' && tooLong[1] === 4001, [key, tooLong]);

  const swap = (color) => `${TRASH} ${PNG} await trash.replaceAsset('t', 'pic.png', { blob: await PNG('${color}'), mime: 'image/png' }); ${wait(5)}`, bare = `${DB} await db.assetTrash.toCollection().modify((r) => { delete r.alias; delete r.memo; delete r.materialFamily; });`;
  const purge = (reason) => `${TRASH} ${DB} const row = (await db.assetTrash.where('owner').equals('t').toArray()).find((r) => r.reason === '${reason}'); await trash.purgeTrash('t', row.id);`;
  await start(); await b.run(note('FIRST')); await b.run(swap('#ff0000')); await b.run(note('LATER')); await b.run(drop); await b.run(back('replace')); const direct = await b.run(state); ok('the older file, taken out first, comes with the latest note', direct[0] === BLUE && direct[1] === 'LATER' && direct[2] === 'LATER', direct);
  await b.run(back('delete')); const onward = await b.run(state); ok('and it is still there after the newer one is taken out too', onward[1] === 'LATER' && onward[2] === 'LATER', onward);
  await start(); await b.run(swap('#ff0000')); await b.run(note('LATER')); await b.run(drop); await b.run(add('#00ff00')); await b.run(purge('delete')); await b.run(back('replace')); const heir = await b.run(state); ok('with the newer file gone for good, the older one keeps what was written', heir[0] === BLUE && heir[1] === 'LATER', heir);
  await start(); await b.run(note('FIRST')); await b.run(swap('#ff0000')); await b.run(note('LATER')); await b.run(swap('#ff8000')); await b.run(note('LAST')); await b.run(drop); await b.run(purge('delete')); await b.run(`${TRASH} ${DB} const [row] = (await db.assetTrash.where('owner').equals('t').toArray()).sort((x, y) => x.created - y.created); await trash.restoreTrash('t', row.id);`); const third = await b.run(state); ok('also the oldest of several', third[0] === BLUE && third[1] === 'LAST', third);

  const wipe = note('');
  await start(); await b.run(note('FIRST')); await b.run(swap('#ff0000')); await b.run(wipe); await b.run(drop); await b.run(back('delete')); const cleared = await b.run(state); ok('a note that was cleared does not come back from an older file', cleared[0] === '255,0,0' && cleared[1] === '', cleared);
  await start(); await b.run(note('FIRST')); await b.run(swap('#ff0000')); await b.run(wipe); await b.run(drop); await b.run(back('replace')); const clearedOld = await b.run(state); ok('nor with the older file itself', clearedOld[0] === BLUE && clearedOld[1] === '', clearedOld);
  await start(); await b.run(note('FIRST')); await b.run(swap('#ff0000')); await b.run(wipe); await b.run(drop); await b.run(purge('delete')); const heirs = await b.run(state); await b.run(back('replace')); const clearedGone = await b.run(state); ok('nor when the newer one is gone for good', heirs[2] === '' && clearedGone[0] === BLUE && clearedGone[1] === '', [heirs, clearedGone]);
  await start(); await b.run(note('FIRST')); await b.run(swap('#ff0000')); await b.run(`const now = Date.now; Date.now = () => now() - 86400000; try { ${note('LATER')} ${drop} } finally { Date.now = now; }`); await b.run(back('replace')); const early = await b.run(state); ok('a clock that was set back changes nothing about which is the latest', early[1] === 'LATER', early);

  /* ---------- what earlier versions left under the name ---------- */
  await start(); await b.run(swap('#ff0000')); await b.run(`${drop} ${note('LEFT')} ${bare}`); await b.run(purge('replace')); await b.run(back('delete')); const beside = await b.run(of); ok('another row gone for good does not take the note that an earlier version left', beside === 'LEFT', beside);
  const two = `${DB} ${PNG} ${META} await db.assets.delete(['t', 'pic.png']); await db.cartridges.update('t', { assetCount: 1 }); await db.assetTrash.clear(); await db.assetTrash.bulkPut([{ id: 'A', owner: 't', name: 'pic.png', blob: await PNG('#0000ff'), created: 10, reason: 'delete' }, { id: 'B', owner: 't', name: 'pic.png', blob: await PNG('#00ff00'), created: 11, reason: 'delete' }]); saveAssetMeta('t', 'pic.png', { alias: '', memo: 'B_ONLY' });`, out = (id) => `${TRASH} await trash.restoreTrash('t', '${id}');`;
  await start(); await b.run(two); await b.run(out('A')); const elder = await b.run(state); ok('it is about the one deleted last, not about the one taken out first', elder[0] === BLUE && elder[1] === '' && elder[2] === 'B_ONLY', elder);
  await b.run(out('B')); const younger = await b.run(state); ok('and that one has it', younger[0] === GREEN && younger[1] === 'B_ONLY' && younger[2] === '', younger);

  // One in the trash, thrown away by an early version: what is written about it is only under its name. Another one of that name comes in by every way there is.
  const legacyOf = (name, kind) => `${DB} ${PNG} ${META} const put = (blob) => db.assetTrash.put({ id: 'EARLY', owner: 't', name: '${name}', blob, created: 10, reason: 'delete' }); await put(${kind === 'wav' ? `new Blob([WAV(1)], { type: 'audio/wav' })` : `await PNG('#0000ff')`}); saveAssetMeta('t', '${name}', { alias: '', memo: 'EARLY' });`;
  const WAV = `const WAV = (n) => { const d = new DataView(new ArrayBuffer(44 + 8000)), s = (o, t) => [...t].forEach((c, i) => d.setUint8(o + i, c.charCodeAt(0))); s(0, 'RIFF'); d.setUint32(4, 8036, true); s(8, 'WAVEfmt '); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true); d.setUint32(24, 8000, true); d.setUint32(28, 16000, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true); s(36, 'data'); d.setUint32(40, 8000, true); for (let i = 0; i < 4000; i++) d.setInt16(44 + i * 2, Math.sin(i / 9) * 3000 * n, true); return d.buffer; };`;
  const whose = (name) => `${META} ${DB} const row = await db.assetTrash.get('EARLY'); return [!!(await db.assets.get(['t', '${name}'])), assetMeta('t', '${name}').memo, row?.memo ?? ''];`;
  const pending = (name) => `{ name: '${name}', blob: await PNG('#00ff00'), mime: 'image/png' }`;
  const routes = [
    ['a picture', 'w.png', `await ${S}.addImageAsset(new File([await PNG('#00ff00')], 'w.png', { type: 'image/png' }));`],
    ['a sound', 'w.wav', `await ${S}.addAudioAsset(new File([WAV(2)], 'w.wav', { type: 'audio/wav' }));`],
    ['a person', 'w.png', `await ${S}.saveCastActor(null, { name: 'W', slot: 2, voice: '', expressions: { normal: 'w.png' } }, [${pending('w.png')}]);`],
    ['a background', 'w.png', `await ${S}.setStageBackground(${pending('w.png')});`],
    ['a scene', 'w.png', `await ${S}.changeScriptStructure(0, { kind: 'scene', before: false, rows: [{ speaker: 'narrator', text: 'x' }], cg: 'w.png' }, [${pending('w.png')}]);`],
    ['a second name of a file', 'w.png', `const work = await db.cartridges.get('t'), uri = 'embeded://assets/g2.png'; work.card.data.assets = [{ type: 'x', name: 'g2.png', uri, ext: 'png' }, { type: 'x', name: 'w.png', uri, ext: 'png' }]; work.card.data.extensions.byobu.cast.a.expressions.smile = 'w.png'; await db.cartridges.put(work); await (await import('/src/core/aliasMaterials.ts')).addMissingAliases(work);`],
  ];
  for (const [what, name, how] of routes) {
    await start(); await b.run(`${WAV} ${legacyOf(name, name.slice(-3))}`); const said = await b.run(`${WAV} ${PNG} ${DB} try { ${how} return ''; } catch (e) { return String(e); }`), now = await b.run(whose(name));
    ok(`${what}, added under its name, starts with nothing written, and the one in the trash has its own`, said === '' && now[0] && now[1] === '' && now[2] === 'EARLY', [said, now]);
    await start(); await b.run(`${WAV} ${legacyOf(name, name.slice(-3))}`); const broke = await b.run(`${WAV} ${PNG} ${DB} let met = ''; const full = () => { met = 'met '; throw new DOMException('full', 'QuotaExceededError'); }; db.assets.hook('creating', full); let said = ''; try { ${how} } catch (e) { said = met + e; } finally { db.assets.hook('creating').unsubscribe(full); } return said;`), still = await b.run(whose(name));
    ok('and when that could not be saved, all is as it was', broke.startsWith('met ') && !still[0] && still[1] === 'EARLY' && still[2] === '', [broke, still]);
  }
  await start(); await b.run(legacyOf('w.png')); await b.run(`${PNG} await ${S}.addImageAsset(new File([await PNG('#00ff00')], 'w.png', { type: 'image/png' }));`); await b.run(`${TRASH} await trash.restoreTrash('t', 'EARLY');`); const met = await b.run(whose('w.png')); ok('taken out of the trash then, it still has it', met[1] === 'EARLY' && met[2] === '', met);
  const mix = (text) => `[...document.querySelectorAll('.sound-editor button')].find((e) => e.textContent.trim() === '${text}').click(); ${wait(300)}`;
  await start(); await b.run(`${WAV} ${legacyOf('w.wav', 'wav')}`); await a.load();
  const mixed = await a.run(`${WAV} document.querySelector('.byobu-viewer-bar button[aria-label="音響"]').click(); for (let i = 0; i < 100 && !document.querySelector('.sound-editor'); i += 1) { ${wait(100)} } ${wait(300)} ${mix('＋追加')} const box = document.querySelector('.sound-editor input[type=file]'), dt = new DataTransfer(); dt.items.add(new File([WAV(2)], 'w.wav', { type: 'audio/wav' })); box.files = dt.files; box.dispatchEvent(new Event('change', { bubbles: true })); for (let i = 0; i < 100 && document.querySelector('.sound-editor select')?.value !== 'w.wav'; i += 1) { ${wait(100)} } ${wait(200)} const save = [...document.querySelectorAll('.sound-editor button')].filter((e) => /保存/.test(e.textContent)); save.at(-1).click(); ${wait(1200)} return [save.map((e) => e.textContent).join(), document.querySelector('.sound-editor')?.textContent.slice(-120)];`), heard = await b.run(whose('w.wav'));
  ok('the same for a sound that is put into the work', heard[0] && heard[1] === '' && heard[2] === 'EARLY', [mixed, heard]);

  /* ---------- a tab that still shows the trash as it was ---------- */
  const showing = `${pane} for (let i = 0; i < 60 && !document.querySelector('[aria-label="完全に削除：pic.png"]'); i += 1) { ${wait(100)} } window.confirm = () => true;`, hit = (label) => `const box = document.querySelector('[aria-label="完全に削除：pic.png"]').closest('.asset-trash, section, details') ?? document.body; [...box.querySelectorAll('button')].find((e) => (e.getAttribute('aria-label') ?? e.textContent).includes('${label}')).click(); ${wait(900)} return document.body.textContent.includes('ごみ箱が更新されました。選び直してください。');`;
  const both2 = async () => { await start(); await b.run(note('BLUE')); await b.run(drop); await b.run(add('#00ff00')); await b.run(note('GREEN')); await a.load(); await a.run(showing); await b.run(back('delete')); };
  await both2(); const refused = await a.run(hit('完全に削除')), there = await b.run(state); ok('it does not delete for good what it does not show', refused && there[0] === BLUE && there[1] === 'BLUE' && there[2] === 'GREEN', [refused, there]);
  const agreed = await a.run(hit('完全に削除')), emptied = await b.run(state); ok('seen as it is now, it can be deleted', !agreed && emptied[0] === BLUE && emptied[2] === '', [agreed, emptied]);
  await both2(); const refused2 = await a.run(hit('元に戻す')), there2 = await b.run(state); ok('nor does it take out another one', refused2 && there2[0] === BLUE && there2[2] === 'GREEN', [refused2, there2]);
  await start(); await b.run(`${PNG} const m = await import('/src/core/batchAssets.ts'); const { db } = await import('/src/db/database.ts'); await db.assets.put({ cartridgeId: 't', name: 'pic2.png', mime: 'image/png', blob: await PNG('#0000ff') }); await db.cartridges.update('t', { assetCount: 3 }); const blob = await PNG('#00ff00'); await m.replaceBatch('t', ['pic.png', 'pic2.png'].map((name) => ({ name, prepared: { kind: 'image', blob, mime: 'image/png', size: blob.size, width: 16, height: 16 } })));`); await a.load(); await a.run(showing);
  await b.run(`const { db } = await import('/src/db/database.ts'), m = await import('/src/core/batchAssets.ts'); await m.restoreBatch('t', (await db.assetTrash.toArray()).find((r) => r.groupId).groupId);`); const grouped = await a.run(`[...document.querySelectorAll('button')].find((e) => /まとめて元に戻す/.test(e.textContent)).click(); ${wait(900)} return document.body.textContent.includes('ごみ箱が更新されました。選び直してください。');`), whole3 = await b.run(state); ok('nor several at once', grouped && whole3[0] === BLUE, [grouped, whole3]);

  // The other tab can also dissolve a group or remove a row, leaving nothing with the old ID to choose.
  await b.run(`${DB} ${TRASH} const first = (await db.assetTrash.toArray()).find((r) => r.groupId); await trash.restoreTrash('t', first.id);`);
  const disbanded = await a.run(`const btn = document.querySelector('[aria-label^="まとめて元に戻す："]'); btn.click(); ${wait(900)} return !document.querySelector('[aria-label^="まとめて元に戻す："]') && document.body.textContent.includes('ごみ箱が更新されました。選び直してください。');`);
  ok('a dissolved group is removed from the stale list after a safe refusal', disbanded);
  for (const action of ['完全に削除', '元に戻す']) {
    await start(); await b.run(note('BLUE')); await b.run(drop); await a.load(); await a.run(showing);
    await b.run(`${DB} ${TRASH} const r = (await db.assetTrash.toArray()).find((x) => x.owner === 't' && x.name === 'pic.png'); await trash.purgeTrash('t', r.id);`);
    const refreshed = await a.run(hit(action)), gone = await a.run(`return !document.querySelector('[aria-label="完全に削除：pic.png"]');`);
    ok('a removed row disappears after the stale ' + action + ' action', refreshed && gone);
  }

  /* ---------- a backup leaves nothing out without a word ---------- */
  const pack = (extra) => `const { exportBackup, openBackup } = await import('/src/core/backup.ts'); let trash = null, said = ''; try { const made = await exportBackup('full', { mode: 'single', includeTrash: true, includeMeta: ${extra} }); trash = (await openBackup(new File([made.parts[0].blob], 'a.zip'))).manifest.trash.filter((r) => r.name === 'pic.png').map((r) => [r.memo?.length ?? 0, r.memo?.at(-1) ?? '']); } catch (e) { said = e.message; } return [trash, said];`;
  const long = (n) => `localStorage.setItem('byobu:asset-meta:v1:"t":pic.png', JSON.stringify({ alias: '', memo: 'あ'.repeat(${n} - 1) + '!' })); ${drop}`;
  await start(); await b.run(long(4001)); const tooMuch = await b.run(pack(true)), without = await b.run(pack(false)); ok('a note in the trash that is too long for it stops the backup, and it says which', tooMuch[0] === null && /ごみ箱の素材「pic.png」のメモが上限4000文字/.test(tooMuch[1]), tooMuch);
  ok('without the notes it is made', JSON.stringify(without) === '[[[0,""]],""]', without); const whole = await b.run(`${DB} return (await db.assetTrash.toArray()).find((r) => r.name === 'pic.png').memo.length;`); ok('and the note stays as it was', whole === 4001, whole);
  const spoken = await b.run(`const i = await import('/src/i18n/runtime.ts'), out = {}; for (const l of ['en', 'zh-CN', 'zh-TW', 'ko']) { i.setLanguage(l, { persist: false }); out[l] = i.translateText ? i.translateString(${JSON.stringify(tooMuch[1])}, l) : ''; } i.setLanguage('ja', { persist: false }); return out;`); ok('in every language', Object.values(spoken).every((s) => s && s.includes('pic.png') && s.includes('4000') && !/[ぁ-んァ-ヶ]/.test(s)), spoken);
  await start(); await b.run(long(4000)); const fits = await b.run(pack(true)); ok('one that just fits goes in, to the last letter', JSON.stringify(fits) === '[[[4000,"!"]],""]', fits);
  await start(); await b.run(`${drop} ${note('LEFT')} ${bare}`); const old = await b.run(pack(true)); ok('and so does one that an earlier version left under the name', JSON.stringify(old) === '[[[4,"T"]],""]', old);
  await start(); await b.run(`${drop} ${note('LEFT')} ${bare}`); const unread = await b.run(`const get = Storage.prototype.getItem; Storage.prototype.getItem = function (key) { if (key.endsWith(':pic.png')) throw new DOMException('denied', 'SecurityError'); return get.call(this, key); }; try { ${pack(true)} } finally { Storage.prototype.getItem = get; }`), whole2 = await b.run(of); ok('one that cannot be read stops the backup too', unread[0] === null && /読み取れませんでした/.test(unread[1]) && whole2 === 'LEFT', [unread, whole2]);

  /* ---------- where the browser lets nothing be kept ---------- */
  await start(); const barred = await b.run(`const get = Storage.prototype.getItem; let said = ''; Storage.prototype.getItem = () => { throw new DOMException('denied', 'SecurityError'); }; try { ${drop} } catch (e) { said = String(e); } finally { Storage.prototype.getItem = get; } return said;`), dropped = await b.run(state); ok('a material without a note can still be deleted', barred === '' && dropped[0] === null, [barred, dropped]);
  await start(); await b.run(`${drop} ${note('LEFT')} ${bare}`); const goes = await b.run(`const get = Storage.prototype.getItem; Storage.prototype.getItem = () => { throw new DOMException('denied', 'SecurityError'); }; try { ${purge('delete')} return ''; } catch (e) { return String(e); } finally { Storage.prototype.getItem = get; }`), gone = await b.run(state); ok('and the only one of its name can be deleted for good', goes === '' && gone[2] === '', [goes, gone]);

  /* ---------- a picture that could not be saved takes nothing with it ---------- */
  const forest = `${META} return [assetMeta('t', 'forest').memo, !!(await (await import('/src/db/database.ts')).db.assets.get(['t', 'forest']))];`, press = (text) => `[...document.querySelectorAll('.direction-panel button')].find((e) => e.textContent.trim() === '${text}').click();`, until = (what) => `for (let i = 0; i < 100 && !(${what}); i += 1) { ${wait(100)} }`;
  for (const [what, meanwhile] of [['taken by another tab meanwhile', true], ['free', false]]) {
    await start(); await b.run(`${DB} ${PNG} ${TRASH} ${META} await db.assets.put({ cartridgeId: 't', name: 'forest', mime: 'image/png', blob: await PNG('#0000ff') }); saveAssetMeta('t', 'forest', { alias: '', memo: 'KEEP' }); await trash.deleteUnusedAsset('t', 'forest');`); await a.load();
    await a.run(`${PNG} document.querySelector('.byobu-viewer-bar button[aria-label="演出"]').click(); ${until(`document.querySelector('.direction-panel')?.textContent.includes('CG編集')`)} ${wait(200)} ${press('CG編集')} ${until(`document.querySelector('[aria-label="追加画像ファイル"]')`)} const box = document.querySelector('[aria-label="追加画像ファイル"]'), dt = new DataTransfer(); dt.items.add(new File([await PNG('#ff8000')], 'forest.png', { type: 'image/png' })); box.files = dt.files; box.dispatchEvent(new Event('change', { bubbles: true })); ${until(`document.querySelector('[data-cg-image]')?.value === 'forest'`)}`);
    if (meanwhile) await b.run(`${TRASH} ${DB} const row = (await db.assetTrash.toArray()).find((r) => r.name === 'forest'); await trash.restoreTrash('t', row.id);`);
    const before = await b.run(forest); await a.run(`${press('CGを保存')} ${wait(900)}`); const after = await b.run(forest), said = await a.run(`return (document.querySelector('.direction-panel')?.textContent ?? '') + (${S}.notice ?? '');`);
    if (meanwhile) ok(`a CG whose name was ${what} is refused, says why, and the note of the other one stays`, before[0] === 'KEEP' && after[0] === 'KEEP' && /同じ名前の素材が、ほかの画面で追加されました/.test(said), [before, after, said.slice(-160)]);
    else ok(`one whose name is ${what} is saved, without the note of the one before`, !before[1] && after[1] && after[0] === '', [before, after, said.slice(-160)]);
  }

  await start(); await a.run(`document.querySelector('.byobu-viewer-bar button[aria-label="演出"]').click(); ${until(`document.querySelector('.direction-panel')?.textContent.includes('CG編集')`)} ${wait(200)} ${press('CG編集')} ${until(`document.querySelector('[data-cg-image] option[value="pic.png"]')`)} const pick = document.querySelector('[data-cg-image]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(pick, 'pic.png'); pick.dispatchEvent(new Event('change', { bubbles: true })); ${wait(200)}`);
  await b.run(`${DB} await db.cartridges.update('t', { workFileInstance: 'another' });`); await a.run(`${press('CGを保存')} ${wait(900)}`); const why = await a.run(`return (document.querySelector('.direction-panel')?.textContent ?? '');`); ok('for a work that was replaced meanwhile it says so, and not that there is no room', /作品がほかの画面で/.test(why) && !why.includes('イベントCGを保存できませんでした'), why.slice(-200));

  /* ---------- a tab that still shows the one before ---------- */
  for (const [what, how, read] of [['another one, and the list read again', `${drop} ${add('#00ff00')} ${note('OTHER')}`, `const box = [...document.querySelectorAll('.material-pane input[type=file]')].find((e) => /image/.test(e.accept) && !e.closest('[data-asset-name]')), dt = new DataTransfer(); dt.items.add(new File([await PNG('#ff00ff')], 'spare.png', { type: 'image/png' })); box.files = dt.files; box.dispatchEvent(new Event('change', { bubbles: true })); ${until(`document.querySelector('[data-asset-name="spare.png"]')`)}`], ['the very same file, added anew', `${DB} const { blob } = await db.assets.get(['t', 'pic.png']); ${drop} await ${S}.addImageAsset(new File([blob], 'pic.png', { type: 'image/png' }));`, '']]) {
    await start(); await a.run(pane); await a.run(write()); await b.run(how); const was = await b.run(of); if (read) await a.run(`${PNG} ${read} ${wait(500)}`); const said = await a.run(fillIn('STALE')), now = await b.run(of); ok(`${what}: the note being written does not go to it`, said !== '' && now === was, [said, was, now]);
  }
  await start(); await a.run(pane); await a.run(write()); await b.run(note('OTHER')); const crossed = await a.run(fillIn('STALE')), stays = await b.run(of); ok('nor over what another tab has written about it meanwhile', /表示名・メモが変わりました/.test(crossed) && stays === 'OTHER', [crossed, stays]);
  for (const [what, how] of [['deleted', drop], ['deleted, and another one added under its name', `${drop} ${add('#00ff00')}`]]) {
    await start(); await a.run(pane); await a.run(write()); await b.run(how); const said = await a.run(fillIn('STALE')), now = await b.run(of), typed = await a.run(`return document.querySelector('.sound-annotation input')?.value;`); ok(`${what} elsewhere while its note is being written: refused, and what was typed is still there`, /差し替えまたは削除/.test(said) && now === '' && typed === 'STALE', [said, now, typed]);
  }
  await start(); await a.run(pane); await a.run(write()); const fine = await a.run(fillIn('GOOD')), good = await b.run(`${META} return assetMeta('t', 'pic.png').alias;`); ok('otherwise it is stored as ever', fine === '' && good === 'GOOD', [fine, good]);

  /* ---------- while it is being stored ---------- */
  await start(); await a.run(pane); await a.run(write()); await b.run(`${DB} let free; window.__done = db.transaction('rw', db.cartridges, async (tx) => { await db.cartridges.count(); let go = true; window.__go = () => { go = false; }; while (go) await db.cartridges.count(); });  ${wait(200)}`);
  const during = await a.run(`const box = document.querySelector('.sound-annotation'); window.__type(box.querySelector('textarea'), 'FIRST'); ${wait(100)} [...box.querySelectorAll('button')].find((e) => e.textContent === '保存').click(); ${wait(300)} box.querySelector('textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); ${wait(100)} const now = document.querySelector('.sound-annotation'); return now ? [now.querySelector('textarea').readOnly, now.querySelector('input').readOnly, [...now.querySelectorAll('button')].every((e) => e.disabled), now.querySelector('textarea').value] : 'closed';`);
  await b.run(`window.__go(); await window.__done;`); await sleep(700); const after = await a.run(`return [!!document.querySelector('.sound-annotation'), document.querySelector('[data-asset-name="pic.png"]')?.textContent.includes('FIRST') ?? document.body.innerText.slice(0, 900)];`), again2 = await a.run(`if (!document.querySelector('[data-asset-name="pic.png"]')) return 'gone'; ${write()} return document.querySelector('.sound-annotation textarea').readOnly;`);
  ok('nothing can be typed that would be lost while it is being stored, and Escape does not close it', JSON.stringify(during) === JSON.stringify([true, true, true, 'FIRST']) && !after[0] && after[1] && again2 === false, [during, after, again2]);

  /* ---------- deleted in this tab, and something is stored late ---------- */
  await start(); const mine = await b.run(`${DB} ${TTS} window.confirm = () => true; await ttsClient.setSaving(true); ${S}.closeCartridge(); ${wait(200)} window.__store.setState({ error: null }); const real = db.cartridges.orderBy.bind(db.cartridges); let seen; db.cartridges.orderBy = (...x) => { seen ??= ${S}.cartridges.length; return real(...x); }; await ${S}.deleteCartridge('t'); db.cartridges.orderBy = real; ${wait(300)} return [seen, ${S}.cartridges.length, ${S}.error];`); ok('a work deleted here is off the shelf before the shelf is read again', mine[0] === 0 && mine[1] === 0 && !mine[2], mine);
  await start(); const room = await b.run(`const set = Storage.prototype.setItem; let left; Storage.prototype.setItem = function (k, v) { set.call(this, k, v); if (k.endsWith(':room')) { Storage.prototype.setItem = set; void Promise.resolve().then(() => { window.dispatchEvent(new Event('pagehide')); left = localStorage.getItem(k); }); } }; await ${S}.deleteAll(); Storage.prototype.setItem = set; return left;`); ok('left before everything has begun to be deleted, nothing is kept for it', room === null, room);

  /* ---------- told, also where nobody else would tell ---------- */
  await start(); await b.run(`window.confirm = () => true; ${S}.closeCartridge(); await ${S}.deleteCartridge('t');`); const over = await a.run(`${TTS} window.__store.setState({ error: 'EARLIER' }); await ttsClient.memo('k1', 'STALE').catch(() => {}); ${wait(300)} return ${S}.error;`); ok('it is told, also while another message is there', /削除/.test(over ?? ''), over);

  /* ---------- what is asked before everything is replaced ---------- */
  await start(); await b.run(`const { exportFullBackup } = await import('/src/core/backup.ts'); window.__zip = await exportFullBackup();`); const texts = {};
  for (const lang of ['ja', 'en', 'zh-CN', 'zh-TW', 'ko']) texts[lang] = await b.run(`(await import('/src/i18n/runtime.ts')).setLanguage('${lang}'); const { openBackup, restoreOpenedBackup } = await import('/src/core/backup.ts'); let text = ''; const was = window.confirm; await restoreOpenedBackup(await openBackup(new File([window.__zip], 'all.zip')), { mode: 'replace', confirm: (t) => { text = t; return false; } }).catch(() => {}); return text;`);
  await b.run(`(await import('/src/i18n/runtime.ts')).setLanguage('ja');`);
  ok('it begins with the other tabs, and why, on a line of its own', /^ほかのタブ[^\n]*消えたりすることがあります。\n\n/.test(texts.ja), texts.ja);
  for (const [lang, text] of Object.entries(texts)) if (lang !== 'ja') ok(`${lang}: every sentence of it is in that language`, text.length > 100 && !/[ぁ-んァ-ヶ]/.test(text) && text.split('\n').length === texts.ja.split('\n').length && !text.includes('{'), text);
  const errors = tabs.flatMap((t) => t.errors); ok('no exceptions', !errors.length, errors);
  for (const t of tabs) t.close();
} catch (e) { failed.push('ABORT'); console.error('RUNNER ERROR:', e?.stack ?? e); }
if (failed.length) code = 1;
console.log(`\n${code ? 'FAIL' : 'PASS'} — ${passed} passed, ${failed.length} failed`);
chrome.kill(); await vite.close().catch(() => {}); await sleep(200);
try { rmSync(profile, { recursive: true, force: true }); } catch { /* still in use */ }
process.exit(code);
