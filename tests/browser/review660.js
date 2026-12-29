// Findings of the independent 6.5.9 reviews, eyes for hands, and what the windows keep, through the real screens.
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

    /* ---------- the list of chats ---------- */
    const titles = (list) => json(list.map((s) => s.title).sort()), listed = async () => titles(store().sessions) === titles(await stored());
    await voiced(VOICES); await newChat(['一', 'アリス「1」']);
    { const late = slowList(), first = store().createChatSession(); await late.reached(); await store().createChatSession(); late.release(); await first; await sleep(100);
      const all = await stored(); ok('two chats made at once are both in the list, under two names', await listed() && all.length === 3 && new Set(all.map((s) => s.title)).size === 3 && store().sessions.some((s) => s.id === store().activeSession.id), json([store().sessions.map((s) => s.title), all.map((s) => s.title)])); }
    { const late = slowList(), going = store().deleteChatSession(store().activeSession.id); await late.reached(); await store().createChatSession('新規'); late.release(); await going; await sleep(100);
      ok('a chat made while another is being deleted stays in the list, and on screen', await listed() && store().activeSession.title === '新規', json([store().activeSession.title, store().sessions.map((s) => s.title), (await stored()).map((s) => s.title)])); }

    /* A chat log takes its time to be read. */
    { await four(); const mine = store().activeSession.id; await store().createChatSession('A'); let go; const gate = new Promise((r) => { go = r; });
      const log = new File([JSON.stringify({ type: 'risuChat', ver: 1, data: { name: '前の記録', message: [{ role: 'user', data: '昔' }, { role: 'char', data: 'アリス「昔の返事」' }] } })], 'log.json', { type: 'application/json' }); const text = log.text.bind(log); log.text = async () => { await gate; return text(); };
      const reading = store().importChatLog(log); await sleep(50); await store().selectSession(mine); let free; llmGate = new Promise((r) => { free = r; }); asked.length = 0; reply = 'アリス「続きの返事」'; const sent = store().sendChatMessage('読み込み中に送る', null); await waitFor(() => asked.length, 'asked');
      go(); await reading; await sleep(100); const during = [store().activeSession.id === mine, store().chatGenerating]; llmGate = null; free(); await sent.catch(() => {}); await settle(); const now = (await stored()).find((s) => s.id === mine);
      ok('a log that is read late does not stop what is being answered', during[0] && during[1] && now.messages.length === 6 && json(now.messages).includes('続きの返事'), json([during, now.messages.length])); ok('and is in the list', store().sessions.some((s) => json(s.messages).includes('昔の返事')) && await listed(), json(store().sessions.map((s) => s.title)));
      clean(); await store().importChatLog(new File([await text()], 'log2.json', { type: 'application/json' })); await sleep(80); ok('one that nobody has left is opened as before', json(store().activeSession?.messages).includes('昔の返事')); store().setChatMode(false); clean(); }

    /* ---------- a character ---------- */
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
    { await dress(); await edit(); give(dropBox(), await faceFile('happy')); await sleep(150); const real = window.createImageBitmap.bind(window); let go; const gate = new Promise((r) => { go = r; }); let n = 0; window.createImageBitmap = async (...a) => { n += 1; await gate; return real(...a); };
      click(q('[data-cast-manager] form button[type=submit]')); await waitFor(() => n, 'telling'); store().closeCartridge(); await sleep(150); await store().selectCartridge('bd'); await sleep(200);
      const s = store().activeCartridge.card.data.extensions.byobu.cast.a; await store().saveCastActor('a', { name: 'NEW-AUTHOR-NAME', slot: s.slot, voice: 'new-voice', expressions: { ...s.expressions } }); window.createImageBitmap = real; go(); await sleep(900);
      const now = (await db.cartridges.get('bd')).card.data.extensions.byobu.cast.a; ok('what was saved after coming back is not undone by the form of before', now.name === 'NEW-AUTHOR-NAME' && now.voice === 'new-voice' && !now.expressions.happy && !(await names659()).some((x) => /happy/.test(x)), json([now, await names659()])); clean(); }
    { await dress(); await edit(); give(dropBox(), await faceFile('happy')); await sleep(150); ok('without that it is saved as always', await save() && /_happy_patch\./.test(cast().expressions.happy), json(cast())); }
    { const work = store().activeCartridge, s = cast(), change = (name) => ({ name, slot: s.slot, voice: s.voice, expressions: { ...s.expressions } }); await store().saveCastActor('a', change('一人目')); let why = ''; await store().saveCastActor('a', change('二人目'), [], work).catch((e) => { why = e.message; }); ok('nothing older is saved over a character', cast().name === '一人目' && /もう一度保存/.test(why), json([cast().name, why])); }

    /* The picture below is another one while the face is still being laid on the old one. */
    { await dress(); await edit(); give(dropBox(), await faceFile('angry')); await sleep(150); await save(); await wear(0, { expression: 'angry' }); await looksLike('#ff0000', '#101010');
      const load = db.assets.get.bind(db.assets); let go; const gate = new Promise((r) => { go = r; }); let slow = 0; assetResolver.invalidate(); db.assets.get = (k) => (json(k).includes('angry_patch') && !slow++ ? gate.then(() => load(k)) : load(k)); await sleep(60);
      const s = cast(), next = { name: 'new_look.png', blob: await figure('#00c0c0'), mime: 'image/png' }; await store().saveCastActor('a', { name: s.name, slot: s.slot, voice: s.voice, expressions: { ...s.expressions, normal: 'new_look.png' } }, [next]); await seek(0); await sleep(150); go(); db.assets.get = load;
      ok('a face lies on the picture that is worn now', await looksLike('#ff0000', '#00c0c0'), json([seen(), cast()]));
      // Another one is put on while the face is still being laid on the one before.
      await db.assets.put({ cartridgeId: 'bd', name: 'aki_standing_normal.png', mime: 'image/png', blob: await figure('#aa00aa') }); await assetResolver.refresh('bd'); const worn = assetResolver.worn, face = cast().expressions.angry; let on = 'aki_standing_normal.png'; assetResolver.worn = (n) => n === on; assetResolver.invalidate();
      const real = window.createImageBitmap.bind(window); let free; const wait = new Promise((r) => { free = r; }); let n = 0; window.createImageBitmap = async (...a) => { n += 1; await wait; return real(...a); }; const making = assetResolver.loadUrl(face); await waitFor(() => n, 'laying'); on = cast().expressions.normal; window.createImageBitmap = real; free();
      const i = new Image(); i.src = await making; await i.decode(); ok('one that was being laid on another picture is made again', on !== 'aki_standing_normal.png' && at(i, 0.5, 0.7) === '#00c0c0', json([on, at(i, 0.5, 0.7)])); assetResolver.worn = worn; assetResolver.invalidate(); }

    /* Pictures of somebody who has left the stage. */
    { await dress(); const rec = await db.cartridges.get('bd'); rec.card.data.extensions.byobuCastArchive = [{ actorId: 'gone', actor: { name: '退場した人', slot: 3, expressions: { normal: 'gone_normal.png' }, faces: ['gone_normal_blink2.png'] }, archivedAt: 1, deletedAt: 1 }]; await db.cartridges.put(rec);
      await db.assets.bulkPut(['gone_normal_blink2.png', 'nobody.png'].map((name) => ({ cartridgeId: 'bd', name, mime: 'image/png', blob: new Blob([new Uint8Array(9)], { type: 'image/png' }) }))); await store().selectCartridge('bd'); await sleep(200);
      const { readCastArchive } = await import('/src/core/castArchive.ts'); const known = readCastArchive(store().activeCartridge.card).length; const said = []; window.confirm = (m) => { said.push(m); return false; };
      if (!q('.material-pane')) click(await waitFor(() => qa('button').find((b) => b.title === '素材管理' && !b.disabled), 'materials'));
      for (const name of ['gone_normal_blink2.png', 'nobody.png']) { const row = await waitFor(() => q(`.material-pane [data-asset-name="${name}"]`), name); const more = [...row.querySelectorAll('button')]; let del = more.find((b) => /削除/.test(b.textContent + b.title + (b.getAttribute('aria-label') ?? '')) && !b.disabled); if (!del) { more[0]?.click(); await sleep(150); del = [...q(`.material-pane [data-asset-name="${name}"]`).querySelectorAll('button')].find((b) => /削除/.test(b.textContent + b.title + (b.getAttribute('aria-label') ?? '')) && !b.disabled); } del?.click(); await sleep(80); }
      window.confirm = realConfirm; ok('whoever deletes a picture of somebody taken out of the cast is told', known === 1 && said.length === 2 && said[0].includes('退場した人') && !said[1].includes('退場した人'), json([known, said])); q('.material-pane button[aria-label*="閉じる"]')?.click(); await sleep(100); }

    /* ---------- figures ---------- */
    const { held: still, HEADROOM } = await import('/src/core/liveSprite.ts'); const EYE = { half: '#ffa500', closed: '#00ffff' };
    /** Eyes: a bar where the head is; opaque, twice the size of the frame. */
    const eyeFile = async (state, name, color = EYE[state], big = state === 'closed' ? 34 : 14) => { const c = document.createElement('canvas'); c.width = 400; c.height = 1200; const g = c.getContext('2d'); g.scale(2, 2); g.fillStyle = color; g.fillRect(60, 90 - big / 2, 80, big); return new File([await new Promise((x) => c.toBlob(x, 'image/png'))], name, { type: 'image/png' }); };
    const alive = () => q('.theatre > button[data-stage-slot="1"] canvas.live-sprite'); const px = (c, x, y) => { const d = c.getContext('2d').getImageData(Math.floor(c.width * x), Math.floor(c.height * (y + HEADROOM) / (1 + HEADROOM)), 1, 1).data; return d[3] < 200 ? '-' : '#' + [...d].slice(0, 3).map((n) => n.toString(16).padStart(2, '0')).join(''); };
    const alike = (a, b) => /^#/.test(a) && a.match(/\w\w/g).every((v, i) => Math.abs(parseInt(v, 16) - parseInt(b.match(/\w\w/g)[i], 16)) < 14); const eyesAre = (color) => waitFor(() => { const c = alive(); return c && onStage().dataset.live && alike(px(c, 0.5, 0.15), color); }, color, 4000).then(() => true, () => false); const eyesNow = () => json([alive() && px(alive(), 0.5, 0.15), onStage()?.dataset.live]);
    const topOf = (c) => { const { data } = c.getContext('2d').getImageData(Math.floor(c.width / 2), 0, 1, c.height); for (let i = 3, y = 0; i < data.length; i += 4, y++) if (data[i] > 128) return y / c.height; return 1; };
    const withEyes = async (more = () => {}) => {
      await dress((b) => { b.cast.a.faces = ['aki_standing_normal_blink1.png', 'aki_standing_normal_blink2.png']; more(b); });
      for (const [state, i] of [['half', 1], ['closed', 2]]) await db.assets.put({ cartridgeId: 'bd', name: `aki_standing_normal_blink${i}.png`, mime: 'image/png', blob: await eyeFile(state, 'x.png') });
      await assetResolver.refresh('bd'); assetResolver.invalidate(); await seek(0);
    };
    still.breath = 0; still.blink = 0; await withEyes(); await eyesAre('#888888');
    { const file = async (body) => ({ cartridgeId: 'bd', name: 'aki_standing_normal.png', mime: 'image/png', blob: await figure(body) }); await db.assets.put(await file('#44aa11')); assetResolver.invalidate('aki_standing_normal.png'); const fresh = await waitFor(() => alive() && alike(px(alive(), 0.5, 0.7), '#44aa11'), 'new file', 3000).then(() => true, () => false);
      ok('another file under the same name is what moves', fresh, px(alive(), 0.5, 0.7)); await db.assets.put({ cartridgeId: 'bd', name: 'aki_standing_normal.png', mime: 'image/png', blob: new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/png' }) }); assetResolver.invalidate('aki_standing_normal.png'); await sleep(700);
      const i = onStage(); ok('one that cannot be read does not leave the old figure standing', !i || (!i.dataset.live && getComputedStyle(i).opacity === '1' && alive()?.width === 1), json([i?.dataset.live, i?.naturalWidth, alive()?.width])); await db.assets.put(await file('#101010')); assetResolver.invalidate('aki_standing_normal.png'); ok('and once it can be read it moves again', await waitFor(() => onStage()?.dataset.live && alike(px(alive(), 0.5, 0.7), '#101010'), 'again', 3000).then(() => true, () => false)); }

    { const { liftFor = () => 0, BREATH_LIFT } = await import('/src/core/liveSprite.ts'); await sleep(900); const low = topOf(alive()); still.breath = 1; await sleep(200); const move = (low - topOf(alive())) * (1 + HEADROOM), high = parseFloat(alive().style.height) / (1 + HEADROOM); still.breath = 0;
      ok('a breath is a smaller movement than before, but can be seen on a small figure', BREATH_LIFT === 0.005 && Math.abs(move - liftFor(high)) < 0.003 && liftFor(900) * 900 < 4.6 && liftFor(160) * 160 >= 1.6, json([move, high, liftFor(high)])); }

    /* An entrance of its own length, in the cut-in view. */
    { await withEyes((b) => { b.lines[1] = { ...b.lines[1], speaker: 'a', enter: ['a'], enterAnim: { kind: 'slide-up', ms: 2000 } }; }); fill(await waitFor(() => q('.stage-choice'), 'stage choice'), 'cut'); await sleep(200);
      const turn = (run, paused) => useViewerStore.setState({ viewMode: 'multi', stagePosition: { owner: store().activeCartridge, index: 1 }, castTurn: { run, paused, index: 1, previousIndex: 0, slot: 1, playing: true } }); turn(1, false); const pair = () => { const c = q('.fuf-multi .live-sprite.cast-anim-enter'); return c && [c.previousElementSibling, c]; }; const two = await waitFor(pair, 'entrance', 3000).catch(() => null);
      const of = (e) => { const s = getComputedStyle(e); return [s.animationDuration, s.animationPlayState, new DOMMatrix(s.transform).m42]; }; const a = two && [of(two[0]), of(two[1])]; ok('the figure enters as slowly as its picture', !!a && a[0][0] === '2s' && a[1][0] === '2s' && a[0][2] > 1 && Math.abs(a[0][2] - a[1][2]) < 2, json(a));
      await sleep(500); turn(1, true); await sleep(150); const p = pair(), b = p && [of(p[0]), of(p[1])]; ok('and stops where it stops', !!b && b[0][1] === 'paused' && b[1][1] === 'paused' && b[0][2] > 1 && Math.abs(b[0][2] - b[1][2]) < 0.5, json(b)); useViewerStore.setState({ castTurn: undefined }); fill(q('.stage-choice'), 'stage'); await sleep(150); }

    /* ---------- hands ---------- */
    { const hand = async (color, shift = 0) => { const c = document.createElement('canvas'); c.width = 200; c.height = 600; const g = c.getContext('2d'); g.fillStyle = '#888888'; g.beginPath(); g.arc(100 + shift, 90 + shift, 60, 0, 7); g.fill(); g.fillStyle = '#101010'; g.fillRect(50, 150 + shift, 100, 450); g.fillStyle = color; g.fillRect(20, 380, 60, 60); return new Promise((x) => c.toBlob(x, 'image/png')); };
      await voiced(VOICES, (rec) => { const a = rec.card.data.extensions.byobu.cast.a; a.expressions = { ...a.expressions, normal: 'aki_standing_normal.png' }; a.faces = ['aki_standing_normal_blink2.png']; });
      await db.assets.bulkPut([{ cartridgeId: 'bd', name: 'aki_standing_normal.png', mime: 'image/png', blob: await figure('#101010') }, { cartridgeId: 'bd', name: 'aki_standing_normal_blink2.png', mime: 'image/png', blob: await eyeFile('closed', 'x.png') }, { cartridgeId: 'bd', name: 'rock', mime: 'image/png', blob: await hand('#aa1111') }, { cartridgeId: 'bd', name: 'scissors', mime: 'image/png', blob: await hand('#11aa11', 40) }, { cartridgeId: 'bd', name: 'paper', mime: 'image/png', blob: await hand('#1111aa') }]);
      await assetResolver.refresh('bd'); assetResolver.invalidate(); await enter(); await sleep(400); const now = () => q('.byobu-scene-actor[data-on="true"] canvas.live-sprite'), eyes = () => now() && px(now(), 0.5, 0.15);
      still.blink = 1; const waits = await waitFor(() => alike(eyes(), EYE.closed), 'waiting', 3000).then(() => true, () => false); await round('rock', 0.99); await sleep(500); const shownHand = actor(), theirs = eyes(); await shoot('hand-blinks');
      ok('she blinks while she waits, and after showing her hand', waits && ['rock', 'paper'].includes(shownHand) && alike(theirs, EYE.closed), json([waits, shownHand, theirs])); await hush(); await round('rock', 0.5); await sleep(500); const other = q('.byobu-scene-actor[data-on="true"][data-picture="scissors"] canvas.live-sprite'); ok('but eyes are not laid on another pose', !!other && alike(px(other, 0.7, 0.21), '#888888') && !alike(px(other, 0.5, 0.15), EYE.closed), json(other && [px(other, 0.7, 0.21), px(other, 0.5, 0.15)])); still.blink = 0; leave(); await sleep(150); await hush(); }

    /* ---------- a device that asks for less motion ---------- */
    { await withEyes(); await eyesAre('#888888'); store().setViewMode('multi'); const settings = async () => q('[data-live-sprites]') ?? waitFor(() => { if (!q('[data-live-sprites]')) click(qa('button').find((b) => /設定/.test(b.title + (b.getAttribute('aria-label') ?? '')) && !/LLM/.test(b.title))); return q('[data-live-sprites]'); }, 'settings', 3000); await settings(); await sleep(600);
      ok('the settings say how many are moving', /いま \d 人/.test((q('[data-live-now]')?.textContent ?? '')) && !q('[data-live-anyway]'), q('[data-live-now]')?.textContent); window.__calm = true; await waitFor(() => matchMedia('(prefers-reduced-motion: reduce)').matches, 'calm'); await sleep(700);
      ok('less motion is respected, and said', !alive() && /省電力/.test((q('[data-live-now]')?.textContent ?? '')) && !!q('[data-live-anyway]'), (q('[data-live-now]')?.textContent ?? '')); q('[data-live-anyway]')?.click(); await sleep(700); ok('until one wants it all the same', !!alive() && !!onStage().dataset.live && /いま \d 人/.test((q('[data-live-now]')?.textContent ?? '')), (q('[data-live-now]')?.textContent ?? ''));
      window.__hold = '390x844'; await sleep(600); q('[data-live-anyway]')?.scrollIntoView({ block: 'center' }); await shoot('settings-calm'); window.__hold = ''; await sleep(400); q('[data-live-anyway]')?.click(); await sleep(200); ok('and it can be taken back', !alive()); window.__calm = false; await waitFor(() => !matchMedia('(prefers-reduced-motion: reduce)').matches, 'usual');
      qa('.settings-shade button').find((b) => /閉じる|✕|×/.test(b.textContent + (b.getAttribute('aria-label') ?? '')))?.click(); store().setOverlayMode?.('none'); await sleep(200); }

    /* ---------- what was written in the windows ---------- */
    { await studio('novelai_v45', ''); click(qa('[data-image-gen-modal] [role=tab]')[0]); await sleep(120); const at2 = () => q('[data-nai-base-prompt]'); fill(await waitFor(at2, 'prompt'), '1girl, silver hair, KEEP-ME'); await sleep(60); const seedBox = qa('[data-image-gen-modal] textarea').find((x) => x !== at2() && x.offsetWidth); if (seedBox) fill(seedBox, 'CHARACTER-KEPT'); await sleep(80);
      await closeStudio(); store().setImageGenOpen(true); await waitFor(at2, 'opened again'); await sleep(100); ok('the prompt is still there when the window is opened again', at2().value === '1girl, silver hair, KEEP-ME' && (!seedBox || qa('[data-image-gen-modal] textarea').some((x) => x.value === 'CHARACTER-KEPT')), at2().value); await shoot('kept-prompt');
      await sleep(400); const session = sessionStorage.getItem('byobu.studio') ?? ''; ok('also after a reload, and nothing of it in the work', session.includes('KEEP-ME') && !json((await db.cartridges.get('bd')).card).includes('KEEP-ME'));
      await closeStudio();
      const other = structuredClone(await db.cartridges.get('bd')); other.id = 'other'; other.name = '別の作品'; await db.cartridges.put(other); await db.assets.bulkPut((await db.assets.where('cartridgeId').equals('bd').toArray()).map((a) => ({ ...a, cartridgeId: 'other' }))); await store().bootstrap(); await store().selectCartridge('other'); await sleep(200); await studio('novelai_v45', ''); click(qa('[data-image-gen-modal] [role=tab]')[0]); await sleep(120);
      ok('another work has its own', (await waitFor(at2, 'prompt of the other', 3000).catch(() => null))?.value === '', at2()?.value); if (at2()) fill(at2(), 'OTHER-ONE'); await sleep(400); await store().selectCartridge('bd'); await sleep(300); store().setImageGenOpen(true); await waitFor(at2, 'back'); await sleep(100); ok('and both keep theirs', at2().value === '1girl, silver hair, KEEP-ME', at2().value); await closeStudio();
      store().setSfxGenOpen(true); fill(await waitFor(() => q('[data-sfxgen-prompt]'), 'sound'), '雨の音'); await sleep(60); store().setSfxGenOpen(false); await sleep(80); store().setSfxGenOpen(true); await sleep(150); ok('the same for sounds, apart from the pictures', q('[data-sfxgen-prompt]').value === '雨の音'); store().setSfxGenOpen(false); await sleep(60);
      window.confirm = () => true; await store().bootstrap(); await store().selectCartridge('bd'); await store().deleteCartridge('other'); window.confirm = realConfirm; ok('with the work it goes', !(sessionStorage.getItem('byobu.studio') ?? '').includes('OTHER-ONE') && (sessionStorage.getItem('byobu.studio') ?? '').includes('KEEP-ME')); }
    /* A picture that was paid for is not lost by closing the window. */
    { await store().selectCartridge('bd'); await sleep(200); const real = window.fetch; const made = await figure('#22cc88'), asked660 = []; window.fetch = async (u, i) => (asked660.push(String(u?.url ?? u)), /sdapi/.test(String(u?.url ?? u)) ? new Response(JSON.stringify({ images: [btoa(String.fromCharCode(...new Uint8Array(await made.arrayBuffer())))] }), { status: 200, headers: { 'Content-Type': 'application/json' } }) : real(u, i));
      store().setImageGenOpen(true); await waitFor(() => q('[data-imggen-preset-select]'), 'studio'); const openai = [...q('[data-imggen-preset-select]').options].find((o) => /sd/i.test(o.value))?.value; if (openai) fill(q('[data-imggen-preset-select]'), openai); await sleep(100); click(qa('[data-image-gen-modal] [role=tab]')[0]); await sleep(100); fill(q('[data-imggen-prompt]'), 'a green one'); await sleep(50); click(q('[data-imggen-run]')); const picture = () => qa('[data-image-gen-modal] img').filter((i) => i.naturalWidth === 200);
      const came = await waitFor(() => picture().length, 'picture', 5000).then(() => true, () => false); const why = json([asked660, qa('[data-image-gen-modal] [role=alert], [data-image-gen-modal] .llm-settings-error, [data-image-gen-modal] [role=status]').map((x) => x.textContent), q('[data-imggen-run]')?.disabled]); await closeStudio(); window.fetch = real; store().setImageGenOpen(true); await waitFor(() => q('[data-image-gen-modal]'), 'again'); await sleep(400); ok('the picture made last is still there, too', came && picture().length > 0 && at(picture()[0], 0.5, 0.7) === '#22cc88', json([came, why, picture().length, q('[data-imggen-preset-select]')?.value, q('[data-image-gen-modal]')?.textContent.slice(-400)])); await closeStudio(); }
    /* Faces brought in are kept as well, until they have been given to the character. */
    { await dress(); await studio('external_assistant', '表情'); await pickBase('aki_standing_normal.png'); give(batchInput(), await faceFile('angry')); const cards = () => qa('[data-image-gen-modal] [data-batch-key]'); await waitFor(() => cards().length === 1, 'a face'); await sleep(150); await closeStudio(); await studio('external_assistant', '表情'); await sleep(200);
      const kept = cards().length === 1 && await waitFor(() => q('[data-image-gen-modal] .byobu-board-card img')?.naturalWidth, 'its picture', 3000).then(() => true, () => false); if (cards().length) await adopt(); await closeStudio(); await studio('external_assistant', '表情'); await sleep(200); ok('faces wait for being given to the character, and are gone then', kept && !cards().length && /_angry_patch/.test(cast().expressions.angry ?? ''), json([kept, cards().length, cast()])); await closeStudio(); }
    still.breath = null; still.blink = null; native.remove();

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
