// Scenes written with the author’s own prompts and as long as wanted, and the review of 6.6.6, through the real screens.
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


    const { wear } = await import('/src/store/wardrobe.ts'), { saveSfxGenConfig, clearSfxGenConfig } = await import('/src/core/sfxGenConfig.ts'), { useScriptNav } = await import('/src/store/scriptNav.ts');
    const inner666 = window.fetch; let sfxAsked = [], sfxGate = null;
    window.fetch = async (input, init) => { if (!String(input?.url ?? input).includes('/mock-sfx')) return inner666(input, init); sfxAsked.push(JSON.parse(init.body)); if (sfxGate) await sfxGate; init?.signal?.throwIfAborted?.(); return new Response(wav(0.4), { headers: { 'content-type': 'audio/wav' } }); };
    saveSfxGenConfig({ version: 1, activePresetId: 'm', presets: [{ id: 'm', name: 'Mock', provider: 'local_http', baseUrl: `${location.origin}/mock-sfx` }] });
    const byobu666 = () => store().activeCartridge.card.data.extensions.byobu, dbCard = async () => (await db.cartridges.get('bd')).card.data.extensions.byobu;
    const fresh = async (change = () => {}) => { store().setSceneGenOpen(false); await sleep(40); await voiced(VOICES, (rec) => { const e = rec.card.data.extensions; e.byobuWorld.boards = []; change(e.byobu, e, rec.card); }); await assetResolver.refresh('bd'); };
    const pane = () => q('[data-scene-gen]'), rows666 = () => qa('[data-scene-row]'), rowText = () => rows666().map((r) => r.querySelector('textarea').value), alertSays = () => qa('[data-scene-gen] [role=alert]').map((e) => e.textContent).join('|');
    const openGen = async () => { store().setSceneGenOpen(true); await waitFor(pane, 'scene studio'); await sleep(80); };
    const picture666 = async (name = 'ある 雨の日.png') => new File([await png('#336699', 2400, 1200)], name, { type: 'image/png' });
    const SCENE = '[[AMB: soft rain on a roof | 12]]\n雨が窓を叩いていた。\n[[SE: door creaks | 2]]\n[アリス:グー] 「いらっしゃい」\nボブ「やあ」\n湯気が立つ。';
    const write = async (answer = SCENE) => { reply = answer; await waitFor(() => q('[data-scene-write]') && !q('[data-scene-write]').disabled, 'ready to write'); asked.length = 0; click(q('[data-scene-write]')); await waitFor(() => asked.length, 'asked'); await waitFor(() => !q('[data-scene-stop]') && (rows666().length || alertSays()), 'draft'); await sleep(60); };


    /* ---------- the author's own prompts, and how long it gets ---------- */
    localStorage.removeItem('byobu:scene-own-prompt'); localStorage.removeItem('byobu:scene-own-slots');
    const presets667 = (change) => { const c = store().llmConfig; store().updateLlmConfig({ ...c, presets: c.presets.map((p) => (p.id === (c.presets.some((x) => x.id === c.activePresetId) ? c.activePresetId : c.presets[0].id) ? { ...p, ...change } : p)) }); };
    const { DEFAULT_SYSTEM_PROMPT } = await import('/src/core/llmConfig.ts'), sentAll = () => asked[0] ?? [], tick = async (el) => { el?.click(); await sleep(60); };
    let bodies = []; const inner667 = window.fetch; window.fetch = (input, init) => { if (String(input?.url ?? input).includes('chat/completions')) bodies.push(JSON.parse(init.body)); return inner667(input, init); };
    presets667({ systemPrompt: DEFAULT_SYSTEM_PROMPT, customPrompts: [], phiPrompt: '', maxTokens: 1024 }); await fresh(); await seek(1); await openGen(); give(q('[data-scene-file]'), await picture666('a.png')); await waitFor(() => q('[data-scene-picture]')?.naturalWidth && !q('[data-scene-write]').disabled, 'picture'); click(q('[data-scene-actor="a"]')); await sleep(40);
    ok('the prompt a connection comes with is not used unasked', q('[data-scene-own]')?.checked === false && !q('[data-scene-own]').disabled && q('[data-scene-own-slots]').disabled);
    presets667({ systemPrompt: '{{char}}の語り口で、静かに書く。', customPrompts: [{ id: 's1', label: '世界', role: 'system', content: '雪国の話。', enabled: true, position: 'after_system' }, { id: 's2', label: '止', role: 'system', content: '使わない枠。', enabled: false, position: 'after_system' }], phiPrompt: '余韻を残す。' }); await sleep(80);
    ok('one the author has written is, and can be seen', q('[data-scene-own]')?.checked === true && /静かに書く/.test(q('[data-scene-own-text] pre')?.textContent ?? '') && !/\{\{/.test(q('[data-scene-own-text] pre')?.textContent ?? '{{') && q('[data-scene-own-slots]')?.checked === false);
    await write(); ok('it is sent before the rest, without the slots', /^背景テストの語り口で、静かに書く。/.test(sentAll()[0]?.content) && /書き方:/.test(sentAll()[0].content) && sentAll().length === 2 && !/雪国|余韻/.test(json(sentAll())), sentAll()[0]?.content.slice(0, 80)); ok('and what comes back is read as ever', rowText().length === 4);
    await tick(q('[data-scene-own-slots]')); await write(); ok('slots and PHI, once chosen, too', sentAll().map((m) => m.role).join() === 'system,system,user,system' && sentAll()[1].content === '雪国の話。' && /^余韻を残す。/.test(sentAll()[3].content) && !/使わない枠/.test(json(sentAll())), json(sentAll().map((m) => [m.role, typeof m.content])));
    await tick(q('[data-scene-own]')); store().setSceneGenOpen(false); await sleep(60); await openGen(); ok('the choice is remembered', q('[data-scene-own]')?.checked === false && q('[data-scene-own-slots]')?.checked === true); await write(); ok('off is off', !/静かに書く/.test(json(sentAll())) && /雪国/.test(json(sentAll()))); await tick(q('[data-scene-own]')); await shoot('own');
    const LONG667 = Array.from({ length: 150 }, (_, i) => (i % 3 ? `雪は、音もなく庭に積もっていく。灯りがひとつ、またひとつと消えて、夜が深くなった。${i}` : `アリス「まだ、起きているの。${i}」`)).join('\n');
    fill(q('[data-scene-length]'), 'chars'); await sleep(60); ok('a length in characters', !!q('[data-scene-chars]')); fill(q('[data-scene-chars]'), '99999'); await sleep(30); q('[data-scene-chars]').dispatchEvent(new FocusEvent('focusout', { bubbles: true })); await sleep(60); ok('no more than can be asked for', q('[data-scene-chars]').value === '15000'); fill(q('[data-scene-chars]'), '6000'); await sleep(40);
    bodies = []; await write(LONG667); ok('it is asked for, with room for the answer', /6000文字くらい/.test(sentAll()[0].content) && bodies[0].max_tokens === 13024, json(bodies.map((x) => x.max_tokens))); ok('all of it is there, and counted', rows666().length === 150 && /150行/.test(q('.scene-gen-status').textContent) && /[\d,]{4,}文字/.test(q('.scene-gen-status').textContent), q('.scene-gen-status')?.textContent); await shoot('long'); click(q('[data-scene-to-end]')); await sleep(300); { const el = q('[data-scene-insert]'), r = el.getBoundingClientRect(); ok('one step from its beginning to its end', document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === el); }
    const slow = performance.now(); fill(rows666()[70].querySelector('textarea'), '直した。'); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); const typed = performance.now() - slow; ok('writing in it stays quick', typed < 400, `${Math.round(typed)} ms`); console.log(`step: a letter among 150 lines takes ${Math.round(typed)} ms`);
    const from667 = performance.now(); click(q('[data-scene-insert]')); await waitFor(() => !rows666().length, 'put in'); console.log(`step: 150 lines put in within ${Math.round(performance.now() - from667)} ms`); const b667 = await dbCard(); ok('and goes into the script whole', b667.lines.length === 156 && b667.lines[72].text === '直した。' && b667.lines[2].art?.endLine === 152, json([b667.lines.length, b667.lines[2].art])); await store().undoScriptStructure(); ok('and out again in one step', (await dbCard()).lines.length === 6);
    failing = true; click(q('[data-scene-write]')); await waitFor(alertSays, 'failed'); ok('when it fails, the length is named as a reason as well', /頼んだ長さ/.test(q('.scene-gen-status')?.textContent ?? ''), q('.scene-gen-status')?.textContent); failing = false; await write('静かだ。');
    for (const [w, h] of [[320, 640], [390, 844]]) { window.__hold = `${w}x${h}`; await waitFor(() => innerWidth === w, 'size', 4000).catch(() => {}); await sleep(250); const el = q('[data-scene-own]'); el.scrollIntoView({ block: 'center' }); await sleep(120); q('[data-scene-own-text]').open = true; await sleep(60); const c = q('[data-scene-chars]').getBoundingClientRect(), o = el.getBoundingClientRect(), hit = document.elementFromPoint(o.x + o.width / 2, o.y + o.height / 2), wide = qa('[data-scene-gen] *').filter((e) => e.getBoundingClientRect().right > w + 1 && e.type !== 'file').length; ok(`at ${w}x${h} nothing sticks out`, (hit === el || el.closest('label').contains(hit)) && !wide && c.width > 60 && pane().scrollWidth <= pane().clientWidth + 1, json([hit?.tagName, wide])); if (w === 390) await shoot('own-390'); } window.__hold = ''; await sleep(200);
    setLanguage('en', { persist: false }); await sleep(250); const left667 = pane().cloneNode(true); left667.querySelectorAll('[data-i18n-ignore], textarea').forEach((e) => e.remove()); ok('in another language all of it is translated', !/[ぁ-んァ-ヶ]/.test(left667.textContent), left667.textContent.match(/.{0,20}[ぁ-んァ-ヶ].{0,30}/)?.[0]); setLanguage('ja', { persist: false }); store().setSceneGenOpen(false); await sleep(80);

    /* ---------- the review of 6.6.6 ---------- */
    await fresh((b, e) => { b.cast.a.outfits = { 浴衣: 'rock', 制服: 'paper' }; e.byobuWorld.scenes = [{ id: 's', label: '縁日', actor: 'a', backdrop: 'inn', exitLabel: 'x', axes: [{ id: 'o', label: '衣装', dock: 'left', applyMode: 'confirm', options: [{ id: 'u', label: 'u' }, { id: 'y', label: '着る', outfit: '浴衣' }] }] }]; });
    const drop667 = await store().saveCastActor('a', { name: 'アリス', slot: 1, voice: 'a', startOnStage: true, expressions: byobu666().cast.a.expressions, outfits: { 制服: 'paper' }, outfitMotionSources: { 制服: '制服' } }).then(() => '', (e) => e.message); ok('an outfit a scene needs is not taken away', /縁日/.test(drop667) && !!(await dbCard()).cast.a.outfits.浴衣, drop667);
    window.fetch = inner667; clearSfxGenConfig(); native.remove();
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
