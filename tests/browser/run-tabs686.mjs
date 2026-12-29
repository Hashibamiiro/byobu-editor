// Real tabs of Chrome: a backup has put another work in the place of one that a tab still shows, under the same id. Whatever that tab does, not a byte of the new one may change.
// Usage: node tests/browser/run-tabs686.mjs [reportDir]   (localhost:5543, a fresh profile, no request leaves this machine)
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const PORT = 5543, APP = `http://localhost:${PORT}/`, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const scratch = process.env.TMPDIR && existsSync(process.env.TMPDIR) ? process.env.TMPDIR : os.tmpdir();
const chromePath = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].filter(Boolean).find(existsSync);
if (!chromePath) throw Error('Chrome/Edge not found');
const { createServer } = await import('vite');
const vite = await createServer({ root, logLevel: 'error', server: { host: 'localhost', port: PORT, strictPort: true } });
await vite.listen();
const profile = mkdtempSync(path.join(scratch, 'byobu-tabs686-'));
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
  for (const [what, act] of ways) {
    await seed(); const before = await b.run(digest), run = `window.confirm = () => true; window.__store.setState({ error: null }); let thrown = ''; try { ${act} } catch (e) { thrown = e.message; } ${wait(400)} return [${S}.error, thrown, ${S}.cartridges.map((c) => c.name).join()];`;
    const [said, thrown, names] = await a.run(run), after = await b.run(digest);
    // Opened again, it is this one that is meant.
    await a.run(what.includes('shelf') ? `await ${S}.bootstrap();` : again); const now = await a.run(run), later = await b.run(digest);
    ok(`${what}, in a tab that shows the one of before: nothing of the new one changes, and it is told; opened again it works`, !differs(before, after).length && /復元/.test(said ?? thrown) && differs(after, later).length > 0 && !/復元/.test(now[0] ?? '') && (!what.includes('shelf') || names === 'NEW'), [differs(before, after), said, thrown, names, differs(after, later), now]);
  }

  /* ---------- the name and the note of a material, which are not in the database ---------- */
  const pane = `document.querySelector('button[aria-label="素材"]').click(); for (let i = 0; i < 60 && !document.querySelector('[data-asset-name="pic.png"]'); i += 1) { ${wait(100)} }`, write = () => `document.querySelector('[aria-label="表示名・メモを編集：pic.png"]').click(); ${wait(300)}`, fillIn = (text) => `const box = document.querySelector('.sound-annotation'); window.__type(box.querySelector('input'), '${text}'); ${wait(100)} [...box.querySelectorAll('button')].find((e) => e.textContent === '保存').click(); ${wait(600)} return document.querySelector('.sound-annotation [role=alert]')?.textContent ?? '';`;
  const meta = `return JSON.stringify((await import('/src/core/assetMeta.ts')).assetMeta('t', 'pic.png'))`;
  await seed(); await b.run(`(await import('/src/core/assetMeta.ts')).saveAssetMeta('t', 'pic.png', { alias: 'KEPT', memo: '' })`); await a.run(pane); await a.run(write()); const refused = await a.run(fillIn('STALE')), same = await b.run(meta); await a.run(`document.querySelector('.sound-annotation button:last-of-type').click();`); await a.load(); await a.run(pane); await a.run(write()); const taken = await a.run(fillIn('MINE')), mine = await b.run(meta);
  ok('nor does the name or the note of a material change; opened again it does', /復元/.test(refused) && same.includes('KEPT') && !taken && mine.includes('MINE'), [refused, same, taken, mine]);

  /* ---------- the database itself, table by table ---------- */
  await seed(); const was = await b.run(digest);
  const raw = await a.run(`${DB} const out = [], attempt = async (name, f) => { try { await f(); out.push(name); } catch (e) { if (!/復元/.test(e.message)) out.push(name + ': ' + e.message); } }; for (const t of ['cartridges', 'assets', 'sessions', 'audio', 'assetTrash', 'lineTrash', 'lineTrashAudio']) { const row = (await db[t].toArray())[0], of = t === 'cartridges' ? 'id' : t === 'assets' || t === 'sessions' ? 'cartridgeId' : 'owner', key = db[t].schema.primKey.extractKey ? db[t].schema.primKey.extractKey(row) : [].concat(db[t].schema.primKey.keyPath).map((k) => row[k]), one = Array.isArray(key) && key.length === 1 ? key[0] : key; await attempt(t + ' put', () => db[t].put({ ...row, extra: 1 })); await attempt(t + ' bulkPut', () => db[t].bulkPut([{ ...row, extra: 1 }])); await attempt(t + ' delete', () => db[t].delete(one)); await attempt(t + ' where delete', () => db[t].where(of).equals('t').delete()); await attempt(t + ' modify', () => db[t].where(of).equals('t').modify({ extra: 1 })); await attempt(t + ' in a transaction', () => db.transaction('rw', db[t], () => db[t].delete(one))); } return out;`);
  ok('no table takes anything from it, however it is written', !raw.length && !differs(was, await b.run(digest)).length, raw);
  const others = await a.run(`${DB} await db.cartridges.put({ ...(await db.cartridges.get('t')), id: 'fresh', name: 'F', assetCount: 1 }); await db.assets.put({ cartridgeId: 'fresh', name: 'x', mime: 'image/png', blob: new Blob(['x']) }); await db.prefs.put({ key: 'p', value: 1 }); return [await db.cartridges.count(), await db.assets.where('cartridgeId').equals('fresh').count()];`); ok('other works, and what belongs to none, it can write', others[0] === 2 && others[1] === 1, others);
  await b.run(`await ${S}.bootstrap()`); const own = await a.run(`${DB} await db.cartridges.delete('fresh'); await db.assets.where('cartridgeId').equals('fresh').delete(); await db.lineTrash.clear(); await db.lineTrashAudio.clear(); window.__zip = await (await import('/src/core/backup.ts')).exportFullBackup(); ${putBack}`); ok('it can put a backup in the place of everything itself', own === 'replace', own);

  /* ---------- a name that is missing is added while it is opened from a shelf of before ---------- */
  await seed(); await b.run(`${DB} await ${S}.selectCartridge('t'); const c = await db.cartridges.get('t'); c.card.data.assets = ['pic.png', 'second'].map((name) => ({ type: 'x-risu-asset', name, uri: 'embeded://assets/1.png', ext: 'png' })); c.card.data.extensions.byobu.lines[0].art = { asset: 'second', span: 1 }; await db.cartridges.put(c);`);
  const added = await a.run(`${shelf} await ${S}.selectCartridge('t'); ${wait(400)} ${DB} return [!!(await db.assets.get(['t', 'second'])), ${S}.activeCartridge?.name, ${S}.cartridges[0].name, ${S}.error];`); ok('a work opened from a shelf of before is the one that is there now, whole', added[0] && added[1] === 'NEW' && added[2] === 'NEW' && !added[3], added);

  /* ---------- everything is deleted, and the page is left at once ---------- */
  await c.load(); const kept = `['byobu.split', 'byobu.customColors', ...Object.keys(localStorage).filter((k) => /meta|consent|exec|:room/i.test(k))].filter((k) => localStorage.getItem(k) !== null)`;
  await reset(); await b.run(`localStorage.setItem('byobu.split', '1'); localStorage.setItem('byobu.customColors', '{}'); (await import('/src/core/assetMeta.ts')).applyAssetMeta('t', [{ name: 'x', alias: 'SECRET' }], { aliases: true, memos: true });`); const some = await b.run(`return ${kept}`);
  await hold(); await b.run(`void ${S}.deleteAll()`); await sleep(800); await leave(b); await free(); await b.load(); await b.run(`const s = ${S};`); const left = await a.run(`return Object.entries(localStorage).filter(([k, v]) => k === 'byobu.split' || k === 'byobu.customColors' || v.includes('SECRET')).map(([k]) => k)`); ok('everything that is kept outside the database goes at the same moment', some.length >= 2 && !left.length, [some, left]);
  await reset(); await b.run(`localStorage.removeItem('${SIGN}')`); await c.run(`${DB} const native = db.backendDB(); await new Promise((r) => { const tx = native.transaction('cartridges'), store = tx.objectStore('cartridges'); let on = true; window.__go = () => { on = false; }; const more = () => { if (on) store.count().onsuccess = more; }; more(); setTimeout(r, 50); });`);
  await b.run(`void ${S}.deleteAll(); void ${S}.deleteAll();`); await sleep(500); await leave(b); await c.run('window.__go()'); await sleep(500); const room = await a.run(`${DB} return [Object.keys(localStorage).filter((k) => /:room/.test(k)), await db.cartridges.count(), localStorage.getItem('${SIGN}')]`); ok('pressed twice and left: nothing is deleted, and no room is kept', !room[0].length && room[1] > 0 && room[2] === null, room);
  await b.load(); const stops = await b.run(`const { deleteAllData } = await import('/src/core/backup.ts'); ${DB} const n = await db.cartridges.count(); let first, second; await deleteAllData((stop) => { first = stop(); second = stop(); }).catch(() => {}); return [first, second, n === await db.cartridges.count()];`); ok('one that has failed already is not taken for one that is through', stops.every(Boolean), stops);
  const errors = tabs.flatMap((t) => t.errors); ok('no exceptions', !errors.length, errors);
  for (const t of tabs) t.close();
} catch (e) { failed.push('ABORT'); console.error('RUNNER ERROR:', e?.stack ?? e); }
if (failed.length) code = 1;
console.log(`\n${code ? 'FAIL' : 'PASS'} — ${passed} passed, ${failed.length} failed`);
chrome.kill(); await vite.close().catch(() => {}); await sleep(200);
try { rmSync(profile, { recursive: true, force: true }); } catch { /* still in use */ }
process.exit(code);
