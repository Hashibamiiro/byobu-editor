// Findings of the independent 6.4.8 reviews, reactions to a game in the chat, and the play buttons of replies, through the real screens.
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
    /* ---------- reading a reply aloud ---------- */
    let speechGate = null, spoken = [], seconds = 1.2, broken = false;
    window.fetch = async (input, init) => {
      if (!String(input?.url ?? input).includes('/audio/speech')) return realTts(input, init);
      spoken.push(JSON.parse(init.body).input);
      if (speechGate) await speechGate;
      if (broken) return new Response('no', { status: 500 });
      return new Response(await wav(seconds).arrayBuffer(), { status: 200, headers: { 'Content-Type': 'audio/wav' } });
    };
    const marks = () => qa('.byobu-chat-line-play').map((e) => e.textContent.trim()).join('');
    const lineBtn = (i) => qa('.byobu-chat-line-play')[i];
    const say = async (text, answer) => { reply = answer; setValue(box(), text); await sleep(40); const n = users().length; send(); await waitFor(() => users().length === n + 1, 'said'); await settledSend(); };
    await chat(); await say('話して', 'アリス「おはよう」\nボブ「やあ」\n雪が降る。\nアリス「寒いね」');
    ok('lines not made yet say so, as in the script', marks().startsWith('🔊🔊'), marks());
    let openGate; speechGate = new Promise((r) => { openGate = r; });
    click(lineBtn(0)); await sleep(150);
    ok('while its voice is made, the line waits', lineBtn(0).textContent.trim() === '⏳' && lineBtn(0).dataset.chatVoice === 'loading', marks());
    speechGate = null; openGate(); await waitFor(() => lineBtn(0).textContent.trim() === '■', 'playing');
    ok('while it is read, it can be stopped', lineBtn(0).getAttribute('aria-label').includes('再生中') && qa('[data-chat-voice=playing]').length === 1, marks()); await shoot('chat-voice');
    await waitFor(() => lineBtn(0).textContent.trim() === '▶', 'ended'); ok('afterwards it is ready', true);
    await waitFor(() => lineBtn(1).textContent.trim() === '▶', 'prefetched');
    click(lineBtn(1)); await waitFor(() => lineBtn(1).textContent.trim() === '■', 'second'); click(lineBtn(1)); await sleep(80);
    ok('pressed again, it stops', lineBtn(1).textContent.trim() === '▶' && !qa('[data-chat-voice=playing]').length, marks());
    click(lineBtn(0)); await waitFor(() => lineBtn(0).textContent.trim() === '■', 'first again'); click(lineBtn(1)); await waitFor(() => lineBtn(1).textContent.trim() === '■', 'moved');
    ok('another line takes over', lineBtn(0).textContent.trim() === '▶', marks());
    const { ttsClient } = await import('/src/core/ttsClient.ts'); ttsClient.cancelTurn(true); await sleep(60);
    ok('stopped from elsewhere, no sign is left behind', !qa('[data-chat-voice=playing],[data-chat-voice=loading]').length, marks());
    broken = true; await say('もう一度', 'アリス「失敗する声」'); const last = () => qa('.byobu-chat-line-play').at(-1); click(last()); await waitFor(() => last().textContent.trim() === '⚠', 'warning');
    ok('a voice that failed is marked', last().title.length > 0 && !!store().notice, String(store().notice)); broken = false; seconds = 0.5;
    store().updateLlmConfig({ ...store().llmConfig, autoSpeak: true }); reply = 'アリス「自動いち」\nボブ「自動に」'; setValue(box(), '自動'); await sleep(40); send();
    const seen = new Set(); const end = Date.now() + 9000; let stopped = false;
    while (Date.now() < end && !(seen.size === 2 && !qa('[data-chat-voice=playing],[data-chat-voice=loading]').length)) { qa('[data-chat-voice=playing]').forEach((e) => seen.add(e.getAttribute('aria-label'))); await sleep(30); }
    ok('read automatically, each line shows its turn', seen.size === 2 && [...seen][0].includes('アリス') && [...seen][1].includes('ボブ'), json([...seen])); void stopped;
    store().updateLlmConfig({ ...store().llmConfig, autoSpeak: false }); reply = '「わかった」';

    /* ---------- a message that could not be saved ---------- */
    const lost = async (go) => {
      await chat(); const A = store().activeSession.id; await store().createChatSession('other'); await store().selectSession(A); await sleep(80);
      const slow = slowPut(); setValue(box(), '前のチャットの文'); await sleep(40); send(); await slow.started();
      const going = go(A); await sleep(60); slow.release(true); await going; await sleep(400);
      return store().activeSession?.id !== A && !(box()?.value ?? '').includes('前のチャットの文');
    };
    ok('deleting the chat does not carry it into the next one', await lost((A) => store().deleteChatSession(A)), box()?.value);
    ok('nor does loading a log', await lost(() => store().importChatLog(new File([json({ name: 'log', message: [{ role: 'user', data: 'x' }], scriptstate: {} })], 'log.json'))), box()?.value);

    /* ---------- an old reply and later memories ---------- */
    await chat(); await say('一', '「あ」'); await say('二', '「い」'); await say('三', '「う」');
    const chunk = (id, a, b, summary) => ({ id, summary, keywords: [], importance: 5, pinned: true, fromIndex: a, toIndex: b, createdAt: 1 });
    const rec = await db.sessions.get(store().activeSession.id); rec.memory = { revision: 1, clearRevision: 0, summarizedUpTo: 6, chunks: [chunk('m', 2, 5, '後の出来事'), chunk('n', 6, 6, '手書きのメモ')] }; await db.sessions.put(rec);
    const mem = store().memoryConfig; useViewerStore.setState({ memoryConfig: { ...mem, enabled: true, autoSummarize: false } });
    await store().regenerateChatMessage(1); await settledSend(); const old = json(asked.at(-1)); useViewerStore.setState({ memoryConfig: mem });
    ok('an old reply is generated without what came later', !old.includes('後の出来事') && old.includes('手書きのメモ'), old);

    /* ---------- the scene ---------- */
    const { useWorldScene } = await import('/src/store/worldScene.ts');
    const inScene = () => q('[data-world-scene]');
    const actor = () => q('.byobu-scene-actor[data-on="true"]')?.dataset.picture ?? null;
    const option = (id) => q(`[data-scene-option="${id}"]`);
    const portrait = async (slot) => { useViewerStore.setState({ viewMode: 'char_portrait', activeCharSlot: slot }); await sleep(120); };
    const enter = async () => { await portrait(1); click(await waitFor(() => q('[data-scene-enter]'), 'door')); await waitFor(inScene, 'scene'); };
    const confirm = async (value) => {
      crypto.getRandomValues = (a) => { a[0] = Math.floor(value * 2 ** 32); return a; };
      try { click(q('[data-scene-confirm]')); await sleep(60); } finally { delete crypto.getRandomValues; }
    };
    const round = async (hand, value) => { click(option(hand)); await sleep(40); await confirm(value); };

    await seed(); await seek(0); await enter(); await round('rock', 0.9); const quiet = asked.length; await sleep(200);
    ok('beside the script nothing is sent, and nothing is asked', asked.length === quiet && !q('[data-scene-reports]') && !(await db.sessions.count()));

    await chat(); await enter();
    ok('in a chat, reactions are on from the start', q('[data-scene-reports]')?.checked === true);
    ok('before the first round the bar says nothing', !/\d/.test(q('.byobu-scene > .byobu-axis-bar--bottom').textContent), q('.byobu-scene > .byobu-axis-bar--bottom').textContent);
    click(option('night')); await sleep(40); let asks = asked.length; click(q('[data-scene-confirm]')); await sleep(200);
    ok('the time of day alone asks nothing', asked.length === asks);
    setValue(box(), '書きかけ'); await sleep(40);
    let answer; llmGate = new Promise((r) => { answer = r; }); reply = 'アリス「私の勝ちね」';
    await round('rock', 0.9); await waitFor(() => asked.length === asks + 1, 'asked');
    ok('the round goes into the chat as one message', json(users().map((m) => m.data)) === json(['（アリスとじゃんけん。こちらはグー、相手はパー。アリスの勝ち）']) && json(asked.at(-1)).includes('アリスの勝ち'), json(users().map((m) => m.data)));
    ok('what was being written stays', box().value === '書きかけ', box().value);
    ok('the hand is shown while the answer comes', actor() === 'paper');
    click(option('scissors')); await sleep(60); const wait = q('[data-scene-confirm]');
    ok('the next hand can be chosen, not yet confirmed', wait.disabled && q('[data-world-scene]').textContent.includes('待っています') && option('scissors').getAttribute('aria-pressed') === 'true', wait.textContent); await shoot('scene-waiting');
    click(q('[data-scene-cancel]')); llmGate = null; answer(); await settledSend(); await waitFor(() => qa('.byobu-chat-bubble-assistant').at(-1)?.textContent.includes('私の勝ちね'), 'answer');
    ok('the character answers, and the scene stays', !!inScene());
    await round('scissors', 0.5); await settledSend(); await sleep(100);
    ok('every round is told once', users().length === 2 && asked.length === asks + 2, json(users().map((m) => m.data)));
    setValue(box(), ''); await sleep(40); click(q('[data-scene-leave]')); await sleep(200);
    ok('having told all, leaving adds nothing', !inScene() && box().value === '', box().value);

    await enter(); await round('rock', 0.1); await settledSend(); click(q('[data-scene-reports]')); await sleep(60); asks = asked.length; await round('rock', 0.9); await sleep(200);
    ok('turned off, a round is not sent', asked.length === asks && store().llmConfig.sceneReports === false && JSON.parse(localStorage.getItem('byobu:llm-config:v1')).sceneReports === false);
    click(q('[data-scene-leave]')); await waitFor(() => box().value, 'draft'); await sleep(100);
    ok('then leaving drafts the score, once', box().value === 'アリスとじゃんけんをして、0勝1敗1分けだった。', box().value);
    store().updateLlmConfig({ ...store().llmConfig, sceneReports: true });

    // A chat without an id yet, a failing model, the roster.
    await seed(); store().setChatMode(true); await waitFor(box, 'no chat yet'); await enter(); failing = true; await round('rock', 0.9); await settledSend(); await sleep(100);
    ok('a model that fails leaves scene, hand and message', !!inScene() && actor() === 'paper' && users().length === 1 && !!store().error, String(store().error)); failing = false;
    await seed(); store().setChatMode(true); await waitFor(box, 'no chat yet 2'); await enter(); store().updateLlmConfig({ ...store().llmConfig, sceneReports: false }); await round('rock', 0.9); await store().createChatSession(); await sleep(200);
    ok('a new chat does not inherit the score', !inScene() && box().value === '', box().value); store().updateLlmConfig({ ...store().llmConfig, sceneReports: true });
    await chat(); useViewerStore.setState({ leftViewMode: 'roster', rosterSelectedId: 'a' }); click(await waitFor(() => q('[data-scene-enter]'), 'roster door')); await waitFor(inScene, 'from roster');
    ok('entered from the roster, the chat is in view', !!box() && box().offsetWidth > 0); click(q('[data-scene-leave]')); await sleep(150);
    ok('and leaving goes back to the roster', store().leftViewMode === 'roster' && !inScene(), store().leftViewMode);
    store().updateLlmConfig({ ...store().llmConfig, sceneReports: false }); click(await waitFor(() => q('[data-scene-enter]'), 'roster door 2')); await waitFor(inScene, 'from roster 2'); await round('rock', 0.9); click(q('[data-scene-leave]')); await waitFor(() => box()?.value, 'draft 2'); await sleep(200);
    ok('the draft from there is not doubled', box().value === 'アリスとじゃんけんをして、0勝1敗0分けだった。', box().value); store().updateLlmConfig({ ...store().llmConfig, sceneReports: true });

    // Whatever is drawn on the stage beneath closes the scene.
    const { setCastPreview } = await import('/src/store/castPreview.ts'); const { setLookPreview } = await import('/src/store/lookPreview.ts');
    for (const [name, set] of [['entrance', () => setCastPreview({ owner: 'bd', index: 0, script: store().activeCartridge.card.data.extensions.byobu, timing: 'start' })], ['look', () => setLookPreview({ owner: 'bd', index: 0, script: store().activeCartridge.card.data.extensions.byobu })]]) {
      await seed(); await seek(0); await enter(); set(); await sleep(120); const closed = !inScene() && !useWorldScene.getState().open; setCastPreview(null); setLookPreview(null);
      ok(`a preview (${name}) closes the scene`, closed);
    }

    /* ---------- on phones ---------- */
    for (const size of ['320x640', '360x740', '390x844', '844x390', '932x430']) {
      await chat(); window.__hold = size; await waitFor(() => `${innerWidth}x${innerHeight}` === size, size); await sleep(300); await enter(); click(option('night')); click(option('rock')); await sleep(200);
      const hit = (e) => { const b = e.getBoundingClientRect(); const at = document.elementFromPoint((b.left + b.right) / 2, (b.top + b.bottom) / 2); return b.width > 0 && b.left >= 0 && b.right <= innerWidth && b.bottom <= innerHeight && !!at && (e.contains(at) || e.closest('label')?.contains(at)); };
      const all = qa('[data-scene-option],[data-scene-confirm],[data-scene-cancel],[data-scene-leave],[data-scene-reports]'); const missed = all.filter((e) => !hit(e)).map((e) => e.textContent.trim() || 'reports');
      ok(`everything can be pressed at ${size}`, all.length === 10 && !missed.length && document.documentElement.scrollWidth <= innerWidth, json([all.length, missed])); await sleep(260);
      const foot = q('.byobu-scene-actor[data-on="true"] img').getBoundingClientRect().bottom, top = q('.byobu-scene > .byobu-axis-bar--bottom').getBoundingClientRect().top;
      click(q('[data-scene-cancel]')); await sleep(260); const gap = q('.byobu-scene > .byobu-axis-bar--bottom').getBoundingClientRect().top - q('.byobu-scene-actor[data-on="true"] img').getBoundingClientRect().bottom;
      ok(`nor is there a gap below the figure at ${size}`, gap <= 1, String(gap));
      ok(`the hands are not under the bar at ${size}`, foot <= top + 1, json([foot, top])); await shoot('scene-hold-' + size);
    }
    window.__hold = ''; await waitFor(() => innerWidth > 1000, 'wide'); await sleep(300);

    /* ---------- saving another field in the editor ---------- */
    await seed(); const work = await db.cartridges.get('bd'); const full = work.card.data.extensions.byobuWorld;
    full.scenes = [{ ...full.scenes[0], summary: 'あ'.repeat(1000) + '!' }, ...Array.from({ length: 24 }, (_, i) => ({ ...scene(), id: `s${i}`, label: `場面${i}` }))]; await db.cartridges.put(work); await store().selectCartridge('bd'); await sleep(200);
    store().setBoardEditorOpen(true); click(await waitFor(() => q('[data-world-tab="scenes"]'), 'tab')); await waitFor(() => qa('[data-scene-card]').length === 25, '25 cards');
    ok('all scenes are listed, and no more are added', q('[data-scene-add="janken"]').disabled);
    setValue(q('[data-scene-card] input[aria-label="入るボタンの名前"]'), '新しい名前'); await sleep(80);
    const report = q('[data-scene-field="report"]'); ok('the text for each round is explained', report.placeholder.includes('{mine}') && report.placeholder.includes('アリス'), report.placeholder); await shoot('scene-editor');
    setValue(report, '{mine}と{theirs}で{result}'); await sleep(60);
    click([...(q('[data-scene-editor]').closest('[role=dialog]') ?? document).querySelectorAll('button')].find((e) => /保存/.test(e.textContent) && !e.disabled));
    const kept = await waitFor(async () => { const s = (await db.cartridges.get('bd')).card.data.extensions.byobuWorld.scenes; return s[0].label === '新しい名前' && s; }, 'saved');
    ok('nothing else was lost', kept.length === 25 && kept[0].summary.length === 1001 && kept[24].id === 's23' && kept[0].report === '{mine}と{theirs}で{result}', json([kept.length, kept[0].summary.length]));
    store().setBoardEditorOpen(false); await sleep(100);

    /* ---------- a CG, its first line and its last ---------- */
    await seed(); const cg = await db.cartridges.get('bd'); const cgScript = cg.card.data.extensions.byobu; cgScript.lines.forEach((l) => { delete l.backdrop; }); cgScript.lines[0].art = { asset: 'rain', endLine: 3 }; await db.cartridges.put(cg); await store().selectCartridge('bd'); await sleep(150);
    const trash = await import('/src/core/lineTrash.ts'); const plan = await import('/src/core/structurePlan.ts');
    const drop = { kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', backdrop: 'drop', sounds: {} };
    let cur = structuredClone(cgScript); const ids = {};
    const del = async (id) => { const i = cur.lines.findIndex((l) => l.lineId === id); ids[id] = await trash.archiveDeletedLine('bd', cur, i, [], drop); cur = plan.planStructure(cur, i, drop); };
    const undo = async (id, slot) => { cur = (await trash.restoreDeletedLine('bd', ids[id], cur, slot, [])).script; };
    await del('l1'); await del('l3'); await del('l2'); await undo('l1', 0); await trash.purgeDeletedLine('bd', ids.l2); await undo('l3', 1);
    ok('a CG finds its lines again through the stored trash', cur.lines[0].art.endLine === 2 && cur.lines[1].lineId === 'l3', json(cur.lines.map((l) => [l.lineId, l.art])));

    window.fetch = realTts;
    ok('no external request', window.__castArchiveFetchCalls.length === 0, json(window.__castArchiveFetchCalls));
  } catch (e) { failed.push('ABORT ' + (e?.stack ?? e)); } finally { window.fetch = realFetch; db.assets.get = realGet; delete db.sessions.put; useViewerStore.setState({ runEngineHook: realHook }); window.__measure = ''; setBoardAutoSendConsent('bd', false); closeScript(); }
}

/** A stuck step is reported with what came before it, instead of hanging the runner. */
export async function run() {
  const checks = [], failed = [];
  await Promise.race([scenario(checks, failed), sleep(290000).then(() => failed.push(`TIMEOUT after "${checks.at(-1)}"`))]);
  return { checks, failed };
}
