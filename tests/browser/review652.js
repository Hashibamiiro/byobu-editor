// Findings of the independent 6.5.1 reviews, through the real screens.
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

    const reports = (on) => store().updateLlmConfig({ ...store().llmConfig, sceneReports: on });
    const heardTts = () => heard.filter((h) => h.name === 'tts');
    const LONG = { ...VOICES, ready: { audio: 'v-call' } };
    const open = () => useWorldScene.getState().open;
    const audios = []; const play = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function () { audios.push(this); return play.call(this); }; const sounding = () => audios.filter((a) => !a.paused && !a.ended).length;
    const materials = async () => { if (!q('.material-pane')) click(await waitFor(() => qa('button').find((b) => b.title === '素材管理' && !b.disabled), 'materials')); return waitFor(() => q('.material-pane [data-asset-name="v-call"]'), 'material list'); };
    const tryIt = () => qa('.material-pane [data-asset-name="v-call"] button').find((b) => /：v-call$/.test(b.getAttribute('aria-label')) && /試聴|停止/.test(b.textContent));

    /* ---------- a send that is over before the call is ---------- */
    for (const stopped of [false, true]) {
      const what = stopped ? 'stopped' : 'answered';
      await voiced(LONG); await talk(); reports(true); await enter(); await sleep(80); reply = 'アリス「はい」'; let answer; if (stopped) llmGate = new Promise((r) => { answer = r; });
      click(option('rock')); await sleep(300); draws = 0; draw(0.9); click(q('[data-scene-confirm]')); await sleep(80); const asked0 = asked.length;
      const other = store().sendChatMessage('別の発言です。', null); if (stopped) { await waitFor(() => asked.length > asked0, 'asked'); store().abortChatGeneration(); llmGate = null; answer(); } await other; await settledSend(); await sleep(2800);
      ok(`a message ${what} during the call takes the confirmation back, the hand stays`, draws === 0 && !open().calling && open().play.preview.hand === 'rock' && asked.length === asked0 + 1 && !q('[data-scene-confirm]').disabled, json([draws, open().calling, asked.length - asked0]));
      click(q('[data-scene-confirm]')); await shown(); undraw(); await settledSend(); ok(`confirmed again, it is told once (${what})`, draws === 1 && asked.length === asked0 + 2 && open().reports[0].state === 'told', json([draws, asked.length - asked0, open().reports])); await hush();
    }

    /* ---------- a call that ends before its first sound ---------- */
    const { ready: _none, ...QUICK } = VOICES;
    const slowSound = (name) => { let go; const gate = new Promise((r) => { go = r; }); db.assets.get = async (...a) => { if (a[0]?.[1] === name) await gate; return realGet(...a); }; return () => { db.assets.get = realGet; go(); }; };
    await voiced(QUICK); await enter(); await hush(); let go = slowSound('v-call'); click(option('rock')); await sleep(60); draws = 0; draw(0.9); click(q('[data-scene-confirm]')); await sleep(100); const wait = open().calling && draws === 0; window.dispatchEvent(new Event('byobu-preview-stop')); await sleep(100);
    ok('stopped while its sound is loading, the hand comes in silence', wait && !open().calling && draws === 1 && actor() === 'paper' && !q('[data-scene-option="rock"]').disabled, json([wait, open().calling, draws, actor()])); go(); undraw(); await sleep(200);
    await round('paper', 0.1); ok('and the next round goes on', !open().calling && open().play.drawn); await sleep(500); click(option('rock')); await sleep(20); draws = 0; go = slowSound('v-call'); draw(0.9); click(q('[data-scene-confirm]')); await sleep(300); ok('the end of the last round does not show the next hand early', draws === 0 && open().calling, json([draws])); go(); await shown(); undraw(); ok('it comes with its own call', draws === 1); await hush();
    await voiced(QUICK); await talk(); reports(true); await enter(); await hush(); go = slowSound('v-call'); click(option('rock')); await sleep(60); draws = 0; draw(0.9); click(q('[data-scene-confirm]')); await sleep(60); await store().sendChatMessage('間に合った？', null); await settledSend(); go(); await sleep(1800);
    ok('a message sent while the sound is loading takes the confirmation back too', draws === 0 && !open().calling && open().play.preview.hand === 'rock', json([draws, open().calling])); undraw(); forget(); await hush();

    /* ---------- one voice at a time: materials, the chat, a line, the script ---------- */
    await voiced(VOICES, (rec) => { rec.card.data.extensions.byobu.lines[0].audioParts = ['v-open']; }); await talk(); reports(false); seconds = 0.6; reply = 'アリス「返事です」'; await store().sendChatMessage('話して', null); await settledSend(); await materials(); forget();
    click(tryIt()); await waitFor(sounding, 'material'); await sleep(80); click(q('.byobu-chat-line-play')); await waitFor(() => heardTts().length, 'reading'); await sleep(40); ok('reading the chat ends the audition of a material', !sounding() && tryIt().textContent === '試聴', json([sounding(), tryIt().textContent]));
    await hush(); seconds = 0.6; click(q('.byobu-chat-line-play')); await waitFor(() => live.size, 'reading 2'); click(tryIt()); await waitFor(sounding, 'material 2'); await sleep(80); ok('and the other way round', !live.size && sounding() === 1 && !useChatVoice.getState().now && tryIt().textContent !== '試聴', json([live.size, sounding(), useChatVoice.getState().now]));
    click(tryIt()); await sleep(80); ok('pressed again it stops', !sounding() && tryIt().textContent === '試聴');
    const native = document.createElement('audio'); native.controls = true; native.src = URL.createObjectURL(wav(4)); document.body.append(native);
    click(q('.byobu-chat-line-play')); await waitFor(() => live.size, 'reading 3'); await native.play(); await sleep(80); ok('a player with its own controls ends the reading', !live.size && !native.paused && !useChatVoice.getState().now);
    click(q('.byobu-chat-line-play')); await waitFor(() => live.size, 'reading 4'); ok('and is paused by it', native.paused); await hush(); await native.play(); click(tryIt()); await waitFor(() => sounding() && native.paused, 'material 3'); ok('a material pauses it as well', sounding() === 1); click(tryIt()); await sleep(60); native.remove();

    store().setChatMode(false); await seek(0); await sleep(150); click(await waitFor(() => q('[data-edit-line-audio]'), 'edit')); const original = () => q('.take-editor button[title="元音声を試聴"]'); await waitFor(original, 'take editor'); await materials();
    click(original()); await waitFor(sounding, 'line'); click(tryIt()); await waitFor(() => sounding() === 1 && original().textContent === '▶', 'the material', 3000).catch(() => {}); ok('a material ends the audition of a line', sounding() === 1 && original().textContent === '▶' && tryIt().textContent !== '試聴', json([sounding(), original().textContent, tryIt().textContent]));
    click(original()); await waitFor(() => sounding() === 1 && tryIt().textContent === '試聴', 'the line again', 3000).catch(() => {}); ok('and a line that of a material', sounding() === 1 && original().textContent === '■' && tryIt().textContent === '試聴', json([sounding(), original().textContent, tryIt().textContent])); click(original()); await sleep(80); click(q('.take-editor [aria-label="音声編集を閉じる"]')); await sleep(150);

    forget(); click(q('[data-cast-play]')); await waitFor(() => live.size && store().castTurn?.playing, 'script'); click(tryIt()); await waitFor(sounding, 'material 4'); await sleep(150); ok('a material ends the play of the script, which can be started again', !live.size && !store().castTurn && sounding() === 1, json([live.size, !!store().castTurn, sounding()]));
    click(q('[data-cast-play]')); await waitFor(() => live.size && store().castTurn?.playing, 'script 2'); await sleep(60); ok('and the play ends the audition', !sounding()); await waitFor(() => store().castTurn?.index === 1 && store().castTurn.playing, 'second line', 6000); ok('the play still goes on from line to line', live.size === 1); click(qa('button').find((b) => b.title === '停止' && !b.disabled)); await sleep(100);

    setSceneVoice(false); await enter(); click(tryIt()); await waitFor(sounding, 'material 5'); click(option('rock')); await sleep(120); ok('a muted scene leaves an audition alone', sounding() === 1); setSceneVoice(true); click(tryIt()); leave(); await sleep(100); HTMLMediaElement.prototype.play = play;

    /* ---------- a copy for viewing, while another tab changes the work ---------- */
    const { audienceContent } = await import('/src/core/audienceStrip.ts');
    const pack = async (meanwhile) => {
      const { packAudio } = await import('/src/core/packAudio.ts'); let error = null; const files = []; const realClick = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () { if (this.download) files.push(this.download); else realClick.call(this); };
      try {
        const going = packAudio(store().activeCartridge, () => {}).catch((e) => { error = e; });
        const goOn = await Promise.race([waitFor(() => qa('dialog button,[role=dialog] button').find((b) => /書き出す/.test(b.textContent) && !b.disabled), 'pack dialog'), going]);
        if (goOn) { await meanwhile?.(); click(goOn); }
        await going;
      } finally { HTMLAnchorElement.prototype.click = realClick; }
      return [files.length, error?.message ?? ''];
    };
    const alone = (rec) => { const e = rec.card.data.extensions; e.byobuWorld.boards = []; e.byobu.lines.forEach((l) => { delete l.backdrop; l.audioParts = ['voice.wav']; }); };
    const TAKES = ['one', 'two'].map((id, i) => ({ id, createdAt: i + 1, line: 0, voice: 'a', text: '1行目の台詞', seed: i, seconds: i ? 0.9 : 0.5 }));
    const bytes = (s) => new TextEncoder().encode(s).buffer; const put = (key, data) => db.audio.put({ owner: 'bd', key, data });
    const withTakes = async () => { await voiced(VOICES, alone); await db.audio.bulkPut([{ owner: 'bd', key: 'enabled', data: new ArrayBuffer(0) }, { owner: 'bd', key: 'choice:0', data: bytes('one') }, ...(await Promise.all(TAKES.map(async (t) => ({ owner: 'bd', key: 'take:' + JSON.stringify(t), data: await wav(t.seconds).arrayBuffer() }))))]); await store().selectCartridge('bd'); await waitFor(() => ttsClient.getChoiceId(0) === 'one' && !ttsClient.loadingAudio, 'takes'); };
    const edit = (change) => async () => { const rec = await db.cartridges.get('bd'); change(rec.card.data.extensions, rec); await db.cartridges.put(rec); };
    for (const [what, meanwhile, stopsWith] of [
      ['nothing', null, ''], ['only a note', () => put('note:two', bytes('メモ')), ''], ['only a private draft', edit((e) => { e.byobu.lines[0].takeDraft = { text: 'x' }; e.byobu.lines[0].lineId = 'other'; }), ''], ['only an unused material', async () => { await db.assets.put({ cartridgeId: 'bd', name: 'new.wav', mime: 'audio/wav', blob: wav(0.3) }); await edit((e, rec) => { rec.assetCount += 1; e.byobu.addedSounds = ['new.wav']; })(); }, ''],
      ['another take', () => put('choice:0', bytes('two')), '採用テイクが変更された'], ['the standard voice', () => db.audio.delete(['bd', 'choice:0']), '採用テイクが変更された'], ['a take for a line without one', () => put('choice:3', bytes('two')), '採用テイクが変更された'],
      ['the text of a line', edit((e) => { e.byobu.lines[1].text = '直した台詞'; }), '台本や作品の設定が変更された'], ['a removed line', edit((e) => { e.byobu.lines.splice(5, 1); }), '台本や作品の設定が変更された'], ['a board', edit((e) => { e.byobuWorld.boards = [{ id: 'm', label: '地図', backgroundImage: '', pins: [] }]; }), '台本や作品の設定が変更された'],
    ]) { await withTakes(); const made = await pack(meanwhile); ok(`changed in another tab: ${what} — ${stopsWith ? 'stops' : 'goes on'}`, stopsWith ? made[0] === 0 && made[1].includes(stopsWith) : made[0] === 1, json(made)); }
    await withTakes(); await ttsClient.setSaving(false); await ttsClient.choose(0, 'two'); let made = await pack(); ok('a take chosen for this visit only is handed out as before', made[0] === 1, json(made));

    /* ---------- what this tab saves itself never stops its own export ---------- */
    const DROP = { kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {} };
    for (const saving of [true, false]) {
      await withTakes(); if (!saving) { await ttsClient.setSaving(false); await ttsClient.choose(0, 'two'); }
      const drift = [], did = []; const byobu = () => store().activeCartridge.card.data.extensions.byobu;
      const act = async (what, run) => {
        store().clearScene(); try { await run(); } catch (e) { drift.push(`${what}: ${e?.message}`); return; } await sleep(60); did.push(what);
        const rec = await db.cartridges.get('bd'); if (audienceContent(rec) !== audienceContent(store().activeCartridge)) drift.push(what);
        for (let n = 0; n < rec.card.data.extensions.byobu.lines.length; n += 1) { const row = await db.audio.get(['bd', 'choice:' + n]); if ((row ? new TextDecoder().decode(row.data) : undefined) !== ttsClient.getPersistedChoiceId(n)) drift.push(`${what}: take of line ${n + 1}`); }
      };
      await act('opened', () => {});
      await act('text', () => { const s = structuredClone(byobu()); s.lines[1].voiceReview = { status: 'keep', originalText: s.lines[1].text, reviewedText: '書き直した' }; s.lines[1].text = '書き直した'; return store().saveScriptText(s); });
      await act('background', async () => store().setStageBackground({ name: 'sky', blob: await png('#334455') })); await act('narrator', () => store().updateNarratorVoice('n2'));
      await act('info only', () => store().setLineInfoOnly(3, true)); await act('info only off', () => store().setLineInfoOnly(3, false)); await act('backdrop', () => store().saveBackdropCue(2, 'start', show('rain'), byobu()));
      await act('take draft', () => store().updateTakeDraft(1, { text: 'よみ', voice: 'b', seed: '', savedAt: Date.now() }, {})); await act('take', () => ttsClient.choose(0, 'one'));
      await act('insert', () => store().changeScriptStructure(0, { kind: 'insert', before: true, speaker: 'narrator', text: '前の行' })); await act('undo', () => store().undoScriptStructure()); await act('duplicate', () => store().duplicateScriptLine(2, { appearance: true, reading: true, voice: true, direction: true, se: false }));
      await act('delete', () => store().changeScriptStructure(0, DROP)); await act('restore', async () => store().restoreScriptTrash((await db.lineTrash.toArray())[0].id, 0));
      await act('world', () => { const m = structuredClone(store().activeCartridge.card.data.extensions.byobuWorld); m.scenes[0].label = '別の名前'; return store().saveWorldManifest(m); });
      await act('audio material', async () => store().addAudioAsset(new File([wav(0.4)], 'added.wav', { type: 'audio/wav' })));
      ok(`memory and storage agree after every kind of save (${saving ? 'saving' : 'not saving'})`, !drift.length, json([drift, did.length])); made = await pack(); ok('so the export after them is made', made[0] === 1, json(made));
    }

    /* ---------- the connection test speaks of Ollama only where it is one ---------- */
    const kept = store().llmConfig, net = window.fetch; window.fetch = async (i, n) => (/^http:\/\/127\.0\.0\.1:(11434|1234)\//.test(String(i?.url ?? i)) ? new Response('{}', { status: 401 }) : net(i, n)); await talk(); click(q('.byobu-chat-preset-pill'));
    const result = async () => { click(q('[data-llm-test-btn]')); return (await waitFor(() => /HTTP 401/.test(q('[data-llm-test-result]')?.textContent ?? '') && q('[data-llm-test-result]'), 'test result')).textContent; }; const hint = () => q('[data-llm-ollama-hint]')?.textContent ?? '';
    click(await waitFor(() => q('[data-llm-add-preset="ollama-cloud"]'), 'settings')); await sleep(120); let said401 = await result(); ok('Ollama Cloud: sign in, not a key', said401.includes('サインイン') && !said401.includes('APIキーを確認'), said401);
    click(q('[data-llm-add-preset="lmstudio"]')); await sleep(120); setValue(q('[data-llm-field="model"]'), 'custom-cloud'); await sleep(120); ok('another server is not taken for it', hint() === '', hint()); said401 = await result(); ok('and asks for its key', said401.includes('APIキーを確認'), said401);
    click(q('.llm-settings-window [aria-label="閉じる"]')); store().updateLlmConfig(kept); window.fetch = net;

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
