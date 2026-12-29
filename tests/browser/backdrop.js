// Isolated browser checks for stage backdrops: script cues, playback, editing,
// board confirmation, chat rewind. Synthetic data only; the LLM is a local mock.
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

export async function run() {
  const checks = [], failed = [];
  const ok = (name, value, detail = '') => { if (value) checks.push(name); else failed.push(name + (detail ? ` — ${detail}` : '')); };
  const realFetch = window.fetch;
  let llmCalls = 0, llmFail = false;
  window.fetch = (input, init) => {
    const url = String(input?.url ?? input);
    if (url.includes('/mock-llm/')) {
      llmCalls += 1;
      if (llmFail) return Promise.resolve(new Response('{}', { status: 500 }));
      return Promise.resolve(new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: '「わかった」' } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    }
    return realFetch(input, init);
  };
  try {
    setLanguage('ja', { persist: false });
    await seed();
    /* ---------- same picture however the line is reached ---------- */
    ok('home shows the work backdrop with both characters', await settled('inn') && players() === 2, json([layers(), players()]));
    const expected = ['inn', 'forest', 'forest', '', 'inn', 'rain'];
    const got = [];
    for (const i of [0, 1, 2, 3, 4, 5, 3, 1, 4, 0]) { await seek(i); got.push([i, await settled(expected[i]), players()]); }
    ok('seeking forward and backward always lands on the computed backdrop, characters untouched', got.every(([, right, n]) => right && n === 2), json(got));
    await seek(3);
    const modes = q('select[aria-label="舞台表示"]');
    ok('"backdrop only" stays selectable while the backdrop is absent', !!modes.querySelector('option[value="bg"]'));
    setValue(modes, 'bg'); await sleep(120);
    ok('"backdrop only" on an empty moment shows no characters', players() === 0 && layers().join() === '', json([players(), layers()]));
    setValue(q('select[aria-label="舞台表示"]'), 'stage');

    /* ---------- playback ---------- */
    await seek(0); await settled('inn');
    const seen = { max: 0, faded: false, dark: false, order: [] };
    const watch = setInterval(() => {
      const els = qa('.theatre > .theatre-backdrop');
      seen.max = Math.max(seen.max, els.length);
      if (els.some((el) => getComputedStyle(el).animationName === 'theatre-backdrop-in' && els.length === 2)) seen.faded = true;
      const turn = store().castTurn?.index;
      const top = layers().at(-1);
      if (turn !== undefined && top !== '?' && seen.order.at(-1) !== `${turn}:${top}`) seen.order.push(`${turn}:${top}`);
      if (turn !== undefined && turn < 2 && !els.some((el) => pic(el)?.naturalWidth && getComputedStyle(el).visibility !== 'hidden')) seen.dark = true;
    }, 15);
    click(q('[data-cast-play]'));
    await waitFor(() => store().castTurn?.index === 1, 'line 2 playing');
    await waitFor(() => seen.faded, 'cross-fade');
    await shoot('playback-crossfade');
    await waitFor(() => !store().castTurn && store().stagePosition?.index === 5, 'playback finished', 20000);
    clearInterval(watch);
    ok('forward playback cross-fades with at most two images and never goes dark', seen.faded && seen.max === 2 && !seen.dark, json(seen));
    ok('end cues apply after the speech: hide after line 3, rain after line 5',
      ['0:inn', '1:forest', '2:forest', '3:', '4:inn', '5:rain'].every((x) => seen.order.includes(x)), json(seen.order));
    await seek(0); await seek(1);
    ok('a manual seek does not animate', qa('.theatre > .theatre-backdrop').every((el) => getComputedStyle(el).animationName === 'none'));

    /* ---------- editing from the script panel ---------- */
    await seek(0);
    openScript(0);
    click(await waitFor(() => q('[data-backdrop-open]:not(:disabled)'), 'backdrop button'));
    await waitFor(() => q('[data-backdrop-op="line"]'), 'backdrop editor');
    await waitFor(() => !q('[data-backdrop-op="line"] option[value="show"]').disabled, 'images listed');
    ok('the panel says which backdrop precedes the line', /inn/.test(q('[data-backdrop-before]').textContent), q('[data-backdrop-before]')?.textContent);
    setValue(q('[data-backdrop-op="line"]'), 'show'); await sleep(60);
    setValue(q('[data-backdrop-asset="line"]'), 'rain');
    ok('choosing an image previews it on the stage without saving', await settled('rain') && !(await dbScript()).lines[0].backdrop, json(layers()));
    await shoot('line-editor');
    await shoot('390-line-editor');
    const m = window.__box;
    ok('at 390px the panel leaves most of the stage visible', m.width === 390 && m.pane.right <= 390 && m.pane.bottom <= m.stage.top + (m.stage.bottom - m.stage.top) * 0.35, json(m));
    const paneBox = q('.backdrop-pane').getBoundingClientRect();
    ok('the panel stays inside the window', paneBox.left >= 0 && paneBox.right <= innerWidth && paneBox.bottom <= innerHeight, json(paneBox));
    click(q('[data-backdrop-cancel]'));
    ok('cancel restores the saved picture', await settled('inn') && !q('[data-backdrop-editor]') && !(await dbScript()).lines[0].backdrop);
    ok('focus returns to the button that opened the panel', await waitFor(() => document.activeElement === q('[data-backdrop-open]'), 'focus').then(() => true, () => false), document.activeElement?.outerHTML?.slice(0, 120));
    click(q('[data-backdrop-open]'));
    await waitFor(() => q('[data-backdrop-op="line"]') && !q('[data-backdrop-op="line"] option[value="show"]').disabled, 'editor again');
    const input = q('[data-backdrop-file]');
    const files = new DataTransfer();
    files.items.add(new File([await png('#abcdef')], '夜の港.png', { type: 'image/png' }));
    input.files = files.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await waitFor(() => q('[data-backdrop-asset="line"]')?.value === '夜の港.png' && !q('[data-backdrop-apply]').disabled, 'uploaded image chosen');
    ok('an added image is selected and previewed', await settled('#abcdef'), json(layers()));
    click(q('[data-backdrop-apply]'));
    await waitFor(() => !q('[data-backdrop-editor]'), 'editor closed after save');
    const saved = await dbScript();
    ok('the cue is saved on that line only', json(saved.lines[0].backdrop) === json({ start: { fx: 'fade', ms: 600, op: 'show', asset: '夜の港.png' } }) || saved.lines[0].backdrop?.start?.asset === '夜の港.png', json(saved.lines[0].backdrop));
    ok('other lines, audio and characters are unchanged', json(saved.lines.slice(1)) === json(script().lines.slice(1)) && json(saved.cast) === json(script().cast));
    // Stale tab: another connection saved in between.
    const other = await db.cartridges.get('bd');
    other.card.data.extensions.byobu.lines[5].text = '別タブの編集';
    await db.cartridges.put(other);
    const refused = await store().saveBackdropCue(0, 'start', null, saved).then(() => '', (e) => e.message);
    ok('saving over another tab is refused and keeps its edit', /更新されています/.test(refused) && (await dbScript()).lines[5].text === '別タブの編集' && !!(await dbScript()).lines[0].backdrop, refused);
    closeScript();

    /* ---------- boards ---------- */
    await seed();
    localStorage.setItem('byobu:llm-config:v1', json({ activePresetId: 'mock', autoSpeak: false, stageTagGuide: false,
      presets: [{ id: 'mock', name: 'Mock', baseUrl: `${location.origin}/mock-llm/v1`, model: 'm', temperature: 0, maxTokens: 64, stream: false, systemPrompt: '', customPrompts: [], phiPrompt: '' }] }));
    store().updateLlmConfig(JSON.parse(localStorage.getItem('byobu:llm-config:v1')));
    await store().createChatSession();
    await waitFor(() => store().chatMode && q('.byobu-chat-input'), 'chat');
    ok('chat starts on the script backdrop', await settled('inn'), json(layers()));
    const openBoard = async (id) => { store().setActiveBoardId(id); await waitFor(() => q(`[data-interactive-board="${id}"]`), 'board ' + id); };
    await openBoard('map');
    click(q('[data-board-pin="woods"]')); await sleep(80);
    await shoot('board');
    click(q('[data-board-confirm-btn]'));
    await waitFor(() => q('[data-pending-backdrop="woods"]') && q('.byobu-chat-input').value.includes('森'), 'draft with notice');
    ok('opening, selecting and drafting do not change the backdrop', await settled('inn'), json(layers()));
    await shoot('draft-notice');
    setValue(q('.byobu-chat-input'), ''); await sleep(60);
    ok('emptying the draft withdraws the pending backdrop', !q('[data-pending-backdrop]') && !store().pendingBackdrop);

    await openBoard('map'); click(q('[data-board-pin="woods"]')); await sleep(60); click(q('[data-board-confirm-btn]'));
    await waitFor(() => q('[data-pending-backdrop="woods"]'), 'pending again');
    await store().sendChatMessage(q('.byobu-chat-input').value);
    ok('sending the message changes the backdrop', await settled('forest') && !q('[data-pending-backdrop]'), json(layers()));
    let sess = await db.sessions.get(store().activeSession.id);
    ok('the change is stored on the sent message together with the place',
      sess.messages[0].backdrop?.cue.asset === 'forest' && sess.messages[0].backdrop.locationId === 'woods', json(sess.messages[0]));
    store().setChatMode(false); await sleep(60);
    ok('normal script viewing ignores the chat backdrop', await settled('inn'), json(layers()));
    store().setChatMode(true); await sleep(60);
    ok('returning to the chat shows it again', await settled('forest'), json(layers()));

    // A reply that fails must not undo what was sent, and a blocked send must not change anything.
    await openBoard('bag');
    const calls = llmCalls;
    click(q('[data-board-backdrop-commit="lantern"]'));
    ok('"without sending" changes the backdrop and calls no LLM', await settled('lit') && llmCalls === calls, json([layers(), llmCalls - calls]));
    await store().commitBoardBackdrop({ boardId: 'bag', itemId: 'lantern' });
    sess = await db.sessions.get(store().activeSession.id);
    ok('confirming the same thing twice records it once', sess.backdropEvents?.length === 1, json(sess.backdropEvents));
    const missing = await store().commitBoardBackdrop({ boardId: 'bag', itemId: 'key' }).then(() => '', (e) => e.message);
    ok('a missing image is refused and the stage stays as it was', /見つかりません/.test(missing) && await settled('lit'), missing);
    await openBoard('bag');
    click(await waitFor(() => q('[data-board-card-action="key"]'), 'broken card'));
    await waitFor(() => q('[data-pending-backdrop="key"]'), 'pending broken');
    await store().sendChatMessage(q('.byobu-chat-input').value);
    sess = await db.sessions.get(store().activeSession.id);
    ok('a message with a broken rule is still sent, unchanged backdrop, with a notice',
      await settled('lit') && sess.messages.at(-2).role === 'user' && !sess.messages.at(-2).backdrop, json([layers(), store().notice]));
    ok('a rule is taken only for the board item, never from typed text', await store().sendChatMessage('森へ移動する') && await settled('lit'));
    await openBoard('map');
    click(await waitFor(() => q('[data-board-backdrop-reset]'), 'reset button'));
    ok('"back to script backdrop" returns to the script', await settled('inn'), json(layers()));
    await store().commitBoardBackdrop({ boardId: 'map', itemId: 'woods' });
    await settled('forest');

    // Reload: everything comes back from the database.
    const sid = store().activeSession.id;
    await store().selectCartridge('bd');
    await waitFor(() => store().activeSession?.id === sid, 'session after reload');
    store().setChatMode(true); await sleep(80);
    ok('after reopening the work the backdrop and place are the same', await settled('forest') && store().worldLocationId === 'woods', json([layers(), store().worldLocationId]));

    // Rewind: drop everything after the first message.
    const full = await db.sessions.get(sid);
    await db.sessions.put({ ...full, messages: full.messages.slice(0, 1).map((m) => ({ ...m, backdrop: undefined })) });
    await store().selectCartridge('bd'); store().setChatMode(true); await sleep(80);
    ok('removing the messages withdraws the backdrops confirmed on them', await settled('inn'), json(layers()));

    // No session yet: confirmation waits in memory and moves into the first chat.
    await seed();
    await store().commitBoardBackdrop({ boardId: 'map', itemId: 'woods' });
    ok('a board can change the stage before any chat exists', await settled('forest') && (await db.sessions.count()) === 0, json(layers()));
    await store().sendChatMessage('こんにちは');
    sess = (await db.sessions.toArray())[0];
    ok('the first chat inherits it', sess?.backdropEvents?.length === 1 && await settled('forest'), json(sess?.backdropEvents));
    await store().createChatSession();
    ok('a new chat starts from the script again', await settled('inn'), json(layers()));

    /* ---------- world editor ---------- */
    store().setBoardEditorOpen(true);
    await waitFor(() => q('[data-backdrop-op="pin:woods"]'), 'pin field');
    await waitFor(() => !q('[data-backdrop-op="pin:woods"] option[value="show"]').disabled, 'world images');
    q('[data-backdrop-op="pin:woods"]').scrollIntoView({ block: 'center' }); await sleep(100);
    await shoot('world-editor');
    setValue(q('[data-backdrop-op="pin:woods"]'), 'hide'); await sleep(60);
    click(q('[data-world-editor-save]'));
    await waitFor(async () => (await db.cartridges.get('bd')).card.data.extensions.byobuWorld.boards[0].pins[0].stageBackdrop?.op === 'hide', 'world saved');
    const savedWorld = (await db.cartridges.get('bd')).card.data.extensions.byobuWorld;
    ok('the world editor saves the rule and keeps the others', savedWorld.boards[1].cards[0].stageBackdrop.asset === 'lit', json(savedWorld.boards));
    for (const lang of ['en', 'zh-CN', 'zh-TW', 'ko']) {
      setLanguage(lang, { persist: false }); await sleep(200);
      const text = q('[data-backdrop-fields="pin:woods"]').parentElement.textContent;
      ok(`world editor field has no Japanese left in ${lang}`, !/[\u3040-\u30ff]/.test(text), text);
    }
    store().setBoardEditorOpen(false); store().setChatMode(false); await sleep(100);
    setLanguage('en', { persist: false });
    openScript(1);
    click(await waitFor(() => q('[data-backdrop-open]:not(:disabled)'), 'backdrop button en'));
    await waitFor(() => q('[data-backdrop-asset="line"]'), 'en editor');
    for (const lang of ['en', 'zh-CN', 'zh-TW', 'ko']) {
      setLanguage(lang, { persist: false }); await sleep(200);
      const text = q('.backdrop-pane').textContent;
      ok(`line editor has no Japanese left in ${lang}`, !/[\u3040-\u30ff]/.test(text), text);
    }
    click(q('[data-backdrop-cancel]'));
    closeScript();
    setLanguage('ja', { persist: false });
    ok('no external request was made', window.__castArchiveFetchCalls.length === 0, json(window.__castArchiveFetchCalls));
  } catch (e) {
    failed.push('ABORT ' + (e?.stack ?? e));
  } finally {
    window.fetch = realFetch;
  }
  return { checks, failed };
}
