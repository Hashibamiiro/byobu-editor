// Findings of the independent 6.5.4 reviews, and the script above the chat, through the real screens.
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

    const { byobuEngineClient } = await import('/src/core/byobuEngineClient.ts');
    const { setEngineExecConsent, hashLuaSource } = await import('/src/core/byobuEngineProtocol.ts');
    const settle = async () => { await waitFor(() => !tasks.size && !store().chatGenerating, 'settled'); await sleep(150); };
    const field = (sel) => waitFor(() => q(sel), sel);
    const askedText = (n = -1) => asked.at(n).map((m) => m.content).join('\n');

    /* ---------- one change after another, on a slow disk ---------- */
    const three = async () => { await newChat(['一', 'アリス「甲」'], ['二', 'アリス「2」']); await other((s) => { const m = s.messages[1]; m.swipes = ['アリス「甲」', 'アリス「乙」', 'アリス「丙」']; m.stageSnapshots = [null, null, null]; m.activeSwipe = 2; m.data = 'アリス「丙」'; }); await store().selectSession(store().activeSession.id); await sleep(80); };
    const back = () => bubbles()[1].querySelector('[aria-label="前の応答"]');
    await voiced(); await three(); let list = slowList(); click(back()); await list.reached(); click(back()); await sleep(80); list.release(); await settle();
    ok('two steps back show the first variant, as it is stored', msgs()[1].data === 'アリス「甲」' && await same(), json([msgs()[1].data, (await inDb()).messages[1].data]));
    store().clearNotice(); const edited = await store().editChatMessage(1, 'アリス「直した」'); ok('and it can be corrected', edited && !store().error && msgs()[1].swipes.join() === 'アリス「直した」,アリス「乙」,アリス「丙」' && await same(), json([store().error, msgs()[1]]));
    await four(); list = slowList(); const gone = store().deleteChatMessage(1); await list.reached(); reply = 'の続き'; asked.length = 0; const going = store().regenerateChatMessage(3, 'continue'); await sleep(80); list.release(); await gone; await going; await settle();
    ok('a continuation asked for right after a deletion comes, without blaming another window', !store().error && asked.length === 1 && msgs().length === 3 && msgs()[2].swipes.length === 2 && await same(), json([store().error, asked.length, texts()]));
    await four(); list = slowList(); const first = store().deleteChatMessage(0), second = store().deleteChatMessage(1); await list.reached(); await sleep(60); list.release(); await Promise.all([first, second]); await settle();
    ok('two deletions in a row take the two that were meant', !store().error && texts() === '二|アリス「2」' && await same(), json([store().error, texts()]));
    await four(); list = slowList(); const memo = { id: 'memo', summary: 'メモ', keywords: [], importance: 3, pinned: true, fromIndex: 4, toIndex: 4, createdAt: 1 };
    const noting = store().updateSessionMemory({ createChunk: memo }); await list.reached(); const cutting = store().deleteChatMessage(3); await sleep(80); list.release(); await noting; await cutting; await settle();
    ok('a memo saved meanwhile does not bring a deleted message back', msgs().length === 3 && await same() && store().activeSession.memory.chunks.length === 1);

    /* ---------- a script engine still at work on the reply ---------- */
    let late = 0; const nativeHook = byobuEngineClient.callHook.bind(byobuEngineClient), fufHook = byobuEngineClient.callFufHook.bind(byobuEngineClient);
    byobuEngineClient.callHook = async (h, ...a) => { const r = await nativeHook(h, ...a); if (h === 'on_reply' && late) await sleep(late); return r; };
    byobuEngineClient.callFufHook = async (h, ...a) => { const r = await fufHook(h, ...a); if (h === 'onOutput' && late) await sleep(late); return r; };
    const engine = async (lua) => { await voiced(VOICES, (rec) => { rec.card.data.extensions.byobuEngine = { api: 1, lua }; }); setEngineExecConsent('bd', true, undefined, hashLuaSource(store().activeCartridge.card.data.extensions.byobuEngine.lua)); };
    const NATIVE = 'function on_reply(ctx)\n return { text = (string.gsub(ctx.text or "", "☆", "")), state = { vars = { seen = "yes" } } }\nend';
    const FUF = 'function onOutput(tid)\n local n = getChatLength(tid)\n local m = getChatData(tid, n - 1) or ""\n setChat(tid, n - 1, (string.gsub(m, "☆", "")))\nend';
    for (const [kind, lua] of [['its own', NATIVE], ['the compatible', FUF]]) {
      await engine(lua); late = 0; await newChat(['話して', 'アリス「旧候補', 'length']); await sleep(500); late = 500; reply = 'に続く☆」'; click(q('[data-chat-continue]')); await settledSend();
      click(bubbles()[1].querySelector('[aria-label="前の応答"]')); await waitFor(() => msgs()[1].activeSwipe === 0, 'first variant', 6000); await sleep(200);
      ok(`${kind} engine: the first variant stays, the second is worked on`, json(msgs()[1].swipes) === json(['アリス「旧候補', 'アリス「旧候補に続く」']) && msgs()[1].data === 'アリス「旧候補' && await same(), json([msgs()[1], store().engineError]));
      late = 0; await newChat(['一', 'アリス「1」']); await sleep(400); late = 500; await say('二', 'アリス「2☆」'); await store().deleteChatMessage(3); await sleep(900);
      ok(`${kind} engine: with its reply deleted, nothing else is written over`, texts() === '一|アリス「1」|二' && await same(), texts());
      late = 0; await newChat(['一', 'アリス「1」']); await sleep(400); late = 700; await say('二', 'アリス「2☆」'); await other((s) => { s.messages[3].data = '別タブの訂正'; s.messages[3].swipes = ['別タブの訂正']; }); const told = await waitFor(() => store().notice?.includes('スクリプトの結果は反映していません'), 'stale', 5000).then(() => true, () => false);
      ok(`${kind} engine: a correction from another tab is kept, and told`, told && (await inDb()).messages[3].data === '別タブの訂正', json([(await inDb()).messages[3].data, store().notice])); store().clearNotice();
    }
    late = 0; await engine(NATIVE);
    await newChat(['話して', 'x', 'length']); await other((s) => { s.messages[1].data = '\n\n彼は言った。「今日は'; s.messages[1].swipes = [s.messages[1].data]; }); await store().selectSession(store().activeSession.id); reply = 'いい天気だね」'; await sleep(80); click(q('[data-chat-continue]')); await settledSend(); await sleep(400);
    ok('a reply that begins with blank lines goes on without losing a letter', msgs()[1].data === '彼は言った。「今日はいい天気だね」', json(msgs()[1].data));
    for (const [kind, lua] of [['its own', NATIVE], ['the compatible', FUF]]) {
      await engine(lua); late = 0; await newChat(['零', 'アリス「0」']); await sleep(400); late = 400; reply = 'アリス「1☆」'; await store().sendChatMessage('一', null); reply = 'アリス「次☆」'; asked.length = 0; await store().sendChatMessage('続けて', null); await sleep(1400);
      ok(`${kind} engine: the next message is sent with the reply as it was left`, askedText().includes('アリス「1」') && !askedText().includes('☆') && texts().endsWith('続けて|アリス「次」') && await same(), json([askedText().slice(-60), texts()]));
    }
    late = 0;
    byobuEngineClient.callHook = nativeHook; byobuEngineClient.callFufHook = fufHook; setEngineExecConsent('bd', false);

    /* ---------- nothing is thrown away for what cannot be sent ---------- */
    await voiced(); const goodPreset = store().llmConfig.presets[0]; const preset = (more) => store().updateLlmConfig({ ...store().llmConfig, presets: [{ ...goodPreset, ...more }] });
    for (const [what, more] of [['a model', { model: '' }], ['a usable address', { baseUrl: 'missing-scheme' }]]) {
      await four(); preset(more); click(await tool(0, '[data-chat-edit]')); setValue(await field('[data-chat-editor] textarea'), '一の直し'); await sleep(40); asked.length = 0; click(q('[data-chat-resend]')); await sleep(60); click(q('[data-chat-resend-yes]')); await settle();
      ok(`without ${what}, sending again deletes nothing and keeps the draft`, (await inDb()).messages.length === 4 && (await inDb()).messages[0].data === '一' && q('[data-chat-editor] textarea')?.value === '一の直し' && !!store().error && !asked.length, json([texts(), store().error])); store().clearNotice(); preset({});
    }

    /* ---------- settings typed beside the chat ---------- */
    const win = () => q('.llm-settings-window'), rect = () => win().getBoundingClientRect(), head = () => win().querySelector('.byobu-floating-head').getBoundingClientRect(), tabs = ['connection', 'prompts', 'persona', 'lorebook', 'regex', 'memory', 'typography'], tab = (n) => q(`[data-llm-tab="${n}"]`);
    const visible = (el) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2)); };
    const drag = async (dx, dy) => { const el = win().querySelector('.byobu-floating-title'), r = el.getBoundingClientRect(), x = r.left + 8, y = r.top + 8, at = (type, cx, cy) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, button: 0, buttons: 1, clientX: cx, clientY: cy })); const cap = Element.prototype.setPointerCapture; Element.prototype.setPointerCapture = () => {}; at('pointerdown', x, y); at('pointermove', x + dx, y + dy); at('pointerup', x + dx, y + dy); Element.prototype.setPointerCapture = cap; await sleep(80); };

    const SECRET = '秘密の合言葉'; await voiced(VOICES, (rec) => { rec.card.data.extensions.byobuLore = [{ id: 'l1', name: '合言葉', keys: [], content: SECRET, enabled: true, constant: true }]; });
    await newChat(['一', 'アリス「1」']); ok('a lore entry that is on is sent', askedText().includes(SECRET)); store().openLlmSettings(); await waitFor(win, 'settings'); click(tab('lorebook')); const entry = await field('[data-lore-entry]');
    const onOff = () => q('[data-lore-entry] .llm-slot-head input[type=checkbox]'); const enabled = onOff(); void entry; asked.length = 0; setValue(box(), '二'); await sleep(40); enabled.click(); click(q('.byobu-chat-send-btn')); await settledSend();
    ok('switched off a moment before sending, it is not', asked.length === 1 && !askedText().includes(SECRET) && msgs().length === 4, json([asked.length, texts()]));
    const realCart = db.cartridges.put; onOff().click(); db.cartridges.put = () => { throw Error('disk full'); }; asked.length = 0; setValue(box(), '残る文'); await sleep(20); click(q('.byobu-chat-send-btn')); await settle(); db.cartridges.put = realCart; delete db.cartridges.put;
    ok('if it cannot be saved, nothing is sent and the text stays', !asked.length && box().value === '残る文' && store().error?.includes('保存できなかった'), json([asked.length, box().value, store().error])); store().clearNotice(); store().setComposerText('');
    await store().saveWorkLorebook({ appendItems: [{ id: 'l2', name: '外から', keys: ['x'], secondaryKeys: [], content: '外の項目', enabled: true, constant: false, caseSensitive: false, position: 'before_history', depth: 2, order: 20 }] }); await sleep(120); ok('an entry imported elsewhere shows up in the open list, once', qa('[data-lore-entry]').length === 2, String(qa('[data-lore-entry]').length));
    await four(); await store().updateSessionMemory({ createChunk: memo }); click(tab('memory')); await sleep(80); const memoText = await field('[data-memory-chunk] textarea'); setValue(memoText, '書き直したメモ'); await sleep(20); await store().deleteChatMessage(1); await sleep(500);
    ok('a memo being typed survives the deletion of a message', (await inDb()).memory.chunks[0]?.summary === '書き直したメモ' && msgs().length === 3, json((await inDb()).memory));
    click(win().querySelector('[aria-label="最小化"]')); await sleep(60); q('.byobu-chat-input').focus(); store().openLlmSettings(); ok('asked for again from its title bar, it takes the focus', await waitFor(() => win().contains(document.activeElement), 'focus', 2000).then(() => true, () => false)); store().closeLlmSettings(); await sleep(80);

    /* ---------- a summary of what is gone ---------- */
    await voiced(); await newChat(['夜の鍵', 'アリス「1」'], ['二', 'アリス「2」'], ['三', 'アリス「3」']); let go; llmGate = new Promise((r) => { go = r; }); asked.length = 0; reply = '{"summary":"夜の鍵の話","keywords":["鍵"]}'; const summing = store().summarizeSessionMemory(true); await waitFor(() => asked.length, 'summary asked'); await other((s) => { s.messages.splice(0, 2); }); go(); llmGate = null; const summed = await summing;
    ok('messages deleted in another tab leave no summary behind', !summed.ok && !(await inDb()).memory?.chunks?.length, json([summed, (await inDb()).memory]));
    await newChat(['夜の鍵', 'アリス「1」'], ['二', 'アリス「2」'], ['三', 'アリス「3」']); llmGate = new Promise((r) => { go = r; }); asked.length = 0; reply = '{"summary":"夜の鍵の話","keywords":["鍵"]}'; const again = store().summarizeSessionMemory(true); await waitFor(() => asked.length, 'summary asked 2'); await other((s) => { s.messages.push({ id: 'more', role: 'user', data: '四' }); }); go(); llmGate = null; ok('one more message does not matter to it', (await again).ok && (await inDb()).memory.chunks.length === 1);

    /* ---------- Escape and the windows ---------- */
    const esc = () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); return sleep(120); }; const board = () => q('[aria-label="世界・ボード編集"]'), studio = () => q('[data-image-gen-modal]');
    store().setBoardEditorOpen(true); await waitFor(board, 'world editor'); await sleep(80); store().setImageGenOpen(true); await waitFor(studio, 'studio'); await sleep(80); store().openLlmSettings(); await waitFor(win, 'settings'); await sleep(80); const steps = []; for (let i = 0; i < 3; i += 1) { await esc(); steps.push([!!win(), !!studio(), !!board()].map(Number).join('')); } ok('Escape closes three windows from the front', steps.join() === '011,001,000', steps.join());
    store().openLlmSettings(); await waitFor(win, 'settings'); click(q('[data-chat-asr-open]')); await waitFor(() => q('[data-asr-modal]'), 'transcription'); await sleep(80); await esc(); ok('the transcription in front of the settings goes first', !q('[data-asr-modal]') && !!win()); await esc(); ok('and then the settings', !win());

    /* ---------- a second name of a picture ---------- */
    await chat(); const { zipSync, strToU8 } = await import('/node_modules/.vite/deps/fflate.js').catch(() => import('fflate')); const bytes = async (b) => new Uint8Array(await b.arrayBuffer()); const sc = script(); sc.background = 'pic-alias'; sc.lines.forEach((l) => { delete l.backdrop; l.audioParts = ['voice']; }); sc.cast.a.expressions = { normal: 'pic' };
    const cardOf = { spec: 'chara_card_v3', spec_version: '3.0', data: { name: '別名', assets: [...['pic', 'pic-alias', 'pic-spare'].map((name) => ({ name, uri: 'embeded://assets/bg.png', ext: 'png', type: 'x' })), { name: 'voice', uri: 'embeded://assets/v.wav', ext: 'wav', type: 'audio' }], extensions: { byobu: sc } } };
    const { parseAndStoreCharx } = await import('/src/core/charxParser.ts'); const into = await parseAndStoreCharx(new File([zipSync({ 'card.json': strToU8(JSON.stringify(cardOf)), 'assets/bg.png': await bytes(await png('#123456')), 'assets/v.wav': await bytes(wav(0.3)) })], 'alias.charx')); const kept = (await db.assets.where('cartridgeId').equals(into.id).toArray()).map((a) => a.name).sort().join();
    ok('a name in use gets the picture, one that is not used does not', kept === 'pic,pic-alias,voice', kept);
    const pack = async ({ meanwhile, late } = {}) => {
      const { packAudio } = await import('/src/core/packAudio.ts'); let error = null; const files = []; const realClick = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () { if (this.download) files.push(this.download); else realClick.call(this); };
      const realSlice = Blob.prototype.arrayBuffer; let comparing = false, done = !late;
      Blob.prototype.arrayBuffer = async function () { if (comparing && !done) { done = true; await late(); } return realSlice.call(this); };
      try {
        const going = packAudio(store().activeCartridge, (p) => { if (p === '収録した素材を確認中') comparing = true; }).catch((e) => { error = e; });
        const goOn = await Promise.race([waitFor(() => qa('dialog button,[role=dialog] button').find((b) => /書き出す/.test(b.textContent) && !b.disabled), 'pack dialog'), going]);
        if (goOn) { await meanwhile?.(); click(goOn); }
        await going;
      } finally { HTMLAnchorElement.prototype.click = realClick; Blob.prototype.arrayBuffer = realSlice; }
      return [files.length, error?.message ?? '', done];
    };
    const plain = () => voiced(VOICES, (rec) => { const e = rec.card.data.extensions; e.byobuWorld.boards = []; e.byobu.lines.forEach((l) => { delete l.backdrop; l.audioParts = ['voice.wav']; }); });
    const change = (how) => async () => { const rec = await db.cartridges.get('bd'); how(rec.card.data.extensions, rec); await db.cartridges.put(rec); };
    const newSound = async () => { await db.assets.put({ cartridgeId: 'bd', name: 'new.wav', mime: 'audio/wav', blob: wav(0.3) }); await change((e, rec) => { rec.assetCount += 1; e.byobu.addedSounds = ['new.wav']; })(); };

    let made; const spareNames = change((e, rec) => { rec.card.data.assets = [...Object.keys(COLORS), 'alice', 'bob', 'voice.wav', 'inn-alias'].map((name) => ({ name, uri: `embeded://assets/${name === 'inn-alias' ? 'inn' : name}`, type: 'x', ext: 'png' })); e.byobu.background = 'inn-alias'; });
    await plain(); await spareNames(); await store().closeCartridge(); await store().selectCartridge('bd'); let zipped = null; const mk = URL.createObjectURL; URL.createObjectURL = (b) => { if (b.size > 3000 && !String(b.type).startsWith('image')) zipped = b; return mk.call(URL, b); }; made = await pack(); URL.createObjectURL = mk;
    const out = zipped && await parseAndStoreCharx(new File([zipped], 'out.charx')).catch((e) => ({ error: String(e) })); const outNames = out?.id ? (await db.assets.where('cartridgeId').equals(out.id).toArray()).map((a) => a.name) : []; ok('a work read by an earlier version is exported with it, too', made[0] === 1 && outNames.includes('inn-alias'), json([made, out, outNames]));

    /* ---------- the script above the chat ---------- */
    const shadow = () => q('.byobu-chat-shadow'), rows = () => qa('.byobu-chat-shadow > p').map((p) => p.textContent), scroller = () => q('.byobu-chat-mode-scroll'); const seen = (el) => { const r = el.getBoundingClientRect(), s = scroller().getBoundingClientRect(); return r.bottom > s.top && r.top < s.bottom; };
    const lines = (n, more = '') => (rec) => { const b = rec.card.data.extensions.byobu; b.lines = Array.from({ length: n }, (_, i) => ({ lineId: `s${i}`, speaker: ['narrator', 'a', 'b'][i % 3], text: `台本${i + 1}行目${more}` })); b.cast.narrator ??= { name: '地の文', slot: 0, voice: 'n' }; };
    await voiced(VOICES, lines(60)); await talk(); await waitFor(shadow, 'script above'); ok('a new chat starts below the end of the script', rows().length === 5 && rows().at(-1) === 'ボブ「台本60行目」' && rows()[2] === '台本58行目' && !!q('[data-chat-starts]') && seen(q('[data-chat-starts]')) && !shadow().querySelector('textarea,[data-chat-tools]'), json(rows())); await shoot('script-new');
    let row = qa('.byobu-chat-shadow > p')[0], was = row.getBoundingClientRect().top; click(q('[data-shadow-more]')); await sleep(120); row = qa('.byobu-chat-shadow > p').find((p) => p.textContent.includes('台本56行目')); ok('earlier lines come in above what is being read', rows().length === 45 && seen(row) && q('[data-shadow-more]').textContent.includes('15'), json([rows().length, was, row.getBoundingClientRect().top])); scroller().scrollTo({ top: 0, behavior: 'instant' }); const mid = qa('.byobu-chat-shadow > p')[3], y = mid.getBoundingClientRect().top; click(q('[data-shadow-more]')); await sleep(80); const now3 = qa('.byobu-chat-shadow > p').find((p) => p.textContent === mid.textContent || p === mid); ok('and what is read keeps its place', Math.abs(now3.getBoundingClientRect().top - y) < 40, json([y, now3.getBoundingClientRect().top])); ok('up to its beginning', rows().length === 60 && !q('[data-shadow-more]')); click(q('[data-shadow-less]')); await sleep(80); ok('and fold again', rows().length === 5);
    asked.length = 0; await say('こんにちは', 'アリス「どうも」'); ok('the AI is given the same lines', rows().every((r) => askedText().includes(r)) && askedText().includes('台本1行目') && seen(bubbles()[1]));
    await store().importChatReplyToScript(msgs()[1].data, { messageId: msgs()[1].id }); await sleep(150); ok('what is taken over into the script is not shown twice', store().activeCartridge.card.data.extensions.byobu.lines.length === 61 && rows().at(-1) === 'ボブ「台本60行目」');
    await store().setChatScript(true); await sleep(100); ok('until the script is given anew', rows().at(-1) === 'アリス「どうも」', json(rows())); await store().setChatScript(false); await sleep(100); ok('taken out, it is not shown either', !shadow());
    await talk(); await sleep(100); ok('another chat starts from the script as it is now', rows().at(-1) === 'アリス「どうも」'); const rewritten = change((e) => { e.byobu.lines.at(-1).text = '直した最後'; }); await rewritten(); await store().selectCartridge('bd'); await sleep(200); store().setChatMode(true); await sleep(100); await talk(); await sleep(100); ok('and follows it until the first message', rows().at(-1) === 'アリス「直した最後」', json(rows()));
    store().updateLlmConfig({ ...store().llmConfig, scriptContext: false }); await sleep(80); ok('with the script not to be given, there is none', !shadow() && q('.byobu-chat-empty').textContent.includes('チャットモードです')); store().updateLlmConfig({ ...store().llmConfig, scriptContext: true });
    await voiced(VOICES, lines(60, 'あ'.repeat(120))); preset({ maxContextTokens: 4096 }); await newChat(['一', 'アリス「1」']); await sleep(100); const part = msgs()[1].scriptSent?.[0]?.lines; for (let i = 0; i < 2; i += 1) { const b = q('[data-shadow-more]'); if (b) { click(b); await sleep(60); } } const mark = q('[data-script-sent-from]'); ok('where the AI starts to read is marked', part > 0 && part < 60 && mark?.nextElementSibling?.textContent.includes(`台本${61 - part}行目`) && !!(await inDb()).messages[1].scriptSent, json([part, mark?.nextElementSibling?.textContent.slice(0, 20)])); preset({});
    await voiced(VOICES, lines(12)); for (const size of ['320x700', '360x740', '390x844', '844x390', '932x430']) { window.__hold = size; await sleep(700); if (/^3[26]0x/.test(size) !== store().mobCompact) store().toggleMobCompact(); await sleep(300); await talk(); await sleep(1100); const s = scroller(); ok(`the script fits at ${size}`, rows().length === 5 && s.scrollWidth <= s.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth && seen(q('.byobu-chat-empty')), json([rows().length, s.scrollWidth, s.clientWidth])); window.__shot = `script-${size.replace('x', '_')}`; await waitFor(() => !window.__shot, 'shot'); }
    window.__hold = ''; await sleep(400);
    await voiced(VOICES, (rec) => { rec.card.data.extensions.byobu.lines.forEach((l) => { l.text = ''; }); }); await talk(); ok('a script without text leaves the chat as it was', !shadow());
    native.remove();

    AudioBufferSourceNode.prototype.start = realStart; AudioBufferSourceNode.prototype.stop = realStop; window.fetch = realTts;
    ok('no external request', window.__castArchiveFetchCalls.length === 0, json(window.__castArchiveFetchCalls));
  } catch (e) { failed.push('ABORT ' + (e?.stack ?? e)); } finally { window.fetch = realFetch; db.assets.get = realGet; delete db.sessions.put; useViewerStore.setState({ runEngineHook: realHook }); window.__measure = ''; setBoardAutoSendConsent('bd', false); closeScript(); }
}

/** A stuck step is reported with what came before it, instead of hanging the runner. */
export async function run() {
  const checks = [], failed = [];
  await Promise.race([scenario(checks, failed), sleep(290000).then(() => failed.push(`TIMEOUT after "${checks.at(-1)}"`))]);
  return { checks, failed };
}
