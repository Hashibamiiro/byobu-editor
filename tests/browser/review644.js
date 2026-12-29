// Findings of the independent 6.4.3 reviews, reproduced through the real screens.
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

    /* ---------- header on a phone ---------- */
    await chat();
    for (const size of ['390x844-header', '360x740-header', '320x640-header']) {
      window.__measure = `(() => {
        const nav = document.querySelector('.work-actions'), items = [...nav.children].filter((e) => e.offsetWidth), rows = new Set(items.map((e) => Math.round(e.getBoundingClientRect().top + e.offsetHeight / 2)));
        const s = nav.querySelector('[data-icon=settings]').closest('button').getBoundingClientRect();
        return { rows: rows.size, settings: s.width, widths: items.map((e) => Math.round(e.offsetWidth)), overflow: document.documentElement.scrollWidth - innerWidth, right: Math.max(...items.map((e) => e.getBoundingClientRect().right)) - innerWidth };
      })()`;
      await shoot(size); const m = window.__measured;
      ok(`${size}: the tools fit one row and the settings button is a normal size`, m.rows === 1 && m.settings <= 60 && m.settings >= 28 && m.overflow <= 0 && m.right <= 0, json(m));
    }
    const gear = () => q('.work-actions [data-icon=settings]').closest('button');
    click(gear()); await waitFor(() => q('.settings-shade'), 'settings');
    for (const size of ['390x844-settings', '360x740-settings', '320x640-settings']) {
      window.__measure = `(() => {
        const b = document.querySelector('.work-actions [data-icon=settings]').closest('button'), r = b.getBoundingClientRect(), other = b.parentElement.querySelector('[data-icon=script]').closest('button');
        // The dimmed area around the panel closes it as well; the panel itself must not be here.
        const at = (y) => { const e = document.elementFromPoint(r.left + r.width / 2, y); return e?.closest('button') === b || e?.matches('.settings-shade'); };
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return { top: top && top.tagName + '.' + (top.getAttribute('class') ?? ''), hit: at(r.top + 3) && at(r.top + r.height / 2) && at(r.bottom - 3), lit: getComputedStyle(b).backgroundColor !== getComputedStyle(other).backgroundColor, expanded: b.getAttribute('aria-expanded'),
          tapped: ${size.startsWith('320') ? 'top.click()' : 'null'}, header: document.querySelector('.work-header').getBoundingClientRect().bottom, panel: document.querySelector('.settings-shade > div').getBoundingClientRect().top };
      })()`;
      await shoot(size); const m = window.__measured;
      ok(`${size}: the button looks pressed and can be tapped`, m.hit && m.lit && m.expanded === 'true' && m.panel >= m.header, json(m));
    }
    window.__measure = ''; await sleep(120);
    ok('tapping where the button is closes the settings on a phone', !q('.settings-shade'));
    click(gear()); await waitFor(() => q('.settings-shade'), 'settings again'); click(gear()); await sleep(120);
    ok('pressing the settings button again closes the settings', !q('.settings-shade') && gear().getAttribute('aria-expanded') === 'false');

    /* ---------- a message carries what was chosen when it was sent ---------- */
    await chat();
    const work = await db.cartridges.get('bd');
    work.card.data.extensions.byobuEngine = { api: 1, lua: 'function on_input(ctx) return {} end' };
    await db.cartridges.put(work); await store().selectCartridge('bd'); await store().createChatSession(); await waitFor(box, 'chat');
    const { setEngineExecConsent, hashLuaSource } = await import('/src/core/byobuEngineProtocol.ts');
    setEngineExecConsent('bd', true, undefined, hashLuaSource(store().activeCartridge.card.data.extensions.byobuEngine.lua));
    let release; const gate = new Promise((r) => { release = r; }); let hooked = 0;
    useViewerStore.setState({ runEngineHook: async (name, ...a) => { if (name === 'on_input') { hooked += 1; await gate; return { ok: true, handled: false }; } return realHook(name, ...a); } });
    const asked = store().sendChatMessage('先の質問'); await waitFor(() => hooked, 'Lua hook');
    await store().dispatchBoardAction('「森」へ移動する。', 'bd', { item: woods }); await sleep(60);
    release(); await asked; await idle(); await sleep(100);
    useViewerStore.setState({ runEngineHook: realHook });
    ok('a pin chosen while Lua is still reading the message waits for the next one', users().length === 1 && !users()[0].backdrop && pending() === 'woods' && store().worldLocationId === null, json([users(), pending()]));

    await chat(); setBoardAutoSendConsent('bd', true);
    const a = store().activeSession.id; let open = hold();
    const direct = store().dispatchBoardAction('「森」へ移動する。', 'bd', { allowAutoSend: true, item: woods }); await sleep(60);
    await store().createChatSession(); open(); await direct; await sleep(120);
    ok('a direct send that was cut off does not write into another chat', store().activeSession.id !== a && box().value === '' && pending() === null, json([box().value, pending()]));
    open = hold();
    const stopped = store().dispatchBoardAction('「森」へ移動する。', 'bd', { allowAutoSend: true, item: woods }); await sleep(60);
    store().abortChatGeneration(); open(); await stopped; await sleep(120);
    ok('stopped in the same chat, it comes back as a draft', box().value.includes('森') && pending() === 'woods' && users().length === 0, json([box().value, pending()]));
    setBoardAutoSendConsent('bd', false);

    /* ---------- the roster while a message is being saved ---------- */
    await chat(); setValue(box(), '一度だけ'); await sleep(60);
    click(q('.byobu-chat-send-btn')); store().setLeftViewMode('roster'); await waitFor(() => !box(), 'roster');
    await waitFor(() => users().length === 1, 'saved'); await idle();
    store().setLeftViewMode('story'); await waitFor(box, 'back'); await sleep(80);
    ok('a sent text is not waiting after a look at the roster', box().value === '', box().value);
    setValue(box(), '二度目'); await sleep(60);
    click(q('.byobu-chat-send-btn')); store().setLeftViewMode('roster'); await waitFor(() => !box(), 'roster 2'); store().setLeftViewMode('story'); await waitFor(box, 'back 2');
    await waitFor(() => users().length === 2, 'saved 2'); await idle(); await sleep(80);
    ok('nor when the roster was closed before it was saved', box().value === '', box().value);

    /* ---------- trash: the author's own cue ---------- */
    await seed();
    const setLines = async (lines) => {
      const row = await db.cartridges.get('bd'); row.card.data.extensions.byobu.lines = lines;
      await db.cartridges.put(row); await store().selectCartridge('bd'); await waitFor(() => !store().loading && q('.theatre'), 'reopened'); await sleep(150);
    };
    // A slow machine may still be preparing audio, when lines cannot be deleted yet.
    const change = (...a) => waitFor(async () => { await store().changeScriptStructure(...a); return true; }, 'structure');
    const del = { kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {}, backdrop: 'next' };
    const forest = show('forest', { fx: 'fade', ms: 600 });
    const cues = async () => json((await dbScript()).lines.map((l) => [l.lineId, l.backdrop ?? null]));
    const trash = async (id) => (await db.lineTrash.toArray()).find((r) => r.lineId === id).id;
    await setLines([line(1, 'a'), line(2, 'a', { start: forest }), line(3, 'a'), line(4, 'a')]);
    await change(1, del);
    for (const cue of [null, forest]) { await store().saveBackdropCue(1, 'start', cue, await dbScript()); await store().selectCartridge('bd'); await sleep(80); }
    await store().restoreScriptTrash(await trash('l2'), 1); await store().selectCartridge('bd'); await sleep(80);
    ok('a cue its author removed and set again stays when the deleted line returns', await cues() === json([['l1', null], ['l2', { start: forest }], ['l3', { start: forest }], ['l4', null]]), await cues());
    // The same through a line that was deleted in between.
    await setLines([line(1, 'a'), line(2, 'a', { start: forest }), line(3, 'a'), line(4, 'a')]);
    await change(1, del); await change(1, del);
    for (const cue of [null, forest]) await store().saveBackdropCue(1, 'start', cue, await dbScript());
    await store().restoreScriptTrash(await trash('l2'), 1); await store().restoreScriptTrash(await trash('l3'), 2);
    ok('also when it had passed through another deleted line', await cues() === json([['l1', null], ['l2', { start: forest }], ['l3', null], ['l4', { start: forest }]]), await cues());
    // Re-saving the same value, or its other timing, is not a new cue.
    await setLines([line(1, 'a'), line(2, 'a', { start: forest }), line(3, 'a'), line(4, 'a')]);
    await change(1, del);
    await store().saveBackdropCue(1, 'end', show('rain'), await dbScript());
    await store().restoreScriptTrash(await trash('l2'), 1);
    ok('editing the end of the next line does not double the start', await cues() === json([['l1', null], ['l2', { start: forest }], ['l3', { end: show('rain') }], ['l4', null]]), await cues());
    const { purgeDeletedLine } = await import('/src/core/lineTrash.ts');
    await setLines([line(1, 'a'), line(2, 'a', { start: forest }), line(3, 'a'), line(4, 'a')]);
    await change(1, del); await change(1, del);
    await purgeDeletedLine('bd', await trash('l3')); await store().restoreScriptTrash(await trash('l2'), 1);
    ok('emptying the line in between leaves no copy', await cues() === json([['l1', null], ['l2', { start: forest }], ['l4', null]]), await cues());

    /* ---------- drawing ---------- */
    const { assetResolver } = await import('/src/core/assetResolver.ts');
    await seed();
    const hues = { w0: '#ffffff', red: '#ff0000' }; for (let i = 1; i <= 23; i += 1) hues['w' + i] = '#ffffff';
    for (const [name, color] of Object.entries(hues)) await db.assets.put({ cartridgeId: 'bd', name, mime: 'image/png', blob: await png(color, 32, 20) });
    await db.assets.put({ cartridgeId: 'bd', name: 'blip.wav', mime: 'audio/wav', blob: wav(0.05) });
    await setLines(Array.from({ length: 24 }, (_, i) => ({ ...line(i + 1, 'a', { start: show(i === 1 ? 'red' : 'w' + i, i ? { fx: 'fade', ms: 3000 } : {}) }), audioParts: ['blip.wav'] })));
    await assetResolver.refresh('bd'); await seek(0); await sleep(500);
    let last = null, jump = 0, dark = 0, samples = 0, most = 0, seen = '';
    const watch = () => {
      const layers = drawn(); if (!layers.length) return; most = Math.max(most, layers.length); samples += 1;
      let c = [0, 0, 0];
      for (const e of layers) { const o = +getComputedStyle(e).opacity, hex = nameOfImg(pic(e)) === '#ff0000' ? [1, 0, 0] : [1, 1, 1]; c = c.map((v, k) => v * (1 - o) + hex[k] * o); }
      if (c[0] < 0.99) dark += 1;
      const now = performance.now();
      if (last) { const d = Math.abs(c[1] - last.g) - (now - last.t) / 1500; if (d > jump) { jump = d; seen = json([last.g, c[1], now - last.t, layers.length]); } }
      last = { g: c[1], t: now };
    };
    const timer = setInterval(watch, 10);
    click(await waitFor(() => q('[data-cast-play]'), 'play')); await waitFor(() => store().castTurn, 'started'); await waitFor(() => !store().castTurn, 'played', 40000);
    await sleep(3300); clearInterval(timer);
    ok('a picture that is fading away never flashes back', jump < 0.05 && dark === 0 && samples > 60 && most > 8 && drawn().length === 1, json({ jump, seen, dark, samples, most, left: drawn().length }));

    // A large file takes a while to decode; the old picture has to stay until it can be painted.
    await seed(); await seek(0); await settled('inn');
    await db.assets.put({ cartridgeId: 'bd', name: 'inn', mime: 'image/png', blob: await noisy('#ff88aa', 2400) });
    const rect = q('.theatre').getBoundingClientRect();
    window.__film = { x: rect.left + 6, y: rect.top + 60, width: 40, height: 20, scale: 1 }; await waitFor(() => window.__filming, 'film');
    assetResolver.invalidate('inn'); await waitFor(() => q('.theatre > .theatre-backdrop img')?.naturalWidth === 2400, 'large picture', 20000); await sleep(1500);
    window.__film = null; await waitFor(() => window.__filmed, 'film end');
    const tones = [];
    for (const data of window.__filmed) {
      const img = new Image(); img.src = 'data:image/png;base64,' + data; await img.decode();
      const g = probe.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, 1, 1);
      const p = [...g.getImageData(0, 0, 1, 1).data].slice(0, 3).join(','); if (tones.at(-1) !== p) tones.push(p);
    }
    ok('replacing a large picture shows the old one, then the new one, and nothing between', tones.length === 2, json([tones, window.__filmed.length]));

    // A stand-in for "the old picture is not carried into another work".
    await db.assets.delete(['bd', 'inn']); assetResolver.unregisterImage('bd', 'inn'); await sleep(200);
    ok('a deleted picture is still dropped at once', drawn().every((e) => !pic(e)), json(names()));

    /* ---------- names ---------- */
    await seed();
    store().setLeftViewMode('story');
    ok('no external request', window.__castArchiveFetchCalls.length === 0, json(window.__castArchiveFetchCalls));
  } catch (e) { failed.push('ABORT ' + (e?.stack ?? e)); } finally { window.fetch = realFetch; db.assets.get = realGet; useViewerStore.setState({ runEngineHook: realHook }); window.__measure = ''; setBoardAutoSendConsent('bd', false); closeScript(); }
}

/** A stuck step is reported with what came before it, instead of hanging the runner. */
export async function run() {
  const checks = [], failed = [];
  await Promise.race([scenario(checks, failed), sleep(170000).then(() => failed.push(`TIMEOUT after "${checks.at(-1)}"`))]);
  return { checks, failed };
}
