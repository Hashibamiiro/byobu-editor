// Findings of the independent 6.4.2 reviews, reproduced through the real screens.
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

const COLORS = { inn: '#8a5a2b', forest: '#1f6b3a', rain: '#34506e', lit: '#c9a227' };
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
      a: { name: 'アリス', slot: 1, voice: 'a', expressions: { normal: 'alice' } },
      b: { name: 'ボブ', slot: 2, voice: 'b', expressions: { normal: 'bob' } },
    },
    initialCast: ['a', 'b'],
    lines: [line(1, 'a'), line(2, 'b', { start: show('forest', { fx: 'fade', ms: 900 }) }), line(3, 'a', { end: { op: 'hide' } }),
      line(4, 'b'), line(5, 'a', { start: { op: 'reset' }, end: show('rain') }), line(6, 'b')],
  };
}
const world = () => ({ version: 2, axes: [], statusItems: [], boards: [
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

export async function run() {
  const checks = [], failed = [];
  const ok = (name, value, detail = '') => (value ? checks.push(name) : failed.push(name + (detail ? ` — ${detail}` : '')));
  const realFetch = window.fetch, realConfirm = window.confirm;
  let delay = 0;
  window.confirm = () => true;
  window.fetch = async (input, init) => {
    if (!String(input?.url ?? input).includes('/mock-llm/')) return realFetch(input, init);
    await sleep(delay);
    return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: '「わかった」' } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  try {
    setLanguage('ja', { persist: false });
    store().updateLlmConfig({ activePresetId: 'mock', autoSpeak: false, stageTagGuide: false,
      presets: [{ id: 'mock', name: 'Mock', baseUrl: `${location.origin}/mock-llm/v1`, model: 'm', temperature: 0, maxTokens: 64, stream: false, systemPrompt: '', customPrompts: [], phiPrompt: '' }] });
    const pending = () => q('[data-pending-backdrop]')?.dataset.pendingBackdrop ?? null;
    const box = () => q('.byobu-chat-input');
    const pick = async (pin, word) => {
      store().setActiveBoardId('map'); click(await waitFor(() => q(`[data-board-pin="${pin}"]`), pin)); await sleep(80);
      click(q('[data-board-confirm-btn]')); await waitFor(() => box()?.value.includes(word), 'draft ' + pin); await sleep(60);
    };
    const chat = async () => { await seed(); await store().createChatSession(); await waitFor(box, 'chat'); };
    const users = () => store().activeSession.messages.filter((m) => m.role === 'user');
    const idle = () => waitFor(() => !store().chatGenerating, 'reply');

    /* ---------- a draft and its announcement stay together ---------- */
    await chat(); await pick('woods', '森');
    const draft = box().value;
    store().setLeftViewMode('roster'); await waitFor(() => !box(), 'roster');
    store().setLeftViewMode('story'); await waitFor(box, 'back from the roster'); await sleep(60);
    ok('looking at the roster keeps the draft and its announcement', box().value === draft && pending() === 'woods', json([box().value, pending()]));
    setBoardAutoSendConsent('bd', true);
    await store().dispatchBoardAction('天気は？', 'bd', { allowAutoSend: true }); await idle(); await sleep(80);
    ok('an unrelated button sent directly carries no backdrop', users().at(-1).data === '天気は？' && !users().at(-1).backdrop && store().worldLocationId === null && await settled('inn'), json(users().at(-1)));
    ok('and leaves the waiting draft alone', box().value === draft && pending() === 'woods', json([box().value, pending()]));
    await store().dispatchBoardAction('ランタンを使う。', 'bd', { allowAutoSend: true, item: { boardId: 'bag', itemId: 'lantern' } }); await idle(); await sleep(80);
    ok('another item sent directly brings its own backdrop only', users().at(-1).backdrop?.itemId === 'lantern' && pending() === 'woods' && await settled('lit'), json([users().at(-1), pending()]));
    await store().sendChatMessage(box().value); await idle(); await sleep(80);
    ok('the draft still applies when it is sent', users().at(-1).backdrop?.itemId === 'woods' && store().worldLocationId === 'woods' && pending() === null && await settled('forest'), json(users().at(-1)));
    setBoardAutoSendConsent('bd', false);
    await pick('woods', '森'); store().setLeftViewMode('roster'); await waitFor(() => !box(), 'roster');
    store().setChatMode(false); store().setLeftViewMode('story'); store().setChatMode(true); await waitFor(box, 'chat again'); await sleep(60);
    ok('closing the chat from the roster drops both', box().value === '' && pending() === null);

    // The very first message has no chat id yet.
    await seed(); store().setChatMode(true); await waitFor(box, 'first chat'); delay = 500;
    setBoardAutoSendConsent('bd', true);
    const first = store().sendChatMessage('はじめまして');
    await store().dispatchBoardAction('「森」へ移動する。', 'bd', { allowAutoSend: true, item: { boardId: 'map', itemId: 'woods' } });
    await first; await idle(); delay = 0; await sleep(100);
    ok('an action chosen while the first message is on its way keeps its announcement', pending() === 'woods' && box().value.includes('森'), json([pending(), box()?.value]));

    /* ---------- the picture is missing, the place is not ---------- */
    setBoardAutoSendConsent('bd', false);
    await chat(); await pick('woods', '森'); await db.assets.delete(['bd', 'forest']);
    delay = 300; const sending = store().sendChatMessage(box().value); await sleep(200);
    const during = store().worldLocationId; await sending; await idle(); delay = 0; await sleep(100);
    const after = store().worldLocationId; await store().selectCartridge('bd'); await waitFor(() => store().activeSession, 'session'); await sleep(60);
    ok('the place holds during the reply, after it and after reopening', [during, after, store().worldLocationId].every((x) => x === 'woods'), json([during, after, store().worldLocationId]));

    /* ---------- short screens ---------- */
    await chat(); await pick('woods', '森');
    for (const [h, lines, chip] of [[844, 16, true], [570, 16, true], [480, 16, true], [400, 16, true], [335, 16, true], [844, 16, false], [600, 16, false], [400, 1, false]]) {
      if (!chip && pending()) { click(q('.byobu-chat-backdrop button')); await sleep(60); }
      setValue(box(), Array(lines).fill('「森」へ移動する。').join('\n'));
      useViewerStore.setState({ notice: chip ? '行動文を入力欄へ下書き挿入しました。内容を確認して送信してください。' : null });
      await sleep(100); await shoot(`390x${h}-${chip ? 'chip' : 'plain'}`);
      const b = window.__box, bottom = Math.max(b.header.bottom, b.notice?.bottom ?? 0);
      ok(`390x${h}${chip ? ' with announcement and notice' : ''}: text and buttons are all in reach`,
        b.input.top >= bottom && b.input.bottom - b.input.top >= 24 && b.inputHit && b.sendHit && (!chip || (b.chipHit && b.cancelHit)) && b.width <= 390, json(b));
    }
    useViewerStore.setState({ notice: null });

    /* ---------- drawing ---------- */
    await seed();
    const setLines = async (lines) => {
      const work = await db.cartridges.get('bd'); work.card.data.extensions.byobu.lines = lines;
      await db.cartridges.put(work); await store().selectCartridge('bd'); await waitFor(() => !store().loading && q('.theatre'), 'reopened'); await sleep(150);
    };
    await db.assets.put({ cartridgeId: 'bd', name: 'blip.wav', mime: 'audio/wav', blob: wav(0.12) });
    const cycle = ['forest', 'rain', 'lit', 'inn'];
    await setLines(Array.from({ length: 24 }, (_, i) => ({ ...line(i + 1, 'a', i ? { start: show(cycle[i % 4], { fx: 'fade', ms: 3000 }) } : undefined), audioParts: ['blip.wav'] })));
    await seek(0); await settled('inn');
    let most = 0, bare = 0, samples = 0;
    const floor = setInterval(() => {
      const l = drawn(); samples += 1; most = Math.max(most, l.length);
      if (!l.some((e) => +getComputedStyle(e).opacity > 0.999)) bare += 1;
    }, 12);
    click(await waitFor(() => q('[data-cast-play]'), 'play')); await waitFor(() => store().castTurn, 'started'); await waitFor(() => !store().castTurn, 'played', 40000); clearInterval(floor);
    ok('many overlapping fades never let the stage floor through', bare === 0 && most > 4 && samples > 50, json({ bare, most, samples }));

    await seed(); await seek(0); await settled('inn');
    const { assetResolver } = await import('/src/core/assetResolver.ts');
    const load = assetResolver.loadUrl.bind(assetResolver);
    assetResolver.loadUrl = async (n) => { await sleep(700); return load(n); };
    await db.assets.put({ cartridgeId: 'bd', name: 'inn', mime: 'image/png', blob: await png('#ff88aa') });
    const element = drawn()[0]; const log = []; const watch = setInterval(() => { const n = names().join('+'); if (log.at(-1) !== n) log.push(n); }, 8);
    assetResolver.invalidate('inn'); await sleep(1300); clearInterval(watch); assetResolver.loadUrl = load;
    ok('replacing the picture on stage changes it in one step', json(log) === json(['inn', '#ff88aa']) && drawn()[0] === element, json(log));
    await db.assets.delete(['bd', 'inn']); assetResolver.unregisterImage('bd', 'inn'); await sleep(150);
    ok('a deleted picture is not kept', names().every((n) => n === ''), json(names()));

    /* ---------- trash ---------- */
    await seed(); await setLines([line(1, 'a'), line(2, 'a', { start: show('forest') }), line(3, 'a'), line(4, 'a')]);
    const cues = async () => json((await dbScript()).lines.map((l) => [l.lineId, l.backdrop ?? null]));
    const before = await cues(), del = (backdrop) => ({ kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {}, backdrop });
    await store().changeScriptStructure(1, del('next')); await store().changeScriptStructure(1, del('next'));
    const trash = async (id) => (await db.lineTrash.toArray()).find((r) => r.lineId === id).id;
    await store().restoreScriptTrash(await trash('l2'), 1); await store().restoreScriptTrash(await trash('l3'), 2);
    await store().selectCartridge('bd'); await sleep(100);
    ok('two lines deleted in a row come back unchanged, oldest first', await cues() === before, await cues());
    await store().changeScriptStructure(1, del('next'));
    const old = (await db.lineTrash.toArray())[0]; delete old.backdropTransferProof; await db.lineTrash.put(old);
    openScript(1); await waitFor(() => q('.script-editor'), 'editor'); await sleep(200);
    click(await waitFor(() => { const b = q('[data-line-trash-open]'); return b && !b.disabled && b; }, 'trash button'));
    const item = await waitFor(() => q('[data-trash-item]'), 'trash item'); if (!q('[data-trash-preview]')) click(item);
    ok('a record from an older version says what to check', !!(await waitFor(() => q('[data-trash-backdrop-note]'), 'old record note')));
    closeScript(); await sleep(100);

    /* ---------- roster memos ---------- */
    await seed();
    const work = await db.cartridges.get('bd'), ext = work.card.data.extensions;
    for (let i = 0; i < 65; i += 1) { ext.byobu.cast['p' + i] = { name: '人' + i, slot: 0, voice: 'v' }; }
    ext.byobuWorld.rosterNotes = Object.fromEntries(Array.from({ length: 65 }, (_, i) => ['p' + i, { tags: ['札' + i] }]));
    await db.cartridges.put(work); await store().selectCartridge('bd'); await sleep(100);
    const ext2 = async () => (await db.cartridges.get('bd')).card.data.extensions;
    store().setBoardEditorOpen(true); await waitFor(() => q('[data-world-editor-save]'), 'world editor');
    click(q('[data-world-tab="engine"]')); await sleep(120);
    if (!q('[data-engine-lua-editor]')) { click(await waitFor(() => q('[data-engine-enable]'), 'enable Lua')); await sleep(120); }
    setValue(await waitFor(() => q('[data-engine-lua-editor]'), 'Lua editor'), 'function ui(ctx) return {} end'); await sleep(80);
    click(q('[data-world-editor-save]'));
    await waitFor(async () => (await ext2()).byobuEngine?.lua.includes('return {}'), 'Lua saved');
    ok('Lua alone can be saved while an older work has 65 memos', Object.keys((await ext2()).byobuWorld.rosterNotes).length === 65);
    await sleep(200); click(q('[data-world-tab="roster"]')); await waitFor(() => q('[data-world-roster-over-limit]'), 'over the limit');
    ok('a memo that only has tags shows them', /札0/.test(q('[data-world-roster-tags="p0"]')?.textContent ?? ''));
    click(q('[data-world-roster-clear="p64"]')); await waitFor(() => !q('[data-world-roster-over-limit]'), 'back to 64');
    click(q('[data-world-editor-save]'));
    await waitFor(async () => Object.keys((await ext2()).byobuWorld.rosterNotes).length === 64, 'saved 64');
    ok('clearing one memo lets the work be saved and keeps the person', !!(await ext2()).byobu.cast.p64 && !(await ext2()).byobuWorld.rosterNotes.p64);
    for (const lang of ['en', 'zh-CN', 'zh-TW', 'ko']) {
      setLanguage(lang, { persist: false }); await sleep(200);
      const card = q('[data-world-roster-clear="p0"]');
      ok(`the memo button is translated (${lang})`, !/[\u3041-\u3096\u30a1-\u30fa]/.test(card.textContent + q('[data-world-roster-tags="p0"]').textContent), card.textContent);
    }
    setLanguage('ja', { persist: false }); store().setBoardEditorOpen(false);
    ok('no external request', window.__castArchiveFetchCalls.length === 0, json(window.__castArchiveFetchCalls));
  } catch (e) { failed.push('ABORT ' + (e?.stack ?? e)); } finally { window.fetch = realFetch; window.confirm = realConfirm; setBoardAutoSendConsent('bd', false); closeScript(); }
  return { checks, failed };
}
