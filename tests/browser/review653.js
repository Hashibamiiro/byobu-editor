// Findings of the independent 6.5.2 reviews, and changing a chat afterwards, through the real screens.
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

    /* ---------- a scene that moves on by itself ---------- */
    const stage = (index, extra) => ({ index, label: `段階${index}`, image: 'alice', text: `段階${index}の文`, autoNext: index < 3, autoNextDelayMs: 900, ...extra });
    const auto = async (first) => {
      await voiced(VOICES, (rec) => { rec.sceneManifest = { version: 1, scenes: [{ id: 'sc', charId: 'a', label: '場面', stages: [stage(1, first), stage(2, { audio: 'v-win' }), stage(3, { audio: 'v-lose' })] }] }; });
      assetResolver.invalidate(); await assetResolver.refresh('bd'); const s = store().activeCartridge.sceneManifest.scenes[0].stages[0]; forget();
      store().confirmScene({ slot: 1, charId: 'a', position: '場面', progress: s.label, asset: s.image, text: s.text, audio: s.audio, ttsText: s.ttsText, autoNext: true, autoNextDelayMs: 900, sceneId: 'sc', stageIndex: 1 });
    };
    const at = () => store().sceneConfirmed?.stageIndex;
    // Once to warm up: a cold start may take longer than a stage waits for its sound.
    await auto({ audio: 'v-win' }); await sleep(600); store().clearScene(); await hush();
    await auto({ audio: 'v-win' }); await waitFor(() => at() === 3, 'last stage', 6000); ok('an automatic scene still goes on to its end, each stage with its sound', names().startsWith('actorWin actorWin'), names()); await hush();
    let sound = slowSound0('v-win'); await auto({ audio: 'v-win' }); await sleep(120); const preparing = store().notice; await listen(); await sleep(1300);
    ok('listening to something else while its sound is loading keeps it where it is', preparing === '音声を準備しています…' && !native.paused && at() === 1 && store().notice === null, json([preparing, native.paused, at(), store().notice])); sound(); await sleep(400);
    ok('and its late sound does not start over it', !native.paused && !live.size && at() === 1, json([native.paused, live.size, at()])); native.pause();
    let ttsGo; const heldFetch = window.fetch; const ttsGate = new Promise((r) => { ttsGo = r; }); window.fetch = async (i, n) => { if (String(i?.url ?? i).includes('/audio/speech')) await ttsGate; return heldFetch(i, n); };
    await auto({ ttsText: '生成する声' }); await sleep(120); await listen(); await sleep(1300); ok('the same while a voice is being generated', !native.paused && at() === 1, json([native.paused, at()])); ttsGo(); window.fetch = heldFetch; native.pause(); store().clearScene(); await sleep(200);

    /* ---------- the exit of an event picture ---------- */
    const withArt = () => voiced(VOICES, (rec) => { const l = rec.card.data.extensions.byobu.lines; l[0].art = { asset: 'rain', endLine: 1, ms: 100, exitMs: 1200 }; l[1].audioParts = ['v-open']; });
    const leaving = () => waitFor(() => store().castTurn?.leaving, 'exit', 6000);
    await withArt(); click(await waitFor(() => q('[data-cast-play]'), 'play')); await leaving(); await waitFor(() => store().castTurn?.index === 1 && store().castTurn.playing, 'line after the picture', 5000); ok('after the exit the next line is read', true); store().clearScene(); await sleep(150);
    await seek(0); click(q('[data-cast-play]')); await leaving(); await listen(); await sleep(1700); ok('listening to something else during the exit ends the play', !native.paused && !store().castTurn && !live.size, json([native.paused, !!store().castTurn, live.size])); native.pause();
    await seek(0); click(q('[data-cast-play]')); await leaving(); click(q('[data-cast-play]')); await sleep(1700); ok('paused during the exit, it waits', store().castTurn?.index === 0 && store().castTurn.paused); click(q('[data-cast-play]')); await waitFor(() => store().castTurn?.index === 1, 'resumed', 4000); ok('and goes on', true); store().clearScene(); await sleep(150);

    /* ---------- the sound editor ---------- */
    const { setSoundLine } = await import('/src/store/soundNav.ts');
    const track = (id, asset, extra) => ({ id, kind: 'bgm', asset, start: 1, end: 6, volume: 60, loop: false, enabled: true, fadeInMs: 0, fadeOutMs: 0, ...extra });
    await voiced(VOICES, (rec) => { rec.card.data.extensions.byobu.sounds = [track('one', 'v-open'), track('loop', 'v-lose', { loop: true })]; }); seconds = 0.6; reply = 'アリス「返事です」'; await talk(); await store().sendChatMessage('話して', null); await settledSend(); const { playChatLines, chatVoiceKey } = await import('/src/store/chatVoice.ts');
    const readChat = () => { const m = store().activeSession.messages[1]; playChatLines(chatVoiceKey(m, 1), [{ line: 0, voice: 'a', text: '返事です' }]); return waitFor(() => heardTts().some((h) => live.has(h)), 'reading'); };
    setSoundLine(0); const editor = await waitFor(() => q('dialog.sound-editor'), 'sound editor'); await waitFor(() => !q('dialog.sound-editor fieldset').disabled, 'rows');
    const sample = (asset) => [...editor.querySelectorAll('fieldset button')].find((b) => /素材試聴|停止/.test(b.textContent) && b.closest('fieldset').querySelector('select').value === asset);
    const element = () => editor.querySelector('audio');
    for (const asset of ['v-open', 'v-lose']) {
      await listen(); click(sample(asset)); await waitFor(() => sample(asset).textContent === '停止' && native.paused, 'sample'); await sleep(150); ok(`a sample (${asset}) ends what was playing`, native.paused);
      forget(); await readChat(); await sleep(80); ok(`and a reply read aloud ends the sample (${asset})`, sample(asset).textContent === '素材試聴' && (element()?.paused ?? true), json([sample(asset).textContent])); await waitFor(() => !heardTts().some((h) => live.has(h)), 'read'); live.clear();
      click(sample(asset)); await sleep(150); click(sample(asset)); await sleep(80); ok(`pressed again it stops (${asset})`, sample(asset).textContent === '素材試聴'); live.clear();
    }
    const timeline = () => q('.sound-timeline'); timeline().open = true; await sleep(80); const mixButton = (text) => [...timeline().querySelectorAll('button')].find((b) => b.textContent.includes(text));
    await listen(); click(mixButton('この行を試聴')); await waitFor(() => mixButton('試聴停止'), 'mix'); await sleep(100); ok('the mix ends what was playing', native.paused); await listen(); await waitFor(() => !mixButton('試聴停止'), 'mix over', 3000); ok('and is ended by it', !native.paused); native.pause();
    click(mixButton('ここから最後まで試聴')); await waitFor(() => mixButton('試聴停止'), 'mix 2'); await sleep(1200); ok('the mix itself goes on from line to line', !!mixButton('試聴停止')); click(mixButton('試聴停止')); await sleep(80); click(editor.querySelector('[aria-label="閉じる"]')); await waitFor(() => !q('dialog.sound-editor'), 'closed');

    await sleep(300); live.clear();

    /* ---------- a copy for viewing ---------- */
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
    let made;
    await plain(); await newSound(); made = await pack(); ok('a material added in another tab before the export does not stop it', made[0] === 1, json(made));
    await plain(); await db.assets.delete(['bd', 'alice']); made = await pack(); ok('a material that is really missing does', made[0] === 0 && made[1].includes('不足'), json(made));
    await plain(); made = await pack({ meanwhile: change((e) => { e.byobu.cast.a.guestProfile = '非公開'; e.byobu.cast.a.imagePrompt = 'x'; }) }); ok('private notes on a person do not stop it', made[0] === 1, json(made));
    await plain(); made = await pack({ meanwhile: change((e) => { e.byobu.cast.a.name = '別名'; }) }); ok('the name of a person does', made[0] === 0 && made[1].includes('人物または名簿'), json(made));
    await plain(); made = await pack({ late: change((e) => { e.byobu.lines[1].text = '直した'; }) }); ok('a line saved while the files are being compared stops it', made[2] && made[0] === 0 && made[1].includes('台本や作品の設定が変更された'), json(made));
    await plain(); made = await pack({ late: newSound }); ok('an unused material saved then does not', made[2] && made[0] === 1, json(made));

    /* ---------- the chat: cut, continued ---------- */
    const bubbles = () => qa('.byobu-chat-bubble'); const msgs = () => store().activeSession.messages; const texts = () => msgs().map((m) => m.data).join('|');
    const inDb = async () => (await db.sessions.get(store().activeSession.id)); const same = async () => json((await inDb()).messages) === json(msgs());
    const tool = async (n, sel) => { const b = bubbles()[n]; if (!b.querySelector('.byobu-chat-tools')) click(b.querySelector('[data-chat-tools]')); await sleep(40); return bubbles()[n].querySelector(sel); };
    const say = async (text, answer, how = 'stop') => { reply = answer; finish = how; await store().sendChatMessage(text, null); finish = 'stop'; await settledSend(); };
    const guide = (on) => store().updateLlmConfig({ ...store().llmConfig, stageTagGuide: on });
    await voiced(); await talk(); await say('こんにちは', 'アリス「今日は', 'length');
    ok('a reply cut at the limit says so', !!q('[data-chat-cut]') && !!q('[data-chat-continue]'));
    await shoot('cut'); reply = 'いい天気ね」\n[[byobu:loc=woods]]彼女は森へ歩いた。'; asked.length = 0; click(q('[data-chat-continue]')); await settledSend();
    ok('continued, it is one reply in a second variant', msgs().length === 2 && msgs()[1].data === 'アリス「今日はいい天気ね」\n[[byobu:loc=woods]]彼女は森へ歩いた。' && msgs()[1].swipes.length === 2 && !q('[data-chat-cut]') && await same(), json(msgs()[1]));
    ok('the AI saw the beginning and was asked to go on', asked.length === 1 && asked[0].at(-2).content === 'アリス「今日は' && asked[0].at(-1).content.includes('続きだけ'), json(asked[0]?.slice(-2))); ok('the place it names is reached', store().worldLocationId === 'woods');
    click(qa('.byobu-chat-swipe-group button')[0]); await settledSend(); ok('the first variant is as it was, and still cut', msgs()[1].data === 'アリス「今日は' && !!q('[data-chat-cut]')); click(qa('.byobu-chat-swipe-group button')[1]); await settledSend();
    failing = true; const beforeFail = json(msgs()); click(q('[data-chat-continue]')); await settledSend(); ok('a continuation that fails changes nothing', json(msgs()) === beforeFail && !!store().error); failing = false; store().clearNotice();

    /* ---------- only what is new is read ---------- */
    await talk(); store().updateLlmConfig({ ...store().llmConfig, autoSpeak: true }); spoken = []; await say('話して', 'アリス「一つめ」\nアリス「二つ'); await waitFor(() => spoken.length >= 2, 'read'); await hush(); spoken = []; reply = 'め」\nアリス「三つめ」'; click(q('[data-chat-continue]')); await settledSend(); await waitFor(() => spoken.length >= 2, 'read on'); await hush(); ok('of a continued reply only what is new is read', spoken.join() === '二つめ,三つめ', spoken.join()); store().updateLlmConfig({ ...store().llmConfig, autoSpeak: false });

    /* ---------- edited ---------- */
    guide(true); await talk(); await say('森へ', 'アリス「行こう」[[byobu:loc=woods]]'); await say('次', 'アリス「着いた」'); await say('最後', 'アリス「おわり」');
    click(await tool(1, '[data-chat-edit]')); let area = await waitFor(() => q('[data-chat-editor] textarea'), 'editor'); ok('the text to edit is the whole one', area.value === 'アリス「行こう」[[byobu:loc=woods]]'); await shoot('edit'); setValue(area, 'アリス「草原にしよう」[[byobu:loc=plain]]'); await sleep(40); click(q('[data-chat-edit-save]')); await waitFor(() => !q('[data-chat-editor]'), 'saved');
    ok('an edited reply moves the stage with it', msgs().length === 6 && store().worldLocationId === 'plain' && bubbles()[1].textContent.includes('草原にしよう') && await same(), json([store().worldLocationId, texts()]));
    click(await tool(1, '[data-chat-edit]')); area = await waitFor(() => q('[data-chat-editor] textarea'), 'editor 2'); setValue(area, '  '); await sleep(40); ok('an empty text cannot be saved', q('[data-chat-edit-save]').disabled); click(q('[data-chat-edit-cancel]')); await sleep(60); ok('cancelled, nothing changes', msgs()[1].data.includes('草原') && !q('[data-chat-editor]'));
    asked.length = 0; await say('いまは', 'アリス「はい」'); ok('the AI is sent the edited text', json(asked[0]).includes('草原にしよう') && !json(asked[0]).includes('行こう'));
    click(await tool(2, '[data-chat-edit]')); area = await waitFor(() => q('[data-chat-editor] textarea'), 'editor 3'); setValue(area, '次は川へ'); await sleep(40); click(q('[data-chat-resend]')); await sleep(60); ok('resending asks first when something would be lost', msgs().length === 8 && q('[data-chat-editor]').textContent.includes('5件')); await shoot('resend'); reply = 'アリス「川ね」'; asked.length = 0; click(q('[data-chat-resend-yes]')); await waitFor(() => msgs().length === 4, 'resent'); await settledSend();
    ok('resent, the chat goes on from there', texts().endsWith('次は川へ|アリス「川ね」') && asked.length === 1 && !json(asked[0]).includes('最後') && !q('[data-chat-editor]') && await same(), texts());

    /* ---------- deleted ---------- */
    store().selectWorldAxisOption('none', 'x', 'immediate'); await sleep(80); await say('四', 'アリス「五」'); click(await tool(2, '[data-chat-delete]')); await sleep(40); ok('deleting offers one, or all from there', !!q('[data-chat-delete-one]') && q('[data-chat-delete-rest]').textContent.includes('4')); await shoot('delete'); click(q('[data-chat-delete-one]')); await waitFor(() => msgs().length === 5, 'one less'); ok('one message is gone, the others stay', !texts().includes('次は川へ') && texts().includes('川ね') && await same(), texts());
    click(await tool(2, '[data-chat-delete]')); await sleep(40); click(q('[data-chat-delete-rest]')); await waitFor(() => msgs().length === 2, 'rest gone'); ok('all from there on are gone', texts() === '森へ|アリス「草原にしよう」[[byobu:loc=plain]]' && store().worldLocationId === 'plain' && await same(), texts());
    click(await tool(1, '[data-chat-delete]')); await sleep(40); ok('the last one has nothing after it', !q('[data-chat-delete-rest]')); click(q('[data-chat-delete-one]')); await waitFor(() => msgs().length === 1, 'reply gone'); ok('without its reply the stage goes back', store().worldLocationId === null);
    reply = 'アリス「もう一度」'; asked.length = 0; click(await waitFor(() => q('[data-chat-answer]'), 'answer button')); await settledSend(); ok('a message without a reply can still get one', texts() === '森へ|アリス「もう一度」' && asked.length === 1 && asked[0].at(-1).content === '森へ' && !q('[data-chat-answer]') && await same(), texts());

    /* ---------- branched ---------- */
    await say('二', 'アリス「2」'); const origin = store().activeSession.id, before = texts(); store().setComposerText(''); await sleep(1100); click(await tool(1, '[data-chat-branch]')); await waitFor(() => store().activeSession.id !== origin, 'branch'); await sleep(150);
    ok('a branch holds the chat up to there', msgs().length === 2 && store().notice?.includes('分岐') && store().chatMode && store().sessions.length > 1, json([msgs().length, store().notice])); await say('別の道', 'アリス「そっち」'); await store().selectSession(origin); await sleep(100); ok('and the old one is untouched', texts() === before, texts());

    /* ---------- another tab, and leaving ---------- */
    const other = await inDb(); await db.sessions.put({ ...other, messages: [...other.messages, { id: 'x', role: 'user', data: '別タブ' }] }); click(await tool(1, '[data-chat-delete]')); await sleep(40); click(q('[data-chat-delete-rest]')); await waitFor(() => store().error, 'refused'); ok('what another tab has written is not thrown away', (await inDb()).messages.length === 5 && store().error.includes('ほかの画面')); store().clearNotice(); await store().selectSession(origin); await sleep(100);
    llmGate = new Promise((r) => { ttsGo = r; }); const running = store().sendChatMessage('待って', null); await waitFor(() => store().chatGenerating && msgs().at(-1).data === '待って', 'busy'); ok('nothing can be changed while a reply is written', qa('[data-chat-tools]').every((b) => b.disabled) && !(await store().deleteChatMessage(0)) && !(await store().branchChat(0))); store().abortChatGeneration(); ttsGo(); llmGate = null; await running; await settledSend(); ok('stopped, the message can be answered later', !!q('[data-chat-answer]'));

    /* ---------- too long for the AI ---------- */
    const cfg = store().llmConfig; store().updateLlmConfig({ ...cfg, stageTagGuide: false, presets: [{ ...cfg.presets[0], maxContextTokens: 1200, maxTokens: 64 }] }); await talk(); const LONG_TEXT = 'とても長い話をしています。'.repeat(14); store().clearNotice(); for (let n = 0; n < 6 && !store().activeSession.sentFrom; n += 1) await say(`${n}${LONG_TEXT}`, `アリス「${n}番」`);
    const mark = q('[data-sent-from]'); ok('the chat shows where the AI stops seeing it, and says so once', !!mark && store().notice?.includes('最初の'), json([!!mark, store().notice])); const first = mark.nextElementSibling.textContent, sent = asked.at(-1); ok('and the mark is right', sent.some((m) => m.role !== 'system' && first.includes(m.content.slice(0, 20))) && !sent.some((m) => m.content.startsWith('0とても')), json([first.slice(0, 30), sent.map((m) => m.content.slice(0, 12))])); await shoot('sent-from'); store().clearNotice(); await say('続けて', 'アリス「うん」'); ok('the notice does not come back every time', !store().notice?.includes('最初の'), store().notice ?? ''); store().updateLlmConfig(cfg);

    /* ---------- cards ---------- */
    await voiced(VOICES, (rec) => { Object.assign(rec.card.data, { description: `${'説'.repeat(9000)}ここまで説明`, mes_example: '<START>\n{{char}}: わらわの口調じゃ', personality: '尊大' }); }); await talk(); asked.length = 0; await say('やあ', 'アリス「うむ」'); const sys = asked[0].filter((m) => m.role === 'system').map((m) => m.content).join('\n'); ok('a long card, its nature and its samples reach the AI', sys.includes('ここまで説明') === (store().notice === null || !store().notice.includes('設定文が長い')) && sys.includes('わらわの口調') && sys.includes('尊大'), json([sys.length, store().notice]));

    /* ---------- phones ---------- */
    await talk(); await say('こんにちは、今日はどこへ行こうか。', 'アリス「森へ行きましょう」\n彼女は微笑んだ。', 'length'); await say('いいね', 'アリス「決まりね」', 'length');
    for (const size of ['320x700', '360x740', '390x844', '844x390', '932x430']) {
      window.__hold = size; await sleep(500); const tall = Number(size.split('x')[1]) > 500; if (store().mobCompact !== tall) store().toggleMobCompact(); await sleep(700);
      const seen = (el) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2)); };
      click(await tool(2, '[data-chat-delete]')); await sleep(900); const pane = q('.byobu-chat-mode-scroll').getBoundingClientRect(); const wide = qa('.byobu-chat-footer button,.byobu-chat-tools button,.byobu-chat-tools span').filter((b) => { const r = b.getBoundingClientRect(); return r.width && (r.right > pane.right + 1 || r.left < pane.left - 1); });
      ok(`the tools can be pressed at ${size}`, seen(q('[data-chat-delete-one]')) && seen(q('[data-chat-delete-rest]')), json([['.byobu-chat-tools', '[data-chat-delete-rest]', '.byobu-chat-mode-scroll', '.byobu-chat-composer'].map((s) => { const b = q(s).getBoundingClientRect(); return [Math.round(b.top), Math.round(b.bottom)]; }), q('.byobu-chat-mode-scroll').scrollTop, getComputedStyle(q('.byobu-chat-mode-scroll')).scrollPaddingBottom, (q('.byobu-chat-tools').scrollIntoView({ block: 'nearest' }), q('.byobu-chat-mode-scroll').scrollTop)]));
      ok(`the tools stay inside at ${size}`, !wide.length && document.documentElement.scrollWidth <= innerWidth, json([wide.map((b) => b.textContent), document.documentElement.scrollWidth, innerWidth])); window.__shot = `tools-${size.replace('x', '_')}`; await waitFor(() => !window.__shot, 'shot'); click(qa('.byobu-chat-tools button').find((b) => b.textContent === 'やめる')); await sleep(40); click(await tool(2, '[data-chat-edit]')); await sleep(80); const e = q('[data-chat-editor]').getBoundingClientRect(); ok(`and the editor at ${size}`, e.left >= pane.left && e.right <= pane.right + 1); ok(`its buttons can be pressed at ${size}`, seen(q('[data-chat-edit-save]')) && seen(q('[data-chat-edit-cancel]'))); window.__shot = `edit-${size.replace('x', '_')}`; await waitFor(() => !window.__shot, 'shot'); if (tall) { store().toggleMobCompact(); await sleep(700); q('[data-chat-edit-save]').scrollIntoView({ block: 'nearest' }); await sleep(60); window.__shot = `whole-${size.replace('x', '_')}`; await waitFor(() => !window.__shot, 'shot'); { const r = (s) => { const b = q(s).getBoundingClientRect(); return [Math.round(b.top), Math.round(b.bottom)]; }; ok(`also beside the whole stage at ${size}`, seen(q('[data-chat-edit-save]')), json([r('[data-chat-edit-save]'), r('.byobu-chat-mode-scroll')])); } }
      click(q('[data-chat-edit-cancel]')); await sleep(40);
    }
    window.__hold = ''; await sleep(300);
    for (const lang of ['en', 'zh-CN', 'zh-TW', 'ko']) { setLanguage(lang, { persist: false }); await sleep(150); click(await tool(2, '[data-chat-delete]')); await sleep(80); const words = [...qa('.byobu-chat-tools *'), ...qa('[data-chat-cut],[data-chat-continue]')].map((e) => e.textContent + (e.title ?? '')).join(); ok(`translated: ${lang}`, !/[ぁ-んァ-ヶ]/.test(words), words); click(bubbles()[2].querySelector('[data-chat-tools]')); await sleep(40); } setLanguage('ja', { persist: false });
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
