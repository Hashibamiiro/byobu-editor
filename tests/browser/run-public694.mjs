// The addresses a voice is asked for on a public site and at home: what the settings show, what a test asks, and what a line is read with, also right after an update.
// Usage: node tests/browser/run-public694.mjs [reportDir]   (localhost:5547, a fresh profile, the pages have the addresses of other sites, but no request leaves this machine)
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const PORT = 5547, APP = `http://localhost:${PORT}/`, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const scratch = process.env.TMPDIR && existsSync(process.env.TMPDIR) ? process.env.TMPDIR : os.tmpdir();
const chromePath = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].filter(Boolean).find(existsSync);
if (!chromePath) throw Error('Chrome/Edge not found');
const { createServer } = await import('vite');
const vite = await createServer({ root, logLevel: 'error', server: { host: 'localhost', port: PORT, strictPort: true, hmr: false } });
await vite.listen();
const profile = mkdtempSync(path.join(scratch, 'byobu-public694-'));
const chrome = spawn(chromePath, ['--headless=new', '--lang=ja', '--disable-gpu', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--no-first-run', '--no-default-browser-check', '--user-data-dir=' + profile, '--remote-debugging-port=0', '--window-size=1280,1000', 'about:blank'], { stdio: 'ignore' });

const failed = []; let passed = 0, code = 0;
const ok = (name, yes, more) => { if (yes) { passed += 1; console.log('ok ' + name); } else { failed.push(name); console.log(`FAIL ${name}${more === undefined ? '' : ` — ${JSON.stringify(more)}`}`); } };
const speech = (host, port = 8092) => `http://${host}:${port}/v1/audio/speech`, SITE = 'hashibamiiro.github.io', OWN = '127.0.0.1';
try {
  let port = ''; for (let i = 0; i < 150 && !port; i += 1) { const f = path.join(profile, 'DevToolsActivePort'); if (existsSync(f)) port = readFileSync(f, 'utf8').trim().split(/\r?\n/)[0]; if (!port) await sleep(100); }
  const tab = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page'), ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let id = 0; const waits = new Map(), errors = [];
  const send = (method, params = {}) => new Promise((resolve, reject) => { waits.set(++id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
  // Whatever address it has, a page comes from the server here.
  const serve = async ({ requestId, request }) => { const u = new URL(request.url); let r; try { r = await fetch(`http://localhost:${PORT}${u.pathname}${u.search}`, { headers: { accept: request.headers.Accept ?? '*/*' } }); } catch { await send('Fetch.failRequest', { requestId, errorReason: 'Failed' }); return; }
    await send('Fetch.fulfillRequest', { requestId, responseCode: r.status, responseHeaders: [{ name: 'Content-Type', value: r.headers.get('content-type') ?? 'text/plain' }], body: Buffer.from(await r.arrayBuffer()).toString('base64') }); };
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) { const one = waits.get(m.id); waits.delete(m.id); m.error ? one.reject(Error(m.error.message)) : one.resolve(m.result); } else if (m.method === 'Fetch.requestPaused') void serve(m.params).catch(() => {}); else if (m.method === 'Runtime.exceptionThrown') { const text = m.params.exceptionDetails.exception?.description ?? ''; if (!/WebSocket/.test(text)) errors.push(text); } };
  const run = async (expression) => { const r = await send('Runtime.evaluate', { expression: `(async () => { ${expression} })()`, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value; };
  await send('Runtime.enable'); await send('Page.enable'); await send('Fetch.enable', { patterns: [{ urlPattern: 'https://*' }] });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__asked = []; const real = window.fetch; window.fetch = (u, init) => { const url = String(u?.url ?? u); if (/:809\\d\\//.test(url)) { window.__asked.push(url); return Promise.resolve(new Response('no', { status: 500 })); } return real(u, init); };` });
  /** The app opened at an address, as whoever comes there finds it. */
  const visit = async (host) => { await run('window.__old = true'); await send('Page.navigate', { url: `https://${host}/` });
    for (let i = 0; i < 300; i += 1) { if (await run(`if (window.__old || !document.querySelector('#root')?.childElementCount) return false; const { useViewerStore } = await import('/src/store/useViewerStore.ts'); window.__store = useViewerStore; return useViewerStore.getState().ready;`).catch(() => false)) return; await sleep(100); } throw Error('not there: ' + host); };
  const forget = () => run(`localStorage.clear(); localStorage.setItem('byobu.lang', 'ja'); const { db } = await import('/src/db/database.ts'); await db.prefs.clear();`);
  /** As 6.9.2 left it: in the settings of the voices, and in the preferences. */
  const left = (url, config = true) => run(`const { defaultTtsProvidersConfig, TTS_PROVIDER_STORAGE_KEY } = await import('/src/core/ttsProviders.ts'); const { db } = await import('/src/db/database.ts'); const s = window.__store.getState(), c = defaultTtsProvidersConfig(); c.providers.irodori.endpointUrl = ${JSON.stringify(url)}; if (${config}) localStorage.setItem(TTS_PROVIDER_STORAGE_KEY, JSON.stringify(c)); await db.prefs.put({ key: 'fuf_ui_prefs_v1', value: { ...s.prefs, ttsEndpoint: ${JSON.stringify(url)} } });`);
  /** What a line is read with, without the settings having been opened. */
  const read = () => run(`window.__asked = []; const { ttsClient } = await import('/src/core/ttsClient.ts'); await Promise.race([ttsClient.speak('yantar', 'テスト' + Math.random()).catch(() => {}), new Promise((r) => setTimeout(r, 4000))]); return [...new Set(window.__asked)];`);
  /** The settings are reached from within a work. */
  const settings = async () => { await run(`const { db } = await import('/src/db/database.ts'), s = () => window.__store.getState(); if (!s().activeCartridge) { await db.cartridges.put({ id: 't', name: '作品', fileName: 't.charx', importedAt: 1, assetCount: 0, card: { spec: 'chara_card_v3', data: { name: '作品', extensions: { byobu: { cast: { narrator: { name: '地の文', slot: 0 }, a: { name: 'アリス', slot: 1 } }, initialCast: ['a'], lines: [{ lineId: 'l1', speaker: 'a', text: 'はい' }] } } } } }); await s().selectCartridge('t'); for (let i = 0; i < 100 && (!s().activeCartridge || s().loading); i += 1) await new Promise((r) => setTimeout(r, 50)); await new Promise((r) => setTimeout(r, 300)); }`);
    await run(`if (!document.querySelector('[data-tts-endpoint]')) { const all = [...document.querySelectorAll('button')].filter((e) => /設定/.test((e.getAttribute('aria-label') ?? '') + (e.title ?? '') + e.textContent)); for (const e of all) { e.click(); for (let i = 0; i < 20 && !document.querySelector('[data-tts-endpoint]'); i += 1) await new Promise((r) => setTimeout(r, 50)); if (document.querySelector('[data-tts-endpoint]')) break; } } if (!document.querySelector('[data-tts-endpoint]')) throw Error('no settings: ' + [...document.querySelectorAll('button')].map((e) => (e.getAttribute('aria-label') ?? '') + '|' + e.textContent).join(' / ').slice(0, 900));`); };
  const shown = async () => { await settings(); return run(`return document.querySelector('[data-tts-endpoint]').value`); };
  const type = async (url) => { await settings(); await run(`const e = document.querySelector('[data-tts-endpoint]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, ${JSON.stringify(url)}); e.dispatchEvent(new Event('input', { bubbles: true })); await new Promise((r) => setTimeout(r, 100)); document.querySelector('[data-tts-save]').click(); for (let i = 0; i < 60 && !document.querySelector('[data-tts-status]'); i += 1) await new Promise((r) => setTimeout(r, 50));`); };
  const tried = () => run(`window.__asked = []; document.querySelector('[data-tts-test]').click(); for (let i = 0; i < 80 && !window.__asked.length; i += 1) await new Promise((r) => setTimeout(r, 50)); await new Promise((r) => setTimeout(r, 400)); return [...new Set(window.__asked.map((u) => new URL(u).host))];`);
  const all = (list, url) => list.length > 0 && list.every((u) => u === url);

  await visit(SITE); await forget(); await visit(SITE);
  let got = await read(); ok('someone new on the public site: voices are asked for on the own computer', all(got, speech(OWN)), got);
  for (const [what, config] of [['the settings and the preferences', true], ['the preferences alone', false]]) {
    await forget(); await left(speech(SITE), config); await visit(SITE); got = await read();
    ok(`after an update, with the old address in ${what}: a line is read by the own computer at once`, all(got, speech(OWN)), got);
    got = await shown(); ok('and the settings show the same', got === speech(OWN), got);
  }
  await forget(); await visit(SITE); await type(speech(OWN, 8099)); await visit(SITE); got = [await read(), await shown(), await tried()];
  ok('an address put in there stays, for a line, on screen and in the test', all(got[0], speech(OWN, 8099)) && got[1] === speech(OWN, 8099) && all(got[2], `${OWN}:8099`), got);
  for (const host of ['192.168.1.5', 'nas.local', 'pc.tail1.ts.net']) {
    await visit(host); await forget(); await visit(host); await type(speech(host)); await visit(host); got = [await read(), await shown(), await tried()];
    ok(`over HTTPS at ${host}, its own address put in stays, for a line, on screen and in the test`, all(got[0], speech(host)) && got[1] === speech(host) && all(got[2], `${host}:8092`), got);
    await forget(); await left(speech(host)); await visit(host); got = await read(); ok('and so does the one from before the update', all(got, speech(host)), got);
  }
  await visit('192.168.1.5'); await forget(); await visit('192.168.1.5'); got = await read(); ok('at home over HTTPS, with nothing put in, the computer the page came from is asked', all(got, speech('192.168.1.5')), got);
  await visit(SITE); await forget(); await run(`const { defaultTtsProvidersConfig, saveTtsProvidersConfig } = await import('/src/core/ttsProviders.ts'); const c = defaultTtsProvidersConfig(); c.activeProvider = 'drama3'; c.providers.drama3.endpointUrl = '${speech(OWN, 8095)}'; saveTtsProvidersConfig(c);`); await visit(SITE);
  got = await run(`return (await import('/src/core/ttsClient.ts')).ttsClient.getConfig()`); ok('another kind of voice keeps its address and model, whatever the preferences say', got.provider === 'drama3' && got.endpointUrl === speech(OWN, 8095) && got.model === 'drama-3', got);
  ok('no exceptions', !errors.length, errors); ws.close();
} catch (e) { failed.push('ABORT'); console.error('RUNNER ERROR:', e?.stack ?? e); }
if (failed.length) code = 1;
console.log(`\n${code ? 'FAIL' : 'PASS'} — ${passed} passed, ${failed.length} failed`);
chrome.kill(); await vite.close().catch(() => {}); await sleep(200);
try { rmSync(profile, { recursive: true, force: true }); } catch { /* still in use */ }
process.exit(code);
