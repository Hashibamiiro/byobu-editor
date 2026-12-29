// Findings of the independent 6.4.9 reviews, and the voices of a scene, through the real screens.
// Synthetic data only; the LLM is a local mock.
import { setBoardAutoSendConsent } from '/src/core/interactiveBoard.ts';
import { db } from '/src/db/database.ts';
import { useViewerStore } from '/src/store/useViewerStore.ts';
import { openScript, closeScript } from '/src/store/scriptNav.ts';
import { setLanguage } from '/src/i18n/runtime.ts';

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
  let reply = '「わかった」', llmGate = null, failing = false;
  const realGet = db.assets.get.bind(db.assets);
  window.fetch = async (input, init) => {
    if (!String(input?.url ?? input).includes('/mock-llm/')) return realFetch(input, init);
    asked.push(JSON.parse(init.body).messages);
    if (llmGate) await llmGate;
    if (failing) return new Response('no', { status: 500 });
    return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: reply } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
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
    const settledSend = async () => { await idle(); await sleep(250); };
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

    /* ---------- voices of a scene ---------- */
    await voiced(); await seek(0); await enter(); await waitFor(() => heard.length, 'open'); await sleep(200);
    ok('entering says the greeting once', names() === 'open', names());
    click(option('night')); await sleep(80); ok('the time of day does not interrupt it', live.size === 1 && !heard[0].stopped);
    click(q('[data-scene-confirm]')); await sleep(60);
    click(option('rock')); await waitFor(() => heard.length === 2, 'ready'); click(option('paper')); await sleep(40); click(option('scissors')); await sleep(40); click(option('rock')); await sleep(60);
    ok('choosing a hand calls once, however often it is changed', names() === 'open call:janken' && heard[0].stopped && heard[1].length === 0.7, names());
    draws = 0; draw(0.9); click(q('[data-scene-confirm]')); await sleep(120);
    ok('confirmed during the call, nothing is drawn or shown yet', draws === 0 && !useWorldScene.getState().open.play.drawn && actor() !== 'paper' && !heard[1].stopped, json([draws, actor()]));
    ok('meanwhile nothing else can be pressed', q('[data-scene-confirm]').disabled && q('[data-scene-cancel]').disabled && option('paper').disabled);
    await shown(); undraw(); await sleep(60);
    ok('the hand appears with the second half', names() === 'open call:janken call:pon' && heard[2].from === 1.75 && actor() === 'paper' && draws === 1 && heard[2].t >= heard[1].end - 5, json([names(), actor(), draws]));
    await waitFor(() => heard.length === 4, 'result'); ok('then the character is glad to have won', heard[3].name === 'actorWin' && !heard[2].stopped && heard[3].t >= heard[2].end - 5, names());
    await hush(); forget(); click(option('rock')); await sleep(900); click(q('[data-scene-cancel]')); await sleep(40); click(option('paper')); await sleep(200);
    ok('a hand taken back and chosen again does not call twice', names() === 'call:janken', names());
    draw(0.9); click(q('[data-scene-confirm]')); await shown(); undraw(); await waitFor(() => heard.length === 3, 'draw'); ok('a draw has its own voice', heard[2].name === 'draw', names());
    click(option('scissors')); await sleep(120); ok('the next hand ends the last voice and calls again', heard[2].stopped && heard[3]?.name === 'call' && live.size === 1, names());
    await round('scissors', 0.9); await waitFor(() => heard.at(-1).name === 'actorLose', 'lost'); ok('beaten, the character says so', true); await hush();

    forget(); click(option('rock')); await waitFor(() => heard.length, 'call'); draw(0.9); draws = 0; click(q('[data-scene-confirm]')); await sleep(60); leave(); await waitFor(() => !inScene(), 'left'); await sleep(900); undraw();
    ok('left while calling, neither hand nor result follows', names() === 'call:janken leave' && draws === 0, names());
    ok('the farewell outlasts the scene', live.size === 1 && !heard[1].stopped); await hush();
    await enter(); await sleep(150); forget(); await round('rock', 0.9); leave(); await sleep(2600);
    ok('left during the second half, the result is not heard', names() === 'call:janken call:pon leave', names());
    await enter(); await sleep(100); leave(); await sleep(150); forget(); click(q('[data-cast-play]')); await sleep(200);
    ok('playing the script ends the farewell', !live.size || !heard.some((h) => h.name === 'leave'), names()); store().clearScene?.(); await sleep(100);

    await voiced(); await talk(); await enter(); await sleep(100); leave(); await waitFor(() => heard.at(-1)?.name === 'leave', 'the last word'); const bye = heard.at(-1); await store().createChatSession('d'); await sleep(80);
    ok('so does another chat', bye.name === 'leave' && bye.stopped && !live.size, names());

    // Missing, muted, none, read aloud.
    await voiced({ ...VOICES, call: { audio: 'gone' }, actorWin: { audio: 'inn' } }); await seek(0); await enter(); await sleep(80); forget(); store().setError?.(null); useViewerStore.setState({ error: null, notice: null }); await round('rock', 0.9); await sleep(300);
    ok('a missing or unfit material is passed over in silence', names() === 'call:janken' && actor() === 'paper' && !store().error && !store().notice, json([names(), store().error, store().notice]));
    await voiced(); await seek(0); await enter(); await sleep(80); click(q('[data-scene-voice]')); await sleep(60);
    ok('muted, it stops at once', !live.size && q('[data-scene-voice]').dataset.sceneVoice === 'off' && localStorage.getItem('byobu.sceneVoice') === 'off');
    forget(); const before = performance.now(); await round('rock', 0.9); ok('and the hand comes without waiting', !heard.length && performance.now() - before < 400 && actor() === 'paper', names()); setSceneVoice(true); await shoot('scene-voice');
    await voiced(null); await seek(0); await enter(); forget(); await round('rock', 0.9); leave(); await sleep(200); ok('a scene without voices is as it was', !heard.length && !q('[data-scene-voice]'));
    await voiced({ ready: { text: 'じゃんけん' }, call: { text: 'ぽん' }, actorWin: { text: '勝ち' } }); await seek(0); spoken = []; await enter(); await waitFor(() => spoken.length === 2, 'made ahead'); await sleep(200); forget(); await round('rock', 0.9); await waitFor(() => heard.length === 3, 'three');
    ok('text is read aloud, the call made ahead', json(spoken) === json(['じゃんけん', 'ぽん', '勝ち']) && names() === 'tts tts tts', json([spoken, names()])); await hush();
    ttsBroken = true; await voiced({ ready: { text: 'こわれた声' }, call: { text: 'こわれた声二' }, actorWin: { text: 'こわれた声三' } }); await seek(0); useViewerStore.setState({ error: null, notice: null }); await enter(); forget(); await round('rock', 0.9); await sleep(400);
    ok('without a TTS it goes on in silence', actor() === 'paper' && !heard.length && !store().error && !store().notice, json([store().error, store().notice])); ttsBroken = false;

    // A reply that is read automatically comes after the voices of the scene.
    await voiced(); await talk(); store().updateLlmConfig({ ...store().llmConfig, autoSpeak: true }); reply = 'アリス「私の勝ちね」'; await enter(); await sleep(60); forget();
    await round('rock', 0.9); await waitFor(() => heard.some((h) => h.name === 'tts'), 'reply read', 9000);
    ok('a reply waits for the result', names() === 'call:janken call:pon tts' && !heard[1].stopped && heard[2].t >= heard[1].end - 5, names()); await hush();
    let answer; llmGate = new Promise((r) => { answer = r; }); forget(); await round('rock', 0.9); await waitFor(() => names().endsWith('call:pon'), 'result'); llmGate = null; answer(); await settledSend(); click(option('paper')); await sleep(1500);
    ok('gone on to the next hand, the late reply stays silent', !heard.some((h) => h.name === 'tts'), names());
    store().updateLlmConfig({ ...store().llmConfig, autoSpeak: false }); await hush();

    /* ---------- which answer belongs to which round ---------- */
    const reports = (on) => store().updateLlmConfig({ ...store().llmConfig, sceneReports: on });
    const answered = () => q('[data-scene-answer]')?.textContent ?? null;
    await voiced(null); await talk(); await enter(); reply = 'アリス「一回目」'; await round('rock', 0.9); await settledSend(); await sleep(60);
    ok('the answer is under its round', answered() === '「一回目」', String(answered()));
    reports(false); await sleep(40); await round('paper', 0.1); ok('a round nobody was told of shows no older answer', answered() === null, String(answered()));
    reply = 'アリス「本の値段」'; await store().sendChatMessage('本はいくら？', null); await sleep(60); ok('nor one to something else', answered() === null, String(answered()));
    reports(true); await sleep(40); reply = '[[byobu:axis=time:one]]'; await round('rock', 0.9); await settledSend(); await sleep(60); ok('directions for the stage are not shown as words', answered() === null, String(answered()));
    reply = '「わかった」';

    /* ---------- rounds that did not arrive ---------- */
    const TALLY = (w, l, d) => `アリスとじゃんけんをして、${w}勝${l}敗${d}分けだった。`;
    await voiced(null); await talk(); await enter(); let slow = slowPut(); await round('rock', 0.9); await slow.started(); leave(); await sleep(80); const early = box().value; slow.release(true); await waitFor(() => box().value, 'draft'); await sleep(200);
    ok('left while it was being saved and lost, the score is drafted once', early === '' && box().value === TALLY(0, 1, 0), box().value);
    await voiced(null); await talk(); await enter(); slow = slowPut(); await round('rock', 0.9); await slow.started(); leave(); slow.release(false); await settledSend(); await sleep(300);
    ok('saved after all, nothing is drafted', box().value === '' && users().length === 1, box().value);
    await voiced(null); await talk(); await enter(); slow = slowPut(); await round('rock', 0.9); await slow.started(); store().abortChatGeneration(); await sleep(60); const second = round('scissors', 0.5); await sleep(120); slow.release(true); await second; await settledSend(); await sleep(200);
    ok('a round stopped and lost is not counted as told', json(useWorldScene.getState().open.reports.map((r) => r.state)) === json(['kept', 'told']), json(useWorldScene.getState().open.reports)); leave(); await waitFor(() => box().value, 'draft 2');
    ok('and the score says so', box().value === TALLY(0, 1, 1), box().value);
    await voiced(null); await talk(); await enter(); slow = slowPut(); await round('rock', 0.9); await slow.started(); leave(); const away = store().createChatSession('else'); await sleep(60); slow.release(true); await away; await sleep(300);
    ok('another chat does not get the score', (box()?.value ?? '') === '', box()?.value);

    /* ---------- reading another variant ---------- */
    seconds = 1.7; await voiced(null); await talk(); reply = 'アリス「旧い声」\nボブ「旧い声二」'; await store().sendChatMessage('話して', null); reply = 'アリス「新しい声」\nボブ「新しい声二」'; await store().regenerateChatMessage(1); await settledSend(); await sleep(80);
    store().updateLlmConfig({ ...store().llmConfig, autoSpeak: true }); forget(); click(q('.byobu-chat-line-play')); await waitFor(() => live.size, 'reading'); await store().swipeChatMessage(1, -1); await sleep(150);
    ok('changing the variant ends the voice', !live.size && !useChatVoice.getState().now && heard.length === 1, json([live.size, heard.length])); store().updateLlmConfig({ ...store().llmConfig, autoSpeak: false });
    click(q('.byobu-chat-line-play')); await waitFor(() => useChatVoice.getState().now?.playing, 'reading 2'); ttsClient.stopPlaybackOnly(); await sleep(60);
    ok('stopped by the script editor, no button is left behind', !useChatVoice.getState().now && !q('[data-chat-voice=playing],[data-chat-voice=loading]'));
    useViewerStore.setState({ globalRegex: [{ id: 'hide', name: 'hide', pattern: '[\\s\\S]+', replacement: '', scopes: ['display'], enabled: true, flags: 'g', order: 0 }] });
    await sleep(80); const hiddenRule = q('.byobu-chat-bubble-assistant')?.textContent ?? '';
    if (hiddenRule.includes('非表示')) {
      const { playChatLines, chatVoiceKey } = await import('/src/store/chatVoice.ts'); const m = store().activeSession.messages[1];
      playChatLines(chatVoiceKey(m, 1), [{ line: 0, voice: 'v', text: '隠れた声' }]); await waitFor(() => q('.byobu-chat-bubble-assistant [data-chat-voice]'), 'stop button'); click(q('.byobu-chat-bubble-assistant [data-chat-voice]')); await sleep(80);
      ok('a hidden reply can be stopped while it is read', !useChatVoice.getState().now && !q('.byobu-chat-bubble-assistant [data-chat-voice]'));
    } else ok('a hidden reply can be stopped while it is read', false, hiddenRule);
    useViewerStore.setState({ globalRegex: [] }); seconds = 0.6;

    /* ---------- the editor ---------- */
    await voiced(null); await seek(0); store().setBoardEditorOpen(true); click(await waitFor(() => q('[data-world-tab="scenes"]'), 'tab')); const box2 = await waitFor(() => q('[data-scene-voices]'), 'voices'); click(box2.querySelector('summary')); await sleep(100);
    const cue = (n) => q(`[data-scene-cue="${n}"]`);
    ok('each moment has its own place', json(qa('[data-scene-cue]').map((e) => e.dataset.sceneCue)) === json(['open', 'ready', 'call', 'actorWin', 'actorLose', 'draw', 'leave']));
    setValue(cue('ready').querySelector('[data-cue-audio]'), 'v-call'); setValue(cue('call').querySelector('[data-cue-audio]'), 'v-call'); await waitFor(() => qa('[data-cue-range]').length === 2, 'waves');
    setValue(cue('ready').querySelector('[data-cue-edge=end]'), '1300'); setValue(cue('call').querySelector('[data-cue-edge=start]'), '1750'); await sleep(60); forget(); click(cue('call').querySelector('[data-cue-try]')); await waitFor(() => heard.length, 'try');
    ok('a part can be tried', heard[0].from === 1.75 && cue('call').querySelector('[data-cue-try]').textContent === '試聴停止', json(heard)); cue('ready').scrollIntoView({ block: 'start' }); await sleep(100); await shoot('voice-editor'); await hush();
    const file = new File([wav(0.9)], 'added.wav', { type: 'audio/wav' }); const dt = new DataTransfer(); dt.items.add(file); const input = cue('actorWin').querySelector('[data-cue-file]'); input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true }));
    const addedName = await waitFor(() => cue('actorWin').querySelector('[data-cue-audio]').value, 'added'); setValue(cue('draw').querySelector('[data-cue-text]'), 'あいこ'); await sleep(80);
    click([...(q('[data-scene-editor]').closest('[role=dialog]') ?? document).querySelectorAll('button')].find((e) => /保存/.test(e.textContent) && !e.disabled));
    const kept = await waitFor(async () => (await db.cartridges.get('bd')).card.data.extensions.byobuWorld.scenes[0].voices, 'saved');
    ok('and all of it is saved', json(kept) === json({ ready: { audio: 'v-call', endMs: 1300 }, call: { audio: 'v-call', startMs: 1750 }, actorWin: { audio: addedName }, draw: { text: 'あいこ' } }), json(kept));
    store().setBoardEditorOpen(false); await sleep(100);

    /* ---------- a copy for viewing, while another tab edits ---------- */
    const pack = async (meanwhile) => {
      const { packAudio } = await import('/src/core/packAudio.ts'); let error = null; const files = []; const realClick = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () { if (this.download) files.push(this.download); else realClick.call(this); };
      try {
        const going = packAudio(store().activeCartridge, () => {}).catch((e) => { error = e; });
        const go = await Promise.race([waitFor(() => qa('dialog button,[role=dialog] button').find((b) => /書き出す/.test(b.textContent) && !b.disabled), 'pack dialog'), going]);
        if (go) { await meanwhile?.(); click(go); }
        await going;
      } finally { HTMLAnchorElement.prototype.click = realClick; }
      return [files.length, error?.message ?? ''];
    };
    const alone = (rec) => { const e = rec.card.data.extensions; e.byobuWorld.boards = []; e.byobu.lines.forEach((l) => { delete l.backdrop; l.audioParts = ['voice.wav']; }); };
    const edit = async (change) => { const rec = await db.cartridges.get('bd'); change(rec.card.data.extensions.byobuWorld); await db.cartridges.put(rec); };
    await voiced(VOICES, alone); let made = await pack(); ok('a copy for viewing is made', made[0] === 1, json(made));
    await voiced(VOICES, alone); made = await pack(() => edit((w) => { delete w.scenes; })); ok('a scene removed meanwhile does not get out', made[0] === 0 && made[1].includes('人物の場面が変更された'), json(made));
    await voiced({ open: { audio: 'gone' } }, alone); made = await pack(); ok('a missing voice is named before anything is written', made[0] === 0 && made[1].includes('始めたとき') && made[1].includes('gone'), json(made));

    await voiced(); await talk(); await enter(); await sleep(150); const spot = () => json(['confirm', 'cancel', 'reports', 'voice', 'leave'].map((n) => { const b = q(`[data-scene-${n}]`).getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top)]; }));
    const spots = [spot()]; await shoot('voice-idle-wide'); click(option('rock')); await sleep(80); spots.push(spot()); await shoot('voice-chosen-wide'); draw(0.9); click(q('[data-scene-confirm]')); await sleep(60); spots.push(spot()); await shown(); undraw(); await sleep(60); spots.push(spot()); await settledSend(); await sleep(80); spots.push(spot()); click(option('paper')); await sleep(80); spots.push(spot());
    ok('the buttons stay where they are through a whole round', new Set(spots).size === 1, json(spots)); leave(); await sleep(80); store().setChatMode(false); await sleep(80);

    /* ---------- on phones ---------- */
    for (const size of ['320x640', '360x740', '390x844', '844x390', '932x430']) {
      await voiced(); await talk(); window.__hold = size; await waitFor(() => `${innerWidth}x${innerHeight}` === size, size); await sleep(300); await enter(); click(option('night')); click(option('rock')); await sleep(200);
      const hit = (e) => { const b = e.getBoundingClientRect(); const at = document.elementFromPoint((b.left + b.right) / 2, (b.top + b.bottom) / 2); return b.width > 0 && b.left >= 0 && b.right <= innerWidth && b.bottom <= innerHeight && !!at && (e.contains(at) || e.closest('label')?.contains(at)); };
      const all = qa('[data-scene-option],[data-scene-confirm],[data-scene-cancel],[data-scene-leave],[data-scene-reports],[data-scene-voice]'); const missed = all.filter((e) => !hit(e)).map((e) => e.textContent.trim() || 'reports');
      ok(`everything can be pressed at ${size}`, all.length === 11 && !missed.length && document.documentElement.scrollWidth <= innerWidth, json([all.length, missed])); await shoot('voice-hold-' + size);
      // Nothing may slide under the finger that has just confirmed.
      const NAMES_OF = ['confirm', 'cancel', 'reports', 'voice', 'leave'];
      const places = () => json(NAMES_OF.map((n) => { const b = q(`[data-scene-${n}]`)?.getBoundingClientRect(); return b ? [Math.round(b.left), Math.round(innerHeight - b.bottom), Math.round(b.width)] : null; }));
      const chosen = places(); click(q('[data-scene-cancel]')); await sleep(80); const idle = places();
      ok(`the buttons keep their places at ${size}`, chosen === idle && !idle.includes('null') && q('[data-scene-confirm]').disabled && q('[data-scene-cancel]').disabled, json([chosen, idle])); await shoot('voice-idle-' + size);
      if (size !== '320x640' && size !== '844x390') continue;
      store().setBoardEditorOpen(true); click(await waitFor(() => q('[data-world-tab="scenes"]'), 'tab')); click((await waitFor(() => q('[data-scene-voices]'), 'voices')).querySelector('summary')); await waitFor(() => q('[data-cue-range]'), 'wave'); q('[data-scene-cue="call"]').scrollIntoView({ block: 'start' }); await sleep(150);
      ok(`the editor fits at ${size}`, qa('[data-scene-cue] *').every((e) => { const b = e.getBoundingClientRect(); return !b.width || b.right <= innerWidth + 1; }), json(qa('[data-scene-cue] *').filter((e) => e.getBoundingClientRect().right > innerWidth + 1).slice(0, 3).map((e) => e.outerHTML.slice(0, 80)))); await shoot('voice-editor-' + size); store().setBoardEditorOpen(false); await sleep(100);
    }
    useViewerStore.setState({ activeCartridge: null, activeSession: null, chatMode: false });
    window.__hold = '320x640'; await waitFor(() => innerWidth === 320, 'small');
    for (const [lang, words] of [['ja', 'インストール不要'], ['en', 'No installation needed'], ['zh-CN', '无需安装'], ['zh-TW', '無需安裝'], ['ko', '저장됩니다.']]) {
      setLanguage(lang, { persist: false }); await sleep(300); const shelf = q('[data-byobu-shelf-actions]')?.parentElement;
      ok(`the shelf says what this is (${lang})`, !!shelf?.textContent.includes(words) && document.documentElement.scrollWidth <= innerWidth, shelf?.textContent); if (lang === 'ja' || lang === 'en') await shoot('shelf-' + lang);
    }
    setLanguage('ja', { persist: false });
    window.__hold = ''; await waitFor(() => innerWidth > 1000, 'wide'); await sleep(300);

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
