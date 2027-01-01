// Findings of the independent 6.5.7 reviews, faces laid over a standing picture, and NovelAI, through the real screens.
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

    /* ---------- a chat that could not be made, and what is being written meanwhile ---------- */
    const writing = async () => { await four(); let go; llmGate = new Promise((r) => { go = r; }); asked.length = 0; reply = 'アリス「遅い返事」'; const going = store().regenerateChatMessage(3, 'variant'); await waitFor(() => asked.length, 'asked'); return async () => { store().abortChatGeneration(); llmGate = null; go(); await going; await settle(); }; };
    await voiced(VOICES); let finishIt = await writing(); failOnce(db.sessions); const none = await store().createChatSession('x').catch(() => 'threw'); await sleep(60);
    ok('a new chat that could not be made leaves the one on screen usable, and says so', none === '' && !store().chatGenerating && errorSays('新しいチャットを作れませんでした') && msgs().length === 4, json([none, store().chatGenerating, store().error])); await finishIt(); clean();
    await ask('続けて'); ok('and the next message goes', asked.length === 1 && msgs().length === 6, json([asked.length, store().error])); clean();
    finishIt = await writing(); const del = db.sessions.delete; db.sessions.delete = () => { delete db.sessions.delete; return Promise.reject(Error('disk full')); }; await store().deleteChatSession(store().activeSession.id).catch(() => {}); if (Object.hasOwn(db.sessions, 'delete')) delete db.sessions.delete; void del;
    ok('nor does one that could not be deleted', !store().chatGenerating && errorSays('チャットを削除できませんでした') && msgs().length === 4, json([store().chatGenerating, store().error])); await finishIt(); clean();
    const { buildChatLog } = await import('/src/core/chatLog.ts'); const log = new File([buildChatLog(store().activeSession, '背景テスト')], 'log.json', { type: 'application/json' });
    finishIt = await writing(); failOnce(db.sessions); await store().importChatLog(log).catch(() => {}); await sleep(60); ok('nor a log that could not be read in', !store().chatGenerating, json([store().chatGenerating, store().error])); await finishIt(); clean();
    await store().importChatLog(new File([json({ type: 'risuChat', ver: 1, data: { name: 'r', message: [{ role: 'user', data: 'こんにちは' }, { role: 'char', data: 'やあ' }], scriptstate: {} } })], 'risu.json')).catch(() => {});
    ok('what is read from another app can be told apart at once', msgs().length > 0 && msgs().every((m) => m.id), json(msgs().map((m) => [m.data, m.id]))); clean();

    /* ---------- sending again waits for what was asked before ---------- */
    const again658 = async (first) => { await four(); const before = json(msgs()), f = failLate(db.sessions); void first(); await f.started(); asked.length = 0; const going = store().editChatMessage(2, '二の直し', true); await waitFor(() => store().chatGenerating, 'it waits'); f.release(); const made = await going; await settle(); return { made, same: json(msgs()) === before && await same(), said: errorSays('直前の変更') }; };
    let r = await again658(() => store().setChatScript(false)); ok('a script that could not be taken out: nothing is thrown away or sent', !r.made && r.same && r.said && !asked.length && !!store().activeSession.scriptContext, json([r, asked.length, store().error])); clean();
    r = await again658(() => store().deleteChatMessage(0)); ok('nor for a message that could not be deleted', !r.made && r.same && r.said && !asked.length, json([r, asked.length, store().error])); clean();
    await store().editChatMessage(2, '二の直し', true); await settle(); ok('asked for again, it goes', asked.length === 1 && msgs()[2].data === '二の直し' && msgs().length === 4, json([asked.length, texts()])); clean();

    /* ---------- a reply belongs to what it was asked for ---------- */
    const during = async (start, change) => { let go; llmGate = new Promise((x) => { go = x; }); asked.length = 0; reply = 'アリス「遅い返事」'; const going = start(); await waitFor(() => asked.length, 'asked'); await other(change); llmGate = null; go(); await going; await settle(); return (await inDb()).messages; };
    const orphaned = () => errorSays('返事は追加していません');
    await four(); let left = await during(() => store().sendChatMessage('三', null), (s) => { s.messages.at(-1).data = 'よそで直した三'; }); ok('a question changed meanwhile does not get the answer to the old one', left.length === 5 && left.at(-1).data === 'よそで直した三' && orphaned() && !store().chatGenerating, json([left.map((m) => m.data), store().error])); clean();
    await four(); left = await during(() => store().sendChatMessage('三', null), (s) => { s.messages = []; }); ok('a conversation that was emptied stays empty', left.length === 0 && orphaned(), json([left.length, store().error])); clean();
    await four(); left = await during(() => store().regenerateChatMessage(3, 'variant'), (s) => { s.messages[2].data = 'よそで直した二'; }); ok('nor does a changed question get another reply to the old one', (left[3].swipes?.length ?? 1) === 1 && left[3].data === 'アリス「2」' && orphaned(), json([left[3], store().error])); clean();
    await four(); left = await during(() => store().regenerateChatMessage(1, 'variant'), (s) => { s.messages.push({ id: 'later', role: 'user', data: '後から', time: 1 }); }); ok('what is added after it does not matter', left.length === 5 && left[1].swipes?.length === 2 && !store().error, json([left.length, left[1].swipes, store().error])); clean();
    await four(); left = await during(() => store().sendChatMessage('三', null), (s) => { s.title = '名前だけ'; }); ok('nor does another title', left.length === 6 && left.at(-1).data === 'アリス「遅い返事」' && !store().error, json([left.length, store().error])); clean();

    /* ---------- memory: nothing goes that was not on screen ---------- */
    const win = () => q('.llm-settings-window'), openTab = async (n) => { store().openLlmSettings(); await waitFor(win, 'settings'); click(q(`[data-llm-tab="${n}"]`)); await sleep(150); }, shut = async () => { click(q('.llm-settings-window button[title="閉じる"], .llm-settings-window [aria-label*="閉じる"]')); await sleep(100); };
    const memCfg = store().memoryConfig, memo = (id, summary) => ({ id, summary, keywords: [], importance: 5, pinned: true, fromIndex: 0, toIndex: 0, createdAt: 1 }), memos = async () => (await inDb()).memory.chunks.map((c) => c.summary).join('|');
    store().updateMemoryConfig({ ...memCfg, enabled: true }); await four(); await store().updateSessionMemory({ createChunk: memo('one', '古いメモ') }); await openTab('memory'); await field('[data-memory-chunk] textarea');
    await other((s) => { s.memory = { ...s.memory, revision: s.memory.revision + 1, chunks: [...s.memory.chunks, memo('two', '別タブのメモ')] }; });
    window.confirm = () => true; const wipe = async () => { click(qa('#llm-panel-memory button').find((b) => /全消去/.test(b.textContent))); await sleep(350); };
    await wipe(); ok('a memo another tab has added is not erased unseen, but shown', await memos() === '古いメモ|別タブのメモ' && qa('[data-memory-chunk] textarea').some((t) => t.value === '別タブのメモ') && q('#llm-panel-memory').textContent.includes('一覧を新しくしました') && !q('#llm-panel-memory').textContent.includes('記憶を消去しました。'), json([await memos(), qa('[data-memory-chunk] textarea').map((t) => t.value)])); await shoot('memory-changed');
    clean(); await wipe(); ok('seen, it can be erased', await memos() === '' && !qa('[data-memory-chunk]').length, await memos()); clean();
    await store().updateSessionMemory({ createChunk: memo('three', '自分のメモ') }); await sleep(100); const own = q('[data-memory-chunk] textarea'); fill(own, '自分のメモを直した'); await wipe(); ok('a memo still being written here does not hinder that', await memos() === '', json([await memos(), store().error])); clean(); window.confirm = realConfirm; await shut();

    reply = json({ summary: '要約', keywords: [] }); await four(); asked.length = 0; await other((s) => { s.messages = s.messages.slice(1); }); let summed = await store().summarizeSessionMemory(true); ok('a message deleted in another tab is not handed over for a summary', !summed.ok && !asked.length, json([summed, asked.length])); clean();
    await four(); { const f = failLate(db.sessions); void store().deleteChatMessage(0); await f.started(); asked.length = 0; const going = store().summarizeSessionMemory(true); await sleep(80); f.release(); summed = await going; } ok('nor one that could not be deleted just before', !summed.ok && !asked.length && msgs().length === 4, json([summed, asked.length])); clean();
    reply = json({ summary: '要約', keywords: [] }); summed = await store().summarizeSessionMemory(true); ok('asked for again, the summary is made', summed.ok && asked.length === 1, json([summed, asked.length])); clean(); store().updateMemoryConfig(memCfg);

    /* ---------- settings: what is being saved cannot be taken back ---------- */
    await voiced(VOICES, (rec) => { rec.card.data.extensions.byobuRegex = [{ id: 'r1', name: '伏せる', enabled: false, pattern: 'x', replacement: 'y', flags: 'g', scopes: ['input'], order: 10 }]; }); await openTab('regex');
    failOnce(db.cartridges); await store().saveWorkRegex({ patchItem: { id: 'r1', patch: { enabled: true } } }).catch(() => {}); const retry = () => q('[data-prompt-retry]'), drop = () => q('[data-prompt-discard]'); await waitFor(retry, 'buttons');
    let letWrite; const gate658 = new Promise((x) => { letWrite = x; }); let begun = false; db.cartridges.put = (...a) => { delete db.cartridges.put; begun = true; return db.constructor.waitFor(gate658).then(() => realCart(...a)); }; click(retry()); await waitFor(() => begun, 'write'); await sleep(60);
    const locked = retry().disabled && drop().disabled; drop().click(); letWrite(); await waitFor(() => !retry(), 'saved'); const kept658 = (await db.cartridges.get('bd')).card.data.extensions.byobuRegex[0].enabled; ok('while a change is saved again it cannot be dropped, so screen and database agree', locked && kept658 === true && store().activeCartridge.card.data.extensions.byobuRegex[0].enabled === true, json([locked, kept658]));
    failOnce(db.cartridges); await store().saveWorkRegex({ patchItem: { id: 'r1', patch: { enabled: false } } }).catch(() => {}); await shut(); await openTab('regex'); await waitFor(retry, 'buttons'); failOnce(db.cartridges); click(retry()); ok('saving again in vain is said', await waitFor(() => q('[data-prompt-unsaved]')?.textContent.includes('保存し直せませんでした'), 'said', 3000).then(() => true, () => false), q('[data-prompt-unsaved]')?.textContent);
    click(drop()); await sleep(60); await shut(); clean();

    /* ---------- faces laid over a standing picture ---------- */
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

    await dress(); await studio('external_assistant', '表情'); await pickBase('aki_standing_normal.png'); const brief = () => q('[data-brief-output]').value, before658 = brief(); click(q('[data-brief-face]')); await sleep(80);
    ok('the request for faces alone can be chosen', !before658.includes('差分パッチ') && brief().includes('睫毛だけが飛び出さないような差分パッチ形式') && brief().includes('サムネイル形式にはせず') && q('[data-brief-alpha]').checked && q('[data-brief-alpha]').disabled, brief()); await shoot('face-brief'); /* Without a window in front the browser refuses to copy, and then nothing has been handed over. */ Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => {}, write: async (items) => { await items[0].getType('image/png'); } } }); const handOver = async () => { click(await waitFor(() => q('[data-cut-copy]'), 'hand over')); await sleep(400); }; await handOver();
    give(batchInput(), await faceFile('angry', 'Gemini_Generated_Image (59).png'), await faceFile('sad', 'x_sad.png'), new File([await person('#123456')], 'whole_happy.png', { type: 'image/png' })); await waitFor(() => qa('[data-batch-key]').length === 3, 'three'); await sleep(200);
    { const all = qa('[data-batch-part]').length, whole = qa('[data-batch-key]')[2].parentElement.querySelector('[data-batch-lay]'); click(whole); await waitFor(() => qa('[data-batch-part]').length === 2, 'a picture of its own', 4000).catch(() => {}); ok('of a whole figure the face is used as well, unless it is to be a picture of its own', all === 3 && qa('[data-batch-key]')[2].value === 'happy' && qa('[data-batch-key]')[0].value !== 'happy', json([all, qa('[data-batch-key]').map((e) => e.value)])); }
    ok('faces and whole pictures can be taken in together', qa('[data-batch-part]').length === 2, json(qa('[data-batch-key]').map((e) => e.value))); const firstKey = q('[data-batch-key]').value; if (firstKey !== 'angry') { fill(q('[data-batch-key]'), 'angry'); await sleep(80); }
    ok('which expression it is can be set, and none is there twice', q('[data-batch-key]').value === 'angry' && new Set(qa('[data-batch-key]').map((e) => e.value)).size === 3, json(qa('[data-batch-key]').map((e) => e.value))); q('[data-batch-key]').scrollIntoView({ block: 'end' }); await shoot('face-batch');
    { const part = () => qa('[data-batch-cut] img'), side = (img) => at(img, 0.24, 0.15), middle = (img) => at(img, 0.5, 0.15), whole = () => qa('[data-batch-key]').find((e) => !e.parentElement.querySelector('[data-batch-part]')).parentElement;
      ok('of what comes back only the face is used, within the oval it is handed over with', part().length === 2 && q('[data-cut-first]').checked && q('[data-cut-side="use"]').getAttribute('aria-pressed') === 'true' && part().every((i) => side(i) === '#888888' && ['#ff0000', '#0000ff'].includes(middle(i))) && !whole().querySelector('[data-batch-cut]') && !q('[data-tune-option="soft"]'), json(part().map((i) => [side(i), middle(i)])));
      const was = part().map((i) => i.src), wide = q('[data-oval-slide="wide"]'); fill(wide, '0.5'); await waitFor(() => part().length === 2 && part().every((i) => !was.includes(i.src) && i.complete && i.naturalWidth && side(i) !== '#888888'), 'cut anew', 8000).catch(() => {});
      ok('another oval cuts all of them anew', part().every((i) => ['#ff0000', '#0000ff'].includes(side(i))) && !!q('[data-cut-same]'), json(part().map((i) => [side(i), middle(i)]))); click(q('[data-cut-same]')); await waitFor(() => part().every((i) => i.complete && i.naturalWidth && side(i) === '#888888'), 'as given', 8000).catch(() => {}); ok('and the oval it was handed over with is there again', part().every((i) => side(i) === '#888888') && !q('[data-cut-same]'));
      q('[data-face-desk]').scrollIntoView({ block: 'start' }); await shoot('face-desk'); click(q('[data-cut-first]')); await waitFor(() => !part().length, 'as it came', 8000).catch(() => {}); ok('without cutting they are laid on as they came', !part().length && qa('[data-batch-part]').every((e) => side(e.parentElement.querySelector('img')) !== '#888888')); click(q('[data-cut-first]')); await waitFor(() => part().length === 2, 'cut', 8000); await sleep(200); }
    await adopt(); const ex = cast().expressions; ok('they are named after the picture they go on', ex.angry?.startsWith('aki_standing_angry_patch.') && ex.sad?.startsWith('aki_standing_sad_patch.') && !Object.values(ex).filter((n) => /patch/.test(n)).some((n) => /happy/.test(n)) && cast().faces.join() === 'aki_standing_normal.png', json(cast())); await closeStudio();
    const { applyLook } = await import('/src/core/appearance.ts'); const wear = async (index, look) => { const base = structuredClone(store().activeCartridge.card.data.extensions.byobu); await store().saveLook(index, 'a', look, 'line', base); await seek(index); await sleep(100); }; void applyLook;
    await seek(0); ok('the usual face', await looksLike('#888888', '#101010'), seen()); await wear(0, { expression: 'angry' }); ok('an angry one on the same body, in one picture of its size', await looksLike('#ff0000', '#101010') && onStage().naturalWidth === 200 && qa('.theatre > button[data-stage-slot="1"] img').length === 1, seen()); await shoot('face-on-stage');

    /* From one expression to the next: the body is there in every frame. */
    await wear(2, { expression: 'sad' }); await seek(0); await looksLike('#ff0000', '#101010'); const rect = onStage().getBoundingClientRect(); window.__film = { x: rect.left + rect.width * 0.45, y: rect.top + rect.height * 0.12, width: 12, height: Math.floor(rect.height * 0.6), scale: 1 }; await waitFor(() => window.__filming, 'film');
    for (const i of [2, 0, 2, 0]) { await seek(i); await sleep(300); } window.__film = null; await waitFor(() => window.__filmed, 'film end'); let holes = 0; const heads = new Set();
    for (const data of window.__filmed) { const img = new Image(); img.src = 'data:image/png;base64,' + data; await img.decode(); const hex = (y) => at(img, 0.5, y).match(/\w\w/g).map((n) => parseInt(n, 16)); const h = hex(0.02), b = hex(0.9); if (Math.max(...b) > 60) holes += 1; heads.add(h[0] > 150 ? 'angry' : h[2] > 150 ? 'sad' : `?${h}`); }
    ok('between two expressions there is never a frame without either', holes === 0 && [...heads].sort().join() === 'angry,sad' && window.__filmed.length > 8, json([holes, [...heads], window.__filmed.length]));

    /* An outfit has faces of its own, or none. */
    await wear(0, { expression: 'angry', outfit: '制服' }); ok('a face is not laid on another outfit', await looksLike('#777777', '#c0c0c0'), seen());
    await studio('external_assistant', '表情'); await pickBase('aki_uniform_standing_normal.png'); give(batchInput(), await faceFile('angry')); await waitFor(() => qa('[data-batch-part]').length === 1, 'one'); await adopt(); await closeStudio(); await seek(0);
    ok('faces made for the outfit are', await looksLike('#ff0000', '#c0c0c0') && cast().expressions.angry.startsWith('aki_standing_angry_patch') && cast().faces.some((n) => n.startsWith('aki_uniform_standing_angry_patch')), json([seen(), cast()]));
    await studio('external_assistant', '表情'); await pickBase('aki_standing_normal.png'); const square = await (async () => { const c = document.createElement('canvas'); c.width = c.height = 400; const g = c.getContext('2d'); g.fillStyle = '#ff0000'; g.fillRect(150, 100, 100, 100); return new Promise((x) => c.toBlob(x, 'image/png')); })(); const n0 = qa('[data-batch-key]').length; give(batchInput(), new File([square], 'cut.png', { type: 'image/png' }));
    ok('a face cut out of its frame is refused, with its name', await waitFor(() => q('[data-image-gen-modal]').textContent.includes('重ねる位置が分かりません：cut.png'), 'refused', 4000).then(() => true, () => false) && qa('[data-batch-key]').length === n0); await closeStudio();

    /* Chosen in the editor, worn in a chat, kept by the character. */
    await seek(0); await store().setChatMode(false); openScript(0); await sleep(300); const lookBtn = await waitFor(() => qa('button').find((b) => /表情・衣装/.test(b.textContent + (b.getAttribute('aria-label') ?? '') + b.title) && !b.disabled), 'look button', 5000).catch(() => null);
    if (lookBtn) { click(lookBtn); await waitFor(() => q('[data-look-editor]'), 'look editor'); await sleep(200); const tile = (k) => q(`[data-look-editor] [data-look-option="${k}"]`);
      ok('the editor has one card for the outfit, and its faces under the expressions', qa('[data-look-editor] [data-look-outfit]').filter((e) => e.dataset.lookOutfit).length === 1 && tile('angry').dataset.asset.includes('uniform') && tile('angry').getAttribute('aria-pressed') === 'true' && !tile('sad').dataset.asset.includes('uniform'), json([qa('[data-look-editor] [data-look-outfit]').length, tile('angry')?.dataset.asset, tile('sad')?.dataset.asset]));
      await shoot('face-look'); click(qa('[data-look-editor] button').find((b) => b.getAttribute('aria-label') === '表情・衣装を閉じる')); } else ok('the editor has one card for the outfit, and its faces under the expressions', false, 'no button'); closeScript(); await sleep(150);
    await db.assets.put({ cartridgeId: 'bd', name: 'aki_uniform_standing_normal.png', mime: 'image/png', blob: await figure('#00c0c0', '#777777') }); assetResolver.invalidate('aki_uniform_standing_normal.png'); ok('another picture under a face is shown under it at once', await looksLike('#ff0000', '#00c0c0'), seen());
    const { canDeleteAsset } = await import('/src/core/assetTrashModel.ts'); ok('neither of the two can be deleted', !canDeleteAsset(store().activeCartridge.card, 'aki_uniform_standing_normal.png').ok && cast().faces.every((n) => !canDeleteAsset(store().activeCartridge.card, n).ok));
    const { packAudio } = await import('/src/core/packAudio.ts'), { parseAndStoreCharx } = await import('/src/core/charxParser.ts'); let zip = null; { const mk = URL.createObjectURL, clk = HTMLAnchorElement.prototype.click; URL.createObjectURL = (b) => { if (b.size > 3000 && !/^(image|audio)/.test(b.type)) zip = b; return mk.call(URL, b); }; HTMLAnchorElement.prototype.click = function () { if (!this.download) clk.call(this); }; window.confirm = () => true;
      let failedPack = null; const going = packAudio(store().activeCartridge, () => {}).catch((e) => { failedPack = e; }); const goOn = await Promise.race([waitFor(() => qa('dialog button,[role=dialog] button').find((b) => /書き出す/.test(b.textContent) && !b.disabled), 'pack dialog'), going]); if (goOn) click(goOn); await going; URL.createObjectURL = mk; HTMLAnchorElement.prototype.click = clk; window.confirm = realConfirm;
      const out = zip ? await parseAndStoreCharx(new File([zip], 'out.charx')) : null, names658 = out ? (await db.assets.where('cartridgeId').equals(out.id).toArray()).map((a) => a.name) : []; ok('the export has them all', !!out && [...cast().faces, ...Object.values(cast().expressions)].every((n) => names658.includes(n)), json([failedPack?.message, names658])); if (out) { await store().selectCartridge(out.id); await waitFor(() => q('.theatre > button[data-stage-slot="1"] img'), 'viewer'); ok('and shows them', await looksLike('#ff0000', '#00c0c0'), seen()); await store().selectCartridge('bd'); await sleep(150); } }

    await seek(0); await talk(); for (const [emo, head, body, what] of [['angry', '#ff0000', '#00c0c0', 'in a chat the outfit stays on when it has the face'], ['sad', '#0000ff', '#101010', 'and else the expression is shown as before']]) { reply = `[アリス:${emo}] 「うん」`; await store().sendChatMessage('どうした', null); await settledSend(); ok(what, await looksLike(head, body), seen()); } store().setChatMode(false);

    /* ---------- files given to a character directly ---------- */
    const manager = async () => { click(await waitFor(() => qa('button').find((b) => /人物管理/.test(b.textContent + b.title + (b.getAttribute('aria-label') ?? '')) && !b.disabled), 'manager button')); await waitFor(() => q('[data-cast-manager]'), 'manager'); await sleep(150); };
    await dress(); await manager(); click(qa('[data-cast-manager] button').find((b) => /編集/.test(b.textContent))); await waitFor(() => q('[data-cast-dropzone="normal"] input[type=file], [data-cast-expressions-section] input[type=file]'), 'form'); give(q('[data-cast-dropzone="normal"] input[type=file]') ?? q('[data-cast-expressions-section] input[type=file]'), await faceFile('happy', 'atrament_default_standing_happy.png')); await sleep(150);
    click(q('[data-cast-manager] form button[type=submit]')); await waitFor(() => q('[data-cast-manager]')?.dataset.mode === 'list' || q('[data-cast-saved]'), 'saved'); ok('a face given with the pictures of a character is known as one', cast().expressions.happy === 'aki_standing_happy_patch.png', json(cast())); click(q('[data-cast-head-close]')); await wear(0, { expression: 'happy' }); ok('and lies on its body', await looksLike('#00ff00', '#101010'), seen());

    /* ---------- NovelAI ---------- */
    const { setSecret } = await import('/src/core/secretVault.ts').catch(() => ({})); const sentNai = []; const beforeNai = window.fetch; const { zipSync } = await import('/node_modules/.vite/deps/fflate.js').catch(() => import('fflate'));
    window.fetch = async (input, init) => { if (String(input?.url ?? input).includes('/user/subscription')) return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }); if (!String(input?.url ?? input).includes('/ai/generate-image')) return beforeNai(input, init); sentNai.push(JSON.parse(init.body)); const made = new Uint8Array(await (await figure('#101010', '#abcdef')).arrayBuffer()); return new Response(zipSync({ 'image_0.png': made }), { status: 200, headers: { 'Content-Type': 'application/zip' } }); };
    await studio('novelai_v45', '接続先'); const keyBox = qa('[data-image-gen-modal] input[type=password]')[0]; fill(keyBox, 'test-token'); await sleep(40); click(button('キー登録', q('[data-image-gen-modal]'))); await sleep(200);
    const modelBox = () => qa('[data-image-gen-modal] label').find((l) => l.textContent.startsWith('モデル名'))?.querySelector('input'); const setModel = async (m) => { click(qa('[data-image-gen-modal] [role=tab]').find((b) => b.textContent.includes('接続先'))); await waitFor(modelBox, 'model'); fill(modelBox(), m); await sleep(60); click(qa('[data-image-gen-modal] [role=tab]')[0]); await waitFor(() => q('[data-nai-images]'), 'panel'); await sleep(80); };
    await setModel('nai-diffusion-3'); ok('an older model says that it takes no references, and has no economy', !!q('[data-nai-reference-none]') && !q('[data-nai-effort]')); await setModel('nai-diffusion-4-5-full'); ok('V4.5 takes them', !q('[data-nai-reference-none]') && !q('[data-nai-effort]')); await setModel('nai-diffusion-5-full'); ok('V5 Full has an economy mode', !!q('[data-nai-economy="on"]'));
    const run = async () => { const n = sentNai.length; const go = qa('[data-image-gen-modal] button').find((b) => b.hasAttribute('data-imggen-single-run') || (/生成/.test(b.textContent) && /primary/.test(b.className) && !b.hasAttribute('data-nai-economy') && !/画像$/.test(b.textContent))); await waitFor(() => !go.disabled, 'ready to ask', 8000); click(go); await waitFor(() => sentNai.length > n, 'request', 20000); await sleep(300); return sentNai.at(-1); };
    const promptBox = q('[data-nai-base-prompt], [data-image-gen-modal] textarea'); fill(promptBox, '1girl'); await sleep(60); click(q('[data-nai-economy="on"]')); await sleep(80); q('[data-nai-effort]').scrollIntoView({ block: 'center' }); await shoot('nai-economy'); let body658 = await run();
    ok('economy asks the lighter model for 14 steps', body658?.model === 'nai-diffusion-5-full-medium' && body658.parameters.steps === 14 && body658.action === 'generate' && q('[data-nai-steps]').disabled, json([body658?.model, body658?.parameters.steps, q('[data-image-gen-modal] .llm-settings-error')?.textContent]));
    const choose = async (mark, name) => { const s = await waitFor(() => q(`[data-nai-pick-${mark}]`), mark); await waitFor(() => [...s.options].some((o) => o.value === name), name); fill(s, name); await sleep(300); };
    await choose('source', 'aki_standing_normal.png'); fill(q('[data-nai-strength]'), '0.4'); await sleep(60); body658 = await run(); const dim = async (b64) => { const i = new Image(); i.src = 'data:image/png;base64,' + b64; await i.decode(); return i; }; let sentPic = await dim(body658.parameters.image);
    ok('a picture to draw over goes along, in the size asked for', body658.action === 'img2img' && body658.parameters.strength === 0.4 && sentPic.naturalWidth === body658.parameters.width && sentPic.naturalHeight === body658.parameters.height && Math.abs(body658.parameters.width / body658.parameters.height - 1 / 3) < 0.05, json([body658.action, body658.parameters.strength, body658.parameters.width, body658.parameters.height, sentPic.naturalWidth]));
    await choose('reference', 'aki_uniform_standing_normal.png'); await choose('reference', 'bob'); fill(qa('[data-nai-reference-kind]')[1], 'costume'); await sleep(80); q('[data-nai-images]').scrollIntoView({ block: 'start' }); await shoot('nai-reference'); window.__hold = '320x700'; await sleep(500); q('[data-nai-images]').scrollIntoView({ block: 'start' }); await shoot('narrow-nai'); ok('it fits a narrow phone', document.documentElement.scrollWidth <= 320 && qa('[data-nai-images] button, [data-nai-images] select, [data-nai-images] input[type=range]').every((e) => { const b = e.getBoundingClientRect(); return b.left >= 0 && b.right <= 320; }), String(document.documentElement.scrollWidth)); window.__hold = ''; await sleep(500); q('[data-nai-effort]').scrollIntoView({ block: 'center' }); await shoot('nai-economy-off'); const cost = q('[data-nai-reference-cost]')?.textContent ?? ''; body658 = await run();
    ok('references go along, with their price, and not to the lighter model', body658.model === 'nai-diffusion-5-full' && body658.parameters.director_reference_images.length === 2 && body658.parameters.director_reference_descriptions.map((d) => d.caption.base_caption).join() === 'character&style,costume' && cost.includes('+10 Anlas') && q('[data-nai-economy="on"]').disabled, json([body658.model, cost, body658.parameters.director_reference_descriptions]));
    click(q('[data-nai-source-off]')); await sleep(60); await setModel('nai-diffusion-4-5-full'); body658 = await run(); sentPic = await dim(body658.parameters.director_reference_images[0]); ok('V4.5 gets no outfit, and the whole picture on black', body658.action === 'generate' && body658.parameters.director_reference_images.length === 1 && [1024, 1472, 1536].includes(sentPic.naturalWidth) && at(sentPic, 0.01, 0.5) === '#000000', json([body658.parameters.director_reference_images.length, sentPic.naturalWidth, at(sentPic, 0.01, 0.5)]));
    click(qa('[data-image-gen-modal] [role=tab]').find((b) => b.textContent.includes('表情'))); await sleep(120); await pickBase('aki_standing_normal.png'); const n1 = sentNai.length; await shoot('nai-batch'); click(q('[data-imggen-batch-run]')); await waitFor(() => !q('[data-imggen-batch-run]').disabled && sentNai.length > n1, 'batch', 20000); await sleep(200); const many = sentNai.slice(n1);
    ok('NovelAI makes a set of expressions from the standing picture', many.length === qa('[data-batch-key]').length && many.every((b) => b.action === 'img2img' && b.parameters.image && !b.parameters.director_reference_images) && new Set(many.map((b) => b.input)).size === many.length && !/reference image/.test(many[0].input), json([many.length, qa('[data-batch-key]').length, many[0]?.input])); await closeStudio(); window.fetch = beforeNai; void setSecret;

    /* ---------- a second name, and the list of works ---------- */
    await voiced(VOICES, (rec) => { const e = rec.card.data.extensions; e.byobuWorld.boards = []; e.byobuWorld.scenes = []; e.byobu.lines.forEach((l) => { delete l.backdrop; }); e.byobu.background = 'inn-alias'; rec.card.data.assets = [{ name: 'inn', uri: 'embeded://assets/inn.png', type: 'x', ext: 'png' }, { name: 'inn-alias', uri: 'embeded://assets/inn.png', type: 'x', ext: 'png' }]; });
    const row658 = await db.cartridges.get('bd'); ok('the shelf counts a material made when the work was opened', assetResolver.hasExact('inn-alias') && store().cartridges.find((c) => c.id === 'bd').assetCount === row658.assetCount, json([store().cartridges.find((c) => c.id === 'bd').assetCount, row658.assetCount]));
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
