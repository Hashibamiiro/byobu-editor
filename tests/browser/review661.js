// Findings of the author on 6.5.9: figures that move smoothly, through the real screens.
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

    /* ---------- whoever makes room moves smoothly ---------- */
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
    const { held: still, HEADROOM } = await import('/src/core/liveSprite.ts'); const EYE = { half: '#ffa500', closed: '#00ffff' };
    /** Eyes: a bar where the head is; opaque, twice the size of the frame. */
    const eyeFile = async (state, name, color = EYE[state], big = state === 'closed' ? 34 : 14) => { const c = document.createElement('canvas'); c.width = 400; c.height = 1200; const g = c.getContext('2d'); g.scale(2, 2); g.fillStyle = color; g.fillRect(60, 90 - big / 2, 80, big); return new File([await new Promise((x) => c.toBlob(x, 'image/png'))], name, { type: 'image/png' }); };
    const alive = () => q('.theatre > button[data-stage-slot="1"] canvas.live-sprite'); const px = (c, x, y) => { const d = c.getContext('2d').getImageData(Math.floor(c.width * x), Math.floor(c.height * (y + HEADROOM) / (1 + HEADROOM)), 1, 1).data; return d[3] < 200 ? '-' : '#' + [...d].slice(0, 3).map((n) => n.toString(16).padStart(2, '0')).join(''); };
    const alike = (a, b) => /^#/.test(a) && a.match(/\w\w/g).every((v, i) => Math.abs(parseInt(v, 16) - parseInt(b.match(/\w\w/g)[i], 16)) < 14); const eyesAre = (color) => waitFor(() => { const c = alive(); return c && onStage().dataset.live && alike(px(c, 0.5, 0.15), color); }, color, 4000).then(() => true, () => false); const eyesNow = () => json([alive() && px(alive(), 0.5, 0.15), onStage()?.dataset.live]);
    const topOf = (c) => { const { data } = c.getContext('2d').getImageData(Math.floor(c.width / 2), 0, 1, c.height); for (let i = 3, y = 0; i < data.length; i += 4, y++) if (data[i] > 128) return y / c.height; return 1; };
    await dress((b) => { b.cast.a.faces = ['aki_standing_normal_blink1.png', 'aki_standing_normal_blink2.png']; });
    for (const [state, i] of [['half', 1], ['closed', 2]]) await db.assets.put({ cartridgeId: 'bd', name: `aki_standing_normal_blink${i}.png`, mime: 'image/png', blob: await eyeFile(state, 'x.png') });
    await assetResolver.refresh('bd'); assetResolver.invalidate(); await seek(0); still.blink = 0; await eyesAre('#888888'); await sleep(900);
    { // One frame after another, 8 ms apart, as on a fast screen.
      const { LiveSprite } = await import('/src/core/liveSprite.ts'); const box = document.createElement('div'), i = new Image(), v = document.createElement('canvas'); box.style.cssText = 'position:fixed;left:0;top:0'; i.style.cssText = 'position:absolute;width:100px;height:300px'; v.style.position = 'absolute'; i.src = URL.createObjectURL(await figure('#101010')); box.append(i, v); document.body.append(box); await i.decode();
      const s = new LiveSprite(v, i, 'moving', 0); s.show('m'); await waitFor(() => i.dataset.live, 'drawn'); let off = 0; for (let n = 1, t = performance.now() + 1000; n <= 60; n++) { i.style.left = `${n * 5}px`; s.step(t + n * 8)?.(); if (Math.abs(v.getBoundingClientRect().left - i.getBoundingClientRect().left) > 1) off += 1; }
      ok('the figure is where its picture is in every frame of a move', off === 0, `${off} of 60`); s.dispose(); box.remove(); }
    { const holder = onStage().closest('.theatre'), before = alive().width; const sizes = []; holder.style.setProperty('--person', '20cqw'); const from = performance.now(); while (performance.now() - from < 380) { await new Promise((r) => requestAnimationFrame(r)); sizes.push(alive().width); } await sleep(700); const after = alive().width, want = Math.round(onStage().offsetWidth * devicePixelRatio);
      ok('its canvas is made anew once, after the move', new Set(sizes).size <= 2 && Math.abs(after - Math.min(200, want)) <= 1 && after < before, json([before, [...new Set(sizes)], after, want])); holder.style.removeProperty('--person'); await sleep(700); }

    /* ---------- pictures are made ready ahead ---------- */
    { let read = 0; const real = CanvasRenderingContext2D.prototype.getImageData; CanvasRenderingContext2D.prototype.getImageData = function (x, y, w, h) { /* The shape of the figure on stage is measured on a small copy (96 x 288), maybe in this very moment. */ if (w * h !== 96 * 288) read = Math.max(read, w * h); return real.call(this, x, y, w, h); }; const patch = await assetResolver.loadPatch('aki_standing_normal_blink2.png'); assetResolver.invalidate(); await assetResolver.loadPatch('aki_standing_normal_blink2.png'); CanvasRenderingContext2D.prototype.getImageData = real;
      ok('eyes are cut out without reading the whole picture', read > 0 && read < 400 * 1200 / 30 && patch.box[0] < 0.3 && patch.box[2] > 0.7, json([read, patch.box])); still.blink = 1; await seek(0); ok('and are where they belong', await eyesAre(EYE.closed), eyesNow()); still.blink = 0; }
    { await dress((b) => { b.initialCast = ['a']; b.lines[1] = { ...b.lines[1], speaker: 'b', enter: ['b'] }; }); const name = Object.values(store().activeCartridge.card.data.extensions.byobu.cast.b.expressions ?? store().activeCartridge.card.data.extensions.byobu.cast.b.sprites)[0]; store().setViewMode('char_portrait', 1); await sleep(400); assetResolver.invalidate(); await sleep(300); const before = assetResolver.getCachedUrl(name); store().setViewMode('multi'); await seek(0); await sleep(1500);
      const there = players(); ok('whoever comes with the next line has been loaded before', !before && !!assetResolver.getCachedUrl(name) && there === 1, json([name, before, there])); }
    still.breath = null; still.blink = null; native.remove();

    /* ---------- the first axis of a work ---------- */
    const bare661 = async (id = 'bd') => { await seed(); const rec = await db.cartridges.get(id); delete rec.card.data.extensions.byobuWorld; await db.cartridges.put(rec); await store().selectCartridge(id); await sleep(200); };
    const worldNow = async () => (await db.cartridges.get('bd')).card.data.extensions.byobuWorld;
    const saveWorld = async (sel) => { const box = q(sel).closest('[role=dialog]') ?? document; click([...box.querySelectorAll('button')].find((e) => /^保存/.test(e.textContent.trim()) && !e.disabled)); await sleep(500); };
    const tabOf = async (name) => { store().setBoardEditorOpen(true); click(await waitFor(() => q(`[data-world-tab="${name}"]`), 'tab ' + name)); };
    await bare661(); await tabOf('axes'); click(await waitFor(() => q('[data-world-add-axis]'), 'add axis')); await waitFor(() => qa('[data-world-axis-opt]').length === 2, 'options');
    setValue(qa('[data-axis-opt-image]')[1], 'night'); setValue(qa('[data-axis-opt-text]')[1], '夜まで待つ。'); await sleep(80); await shoot('axis-editor');
    await saveWorld('[data-world-axis-opt]');
    { const w = await worldNow(); ok('the first axis of a work is saved, with what its options do', w?.axes?.length === 1 && w.axes[0].options[1].image === 'night' && w.axes[0].options[1].actionText === '夜まで待つ。', json([w, q('[role=alert]')?.textContent])); }
    store().setBoardEditorOpen(false); store().setBoardEditorDirty?.(false); await sleep(200); await seek(0);
    { const row = await waitFor(() => q('[data-world-axis]'), 'axis bar'); click(row.querySelectorAll('button')[1]); const shown = () => { const i = q('.fuf-shot-single img'); return i && nameOfImg(i); }; await waitFor(() => shown() === 'night', 'picture of the option').then(() => ok('choosing an option shows its picture', true), () => ok('choosing an option shows its picture', false, String(shown())));
      click(q('[data-world-axis-confirm] button')); await waitFor(() => box()?.value, 'draft').catch(() => {}); ok('and its text goes to the input box', box()?.value === '夜まで待つ。', box()?.value); store().setChatMode(false); await sleep(200); }

    /* ---------- scenes that are not a game ---------- */
    const inScene661 = () => q('[data-world-scene]');
    await bare661(); await tabOf('scenes'); await waitFor(() => q('[data-scene-add]'), 'templates');
    ok('an empty scene comes first, the game is one template among others', qa('[data-scene-add]')[0].dataset.sceneAdd === 'blank' && qa('[data-scene-add]').length === 5 && q('[data-scene-add="outfit"]').disabled, json(qa('[data-scene-add]').map((e) => e.dataset.sceneAdd)));
    const actor661 = q('[data-scene-new-actor]'); setValue(actor661, 'a'); await sleep(60);
    click(q('[data-scene-add="blank"]')); await waitFor(() => q('[data-scene-card]'), 'card'); ok('it says nothing of a game', !/勝/.test(q('[data-scene-card]').textContent.replace('＋ 勝負を追加', '')), q('[data-scene-card]').textContent);
    click(q('[data-scene-add-versus]')); await waitFor(() => q('[data-scene-field="report"]'), 'game'); ok('a game of one\'s own can be added, once', q('[data-scene-add-versus]').disabled && qa('[data-scene-option-row]').length === 3 && qa('[data-scene-option-row] input:checked').length === 3);
    click([...q('[data-scene-card]').querySelectorAll('button')].find((e) => e.textContent === '削除')); await waitFor(() => !q('[data-scene-card]'), 'removed');
    click(q('[data-scene-add="act"]')); await waitFor(() => q('[data-scene-option-row="tea"]'), 'act'); q('[data-scene-steps="tea"]').open = true; click(q('[data-scene-steps="tea"] [data-scene-add-step]')); await sleep(60); setValue(q('[data-scene-steps="tea"] [data-cue-text]'), 'いい香り。');  setValue(q('[data-scene-option-row="tea"] [data-scene-field="expression"]'), 'パー'); await sleep(80); await shoot('scene-editor-act'); await saveWorld('[data-scene-editor]');
    ok('the scene is saved', (await worldNow())?.scenes?.[0]?.axes[0].options[1].steps?.[0].voice.text === 'いい香り。', json(await worldNow()));
    store().setBoardEditorOpen(false); store().setBoardEditorDirty?.(false); await sleep(200);
    const go661 = async () => { store().setViewMode('char_portrait', 1); click(await waitFor(() => q('[data-scene-enter]'), 'door')); await waitFor(inScene661, 'inside'); await sleep(150); };
    const pick661 = async (id) => { await waitFor(() => q('[data-scene-next]')?.disabled !== false, 'free', 15000); click(q(`[data-scene-option="${id}"]`)); await sleep(60); click(q('[data-scene-confirm]')); };
    await go661(); ok('nothing is done from the start', !q('[data-scene-option][aria-pressed="true"]') && !q('[data-scene-line]'));
    spoken = []; await pick661('tea'); await sleep(400); ok('beside the script the character says its line', q('[data-scene-line]')?.textContent === '「いい香り。」' && q('.byobu-scene-actor[data-on="true"]')?.dataset.picture === 'paper', json([q('[data-scene-line]')?.textContent, q('.byobu-scene-actor[data-on="true"]')?.dataset.picture])); await shoot('scene-act');
    ok('it is read aloud', spoken.some((s) => s.startsWith('いい香り')), json(spoken));
    await pick661('view'); await sleep(200); ok('the line goes with the next choice', !q('[data-scene-line]')); click(q('[data-scene-leave]')); await sleep(200);

    store().updateLlmConfig({ ...store().llmConfig, sceneReports: true }); store().setChatMode(true); await waitFor(box, 'chat 661'); await store().createChatSession(); await sleep(200); reply = 'a: ありがとう。';
    await go661(); await pick661('tea'); await settledSend(); ok('in a chat it is sent and answered', users().at(-1)?.data === 'アリスにお茶を出す。' && store().activeSession.messages.at(-1).role === 'char' && !!inScene661() && !q('[data-scene-line]'), json(store().activeSession.messages.map((m) => m.data)));
    { let open; llmGate = new Promise((r) => { open = r; }); await pick661('tea'); await sleep(200); click(q('[data-scene-option="talk"]')); await sleep(80); ok('the next one waits for the answer', q('[data-scene-confirm]').disabled); open(); llmGate = null; await settledSend(); ok('the same thing can be done again', users().length === 2 && !q('[data-scene-confirm]').disabled, json(said(store().activeSession))); }
    click(q('[data-scene-reports]')); await sleep(80); { const n = users().length; click(q('[data-scene-cancel]')); await pick661('tea'); await sleep(300); ok('turned off, the line is said instead', users().length === n && q('[data-scene-line]')?.textContent === '「いい香り。」'); }
    click(q('[data-scene-leave]')); await sleep(300); ok('no score is drafted', box().value === '', box().value); store().updateLlmConfig({ ...store().llmConfig, sceneReports: true });
    const hit661 = (e) => { const r = e.getBoundingClientRect(); return e.contains(document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2)); };
    for (const size of ['320x640', '390x844', '844x390']) { await bare661(); const rec = await db.cartridges.get('bd'); const { sceneTemplate } = await import('/src/core/worldScene.ts'); const s = sceneTemplate('act', { id: 's', actor: 'a', name: 'アリス', backdrop: 'inn', expressions: [] }); s.axes[0].options[1].steps = [{ voice: { text: 'とてもいい香りですね。'.repeat(4) } }]; rec.card.data.extensions.byobuWorld = { version: 2, axes: [], boards: [], statusItems: [], scenes: [s] }; await db.cartridges.put(rec); await store().selectCartridge('bd'); store().setChatMode(false);
      window.__hold = size; await waitFor(() => `${innerWidth}x${innerHeight}` === size, size); await sleep(300); await go661(); await pick661('tea'); await sleep(300); const all = qa('[data-scene-option],[data-scene-confirm],[data-scene-leave]'), missed = all.filter((e) => !e.disabled && !hit661(e)).map((e) => e.textContent); const l = q('[data-scene-line]')?.getBoundingClientRect(); ok(`a long line leaves every choice free at ${size}`, !missed.length && l?.height > 10 && l.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth, json([missed, l])); await shoot('scene-act-hold-' + size); }
    window.__hold = ''; await waitFor(() => innerWidth > 1000, 'wide 661');

    /* ---------- a flow of pictures, voices and sounds ---------- */
    const flow = { id: 'tea', label: 'お茶', actor: 'a', backdrop: 'inn', picture: 'rock', voices: { open: { text: 'いらっしゃい。' } }, axes: [
      { id: 'time', label: '時間', dock: 'left', applyMode: 'confirm', options: [{ id: 'day', label: '昼', steps: [{ voice: { text: '昼ね。', audio: 'v-draw' } }] }, { id: 'night', label: '夜', backdrop: 'night', steps: [{ voice: { text: '夜ね。', audio: 'v-draw' } }] }] },
      { id: 'tea', label: '頼む', dock: 'right', applyMode: 'confirm', act: true, options: ['green', 'roast'].map((id) => ({ id, label: id === 'green' ? '煎茶' : 'ほうじ茶', tell: 'お茶を頼む。', steps: [
        { voice: { text: 'また？', audio: 'v-win' }, turn: 'again' }, { picture: 'scissors', voice: { text: '注ぐわ。', audio: 'v-lose' }, sounds: [{ audio: 'v-call', startMs: 0, endMs: 700, volume: 200 }] }, { expression: 'パー', voice: { text: 'どうぞ。', audio: 'v-win' } }] })) },
      { id: 'drink', label: 'いただく', dock: 'right', applyMode: 'confirm', act: true, after: 'tea', options: [{ id: 'up', label: '飲む', tell: '{after}を飲む。', steps: [{ picture: 'rock', sounds: [{ audio: 'v-open', startMs: 100, endMs: 400 }, { audio: 'v-open', startMs: 1000, endMs: 1200 }] },
        { voice: { text: '渋い？', audio: 'v-win' }, only: 'green', turn: 'each' }, { voice: { text: '若い匂い。', audio: 'v-lose' }, only: 'green', turn: 'each' }, { voice: { text: '香ばしい？', audio: 'v-draw' }, only: 'roast', turn: 'each' }] }] }] };
    const flowWork = async () => { await voiced(VOICES, (rec) => { rec.card.data.extensions.byobuWorld = { version: 2, axes: [], boards: [], statusItems: [], scenes: [flow] }; }); await sleep(200); };
    const lineNow = () => q('[data-scene-line]')?.textContent ?? '', picNow = () => q('.byobu-scene-actor[data-on="true"]')?.dataset.picture, idle661 = () => waitFor(() => q('[data-scene-next]')?.disabled, 'over', 15000), can = (id) => !q(`[data-scene-option="${id}"]`).disabled;
    setSceneVoice(true); await flowWork(); store().setChatMode(false); await sleep(150); await go661(); ok('the scene waits with its own picture and says its welcome', picNow() === 'rock' && lineNow() === '「いらっしゃい。」', json([picNow(), lineNow()]));
    ok('one cannot drink before anything is poured', !can('up') && can('green')); await hush(); forget();
    click(q('[data-scene-option="green"]')); await sleep(60); click(q('[data-scene-confirm]')); await waitFor(() => heard.length >= 2, 'pour');
    ok('voice and sound of a step are heard together, with its picture and line', picNow() === 'scissors' && lineNow() === '「注ぐわ。」' && json(heard.slice(0, 2).map((h) => h.name).sort()) === json(['actorLose', 'call']) && Math.abs(heard[0].t - heard[1].t) < 250 && heard.find((h) => h.name === 'call').length === 0.7, json([picNow(), lineNow(), heard]));
    ok('nothing else can be chosen meanwhile', qa('[data-scene-option]').every((e) => e.disabled) && q('[data-scene-confirm]').disabled); await shoot('scene-flow');
    await idle661(); ok('then the next, whose picture stays', picNow() === 'paper' && lineNow() === '「どうぞ。」' && heard.length === 3 && heard[2].t >= heard[0].end - 5 && can('up'), json([picNow(), lineNow(), names()]));
    forget(); await pick661('night'); await waitFor(() => heard.length, 'night'); ok('a change of the place is said, and leaves the picture', lineNow() === '「夜ね。」' && picNow() === 'paper', json([lineNow(), picNow()])); await idle661(); ok('what was poured is still there', can('up'));
    forget(); await pick661('up'); await waitFor(() => heard.length === 3, 'drunk', 9000); ok('sounds follow one another, then the voice', json(heard.map((h) => [h.name, h.from, h.length])) === json([['open', 0.1, 0.3], ['open', 1, 0.2], ['actorWin', 0, 0.9]]) && lineNow() === '「渋い？」', json(heard)); await idle661(); ok('and it is drunk', !can('up') && can('green'));
    forget(); await pick661('green'); await waitFor(() => lineNow() === '「また？」' && heard.length, 'again'); ok('the second time begins otherwise', true); click(q('[data-scene-next]')); await waitFor(() => lineNow() === '「注ぐわ。」', 'next'); ok('one can go on to the next step', heard[0].stopped === true, json(heard)); click(q('[data-scene-next]')); await sleep(80); click(q('[data-scene-next]')); await idle661(); await pick661('up'); await waitFor(() => lineNow() === '「若い匂い。」', 'each'); ok('another line the next time', true); await idle661();
    await pick661('roast'); await waitFor(() => lineNow(), 'said'); setSceneVoice(false); await sleep(150); ok('muted, everything falls silent and goes on', !live.size && !q('[data-scene-next]').disabled, String(live.size)); await idle661(); forget(); await pick661('up'); await waitFor(() => lineNow() === '「香ばしい？」', 'muted line', 6000); ok('and is still shown', !heard.length, names()); await idle661(); setSceneVoice(true);
    await pick661('green'); await sleep(150); click(q('[data-scene-leave]')); await sleep(250); ok('left in the middle, nothing goes on', !live.size && !useSceneVoice.getState().now && !inScene661(), json([live.size, useSceneVoice.getState().now]));

    await flowWork(); store().updateLlmConfig({ ...store().llmConfig, sceneReports: true, autoSpeak: true }); store().setChatMode(true); await waitFor(box, 'chat flow'); await store().createChatSession(); await sleep(200); reply = 'a: 「いい香り。」';
    await go661(); await hush(); forget(); spoken = []; await pick661('green'); const linesSeen = new Set(); const watch661 = setInterval(() => linesSeen.add(lineNow()), 30); await idle661(); clearInterval(watch661); await settledSend(); await waitFor(() => heard.some((h) => h.name === 'tts'), 'answer read');
    ok('in a chat the set lines are left out, sounds stay, and the answer follows', names() === 'call:janken tts' && json([...linesSeen]) === '[""]' && picNow() === 'paper' && users().at(-1).data === 'お茶を頼む。', json([names(), [...linesSeen], picNow()])); await hush();
    forget(); await pick661('up'); await idle661(); await settledSend(); await hush(); ok('the character is told what was drunk', users().at(-1).data === '煎茶を飲む。' && names().startsWith('open open tts'), json([users().at(-1).data, names()]));
    forget(); await pick661('night'); await waitFor(() => heard.length, 'place in chat'); ok('what is not sent is still said', lineNow() === '「夜ね。」'); await idle661(); click(q('[data-scene-leave]')); await hush();
    await voiced(); store().setChatMode(true); await waitFor(box, 'chat hands'); await store().createChatSession(); await sleep(200); await go661(); await hush(); forget(); click(q('[data-scene-option="rock"]')); await sleep(60); click(q('[data-scene-confirm]')); await settledSend(); await waitFor(() => heard.some((h) => h.name === 'tts'), 'answer to hands'); ok('after the hands the character answers in its own words', names() === 'call:janken call:pon tts', names()); await hush();
    failing = true; forget(); click(q('[data-scene-option="paper"]')); await sleep(60); click(q('[data-scene-confirm]')); await waitFor(() => names().includes(':pon'), 'hands'); await settledSend(); failing = false; await waitFor(() => can('rock'), 'usable', 4000).catch(() => {}); ok('a failing answer leaves the scene usable', !!inScene661() && can('rock')); click(q('[data-scene-leave]')); await hush();
    store().updateLlmConfig({ ...store().llmConfig, autoSpeak: false }); store().setChatMode(false); await sleep(200);

    /* ---------- reviews of 6.6.0 ---------- */
    const castNow = async (id = 'a') => (await db.cartridges.get('bd')).card.data.extensions.byobu.cast[id];
    const openCast = async (name) => { if (!q('[data-cast-manager]')) click(q('[data-cast-manager-open]') ?? qa('button').find((e) => /人物/.test(e.title + (e.ariaLabel ?? '')) && /追加|管理/.test(e.title + (e.ariaLabel ?? '')))); await waitFor(() => q('[data-cast-manager]'), 'cast manager'); if (q('[data-cast-saved]')) { click(q('[data-cast-cancel]')); await sleep(60); } click(await waitFor(() => q(`[data-cast-edit="${name}"]`), 'edit')); await waitFor(() => q('[data-cast-input-name]'), 'form'); };
    const giveFace = async (id, key, name) => { const c = await castNow(id); await store().saveCastActor(id, { name: c.name, slot: c.slot, voice: c.voice, expressions: { ...c.expressions, [key]: name } }, [{ name, blob: await person('#123456'), mime: 'image/png' }], store().activeCartridge); };
    await seed(); await openCast('a'); setValue(q('[data-cast-input-name]'), '新しい名前'); await sleep(80); await giveFace('a', 'angry', 'alice_angry.png'); await sleep(200);
    click(q('[data-cast-save]') ?? q('.cast-manager form [type=submit],[data-cast-manager] form [type=submit]')); await sleep(700); { const c = await castNow(); ok('a form left open keeps the face given meanwhile', c.name === '新しい名前' && c.expressions.angry === 'alice_angry.png', json(c)); }
    await openCast('a'); setValue(q('[data-cast-input-name]'), '別の名前'); await sleep(80); { const c = await castNow(); await store().saveCastActor('a', { name: '先に変えた名前', slot: c.slot, voice: c.voice, expressions: c.expressions }, [], store().activeCartridge); } await sleep(150);
    click(q('[data-cast-save]') ?? q('.cast-manager form [type=submit],[data-cast-manager] form [type=submit]')); await sleep(500); ok('two names cannot be settled: it says so and keeps what was typed', (await castNow()).name === '先に変えた名前' && q('[data-cast-input-name]')?.value === '別の名前' && /別の画面でも変更/.test(document.body.textContent), json([(await castNow()).name, q('[data-cast-input-name]')?.value]));
    await seed(); { const old = store().activeCartridge; await store().setStageBackground({ name: 'blue.png', blob: await png('#0000ff'), mime: 'image/png' }); const how = await store().setStageBackground({ name: 'red.png', blob: await png('#ff0000'), mime: 'image/png', expectedWork: old }).then(() => 'saved', () => 'refused'); ok('a background from before does not replace a newer one', how === 'refused' && (await dbScript()).background === 'blue.png', json([how, (await dbScript()).background])); }
    { const { forgetStudio } = await import('/src/store/studioDraft.ts'); forgetStudio(); await seed(); store().setSfxGenOpen(true); const field = () => q('[data-sfxgen-prompt]'); setValue(await waitFor(field, 'sound window'), 'ひみつの下書き'); await sleep(500); ok('a draft is kept', /ひみつの下書き/.test(sessionStorage.getItem('byobu.studio') ?? ''));
      localStorage.setItem('byobu.studio.rev.work.bd', 'other tab'); window.dispatchEvent(new StorageEvent('storage', { key: 'byobu.studio.rev.work.bd' })); await sleep(200); ok('deleted in another tab, its drafts go here as well', !/ひみつの下書き/.test(sessionStorage.getItem('byobu.studio') ?? '') && !store().sfxGenOpen); store().setSfxGenOpen(true); await waitFor(field, 'again'); ok('and do not come back', field().value === '', field().value); store().setSfxGenOpen(false); localStorage.removeItem('byobu.studio.rev.work.bd'); }
    await seed(); store().setChatMode(true); await waitFor(box, 'chat list'); await store().createChatSession(); await sleep(200); { const shown = store().activeSession.id; await db.sessions.put({ id: 'elsewhere', cartridgeId: 'bd', kind: 'chat', title: 'よそのチャット', updatedAt: Date.now() + 5, fmIndex: 0, messages: [], scriptstate: {} }); await waitFor(() => store().sessions.some((s) => s.id === 'elsewhere'), 'other tab', 3000).catch(() => {}); ok('a chat made in another tab appears, the one on screen stays', store().sessions.some((s) => s.id === 'elsewhere') && store().activeSession.id === shown, json(store().sessions.map((s) => s.title))); }
    { const { sameFace } = await import('/src/core/liveSprite.ts'); const face = (dy = 0, tint = 1, tilt = 0) => { const c = document.createElement('canvas'); c.width = 400; c.height = 600; const g = c.getContext('2d'), rgb = (...v) => `rgb(${v.map((x) => Math.round(x * tint)).join(' ')})`; g.translate(200, 150); g.rotate(tilt); g.translate(-200, -150); g.fillStyle = rgb(225, 195, 180); g.fillRect(60, 40 + dy, 280, 260); g.fillStyle = rgb(60, 40, 50); for (const x of [130, 230]) { g.fillRect(x, 140 + dy, 46, 10); g.fillRect(x + 12, 150 + dy, 22, 22); } return new Promise((r) => c.toBlob(r, 'image/png')); }; const box661 = [0.28, 0.2, 0.62, 0.32], base = await face(), all = []; for (const [n, f] of [['same', face()], ['5% darker', face(0, 0.95)], ['8% lighter', face(0, 1.08)], ['8 px lower', face(8)], ['16 px lower', face(16)], ['35 px lower', face(35)], ['8 degrees', face(0, 1, 0.14)]]) all.push([n, await sameFace(base, await f, box661)]); ok('eyes are lent to the same face in another light, not to one that has moved', json(all.map((x) => x[1])) === json([true, true, true, false, false, false, false]), json(all)); }

    { /* A face is made again when it goes on another picture. While that is under way, the old one must not pass for the new. */
      const { assetResolver: res } = await import('/src/core/assetResolver.ts'); await seed(); const F = 'zoe_standing_angry_patch.png', A = 'zoe_standing_normal.png', B = 'zoe_standing_normal_1.png', wasWorn = res.worn; let on = A;
      for (const [name, blob] of [[A, await png('#0000ff')], [B, await png('#00ff00')], [F, await png('rgba(255,0,0,0.4)')]]) await db.assets.put({ cartridgeId: 'bd', name, mime: 'image/png', blob }); await res.refresh('bd'); res.worn = (n) => n === on; res.invalidate(); const old661 = await res.loadUrl(F);
      const real = window.createImageBitmap.bind(window); let go; const gate = new Promise((r) => { go = r; }); let held = 0; window.createImageBitmap = async (...a) => { held += 1; await gate; return real(...a); };
      on = B; res.invalidate(B); const coming = res.loadUrl(F); await waitFor(() => held, 'composing', 4000).catch(() => {}); const between = res.getCachedUrl(F); window.createImageBitmap = real; go(); const now661 = await coming;
      ok('the face over the old picture is not taken for the new one', old661 && between === '' && now661 && now661 !== old661 && res.getCachedUrl(F) === now661, json([old661, between, now661])); res.worn = wasWorn; res.invalidate(); }

    { /* The windows for pictures and sounds. */
      const { forgetStudio } = await import('/src/store/studioDraft.ts'); forgetStudio(); await seed(); store().setChatMode(false); await sleep(150);
      const words = () => q('[data-imggen-prompt]') ?? qa('[data-image-gen-modal] textarea').find((e) => !e.matches('[data-imggen-prefix],[data-imggen-suffix]') && !/除外|negative/i.test(e.closest('label')?.textContent ?? '')); const values = () => qa('[data-image-gen-modal] input,[data-image-gen-modal] select,[data-image-gen-modal] textarea').map((e) => e.value), openStudio = async (preset) => { store().setImageGenOpen(true); const s = await waitFor(() => q('[data-imggen-preset-select]'), 'studio'); if (preset) { fill(s, [...s.options].find((o) => preset.test(o.value + o.textContent)).value); await sleep(150); } click(qa('[data-image-gen-modal] [role=tab]').find((b) => /単発/.test(b.textContent))); await waitFor(words, 'words', 3000); await sleep(100); }, shut = async () => { store().setImageGenOpen(false); store().setSfxGenOpen(false); await sleep(100); };
      const rec = structuredClone(await db.cartridges.get('bd')); rec.id = 'other661'; rec.name = 'other'; await db.cartridges.put(rec);
      await openStudio(/novelai/i); ok('NovelAI begins with its own size', values().includes('832x1216'), json(values())); fill(words(), 'kept words'); await sleep(80); await shut(); await store().selectCartridge('other661'); await sleep(200); await openStudio(/gemini/i); await shut(); await store().selectCartridge('bd'); await sleep(200); await openStudio();
      ok('under another service the words are kept, the size and what to leave out are not', words().value === 'kept words' && !values().includes('832x1216') && !values().some((v) => /lowres|worst quality/i.test(v)), json(values())); await shut();

      store().setSfxGenOpen(true); await waitFor(() => q('[data-sfxgen-prompt]'), 'sounds'); const service = async (word) => { const e = q('[data-sfxgen-preset-select]'), one = [...e.options].find((x) => word.test(x.value + x.textContent)); fill(e, one.value); await sleep(150); }; await service(/external|外部/i); const take = await waitFor(() => qa('input[type=file]').find((e) => /\.flac/.test(e.accept) && /audio\/mpeg/.test(e.accept) && !e.multiple), 'taking in', 3000);
      const riff = (() => { const n = 8000, b = new DataView(new ArrayBuffer(44 + n)), s = (o, t) => [...t].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0))); s(0, 'RIFF'); b.setUint32(4, 36 + n, true); s(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true); b.setUint32(24, 8000, true); b.setUint32(28, 8000, true); b.setUint16(32, 1, true); b.setUint16(34, 8, true); s(36, 'data'); b.setUint32(40, n, true); return b.buffer; })();
      const dt = new DataTransfer(); dt.items.add(new File([riff], 'old.wav', { type: 'audio/wav' })); take.files = dt.files; take.dispatchEvent(new Event('change', { bubbles: true })); await waitFor(() => q('[data-sfxgen-result]'), 'taken'); const real = window.fetch; let started = 0;
      ok('a sound just taken in is not called an old one', !/前回の生成結果/.test(q('[data-sfxgen-result]').textContent));
      await service(/local_http/); const local = q('[data-sfxgen-preset-select]').value;
      window.fetch = (i, o) => { const u = String(i?.url ?? i); if (u.startsWith('blob:')) return real(i, o); started += 1; return new Promise((_, no) => { const stop = () => no(new DOMException('stopped', 'AbortError')); if (o?.signal?.aborted) stop(); o?.signal?.addEventListener('abort', stop); }); };
      fill(q('[data-sfxgen-prompt]'), 'door slams'); await sleep(80); click(q('[data-sfxgen-run]')); await waitFor(() => started, 'asked', 3000).catch(() => {}); await shut(); await sleep(150); window.fetch = real; store().setSfxGenOpen(true); await waitFor(() => q('[data-sfxgen-result]'), 'again');
      ok('closed before the new sound came, the one that is left is named as the old one', started > 0 && /前回の生成結果/.test(q('[data-sfxgen-result]').textContent), json([started, local, q('[data-sfxgen-result]').textContent.slice(0, 80)])); await shut(); store().setSfxGenOpen(true); await waitFor(() => q('[data-sfxgen-result]'), 'third'); ok('and is so each time', /前回の生成結果/.test(q('[data-sfxgen-result]').textContent)); await shut(); await db.cartridges.delete('other661');

      const { exportFullBackup, openBackup } = await import('/src/core/backup.ts'); forgetStudio(); await seed(); const kept661 = await exportFullBackup(); await openStudio(/novelai/i); fill(words(), 'after the backup'); await sleep(450); await shut(); const had = /after the backup/.test(sessionStorage.getItem('byobu.studio') ?? '');
      const how = await store().restoreBackup(await openBackup(new File([kept661], 'all.zip')), { mode: 'replace', confirm: () => true }); await store().selectCartridge('bd'); await sleep(200); await openStudio(); ok('replaced by a backup, a work does not get the words written since', had && how?.mode === 'replace' && words().value === '' && !/after the backup/.test(sessionStorage.getItem('byobu.studio') ?? ''), json([had, how?.mode, words().value])); await shut(); }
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
