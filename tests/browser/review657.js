// Findings of the independent 6.5.6 reviews through the real screens.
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

    /* ---------- the conversation and the script on screen, and no other ---------- */
    await voiced(VOICES); await newChat(['開始', 'アリス「1」']); await other((s) => { s.messages[0].data = 'よそで直した質問'; }); await ask('続けて');
    ok('a conversation changed in another tab is not sent unseen', held('続けて') && (await inDb()).messages.length === 2 && errorSays('更新されています'), json([asked.length, box().value, store().error])); clean();
    asked.length = 0; await store().regenerateChatMessage(1, 'variant'); ok('nor for another reply', !asked.length && (await inDb()).messages[1].swipes?.length !== 2 && errorSays('更新されています'), store().error ?? ''); clean();
    await store().selectSession(store().activeSession.id); await sleep(80); await ask('続けて'); ok('opened again, it is', asked.length === 1 && askedText().includes('よそで直した質問')); clean();
    await newChat(['一', 'アリス「1」'], ['二', 'アリス「2」']); await other((s) => { s.messages.push({ id: 'later', role: 'user', data: '後から', time: 1 }); }); asked.length = 0; reply = 'アリス「別」'; await store().regenerateChatMessage(1, 'variant'); ok('what was added after a reply does not keep it from another variant', asked.length === 1 && !store().error, json([asked.length, store().error])); clean();

    await newChat(['一', 'アリス「1」']); await store().setChatScript(false); await sleep(80); const goneId = store().activeSession.id, count = await db.sessions.count(); await db.sessions.delete(goneId); await ask('台本なしで');
    ok('a chat deleted in another tab does not begin anew, with a script', held('台本なしで') && (await db.sessions.count()) === count - 1 && errorSays('削除されています'), json([asked.length, box().value, store().error])); clean();

    await four(); await store().setChatScript(false); await sleep(80); await other((s) => { delete s.scriptContextOff; s.scriptContext = { text: '別タブで足した本文', lines: 1, at: 5 }; }); const wasFour = json((await inDb()).messages);
    asked.length = 0; click(await tool(0, '[data-chat-edit]')); setValue(await field('[data-chat-editor] textarea'), '一の直し'); await sleep(40); click(q('[data-chat-resend]')); await sleep(60); click(q('[data-chat-resend-yes]')); await settle();
    ok('sending again throws nothing away for a script that is not on screen', !asked.length && json((await inDb()).messages) === wasFour && q('[data-chat-editor] textarea')?.value === '一の直し' && q('.byobu-chat-shadow > p')?.textContent === '別タブで足した本文' && errorSays('ほかの画面で変わった'), json([asked.length, (await inDb()).messages.length, store().error])); clean();
    reply = 'アリス「直しに」'; (q('[data-chat-resend-yes]') ?? q('[data-chat-resend]'))?.click(); await sleep(60); q('[data-chat-resend-yes]')?.click(); await settle(); ok('once it is shown, it goes', asked.length === 1 && askedText().includes('別タブで足した本文') && texts() === '一の直し|アリス「直しに」' && !q('[data-chat-editor]'), json([asked.length, texts()])); clean();

    /* ---------- a change that failed holds up what comes after it ---------- */
    const failing = async (change) => { const f = failLate(db.sessions); void change(); await f.started(); const going = ask('次へ'); await waitFor(() => store().chatGenerating, 'it waits'); f.release(); await going; };
    await four(); await failing(() => store().setChatScript(false)); ok('a script that could not be taken out is not sent', held('次へ') && errorSays('直前の変更') && !!store().activeSession.scriptContext, json([asked.length, box().value, store().error])); clean();
    await failing(() => store().deleteChatMessage(0)); ok('nor a message that could not be deleted', held('次へ') && errorSays('直前の変更') && msgs().length === 4, json([asked.length, box().value, store().error])); clean();
    await ask('次へ'); ok('asked for again, it goes', asked.length === 1 && msgs().length === 6, json([asked.length, texts(), store().error, box().value])); clean();
    void store().deleteChatMessage(0); void store().deleteChatMessage(0); await ask('二度押し'); ok('a deletion pressed twice is no failure', asked.length === 1 && !store().error, json([asked.length, store().error])); clean();

    /* ---------- a script engine at work: one thing is asked for at a time ---------- */
    let late = 0, entered = 0; const { byobuEngineClient } = await import('/src/core/byobuEngineClient.ts'); const { setEngineExecConsent, hashLuaSource } = await import('/src/core/byobuEngineProtocol.ts');
    const nativeHook = byobuEngineClient.callHook.bind(byobuEngineClient); byobuEngineClient.callHook = async (h, ...a) => { const r = await nativeHook(h, ...a); if (h === 'on_reply') { entered += 1; if (late) await sleep(late); } return r; };
    await voiced(VOICES, (rec) => { rec.card.data.extensions.byobuEngine = { api: 1, lua: 'function on_reply(ctx)\n return { text = (string.gsub(ctx.text or "", "☆", "")) }\nend' }; }); setEngineExecConsent('bd', true, undefined, hashLuaSource(store().activeCartridge.card.data.extensions.byobuEngine.lua));
    const busy = async () => { late = 0; await newChat(['秘密の話', 'アリス「1」']); await sleep(300); late = 800; entered = 0; reply = 'アリス「2☆」'; await store().sendChatMessage('二', null); await waitFor(() => entered, 'hook'); asked.length = 0; reply = 'アリス「3」'; };
    await busy(); let again = store().regenerateChatMessage(3, 'variant'); await sleep(40); const shownBusy = store().chatGenerating; const cut = await store().deleteChatMessage(0); const sent = await store().sendChatMessage('割り込み', null); await again; await settle(); await sleep(900);
    ok('while another reply is waited for, nothing else is changed or sent', shownBusy && !cut && !sent && asked.length === 1 && askedText().includes('秘密の話') && msgs().length === 4 && msgs()[3].swipes.join() === 'アリス「2」,アリス「3」' && await same(), json([shownBusy, cut, sent, asked.length, texts(), msgs()[3]?.swipes]));
    await busy(); void store().deleteChatMessage(0); again = store().regenerateChatMessage(3, 'variant'); await again; await settle(); await sleep(900); ok('a message deleted just before is not in what another reply is asked for with', asked.length === 1 && !askedText().includes('秘密の話') && msgs().length === 3 && await same(), json([asked.length, texts()]));
    await busy(); again = store().regenerateChatMessage(3, 'variant'); await sleep(40); store().abortChatGeneration(); await again; await sleep(1000); ok('it can be stopped while it waits', !asked.length && !store().chatGenerating && !store().error && msgs()[3].swipes.length === 1);
    await busy(); again = store().editChatMessage(2, '二の直し', true); await sleep(40); const between = await store().sendChatMessage('割り込み', null); await again; await settle(); await sleep(900); ok('a message sent again gets its answer before anything else is sent', !between && asked.length === 1 && texts() === '秘密の話|アリス「1」|二の直し|アリス「3」' && await same(), json([between, asked.length, texts()]));
    await busy(); again = store().editChatMessage(2, '二の直し', true); await sleep(40); store().abortChatGeneration(); const kept = await again; await sleep(1000); ok('stopped before that, nothing is thrown away', !kept && !asked.length && msgs().length === 4 && msgs()[2].data === '二' && await same(), json([kept, asked.length, texts()]));
    late = 0; byobuEngineClient.callHook = nativeHook; setEngineExecConsent('bd', false); clean();

    /* ---------- settings: what is on screen is what is used ---------- */
    const win = () => q('.llm-settings-window'), tab = (n) => q(`[data-llm-tab="${n}"]`), openTab = async (n) => { store().openLlmSettings(); await waitFor(win, 'settings'); click(tab(n)); await sleep(120); };
    const rule = (enabled) => ({ id: 'r1', name: '伏せる', enabled, pattern: SECRET, replacement: MASK, flags: 'g', scopes: ['input'], order: 10 });
    const memCfg = store().memoryConfig; await voiced(VOICES, (rec) => { rec.card.data.extensions.byobuRegex = [rule(false)]; }); await newChat([`${SECRET}の話`, 'アリス「1」'], ['二', 'アリス「2」'], ['三', 'アリス「3」']); await openTab('memory');
    db.cartridges.put = () => Promise.reject(Error('disk full')); void store().saveWorkRegex({ patchItem: { id: 'r1', patch: { enabled: true } } }).catch(() => {}); await sleep(80); asked.length = 0; reply = JSON.stringify({ summary: '要約', keywords: [] }); let summed = await store().summarizeSessionMemory(true); ok('no summary is made with a rule that is not saved', !summed.ok && !asked.length && summed.error.includes('要約していません'), json([summed, asked.length]));
    delete db.cartridges.put; summed = await store().summarizeSessionMemory(true); ok('once it is, the summary is made with it', summed.ok && asked.length === 1 && askedText().includes(MASK) && !askedText().includes(SECRET), json([summed, askedText().slice(-200)])); clean();

    store().updateMemoryConfig({ ...memCfg, enabled: true }); await newChat(['一', 'アリス「1」']); await store().updateSessionMemory({ createChunk: { id: 'memo', summary: '消したいメモ', keywords: [], importance: 5, pinned: true, fromIndex: 2, toIndex: 2, createdAt: 1 } }); await field('[data-memory-chunk] textarea');
    const panel = () => q('#llm-panel-memory').textContent, realConfirm = window.confirm; window.confirm = () => true; failOnce(db.sessions); qa('#llm-panel-memory button').find((b) => /全消去/.test(b.textContent))?.click(); await sleep(300);
    ok('a memory that could not be cleared stays on screen', q('[data-memory-chunk] textarea')?.value === '消したいメモ' && !panel().includes('消去しました') && panel().includes('disk full'), panel().slice(-200)); await shoot('memory-kept');
    qa('#llm-panel-memory button').find((b) => /全消去/.test(b.textContent))?.click(); await sleep(300); reply = 'アリス「2」'; await ask('次'); ok('once it is cleared, it says so, and nothing of it is sent', !q('[data-memory-chunk]') && panel().includes('消去しました') && asked.length === 1 && !askedText().includes('消したいメモ'), json([panel().slice(-120), asked.length])); window.confirm = realConfirm; store().updateMemoryConfig(memCfg); clean();

    await voiced(VOICES, (rec) => { rec.card.data.extensions.byobuRegex = [{ ...rule(true), id: 'old', name: '前からの', pattern: 'x' }]; }); await newChat(['一', 'アリス「1」']); await openTab('regex'); const rulesInDb = async () => (await db.cartridges.get('bd')).card.data.extensions.byobuRegex.map((r) => r.pattern); const before = await rulesInDb();
    const disk = failLate(db.cartridges, realCart); const made = store().saveWorkRegex({ createItem: { ...rule(true), id: 'new', pattern: '' } }).catch(() => {}); await disk.started(); const typed = store().saveWorkRegex({ patchItem: { id: 'new', patch: { pattern: SECRET } } }).catch(() => {}); await sleep(30); disk.release(); await made; await typed; await ask(SECRET);
    ok('a new rule whose first write failed is not lost', before.length === 1 && (await rulesInDb()).join() === `x,${SECRET}` && asked.length === 1 && askedText().includes(MASK) && !askedText().includes(SECRET), json([await rulesInDb(), askedText().slice(-80)])); clean();

    await voiced(VOICES, (rec) => { rec.card.data.extensions.byobuLore = [{ id: 'l1', name: '合言葉', keys: [], content: SECRET, enabled: true, constant: true }]; }); await newChat(['一', 'アリス「1」']); await openTab('lorebook'); const onOff = () => field('[data-lore-entry] .llm-slot-head input[type=checkbox]');
    db.cartridges.put = () => Promise.reject(Error('disk full')); (await onOff()).click(); await sleep(500); const note = q('[data-prompt-unsaved]'); await shoot('retry'); await shoot('320x700-retry'); q('[data-prompt-discard]')?.click(); await sleep(80); const reverted = (await onOff()).checked; delete db.cartridges.put; await ask('次'); ok('a change that cannot be saved can be dropped', !!note && reverted && !q('[data-prompt-unsaved]') && asked.length === 1 && askedText().includes(SECRET), json([!!note, reverted, asked.length])); clean();
    failOnce(db.cartridges); (await onOff()).click(); await sleep(500); q('[data-prompt-retry]')?.click(); await sleep(200); ok('or saved again at once', !q('[data-prompt-unsaved]') && !q('.llm-settings-error') && (await db.cartridges.get('bd')).card.data.extensions.byobuLore[0].enabled === false && !(await onOff()).checked); store().closeLlmSettings(); await sleep(80);

    /* ---------- where the AI began to read ---------- */
    const goodPreset = store().llmConfig.presets[0]; const preset = (more) => store().updateLlmConfig({ ...store().llmConfig, presets: [{ ...goodPreset, ...more }] }); const mark = () => q('[data-sent-from]')?.nextElementSibling?.textContent ?? '';
    store().updateLlmConfig({ ...store().llmConfig, scriptContext: false }); await voiced(VOICES); preset({ maxContextTokens: 8192 }); await newChat(); for (let i = 1; i <= 8; i += 1) await say(`質問${i}` + 'あ'.repeat(260), `アリス「${i}」`); const none = !q('[data-sent-from]'); preset({ maxContextTokens: 1024 }); reply = 'アリス「短く」'; await store().regenerateChatMessage(15, 'variant'); await sleep(100); const some = mark(); await store().swipeChatMessage(15, -1); await sleep(100); const gone = !q('[data-sent-from]'); await store().swipeChatMessage(15, 1); await sleep(100);
    ok('the mark in the conversation belongs to the variant shown', none && /質問[2-8]/.test(some) && gone && mark() === some, json([none, some.slice(0, 12), gone, mark().slice(0, 12)])); await store().swipeChatMessage(15, 1); preset({}); store().updateLlmConfig({ ...store().llmConfig, scriptContext: true }); clean();

    /* ---------- works read by an earlier version ---------- */
    const { parseAndStoreCharx } = await import('/src/core/charxParser.ts'), { assetResolver } = await import('/src/core/assetResolver.ts');
    const pack = async (answer = true, meanwhile = null) => {
      const { packAudio } = await import('/src/core/packAudio.ts'); let error = null; const files = [], said = []; let zipped = null; const realClick = HTMLAnchorElement.prototype.click, askUser = window.confirm, mk = URL.createObjectURL;
      HTMLAnchorElement.prototype.click = function () { if (this.download) files.push(this.download); else realClick.call(this); }; window.confirm = (m) => { said.push(m); return answer; }; URL.createObjectURL = (b) => { if (b.size > 3000 && !/^(image|audio)/.test(b.type)) zipped = b; return mk.call(URL, b); };
      try {
        const going = packAudio(store().activeCartridge, () => {}).catch((e) => { error = e; });
        const goOn = await Promise.race([waitFor(() => qa('dialog button,[role=dialog] button').find((b) => /書き出す/.test(b.textContent) && !b.disabled), 'pack dialog'), going]); if (goOn) { if (meanwhile) await meanwhile(); click(goOn); } await going;
      } finally { HTMLAnchorElement.prototype.click = realClick; window.confirm = askUser; URL.createObjectURL = mk; }
      const out = zipped && files.length ? await parseAndStoreCharx(new File([zipped], 'out.charx')) : null; return { files: files.length, error: error?.message ?? '', said, names: out ? (await db.assets.where('cartridgeId').equals(out.id).toArray()).map((a) => a.name) : [] };
    };
    const work = async (change) => { await voiced(VOICES, (rec) => { const e = rec.card.data.extensions; e.byobuWorld.boards = []; e.byobuWorld.scenes = []; e.byobu.lines.forEach((l) => { delete l.backdrop; l.audioParts = ['voice.wav']; });
      rec.card.data.assets = [...Object.keys(COLORS), ...Object.keys(HANDS), 'alice', 'bob', 'voice.wav'].map((name) => ({ name, uri: `embeded://assets/${name}`, type: 'x', ext: /wav/.test(name) ? 'wav' : 'png' })).concat({ name: 'inn-alias', uri: 'embedded://inn', type: 'x', ext: 'png' }); e.risuai = { ...e.risuai, additionalAssets: [['voice-alias', './assets/voice.wav', 'wav']] }; change(e.byobu); }); await assetResolver.refresh('bd'); };
    const rowNames = async () => (await db.assets.where('cartridgeId').equals('bd').toArray()).map((a) => a.name);
    await work((b) => { b.background = 'inn-alias'; b.lines.forEach((l) => { l.audioParts = ['voice-alias']; }); }); const filled = await rowNames(); store().setChatMode(false); await sleep(300);
    ok('a second name gets its material when the work is opened', filled.includes('inn-alias') && filled.includes('voice-alias') && (await db.cartridges.get('bd')).assetCount === filled.length && assetResolver.hasExact('voice-alias'), json(filled));
    ok('so the voices are there, and the work can be exported', !document.body.textContent.includes('同梱音声が不足しています') && !!q('[data-pack]'), json([!!q('[data-pack]')]));
    let packed = await pack(); ok('with both of them', packed.files === 1 && packed.names.includes('inn-alias') && packed.names.includes('voice-alias') && !packed.said.length, json(packed)); await store().selectCartridge('bd'); ok('it is done once', (await rowNames()).length === filled.length);
    // As if there had been no room for it.
    const without = async () => { await db.assets.delete(['bd', 'inn-alias']); const rec = await db.cartridges.get('bd'); await db.cartridges.put({ ...rec, assetCount: rec.assetCount - 1 }); await assetResolver.refresh('bd'); };
    await without(); packed = await pack(); ok('without room for it, the export still has it', packed.files === 1 && packed.names.includes('inn-alias'), json(packed));
    const other2 = await db.assets.get(['bd', 'night']); packed = await pack(true, () => db.assets.put({ ...other2, name: 'inn-alias' })); ok('a picture put in under that name meanwhile stops the export', !packed.files && packed.error.includes('inn-alias') && packed.error.includes('変更された'), json(packed));
    await work((b) => { b.cast.a.outfits = { 制服: 'no-dress' }; b.cast.a.expressions.text = 'inn-alias'; }); ok('an expression may be called "text"', (await rowNames()).includes('inn-alias')); packed = await pack(false); ok('a missing costume is named, too', !packed.files && packed.said.length === 1 && packed.said[0].includes('アリス：no-dress') && !packed.said[0].includes('inn-alias'), json(packed));
    await work((b) => { b.background = 'inn'; }); const inn = await db.assets.get(['bd', 'inn']); await db.assets.put({ ...inn, mime: 'application/octet-stream', blob: new Blob([await inn.blob.arrayBuffer()], { type: 'application/octet-stream' }) }); packed = await pack(); ok('a picture whose type was not known is not called missing', packed.files === 1 && !packed.said.length, json(packed));
    await work((b) => { b.cast.a.name = 'inn-alias'; b.lines[0].text = 'inn-alias'; }); ok('not for a name that only sounds like it', !(await rowNames()).includes('inn-alias'));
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
