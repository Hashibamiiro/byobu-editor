// Isolated real-browser checks for the compact 音声を再採用 dialog (readopt289, localhost:4185).
// Preserves the readopt288 acceptance suite separately; this module covers compact card UI,
// 44px targets, accessible names, real audio playback/stop/close/end/error/race behavior.
import {db} from '/src/db/database.ts';
import {useViewerStore} from '/src/store/useViewerStore.ts';
import {useScriptNav} from '/src/store/scriptNav.ts';
import {setSoundLine} from '/src/store/soundNav.ts';
import {useDirectionNav} from '/src/store/directionNav.ts';
import {ttsClient} from '/src/core/ttsClient.ts';

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, label, timeout = 15000) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (e) { last = e; }
    await sleep(50);
  }
  throw Error('timeout: ' + label + (last ? ` (${last?.message ?? last})` : ''));
}
const barBtn = label => document.querySelector(`.byobu-viewer-bar button[aria-label="${label}"]`);
const panel = () => document.querySelector('dialog.script-editor');
const text = (sel, root = document) => (root.querySelector(sel)?.textContent ?? '').trim();
const dbScript = async id => (await db.cartridges.get(id)).card.data.extensions.byobu;
const dbLine = async (id, i) => (await dbScript(id)).lines[i];
const readoptDialog = () => panel()?.querySelector('[data-readopt-dialog]');
const readoptOpen = () => panel()?.querySelector('[data-voice-readopt]');
const readoptOption = (kind, takeId) => [...(readoptDialog()?.querySelectorAll('[data-readopt-option]') ?? [])]
  .find(o => o.dataset.readoptOption === kind && (kind !== 'take' || o.dataset.takeId === takeId));
const textBuf = value => new TextEncoder().encode(value).buffer;
function makeWav(ms = 80, rate = 8000, freq = 440) {
  const frames = Math.max(1, Math.round(rate * ms / 1000));
  const buf = new ArrayBuffer(44 + frames * 2);
  const v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i += 1) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + frames * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true);
  v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, frames * 2, true);
  for (let i = 0; i < frames; i += 1) v.setInt16(44 + i * 2, Math.round(Math.sin(2 * Math.PI * freq * i / rate) * 7000), true);
  return new Uint8Array(buf);
}
async function hashBytes(data) {
  const b = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  let h = 2166136261;
  for (let i = 0; i < b.length; i += 1) { h ^= b[i]; h = Math.imul(h, 16777619); }
  return `${b.length}:${(h >>> 0).toString(16)}`;
}
async function snapshot(id) {
  const [cartridges, audio] = await Promise.all([
    db.cartridges.toArray(), db.audio.where('owner').equals(id).toArray(),
  ]);
  const store = useViewerStore.getState();
  return JSON.stringify({
    card: cartridges.map(c => c.card).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
    audio: await Promise.all(audio.map(async a => `${a.key}|${await hashBytes(a.data)}`)).then(rows => rows.sort()),
    storeCard: store.activeCartridge?.card ?? null,
    storeId: store.activeCartridge?.id ?? null,
  });
}
function setControl(el, value) {
  if (!el) throw Error('control missing');
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
  setter.call(el, value);
  el.dispatchEvent(new Event(el instanceof HTMLTextAreaElement ? 'input' : 'change', {bubbles: true}));
}
async function click(el, label = 'element', wait = 55) {
  if (!el) throw Error('missing: ' + label);
  el.click();
  if (wait) await sleep(wait);
}
const escape = () => (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));
const lineSpan = i => document.querySelector(`.byobu-chat-scroll [data-line="${i}"] .audio-line`);

async function resetApp() {
  await ttsClient.openAudio('');
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map(t => t.clear())));
  useViewerStore.setState({
    overlayMode: '', activeCartridge: null, activeSession: null, sessions: [], error: null, notice: null,
    stagePosition: undefined, castTurn: undefined, nativeStage: null, localVarOverrides: {}, loading: false,
    fmIndex: -1, canUndoStructure: false, canRedoStructure: false, cartridges: [],
  });
  useScriptNav.setState({open: false, index: 0, minimized: false, dirty: false, takeLine: null, leave: null});
  setSoundLine(null);
  useDirectionNav.setState({nav: null, opening: false});
  await sleep(180);
}

async function importFixture(fixtureUrl) {
  const input = await waitFor(() => document.querySelector('input[type=file][accept*=".charx"]'), 'shelf file input', 15000);
  const zone = input.parentElement;
  const res = await fetch(fixtureUrl);
  if (!res.ok) throw Error('fixture fetch failed: ' + res.status);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const file = new File([bytes], 'bell-287-qa.charx', {type: 'application/octet-stream'});
  const dt = new DataTransfer();
  dt.items.add(file);
  for (const type of ['dragenter', 'dragover', 'drop']) {
    zone.dispatchEvent(new DragEvent(type, {bubbles: true, cancelable: true, dataTransfer: dt}));
  }
  await waitFor(() => document.querySelector('.byobu-viewer-bar'), 'viewer bar after drop', 30000);
  const active = await waitFor(() => useViewerStore.getState().activeCartridge, 'active cartridge', 15000);
  const count = active.card.data.extensions.byobu.lines.length;
  await waitFor(() => document.querySelectorAll('.byobu-chat-scroll .audio-line').length === count, 'transcript lines', 15000);
  await sleep(220);
  return active;
}
async function openEditor() {
  const btn = barBtn('台本');
  if (!btn) throw Error('台本 button missing');
  await click(btn, '台本 open');
  const p = await waitFor(() => panel(), 'script panel opens');
  await sleep(140);
  return p;
}
async function selectLine(i) {
  if (!panel()) await openEditor();
  const span = await waitFor(() => lineSpan(i), 'transcript line ' + i);
  span.click();
  await waitFor(() => panel()?.dataset.line === String(i), 'editor line ' + i);
  await sleep(70);
}
async function seedTakes(owner, line, takes) {
  const rows = [];
  for (const take of takes) {
    rows.push({
      owner,
      key: 'take:' + JSON.stringify(take),
      data: makeWav(Math.round((take.seconds || 0.5) * 1000), 8000, 500 + line * 30 + take.seed).buffer,
    });
    rows.push({owner, key: 'note:' + take.id, data: textBuf('メモ：' + take.id)});
  }
  rows.push({owner, key: 'choice:' + line, data: textBuf(takes[0].id)});
  rows.push({owner, key: 'enabled', data: new ArrayBuffer(0)});
  await db.audio.bulkPut(rows);
  await ttsClient.openAudio(owner);
  await sleep(100);
  return takes[0];
}
function addEphemeralTake(line, textValue, id, seconds = 0.44, withData = true, freq = 770) {
  const take = {id, line, voice: 'rubi', text: textValue, seed: 3, seconds, createdAt: 300};
  const snap = ttsClient.snapshotLineState();
  snap.takes.push({...take});
  snap.notes.set(take.id, '一時メモ：' + textValue);
  if (withData) snap.temporary.set(take.id, makeWav(Math.round(seconds * 1000), 8000, freq).buffer.slice(0));
  ttsClient.restoreLineState(snap);
  return take;
}
async function detachViaUi(id, line, draftSuffix) {
  await openEditor();
  await selectLine(line);
  const ta = panel()?.querySelector('textarea[aria-label="本文"]');
  const draft = (ta?.value ?? '') + draftSuffix;
  setControl(ta, draft);
  await waitFor(() => panel()?.querySelector('[data-review][data-status="pending"]'), 'pending review line ' + line);
  await click(panel()?.querySelector('[data-voice-detach]'), 'detach decision line ' + line);
  await sleep(70);
  await click(panel()?.querySelector('[data-script-save]'), 'save detach line ' + line);
  await waitFor(() => !panel(), 'panel closes after detach line ' + line, 15000);
  await waitFor(async () => {
    const l = await dbLine(id, line);
    return l.voiceReview?.status === 'detach' && !l.audioParts
      && (Array.isArray(l.detachedAudioParts) || typeof l.voiceReview?.detachedTakeId === 'string');
  }, 'detach persisted line ' + line, 15000);
  await sleep(100);
}

const TAKES = [
  {id: 'tk-readopt-former-1', line: 1, voice: 'rubi', text: '以前の読み上げ', seed: 7, seconds: 0.61, createdAt: 107},
  {id: 'tk-readopt-other-1', line: 1, voice: 'rubi', text: '別の読み上げ', seed: 9, seconds: 0.32, createdAt: 109},
];
const LONG_ID = 'eph-readopt-long-1';
const LONG_SECONDS = 2.6;
const LONG_TEXT = '長時間の一時テイク';
const BROKEN_ID = 'eph-readopt-broken-1';

async function openReadoptForLine(line) {
  await selectLine(line);
  const opener = await waitFor(() => readoptOpen(), 'readopt opener');
  await click(opener, 'open readopt dialog');
  const d = await waitFor(() => readoptDialog(), 'readopt dialog');
  await sleep(120);
  return d;
}

function accName(el) {
  if (!el) return '';
  const aria = el.getAttribute('aria-label');
  if (aria && aria.trim()) return aria.trim();
  const labelledby = el.getAttribute('aria-labelledby');
  if (labelledby) {
    const txt = labelledby.split(/\s+/).map(id => document.getElementById(id)?.textContent ?? '').join(' ').trim();
    if (txt) return txt;
  }
  if (el.labels && el.labels.length) {
    const txt = [...el.labels].map(l => l.textContent ?? '').join(' ').trim();
    if (txt) return txt;
  }
  return (el.textContent ?? '').trim();
}
function rectOf(el) {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return {
    left: +r.left.toFixed(2), top: +r.top.toFixed(2), width: +r.width.toFixed(2), height: +r.height.toFixed(2),
    right: +r.right.toFixed(2), bottom: +r.bottom.toFixed(2),
  };
}
function optionInfo(o) {
  const radio = o.querySelector('input[type=radio]');
  const pick = radio?.closest('label') ?? null;
  const btn = o.querySelector('[data-readopt-preview]');
  const controls = o.querySelector('.script-readopt-controls');
  const desc = o.querySelector('.script-readopt-desc');
  const cs = getComputedStyle(o);
  const ccs = controls ? getComputedStyle(controls) : null;
  return {
    el: o, kind: o.dataset.readoptOption, takeId: o.dataset.takeId ?? null, radio, pick, btn, controls, desc,
    card: rectOf(o), pickRect: rectOf(pick), radioRect: rectOf(radio), btnRect: rectOf(btn),
    controlsRect: rectOf(controls), descRect: rectOf(desc),
    cardStyle: {
      paddingTop: parseFloat(cs.paddingTop) || 0, paddingBottom: parseFloat(cs.paddingBottom) || 0,
      borderTop: parseFloat(cs.borderTopWidth) || 0, borderBottom: parseFloat(cs.borderBottomWidth) || 0,
      columns: cs.gridTemplateColumns,
    },
    controlsGap: ccs ? (parseFloat(ccs.rowGap) || 0) : 0,
    radioName: accName(radio), btnName: accName(btn), btnText: (btn?.textContent ?? '').trim(),
    checked: !!radio?.checked, playing: btn?.dataset.readoptPlaying === 'true',
    ariaPlaying: btn?.getAttribute('data-readopt-playing'),
  };
}
function checkLayout(ok, label, d, expect) {
  const options = [...d.querySelectorAll('[data-readopt-option]')].map(optionInfo);
  ok(`${label}: all source cards share one framed card structure`,
    options.length >= 4
    && options.every(i => i.el.classList.contains('script-readopt-option') && !!i.controls && !!i.desc && i.controls.contains(i.pick) && i.controls.contains(i.btn) && !!i.radio),
    JSON.stringify(options.map(i => ({kind: i.kind, id: i.takeId, cls: i.el.className, controls: !!i.controls, desc: !!i.desc}))));
  for (const i of options) {
    const tag = `${label} ${i.kind}${i.takeId ? ':' + i.takeId : ''}`;
    ok(`${tag}: card fits controls and description`, !!i.card && !!i.controlsRect && !!i.descRect
      && i.controlsRect.left >= i.card.left - 1 && i.controlsRect.right <= i.card.right + 1
      && i.controlsRect.top >= i.card.top - 1 && i.controlsRect.bottom <= i.card.bottom + 1
      && i.descRect.left >= i.card.left - 1 && i.descRect.right <= i.card.right + 1
      && i.descRect.top >= i.card.top - 1 && i.descRect.bottom <= i.card.bottom + 1,
      JSON.stringify({card: i.card, controls: i.controlsRect, desc: i.descRect}));
    ok(`${tag}: left column stacks radio above play/stop`,
      !!i.pickRect && !!i.btnRect && i.pickRect.bottom <= i.btnRect.top + 0.6
      && Math.abs(i.pickRect.left - i.btnRect.left) <= 2
      && i.controlsRect && i.controlsRect.left <= i.pickRect.left && i.controlsRect.right >= i.btnRect.right,
      JSON.stringify({pick: i.pickRect, btn: i.btnRect, controls: i.controlsRect}));
    ok(`${tag}: description sits to the right of the control column`,
      !!i.descRect && !!i.controlsRect && i.descRect.left >= i.controlsRect.right + 4
      && i.descRect.left >= i.btnRect.right + 4 && i.descRect.left >= i.pickRect.right + 4,
      JSON.stringify({desc: i.descRect, controls: i.controlsRect}));
    ok(`${tag}: radio and play/stop targets are at least 44px`, !!i.pickRect && !!i.btnRect
      && i.pickRect.width >= 44 && i.pickRect.height >= 44
      && i.btnRect.width >= 44 && i.btnRect.height >= 44,
      JSON.stringify({pick: i.pickRect, btn: i.btnRect}));
    const minNeeded = i.pickRect.height + i.btnRect.height + i.controlsGap
      + i.cardStyle.paddingTop + i.cardStyle.paddingBottom + i.cardStyle.borderTop + i.cardStyle.borderBottom;
    ok(`${tag}: card height fits both 44px targets plus card spacing`, i.card.height >= minNeeded - 1,
      JSON.stringify({height: i.card.height, minNeeded, style: i.cardStyle, gap: i.controlsGap}));
    const kw = expect[i.takeId ?? i.kind] ?? '';
    ok(`${tag}: radio has a descriptive accessible name`,
      i.radioName.length > 0 && i.radioName.includes('採用') && (!kw || i.radioName.includes(kw)),
      i.radioName);
    ok(`${tag}: idle play button is ▶ with an accessible name including the source and 試聴`,
      i.btnText === '▶' && i.btnName.includes('試聴') && (!kw || i.btnName.includes(kw)) && i.playing === false,
      JSON.stringify({text: i.btnText, name: i.btnName, playing: i.playing}));
    ok(`${tag}: preview button does not wrap or trigger the radio label`, !!i.pick && !i.pick.contains(i.btn),
      'preview button nested inside radio label');
  }
  const emb = options.find(i => i.kind === 'embedded');
  ok(`${label}: embedded card keeps its full minimum height even with short description`,
    !!emb && emb.card.height >= emb.pickRect.height + emb.btnRect.height + emb.controlsGap
      + emb.cardStyle.paddingTop + emb.cardStyle.paddingBottom + emb.cardStyle.borderTop + emb.cardStyle.borderBottom - 1
      && emb.card.height >= 104,
    JSON.stringify({height: emb?.card.height, pick: emb?.pickRect.height, btn: emb?.btnRect.height, desc: emb?.descRect}));
  return options;
}
function onlyPlaying(options, takeIdOrEmbedded) {
  const key = takeIdOrEmbedded === 'embedded' ? 'embedded' : takeIdOrEmbedded;
  const expected = options.find(o => (o.kind === 'embedded' ? 'embedded' : o.takeId) === key);
  if (!expected) return false;
  return !!expected.playing && expected.btnText === '■' && expected.btnName.includes('停止')
    && expected.btnName.includes('試聴') === false
    && options.filter(o => o !== expected).every(o => !o.playing && o.btnText === '▶' && o.btnName.includes('試聴'));
}
function waitPlaying(takeIdOrEmbedded) {
  return waitFor(() => {
    const opts = [...(readoptDialog()?.querySelectorAll('[data-readopt-option]') ?? [])].map(optionInfo);
    return onlyPlaying(opts, takeIdOrEmbedded) ? true : false;
  }, `playing state ${takeIdOrEmbedded}`, 6000);
}
function waitIdle() {
  return waitFor(() => {
    const opts = [...(readoptDialog()?.querySelectorAll('[data-readopt-option]') ?? [])].map(optionInfo);
    return opts.length > 0 && opts.every(o => !o.playing && o.btnText === '▶' && o.btnName.includes('試聴'));
  }, 'all preview buttons idle', 8000);
}
function realAudioState() {
  const c = ttsClient;
  const src = c.currentSource;
  const ctx = c.audioCtx;
  return {
    hasSource: !!src,
    ctxState: ctx?.state ?? null,
    duration: src?.buffer?.duration ?? null,
    playSeq: c.playSeq,
  };
}
function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return {promise, resolve, reject};
}

async function setupBase(fixtureUrl) {
  await resetApp();
  const active = await importFixture(fixtureUrl);
  const id = active.id;
  await seedTakes(id, 1, TAKES);
  await detachViaUi(id, 1, '（再採用2）');
  return id;
}

export async function execute(fixtureUrl) {
  if (location.origin !== 'http://localhost:4185') throw Error('Use isolated readopt289 origin http://localhost:4185');
  const failed = [];
  const notes = [];
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); };
  const origPlayTake = ttsClient.playTake;
  const origPlayPacked = ttsClient.playPacked;
  try {
    const id = await setupBase(fixtureUrl);
    addEphemeralTake(1, LONG_TEXT, LONG_ID, LONG_SECONDS, true, 700);
    const d = await openReadoptForLine(1);

    const expect = {
      embedded: '同梱',
      [TAKES[0].id]: '以前',
      [TAKES[1].id]: '別の読み上げ',
      [LONG_ID]: '長時間',
    };
    const options = checkLayout(ok, 'desktop', d, expect);
    ok('desktop: former saved take is still labelled from metadata with memo and duration',
      (readoptOption('take', TAKES[0].id)?.textContent ?? '').includes('以前')
      && (readoptOption('take', TAKES[0].id)?.textContent ?? '').includes('メモ：' + TAKES[0].id)
      && (readoptOption('take', TAKES[0].id)?.textContent ?? '').includes('0.61'), text('[data-readopt-option]', d));
    ok('desktop: all options start unselected and confirmation is disabled',
      options.every(o => o.checked === false)
      && d.querySelector('[data-readopt-confirm]')?.disabled === true);
    ok('desktop: confirm and cancel buttons are 44px targets',
      (rectOf(d.querySelector('[data-readopt-confirm]'))?.height ?? 0) >= 44
      && (rectOf(d.querySelector('[data-readopt-cancel]'))?.height ?? 0) >= 44,
      JSON.stringify({confirm: rectOf(d.querySelector('[data-readopt-confirm]')), cancel: rectOf(d.querySelector('[data-readopt-cancel]'))}));

    // ---------- preview must never select a source (mocked fast playback) ----------
    const previewCalls = [];
    ttsClient.playTake = async t => { previewCalls.push({kind: 'take', id: t.id}); };
    ttsClient.playPacked = async (line, keys) => { previewCalls.push({kind: 'embedded', line, keys: [...keys]}); };
    await click(readoptOption('take', TAKES[0].id)?.querySelector('[data-readopt-preview]'), 'preview former');
    await sleep(60);
    ok('desktop: previewing a source does not select its radio or enable confirmation',
      readoptOption('take', TAKES[0].id)?.querySelector('input[type=radio]')?.checked === false
      && readoptDialog()?.querySelector('[data-readopt-confirm]')?.disabled === true,
      JSON.stringify({calls: previewCalls}));
    await click(readoptOption('embedded')?.querySelector('[data-readopt-preview]'), 'preview embedded');
    await sleep(60);
    ok('desktop: embedded preview also leaves selection untouched', previewCalls.some(c => c.kind === 'embedded')
      && readoptDialog()?.querySelector('[data-readopt-confirm]')?.disabled === true);

    // Select "other" by clicking its 44px label, not the input itself.
    const otherInfo = optionInfo(readoptOption('take', TAKES[1].id));
    await click(otherInfo.pick, 'select other via label target');
    await sleep(50);
    ok('desktop: 44px radio label target selects the source and enables confirmation',
      readoptOption('take', TAKES[1].id)?.querySelector('input[type=radio]')?.checked === true
      && readoptDialog()?.querySelector('[data-readopt-confirm]')?.disabled === false);
    await click(readoptOption('take', TAKES[0].id)?.querySelector('[data-readopt-preview]'), 'preview former while other selected');
    await sleep(60);
    await click(readoptOption('embedded')?.querySelector('[data-readopt-preview]'), 'preview embedded while other selected');
    await sleep(60);
    ok('desktop: preview does not accidentally switch the existing selection',
      readoptOption('take', TAKES[1].id)?.querySelector('input[type=radio]')?.checked === true
      && readoptDialog()?.querySelector('[data-readopt-confirm]')?.disabled === false);
    ttsClient.playTake = origPlayTake;
    ttsClient.playPacked = origPlayPacked;

    // ---------- real audio playback, stop previous, natural end ----------
    const lineEvents = {start: [], end: [], error: []};
    const offEvents = ttsClient.setCallbacks({
      onLineStart: line => lineEvents.start.push(line),
      onLineEnd: line => lineEvents.end.push(line),
      onError: message => lineEvents.error.push(message),
    });
    const beforeAudio = await snapshot(id);
    const longBtn = () => readoptOption('take', LONG_ID)?.querySelector('[data-readopt-preview]');
    await click(longBtn(), 'play long real take', 0);
    await waitPlaying(LONG_ID);
    await waitFor(() => {
      const s = realAudioState();
      return s.hasSource && s.ctxState === 'running' && (s.duration ?? 0) > 2.0;
    }, 'real AudioContext playing long take', 6000);
    const playingInfo = realAudioState();
    notes.push('desktop real playback: ' + JSON.stringify(playingInfo));
    ok('desktop: real audio plays in AudioContext with the take duration',
      playingInfo.hasSource && playingInfo.ctxState === 'running' && (playingInfo.duration ?? 0) > 2.0,
      JSON.stringify(playingInfo));
    const playingLong = optionInfo(readoptOption('take', LONG_ID));
    ok('desktop: playing button is a clickable ■ stop with accessible stop name and selection unchanged',
      onlyPlaying([...readoptDialog().querySelectorAll('[data-readopt-option]')].map(optionInfo), LONG_ID)
      && readoptOption('take', TAKES[1].id)?.querySelector('input[type=radio]')?.checked === true
      && text('[data-readopt-error]', readoptDialog()) === '',
      JSON.stringify({text: playingLong.btnText, name: playingLong.btnName, playing: playingLong.playing, state: realAudioState()}));

    // Switching preview stops the previous one and plays the new one.
    const seqBeforeSwitch = realAudioState().playSeq;
    await click(readoptOption('take', TAKES[0].id)?.querySelector('[data-readopt-preview]'), 'switch preview to former', 0);
    await waitPlaying(TAKES[0].id);
    await waitFor(() => ttsClient.currentSource?.buffer?.duration > 0 && ttsClient.currentSource.buffer.duration < 1.0
      && realAudioState().playSeq > seqBeforeSwitch, 'former take playing', 5000);
    ok('desktop: starting another preview stops the previous take and shows only the new one playing',
      onlyPlaying([...readoptDialog().querySelectorAll('[data-readopt-option]')].map(optionInfo), TAKES[0].id)
      && realAudioState().hasSource && lineEvents.error.length === 0,
      JSON.stringify({events: lineEvents, state: realAudioState()}));
    const endsBefore = lineEvents.end.length;
    await waitIdle();
    await waitFor(() => lineEvents.end.length > endsBefore, 'natural playback end event', 4000);
    await waitFor(() => !realAudioState().hasSource, 'source cleared after natural end', 3000);
    ok('desktop: natural playback end resets all buttons to ▶ and emits onLineEnd',
      lineEvents.end.length > endsBefore && lineEvents.error.length === 0
      && onlyPlaying([...readoptDialog().querySelectorAll('[data-readopt-option]')].map(optionInfo), '__none__') === false,
      JSON.stringify(lineEvents));
    ok('desktop: preview playback did not mutate DB, store or selection',
      (await snapshot(id)) === beforeAudio
      && readoptOption('take', TAKES[1].id)?.querySelector('input[type=radio]')?.checked === true);

    // ---------- click ■ to stop during playback ----------
    await click(longBtn(), 'play long for stop test', 0);
    await waitPlaying(LONG_ID);
    await click(longBtn(), 'click ■ to stop', 0);
    await waitIdle();
    await waitFor(() => !realAudioState().hasSource, 'source cleared after stop click', 3000);
    const afterStop = realAudioState();
    ok('desktop: clicking ■ stops playback immediately without error or selection change',
      !afterStop.hasSource && onlyPlaying([...readoptDialog().querySelectorAll('[data-readopt-option]')].map(optionInfo), '__none__') === false
      && lineEvents.error.length === 0
      && readoptOption('take', TAKES[1].id)?.querySelector('input[type=radio]')?.checked === true
      && text('[data-readopt-error]', readoptDialog()) === '',
      JSON.stringify({state: afterStop, events: lineEvents}));
    await click(longBtn(), 'restart after stop', 0);
    await waitPlaying(LONG_ID);
    await click(longBtn(), 'stop restarted take', 0);
    await waitIdle();

    // ---------- closing dialog stops playback and resets state on reopen ----------
    await click(longBtn(), 'play long before close', 0);
    await waitPlaying(LONG_ID);
    await click(readoptDialog()?.querySelector('[data-readopt-cancel]'), 'close dialog during playback', 90);
    await waitFor(() => !readoptDialog(), 'dialog closed during playback', 3000);
    await waitFor(() => !ttsClient.currentSource, 'audio stopped when dialog closes', 3000);
    const closedState = realAudioState();
    ok('desktop: closing the dialog stops preview playback immediately',
      !closedState.hasSource && panel()?.open === true && text('.script-error', panel() ?? document) === '',
      JSON.stringify(closedState));

    // Broken take (no stored audio data) exercises the real onError path.
    addEphemeralTake(1, '再生できないテイク', BROKEN_ID, 0.4, false, 620);
    const d2 = await openReadoptForLine(1);
    const d2Options = checkLayout(ok, 'desktop reopened', d2, {...expect, [BROKEN_ID]: '再生できない'});
    ok('desktop: reopened dialog starts clean with no playing buttons and no selection',
      d2Options.every(o => !o.playing && o.btnText === '▶' && !o.checked)
      && d2.querySelector('[data-readopt-confirm]')?.disabled === true,
      JSON.stringify(d2Options.map(o => ({id: o.takeId, kind: o.kind, playing: o.playing, checked: o.checked}))));

    // ---------- error path (real ttsClient playTake error) ----------
    await click(readoptOption('take', BROKEN_ID)?.querySelector('[data-readopt-preview]'), 'play broken take', 0);
    await waitFor(() => text('[data-readopt-error]', readoptDialog()).length > 0, 'broken take error shown', 5000);
    await waitIdle();
    ok('desktop: real playback error is shown inside the dialog and resets the ■ button to ▶',
      text('[data-readopt-error]', readoptDialog()).includes('再生できません')
      && readoptDialog()?.querySelector('[data-readopt-confirm]')?.disabled === true,
      JSON.stringify({error: text('[data-readopt-error]', readoptDialog())}));

    // Thrown preview error also resets state, then a successful preview clears the error.
    ttsClient.playPacked = async () => { throw Error('試聴テストエラー'); };
    await click(readoptOption('embedded')?.querySelector('[data-readopt-preview]'), 'preview thrown error', 0);
    await waitFor(() => text('[data-readopt-error]', readoptDialog()).includes('試聴テストエラー'), 'thrown preview error shown', 4000);
    await waitIdle();
    ttsClient.playPacked = origPlayPacked;
    ok('desktop: thrown preview error is shown inline and button returns to idle',
      text('[data-readopt-error]', readoptDialog()).includes('試聴テストエラー')
      && onlyPlaying([...readoptDialog().querySelectorAll('[data-readopt-option]')].map(optionInfo), '__none__') === false);
    await click(readoptOption('take', TAKES[0].id)?.querySelector('[data-readopt-preview]'), 'recover after error', 0);
    await waitPlaying(TAKES[0].id);
    const errorCleared = text('[data-readopt-error]', readoptDialog()) === '';
    await waitIdle();
    ok('desktop: next preview clears the previous error and plays normally', errorCleared);

    // ---------- race guards with deferred playback promises ----------
    const pending = new Map();
    ttsClient.playTake = t => {
      const df = deferred();
      pending.set('take:' + t.id, df);
      return df.promise;
    };
    ttsClient.playPacked = (line, keys) => {
      const df = deferred();
      pending.set('embedded', df);
      return df.promise;
    };
    const settle = (key, fn) => { const df = pending.get(key); if (df) fn(df); };
    const currentOptions = () => [...(readoptDialog()?.querySelectorAll('[data-readopt-option]') ?? [])].map(optionInfo);

    await click(readoptOption('take', LONG_ID)?.querySelector('[data-readopt-preview]'), 'race A long', 0);
    await waitPlaying(LONG_ID);
    await click(readoptOption('take', TAKES[0].id)?.querySelector('[data-readopt-preview]'), 'race B former', 0);
    await waitPlaying(TAKES[0].id);
    settle('take:' + LONG_ID, df => df.reject(new Error('古い試聴エラー')));
    await sleep(80);
    ok('desktop: stale rejection from an older preview does not show an error or clear the newer playback',
      text('[data-readopt-error]', readoptDialog()) === ''
      && onlyPlaying(currentOptions(), TAKES[0].id),
      JSON.stringify({error: text('[data-readopt-error]', readoptDialog()), playing: currentOptions().filter(o => o.playing).map(o => o.takeId)}));
    settle('take:' + TAKES[0].id, df => df.resolve());
    await waitIdle();
    ok('desktop: resolving the current preview returns all buttons to idle', currentOptions().every(o => !o.playing));

    await click(readoptOption('take', LONG_ID)?.querySelector('[data-readopt-preview]'), 'race stop+resolve A', 0);
    await waitPlaying(LONG_ID);
    await click(readoptOption('take', LONG_ID)?.querySelector('[data-readopt-preview]'), 'race stop click', 0);
    await waitIdle();
    settle('take:' + LONG_ID, df => df.reject(new Error('停止後の古いエラー')));
    await sleep(80);
    ok('desktop: stale rejection after pressing ■ stays ignored and keeps buttons idle',
      text('[data-readopt-error]', readoptDialog()) === '' && currentOptions().every(o => !o.playing),
      JSON.stringify({error: text('[data-readopt-error]', readoptDialog())}));

    await click(readoptOption('embedded')?.querySelector('[data-readopt-preview]'), 'race embedded pending', 0);
    await waitPlaying('embedded');
    await click(readoptDialog()?.querySelector('[data-readopt-cancel]'), 'race close dialog', 90);
    await waitFor(() => !readoptDialog(), 'dialog closed in race', 3000);
    settle('embedded', df => df.reject(new Error('閉じた後の古いエラー')));
    await sleep(80);
    const d3 = await openReadoptForLine(1);
    await sleep(80);
    const d3Options = [...d3.querySelectorAll('[data-readopt-option]')].map(optionInfo);
    ok('desktop: late settlement after closing dialog cannot resurrect playing/error state on reopen',
      d3Options.every(o => !o.playing && o.btnText === '▶')
      && text('[data-readopt-error]', readoptDialog()) === '',
      JSON.stringify({error: text('[data-readopt-error]', readoptDialog()), options: d3Options.map(o => ({id: o.takeId, kind: o.kind, playing: o.playing}))}));

    // Resolve pending A after B starts and ensure B stays playing.
    const d4 = readoptDialog();
    ok('desktop: race test dialog remains open for final stale-resolve check', !!d4);
    await click(readoptOption('take', LONG_ID)?.querySelector('[data-readopt-preview]'), 'race resolve stale A', 0);
    await waitPlaying(LONG_ID);
    await click(readoptOption('embedded')?.querySelector('[data-readopt-preview]'), 'race B embedded', 0);
    await waitPlaying('embedded');
    settle('take:' + LONG_ID, df => df.resolve());
    await sleep(80);
    ok('desktop: a late resolve from the previous preview cannot clear the currently playing source',
      onlyPlaying(currentOptions(), 'embedded') && text('[data-readopt-error]', readoptDialog()) === '',
      JSON.stringify({playing: currentOptions().filter(o => o.playing).map(o => o.kind + ':' + o.takeId)}));
    settle('embedded', df => df.resolve());
    await waitIdle();
    ttsClient.playTake = origPlayTake;
    ttsClient.playPacked = origPlayPacked;
    offEvents();
    notes.push('desktop readopt289 flow complete');
  } catch (e) {
    ttsClient.playTake = origPlayTake;
    ttsClient.playPacked = origPlayPacked;
    failed.push('exception: ' + (e?.stack || e));
  }
  return {failed, notes};
}

export async function executeMobile(fixtureUrl) {
  if (location.origin !== 'http://localhost:4185') throw Error('Use isolated readopt289 origin http://localhost:4185');
  const failed = [];
  const notes = [];
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); };
  const origPlayTake = ttsClient.playTake;
  const origPlayPacked = ttsClient.playPacked;
  try {
    ok('mobile viewport active', innerWidth <= 420, String(innerWidth));
    const id = await setupBase(fixtureUrl);
    addEphemeralTake(1, LONG_TEXT, LONG_ID, LONG_SECONDS, true, 720);
    const d = await openReadoptForLine(1);
    await sleep(100);
    const dialogRect = d.getBoundingClientRect();
    const innerRect = d.querySelector(':scope > div')?.getBoundingClientRect();
    const header = document.querySelector('.byobu-viewer-bar')?.getBoundingClientRect();
    ok('mobile readopt dialog stays inside viewport', dialogRect.left >= -1 && dialogRect.right <= innerWidth + 1
      && dialogRect.top >= -1 && dialogRect.bottom <= innerHeight + 1, JSON.stringify(dialogRect));
    ok('mobile readopt dialog avoids horizontal overflow', d.scrollWidth <= d.clientWidth + 1,
      JSON.stringify({sw: d.scrollWidth, cw: d.clientWidth}));
    ok('mobile dialog heading sits below app header', !!innerRect && !!header && innerRect.top >= header.bottom,
      JSON.stringify({innerTop: innerRect?.top, headerBottom: header?.bottom}));
    const expect = {
      embedded: '同梱',
      [TAKES[0].id]: '以前',
      [TAKES[1].id]: '別の読み上げ',
      [LONG_ID]: '長時間',
    };
    const options = checkLayout(ok, 'mobile', d, expect);
    ok('mobile: source cards stack vertically inside the dialog',
      options.every((o, i) => o.card.left >= dialogRect.left - 1 && o.card.right <= dialogRect.right + 1)
      && options.every((o, i) => i === 0 || options[i - 1].card.top < o.card.top),
      JSON.stringify(options.map(o => ({top: o.card.top, left: o.card.left, right: o.card.right}))));
    ok('mobile: confirm and cancel are 44px targets inside dialog',
      (rectOf(d.querySelector('[data-readopt-confirm]'))?.height ?? 0) >= 44
      && (rectOf(d.querySelector('[data-readopt-cancel]'))?.height ?? 0) >= 44
      && rectOf(d.querySelector('[data-readopt-confirm]'))?.right <= dialogRect.right + 1
      && rectOf(d.querySelector('[data-readopt-cancel]'))?.right <= dialogRect.right + 1,
      JSON.stringify({confirm: rectOf(d.querySelector('[data-readopt-confirm]')), cancel: rectOf(d.querySelector('[data-readopt-cancel]'))}));
    ok('mobile: focus starts inside the dialog', d.contains(document.activeElement), String(document.activeElement?.tagName));

    // Real audio on mobile: play long, stop via ■, then natural end for short take.
    await click(readoptOption('take', LONG_ID)?.querySelector('[data-readopt-preview]'), 'mobile play long', 0);
    await waitPlaying(LONG_ID);
    await waitFor(() => {
      const s = realAudioState();
      return s.hasSource && s.ctxState === 'running' && (s.duration ?? 0) > 2.0;
    }, 'mobile real audio playing', 6000);
    ok('mobile: real audio plays with ■ displayed and no accidental selection',
      onlyPlaying([...d.querySelectorAll('[data-readopt-option]')].map(optionInfo), LONG_ID)
      && options.every(o => o.el.querySelector('input[type=radio]')?.checked === false)
      && d.querySelector('[data-readopt-confirm]')?.disabled === true,
      JSON.stringify(realAudioState()));
    await click(readoptOption('take', LONG_ID)?.querySelector('[data-readopt-preview]'), 'mobile stop via ■', 0);
    await waitIdle();
    await waitFor(() => !realAudioState().hasSource, 'mobile audio stopped', 3000);
    ok('mobile: ■ click stops playback and resets to ▶', text('[data-readopt-error]', d) === '' && !ttsClient.currentSource);
    await click(readoptOption('take', TAKES[0].id)?.querySelector('[data-readopt-preview]'), 'mobile play former', 0);
    await waitPlaying(TAKES[0].id);
    await waitIdle();
    ok('mobile: short preview ends naturally and resets to ▶',
      text('[data-readopt-error]', d) === '' && options.every(o => !o.playing),
      JSON.stringify({error: text('[data-readopt-error]', d)}));
    notes.push('mobile readopt289 flow complete');
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e));
  } finally {
    ttsClient.playTake = origPlayTake;
    ttsClient.playPacked = origPlayPacked;
  }
  return {failed, notes};
}

// ---------- screenshot / measurement support (after-change artifacts) ----------
export async function setupShot(fixtureUrl) {
  if (location.origin !== 'http://localhost:4185') throw Error('Use isolated readopt289 origin http://localhost:4185');
  await setupBase(fixtureUrl);
  addEphemeralTake(1, LONG_TEXT, LONG_ID, LONG_SECONDS, true, 700);
  await openReadoptForLine(1);
  await sleep(120);
  return {ok: true};
}
export async function measure() {
  const d = readoptDialog();
  if (!d) return {error: 'no dialog'};
  const rect = el => rectOf(el);
  const options = [...d.querySelectorAll('[data-readopt-option]')].map(o => {
    const info = optionInfo(o);
    return {
      kind: o.dataset.readoptOption,
      takeId: o.dataset.takeId ?? null,
      card: rect(o),
      controls: rect(info.controls),
      label: rect(info.pick),
      radio: rect(info.radio),
      preview: rect(info.btn),
      desc: rect(info.desc),
      previewText: info.btnText,
      radioName: info.radioName,
      previewName: info.btnName,
      playing: info.playing,
    };
  });
  return {
    viewport: {width: innerWidth, height: innerHeight},
    dialog: rect(d),
    options,
    optionsHeight: options.map(o => o.card?.height ?? null),
  };
}
export async function startLongShot() {
  const btn = readoptOption('take', LONG_ID)?.querySelector('[data-readopt-preview]');
  if (!btn) throw Error('long preview button missing');
  btn.click();
  await waitPlaying(LONG_ID);
  await waitFor(() => realAudioState().hasSource, 'long audio source for shot', 3000);
  return realAudioState();
}
export async function stopLongShot() {
  const btn = readoptOption('take', LONG_ID)?.querySelector('[data-readopt-preview]');
  if (btn && btn.dataset.readoptPlaying === 'true') btn.click();
  await waitIdle().catch(() => {});
  return true;
}
