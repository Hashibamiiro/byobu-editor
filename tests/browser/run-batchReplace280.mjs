// Isolated headless Chrome runner for batch replacement / trash group undo (localhost:4183, fixture bell-277c-qa).
import http from 'node:http';
import {createReadStream, existsSync, mkdtempSync, readFileSync, rmSync, statSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const APP_URL = process.env.BYOBU_APP_URL || 'http://localhost:4183';
const fixturePath = 'E:/byobu-viewer/qa-astra/bell-277c-qa.charx';
const chromeCandidates = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
];
const chromePath = chromeCandidates.find(existsSync);
if (!chromePath) throw Error('Chrome/Edge not found');
if (!existsSync(fixturePath)) throw Error('Fixture not found: ' + fixturePath);

const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
  if (pathname !== '/bell.charx') { res.writeHead(404); res.end('not found'); return; }
  const stat = statSync(fixturePath);
  res.writeHead(200, {
    'content-type': 'application/octet-stream',
    'content-length': stat.size,
    'access-control-allow-origin': '*',
    'cache-control': 'no-store',
  });
  createReadStream(fixturePath).pipe(res);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const fixtureUrl = `http://127.0.0.1:${server.address().port}/bell.charx`;
const profile = mkdtempSync(path.join(os.tmpdir(), 'byobu-batch280-'));
const chrome = spawn(chromePath, [
  '--headless=new', '--disable-gpu', '--disable-background-networking', '--disable-component-update',
  '--disable-sync', '--metrics-recording-only', '--no-first-run', '--no-default-browser-check',
  '--user-data-dir=' + profile, '--remote-debugging-port=0', '--window-size=1280,900',
  '--autoplay-policy=no-user-gesture-required', 'about:blank',
], {stdio: 'ignore'});

let ws;
try {
  const portFile = path.join(profile, 'DevToolsActivePort');
  let port = '';
  for (let i = 0; i < 150; i++) {
    if (existsSync(portFile)) { port = readFileSync(portFile, 'utf8').trim().split(/\r?\n/)[0]; if (port) break; }
    await sleep(100);
  }
  if (!port) throw Error('Chrome did not open a DevTools port');
  const base = `http://127.0.0.1:${port}`;
  let page;
  for (let i = 0; i < 50; i++) {
    const targets = await (await fetch(base + '/json/list')).json();
    page = targets.find(t => t.type === 'page');
    if (page) break;
    await sleep(100);
  }
  if (!page?.webSocketDebuggerUrl) throw Error('No page target');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let nextId = 0; const pending = new Map(); const exceptions = []; const dialogs = [];
  let send;
  ws.onmessage = ev => {
    const msg = JSON.parse(ev.data);
    if (msg.id) {
      const item = pending.get(msg.id); if (!item) return; pending.delete(msg.id);
      msg.error ? item.reject(new Error(msg.error.message)) : item.resolve(msg.result);
    } else if (msg.method === 'Page.javascriptDialogOpening') {
      dialogs.push(msg.params?.message ?? '');
      send?.('Page.handleJavaScriptDialog', {accept: false}).catch(() => {});
    } else if (msg.method === 'Runtime.exceptionThrown') {
      exceptions.push(msg.params?.exceptionDetails?.exception?.description ?? msg.params?.exceptionDetails?.text);
    }
  };
  send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId; pending.set(id, {resolve, reject});
    ws.send(JSON.stringify({id, method, params}));
  });
  const evaluate = async (expression, awaitPromise = false) => {
    const result = await send('Runtime.evaluate', {expression, awaitPromise, returnByValue: true});
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result?.value;
  };
  await send('Runtime.enable');
  await send('Page.enable');
  // Other agents share the dev server and may trigger Vite HMR reloads; block the page WS.
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `(()=>{
      class FakeWS{constructor(){this.readyState=3;}addEventListener(){}removeEventListener(){}send(){}close(){}dispatchEvent(){return false;}}
      Object.assign(FakeWS,{CONNECTING:0,OPEN:1,CLOSING:2,CLOSED:3});
      try{Object.defineProperty(window,'WebSocket',{value:FakeWS,writable:true,configurable:true});}catch{}
    })();`,
  });
  await send('Page.navigate', {url: APP_URL + '/'});
  for (let i = 0; i < 150; i++) {
    const state = await send('Runtime.evaluate', {expression: 'document.readyState', returnByValue: true});
    if (state.result?.value === 'complete') break;
    await sleep(100);
  }
  await send('Emulation.setDeviceMetricsOverride', {width: 1280, height: 900, deviceScaleFactor: 1, mobile: false, screenWidth: 1280, screenHeight: 900});
  await sleep(400);

  const report = {failed: [], probe: null, mobileFailed: [], mobileProbe: null, dialogs, errors: [], exceptions: []};
  try {
    await evaluate(`import('/tests/browser/batchReplace280.js?t=${Date.now()}').then(m=>m.setup(${JSON.stringify(fixtureUrl)}))`, true);
    const result = await evaluate(`import('/tests/browser/batchReplace280.js?t=${Date.now()}').then(m=>m.run())`, true);
    report.failed = result?.failed ?? [];
    report.probe = result?.probe ?? null;
    await send('Emulation.setDeviceMetricsOverride', {width: 390, height: 844, deviceScaleFactor: 1, mobile: true, screenWidth: 390, screenHeight: 844});
    await sleep(350);
    const mobile = await evaluate(`import('/tests/browser/batchReplace280.js?t=${Date.now()}').then(m=>m.mobile())`, true);
    report.mobileFailed = mobile?.failed ?? [];
    report.mobileProbe = mobile?.probe ?? null;
  } catch (e) {
    report.errors.push(String(e.message ?? e));
  }
  report.exceptions = exceptions;
  console.log(JSON.stringify(report, null, 2));
  if (report.failed.length || report.mobileFailed.length || report.errors.length || exceptions.length) process.exitCode = 1;
} finally {
  try { ws?.close(); } catch {}
  try { chrome.kill(); } catch {}
  await sleep(300);
  try { rmSync(profile, {recursive: true, force: true}); } catch {}
  server.close();
}
