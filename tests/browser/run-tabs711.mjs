// Real tabs of Chrome: a memory that is moved or changed in both of them is not lost.
// Usage: node tests/browser/run-tabs711.mjs [reportDir]   (localhost:5554, a fresh profile, no request leaves this machine)
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const PORT = 5554, APP = `http://localhost:${PORT}/`, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const scratch = process.env.TMPDIR && existsSync(process.env.TMPDIR) ? process.env.TMPDIR : os.tmpdir();
const chromePath = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].filter(Boolean).find(existsSync);
if (!chromePath) throw Error('Chrome/Edge not found');
const { createServer } = await import('vite');
const vite = await createServer({ root, logLevel: 'error', server: { host: 'localhost', port: PORT, strictPort: true } });
await vite.listen();
const profile = mkdtempSync(path.join(scratch, 'byobu-tabs711-'));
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
  const json = JSON.stringify;
  const S = `window.__store.getState()`, E = `await import('/src/core/episodes.ts')`;
  const where = (tab) => tab.run(`const { db } = await import('/src/db/database.ts'), { workEpisodes } = ${E}; return { own: (await db.sessions.toArray()).filter((s) => s.kind === 'memory').map((s) => s.episode.title), work: workEpisodes((await db.cartridges.get('t')).card).map((e) => e.title), group: [...(await db.sessions.toArray()).filter((s) => s.kind === 'memory').map((s) => s.episode), ...workEpisodes((await db.cartridges.get('t')).card)][0]?.group ?? '' }`);
  const board = (tab) => tab.run(`const n = await import('/src/store/episodes.ts'); n.openBoard(); for (let i = 0; i < 50 && !document.querySelector('[data-memory]'); i += 1) await new Promise((r) => setTimeout(r, 50)); return document.querySelectorAll('[data-memory]').length`);
  const press = (tab, what) => tab.run(`document.querySelector('[data-memory-${what}]').click(); await new Promise((r) => setTimeout(r, 700)); return { notice: ${S}.notice, cards: [...document.querySelectorAll('[data-memory]')].map((c) => c.dataset.memoryPlace) }`);
  const fresh = async () => { await a.run(`for (const s of ${S}.memories) await ${S}.saveEpisode('own', s.episode.id, () => null); for (const e of (${E}).workEpisodes(${S}.activeCartridge.card)) await ${S}.saveEpisode('work', e.id, () => null); await ${S}.saveEpisode('own', 'm', () => ({ id: 'm', kind: 'memory', title: '思い出', createdAt: 1, who: { a: 'アリス' }, script: { initialCast: ['a'], lines: [{ lineId: 'x', speaker: 'a', text: 'はい' }] } }))`); await a.load(); await b.load(); };

  await fresh(); ok('both tabs show it', await board(a) === 1 && await board(b) === 1);
  await press(b, 'give'); const first = await where(a); ok('one tab gives it to the work', json(first.work) === '["思い出"]' && !first.own.length, first);
  // Its question may have been open all the time: the answer comes with what was shown then.
  const late = (tab) => tab.run(`let notice = ''; try { await ${S}.saveEpisode('work', 'm', (e) => e, { from: 'own' }); } catch (e) { notice = e.message; } await new Promise((r) => setTimeout(r, 700)); return { notice, cards: [...document.querySelectorAll('[data-memory]')].map((c) => c.dataset.memoryPlace) }`);
  const places = (tab) => tab.run(`for (let i = 0; i < 40 && document.querySelector('[data-memory]')?.dataset.memoryPlace !== 'work'; i += 1) await new Promise((r) => setTimeout(r, 100)); return [...document.querySelectorAll('[data-memory]')].map((c) => c.dataset.memoryPlace)`);
  ok('the other tab shows it among those of the work', json(await places(a)) === '["work"]');
  const again = await late(a), then = await where(a);
  ok('the other, which still shows it as its own, does not lose it', json(then.work) === '["思い出"]' && !then.own.length, then);
  ok('it is told, and shows where it is now', /移されています/.test(again.notice ?? '') && json(again.cards) === '["work"]', again);
  await a.load(); ok('also when the tab is opened anew', (await where(a)).work.length === 1);

  await fresh(); await board(a); await board(b); await press(b, 'delete'); const gone = await late(a), none = await where(a);
  ok('one that was deleted does not come back, and that is said', !none.own.length && !none.work.length && /削除されています/.test(gone.notice ?? '') && !gone.cards.length, [none, gone]);

  await fresh(); await board(a); await board(b);
  const edit = (tab) => tab.run(`document.querySelector('[data-memory-edit]').click(); for (let i = 0; i < 40 && !document.querySelector('[data-keep-form]'); i += 1) await new Promise((r) => setTimeout(r, 50));`);
  const write = (tab, field, value) => tab.run(`window.__type(document.querySelector('[data-keep-${field}]'), ${JSON.stringify(value)}); await new Promise((r) => setTimeout(r, 60)); document.querySelector('[data-keep-save]').click(); await new Promise((r) => setTimeout(r, 700)); return !document.querySelector('[data-keep-form]')`);
  await edit(a); await edit(b); ok('both save', await write(b, 'group', '喫茶店') && await write(a, 'title', '雨の日'));
  const both = await where(b); ok('a title from one tab and a group from the other are both there', both.own[0] === '雨の日' && both.group === '喫茶店', both);

  /* ---------- what has been written in the other tab is seen in this one ---------- */
  const shown = (tab, title) => tab.run(`for (let i = 0; i < 40 && !document.querySelector('[data-memory-board]')?.textContent.includes(${JSON.stringify(title)}); i += 1) await new Promise((r) => setTimeout(r, 100)); return document.querySelector('[data-memory-board]')?.textContent.includes(${JSON.stringify(title)}) ?? false`);
  await fresh(); await board(a); await board(b); await edit(b); await write(b, 'title', '港の朝');
  ok('a new title is seen in the other tab', await shown(a, '港の朝'));
  await press(b, 'give'); await places(a); await edit(b); await write(b, 'title', '港の夜');
  ok('also one of the work', await shown(a, '港の夜'));
  const playing = await a.run(`const s = window.__store; s.setState({ castTurn: { index: 0, playing: true } }); const was = s.getState().activeCartridge; window.__was = was; return true`);
  await edit(b); await write(b, 'title', '港の昼'); await sleep(1200);
  ok('while something is played it waits', playing && await a.run(`const s = window.__store; const same = s.getState().activeCartridge === window.__was; s.setState({ castTurn: null }); return same`));
  ok('and follows when it is over', await shown(a, '港の昼'));

  /* ---------- a question that stays open while the other tab writes ---------- */
  // The page stands still in a question, as it does in a real one.
  const asked = (tab, what, ms) => tab.run(`window.confirm = (text) => { window.__asked = text; const end = Date.now() + ${ms}; while (Date.now() < end); return true; }; document.querySelector('[data-memory-${what}]').click(); await new Promise((r) => setTimeout(r, 900)); window.confirm = () => true; return { notice: ${S}.notice, asked: window.__asked, board: document.querySelector('[data-memory-board]')?.textContent }`);
  for (const [what, name] of [['give', 'given to the work'], ['delete', 'deleted']]) {
    await fresh(); await board(a); await board(b); await edit(b);
    const answer = asked(a, what, 3000); await sleep(700); const written = await write(b, 'group', '個人用の追記'), told = await answer, now = await where(b);
    ok(`what was written meanwhile is not ${name} unseen`, written && told.asked?.includes('思い出') && json(now.own) === '["思い出"]' && !now.work.length && now.group === '個人用の追記', [written, told, now]);
    ok('that is said, and it is shown as it is now', /確認している間に/.test(told.notice ?? '') && told.board?.includes('個人用の追記'), told);
    await press(a, what); const after = await where(a);
    ok(`asked once more, it is ${name}`, !after.own.length && after.work.length === (what === 'give' ? 1 : 0), after);
  }

  await fresh(); await board(a); await board(b); await edit(a); await press(b, 'give');
  await sleep(900); const late1 = await write(a, 'title', '遅れて保存'), kept1 = await where(a);
  ok('a form stays open while its memory is moved, and is saved where it is now', late1 && json(kept1.work) === '["遅れて保存"]' && !kept1.own.length, [late1, kept1]);
  // What has only been typed is still the reader's own: it goes into the work only when that has been said and agreed to.
  await fresh(); await board(a); await board(b); await edit(a); await a.run(`window.__type(document.querySelector('[data-keep-group]'), 'ひとり用の下書き')`);
  await press(b, 'give'); await sleep(950);
  const say = (yes) => a.run(`window.__asked = ''; window.confirm = (text) => { window.__asked = text; return ${yes}; }; document.querySelector('[data-keep-save]').click(); await new Promise((r) => setTimeout(r, 700)); window.confirm = () => true; return { asked: window.__asked, told: !!document.querySelector('[data-keep-moved]'), group: document.querySelector('[data-keep-group]')?.value }`);
  const no1 = await say(false), kept3 = await where(a);
  ok('a draft does not go into the work unasked', /作品に保存/.test(no1.asked) && no1.told && no1.group === 'ひとり用の下書き' && kept3.work.length === 1 && !kept3.group, [no1, kept3]);
  const yes1 = await say(true), kept4 = await where(a);
  ok('and does when the reader agrees', yes1.group === undefined && kept4.group === 'ひとり用の下書き', [yes1, kept4]);
  await edit(a); await write(a, 'title', '作品の題名'); await edit(a); const plain = await say(false);
  ok('one that was in the work from the beginning is not asked about', plain.asked === '' && !plain.told, plain);
  await fresh(); await board(a); await board(b); await edit(a); await press(b, 'delete'); await sleep(950);
  const lost = await a.run(`return { form: !!document.querySelector('[data-keep-form]'), notice: ${S}.notice }`);
  ok('a form that closes because its memory was deleted says so', !lost.form && /削除されています/.test(lost.notice ?? ''), lost);

  await fresh(); await board(a); await board(b); await press(b, 'give'); await places(a); await edit(a); await write(a, 'title', '遅れて保存');
  // Before this tab knows of it, nothing is written, and it is told the truth.
  const early = await a.run(`let notice = ''; try { await ${S}.saveEpisode('own', 'm', (e) => ({ ...e, title: 'x' }), { edit: true }); } catch (e) { notice = e.message; } return notice`), kept2 = await where(a);
  ok('one that has been moved is not said to be deleted', /すでに移されています/.test(early) && json(kept2.work) === '["遅れて保存"]' && !kept2.own.length, [early, kept2]);

  for (const tab of tabs) ok('no exception', !tab.errors.length, tab.errors);
} catch (e) { failed.push('ABORT'); console.error('RUNNER ERROR:', e?.stack ?? e); }
if (failed.length) code = 1;
console.log(`\n${code ? 'FAIL' : 'PASS'} — ${passed} passed, ${failed.length} failed`);
chrome.kill(); await vite.close().catch(() => {}); await sleep(200);
try { rmSync(profile, { recursive: true, force: true }); } catch { /* still in use */ }
process.exit(code);
