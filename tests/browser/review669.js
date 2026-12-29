// The reviews of 6.6.6, through the real screens.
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


    const realBuffer = Blob.prototype.arrayBuffer, dressed = (more = () => {}) => fresh((x, e, card) => { x.cast.a.outfits = { Dress: 'rock', Coat: 'paper' }; more(x, e, card); });

    /* ---------- clothes in a chat are the ones that were seen ---------- */
    await dressed(); await db.sessions.clear(); await store().bootstrap(); await store().selectCartridge('bd'); await talk(); await say('一つ', 'アリス「はい」'); const sid = store().activeSession.id, wornIn669 = async () => json((await db.sessions.get(sid)).worldManualEvents ?? []);
    store().clearNotice(); wear('bd', 'a', 'Dress'); await waitFor(async () => (await wornIn669()).includes('=Dress'), 'kept', 4000).catch(() => {}); ok('clothes put on in a chat are kept with it', (await wornIn669()).includes('=Dress') && !store().error, json([await wornIn669(), store().error])); wear('bd', 'a', ''); await sleep(200);
    const was669 = await db.cartridges.get('bd'), swapped = structuredClone(was669); swapped.card.data.extensions.byobu.cast.a.outfits = { Dress: 'paper', Coat: 'rock' }; await db.cartridges.put(swapped); const before669 = await wornIn669(); store().clearNotice(); wear('bd', 'a', 'Dress'); await waitFor(() => store().error, 'told', 4000).catch(() => {});
    ok('not under a name that means others by now', (await wornIn669()) === before669 && /衣装がほかの画面で変更された/.test(store().error ?? '') && store().worldAxesState['byobu-wear:a'] !== '=Dress', json([await wornIn669(), store().error, store().worldAxesState])); store().clearNotice(); wear('bd', 'a', ''); await sleep(200); ok('the usual ones can always be put on', !store().error, store().error);
    const other669 = structuredClone(was669); other669.card.data.extensions.byobu.cast.b.name = 'ロバート'; await db.cartridges.put(other669); wear('bd', 'a', 'Coat'); await waitFor(async () => (await wornIn669()).includes('=Coat'), 'kept', 4000).catch(() => {}); ok('what else has changed does not matter', (await wornIn669()).includes('=Coat') && !store().error, json([await wornIn669(), store().error])); await db.cartridges.put(was669);

    /* ---------- a sound file that is still being read ---------- */
    await fresh(); await seek(1); await openGen(); give(q('[data-scene-file]'), await picture666('p.png')); await waitFor(() => q('[data-scene-picture]')?.naturalWidth && !q('[data-scene-write]').disabled, 'picture'); await write('[[SE: door | 2]]\n扉。');
    const sound669 = async (n) => { const u = new Uint8Array(await realBuffer.call(wav(0.4))); u.fill(n, 60); return new File([u], `${n}.wav`, { type: 'audio/wav' }); }, first = await sound669(1), second = await sound669(2), third = await sound669(3); give(q('[data-scene-sound-file]'), first); await waitFor(() => q('[data-scene-row] audio') || q('[data-scene-insert]') && !q('[data-scene-insert]').disabled, 'first'); await sleep(200);
    let free669, held669 = 0; const gate669 = new Promise((r) => { free669 = r; }); Blob.prototype.arrayBuffer = async function () { if (this === second) { held669 += 1; await gate669; } return realBuffer.call(this); }; give(q('[data-scene-sound-file]'), second); await waitFor(() => held669, 'held', 4000).catch(() => {}); await sleep(80); ok('until it is there, nothing goes in with the one before', held669 === 1 && q('[data-scene-insert]').disabled);
    give(q('[data-scene-sound-file]'), third); await waitFor(() => !q('[data-scene-insert]').disabled, 'third', 4000).catch(() => {}); free669(); await sleep(300); Blob.prototype.arrayBuffer = realBuffer; const names669 = new Set((await db.assets.where('cartridgeId').equals('bd').primaryKeys()).map(([, n]) => n)); click(q('[data-scene-insert]')); await waitFor(() => !rows666().length, 'put in'); const added669 = (await db.assets.where('cartridgeId').equals('bd').toArray()).filter((x) => !names669.has(x.name) && x.mime.startsWith('audio/')); ok('the one chosen last goes in, whichever was read first', added669.length === 1 && new Uint8Array(await added669[0].blob.arrayBuffer())[100] === 3, json(added669.map((x) => x.name)));
    await write('[[SE: door | 2]]\n扉。'); give(q('[data-scene-sound-file]'), new File(['not a sound'], 'x.wav', { type: 'audio/wav' })); await waitFor(alertSays, 'told', 4000).catch(() => {}); ok('one that is no sound says so, and the scene can still go in', !!alertSays() && !q('[data-scene-insert]').disabled, alertSays()); store().setSceneGenOpen(false); await sleep(60);

    /* ---------- a scene before adopted takes ---------- */
    await fresh(); const enc669 = (s) => new TextEncoder().encode(s).buffer, take669 = (n) => ({ id: `t${n}`, line: n, voice: 'a', text: byobu666().lines[n].text, seed: 1, seconds: 0.5, createdAt: 1 }); for (const n of [1, 3]) await db.audio.bulkPut([{ owner: 'bd', key: 'take:' + json(take669(n)), data: await realBuffer.call(wav(0.5)) }, { owner: 'bd', key: `choice:${n}`, data: enc669(`t${n}`) }]);
    await store().bootstrap(); await store().selectCartridge('bd'); await sleep(200); const choices = async () => json((await db.audio.where('owner').equals('bd').toArray()).filter((r) => r.key.startsWith('choice:')).map((r) => [r.key, new TextDecoder().decode(r.data)]).sort()), had669 = await choices(), lines669 = byobu666().lines.length, err669 = (p) => p.then(() => '', (e) => e.message);
    let e669 = await err669(store().changeScriptStructure(0, { kind: 'scene', before: false, rows: [{ speaker: 'a', text: '一', sounds: [] }, { speaker: 'narrator', text: '二', sounds: [] }] })); ok('the adopted takes go along', !e669 && (await choices()) === json([['choice:3', 't1'], ['choice:5', 't3']]), json([e669, await choices()]));
    e669 = await err669(store().undoScriptStructure()); ok('it can be taken back', !e669 && !store().error && byobu666().lines.length === lines669 && (await choices()) === had669, json([e669, store().error, byobu666().lines.length, await choices()])); e669 = await err669(store().redoScriptStructure()); ok('and put in again', !e669 && byobu666().lines.length === lines669 + 2 && (await choices()) === json([['choice:3', 't1'], ['choice:5', 't3']]), json([e669, await choices()]));

    /* ---------- what a photograph says ---------- */
    const drawn = async (type) => { const c = document.createElement('canvas'); c.width = 60; c.height = 30; const g = c.getContext('2d'); g.fillStyle = '#c03020'; g.fillRect(0, 0, 60, 30); g.fillStyle = '#2040c0'; g.fillRect(0, 0, 20, 15); return new Uint8Array(await realBuffer.call(await new Promise((r) => c.toBlob(r, type, 0.9)))); };
    const u8 = (s) => new TextEncoder().encode(s), glue = (...p) => new Uint8Array(p.flatMap((x) => [...x])), segment = (m, body) => glue([0xff, m, (body.length + 2) >> 8, (body.length + 2) & 255], body), tiff = (o) => glue([0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, o, 0, 0, 0, 0, 0, 0], u8('SECRET_PLACE'));
    const j669 = await drawn('image/jpeg'), jpeg669 = (o) => glue(j669.subarray(0, 2), segment(0xe1, glue(u8('Exif'), [0, 0], tiff(o))), segment(0xfe, u8('SECRET_PROMPT')), j669.subarray(2), u8('SECRET_FILM')), w669 = await drawn('image/webp');
    const le = (n) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, n >> 24], riff = (kind, body) => glue(u8(kind), le(body.length), body, body.length & 1 ? [0] : []), webp669 = (() => { const has = new TextDecoder('latin1').decode(w669.subarray(12, 16)) === 'VP8X', rest = w669.slice(12); console.log('step: webp ' + [...w669.subarray(12, 30)].join()); if (has) rest[8] |= 0x0c; const inner = glue(u8('WEBP'), has ? [] : riff('VP8X', [0x0c, 0, 0, 0, 59, 0, 0, 29, 0, 0]), rest, riff('EXIF', tiff(1)), riff('XMP ', u8('SECRET_XMP'))); return glue(u8('RIFF'), le(inner.length), inner); })();
    const look669 = async (blob) => { const i = new Image(); i.src = URL.createObjectURL(blob); await i.decode(); const c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight; const g = c.getContext('2d'); g.drawImage(i, 0, 0); return [c.width, c.height, [...g.getImageData(0, 0, c.width, c.height).data].join()].join('|'); };
    ok('the photographs of this test are good ones', await Promise.all([look669(new Blob([jpeg669(6)], { type: 'image/jpeg' })), look669(new Blob([webp669], { type: 'image/webp' }))]).then(() => true, () => false));
    await fresh(); const photos = { inn: ['image/jpeg', jpeg669(1)], forest: ['image/jpeg', jpeg669(6)], rain: ['image/webp', webp669] }; for (const [name, [mime, bytes]] of Object.entries(photos)) await db.assets.put({ cartridgeId: 'bd', name, mime, blob: new Blob([bytes], { type: mime }) }); await assetResolver.refresh('bd');
    let got669 = await pack(); ok('an audience copy of photographs can be made', got669.files === 1 && !got669.error, got669.error); for (const [name, [mime, bytes]] of Object.entries(photos)) { const out = await db.assets.get([got669.out.id, name]), of = new Blob([bytes], { type: mime }); ok(`${name}: the picture is the same, and says nothing else`, out && !new TextDecoder('latin1').decode(await out.blob.arrayBuffer()).includes('SECRET') && (await look669(out.blob)) === (await look669(of)), String(out?.blob.size)); }
    ok('one on its side stays as it was turned', (await look669((await db.assets.get([got669.out.id, 'forest'])).blob)).startsWith('30|60|')); ok('the work itself is not touched', new TextDecoder('latin1').decode(await (await db.assets.get(['bd', 'inn'])).blob.arrayBuffer()).includes('SECRET_PROMPT'));
    await db.assets.put({ cartridgeId: 'bd', name: 'inn', mime: 'image/jpeg', blob: new Blob([glue([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff], u8('SECRET'))], { type: 'image/jpeg' }) }); got669 = await pack(); ok('one that cannot be read stops it, by name', got669.files === 0 && /「inn」/.test(got669.error), got669.error);
    /* ---------- the choices of before 6.6.8 ---------- */
    const { DEFAULT_SYSTEM_PROMPT: PLAIN669 } = await import('/src/core/llmConfig.ts'), pid = presets668({ systemPrompt: 'P_SYSTEM', customPrompts: slots668, phiPrompt: '', maxTokens: 1024 }), c669 = store().llmConfig, base669 = c669.presets.find((p) => p.id === pid);
    store().updateLlmConfig({ ...c669, presets: [...c669.presets.filter((p) => p.id !== 'q'), { ...base669, id: 'q', name: 'q', systemPrompt: PLAIN669, customPrompts: [{ ...slots668[0], content: 'Q_ONLY_SLOT' }], phiPrompt: 'Q_ONLY_PHI' }] });
    const checks669 = () => [q('[data-scene-own]')?.checked ?? null, q('[data-scene-own-slots]')?.checked ?? null], reopen669 = async () => { store().setSceneGenOpen(false); await sleep(60); await openGen(); await sleep(60); };
    for (const [name, broken] of [['', false], [' (nothing can be written down)', true]]) {
      store().setSceneGenOpen(false); await sleep(60); localStorage.setItem('byobu:scene-own-prompt', '0'); localStorage.setItem('byobu:scene-own-slots', '1'); localStorage.setItem('byobu:scene-image-preset', pid); await ready668(() => {});
      ok('they are shown for the one they were made for' + name, json(checks669()) === '[false,true]', json(checks669())); const realSet = Storage.prototype.setItem; if (broken) { localStorage.setItem('byobu:scene-own-slots', '1'); store().setSceneGenOpen(false); await sleep(60); Storage.prototype.setItem = function (k, v) { if (/^byobu:scene-/.test(k)) throw new DOMException('full', 'QuotaExceededError'); return realSet.call(this, k, v); }; await openGen(); }
      fill(q('[data-scene-preset]'), 'q'); await sleep(80); let sent669 = await send668(); ok('another one is asked at once, without what was never chosen for it' + name, !sent669.none && !/Q_ONLY|P_SYSTEM/.test(json(asked)), json([sent669, checks669()])); Storage.prototype.setItem = realSet; await reopen669(); if (q('[data-scene-preset]').value !== 'q') { fill(q('[data-scene-preset]'), 'q'); await sleep(80); } ok('also when it is opened again' + name, json(checks669()) === '[false,false]', json(checks669()));
      fill(q('[data-scene-preset]'), pid); await sleep(80); sent669 = await send668(); ok('and the first one has kept its own' + name, json(checks669()) === '[false,true]' && !sent669.none && /SLOT_PRIVATE/.test(json(asked)) && !/P_SYSTEM/.test(json(asked)), json([sent669, checks669()]));
    }
    store().setSceneGenOpen(false); await sleep(60); localStorage.setItem('byobu:scene-own-prompt', '0'); localStorage.setItem('byobu:scene-own-slots', '1'); localStorage.setItem('byobu:scene-image-preset', 'deleted'); await openGen(); ok('if that one has been deleted, they are for the one used instead', q('[data-scene-preset]').value === store().llmConfig.activePresetId && json(checks669()) === '[false,true]', json(checks669()));
    for (const key of ['byobu:scene-own-prompt', 'byobu:scene-own-slots']) localStorage.removeItem(key); store().setSceneGenOpen(false); await sleep(60);

    /* ---------- only what is sent counts ---------- */
    await ready668((x) => { Object.assign(x.cast.a, { guestProfile: 'SHARED_PROFILE', shareGuestProfile: true }); }); if (!q('[data-scene-actor="a"]').checked) await tick(q('[data-scene-actor="a"]')); const rec669 = await db.cartridges.get('bd'), moved = structuredClone(rec669); moved.card.data.extensions.byobu.cast.a.voice = 'another'; await db.cartridges.put(moved); let r669 = await send668(); ok('another voice changes nothing of it', !r669.none && !/変更されました/.test(r669.said), json(r669));
    const keep669 = localStorage.getItem(LLM668); stored668(LLM668, (c) => { const p = c.presets.find((x) => x.id === pid); p.name = 'new name'; p.customPrompts[0].label = 'new label'; }); r669 = await send668(); ok('nor does another label', !r669.none, json(r669)); stored668(LLM668, (c) => { c.presets.find((x) => x.id === pid).baseUrl += '/elsewhere'; }); r669 = await send668(); ok('another address does', r669.none && /再読込/.test(r669.said) && /案の文章は残ります/.test(r669.said), json(r669)); localStorage.setItem(LLM668, keep669);
    moved.card.data.extensions.byobu.cast.a.guestProfile = 'NEW_PROFILE'; await db.cartridges.put(moved); r669 = await send668(); ok('and another profile', r669.none, json(r669)); await db.cartridges.put(rec669); store().setSceneGenOpen(false); presets668({ systemPrompt: '', customPrompts: [], phiPrompt: '' });
    /* ---------- what is not read of a Risu card ---------- */
    await fresh((x, e) => { e.risuai = { customScripts: [...Array.from({ length: 203 }, (_, i) => ({ comment: `r${i}`, type: 'editdisplay', in: `x${i}`, out: i === 5 ? 'y'.repeat(4001) : 'y' }))] }; }); store().openLlmSettings(); await waitFor(() => q('[data-llm-tab="regex"]'), 'settings'); click(q('[data-llm-tab="regex"]')); await waitFor(() => q('[data-regex-rule]'), 'rules');
    const notes669 = () => qa('[data-regex-left-out]').map((x) => x.textContent).join('|'); ok('what is not read of a Risu card is told', /残りの3件/.test(notes669()) && /1件あり/.test(notes669()), notes669()); await shoot('regex'); setLanguage('en', { persist: false }); await sleep(200); ok('in another language, too', /The other 3 are not used/.test(notes669()) && !/[ぁ-ん]/.test(notes669()), notes669()); setLanguage('ja', { persist: false }); store().closeLlmSettings(); await sleep(60);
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
