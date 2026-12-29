// Findings of the independent 6.4.4 reviews, reproduced through the real screens.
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
  // None is shown while it is taken away: for one that is, nothing would be written any more.
  if (store().activeCartridge) store().closeCartridge(); useViewerStore.setState({ cartridges: [] });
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
  const realGet = db.assets.get.bind(db.assets);
  window.fetch = async (input, init) => {
    if (!String(input?.url ?? input).includes('/mock-llm/')) return realFetch(input, init);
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

    /* ---------- what is sent leaves the composer at once, and returns if it was not saved ---------- */
    const FOREST = '「森」へ移動する。';
    const send = () => click(q('.byobu-chat-send-btn'));
    const texts = () => users().map((m) => [m.data, m.backdrop?.itemId ?? null]);
    const { setEngineExecConsent, hashLuaSource } = await import('/src/core/byobuEngineProtocol.ts');
    const luaChat = async () => {
      await seed();
      const work = await db.cartridges.get('bd');
      work.card.data.extensions.byobuEngine = { api: 1, lua: 'function on_input(ctx) return {} end' };
      await db.cartridges.put(work); await store().selectCartridge('bd'); await store().createChatSession(); await waitFor(box, 'chat');
      setEngineExecConsent('bd', true, undefined, hashLuaSource(work.card.data.extensions.byobuEngine.lua));
    };
    /** Keep Lua busy with the message until released. */
    const busyLua = () => {
      let open; const gate = new Promise((r) => { open = r; }); let hooked = 0;
      useViewerStore.setState({ runEngineHook: async (name, ...a) => { if (name === 'on_input') { hooked += 1; await gate; return { ok: true, handled: false }; } return realHook(name, ...a); } });
      return { called: () => waitFor(() => hooked, 'Lua hook'), release: async () => { open(); await idle(); await sleep(120); useViewerStore.setState({ runEngineHook: realHook }); } };
    };
    const draftPin = async (item = woods, text = FOREST) => { await store().dispatchBoardAction(text, 'bd', { item }); await sleep(60); };

    await luaChat(); let lua = busyLua();
    await draftPin(); ok('a chosen pin is announced', pending() === 'woods' && box().value === FOREST);
    send(); await lua.called(); await sleep(60);
    ok('once sent there is no announcement left that could no longer be cancelled', pending() === null && box().value === '', json([pending(), box().value]));
    await lua.release();
    ok('and the message carries the backdrop', json(texts()) === json([[FOREST, 'woods']]), json(texts()));

    await luaChat(); lua = busyLua();
    setValue(box(), '先の質問'); await sleep(40); send(); await lua.called(); await draftPin(); await lua.release();
    ok('a pin drafted while the question is being saved is the whole next draft', box().value === FOREST && pending() === 'woods', json([box().value, pending()]));
    send(); await waitFor(() => users().length === 2, 'second'); await idle();
    ok('two messages, nothing sent twice', json(texts()) === json([['先の質問', null], [FOREST, 'woods']]), json(texts()));

    await luaChat(); lua = busyLua();
    setValue(box(), '確認'); await sleep(40); send(); await lua.called(); setValue(box(), '確認　'); await sleep(40); await lua.release();
    ok('the same words typed again are a new draft', box().value === '確認　' && users().length === 1, json([box().value, texts()]));

    await luaChat(); lua = busyLua();
    await draftPin(); send(); await lua.called(); setValue(box(), '書きかけ'); await sleep(40);
    store().abortChatGeneration(); await sleep(60);
    ok('stopping gives text and announcement back at once, before what was written since', box().value === `${FOREST}\n書きかけ` && pending() === 'woods', json([box().value, pending()]));
    await lua.release();
    ok('nothing was saved, and nothing comes back a second time', users().length === 0 && box().value === `${FOREST}\n書きかけ`, json([texts(), box().value]));

    await luaChat(); lua = busyLua();
    await draftPin(); send(); await lua.called(); await draftPin({ boardId: 'map', itemId: 'plain' }, '「草原」へ移動する。');
    store().abortChatGeneration(); await sleep(60); await lua.release();
    ok('a later pin without a backdrop still withdraws the earlier one', pending() === 'plain' && store().pendingBackdrop.placeOnly === true && box().value.includes('草原') && box().value.includes('森'), json([pending(), box().value]));

    await luaChat(); lua = busyLua();
    await draftPin(); send(); await lua.called(); await store().createChatSession(); await sleep(60); await lua.release();
    ok('opening a new chat keeps the unsent words, not the backdrop', box().value === FOREST && pending() === null && users().length === 0, json([box().value, pending(), texts()]));

    await luaChat(); lua = busyLua();
    setValue(box(), '閉じる前'); await sleep(40); send(); await lua.called(); store().setChatMode(false); await sleep(40); store().setChatMode(true); await waitFor(box, 'reopened'); await lua.release();
    ok('a closed chat starts empty as before', box().value === '' && users().length === 0, json([box().value, texts()]));

    await chat(); await draftPin();
    const realPut = db.sessions.put.bind(db.sessions); db.sessions.put = async () => { throw Error('disk full'); };
    send(); await idle(); await sleep(80); db.sessions.put = realPut;
    ok('a message that could not be saved returns whole', box().value === FOREST && pending() === 'woods' && !!store().error, json([box().value, pending(), store().error]));
    send(); await waitFor(() => users().length === 1, 'retry'); await idle();
    ok('and is saved once when sent again', json(texts()) === json([[FOREST, 'woods']]) && box().value === '', json([texts(), box().value]));

    await chat(); setBoardAutoSendConsent('bd', true);
    const open = hold();
    const direct = store().dispatchBoardAction(FOREST, 'bd', { allowAutoSend: true, item: woods }); await sleep(60);
    store().setChatMode(false); await sleep(40); store().setChatMode(true); await waitFor(box, 'reopened'); setValue(box(), '新しい質問'); await sleep(40);
    open(); await direct; await sleep(120);
    ok('a direct send does not come back after its chat was closed and opened', box().value === '新しい質問' && pending() === null && users().length === 0, json([box().value, pending()]));
    setBoardAutoSendConsent('bd', false);

    /* ---------- panels below the tools ---------- */
    await seed();
    await import('/src/components/LeftPane/loreTranslate.css');
    for (const [icon, name] of [['assets', 'material'], ['cast', 'people']]) {
      click(q(`.work-actions [data-icon=${icon}]`).closest('button')); await waitFor(() => q('.byobu-floating-pane'), name); await sleep(200);
      for (const size of ['390x335', '390x844', '480x800', '320x640']) {
        window.__measure = `(() => {
          const p = document.querySelector('.byobu-floating-pane'), r = p.getBoundingClientRect(), buttons = [...p.querySelectorAll('.byobu-floating-head button')];
          const hit = buttons.every((b) => { const x = b.getBoundingClientRect(); return [x.top + 2, x.bottom - 2].every((y) => document.elementFromPoint(x.left + x.width / 2, y)?.closest('button') === b); });
          const probe = document.createElement('section'); probe.className = 'byobu-floating-pane byobu-floating-pane--center lore-translate-window'; document.body.append(probe);
          const l = probe.getBoundingClientRect(); probe.remove();
          return { header: document.querySelector('.work-header').getBoundingClientRect().bottom, top: r.top, bottom: r.bottom, lore: [l.top, l.bottom], h: innerHeight, hit, n: buttons.length };
        })()`;
        await shoot(`${size}-${name}`); const m = window.__measured;
        ok(`${size} ${name}: the panel is below the tools and inside the screen`, m.n > 0 && m.hit && m.top >= m.header && m.bottom <= m.h && m.lore[0] >= m.header && m.lore[1] <= m.h, json(m));
      }
      window.__measure = '';
      click(q(`.work-actions [data-icon=${icon}]`).closest('button')); await waitFor(() => !q('.byobu-floating-pane'), name + ' closed');
    }
    await chat();
    for (const size of ['320x640-chat', '360x740-chat', '390x844-chat']) {
      window.__measure = `(() => {
        const s = document.querySelector('.work-actions .byobu-header-language'), cs = getComputedStyle(s), g = document.createElement('canvas').getContext('2d'); g.font = cs.font;
        const room = s.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - (cs.appearance === 'none' ? 0 : 18);
        const items = [...document.querySelector('.work-actions').children].filter((e) => e.offsetWidth), box = document.querySelector('.byobu-chat-input');
        return { room, widest: Math.max(...[...s.options].map((o) => g.measureText(o.textContent).width)), narrowest: Math.min(...items.map((e) => e.offsetWidth)), rows: new Set(items.map((e) => Math.round(e.getBoundingClientRect().top + e.offsetHeight / 2))).size, bar: box.offsetHeight - box.clientHeight, over: document.documentElement.scrollWidth - innerWidth };
      })()`;
      await shoot(size); const m = window.__measured;
      ok(`${size}: every language name fits beside the tools, and the empty box has no scrollbar`, m.room >= m.widest && m.narrowest >= 28 && m.rows === 1 && m.bar <= 2 && m.over <= 0, json(m));
    }
    window.__measure = '';

    /* ---------- event picture and trash, through the store ---------- */
    await seed();
    const art = { asset: 'rain', enter: 'fade' };
    const setLines = async (lines) => {
      const row = await db.cartridges.get('bd'); row.card.data.extensions.byobu.lines = lines;
      await db.cartridges.put(row); await store().selectCartridge('bd'); await waitFor(() => !store().loading && q('.theatre'), 'reopened'); await sleep(150);
    };
    await setLines([line(1, 'a'), { ...line(2, 'a', { start: show('forest') }), art }, line(3, 'a'), { ...line(4, 'a'), art }, line(5, 'a')]);
    const del = { kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {}, backdrop: 'next' };
    const change = (...a) => waitFor(async () => { await store().changeScriptStructure(...a); return true; }, 'structure');
    const trash = async (id) => (await db.lineTrash.toArray()).find((r) => r.lineId === id).id;
    await change(1, del); await change(1, del);
    const { purgeDeletedLine } = await import('/src/core/lineTrash.ts');
    await purgeDeletedLine('bd', await trash('l3')); const last = await trash('l2');
    await store().restoreScriptTrash(last, 3); await store().selectCartridge('bd'); await sleep(100);
    const saved = (await dbScript()).lines.map((l) => [l.lineId, l.backdrop?.start?.asset ?? null, l.art?.asset ?? null]);
    ok('both lines keep their own event picture', json(saved) === json([['l1', null, null], ['l4', null, 'rain'], ['l5', null, null], ['l2', 'forest', 'rain']]), json(saved));

    /* ---------- a long line after a burst of fades ---------- */
    const { assetResolver } = await import('/src/core/assetResolver.ts');
    await seed();
    const RGB = { '#ffffff': [1, 1, 1], '#ff0000': [1, 0, 0], '#0000ff': [0, 0, 1], '#00ff00': [0, 1, 0] }, hues = Object.keys(RGB);
    for (let i = 0; i < 4; i += 1) await db.assets.put({ cartridgeId: 'bd', name: 'h' + i, mime: 'image/png', blob: await png(hues[i], 32, 20) });
    await db.assets.put({ cartridgeId: 'bd', name: 'blip.wav', mime: 'audio/wav', blob: wav(0.02) });
    await db.assets.put({ cartridgeId: 'bd', name: 'long.wav', mime: 'audio/wav', blob: wav(1.6) });
    await setLines(Array.from({ length: 24 }, (_, i) => ({ ...line(i + 1, 'a', { start: show('h' + (i % 4), i ? { fx: 'fade', ms: 3000 } : {}) }), audioParts: [i === 16 ? 'long.wav' : 'blip.wav'] })));
    await assetResolver.refresh('bd'); await seek(0); await sleep(500);
    let before = null, jump = 0, seen = '', most = 0, samples = 0, floor = 0;
    const watch = () => {
      const layers = drawn(); if (!layers.length) return; samples += 1; most = Math.max(most, layers.length);
      let c = [0, 0, 0], open = 1;
      for (const e of layers) { const o = +getComputedStyle(e).opacity, rgb = RGB[nameOfImg(pic(e))]; if (!rgb) return; open *= 1 - o; c = c.map((v, n) => v * (1 - o) + rgb[n] * o); }
      floor = Math.max(floor, open);
      const now = performance.now();
      if (before) { const d = Math.max(...c.map((v, n) => Math.abs(v - before.c[n]))) - (now - before.t) / 1200; if (d > jump) { jump = d; seen = json([before.c, c, now - before.t, layers.length]); } }
      before = { c, t: now };
    };
    const timer = setInterval(watch, 8);
    click(await waitFor(() => q('[data-cast-play]'), 'play')); await waitFor(() => store().castTurn, 'started'); await waitFor(() => !store().castTurn, 'played', 40000);
    await sleep(3300); clearInterval(timer);
    console.log(`step: fade ${json({ jump, seen, most, samples, floor })}`);
    ok('changing after a long line does not make the colours jump', jump < 0.08 && floor < 0.01 && samples > 60 && drawn().length === 1, json({ jump, seen, most, samples, floor, left: drawn().length }));
    ok('no external request', window.__castArchiveFetchCalls.length === 0, json(window.__castArchiveFetchCalls));
  } catch (e) { failed.push('ABORT ' + (e?.stack ?? e)); } finally { window.fetch = realFetch; db.assets.get = realGet; useViewerStore.setState({ runEngineHook: realHook }); window.__measure = ''; setBoardAutoSendConsent('bd', false); closeScript(); }
}

/** A stuck step is reported with what came before it, instead of hanging the runner. */
export async function run() {
  const checks = [], failed = [];
  await Promise.race([scenario(checks, failed), sleep(170000).then(() => failed.push(`TIMEOUT after "${checks.at(-1)}"`))]);
  return { checks, failed };
}
