// Findings of the independent 6.4.5 reviews, reproduced through the real screens.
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

    /* ---------- the shelf ---------- */
    await seed();
    const long = await db.cartridges.get('bd');
    await db.assets.bulkPut((await db.assets.where('cartridgeId').equals('bd').toArray()).map((a) => ({ ...a, cartridgeId: 'bd2' })));
    await db.cartridges.put({ ...long, id: 'bd2', name: 'とても長い題名の作品'.repeat(6), fileName: 'a-very-long-file-name-without-any-space-in-it-at-all-0123456789.charx' });
    store().closeCartridge(); await store().bootstrap(); await waitFor(() => qa('[data-shelf-item]').length === 2 || qa('[data-shelf-card=modules] [data-st-card-export]').length === 2, 'shelf');
    for (const lang of ['ja', 'en']) {
      setLanguage(lang, { persist: false }); await sleep(200);
      for (const size of ['320x640', '360x740', '393x873', '640x360', '1024x768']) {
        window.__measure = `(() => {
          const card = document.querySelector('[data-shelf-card=modules]'); card.scrollIntoView({ block: 'center' }); const c = card.getBoundingClientRect();
          return { over: document.documentElement.scrollWidth - innerWidth, items: [...card.querySelectorAll('[data-st-card-export]')].map((first) => {
            const item = first.closest('[data-shelf-item]') ?? first.parentElement, b = [...item.querySelectorAll('button')], r = b.map((e) => e.getBoundingClientRect()), n = item.firstElementChild.getBoundingClientRect();
            return { rows: new Set(r.map((x) => Math.round(x.top))).size, heights: new Set(r.map((x) => Math.round(x.height))).size, name: n.width, inside: r.every((x) => x.left >= c.left && x.right <= c.right), spilled: b.some((e) => e.scrollWidth > e.clientWidth + 1),
              gaps: Math.max(...r.slice(1).map((x, i) => x.left - r[i].right)), looks: new Set(b.map((e) => getComputedStyle(e).backgroundColor + getComputedStyle(e).borderTopStyle + getComputedStyle(e).borderRadius)).size };
          }) };
        })()`;
        await shoot(`${size}-shelf-${lang}`); const m = window.__measured;
        ok(`${size} ${lang}: each work has its buttons in one tidy row`, m.over <= 0 && m.items.length === 2 && m.items.every((i) => i.rows === 1 && i.heights === 1 && i.inside && !i.spilled && i.gaps <= 12 && i.looks === 1 && i.name >= 150), json(m));
      }
    }
    setLanguage('ja', { persist: false });
    const made = await store().createBackup('full', { includeMeta: true }); await waitFor(() => !store().loading, 'backup made');
    if (!made) throw Error('backup: ' + store().error);
    const input = q('input[type=file][accept=".json,.zip,application/json,application/zip"]'), dt = new DataTransfer();
    dt.items.add(new File([made.parts[0].blob], made.parts[0].fileName)); input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true }));
    const check = await waitFor(() => q('[aria-label="バックアップ復元の確認"]'), 'backup preview');
    ok('a real backup opens its restore preview', check.textContent.includes('背景テスト'), check.textContent.slice(0, 200));
    const plain = qa('.byobu-shelf-glass button').filter((e) => e.offsetWidth && getComputedStyle(e).borderTopStyle === 'outset');
    ok('no button on the shelf is left with the look of the browser', plain.length === 0, json(plain.map((e) => e.textContent)));
    window.__measure = `(() => {
      const picks = [...document.querySelectorAll('.byobu-shelf-pick')]; picks[0].scrollIntoView({ block: 'center' });
      return picks.map((e) => { const r = e.getBoundingClientRect(), c = e.closest('.byobu-shelf-glass').getBoundingClientRect(), n = e.firstElementChild.getBoundingClientRect(); return [n.width, c.right - r.right, e.scrollWidth - e.clientWidth, c.right - Math.max(...[...e.children].map((x) => x.getBoundingClientRect().right))]; });
    })()`;
    await shoot('320x640-pick'); await shoot('393x873-pick'); const picks = window.__measured;
    ok('works to back up or restore show their names and stay inside the card', picks.length === 4 && picks.every(([n, a, o, b]) => n > 40 && a >= 0 && o <= 0 && b >= 0), json(picks));
    window.__measure = '';
    [...check.querySelectorAll('button')].find((e) => e.textContent.trim() === '取り消す').click(); await waitFor(() => !q('[aria-label="バックアップ復元の確認"]'), 'preview closed');
    q('[data-paper-switch]').click(); await sleep(100); await shoot('393x873-shelf-light'); q('[data-paper-switch]').click();
    window.__measure = ''; setLanguage('ja', { persist: false });

    /* ---------- stopped while the message is being written ---------- */
    const FOREST = '「森」へ移動する。';
    const send = () => click(q('.byobu-chat-send-btn'));
    const said = (s) => (s?.messages ?? []).filter((m) => m.role === 'user').map((m) => m.data);
    const realPut = db.sessions.put.bind(db.sessions);
    /** Run something at the moment the message is handed to the database. */
    const during = (act) => { db.sessions.put = (...a) => { db.sessions.put = realPut; const p = realPut(...a); queueMicrotask(act); return p; }; };
    const settledSend = async () => { await idle(); await sleep(250); };

    await chat(); setValue(box(), '保存中に停止'); await sleep(40);
    during(() => store().abortChatGeneration()); send(); await settledSend();
    ok('stopped while saving: the message is shown, and not in the composer too', json(said(store().activeSession)) === json(['保存中に停止']) && box().value === '' && !store().chatGenerating, json([said(store().activeSession), box().value]));

    await seed(); store().setChatMode(true); await waitFor(box, 'no chat yet');
    ok('there is no chat before the first message', store().activeSession === null && store().sessions.length === 0);
    await store().dispatchBoardAction(FOREST, 'bd', { item: woods }); await sleep(60);
    during(() => store().abortChatGeneration()); send(); await settledSend();
    ok('the first message opens its chat even when stopped', json(said(store().activeSession)) === json([FOREST]) && store().sessions.length === 1 && store().worldLocationId === 'woods', json([said(store().activeSession), store().sessions.length]));
    setValue(box(), '続き'); await sleep(40); send(); await waitFor(() => users().length === 2, 'next'); await settledSend();
    ok('and the next one goes into the same chat', (await db.sessions.count()) === 1, String(await db.sessions.count()));

    await chat(); const first = store().activeSession.id;
    await store().dispatchBoardAction(FOREST, 'bd', { item: woods }); await sleep(60);
    let moved; during(() => { moved = store().createChatSession(); }); send(); await waitFor(() => moved, 'left'); await moved; await settledSend();
    ok('another chat opened meanwhile is left alone', store().activeSession.id !== first && users().length === 0 && store().worldLocationId === null && json(said(await db.sessions.get(first))) === json([FOREST]) && json(said(store().sessions.find((s) => s.id === first))) === json([FOREST]), json([users().length, store().worldLocationId]));

    await chat(); setValue(box(), '閉じる直前'); await sleep(40);
    during(() => store().setChatMode(false)); send(); await sleep(300); store().setChatMode(true); await waitFor(box, 'reopened');
    ok('a chat closed while saving shows the message when opened again', json(said(store().activeSession)) === json(['閉じる直前']) && box().value === '', json(said(store().activeSession)));

    /* ---------- Lua ---------- */
    await seed();
    const work = await db.cartridges.get('bd');
    work.card.data.extensions.byobuEngine = { api: 1, lua: 'function on_input(ctx) return {} end' };
    await db.cartridges.put(work); await store().selectCartridge('bd'); await store().createChatSession(); await waitFor(box, 'chat');
    const { setEngineExecConsent, hashLuaSource } = await import('/src/core/byobuEngineProtocol.ts');
    setEngineExecConsent('bd', true, undefined, hashLuaSource(work.card.data.extensions.byobuEngine.lua));
    const realFuf = store().runFufEngineHook; let open; const gate = new Promise((r) => { open = r; }); const fuf = []; let hooked = 0;
    useViewerStore.setState({ runFufEngineHook: async (...a) => { fuf.push(a[0]); return null; }, runEngineHook: async (name, ...a) => { if (name === 'on_input') { hooked += 1; await gate; return { ok: true, handled: false }; } return realHook(name, ...a); } });
    setValue(box(), '止める'); await sleep(40); send(); await waitFor(() => hooked, 'Lua'); store().abortChatGeneration(); await sleep(40); open(); await sleep(120);
    ok('a stopped message does not reach the second script', !fuf.includes('onInput') && box().value === '止める', json(fuf));
    send(); await waitFor(() => users().length === 1, 'sent'); await idle();
    ok('a message that goes on still does', fuf.includes('onInput'), json(fuf));
    useViewerStore.setState({ runEngineHook: realHook, runFufEngineHook: realFuf });

    /* ---------- panels on a phone held sideways ---------- */
    await seed();
    for (const [icon, name] of [['assets', 'material'], ['cast', 'people']]) {
      click(q(`.work-actions [data-icon=${icon}]`).closest('button')); await waitFor(() => q('.byobu-floating-pane'), name); await sleep(200);
      for (const size of ['844x390', '932x430', '667x375', '390x335']) {
        window.__measure = `(() => {
          const p = document.querySelector('.byobu-floating-pane'), r = p.getBoundingClientRect(), at = (b) => { const x = b.getBoundingClientRect(); return document.elementFromPoint(x.left + x.width / 2, x.top + x.height / 2)?.closest('button,select') === b; };
          const tools = [...document.querySelectorAll('.work-actions button, .work-actions select')].filter((e) => e.offsetWidth);
          return { split: document.documentElement.dataset.split, header: document.querySelector('.work-header').getBoundingClientRect().bottom, top: r.top, bottom: r.bottom, h: innerHeight, tools: tools.length, blocked: tools.filter((b) => !b.disabled && !at(b)).length, own: [...p.querySelectorAll('.byobu-floating-head button')].every(at) };
        })()`;
        await shoot(`${size}-${name}`); const m = window.__measured;
        ok(`${size} ${name}: the panel leaves the tools free and fits`, m.top >= m.header && m.bottom <= m.h && m.tools > 5 && m.blocked === 0 && m.own, json(m));
      }
      window.__measure = '';
      click(q(`.work-actions [data-icon=${icon}]`).closest('button')); await waitFor(() => !q('.byobu-floating-pane'), name + ' closed');
    }

    /* ---------- a picture with transparent parts ---------- */
    await seed(); await seek(0); await settled('inn');
    ok('a transparent backdrop fades to the stage colour instead of cutting to it', getComputedStyle(q('.theatre > .theatre-backdrop')).backgroundColor === getComputedStyle(q('.theatre')).backgroundColor, getComputedStyle(q('.theatre > .theatre-backdrop')).backgroundColor);
    ok('no external request', window.__castArchiveFetchCalls.length === 0, json(window.__castArchiveFetchCalls));
  } catch (e) { failed.push('ABORT ' + (e?.stack ?? e)); } finally { window.fetch = realFetch; db.assets.get = realGet; delete db.sessions.put; useViewerStore.setState({ runEngineHook: realHook }); window.__measure = ''; setBoardAutoSendConsent('bd', false); closeScript(); }
}

/** A stuck step is reported with what came before it, instead of hanging the runner. */
export async function run() {
  const checks = [], failed = [];
  await Promise.race([scenario(checks, failed), sleep(170000).then(() => failed.push(`TIMEOUT after "${checks.at(-1)}"`))]);
  return { checks, failed };
}
