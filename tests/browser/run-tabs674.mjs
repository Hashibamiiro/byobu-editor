// Two real tabs of Chrome that edit the settings at the same moment, through the real windows.
// Usage: node tests/browser/run-tabs674.mjs [reportDir]   (localhost:5534, a fresh profile, no request leaves this machine)
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const PORT = 5534, APP = `http://localhost:${PORT}/`, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const scratch = process.env.TMPDIR && existsSync(process.env.TMPDIR) ? process.env.TMPDIR : os.tmpdir();
const chromePath = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].filter(Boolean).find(existsSync);
if (!chromePath) throw Error('Chrome/Edge not found');
const { createServer } = await import('vite');
const vite = await createServer({ root, logLevel: 'error', server: { host: 'localhost', port: PORT, strictPort: true } });
await vite.listen();
const profile = mkdtempSync(path.join(scratch, 'byobu-tabs674-'));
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

  /* ---------- a name in one, a prompt switched off in the other ---------- */
  await a.run(`window.__store.getState().openLlmSettings()`); await sleep(400);
  const lost = [];
  for (let n = 0; n < 24; n += 1) {
    await a.run(inPreset(`name: 'before', ${slots(true)}`)); await sleep(150); await b.load();
    const name = `window.__type(${field}, 'after ${n}')`, off = inPreset(slots(false));
    // Whoever is first, and by a little.
    await (n % 3 === 0 ? both(name, off) : n % 3 === 1 ? both(`setTimeout(() => { ${name} }, ${n % 7})`, off) : both(name, `setTimeout(() => { ${off} }, ${n % 7})`));
    const p = (await stored(LLM)).presets[0]; if (p.name !== `after ${n}` || p.customPrompts[0].enabled) lost.push([n, p.name, p.customPrompts[0].enabled]);
    if (n === 0) { await a.load(); ok('a tab opened later has both', await a.run(`const p = ${setting}.presets[0]; return p.name === 'after 0' && p.customPrompts[0].enabled === false`)); await a.run(`window.__store.getState().openLlmSettings()`); await sleep(400); }
  }
  ok('a new name and a prompt switched off at the same moment are both kept, 24 times', !lost.length, lost);

  /* ---------- both keep on typing ---------- */
  await b.run(`window.__store.getState().updatePersonaState({ activePersonaId: 'p', personas: [{ id: 'p', name: 'P', description: '', note: '' }] })`); await sleep(200); await Promise.all(tabs.map((t) => t.load()));
  const keep = (key, n) => `const me = () => window.__store.getState().personaState; for (let i = 1; i <= ${n}; i += 1) { window.__store.getState().updatePersonaState({ ...me(), personas: me().personas.map((p) => ({ ...p, ${key}: 'x'.repeat(i) })) }); await new Promise((r) => setTimeout(r, 7)); }`;
  await Promise.all([a.run(keep('description', 120)), b.run(keep('note', 120))]); await sleep(600);
  const person = (await stored(PEOPLE)).personas[0]; ok('nor is anything lost while both go on typing', person.description.length === 120 && person.note.length === 120, [person.description.length, person.note.length]);

  /* ---------- the page is left at once ---------- */
  await a.run(inPreset(`name: 'left'`)); await a.load(); ok('what was edited right before leaving is stored', await a.run(`return ${setting}.presets[0].name === 'left'`));

  /* ---------- a list, and what was typed in it meanwhile ---------- */
  const lore = (id, more = '') => `{ id: '${id}', name: '${id}', keys: ['${id}'], secondaryKeys: [], content: '${id}', enabled: true, constant: false, caseSensitive: false, position: 'before_history', depth: 2, order: 0${more} }`;
  await a.run(`window.__store.getState().updateGlobalLorebook([${lore('one')}, ${lore('two')}])`); await sleep(200); await Promise.all(tabs.map((t) => t.load()));
  await a.run(`window.__store.getState().openLlmSettings(); await new Promise((r) => setTimeout(r, 400)); document.querySelector('#llm-tab-lorebook').click(); await new Promise((r) => setTimeout(r, 150)); document.querySelector('[data-lore-scope="global"]').click(); await new Promise((r) => setTimeout(r, 150));`);
  await b.run(`window.__store.getState().updateGlobalLorebook(window.__store.getState().globalLorebook.map((e) => (e.id === 'one' ? { ...e, enabled: false } : e)))`); await sleep(200);
  await a.run(`const f = () => [...document.querySelectorAll('[data-lore-entry] input')].find((x) => x.value.startsWith('two')); for (let i = 1; i <= 60; i += 1) { window.__type(f(), 'two' + 'x'.repeat(i)); await new Promise((r) => setTimeout(r, i % 10 ? 12 : 330)); }`); await sleep(700);
  const book = await a.run(`return [window.__store.getState().globalLorebook.map((e) => [e.name.length, e.enabled]), [...document.querySelectorAll('[data-lore-entry] input')].find((x) => x.value.startsWith('two')).value.length]`); ok('typing goes on in a list that takes in a change, and nothing comes back', JSON.stringify(book) === '[[[3,false],[63,true]],63]', book);

  /* ---------- a key belongs to its address ---------- */
  await a.run(inPreset(`baseUrl: 'https://old.invalid/v1'`)); await sleep(200); await Promise.all(tabs.map((t) => t.load())); await a.run(`window.__store.getState().openLlmSettings()`); await sleep(400);
  const secret = `[...document.querySelectorAll('.llm-settings-body input')].find((x) => x.type === 'password')`; await a.run(`window.__type(${secret}, 'sk-OLD')`); await b.run(inPreset(`baseUrl: 'https://new.invalid/v1'`)); await sleep(200); await a.run(`window.__type(${field}, 'renamed')`); await sleep(300);
  const now = await a.run(`return [${setting}.presets[0].baseUrl, ${secret}.value]`); ok('an old key is not left in the field of another address', now[0] === 'https://new.invalid/v1' && now[1] === '', now);

  /* ---------- pictures: a fixed prompt taken out in one, the other edited in the other ---------- */
  const pictures = `window.__store.getState().closeLlmSettings(); window.__store.getState().setImageGenOpen(true); for (let i = 0; i < 60 && !document.querySelector('[data-imggen-toggle-affix]'); i += 1) await new Promise((r) => setTimeout(r, 50)); document.querySelector('[data-imggen-toggle-affix]').click(); await new Promise((r) => setTimeout(r, 150));`, before = `document.querySelector('[data-imggen-prefix]')`, behind = `document.querySelector('[data-imggen-suffix]')`;
  await a.run(`${pictures} window.__type(${before}, 'TAKEN_OUT')`); await sleep(250); await b.run(pictures); const back = [];
  for (let n = 0; n < 6; n += 1) {
    await (n % 2 ? both(`window.__type(${before}, '')`, `window.__type(${behind}, 'behind ${n}')`) : (async () => { await a.run(`window.__type(${before}, '')`); await sleep(150); await b.run(`window.__type(${behind}, 'behind ${n}')`); await sleep(300); })());
    const got = await b.run(`const { loadImageGenConfig } = await import('/src/core/imageGenConfig.ts'); const c = loadImageGenConfig(), p = c.presets.find((x) => x.id === c.activePresetId); return [p.promptPrefix ?? '', p.promptSuffix ?? '', ${before}.value]`); // Of two at the same moment the first to store shows the change with its next edit.
    if (JSON.stringify(got.slice(0, n % 2 ? 2 : 3)) !== JSON.stringify(['', `behind ${n}`, ''].slice(0, n % 2 ? 2 : 3))) back.push([n, ...got]);
    await a.run(`window.__type(${before}, 'TAKEN_OUT')`); await sleep(250); await b.run(`window.__type(${behind}, 'x')`); await sleep(250);
  }
  ok('pictures: a fixed prompt taken out in one tab stays out', !back.length, back);

  /* ---------- someone holds everybody up for longer than one waits ---------- */
  const c = await open(base); tabs.push(c);
  const hold = () => c.run(`await new Promise((r) => { void navigator.locks.request('byobu-settings', () => new Promise((free) => { window.__free = free; r(); })); })`), free = async () => { await c.run('window.__free()'); await sleep(600); };
  const slow = [];
  for (let n = 0; n < 3; n += 1) {
    await a.load(); await a.run(`${inPreset(`name: 'before', ${slots(true)}`)}`); await sleep(200); await b.load(); await hold();
    await both(inPreset(`name: 'slow ${n}'`), inPreset(slots(false))); await sleep(3400); const early = (await stored(LLM)).presets[0]; await free(); const p = (await stored(LLM)).presets[0];
    if (early.name !== 'before' || !early.customPrompts[0].enabled || p.name !== `slow ${n}` || p.customPrompts[0].enabled) slow.push([n, early.name, early.customPrompts[0].enabled, p.name, p.customPrompts[0].enabled]);
  }
  ok('held up for over three seconds, both are still kept, and nothing is written out of turn', !slow.length, slow);

  /* ---------- a tab is left while its edit waits ---------- */
  await a.load(); await a.run(inPreset(slots(true))); await sleep(200); await Promise.all([a.load(), b.load()]); await hold(); await a.run(inPreset(slots(false))); await a.run(`location.href = 'about:blank'`).catch(() => {}); await sleep(400);
  const waits = await b.run(`return Object.keys(localStorage).filter((k) => k.startsWith('byobu:setting-left:')).length`); await b.run(inPreset(`name: 'meanwhile'`)); await free(); await sleep(400);
  const kept = await b.run(`return [JSON.parse(localStorage.getItem('${LLM}')).presets[0].name, JSON.parse(localStorage.getItem('${LLM}')).presets[0].customPrompts[0].enabled, Object.keys(localStorage).filter((k) => k.startsWith('byobu:setting-left:')).length]`);
  ok('what was switched off right before a tab was closed stays off', waits === 1 && JSON.stringify(kept) === '["meanwhile",false,0]', [waits, kept]); await a.load();
  ok('and a tab opened then shows it', await a.run(`return ${setting}.presets[0].customPrompts[0].enabled === false`));

  /* ---------- one edits and is closed at once, while the other edits ---------- */
  const gone2 = [];
  for (let n = 0; n < 12; n += 1) {
    await a.load(); await a.run(inPreset(`name: 'before', systemPrompt: 'before'`)); await sleep(200); await Promise.all([a.load(), b.load()]);
    await both(`${inPreset(`systemPrompt: 'leaving ${n}'`)}; setTimeout(() => { location.href = 'about:blank'; }, ${[0, 5, 20, 50][n % 4]})`, inPreset(`name: 'staying ${n}'`)); await sleep(700);
    const p = await b.run(`return JSON.parse(localStorage.getItem('${LLM}')).presets[0]`); if (p.name !== `staying ${n}` || p.systemPrompt !== `leaving ${n}`) gone2.push([n, p.name, p.systemPrompt]);
  }
  ok('one tab edits and is closed while the other edits: both are kept, 12 times', !gone2.length, gone2); await a.load();

  /* ---------- a list typed in, and the tab closed within a moment ---------- */
  await a.run(`window.__store.getState().updateGlobalLorebook([${lore('one')}, ${lore('two')}])`); await sleep(200);
  await a.run(`window.__store.getState().openLlmSettings(); await new Promise((r) => setTimeout(r, 400)); document.querySelector('#llm-tab-lorebook').click(); await new Promise((r) => setTimeout(r, 150)); document.querySelector('[data-lore-scope="global"]').click(); await new Promise((r) => setTimeout(r, 150)); document.querySelector('[data-lore-entry] input[type=checkbox]').click();`);
  await a.load(); await sleep(300); ok('an entry switched off right before closing stays off', await a.run(`return window.__store.getState().globalLorebook[0].enabled === false`), await a.run(`return window.__store.getState().globalLorebook.map((e) => e.enabled)`));

  /* ---------- everything is deleted: with a list still being typed in, and the tab closed at once ---------- */
  await a.run(`window.__store.getState().openLlmSettings(); await new Promise((r) => setTimeout(r, 400)); document.querySelector('#llm-tab-lorebook').click(); await new Promise((r) => setTimeout(r, 150)); document.querySelector('[data-lore-scope="global"]').click(); await new Promise((r) => setTimeout(r, 150)); document.querySelector('[data-lore-entry] input[type=checkbox]').click(); await window.__store.getState().deleteAll(); await new Promise((r) => setTimeout(r, 700));`);
  ok('a list being typed in does not come back after deleting everything', await a.run(`return !Object.keys(localStorage).some((k) => (localStorage.getItem(k) ?? '').includes('"two"')) && !window.__store.getState().globalLorebook.length`));
  await a.load(); await a.run(`${inPreset(`systemPrompt: 'PRIVATE'`)}; window.__store.getState().updatePersonaState({ activePersonaId: 'p', personas: [{ id: 'p', name: 'PRIVATE', description: '', note: '' }] }); localStorage.setItem('byobu:scene-own-slots', '{"ollama-cloud-default":"1"}')`); await sleep(400);
  await hold(); await a.run(`void window.__store.getState().deleteAll()`); await sleep(1000); await a.load(); const gone = await a.run(`return Object.keys(localStorage).filter((k) => (localStorage.getItem(k) ?? '').includes('PRIVATE') || k === 'byobu:scene-own-slots')`); await free(); await sleep(300);
  ok('nor anything else, if the tab is closed before its turn', !gone.length && !(await a.run(`return Object.values(localStorage).some((v) => v.includes('PRIVATE'))`)), gone); await b.load();

  /* ---------- everything is deleted, while the other edits ---------- */
  await a.run(inPreset(`systemPrompt: 'PRIVATE'`)); await sleep(200); await Promise.all(tabs.map((t) => t.load()));
  await both(`void window.__store.getState().deleteAll()`, inPreset(`name: 'still here'`)); await sleep(1500); await b.run(inPreset(`temperature: 0.5`)); await sleep(300);
  ok('what was deleted is not brought back', !(await a.run(`return localStorage.getItem('${LLM}') ?? ''`)).includes('PRIVATE'), await stored(LLM));
  const errors = tabs.flatMap((t) => t.errors); ok('no exceptions', !errors.length, errors);
  for (const t of tabs) t.close();
} catch (e) { failed.push('ABORT'); console.error('RUNNER ERROR:', e?.stack ?? e); }
if (failed.length) code = 1;
console.log(`\n${code ? 'FAIL' : 'PASS'} — ${passed} passed, ${failed.length} failed`);
chrome.kill(); await vite.close().catch(() => {}); await sleep(200);
try { rmSync(profile, { recursive: true, force: true }); } catch { /* still in use */ }
process.exit(code);
