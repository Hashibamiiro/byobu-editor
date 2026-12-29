// Findings of the independent 6.5.3 reviews, and the settings of the LLM as a window, through the real screens.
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

    /* ---------- another tab has changed what would be lost ---------- */
    await voiced(); await four(); click(await tool(0, '[data-chat-delete]')); await sleep(40); await other((s) => { s.messages[3].data = '別タブで直した'; s.messages[3].swipes = ['別タブで直した']; }); click(q('[data-chat-delete-rest]')); await refused();
    ok('what another tab has corrected is not deleted unseen', said0 && (await inDb()).messages.length === 4 && (await inDb()).messages[3].data === '別タブで直した');
    await four(); click(await tool(0, '[data-chat-edit]')); setValue(await waitFor(() => q('[data-chat-editor] textarea'), 'editor'), '一の直し'); await sleep(40); click(q('[data-chat-resend]')); await sleep(60); await other((s) => { s.messages[3].swipes.push('別タブの候補'); }); asked.length = 0; click(q('[data-chat-resend-yes]')); await refused(); await settledSend();
    ok('nor a variant it has added, and nothing is sent', said0 && (await inDb()).messages[3].swipes.length === 2 && (await inDb()).messages[0].data === '一' && !asked.length);

    /* ---------- sending again, and leaving meanwhile ---------- */
    /** Holds the chat list back that is read once a change has been written. */
    const slowList = () => {
      let open; const gate = new Promise((r) => { open = r; }), real = db.sessions.where; let waiting = false;
      db.sessions.where = function (...a) {
        const clause = real.apply(this, a), equals = clause.equals.bind(clause);
        clause.equals = (v) => { const rows = equals(v), sort = rows.sortBy.bind(rows); rows.sortBy = async (k) => { const list = await sort(k); waiting = true; await gate; return list; }; return rows; };
        return clause;
      };
      return { reached: () => waitFor(() => waiting, 'written'), release: () => { db.sessions.where = real; open(); } };
    };
    await newChat(['B', 'アリス「b」']); await store().deleteChatMessage(1); const chatB = store().activeSession.id; await sleep(1100); await four(); const chatA = store().activeSession.id;
    asked.length = 0; let list = slowList(); const resending = store().editChatMessage(2, '二の直し', true); await list.reached(); await store().selectSession(chatB); list.release(); await resending; await settledSend();
    ok('sent again and then left, nothing is asked in the other chat', !asked.length && msgs().length === 1 && (await db.sessions.get(chatB)).messages.length === 1 && (await db.sessions.get(chatA)).messages.map((m) => m.data).join('|') === '一|アリス「1」|二の直し', json([asked.length, texts()]));
    await store().selectSession(chatA); await sleep(80); list = slowList(); const branching = store().branchChat(1); await list.reached(); await store().selectSession(chatB); list.release(); const made0 = await branching; await sleep(100); ok('a branch made meanwhile does not pull the reader away', store().activeSession.id === chatB && !!(await db.sessions.get(made0)));

    const vault = await import('/src/core/secretVault.ts'); await four(); vault.setSessionSecret('mock', 'k', location.origin); await vault.saveEncryptedVault('pass1234'); vault.lockVault(); asked.length = 0;
    ok('with the keys locked, sending again deletes nothing', !(await store().editChatMessage(0, '一の直し', true)) && msgs().length === 4 && msgs()[0].data === '一' && store().error?.includes('ロック') && !asked.length, json([texts(), store().error])); vault.destroyEncryptedVault(); store().clearNotice();

    /* ---------- answers and continuations belong to what is on screen ---------- */
    await newChat(['一', 'アリス「1」'], ['二', 'アリス「2」']); await store().deleteChatMessage(3); await sleep(60); await other((s) => { s.messages[2].data = 'Bの本文'; }); asked.length = 0; click(q('[data-chat-answer]')); await refused(); await settledSend(); ok('no answer to a text that is not on screen', said0 && !asked.length && (await inDb()).messages.length === 3);
    await newChat(['一', 'アリス「途中', 'length']); await other((s) => { s.messages[0].data = 'Bの本文'; }); asked.length = 0; click(q('[data-chat-continue]')); await refused(); await settledSend(); ok('nor a continuation', said0 && !asked.length && (await inDb()).messages[1].swipes.length === 1);
    let go; const gated = () => { llmGate = new Promise((r) => { go = r; }); }; const letGo = () => { go(); llmGate = null; };
    await newChat(['茶', 'アリス「途中', 'length']); gated(); asked.length = 0; reply = 'の続き」'; click(q('[data-chat-continue]')); await waitFor(() => asked.length, 'asked'); await other((s) => { s.messages[0].data = '水'; }); letGo(); await refused(); await settledSend(); ok('changed while it was being written, the reply is not kept', said0 && json((await inDb()).messages.map((m) => m.data)) === json(['水', 'アリス「途中']) && (await inDb()).messages[1].swipes.length === 1);
    await newChat(['茶', 'アリス「a」'], ['次', 'アリス「b」']); await store().deleteChatMessage(3); await sleep(60); gated(); asked.length = 0; reply = 'アリス「c」'; click(q('[data-chat-answer]')); await waitFor(() => asked.length, 'asked 2'); await other((s) => { s.messages[1].data = '直した'; }); letGo(); await refused(); await settledSend(); ok('the same for an answer', said0 && (await inDb()).messages.length === 3);

    /* ---------- where the text goes on ---------- */
    await newChat(['話して', '彼女は窓の外を見た\n', 'length']); reply = '風が吹いていた。'; click(q('[data-chat-continue]')); await settledSend(); ok('the line that had just ended stays one', msgs()[1].data === '彼女は窓の外を見た\n風が吹いていた。' && await same(), json(msgs()[1].data));
    await newChat(['話して', '窓の外は雨だ', 'length']); reply = 'アリス「おはよう」'; click(q('[data-chat-continue]')); await settledSend(); ok('a character who speaks gets a line', bubbles()[1].querySelectorAll('.byobu-chat-line-row').length === 2 && bubbles()[1].textContent.includes('アリス「おはよう」'), bubbles()[1].textContent);
    await newChat(['話して', 'アリス「今日は', 'length']); reply = 'アリス「今日は'; click(q('[data-chat-continue]')); await settledSend(); ok('with nothing more to say it stays as it was, and says so', msgs()[1].swipes.length === 1 && !!q('[data-chat-cut]') && store().notice === '続きはありませんでした。', json([msgs()[1], store().notice])); store().clearNotice();

    /* ---------- a script engine that counts ---------- */
    const { setEngineExecConsent, hashLuaSource } = await import('/src/core/byobuEngineProtocol.ts');
    const lua = 'function on_reply(ctx)\n local n = 0\n for _ in string.gmatch(ctx.text or "", "★") do n = n + 1 end\n local had = (ctx.state.vars or {}).stars or 0\n return { text = (string.gsub(ctx.text or "", "☆", "")), state = { vars = { stars = had + n }, flags = { met = true } } }\nend';
    await voiced(VOICES, (rec) => { const e = rec.card.data.extensions; e.byobuEngine = { api: 1, lua }; }); setEngineExecConsent('bd', true, undefined, hashLuaSource(store().activeCartridge.card.data.extensions.byobuEngine?.lua ?? lua));
    const stars = () => store().worldVars.stars; const counted = (n) => waitFor(() => stars() === n, `stars ${n} (${stars()}, ${store().engineError})`, 8000);
    await newChat(['話して', 'アリス「一★つ☆', 'length']); await counted(1); await sleep(200); reply = 'め★☆」'; click(q('[data-chat-continue]')); await settledSend(); await waitFor(() => stars() !== 1, 'counted on', 8000); await sleep(200);
    ok('it counts what is new only, and the beginning stays', stars() === 2 && msgs()[1].stageSnapshots[1].flags?.met === true && msgs()[1].data === 'アリス「一★つめ★」' && await same(), json([stars(), msgs()[1]])); setEngineExecConsent('bd', false);

    /* ---------- one message less ---------- */
    await voiced(); await talk(); await say('宿だね', 'アリス「うん」'); reply = 'アリス「着いた」'; await store().sendChatMessage('森へ行く', { workId: 'bd', sessionId: store().activeSession.id, ...woods, label: '森', locationId: 'woods' }); await settledSend(); await say('静かだ', 'アリス「ええ」'); const shownBefore = [store().worldLocationId, await settled('forest')];
    click(await tool(2, '[data-chat-delete]')); await sleep(40); click(q('[data-chat-delete-one]')); await waitFor(() => msgs().length === 5, 'one less'); await sleep(200); ok('the place it was sent with stays, as the talk goes on there', json(shownBefore) === '["woods",true]' && store().worldLocationId === 'woods' && await settled('forest') && await same(), json([shownBefore, store().worldLocationId, layers()]));
    window.__hold = '390x844'; await sleep(500); click(await tool(3, '[data-chat-edit]')); await waitFor(() => q('[data-chat-editor]'), 'editor'); await store().deleteChatMessage(2, true); await sleep(150); ok('deleted while its text is open, it leaves the chat usable', !q('.byobu-chat-mode-wrap[data-editing]') && getComputedStyle(q('.byobu-chat-composer')).display !== 'none', texts()); window.__hold = ''; await sleep(400);
    seconds = 3; store().updateLlmConfig({ ...store().llmConfig, autoSpeak: true }); await say('話して', 'アリス「長い話」'); await waitFor(() => heardTts().some((h) => live.has(h)) || live.size, 'reading'); await store().deleteChatMessage(msgs().length - 1); await sleep(120); ok('a deleted message is not read any further', !live.size && !useChatVoice.getState().now); store().updateLlmConfig({ ...store().llmConfig, autoSpeak: false }); seconds = 0.6; live.clear();

    /* ---------- a scene beside a line whose sound awaits a check ---------- */
        const stage = (index, extra) => ({ index, label: `段階${index}`, image: 'alice', text: `段階${index}の文`, autoNext: index < 3, autoNextDelayMs: 900, ...extra });
    const auto = async (first) => {
      await voiced(VOICES, (rec) => { rec.sceneManifest = { version: 1, scenes: [{ id: 'sc', charId: 'a', label: '場面', stages: [stage(1, first), stage(2, { audio: 'v-win' }), stage(3, { audio: 'v-lose' })] }] }; });
      assetResolver.invalidate(); await assetResolver.refresh('bd'); const s = store().activeCartridge.sceneManifest.scenes[0].stages[0]; forget();
      store().confirmScene({ slot: 1, charId: 'a', position: '場面', progress: s.label, asset: s.image, text: s.text, audio: s.audio, ttsText: s.ttsText, autoNext: true, autoNextDelayMs: 900, sceneId: 'sc', stageIndex: 1 });
    };
    const at = () => store().sceneConfirmed?.stageIndex;
await auto({ audio: 'v-win' }); store().clearScene(); await sleep(100); const pendingLine = (rec) => { rec.card.data.extensions.byobu.lines[1].voiceReview = { status: 'pending', previousText: '前の文', previousSpeaker: 'b' }; };
    await voiced(VOICES, (rec) => { pendingLine(rec); rec.sceneManifest = { version: 1, scenes: [{ id: 'sc', charId: 'a', label: '場面', stages: [stage(1, { audio: 'v-win', autoNext: false })] }] }; }); assetResolver.invalidate(); await assetResolver.refresh('bd'); forget(); store().clearNotice(); store().confirmScene({ slot: 1, charId: 'a', position: '場面', progress: '段階1', asset: 'alice', text: '', audio: 'v-win', sceneId: 'sc', stageIndex: 1 }); await sleep(500);
    ok('its sound is not held back by that of the line', names() === 'actorWin' && !store().notice?.includes('行目'), json([names(), store().notice])); store().clearScene(); await hush();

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
let made; const known = async () => { assetResolver.invalidate(); await assetResolver.refresh('bd'); };
    const declare = (extra) => change((e, rec) => { rec.card.data.assets = [...Object.keys(COLORS), 'alice', 'bob', 'voice.wav', ...extra].map((name) => ({ name, uri: `embeded://assets/${name}`, type: 'x', ext: 'png' })); });
    await plain(); await declare(['voice-alias'])(); await store().closeCartridge(); await store().selectCartridge('bd'); made = await pack(); ok('a second name of the same file does not stop it', made[0] === 1, json(made));
    await plain(); await declare([])(); await db.assets.delete(['bd', 'lit']); await change((e, rec) => { rec.assetCount -= 1; })(); await store().closeCartridge(); await store().selectCartridge('bd'); made = await pack(); ok('nor an unused material that is in the trash', made[0] === 1, json(made));
    await plain(); await known(); await db.assets.delete(['bd', 'lit']); await db.assets.put({ cartridgeId: 'bd', name: 'new.wav', mime: 'audio/wav', blob: wav(0.3) }); made = await pack(); ok('one deleted in another tab does, by name, even when another was added', made[0] === 0 && made[1].includes('「lit」'), json(made));
    await plain(); made = await pack({ meanwhile: change((e) => { e.byobuWorld.rosterNotes = {}; }) }); ok('an empty roster changes nothing', made[0] === 1, json(made));

    /* ---------- the settings as a window ---------- */
    const win = () => q('.llm-settings-window'), rect = () => win().getBoundingClientRect(), head = () => win().querySelector('.byobu-floating-head').getBoundingClientRect(), tabs = ['connection', 'prompts', 'persona', 'lorebook', 'regex', 'memory', 'typography'], tab = (n) => q(`[data-llm-tab="${n}"]`);
    const visible = (el) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2)); };
    const drag = async (dx, dy) => { const el = win().querySelector('.byobu-floating-title'), r = el.getBoundingClientRect(), x = r.left + 8, y = r.top + 8, at = (type, cx, cy) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, button: 0, buttons: 1, clientX: cx, clientY: cy })); const cap = Element.prototype.setPointerCapture; Element.prototype.setPointerCapture = () => {}; at('pointerdown', x, y); at('pointermove', x + dx, y + dy); at('pointerup', x + dx, y + dy); Element.prototype.setPointerCapture = cap; await sleep(80); };
    const walk = async () => { q('.llm-settings-body').scrollTop = 0; const seen = []; for (const n of [...tabs, 'connection']) { click(tab(n)); await sleep(60); const h = head(), r = rect(); seen.push({ n, at: [h.top, h.left, h.width].map(Math.round).join(), low: r.bottom <= innerHeight + 1, body: Math.round(q('.llm-settings-body').getBoundingClientRect().height), top: q('.llm-settings-body').scrollTop }); q('.llm-settings-body').scrollTop = 400; } return seen; };
    const steady = (seen) => new Set(seen.map((x) => x.at)).size === 1 && seen.every((x) => x.low && x.top === 0 && x.body > 60);
    const openIt = async () => { click(q('.byobu-chat-preset-pill')); await waitFor(win, 'settings'); await sleep(120); };
    await voiced(); await newChat(['一', 'アリス「1」']); const firstChat = store().activeSession.id; await openIt(); let seen = await walk(); ok('its title bar stays where it is from tab to tab', steady(seen), json(seen)); await shoot('window');
    ok('the chat beside it can be used', !q('.byobu-left [inert]') && !q('.llm-settings-shade') && visible(win().querySelector('[aria-label="閉じる"]')));
    await drag(140, 260); const moved = head(); seen = await walk(); ok('nor does it move once it has been put elsewhere', moved.top > 200 && steady(seen), json(seen)); await shoot('window-moved');
    await drag(0, 5000); seen = await walk(); ok('at the very bottom there is still room for its content', steady(seen) && innerHeight - head().top >= 240, json([seen, head().top])); await shoot('window-low');
    const field = () => q('[data-llm-field="name"]'); setValue(field(), '書きかけ'); click(win().querySelector('[aria-label="最小化"]')); await sleep(80); const small = rect(); ok('made small, only its title is left', small.height < 60 && !visible(win().querySelector('.llm-settings-body'))); await drag(0, 5000); const down = head().top;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); await sleep(80); ok('Escape then leaves it alone', !!win()); click(win().querySelector('[aria-label="展開"]')); await sleep(80); ok('opened again it has room, and what was typed', head().top < down && innerHeight - head().top >= 240 && rect().bottom <= innerHeight && field().value === '書きかけ', json([head().top, down]));
    click(win().querySelector('[aria-label="最小化"]')); await sleep(60); await openIt(); ok('asked for again, it comes back from its title', !win().classList.contains('byobu-floating-pane--min')); click(win().querySelector('[aria-label="位置を戻す"]')); await sleep(80); ok('and its place can be reset', head().top < 40 && !win().querySelector('[aria-label="位置を戻す"]'));
    click(tab('memory')); await sleep(60); await talk(); await sleep(150); ok('the memory it shows is that of the chat now open', store().activeSession.id !== firstChat && win().textContent.includes(store().activeSession.title)); await say('窓を開けたまま', 'アリス「どうぞ」'); ok('a message can be sent while it is open', msgs().length === 2 && !!win());
    store().setImageGenOpen(true); await waitFor(() => q('[data-image-gen-modal]'), 'studio'); await sleep(100); store().openLlmSettings(); await sleep(100); const esc = () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); return sleep(100); }; await esc(); ok('Escape closes the front window first', !win() && !!q('[data-image-gen-modal]')); await esc(); ok('and then the other', !q('[data-image-gen-modal]'));
    q('.byobu-chat-preset-pill').focus(); await openIt(); ok('the focus goes into it', win().contains(document.activeElement)); await esc(); await waitFor(() => document.activeElement === q('.byobu-chat-preset-pill'), 'the focus back', 5000).catch(() => {}); ok('and back', !win() && document.activeElement === q('.byobu-chat-preset-pill'), document.activeElement?.outerHTML.slice(0, 80));
    store().setOverlayMode('settings'); await waitFor(() => q('[data-open-llm-settings]'), 'general settings'); click(q('[data-open-llm-settings]')); await waitFor(win, 'from the general settings'); await sleep(80); ok('it opens from the general settings, which close', !q('.settings-shade') && !store().overlayMode); await store().closeCartridge(); await sleep(100); ok('it goes with the work', !win() && !store().llmSettings);
    await voiced(); await newChat(['一', 'アリス「1」']);
    for (const size of ['320x700', '360x740', '390x844', '844x390', '932x430']) { window.__hold = size; await sleep(700); store().openLlmSettings(); await waitFor(win, 'on a phone'); await sleep(150); seen = await walk(); const r = rect(); ok(`steady at ${size}`, steady(seen) && r.left >= 0 && r.right <= innerWidth && ['閉じる', '最小化'].every((l) => visible(win().querySelector(`[aria-label="${l}"]`))) && document.documentElement.scrollWidth <= innerWidth, json([seen, r.left, r.right, innerWidth])); window.__shot = `window-${size.replace('x', '_')}`; await waitFor(() => !window.__shot, 'shot'); await drag(0, 90); seen = await walk(); ok(`and moved at ${size}`, steady(seen), json(seen)); store().closeLlmSettings(); await sleep(60); }
    window.__hold = ''; await sleep(400);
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
