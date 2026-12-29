// Real tabs of Chrome: a backup takes the place of a work, or everything is deleted, while another tab is in the middle of something.
// Usage: node tests/browser/run-tabs685.mjs [reportDir]   (localhost:5541, a fresh profile, no request leaves this machine)
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const PORT = 5541, APP = `http://localhost:${PORT}/`, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const scratch = process.env.TMPDIR && existsSync(process.env.TMPDIR) ? process.env.TMPDIR : os.tmpdir();
const chromePath = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].filter(Boolean).find(existsSync);
if (!chromePath) throw Error('Chrome/Edge not found');
const { createServer } = await import('vite');
const vite = await createServer({ root, logLevel: 'error', server: { host: 'localhost', port: PORT, strictPort: true } });
await vite.listen();
const profile = mkdtempSync(path.join(scratch, 'byobu-tabs685-'));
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
  const world = `{ entries: { 0: { uid: 0, key: ['STALE'], comment: 'STALE', content: 'STALE' } } }`, chatFile = `{ user_name: 'U', character_name: 'A' })+String.fromCharCode(10)+JSON.stringify({ name: 'U', is_user: true, mes: 'STALE', send_date: '2024-01-01' }`;
  const chats = `${DB} return JSON.stringify(await db.sessions.where('cartridgeId').equals('t').toArray());`;
  const lateSheet = (tab, attr, data, held) => `${S}.openLlmSettings(); ${wait(400)} document.querySelector('#llm-tab-${tab}').click(); ${wait(200)} document.querySelector('[data-${attr}-scope="work"]').click(); ${wait(200)} const input = document.querySelector('[data-${attr}-import]').parentElement.querySelector('input[type=file]') ?? document.querySelector('#llm-panel-${tab} input[type=file]'); ${given(data, held)}`;
  const putPicture = `const PNG = async (color) => { const c = document.createElement('canvas'); c.width = c.height = 16; const g = c.getContext('2d'); g.fillStyle = color; g.fillRect(0, 0, 16, 16); return new Blob([await (await new Promise((r) => c.toBlob(r, 'image/png'))).arrayBuffer()], { type: 'image/png' }); };`;
  const chosen = (label, name) => `{ const input = document.querySelector('#mounted input[aria-label*="${label}"]'), file = new File([await PNG('#00ff00')], '${name}', { type: 'image/png' }); Object.defineProperty(input, 'files', { configurable: true, get: () => [file] }); input.dispatchEvent(new Event('change', { bubbles: true })); ${wait(700)} }`;
  // Every way a file takes into a work: chosen first (`before`), stored later (`after`); `stale`: whether it is there.
  const ways = [
    ['a lorebook', lateSheet('lorebook', 'lore', `[${entry('STALE')}]`, true), 'window.__read()', inWork, lateSheet('lorebook', 'lore', `[${entry('STALE')}]`, false)],
    ['regex rules', lateSheet('regex', 'regex', `[{ id: 'STALE', name: 'STALE', pattern: 'STALE', replacement: 'x', flags: 'g', enabled: true, order: 10, scopes: ['display'] }]`, true), 'window.__read()', inWork, lateSheet('regex', 'regex', `[{ id: 'STALE', name: 'STALE', pattern: 'STALE', replacement: 'x', flags: 'g', enabled: true, order: 10, scopes: ['display'] }]`, false)],
    ['a world of SillyTavern', `${mount('/src/components/StHistory.tsx', 'createRoot(host).render(React.createElement(module.default))')} const input = host.querySelector('[data-st-world-input]'); ${given(world, false)}`, `document.querySelector('[data-st-lore-confirm]').click(); ${wait(500)} ${told}`, inWork],
    ['a chat of SillyTavern', `${mount('/src/components/StHistory.tsx', 'createRoot(host).render(React.createElement(module.default))')} const input = host.querySelector('[data-st-chat-input]'); ${given(chatFile, false)}`, `document.querySelector('[data-st-chat-confirm]').click(); ${wait(500)} ${told}`, chats],
    ['a picture in place of another', `${putPicture} ${mount('/src/components/RightPane/AssetReplace.tsx', `const { replaceAsset } = await import('/src/core/assetTrash.ts'), { db } = await import('/src/db/database.ts'), asset = await db.assets.get(['t', 'pic.png']), work = ${S}.activeCartridge; createRoot(host).render(React.createElement(module.AssetReplace, { work, asset, tracks: [], onCancel() {}, onConfirm: (p, _t, check) => replaceAsset('t', 'pic.png', { blob: p.blob ?? p.file, mime: p.mime }, check) }))`)} ${chosen('置き換えファイル', 'x.png')}`, `${say('置き換えを実行')} ${told}`, shown],
    ['several at once', `${putPicture} ${mount('/src/components/RightPane/BatchReplace.tsx', `const { db } = await import('/src/db/database.ts'); createRoot(host).render(React.createElement(module.default, { work: ${S}.activeCartridge, assets: await db.assets.toArray(), rows: [], onDone() {}, onClose() {} }))`)} ${chosen('一括差し替えファイル', 'pic.png')} ${say('pic.png')} ${wait(500)} ${say('一括差し替えの確認へ')}`, `${say('一括差し替えを実行')} ${told}`, shown],
  ];
  const stale = (now) => now.includes('STALE') || now === GREEN;
  // A real backup, with a picture in it; storage full, or not, when it takes the place of everything.
  const seed = async () => { await b.run(`${DB} await db.sessions.clear(); await db.cartridges.clear(); await db.assets.clear();`); await reset(); await b.run(`${DB} ${putPicture} await db.assets.put({ cartridgeId: 't', name: 'pic.png', mime: 'image/png', blob: await PNG('#0000ff') }); await db.cartridges.update('t', { assetCount: 1 }); const { exportFullBackup } = await import('/src/core/backup.ts'); window.__zip = await exportFullBackup();`); await a.load(); };
  const putBack = `const { openBackup } = await import('/src/core/backup.ts'); const how = await ${S}.restoreBackup(await openBackup(new File([window.__zip], 'all.zip')), { mode: 'replace', confirm: () => true }); return how?.mode ?? ${S}.error;`;
  for (const full of [true, false]) for (const [what, before, after, look, anew] of ways) {
    await seed(); await a.run(before); if (full) { await b.run(`for (const k of Object.keys(localStorage)) if (/studio\.rev|generation/.test(k)) localStorage.removeItem(k);`); await b.run(fill); } const how = await b.run(putBack); const why = await a.run(after); await sleep(500); const now = await b.run(look); await b.run(empty);
    // Chosen now, it does get in.
    await a.load(); await a.run(anew ?? before); if (!anew) await a.run(after); await sleep(300); const later = await b.run(look);
    ok(`${full ? 'storage full, ' : ''}${what} chosen before a backup took the place of everything does not get in; chosen now it does`, how === 'replace' && !stale(now) && stale(later) && (what === 'a lorebook' || what === 'regex rules' || /復元/.test(why)), [how, why, now.slice(-80), later.slice(-80)]);
  }
  // Nor what a tab adds that still shows the work of before; and none of this is written into a file.
  await seed(); await b.run(putBack); const added = await a.run(`${putPicture} const s = ${S}; try { await s.addImageAsset(new File([await PNG('#00ff00')], 'new.png', { type: 'image/png' }), 't'); return 'in'; } catch (e) { return e.message; }`), count = await b.run(`${DB} return db.assets.count()`); ok('a picture is not added by a tab that still shows the work of before', /復元/.test(added) && count === 1, [added, count]);
  const mark = await b.run(`${DB} const was = (await db.cartridges.get('t')).workFileInstance, { exportFullBackup, openBackup } = await import('/src/core/backup.ts'), { saveProject, openProject } = await import('/src/core/project.ts'); const zip = await exportFullBackup(), text = JSON.stringify((await openBackup(new File([zip], 'a.zip'))).manifest), before = new Set(await db.cartridges.toCollection().primaryKeys()); await openProject(new File([await saveProject('t')], 'a.byobu')); const copy = (await db.cartridges.toArray()).find((c) => !before.has(c.id)); await db.cartridges.delete(copy.id); return [was, text.includes('workFileInstance'), copy.workFileInstance];`).catch((e) => String(e)); ok('the mark stays in this browser', Array.isArray(mark) && mark[0] && !mark[1] && mark[2] && mark[2] !== mark[0], mark);
  await a.load(); const edited = await a.run(`const s = ${S}; await s.saveWorkLorebook({ appendItems: [${entry('AFTER')}] }); return ${S}.error;`); ok('the work that came back can be edited like any other', !edited && (await b.run(inWork)).includes('AFTER'), edited);

  /* ---------- the later of two files is the one that is looked through ---------- */
  await reset(); const two = await a.run(`${mount('/src/components/StHistory.tsx', 'createRoot(host).render(React.createElement(module.default))')} const input = host.querySelector('[data-st-world-input]'), put = async (name, held) => { const file = new File([JSON.stringify({ entries: { 0: { uid: 0, key: [name], comment: name, content: name } } })], name + '.json', { type: 'application/json' }), text = file.text.bind(file); if (held) file.text = () => new Promise((r) => { window.__late = () => r(text()); }); Object.defineProperty(input, 'files', { configurable: true, get: () => [file] }); input.dispatchEvent(new Event('change', { bubbles: true })); ${wait(250)} }; await put('FIRST', true); await put('SECOND', false); window.__late(); ${wait(300)} return host.querySelector('[data-st-lore-preview]').textContent;`); ok('the later of two files is the one that is looked through', two.includes('SECOND') && !two.includes('FIRST'), two.slice(0, 120));

  /* ---------- everything is being deleted, and something comes in between ---------- */
  const typo = `JSON.parse(localStorage.getItem('byobu:typography:v1') ?? '{}').fontSize ?? null`, state = `${DB} return [await db.cartridges.count(), ${typo}, localStorage.getItem('${SIGN}'), Object.keys(localStorage).some((k) => /:room/.test(k))];`;
  const block = () => c.run(`${DB} const native = db.backendDB(); await new Promise((r) => { const tx = native.transaction('cartridges'), store = tx.objectStore('cartridges'); let on = true; window.__go = () => { on = false; }; const again = () => { if (on) store.count().onsuccess = again; }; again(); setTimeout(r, 50); });`), go = () => c.run('window.__go()');
  await c.load();
  for (const full of [false, true]) {
    await reset(); await a.run(`${S}.updateTypography({ ...${S}.typography, fontSize: 21 })`); await sleep(300); await b.load(); await b.run(`localStorage.removeItem('${SIGN}')`); if (full) await b.run(fill);
    await block(); await b.run(`void ${S}.deleteAll()`); await sleep(700); await leave(b); await go(); await sleep(600); await b.load(); await b.run(empty); const now = await b.run(state);
    ok(`${full ? 'storage full, ' : ''}the page is left before the works are gone: all is still there`, now[0] === 1 && now[1] === 21 && now[2] === null && !now[3], now);
  }
  const failing = `const m = (await import('/src/components/lazyFeatures.ts')).loadBackupModule; m.load = () => Promise.resolve({ deleteAllData: async () => { await new Promise((r) => { window.__fail = r; }); throw Error('db'); } }); void ${S}.deleteAll(); ${wait(300)}`;
  await reset(); await b.run(inPreset(`name: 'MINE', systemPrompt: 'P'.repeat(8000)`)); await sleep(300); await a.load(); await b.run(`localStorage.removeItem('${SIGN}')`); await b.run(fill); const all = `const p = JSON.parse(localStorage.getItem('${LLM}'))?.presets?.[0]; return [p?.name, p?.systemPrompt?.length, p?.temperature];`;
  await b.run(failing); await a.run(inPreset(`temperature: 0.3`)); await sleep(500); await b.run(`window.__fail(); ${wait(300)}`); await b.run(empty); const kept = await b.run(all), error = await b.run(`return ${S}.error`); ok('storage full, the works cannot be deleted, and another tab changes a setting meanwhile: nothing else of it is lost', kept[0] === 'MINE' && kept[1] === 8000 && /残っています/.test(error ?? ''), [kept, error]);
  await reset(); await b.run(`${S}.updateGlobalLorebook([${entry('MINE')}])`); await sleep(300); await b.run(`localStorage.removeItem('${SIGN}')`); await a.load(); await b.run(fill); await b.run(failing); await a.run(`await ${S}.deleteAll()`); await sleep(300); await b.run(`window.__fail(); ${wait(400)}`); await b.run(empty);
  const gone = await a.run(`return [Object.values(localStorage).some((v) => v.includes('MINE')), !!localStorage.getItem('${SIGN}')]`); ok('what another tab has deleted meanwhile does not come back when the deletion fails here', !gone[0] && gone[1], gone);
  const errors = tabs.flatMap((t) => t.errors); ok('no exceptions', !errors.length, errors);
  for (const t of tabs) t.close();
} catch (e) { failed.push('ABORT'); console.error('RUNNER ERROR:', e?.stack ?? e); }
if (failed.length) code = 1;
console.log(`\n${code ? 'FAIL' : 'PASS'} — ${passed} passed, ${failed.length} failed`);
chrome.kill(); await vite.close().catch(() => {}); await sleep(200);
try { rmSync(profile, { recursive: true, force: true }); } catch { /* still in use */ }
process.exit(code);
