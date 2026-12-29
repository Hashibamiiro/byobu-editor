// Isolated headless Chrome runner for folder batch replacement (localhost:4183, fixture bell-277c-qa.charx).
// Writes only under E:/byobu-viewer/qa-astra/folder281/ and deletes its temporary Chrome profile.
import http from 'node:http';
import {createHash} from 'node:crypto';
import {createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import {spawn} from 'node:child_process';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const APP_URL = process.env.BYOBU_APP_URL || 'http://localhost:4183';
const fixturePath = 'E:/byobu-viewer/qa-astra/bell-277c-qa.charx';
const outDir = 'E:/byobu-viewer/qa-astra/folder281';
const fixtureRoot = outDir + '/fixture281';
const selectedDir = fixtureRoot + '/selected281';
const onlyJunkDir = fixtureRoot + '/onlyjunk';
const tooLargeDir = fixtureRoot + '/toolarge';
const chromeCandidates = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
];
const chromePath = chromeCandidates.find(existsSync);
if (!chromePath) throw Error('Chrome/Edge not found');
if (!existsSync(fixturePath)) throw Error('Fixture not found: ' + fixturePath);
if (APP_URL !== 'http://localhost:4183') throw Error('Only the isolated origin http://localhost:4183 is allowed');

// --- deterministic tiny fixture files (valid PNG / PCM WAV) ---
function crc32(buf) {
  let crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    let c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function makePng(w, h, [r, g, b]) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    const off = y * (w * 3 + 1);
    raw[off] = 0;
    for (let x = 0; x < w; x++) {
      const p = off + 1 + x * 3;
      raw[p] = r; raw[p + 1] = g; raw[p + 2] = b;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}
function makeWav(ms, {rate = 8000, freq = 440} = {}) {
  const frames = Math.max(1, Math.round(rate * ms / 1000));
  const buf = Buffer.alloc(44 + frames * 2);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) buf.writeUInt8(s.charCodeAt(i), o + i); };
  w(0, 'RIFF'); buf.writeUInt32LE(36 + frames * 2, 4); w(8, 'WAVE'); w(12, 'fmt '); buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); w(36, 'data'); buf.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++) buf.writeInt16LE(Math.round(Math.sin(2 * Math.PI * freq * i / rate) * 12000), 44 + i * 2);
  return buf;
}
const sha = buf => createHash('sha256').update(buf).digest('hex');
function writeFixture(rel, data) {
  const full = path.join(fixtureRoot, rel);
  mkdirSync(path.dirname(full), {recursive: true});
  writeFileSync(full, data);
}
rmSync(fixtureRoot, {recursive: true, force: true});
mkdirSync(selectedDir, {recursive: true});
const files = {
  evening: {rel: 'selected281/evening.png', data: makePng(64, 48, [34, 119, 204]), mime: 'image/png'},
  subEvening: {rel: 'selected281/sub/evening.png', data: makePng(48, 32, [34, 170, 102]), mime: 'image/png'},
  standing: {rel: 'selected281/ametista/standing_normal.png', data: makePng(64, 48, [170, 85, 34]), mime: 'image/png'},
  relay: {rel: 'selected281/A/Gentle_Relay.wav', data: makeWav(3000, {freq: 300}), mime: 'audio/wav'},
  two: {rel: 'selected281/二つの音.wav', data: makeWav(2600, {freq: 520}), mime: 'audio/wav'},
  hidden: {rel: 'selected281/.hidden.png', data: makePng(64, 48, [90, 90, 90])},
  hiddenDir: {rel: 'selected281/.secret/evening.png', data: makePng(64, 48, [90, 90, 90])},
  macosx: {rel: 'selected281/__MACOSX/evening.png', data: makePng(64, 48, [90, 90, 90])},
  notes: {rel: 'selected281/notes.txt', data: Buffer.from('not a media file')},
  thumbs: {rel: 'selected281/Thumbs.db', data: Buffer.from('thumbnail cache')},
  junkNotes: {rel: 'onlyjunk/notes.txt', data: Buffer.from('notes')},
  junkHidden: {rel: 'onlyjunk/.hidden.png', data: makePng(16, 16, [90, 90, 90])},
};
for (const f of Object.values(files)) writeFixture(f.rel, f.data);
const tinyPng = makePng(8, 8, [17, 17, 17]);
for (let i = 0; i < 21; i++) writeFixture(`toolarge/many${i}.png`, tinyPng);

const targets = {
  evening: {file: 'evening.png', hash: sha(files.evening.data), size: files.evening.data.length, mime: files.evening.mime},
  clocktower: {file: 'sub/evening.png', hash: sha(files.subEvening.data), size: files.subEvening.data.length, mime: files.subEvening.mime},
  ametista_standing_normal: {file: 'ametista/standing_normal.png', hash: sha(files.standing.data), size: files.standing.data.length, mime: files.standing.mime},
  A_Gentle_Relay: {file: 'A/Gentle_Relay.wav', hash: sha(files.relay.data), size: files.relay.data.length, mime: files.relay.mime},
  '二つの音': {file: '二つの音.wav', hash: sha(files.two.data), size: files.two.data.length, mime: files.two.mime},
};
const expected = {
  selectedDir,
  onlyJunkDir,
  tooLargeDir,
  targets,
  privateFragments: [
    'selected281', 'onlyjunk', 'toolarge', 'fixture281', '.secret', '__MACOSX',
    'notes.txt', 'Thumbs.db', '.hidden.png', 'sub/evening', 'sub\\\\evening',
    'ametista/standing_normal', 'ametista\\\\standing_normal',
    'A/Gentle_Relay.wav', 'A\\\\Gentle_Relay.wav',
    'E:/byobu-viewer', 'E:\\\\byobu-viewer', 'fakepath',
  ],
};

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
const profile = mkdtempSync(path.join(os.tmpdir(), 'byobu-folder281-'));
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
    const targetsList = await (await fetch(base + '/json/list')).json();
    page = targetsList.find(t => t.type === 'page');
    if (page) break;
    await sleep(100);
  }
  if (!page?.webSocketDebuggerUrl) throw Error('No page target');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let nextId = 0; const pending = new Map(); const exceptions = []; const dialogs = []; const folderErrors = [];
  let send;
  const setFolderInput = async dir => {
    const found = await send('Runtime.evaluate', {expression: `document.querySelector('input[type=file][aria-label="一括差し替えフォルダ"]')`});
    if (!found.result?.objectId) throw Error('folder input not found in page');
    await send('DOM.setFileInputFiles', {files: [String(dir).replace(/\//g, '\\')], objectId: found.result.objectId});
  };
  ws.onmessage = ev => {
    const msg = JSON.parse(ev.data);
    if (msg.id) {
      const item = pending.get(msg.id); if (!item) return; pending.delete(msg.id);
      msg.error ? item.reject(new Error(msg.error.message)) : item.resolve(msg.result);
    } else if (msg.method === 'Runtime.bindingCalled' && msg.params?.name === '__byobuPickFolder') {
      try {
        const payload = JSON.parse(msg.params.payload || '{}');
        setFolderInput(payload.dir).catch(e => folderErrors.push(String(e.message ?? e)));
      } catch (e) { folderErrors.push(String(e.message ?? e)); }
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
  await send('DOM.enable');
  await send('Runtime.addBinding', {name: '__byobuPickFolder'});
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

  const report = {failed: [], probe: null, mobileFailed: [], mobileProbe: null, dialogs, errors: [], folderErrors, exceptions: []};
  try {
    await evaluate(`import('/tests/browser/batchReplaceFolder281.js?t=${Date.now()}').then(m=>m.setup(${JSON.stringify(fixtureUrl)}))`, true);
    const result = await evaluate(`import('/tests/browser/batchReplaceFolder281.js?t=${Date.now()}').then(m=>m.run(${JSON.stringify(expected)}))`, true);
    report.failed = result?.failed ?? [];
    report.probe = result?.probe ?? null;
    await send('Emulation.setDeviceMetricsOverride', {width: 390, height: 844, deviceScaleFactor: 1, mobile: true, screenWidth: 390, screenHeight: 844});
    await sleep(350);
    const mobile = await evaluate(`import('/tests/browser/batchReplaceFolder281.js?t=${Date.now()}').then(m=>m.mobile())`, true);
    report.mobileFailed = mobile?.failed ?? [];
    report.mobileProbe = mobile?.probe ?? null;
  } catch (e) {
    report.errors.push(String(e.message ?? e));
  }
  report.exceptions = exceptions;
  mkdirSync(outDir, {recursive: true});
  writeFileSync(outDir + '/report.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (report.failed.length || report.mobileFailed.length || report.errors.length || report.folderErrors.length || report.exceptions.length) process.exitCode = 1;
} finally {
  try { ws?.close(); } catch {}
  try { chrome.kill(); } catch {}
  await sleep(300);
  try { rmSync(profile, {recursive: true, force: true}); } catch {}
  server.close();
}
