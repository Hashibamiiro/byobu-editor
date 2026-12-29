// Findings of the independent 6.4.7 reviews, and scenes entered from a character's picture, through the real screens.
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
  const realGet = db.assets.get.bind(db.assets);
  window.fetch = async (input, init) => {
    if (!String(input?.url ?? input).includes('/mock-llm/')) return realFetch(input, init);
    asked.push(JSON.parse(init.body).messages);
    return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: '「わかった」' } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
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

    /* ---------- the start of a new chat stays with that chat ---------- */
    const { setEngineExecConsent, hashLuaSource } = await import('/src/core/byobuEngineProtocol.ts');
    const withEngine = async () => {
      await seed(); const work = await db.cartridges.get('bd');
      work.card.data.extensions.byobuEngine = { api: 1, lua: 'function on_input(ctx) return {} end' };
      await db.cartridges.put(work); await store().selectCartridge('bd');
      setEngineExecConsent('bd', true, undefined, hashLuaSource(work.card.data.extensions.byobuEngine.lua));
    };
    const realFuf = store().runFufEngineHook; const fuf = [];
    const gated = (name) => {
      let open, held = false; const gate = new Promise((r) => { open = r; });
      useViewerStore.setState({
        runFufEngineHook: async (...a) => { fuf.push([a[0], store().activeSession?.id]); return null; },
        runEngineHook: async (n, ...a) => { if (n === name) { held = true; await gate; } return ['init', 'on_reply', 'on_input'].includes(n) ? { ok: true, handled: false } : realHook(n, ...a); },
      });
      return { open, held: () => waitFor(() => held, name) };
    };
    await withEngine(); await store().createChatSession('B'); await waitFor(box, 'B'); const B = store().activeSession.id;
    let g = gated('init'); void store().createChatSession('C'); await g.held(); await waitFor(() => store().activeSession?.id !== B, 'C');
    await store().selectSession(B); g.open(); await sleep(150);
    ok('the start script of a new chat does not run on another chat', fuf.length === 0, json(fuf));
    g = gated('init'); g.open(); await store().createChatSession('D'); await sleep(150);
    ok('it does run on its own', json(fuf) === json([['onStart', store().activeSession.id]]), json(fuf));

    // A reply generated again while an earlier message is removed elsewhere.
    setValue(box(), '一'); await sleep(40); send(); await waitFor(() => users().length === 1, 'one'); await settledSend();
    setValue(box(), '二'); await sleep(40); send(); await waitFor(() => users().length === 2, 'two'); await settledSend();
    const hooked = []; useViewerStore.setState({ runEngineHook: async (n, x) => { hooked.push([n, x?.targetMsgIndex]); return { ok: true, handled: true }; } });
    let letGo; const answer = window.fetch; const wait = new Promise((r) => { letGo = r; });
    window.fetch = async (...a) => { if (String(a[0]?.url ?? a[0]).includes('/mock-llm/')) await wait; return answer(...a); };
    const again = store().regenerateChatMessage(3); await sleep(250);
    const rec = await db.sessions.get(store().activeSession.id); rec.messages = rec.messages.slice(2); await db.sessions.put(rec);
    letGo(); await again; await sleep(150); window.fetch = answer;
    ok('a reply is not added once what it answers has changed in another tab', !hooked.some(([n]) => n === 'on_reply') && (await db.sessions.get(rec.id)).messages.at(-1).swipes.length === 1 && !!store().error?.includes('返事は追加していません'), json([hooked, store().error])); store().clearNotice();
    useViewerStore.setState({ runEngineHook: realHook, runFufEngineHook: realFuf });

    /* ---------- a message that could not be saved, and another chat ---------- */
    await chat(); const A = store().activeSession.id; await store().createChatSession('other'); const next = store().activeSession.id; await store().selectSession(A); await sleep(80);
    const slow = slowPut();
    setValue(box(), '前のチャットの文'); await sleep(40); send(); await slow.started();
    const leaving = store().selectSession(next); await sleep(60);
    slow.release(true); await leaving; await sleep(400);
    ok('a failed message does not come into another chat', store().activeSession.id !== A && !box().value.includes('前のチャットの文'), box().value);

    // Stopped before anything is written: the next chat need not wait.
    await chat(); const release = hold();
    await store().dispatchBoardAction(FOREST, 'bd', { item: woods }); await sleep(60); send(); await sleep(80);
    await store().createChatSession('別'); await waitFor(box, 'another'); setValue(box(), '別の話'); await sleep(40); send();
    const quick = await waitFor(() => users().length === 1, 'not kept waiting', 3000).then(() => true, () => false); release(); await settledSend();
    ok('a message stopped before it was written keeps nobody waiting', quick);

    /* ---------- the script given to a chat ---------- */
    const context = () => asked.at(-1).find((m) => m.content.includes('これまでの台本'))?.content ?? '';
    const menu = async () => { if (!q('.byobu-chat-popover')) click(q('.byobu-chat-menu-btn')); await waitFor(() => q('.byobu-chat-popover'), 'menu'); };
    await chat(); await store().setChatScript(false);
    setValue(box(), 'はじめ'); await sleep(40); send(); await waitFor(() => users().length === 1, 'first'); await settledSend();
    ok('a script taken out before the first message stays out', context() === '');
    await store().setChatScript(true); await menu();
    ok('what is given can be read', q('[data-chat-script-text] pre')?.textContent.includes('アリス「1行目の台詞」')); click(q('.byobu-chat-menu-btn'));
    // Another tab takes it out; this one generates again.
    const other = await db.sessions.get(store().activeSession.id); delete other.scriptContext; await db.sessions.put(other);
    await store().regenerateChatMessage(1); await settledSend();
    ok('taken out in another tab, it is not sent again', context() === '');

    // Generated again, the reply knows the place of its own time.
    store().updateLlmConfig({ ...store().llmConfig, stageTagGuide: true }); await chat();
    setValue(box(), 'ここは'); await sleep(40); send(); await waitFor(() => users().length === 1, 'a'); await settledSend();
    await store().dispatchBoardAction(FOREST, 'bd', { item: woods }); await sleep(60); send(); await waitFor(() => users().length === 2, 'b'); await settledSend();
    const moved = json(asked.at(-1)).includes('場所：森'); await store().regenerateChatMessage(1); await settledSend();
    ok('an older reply is generated with the place of its time', moved && !json(asked.at(-1)).includes('場所：森'), json(asked.at(-1)));
    store().updateLlmConfig({ ...store().llmConfig, stageTagGuide: false });

    // A pin without a picture still moves.
    await chat(); await store().dispatchBoardAction('「草原」へ移動する。', 'bd', { item: { boardId: 'map', itemId: 'plain' } }); await sleep(60);
    ok('a place without a picture is announced as a move', q('[data-pending-backdrop]')?.textContent.includes('移動します'), q('[data-pending-backdrop]')?.textContent);
    send(); await waitFor(() => users().length === 1, 'plain'); await settledSend();
    const there = store().worldLocationId; store().setChatMode(false); await sleep(60); store().setChatMode(true); await sleep(200);
    ok('and the chat is there afterwards, also when read again', there === 'plain' && store().worldLocationId === 'plain', json([there, store().worldLocationId]));

    /* ---------- the window over the stage, on an upright phone ---------- */
    await seed(); window.__hold = '390x844'; await waitFor(() => innerWidth === 390 && document.documentElement.dataset.split === 'stack', 'stacked'); await sleep(400);
    const probePane = document.createElement('section'); probePane.className = 'byobu-floating-pane backdrop-pane'; probePane.style.height = '600px'; document.body.append(probePane);
    const pp = probePane.getBoundingClientRect(), bar = q('.byobu-viewer-bar').getBoundingClientRect().bottom; probePane.remove();
    ok('the backdrop window keeps clear of the tools on an upright phone', pp.top >= bar && pp.bottom <= innerHeight, json([pp.top, pp.bottom, bar]));
    window.__hold = ''; await waitFor(() => innerWidth > 1000, 'wide'); await sleep(300);

    /* ---------- the scene ---------- */
    const { useWorldScene } = await import('/src/store/worldScene.ts');
    const inScene = () => q('[data-world-scene]');
    const back = () => nameOfImg(q('.byobu-scene-backdrop[data-on="true"] img'));
    const actor = () => q('.byobu-scene-actor[data-on="true"]')?.dataset.picture ?? null;
    const option = (id) => q(`[data-scene-option="${id}"]`);
    const status = () => q('.byobu-scene-status')?.textContent ?? '';
    const frozen = async () => json([await dbScript(), (await db.sessions.toArray()).map((s) => [s.id, s.messages, s.backdropEvents, s.worldManualEvents])]);
    const portrait = async (slot) => { useViewerStore.setState({ viewMode: 'char_portrait', activeCharSlot: slot }); await sleep(120); };
    const where = () => json([store().viewMode, store().activeCharSlot, store().stagePosition?.index]);
    /** Confirm with a known random number. */
    const confirm = async (value) => {
      crypto.getRandomValues = (a) => { a[0] = Math.floor(value * 2 ** 32); return a; };
      try { click(q('[data-scene-confirm]')); await sleep(120); } finally { delete crypto.getRandomValues; }
    };

    await seed(); await seek(0);
    ok('the stage itself has no way in', !q('[data-scene-enter]'));
    await portrait(2); ok('nor has the picture of someone else', !q('[data-scene-enter]'));
    await portrait(1); const door = await waitFor(() => q('[data-scene-enter]'), 'door');
    ok('the picture of the character has it, at the left', door.textContent.trim() === 'アリスとじゃんけんをする' && !!door.closest('.byobu-axis-bar--left'));
    const before = await frozen(), stageBefore = where();
    click(door); await waitFor(inScene, 'scene'); await waitFor(() => back() === 'inn', 'garden');
    ok('one character stands in the garden', actor() === 'alice' && qa('.byobu-scene-actor[data-on="true"]').length === 1, String(actor()));
    click(option('night')); await waitFor(() => back() === 'night', 'night');
    ok('the night is seen before it is confirmed', !!q('[data-scene-confirm]') && useWorldScene.getState().open.play.chosen.time === 'day');
    click(q('[data-scene-cancel]')); await waitFor(() => back() === 'inn', 'day again'); ok('and can be taken back', q('[data-scene-confirm]').disabled && !useWorldScene.getState().open.play.preview.time);
    click(option('evening')); await sleep(40); click(option('rock')); await sleep(80);
    ok('nothing of the other hand is decided yet', actor() === 'alice' && !q('[data-scene-result]') && !json(useWorldScene.getState()).includes('theirs'));
    await confirm(0.5);
    ok('one press settles the time, the hand and the winner', back() === 'evening' && actor() === 'scissors' && q('[data-scene-result]')?.dataset.sceneResult === 'win', json([back(), actor(), status()]));
    ok('and says so', /グー.*アリス：チョキ.*あなたの勝ち.*1勝0敗0分け/.test(status()), status());
    await sleep(800); await shoot('scene-desktop');
    window.dispatchEvent(new Event('resize')); setLanguage('en', { persist: false }); await sleep(300);
    ok('drawing the page again does not draw the hand again', actor() === 'scissors' && !/勝|敗/.test(status()), status());
    setLanguage('ja', { persist: false }); await sleep(200);
    click(option('paper')); await sleep(60); ok('reaching for the next hand lowers the last one', actor() === 'alice' && !q('[data-scene-result]'));
    await confirm(0.5); ok('the score goes on', status().includes('1勝1敗0分け'), status());
    click(q('[data-scene-leave]')); await waitFor(() => !inScene(), 'left'); await sleep(80);
    ok('leaving brings back what was there', where() === stageBefore && !!q('[data-scene-enter]'), where());
    ok('and nothing was written', (await frozen()) === before && !store().composerText);
    click(q('[data-scene-enter]')); await waitFor(inScene, 'again'); await seek(3); await sleep(100); ok('going to another line leaves the scene', !inScene());

    // In a chat: a reply does not disturb the hand, and the result is drafted once.
    store().updateLlmConfig({ ...store().llmConfig, stageTagGuide: true, sceneReports: false });
    await chat(); await portrait(1); click(await waitFor(() => q('[data-scene-enter]'), 'door in chat')); await waitFor(inScene, 'scene in chat');
    click(option('rock')); await sleep(40); await confirm(0.9);
    setValue(box(), '強いね'); await sleep(40); const calls = asked.length; send(); await waitFor(() => asked.length > calls, 'asked'); await settledSend();
    ok('a reply meanwhile leaves the scene and the hand', !!inScene() && actor() === 'paper', String(actor()));
    ok('and the AI was not told by itself', json(asked.at(-1)).includes('舞台の登場人物') && !/じゃんけん|グー|チョキ|パー/.test(json(asked.at(-1))), json(asked.at(-1)));
    click(q('[data-scene-leave]')); await waitFor(() => box()?.value, 'draft'); await sleep(100);
    ok('leaving drafts one sentence, unsent', box().value === 'アリスとじゃんけんをして、0勝1敗0分けだった。' && users().length === 1, box().value);
    setValue(box(), ''); await sleep(60); click(q('[data-scene-enter]')); await waitFor(inScene, 'third'); await store().createChatSession(); await sleep(150);
    ok('another chat ends the scene', !inScene());

    /* ---------- on phones ---------- */
    const reach = () => {
      const hit = (e) => { const b = e.getBoundingClientRect(); const at = document.elementFromPoint((b.left + b.right) / 2, (b.top + b.bottom) / 2); return b.width > 0 && b.left >= 0 && b.right <= innerWidth && b.bottom <= innerHeight && !!at && e.contains(at); };
      const all = qa('[data-scene-option],[data-scene-confirm],[data-scene-cancel],[data-scene-leave]');
      return { missed: all.filter((e) => !hit(e)).map((e) => e.textContent.trim()), n: all.length, small: all.filter((e) => e.getBoundingClientRect().height < 32).length, wide: document.documentElement.scrollWidth - innerWidth };
    };
    for (const size of ['320x640', '360x740', '390x844', '844x390', '932x430']) {
      await seed(); window.__hold = size; await waitFor(() => `${innerWidth}x${innerHeight}` === size, size); await sleep(300); await portrait(1);
      const enter = await waitFor(() => q('[data-scene-enter]'), 'door ' + size); const eb = enter.getBoundingClientRect();
      ok(`the way in can be pressed at ${size}`, enter.contains(document.elementFromPoint((eb.left + eb.right) / 2, (eb.top + eb.bottom) / 2)), json([eb.top, eb.bottom, innerHeight]));
      click(enter); await waitFor(inScene, 'scene ' + size); click(option('night')); click(option('rock')); await sleep(200);
      const m = reach(); const bars = qa('.byobu-scene-bar').map((e) => e.getBoundingClientRect()), tabs = qa('.fuf-tabs2 .t2').map((e) => e.getBoundingClientRect()).filter((t) => t.width);
      ok(`the tabs above stay free at ${size}`, tabs.length > 0 && !tabs.some((t) => bars.some((b) => t.left < b.right && t.right > b.left && t.top < b.bottom && t.bottom > b.top)), json([tabs, bars]));
      ok(`every choice can be pressed at ${size}`, m.missed.length === 0 && m.n === 9 && m.small === 0 && m.wide <= 0, json(m));
      click(q('[data-scene-confirm]')); await sleep(900); await shoot('scene-hold-' + size);
    }
    window.__hold = ''; await waitFor(() => innerWidth > 1000, 'wide 2'); await sleep(300);

    /* ---------- made in the editor ---------- */
    await seed(); const plain = await db.cartridges.get('bd'); delete plain.card.data.extensions.byobuWorld.scenes; await db.cartridges.put(plain); await store().selectCartridge('bd'); await sleep(200);
    store().setBoardEditorOpen(true);
    click(await waitFor(() => q('[data-world-tab="scenes"]'), 'tab')); click(await waitFor(() => q('[data-scene-add="janken"]'), 'add')); await waitFor(() => q('[data-scene-card]'), 'card');
    const hands = () => qa('[data-scene-field="expression"]').map((e) => e.value).filter(Boolean);
    ok('the hands that have pictures are filled in', json(hands()) === json(['グー', 'チョキ', 'パー']), json(hands()));
    setValue(q('[data-scene-option-row="night"] [data-scene-field="option-backdrop"]'), 'night'); await sleep(80); await shoot('scene-editor');
    const dialog = q('[data-scene-editor]').closest('[role=dialog]') ?? document;
    click([...dialog.querySelectorAll('button')].find((e) => /保存/.test(e.textContent) && !e.disabled));
    const made = await waitFor(async () => (await db.cartridges.get('bd')).card.data.extensions.byobuWorld.scenes, 'saved');
    ok('and the scene is saved with the work', made.length === 1 && made[0].actor === 'a' && made[0].axes[0].options[2].backdrop === 'night' && made[0].backdrop === 'inn', json(made));
    ok('no external request', window.__castArchiveFetchCalls.length === 0, json(window.__castArchiveFetchCalls));
  } catch (e) { failed.push('ABORT ' + (e?.stack ?? e)); } finally { window.fetch = realFetch; db.assets.get = realGet; delete db.sessions.put; useViewerStore.setState({ runEngineHook: realHook }); window.__measure = ''; setBoardAutoSendConsent('bd', false); closeScript(); }
}

/** A stuck step is reported with what came before it, instead of hanging the runner. */
export async function run() {
  const checks = [], failed = [];
  await Promise.race([scenario(checks, failed), sleep(290000).then(() => failed.push(`TIMEOUT after "${checks.at(-1)}"`))]);
  return { checks, failed };
}
