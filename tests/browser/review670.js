// The reviews of 6.6.9, through the real screens.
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



    const { parseAndStoreCharx } = await import('/src/core/charxParser.ts'), { packAudio } = await import('/src/core/packAudio.ts'); let onProgress = null;
    const pack = async (look = async () => {}) => {
      let error = null, zipped = null; const files = []; const realClick = HTMLAnchorElement.prototype.click, mk = URL.createObjectURL;
      HTMLAnchorElement.prototype.click = function () { if (this.download) files.push(this.download); else realClick.call(this); }; URL.createObjectURL = (b) => { if (b.size > 3000 && !/^(image|audio)/.test(b.type)) zipped = b; return mk.call(URL, b); };
      try { const going = packAudio(store().activeCartridge, (m) => onProgress?.(m)).catch((e) => { error = e; }); const ready = await Promise.race([waitFor(() => qa('dialog button').find((b) => /鑑賞版を書き出す/.test(b.textContent)), 'pack dialog'), going]); if (ready) { await look(); click(qa('dialog button').find((b) => /鑑賞版を書き出す/.test(b.textContent))); } await going; }
      finally { HTMLAnchorElement.prototype.click = realClick; URL.createObjectURL = mk; }
      const made = zipped && files.length ? await parseAndStoreCharx(new File([zipped], 'out.charx')) : null, out = made ? await db.cartridges.get(made.id) : null; return { files: files.length, error: error?.message ?? '', out, ext: out?.card.data.extensions };
    };

    const presets668 = (change) => { const c = store().llmConfig, id = c.presets.some((x) => x.id === c.activePresetId) ? c.activePresetId : c.presets[0].id; store().updateLlmConfig({ ...c, presets: c.presets.map((p) => (p.id === id ? { ...p, ...change } : p)) }); return id; };
    const LLM668 = 'byobu:llm-config:v1', stored668 = (key, change) => { const v = JSON.parse(localStorage.getItem(key)); change(v); localStorage.setItem(key, JSON.stringify(v)); };
    const slotsElsewhere = (v) => { const now = JSON.parse(localStorage.getItem('byobu:scene-own-slots')); localStorage.setItem('byobu:scene-own-slots', now && typeof now === 'object' ? JSON.stringify({ ...now, [pid]: v }) : v); };
    const slots668 = [{ id: 's1', label: '枠', role: 'system', content: 'SLOT_PRIVATE', enabled: true, position: 'after_system' }], tick = async (el) => { el?.click(); await sleep(80); };
    const ready668 = async (change, name = 'a.png') => { await fresh(change); await seek(1); await openGen(); give(q('[data-scene-file]'), await picture666(name)); await waitFor(() => q('[data-scene-picture]')?.naturalWidth && !q('[data-scene-write]').disabled, 'picture'); };
    const send668 = async () => { await waitFor(() => q('[data-scene-write]') && !q('[data-scene-write]').disabled, 'ready to write'); asked.length = 0; click(q('[data-scene-write]')); await waitFor(() => alertSays() || asked.length, 'answer', 6000).catch(() => {}); await waitFor(() => !q('[data-scene-stop]'), 'done', 6000).catch(() => {}); const said = alertSays(); return { none: !asked.length, said }; };
    localStorage.removeItem('byobu:scene-own-prompt'); localStorage.removeItem('byobu:scene-own-slots'); const { DEFAULT_SYSTEM_PROMPT } = await import('/src/core/llmConfig.ts');



    const realBuffer = Blob.prototype.arrayBuffer, realSet = Storage.prototype.setItem, realBitmap = window.createImageBitmap, pid = presets668({ systemPrompt: '', customPrompts: slots668, phiPrompt: 'PHI_PRIVATE', maxTokens: 1024 });
    for (const key of ['byobu:scene-own-prompt', 'byobu:scene-own-slots', 'byobu:scene-image-preset']) localStorage.removeItem(key);
    const slotBox = () => q('[data-scene-own-slots]');

    /* ---------- a choice that could not be kept ---------- */
    await ready668(() => {}); if (!slotBox().checked) await tick(slotBox()); ok('on, and kept', slotBox().checked && localStorage.getItem('byobu:scene-own-slots').includes('"1"'));
    Storage.prototype.setItem = function (k, v) { if (k === 'byobu:scene-own-slots') throw new DOMException('full', 'QuotaExceededError'); return realSet.call(this, k, v); }; await tick(slotBox());
    ok('off is not shown when it could not be kept', slotBox().checked && /保存できませんでした/.test(alertSays()), json([slotBox().checked, alertSays()])); ok('and nothing is sent until it is settled', q('[data-scene-write]').disabled); Storage.prototype.setItem = realSet; await tick(slotBox()); ok('once it can be, it is off, and one can go on', !slotBox().checked && !alertSays() && !q('[data-scene-write]').disabled && localStorage.getItem('byobu:scene-own-slots').includes('"0"'), json([slotBox().checked, alertSays()]));

    // Stale panel: another tab has successfully revoked the system prompt.
    presets668({ systemPrompt: 'QA_PRIVATE_SYSTEM' }); await ready668(() => {});
    const ownKey = 'byobu:scene-own-prompt', originalGet = Storage.prototype.getItem;
    localStorage.setItem(ownKey, JSON.stringify({ [pid]: '0', another: '0' }));
    let denied = 0;
    try {
      Storage.prototype.getItem = function (key) {
        if (key === ownKey && !denied++) throw new DOMException('temporarily unreadable', 'SecurityError');
        return originalGet.call(this, key);
      };
      const stopped = await send668();
      ok('unknown privacy state is not equivalent to no previous choice', stopped.none && q('[data-scene-write]').disabled);
    } finally { Storage.prototype.getItem = originalGet; }
    if (q('[data-scene-retry-choice]')) await tick(q('[data-scene-retry-choice]'));
    const recovered = await send668();
    ok('after recovery the saved OFF is honored, without replacing other presets', !recovered.none && !json(asked).includes('QA_PRIVATE_SYSTEM') && JSON.parse(localStorage.getItem(ownKey)).another === '0');
    presets668({ systemPrompt: '' }); await ready668(() => {});

    /* ---------- the picture chosen last ---------- */
    const colour = async (color, name) => new File([await png(color, 300, 200)], name, { type: 'image/png' }), first670 = await colour('#ff0000', 'red.png'), second670 = await colour('#0000ff', 'blue.png'); let free670; const gate670 = new Promise((r) => { free670 = r; });
    window.createImageBitmap = async (x, ...more) => { if (x === first670) await gate670; return realBitmap(x, ...more); }; const mid670 = async (src) => { const i = new Image(); i.src = src; await i.decode(); const c = document.createElement('canvas'); c.width = c.height = 1; c.getContext('2d').drawImage(i, 0, 0, 1, 1); return [...c.getContext('2d').getImageData(0, 0, 1, 1).data].slice(0, 3); };
    give(q('[data-scene-file]'), first670); await sleep(80); ok('while one is being read, the one before is not sent for it', q('[data-scene-write]').disabled); give(q('[data-scene-file]'), second670); await waitFor(() => !q('[data-scene-write]').disabled, 'second', 4000).catch(() => {}); free670(); await sleep(300); window.createImageBitmap = realBitmap; let mid = await mid670(q('[data-scene-picture]').src); ok('the one chosen last stays, whichever was read first', mid[2] > 200 && mid[0] < 60, json(mid));
    await write('青。'); mid = await mid670(json(asked[0]).match(/data:image\/jpeg;base64,[^"\\]+/)[0]); ok('and is the one that is sent', mid[2] > 200 && mid[0] < 60, json(mid)); give(q('[data-scene-file]'), new File(['no picture'], 'x.png', { type: 'image/png' })); await waitFor(alertSays, 'told', 4000).catch(() => {}); ok('one that cannot be read says so; the one before is still there', /画像を読み込めません/.test(alertSays()) && !q('[data-scene-write]').disabled && !!q('[data-scene-picture]')?.naturalWidth, alertSays());

    // Same decode check for work materials as for dropped files.
    const savedForest = await db.assets.get(['bd', 'forest']);
    try {
      await db.assets.put({ ...savedForest, blob: new Blob(['invalid PNG'], { type: 'image/png' }) });
      await tick(q('[data-scene-assets]')); await tick(q('[data-cast-asset="forest"]'));
      await waitFor(() => /画像を読み込めません/.test(alertSays()), 'invalid material reported', 4000).catch(() => {});
      const preview = q('[data-scene-picture]');
      ok('an unreadable work material does not erase the usable previous image', /画像を読み込めません/.test(alertSays()) && preview?.naturalWidth > 0 && q('figure.scene-gen-picture figcaption')?.textContent === 'blue.png' && !q('[data-scene-write]').disabled);
    } finally { await db.assets.put(savedForest); }
    if (q('[data-scene-assets]')?.getAttribute('aria-expanded') === 'true') await tick(q('[data-scene-assets]'));

    /* ---------- names that are not sent ---------- */
    const rec670 = await db.cartridges.get('bd'), renamed = structuredClone(rec670); if (q('[data-scene-with-before]').checked) await tick(q('[data-scene-with-before]')); for (const who of ['a', 'b']) if (q(`[data-scene-actor="${who}"]`).checked) await tick(q(`[data-scene-actor="${who}"]`)); await tick(q('[data-scene-actor="a"]')); renamed.card.data.extensions.byobu.cast.b.name = 'ロバート'; await db.cartridges.put(renamed); let r670 = await send668(); ok('another name for one who is not asked for changes nothing', !r670.none, json(r670)); renamed.card.data.extensions.byobu.cast.a.name = 'アリサ'; await db.cartridges.put(renamed); r670 = await send668(); ok('for one who is, it does', r670.none && /再読込/.test(r670.said), json(r670)); await db.cartridges.put(rec670); await tick(q('[data-scene-with-before]')); store().setSceneGenOpen(false); await sleep(60);

    /* ---------- a sound within what the second one says ---------- */
    await fresh(); await seek(1); await openGen(); await write('アリス「先に行く」ボブ「待っ\n[[SE: bell | 1]]\nて！」'); ok('it stands with the one who speaks there', json(rowText()) === '["先に行く","待って！"]' && !rows666()[0].querySelector('[data-scene-sound-file]') && !!rows666()[1].querySelector('[data-scene-sound-file]'), json(rowText())); store().setSceneGenOpen(false); await sleep(60);

    /* ---------- clothes chosen before the first message ---------- */
    const dressed = (more = () => {}) => fresh((x, e, card) => { x.cast.a.outfits = { Dress: 'rock', Coat: 'paper' }; more(x, e, card); }); await dressed(); await db.sessions.clear(); await store().bootstrap(); await store().selectCartridge('bd'); store().setChatMode(true); await sleep(200); ok('no chat has been begun', !store().activeSession); store().clearNotice(); wear('bd', 'a', 'Dress'); await sleep(100);
    const was670 = await db.cartridges.get('bd'), swapped = structuredClone(was670); swapped.card.data.extensions.byobu.cast.a.outfits = { Dress: 'paper', Coat: 'rock' }; await db.cartridges.put(swapped); asked.length = 0; await store().sendChatMessage?.('こんにちは').catch(() => {}); await sleep(400); ok('if they are others by now, nothing is sent', !asked.length && !(await db.sessions.count()) && /衣装がほかの画面で変更されたため、送信していません/.test(store().error ?? ''), json([asked.length, await db.sessions.count(), store().error]));
    await db.cartridges.put(was670); store().clearNotice(); await say('こんにちは', 'アリス「はい」'); ok('and otherwise the chat begins with them', json((await db.sessions.toArray())[0]?.worldManualEvents ?? []).includes('=Dress'), json([(await db.sessions.toArray())[0]?.worldManualEvents, store().error]));

    /* ---------- pictures of an audience copy ---------- */
    const drawn = async (type) => { const c = document.createElement('canvas'); c.width = 60; c.height = 30; const g = c.getContext('2d'); g.fillStyle = '#c03020'; g.fillRect(0, 0, 60, 30); g.fillStyle = '#2040c0'; g.fillRect(0, 0, 20, 15); return new Uint8Array(await realBuffer.call(await new Promise((r) => c.toBlob(r, type, 0.9)))); };
    const u8 = (s) => new TextEncoder().encode(s), glue = (...p) => new Uint8Array(p.flatMap((x) => [...x])), segment = (m, body) => glue([0xff, m, (body.length + 2) >> 8, (body.length + 2) & 255], body), tiff = (o) => glue([0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, o, 0, 0, 0, 0, 0, 0], u8('SECRET_PLACE'));
    const j669 = await drawn('image/jpeg'), jpeg669 = (o) => glue(j669.subarray(0, 2), segment(0xe1, glue(u8('Exif'), [0, 0], tiff(o))), segment(0xfe, u8('SECRET_PROMPT')), j669.subarray(2), u8('SECRET_FILM')), w669 = await drawn('image/webp');
    const le = (n) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, n >> 24], riff = (kind, body) => glue(u8(kind), le(body.length), body, body.length & 1 ? [0] : []), webp669 = (() => { const has = new TextDecoder('latin1').decode(w669.subarray(12, 16)) === 'VP8X', rest = w669.slice(12); console.log('step: webp ' + [...w669.subarray(12, 30)].join()); if (has) rest[8] |= 0x0c; const inner = glue(u8('WEBP'), has ? [] : riff('VP8X', [0x0c, 0, 0, 0, 59, 0, 0, 29, 0, 0]), rest, riff('EXIF', tiff(1)), riff('XMP ', u8('SECRET_XMP'))); return glue(u8('RIFF'), le(inner.length), inner); })();
    const look669 = async (blob) => { const i = new Image(); i.src = URL.createObjectURL(blob); await i.decode(); const c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight; const g = c.getContext('2d'); g.drawImage(i, 0, 0); return [c.width, c.height, [...g.getImageData(0, 0, c.width, c.height).data].join()].join('|'); };
    ok('the photographs of this test are good ones', await Promise.all([look669(new Blob([jpeg669(6)], { type: 'image/jpeg' })), look669(new Blob([webp669], { type: 'image/webp' }))]).then(() => true, () => false));

    const small = u8('SMALL_RGB_12'), j0 = await drawn('image/jpeg'), thumb = (() => { const jfif = glue(u8('JFIF'), [0, 1, 1, 1, 0, 72, 0, 72, 2, 2], small), at = 4 + ((j0[4] << 8) | j0[5]); return glue(j0.subarray(0, 2), segment(0xe0, jfif), [7, 7], j0.subarray(at)); })(); ok('a photograph with a small copy of its own, and stray bytes, is a good one', await look669(new Blob([thumb], { type: 'image/jpeg' })).then(() => true, () => false));
    const put670 = (name, mime, bytes) => db.assets.put({ cartridgeId: 'bd', name, mime, blob: new Blob([bytes], { type: mime }) }); await fresh(); await put670('inn', 'image/jpeg', thumb); await assetResolver.refresh('bd'); let got670 = await pack(); const out670 = got670.out && await db.assets.get([got670.out.id, 'inn']); ok('the small copy does not go out; the picture does, unchanged', got670.files === 1 && !new TextDecoder('latin1').decode(await out670.blob.arrayBuffer()).includes('SMALL_RGB') && (await look669(out670.blob)) === (await look669(new Blob([thumb], { type: 'image/jpeg' }))), got670.error);
    for (const [name, mime, bytes] of [['a JPEG', 'image/jpeg', glue([0xff, 0xd8], segment(0xe0, glue(u8('JFIF'), [0, 1, 1, 0, 0, 1, 0, 1, 0, 0])), [0xff, 0xd9])], ['a WebP', 'image/webp', glue(u8('RIFF'), le(22), u8('WEBPVP8X'), le(10), [0, 0, 0, 0, 59, 0, 0, 29, 0, 0])], ['one that is only called a JPEG', 'image/jpeg', u8('nothing of the kind')]]) { await put670('inn', mime, bytes); got670 = await pack(); ok(`${name} without a picture stops it, by name`, got670.files === 0 && /「inn」/.test(got670.error), got670.error); }
    await put670('inn', 'image/jpeg', new Uint8Array(await realBuffer.call(await png('#336699')))); got670 = await pack(); ok('a good picture under another kind of name does not', got670.files === 1 && !got670.error, got670.error);

    /* ---------- the outline of the chest ---------- */
    const { LiveSprite, warm, HEADROOM, held: still } = await import('/src/core/liveSprite.ts'), shelf = document.createElement('div'); shelf.style.cssText = 'position:fixed;left:0;top:0;z-index:99999;display:flex'; document.body.append(shelf);
    const torso = await (async () => { const c = document.createElement('canvas'); c.width = 832; c.height = 1216; const g = c.getContext('2d'); g.fillStyle = '#c86464'; g.beginPath(); g.arc(416, 190, 120, 0, 7); g.fill(); g.beginPath(); g.moveTo(386, 280); const side = (y) => 130 + 55 * Math.exp(-(((y - 520) / 90) ** 2)); for (let y = 280; y <= 1216; y += 2) g.lineTo(416 + side(y), y); for (let y = 1216; y >= 280; y -= 2) g.lineTo(416 - side(y), y); g.fill(); return URL.createObjectURL(await new Promise((r) => c.toBlob(r))); })(); await warm(torso);
    const box670 = document.createElement('div'), i670 = new Image(), c670 = document.createElement('canvas'); box670.style.cssText = 'position:relative;flex:none'; i670.style.cssText = 'display:block;width:832px;height:1216px'; c670.style.cssText = 'position:absolute;pointer-events:none'; i670.src = torso; box670.append(i670, c670); shelf.append(box670); await i670.decode(); const s670 = new LiveSprite(c670, i670, 'edge670', 0); s670.motion = { chestPart: { x: 0.36, y: 0.43, rx: 0.2, ry: 0.13 }, chestPart2: { x: 0.64, y: 0.43, rx: 0.2, ry: 0.13 } }; s670.show('m'); await waitFor(() => i670.dataset.live, 'figure');
    const edge670 = () => { const { data, width, height } = c670.getContext('2d').getImageData(0, 0, c670.width, c670.height), e = []; for (let y = Math.round((height * (0.33 + HEADROOM)) / (1 + HEADROOM)); y < (height * (0.53 + HEADROOM)) / (1 + HEADROOM); y++) { for (let x = 0; x < width; x++) { const a = data[(y * width + x) * 4 + 3]; if (a > 127) { const b0 = x ? data[(y * width + x - 1) * 4 + 3] : 0; e.push(x - (a - 127) / Math.max(1, a - b0)); break; } } } return e; };
    still.breath = 0; still.time = 0; still.pose = {}; await sleep(500); const at0 = edge670(); still.pose = { chestX: -0.012, chestY: -0.006, chest2X: 0.012, chest2Y: -0.006 }; await sleep(500); const moved = edge670().map((x, n) => x - at0[n]), mean = moved.map((_, n) => { const near = moved.slice(Math.max(0, n - 14), n + 15); return near.reduce((x, y) => x + y, 0) / near.length; }), steps = moved.map((x, n) => Math.abs(x - mean[n])).slice(14, -14), worst = Math.max(...steps), usual = steps.reduce((x, y) => x + y, 0) / steps.length; await shoot('chest'); ok('it goes along, as smoothly as it was drawn', Math.max(...moved.map(Math.abs)) > 5 && usual < 0.16 && worst < 0.6, json([Math.max(...moved.map(Math.abs)), usual, worst]));
    still.breath = still.time = still.pose = null; s670.dispose(); shelf.remove();
    window.fetch = inner666; clearSfxGenConfig(); native.remove();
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
