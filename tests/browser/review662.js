// The review of 6.6.1, tea that is drunk in sips, and figures that stand less stiffly, through the real screens.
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

    /* ---------- the review of 6.6.1: voices of a scene that take over from one another ---------- */
    const { playSteps, nextStep, stopSceneVoice } = await import('/src/store/sceneVoice.ts');
    const noises = (...names) => names.map((audio) => ({ sounds: [{ audio }] })), who662 = { workId: 'bd' };
    setSceneVoice(true); await voiced(); store().setChatMode(false); await sleep(150); forget();
    void playSteps('try:A', who662, noises('v-leave', 'v-leave'), () => {}); await waitFor(() => heard.length === 1, 'A'); await sleep(200);
    void playSteps('try:B', who662, noises('v-open', 'v-call'), () => {}); await waitFor(() => heard.length === 2, 'B'); await sleep(250); nextStep(); await sleep(300);
    ok('the next step can be asked for when one trial has followed another', names() === 'leave open call:janken' && heard[1].stopped === true, json(heard));
    void playSteps('try:C', who662, noises('v-open'), () => {}); await waitFor(() => heard.length > 2 && heard.at(-1).name === 'open' && live.has(heard.at(-1)), 'C').catch(() => {}); await sleep(150); setSceneVoice(false); await sleep(250); ok('and it can be muted', !live.size, String(live.size)); setSceneVoice(true); await sleep(200);
    void playSteps('try:A', who662, noises('v-leave'), () => {}); await sleep(200); void playSteps('try:B', who662, noises('v-open'), () => {}); await sleep(250); stopSceneVoice(); await sleep(250); ok('and stopped', !live.size && !useSceneVoice.getState().now, String(live.size)); for (const _ of live) await hush();

    { const both = { ...scene(), voices: structuredClone(VOICES) }; both.axes.push({ id: 'do', label: '行動', dock: 'left', applyMode: 'confirm', act: true, options: [{ id: 'bow', label: '一礼する', steps: noises('v-open') }] });
      await voiced(VOICES, (rec) => { rec.card.data.extensions.byobuWorld.scenes = [both]; }); store().setChatMode(false); await sleep(150); await enter(); await hush(); forget(); click(option('bow')); await sleep(50); await round('rock', 0.5); await hush();
      ok('something to do that is chosen with a hand is done first', /open call:pon/.test(names()), names()); click(q('[data-scene-leave]')); await hush(); }

    { const slow = { id: 'tea', label: 'お茶', actor: 'a', backdrop: 'inn', voices: { leave: { audio: 'v-leave' } }, axes: [{ id: 'tea', label: '頼む', dock: 'right', applyMode: 'immediate', act: true, options: [{ id: 'green', label: '煎茶', tell: 'お茶を頼む。', steps: noises('v-open', 'v-open') }] }] };
      await voiced(VOICES, (rec) => { rec.card.data.extensions.byobuWorld.scenes = [slow]; }); store().updateLlmConfig({ ...store().llmConfig, sceneReports: true, autoSpeak: true }); await talk(); await sleep(150); reply = 'アリス「どうぞ。」'; await enter(); await hush(); forget(); click(option('green')); await settledSend(); const waiting = !heardTts().length && live.size; click(q('[data-scene-leave]')); await sleep(400); await waitFor(() => heardTts().length, 'answer', 6000).catch(() => {});
      ok('an answer that waited for the scene is read after the farewell', !!waiting && names() === 'open leave tts' && heardTts()[0].t >= heard[1].end - 5, json([waiting, names()])); await hush(); store().updateLlmConfig({ ...store().llmConfig, autoSpeak: false }); store().setChatMode(false); await sleep(150); }

    { const src = await (await realFetch('/src/store/studioDraft.ts')).text(), main = await (await realFetch('/src/main.tsx')).text(), url = (s, word) => s.match(new RegExp(`"(/node_modules/[^"]*/${word}\\.js[^"]*)"`))[1];
      const R0 = await import(url(src, 'react')), D0 = await import(url(main, 'react-dom_client')), React = R0.default ?? R0, { createRoot } = D0.default ?? D0, { useKept, changeKept, forgetStudio } = await import('/src/store/studioDraft.ts'); forgetStudio(); const root = createRoot(document.createElement('div')); let set;
      root.render(React.createElement(() => { [, set] = useKept('w662', 'k', 0, { plain: (v) => v }); return null; })); await waitFor(() => set, 'kept'); set(1); await sleep(80); root.unmount(); await sleep(80); changeKept('w662', 'k', () => 2); window.dispatchEvent(new Event('pagehide')); const kept = sessionStorage.getItem('byobu.studio') ?? ''; ok('what is changed after a window was closed is still there after a reload', /"k":2/.test(kept), kept.slice(0, 200)); forgetStudio(); }

    /* ---------- one sip after another ---------- */
    const sipping = { id: 'tea', label: 'お茶', actor: 'a', exitLabel: '席を立つ', backdrop: 'inn', picture: 'rock', axes: [
      { id: 'tea', label: '頼む', dock: 'left', applyMode: 'immediate', act: true, options: ['green', 'roast'].map((id) => ({ id, label: id === 'green' ? '煎茶' : 'ほうじ茶', tell: 'お茶を頼む。', steps: [{ picture: 'scissors', ms: 120 }] })) },
      { id: 'drink', label: 'いただく', dock: 'right', applyMode: 'immediate', act: true, after: 'tea', options: [
        { id: 'sip', label: '飲む', stays: true, tell: '{after}を一口飲む。', steps: [{ sounds: [{ audio: 'v-open', startMs: 100, endMs: 400 }], turn: 'each' }, { sounds: [{ audio: 'v-open', startMs: 1000, endMs: 1300 }], turn: 'each' }, { voice: { text: '若い匂い。', audio: 'v-win' }, only: 'green', turn: 'first' }, { voice: { text: 'お日さま。', audio: 'v-lose' }, only: 'roast', turn: 'first' }] },
        { id: 'done', label: '飲み終える', needs: 'sip', tell: '{after}を飲み終える。', steps: [{ picture: 'paper', sounds: [{ audio: 'v-call', startMs: 1700, endMs: 1900 }] }] }] }] };
    const free = () => waitFor(() => q('[data-scene-next]')?.disabled !== false && !store().chatGenerating, 'free', 15000), can = (id) => !option(id).disabled, press = async (id) => { await free(); click(option(id)); await sleep(80); await free(); await sleep(40); }, what = () => heard.map((h) => `${h.name}@${h.from}`).join(' ');
    const sit = async () => { await voiced(VOICES, (rec) => { rec.card.data.extensions.byobuWorld.scenes = [sipping]; }); };
    await sit(); store().setChatMode(false); await sleep(150); await enter(); await sleep(150); ok('nothing to drink yet', !can('sip') && !can('done') && can('green'));
    await press('green'); ok('poured, one can drink, but not put down a full cup', can('sip') && !can('done')); forget(); await press('sip'); ok('the first sip is heard, and commented on', what() === 'open@0.1 actorWin@0' && q('[data-scene-line]')?.textContent === '「若い匂い。」', json([what(), q('[data-scene-line]')?.textContent])); ok('then there is more, or the end', can('sip') && can('done')); await shoot('sips');
    forget(); await press('sip'); await press('sip'); ok('each further one is a sound alone, not always the same', what() === 'open@1 open@0.1' && !q('[data-scene-line]'), what()); forget(); await press('done'); ok('at the end the empty cup is put down', what() === 'call@1.7' && actor() === 'paper' && !can('sip') && !can('done'), json([what(), actor()]));
    await press('roast'); ok('a new cup is full again', can('sip') && !can('done')); forget(); await press('sip'); ok('and tastes of what it is', what() === 'open@0.1 actorLose@0', what()); click(q('[data-scene-leave]')); await sleep(200);
    await sit(); store().updateLlmConfig({ ...store().llmConfig, sceneReports: true }); await talk(); reply = 'アリス「ええ。」'; await enter(); await sleep(150); for (const id of ['green', 'sip', 'sip', 'done']) { await press(id); await settledSend(); } ok('in a chat each of them is told', json(users().map((m) => m.data)) === json(['お茶を頼む。', '煎茶を一口飲む。', '煎茶を一口飲む。', '煎茶を飲み終える。']), json(users().map((m) => m.data))); click(q('[data-scene-leave]')); await hush(); store().setChatMode(false); await sleep(150);
    { await sit(); store().setBoardEditorOpen(true); click(await waitFor(() => q('[data-world-tab="scenes"]'), 'tab')); await waitFor(() => q('[data-scene-option-row="sip"]'), 'rows'); const at662 = (id, f) => q(`[data-scene-option-row="${id}"] [data-scene-field="${f}"]`); ok('both can be chosen in the editor', at662('sip', 'stays')?.value === 'stays' && at662('done', 'needs')?.value === 'sip' && at662('done', 'stays').value === '' && !at662('green', 'stays'), json([at662('sip', 'stays')?.value, at662('done', 'needs')?.value]));
      at662('done', 'needs').scrollIntoView({ block: 'center' }); await sleep(80); await shoot('scene-editor-sips'); setValue(at662('done', 'needs'), ''); await sleep(80); const dialog = q('[data-scene-editor]').closest('[role=dialog]') ?? document; click([...dialog.querySelectorAll('button')].find((e) => /^保存/.test(e.textContent.trim()) && !e.disabled)); await sleep(500); const saved662 = (await db.cartridges.get('bd')).card.data.extensions.byobuWorld.scenes[0].axes[1].options; ok('and changed there', saved662[0].stays === true && saved662[1].needs === undefined, json(saved662.map((o) => [o.stays, o.needs]))); store().setBoardEditorOpen(false); store().setBoardEditorDirty?.(false); await sleep(200); }

    /* ---------- figures that stand less stiffly ---------- */
    const { LiveSprite, warm, HEADROOM, held: still } = await import('/src/core/liveSprite.ts');
    const shelf = document.createElement('div'); shelf.style.cssText = 'position:fixed;left:0;top:0;z-index:99999;display:flex'; document.body.append(shelf);
    /** As large as the pictures of the author, with marks on the body to see what moves where. */
    const model = async () => { const c = document.createElement('canvas'); c.width = 832; c.height = 1216; const g = c.getContext('2d'); g.fillStyle = '#c86464'; g.beginPath(); g.arc(416, 190, 120, 0, 7); g.fill(); g.fillRect(386, 280, 60, 100); g.fillRect(286, 370, 260, 846); g.fillStyle = '#285028'; for (let y = 80; y < 1216; y += 40) g.fillRect(286, y, 260, 6); g.fillStyle = '#ffffff'; for (const x of [370, 462]) g.fillRect(x - 5, 60, 10, 1156); g.globalCompositeOperation = 'destination-in'; g.beginPath(); g.arc(416, 190, 120, 0, 7); g.rect(386, 280, 60, 100); g.rect(286, 370, 260, 846); g.fill(); return URL.createObjectURL(await new Promise((r) => c.toBlob(r))); };
    const src662 = await model(); await warm(src662); let count662 = 0;
    const stand = async (motion = {}, width = 832) => { const box = document.createElement('div'), i = new Image(), c = document.createElement('canvas'), key = `f${count662++}`; box.style.cssText = 'position:relative;flex:none'; i.style.cssText = `display:block;width:${width}px;height:${(width * 1216) / 832}px`; c.style.cssText = 'position:absolute;pointer-events:none'; i.src = src662; box.append(i, c); shelf.append(box); await i.decode(); const s = new LiveSprite(c, i, key, 0); s.motion = motion; s.show('m'); await waitFor(() => i.dataset.live, 'figure'); return { s, i, c, end: () => { s.dispose(); box.remove(); } }; };
    const pixels = (c) => c.getContext('2d').getImageData(0, 0, c.width, c.height), row = (c, y) => Math.round((c.height * (y + HEADROOM)) / (1 + HEADROOM));
    /** Where two drawings differ, in shares of the picture. */
    const changed662 = (a, b) => { let x0 = 1, x1 = 0, y0 = 9, y1 = -9, n = 0; for (let y = 0, i = 0; y < a.height; y++) for (let x = 0; x < a.width; x++, i += 4) if (Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 3] - b.data[i + 3]) > 30) { n++; x0 = Math.min(x0, x / a.width); x1 = Math.max(x1, x / a.width); const v = (y / a.height) * (1 + HEADROOM) - HEADROOM; y0 = Math.min(y0, v); y1 = Math.max(y1, v); } return { n, x0, x1, y0, y1 }; };
    const marks = (c, y) => { const d = c.getContext('2d').getImageData(0, row(c, y), c.width, 1).data, side = (a, b) => { let s = 0, w = 0; for (let x = a; x < b; x++) { const v = Math.max(0, d[x * 4 + 2] - 110) * (d[x * 4 + 3] > 200 ? 1 : 0); s += v * x; w += v; } return s / w; }; return [side(330, 416), side(416, 502)]; };
    { still.breath = 0; still.blink = 0; still.time = 3; still.pose = {}; const f = await stand(); await sleep(950); const rest = pixels(f.c), [l0, r0] = marks(f.c, 0.49);
      const pose = async (p, breath = 0) => { still.pose = p; still.breath = breath; await sleep(160); return pixels(f.c); }, bounds = (d) => json(Object.fromEntries(Object.entries(d).map(([k, v]) => [k, +v.toFixed(3)])));
      await pose({}, 1); const [l1, r1] = marks(f.c, 0.49), wider = r1 - l1 - (r0 - l0); ok('a breath widens the chest, to both sides alike', wider > 4 && wider < 8 && Math.abs(l0 - l1 - (r1 - r0)) < 1, json([l0, r0, l1, r1])); const [hl, hr] = marks(f.c, 0.15), [bl, br] = marks(f.c, 0.8); await pose({}); const [hl0, hr0] = marks(f.c, 0.15), [bl0, br0] = marks(f.c, 0.8); ok('but neither head nor legs', [hl - hl0, hr - hr0, bl - bl0, br - br0].every((v) => Math.abs(v) < 0.3), json([hl - hl0, hr - hr0, bl - bl0, br - br0]));
      const auto = f.s.autoParts, inside = (d, p) => d.n > 100 && d.y0 >= p.y - p.ry - 0.005 && d.y1 <= p.y + p.ry + 0.005 && d.x0 >= p.x - p.rx - 0.01 && d.x1 <= p.x + p.rx + 0.01; let d = changed662(rest, await pose({ chestX: 0.012, chestY: -0.008 })); ok('the chest moves alone', inside(d, auto.chest), bounds(d)); d = changed662(rest, await pose({ hipX: 0.012 })); ok('so do the hips', inside(d, auto.hip), bounds(d));
      f.s.motion = { chestPart: { x: 0.45, y: 0.7, rx: 0.1, ry: 0.05 } }; await pose({}); const placed = pixels(f.c); d = changed662(placed, await pose({ chestX: 0.012 })); ok('or where the author has put them', inside(d, f.s.motion.chestPart), bounds(d)); f.s.motion = {}; await pose({});
      d = changed662(rest, await pose({ turnX: 0.014, tilt: 0.03 })); ok('a turned head leaves the body where it is', d.n > 1000 && d.y1 < auto.chest.y - auto.chest.ry * 0.5 + 0.02 && d.y0 < 0.1, bounds(d)); d = changed662(rest, await pose({ lean: 0.004 })); ok('weight shifts above the feet', d.n > 1000 && d.y1 < 0.985 && d.y0 < 0.1, bounds(d)); await pose({}); d = changed662(rest, pixels(f.c)); ok('and all is as it was', d.n === 0, bounds(d)); f.end(); }
    { still.breath = still.blink = still.pose = still.time = null; const quiet = { glance: false, breath: false, blink: false, sway: 0, lean: 0, chest: 0, hip: 0, head: 2 };
      const at = (f, type = 'mouse') => { const r = f.i.getBoundingClientRect(); f.i.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: type, clientX: r.left + r.width * 0.6, clientY: r.top + r.height * 0.45 })); }, moved = async (motions, on, type) => { const all = []; for (const m of motions) all.push(await stand({ ...quiet, ...m }, 300)); await sleep(700); const before = all.map((f) => pixels(f.c)); for (let i = 0; i < 8; i++) { at(all[on], type); await sleep(110); } const out = all.map((f, i) => changed662(before[i], pixels(f.c)).n > 200); all.forEach((f) => f.end()); return json(out); };
      const none = '[false,false,false]'; let r = await moved([{}, {}, {}], 1, 'touch'); ok('a finger is not looked at', r === none, r); r = await moved([{}, {}, {}], 1); ok('only the one the pointer is on looks at it', r === '[false,true,false]', r); r = await moved([{ look: 'all' }, {}, { look: 'off' }], 1); ok('or all the time, or never', r === '[true,true,false]', r); r = await moved([{ look: 'off' }, { look: 'off' }, { head: 0, look: 'off' }], 0); ok('turned off, nothing stirs', r === none, r);
      const f = await stand({ ...quiet, head: 0, look: 'off', sway: 1 }, 300); await sleep(1900); const one = pixels(f.c); await sleep(700); const two = changed662(one, pixels(f.c)); f.s.motion = { ...quiet, head: 0, look: 'off' }; await sleep(2800); const three = pixels(f.c); await sleep(700); ok('what does not stir is not drawn anew', changed662(three, pixels(f.c)).n === 0, json(two)); f.end(); }
    shelf.remove();

    /* ---------- its settings ---------- */
    await dress(); await edit(); q('[data-cast-motion-section]').open = true; await sleep(300); const knob = (n) => q(`[data-motion-fields] [data-motion="${n}"]`); ok('a turned head is little unless one wants it', knob('head').value === '0.15' && knob('sway').value === '0.15' && knob('look').value === 'hover' && knob('glance').checked, json([knob('head').value, knob('sway').value]));
    fill(knob('head'), '0.8'); fill(knob('chest'), '0'); fill(knob('look'), 'all'); click(knob('glance')); await sleep(80); click(knob('parts')); await waitFor(() => qa('.byobu-part-number').length === 8, 'numbers'); await sleep(80); ok('the parts begin where they were found', qa('.byobu-part-number').every((e) => Number(e.value) > 0), json(qa('.byobu-part-number').map((e) => e.value))); const grip662 = q('[data-part-grip="chestPart-move"]'), g0 = grip662.getBoundingClientRect(); grip662.setPointerCapture = () => {}; const drag = (type, x, y) => grip662.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, button: 0, clientX: g0.left + 5 + x, clientY: g0.top + 5 + y })); drag('pointerdown', 0, 0); drag('pointermove', 0, 34); drag('pointerup', 0, 34); await sleep(80); await shoot('motion-settings'); ok('they can be dragged', Math.abs(grip662.getBoundingClientRect().top - g0.top - 34) < 3, String(grip662.getBoundingClientRect().top - g0.top)); await save();
    { const m = cast().motion; ok('all of it is saved with the character', m?.head === 0.8 && m.chest === 0 && m.look === 'all' && m.glance === false && m.chestPart?.y > 0.4 && m.hipPart && !('sway' in m), json(m)); }
    await edit(); q('[data-cast-motion-section]').open = true; await sleep(200); ok('and shown again', knob('head').value === '0.8' && knob('look').value === 'all' && knob('parts').checked); click(knob('still')); await sleep(80); ok('one press stops everything', q('[data-cast-motion-section]').textContent.includes('0%') && knob('still').disabled && knob('breath').value === '0' && knob('look').value === 'off'); click(knob('usual')); await sleep(80); await save(); ok('another brings back what is usual', cast().motion === undefined, json(cast().motion));
    for (const size of ['320x640', '390x844', '844x390']) { window.__hold = size; await waitFor(() => `${innerWidth}x${innerHeight}` === size, size); await sleep(300); await edit(); q('[data-cast-motion-section]').open = true; await sleep(200); click(knob('parts')); await sleep(200); const box662 = q('[data-motion-fields]').getBoundingClientRect(), wide = qa('[data-motion-fields] *').filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.right > innerWidth + 1 || r.left < -1); }).length; q('[data-motion-fields]').scrollIntoView(); await shoot('motion-hold-' + size); ok(`the settings fit at ${size}`, !wide && document.documentElement.scrollWidth <= innerWidth && box662.width > 100, json([wide, box662.width])); click(knob('parts')); await save(); }
    window.__hold = ''; await waitFor(() => innerWidth > 1000, 'wide 662'); native.remove();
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
