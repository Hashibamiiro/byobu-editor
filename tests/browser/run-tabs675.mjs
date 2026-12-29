// Two real tabs of Chrome that edit the settings at the same moment, through the real windows.
// Usage: node tests/browser/run-tabs675.mjs [reportDir]   (localhost:5536, a fresh profile, no request leaves this machine)
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const PORT = 5536, APP = `http://localhost:${PORT}/`, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const scratch = process.env.TMPDIR && existsSync(process.env.TMPDIR) ? process.env.TMPDIR : os.tmpdir();
const chromePath = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].filter(Boolean).find(existsSync);
if (!chromePath) throw Error('Chrome/Edge not found');
const { createServer } = await import('vite');
const vite = await createServer({ root, logLevel: 'error', server: { host: 'localhost', port: PORT, strictPort: true } });
await vite.listen();
const profile = mkdtempSync(path.join(scratch, 'byobu-tabs675-'));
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

  /* ---------- what may be sent with a scene: allowed, taken back, and the tab is closed ---------- */
  const SLOTS = 'byobu:scene-own-slots', wrong = [];
  for (let n = 0; n < 6; n += 1) {
    await reset(); await a.run(inPreset(slots(true))); await sleep(200); const id = await a.run(`return ${setting}.presets[0].id`), from = n === 5 ? '1' : '0';
    await a.run(`localStorage.setItem('${SLOTS}', JSON.stringify({ '${id}': '${from}' })); ${S}.setSceneGenOpen(true); for (let i = 0; i < 80 && !document.querySelector('[data-scene-own-slots]:not(:disabled)'); i += 1) await new Promise((r) => setTimeout(r, 50));`); await hold();
    // There and back; there, back and there; once.
    const clicks = [2, 3, 1, 2, 4, 2][n], end = (Number(from) + clicks) % 2;
    const seen = await a.run(`const el = () => document.querySelector('[data-scene-own-slots]'); for (let i = 0; i < ${clicks}; i += 1) { el().click(); await new Promise((r) => setTimeout(r, 60)); } return el().checked;`); await leave(a); const left = await notes(); await free();
    const kept = await b.run(`return JSON.parse(localStorage.getItem('${SLOTS}'))['${id}']`); if (seen !== !!end || kept !== String(end) || left !== 1) wrong.push([n, seen, kept, left]); await a.load();
  }
  ok('what was chosen last is what counts, when a tab is closed while its choices wait', !wrong.length, wrong);

  /* ---------- stored, and changed again within a moment, and closed ---------- */
  const quick = [];
  for (let n = 0; n < 8; n += 1) {
    await a.run(inPreset(`name: '', systemPrompt: 'before'`)); await sleep(200); await Promise.all([a.load(), b.load()]); const gap = [0, 10, 25, 40][n % 4], back = n >= 4;
    await a.run(`${inPreset(`name: 'a'`)}; for (let i = 0; i < 400 && !(localStorage.getItem('${LLM}') ?? '').includes('"name":"a"'); i += 1) await new Promise((r) => setTimeout(r, 1)); await new Promise((r) => setTimeout(r, ${gap})); ${inPreset(`name: '${back ? 'before that' : 'ab'}'`)}; location.href = 'about:blank';`).catch(() => {}); await sleep(700);
    const name = await b.run(`return JSON.parse(localStorage.getItem('${LLM}')).presets[0].name`); if (name !== (back ? 'before that' : 'ab')) quick.push([n, gap, name]); await a.load();
  }
  ok('the last of two edits right behind one another is not lost on closing', !quick.length, quick);

  /* ---------- back again, after another has taken in what was left, and taken it back ---------- */
  await a.run(inPreset(slots(true))); await sleep(200); await Promise.all([a.load(), b.load()]); await hold(); await a.run(inPreset(slots(false))); await leave(a); await free();
  const taken = await b.run(`return JSON.parse(localStorage.getItem('${LLM}')).presets[0].customPrompts[0].enabled`); await b.load(); await b.run(inPreset(slots(true))); await sleep(250);
  await a.run(`window.addEventListener('pageshow', () => {}); history.back()`).catch(() => {}); await sleep(1500); const again = await b.run(`return JSON.parse(localStorage.getItem('${LLM}')).presets[0].customPrompts[0].enabled`);
  const kind = await a.run(`return [location.href, !!window.__store, window.__store ? ${setting}.presets[0].customPrompts[0].enabled : null]`).catch((e) => String(e)); console.log('   back:', JSON.stringify(kind));
  ok('a tab one comes back to does not store its old edit again', taken === false && again === true && (!Array.isArray(kind) || kind[2] !== false), [taken, again, kind]);

  /* ---------- everything is deleted while another tab has something waiting, or half typed ---------- */
  await reset(); await b.run(`${S}.updatePersonaState({ activePersonaId: 'p', personas: [{ id: 'p', name: 'P', description: '', note: '' }] })`); await sleep(200); await Promise.all([a.load(), b.load()]);
  await hold(); await b.run(`${S}.updatePersonaState({ activePersonaId: 'p2', personas: [...${S}.personaState.personas, { id: 'p2', name: 'ADDED-BEFORE', description: '', note: '' }] })`); await a.run(`void ${S}.deleteAll()`); await sleep(900); await leave(a); await free();
  ok('an addition from before everything was deleted is not stored behind it', !(await b.run(`return Object.values(localStorage).some((v) => v.includes('ADDED-BEFORE'))`)) && !(await b.run(`return JSON.stringify(${S}.personaState).includes('ADDED-BEFORE')`)), await b.run(`return localStorage.getItem('${PEOPLE}')`)); await a.load();

  await a.run(`${S}.updateGlobalLorebook([${entry('one')}, ${entry('PRIVATE')}])`); await sleep(200); await Promise.all([a.load(), b.load()]); await a.run(`void 0`);
  const lore = `${S}.openLlmSettings(); await new Promise((r) => setTimeout(r, 400)); await window.__press('#llm-tab-lorebook'); await new Promise((r) => setTimeout(r, 150)); await window.__press('[data-lore-scope="global"]'); await new Promise((r) => setTimeout(r, 150));`;
  await b.run(`${lore} window.__typing = setInterval(() => { const f = [...document.querySelectorAll('[data-lore-entry] input')].find((x) => x.value.startsWith('PRIVATE')); if (f) window.__type(f, f.value + 'x'); }, 40);`); await sleep(200); await a.run(`await ${S}.deleteAll()`); await sleep(900);
  const typed = await b.run(`clearInterval(window.__typing); return [localStorage.getItem('${LORE}'), ${S}.globalLorebook.length, !!document.querySelector('[data-lore-entry]')]`); ok('nor what is being typed in another tab, whose window closes', !String(typed[0]).includes('PRIVATE') && typed[1] === 0 && !typed[2], typed);
  await b.run(`${S}.updateGlobalLorebook([${entry('fresh')}])`); await sleep(300); ok('what is made after that is stored as usual', (await b.run(`return JSON.parse(localStorage.getItem('${LORE}')).map((e) => e.id).join()`)) === 'fresh');

  /* ---------- a file chosen before everything was deleted ---------- */
  await reset(); await a.run(`${lore} const input = document.querySelector('[data-lore-import]').parentElement.querySelector('input[type=file]') ?? document.querySelector('input[type=file][accept*=json]');
    const file = new File([JSON.stringify([${entry('IMPORTED')}])], 'l.json', { type: 'application/json' }), text = file.text.bind(file); file.text = () => new Promise((r) => { window.__read = () => r(text()); });
    Object.defineProperty(input, 'files', { configurable: true, get: () => [file] }); input.dispatchEvent(new Event('change', { bubbles: true })); await new Promise((r) => setTimeout(r, 100)); if (!window.__read) throw Error('not read');`);
  await b.run(`await ${S}.deleteAll()`); await sleep(200); await a.run(`window.__read()`); await sleep(600); ok('nor is a file taken in that was chosen before', !(await b.run(`return Object.values(localStorage).some((v) => v.includes('IMPORTED'))`)));

  /* ---------- the tab is closed right behind the button ---------- */
  // Too early, and nothing is deleted; else everything is. Never the settings alone, or the works.
  const apart = [], ends = new Set();
  for (const wait of [0, 0, 2, 5, 8, 12, 30, 120]) { await reset(); await a.run(inPreset(`systemPrompt: 'PRIVATE'`)); await sleep(250); await a.run(`void ${S}.deleteAll(); await new Promise((r) => setTimeout(r, ${wait})); location.href = 'about:blank';`).catch(() => {}); await sleep(600); const [works, settings, told] = await b.run(`const { db } = await import('/src/db/database.ts'); return [await db.cartridges.count() > 0, Object.values(localStorage).some((v) => v.includes('PRIVATE')), !!localStorage.getItem('byobu:setting-wipe-generation:v1')]`); ends.add(works); if (works !== settings || works === told) apart.push([wait, works, settings, told]); await a.load(); }
  ok('closed right behind the button, the works and the settings are both gone or both there', !apart.length && ends.has(false), apart);

  /* ---------- one that could not be taken in, storage being full ---------- */
  await reset(); await a.run(`${S}.updateGlobalLorebook([${entry('one')}])`); await sleep(250); await Promise.all([a.load(), b.load()]);
  for (const x of [b, c]) await x.run(`window.__set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === '${LORE}') throw new DOMException('full', 'QuotaExceededError'); return window.__set.call(this, k, v); };`);
  await hold(); await a.run(`${S}.updateGlobalLorebook(${S}.globalLorebook.map((e) => ({ ...e, enabled: false })))`); await leave(a); await free(); const full = await notes();
  for (const x of [b, c]) await x.run(`Storage.prototype.setItem = window.__set;`); for (const on of [false, true]) { await b.run(`${S}.updateGlobalLorebook(${S}.globalLorebook.map((e) => ({ ...e, enabled: ${on} })))`); await sleep(300); }
  await b.run(`window.dispatchEvent(new Event('visibilitychange'))`); await sleep(400); const after = await b.run(`return JSON.parse(localStorage.getItem('${LORE}'))[0].enabled`); ok('what could not be taken in does not come up behind a newer choice', full === 1 && after === true && (await notes()) === 0, [full, after]); await a.load();

  /* ---------- a tab of 6.7.1 is still open, and stores without waiting for anyone ---------- */
  const old = [];
  for (let n = 0; n < 6; n += 1) {
    await a.run(inPreset(`name: 'N', ${slots(false)}`)); await sleep(250); await Promise.all([a.load(), b.load()]); await a.run(inPreset(slots(true)));
    // Right behind it, the old one switches the prompt off again.
    await b.run(`const key = '${LLM}'; for (let i = 0; i < 500; i += 1) { const v = JSON.parse(localStorage.getItem(key)); if (v.presets[0].customPrompts[0].enabled) { v.presets[0].customPrompts[0].enabled = false; await new Promise((r) => setTimeout(r, ${[2, 8, 15][n % 3]})); localStorage.setItem(key, JSON.stringify(v)); break; } await new Promise((r) => setTimeout(r, 1)); }`); await sleep(400);
    const on = await b.run(`return JSON.parse(localStorage.getItem('${LLM}')).presets[0].customPrompts[0].enabled`); if (on) old.push(n);
  }
  ok('what a tab of an older version switches off stays off', !old.length, old);

  /* ---------- asked for in a panel that is closed, or twice, while the settings wait ---------- */
  const drama = `const { DramaApi } = await import('/src/components/LeftPane/DramaApi.tsx'), dep = async (name) => { const m = await import(performance.getEntriesByType('resource').find((e) => e.name.includes('/deps/' + name + '.js')).name); return m.default ?? m; }, React = await dep('react'), { createRoot } = await dep('react-dom_client');
    window.__sent = []; window.__fetch ??= window.fetch; window.fetch = (...x) => { const url = String(x[0]?.url ?? x[0]); if (!url.includes(':9/')) return window.__fetch(...x); window.__sent.push(url); return new Promise(() => {}); };
    const box = document.createElement('div'); document.body.append(box); const root = createRoot(box); root.render(React.createElement(DramaApi, { prompt: 'p', onReply() {} })); window.__drama = { box, root }; for (let i = 0; i < 60 && !box.querySelector('[data-drama-api-send]'); i += 1) await new Promise((r) => setTimeout(r, 50));
    box.querySelector('[data-drama-api-send]').click(); for (let i = 0; i < 60 && !box.querySelector('[data-drama-api-confirm]'); i += 1) await new Promise((r) => setTimeout(r, 50)); await new Promise((r) => setTimeout(r, 100));`;
  await reset(); await a.run(inPreset(`baseUrl: 'http://localhost:9/v1', model: 'local'`)); await sleep(300); await a.run(drama); const askButton = await a.run(`return [...window.__drama.box.querySelectorAll('button')].map((x) => [x.textContent, Object.keys(x.dataset).join()])`);
  const press = `window.__drama.box.querySelector('[data-drama-api-confirm] button').click()`;
  await hold(); await a.run(`${S}.updateTypography({ ...${S}.typography, fontSize: 17 }); ${press}; await new Promise((r) => setTimeout(r, 80)); window.__drama.root.unmount();`); const early = await a.run(`return window.__sent.length`); await free(); const closed = await a.run(`return window.__sent.length`);
  await a.run(drama); await hold(); await a.run(`${S}.updateTypography({ ...${S}.typography, fontSize: 18 }); ${press}; await new Promise((r) => setTimeout(r, 60)); ${press};`); await free(); const twice = await a.run(`return window.__sent.length`);
  ok('a panel that was closed sends nothing, and one pressed twice sends once', early === 0 && closed === 0 && twice === 1, [early, closed, twice, askButton]);
  const errors = tabs.flatMap((t) => t.errors); ok('no exceptions', !errors.length, errors);
  for (const t of tabs) t.close();
} catch (e) { failed.push('ABORT'); console.error('RUNNER ERROR:', e?.stack ?? e); }
if (failed.length) code = 1;
console.log(`\n${code ? 'FAIL' : 'PASS'} — ${passed} passed, ${failed.length} failed`);
chrome.kill(); await vite.close().catch(() => {}); await sleep(200);
try { rmSync(profile, { recursive: true, force: true }); } catch { /* still in use */ }
process.exit(code);
