// Isolated headless Chrome runner for episodes: what is kept from a script or a chat, and played again.
// Uses localhost:5553 only, a fresh temporary Chrome profile, and synthetic DB data.
// Usage: node tests/browser/run-episodes710.mjs [reportDir]
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PORT = 5553;
const APP_URL = `http://localhost:${PORT}/`;
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const scratchRoot = process.env.TMPDIR && existsSync(process.env.TMPDIR) ? process.env.TMPDIR : os.tmpdir();
const reportDir = process.argv[2] || path.join(scratchRoot, 'backdrop5553');
mkdirSync(reportDir, { recursive: true });
const chromeCandidates = [
  process.env.CHROME_PATH,
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
];
const chromePath = chromeCandidates.filter(Boolean).find(existsSync);
if (!chromePath) throw Error('Chrome/Edge not found');

const { createServer } = await import('vite');
const vite = await createServer({
  root: repoRoot,
  logLevel: 'error',
  server: { host: 'localhost', port: PORT, strictPort: true },
});
await vite.listen();

const profile = mkdtempSync(path.join(scratchRoot, 'byobu-backdrop5553-'));
const chrome = spawn(chromePath, [
  '--headless=new',
  '--lang=ja',
  '--accept-lang=ja,ja-JP',
  '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  '--disable-background-networking',
  '--disable-component-update',
  '--disable-sync',
  '--metrics-recording-only',
  '--no-first-run',
  '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',
  '--user-data-dir=' + profile,
  '--remote-debugging-port=0',
  '--window-size=1280,1000',
  'about:blank',
], { stdio: 'ignore' });

const INIT_SOURCE = `(() => {
  try { localStorage.setItem('byobu.lang', 'ja'); } catch {}
  try { Object.defineProperty(Navigator.prototype, 'language', {get: () => 'ja', configurable: true}); } catch {}
  try { Object.defineProperty(Navigator.prototype, 'languages', {get: () => ['ja', 'ja-JP'], configurable: true}); } catch {}
  try { Object.defineProperty(navigator, 'language', {get: () => 'ja', configurable: true}); } catch {}
  try { Object.defineProperty(navigator, 'languages', {get: () => ['ja', 'ja-JP'], configurable: true}); } catch {}
  class FakeWS { constructor() { this.readyState = 3; } addEventListener() {} removeEventListener() {} send() {} close() {} dispatchEvent() { return false; } }
  Object.assign(FakeWS, {CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3});
  try { Object.defineProperty(window, 'WebSocket', {value: FakeWS, writable: true, configurable: true}); } catch {}
  window.__castArchiveFetchCalls = [];
  window.__castArchiveRealFetch = window.fetch.bind(window);
  window.fetch = (...args) => {
    const raw = args[0] && typeof args[0] === 'object' && 'url' in args[0] ? args[0].url : args[0];
    const url = String(raw ?? '');
    if (/^(https?:)?\\/\\//i.test(url) && !url.startsWith(location.origin + '/') && url !== location.origin) {
      window.__castArchiveFetchCalls.push(url);
      return Promise.reject(new Error('External network is disabled for backdrop QA'));
    }
    return window.__castArchiveRealFetch(...args);
  };
})();`;

let ws;
let exitCode = 0;
try {
  const portFile = path.join(profile, 'DevToolsActivePort');
  let port = '';
  for (let i = 0; i < 150; i += 1) {
    if (existsSync(portFile)) {
      port = readFileSync(portFile, 'utf8').trim().split(/\r?\n/)[0];
      if (port) break;
    }
    await sleep(100);
  }
  if (!port) throw Error('Chrome did not open a DevTools port');
  const base = `http://127.0.0.1:${port}`;
  let page;
  for (let i = 0; i < 50; i += 1) {
    const targets = await (await fetch(base + '/json/list')).json();
    page = targets.find((t) => t.type === 'page');
    if (page) break;
    await sleep(100);
  }
  if (!page?.webSocketDebuggerUrl) throw Error('No page target');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  let nextId = 0;
  const pending = new Map();
  const events = [];
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id) {
      const item = pending.get(msg.id);
      if (!item) return;
      pending.delete(msg.id);
      msg.error ? item.reject(new Error(msg.error.message)) : item.resolve(msg.result);
    } else {
      events.push(msg);
      const said = msg.method === 'Runtime.consoleAPICalled' ? msg.params.args[0]?.value : '';
      if (typeof said === 'string' && said.startsWith('step: ')) console.log(said);
      if (msg.method === 'Page.javascriptDialogOpening') {
        send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
      }
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });

  await send('Runtime.enable');
  await send('Page.enable');
  await send('Network.enable');
  await send('Network.setBlockedURLs', { urls: ['https://*/*'] });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: INIT_SOURCE });
  await send('Page.navigate', { url: APP_URL });

  for (let i = 0; i < 240; i += 1) {
    const state = await send('Runtime.evaluate', {
      expression: `(() => document.readyState === 'complete'
        && !!document.querySelector('#root')?.childElementCount
        && performance.getEntriesByType('resource').some(e => e.name.includes('/src/store/useViewerStore.ts'))
        && performance.getEntriesByType('resource').some(e => e.name.includes('/src/db/database.ts')))()`,
      returnByValue: true,
    });
    if (state.result?.value === true) break;
    await sleep(100);
  }
  await sleep(500);

  // The page pauses on window.__shot until the picture has been written.
  let running = true, held = '', calm = false;
  const camera = (async () => {
    while (running) {
      // A screen size kept over several steps.
      const hold = (await send('Runtime.evaluate', { expression: 'window.__hold || ""', returnByValue: true }).catch(() => null))?.result?.value ?? held;
      if (hold !== held) {
        held = hold;
        const [width, height] = hold.split('x').map(Number);
        if (hold) await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
        else await send('Emulation.clearDeviceMetricsOverride');
      }
      // A device that asks for less motion.
      const quiet = (await send('Runtime.evaluate', { expression: '!!window.__calm', returnByValue: true }).catch(() => null))?.result?.value ?? calm;
      if (quiet !== calm) { calm = quiet; await send('Emulation.setEmulatedMedia', { features: calm ? [{ name: 'prefers-reduced-motion', value: 'reduce' }] : [] }); }
      const wanted = await send('Runtime.evaluate', { expression: 'window.__shot || ""', returnByValue: true }).catch(() => null);
      const name = wanted?.result?.value;
      if (name) {
        const mobile = name.match(/^(\d+)x(\d+)/);
        if (mobile) {
          await send('Emulation.setDeviceMetricsOverride', { width: Number(mobile[1]), height: Number(mobile[2]), deviceScaleFactor: 1, mobile: true });
          await sleep(500);
        }
        await send('Runtime.evaluate', { expression: `window.__box = (() => {
          const r = (s) => { const b = document.querySelector(s)?.getBoundingClientRect(); return b && { top: b.top, bottom: b.bottom, left: b.left, right: b.right }; };
          const hit = (s) => { const b = r(s); return !!b && !!document.elementFromPoint((b.left + b.right) / 2, (b.top + b.bottom) / 2)?.closest(s); };
          const chip = '.byobu-chat-backdrop';
          return { chip: r(chip), chipHit: hit(chip + ' span'), cancelHit: hit(chip + ' button'), input: r('.byobu-chat-input'), inputHit: hit('.byobu-chat-input'), sendHit: hit('.byobu-chat-send-btn'), header: r('.work-header'), notice: r('.work-header>[role=status]'), stage: r('.theatre'), width: document.documentElement.scrollWidth, height: innerHeight };
        })()` });
        await send('Runtime.evaluate', { expression: 'window.__measured = window.__measure ? (0, eval)(window.__measure) : null' });
        const shot = await send('Page.captureScreenshot', { format: 'png' });
        writeFileSync(path.join(reportDir, `${name}.png`), Buffer.from(shot.data, 'base64'));
        if (mobile) { await send('Emulation.clearDeviceMetricsOverride'); await sleep(300); }
        await send('Runtime.evaluate', { expression: 'window.__shot = ""' });
      }
      const film = (await send('Runtime.evaluate', { expression: 'window.__film || null', returnByValue: true }).catch(() => null))?.result?.value;
      if (film) {
        // Real frames of one spot, for changes the DOM cannot show.
        const frames = [];
        await send('Runtime.evaluate', { expression: 'window.__filmed = null; window.__filming = true' });
        while ((await send('Runtime.evaluate', { expression: '!!window.__film', returnByValue: true })).result.value) {
          const frame = await send('Page.captureScreenshot', { format: 'png', clip: film }).catch(() => null);
          if (frame) frames.push(frame.data);
          else await sleep(20);
        }
        await send('Runtime.evaluate', { expression: `window.__filmed = ${JSON.stringify(frames)}; window.__filming = false` });
      }
      await sleep(60);
    }
  })();
  const evaluation = await send('Runtime.evaluate', {
    expression: `import('/tests/browser/episodes710.js?t=${Date.now()}').then(m => m.run())`,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true,
  });
  running = false;
  await camera;
  if (evaluation.exceptionDetails) {
    throw Error(evaluation.exceptionDetails.exception?.description ?? evaluation.exceptionDetails.text);
  }
  const report = evaluation.result?.value;
  if (!report || !Array.isArray(report.checks)) {
    throw Error('No report returned: ' + JSON.stringify(report));
  }
  const exceptions = [...new Set(events
    .filter((e) => e.method === 'Runtime.exceptionThrown')
    .map((e) => e.params?.exceptionDetails?.exception?.description ?? e.params?.exceptionDetails?.text))];
  const output = {
    ok: report.failed.length === 0 && exceptions.length === 0,
    passed: report.checks.length,
    checks: report.checks,
    failed: report.failed,
    exceptions,
  };
  writeFileSync(path.join(reportDir, 'report.json'), JSON.stringify(output, null, 2));
  for (const name of report.checks) console.log('ok ' + name);
  for (const name of report.failed) console.log('FAIL ' + name);
  for (const ex of exceptions) console.log('EXCEPTION ' + ex);
  console.log(`\n${output.ok ? 'PASS' : 'FAIL'} — ${report.checks.length} passed, ${report.failed.length} failed, ${exceptions.length} exceptions`);
  if (!output.ok) exitCode = 1;
} catch (e) {
  console.error('RUNNER ERROR:', e?.stack ?? e);
  exitCode = 1;
} finally {
  try {
    if (ws) ws.close();
  } catch { /* ignore */ }
  try {
    chrome.kill();
  } catch { /* ignore */ }
  try {
    await vite.close();
  } catch { /* ignore */ }
  await sleep(150);
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch { /* ignore */ }
}
process.exit(exitCode);
