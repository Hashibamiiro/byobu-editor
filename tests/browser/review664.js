// Outfits that move in their own way and stay on, a chest of two halves, and the reviews of 6.6.2, through the real screens.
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
async function png(color, w = 320, h = 200) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.fillStyle = color; g.fillRect(0, 0, w, h);
  return new Promise((r) => c.toBlob(r, 'image/png'));
}
async function person(color) {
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
    const figure = async (body, head = '#888888', only = false, k = 1) => { const c = document.createElement('canvas'); c.width = 200 * k; c.height = 600 * k; const g = c.getContext('2d'); g.scale(k, k); g.fillStyle = head; g.beginPath(); g.arc(100, 90, 60, 0, 7); g.fill(); if (!only) { g.fillStyle = body; g.fillRect(50, 150, 100, 450); } return new Promise((x) => c.toBlob(x, 'image/png')); };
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
    const { LiveSprite, warm, HEADROOM, held: still } = await import('/src/core/liveSprite.ts');
    const shelf = document.createElement('div'); shelf.style.cssText = 'position:fixed;left:0;top:0;z-index:99999;display:flex'; document.body.append(shelf);
    /** As large as the pictures of the author, with marks on the body to see what moves where. */
    const model = async () => { const c = document.createElement('canvas'); c.width = 832; c.height = 1216; const g = c.getContext('2d'); g.fillStyle = '#c86464'; g.beginPath(); g.arc(416, 190, 120, 0, 7); g.fill(); g.fillRect(386, 280, 60, 100); g.fillRect(286, 370, 260, 846); g.fillStyle = '#285028'; for (let y = 80; y < 1216; y += 40) g.fillRect(286, y, 260, 6); g.fillStyle = '#ffffff'; for (const x of [370, 462]) g.fillRect(x - 5, 60, 10, 1156); g.globalCompositeOperation = 'destination-in'; g.beginPath(); g.arc(416, 190, 120, 0, 7); g.rect(386, 280, 60, 100); g.rect(286, 370, 260, 846); g.fill(); return URL.createObjectURL(await new Promise((r) => c.toBlob(r))); };
    const src662 = await model(); await warm(src662); let count662 = 0;
    const stand = async (motion = {}, width = 832) => { const box = document.createElement('div'), i = new Image(), c = document.createElement('canvas'), key = `f${count662++}`; box.style.cssText = 'position:relative;flex:none'; i.style.cssText = `display:block;width:${width}px;height:${(width * 1216) / 832}px`; c.style.cssText = 'position:absolute;pointer-events:none'; i.src = src662; box.append(i, c); shelf.append(box); await i.decode(); const s = new LiveSprite(c, i, key, 0); s.motion = motion; s.show('m'); await waitFor(() => i.dataset.live, 'figure'); return { s, i, c, end: () => { s.dispose(); box.remove(); } }; };
    const pixels = (c) => c.getContext('2d').getImageData(0, 0, c.width, c.height), row = (c, y) => Math.round((c.height * (y + HEADROOM)) / (1 + HEADROOM));
    /** Where two drawings differ, in shares of the picture. */
    const changed662 = (a, b) => { let x0 = 1, x1 = 0, y0 = 9, y1 = -9, n = 0; for (let y = 0, i = 0; y < a.height; y++) for (let x = 0; x < a.width; x++, i += 4) if (Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 3] - b.data[i + 3]) > 30) { n++; x0 = Math.min(x0, x / a.width); x1 = Math.max(x1, x / a.width); const v = (y / a.height) * (1 + HEADROOM) - HEADROOM; y0 = Math.min(y0, v); y1 = Math.max(y1, v); } return { n, x0, x1, y0, y1 }; };
    const EYE = { half: '#ffa500', closed: '#00ffff' };
    /** Eyes: a bar where the head is; opaque, twice the size of the frame. */
    const eyeFile = async (state, name, color = EYE[state], big = state === 'closed' ? 34 : 14) => { const c = document.createElement('canvas'); c.width = 400; c.height = 1200; const g = c.getContext('2d'); g.scale(2, 2); g.fillStyle = color; g.fillRect(60, 90 - big / 2, 80, big); return new File([await new Promise((x) => c.toBlob(x, 'image/png'))], name, { type: 'image/png' }); };
    const alive = () => q('.theatre > button[data-stage-slot="1"] canvas.live-sprite'); const px = (c, x, y) => { const d = c.getContext('2d').getImageData(Math.floor(c.width * x), Math.floor(c.height * (y + HEADROOM) / (1 + HEADROOM)), 1, 1).data; return d[3] < 200 ? '-' : '#' + [...d].slice(0, 3).map((n) => n.toString(16).padStart(2, '0')).join(''); };
    const alike = (a, b) => /^#/.test(a) && a.match(/\w\w/g).every((v, i) => Math.abs(parseInt(v, 16) - parseInt(b.match(/\w\w/g)[i], 16)) < 14); const eyesAre = (color) => waitFor(() => { const c = alive(); return c && onStage().dataset.live && alike(px(c, 0.5, 0.15), color); }, color, 4000).then(() => true, () => false); const eyesNow = () => json([alive() && px(alive(), 0.5, 0.15), onStage()?.dataset.live]);
    const topOf = (c) => { const { data } = c.getContext('2d').getImageData(Math.floor(c.width / 2), 0, 1, c.height); for (let i = 3, y = 0; i < data.length; i += 4, y++) if (data[i] > 128) return y / c.height; return 1; };
    void eyesAre; void eyesNow; void eyeFile;

    const knob = (n) => q(`[data-motion-fields] [data-motion="${n}"]`), form = () => q('[data-cast-manager]')?.dataset.mode, section = async (s = 'motion') => { q(`[data-cast-${s}-section]`).open = true; await sleep(250); };
    const saveOn = async () => { click(q('[data-cast-save]')); await waitFor(() => !q('[data-cast-save]')?.disabled && (q('[data-cast-saved]') || q('[data-cast-form-error]') || form() === 'list'), 'saved'); await sleep(120); }, shut = async () => { click(q('[data-cast-cancel]')); await waitFor(() => form() === 'list', 'list'); click(q('[data-cast-head-close]')); await sleep(100); };
    const UNIFORM = ['#777777', '#c0c0c0'], USUAL = ['#888888', '#101010'], YUKATA = ['#555555', '#4060a0'];
    const wardrobe = async (more = () => {}, scenes) => { await dress((b) => { more(b); }); await db.assets.bulkPut([{ cartridgeId: 'bd', name: 'aki_yukata_standing_normal.png', mime: 'image/png', blob: await figure('#4060a0', '#555555') }, { cartridgeId: 'bd', name: 'aki_yukata_standing_angry_patch.png', mime: 'image/png', blob: await figure('', '#ff0000', true) }]);
      const rec = await db.cartridges.get('bd'); rec.assetCount += 2; if (scenes) rec.card.data.extensions.byobuWorld.scenes = scenes; await db.cartridges.put(rec); await store().selectCartridge('bd'); await assetResolver.refresh('bd'); await seek(0); await sleep(120); };

    /* ---------- outfits from the pictures of the work ---------- */
    await wardrobe(); await edit(); await section('outfits'); click(q('[data-cast-pick-outfits]')); await waitFor(() => q('[data-cast-asset="aki_yukata_standing_normal.png"]'), 'pictures'); await sleep(200); ok('the pictures of the work are there to pick from', q('[data-cast-asset="aki_uniform_standing_normal.png"]').dataset.used === 'true' && q('[data-cast-asset="aki_yukata_standing_normal.png"]').dataset.used === 'false'); ok('those of the character first, and no faces or eyes', /^aki_/.test(q('[data-cast-asset]').dataset.castAsset) && !qa('[data-cast-asset]').some((e) => /_patch|_blink/.test(e.dataset.castAsset)), q('[data-cast-asset]').dataset.castAsset); q('[data-cast-pick-outfits]').scrollIntoView({ block: 'start' }); await sleep(100); await shoot('outfit-picker');
    fill(q('[data-cast-asset-find]'), 'yukata normal'); await sleep(80); ok('and can be looked for by name', qa('[data-cast-asset]').length === 1, String(qa('[data-cast-asset]').length)); click(q('[data-cast-asset]')); await sleep(80); await saveOn();
    ok('one that is picked is an outfit, named after it', cast().outfits.yukata === 'aki_yukata_standing_normal.png' && Object.keys(cast().outfits).length === 2, json(cast().outfits)); ok('with the faces made for it', cast().faces?.includes('aki_yukata_standing_angry_patch.png'), json(cast().faces));
    click(q('[data-cast-outfit-pick="yukata"]')); await waitFor(() => q('[data-cast-asset="bob"]'), 'pictures'); click(q('[data-cast-asset="bob"]')); await sleep(80); ok('the picture of one there is can be exchanged', !q('[data-cast-asset-picker]')); await saveOn(); ok('and the faces of the old one go', cast().outfits.yukata === 'bob' && !cast().faces?.some((f) => /yukata/.test(f)), json([cast().outfits, cast().faces])); await shut();

    /* ---------- each outfit in its own way ---------- */
    await wardrobe((b) => { b.cast.a.motion = { head: 1, later: 'x', sway: 0.12345 }; }); await edit(); click(q('[data-cast-motion-section] > summary')); await sleep(500); { const pane = q('[data-cast-manager]').closest('[data-floating-pane]'), r = pane.getBoundingClientRect(), head = q('[data-cast-manager]').getBoundingClientRect(), foot = q('[data-cast-save]').getBoundingClientRect(); ok('opening a part of the form leaves the heading of the window in its place', pane.scrollTop === 0 && head.top - r.top > 20 && head.top - r.top < 90 && r.bottom - foot.bottom < 30 && r.bottom >= foot.bottom, json([pane.scrollTop, head.top - r.top, r.bottom - foot.bottom])); } const which = () => q('[data-motion-outfit]'), own = () => q('[data-motion-own-outfit]'); ok('first the usual clothes are set', which().value === '' && !own() && knob('head').value === '1');
    fill(which(), [...which().options].find((o) => /制服/.test(o.textContent)).value); await sleep(250); ok('an outfit moves like them until it is told otherwise', !own().checked && knob('head').disabled && knob('head').value === '1'); ok('and is seen while one sets it', /uniform/.test(q('[data-motion-view] img')?.getAttribute('data-asset') ?? q('[data-motion-view] img')?.src ?? '') || at(q('[data-motion-view] img'), 0.5, 0.7) === UNIFORM[1], at(q('[data-motion-view] img'), 0.5, 0.7));
    click(own()); await sleep(60); fill(knob('breath'), '3'); fill(knob('head'), '0'); await sleep(60); await shoot('motion-outfit'); await saveOn(); ok('its own movement is saved with it', json(cast().outfitMotions) === json({ 制服: { breath: 3, head: 0, sway: 0.123 } }) && json(cast().motion) === json({ head: 1, later: 'x', sway: 0.12345 }), json([cast().motion, cast().outfitMotions])); ok('and one goes on with that outfit', own()?.checked && knob('breath').value === '3', which()?.selectedOptions[0].textContent);
    fill(qa('[data-cast-outfit-card] input[type=text]')[0], '学生服'); await sleep(60); await saveOn(); ok('it keeps it under another name', json(Object.keys(cast().outfitMotions)) === '["学生服"]' && own()?.checked, json(cast().outfitMotions)); click(own()); await sleep(60); await saveOn(); ok('and can move as usual again', !('outfitMotions' in cast()), json(cast().outfitMotions)); await shut();
    { await wardrobe((b) => { const still0 = { blink: false, glance: false, head: 0, sway: 0, lean: 0, chest: 0, hip: 0, look: 'off' }; b.cast.a.motion = { ...still0, breath: false }; b.cast.a.outfitMotions = { 制服: { ...still0, breath: 3 } }; }); const lift = async () => { await waitFor(() => alive() && onStage().dataset.live, 'figure'); still.breath = 0; await sleep(1000); const low = topOf(alive()); still.breath = 1; await sleep(300); const high = topOf(alive()); still.breath = null; return low - high; }; const plain = await lift(); await store().saveLook(0, 'a', { outfit: '制服' }, 'wear', store().activeCartridge.card.data.extensions.byobu); await looksLike(...UNIFORM); const worn = await lift(); ok('on the stage it goes by what is worn', plain < 0.001 && worn > 0.008, json([plain, worn])); }

    /* ---------- two halves ---------- */
    await wardrobe(); await edit(); await section(); click(knob('parts')); await waitFor(() => qa('.byobu-part-number').length === 8, 'numbers'); await sleep(400); ok('one chest as before', qa('[data-part-grip$="-move"]').length === 2 && !knob('two').checked); fill(qa('.byobu-part-number')[0], '46'); qa('.byobu-part-number')[0].dispatchEvent(new FocusEvent('focusout', { bubbles: true })); await sleep(80); click(knob('two')); await sleep(120); ok('two when asked for', qa('[data-part-grip$="-move"]').length === 3 && qa('.byobu-part-number').length === 12); await shoot('chest-two'); ok('the names fit in their places', qa('[data-part-grip$="-move"]').every((e) => { const a = e.getBoundingClientRect(), b = e.firstElementChild.getBoundingClientRect(); return b.width <= a.width && b.height <= a.height; })); { const g = q('[data-part-grip="chestPart-wide"]'), r = g.getBoundingClientRect(), x = r.left + 8, y = r.top + 8, was = +qa('.byobu-part-number')[2].value; g.setPointerCapture = () => {}; g.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, clientX: x, clientY: y })); g.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 1, clientX: x - 6, clientY: y })); g.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1 })); await sleep(80); ok('the left half is widened to the left', +qa('.byobu-part-number')[2].value > was, json([was, qa('.byobu-part-number')[2].value])); g.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, clientX: x - 6, clientY: y })); g.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 1, clientX: x, clientY: y })); g.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1 })); await sleep(80); } await saveOn(); const m2 = cast().motion; ok('left and right of where it was', m2.chestPart2.x > m2.chestPart.x && Math.abs((m2.chestPart.x + m2.chestPart2.x) / 2 - 0.46) < 0.02 && m2.chestPart.rx < 0.2, json(m2));
    click(knob('two')); await sleep(80); await saveOn(); ok('and one again', !('chestPart2' in cast().motion) && Math.abs(cast().motion.chestPart.rx - m2.chestPart.rx / 0.58) < 0.01, json(cast().motion)); await shut();
    { await wardrobe((b) => { b.cast.a.motion = { chestPart: { x: 0.46, y: 0.45, rx: 0.2, ry: 0.12 } }; }); await edit(); await section(); await sleep(500); const number = qa('.byobu-part-number')[0]; fill(number, '42'); number.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); await sleep(80); await saveOn(); ok('a part that is not placed stays free', json(cast().motion) === json({ chestPart: { x: 0.42, y: 0.45, rx: 0.2, ry: 0.12 } }), json(cast().motion)); await shut(); }
    { const pair = { chestPart: { x: 0.42, y: 0.45, rx: 0.08, ry: 0.06 }, chestPart2: { x: 0.58, y: 0.45, rx: 0.08, ry: 0.06 } }; still.breath = 0; still.blink = 0; still.time = 3; still.pose = {}; const f = await stand(pair); await sleep(950); const rest = pixels(f.c), pose = async (p) => { still.pose = p; await sleep(160); return changed662(rest, pixels(f.c)); }, l = await pose({ chestX: 0.012 }), r = await pose({ chest2X: 0.012 }), b = await pose({ chestX: 0.012, chest2X: 0.012 }), said = (d) => json(Object.fromEntries(Object.entries(d).map(([k, v]) => [k, +v.toFixed(3)])));
      ok('each half moves only its own side', l.n > 300 && l.x1 < 0.51 && l.x0 > 0.33 && r.n > 300 && r.x0 > 0.49 && r.x1 < 0.67 && l.y0 > 0.38 && l.y1 < 0.52, `${said(l)} ${said(r)}`); ok('and both together', b.x0 < 0.45 && b.x1 > 0.55, said(b)); f.s.motion = {}; still.pose = {}; await sleep(200); const one = pixels(f.c); still.pose = { chest2X: 0.012, chest2Y: 0.01 }; await sleep(200); ok('without a second half nothing of it is seen', changed662(one, pixels(f.c)).n === 0); 
      // The figure is cut off by the frame below; no gap may open there.
      f.s.motion = { hipPart: { x: 0.5, y: 0.99, rx: 0.26, ry: 0.12 } }; still.pose = { hipY: -0.0095 }; await sleep(250); const px = pixels(f.c); let gap = 0; for (let y = px.height - 15; y < px.height; y++) if (px.data[4 * (y * px.width + Math.floor(px.width / 2)) + 3] < 200) gap++; ok('at the edge of the frame no gap opens', gap <= 1, String(gap)); f.end(); still.pose = null; }

    /* ---------- a change of clothes stays ---------- */
    const { sceneTemplate } = await import('/src/core/worldScene.ts'), closet = (more = {}) => ({ ...sceneTemplate('outfit', { id: 'closet', actor: 'a', name: 'アリス', backdrop: 'inn', expressions: [], outfits: ['制服'] }), ...more }), byobu = () => store().activeCartridge.card.data.extensions.byobu;
    const portrait = () => qa('.byobu-one img, .fuf-shots2 img').filter((i) => i.offsetParent && !i.closest('.theatre-backdrop') && !i.closest('[data-world-scene]') && i.naturalHeight === 600), single = async (look) => waitFor(() => { const i = portrait()[0]; return i && at(i, 0.5, 0.15) === look[0] && at(i, 0.5, 0.7) === look[1]; }, 'portrait', 4000).then(() => true, () => false), what = () => json(portrait().map((i) => [at(i, 0.5, 0.15), at(i, 0.5, 0.7)]));
    const change = async (id) => { click(await waitFor(() => (option(id)?.disabled ? null : option(id)), id)); await sleep(60); click(q('[data-scene-confirm]')); await sleep(350); }, sceneLook = async (look) => waitFor(() => { const i = q('.byobu-scene-actor[data-on="true"] img'); return i?.naturalWidth && at(i, 0.5, 0.7) === look[1]; }, 'scene', 3000).then(() => true, () => false);
    await wardrobe(() => {}, [closet()]); await seek(2); await enter(); ok('one comes in the usual clothes', await sceneLook(USUAL) && option('usual').getAttribute('aria-pressed') === 'true'); click(option('outfit_1')); await sleep(200); ok('only looked at, nothing is written', json(byobu().lines[2].looks) === undefined && await sceneLook(UNIFORM)); click(q('[data-scene-confirm]')); await waitFor(() => byobu().lines[2].looks?.a?.outfit === '制服', 'written', 4000).catch(() => {}); await sleep(100);
    ok('confirmed, it is written to the line that is shown', json(byobu().lines.map((l) => l.looks?.a?.outfit ?? 0)) === '[0,0,"制服",0,0,0]' && (await dbScript()).lines[2].looks.a.outfit === '制服', json(byobu().lines.map((l) => l.looks))); ok('the scene goes on', !!inScene() && await sceneLook(UNIFORM)); ok('and the reader is told', /3行目/.test(store().notice ?? ''), store().notice); click(q('[data-scene-leave]')); await sleep(200);
    ok('back from the scene the clothes are still on', await single(UNIFORM), what()); store().setViewMode('multi'); ok('and on the stage', await looksLike(...UNIFORM), seen()); await seek(4); ok('also further on', await looksLike(...UNIFORM), seen()); await seek(1); ok('but not before', await looksLike(...USUAL), seen()); await seek(4);
    await enter(); ok('the next time one comes in dressed so', await sceneLook(UNIFORM) && option('outfit_1').getAttribute('aria-pressed') === 'true' && option('usual').getAttribute('aria-pressed') === 'false'); await change('usual'); click(q('[data-scene-leave]')); await sleep(200); ok('and can change back', await single(USUAL) && json(byobu().lines[4].usualOutfit) === '["a"]' && byobu().lines[2].looks.a.outfit === '制服', json([what(), byobu().lines[4]])); await store().selectCartridge('bd'); await sleep(200); store().setViewMode('multi'); await seek(3); const three = await looksLike(...UNIFORM); await seek(5); ok('opened again, it is all there', three && await looksLike(...USUAL), seen());
    { await wardrobe((b) => { b.initialCast = ['b']; }, [closet()]); await seek(1); useViewerStore.setState({ leftViewMode: 'roster', rosterSelectedId: 'a' }); await sleep(200); click(await waitFor(() => q('[data-scene-enter]'), 'door')); await waitFor(inScene, 'scene'); await change('outfit_1'); click(q('[data-scene-leave]')); await sleep(250); ok('one who is not on the stage changes for now, and is seen so in the roster', await single(UNIFORM) && !byobu().lines.some((l) => l.looks), json([what(), byobu().lines[1]])); useViewerStore.setState({ leftViewMode: 'story', rosterSelectedId: null }); }
    { await wardrobe(() => {}, [closet()]); await seek(1); const { useScriptNav } = await import('/src/store/scriptNav.ts'); await enter(); useScriptNav.setState({ dirty: true }); await change('outfit_1'); useScriptNav.setState({ dirty: false }); ok('with text that is not saved the script is left alone', !byobu().lines.some((l) => l.looks) && /未保存/.test(store().notice ?? ''), store().notice); click(q('[data-scene-leave]')); await sleep(200); ok('and it is seen all the same', await single(UNIFORM), what()); }

    /* ---------- in a chat ---------- */
    await wardrobe((b) => { b.cast.a.expressions.angry = 'rock'; }, [closet()]); store().updateLlmConfig({ ...store().llmConfig, stageTagGuide: true, sceneReports: true }); await seek(2); await talk(); await say('やあ', 'アリス「やあ」'); await enter(); await change('outfit_1'); click(q('[data-scene-leave]')); await sleep(250); ok('in a chat the script is not touched', !byobu().lines.some((l) => l.looks) && !(await dbScript()).lines.some((l) => l.looks)); ok('and the clothes stay on', await single(UNIFORM), what()); store().setViewMode('multi'); ok('on its stage, too', await looksLike(...UNIFORM), seen());
    await say('似合うね', 'アリス「そう？」'); ok('the model is told what is worn', /服装: アリスは「制服」/.test(askedText()), askedText().slice(-260)); ok('after a reply they are still on', await looksLike(...UNIFORM), seen()); const id664 = store().activeSession.id; store().setChatMode(false); await sleep(150); ok('beside the script it is as the script says', await looksLike(...USUAL), seen()); store().setChatMode(true); await sleep(150); ok('and in the chat as before', await looksLike(...UNIFORM), seen());
    await store().createChatSession('別'); await sleep(200); ok('another chat knows nothing of it', await looksLike(...USUAL), seen()); await store().selectSession(id664); await sleep(250); ok('opened again, they are on', await looksLike(...UNIFORM), seen()); const copy = await store().editChatMessage; void copy; await enter(); ok('one comes in dressed so', await sceneLook(UNIFORM)); await change('usual'); click(q('[data-scene-leave]')); await sleep(250); store().setViewMode('multi'); ok('and can change back', await looksLike(...USUAL), seen());
    { await wardrobe(() => {}, [closet()]); store().setChatMode(true); await waitFor(box, 'composer'); useViewerStore.setState({ activeSession: null }); await sleep(80); await enter(); await change('outfit_1'); click(q('[data-scene-leave]')); await sleep(200); store().setViewMode('multi'); const before = await looksLike(...UNIFORM); await say('はじめまして', 'アリス「どうも」'); ok('before the first message it is not lost', before && await looksLike(...UNIFORM) && json((await inDb()).worldManualEvents ?? []).includes('制服'), json([seen(), (await inDb()).worldManualEvents])); store().setChatMode(false); }

    /* ---------- very many pictures ---------- */
    { const N = 20, names664 = Array.from({ length: N }, (_, i) => `pose${i}`); await wardrobe(() => {}, [{ id: 'many', label: '多い', actor: 'a', backdrop: 'inn', axes: [{ id: 'x', label: 'x', dock: 'left', applyMode: 'immediate', act: true, options: names664.slice(0, 10).map((n, i) => ({ id: n, label: n, steps: [{ picture: n, ms: 150 }, { picture: names664[10 + i], ms: 150 }] })) }] }]); await db.assets.bulkPut(await Promise.all(names664.map(async (name, i) => ({ cartridgeId: 'bd', name, mime: 'image/png', blob: await figure(`#${(0x203040 + i * 0x050301).toString(16)}`) })))); await assetResolver.refresh('bd');
      let made = 0; const real = window.createImageBitmap; window.createImageBitmap = (...a) => { made++; return real(...a); }; await enter(); await sleep(3000); const first = made; await sleep(1500); ok('twenty pictures are made ready once each', first >= 8 && first <= N + 6 && made - first <= 1, json([first, made])); click(option('pose9')); await sleep(260); ok('one that had to wait is seen all the same', !!q('.byobu-scene-actor[data-on="true"] img')?.naturalWidth && /pose/.test(actor()), actor()); await waitFor(() => !open().acting, 'over', 5000); await waitFor(() => q('.byobu-scene-actor[data-on="true"] img')?.dataset.live, 'alive', 3000).catch(() => {}); ok('and moves', !!q('.byobu-scene-actor[data-on="true"] img')?.dataset.live); window.createImageBitmap = real; click(q('[data-scene-leave]')); await sleep(150); }

    /* ---------- who looks at the pointer ---------- */
    { still.breath = still.blink = still.pose = still.time = null; const quiet = { glance: false, breath: false, blink: false, sway: 0, lean: 0, chest: 0, hip: 0, head: 2 }, away = () => document.documentElement.dispatchEvent(new PointerEvent('pointerleave')), looks = async (f, x, y, on = f.i) => { away(); await sleep(5200); const r = f.i.getBoundingClientRect(), was = pixels(f.c); for (let i = 0; i < 9; i++) { on.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse', clientX: r.left + r.width * x, clientY: r.top + r.height * y })); await sleep(110); } return changed662(was, pixels(f.c)).n; };
      const f = await stand(quiet, 260); await sleep(900); const body = await looks(f, 0.6, 0.45), beside = await looks(f, 0.62, 0.27); ok('only where something is painted', body > 200 && beside < 60, json([body, beside]));
      const g = await stand({ ...quiet, look: 'off' }, 260); Object.assign(g.c.parentElement.style, { marginLeft: '-250px' }); await sleep(900); const past = await looks(f, 0.6, 0.45, g.i); ok('one who looks nowhere does not stand in the way', past > 200, String(past)); g.end();
      const alert = document.createElement('div'); alert.setAttribute('role', 'alertdialog'); document.body.append(alert); const behind = await looks(f, 0.6, 0.45, alert); ok('nor through a question that is asked', behind < 60, String(behind)); alert.remove();
      const middle = (c) => { const d = pixels(c), y = Math.floor(c.height * 0.13); let s = 0, n = 0; for (let x = 0; x < c.width; x++) if (d.data[(y * c.width + x) * 4 + 3] > 128) { s += x; n++; } return s / n; }; const m0 = async (flip) => { f.i.style.transform = flip ? 'scale(-1, 1)' : ''; away(); await sleep(3200); const a = middle(f.c); await looks(f, 0.64, 0.45); return (middle(f.c) - a) * (flip ? -1 : 1); }; const right = await m0(false), mirrored = await m0(true); ok('one seen in a mirror looks there, too', right > 0.3 && mirrored > 0.3, json([right, mirrored])); f.end(); still.pose = null; }

    /* ---------- voices ---------- */
    const { playChatLines } = await import('/src/store/chatVoice.ts');
    { const two = { id: 'two', label: '二', actor: 'a', backdrop: 'inn', axes: [{ id: 'x', label: 'x', dock: 'left', applyMode: 'immediate', act: true, options: [{ id: 'go', label: 'する', steps: [{ picture: 'rock', sounds: [{ audio: 'v-lose' }] }, { picture: 'paper', voice: { text: 'え', audio: 'v-win' } }] }] }] }; await voiced(VOICES, (rec) => { rec.card.data.extensions.byobuWorld.scenes = [two]; }); store().setChatMode(false); await sleep(100); await enter(); forget(); click(option('go')); await sleep(250); seconds = 3; playChatLines('k', [{ voice: 'a', text: '長い話' }], {}); await waitFor(() => heard.some((h) => /3\.0/.test(h.name)), 'read aloud'); const mine = heard.find((h) => /3\.0/.test(h.name)); await sleep(2300); ok('what the reader has begun to play is not taken over by the next step', !mine.stopped && !heard.some((h) => h.name === 'actorWin'), names()); await hush(); seconds = 0.6; click(q('[data-scene-leave]')); await hush(); }
    { await voiced(); store().updateLlmConfig({ ...store().llmConfig, sceneReports: true, presets: [{ ...store().llmConfig.presets[0], model: '' }] }); await talk(); await enter(); await hush(); forget(); await round('rock', 0.5); await sleep(2600); await hush(); const lost = heard.filter((h) => /actor|draw/.test(h.name)).length; ok('when nothing can be sent, the result is said once', lost === 1, names()); store().updateLlmConfig({ ...store().llmConfig, presets: [{ ...store().llmConfig.presets[0], model: 'm' }] }); click(q('[data-scene-leave]')); await hush(); store().setChatMode(false); }
    { setSceneVoice(false); await voiced(VOICES, (rec) => { rec.card.data.extensions.byobuWorld.scenes[0].axes[0].options[0].steps = [{ voice: { audio: 'v-win' }, sounds: [{ audio: 'v-lose' }] }]; }); let go; const gate = new Promise((r) => { go = r; }); const realAdd = store().addAudioAsset; useViewerStore.setState({ addAudioAsset: async () => { await gate; return 'v-draw'; } }); store().setBoardEditorOpen(true); click(await waitFor(() => q('[data-world-tab="scenes"]'), 'tab')); const tryAll = await waitFor(() => q('[data-scene-try-steps]') ?? (qa('[data-scene-editor] details, [data-scene-editor] button').forEach((e) => { if (e.tagName === 'DETAILS') e.open = true; }), null), 'try'); forget(); click(tryAll); await waitFor(() => heard.length, 'sound', 3000).catch(() => {}); ok('tried in the editor it is heard, and the switch stays off', heard.length > 0 && !useSceneVoice.getState().on && localStorage.getItem('byobu.sceneVoice') === 'off', json([names(), useSceneVoice.getState().on])); await hush();
      const input = q('[data-cue-file]'); give(input, new File([wav(1)], 'neu.wav', { type: 'audio/wav' })); await sleep(120); const set = q('[data-world-editor-modal]'); ok('while a sound is added, nothing else is written that would be lost', set.disabled && set.inert); go(); await waitFor(() => !q('[data-world-editor-modal]').disabled, 'free'); ok('then one goes on', !q('[data-world-editor-modal]').inert); useViewerStore.setState({ addAudioAsset: realAdd }); setSceneVoice(true); store().setBoardEditorDirty?.(false); store().setBoardEditorOpen(false); await sleep(150); }

    /* ---------- a prompt read from a picture ---------- */
    { const long = 'p'.repeat(4000) + '!'; await wardrobe((b) => { b.cast.a.imagePrompt = long; b.cast.b.imagePrompt = 'B-base'; }); await edit(); fill(q('[data-cast-input-name]'), 'アリサ'); await sleep(60); await saveOn(); ok('a long prompt is not shortened by another change', cast().imagePrompt === long && cast().name === 'アリサ', String(cast().imagePrompt?.length));
      const bytes = new TextEncoder().encode('Comment ' + json({ prompt: 'ONLY-FOR-A', uc: 'NOT-A', width: 8, height: 8, steps: 1 })), be = (n) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255], plain = new Uint8Array(await (await figure('#101010')).arrayBuffer());
      const png0 = new Uint8Array([...plain.slice(0, 33), ...be(bytes.length), ...new TextEncoder().encode('tEXt'), ...bytes, 0, 0, 0, 0, ...plain.slice(33)]), input = () => q('input[type=file][accept="image/png"]'), hand = (wait) => { const file = new File([png0], 'x.png', { type: 'image/png' }); file.arrayBuffer = async () => { await wait; return png0.buffer; }; Object.defineProperty(input(), 'files', { configurable: true, value: [file] }); input().dispatchEvent(new Event('change', { bubbles: true })); };
      hand(null); await sleep(150); ok('a prompt is read from a picture', q('[data-cast-image-prompt]').value === 'ONLY-FOR-A', json([q('[data-cast-image-prompt]').value.slice(0, 40), q('[data-cast-form-error]')?.textContent])); let go; const gate = new Promise((r) => { go = r; }); hand(gate); await sleep(80);
      const back = async () => { click(q('[data-cast-cancel]')); await sleep(80); const sure = qa('[data-cast-manager] button').find((b) => /破棄/.test(b.textContent)); if (form() !== 'list' && sure) click(sure); await waitFor(() => form() === 'list', 'list'); }; await back(); click(q('[data-cast-edit="b"]')); await waitFor(() => form() === 'edit', 'b'); go(); await sleep(150); ok('what was read for one does not reach the form of another', q('[data-cast-image-prompt]').value === 'B-base', q('[data-cast-image-prompt]').value); await back(); click(q('[data-cast-head-close]')); await sleep(100); }
    { await wardrobe(); await edit(); await saveOn(); const was = !!q('[data-cast-saved]'); click(q('[data-cast-cancel]')); await waitFor(() => form() === 'list', 'list'); click(qa('[data-cast-manager] button').find((b) => /人物を追加/.test(b.textContent))); await waitFor(() => form() === 'add', 'new'); ok('a new character is not said to be saved', was && !q('[data-cast-saved]') && /キャンセル/.test(q('[data-cast-cancel]').textContent)); await shut(); }
    native.remove();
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
