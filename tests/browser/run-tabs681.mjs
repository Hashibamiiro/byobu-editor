// Two real tabs of Chrome that edit the settings at the same moment, through the real windows.
// Usage: node tests/browser/run-tabs681.mjs [reportDir]   (localhost:5540, a fresh profile, no request leaves this machine)
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const PORT = 5540, APP = `http://localhost:${PORT}/`, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const scratch = process.env.TMPDIR && existsSync(process.env.TMPDIR) ? process.env.TMPDIR : os.tmpdir();
const chromePath = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].filter(Boolean).find(existsSync);
if (!chromePath) throw Error('Chrome/Edge not found');
const { createServer } = await import('vite');
const vite = await createServer({ root, logLevel: 'error', server: { host: 'localhost', port: PORT, strictPort: true } });
await vite.listen();
const profile = mkdtempSync(path.join(scratch, 'byobu-tabs681-'));
const chrome = spawn(chromePath, ['--headless=new', '--lang=ja', '--disable-gpu', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--no-first-run', '--no-default-browser-check', '--user-data-dir=' + profile, '--remote-debugging-port=0', '--window-size=1280,1000', 'about:blank'], { stdio: 'ignore' });

const failed = []; let passed = 0;
const ok = (name, yes, more) => { if (yes) { passed += 1; console.log('ok ' + name); } else { failed.push(name); console.log(`FAIL ${name}${more === undefined ? '' : ` — ${JSON.stringify(more)}`}`); } };
const HELP = `(() => { try { localStorage.setItem('byobu.lang', 'ja'); } catch {}
  window.__type = (el, value) => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); };
  window.__press = async (what) => { for (let i = 0; i < 200 && !document.querySelector(what); i += 1) await new Promise((r) => setTimeout(r, 50)); document.querySelector(what).click(); };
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

  /* ---------- on, away, back, off, away: all before its turn ---------- */
  const on = [];
  for (let n = 0; n < 12; n += 1) {
    await reset(); await a.run(inPreset(slots(false))); await sleep(250); await Promise.all([a.load(), b.load()]);
    await hold(); await a.run(inPreset(slots(true))); await leave(a); await reopen(a); const kept = await a.run(`return !!window.__store && location.href !== 'about:blank'`); if (!kept) await a.load();
    await a.run(inPreset(slots(false))); await sleep(100); await leave(a); const count = await notes(); await free(900);
    // A page that was not kept shows it switched off from the start: there is nothing to switch off, and what was chosen last is on.
    if (kept !== !(await b.run(`return JSON.parse(localStorage.getItem('${LLM}')).presets[0].customPrompts[0].enabled`))) on.push([n, kept, count]); await a.load();
  }
  ok('what was chosen last stays, though the page was left twice', !on.length, on);

  /* ---------- the same with what may be sent with a scene ---------- */
  const scene = [];
  const openScene = `${S}.setSceneGenOpen(true); for (let i = 0; i < 80 && !document.querySelector('[data-scene-own-slots]:not(:disabled)'); i += 1) await new Promise((r) => setTimeout(r, 50));`, box = `document.querySelector('[data-scene-own-slots]')`;
  for (let n = 0; n < 6; n += 1) {
    await reset(); await a.run(inPreset(slots(true))); await sleep(250); await a.run(`localStorage.setItem('byobu:scene-own-slots', JSON.stringify({ [${setting}.activePresetId]: '0' }))`); await Promise.all([a.load(), b.load()]); await a.run(openScene);
    await hold(); await a.run(`${box}.click(); await new Promise((r) => setTimeout(r, 80));`); await leave(a); await reopen(a); const kept = await a.run(`return !!window.__store && !!${box}`); if (!kept) { await a.load(); await a.run(openScene); }
    const shown = await a.run(`return ${box}.checked`); if (shown) await a.run(`${box}.click(); await new Promise((r) => setTimeout(r, 80));`); await leave(a); await free(900);
    const now = await b.run(`return Object.values(JSON.parse(localStorage.getItem('byobu:scene-own-slots')))[0]`); if (shown && now !== '0') scene.push([n, kept, shown, now]); await a.load();
  }
  ok('and so does what may not be sent with a scene', !scene.length, scene);

  /* ---------- added in the other tab right behind the deletion ---------- */
  await reset(); await a.run(`${S}.updateGlobalLorebook([${entry('one')}])`); await sleep(250); await Promise.all([a.load(), b.load()]);
  await hold(); await a.run(`void ${S}.deleteAll()`); await sleep(900); const seen = await b.run(`return ${S}.globalLorebook.length`); await b.run(`${S}.updateGlobalLorebook([${entry('AFTER')}])`); await sleep(100); await free(1200);
  const added = await b.run(`return (JSON.parse(localStorage.getItem('${LORE}')) ?? []).map((e) => e.id).join()`); ok('what is added elsewhere right behind the deletion stays', seen === 0 && added === 'AFTER', [seen, added]);
  await reset(); await b.run(`${S}.updateTypography({ ...${S}.typography, fontSize: 20 })`); await sleep(250); await Promise.all([a.load(), b.load()]);
  // As soon as the word arrives.
  await b.run(`window.addEventListener('byobu-settings-wiped', () => { setTimeout(() => ${S}.updateTypography({ ...${S}.typography, fontSize: 19 }), 0); }, { once: true })`); await a.run(`await ${S}.deleteAll()`); await sleep(500);
  const size = await b.run(`return JSON.parse(localStorage.getItem('byobu:typography:v1') ?? localStorage.getItem(Object.keys(localStorage).find((k) => /typo/.test(k)) ?? '-') ?? 'null')?.fontSize ?? null`); ok('at once, too', size === 19, size);

  /* ---------- the windows with settings close ---------- */
  await reset(); await b.run(`${S}.setImageGenOpen(true); for (let i = 0; i < 80 && !document.querySelector('[data-image-gen-modal]'); i += 1) await new Promise((r) => setTimeout(r, 50));`); const wasOpen = await b.run(`return !!document.querySelector('[data-image-gen-modal]')`);
  await a.run(`await ${S}.deleteAll()`); await sleep(400); ok('the window for pictures closes when everything is deleted elsewhere', wasOpen && !(await b.run(`return !!document.querySelector('[data-image-gen-modal]') || ${S}.imageGenOpen`)));

  /* ---------- the key of a connection ---------- */
  await reset(); const key = `const V = await import('/src/core/secretVault.ts'); const id = ${setting}.activePresetId;`;
  await b.run(`${key} V.setSessionSecret(id, 'DUMMY-KEY', 'http://localhost:9')`); await a.run(`await ${S}.deleteAll()`); await sleep(300);
  ok('a key held in another tab is gone, and a new one may be given', (await b.run(`${key} return V.getSecret(id)`)) === '' && (await b.run(`${key} V.setSessionSecret(id, 'NEW', 'http://localhost:9'); return V.getSecret(id)`)) === 'NEW');

  /* ---------- storage is full, and nothing was ever stored by these windows ---------- */
  const lore = `${S}.openLlmSettings(); await new Promise((r) => setTimeout(r, 400)); await window.__press('#llm-tab-lorebook'); await new Promise((r) => setTimeout(r, 150)); await window.__press('[data-lore-scope="global"]'); await new Promise((r) => setTimeout(r, 150));`;
  const fillAs = (who) => `let n = 0; for (let size = 1 << 22; size >= 1; size >>= 1) { try { localStorage.setItem('filler-${who}' + n, 'x'.repeat(size)); n += 1; size <<= 1; } catch {} } return n;`, fill = fillAs('b'), empty = `for (const k of Object.keys(localStorage)) if (k.startsWith('filler')) localStorage.removeItem(k);`;
  await reset(); await a.run(`${lore} const input = document.querySelector('[data-lore-import]').parentElement.querySelector('input[type=file]') ?? document.querySelector('input[type=file][accept*=json]');
    const file = new File([JSON.stringify([${entry('IMPORTED')}])], 'l.json', { type: 'application/json' }), text = file.text.bind(file); file.text = () => new Promise((r) => { window.__read = () => r(text()); });
    Object.defineProperty(input, 'files', { configurable: true, get: () => [file] }); input.dispatchEvent(new Event('change', { bubbles: true })); await new Promise((r) => setTimeout(r, 150)); if (!window.__read) throw Error('not read');`);
  await b.run(`for (const k of Object.keys(localStorage)) if (k !== 'byobu.lang') localStorage.removeItem(k);`); const pieces = await b.run(fill); await b.run(`await ${S}.deleteAll()`);
  const full = await b.run(`const { db } = await import('/src/db/database.ts'); return [${S}.error, ${S}.notice, await db.cartridges.count()]`); await b.run(empty); await a.run(`window.__read()`); await sleep(500);
  const early = await b.run(`return Object.values(localStorage).some((v) => v.includes('IMPORTED'))`); ok('with no room to tell the others, nothing is deleted, and that is said', pieces > 0 && /空き容量/.test(full[0] ?? '') && !full[1] && full[2] === 1 && early, [pieces, full, early]);
  await b.run(`await ${S}.deleteAll()`); await sleep(300); ok('with room again it is', (await b.run(`const { db } = await import('/src/db/database.ts'); return (await db.cartridges.count()) + Object.values(localStorage).filter((v) => v.includes('IMPORTED')).length`)) === 0);
  // Full with one's own settings: they are what is to go, so there is room as soon as they have.
  await reset(); await a.run(`${S}.updateGlobalLorebook([${entry('MINE')}])`); await sleep(300); await b.run(`localStorage.removeItem('byobu:setting-wipe-generation:v1')`); await b.run(fill); await b.run(`await ${S}.deleteAll()`); await sleep(200);
  const own = await b.run(`const { db } = await import('/src/db/database.ts'); return [await db.cartridges.count(), Object.values(localStorage).some((v) => v.includes('MINE')), ${S}.error]`); await b.run(empty); ok('full, with settings of its own, it can still be deleted', own[0] === 0 && !own[1] && !own[2], own);

  /* ---------- full, and the deletion fails: nothing is gone, and nobody was told ---------- */
  const SIGN = 'byobu:setting-wipe-generation:v1', whole = `return [await (await import('/src/db/database.ts')).db.cartridges.count(), Object.values(localStorage).some((v) => v.includes('MINE')), JSON.parse(localStorage.getItem('byobu:typography:v1') ?? '{}').fontSize ?? null, localStorage.getItem('${SIGN}'), Object.keys(localStorage).some((k) => /:room/.test(k)), ${S}.globalLorebook.length, !!${S}.error]`;
  for (const [what, load] of [['its code cannot be fetched', `Promise.reject(Error('chunk'))`], ['the works cannot be deleted', `Promise.resolve({ deleteAllData: async () => { throw Error('db'); } })`]]) {
    await reset(); await b.run(`${S}.updateTypography({ ...${S}.typography, fontSize: 21 }); ${S}.updateGlobalLorebook([${entry('MINE')}])`); await sleep(300); await a.load(); await b.run(`localStorage.removeItem('${SIGN}')`); await b.run(fill);
    await b.run(`const m = (await import('/src/components/lazyFeatures.ts')).loadBackupModule; m.load = () => ${load}; await ${S}.deleteAll();`); await sleep(300); const left = await b.run(whole); await b.run(empty); const there = await a.run(`return [${S}.globalLorebook.length, ${S}.typography.fontSize]`);
    ok(`full, and ${what}: the settings are all still there`, JSON.stringify(left) === JSON.stringify([1, true, 21, null, false, 1, true]) && there[0] === 1 && there[1] === 21, [left, there]);
  }
  await reset(); await a.run(`${S}.updateGlobalLorebook([${entry('MINE')}])`); await sleep(300); await b.load(); await b.run(`localStorage.removeItem('${SIGN}')`); await a.run(fillAs('a'));
  await b.run(`window.addEventListener('byobu-settings-wiped', () => { setTimeout(() => ${S}.updateTypography({ ...${S}.typography, fontSize: 19 }), 0); }, { once: true })`); await a.run(`await ${S}.deleteAll()`); await sleep(900);
  const later = await b.run(`return [JSON.parse(localStorage.getItem('byobu:typography:v1') ?? '{}').fontSize ?? null, Object.values(localStorage).some((v) => v.includes('MINE'))]`); await b.run(empty); ok('full, too, what is set elsewhere right behind the deletion stays', later[0] === 19 && !later[1], later);

  /* ---------- a file for a work, chosen before everything was deleted and a work of the same id came back ---------- */
  const inWork = `return JSON.stringify((await (await import('/src/db/database.ts')).db.cartridges.get('t')).card)`, given = (name, wait) => `const file = new File([JSON.stringify(${name})], 'f.json', { type: 'application/json' }), text = file.text.bind(file); if (${wait}) file.text = () => new Promise((r) => { window.__read = () => r(text()); }); Object.defineProperty(input, 'files', { configurable: true, get: () => [file] }); input.dispatchEvent(new Event('change', { bubbles: true })); await new Promise((r) => setTimeout(r, 400));`;
  for (const [tab, attr, data] of [['lorebook', 'lore', `[${entry('STALE')}]`], ['regex', 'regex', `[{ id: 'STALE', name: 'STALE', pattern: 'STALE', replacement: 'x', flags: 'g', enabled: true, order: 10, scopes: ['display'] }]`]]) {
    const pick = (wait) => `${S}.openLlmSettings(); await new Promise((r) => setTimeout(r, 400)); await window.__press('#llm-tab-${tab}'); await new Promise((r) => setTimeout(r, 200)); await window.__press('[data-${attr}-scope="work"]'); await new Promise((r) => setTimeout(r, 200)); const input = document.querySelector('[data-${attr}-import]').parentElement.querySelector('input[type=file]') ?? document.querySelector('#llm-panel-${tab} input[type=file]'); ${given(data, wait)}`;
    await reset(); await a.run(`${pick(true)} if (!window.__read) throw Error('not read');`); await b.run(`await ${S}.deleteAll()`); await b.load(); await a.run('window.__read()'); await sleep(500); const back = await b.run(inWork);
    await a.load(); await a.run(pick(false)); const anew = await b.run(inWork); ok(`${tab}: a file chosen before the deletion does not get into the work that came back; one chosen now does`, !back.includes('STALE') && anew.includes('STALE'), [back.includes('STALE'), anew.includes('STALE')]);
  }
  const history = `const { default: StHistory } = await import('/src/components/StHistory.tsx'), dep = async (name) => { const m = await import(performance.getEntriesByType('resource').find((e) => e.name.includes('/deps/' + name + '.js')).name); return m.default ?? m; }, React = await dep('react'), { createRoot } = await dep('react-dom_client'); const host = document.createElement('div'); document.body.append(host); createRoot(host).render(React.createElement(StHistory)); await new Promise((r) => setTimeout(r, 300)); const input = host.querySelector('[data-st-world-input]');`, confirm = `await window.__press('[data-st-lore-confirm]'); await new Promise((r) => setTimeout(r, 500)); return document.querySelector('[data-st-error]')?.textContent ?? '';`, world = `{ entries: { 0: { uid: 0, key: ['STALE'], comment: 'STALE', content: 'STALE' } } }`;
  await reset(); await a.run(`${history} ${given(world, false)}`); await b.run(`await ${S}.deleteAll()`); await b.load(); const why = await a.run(confirm), kept2 = await b.run(inWork); await a.load(); await a.run(`${history} ${given(world, false)}`); const none = await a.run(confirm);
  ok('nor does one that was being looked through', /削除または復元/.test(why) && !kept2.includes('STALE') && !none && (await b.run(inWork)).includes('STALE'), [why, kept2.includes('STALE'), none]);

  /* ---------- a tab of 6.7.1 changes something else as well ---------- */
  const old = [];
  for (let n = 0; n < 6; n += 1) {
    await reset(); await a.run(inPreset(`name: 'N', ${slots(false)}`)); await sleep(250); await Promise.all([a.load(), b.load()]); await a.run(inPreset(slots(true)));
    await b.run(`const key = '${LLM}'; for (let i = 0; i < 500; i += 1) { const v = JSON.parse(localStorage.getItem(key)); if (v.presets[0].customPrompts[0].enabled) { await new Promise((r) => setTimeout(r, ${[2, 6, 10][n % 3]})); v.presets[0].customPrompts[0].label = 'T'; localStorage.setItem(key, JSON.stringify(v)); await new Promise((r) => setTimeout(r, 4)); v.presets[0].customPrompts[0].enabled = false; localStorage.setItem(key, JSON.stringify(v)); break; } await new Promise((r) => setTimeout(r, 1)); }`); await sleep(400);
    const now = await b.run(`return JSON.parse(localStorage.getItem('${LLM}')).presets[0].customPrompts[0]`); if (now.enabled || now.label !== 'T') old.push([n, now.enabled, now.label]);
  }
  ok('what a tab of an older version switches off stays off, whatever else it changes', !old.length, old);

  /* ---------- what storage had no room for, and a small change behind it ---------- */
  await reset(); await a.run(inPreset(`name: 'BASE', model: 'm'`)); await sleep(250); await Promise.all([a.load(), b.load()]);
  await hold(); await a.run(inPreset(`model: 'L'.repeat(1800)`)); await leave(a); for (const [x, who] of [[b, 'b'], [c, 'c'], [b, 'd'], [c, 'e']]) await x.run(fillAs(who)); await free(900); const waits = await notes(), said = await b.run(`return ${S}.error`), long = `JSON.parse(localStorage.getItem('${LLM}')).presets[0]`;
  await b.run(inPreset(`name: 'NEXT'`)); await sleep(400); const between = await b.run(`return [${long}.name, ${long}.model]`), stays = await notes(); await b.run(empty); await b.run(`window.dispatchEvent(new Event('visibilitychange'))`); await sleep(500);
  const both2 = await b.run(`return [${long}.name, ${long}.model.length]`); ok('what there was no room for is said, and not lost to another change', waits === 1 && /空き容量/.test(said ?? '') && between[0] === 'NEXT' && stays === 1 && both2[0] === 'NEXT' && both2[1] === 1800, [waits, said, between.map((x) => x.slice(0, 9)), stays, both2]); await a.load();

  /* ---------- a transcript asked for in a window that is closed ---------- */
  const asr = `const { AsrTranscribeModal } = await import('/src/components/AsrTranscribeModal.tsx'), dep = async (name) => { const m = await import(performance.getEntriesByType('resource').find((e) => e.name.includes('/deps/' + name + '.js')).name); return m.default ?? m; }, React = await dep('react'), { createRoot } = await dep('react-dom_client');
    window.__sent = []; window.__fetch ??= window.fetch; window.fetch = (...x) => { const url = String(x[0]?.url ?? x[0]); if (!/transcriptions/.test(url)) return window.__fetch(...x); window.__sent.push(url); return Promise.resolve(new Response(JSON.stringify({ text: 'ok' }), { headers: { 'Content-Type': 'application/json' } })); };
    const host = document.createElement('div'); document.body.append(host); const root = createRoot(host); window.__show = (open) => root.render(React.createElement(AsrTranscribeModal, { open, onClose() { window.__closed = (window.__closed ?? 0) + 1; window.__show(false); } })); window.__closed = 0; window.__show(true);
    for (let i = 0; i < 60 && !document.querySelector('[data-asr-run]'); i += 1) await new Promise((r) => setTimeout(r, 50));`, record = `const input = document.querySelector('[data-asr-modal] input[type=file]'), wav = new Uint8Array(44 + 3200); head = new DataView(wav.buffer); [[0, 0x52494646], [8, 0x57415645], [12, 0x666d7420], [36, 0x64617461]].forEach(([o, v]) => head.setUint32(o, v)); [[4, 3236], [16, 16], [24, 8000], [28, 16000], [40, 3200]].forEach(([o, v]) => head.setUint32(o, v, true)); [[20, 1], [22, 1], [32, 2], [34, 16]].forEach(([o, v]) => head.setUint16(o, v, true)); Object.defineProperty(input, 'files', { configurable: true, get: () => [new File([wav], 'a.wav', { type: 'audio/wav' })] }); input.dispatchEvent(new Event('change', { bubbles: true })); for (let i = 0; i < 60 && document.querySelector('[data-asr-run]').disabled; i += 1) await new Promise((r) => setTimeout(r, 50));`;
  const change = (size) => `${S}.updateTypography({ ...${S}.typography, fontSize: ${size} });`, run = `await window.__press('[data-asr-run]');`;
  await reset(); await a.run(asr); await a.run(record); await hold(); await a.run(`${change(17)} ${run} await new Promise((r) => setTimeout(r, 80)); window.__show(false); await new Promise((r) => setTimeout(r, 80)); window.__show(true);`); await free(); const shut = await a.run(`return window.__sent.length`);
  await a.run(record); await hold(); await a.run(`${change(18)} ${run} await new Promise((r) => setTimeout(r, 80));`); await free(); const sent = await a.run(`return window.__sent.length`);
  ok('closed while the settings wait, no recording is sent; left open, it is, once', shut === 0 && sent === 1, [shut, sent]);
  await b.run(`await ${S}.deleteAll()`); await sleep(300); ok('it closes, too, when everything is deleted elsewhere', (await a.run(`return window.__closed`)) === 1); void LOREWAIT;
  const errors = tabs.flatMap((t) => t.errors); ok('no exceptions', !errors.length, errors);
  for (const t of tabs) t.close();
} catch (e) { failed.push('ABORT'); console.error('RUNNER ERROR:', e?.stack ?? e); }
if (failed.length) code = 1;
console.log(`\n${code ? 'FAIL' : 'PASS'} — ${passed} passed, ${failed.length} failed`);
chrome.kill(); await vite.close().catch(() => {}); await sleep(200);
try { rmSync(profile, { recursive: true, force: true }); } catch { /* still in use */ }
process.exit(code);
