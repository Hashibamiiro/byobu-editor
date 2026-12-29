// Real tabs of Chrome: a work is deleted in one while another still shows it. Whatever that one does, nothing is written for a work that is no more, and nothing it left comes back with a backup.
// Usage: node tests/browser/run-tabs687.mjs [reportDir]   (localhost:5544, a fresh profile, no request leaves this machine)
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const PORT = 5544, APP = `http://localhost:${PORT}/`, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const scratch = process.env.TMPDIR && existsSync(process.env.TMPDIR) ? process.env.TMPDIR : os.tmpdir();
const chromePath = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].filter(Boolean).find(existsSync);
if (!chromePath) throw Error('Chrome/Edge not found');
const { createServer } = await import('vite');
const vite = await createServer({ root, logLevel: 'error', server: { host: 'localhost', port: PORT, strictPort: true } });
await vite.listen();
const profile = mkdtempSync(path.join(scratch, 'byobu-tabs687-'));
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
  const TABLES = ['cartridges', 'assets', 'sessions', 'audio', 'assetTrash', 'lineTrash', 'lineTrashAudio'];
  const count = `${DB} const n = {}; for (const t of ${JSON.stringify(TABLES)}) n[t] = await db[t].count(); return Object.entries(n).filter(([, v]) => v).map(([k, v]) => k + ' ' + v);`;
  // Both show the same one; the backup has neither names nor notes of the materials.
  const start = async () => {
    await b.run(clean); await reset(); await b.run(`${rows} await db.lineTrash.clear(); await db.lineTrashAudio.clear(); const { exportBackup } = await import('/src/core/backup.ts'); window.__zip = (await exportBackup('full', { mode: 'single', includeMeta: false })).parts[0].blob;`); await b.run(`${rows} await ${S}.bootstrap(); await ${S}.selectCartridge('t');`); await a.load();
  };
  const one = `window.confirm = () => true; ${S}.closeCartridge(); ${wait(150)} await ${S}.deleteCartridge('t'); ${wait(200)} return ${S}.error;`, all = `await ${S}.deleteAll(); ${wait(200)} return ${S}.error;`;
  const act = (what) => `window.confirm = () => true; window.__store.setState({ error: null }); let thrown = ''; try { ${what} } catch (e) { thrown = e.message; } ${wait(400)} return [${S}.error, thrown];`;
  // To delete what is gone already is no mistake.
  const quiet = ['all of the sound deleted', 'a chat deleted'];
  for (const [what, how] of ways) {
    await start(); const own = await b.run(one), none = await b.run(count), [said, thrown] = await a.run(act(how)), now = await b.run(count);
    ok(`${what}, in a tab that shows a work deleted elsewhere: nothing is written, and it is told`, !own && !none.length && !now.length && (quiet.includes(what) || /削除(され|または復元され)|見つかりません/.test(said || thrown)), [own, none, now, said, thrown]);
  }
  await start(); await b.run(one); const ghost = await a.run(`${shelf} await ${S}.selectCartridge('t'); ${wait(400)} return [${S}.activeCartridge?.id ?? null, ${S}.cartridges.length, !!${S}.error];`); ok('it is not opened from a shelf that still has it, and the shelf is brought up to date', ghost[0] === null && ghost[1] === 0 && ghost[2], ghost);
  await start(); const raw = await b.run(one).then(() => a.run(`${DB} const out = []; for (const [t, row] of [['cartridges', { ...${S}.activeCartridge }], ['assets', { cartridgeId: 't', name: 'x', mime: 'image/png', blob: new Blob(['x']) }], ['sessions', { id: 'z', cartridgeId: 't', title: 'x', updatedAt: 1, messages: [] }], ['audio', { owner: 't', key: 'enabled', data: new ArrayBuffer(0) }], ['assetTrash', { id: 'z', owner: 't', name: 'x', blob: new Blob(['x']), created: 1, reason: 'delete' }], ['lineTrash', { id: 'z', owner: 't', index: 0, created: 1, speaker: 'a', text: '', line: {}, takeCount: 0, memoCount: 0 }], ['lineTrashAudio', { trashId: 'z', owner: 't', key: 'k', data: new ArrayBuffer(0) }]]) { try { await db[t].put(row); out.push(t); } catch (e) { if (!/削除/.test(e.message)) out.push(t + ': ' + e.message); } } return out;`)); ok('no table takes a row for it', !raw.length && !(await b.run(count)).length, raw);

  /* ---------- what is kept outside the database ---------- */
  const forT = `return Object.entries(localStorage).filter(([k, v]) => /meta|consent|autosend|note/i.test(k) && (k + v).includes('t') && !/setting-|studio/.test(k)).map(([k, v]) => k + '=' + v)`;
  const plant = `(await import('/src/core/assetMeta.ts')).saveAssetMeta('t', 'pic.png', { alias: 'OLD', memo: 'OLD' }); (await import('/src/core/takeDraft.ts')).setTakeDraftConsent('t', true); (await import('/src/core/interactiveBoard.ts')).setBoardAutoSendConsent('t', true); (await import('/src/core/byobuEngineProtocol.ts')).setEngineExecConsent('t', true, undefined, 'h');`;
  const read = `return [(await import('/src/core/assetMeta.ts')).assetMeta('t', 'pic.png').memo, (await import('/src/core/takeDraft.ts')).hasTakeDraftConsent('t'), (await import('/src/core/interactiveBoard.ts')).getBoardAutoSendConsent('t'), (await import('/src/core/byobuEngineProtocol.ts')).getEngineExecConsent('t', undefined, 'h')];`;
  for (const [what, how] of [['one work is deleted', one], ['everything is deleted', all]]) {
    await start(); await a.run(pane); await a.run(write()); await b.run(how); const typed = `const box = document.querySelector('.sound-annotation'); if (!box) return 'closed'; window.__type(box.querySelector('input'), 'STALE'); ${wait(100)} [...box.querySelectorAll('button')].find((e) => e.textContent === '保存').click(); ${wait(600)} return document.querySelector('.sound-annotation [role=alert]')?.textContent ?? '';`;
    const refused = await a.run(typed), kept = await b.run(meta); ok(`${what} while a note is being written: it is not stored`, (refused === 'closed' || /削除/.test(refused)) && !kept.includes('STALE'), [refused, kept]);
    // As a tab of an older version would, which does not look.
    await b.run(plant); const planted = await b.run(read); await b.run(`await ${S}.bootstrap();`); await b.run(plant); const how2 = await b.run(putBack), after = await b.run(read), work = await b.run(`${DB} return (await db.cartridges.toArray()).map((c) => c.id).join()`);
    ok(`${what}, and something is left under its id all the same: it does not come back with the backup`, planted.every(Boolean) && how2 === 'replace' && work === 't' && !after.some(Boolean), [planted, how2, work, after]);
  }
  await start(); await b.run(`${DB} await db.lineTrash.clear(); await db.lineTrashAudio.clear();`); await b.run(plant); const how3 = await b.run(putBack), stays = await b.run(read); ok('for a work that was there all the time all of it stays, as is said before', how3 === 'replace' && stays.every(Boolean), [how3, stays]);
  void forT;

  /* ---------- rows that a tab of an older version has left for a work that is no more ---------- */
  const other = `await db.cartridges.put({ ...(await db.cartridges.get('t')), id: 'u', name: 'OTHER', assetCount: 0, card: { spec: 'chara_card_v3', data: { name: 'u', extensions: { byobu: { cast: { narrator: { name: '地の文', slot: 0, voice: '' }, a: { name: 'アリス', slot: 1, voice: '' } }, initialCast: ['a'], lines: [{ lineId: 'l1', speaker: 'a', text: 'はい' }] } } } } });`;
  const natively = (puts) => `{ const native = db.backendDB(), puts = ${puts}, tx = native.transaction([...new Set(puts.map(([t]) => t))], 'readwrite'); for (const [t, row] of puts) tx.objectStore(t).put(row); await new Promise((r, no) => { tx.oncomplete = r; tx.onerror = () => no(tx.error); }); }`;
  const left = natively(`[['audio', { owner: 't', key: 'note:k1', data: new TextEncoder().encode('STRAY').buffer }], ['audio', { owner: 't', key: 'choice:0', data: new TextEncoder().encode('k1').buffer }], ['sessions', { id: 'zz', cartridgeId: 't', title: 'STRAY', updatedAt: 1, messages: [] }], ['lineTrash', { id: 'zz', owner: 't', index: 0, created: 1, speaker: 'a', text: 'STRAY', line: {}, takeCount: 0, memoCount: 0 }], ['lineTrashAudio', { trashId: 'zz', owner: 't', key: 'note:k9', data: new ArrayBuffer(1) }], ['assets', { cartridgeId: 't', name: 'STRAY', mime: 'image/png', blob: new Blob(['x']) }], ['assetTrash', { id: 'zz', owner: 't', name: 'STRAY', blob: new Blob(['x']), created: 1, reason: 'delete' }]]`);
  const saved = await (async () => { await start(); await b.run(`${DB} ${other} await ${S}.bootstrap();`); await b.run(one); return b.run(`${DB} ${left} const { exportBackup, openBackup } = await import('/src/core/backup.ts'), out = []; for (const [kind, options] of [['full', { mode: 'single' }], ['full', { mode: 'single', includeTrash: true, includeLineTrash: true, includeMeta: true }], ['light', { mode: 'single' }]]) { try { const blob = (await exportBackup(kind, options)).parts[0].blob, { manifest } = await openBackup(new File([blob], 'a.zip')); window['__' + kind] = blob; out.push(manifest.cartridges.map((c) => c.id).join() + (JSON.stringify(manifest).includes('STRAY') || JSON.stringify(manifest).includes('"t"') ? ' STRAY' : '')); } catch (e) { out.push(e.message); } } return out;`); })();
  ok('they are no reason for a backup to fail, and are not in it', saved.length === 3 && saved.every((v) => v === 'u'), saved);
  const lightly = await b.run(`${DB} const { openBackup } = await import('/src/core/backup.ts'); const how = await ${S}.restoreBackup(await openBackup(new File([window.__light], 'a.zip')), { mode: 'replace', confirm: () => true }); const n = (await Promise.all(['audio', 'lineTrash', 'lineTrashAudio'].map((t) => db[t].count()))).join() + ',' + await db.assets.count(); return [how?.mode ?? ${S}.error, n, (await db.cartridges.toArray()).map((c) => c.id).join()];`); ok('nor for a light one to be refused, and they go with it', lightly[0] === 'replace' && lightly[1] === '0,0,0,0' && lightly[2] === 'u', lightly);

  /* ---------- restored elsewhere: by the key itself, over another message, and what may be done without asking ---------- */
  const replaced = async () => { await start(); await b.run(`${DB} await db.lineTrash.clear(); await db.lineTrashAudio.clear();`); const how = await b.run(putBack); if (how !== 'replace') throw Error('not restored: ' + how); await b.run(`${rows}`); };
  await replaced(); const ranges = await a.run(`${DB} const out = []; for (const [t, index, key] of [['sessions', 'id', 's1'], ['assetTrash', 'id', 'tr1'], ['lineTrash', 'id', 'lt1'], ['lineTrashAudio', '[trashId+key]', ['lt1', 'note:k9']], ['audio', '[owner+key]', ['t', 'note:k1']], ['assets', '[cartridgeId+name]', ['t', 'pic.png']], ['cartridges', 'id', 't']]) { const n = await db[t].count(); try { await db[t].where(index).equals(key).delete(); out.push(t); } catch (e) { if (!/復元/.test(e.message)) out.push(t + ': ' + e.message); } if (await db[t].count() !== n) out.push(t + ' changed'); } try { await db.audio.where('[owner+key]').between(['a', ''], ['z', '']).delete(); out.push('across'); } catch { /* right */ } return out;`); ok('nothing is deleted by its key either', !ranges.length, ranges);
  const over = await a.run(`window.__store.setState({ error: 'EARLIER' }); await ${S}.createChatSession('STALE').catch(() => {}); ${wait(300)} return ${S}.error;`); ok('it is told, also while another message is there', /復元/.test(over ?? ''), over);
  const allowed = `return [(await import('/src/core/takeDraft.ts')).hasTakeDraftConsent('t'), (await import('/src/core/interactiveBoard.ts')).getBoardAutoSendConsent('t'), (await import('/src/core/byobuEngineProtocol.ts')).getEngineConsentState('t', undefined)];`;
  const giveAll = `const { forTheSameWork } = await import('/src/db/database.ts'), { setTakeDraftConsent } = await import('/src/core/takeDraft.ts'); let said = ''; try { await forTheSameWork(${S}.activeCartridge, () => setTakeDraftConsent('t', true)); } catch (e) { said = e.message; } window.__store.setState({ error: null }); await ${S}.setEngineConsent('t', false); ${wait(200)} return [said, ${S}.error];`;
  const stale = await a.run(giveAll), none = await b.run(allowed); await a.run(again); const fresh = await a.run(giveAll), granted = await b.run(allowed); ok('nor is anything allowed for it from there; opened again it is', /復元/.test(stale[0]) && /復元/.test(stale[1] ?? '') && none[0] === false && none[2] === 'prompt' && !fresh[0] && !fresh[1] && granted[0] === true && granted[2] === 'denied', [stale, none, fresh, granted]);

  /* ---------- deleted here, in the middle of something ---------- */
  for (const [what, how] of [['a work', `${S}.closeCartridge(); void 0;`], ['a work that is open', '']]) {
    await start(); const mine = await b.run(`${TTS} window.confirm = () => true; await ttsClient.setSaving(true); window.__store.setState({ error: null }); ${how} const gone = ${S}.deleteCartridge('t'); void ttsClient.memo('k1', 'LATE').catch(() => {}); await gone; ${wait(700)} return [${S}.error, ${S}.cartridges.length];`), left = await b.run(count);
    ok(`${what} deleted in this tab: nothing is left, and nobody is told of another screen`, !left.length && mine[1] === 0 && !/ほかの画面/.test(mine[0] ?? ''), [mine, left]);
  }
  const errors = tabs.flatMap((t) => t.errors); ok('no exceptions', !errors.length, errors);
  for (const t of tabs) t.close();
} catch (e) { failed.push('ABORT'); console.error('RUNNER ERROR:', e?.stack ?? e); }
if (failed.length) code = 1;
console.log(`\n${code ? 'FAIL' : 'PASS'} — ${passed} passed, ${failed.length} failed`);
chrome.kill(); await vite.close().catch(() => {}); await sleep(200);
try { rmSync(profile, { recursive: true, force: true }); } catch { /* still in use */ }
process.exit(code);
