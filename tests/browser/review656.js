// Findings of the independent 6.5.5 reviews through the real screens.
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
    const three = async () => { await newChat(['一', 'アリス「甲」']); await other((s) => { const m = s.messages[1]; m.swipes = ['アリス「甲」', 'アリス「乙」', 'アリス「丙」']; m.stageSnapshots = [null, null, null]; m.activeSwipe = 2; m.data = 'アリス「丙」'; }); await store().selectSession(store().activeSession.id); await sleep(80); };
    const back = () => bubbles()[1].querySelector('[aria-label="前の応答"]');
    const errorSays = (s) => !!store().error?.includes(s);
    const realCart = db.cartridges.put.bind(db.cartridges);
    /** Keeps the next write of a work waiting. */
    const slowCart = () => {
      let open, started = false; const gate = new Promise((r) => { open = r; });
      db.cartridges.put = (...a) => { delete db.cartridges.put; started = true; return db.constructor.waitFor(gate).then(() => realCart(...a)); };
      return { started: () => waitFor(() => started, 'work write'), release: () => open() };
    };
    const lore = (rec) => { rec.card.data.extensions.byobuLore = [{ id: 'l1', name: '合言葉', keys: [], content: SECRET, enabled: true, constant: true }]; };
    const SECRET = '秘密の合言葉';

    /* ---------- what is done belongs to what was on screen ---------- */
    await voiced(VOICES, lore); await three(); let list = slowList(); click(back()); await list.reached(); click(await tool(1, '[data-chat-edit]')); let area = await field('[data-chat-editor] textarea'); const opened = area.value;
    setValue(area, 'アリス「丙の直し」'); await sleep(40); click(q('[data-chat-edit-save]')); await sleep(60); list.release(); await settle();
    ok('a text opened on one variant is not saved over another', opened === 'アリス「丙」' && (await inDb()).messages[1].swipes.join() === 'アリス「甲」,アリス「乙」,アリス「丙」' && q('[data-chat-editor] textarea')?.value === 'アリス「丙の直し」' && errorSays('編集を始めたあと'), json([opened, (await inDb()).messages[1], store().error])); store().clearNotice();
    q('[data-chat-edit-cancel]')?.click(); await sleep(60); click(await tool(1, '[data-chat-edit]')); area = await field('[data-chat-editor] textarea'); setValue(area, 'アリス「乙の直し」'); await sleep(40); click(q('[data-chat-edit-save]')); await settle();
    ok('opened again, it is', (await inDb()).messages[1].swipes.join() === 'アリス「甲」,アリス「乙の直し」,アリス「丙」' && !q('[data-chat-editor]') && await same());
    await three(); await other((s) => { s.messages[1].cuts = [false, false, true]; }); await store().selectSession(store().activeSession.id); await sleep(80); list = slowList(); click(back()); await list.reached(); asked.length = 0; reply = '続き'; const goingOn = store().regenerateChatMessage(1, 'continue'); await sleep(60); list.release(); await goingOn; await settle();
    ok('a continuation is not asked for of a variant that was not on screen', !asked.length && msgs()[1].swipes.length === 3 && errorSays('切り替わりました'), json([asked.length, msgs()[1], store().error])); store().clearNotice();

    for (const [where, home] of [['another chat', false], ['another chat and back', true]]) {
      await four(); const a = store().activeSession.id; await four(); const b = store().activeSession.id; const was = json([(await db.sessions.get(a)).messages, (await db.sessions.get(b)).messages]);
      await store().selectSession(a); await sleep(80); click(await tool(0, '[data-chat-edit]')); setValue(await field('[data-chat-editor] textarea'), 'Aの直し'); await sleep(40); click(q('[data-chat-resend]')); await sleep(60);
      const disk = slowCart(); const saving = store().saveWorkLorebook({ patchItem: { id: 'l1', patch: { name: '名前' + where } } }); await disk.started(); asked.length = 0; click(q('[data-chat-resend-yes]')); await sleep(60); const going = store().selectSession(b); await sleep(60); if (home) { void going; void store().selectSession(a); await sleep(60); } disk.release(); await saving; await settle();
      ok(`sending again, then ${where}: both chats stay whole`, json([(await db.sessions.get(a)).messages, (await db.sessions.get(b)).messages]) === was && !asked.length, json([(await db.sessions.get(a)).messages.map((m) => m.data), (await db.sessions.get(b)).messages.map((m) => m.data), asked.length]));
    }
    store().clearNotice();

    /* ---------- a script engine at work: what was done first counts first ---------- */
    let late = 0, entered = 0; const { byobuEngineClient } = await import('/src/core/byobuEngineClient.ts'); const { setEngineExecConsent, hashLuaSource } = await import('/src/core/byobuEngineProtocol.ts');
    const nativeHook = byobuEngineClient.callHook.bind(byobuEngineClient), fufHook = byobuEngineClient.callFufHook.bind(byobuEngineClient);
    byobuEngineClient.callHook = async (h, ...a) => { const r = await nativeHook(h, ...a); if (h === 'on_reply') { entered += 1; if (late) await sleep(late); } return r; };
    byobuEngineClient.callFufHook = async (h, ...a) => { const r = await fufHook(h, ...a); if (h === 'onOutput' && late) await sleep(late); return r; };
    const engine = async (lua) => { await voiced(VOICES, (rec) => { rec.card.data.extensions.byobuEngine = { api: 1, lua }; }); setEngineExecConsent('bd', true, undefined, hashLuaSource(store().activeCartridge.card.data.extensions.byobuEngine.lua)); };
    const NATIVE = 'function on_reply(ctx)\n return { text = (string.gsub(ctx.text or "", "☆", "")), state = { vars = { seen = "yes" } } }\nend';
    const FUF = 'function onOutput(tid)\n local n = getChatLength(tid)\n local m = getChatData(tid, n - 1) or ""\n setChat(tid, n - 1, (string.gsub(m, "☆", "")))\nend';
    for (const [kind, lua] of [['its own', NATIVE], ['the compatible', FUF]]) {
      await engine(lua); const busy = async (more = () => {}) => { late = 0; await newChat(['秘密の話', 'アリス「1」']); await sleep(300); await more(); late = 700; reply = 'アリス「2☆」'; await store().sendChatMessage('二', null); asked.length = 0; reply = 'アリス「3」'; };
      await busy(); void store().deleteChatMessage(0); await store().sendChatMessage('三', null); await settle(); await sleep(900);
      ok(`${kind} engine: a message deleted just before sending is not sent`, asked.length === 1 && !askedText().includes('秘密の話') && texts() === 'アリス「1」|二|アリス「2」|三|アリス「3」' && !store().error && await same(), json([askedText().slice(-80), texts(), store().error]));
      await busy(); void store().setChatScript(false); await store().sendChatMessage('三', null); await settle(); await sleep(900);
      ok(`${kind} engine: a script just taken out is not sent`, asked.length === 1 && !askedText().includes('行目の台詞') && !store().activeSession.scriptContext, json([askedText().slice(0, 120), !!store().activeSession.scriptContext, store().error]));
      await busy(async () => { await other((s) => { const m = s.messages[1]; m.swipes = ['アリス「別」', 'アリス「1」']; m.stageSnapshots = [null, null]; m.activeSwipe = 1; }); await store().selectSession(store().activeSession.id); await sleep(80); }); void store().swipeChatMessage(1, -1); await store().sendChatMessage('三', null); await settle(); await sleep(900);
      ok(`${kind} engine: the variant just chosen is the one that is sent`, asked.length === 1 && askedText().includes('アリス「別」') && !askedText().includes('アリス「1」') && msgs()[1].data === 'アリス「別」' && await same(), json([askedText().slice(-80), texts()]));

      late = 0; await newChat(['話して', 'アリス「一']); await sleep(300); late = 700; finish = 'length'; reply = 'の二☆'; await store().regenerateChatMessage(1, 'continue'); asked.length = 0; reply = 'の三'; const waiting = store().regenerateChatMessage(1, 'continue'); await sleep(60); store().setChatMode(false); await waiting; await sleep(1000); finish = 'stop';
      const closed = asked.length; store().setChatMode(true); await waitFor(box, 'composer'); ok(`${kind} engine: nothing is asked for once the chat is closed`, !closed && (await inDb()).messages[1].swipes.length === 2, json([closed, (await inDb()).messages[1].swipes]));

      late = 0; await newChat(['他', 'アリス「他」']); const b = store().activeSession.id; await sleep(300); await newChat(['一', 'アリス「1」']); const a = store().activeSession.id; await sleep(300); late = 700; entered = 0; reply = 'アリス「2☆」'; await store().sendChatMessage('二', null); await waitFor(() => entered, 'script'); await store().selectSession(b); await store().selectSession(a); const t0 = performance.now(); const cut = await store().deleteChatMessage(0); const took = performance.now() - t0; await settle(); await sleep(300);
      ok(`${kind} engine: back from another chat, a change still waits for its turn`, cut && took > 250 && !store().error && texts() === 'アリス「1」|二|アリス「2」' && await same(), json([cut, Math.round(took), texts(), store().error, store().notice]));
      const elsewhere = performance.now(); late = 0; await store().selectSession(b); reply = 'アリス「次」'; await store().sendChatMessage('次', null); ok(`${kind} engine: and another chat does not`, performance.now() - elsewhere < 600);
    }
    late = 0; byobuEngineClient.callHook = nativeHook; byobuEngineClient.callFufHook = fufHook; setEngineExecConsent('bd', false);

    /* ---------- settings that could not be saved ---------- */
    const win = () => q('.llm-settings-window'), tab = (n) => q(`[data-llm-tab="${n}"]`), onOff = () => q('[data-lore-entry] .llm-slot-head input[type=checkbox]');
    const loreInDb = async () => (await db.cartridges.get('bd')).card.data.extensions.byobuLore[0].enabled;
    await voiced(VOICES, lore); await newChat(['一', 'アリス「1」']); store().openLlmSettings(); await waitFor(win, 'settings'); click(tab('lorebook')); await field('[data-lore-entry]');
    db.cartridges.put = () => { throw Error('disk full'); }; onOff().click(); await sleep(550); asked.length = 0; setValue(box(), '二'); await sleep(30); click(q('.byobu-chat-send-btn')); await settle();
    ok('a change that failed to be saved some time ago holds the message back', !asked.length && box().value === '二' && errorSays('保存できなかった') && !onOff().checked && await loreInDb() && !!q('[data-prompt-unsaved]'), json([asked.length, box().value, store().error])); store().clearNotice();
    click(q('.byobu-chat-send-btn')); await settle(); ok('and so it does the next time', !asked.length && box().value === '二'); store().clearNotice();
    store().closeLlmSettings(); await sleep(100); store().openLlmSettings(); await waitFor(win, 'settings'); click(tab('lorebook')); await field('[data-lore-entry]'); ok('opened again, the settings still show the change', !onOff().checked && !!q('[data-prompt-unsaved]')); await shoot('unsaved');
    delete db.cartridges.put; click(q('.byobu-chat-send-btn')); await settle(); ok('once it can be saved, it is, and then the message goes', asked.length === 1 && !askedText().includes(SECRET) && (await loreInDb()) === false && !q('[data-prompt-unsaved]') && !q('.llm-settings-error'), json([asked.length, await loreInDb()]));
    const memo = { id: 'memo', summary: '確定前', keywords: [], importance: 3, pinned: true, fromIndex: 4, toIndex: 4, createdAt: 1 };
    const memoBox = () => q('[data-memory-chunk] textarea'); await four(); await store().updateSessionMemory({ createChunk: memo }); click(tab('memory')); await field('[data-memory-chunk] textarea'); setValue(memoBox(), '消さないでください'); await sleep(20);
    const noMemo = (left) => { db.sessions.put = (rec, ...a) => { if (/^消さない/.test(rec.memory?.chunks?.[0]?.summary) && left-- > 0) throw Error('disk full'); return realPut(rec, ...a); }; };
    noMemo(99); const refusedCut = await store().deleteChatMessage(1); await sleep(400); ok('a memo that cannot be saved stays, and so does the chat', !refusedCut && msgs().length === 4 && memoBox().value === '消さないでください' && errorSays('記憶メモを保存できなかった'), json([refusedCut, memoBox().value, store().error])); store().clearNotice();
    noMemo(1); setValue(memoBox(), '消さないで'); await sleep(20); const cutThen = await store().deleteChatMessage(1); await settle(); await sleep(300); delete db.sessions.put; ok('saved at the second attempt, both are done', cutThen && msgs().length === 3 && (await inDb()).memory.chunks[0].summary === '消さないで' && memoBox().value === '消さないで', json([(await inDb()).memory, memoBox().value])); store().closeLlmSettings(); await sleep(80);
    const long = 'あ'.repeat(90000); await voiced(VOICES, (rec) => { rec.card.data.extensions.byobuRegex = [{ id: 'r1', name: '置換', enabled: true, pattern: 'x', replacement: 'y', flags: 'g', scopes: ['input'], order: 10 }]; }); await newChat(); asked.length = 0; const offNow = store().saveWorkRegex({ patchItem: { id: 'r1', patch: { enabled: false } } }); const went = await store().sendChatMessage(long, null); await offNow; await settle();
    ok('a rule switched off a moment before does not refuse the message', went && asked.length === 1, json([went, store().error])); store().clearNotice();

    /* ---------- only the script that is shown is sent ---------- */
    const shadow = () => q('.byobu-chat-shadow'), rows = () => qa('.byobu-chat-shadow > p').map((p) => p.textContent);
    const lines = (n, more = '') => (rec) => { const b = rec.card.data.extensions.byobu; b.lines = Array.from({ length: n }, (_, i) => ({ lineId: `s${i}`, speaker: 'narrator', text: `台本${i + 1}行目${more}` })); };
    await voiced(VOICES, lines(3)); await newChat(['一', 'アリス「1」']); await store().setChatScript(false); await sleep(80); await other((s) => { delete s.scriptContextOff; s.scriptContext = { text: '別タブで足した本文', lines: 1, at: 5 }; });
    asked.length = 0; setValue(box(), '台本なしで送信'); await sleep(30); click(q('.byobu-chat-send-btn')); await settle();
    ok('a script added in another tab is not sent unseen', !asked.length && (await inDb()).messages.length === 2 && box().value === '台本なしで送信' && errorSays('ほかの画面で変わった') && rows().join() === '別タブで足した本文', json([asked.length, box().value, store().error, rows()])); store().clearNotice();
    click(q('.byobu-chat-send-btn')); await settle(); ok('once it is shown, it is', asked.length === 1 && askedText().includes('別タブで足した本文') && (await inDb()).messages.length === 4);
    await other((s) => { s.scriptContext = { text: 'また別の本文', lines: 1, at: 6 }; }); asked.length = 0; await store().regenerateChatMessage(3, 'variant'); ok('the same goes for another reply', !asked.length && errorSays('ほかの画面で変わった') && rows().join() === 'また別の本文'); store().clearNotice();
    await other((s) => { delete s.scriptContext; s.scriptContextOff = true; }); asked.length = 0; await say('外した', 'アリス「はい」'); ok('one that was taken out there is not sent, and nothing is asked', asked.length === 1 && !askedText().includes('本文') && !shadow(), json([askedText(), store().error]));
    await talk(); await sleep(80); const rec = await db.cartridges.get('bd'); rec.card.data.extensions.byobu.lines[0].text = 'よそで直した本文'; await db.cartridges.put(rec); asked.length = 0; setValue(box(), '始めます'); await sleep(30); click(q('.byobu-chat-send-btn')); await settle();
    ok('nor one rewritten there before the first message', !asked.length && !(await inDb()).messages.length && box().value === '始めます' && errorSays('作品を開き直し'), json([asked.length, box().value, store().error])); store().clearNotice(); store().setComposerText('');
    await store().closeCartridge(); await store().selectCartridge('bd'); await sleep(150); await newChat(); asked.length = 0; await say('始めます', 'アリス「はい」'); ok('opened again, it is sent', askedText().includes('よそで直した本文'), askedText());

    /* ---------- an emptied chat, and where the AI began to read ---------- */
    await store().deleteChatMessage(0, true); await sleep(100); store().updateLlmConfig({ ...store().llmConfig, scriptContext: false }); await sleep(80); const none = !shadow(); asked.length = 0; await say('最初から', 'アリス「はい」'); ok('an emptied chat begins without the script it had, if none is wanted', none && !askedText().includes('行目') && !(await inDb()).scriptContext, json([none, askedText()])); store().updateLlmConfig({ ...store().llmConfig, scriptContext: true });
    const goodPreset = store().llmConfig.presets[0]; const preset = (more) => store().updateLlmConfig({ ...store().llmConfig, presets: [{ ...goodPreset, ...more }] }); const unfold = async () => { for (let i = 0; i < 2; i += 1) { const b = q('[data-shadow-more]'); if (b) { click(b); await sleep(60); } } }; const mark = () => q('[data-script-sent-from]')?.nextElementSibling?.textContent.match(/台本(\d+)行目/)?.[1];
    await voiced(VOICES, lines(60, 'あ'.repeat(120))); preset({ maxContextTokens: 4096 }); await newChat(['一', 'アリス「1」']); await sleep(80); await unfold(); const firstMark = mark(); await say('長'.repeat(1500), 'アリス「2」'); await sleep(100); await unfold(); const secondMark = mark();
    ok('the mark follows the last reply', +firstMark > 1 && +secondMark > +firstMark, json([firstMark, secondMark])); await store().swipeChatMessage(3, 1); await store().deleteChatMessage(3); await sleep(120); await unfold(); ok('and goes back with it', mark() === firstMark, json([mark(), firstMark]));
    await say('長'.repeat(1500), 'アリス「3」'); await store().branchChat(1); await sleep(200); await unfold(); ok('a branch has the mark of its own last reply', msgs().length === 2 && mark() === firstMark, json([msgs().length, mark(), firstMark])); preset({});
    await voiced(VOICES, (r) => { const b = r.card.data.extensions.byobu; b.lines = [{ lineId: 's', speaker: 'narrator', text: '冒頭' + '長'.repeat(4000) + '末尾' }]; }); preset({ maxContextTokens: 1024 }); await newChat(['一', 'アリス「1」']); await sleep(100); ok('a line of which only the end was sent is marked', !!q('[data-script-sent-part]') && !askedText().includes('冒頭') && askedText().includes('末尾')); await shoot('part'); preset({});

    /* ---------- pictures under a second name, and pictures that are gone ---------- */
    const bytes = async (b) => new Uint8Array(await b.arrayBuffer()); void bytes; const { parseAndStoreCharx } = await import('/src/core/charxParser.ts');
    const pack = async (answer = true) => {
      const { packAudio } = await import('/src/core/packAudio.ts'); let error = null; const files = [], said = []; let zipped = null; const realClick = HTMLAnchorElement.prototype.click, realConfirm = window.confirm, mk = URL.createObjectURL;
      HTMLAnchorElement.prototype.click = function () { if (this.download) files.push(this.download); else realClick.call(this); }; window.confirm = (m) => { said.push(m); return answer; }; URL.createObjectURL = (b) => { if (b.size > 3000 && !/^(image|audio)/.test(b.type)) zipped = b; return mk.call(URL, b); };
      try {
        const going = packAudio(store().activeCartridge, () => {}).catch((e) => { error = e; });
        const goOn = await Promise.race([waitFor(() => qa('dialog button,[role=dialog] button').find((b) => /書き出す/.test(b.textContent) && !b.disabled), 'pack dialog'), going]); if (goOn) click(goOn); await going;
      } finally { HTMLAnchorElement.prototype.click = realClick; window.confirm = realConfirm; URL.createObjectURL = mk; }
      const out = zipped && files.length ? await parseAndStoreCharx(new File([zipped], 'out.charx')) : null; return { files: files.length, error: error?.message ?? '', said, names: out ? (await db.assets.where('cartridgeId').equals(out.id).toArray()).map((a) => a.name) : [] };
    };
    const work = async (change) => { await voiced(VOICES, (rec) => { const e = rec.card.data.extensions; e.byobuWorld.boards = []; e.byobuWorld.scenes = []; e.byobu.lines.forEach((l) => { delete l.backdrop; l.audioParts = ['voice.wav']; });
      rec.card.data.assets = [...Object.keys(COLORS), ...Object.keys(HANDS), 'alice', 'bob', 'voice.wav'].map((name) => ({ name, uri: `embeded://assets/${name}`, type: 'x', ext: /wav/.test(name) ? 'wav' : 'png' })).concat({ name: 'inn-alias', uri: 'embedded://assets/inn', type: 'x', ext: 'png' }, { name: 'voice-alias', uri: './assets/voice.wav', type: 'audio', ext: 'wav' }); change(e.byobu); }); await (await import('/src/core/assetResolver.ts')).assetResolver.refresh('bd'); };
    let made; await work((b) => { b.background = 'inn-alias'; }); made = await pack(); ok('a second name written differently is exported, too', made.files === 1 && made.names.includes('inn-alias') && !made.said.length, json(made));
    await work((b) => { b.lines[0].backdrop = { start: show('inn-alias') }; b.lines[1].audioParts = ['voice-alias']; }); made = await pack(); ok('and one used in the direction of a line, or for a voice', made.files === 1 && made.names.includes('inn-alias') && made.names.includes('voice-alias'), json(made));
    const { deleteUnusedAsset } = await import('/src/core/assetTrash.ts'); await work((b) => { b.background = 'inn-alias'; }); await deleteUnusedAsset('bd', 'inn'); const kept = await deleteUnusedAsset('bd', 'inn-alias').then(() => '', (e) => e.message); ok('the picture that is shown is in use', kept.includes('背景'), kept);
    await work((b) => { b.background = 'nowhere'; b.cast.a.expressions.normal = 'nobody'; }); made = await pack(false); ok('pictures that are missing are named before exporting', !made.files && made.said.length === 1 && made.said[0].includes('背景：nowhere') && made.said[0].includes('アリス：nobody') && made.error.includes('取り消しました'), json(made)); made = await pack(true); ok('and the author may go on without them', made.files === 1, json(made));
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
