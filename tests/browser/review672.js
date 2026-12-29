// The reviews of 6.7.1, through the real screens.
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




    const realSet = Storage.prototype.setItem, plain = Object.getOwnPropertyDescriptor(window, 'localStorage'), LLM = 'byobu:llm-config:v1', ME = 'byobu:personas:v1', OWN = 'byobu:scene-own-prompt', SLOTS = 'byobu:scene-own-slots', PICK = 'byobu:scene-image-preset';
    const full = (on) => { Storage.prototype.setItem = on ? function () { throw new DOMException('full', 'QuotaExceededError'); } : realSet; };
    const shut = (on) => { if (on) Object.defineProperty(window, 'localStorage', { configurable: true, get() { throw new DOMException('denied', 'SecurityError'); } }); else if (plain) Object.defineProperty(window, 'localStorage', plain); else delete window.localStorage; };
    const named = (name) => { const me = store().personaState; store().updatePersonaState({ ...me, personas: me.personas.map((p) => (p.id === me.activePersonaId ? { ...p, name } : p)) }); };

    const kept672 = (key) => JSON.parse(localStorage.getItem(key)), away672 = (key, change) => { const v = kept672(key); change(v); localStorage.setItem(key, JSON.stringify(v)); }, mine672 = () => store().llmConfig.presets.find((p) => p.id === pid);
    const pid = presets668({ systemPrompt: 'SYSTEM_PRIVATE', customPrompts: [{ ...slots668[0], content: 'SLOT_PRIVATE' }, { ...slots668[0], id: 's2', content: 'OTHER_SLOT {{persona}}' }], phiPrompt: '', maxTokens: 1024 }); store().setRoleplayActorId?.(null);
    const reset672 = () => presets668({ systemPrompt: 'SYSTEM_PRIVATE', customPrompts: [{ ...slots668[0], content: 'SLOT_PRIVATE' }, { ...slots668[0], id: 's2', content: 'OTHER_SLOT {{persona}}' }] });
    const slotOff672 = (v) => { v.presets.find((p) => p.id === pid).customPrompts[0].enabled = false; }, sent672 = () => [json(asked).includes('SLOT_PRIVATE'), json(asked).includes('OTHER_SLOT')], typed672 = async (el, value) => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); await sleep(80); };
    try {
      for (const key of [OWN, SLOTS, PICK]) localStorage.removeItem(key);
      localStorage.setItem(OWN, JSON.stringify({ [pid]: '1' })); localStorage.setItem(SLOTS, JSON.stringify({ [pid]: '1' }));

      /* ---------- switched off in another tab ---------- */
      await ready668(() => {}); let r = await send668(); ok('both slots go out', !r.none && json(sent672()) === '[true,true]', json([r, sent672()]));
      away672(LLM, slotOff672); store().openLlmSettings(); await sleep(400); await typed672(q('[data-llm-field="name"]'), '新しい名前');
      ok('a new name does not switch it on again', kept672(LLM).presets.find((p) => p.id === pid).customPrompts[0].enabled === false && mine672().name === '新しい名前' && mine672().customPrompts[0].enabled === false, json([mine672()?.name, mine672()?.customPrompts, store().error]));
      ok('and the window says that there was a change', q('[data-settings-elsewhere]')?.getBoundingClientRect().height > 10, store().error); await shoot('merged'); store().closeLlmSettings(); store().clearNotice(); await sleep(150); r = await send668(); ok('nor is it sent', r.none || json(sent672()) === '[false,true]', json([r, sent672()])); if (r.none) r = await send668(); ok('while what is on is', !r.none && json(sent672()) === '[false,true]', json([r, sent672()]));
      reset672(); await sleep(60); away672(LLM, slotOff672); full(true); presets668({ name: '別の名前' }); await sleep(80); r = await send668(); ok('neither when storage is full', (r.none || json(sent672()) === '[false,true]') && mine672().customPrompts[0].enabled === false && mine672().name === '別の名前', json([r, sent672(), mine672().customPrompts[0].enabled])); full(false); presets668({ name: '名前' });
      const me = store().personaState; store().updatePersonaState({ ...me, personas: me.personas.map((p) => ({ ...p, description: 'OLD_SELF' })) }); await sleep(120); away672(ME, (v) => { for (const p of v.personas) p.description = 'NEW_SELF'; }); full(true); named('ハナ'); await sleep(80); r = await send668(); ok('nor what the persona was before', (r.none || !json(asked).includes('OLD_SELF')) && store().personaState.personas[0].description === 'NEW_SELF' && store().personaState.personas[0].name === 'ハナ', json([r, store().personaState.personas[0]])); full(false); named('ハナ'); store().clearNotice();
      const realGet = Storage.prototype.getItem; reset672(); away672(LLM, slotOff672); Storage.prototype.getItem = function (k) { if (k === LLM) throw new DOMException('no', 'SecurityError'); return realGet.call(this, k); }; await sleep(60); asked.length = 0; q('[data-scene-write]')?.click(); await sleep(700); ok('what cannot be checked is not sent', !asked.length && !!q('[data-scene-retry-choice]'), alertSays()); Storage.prototype.getItem = realGet; if (q('[data-scene-retry-choice]')) await tick(q('[data-scene-retry-choice]')); presets668({ name: '名前2' }); reset672(); await sleep(80);

      /* ---------- lorebook of all works ---------- */
      const lore = (id, more = {}) => ({ id, name: id, keys: [id], secondaryKeys: [], content: `${id} text`, enabled: true, constant: false, caseSensitive: false, position: 'before_history', depth: 2, order: 0, ...more }), LORE = 'byobu:lorebook:v1';
      store().updateGlobalLorebook([lore("one"), lore("two")]); await sleep(120); const loreKey = Object.keys(localStorage).find((k) => localStorage.getItem(k)?.includes('one text')); away672(loreKey, (v) => { v[0].enabled = false; }); store().updateGlobalLorebook(store().globalLorebook.map((e) => (e.id === 'two' ? { ...e, content: "edited" } : e))); await sleep(120); ok('an entry switched off elsewhere stays off when another is edited', json(store().globalLorebook.map((e) => [e.enabled, e.content])) === '[[false,"one text"],[true,"edited"]]' && kept672(loreKey)[0].enabled === false, json([loreKey, store().globalLorebook.map((e) => [e.enabled, e.content])])); store().updateGlobalLorebook([]); store().clearNotice();

      for (const [tab, scope, card, put, list] of [['lorebook', 'lore', '[data-lore-entry]', (v) => store().updateGlobalLorebook(v), () => store().globalLorebook], ['regex', 'regex', '[data-regex-rule]', (v) => store().updateGlobalRegex(v), () => store().globalRegex]]) {
        put(tab === 'regex' ? ['one', 'two'].map((id, n) => ({ id, name: `${id} text`, enabled: true, pattern: id, replacement: '', flags: 'g', scopes: ['display'], order: n })) : [lore('one', { name: 'one text' }), lore("two", { name: "two text" })]); await sleep(120); const key = Object.keys(localStorage).find((k) => localStorage.getItem(k)?.includes('one text')); store().openLlmSettings(); await sleep(300); await tick(document.querySelector(`#llm-tab-${tab}`)); await tick(q(`[data-${scope}-scope="global"]`)); await sleep(150);
        away672(key, (v) => { v[0].enabled = false; }); const field = () => [...document.querySelectorAll(`${card} input`)].find((x) => x.value.startsWith('two t')); await typed672(field(), 'two text a'); await sleep(450); await typed672(field(), 'two text ab'); await sleep(450);
        ok(`${tab}: nor by a second edit in the open list`, json(list().map((e) => [e.name, e.enabled])) === '[["one text",false],["two text ab",true]]' && kept672(key)[0].enabled === false && field()?.value === 'two text ab', json([list().map((e) => [e.name, e.enabled]), field()?.value])); store().closeLlmSettings(); put([]); store().clearNotice(); await sleep(100);
      }

      /* ---------- small things ---------- */
      presets668({ model: `${mine672().model.trim()} ` }); await sleep(80); r = await send668(); ok('a space behind the model is no change', !r.none, json(r)); presets668({ model: mine672().model.trim() });
      full(true); let threw = ''; try { store().updateTypography({ ...store().typography, fontSize: 21 }); } catch (e) { threw = String(e); } store().openLlmSettings(); await sleep(400); ok('the size of the letters is used, and one is told it will not last', !threw && store().typography.fontSize === 21 && !!q('[data-settings-unstored]'), json([threw, store().typography])); store().closeLlmSettings(); full(false); store().updateTypography({ ...store().typography, fontSize: 15 }); store().clearNotice(); await sleep(100);

      /* ---------- each connection has a failure of its own ---------- */
      const c = store().llmConfig; store().updateLlmConfig({ ...c, presets: [...c.presets, { ...mine672(), id: 'second672', name: '二つめ', customPrompts: mine672().customPrompts.map((s) => ({ ...s, id: `${s.id}b` })) }] }); localStorage.setItem(OWN, JSON.stringify({ [pid]: '1', second672: '1' })); store().setSceneGenOpen(false); await sleep(60); await openGen();
      full(true); await tick(q('[data-scene-own]')); await typed672(q('[data-scene-preset]'), 'second672'); await tick(q('[data-scene-own]')); await tick(q('[data-scene-keep-choice]')); const second = !q('[data-scene-keep-choice]') && !q('[data-scene-write]').disabled; await typed672(q('[data-scene-preset]'), pid); ok('going on with one leaves that of the other to be settled', second && !!q('[data-scene-keep-choice]') && q('[data-scene-write]').disabled, json([second, alertSays()])); full(false); store().updateLlmConfig(c); store().setSceneGenOpen(false); await sleep(60);

      /* ---------- who speaks ---------- */
      await openGen(); for (const who of ['a', 'b']) if (!q(`[data-scene-actor="${who}"]`).checked) await tick(q(`[data-scene-actor="${who}"]`));
      await write('アリス「はい」のように微笑んだ。\nアリス「待って。\n\n---\n夜が明けた。\n雨がやんだ。アリス「信じて。\n\n[[SE: bell | 1]]\n今なら行ける」'); ok('each says her own words, and a line between scenes ends them', json(rowText()) === json(['はい', 'のように微笑んだ。', '待って。', '夜が明けた。', '雨がやんだ。', '信じて。今なら行ける']), json(rowText()));
    } finally { full(false); shut(false); }
    store().setSceneGenOpen(false); await sleep(60);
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
