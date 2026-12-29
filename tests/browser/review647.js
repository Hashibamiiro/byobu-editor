// Findings of the independent 6.4.6 reviews, chat logs, and going between chat and script, reproduced through the real screens.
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

    /* ---------- a new chat while its first message is being written ---------- */
    const fresh = async () => { await seed(); store().setChatMode(true); await waitFor(box, 'no chat yet'); };
    await fresh(); let slow = slowPut();
    setValue(box(), 'ひとつめ'); await sleep(40); send(); await slow.started(); store().abortChatGeneration(); await sleep(40);
    setValue(box(), 'ふたつめ'); await sleep(40); send(); await sleep(80); slow.release(); await waitFor(() => users().length === 2, 'both'); await settledSend();
    ok('stopped and sent again at once, both messages are in one chat', (await stored()).length === 1 && json(said(store().activeSession)) === json(['ひとつめ', 'ふたつめ']) && json(asked.at(-1)).includes('ひとつめ'), json((await stored()).map(said)));

    await fresh(); await store().commitBoardBackdrop(woods); slow = slowPut();
    setValue(box(), '質問'); await sleep(40); send(); await slow.started();
    const reset = store().commitBoardBackdrop(null); await sleep(60); slow.release(); await reset; await settledSend();
    ok('a backdrop taken back meanwhile stays taken back', json((await stored())[0].backdropEvents.map((e) => e.cue.op)) === json(['show', 'reset']), json((await stored())[0].backdropEvents));

    await fresh(); await store().dispatchBoardAction(FOREST, 'bd', { item: woods }); await sleep(60); slow = slowPut();
    send(); await slow.started(); store().setChatMode(false); await sleep(40); slow.release(); await sleep(400); store().setChatMode(true); await waitFor(box, 'reopened');
    ok('opened again, the chat knows where it is', json(said(store().activeSession)) === json([FOREST]) && store().worldLocationId === 'woods', String(store().worldLocationId));

    await chat(); slow = slowPut();
    setValue(box(), '古い文'); await sleep(40); send(); await slow.started(); store().setChatMode(false); await sleep(40); store().setChatMode(true); await waitFor(box, 'reopened 2');
    setValue(box(), '新しい文'); await sleep(40); slow.release(true); await sleep(400);
    ok('a failed message does not come back into a chat opened again', box().value === '新しい文' && users().length === 0, box().value);

    /* ---------- the second script after a reply ---------- */
    await seed();
    const work = await db.cartridges.get('bd');
    work.card.data.extensions.byobuEngine = { api: 1, lua: 'function on_input(ctx) return {} end' };
    await db.cartridges.put(work); await store().selectCartridge('bd'); await store().createChatSession(); await waitFor(box, 'chat');
    const { setEngineExecConsent, hashLuaSource } = await import('/src/core/byobuEngineProtocol.ts');
    setEngineExecConsent('bd', true, undefined, hashLuaSource(work.card.data.extensions.byobuEngine.lua));
    const realFuf = store().runFufEngineHook; const fuf = []; let held = 0, open; let gate = new Promise((r) => { open = r; });
    useViewerStore.setState({ runFufEngineHook: async (...a) => { fuf.push(a[0]); return null; }, runEngineHook: async (name, ...a) => { if (name === 'on_reply') { held += 1; await gate; } return name === 'on_reply' || name === 'on_input' ? { ok: true, handled: false } : realHook(name, ...a); } });
    setValue(box(), 'Aの話'); await sleep(40); send(); await waitFor(() => held === 1, 'reply hook'); await store().createChatSession(); open(); await sleep(120);
    ok('a late reply script does not run on another chat', !fuf.includes('onOutput'), json(fuf));
    setValue(box(), 'Bの話'); await sleep(40); send(); await waitFor(() => held === 2, 'reply hook 2'); await sleep(120);
    ok('it does run on its own', fuf.includes('onOutput'), json(fuf));
    useViewerStore.setState({ runEngineHook: realHook, runFufEngineHook: realFuf });

    /* ---------- from the script to the chat ---------- */
    await fresh(); const guide = store().llmConfig; store().updateLlmConfig({ ...guide, stageTagGuide: true });
    const context = () => asked.at(-1).find((m) => m.content.includes('これまでの台本'))?.content ?? '';
    const menu = async () => { if (!q('.byobu-chat-popover')) click(q('.byobu-chat-menu-btn')); await waitFor(() => q('.byobu-chat-popover'), 'menu'); };
    await menu(); ok('the menu says the script will be given', q('[data-chat-script]')?.textContent.includes('最初の発言のときに'), q('[data-chat-script]')?.textContent);
    click(q('.byobu-chat-menu-btn'));
    await store().dispatchBoardAction(FOREST, 'bd', { item: woods }); await sleep(60); send(); await waitFor(() => users().length === 1, 'sent'); await settledSend();
    ok('the first message carries the whole script', context().includes('アリス「1行目の台詞」') && context().includes('ボブ「6行目の台詞」'), context().slice(0, 200));
    ok('and the place chosen on the board', asked.at(-1).some((m) => m.content.includes('現在の状態') && m.content.includes('場所：森')), json(asked.at(-1).map((m) => m.content.slice(0, 40))));

    /* ---------- and back, with what the chat changed ---------- */
    const reply = () => qa('.byobu-chat-bubble-assistant .byobu-chat-import-btn').at(-1);
    click(reply()); await waitFor(async () => (await dbScript()).lines.length === 7, 'imported');
    let last = (await dbScript()).lines.at(-1);
    ok('a reply taken to the script brings the forest', last.backdrop?.start?.asset === 'forest' && !last.backdrop.end, json(last));
    ok('and says so', store().notice.includes('背景'), store().notice);
    click(reply()); await waitFor(async () => (await dbScript()).lines.length === 8, 'imported 2');
    ok('the next one does not repeat it', !(await dbScript()).lines.at(-1).backdrop, json((await dbScript()).lines.at(-1)));
    setValue(box(), 'つづき'); await sleep(40); send(); await waitFor(() => users().length === 2, 'sent 2'); await settledSend();
    ok('lines taken from the chat are not sent back to it', context().split('わかった').length === 1 && context().includes('6行目'), context().slice(-200));
    await menu(); click(await waitFor(() => q('[data-chat-script-update]'), 'update')); await waitFor(() => store().activeSession.scriptContext?.lines === 8, 'updated');
    setValue(box(), 'もう一度'); await sleep(40); send(); await waitFor(() => users().length === 3, 'sent 3'); await settledSend();
    ok('unless the author asks for the script as it is now', context().includes('わかった'));
    await menu(); click(q('[data-chat-script-remove]')); await waitFor(() => !store().activeSession.scriptContext, 'removed');
    setValue(box(), 'なしで'); await sleep(40); send(); await waitFor(() => users().length === 4, 'sent 4'); await settledSend();
    ok('taken away, it is no longer sent', context() === '');
    store().updateLlmConfig({ ...guide, scriptContext: false }); await store().createChatSession(); await waitFor(box, 'new');
    setValue(box(), '設定なし'); await sleep(40); send(); await waitFor(() => users().length === 1, 'sent 5'); await settledSend();
    ok('nor when the setting is off', context() === '' && !store().activeSession.scriptContext);
    store().updateLlmConfig(guide);

    /* ---------- the menu on a phone ---------- */
    await store().createChatSession('とても長い題名のチャット'.repeat(5)); await waitFor(box, 'long title');
    for (const lang of ['ja', 'en']) {
      setLanguage(lang, { persist: false }); await sleep(150); await menu();
      for (const size of ['320x640', '360x740', '390x844']) {
        window.__measure = `(() => {
          const p = document.querySelector('.byobu-chat-popover'), r = p.getBoundingClientRect();
          const rows = [...p.querySelectorAll('.byobu-chat-session-row')].map((row) => { const b = [...row.children].map((e) => e.getBoundingClientRect()); return { n: b.length, name: b[0].width, inside: b.every((x) => x.left >= r.left && x.right <= r.right), size: Math.min(...b.slice(1).map((x) => Math.min(x.width, x.height))), order: b[0].right <= b[1].left && b[1].right <= b[2].left }; });
          return { rows, left: r.left, right: innerWidth - r.right, top: r.top, over: p.scrollWidth - p.clientWidth };
        })()`;
        await shoot(`${size}-menu-${lang}`); const m = window.__measured;
        ok(`${size} ${lang}: each chat has its name, save and delete in one row`, m.rows.length >= 3 && m.rows.every((x) => x.n === 3 && x.name >= 90 && x.inside && x.size >= 32 && x.order) && m.left >= 0 && m.right >= 0 && m.top >= 0 && m.over <= 0, json(m));
      }
    }
    window.__measure = ''; setLanguage('ja', { persist: false }); click(q('.byobu-chat-menu-btn'));

    /* ---------- a chat as a file ---------- */
    await fresh(); await store().dispatchBoardAction(FOREST, 'bd', { item: woods }); await sleep(60); send(); await waitFor(() => users().length === 1, 'log chat'); await settledSend();
    const original = await db.sessions.get(store().activeSession.id);
    let saved = null, savedName = ''; const realUrl = URL.createObjectURL.bind(URL), realClick = HTMLAnchorElement.prototype.click;
    URL.createObjectURL = (b) => { if (b.type === 'application/json') saved = b; return realUrl(b); };
    HTMLAnchorElement.prototype.click = function () { if (this.download) savedName = this.download; else realClick.call(this); };
    await menu(); click(q('[data-chat-log-save]')); await waitFor(() => saved, 'saved file');
    URL.createObjectURL = realUrl; HTMLAnchorElement.prototype.click = realClick;
    ok('the save button writes a file named after the work and the chat', /^背景テスト_チャット 1_\d{8}\.json$/.test(savedName), savedName);
    const load = async (file) => { const input = q('input[type=file][accept=".json"]'), dt = new DataTransfer(); dt.items.add(file); input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true })); await sleep(350); };
    store().setChatMode(false); await sleep(60); await load(new File([saved], savedName));
    const same = (s) => { const { id, cartridgeId, updatedAt, title, ...rest } = s; return json(rest); };
    const sorted = (s) => json(JSON.parse(same(s), (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v)));
    const copy = await db.sessions.get(store().activeSession.id);
    ok('loaded again it is another chat with everything in it', copy.id !== original.id && copy.title === 'チャット 1 (2)' && sorted(copy) === sorted(original), json([copy.title, sorted(copy), sorted(original)]));
    ok('and it is open, in the forest', store().chatMode && store().worldLocationId === 'woods' && await settled('forest'), json([store().chatMode, store().worldLocationId, layers()]));
    setValue(box(), '続きから'); await sleep(40); send(); await waitFor(() => users().length === 2, 'continued'); await settledSend();
    ok('one can go on in it, and the first one is untouched', json(await db.sessions.get(original.id)) === json(original) && json(asked.at(-1)).includes('森'));
    const count = (await stored()).length;
    await load(new File(['{"byobu":{"format":"byobu-chat","version":9}}'], 'new.json'));
    ok('a file from a newer version is refused with a reason', (store().error ?? '').includes('新しい版') && (await stored()).length === count, store().error);
    // In a work that has neither the place nor the picture.
    const other = await db.cartridges.get('bd'); other.id = 'other'; other.name = '別の作品'; other.card = structuredClone(other.card);
    delete other.card.data.extensions.byobuWorld; other.card.data.extensions.byobu.background = ''; other.card.data.extensions.byobu.lines = [line(1, 'a')];
    await db.assets.bulkPut((await db.assets.where('cartridgeId').equals('bd').toArray()).filter((a) => !['forest', 'inn', 'rain', 'lit'].includes(a.name)).map((a) => ({ ...a, cartridgeId: 'other' })));
    await db.cartridges.put(other); await store().bootstrap(); await store().selectCartridge('other'); await waitFor(() => store().activeCartridge?.id === 'other' && !store().loading, 'other work'); await sleep(150);
    await load(new File([saved], savedName));
    ok('in another work the words come, without a place it does not have', json(said(store().activeSession)) === json([FOREST]) && store().worldLocationId === null && (store().notice ?? '').includes('別の作品「背景テスト」'), json([store().notice, store().worldLocationId]));
    click(reply()); await waitFor(async () => (await db.cartridges.get('other')).card.data.extensions.byobu.lines.length === 2, 'imported 3');
    ok('nor does a missing picture get into its script', !(await db.cartridges.get('other')).card.data.extensions.byobu.lines[1].backdrop);

    /* ---------- the board beside the script ---------- */
    await seed(); await seek(2);
    const board = async () => { store().setActiveBoardId('map'); await waitFor(() => q('[data-interactive-board=map]'), 'board'); click(q('[data-board-pin=woods]')); await sleep(60); };
    await board(); const put = () => q('[data-board-line-backdrop=woods]');
    ok('with the script open, the board offers the line on stage', put()?.textContent === '台本の3行目の背景にする', put()?.textContent);
    window.__measure = ''; await shoot('390x844-board');
    click(put()); await waitFor(async () => (await dbScript()).lines[2].backdrop?.start, 'line backdrop');
    ok('pressing it sets that line, keeps its other cue and starts no chat', json((await dbScript()).lines[2].backdrop) === json({ end: { op: 'hide' }, start: show('forest', { fx: 'fade', ms: 300 }) }) && !store().chatMode && store().stagePosition.index === 2 && await settled('forest'), json([(await dbScript()).lines[2].backdrop, layers()]));
    const realConfirm = window.confirm; let question = ''; window.confirm = (m) => { question = m; return false; };
    await seek(4); await board(); click(put()); await sleep(200); window.confirm = realConfirm;
    ok('a cue already there is not replaced without asking', question.includes('5行目') && (await dbScript()).lines[4].backdrop.start.op === 'reset', question);
    store().setChatMode(true); await sleep(100); await board();
    ok('in a chat the board only speaks to the chat', !put() && !!q('[data-board-backdrop-commit=woods]'));
    store().setActiveBoardId(null);

    /* ---------- the axes, on both sides ---------- */
    await seed();
    const axes = await db.cartridges.get('bd');
    axes.card.data.extensions.byobuWorld.axes = [{ id: 'time', label: '時間帯', target: 'stage', applyMode: 'immediate', surfaces: ['stage', 'cutin', 'solo'], options: [{ id: 'day', label: '昼' }, { id: 'night', label: '夜' }] }];
    await db.cartridges.put(axes);
    await store().selectCartridge('bd'); await store().createChatSession(); await waitFor(box, 'axis chat');
    setValue(box(), '昼の話'); await sleep(40); send(); await waitFor(() => users().length === 1, 'axis sent'); await settledSend();
    store().setChatMode(false); await store().selectSession(''); await waitFor(() => !store().activeSession && q('[data-world-axis=time]'), 'axis bar beside the script');
    const pick = (label) => click([...qa('[data-world-axis=time] button')].find((e) => e.textContent.trim() === label));
    pick('夜'); await sleep(60);
    ok('beside the script, the axis bar answers', store().worldAxesState.time === 'night' && !!q('[data-world-axis=time] .byobu-axis-btn--active'));
    store().setChatMode(true); await waitFor(() => box() && store().activeSession, 'chat with axis'); await sleep(150);
    ok('what was chosen there goes along into the chat', store().worldAxesState.time === 'night' && json((await db.sessions.get(store().activeSession.id)).worldManualEvents?.at(-1)?.axes) === json({ time: 'night' }), json([store().worldAxesState, store().activeSession.worldManualEvents]));
    store().updateLlmConfig({ ...guide, stageTagGuide: true });
    setValue(box(), '夜の話'); await sleep(40); send(); await waitFor(() => users().length === 2, 'axis sent 2'); await settledSend();
    ok('and is told to the AI', asked.at(-1).some((m) => m.content.includes('時間帯：夜')), json(asked.at(-1).map((m) => m.content.slice(0, 60))));
    store().updateLlmConfig(guide);
    pick('昼'); await sleep(150); store().setChatMode(false); await sleep(60);
    ok('back at the script, the choice made in the chat is still there', store().worldAxesState.time === 'day' && q('[data-world-axis=time] .byobu-axis-btn--active')?.textContent.trim() === '昼');

    /* ---------- a picture moved aside, dimmed or transparent ---------- */
    await seed();
    const hole = document.createElement('canvas'); hole.width = 64; hole.height = 64; hole.getContext('2d').fillStyle = '#00f'; hole.getContext('2d').fillRect(24, 24, 16, 16);
    await db.assets.put({ cartridgeId: 'bd', name: 'hole', mime: 'image/png', blob: await new Promise((r) => hole.toBlob(r, 'image/png')) });
    await db.assets.put({ cartridgeId: 'bd', name: 'red', mime: 'image/png', blob: await png('#ff0000') });
    const row = await db.cartridges.get('bd'), book = { base: {}, scenes: {}, lines: { 1: { pan: 40, light: 130 } } };
    Object.assign(row.card.data.extensions.byobu, { background: 'red', initialCast: [], book, direction: {}, lines: [{ lineId: 'l1', speaker: 'narrator', text: '一', audioParts: ['voice.wav'] }, { lineId: 'l2', speaker: 'narrator', text: '二', audioParts: ['long.wav'], backdrop: { start: show('hole', { fx: 'fade', ms: 1500 }) } }] });
    await db.assets.put({ cartridgeId: 'bd', name: 'long.wav', mime: 'audio/wav', blob: wav(2.2) });
    await db.cartridges.put(row); await store().selectCartridge('bd'); await waitFor(() => !store().loading && q('.theatre'), 'moved'); await sleep(200);
    const { assetResolver } = await import('/src/core/assetResolver.ts'); await assetResolver.refresh('bd'); await seek(0); await sleep(400);
    const film = async (x, act) => {
      const r = q('.theatre').getBoundingClientRect();
      window.__film = { x: r.left + r.width * x, y: r.top + r.height * 0.3, width: 8, height: 8, scale: 1 }; await waitFor(() => window.__filming, 'film'); await act(); window.__film = null; await waitFor(() => window.__filmed, 'film end');
      const out = [];
      for (const data of window.__filmed) { const img = new Image(); img.src = 'data:image/png;base64,' + data; await img.decode(); const g = probe.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, 1, 1); out.push([...g.getImageData(0, 0, 1, 1).data].slice(0, 3)); }
      return out;
    };
    const play = async () => { click(await waitFor(() => q('[data-cast-play]'), 'play')); await waitFor(() => store().castTurn, 'started'); await waitFor(() => !store().castTurn, 'played', 20000); await sleep(200); };
    const beside = await film(0.05, play), between = beside.filter(([r]) => r > 40 && r < 235).length;
    ok('beside a picture that was moved, the old one fades out instead of being cut', between >= 3 && json(beside.at(-1)) === json([21, 16, 14]), json([between, beside.at(-1), beside.length]));
    await seek(1); await sleep(300);
    const spots = []; for (const x of [0.05, 0.5, 0.95]) spots.push((await film(x, () => sleep(150))).at(-1));
    ok('dimming or brightening a transparent picture leaves one stage colour', spots.every((c) => json(c) === json([21, 16, 14])), json(spots));

    /* ---------- windows and a text pane that was moved ---------- */
    await seed();
    const tools = `(() => {
      const p = document.querySelector('.byobu-floating-pane'), r = p.getBoundingClientRect(), at = (b) => { const x = b.getBoundingClientRect(); return document.elementFromPoint(x.left + x.width / 2, x.top + x.height / 2)?.closest('button,select') === b; };
      const all = [...document.querySelectorAll('.work-actions button, .work-actions select')].filter((e) => e.offsetWidth);
      return { header: document.querySelector('.byobu-viewer-bar').getBoundingClientRect().bottom, top: r.top, bottom: r.bottom, h: innerHeight, n: all.length, blocked: all.filter((b) => !b.disabled && !at(b)).length };
    })()`;
    window.__hold = '844x390'; await waitFor(() => innerWidth === 844 && innerHeight === 390, 'sideways'); await sleep(300);
    click([...document.querySelectorAll('button')].find((e) => e.textContent.trim() === 'シームレス' && e.offsetWidth)); await sleep(300);
    const grip = q('[data-seamless-resize-top]'), g0 = grip.getBoundingClientRect(), at = (type, y) => grip.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, button: 0, buttons: 1, clientX: g0.left + 40, clientY: y }));
    grip.setPointerCapture = () => {}; grip.hasPointerCapture = () => false;
    for (const [icon, name] of [['assets', 'material'], ['cast', 'people']]) {
      click(q(`.work-actions [data-icon=${icon}]`).closest('button')); await waitFor(() => q('.byobu-floating-pane'), name); await sleep(250);
      if (icon === 'assets') { at('pointerdown', g0.top + 2); at('pointermove', g0.top + 102); at('pointerup', g0.top + 102); await sleep(300); }
      const m = (0, eval)(tools);
      ok(`${name}: a window makes room when the text pane and its tools are moved down`, m.header > 100 && m.top >= m.header && m.bottom <= m.h && m.bottom - m.top >= 120 && m.blocked === 0, json(m));
      await shoot('hold-' + name);
      click(q(`.work-actions [data-icon=${icon}]`).closest('button')); await waitFor(() => !q('.byobu-floating-pane'), name + ' closed');
    }
    const probePane = document.createElement('section'); probePane.className = 'byobu-floating-pane backdrop-pane'; probePane.style.height = '600px'; document.body.append(probePane);
    const pp = probePane.getBoundingClientRect(); probePane.remove();
    ok('the backdrop window keeps clear of the tools as well', pp.top >= q('.byobu-viewer-bar').getBoundingClientRect().bottom && pp.bottom <= innerHeight, json([pp.top, pp.bottom]));
    click([...document.querySelectorAll('button')].find((e) => e.textContent.trim() === '通常表示' && e.offsetWidth)); window.__hold = ''; await sleep(400);

    /* ---------- the shelf ---------- */
    await seed();
    const wide = await db.cartridges.get('bd'); wide.name = 'UnbrokenWorkTitle'.repeat(7); await db.cartridges.put(wide);
    store().closeCartridge(); await store().bootstrap(); await waitFor(() => q('[data-shelf-item]'), 'shelf');
    click([...q('[data-shelf-item]').querySelectorAll('button')][1]); await waitFor(() => q('[data-shelf-card=modules] fieldset'), 'export form');
    for (const size of ['320x640', '390x844']) {
      window.__measure = '({ over: document.documentElement.scrollWidth - innerWidth })'; await shoot(`${size}-export`);
      ok(`${size}: a long title without spaces fits the export form`, window.__measured.over <= 0, json(window.__measured));
    }
    window.__measure = '';
    const cancel = [...q('[data-shelf-card=modules] fieldset').querySelectorAll('button')].at(-1); click(cancel); await waitFor(() => !q('[data-shelf-card=modules] fieldset'), 'form closed');
    let files = 0; HTMLAnchorElement.prototype.click = function () { if (this.download) files += 1; else realClick.call(this); };
    const cardJson = q('[data-st-card-export]'); cardJson.click(); cardJson.click(); await sleep(700); HTMLAnchorElement.prototype.click = realClick;
    ok('pressing card JSON twice makes one file', files === 1 && !cardJson.disabled, String(files));
    const plain = qa('[data-shelf-paper] button').filter((e) => e.offsetWidth && getComputedStyle(e).borderTopStyle === 'outset');
    ok('no button around the shelf has the look of the browser', plain.length === 0, json(plain.map((e) => e.textContent)));
    await shoot('390x844-shelf-end');
    ok('no external request', window.__castArchiveFetchCalls.length === 0, json(window.__castArchiveFetchCalls));
  } catch (e) { failed.push('ABORT ' + (e?.stack ?? e)); } finally { window.fetch = realFetch; db.assets.get = realGet; delete db.sessions.put; useViewerStore.setState({ runEngineHook: realHook }); window.__measure = ''; setBoardAutoSendConsent('bd', false); closeScript(); }
}

/** A stuck step is reported with what came before it, instead of hanging the runner. */
export async function run() {
  const checks = [], failed = [];
  await Promise.race([scenario(checks, failed), sleep(230000).then(() => failed.push(`TIMEOUT after "${checks.at(-1)}"`))]);
  return { checks, failed };
}
