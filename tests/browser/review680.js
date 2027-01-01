// The mouth of a character that speaks, through the real screens.
// Synthetic data only; the LLM is a local mock.
import { setBoardAutoSendConsent } from '/src/core/interactiveBoard.ts';
import { db } from '/src/db/database.ts';
import { useViewerStore } from '/src/store/useViewerStore.ts';
import { openScript, closeScript } from '/src/store/scriptNav.ts';
import { setLanguage } from '/src/i18n/runtime.ts';
import { assetResolver } from '/src/core/assetResolver.ts';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, label, timeout = 12000) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    try { const value = await fn(); if (value) return value; } catch (e) { last = e; }
    await sleep(30);
  }
  throw Error('timeout: ' + label + (last ? ` (${last?.message ?? last})` : ''));
}
const q = (sel) => document.querySelector(sel);
const qa = (sel) => [...document.querySelectorAll(sel)];
const json = (v) => JSON.stringify(v);
const store = () => useViewerStore.getState();
const shoot = async (name) => { window.__shot = name; await waitFor(() => !window.__shot, 'screenshot ' + name); };

const COLORS = { inn: '#8a5a2b', forest: '#1f6b3a', rain: '#34506e', lit: '#c9a227', evening: '#b0603a', night: '#1a2040' };
const HANDS = { rock: '#aa1111', scissors: '#11aa11', paper: '#1111aa' };
/** While the stage moves, Chrome takes a second to write each picture: every one is made once. */
const madeOnce = (make, had = new Map()) => (...how) => { const key = JSON.stringify(how); if (!had.has(key)) had.set(key, make(...how)); return had.get(key); };
const png = madeOnce((...how) => pngOnce(...how)), person = madeOnce((...how) => personOnce(...how));
async function pngOnce(color, w = 320, h = 200) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.fillStyle = color; g.fillRect(0, 0, w, h);
  return new Promise((r) => c.toBlob(r, 'image/png'));
}
async function personOnce(color) {
  const c = document.createElement('canvas');
  c.width = 200; c.height = 600;
  const g = c.getContext('2d');
  g.fillStyle = color; g.beginPath(); g.arc(100, 90, 60, 0, 7); g.fill(); g.fillRect(50, 150, 100, 450);
  return new Promise((r) => c.toBlob(r, 'image/png'));
}
function wav(seconds = 0.5) {
  const rate = 8000, n = Math.floor(rate * seconds), b = new ArrayBuffer(44 + n * 2), v = new DataView(b);
  const s = (o, t) => { for (let i = 0; i < t.length; i += 1) v.setUint8(o + i, t.charCodeAt(i)); };
  s(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); s(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); s(36, 'data'); v.setUint32(40, n * 2, true);
  return new Blob([b], { type: 'audio/wav' });
}

const show = (asset, extra = {}) => ({ op: 'show', asset, ...extra });
const line = (n, speaker, backdrop) => ({ lineId: 'l' + n, speaker, text: `${n}行目の台詞`, audioParts: ['voice.wav'], ...(backdrop ? { backdrop } : {}) });
function script() {
  return {
    background: 'inn',
    cast: {
      narrator: { name: '地の文', slot: 0, voice: 'n' },
      a: { name: 'アリス', slot: 1, voice: 'a', expressions: { normal: 'alice', グー: 'rock', チョキ: 'scissors', パー: 'paper' } },
      b: { name: 'ボブ', slot: 2, voice: 'b', expressions: { normal: 'bob' } },
    },
    initialCast: ['a', 'b'],
    lines: [line(1, 'a'), line(2, 'b', { start: show('forest', { fx: 'fade', ms: 900 }) }), line(3, 'a', { end: { op: 'hide' } }),
      line(4, 'b'), line(5, 'a', { start: { op: 'reset' }, end: show('rain') }), line(6, 'b')],
  };
}
const scene = () => ({ id: 'janken', label: 'アリスとじゃんけんをする', actor: 'a', exitLabel: 'アリスとのじゃんけんを終える', backdrop: 'inn', summary: 'アリスとじゃんけんをして、{tally}だった。', axes: [
  { id: 'time', label: '時間帯', dock: 'left', applyMode: 'confirm', options: [{ id: 'day', label: '通常' }, { id: 'evening', label: '夕方', backdrop: 'evening' }, { id: 'night', label: '夜', backdrop: 'night' }] },
  { id: 'hand', label: 'じゃんけん', dock: 'right', applyMode: 'confirm', versus: true, options: [
    { id: 'rock', label: 'グー', expression: 'グー', beats: ['scissors'] }, { id: 'scissors', label: 'チョキ', expression: 'チョキ', beats: ['paper'] }, { id: 'paper', label: 'パー', expression: 'パー', beats: ['rock'] }] }] });
const world = () => ({ version: 2, scenes: [scene()], axes: [], statusItems: [], boards: [
  { id: 'map', label: '地図', backgroundImage: 'inn', pins: [
    { id: 'woods', label: '森', x: 30, y: 40, stageBackdrop: show('forest', { fx: 'fade', ms: 300 }) },
    { id: 'plain', label: '草原', x: 70, y: 40 }] },
  { id: 'bag', label: '持ち物', kind: 'cards', backgroundImage: '', pins: [], cards: [
    { id: 'lantern', title: 'ランタン', actionText: 'ランタンを使う。', stageBackdrop: show('lit') },
    { id: 'key', title: '壊れた札', actionText: '札を使う。', stageBackdrop: show('lost') }] },
] });

async function seed(id = 'bd') {
  // None is shown while it is taken away: for one that is, nothing would be written any more.
  if (store().activeCartridge) store().closeCartridge(); useViewerStore.setState({ cartridges: [] });
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map((t) => t.clear())));
  const assets = [];
  for (const [name, color] of Object.entries(COLORS)) assets.push({ cartridgeId: id, name, mime: 'image/png', blob: await png(color) });
  assets.push({ cartridgeId: id, name: 'alice', mime: 'image/png', blob: await person('#d66') });
  for (const [name, color] of Object.entries(HANDS)) assets.push({ cartridgeId: id, name, mime: 'image/png', blob: await person(color) });
  assets.push({ cartridgeId: id, name: 'bob', mime: 'image/png', blob: await person('#66d') });
  assets.push({ cartridgeId: id, name: 'voice.wav', mime: 'audio/wav', blob: wav() });
  await db.assets.bulkPut(assets);
  await db.cartridges.put({ id, name: '背景テスト', fileName: 'bd.charx', importedAt: 1, assetCount: assets.length,
    card: { spec: 'chara_card_v3', data: { name: '背景テスト', extensions: { byobu: script(), byobuWorld: world() } } } });
  await store().bootstrap();
  await store().selectCartridge(id);
  await waitFor(() => store().activeCartridge?.id === id && !store().loading, 'work selected');
  await waitFor(() => q('.theatre'), 'theatre');
  await sleep(150);
}

const probe = document.createElement('canvas');
probe.width = probe.height = 1;
/** Name of the image an <img> is really showing, by its colour. */
function nameOfImg(img) {
  if (!img || !img.complete || !img.naturalWidth) return '?';
  const g = probe.getContext('2d', { willReadFrequently: true });
  g.clearRect(0, 0, 1, 1); g.drawImage(img, 0, 0, 1, 1);
  const hex = '#' + [...g.getImageData(0, 0, 1, 1).data].slice(0, 3).map((n) => n.toString(16).padStart(2, '0')).join('');
  return Object.keys(COLORS).find((k) => COLORS[k] === hex) ?? hex;
}
/** The picture of one backdrop layer, if it shows any. */
const pic = (el) => el.querySelector('img');
const layers = () => qa('.theatre > .theatre-backdrop').map((el) => (el.dataset.emptyBg ? '' : nameOfImg(pic(el))));
const settled = (name) => waitFor(() => { const l = layers(); return l.length === 1 && l[0] === name; }, `backdrop "${name}" (now ${json(layers())})`, 6000)
  .then(() => true, () => false);
const players = () => qa('.theatre > button[data-sprite]').length;
const seek = async (index) => { useViewerStore.setState({ stagePosition: { owner: store().activeCartridge, index } }); await sleep(60); };
const dbScript = async () => (await db.cartridges.get('bd')).card.data.extensions.byobu;
const setValue = (el, value) => {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
  Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(el, value);
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
};
const click = (el) => { if (!el) throw Error('missing element to click'); el.click(); };


const drawn = () => qa('.theatre > .theatre-backdrop').filter((e) => (e.dataset.emptyBg || pic(e)?.naturalWidth) && getComputedStyle(e).visibility !== 'hidden');
const names = () => drawn().map((e) => (e.dataset.emptyBg ? '' : nameOfImg(pic(e))));

const noisy = async (color, size) => {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d'); g.fillStyle = color; g.fillRect(0, 0, size, size);
  // Bottom half is noise: a large file that takes real time to decode, with a flat colour on top.
  const d = g.getImageData(0, size / 2, size, size / 2), w32 = new Uint32Array(d.data.buffer);
  let s = 7; for (let i = 0; i < w32.length; i += 1) { s = (s * 1103515245 + 12345) | 0; w32[i] = s | 0xff000000; }
  g.putImageData(d, 0, size / 2);
  return new Promise((r) => c.toBlob(r, 'image/png'));
};

async function scenario(checks, failed) {
  const ok = (name, value, detail = '') => {
    console.log(`step: ${value ? 'ok' : 'NG'} ${name}`);
    if (value) checks.push(name); else failed.push(name + (detail ? ` — ${detail}` : ''));
  };
  const realFetch = window.fetch;
  const asked = [];
  let reply = '「わかった」', llmGate = null, failing = false, finish = 'stop';
  const realGet = db.assets.get.bind(db.assets);
  window.fetch = async (input, init) => {
    if (!String(input?.url ?? input).includes('/mock-llm/')) return realFetch(input, init);
    asked.push(JSON.parse(init.body).messages);
    if (llmGate) await llmGate;
    if (failing) return new Response('no', { status: 500 });
    return new Response(JSON.stringify({ choices: [{ finish_reason: finish, message: { content: reply } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const realHook = store().runEngineHook;
  try {
    setLanguage('ja', { persist: false });
    store().updateLlmConfig({ activePresetId: 'mock', autoSpeak: false, stageTagGuide: false,
      presets: [{ id: 'mock', name: 'Mock', baseUrl: `${location.origin}/mock-llm/v1`, model: 'm', temperature: 0, maxTokens: 64, stream: false, systemPrompt: '', customPrompts: [], phiPrompt: '' }] });
    const pending = () => q('[data-pending-backdrop]')?.dataset.pendingBackdrop ?? null;
    const box = () => q('.byobu-chat-input');
    const woods = { boardId: 'map', itemId: 'woods' };
    const chat = async () => { await seed(); await store().createChatSession(); await waitFor(box, 'chat'); };
    const users = () => store().activeSession.messages.filter((m) => m.role === 'user');
    const idle = () => waitFor(() => !store().chatGenerating, 'reply');
    /** Hold the read of a backdrop image, as a slow disk would. */
    const hold = () => { let open; const gate = new Promise((r) => { open = r; }); db.assets.get = async (...a) => { await gate; return realGet(...a); }; return () => { db.assets.get = realGet; open(); }; };

    const FOREST = '「森」へ移動する。';
    const send = () => click(q('.byobu-chat-send-btn'));
    const said = (s) => (s?.messages ?? []).filter((m) => m.role === 'user').map((m) => m.data);
    /** What a button started may still be reading the chat before it says that it is busy. */
    const tasks = new Set();
    for (const name of ['sendChatMessage', 'regenerateChatMessage', 'swipeChatMessage', 'editChatMessage', 'deleteChatMessage']) {
      const real = store()[name];
      useViewerStore.setState({ [name]: (...a) => { const task = real(...a); tasks.add(task); task.catch(() => {}).finally(() => tasks.delete(task)); return task; } });
    }
    const settledSend = async () => { await sleep(40); await waitFor(() => !tasks.size && !store().chatGenerating, 'reply saved'); await sleep(120); };
    const realPut = db.sessions.put.bind(db.sessions);
    /** Keep the next write of a chat waiting (or let it fail) until released. */
    const slowPut = () => {
      let open, started = false; const gate = new Promise((r) => { open = r; });
      db.sessions.put = (...a) => { delete db.sessions.put; started = true; return db.constructor.waitFor(gate).then((fail) => { if (fail) throw Error('disk full'); return realPut(...a); }); };
      return { started: () => waitFor(() => started, 'write'), release: (fail = false) => open(fail) };
    };
    const stored = async () => (await db.sessions.toArray()).sort((x, y) => x.updatedAt - y.updatedAt);

    const realTts = window.fetch;
    let spoken = [], ttsBroken = false, seconds = 0.6;
    window.fetch = async (input, init) => {
      if (!String(input?.url ?? input).includes('/audio/speech')) return realTts(input, init);
      spoken.push(JSON.parse(init.body).input);
      if (ttsBroken) return new Response('no', { status: 500 });
      return new Response(await wav(seconds).arrayBuffer(), { status: 200, headers: { 'Content-Type': 'audio/wav' } });
    };
    /* Every sound that really starts: which one it is follows from its length. */
    const heard = []; const live = new Set();
    const realStart = AudioBufferSourceNode.prototype.start, realStop = AudioBufferSourceNode.prototype.stop;
    AudioBufferSourceNode.prototype.start = function (at, from = 0, length) {
      if (this.buffer && this.buffer.length > 1) {
        const it = { name: NAMES[Math.round(this.buffer.duration * 10)] ?? `?${this.buffer.duration.toFixed(2)}`, from: +from.toFixed(2), length: +(length ?? this.buffer.duration).toFixed(2), t: performance.now() };
        heard.push(it); live.add(it); this.__it = it; this.addEventListener('ended', () => { live.delete(it); it.end = performance.now(); });
      }
      return arguments.length > 2 ? realStart.call(this, at, from, length) : realStart.call(this, at);
    };
    AudioBufferSourceNode.prototype.stop = function (...a) { if (this.__it) this.__it.stopped = true; return realStop.apply(this, a); };
    const NAMES = { 20: 'open', 25: 'call', 9: 'actorWin', 11: 'actorLose', 13: 'draw', 17: 'leave', 6: 'tts' };
    const names = () => heard.map((h) => h.name + (h.name === 'call' ? (h.from ? ':pon' : ':janken') : '')).join(' ');
    const forget = () => { heard.length = 0; };
    const hush = async () => { await waitFor(() => !live.size, 'silence', 9000); await sleep(60); };

    const { useWorldScene, leaveScene } = await import('/src/store/worldScene.ts');
    const { useSceneVoice, setSceneVoice } = await import('/src/store/sceneVoice.ts');
    const { useChatVoice } = await import('/src/store/chatVoice.ts');
    const { ttsClient } = await import('/src/core/ttsClient.ts');
    void leaveScene;
    const VOICES = { open: { audio: 'v-open' }, ready: { audio: 'v-call', endMs: 700 }, call: { audio: 'v-call', startMs: 1750 }, actorWin: { audio: 'v-win' }, actorLose: { audio: 'v-lose' }, draw: { audio: 'v-draw' }, leave: { audio: 'v-leave' } };
    const lengths = { 'v-open': 2, 'v-call': 2.5, 'v-win': 0.9, 'v-lose': 1.1, 'v-draw': 1.3, 'v-leave': 1.7 };
    const voiced = async (voices = VOICES, change = () => {}) => {
      await seed(); const rec = await db.cartridges.get('bd');
      if (voices) rec.card.data.extensions.byobuWorld.scenes[0].voices = structuredClone(voices);
      rec.assetCount += Object.keys(lengths).length; change(rec); await db.cartridges.put(rec);
      await db.assets.bulkPut(Object.entries(lengths).map(([name, s]) => ({ cartridgeId: 'bd', name, mime: 'audio/wav', blob: wav(s) })));
      await store().selectCartridge('bd'); await sleep(150);
    };
    const talk = async () => { store().setChatMode(true); await waitFor(box, 'composer'); await store().createChatSession('c'); await sleep(80); };
    const inScene = () => q('[data-world-scene]');
    const actor = () => q('.byobu-scene-actor[data-on="true"]')?.dataset.picture ?? null;
    const option = (id) => q(`[data-scene-option="${id}"]`);
    const enter = async () => { useViewerStore.setState({ viewMode: 'char_portrait', activeCharSlot: 1 }); await sleep(120); click(await waitFor(() => q('[data-scene-enter]'), 'door')); await waitFor(inScene, 'scene'); };
    let draws = 0;
    const draw = (value) => { crypto.getRandomValues = (a) => { if (a.length === 1 && a instanceof Uint32Array) { draws += 1; a[0] = Math.floor(value * 2 ** 32); return a; } return Crypto.prototype.getRandomValues.call(crypto, a); }; };
    const undraw = () => { delete crypto.getRandomValues; };
    const shown = () => waitFor(() => useWorldScene.getState().open?.play.drawn, 'hands');
    const round = async (hand, value) => { click(option(hand)); await sleep(40); draw(value); click(q('[data-scene-confirm]')); try { await shown(); } finally { undraw(); } await sleep(30); };
    const leave = () => click(q('[data-scene-leave]'));

    const reports = (on) => store().updateLlmConfig({ ...store().llmConfig, sceneReports: on });
    const heardTts = () => heard.filter((h) => h.name === 'tts');
    const LONG = { ...VOICES, ready: { audio: 'v-call' } };
    const open = () => useWorldScene.getState().open;
    const audios = []; const play = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function () { audios.push(this); return play.call(this); }; const sounding = () => audios.filter((a) => !a.paused && !a.ended).length;
    const materials = async () => { if (!q('.material-pane')) click(await waitFor(() => qa('button').find((b) => b.title === '素材管理' && !b.disabled), 'materials')); return waitFor(() => q('.material-pane [data-asset-name="v-call"]'), 'material list'); };
    const tryIt = () => qa('.material-pane [data-asset-name="v-call"] button').find((b) => /：v-call$/.test(b.getAttribute('aria-label')) && /試聴|停止/.test(b.textContent));

    const slowSound0 = (name) => { let go; const gate = new Promise((r) => { go = r; }); const load = assetResolver.loadUrl.bind(assetResolver); assetResolver.loadUrl = async (n) => { if (n === name) await gate; return load(n); }; return () => { delete assetResolver.loadUrl; go(); }; };
    /** A player of the browser, as in the dialogs that replace a material. */
    const native = document.createElement('audio'); native.controls = true; native.src = URL.createObjectURL(wav(8)); document.body.append(native);
    const listen = async () => { native.currentTime = 0; await native.play(); await sleep(60); };

    const bubbles = () => qa('.byobu-chat-bubble'); const msgs = () => store().activeSession.messages; const texts = () => msgs().map((m) => m.data).join('|');
    const inDb = async () => (await db.sessions.get(store().activeSession.id)); const same = async () => json((await inDb()).messages) === json(msgs());
    const tool = async (n, sel) => { const b = bubbles()[n]; if (!b.querySelector('.byobu-chat-tools')) click(b.querySelector('[data-chat-tools]')); await sleep(40); return bubbles()[n].querySelector(sel); };
    const say = async (text, answer, how = 'stop') => { reply = answer; finish = how; await store().sendChatMessage(text, null); finish = 'stop'; await settledSend(); };
    const guide = (on) => store().updateLlmConfig({ ...store().llmConfig, stageTagGuide: on });

    const newChat = async (...talkOf) => { await talk(); for (const [a, b, how] of talkOf) await say(a, b, how); };
    const other = async (change) => { const s = await inDb(); change(s); await db.sessions.put(s); };
    let said0 = false; const refused = async () => { said0 = await waitFor(() => store().error?.includes('ほかの画面'), 'refusal', 3000).then(() => true, () => false); store().clearNotice(); };
    const four = () => newChat(['一', 'アリス「1」'], ['二', 'アリス「2」']);

    /** Holds the chat list back that is read once a change has been written. */
    const slowList = () => {
      let open; const gate = new Promise((r) => { open = r; }), real = db.sessions.where; let waiting = false;
      db.sessions.where = function (...a) {
        const clause = real.apply(this, a), equals = clause.equals.bind(clause);
        clause.equals = (v) => { const rows = equals(v), sort = rows.sortBy.bind(rows); rows.sortBy = async (k) => { const list = await sort(k); if (waiting) return list; waiting = true; await gate; return list; }; return rows; };
        return clause;
      };
      return { reached: () => waitFor(() => waiting, 'written'), release: () => { db.sessions.where = real; open(); } };
    };

    const settle = async () => { await waitFor(() => !tasks.size && !store().chatGenerating, 'settled'); await sleep(150); };
    const field = (sel) => waitFor(() => q(sel), sel);
    const askedText = (n = -1) => asked.at(n)?.map((m) => m.content).join('\n') ?? '';
    const errorSays = (s) => !!store().error?.includes(s);
    const SECRET = '秘密の合言葉', MASK = '伏せ字';
    const ask = async (text) => { asked.length = 0; await sleep(40); setValue(box(), text); await sleep(30); click(q('.byobu-chat-send-btn')); await settle(); };
    const held = (text) => !asked.length && box().value === text;
    const clean = () => { store().clearNotice(); store().setComposerText(''); };
    const realCart = db.cartridges.put.bind(db.cartridges);
    /** The next write of a work waits, and then fails. */
    const failLate = (table, real) => {
      let open, started = false; const gate = new Promise((r) => { open = r; });
      table.put = () => { delete table.put; started = true; return db.constructor.waitFor(gate).then(() => { throw Error('disk full'); }); };
      void real; return { started: () => waitFor(() => started, 'write'), release: () => open() };
    };
    const failOnce = (table) => { table.put = () => { delete table.put; return Promise.reject(Error('disk full')); }; };

    const fill = (el, value) => { const proto = el instanceof HTMLSelectElement ? HTMLSelectElement : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement; Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(el, value); el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true })); };
    const button = (text, root = document) => [...root.querySelectorAll('button')].find((b) => b.textContent.trim().includes(text) && !b.disabled);
    const give = (input, ...files) => { const dt = new DataTransfer(); files.forEach((f) => dt.items.add(f)); input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true })); };
    const realConfirm = window.confirm;

    const FACE = { angry: '#ff0000', sad: '#0000ff', happy: '#00ff00', blush: '#ff00ff', surprised: '#ffff00' };
    /** A body with a grey head; a face is only the head, twice as large as the frame of the body. */
    const figure = madeOnce(async (body, head = '#888888', only = false, k = 1) => { const c = document.createElement('canvas'); c.width = 200 * k; c.height = 600 * k; const g = c.getContext('2d'); g.scale(k, k); g.fillStyle = head; g.beginPath(); g.arc(100, 90, 60, 0, 7); g.fill(); if (!only) { g.fillStyle = body; g.fillRect(50, 150, 100, 450); } return new Promise((x) => c.toBlob(x, 'image/png')); });
    const faceFile = async (key, name = `${key}.png`) => new File([await figure('', FACE[key], true, 2)], name, { type: 'image/png' });
    const at = (img, x, y) => { const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; const g = c.getContext('2d'); g.drawImage(img, 0, 0); return '#' + [...g.getImageData(Math.floor(c.width * x), Math.floor(c.height * y), 1, 1).data].slice(0, 3).map((n) => n.toString(16).padStart(2, '0')).join(''); };
    const onStage = () => q('.theatre > button[data-stage-slot="1"] img'); const looksLike = async (head, body) => waitFor(() => { const i = onStage(); return i?.complete && i.naturalWidth && at(i, 0.5, 0.15) === head && at(i, 0.5, 0.7) === body; }, 'picture', 4000).then(() => true, () => false); const seen = () => { const i = onStage(); return json([q('.theatre > button[data-stage-slot="1"]')?.dataset.sprite, i?.naturalWidth && [at(i, 0.5, 0.15), at(i, 0.5, 0.7), i.naturalWidth]]); };
    const cast = () => store().activeCartridge.card.data.extensions.byobu.cast.a;
    const dress = async (more = () => {}) => { await voiced(VOICES, (rec) => { const b = rec.card.data.extensions.byobu; b.cast.a.expressions = { normal: 'aki_standing_normal.png' }; b.cast.a.outfits = { 制服: 'aki_uniform_standing_normal.png' }; delete b.cast.a.sprites; rec.card.data.extensions.byobuWorld.scenes = []; rec.card.data.extensions.byobuWorld.boards = []; rec.assetCount += 2; more(b); });
      await db.assets.bulkPut([{ cartridgeId: 'bd', name: 'aki_standing_normal.png', mime: 'image/png', blob: await figure('#101010') }, { cartridgeId: 'bd', name: 'aki_uniform_standing_normal.png', mime: 'image/png', blob: await figure('#c0c0c0', '#777777') }]); await assetResolver.refresh('bd'); store().setChatMode(false); await seek(0); };
    const studio = async (preset, tab) => { store().setImageGenOpen(true); await waitFor(() => q('[data-image-gen-modal]'), 'studio'); fill(q('[data-imggen-preset-select]'), preset); await sleep(80); if (tab) { click(qa('[data-image-gen-modal] [role=tab]').find((b) => b.textContent.includes(tab))); await sleep(120); } }, closeStudio = async () => { store().setImageGenOpen(false); await sleep(80); };
    const pickBase = async (name) => { const sel = await waitFor(() => qa('[data-image-gen-modal] label').find((l) => l.textContent.includes('ベース立ち絵'))?.querySelector('select'), 'base'); await waitFor(() => [...sel.options].some((o) => o.value === name), name); fill(sel, name); await sleep(150); };
    const adopt = async () => { click(button('選択した差分を人物へ一括登録')); await waitFor(() => /一括登録しました/.test(q('[data-image-gen-modal]').textContent) || q('[data-image-gen-modal] .llm-settings-error'), 'adopted'); await sleep(100); };
    const batchInput = () => q('[data-image-gen-modal] input[type=file][multiple]');
    const { applyLook } = await import('/src/core/appearance.ts'); const wear = async (index, look, actor = 'a') => { const base = structuredClone(store().activeCartridge.card.data.extensions.byobu); await store().saveLook(index, actor, look, 'line', base); await seek(index); await sleep(100); }; void applyLook;
    const manager = async () => { click(await waitFor(() => qa('button').find((b) => /人物管理/.test(b.textContent + b.title + (b.getAttribute('aria-label') ?? '')) && !b.disabled), 'manager button')); await waitFor(() => q('[data-cast-manager]'), 'manager'); await sleep(150); };
    const edit = async () => { await manager(); click(qa('[data-cast-manager] button').find((b) => /編集/.test(b.textContent))); await waitFor(() => dropBox(), 'form'); };
    const dropBox = () => q('[data-cast-dropzone="normal"] input[type=file]');
    const saved = () => waitFor(() => q('[data-cast-manager]')?.dataset.mode === 'list' || q('[data-cast-saved]'), 'saved', 6000).then(() => true, () => false);
    const save = async () => { click(q('[data-cast-manager] form button[type=submit]')); const done = await saved(); if (done) click(q('[data-cast-head-close]')); await sleep(200); return done; };
    const names659 = async () => (await db.assets.where('cartridgeId').equals('bd').primaryKeys()).map((k) => k[1]);

    /* ---------- a character stays open after it was saved ---------- */
    const { held: still, HEADROOM } = await import('/src/core/liveSprite.ts'); const EYE = { half: '#ffa500', closed: '#00ffff' };
    /** Eyes: a bar where the head is; opaque, twice the size of the frame. */
    const eyeFile = async (state, name, color = EYE[state], big = state === 'closed' ? 34 : 14) => { const c = document.createElement('canvas'); c.width = 400; c.height = 1200; const g = c.getContext('2d'); g.scale(2, 2); g.fillStyle = color; g.fillRect(60, 90 - big / 2, 80, big); return new File([await new Promise((x) => c.toBlob(x, 'image/png'))], name, { type: 'image/png' }); };
    const alive = () => q('.theatre > button[data-stage-slot="1"] canvas.live-sprite'); const px = (c, x, y) => { const d = c.getContext('2d').getImageData(Math.floor(c.width * x), Math.floor(c.height * (y + HEADROOM) / (1 + HEADROOM)), 1, 1).data; return d[3] < 200 ? '-' : '#' + [...d].slice(0, 3).map((n) => n.toString(16).padStart(2, '0')).join(''); };
    const alike = (a, b) => /^#/.test(a) && a.match(/\w\w/g).every((v, i) => Math.abs(parseInt(v, 16) - parseInt(b.match(/\w\w/g)[i], 16)) < 14); const eyesAre = (color) => waitFor(() => { const c = alive(); return c && onStage().dataset.live && alike(px(c, 0.5, 0.15), color); }, color, 4000).then(() => true, () => false); const eyesNow = () => json([alive() && px(alive(), 0.5, 0.15), onStage()?.dataset.live]);
    const topOf = (c) => { const { data } = c.getContext('2d').getImageData(Math.floor(c.width / 2), 0, 1, c.height); for (let i = 3, y = 0; i < data.length; i += 4, y++) if (data[i] > 128) return y / c.height; return 1; };
    void eyesAre; void eyesNow; void eyeFile;
    const knob = (n) => q(`[data-motion-fields] [data-motion="${n}"]`), footer = () => q('.cast-form-footer')?.textContent ?? '', form = () => q('[data-cast-manager]')?.dataset.mode, section = async () => { q('[data-cast-motion-section]').open = true; await sleep(250); };
    const saveOn = async () => { click(q('[data-cast-save]')); await waitFor(() => !q('[data-cast-save]')?.disabled && (q('[data-cast-saved]') || form() === 'list'), 'saved'); await sleep(120); };

    /* ---------- mouths are taken in by their names ---------- */
    const LIP = { slight: '#00aaaa', open: '#00ff00', round: '#aa00aa' }, HEAD = '#888888', mouths = await import('/src/core/mouth.ts');
    /** A bar where the mouth is, in the frame of the picture. */
    const lipFile = async (state, name) => { const c = document.createElement('canvas'); c.width = 400; c.height = 1200; const g = c.getContext('2d'); g.fillStyle = LIP[state]; g.fillRect(150, 210, 100, 50); return new File([await new Promise((r) => c.toBlob(r, 'image/png'))], name, { type: 'image/png' }); };
    const files680 = async (key) => Promise.all(['slight', 'open', 'round'].map((s, n) => lipFile(s, `aki_${key}_lip${n + 1}.png`)));
    /** Something like a voice: syllables, dark ones between them, and a rest in the middle. */
    const speech = (seconds = 3) => { const rate = 24000, n = rate * seconds, b = new ArrayBuffer(44 + n * 2), v = new DataView(b), s = (o, t) => { for (let k = 0; k < t.length; k++) v.setUint8(o + k, t.charCodeAt(k)); };
      s(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); s(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); s(36, 'data'); v.setUint32(40, n * 2, true);
      for (let k = 0; k < n; k++) { const t = k / rate, quiet = (t > 1.2 && t < 1.8) || t > seconds - 0.4, one = Math.floor(t * 5), loud = Math.max(0, Math.sin(((t * 5) % 1) * Math.PI)) ** 0.7, f = (hz) => Math.sin(2 * Math.PI * hz * t); const x = quiet ? 0 : loud * (one % 3 === 2 ? 0.5 * f(300) + 0.08 * f(700) : 0.25 * f(250) + 0.35 * f(800) + 0.25 * f(2200)); v.setInt16(44 + k * 2, x * 24000, true); }
      return new Blob([b], { type: 'audio/wav' }); };
    await dress(); await edit(); give(dropBox(), ...(await files680('normal'))); await sleep(250);
    const chips = () => qa('[data-cast-blinks="normal"] [data-blink]').map((b) => b.dataset.blink).join(); ok('pictures of a mouth are told by their names, and are no expressions', chips() === 'slight,open,round' && !/lip/.test(json(Object.keys(cast().expressions))), chips()); ok('one is told how to name them', /_lip2/.test(q('[data-cast-lip-hint]').textContent));
    await saveOn(); ok('they are saved with the picture they go on', ['1', '2', '3'].every((n) => cast().faces?.includes(`aki_standing_normal_lip${n}.png`)) && (await names659()).filter((n) => /_lip/.test(n)).length === 3, json(cast().faces));
    await section(); await waitFor(() => q('[data-motion="try-mouth"]'), 'try'); const view = () => q('[data-motion-view] canvas'); await waitFor(() => view() && q('[data-motion-view] img').dataset.live, 'preview'); await sleep(500);
    still.breath = 0; still.blink = 0; still.pose = {}; const tried = new Set(); const near680 = (set, want) => [...set].some((c) => alike(c, want));
    for (let n = 0; n < 4 && !['open', 'slight', 'round'].every((k) => near680(tried, LIP[k])); n += 1) { await waitFor(() => !q('[data-motion="try-mouth"]').disabled, 'try again'); q('[data-motion="try-mouth"]').click(); for (const end = performance.now() + 2600; performance.now() < end;) { await new Promise((r) => requestAnimationFrame(r)); tried.add(px(view(), 0.5, 0.195)); } }
    ok('the mouth can be tried without a voice', near680(tried, LIP.open) && near680(tried, LIP.slight) && near680(tried, LIP.round), json([...tried].slice(0, 12))); await shoot('form');
    fill(knob('mouth'), '0'); await sleep(120); ok('at none it cannot be tried', q('[data-motion="try-mouth"]').disabled); fill(knob('mouth'), '1'); await sleep(80); click(q('[data-cast-cancel]')); await waitFor(() => form() === 'list', 'list'); click(q('[data-cast-head-close]')); await sleep(150);

    /* ---------- in the play ---------- */
    const withLips = async (more = () => {}) => { await dress((b) => { b.cast.a.expressions.happy = 'aki_standing_happy_patch.png'; b.cast.a.faces = ['aki_standing_normal.png', ...[1, 2, 3].map((n) => `aki_standing_normal_lip${n}.png`)]; b.lines = [{ lineId: 'x1', speaker: 'a', text: 'はい', audioParts: ['lips.wav'] }, { lineId: 'x2', speaker: 'b', text: 'うん', audioParts: ['lips.wav'] }]; more(b); });
      await db.assets.bulkPut([{ cartridgeId: 'bd', name: 'lips.wav', mime: 'audio/wav', blob: speech() }, { cartridgeId: 'bd', name: 'aki_standing_happy_patch.png', mime: 'image/png', blob: await faceFile('happy') }, ...(await Promise.all(['slight', 'open', 'round'].map(async (s, n) => ({ cartridgeId: 'bd', name: `aki_standing_normal_lip${n + 1}.png`, mime: 'image/png', blob: await lipFile(s, 'x') }))))]); await assetResolver.refresh('bd'); await store().selectCartridge('bd'); await seek(0); await waitFor(() => alive() && onStage().dataset.live, 'figure'); await sleep(500); };
    const mouthNow = () => px(alive(), 0.5, 0.195), shapeNow = () => { const c = mouthNow(); return c === '-' ? '-' : Object.keys(LIP).find((s) => alike(c, LIP[s])) ?? (alike(c, HEAD) ? 'shut' : '~'); }, towards = new Set();
    const record = async (ms) => { const out = [], from = performance.now(); while (performance.now() - from < ms) { await new Promise((r) => requestAnimationFrame(r)); if (alive()) { out.push([performance.now() - (heard.at(-1)?.t ?? Infinity), shapeNow()]); towards.add(mouthNow()); } } return out; };
    await withLips(); heard.length = 0; click(q('[data-cast-play]')); await waitFor(() => heard.length, 'voice'); const own680 = await record(3100), in680 = (a, b) => new Set(own680.filter(([t]) => t > a && t < b).map(([, s]) => s));
    // A little open is short between two others, and not all of it is seen: at least half.
    const half = [...towards].some((c) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(String(c).slice(i, i + 2), 16)); return r < 40 && g > 120 && b > 80; }); ok('she speaks: a little open, open and rounded', half && ['open', 'round'].every((s) => in680(0, 1200).has(s)), json([[...towards].slice(0, 20), [...in680(0, 1200)]])); ok('shut while the voice rests, and open again behind it', [...in680(1420, 1690)].join() === 'shut' && in680(1900, 2500).has('open'), json([[...in680(1420, 1690)], [...in680(1900, 2500)]])); await waitFor(() => heard.length > 1, 'the other', 8000); const his = await record(1500); ok('and stays shut while someone else speaks', his.slice(5).every(([, s]) => s === 'shut'), json([...new Set(his.map(([, s]) => s))])); store().clearScene(); await sleep(150);

    heard.length = 0; await seek(0); click(q('[data-cast-play]')); await waitFor(() => heard.length, 'voice'); await sleep(500); click(q('[data-cast-play]')); await sleep(250); const held680 = await record(500); click(q('[data-cast-play]')); await sleep(60); const on = await record(500); ok('held up, the mouth shuts; then it goes on', held680.every(([, s]) => s === 'shut') && on.some(([, s]) => s !== 'shut'), json([[...new Set(held680.map(([, s]) => s))], [...new Set(on.map(([, s]) => s))]])); await sleep(100); store().clearScene(); await sleep(120); const after = await record(300); ok('stopped, it shuts at once', after.slice(4).every(([, s]) => s === 'shut'), json([...new Set(after.map(([, s]) => s))]));

    await withLips((b) => { b.cast.a.motion = { mouth: 0 }; }); heard.length = 0; click(q('[data-cast-play]')); await waitFor(() => heard.length, 'voice'); const none = await record(900); ok('a character may be told not to move its mouth', none.every(([, s]) => s === 'shut'), json([...new Set(none.map(([, s]) => s))])); store().clearScene(); await sleep(100);
    await withLips((b) => { b.lines[0].lineLooks = { a: { expression: 'happy' } }; }); heard.length = 0; click(q('[data-cast-play]')); await waitFor(() => heard.length, 'voice'); await sleep(300); const other680 = new Set(); for (const end = performance.now() + 900; performance.now() < end;) { await new Promise((r) => requestAnimationFrame(r)); other680.add(px(alive(), 0.5, 0.195)); } ok('an expression that has no mouth of its own is not given that of another', [...other680].every((c) => alike(c, FACE.happy)), json([...other680].slice(0, 6))); store().clearScene(); await sleep(100);

    /* ---------- another expression while the mouth is open ---------- */
    await withLips((b) => { b.lines[1] = { lineId: 'x2', speaker: 'a', text: 'ええ', audioParts: ['lips.wav'], lineLooks: { a: { expression: 'happy' } } }; });
    const dark = [], corner = () => { const c = alive(); return c ? c.getContext('2d').getImageData(3, Math.floor(c.height * 0.5), 1, 1).data[3] : 0; }; let opened = 0;
    for (let n = 0; n < 6; n += 1) { await seek(0); await sleep(350); heard.length = 0; click(q('[data-cast-play]')); await waitFor(() => heard.length, 'voice'); for (const end = performance.now() + 1000; performance.now() < end && shapeNow() !== 'open';) await new Promise((r) => requestAnimationFrame(r)); if (shapeNow() === 'open') opened += 1;
      useViewerStore.setState({ stagePosition: { owner: store().activeCartridge, index: 1 } }); for (const end = performance.now() + 450; performance.now() < end;) { await new Promise((r) => requestAnimationFrame(r)); const a = corner(); if (a) dark.push(a); } store().clearScene(); await sleep(100); }
    ok('nothing is laid over the figure when its expression changes while the mouth is open', opened === 6 && !dark.length, json([opened, dark.slice(0, 12)]));
    // The next picture takes long to arrive, but what its mouth is like is known already.
    { const { LiveSprite } = await import('/src/core/liveSprite.ts'), draw = LiveSprite.prototype.draw; let mine; LiveSprite.prototype.draw = function (plan) { if (this.key === 'bd:a') mine = this; draw.call(this, plan); }; await seek(0); await sleep(400);
      const hush = mouths.speaks({ who: 'bd:a', speech: () => ({ open: new Float32Array(600).fill(1), dark: new Uint8Array(600), hiss: new Uint8Array(600), breaks: [] }), at: () => 1 }); await sleep(300); const before = [shapeNow(), corner()], early = [];
      for (const lips of [[], [null, null, null]]) { mine.talk('not here yet', lips); for (let n = 0; n < 8; n += 1) { await new Promise((r) => requestAnimationFrame(r)); early.push([shapeNow(), corner()]); } }
      ok('until the next picture is there, the one that is seen goes on speaking, and is not darkened', json(before) === '["open",0]' && early.every((e) => json(e) === '["open",0]'), json([before, early])); hush(); LiveSprite.prototype.draw = draw; await sleep(150); }

    /* ---------- in a scene, and in a chat ---------- */
    await withLips(); const { sayInScene, stopSceneVoice } = await import('/src/store/sceneVoice.ts'), { playChatLines, stopChatVoice } = await import('/src/store/chatVoice.ts'); heard.length = 0; void sayInScene('try', { workId: 'bd', id: 'a' }, [() => ({ audio: 'lips.wav' })], undefined, true); await waitFor(() => heard.length, 'scene voice'); const scene680 = await record(900); stopSceneVoice(); ok('the voice of a scene moves it as well', scene680.some(([, s]) => s === 'open'), json([...new Set(scene680.map(([, s]) => s))])); await sleep(150);
    { const mock = window.fetch; window.fetch = async (input, init) => (String(input?.url ?? input).includes('/audio/speech') ? new Response(await speech().arrayBuffer(), { status: 200, headers: { 'Content-Type': 'audio/wav' } }) : mock(input, init)); heard.length = 0; playChatLines('k', [{ line: 0, voice: 'a', text: 'ねえ、' + Date.now(), speaker: 'a' }]); await waitFor(() => heard.length, 'chat voice'); const chat680 = await record(900); stopChatVoice(); window.fetch = mock; ok('and so does one that is made for a chat', chat680.some(([, s]) => s === 'open'), json([...new Set(chat680.map(([, s]) => s))])); }
    ok('nobody is said to speak then', !mouths.isSpeaking('bd:a')); void ttsClient;

    /* ---------- one shape grows out of the other ---------- */
    { const SKIN = HEAD, drawn = async (rx, ry) => { const c = document.createElement('canvas'); c.width = 400; c.height = 1200; const g = c.getContext('2d'); g.fillStyle = SKIN; g.fillRect(156, 195, 88, 80); g.fillStyle = '#ff0000'; g.beginPath(); g.ellipse(200, 235, rx, ry, 0, 0, 7); g.fill(); return new Promise((r) => c.toBlob(r, 'image/png')); };
      await withLips(); await db.assets.bulkPut(await Promise.all([[28, 7], [36, 22], [12, 13]].map(async ([rx, ry], n) => ({ cartridgeId: 'bd', name: `aki_standing_normal_lip${n + 1}.png`, mime: 'image/png', blob: await drawn(rx, ry) })))); assetResolver.invalidate(); await assetResolver.refresh('bd'); await store().selectCartridge('bd'); await seek(0); await waitFor(() => alive() && onStage().dataset.live, 'figure'); await sleep(700);
      still.breath = 0; still.blink = 0; still.pose = {}; let moment = 0; const open = new Float32Array(60).fill(0.7), dark = new Uint8Array(60); open.fill(0, 0, 10); open.fill(0, 50); dark.fill(1, 30, 50);
      const hush = mouths.speaks({ who: 'bd:a', speech: () => ({ open, dark, hiss: new Uint8Array(60), breaks: [30] }), at: () => moment }), seen682 = [];
      for (let f = 6; f < 56; f += 1) { moment = f / 60 - 0.03; for (let n = 0; n < 12; n += 1) await new Promise((r) => requestAnimationFrame(r)); const c = alive(), g = c.getContext('2d'), k = c.width / 400, top = 64 / 1216, y = Math.round(((235 / 1200 + top) / (1 + top)) * c.height), row = g.getImageData(0, y, c.width, 1).data, col = g.getImageData(Math.round(200 * k), 0, 1, c.height).data, red = (d, i) => d[4 * i] - d[4 * i + 1] > 110;
        const runs = (d) => { let n = 0, on = 0; for (let i = 0; i < d.length / 4; i += 1) { if (red(d, i)) { on += 1; if (i === 0 || !red(d, i - 1)) n += 1; } } return [n, on / k]; }; seen682.push([f, ...runs(row), ...runs(col)].map((v) => Math.round(v))); }
      hush(); still.breath = still.blink = still.pose = null; assetResolver.invalidate(); const wide682 = seen682.filter(([f]) => f >= 15 && f <= 44).map((r) => r[2]), sizes = new Set(wide682.filter((v) => v > 28 && v < 68)); ok('from open to rounded the mouth grows narrower, frame by frame', sizes.size >= 3 && wide682.every((v, i) => !i || v <= wide682[i - 1] + 1) && wide682[0] > 66 && wide682.at(-1) < 28, json(wide682));
      ok('there is one mouth all the while', seen682.every((r) => r[1] <= 1 && r[3] <= 1), json(seen682.filter((r) => r[1] > 1 || r[3] > 1))); const ends = seen682.filter(([f]) => f >= 44).map((r) => r[4]); ok('it shuts by getting flat', ends.some((v) => v > 2 && v < 18) && ends.at(-1) === 0 && ends.every((v, i) => !i || v <= ends[i - 1] + 1), json(ends)); }

    /* ---------- the request for such pictures ---------- */
    { await withLips(); await studio('external_assistant', '表情'); const kind = q('[data-batch-kind]'); fill(kind, 'lips'); await sleep(200); const asks = () => q('[data-art-brief="lips"] [data-brief-output]')?.value ?? '', boxes = () => qa('[data-lip-picture]'), copied = []; ok('one that has a mouth already is not chosen, the first of the others is', boxes().length > 1 && boxes().filter((b) => b.checked).length === 1 && !boxes().find((b) => b.dataset.lipPicture === 'aki_standing_normal.png').checked, json(boxes().map((b) => [b.dataset.lipPicture, b.checked])));
      for (const b of boxes()) if (!b.checked) { click(b); await sleep(60); } const all = boxes().length; ok('three are asked for of every picture', asks().includes(`計${all * 3}枚`) && asks().includes('円唇') && asks().includes('RGB値'), asks()); await shoot('lip-brief');
      const clip = Object.getOwnPropertyDescriptor(navigator, 'clipboard'); Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (s) => { copied.push(s); } } }); click(q('[data-art-brief="lips"] [data-copy-brief]')); await sleep(150); ok('it is copied as it is shown', copied.length === 1 && copied[0] === asks(), json(copied)); if (clip) Object.defineProperty(navigator, 'clipboard', clip); else delete navigator.clipboard;
      ok('the mouth can be cut out first, and what comes back is taken in there', !!q('[data-cut-first]')?.checked && !!(await waitFor(() => q('[data-oval="0"]'), 'oval')) && !!q('[data-cut-copy]') && !!button('口パク差分を取り込む'), q('[data-lip-brief]')?.textContent);
      for (const b of boxes()) { click(b); await sleep(60); } ok('with none chosen nothing can be copied', q('[data-art-brief="lips"] [data-copy-brief]').disabled); fill(q('[data-batch-kind]'), 'blink'); await sleep(120); ok('the request for blinks is still there', !!q('[data-art-brief="blink"]') && !q('[data-lip-brief]')); fill(q('[data-batch-kind]'), 'expressions'); await sleep(80); await closeStudio(); }

    /* ---------- a whole head instead of a mouth ---------- */
    { const { patchOf } = await import('/src/core/liveSprite.ts'), made = async (wide) => { const c = document.createElement('canvas'); c.width = 400; c.height = 1200; const g = c.getContext('2d'); g.fillStyle = HEAD; g.fillRect(200 - wide / 2, 190, wide, 90); g.fillStyle = '#ff0000'; g.beginPath(); g.ellipse(200, 235, 16, 9, 0, 0, 7); g.fill(); return patchOf(await new Promise((r) => c.toBlob(r, 'image/png')), true); };
      const small = await made(70), large = await made(240), wide = [await made(112), await made(136)]; ok('its width is that of what is painted, not of the clear edge around it', !!wide[0].rim && wide[1].rim === null, json(wide.map((p) => p.rim))); ok('nothing is stretched in a picture as wide as a head', !!small.rim && large.rim === null && !large.lips && small.lips.height === small.picture.height, json([small.rim, large.rim])); }

    /* ---------- how much of it is seen never grows; one that cannot be measured stops the stretching of all ---------- */
    { const lip = async (draw) => { const c = document.createElement('canvas'); c.width = 400; c.height = 1200; draw(c.getContext('2d')); return new Promise((r) => c.toBlob(r, 'image/png')); }, patch = (mouth, x = 200, ry = 22) => lip((g) => { g.fillStyle = '#ffee00'; g.fillRect(156, 200, 88, 900); if (mouth) { g.fillStyle = '#c00000'; g.beginPath(); g.ellipse(x, 235, 30, ry, 0, 0, 7); g.fill(); } });
      const put = async (blobs) => { await withLips(); await db.assets.bulkPut(blobs.map((blob, n) => ({ cartridgeId: 'bd', name: `aki_standing_normal_lip${n + 1}.png`, mime: 'image/png', blob }))); assetResolver.invalidate(); await assetResolver.refresh('bd'); await store().selectCartridge('bd'); await seek(0); await waitFor(() => alive() && onStage().dataset.live, 'figure'); await sleep(700); still.breath = 0; still.blink = 0; still.pose = {}; };
      const frames = async (n = 14) => { for (let i = 0; i < n; i += 1) await new Promise((r) => requestAnimationFrame(r)); }, column = (x) => { const c = alive(), k = c.width / 400, d = c.getContext('2d').getImageData(Math.round(x * k), 0, 1, c.height).data; return [k, (test) => { let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 20 && test(d[i], d[i + 1], d[i + 2])) n += 1; return n / k; }]; }, tall = [];
      for (const mouth of [false, true]) { await put([await patch(mouth), await patch(mouth), await patch(mouth)]); still.mouth = 2; await frames(); const [k, count] = column(162); tall.push([mouth, k, count((r, g, b) => r > 120 && g > 110 && b < 110)]); still.mouth = null; }
      ok('it covers no more of the figure than it was drawn to', tall.every(([, k, n]) => Math.abs(n - 900) <= 2 / k), json(tall));
      await put([await patch(true, 200, 9), await patch(true), await patch(false)]); let moment = 0; const open = new Float32Array(60).fill(0.7); open.fill(0, 30); const hush = mouths.speaks({ who: 'bd:a', speech: () => ({ open, dark: new Uint8Array(60), hiss: new Uint8Array(60), breaks: [] }), at: () => moment }), high = [];
      for (let f = 24; f < 38; f += 1) { moment = f / 60 - 0.03; await frames(12); const [, count] = column(200); high.push(Math.round(count((r, g, b) => r > 150 && g < 90 && b < 90))); }
      hush(); still.breath = still.blink = still.pose = null; const sized = high.filter((n) => n > 0); ok('with one that cannot be measured none is stretched', sized.length > 2 && sized.every((n) => Math.abs(n - 44) <= 3) && high.at(-1) === 0, json(high)); }

    /* ---------- a thin colour within the picture ---------- */
    { const lip = async (measured) => { const c = document.createElement('canvas'); c.width = 400; c.height = 1200; const g = c.getContext('2d'); g.fillStyle = '#ffee00'; g.fillRect(156, 200, 88, 80); if (measured) { g.fillStyle = '#c00000'; g.beginPath(); g.ellipse(200, 226, 26, 10, 0, 0, 7); g.fill(); } g.clearRect(170, 250, 60, 18); g.fillStyle = 'rgba(0,255,255,0.25)'; g.fillRect(170, 250, 60, 18); return new Promise((r) => c.toBlob(r, 'image/png')); }, seen = [];
      for (const kinds of [[false, false, false], [true, true, false], [true, true, true]]) { await withLips(); await db.assets.bulkPut(await Promise.all(kinds.map(async (k, n) => ({ cartridgeId: 'bd', name: `aki_standing_normal_lip${n + 1}.png`, mime: 'image/png', blob: await lip(k) })))); assetResolver.invalidate(); await assetResolver.refresh('bd'); await store().selectCartridge('bd'); await seek(0); await waitFor(() => alive() && onStage().dataset.live, 'figure'); await sleep(700); still.breath = 0; still.blink = 0; still.pose = {}; still.mouth = 2; for (let i = 0; i < 14; i += 1) await new Promise((r) => requestAnimationFrame(r));
        const c = alive(), k = c.width / 400, top = 64 / 1216; seen.push([...c.getContext('2d').getImageData(Math.round(200 * k), Math.round(((259 / 1200 + top) / (1 + top)) * c.height), 1, 1).data].slice(0, 3)); still.mouth = still.breath = still.blink = still.pose = null; }
      ok('a thin colour within the picture stays as it was drawn, stretched or not', seen.every((v) => v.every((x, i) => Math.abs(x - seen[0][i]) <= 4)) && seen[0][1] > seen[0][0] + 20, json(seen)); }

    /* ---------- where the mouth of the figure is, for each mouth that goes there ---------- */
    { const { patchOf, restOf } = await import('/src/core/liveSprite.ts'), made = async (x, ry, face = true) => { const c = document.createElement('canvas'); c.width = c.height = 800; const g = c.getContext('2d'); if (face) { g.fillStyle = '#fedcbb'; g.fillRect(300, 70, 200, 80); } g.fillStyle = '#500d18'; g.beginPath(); g.ellipse(x, 110, 18, ry, 0, 0, 7); g.fill(); return new Promise((r) => c.toBlob(r, 'image/png')); };
      const left = await patchOf(await made(360, 10), true), right = await patchOf(await made(425, 10), true), row = (name, blob) => ({ cartridgeId: 'bd', name, mime: 'image/png', blob }); await db.assets.bulkPut([row('two_normal.png', await made(425, 2)), row('two_happy_patch.png', await made(360, 2))]); await assetResolver.refresh('bd');
      const a = await assetResolver.mouthAtRest('two_normal.png', left), b = await assetResolver.mouthAtRest('two_normal.png', right); ok('two who share a picture have a mouth each', json(left.box) === json(right.box) && a === null && Math.abs(b?.x - 425 / 800) < 0.002, json([a, b]));
      const under = assetResolver.under('two_happy_patch.png'), want = await restOf(await assetResolver.pictureOf('two_happy_patch.png'), left), toBlob = HTMLCanvasElement.prototype.toBlob; let whole = 0; HTMLCanvasElement.prototype.toBlob = function (...x) { whole += 1; return toBlob.apply(this, x); };
      const face = await assetResolver.mouthAtRest('two_happy_patch.png', left); HTMLCanvasElement.prototype.toBlob = toBlob; ok('for a face laid over a figure it is found without making the whole picture anew', under === 'two_normal.png' && whole === 0 && !!face && json(face) === json(want), json([under, whole, face, want]));
      await assetResolver.loadPatch('two_happy_patch.png'); await db.assets.bulkDelete([['bd', 'two_normal.png'], ['bd', 'two_happy_patch.png']]); await assetResolver.refresh('bd'); ok('one that is gone is not kept', (await assetResolver.loadPatch('two_happy_patch.png')) === null); await db.assets.put(row('two_happy_patch.png', await made(360, 2))); await assetResolver.refresh('bd'); ok('and is there again when it comes back', !!(await assetResolver.loadPatch('two_happy_patch.png'))); await db.assets.delete(['bd', 'two_happy_patch.png']); await assetResolver.refresh('bd'); }

    /* ---------- pictures of the mouth are part of the work ---------- */
    { const pack = await import('/src/core/faceParts.ts'); ok('a face taken in later leaves them', ['1', '2', '3'].every((n) => pack.mergeFaces(cast().faces, ['aki_standing_happy_patch.png'], cast().expressions).includes(`aki_standing_normal_lip${n}.png`))); }
    still.breath = still.blink = still.pose = still.time = null; native.remove();
    AudioBufferSourceNode.prototype.start = realStart; AudioBufferSourceNode.prototype.stop = realStop; window.fetch = realTts;
    ok('no external request', window.__castArchiveFetchCalls.length === 0, json(window.__castArchiveFetchCalls));
  } catch (e) { failed.push('ABORT ' + (e?.stack ?? e)); } finally { window.fetch = realFetch; db.assets.get = realGet; delete db.sessions.put; delete db.cartridges.put; useViewerStore.setState({ runEngineHook: realHook }); window.__measure = ''; setBoardAutoSendConsent('bd', false); closeScript(); }
}

/** A stuck step is reported with what came before it, instead of hanging the runner. */
export async function run() {
  const checks = [], failed = [];
  await Promise.race([scenario(checks, failed), sleep(290000).then(() => failed.push(`TIMEOUT after "${checks.at(-1)}"`))]);
  return { checks, failed };
}
