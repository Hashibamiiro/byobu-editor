// Wishes of the author on 6.6.2: trying out how a character moves, and movement told by a chat or a script, through the real screens.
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
    await dress(); await edit(); await section(); const scroller = q('.cast-form-body'); knob('chest').scrollIntoView({ block: 'center' }); await sleep(80); const was = scroller.scrollTop;
    fill(knob('breath'), '2'); await sleep(80); ok('what is not saved yet is not called saved', /キャンセル/.test(footer()) && !q('[data-cast-saved]')); q('[data-cast-save]').focus(); await saveOn();
    ok('saved, the form stays where it was', form() === 'edit' && q('[data-cast-motion-section]').open && q('.cast-form-body') === scroller && Math.abs(scroller.scrollTop - was) < 2 && cast().motion?.breath === 2, json([form(), was, scroller.scrollTop, cast().motion])); ok('and says so', !!q('[data-cast-saved]') && /一覧へ戻る/.test(footer()) && document.activeElement === q('[data-cast-save]'), footer());
    fill(knob('breath'), '0'); await sleep(80); ok('until something is changed', !q('[data-cast-saved]') && /キャンセル/.test(footer())); await saveOn(); ok('no breath is written as older versions know it', cast().motion?.breath === false, json(cast().motion)); fill(knob('breath'), '1'); await sleep(60); await saveOn(); ok('and the usual one not at all', cast().motion === undefined, json(cast().motion));
    { give(dropBox(), await faceFile('angry')); await sleep(200); await saveOn(); const once = json(cast()), files = (await names659()).length; await saveOn(); ok('a picture given is saved once, however often one saves', json(cast()) === once && (await names659()).length === files && /angry/.test(once) && !q('[data-cast-form-error]'), json([once, files, (await names659()).length]));
      const actor = structuredClone(cast()), { CastConflict } = await import('/src/core/castMerge.ts'); void CastConflict; actor.voice = 'other'; const rec = await db.cartridges.get('bd'); rec.card.data.extensions.byobu.cast.a = actor; await db.cartridges.put(rec); useViewerStore.setState({ activeCartridge: rec }); await sleep(80); fill(knob('lean'), '0.5'); await sleep(60); await saveOn(); ok('what another window has changed since the last saving is kept', cast().voice === 'other' && cast().motion?.lean === 0.5, json([cast().voice, cast().motion, q('[data-cast-form-error]')?.textContent])); }
    fill(knob('head'), '1'); await sleep(60); click(q('[data-cast-cancel]')); await waitFor(() => form() === 'list', 'list'); ok('cancelled, only what came after the last saving is lost', cast().motion?.lean === 0.5 && !('head' in cast().motion), json(cast().motion));
    click(q('[data-cast-add]')); await waitFor(() => q('[data-cast-input-name]'), 'new one'); setValue(q('[data-cast-input-name]'), 'チコ'); await sleep(60); await saveOn(); ok('a new character still leads back to the list', form() === 'list' && /チコ/.test(q('[data-cast-manager]').textContent), form()); click(q('[data-cast-head-close]')); await sleep(150);

    /* ---------- the picture stays in sight ---------- */
    for (const size of ['', '320x640', '390x844', '844x390', '932x430']) {
      window.__hold = size; await waitFor(() => (size ? `${innerWidth}x${innerHeight}` === size : innerWidth > 1000), size); await sleep(300); await edit(); await section(); if (!knob('parts').checked) click(knob('parts')); if (!knob('own').checked) click(knob('own')); await waitFor(() => qa('.byobu-part-number').length === 8, 'numbers'); await sleep(250);
      const body = q('.cast-form-body'), out = [], covered = [];
      for (const n of ['breath', 'head', 'hip', 'look', 'waist', 'parts']) { const e = knob(n); e.scrollIntoView({ block: 'nearest' }); await sleep(60); const p = q('[data-motion-view] img').getBoundingClientRect(), b = body.getBoundingClientRect(), r = e.getBoundingClientRect(); if (p.top < b.top - 1 || p.bottom > b.bottom + 1 || p.height < 60) out.push([n, Math.round(p.top - b.top), Math.round(b.bottom - p.bottom), Math.round(p.height)]); if (!e.contains(document.elementFromPoint(r.left + r.width / 2, Math.min(r.bottom, b.bottom) - 4))) covered.push(n); }
      const img = q('[data-motion-view] img').getBoundingClientRect(), box = q('[data-part-grip="chestPart-move"]').parentElement.getBoundingClientRect(), c = q('[data-motion-view] canvas')?.getBoundingClientRect(); ok(`at ${size || 'full size'} the picture is always seen whole, and covers nothing`, !out.length && !covered.length && document.documentElement.scrollWidth <= innerWidth, json([out, covered])); ok('what is laid over it fits', Math.abs(img.left - box.left) < 1.5 && Math.abs(img.width - box.width) < 1.5 && Math.abs(img.height - box.height) < 1.5 && (!c || Math.abs(c.left - img.left) < 1.5), json([img, box, c]));
      await shoot('motion-hold-' + (size || 'full')); click(q('[data-cast-cancel]')); await waitFor(() => form() === 'list', 'list'); click(q('[data-cast-head-close]')); await sleep(100); }
    window.__hold = ''; await waitFor(() => innerWidth > 1000, 'wide 663'); await sleep(200);

    /* ---------- in a chat ---------- */
    const motions = () => store().worldMotions, lifted = async () => { await waitFor(() => alive() && onStage().dataset.live, 'figure'); still.pose = {}; still.breath = 0; await sleep(1100); const low = topOf(alive()); still.breath = 1; await sleep(250); const high = topOf(alive()); still.breath = 0; return low - high; };
    await dress(); await seek(0); await sleep(300); const one663 = await lifted(); store().updateLlmConfig({ ...store().llmConfig, stageTagGuide: true }); await talk(); await sleep(200); store().setViewMode('multi'); await say('走って', '[[byobu:motion=アリス:breath=3]]\nアリス「はぁ……」'); const three663 = await lifted();
    ok('a reply makes a character breathe deeper', json(motions()) === '{"a:breath":3}' && three663 > one663 * 2, json([motions(), one663, three663])); ok('without saying so in the text', !/byobu:/.test(bubbles().at(-1).textContent) && /はぁ/.test(bubbles().at(-1).textContent), bubbles().at(-1).textContent); const sys = askedText(0); ok('the model has been told how', /byobu:motion=キャラ名/.test(sys));
    await say('座って', 'アリス「ふう」'); ok('it goes on, and the model is told of it', json(motions()) === '{"a:breath":3}' && /立ち絵の動き: アリス（breath=3）/.test(askedText()), askedText().slice(-300)); store().setChatMode(false); await sleep(300); await seek(0); ok('beside the script the character is as usual', Math.abs(await lifted() - one663) < one663 * 0.5, String(await lifted())); store().setChatMode(true); await sleep(200);
    await say('休んで', '[[byobu:motion=アリス:normal]]\nアリス「うん」'); ok('and then as usual', Math.abs(await lifted() - one663) < one663 * 0.5 && motions()['a:breath'] === 1, json(motions())); const id663 = store().activeSession.id; await store().deleteChatMessage(msgs().length - 1).catch(() => {}); await settledSend(); ok('a reply taken back takes that along', motions()['a:breath'] === 3, json([motions(), texts()]));
    await store().selectSession(id663); await sleep(200); ok('opened again, it is as it was', motions()['a:breath'] === 3, json(motions())); await store().createChatSession('新しい'); await sleep(150); ok('another chat knows nothing of it', !Object.keys(motions()).length, json(motions()));

    /* ---------- from a script ---------- */
    { const { ENGINE_TEMPLATES } = await import('/src/core/byobuEngineTemplates.ts'), { setEngineExecConsent, hashLuaSource } = await import('/src/core/byobuEngineProtocol.ts'), lua = ENGINE_TEMPLATES.find((e) => e.id === 'figure_motion').lua;
      for (const chat663 of [false, true]) { await dress((b) => { void b; }); const rec = await db.cartridges.get('bd'); rec.card.data.extensions.byobuEngine = { api: 1, lua }; await db.cartridges.put(rec); setEngineExecConsent('bd', true, undefined, hashLuaSource(lua)); await store().selectCartridge('bd'); await sleep(300); store().setChatMode(chat663); if (chat663) { await talk(); await say('や', 'アリス「やあ」'); } else await seek(0); store().setViewMode('multi'); await store().refreshEngineUi('stage'); const press = async (n) => { click(await waitFor(() => q(`[data-world-button="${n}"]`), n)); await sleep(700); };
        await press('motion_excited'); const up = await lifted(); ok(`a button of a script makes all breathe deeper, ${chat663 ? 'in a chat' : 'beside the script'}`, motions()['a:breath'] === 2.5 && motions()['b:breath'] === 2.5 && up > one663 * 1.8, json([motions(), up, one663, store().engineError])); if (chat663) ok('and the chat keeps it', json((await inDb()).messages.at(-1).stageSnapshots?.[0]?.motions) === json(motions()), json((await inDb()).messages.at(-1).stageSnapshots)); await press('motion_normal'); ok('another one ends it', motions()['a:breath'] === 1); }
      setEngineExecConsent('bd', false); }
    { still.breath = still.blink = still.pose = null; const c = alive(); void c; store().setChatMode(false); await dress(); await seek(0); await waitFor(() => alive() && onStage().dataset.live, 'figure'); still.pose = {}; await sleep(1200); const tops = []; const from = performance.now(); let set = false; while (performance.now() - from < 2600) { await new Promise((r) => requestAnimationFrame(r)); tops.push(topOf(alive()) * alive().height); if (!set && performance.now() - from > 600) { set = true; useViewerStore.setState({ worldMotions: { 'a:breath': 3 } }); } } const jump = Math.max(...tops.slice(1).map((v, i) => Math.abs(v - tops[i]))); ok('another depth is come to without a jump', jump <= 3, String(jump)); useViewerStore.setState({ worldMotions: {} }); still.pose = null; }

    /* ---------- the review of 6.6.2 ---------- */
    { still.breath = 0; still.blink = 0; await dress((b) => { b.cast.a.motion = { glance: false, sway: 0, lean: 0, chest: 0, hip: 0, head: 2 }; }); await seek(0); await waitFor(() => alive() && onStage().dataset.live, 'figure'); still.breath = null; await sleep(1200); const shot = () => { const c = alive(); return c.getContext('2d').getImageData(0, 0, c.width, c.height).data; };
      const r = onStage().getBoundingClientRect(), at = [r.left + r.width * 0.6, r.top + r.height * 0.4], turned = async (over) => { const point = () => over.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse', clientX: at[0], clientY: at[1] })); let most = 0; const c = alive(), middle = () => { const d = shot(), y = Math.floor(c.height * 0.2); let s = 0, n = 0; for (let x = 0; x < c.width; x++) if (d[(y * c.width + x) * 4 + 3] > 128) { s += x; n++; } return s / n; }, before = middle(); for (let i = 0; i < 9; i++) { point(); await sleep(110); } most = Math.abs(middle() - before); await sleep(5200); return most; };
      const free = await turned(onStage().closest('button')); store().clearNotice?.(); await manager(); const behind = await turned(q('[data-cast-manager]')); click(q('[data-cast-head-close]')); await sleep(100); const text = await turned(q('.byobu-left')); ok('whoever stands behind a window does not turn to the pointer in it', free > 0.3 && behind < free / 2 && text < free / 2, json([free, behind, text])); }

    /* ---------- the shelf ---------- */
    await store().closeCartridge(); const logo = (await waitFor(() => q('.byobu-shelf-logo svg'), 'logo')).getBoundingClientRect(); ok('its name is smaller', logo.height > 40 && logo.height <= 70, String(logo.height)); native.remove();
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
