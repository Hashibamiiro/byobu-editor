// Findings of the independent 6.5.8 reviews, and figures that breathe and blink, through the real screens.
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

    /* ---------- whoever has gone on is not taken elsewhere ---------- */
    const chatPicker = async (id) => store().selectSession(id);
    await voiced(VOICES); await newChat(['一', 'アリス「1」']); const chatB = store().activeSession.id; await store().createChatSession('A'); await sleep(80);
    let list659 = slowList(); let making = store().createChatSession('新'); await list659.reached(); await chatPicker(chatB); await sleep(80); reply = 'アリス「Bへの返事」'; asked.length = 0;
    let gate659, sending; llmGate = new Promise((r) => { gate659 = r; }); sending = store().sendChatMessage('B-ONLY', null); await waitFor(() => asked.length, 'asked'); list659.release(); await making; await sleep(120);
    ok('a new chat that is done late leaves the chat on screen, and what is being written in it', store().activeSession.id === chatB && store().chatGenerating, json([store().activeSession.title, store().chatGenerating]));
    llmGate = null; gate659(); await sending; await settle(); let all659 = await stored(); const withB = all659.filter((s) => json(s.messages).includes('B-ONLY'));
    ok('what was sent and its reply are in that chat alone', withB.length === 1 && withB[0].id === chatB && withB[0].messages.length === 4 && all659.some((s) => s.title === '新' && !s.messages.length) && store().sessions.some((s) => s.title === '新'), json(all659.map((s) => [s.title, s.messages.length]))); clean();

    await four(); const old659 = store().activeSession.id; let put659 = slowPut(); making = store().createChatSession('次'); await put659.started(); llmGate = new Promise((r) => { gate659 = r; }); asked.length = 0; reply = 'アリス「前の会話の返事」'; sending = store().sendChatMessage('先の会話へ', null); await sleep(80); put659.release(); await making; await sleep(150);
    const during659 = [store().activeSession.id === old659, store().chatGenerating]; llmGate = null; gate659(); await sending; await settle(); all659 = await stored();
    ok('one sent while the new chat is being written stays where it was sent', during659[0] && during659[1] && all659.find((s) => s.id === old659).messages.length === 6 && !store().chatGenerating, json([during659, all659.map((s) => [s.title, s.messages.length])])); clean();

    await four(); const gone659 = store().activeSession.id; list659 = slowList(); const deleting = store().deleteChatSession(gone659); await list659.reached(); llmGate = new Promise((r) => { gate659 = r; }); sending = store().sendChatMessage('消える会話へ', null).catch(() => {}); await sleep(120); list659.release(); await deleting; await sleep(100);
    ok('a chat that is deleted takes along what was sent to it meanwhile', store().activeSession?.id !== gone659 && !store().chatGenerating, json([store().activeSession?.id === gone659, store().chatGenerating])); llmGate = null; gate659(); await sending; await settle(); ok('and does not come back', !(await db.sessions.get(gone659))); clean();

    /* ---------- faces ---------- */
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

    /* The usual picture is replaced: the faces go on the new one. */
    await dress(); await edit(); give(dropBox(), await faceFile('angry')); await sleep(150); await save(); await wear(0, { expression: 'angry' }); await looksLike('#ff0000', '#101010');
    await edit(); click(q('[data-cast-expr-row] button[aria-label="表情「normal」を削除"]')); await sleep(120); give(dropBox(), new File([await figure('#00c0c0')], 'new.png', { type: 'image/png' })); await sleep(200); await save(); await seek(0);
    const angry659 = await looksLike('#ff0000', '#00c0c0'); ok('faces go on the picture that has taken the place of the old one', angry659, json([seen(), cast()]));
    const { canDeleteAsset } = await import('/src/core/assetTrashModel.ts'); ok('and the old one can be deleted', cast().expressions.normal !== 'aki_standing_normal.png' && canDeleteAsset(store().activeCartridge.card, 'aki_standing_normal.png').ok, json(cast()));
    { const rec = await db.cartridges.get('bd'); const c = rec.card.data.extensions.byobu.cast.a; c.faces = ['aki_standing_normal.png', c.expressions.normal]; await db.cartridges.put(rec); await store().selectCartridge('bd'); await sleep(200); await seek(0); ok('also in a work in which both had been written down', await looksLike('#ff0000', '#00c0c0'), json([seen(), cast()])); }
    { const face = cast().expressions.angry, base = cast().expressions.normal; assetResolver.invalidate(); const real = window.createImageBitmap.bind(window); let go; const gate = new Promise((r) => { go = r; }); let held = 0; window.createImageBitmap = async (...a) => { held += 1; await gate; return real(...a); };
      const first = assetResolver.loadUrl(face); await waitFor(() => held >= 2, 'composing'); await db.assets.put({ cartridgeId: 'bd', name: base, mime: 'image/png', blob: await figure('#c800c8') }); assetResolver.invalidate(base); window.createImageBitmap = real; go();
      const colour = async (url) => { const i = new Image(); i.src = url; await i.decode(); return at(i, 0.5, 0.7); }; const a = await colour(await first), b = await colour(await assetResolver.loadUrl(face)); ok('a picture replaced while a face is being laid on it is the one below', a === '#c800c8' && b === '#c800c8', json([a, b])); }

    /* What is a face can be decided; what is no picture is named. */
    const waist = async (color) => { const c = document.createElement('canvas'); c.width = 200; c.height = 600; const g = c.getContext('2d'); g.fillStyle = color; g.beginPath(); g.arc(100, 150, 60, 0, 7); g.fill(); g.fillRect(50, 210, 100, 180); return new Promise((x) => c.toBlob(x, 'image/png')); };
    await dress(); await edit(); give(dropBox(), new File([await waist('#ff8800')], 'happy.png', { type: 'image/png' }), new File([new Uint8Array([1, 2, 3, 4])], 'broken_sad.png', { type: 'image/png' }), await faceFile('angry')); await sleep(150); const before659 = json(cast());
    const wrong = await save(); ok('a file that is no picture is named, and nothing is saved', !wrong && q('[data-cast-manager] form').textContent.includes('画像として読み込めませんでした：broken_sad.png') && json(cast()) === before659, q('[data-cast-manager] form')?.textContent.slice(-200));
    click(q('[data-cast-expr-row] button[aria-label="表情「sad」を削除"]')); await sleep(80); const lay = [...q('[data-cast-expressions-section]').querySelectorAll('[data-cast-expr-row]')].find((r) => r.querySelector('input').value === 'happy').querySelector('[data-cast-lay]'); fill(lay, 'whole'); await sleep(60); lay.scrollIntoView({ block: 'center' }); await shoot('cast-lay'); await save();
    ok('a small whole picture can be kept as one, beside a face', cast().expressions.happy === 'aki_standing_happy.png' || !/patch/.test(cast().expressions.happy) && /_angry_patch\./.test(cast().expressions.angry), json(cast()));

    /* The form belongs to the work it was opened for. */
    { await dress(); const other659 = structuredClone(await db.cartridges.get('bd')); other659.id = 'other'; other659.name = '別の作品'; other659.card.data.extensions.byobu.cast.a = { name: '専用のB人物', slot: 1, voice: 'B-voice', expressions: { normal: 'aki_standing_normal.png', keep: 'aki_standing_normal.png' } }; await db.cartridges.put(other659); await db.assets.bulkPut((await db.assets.where('cartridgeId').equals('bd').toArray()).map((r) => ({ ...r, cartridgeId: 'other' }))); await store().bootstrap(); await store().selectCartridge('bd'); await sleep(200);
      await edit(); give(dropBox(), await faceFile('happy')); await sleep(150); const real = window.createImageBitmap.bind(window); let go; const gate = new Promise((r) => { go = r; }); let held = 0; window.createImageBitmap = async (...a) => { held += 1; await gate; return real(...a); };
      click(q('[data-cast-manager] form button[type=submit]')); await waitFor(() => held, 'telling'); await store().selectCartridge('other'); await sleep(150); window.createImageBitmap = real; go(); await sleep(700);
      const b = (await db.cartridges.get('other')).card.data.extensions.byobu.cast.a, keys = (await db.assets.where('cartridgeId').equals('other').primaryKeys()).map((k) => k[1]); ok('a character is not saved into a work opened meanwhile', b.name === '専用のB人物' && b.voice === 'B-voice' && !!b.expressions.keep && !b.expressions.happy && !keys.some((n) => /happy/.test(n)), json([b, keys.filter((n) => /happy/.test(n))])); if (q('[data-cast-head-close]')) click(q('[data-cast-head-close]')); await store().selectCartridge('bd'); await sleep(200); clean(); }

    /* One person is never shown with the picture of another. */
    await seed(); await seek(0); store().setViewMode('char_portrait', 1); await sleep(400); const single = () => q('.fuf-shot-single img'), single659 = () => { const i = single(); return i?.complete && i.naturalWidth ? at(i, 0.5, 0.5) : '-'; };
    { const first = single659(), load = assetResolver.loadUrl.bind(assetResolver); let go; const gate = new Promise((r) => { go = r; }); assetResolver.invalidate(); await sleep(300); assetResolver.loadUrl = async (n) => { if (n === 'bob') await gate; return load(n); }; store().setViewMode('char_portrait', 2); await sleep(500); const meanwhile = single659(); delete assetResolver.loadUrl; go(); await sleep(400); ok('from one person to another the first is not kept', first === '#dd6666' && meanwhile === '-' && single659() === '#6666dd', json([first, meanwhile, single659()])); }
    { const load = assetResolver.loadUrl.bind(assetResolver); assetResolver.invalidate(); await sleep(300); assetResolver.loadUrl = async (n) => { if (n === 'alice') throw Error('disk'); return load(n); }; store().setViewMode('char_portrait', 1); await sleep(400); ok('nor when hers cannot be read', single659() === '-', single659()); delete assetResolver.loadUrl; }
    store().setChatMode(false);

    /* ---------- breath and blink ---------- */
    const { held: still, HEADROOM } = await import('/src/core/liveSprite.ts'); const EYE = { half: '#ffa500', closed: '#00ffff' };
    /** Eyes: a bar where the head is; opaque, twice the size of the frame. */
    const eyeFile = async (state, name, color = EYE[state], big = state === 'closed' ? 34 : 14) => { const c = document.createElement('canvas'); c.width = 400; c.height = 1200; const g = c.getContext('2d'); g.scale(2, 2); g.fillStyle = color; g.fillRect(60, 90 - big / 2, 80, big); return new File([await new Promise((x) => c.toBlob(x, 'image/png'))], name, { type: 'image/png' }); };
    const alive = () => q('.theatre > button[data-stage-slot="1"] canvas.live-sprite'); const px = (c, x, y) => { const d = c.getContext('2d').getImageData(Math.floor(c.width * x), Math.floor(c.height * (y + HEADROOM) / (1 + HEADROOM)), 1, 1).data; return d[3] < 200 ? '-' : '#' + [...d].slice(0, 3).map((n) => n.toString(16).padStart(2, '0')).join(''); };
    const alike = (a, b) => /^#/.test(a) && a.match(/\w\w/g).every((v, i) => Math.abs(parseInt(v, 16) - parseInt(b.match(/\w\w/g)[i], 16)) < 14); const eyesAre = (color) => waitFor(() => { const c = alive(); return c && onStage().dataset.live && alike(px(c, 0.5, 0.15), color); }, color, 4000).then(() => true, () => false); const eyesNow = () => json([alive() && px(alive(), 0.5, 0.15), onStage()?.dataset.live]);
    const topOf = (c) => { const { data } = c.getContext('2d').getImageData(Math.floor(c.width / 2), 0, 1, c.height); for (let i = 3, y = 0; i < data.length; i += 4, y++) if (data[i] > 128) return y / c.height; return 1; };

    await dress(); await edit(); give(dropBox(), await faceFile('angry'), await eyeFile('half', 'aki_normal_blink1.png'), await eyeFile('closed', 'aki_normal_blink2.png'), await eyeFile('closed', 'aki_angry_blink2.png', '#8000ff'), await eyeFile('closed', 'aki_sad_blink2.png')); await sleep(200);
    ok('files of eyes are told by their names, and those without an expression are shown', q('[data-cast-blinks="normal"]').querySelectorAll('[data-blink]').length === 2 && q('[data-cast-blinks="angry"]').querySelectorAll('[data-blink]').length === 1 && q('[data-cast-lost-blinks]').textContent.includes('aki_sad_blink2.png') && qa('[data-cast-expr-row]').length === 2, q('[data-cast-expressions-section]').textContent.slice(-300));
    q('[data-cast-lost-blinks]').scrollIntoView({ block: 'center' }); await shoot('cast-blinks'); const lost = await save(); ok('they cannot be forgotten', !lost && /重ねる表情「sad」がありません/.test(q('[data-cast-manager] form').textContent)); click(q('[data-cast-lost-blinks] button')); await sleep(60); await save();
    ok('eyes are saved with the character', ['aki_standing_normal_blink1.png', 'aki_standing_normal_blink2.png', 'aki_standing_angry_blink2.png'].every((n) => cast().faces.includes(n)) && (await names659()).includes('aki_standing_angry_blink2.png') && !JSON.stringify(cast().expressions).includes('blink'), json(cast()));
    still.breath = 0; still.blink = 0; await wear(0, { expression: 'normal' }); ok('the figure is drawn over its picture, exactly where it is', await eyesAre('#888888') && (() => { const a = onStage().getBoundingClientRect(), b = alive().getBoundingClientRect(); return Math.abs(a.left - b.left) < 1 && Math.abs(a.bottom - b.bottom) < 1 && Math.abs(a.width - b.width) < 1 && Math.abs(b.height / a.height - 1 - HEADROOM) < 0.01; })() && getComputedStyle(onStage()).opacity === '0', eyesNow());
    still.blink = 0.4; const halfSeen = await eyesAre(EYE.half); still.blink = 1; const closedSeen = await eyesAre(EYE.closed); await shoot('eyes-closed'); ok('eyes close by way of half closed ones', halfSeen && closedSeen, json([halfSeen, closedSeen, eyesNow()]));
    await wear(2, { expression: 'angry' }); ok('another expression has its own', await eyesAre('#8000ff'), eyesNow()); await seek(0); ok('and back', await eyesAre(EYE.closed), eyesNow()); still.blink = 0;
    await wear(0, { outfit: '制服' }); still.blink = 1; await sleep(300); ok('an outfit without any does not blink', alike(px(alive(), 0.5, 0.15), '#777777'), eyesNow()); still.blink = 0; await wear(0, { expression: 'normal' }); await sleep(900);
    { const low = topOf(alive()); const foot = px(alive(), 0.5, 0.97); still.breath = 1; await sleep(200); const high = topOf(alive()), c = alive(), move = (low - high) * (1 + HEADROOM) * 600; ok('with a breath the head goes up, the feet stay', move > 2.4 && move < 4.4 && px(c, 0.5, 0.97) === foot && high > 0, json([move, foot, px(c, 0.5, 0.97)])); still.breath = 0; }
    { const ms = []; still.blink = null; still.breath = null; const from = performance.now(); let blinks = 0, was = false, last = from; while (performance.now() - from < 12000) { await new Promise((r) => requestAnimationFrame(r)); const now = performance.now(); ms.push(now - last); last = now; const shut = alike(px(alive(), 0.5, 0.15), EYE.closed); if (shut && !was) blinks += 1; was = shut; } ms.sort((a, b) => a - b); ok('left alone it blinks every few seconds', blinks >= 1 && blinks <= 6, json([blinks, 'frame', Math.round(ms[Math.floor(ms.length * 0.95)])])); still.blink = 0; still.breath = 0; }

    /* From one expression to the next there is always somebody. */
    { await seek(0); await eyesAre('#888888'); const rect = onStage().getBoundingClientRect(); window.__film = { x: rect.left + rect.width * 0.45, y: rect.top + rect.height * 0.12, width: 12, height: Math.floor(rect.height * 0.6), scale: 1 }; await waitFor(() => window.__filming, 'film'); for (const i of [2, 0, 2, 0]) { await seek(i); await sleep(300); } window.__film = null; await waitFor(() => window.__filmed, 'film end'); let holes = 0; const heads = new Set();
      for (const data of window.__filmed) { const img = new Image(); img.src = 'data:image/png;base64,' + data; await img.decode(); const hex = (y) => at(img, 0.5, y).match(/\w\w/g).map((n) => parseInt(n, 16)); const h = hex(0.02); if (Math.max(...hex(0.9)) > 60) holes += 1; heads.add(h[0] > 150 && h[1] < 90 ? 'angry' : Math.abs(h[0] - h[1]) < 12 ? 'usual' : `?${h}`); }
      ok('between two expressions there is never a frame without either', holes === 0 && [...heads].sort().join() === 'angry,usual' && window.__filmed.length > 8, json([holes, [...heads], window.__filmed.length])); }

    /* It can be turned off: here, for the character, by the picture itself, and when the screen gives out. */
    const { setLiveSprites } = await import('/src/store/liveMotion.ts'); store().setOverlayMode?.('settings'); const box659 = await waitFor(() => q('[data-live-sprites]') ?? (click(qa('button').find((b) => /設定/.test(b.title + (b.getAttribute('aria-label') ?? '')) && !/LLM/.test(b.title))), null), 'settings', 3000).catch(() => null);
    if (box659) { box659.scrollIntoView({ block: 'center' }); await shoot('settings-live'); click(box659); await sleep(150); ok('the setting puts the still picture back', !alive() && !onStage().dataset.live && getComputedStyle(onStage()).opacity === '1'); click(q('[data-live-sprites]')); await sleep(150); ok('and brings it to life again', await eyesAre('#888888'), eyesNow()); } else { ok('the setting is there', false); }
    qa('.settings-shade button').find((b) => /閉じる|✕|×/.test(b.textContent + (b.getAttribute('aria-label') ?? '')))?.click(); store().setOverlayMode?.('none'); setLiveSprites(true); await sleep(150);
    await edit(); q('[data-cast-motion-section] summary').click(); await sleep(150); fill(q('[data-motion="breath"]'), '0'); click(q('[data-motion="own"]')); await sleep(100); fill(q('[data-motion="shoulder"]'), '0.2'); await sleep(200); q('[data-motion-fields]').scrollIntoView({ block: 'center' }); await shoot('cast-motion'); await save(); ok('how a character moves is kept', json(cast().motion) === json({ shoulder: 0.2, waist: 0.62, breath: false }), json(cast().motion));
    { const low = topOf(alive()); still.breath = 1; await sleep(250); ok('one that does not breathe stands still, and blinks', topOf(alive()) === low); still.blink = 1; ok('as before', await eyesAre(EYE.closed), eyesNow()); still.blink = 0; still.breath = 0; }
    { const c = document.createElement('canvas'); c.width = 200; c.height = 600; const g = c.getContext('2d'); g.fillStyle = '#336699'; g.fillRect(0, 0, 200, 600); g.fillStyle = '#ffffff'; g.fillRect(0, 60, 200, 6); await db.assets.put({ cartridgeId: 'bd', name: 'aki_uniform_standing_normal.png', mime: 'image/png', blob: await new Promise((x) => c.toBlob(x, 'image/png')) }); assetResolver.invalidate('aki_uniform_standing_normal.png'); const rec = await db.cartridges.get('bd'); delete rec.card.data.extensions.byobu.cast.a.motion; await db.cartridges.put(rec); await store().selectCartridge('bd'); await sleep(200); await wear(0, { outfit: '制服' }); await sleep(1000); const line659 = () => { const k = alive(); for (let y = 0; y < k.height; y++) if (k.getContext('2d').getImageData(k.width / 2, y, 1, 1).data[0] > 200) return y; }; const a = line659(); still.breath = 1; await sleep(250); ok('a picture with a background is not moved', a === line659() && a > 0, json([a, line659()])); still.breath = 0; await wear(0, { expression: 'normal' }); await sleep(200); }

    { let gl = null; const real = WebGL2RenderingContext.prototype.drawArrays; WebGL2RenderingContext.prototype.drawArrays = function (...x) { gl = this; return real.apply(this, x); }; still.blink = 0.5; await waitFor(() => gl, 'a drawing'); WebGL2RenderingContext.prototype.drawArrays = real; still.blink = 0; await sleep(100); const lose = gl.getExtension('WEBGL_lose_context'); lose.loseContext(); await sleep(250); const bare = !onStage().dataset.live && getComputedStyle(onStage()).opacity === '1' && alive().width === 1; lose.restoreContext(); await sleep(250); ok('when the graphics give out the still picture is there, and it goes on afterwards', bare && await eyesAre('#888888'), json([bare, eyesNow()])); still.blink = 1; ok('with the eyes', await eyesAre(EYE.closed), eyesNow()); still.blink = 0; }

    /* Eyes go out with the work. */
    const { packAudio } = await import('/src/core/packAudio.ts'), { parseAndStoreCharx } = await import('/src/core/charxParser.ts'); { let zip = null; const mk = URL.createObjectURL, clk = HTMLAnchorElement.prototype.click; URL.createObjectURL = (b) => { if (b.size > 3000 && !/^(image|audio)/.test(b.type)) zip = b; return mk.call(URL, b); }; HTMLAnchorElement.prototype.click = function () { if (!this.download) clk.call(this); }; window.confirm = () => true;
      const going = packAudio(store().activeCartridge, () => {}).catch(() => {}); const goOn = await Promise.race([waitFor(() => qa('dialog button,[role=dialog] button').find((b) => /書き出す/.test(b.textContent) && !b.disabled), 'pack dialog'), going]); if (goOn) click(goOn); await going; URL.createObjectURL = mk; HTMLAnchorElement.prototype.click = clk; window.confirm = realConfirm;
      const out = zip ? await parseAndStoreCharx(new File([zip], 'out.charx')) : null; if (out) { await store().selectCartridge(out.id); await waitFor(onStage, 'viewer'); still.blink = 1; } ok('the export has the eyes, and shows them', !!out && await eyesAre(EYE.closed), eyesNow()); still.blink = 0; await store().selectCartridge('bd'); await sleep(200); }

    /* ---------- the request for eyes ---------- */
    { const rec = await db.cartridges.get('bd'); rec.card.data.extensions.byobu.cast.a.faces = []; await db.cartridges.put(rec); await store().selectCartridge('bd'); await sleep(200); }
    await studio('external_assistant', '表情'); fill(q('[data-batch-kind]'), 'blink'); await sleep(150); const request = () => q('[data-art-brief="blink"] [data-brief-output]').value;
    ok('the request counts two for every picture chosen', request().includes(`計${qa('[data-blink-picture]:checked').length * 2}枚`) && qa('[data-blink-picture]').length === 3 && request().includes('顔にかかる髪は透過させずに'), request()); await shoot('blink-brief');
    for (const e of qa('[data-blink-picture]')) if (e.checked !== (e.dataset.blinkPicture === 'aki_standing_normal.png')) click(e); await sleep(100); ok('and one alone is two', request().includes('計2枚') && !request().includes('それぞれについて'), request());
    /* Without a window in front the browser refuses to copy, and then nothing has been handed over. */ Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => {}, write: async (items) => { await items[0].getType('image/png'); } } }); const handOver = async () => { click(await waitFor(() => q('[data-cut-copy]'), 'hand over')); await sleep(400); }; await handOver();
    // The names say nothing; the half closed one came first.
    give(q('[data-blink-input]'), await eyeFile('half', 'Gemini_Generated_Image (70).png', undefined, 30), await eyeFile('closed', 'Gemini_Generated_Image (71).png'), new File([new Uint8Array([1, 2])], 'broken.png', { type: 'image/png' })); await waitFor(() => qa('[data-blink-card]').length === 2, 'two eyes', 8000).catch(() => {}); await sleep(150);
    const card = (s) => q(`[data-blink-card="${s}"] img`); ok('the closed one is told by how much it changes, and a broken file is named', !!card('half') && alike(at(card('half'), 0.5, 0.15), EYE.half) && alike(at(card('closed'), 0.5, 0.15), EYE.closed) && q('[data-image-gen-modal]').textContent.includes('broken.png'), json(qa('[data-blink-card]').map((e) => [e.dataset.blinkCard, at(e.querySelector('img'), 0.5, 0.15)])));
    q('[data-blink-card]').scrollIntoView({ block: 'center' }); await shoot('blink-cards'); window.__hold = '320x700'; await sleep(500); q('[data-blink-batch]').scrollIntoView({ block: 'start' }); await shoot('narrow-blink'); ok('it fits a narrow phone', document.documentElement.scrollWidth <= 320 && qa('[data-blink-batch] button, [data-blink-batch] select, [data-blink-batch] textarea').every((e) => { const b = e.getBoundingClientRect(); return b.left >= 0 && b.right <= 320; }), String(document.documentElement.scrollWidth)); window.__hold = ''; await sleep(400);
    await closeStudio(); await studio('external_assistant', '表情'); fill(q('[data-batch-kind]'), 'blink'); await waitFor(() => qa('[data-blink-card] img').length === 2, 'kept eyes', 4000).catch(() => {}); await sleep(200); ok('they are still there after the window has been closed', !!card('half') && alike(at(card('half'), 0.5, 0.15), EYE.half) && alike(at(card('closed'), 0.5, 0.15), EYE.closed), json([qa('[data-blink-card]').map((e) => [e.dataset.blinkCard, e.querySelector('img').naturalWidth, e.querySelector('img').naturalWidth && at(e.querySelector('img'), 0.5, 0.15)]), !!q('[data-blink-batch]'), q('[data-batch-kind]')?.value, q('[data-image-gen-modal]')?.textContent.slice(0, 300)]));
    fill(q('[data-blink-card="half"] [data-blink-state]'), 'closed'); await sleep(150); ok('they can be exchanged', qa('[data-blink-card]').length === 2 && alike(at(card('closed'), 0.5, 0.15), EYE.half)); fill(q('[data-blink-card="half"] [data-blink-state]'), 'closed'); await sleep(150);
    ok('the face is given, and the eyes are cut out of what comes back', q('[data-cut-give]').value === 'face' && q('[data-cut-first]').checked && q('[data-cut-side="use"]').getAttribute('aria-pressed') === 'true' && !q('[data-tune-option="soft"]') && !!q('[data-cut-place]'), q('[data-blink-batch]').textContent.slice(0, 300));
    click(q('[data-cut-first]')); await waitFor(() => q('[data-tune-option="soft"]'), 'the edge is softened instead'); await sleep(900); click(q('[data-tune-option="soft"]')); await sleep(400); click(q('[data-blink-save]')); await waitFor(() => /まばたき差分を 2 件登録しました/.test(q('[data-image-gen-modal]').textContent), 'registered', 8000).catch(() => {}); await closeStudio(); still.blink = 1; await seek(0); ok('they are given to the character, and used', cast().faces.filter((n) => /_blink[12]/.test(n)).length === 2 && await eyesAre(EYE.closed), json([cast().faces, eyesNow()])); still.blink = 0;

    /* What is registered is what is set, and what had been cut out before stays whole. */
    { const open = async () => { await dress(); const { forgetStudio } = await import('/src/store/studioDraft.ts'); forgetStudio(); await studio('external_assistant', '表情'); fill(q('[data-batch-kind]'), 'blink'); await waitFor(() => q('[data-blink-batch]'), 'blinks'); await sleep(150); await handOver(); };
      const take = async (...files) => { give(q('[data-blink-input]'), ...files); await waitFor(() => qa('[data-blink-card] img').length === files.length && !q('[data-blink-save]').disabled && q('[data-oval-slide="wide"]'), 'taken', 12000); await sleep(100); };
      const saved = async (state) => { const name = cast().faces?.find((n) => n.includes(state)), row = name && await db.assets.get(['bd', name]); if (!row) return null; const b = await createImageBitmap(row.blob), c = document.createElement('canvas'); c.width = b.width; c.height = b.height; const g = c.getContext('2d'); g.drawImage(b, 0, 0); const d = g.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 24) n += 1; return { n, at: (x, y) => d[(Math.floor(c.height * y) * c.width + Math.floor(c.width * x)) * 4 + 3] }; };
      const register = async () => { click(q('[data-blink-save]')); return waitFor(() => /まばたき差分を \d 件登録しました/.test(q('[data-image-gen-modal]').textContent), 'registered', 8000).then(() => true, () => false); }, painted = 160 * 28, slideTo = (name, v) => { const e = q(`[data-oval-slide="${name}"]`); if (e) fill(e, String(v)); };
      await open(); ok('one picture is asked for at a time', qa('[data-blink-picture]').length > 1 && qa('[data-blink-picture]:checked').length === 1);
      await take(await eyeFile('half', 'Gemini_Generated_Image (80).png')); ok('a picture of no more than the eyes is known to be cut out already', q('[data-blink-ready]')?.checked && !q('[data-cut-place]'));
      if (q('[data-blink-card]').dataset.blinkCard !== 'half') { fill(q('[data-blink-state]'), 'half'); await sleep(200); } await register(); let got = await saved('blink1'); ok('and is registered as it came', !!got && got.n > painted * 0.88, json([got?.n, painted]));
      ok('the next picture is offered then', qa('[data-blink-picture]:checked').length === 1); await closeStudio();
      const marked = async () => { const c = document.createElement('canvas'); c.width = 400; c.height = 1200; const g = c.getContext('2d'); g.drawImage(await createImageBitmap(await eyeFile('closed', 'x.png', undefined, 60)), 0, 0); g.fillStyle = '#ff8800'; g.fillRect(170, 590, 60, 70); return new File([await new Promise((r) => c.toBlob(r, 'image/png'))], 'Gemini_Generated_Image (81).png', { type: 'image/png' }); };
      await open(); await take(await marked()); const held = at(q('[data-blink-card] img'), 0.5, 0.52); click(q('[data-cut-first]')); await sleep(1300); ok('one picture is made anew when cutting is turned off', !alike(held, '#ff8800') && alike(at(q('[data-blink-card] img'), 0.5, 0.52), '#ff8800'), json([held, at(q('[data-blink-card] img'), 0.5, 0.52)])); await register(); got = await saved('blink2'); ok('and registered whole', got?.at(0.5, 0.52) > 200, String(got?.at(0.5, 0.52))); await closeStudio();
      await open(); await take(await eyeFile('closed', 'Gemini_Generated_Image (82).png', undefined, 60)); slideTo('wide', 0.02); await register(); got = await saved('blink2'); ok('registered at once after the oval was changed, it is cut by the new one', !!got && got.n > 0 && got.at(0.34, 0.15) === 0, json([got?.n, got?.at(0.34, 0.15)])); await closeStudio();
      await open(); await take(await eyeFile('closed', 'Gemini_Generated_Image (83).png', undefined, 60)); slideTo('y', 0.9); const before659 = json(cast().faces ?? []); click(q('[data-blink-save]')); await waitFor(() => /登録していません/.test(q('[data-image-gen-modal]').textContent), 'told', 6000).catch(() => {}); ok('where the oval holds nothing of the picture, nothing is registered, and that is told', !!q('[data-blink-empty]') && /登録していません/.test(q('[data-image-gen-modal]').textContent) && json(cast().faces ?? []) === before659); 
      // Found late, the place does not undo what has been set by hand meanwhile.
      slideTo('y', 0.15); await waitFor(() => !q('[data-blink-empty]') && !q('[data-cut-place]').disabled, 'cut again', 6000).catch(() => {}); await sleep(200); { const real = window.createImageBitmap; let go; const gate = new Promise((r) => { go = r; }); window.createImageBitmap = async (...a) => { await gate; return real(...a); }; click(q('[data-cut-place]')); await sleep(60); slideTo('wide', 0.123); await sleep(60); window.createImageBitmap = real; go(); await sleep(900); }
      ok('the oval set by hand stays, though the place is found later', q('[data-oval-slide="wide"]').value === '0.123', q('[data-oval-slide="wide"]').value);
      if (!q('[data-cut-two]').checked) { click(q('[data-cut-two]')); await sleep(80); } const two = () => qa('[data-oval-choose]'), x0 = q('[data-oval-slide="x"]').value; click(two().find((b) => b.getAttribute('aria-pressed') === 'false')); await sleep(60); const x1 = q('[data-oval-slide="x"]').value; slideTo('x', 0.7); await sleep(60); ok('either oval can be chosen and moved without a pointer', two().length === 2 && x0 !== x1 && q('[data-oval-slide="x"]').value === '0.7' && q('[data-oval-slide="x"]').getAttribute('aria-valuetext') === '70.0%', json([x0, x1, q('[data-oval-slide="x"]').value]));
      q('[data-cut-desk]').scrollIntoView({ block: 'start' }); await shoot('two-ovals'); click(q('[data-blink-card] button')); await closeStudio();
      const faces = async () => { await dress(); const { forgetStudio } = await import('/src/store/studioDraft.ts'); forgetStudio(); await studio('external_assistant', '表情'); await pickBase('aki_standing_normal.png'); if (!q('[data-brief-face]').checked) { click(q('[data-brief-face]')); await sleep(100); } await handOver(); }, batch = () => qa('[data-image-gen-modal] input[type=file][multiple]').at(-1);
      const drawn = async (draw, name) => { const c = document.createElement('canvas'); c.width = 400; c.height = 1200; draw(c.getContext('2d')); return new File([await new Promise((r) => c.toBlob(r, 'image/png'))], name, { type: 'image/png' }); };
      await faces(); give(batch(), await faceFile('angry')); await waitFor(() => q('[data-batch-cut] img')?.naturalWidth && q('[data-oval-slide="wide"]'), 'a face', 8000); slideTo('wide', 0.5); click(button('選択した差分を人物へ一括登録')); await waitFor(() => /一括登録しました/.test(q('[data-image-gen-modal]').textContent), 'registered', 8000).catch(() => {}); const row = await db.assets.get(['bd', cast().expressions.angry ?? '']), bits = row && await createImageBitmap(row.blob), c2 = document.createElement('canvas'), g2 = (c2.width = 400, c2.height = 1200, c2.getContext('2d')); if (bits) g2.drawImage(bits, 0, 0); ok('an expression registered at once after the oval was changed is cut by the new one', g2.getImageData(96, 180, 1, 1).data[3] > 100, String(g2.getImageData(96, 180, 1, 1).data[3])); await closeStudio();
      await faces(); give(batch(), await drawn((g) => { g.filter = 'blur(14px)'; g.fillStyle = '#ff0000'; g.beginPath(); g.ellipse(120, 180, 60, 100, 0, 0, 7); g.fill(); }, 'x_angry.png')); await waitFor(() => q('[data-batch-key]'), 'a soft one', 8000); await sleep(300); ok('an expression with a wide soft edge, finished elsewhere, is used as it is', !!q('[data-batch-ready]')?.checked && !q('[data-batch-cut]')); click(q('[data-batch-ready]')); await waitFor(() => q('[data-batch-cut]'), 'cut after all', 5000).catch(() => {}); ok('and can be cut after all', !!q('[data-batch-cut]')); await closeStudio();
      await faces(); fill(await waitFor(() => q('[data-cut-give]'), 'what is given'), 'whole'); await sleep(80); click(q('[data-cut-first]')); await sleep(80); give(batch(), await drawn((g) => { g.scale(2, 2); g.fillStyle = '#ff0000'; g.beginPath(); g.arc(100, 90, 60, 0, 7); g.fill(); g.fillRect(50, 150, 100, 450); }, 'x_angry.png')); await waitFor(() => q('[data-batch-key]'), 'a whole one', 8000); await sleep(300); ok('of a whole figure the face is cut out when that is chosen', !!q('[data-batch-cut]') && !!q('[data-batch-part]')); click(q('[data-brief-face]')); await sleep(80); await closeStudio(); (await import('/src/store/studioDraft.ts')).forgetStudio(); await dress(); }

    /* What was made elsewhere, for ovals nobody has looked at, is not cut by them; and a button tells by itself that it has copied. */
    { const { forgetStudio } = await import('/src/store/studioDraft.ts'), batch = () => qa('[data-image-gen-modal] input[type=file][multiple]').at(-1), cards = () => qa('[data-batch-key]');
      let also = async () => {}; const fresh = async (kind) => { await dress(); await also(); forgetStudio(); await studio('external_assistant', '表情'); fill(q('[data-batch-kind]'), kind); await sleep(100); if (kind === 'expressions') { await pickBase('aki_standing_normal.png'); if (!q('[data-brief-face]').checked) { click(q('[data-brief-face]')); await sleep(100); } } };
      const drawn = async (draw, name) => { const c = document.createElement('canvas'); c.width = 400; c.height = 1200; draw(c.getContext('2d')); return new File([await new Promise((r) => c.toBlob(r, 'image/png'))], name, { type: 'image/png' }); };
      const solid = async (name) => { const row = name && await db.assets.get(['bd', name]); if (!row) return -1; const b = await createImageBitmap(row.blob), g = Object.assign(document.createElement('canvas'), { width: b.width, height: b.height }).getContext('2d'); g.drawImage(b, 0, 0); const d = g.getImageData(0, 0, b.width, b.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 24) n += 1; return n; };
      const adoptAll = async () => { click(button('選択した差分を人物へ一括登録')); await waitFor(() => /一括登録しました/.test(q('[data-image-gen-modal]').textContent), 'registered', 8000).catch(() => {}); };
      const near = (g) => { g.fillStyle = '#ff0000'; g.fillRect(100, 260, 200, 250); };
      await fresh('expressions'); give(batch(), await drawn(near, 'x_angry.png')); await waitFor(() => cards().length, 'a large face', 8000); await sleep(200); const asIs = !!q('[data-batch-ready]')?.checked, told659 = /そのまま使います/.test(q('[data-image-gen-modal]').textContent); await adoptAll(); let n = await solid(cast().expressions.angry); ok('a face with hard edges, finished elsewhere, is registered whole', asIs && told659 && Math.abs(n - 50000) < 1500, json([asIs, told659, n]));
      await closeStudio(); await studio('external_assistant', '表情'); await sleep(200); ok('what has been registered is not offered again', cards().length === 0, String(cards().length)); await closeStudio();
      await fresh('expressions'); const copied = []; const clip = Object.getOwnPropertyDescriptor(navigator, 'clipboard'); let refuse = false; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (s) => { if (refuse) throw Error('no'); copied.push(s); }, write: async (items) => { if (refuse) throw Error('no'); copied.push(await items[0].getType('image/png')); } } });
      for (const sel of ['[data-cut-copy]', '[data-copy-brief]']) { const b = q(sel), wide = b.getBoundingClientRect().width, was = b.textContent; click(b); await waitFor(() => q(sel).dataset.copied === 'done', 'told', 4000).catch(() => {}); const t1 = q(sel).textContent, w1 = q(sel).getBoundingClientRect().width; if (sel === '[data-cut-copy]') { b.scrollIntoView({ block: 'center' }); await shoot('copied'); } await waitFor(() => !q(sel).dataset.copied, 'back', 4000).catch(() => {}); ok(`the button itself tells that it has copied ${sel}`, /コピーしました/.test(t1) && q(sel).textContent === was && Math.abs(w1 - wide) < 0.6, json([was, t1, wide, w1])); }
      refuse = true; click(q('[data-cut-copy]')); await waitFor(() => q('[data-copy-failed]'), 'failed', 3000).catch(() => {}); ok('and where it has not, with what to do instead', q('[data-cut-copy]').dataset.copied === 'failed' && /参照画像を保存/.test(q('[data-copy-failed]')?.textContent ?? '') && copied.length === 2, json([q('[data-cut-copy]').textContent, copied.length])); await shoot('copy-failed'); if (clip) Object.defineProperty(navigator, 'clipboard', clip); else delete navigator.clipboard;
      // Now a picture has been handed over: the same one is cut.
      give(batch(), await drawn(near, 'x_angry.png')); await waitFor(() => cards().length, 'after handing over', 8000); await sleep(200); ok('once a picture has been handed over, what comes back is cut', !q('[data-batch-ready]').checked && !!q('[data-batch-cut]')); await closeStudio();
      await fresh('expressions'); click(q('[data-cut-copy]')); await sleep(300); give(batch(), await drawn((g) => { g.fillStyle = '#ffffff'; g.fillRect(0, 0, 400, 1200); g.fillStyle = '#ff0000'; g.fillRect(140, 120, 120, 160); }, 'Gemini_Generated_Image - 2027-01-01T143551.254.png')); await waitFor(() => cards().length, 'a white ground', 8000); await sleep(200); ok('a picture with a background is cut too, as the box says', q('[data-cut-first]').checked && !!q('[data-batch-part]') && !!q('[data-batch-cut]'));
      ok('a time in the name of a file is no expression', !/01T/i.test(cards()[0].dataset.batchKey) && !!q('[data-batch-unnamed]'), cards()[0].dataset.batchKey); if (q('[data-batch-part]')) { const e = q('[data-oval-slide="y"]'); if (e) fill(e, '0.95'); await waitFor(() => q('[data-batch-empty]'), 'nothing there', 4000).catch(() => {}); } await closeStudio();
      await fresh('blink'); const big = await drawn((g) => { g.fillStyle = '#00ffff'; g.fillRect(110, 140, 180, 90); }, 'Gemini_Generated_Image (91).png'); give(q('[data-blink-input]'), big); await waitFor(() => q('[data-blink-card]') && !q('[data-blink-save]').disabled, 'eyes', 8000); await sleep(200); const whole659 = q('[data-blink-ready]').checked; click(q('[data-blink-save]')); await waitFor(() => /件登録しました/.test(q('[data-image-gen-modal]').textContent), 'registered', 8000).catch(() => {}); n = await solid(cast().faces?.find((f) => /_blink[12]/.test(f))); ok('eyes with hard edges, finished elsewhere, are registered whole', whole659 && Math.abs(n - 16200) < 600, json([whole659, n])); await closeStudio();
      // The shape of a picture tells nothing until one has been handed over from here: not its likeness to the oval, no box that is ticked, no copy that was refused.
      const oval = (g) => { g.fillStyle = '#ff0000'; g.beginPath(); g.ellipse(208, 222, 66, 139, 0, 0, 7); g.fill(); }, says = () => q('[data-image-gen-modal]').textContent;
      const clip706 = Object.getOwnPropertyDescriptor(navigator, 'clipboard'), clipboard = (write) => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { write, writeText: async () => {} } });
      const kept = async (what, before) => { await fresh('expressions'); await before(); const f = await drawn(oval, 'x_angry.png'); give(batch(), f); await waitFor(() => cards().length, what, 8000).catch(() => {}); await sleep(200); const all = await createImageBitmap(f), g = Object.assign(document.createElement('canvas'), { width: 400, height: 1200 }).getContext('2d'); g.drawImage(all, 0, 0); const sum = (d) => { let s = 0; for (let i = 3; i < d.length; i += 4) s += d[i]; return Math.round(s / 255); }, was = sum(g.getImageData(0, 0, 400, 1200).data); await adoptAll(); const row = await db.assets.get(['bd', cast().expressions.angry ?? '']); let now = -1; if (row) { g.clearRect(0, 0, 400, 1200); g.drawImage(await createImageBitmap(row.blob), 0, 0); now = sum(g.getImageData(0, 0, 400, 1200).data); } ok(`a finished face in the shape of the oval stays as it is: ${what}`, Math.abs(now - was) < was * 0.01, json([was, now])); await closeStudio(); };
      await kept('nothing touched', async () => {});
      await kept('the box ticked anew', async () => { for (let i = 0; i < 2; i += 1) { click(q('[data-cut-first]')); await sleep(80); } });
      await kept('the copy refused', async () => { clipboard(async () => { throw new DOMException('no', 'NotAllowedError'); }); click(q('[data-cut-copy]')); await waitFor(() => q('[data-copy-failed]'), 'refused', 3000).catch(() => {}); });
      const figure706 = (g) => { g.fillStyle = '#ff0000'; g.beginPath(); g.arc(200, 180, 120, 0, 7); g.fill(); g.fillRect(100, 300, 200, 900); };
      await fresh('expressions'); give(batch(), await drawn(figure706, 'x_happy.png')); await waitFor(() => cards().length, 'a whole figure', 8000).catch(() => {}); await sleep(200); ok('a whole figure made elsewhere is a picture of its own, and that is told', cards().length === 1 && !q('[data-batch-part]') && /1枚の立ち絵として取り込みました/.test(says())); await closeStudio();
      await fresh('expressions'); clipboard(async (items) => { await items[0].getType('image/png'); }); click(q('[data-cut-copy]')); await sleep(400); give(batch(), await drawn(figure706, 'x_happy.png')); await waitFor(() => cards().length, 'a whole figure', 8000).catch(() => {}); await sleep(200); ok('of one that has come back the face is used, and that is told', !!q('[data-batch-part]') && !!q('[data-batch-cut]') && /顔だけを切り抜きました/.test(says()));
      // One that has been registered makes room for a new one of its name.
      await adoptAll(); give(batch(), await drawn(near, 'y_happy.png'));
      const locked = ['[data-batch-actor]', '[data-batch-kind]'].map((s) => s); await sleep(0); const held706 = []; for (let i = 0; i < 200 && !/読み込みました/.test(says()); i += 1) { held706.push(locked.every((s) => q(s)?.disabled)); await sleep(5); } await sleep(300);
      ok('while pictures are taken in, the character and the kind stay', held706.some(Boolean) && !q('[data-batch-actor]')?.disabled, json(held706.slice(0, 6)));
      ok('a registered expression makes room for a new picture of its name', cards().length === 1 && cards()[0].value === 'happy', json(cards().map((c) => c.value))); await closeStudio();
      // The same for the eyes.
      await fresh('blink'); fill(q('[data-cut-give]'), 'part'); await sleep(100); give(q('[data-blink-input]'), await drawn(near, 'Gemini_Generated_Image (92).png')); await waitFor(() => q('[data-blink-card]') && !q('[data-blink-save]').disabled, 'eyes', 8000).catch(() => {}); await sleep(200); const asIs706 = !!q('[data-blink-ready]')?.checked; click(q('[data-blink-save]')); await waitFor(() => /件登録しました/.test(says()), 'registered', 8000).catch(() => {}); n = await solid(cast().faces?.find((f) => /_blink[12]/.test(f))); ok('a large picture of the eyes made elsewhere is registered whole, whatever is to be handed over', asIs706 && Math.abs(n - 50000) < 1500, json([asIs706, n])); await closeStudio();
      await fresh('blink'); fill(q('[data-cut-give]'), 'part'); await sleep(100); click(q('[data-cut-copy]')); await sleep(400); give(q('[data-blink-input]'), await drawn(near, 'Gemini_Generated_Image (93).png')); await waitFor(() => q('[data-blink-card]') && !q('[data-blink-save]').disabled, 'eyes', 8000).catch(() => {}); await sleep(200); ok('after the eyes alone have been handed over, what comes back is cut', q('[data-blink-ready]') && !q('[data-blink-ready]').checked); await closeStudio();
      // Another file of the same pose shares the ovals, but has not been handed over with it.
      { const saved = HTMLAnchorElement.prototype.click, downs = []; HTMLAnchorElement.prototype.click = function () { if (this.download) downs.push(this.download); else saved.call(this); };
        also = async () => { await db.assets.put({ ...(await db.assets.get(['bd', 'aki_standing_normal.png'])), name: 'aki_standing_normal_1.png' }); };
        const saveIt = async () => { const had = downs.length; click(button('参照画像を保存')); await waitFor(() => downs.length > had, 'saved', 3000).catch(() => {}); await sleep(200); return downs.length > had; };
        const alpha = async (blob) => { const g = Object.assign(document.createElement('canvas'), { width: 400, height: 1200 }).getContext('2d'); g.drawImage(await createImageBitmap(blob), 0, 0); const d = g.getImageData(0, 0, 400, 1200).data; let s = 0; for (let i = 3; i < d.length; i += 4) s += d[i]; return Math.round(s / 255); };
        const taken = async (name) => { const f = await drawn(oval, name); give(batch(), f); await waitFor(() => cards().length, name, 8000).catch(() => {}); await sleep(250); return f; }, registered = async () => { await adoptAll(); const row = await db.assets.get(['bd', cast().expressions.angry ?? '']); return row ? alpha(row.blob) : -1; };
        await fresh('expressions'); const gone = await saveIt(); await pickBase('aki_standing_normal_1.png'); let f = await taken('x_angry.png'), was = await alpha(f), now = await registered();
        ok('a finished face stays as it is after another picture of the same pose has been handed over', gone && Math.abs(now - was) < was * 0.01, json([gone, was, now])); await closeStudio();
        await fresh('expressions'); await saveIt(); f = await taken('x_angry.png'); now = await registered(); ok('and is cut after its own has been', now > 0 && now < was * 0.95, json([was, now])); await closeStudio();
        // Nothing was saved: nothing has been handed over.
        await fresh('expressions'); fill(q('[data-cut-give]'), 'whole'); await sleep(100); const get = db.assets.get; db.assets.get = async function () { return undefined; }; const resolver = (await import('/src/core/assetResolver.ts')).assetResolver, pic706 = resolver.pictureOf; resolver.pictureOf = async () => undefined; const began = downs.length;
        click(button('参照画像を保存')); await sleep(400); db.assets.get = get; resolver.pictureOf = pic706; const nothing = downs.length === began, why = /見つかりません/.test(says()); fill(q('[data-cut-give]'), 'face'); await sleep(100); f = await taken('x_angry.png'); now = await registered();
        ok('a picture that could not be saved has not been handed over, and that is told', nothing && why && Math.abs(now - was) < was * 0.01, json([nothing, why, was, now])); await closeStudio();
        // Taken off the picture and laid on it again.
        await fresh('expressions'); f = await taken('x_angry.png'); for (let i = 0; i < 2; i += 1) { const on = q('[data-batch-lay]').checked; click(q('[data-batch-lay]')); await waitFor(() => !q('[data-batch-lay]').disabled && q('[data-batch-lay]').checked !== on, 'laid', 5000).catch(() => {}); await sleep(100); } const still = !!q('[data-batch-ready]')?.checked; now = await registered();
        ok('a finished face that is taken off and laid on again stays as it is', still && Math.abs(now - was) < was * 0.01, json([still, was, now])); await closeStudio();
        // A box is no hand that moves an oval.
        await fresh('blink'); click(qa('[data-image-gen-modal] button').find((b) => b.textContent.trim() === '使う範囲')); await sleep(100); const two = q('[data-cut-two]'); click(two); await sleep(150); fill(q('[data-batch-kind]'), 'expressions'); await sleep(150); await pickBase('aki_standing_normal.png'); if (!q('[data-brief-face]').checked) { click(q('[data-brief-face]')); await sleep(100); } f = await taken('x_angry.png'); ok('an oval for each eye, chosen by a box, hands nothing over', !!two && !!q('[data-batch-ready]')?.checked, json([!!two, !!q('[data-batch-ready]')])); await closeStudio();
        // While the first are being taken in, neither names nor tabs can be changed.
        await fresh('expressions'); await taken('x_happy.png'); const real = window.createImageBitmap; window.createImageBitmap = async (...a) => { await sleep(60); return real(...a); }; const shut = [];
        give(batch(), await drawn(oval, 'x_angry.png')); for (let i = 0; i < 400 && cards().length < 2; i += 1) { const all = [cards()[0], q('[data-batch-pick]'), q('[data-cut-copy]'), q('[data-brief-save]'), q('[data-cut-first]')]; shut.push(all.every((e) => e?.disabled)); await sleep(5); } window.createImageBitmap = real; await sleep(200);
        ok('while pictures are taken in, those that are there keep their names, and none is handed over', shut.some(Boolean) && !cards()[0].disabled && !q('[data-cut-copy]').disabled, json([shut.length, shut.filter(Boolean).length])); await closeStudio();
        await fresh('blink'); window.createImageBitmap = async (...a) => { await sleep(60); return real(...a); }; give(q('[data-blink-input]'), await drawn(near, 'Gemini_Generated_Image (94).png')); let away = 0; for (let i = 0; i < 400 && !q('[data-blink-card]'); i += 1) { const tab = qa('[data-image-gen-modal] [role=tab]').find((b) => /単発/.test(b.textContent)); if (tab && !tab.disabled && q('[data-blink-save]') === null && i > 4) { click(tab); away += 1; break; } await sleep(5); } window.createImageBitmap = real; await sleep(600);
        ok('eyes that are being taken in are not left behind by another tab', !away && qa('[data-blink-card]').length === 1, json([away, qa('[data-blink-card]').length])); await closeStudio();
        // 7.0.7: a large face with all its hair, finished elsewhere with a soft edge, after the picture has been handed over.
        const hair = (g) => { const e = g.createRadialGradient(0, 0, 0.45, 0, 0, 1); e.addColorStop(0, '#ff0000'); e.addColorStop(1, '#ff000000'); g.save(); g.translate(200, 330); g.scale(198, 325); g.fillStyle = e; g.fillRect(-1, -1, 2, 2); g.restore(); };
        await fresh('expressions'); await saveIt(); give(batch(), await drawn(hair, 'x_angry.png')); await waitFor(() => cards().length, 'hair', 8000).catch(() => {}); await sleep(250); ok('a large soft face that ends above the feet is not cut without a look at its shape', !!q('[data-batch-ready]')?.checked && !q('[data-batch-cut]')); await closeStudio();
        await fresh('expressions'); await saveIt(); give(batch(), await drawn(figure706, 'x_angry.png')); await waitFor(() => cards().length, 'figure', 8000).catch(() => {}); await sleep(250); ok('a whole figure that has come back is still cut', !!q('[data-batch-cut]')); await closeStudio();
        // The box ticked for one picture is not for another.
        await fresh('expressions'); for (let i = 0; i < 2; i += 1) { click(q('[data-cut-first]')); await sleep(80); } await pickBase('aki_standing_normal_1.png'); give(batch(), await drawn(figure706, 'x_angry.png')); await waitFor(() => cards().length, 'other', 8000).catch(() => {}); await sleep(250); ok('the box ticked for one picture does not cut what belongs to another', cards().length === 1 && !q('[data-batch-part]')); await closeStudio();
        // Nothing painted.
        await fresh('expressions'); give(batch(), await drawn(() => {}, 'x_angry.png')); await waitFor(() => /何も描かれていない/.test(says()) || cards().length, 'blank', 8000).catch(() => {}); ok('an empty picture is not taken in as an expression', !cards().length && /何も描かれていない/.test(says())); await closeStudio();
        await fresh('blink'); give(q('[data-blink-input]'), await drawn(() => {}, 'Gemini_Generated_Image (95).png')); await waitFor(() => /何も描かれていない/.test(says()) || q('[data-blink-card]'), 'blank eyes', 8000).catch(() => {}); ok('nor as eyes', !q('[data-blink-card]') && /何も描かれていない/.test(says())); await closeStudio();
        // Eyes that were cut for one picture, moved to one that has not been handed over.
        await fresh('blink'); await handOver(); give(q('[data-blink-input]'), await drawn(near, 'Gemini_Generated_Image (96).png')); await waitFor(() => q('[data-blink-card]') && !q('[data-blink-save]').disabled, 'eyes', 8000).catch(() => {}); await sleep(200); { const cutBefore = q('[data-blink-ready]')?.checked === false, sel = q('[data-blink-card] select'), other = [...sel.options].find((o) => o.value !== sel.value); fill(sel, other.value); await waitFor(() => q('[data-blink-card]')?.dataset.picture === other.value && !q('[data-blink-save]').disabled, 'moved', 5000).catch(() => {}); await sleep(200); ok('eyes moved to a picture that has not been handed over are whole', cutBefore && q('[data-blink-ready]')?.checked === true, json([cutBefore, other.value])); } await closeStudio();
        // Ovals placed by the button hand nothing over.
        await fresh('blink'); give(q('[data-blink-input]'), await drawn(figure706, 'Gemini_Generated_Image (97).png')); await waitFor(() => q('[data-blink-card]') && !q('[data-blink-save]').disabled, 'figure', 8000).catch(() => {}); await sleep(200); click(q('[data-cut-place]')); await sleep(600); click(qa('[data-blink-card] button').at(-1)); await sleep(200); give(q('[data-blink-input]'), await drawn(near, 'Gemini_Generated_Image (98).png')); await waitFor(() => q('[data-blink-card]') && !q('[data-blink-save]').disabled, 'eyes', 8000).catch(() => {}); await sleep(200); ok('ovals that were placed by themselves hand nothing over', q('[data-blink-ready]')?.checked === true); await closeStudio();
        // The other windows, and closing this one, while pictures are being taken in.
        await fresh('expressions'); const slow710 = window.createImageBitmap; window.createImageBitmap = async (...a) => { await sleep(80); return slow710(...a); }; give(batch(), await drawn(near, 'x_angry.png')); let shut710 = false; for (let i = 0; i < 300 && !cards().length; i += 1) { shut710 ||= ['[data-switch-to-sfx]', '[data-switch-to-scene]', '[data-imggen-preset-select]'].every((s) => q(s)?.disabled) && qa('[data-image-gen-modal] [role=tab]').filter((b) => b.disabled).length === 2; await sleep(5); } ok('no other window and no other service while expressions are taken in', shut710);
        give(batch(), await drawn(near, 'x_sad.png')); await sleep(60); store().setImageGenOpen(false); await sleep(1500); window.createImageBitmap = slow710; await studio('external_assistant', '表情'); await waitFor(() => cards().length > 1, 'kept', 4000).catch(() => {}); ok('what was being taken in when the window was closed is there when it is opened again', cards().length === 2 && qa('[data-image-gen-modal] img').every((i) => i.naturalWidth || !i.complete), json(cards().map((c) => c.value))); await closeStudio();
        HTMLAnchorElement.prototype.click = saved; also = async () => {}; }
      if (clip706) Object.defineProperty(navigator, 'clipboard', clip706); else delete navigator.clipboard;
      await fresh('expressions'); click(q('[data-brief-face]')); await sleep(80); await closeStudio(); forgetStudio(); await dress(); }

    /* A face from elsewhere can be laid on or not. */
    await studio('external_assistant', '表情'); fill(q('[data-batch-kind]'), 'expressions'); await pickBase('aki_standing_normal.png'); give(batchInput(), new File([await waist('#ff8800')], 'happy.png', { type: 'image/png' })); await waitFor(() => qa('[data-batch-key]').length === 1, 'one'); await sleep(150); const wasPart = !!q('[data-batch-part]'); click(q('[data-batch-lay]')); await waitFor(() => !q('[data-batch-lay]').disabled && !!q('[data-batch-part]') !== wasPart, 'changed', 4000).catch(() => {}); if (q('[data-batch-part]')) { click(q('[data-batch-lay]')); await sleep(300); }
    ok('what was taken for a face can be a picture of its own', wasPart && !q('[data-batch-part]') && at(q('[data-image-gen-modal] .byobu-board-card img'), 0.5, 0.9) === '#000000'); await closeStudio();

    /* ---------- a scene, and how one waits in it ---------- */
    await voiced(VOICES, (rec) => { const e = rec.card.data.extensions; e.byobu.cast.a.expressions.じゃんけん = 'bob'; e.byobuWorld.scenes[0].expression = 'じゃんけん'; }); await enter(); await sleep(200); const waits = actor(); await round('rock', 0.99); await sleep(200); ok('before the first hand she waits as she was told to', waits === 'bob' && Object.keys(HANDS).includes(actor()), json([waits, actor()])); { const c = q('.byobu-scene-actor[data-on="true"] canvas.live-sprite'), i = c?.previousElementSibling; const a = i?.getBoundingClientRect(), b = c?.getBoundingClientRect(); ok('and she breathes there too, in her place', !!c && !!i.dataset.live && Math.abs(a.left - b.left) < 1 && Math.abs(a.bottom - b.bottom) < 1, json([a, b])); } leave(); await sleep(200);

    /* ---------- NovelAI ---------- */
    store().updateImageGenConfig?.(undefined); await dress(); const { setSecret } = await import('/src/core/secretVault.ts').catch(() => ({})); void setSecret; await studio('novelai_v45', '接続先'); ok('NovelAI has its own address from the start', q('[data-imggen-base-url]').value === 'https://image.novelai.net', q('[data-imggen-base-url]').value);
    { const modelBox = () => qa('[data-image-gen-modal] label').find((l) => l.textContent.startsWith('モデル名'))?.querySelector('input'); const setModel = async (m) => { click(qa('[data-image-gen-modal] [role=tab]').find((b) => b.textContent.includes('接続先'))); await waitFor(modelBox, 'model'); fill(modelBox(), m); await sleep(60); click(qa('[data-image-gen-modal] [role=tab]')[0]); await waitFor(() => q('[data-nai-images]'), 'panel'); await sleep(80); }; const choose = async (name) => { const s = await waitFor(() => q('[data-nai-pick-reference]'), 'pick'); await waitFor(() => [...s.options].some((o) => o.value === name), name); fill(s, name); await sleep(300); };
      await setModel('nai-diffusion-5-full'); fill(q('[data-nai-cfg-rescale]'), '0.4'); await sleep(60); click(q('[data-nai-economy="on"]')); await sleep(80); const light = [q('[data-nai-cfg-rescale]').disabled, q('[data-nai-cfg-rescale]').value]; click(qa('[data-nai-economy]').find((b) => b.dataset.naiEconomy !== 'on')); await sleep(80); ok('economy has no rescale, and the number is still there afterwards', light[0] && Number(light[1]) === 0 && Number(q('[data-nai-cfg-rescale]').value) === 0.4, json([light, q('[data-nai-cfg-rescale]').value]));
      await choose('aki_standing_normal.png'); await choose('aki_uniform_standing_normal.png'); fill(qa('[data-nai-reference-kind]')[1], 'costume'); await sleep(80); const both = q('[data-nai-reference-cost]').textContent; await setModel('nai-diffusion-4-5-full'); const one = q('[data-nai-reference-cost]')?.textContent ?? ''; ok('only references that are sent are counted', both.includes('+10') && one.includes('+5'), json([both, one])); } await closeStudio();
    native.remove();

    AudioBufferSourceNode.prototype.start = realStart; AudioBufferSourceNode.prototype.stop = realStop; window.fetch = realTts;
    ok('no external request', window.__castArchiveFetchCalls.length === 0, json(window.__castArchiveFetchCalls));
  } catch (e) { failed.push('ABORT ' + (e?.stack ?? e)); } finally { window.fetch = realFetch; db.assets.get = realGet; delete db.sessions.put; delete db.cartridges.put; useViewerStore.setState({ runEngineHook: realHook }); window.__measure = ''; setBoardAutoSendConsent('bd', false); closeScript(); }
}

/** A stuck step is reported with what came before it, instead of hanging the runner. */
export async function run() {
  const checks = [], failed = [];
  await Promise.race([scenario(checks, failed), sleep(480000).then(() => failed.push(`TIMEOUT after "${checks.at(-1)}"`))]);
  return { checks, failed };
}
