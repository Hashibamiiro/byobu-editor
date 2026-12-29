// Findings of the independent 6.4.0 reviews, reproduced through the real screens.
// Synthetic data only; the LLM is a local mock.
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


const visible = () => qa('.theatre > .theatre-backdrop').filter((e) => (e.dataset.emptyBg || pic(e)?.naturalWidth) && getComputedStyle(e).visibility !== 'hidden');
const names = () => visible().map((e) => (e.dataset.emptyBg ? '' : nameOfImg(pic(e))));

export async function run() {
  const checks = [], failed = [];
  const ok = (name, value, detail = '') => (value ? checks.push(name) : failed.push(name + (detail ? ` — ${detail}` : '')));
  const realFetch = window.fetch;
  let dead = false;
  window.fetch = (input, init) => String(input?.url ?? input).includes('/mock-llm/')
    ? Promise.resolve(new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: '「わかった」' } }] }), { status: dead ? 500 : 200, headers: { 'Content-Type': 'application/json' } }))
    : realFetch(input, init);
  try {
    setLanguage('ja', { persist: false });
    store().updateLlmConfig({ activePresetId: 'mock', autoSpeak: false, stageTagGuide: false,
      presets: [{ id: 'mock', name: 'Mock', baseUrl: `${location.origin}/mock-llm/v1`, model: 'm', temperature: 0, maxTokens: 64, stream: false, systemPrompt: '', customPrompts: [], phiPrompt: '' }] });
    const pending = () => q('[data-pending-backdrop]')?.dataset.pendingBackdrop ?? null;
    const pick = async (pin) => {
      store().setActiveBoardId('map'); click(await waitFor(() => q(`[data-board-pin="${pin}"]`), pin)); await sleep(80);
      click(q('[data-board-confirm-btn]')); await waitFor(() => q('.byobu-chat-input')?.value.includes(pin === 'woods' ? '森' : '草原'), 'draft ' + pin); await sleep(60);
    };
    const chat = async () => { await seed(); await store().createChatSession(); await waitFor(() => q('.byobu-chat-input'), 'chat'); };
    const users = () => store().activeSession.messages.filter((m) => m.role === 'user');

    /* ---------- the announced change follows the draft ---------- */
    await chat(); await pick('woods');
    ok('drafting a pin announces it but moves neither picture nor place', pending() === 'woods' && store().worldLocationId === null && await settled('inn'), json([pending(), store().worldLocationId]));
    click(q('.byobu-chat-backdrop button')); await sleep(60);
    ok('× leaves the place as it was', pending() === null && store().worldLocationId === null);
    await pick('woods'); await pick('plain');
    ok('choosing a pin without a rule withdraws the earlier picture', pending() === 'plain' && store().pendingBackdrop.placeOnly === true && store().worldLocationId === null, json([pending(), store().worldLocationId]));
    await store().sendChatMessage(q('.byobu-chat-input').value); await sleep(200);
    ok('the sent message carries neither the picture nor the place of the earlier pin', !users().at(-1).backdrop && store().worldLocationId !== 'woods' && await settled('inn'), json([users().at(-1), store().worldLocationId]));
    await pick('woods'); dead = true; await store().sendChatMessage(q('.byobu-chat-input').value); await sleep(200); dead = false;
    ok('sending moves place and picture together, even when the reply fails', users().at(-1).backdrop?.cue.asset === 'forest' && store().worldLocationId === 'woods' && await settled('forest'), json([users().at(-1), store().worldLocationId]));

    await chat(); await pick('woods');
    store().setChatMode(false); await sleep(80); store().setChatMode(true); await waitFor(() => q('.byobu-chat-input'), 'chat again');
    ok('closing the chat drops the draft and its announcement together', q('.byobu-chat-input').value === '' && pending() === null && !store().pendingBackdrop);
    await store().sendChatMessage('別の話'); await sleep(150);
    ok('the next message is not affected', !users().at(-1).backdrop && await settled('inn'));
    await pick('woods'); const first = store().activeSession.id;
    await store().createChatSession(); await sleep(80); await store().selectSession(first); await sleep(80);
    ok('switching chats never brings the announcement back', pending() === null && !store().pendingBackdrop);
    store().setChatMode(true); await pick('woods');
    await store().commitBoardBackdrop({ boardId: 'bag', itemId: 'lantern' }); await sleep(80);
    ok('"without sending" replaces what was announced', pending() === null && await settled('lit'));

    /* ---------- a missing picture ---------- */
    for (const lang of ['en', 'zh-CN', 'zh-TW', 'ko']) {
      setLanguage(lang, { persist: false });
      store().setActiveBoardId('bag'); click(await waitFor(() => q('[data-board-card-action="key"]'), 'broken card ' + lang)); await waitFor(() => pending() === 'key', 'broken pending ' + lang);
      const seen = []; const stop = useViewerStore.subscribe((s) => { if (s.notice?.includes('lost')) seen.push(s.notice); });
      await store().sendChatMessage('use it'); stop();
      ok(`the notice about a missing picture is translated (${lang})`, seen.length > 0 && seen.every((n) => !/[\u3041-\u3096\u30a1-\u30fa]/.test(n)), json(seen));
    }
    setLanguage('ja', { persist: false });

    /* ---------- narrow screen ---------- */
    await chat(); await pick('woods');
    const LONG = '行動文を入力欄へ下書き挿入しました。内容を確認して送信してください。';
    for (const [lang, note] of [['ja', ''], ['en', ''], ['zh-CN', ''], ['zh-TW', ''], ['ko', ''], ['ja', LONG]]) {
      setLanguage(lang, { persist: false }); useViewerStore.setState({ notice: note || null });
      if (note) setValue(q('.byobu-chat-input'), Array(14).fill('「森」へ移動する。').join('\n'));
      await sleep(120);
      await shoot(`390-chip-${lang}${note ? '-long' : ''}`);
      const b = window.__box;
      ok(`390px: the announcement and × can be seen and pressed (${lang}${note ? ', long draft with notice' : ''})`, b.chipHit && b.cancelHit && b.width <= 390 && b.stage.bottom - b.stage.top > 200, json(b));
    }
    setLanguage('ja', { persist: false }); useViewerStore.setState({ notice: null });

    /* ---------- drawing ---------- */
    await seed();
    const { assetResolver } = await import('/src/core/assetResolver.ts');
    const cached = assetResolver.getCachedUrl.bind(assetResolver), load = assetResolver.loadUrl.bind(assetResolver);
    const slow = (delays) => { assetResolver.getCachedUrl = (n) => (n in delays ? '' : cached(n)); assetResolver.loadUrl = async (n) => { if (n in delays) await sleep(delays[n]); return load(n); }; };
    const normal = () => { assetResolver.getCachedUrl = cached; assetResolver.loadUrl = load; };
    const watch = () => { const log = []; const id = setInterval(() => { const n = names().join('+'); if (log.at(-1) !== n) log.push(n); }, 8); return () => { clearInterval(id); return log; }; };
    for (const [label, delays] of [['newest first', { forest: 1200, rain: 600 }], ['oldest first', { forest: 300, rain: 900 }]]) {
      await seek(0); await settled('inn'); slow(delays);
      const stop = watch(); await sleep(40); await seek(1); await seek(5); await sleep(1500); const log = stop();
      ok(`two slow pictures in a row never leave the stage empty (${label})`, log[0] === 'inn' && log.at(-1) === 'rain' && !log.includes('') && !log.some((n) => n.includes('forest')), json(log));
      normal();
    }
    await seek(0); await settled('inn'); slow({ forest: 700 });
    const stopBack = watch(); await sleep(40); await seek(1); await seek(0); await sleep(900); const back = stopBack(); normal();
    ok('going back before the picture arrives keeps what was shown', back.join() === 'inn', json(back));

    const setLines = async (lines) => {
      const work = await db.cartridges.get('bd'); work.card.data.extensions.byobu.lines = lines;
      await db.cartridges.put(work); await store().selectCartridge('bd'); await waitFor(() => !store().loading && q('.theatre'), 'reopened'); await sleep(150);
    };
    // A picture file that cannot be decoded must not freeze the old one for seconds.
    await db.assets.put({ cartridgeId: 'bd', name: 'rain', mime: 'image/png', blob: new Blob(['broken'], { type: 'image/png' }) });
    await setLines([line(1, 'a'), line(2, 'a', { start: show('rain') })]);
    await seek(0); await settled('inn'); await seek(1); await sleep(700);
    ok('a broken picture ends the change at once', layers().length === 1, json(layers()));

    await seed();
    await setLines([line(1, 'a'), { ...line(2, 'a'), infoOnly: true, audioParts: undefined }, line(3, 'b', { start: show('forest', { fx: 'fade', ms: 900 }) })]);
    await seek(0); await settled('inn'); let faded = false;
    const look = setInterval(() => { if (visible().some((e) => { const o = +getComputedStyle(e).opacity; return o > 0.05 && o < 0.95; })) faded = true; }, 15);
    click(await waitFor(() => q('[data-cast-play]'), 'play')); await waitFor(() => !store().castTurn && store().stagePosition?.index === 2, 'played', 20000); clearInterval(look);
    ok('a fade after an info-only line is really drawn', faded && await settled('forest'));

    // Interrupt a fade halfway through.
    await setLines([line(1, 'a'), line(2, 'a', { start: show('forest', { fx: 'fade', ms: 2500 }) }), line(3, 'a', { start: show('rain', { fx: 'fade', ms: 1500 }) }), line(4, 'a')]);
    await seek(0); await settled('inn'); click(q('[data-cast-play]'));
    const opacity = (name) => { const e = visible().find((x) => nameOfImg(pic(x)) === name); return e ? +getComputedStyle(e).opacity : null; };
    await waitFor(() => opacity('forest') !== null, 'forest fading', 8000);
    let last = 0, jump = 0, sawBoth = false; const until = performance.now() + 1200;
    while (performance.now() < until) { const o = opacity('forest'); if (o !== null) { jump = Math.max(jump, o - last); last = o; if (opacity('rain') !== null && o < 0.95) sawBoth = true; } await sleep(10); }
    ok('an interrupted fade continues instead of jumping', sawBoth && jump < 0.2, json({ sawBoth, jump }));
    store().clearScene(); await sleep(100);

    await setLines([line(1, 'a', { start: show('forest', { fx: 'fade', ms: 600 }) }), line(2, 'a')]);
    ok('an opened work shows its own backdrop before line 1 starts', store().stagePosition === undefined && await settled('inn'), json([store().stagePosition?.index, layers()]));
    click(q('[data-cast-play]'));
    ok('and line 1 can bring its picture in', await waitFor(() => { const o = opacity('forest'); return o !== null && o < 0.9; }, 'opening fade', 6000));
    await waitFor(() => !store().castTurn, 'finished', 15000);

    /* ---------- delete and restore ---------- */
    await setLines([line(1, 'a'), line(2, 'a', { start: show('forest'), end: { op: 'hide' } }), line(3, 'a', { start: show('rain') })]);
    openScript(1); await waitFor(() => q('.script-editor'), 'editor'); await sleep(200);
    click(await waitFor(() => { const b = q('[data-delete-open]'); return b && !b.disabled && b; }, 'delete button')); await waitFor(() => q('[data-structure-dialog][data-kind="delete"]'), 'delete dialog');
    const row = () => q('[data-impact="backdrop"]');
    ok('a conflicting next line cannot be chosen', row().querySelector('[data-impact-next]').disabled && !row().querySelector('input:checked'));
    for (const lang of ['en', 'zh-CN', 'zh-TW', 'ko']) {
      setLanguage(lang, { persist: false }); await sleep(250);
      const text = row().textContent + q('.script-structure-notes').textContent;
      ok(`the delete dialog is translated (${lang})`, !/[\u3041-\u3096\u30a1-\u30fa]/.test(text), text);
    }
    setLanguage('ja', { persist: false }); await sleep(100); await shoot('delete-dialog');
    click(q('[data-structure-cancel]')); closeScript(); await sleep(150);
    const cues = async () => json((await dbScript()).lines.map((l) => l.backdrop ?? null));
    for (const next of [{ start: show('rain') }, undefined]) {
      await setLines([line(1, 'a'), line(2, 'a', { start: show('forest'), end: { op: 'hide' } }), line(3, 'a', next)]);
      const before = await cues();
      for (const choice of ['drop', 'next']) {
        await store().changeScriptStructure(1, { kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {}, backdrop: choice });
        await store().restoreScriptTrash((await db.lineTrash.toArray()).at(-1).id, 1);
        await store().selectCartridge('bd'); await sleep(100);
        ok(`delete (${choice}), restore and reload lose nothing (next line ${next ? 'has' : 'has no'} cue)`, await cues() === before, await cues());
      }
    }

    /* ---------- world editor ---------- */
    await seed();
    const work = await db.cartridges.get('bd');
    work.card.data.extensions.byobuWorld.rosterNotes = { a: { role: 'r'.repeat(200), profile: 'あ'.repeat(1000) + '終', tags: Array.from({ length: 14 }, (_, i) => 'tag' + i) } };
    await db.cartridges.put(work); await store().selectCartridge('bd'); await sleep(100);
    const memo = json(work.card.data.extensions.byobuWorld.rosterNotes);
    store().setBoardEditorOpen(true); await waitFor(() => q('[data-world-editor-save]'), 'world editor');
    for (const [from, to] of [['地図', '地図2'], ['地図2', '地図3']]) {
      const label = await waitFor(() => qa('input').find((e) => e.value === from), 'board label');
      setValue(label, to); await sleep(80); click(q('[data-world-editor-save]'));
      const world = async () => (await db.cartridges.get('bd')).card.data.extensions.byobuWorld;
      await waitFor(async () => (await world()).boards[0].label === to, 'saved ' + to); await sleep(200);
      ok(`renaming a board keeps the long memo (${to})`, json((await world()).rosterNotes) === memo, json((await world()).rosterNotes).length + '/' + memo.length);
    }
    store().setBoardEditorOpen(false);
    ok('no external request', window.__castArchiveFetchCalls.length === 0, json(window.__castArchiveFetchCalls));
  } catch (e) { failed.push('ABORT ' + (e?.stack ?? e)); } finally { window.fetch = realFetch; closeScript(); }
  return { checks, failed };
}
