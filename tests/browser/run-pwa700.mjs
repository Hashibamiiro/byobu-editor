// The app kept in the browser: started without a network, brought up to date only when the reader says so, never put together from two versions, and taken away again from the server's side.
// Usage: node tests/browser/run-pwa700.mjs   (localhost:5551, a fresh profile; builds four versions into a scratch folder, nothing leaves this machine)
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { build } from 'vite';
import { strToU8, zipSync } from 'fflate';

const PORT = 5551, APP = `http://localhost:${PORT}/editor/`, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const scratch = mkdtempSync(path.join(process.env.TMPDIR && existsSync(process.env.TMPDIR) ? process.env.TMPDIR : os.tmpdir(), 'byobu-pwa700-'));
const chromePath = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].filter(Boolean).find(existsSync);
if (!chromePath) throw Error('Chrome/Edge not found');
const failed = []; let passed = 0;
const ok = (name, yes, more) => { if (yes) { passed += 1; console.log('ok ' + name); } else { failed.push(name); console.log(`FAIL ${name}${more === undefined ? '' : ` — ${JSON.stringify(more)?.slice(0, 700)}`}`); } };

const dist = {}, main = {};
for (const [name, version, how] of [['one', '7.0.0', 'on'], ['two', '7.0.1', 'on'], ['three', '7.0.2', 'on'], ['off', '7.0.3', 'off']]) {
  process.env.BYOBU_VERSION = version; process.env.BYOBU_PWA = how;
  await build({ root, logLevel: 'error', build: { outDir: path.join(scratch, name), emptyOutDir: true } });
  dist[name] = path.join(scratch, name); main[name] = /assets\/index-[\w-]+\.js/.exec(readFileSync(path.join(dist[name], 'index.html'), 'utf8'))[0];
}
delete process.env.BYOBU_VERSION; delete process.env.BYOBU_PWA;
const kept = (name) => Object.keys(JSON.parse(/FILES = (\{.*?\});/.exec(readFileSync(path.join(dist[name], 'sw.js'), 'utf8'))[1]));

/** What is out: a folder, and files that are still those of another one, as while it is being put out. */
let out = dist.one, late = {}, odd = false, asked = [], server, gone = null, stuck = null, slow = null;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const start = () => new Promise((r) => { server = createServer((req, res) => {
  const name = new URL(req.url, APP).pathname.replace(/^\/editor\//, '') || 'index.html'; asked.push(`${req.method} ${name}`);
  if (name.startsWith('comfy/')) { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ from: 'server', name, method: req.method })); return; }
  if (name === 'companion.js') { res.writeHead(200, { 'content-type': 'text/javascript' }).end('self.addEventListener("install", () => self.skipWaiting());'); return; }
  if (name === gone) { res.writeHead(404).end(); return; }
  if (name === stuck) return;
  if (name === slow) { slow = null; setTimeout(() => serveFile(name, res), 9000); return; }
  serveFile(name, res);
}); server.listen(PORT, 'localhost', r); });
const serveFile = (name, res) => {
  if (name === 'other.html') { res.writeHead(200, { 'content-type': 'text/html' }).end('<title>another page</title>'); return; }
  const file = path.join(late[name] ?? out, name); if (!existsSync(file)) { res.writeHead(404).end(); return; }
  // Kept for ten minutes, as GitHub Pages has it.
  res.writeHead(200, { 'content-type': (odd && /index-.*\.js$/.test(name) ? null : TYPES[path.extname(name)]) ?? 'application/octet-stream', 'cache-control': 'max-age=600', etag: `"${path.basename(late[name] ?? out)}"` }).end(readFileSync(file));
};
const stop = () => new Promise((r) => { server.close(r); server.closeAllConnections(); });
await start();

const profile = path.join(scratch, 'profile');
const chrome = spawn(chromePath, ['--headless=new', '--lang=ja', '--accept-lang=ja', '--disable-gpu', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--no-first-run', '--no-default-browser-check', '--disable-features=BackForwardCache', '--user-data-dir=' + profile, '--remote-debugging-port=0', '--window-size=1280,1000', 'about:blank'], { stdio: 'ignore', env: { ...process.env, LANGUAGE: 'ja' } });
let code = 0; const errors = [];
try {
  let port = ''; for (let i = 0; i < 150 && !port; i += 1) { const f = path.join(profile, 'DevToolsActivePort'); if (existsSync(f)) port = readFileSync(f, 'utf8').trim().split(/\r?\n/)[0]; if (!port) await sleep(100); }
  const open = async (url = APP) => {
    const target = await (await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent('about:blank')}`, { method: 'PUT' })).json(), ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    let id = 0; const waits = new Map();
    const send = (method, params = {}) => new Promise((resolve, reject) => { waits.set(++id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
    ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) { const one = waits.get(m.id); waits.delete(m.id); m.error ? one.reject(Error(m.error.message)) : one.resolve(m.result); } else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text); else if (m.method === 'Page.javascriptDialogOpening') void send('Page.handleJavaScriptDialog', { accept: true }); };
    const run = async (expression) => { const r = await send('Runtime.evaluate', { expression: `(async () => { ${expression} })()`, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value; };
    const wait = async (what, ms = 12000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(80)) { const v = await run(what).catch(() => null); if (v) return v; } return null; };
    const go = async (to) => { await run('window.__old = true').catch(() => {}); await send('Page.navigate', { url: to }); return wait('return !window.__old && document.readyState === "complete" && (!!document.querySelector("#root")?.childElementCount || !document.querySelector("#root"))'); };
    await send('Runtime.enable'); await send('Page.enable'); await send('DOM.enable'); await go(url);
    const tab = { send, run, wait, go, again: () => go(APP), fresh: async () => { await send('Network.clearBrowserCache'); return go(APP); }, close: async () => { ws.close(); await fetch(`http://127.0.0.1:${port}/json/close/${target.id}`); await sleep(300); },
      main: () => run('return document.querySelector("script[src*=\'assets/index-\']")?.getAttribute("src")?.replace("./", "") ?? null'),
      click: (words) => run(`const e = [...document.querySelectorAll('button')].filter((x) => x.getClientRects().length).find((x) => new RegExp(${JSON.stringify(words)}).test((x.getAttribute('aria-label') ?? '') + '|' + x.textContent.trim())); e?.click(); return !!e;`) };
    return tab;
  };
  const SETTINGS = 'return !!document.querySelector("[data-pwa-settings]")';
  const settings = async (tab) => { if (await tab.run(SETTINGS)) return; if (!(await tab.wait('return [...document.querySelectorAll("button")].some((b) => /設定/.test((b.getAttribute("aria-label") ?? "") + b.textContent))', 3000))) await tab.run('document.querySelector("[data-shelf-open], .shelf-card button, [data-work-open]")?.click()'); await tab.click('^\\|設定$|設定\\||⚙'); await tab.wait(SETTINGS, 4000); };
  const leave = (tab) => tab.run('document.querySelector("[aria-label=\'UI設定\'] [aria-label=\'閉じる\']")?.click(); await new Promise((r) => setTimeout(r, 200));');
  const ours = 'const names = await caches.keys(), own = names.filter((n) => n.startsWith("byobu-app|"));', regs = 'const list = await navigator.serviceWorker.getRegistrations();';
  const works = 'const d = await new Promise((r) => { const q = indexedDB.databases(); q.then((l) => { const o = indexedDB.open(l.find((x) => x.name).name); o.onsuccess = () => r(o.result); }); }); const n = await new Promise((r) => { const q = d.transaction("cartridges").objectStore("cartridges").count(); q.onsuccess = () => r(q.result); }); d.close(); return n;';

  // A small work, put in the way a reader does.
  let a = await open(); await sleep(2600);
  ok('on this computer nothing is kept unless it is asked for', await a.run(`${regs} ${ours} return list.length === 0 && own.length === 0;`));
  const work = path.join(scratch, 'small.charx'); writeFileSync(work, zipSync({ 'card.json': strToU8(JSON.stringify({ spec: 'chara_card_v3', spec_version: '3.0', data: { name: '小さな作品', description: '', first_mes: '', assets: [], extensions: { byobu: { cast: { narrator: { name: '地の文', slot: 0 }, a: { name: 'アリス', slot: 1 } }, initialCast: ['a'], lines: [{ lineId: 'l1', speaker: 'a', text: 'はい' }] } } } })) }));
  const { root: doc } = await a.send('DOM.getDocument', { depth: -1 }), { nodeIds } = await a.send('DOM.querySelectorAll', { nodeId: doc.nodeId, selector: 'input[type=file]' });
  for (const nodeId of nodeIds) { const { attributes } = await a.send('DOM.getAttributes', { nodeId }); if ((attributes[attributes.indexOf('accept') + 1] ?? '').includes('.charx') || attributes.includes('application/octet-stream')) { await a.send('DOM.setFileInputFiles', { nodeId, files: [work] }); break; } }
  ok('a work is opened', !!(await a.wait('return /小さな作品|アリス/.test(document.body.innerText) && [...document.querySelectorAll("button")].some((b) => /設定/.test((b.getAttribute("aria-label") ?? "") + b.textContent))')), await a.run('return document.body.innerText.slice(0, 300)'));
  await a.run('await (await caches.open("other-project")).put("/other", new Response("theirs"))');
  await settings(a); let got = await a.run('return [document.querySelector("[data-pwa-version]")?.textContent, document.querySelector("[data-pwa-on]")?.checked]'); ok('the settings tell the version, and that it is off', got[0] === '版 7.0.0' && got[1] === false, got);
  await a.run('document.querySelector("[data-pwa-on]").click()'); ok('asked for, it is kept', !!(await a.wait('return document.querySelector("[data-pwa-state]")?.dataset.pwaState === "ready"', 20000)), await a.run('return document.querySelector("[data-pwa-settings]").innerText'));
  got = await a.run(`${ours} return [own.length, (await (await caches.open(own[0])).keys()).map((r) => r.url.replace('${APP}', '')).sort()];`); ok('every file of the build, and nothing else', got[0] === 1 && JSON.stringify(got[1]) === JSON.stringify(kept('one').sort()) && got[1].some((f) => f.endsWith('.wasm')), got);
  const { errors: wrong } = await a.send('Page.getAppManifest'), { installabilityErrors } = await a.send('Page.getInstallabilityErrors'); ok('it can be installed as an app', !wrong.length && !(installabilityErrors ?? []).length, [wrong, installabilityErrors]);

  // Turned off and on again in the same window, which still has the worker of before.
  const READY = 'return document.querySelector("[data-pwa-state]")?.dataset.pwaState === "ready"', count = `${ours} return own.length ? (await (await caches.open(own[0])).keys()).length : 0;`, all = kept('one').length, flip = () => a.run('document.querySelector("[data-pwa-on]").click()');
  await a.again(); await settings(a); await a.wait(READY); await flip(); await a.wait(`${ours} return !own.length;`); await flip(); await a.wait(READY, 20000); got = await a.run(count); ok('turned off and on again without opening it anew, all of it is there when it says so', got === all, got);
  await flip(); await flip(); await flip(); await flip(); await a.wait(READY, 20000); await sleep(1500); got = [await a.run(count), await a.run(READY)]; ok('also when that is done in haste', got[0] === all && got[1], got);
  // Thrown away by the browser.
  await a.run(`${ours} for (const k of own) await caches.delete(k);`); await a.again(); await settings(a); await a.wait(READY, 20000); got = await a.run(count); ok('what the browser has thrown away is there again before it says so', got === all, got);
  // Turned off before it has begun.
  await a.again(); await settings(a); await flip(); await sleep(3500); got = await a.run(`${regs} ${ours} return [list.length, own.length, document.querySelector('[data-pwa-on]').checked];`); ok('turned off as soon as the page is there, it stays off', JSON.stringify(got) === '[0,0,false]', got);
  // A server that gives the wrong kind of file for a while.
  const clean = async () => { await a.run(`for (const k of Object.keys(localStorage)) if (k.startsWith('byobu.offline')) localStorage.removeItem(k); ${regs} ${ours} for (const r of list) await r.unregister(); for (const k of own) await caches.delete(k);`); await a.fresh(); await settings(a); };
  await clean(); odd = true; await a.send('Network.clearBrowserCache'); await flip(); await a.wait('return /ready|failed/.test(document.querySelector("[data-pwa-state]")?.dataset.pwaState)', 20000); odd = false; await a.fresh(); got = await a.run('return document.querySelector("#root").childElementCount'); ok('a server that names a file wrongly leaves nothing that cannot start', got > 0, got);
  // Asked for in 7.0.1, which had one name for the whole site.
  await clean(); await a.run('localStorage.setItem("byobu.offline", "on")'); await a.fresh(); await settings(a); await a.wait(READY, 20000); got = [await a.run(count), await a.run('return document.querySelector("[data-pwa-on]").checked')]; ok('asked for in the version before, it goes on', got[0] === all && got[1], got);
  await flip(); await a.wait(`${ours} ${regs} return !own.length && !list.length;`); await a.fresh(); await sleep(2500); await settings(a); got = await a.run(`${regs} ${ours} return [list.length, own.length, document.querySelector('[data-pwa-on]').checked, Object.keys(localStorage).filter((k) => k.startsWith('byobu.offline') && localStorage.getItem(k) !== 'off').length];`); ok('and turned off now, it stays off, and nothing is left of it', JSON.stringify(got) === '[0,0,false,0]', got);
  await a.run('localStorage.setItem("byobu.offline", "on")'); await a.fresh(); await sleep(2500); await settings(a); got = await a.run(`${regs} ${ours} return [list.length, own.length, document.querySelector('[data-pwa-on]').checked];`); ok('asked for in another folder that still has the version before, it stays off here', JSON.stringify(got) === '[0,0,false]', got);
  // The browser stores nothing more.
  await clean(); await a.run('for (let n = 4000000; n >= 1; n = Math.floor(n / 2)) for (let i = 0; i < 9; i += 1) try { localStorage.setItem("junk" + n + "-" + i, "x".repeat(n)); } catch { break; }'); await flip(); await sleep(2500);
  got = await a.run(`${regs} ${ours} return [list.length, own.length, document.querySelector('[data-pwa-on]').checked, document.querySelector('[data-pwa-unkept]')?.textContent ?? ''];`); ok('where the choice cannot be stored it is not turned on, and that is said', JSON.stringify(got.slice(0, 3)) === '[0,0,false]' && /オンにできませんでした/.test(got[3]), got);
  await a.run('for (const k of Object.keys(localStorage)) if (k.startsWith("junk")) localStorage.removeItem(k)'); await flip(); await a.wait(READY, 20000); ok('with room again it can be', (await a.run(count)) === all && (await a.run('return !document.querySelector("[data-pwa-unkept]")')));
  // Another app looks after the same folder.
  await clean(); await a.run('await navigator.serviceWorker.register("companion.js", { scope: "./" }); await navigator.serviceWorker.ready;'); await a.fresh(); await sleep(2000); await settings(a); const theirs = `${regs} return list.map((r) => r.active?.scriptURL.split('/').pop()).join();`; got = [await a.run(theirs)]; await flip(); await a.wait('return document.querySelector("[data-pwa-state]")?.dataset.pwaState === "failed"', 8000); got.push(await a.run(theirs), await a.run('return document.querySelector("[data-pwa-state]")?.dataset.pwaState')); await flip(); await sleep(800); got.push(await a.run(theirs)); ok('the worker of another app is left alone', JSON.stringify(got) === '["companion.js","companion.js","failed","companion.js"]', got);
  // One file is not there, and another does not come.
  await clean(); [gone, stuck] = kept('one').filter((f) => /\.js$/.test(f)).slice(0, 2); let from = Date.now(); await flip(); await a.wait('return document.querySelector("[data-pwa-state]")?.dataset.pwaState === "failed"', 25000); got = [Date.now() - from, await a.run(count)]; ok('with one file missing the others are not waited for', got[0] < 15000 && got[1] === 0, got);
  gone = stuck = null; await a.run('document.querySelector("[data-pwa-retry]")?.click()'); await a.wait(READY, 20000); ok('tried again, it is all there', (await a.run(count)) === all && !!(await a.run(READY)));
  // Given up, and there after all.
  const { identifier } = await a.send('Page.addScriptToEvaluateOnNewDocument', { source: 'const real = window.setTimeout; window.setTimeout = (f, ms, ...more) => real(f, ms === 900000 ? 700 : ms, ...more);' });
  await a.run(`${ours} for (const k of own) await caches.delete(k);`); slow = kept('one').find((f) => f.endsWith('.wasm')); await a.fresh(); await settings(a); got = [!!(await a.wait('return document.querySelector("[data-pwa-state]")?.dataset.pwaState === "failed"', 8000)), !!(await a.wait(READY, 20000)), await a.run(count)]; ok('what comes after it was given up is still told', got[0] && got[1] && got[2] === all, got); await a.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  // The window it was asked for in is not served by the worker yet, and another one is.
  await clean(); await flip(); await a.wait(READY, 20000); const d = await open(); out = dist.two; await a.wait('return !!document.querySelector("[data-pwa-look]")'); await a.run('document.querySelector("[data-pwa-look]").click()'); await a.wait('return !!document.querySelector("[data-pwa-settings-use]")', 20000);
  got = [(await a.run('return !navigator.serviceWorker.controller')) && (await d.run('return !!navigator.serviceWorker.controller'))]; await a.run('window.__old = true; document.querySelector("[data-pwa-settings-use]").click()'); await a.wait('return !window.__old && !!document.querySelector("#root")?.childElementCount', 6000); got.push(await a.main()); ok('in the first window as well it is enough to ask for the newer version once', got[0] && got[1] === main.two, got);
  await d.close(); out = dist.one; await clean(); await flip(); await a.wait(READY, 20000);

  // Without a network, and without what the browser holds of its own accord.
  await a.again(); await stop(); asked = []; await a.fresh(); ok('without a network it starts, with the works', (await a.main()) === main.one && (await a.run(works)) === 1, await a.run('return document.body.innerText.slice(0, 200)').catch(String));
  got = await a.run(`const bad = []; for (const f of ${JSON.stringify(kept('one'))}) { const r = await fetch(f).catch(() => null); if (!r?.ok || (f.endsWith('.wasm') && r.headers.get('content-type') !== 'application/wasm')) bad.push(f); } return bad;`); ok('and with all its parts', !got.length, got);
  got = await a.run('return fetch("comfy/history/1").then(() => "answered", () => "no")'); ok('a server that is not there is not made up', got === 'no', got);
  await start();

  // Whatever is not the app goes to the server as before.
  got = await a.run('const j = async (u, i) => (await fetch(u, i)).json(); return [await j("comfy/prompt", { method: "POST", body: "{}" }), await j("comfy/history/1"), (await fetch("missing.txt")).status]'); ok('requests to a server on the same site pass by', got[0].method === 'POST' && got[1].from === 'server' && got[2] === 404, got);
  const page = await open(`${APP}other.html`); ok('so does another page', (await page.run('return document.title')) === 'another page'); await page.close();

  // A newer version is out.
  out = dist.two; const b = await open(); await a.again(); const NOTICE = 'return document.querySelector("[data-pwa-notice]")?.textContent ?? ""';
  got = await a.wait(NOTICE); ok('a newer version is told, with what is lost', /7\.0\.1/.test(got ?? '') && /APIキー/.test(got ?? ''), got); ok('and not used by itself', (await a.main()) === main.one);
  await a.again(); ok('not by opening it anew either', (await a.main()) === main.one); await a.wait(NOTICE);
  // In a work, where the transport is at the bottom.
  await a.run('document.querySelector(".byobu-shelf-open")?.click()'); await a.wait('return !!document.querySelector("[data-cast-play]") && !!document.querySelector("[data-pwa-notice]")'); await sleep(1500);
  got = await a.run(`const n = document.querySelector('[data-pwa-notice]'), b = n.getBoundingClientRect(), all = [...document.querySelectorAll('button')].filter((e) => !n.contains(e) && e.getClientRects().length); return [all.length, b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight, all.filter((e) => { const r = e.getBoundingClientRect(); return r.right > b.left && r.left < b.right && r.bottom > b.top && r.top < b.bottom; }).map((e) => e.textContent)];`);
  ok('it is shown whole, and lies over none of the buttons', got[0] >= 8 && got[1] && !got[2].length, got);
  // With a window open that takes up most of the screen, and has a bar with "save" that stays in place.
  await a.send('Emulation.setDeviceMetricsOverride', { width: 720, height: 900, deviceScaleFactor: 1, mobile: false }); await a.click('^台本\\||\\|台本$'); await a.wait('return !!document.querySelector(".script-editor > footer button")'); await sleep(2500);
  got = await a.run(`const n = document.querySelector('[data-pwa-notice]'), b = n.getBoundingClientRect(), top = [...n.querySelectorAll('button')].map((e) => { const r = e.getBoundingClientRect(); return n.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); }), foot = [...document.querySelectorAll('.script-editor > footer button')]; return [top, foot.length, foot.filter((e) => { const r = e.getBoundingClientRect(); return r.right > b.left && r.left < b.right && r.bottom > b.top && r.top < b.bottom; }).map((e) => e.textContent)];`);
  ok('nor is it covered by a window, or does it cover what stays in place in one', got[0].every(Boolean) && got[1] >= 4 && !got[2].length, got); await a.send('Emulation.clearDeviceMetricsOverride'); await a.again(); await a.wait(NOTICE); await a.run('document.querySelector("[data-pwa-later]").click(); await new Promise((r) => setTimeout(r, 200))'); ok('it can be put off', !(await a.run(NOTICE)));
  await settings(a); ok('and is still to be had in the settings', !!(await a.wait('return !!document.querySelector("[data-pwa-settings-use]")')));
  await a.run('window.__old = true; document.querySelector("[data-pwa-settings-use]").click()'); await a.wait('return !window.__old && !!document.querySelector("#root")?.childElementCount', 15000); ok('when asked for it is used, with the works', (await a.main()) === main.two && (await a.run(works)) === 1, await a.main());
  got = await b.wait(NOTICE); ok('the other window is told, and left as it is', /替わりました/.test(got ?? '') && /APIキー/.test(got ?? '') && (await b.main()) === main.one, got);
  const only = kept('one').filter((f) => !kept('two').includes(f) && /assets\/(CastManager|ScriptEditor|WorldBoard).*\.js$/.test(f)); got = await b.run(`const r = []; for (const f of ${JSON.stringify(only)}) r.push((await fetch(f)).status); return r;`); ok('and still finds parts of its own that are gone from the server', only.length >= 3 && got.every((s) => s === 200), [only, got]);
  await b.close(); await a.again(); got = await a.wait(`${ours} return own.length === 1 && own;`); ok('with that one closed, what was kept for it is cleared away', !!got, await a.run(`${ours} return own;`));

  // Half of the next one is out.
  out = dist.three; late = { 'index.html': dist.two }; await settings(a); const look = async () => { await a.wait('return !!document.querySelector("[data-pwa-look]")'); await a.run('document.querySelector("[data-pwa-look]").click()'); };
  await look(); await sleep(3500); got = await a.run(`${ours} ${regs} return [own.length, !!list[0].waiting, document.querySelector("[data-pwa-notice],[data-pwa-settings-use]") === null];`); ok('one that is only half out is not taken', JSON.stringify(got) === '[1,false,true]', got); got = await a.run('return document.querySelector("[data-pwa-said]")?.textContent'); ok('and that is said', /準備できませんでした/.test(got ?? ''), got);
  await a.again(); ok('and what is there goes on', (await a.main()) === main.two);
  late = {}; await a.again(); got = await a.wait(NOTICE); ok('once it is all there, it is', /7\.0\.2/.test(got ?? ''), got);
  await a.close(); a = await open(); ok('with no window left open, the next one has it without asking', (await a.main()) === main.three, await a.main());

  // Taken back by the reader.
  const c = await open(); await c.wait('return document.querySelector("[data-pwa-on]")?.checked'); await settings(a); await a.wait('return document.querySelector("[data-pwa-state]")?.dataset.pwaState === "ready"'); await a.run('document.querySelector("[data-pwa-on]").click()'); got = await a.wait(`${ours} ${regs} return !own.length && !list.length && names;`); ok('turned off, it is gone, and what others keep is not', JSON.stringify(got) === '["other-project"]', got); ok('another window knows of it', !!(await c.wait('return document.querySelector("[data-pwa-on]")?.checked === false', 3000))); await c.close();
  await a.again(); await sleep(2500); ok('and stays off', await a.run(`${regs} return !list.length;`)); await settings(a); await a.run('document.querySelector("[data-pwa-on]").click()'); await a.wait('return document.querySelector("[data-pwa-state]")?.dataset.pwaState === "ready"', 20000); await a.again();

  // Taken back by whoever puts it out.
  out = dist.off; ok('kept again', await a.run('return !!navigator.serviceWorker.controller')); await a.again(); await a.wait(`${regs} return !list.length || !list[0].active || list[0].active.state !== 'activated' || /替わりました/.test(document.body.innerText);`, 15000); await sleep(500);
  asked = []; await a.again(); ok('taken back from the server, the next opening is from there', (await a.main()) === main.off && asked.some((x) => x === 'GET index.html'), [await a.main(), asked.slice(0, 4)]);
  got = await a.wait(`${ours} ${regs} return !own.length && !list.length && names;`); ok('nothing of it is left, the works and what others keep are', JSON.stringify(got) === '["other-project"]' && (await a.run(works)) === 1, got);
  await a.again(); await sleep(2500); ok('and it does not come back', await a.run(`${regs} return !list.length && !navigator.serviceWorker.controller;`));
  await settings(a); ok('nothing is said of what is not there', await a.run('return !document.querySelector("[data-pwa-on]") && !document.querySelector("[data-shelf-card=app]")'));
  ok('no exceptions', !errors.length, errors); await a.close();
} catch (e) { failed.push('ABORT'); console.error('RUNNER ERROR:', e?.stack ?? e); }
if (failed.length) code = 1;
console.log(`\n${code ? 'FAIL' : 'PASS'} — ${passed} passed, ${failed.length} failed`);
chrome.kill(); server.close(); server.closeAllConnections(); await sleep(600);
try { rmSync(scratch, { recursive: true, force: true }); } catch { /* still in use */ }
process.exit(code);
