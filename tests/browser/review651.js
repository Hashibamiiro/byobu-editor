// Findings of the independent 6.5.0 reviews, and Ollama Cloud, through the real screens.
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

    /* ---------- another voice while the hands are awaited ---------- */
    const LONG = { ...VOICES, ready: { audio: 'v-call' } };
    const reports = (on) => store().updateLlmConfig({ ...store().llmConfig, sceneReports: on });
    const auto = (on) => store().updateLlmConfig({ ...store().llmConfig, autoSpeak: on });
    const heardTts = () => heard.filter((h) => h.name === 'tts');
    await voiced(LONG); await talk(); reply = 'アリス「一回の返事」'; await store().sendChatMessage('話して', null); await sleep(80); reports(false);
    await enter(); await sleep(80); forget(); click(option('rock')); await waitFor(() => heard.length, 'ready'); draw(0.9); draws = 0; click(q('[data-scene-confirm]')); await sleep(80);
    ok('whether to tell is settled when the round is confirmed', q('[data-scene-reports]').disabled);
    click(q('.byobu-chat-line-play')); await waitFor(() => heardTts().length, 'reading'); await shown(); undraw(); await sleep(900);
    ok('a voice chosen while waiting keeps its turn, and the hand still comes', names() === 'call:janken tts' && !heard[1].stopped && draws === 1 && actor() === 'paper', json([names(), draws, actor()]));
    ok('and the choice whether to tell is free again', !q('[data-scene-reports]').disabled); await hush();
    click(option('paper')); await sleep(60); forget(); await round('paper', 0.1); await waitFor(() => heard.at(-1)?.name === 'actorLose', 'next'); ok('the next round has its voices', names().endsWith('call:pon actorLose'), names()); await hush();

    await voiced(LONG); await talk(); reports(true); await enter(); await sleep(80); let answer; llmGate = new Promise((r) => { answer = r; });
    click(option('rock')); await sleep(300); draws = 0; draw(0.9); click(q('[data-scene-confirm]')); await sleep(80); const asked0 = asked.length; reply = 'アリス「本の値段」'; const other = store().sendChatMessage('本はいくら？', null); await sleep(3200);
    ok('something sent while waiting is answered first, the hand stays chosen', draws === 0 && !useWorldScene.getState().open.calling && useWorldScene.getState().open.play.preview.hand === 'rock' && q('[data-scene-confirm]').disabled && q('[data-world-scene]').textContent.includes('待っています') && asked.length === asked0 + 1, json([draws, asked.length - asked0, useWorldScene.getState().open.calling]));
    llmGate = null; answer(); await other; await settledSend(); reply = 'アリス「勝った」'; click(q('[data-scene-confirm]')); await shown(); undraw(); await settledSend();
    ok('then the round is told and answered', users().length === 2 && useWorldScene.getState().open.reports[0].state === 'told' && q('[data-scene-answer]')?.textContent === '「勝った」', json([users().length, useWorldScene.getState().open.reports, q('[data-scene-answer]')?.textContent])); await hush();

    /* ---------- late answers ---------- */
    for (const [what, voices] of [['with voices', VOICES], ['without voices', null]]) {
      await voiced(voices); await talk(); reports(true); auto(true); await enter(); await sleep(60); forget(); llmGate = new Promise((r) => { answer = r; }); reply = 'アリス「前の返事」';
      await round('rock', 0.9); if (voices) await waitFor(() => names().endsWith('call:pon'), 'result'); await hush(); click(option('paper')); await sleep(voices ? 1000 : 150); llmGate = null; answer(); await settledSend(); await sleep(700);
      ok(`an answer that comes after the next hand is chosen is not read (${what})`, !heardTts().length && store().activeSession.messages.at(-1).data.includes('前の返事'), names());
    }
    await voiced(); await talk(); auto(true); await enter(); await sleep(60); forget(); llmGate = new Promise((r) => { answer = r; }); await round('rock', 0.9); await waitFor(() => names().endsWith('call:pon'), 'result'); await hush(); leave(); await sleep(150); llmGate = null; answer(); await waitFor(() => heardTts().length, 'read after leaving', 6000);
    ok('having left the scene, the answer is read after the farewell', names().endsWith('leave tts') && !heard.at(-2).stopped, names()); auto(false); await hush();

    /* ---------- a round on its way, and another visit ---------- */
    const TALLY = 'アリスとじゃんけんをして、0勝1敗0分けだった。';
    await voiced(null); await talk(); await enter(); let slow = slowPut(); await round('rock', 0.9); await slow.started(); leave(); await sleep(80); await enter(); leave(); await sleep(80); const early = box().value; slow.release(true); await waitFor(() => box().value, 'draft'); await sleep(200);
    ok('looking in once more does not lose the score of the first visit', early === '' && box().value === TALLY, box().value);
    await voiced(null); await talk(); useViewerStore.setState({ leftViewMode: 'roster', rosterSelectedId: 'a' }); click(await waitFor(() => q('[data-scene-enter]'), 'roster door')); await waitFor(inScene, 'scene'); slow = slowPut(); await round('rock', 0.9); await slow.started(); leave(); await sleep(80); const back = store().leftViewMode; slow.release(true); await waitFor(() => box()?.value, 'draft 2');
    ok('a late draft is shown, not hidden behind the roster', back === 'roster' && store().leftViewMode !== 'roster' && box().value === TALLY, json([back, store().leftViewMode]));

    /* ---------- auditions have players of their own ---------- */
    const audios = []; const play = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function () { audios.push(this); return play.call(this); }; const sounding = () => audios.filter((a) => !a.paused && !a.ended).length;
    await voiced(VOICES, (rec) => { rec.card.data.extensions.byobu.lines[0].audioParts = ['v-call']; }); store().setChatMode(false); await seek(0); await sleep(150);
    click(await waitFor(() => q('[data-edit-line-audio]'), 'edit')); const original = () => q('.take-editor button[title="元音声を試聴"]'); await waitFor(original, 'take editor'); click(original()); await waitFor(sounding, 'audition');
    forget(); await enter(); await waitFor(() => heard.length, 'greeting'); await sleep(80); ok('entering ends the audition of a line', !sounding() && names() === 'open' && original()?.textContent === '▶', json([sounding(), names(), original()?.textContent]));
    leave(); await waitFor(() => heard.at(-1).name === 'leave', 'farewell'); await sleep(80); click(original()); await waitFor(sounding, 'audition 2'); await sleep(80); ok('and an audition ends the farewell', heard.at(-1).stopped && sounding() === 1 && original().textContent === '■', names()); click(original()); await sleep(80); ok('pressed again it stops', !sounding() && original().textContent === '▶');
    let stops = 0; const count = () => { stops += 1; }; window.addEventListener('byobu-preview-stop', count); await enter(); await sleep(150); window.removeEventListener('byobu-preview-stop', count); const was = heard.at(-1); window.dispatchEvent(new CustomEvent('byobu-preview-state', { detail: { active: true } })); await sleep(60);
    ok('the same goes for auditions of materials', stops >= 1 && was.name === 'open' && was.stopped && !live.size, json([stops, was])); HTMLMediaElement.prototype.play = play;

    /* ---------- trying a voice in the editor ---------- */
    await voiced(); await seek(0); setSceneVoice(false); store().setBoardEditorOpen(true); click(await waitFor(() => q('[data-world-tab="scenes"]'), 'tab')); click((await waitFor(() => q('[data-scene-voices]'), 'voices')).querySelector('summary')); await sleep(80); forget(); click(q('[data-scene-cue="open"] [data-cue-try]')); await waitFor(() => heard.length, 'try');
    ok('trying a voice leaves the mute as it is', names() === 'open' && !useSceneVoice.getState().on && localStorage.getItem('byobu.sceneVoice') === 'off'); store().setBoardEditorOpen(false); await sleep(120); ok('and closing the editor ends it', !live.size); setSceneVoice(true);

    /* ---------- a copy for viewing, while another tab replaces a material ---------- */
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
    const swap = (name, blob, mime) => db.assets.put({ cartridgeId: 'bd', name, mime, blob });
    const altered = async () => { const b = new Uint8Array(await wav(0.9).arrayBuffer()); b[b.length - 1] = 1; return new Blob([b], { type: 'audio/wav' }); };
    await voiced(VOICES, alone); let made = await pack(); ok('unchanged, the copy is made', made[0] === 1, json(made));
    for (const [what, name, blob, mime] of [['longer', 'v-win', wav(1.4), 'audio/wav'], ['of the same length', 'v-win', await altered(), 'audio/wav'], ['a picture', 'alice', await person('#0f0'), 'image/png']]) {
      await voiced(VOICES, alone); made = await pack(() => swap(name, blob, mime)); ok(`a material replaced meanwhile stops it (${what})`, made[0] === 0 && made[1].includes(`素材「${name}」が変更された`), json(made));
    }

    /* ---------- Ollama Cloud ---------- */
    const kept = store().llmConfig; store().updateLlmConfig({ ...kept, presets: [...kept.presets, { ...kept.presets[0], id: 'older', name: 'Ollama Cloud', baseUrl: 'https://ollama.com/v1', model: 'qwen3:32b' }] });
    await talk(); click(q('.byobu-chat-preset-pill')); click(await waitFor(() => q('[data-llm-add-preset="ollama-cloud"]'), 'settings')); await sleep(150);
    const field = (n) => q(`[data-llm-field="${n}"]`).value, hint = () => q('[data-llm-ollama-hint]')?.textContent ?? '';
    ok('the button makes a preset that goes through this PC', field('baseUrl') === 'http://127.0.0.1:11434/v1' && field('model') === 'gemma4:cloud' && hint().includes('サインイン'), json([field('baseUrl'), field('model'), hint()])); q('[data-llm-ollama-hint]').scrollIntoView({ block: 'center' }); await shoot('ollama-cloud');
    setValue(q('[data-llm-preset-select]'), 'older'); await sleep(100); ok('an older preset is kept, and explained', field('baseUrl') === 'https://ollama.com/v1' && hint().includes('直接つながりません'), hint());
    for (const lang of ['en', 'zh-CN', 'zh-TW', 'ko']) { setLanguage(lang, { persist: false }); await sleep(200); ok(`the hint is translated (${lang})`, !/[ぁ-ん]/.test(hint()) && hint().length > 10, hint()); }
    setLanguage('ja', { persist: false }); click(q('.llm-settings-window [aria-label="閉じる"]')); store().updateLlmConfig(kept);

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
