// Isolated real-backend browser checks for cast start/end cues on the native stage
// (castStage287, localhost:4185, fixture-derived script, tiny embedded WAV audio).
import {db} from '/src/db/database.ts';
import {assetResolver} from '/src/core/assetResolver.ts';
import {useViewerStore} from '/src/store/useViewerStore.ts';
import {useScriptNav, closeScript} from '/src/store/scriptNav.ts';
import {useSoundNav, setSoundLine} from '/src/store/soundNav.ts';
import {useDirectionNav} from '/src/store/directionNav.ts';
import {setLookPreview} from '/src/store/lookPreview.ts';
import {
  setCastPreview, useCastPreview, useCastEnd, clearCastEnded,
} from '/src/store/castPreview.ts';
import {planCastCue} from '/src/core/castCue.ts';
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
    await sleep(20);
  }
  throw Error('timeout: ' + label + (last ? ` (${last?.message ?? last})` : ''));
}
const txt = (sel, root = document) => (root?.querySelector(sel)?.textContent ?? '').trim();
const dbScript = async id => (await db.cartridges.get(id)).card.data.extensions.byobu;
const rowButton = i => document.querySelector(`.byobu-chat-scroll [data-line="${i}"] button`);
const lineText = i => document.querySelector(`.byobu-chat-scroll [data-line="${i}"] .audio-line`);
const theatre = () => document.querySelector('.theatre');
const players = () => [...document.querySelectorAll('.theatre > button[data-sprite]')];
const names = () => players().map(b => b.getAttribute('aria-label'));
const assetOf = name => players().find(b => b.getAttribute('aria-label') === name)?.getAttribute('data-sprite') ?? null;
const focused = () => players().filter(b => b.getAttribute('data-focus') === 'true').map(b => b.getAttribute('aria-label'));
const stageArt = () => document.querySelector('.stage-art');
const stageArtSrc = () => stageArt()?.querySelector('img')?.getAttribute('src') ?? '';
const dir = () => document.querySelector('.direction-panel');
const findDirBtn = text => [...(dir()?.querySelectorAll('button') ?? [])].find(b => b.textContent?.trim() === text);

function dblclick(el, label) {
  if (!el) throw Error('missing: ' + label);
  el.dispatchEvent(new MouseEvent('dblclick', {bubbles: true, cancelable: true, view: window}));
}

function tinyWav(seconds = 0.6) {
  const rate = 22050, n = Math.floor(rate * seconds);
  const buf = new ArrayBuffer(44 + n * 2);
  const dv = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, rate, true); dv.setUint32(28, rate * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
  w(36, 'data'); dv.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) dv.setInt16(44 + i * 2, Math.round(Math.sin(2 * Math.PI * 440 * i / rate) * 900), true);
  return buf;
}

async function resetApp() {
  try { ttsClient.stopPlaybackOnly?.(); } catch { /* ignore */ }
  await ttsClient.openAudio('');
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map(t => t.clear())));
  try { localStorage.clear(); } catch { /* ignore */ }
  setLookPreview(null);
  setCastPreview(null);
  clearCastEnded();
  useViewerStore.setState({
    overlayMode: '', activeCartridge: null, activeSession: null, sessions: [], error: null, notice: null,
    stagePosition: undefined, castTurn: undefined, nativeStage: null, localVarOverrides: {}, loading: false,
    viewMode: 'multi', openMenu: '', clothingPreview: null, clothingConfirmed: {}, syncOverrideImage: '',
    scenePreview: null, sceneConfirmed: null, fmIndex: -1, canUndoStructure: false, canRedoStructure: false,
    cartridges: [],
  });
  useScriptNav.setState({open: false, index: 0, minimized: false, dirty: false, takeLine: null, leave: null});
  setSoundLine(null);
  useDirectionNav.setState({nav: null, opening: false});
  await sleep(160);
}

async function importFixture(fixtureUrl) {
  const input = await waitFor(() => document.querySelector('input[type=file][accept*=".charx"]'), 'shelf file input', 30000);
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
  await waitFor(() => document.querySelector('.byobu-viewer-bar'), 'viewer bar after drop', 45000);
  const active = await waitFor(() => useViewerStore.getState().activeCartridge, 'active cartridge', 30000);
  const count = active.card.data.extensions.byobu.lines.length;
  await waitFor(() => document.querySelectorAll('.byobu-chat-scroll .audio-line').length === count, 'transcript lines', 30000);
  await sleep(250);
  return active;
}

// Valid afterCast chronology derived from the bell fixture:
//   line 0 end: onyx enters slot 5 (line 6 enter removed)
//   line 7 end: shinju exits slot 4
//   line 10 end: cuilu -> onyx same-slot replacement (line 9 start already onyx -> cuilu)
//   line 13 end (final): shinju re-enters slot 4
function buildScript(active) {
  const script = structuredClone(active.card.data.extensions.byobu);
  script.lines[0].afterCast = {enter: ['onyx']};
  delete script.lines[6].enter;
  script.lines[7].afterCast = {exit: ['shinju']};
  script.lines[10].afterCast = {replace: {cuilu: 'onyx'}};
  script.lines[13].afterCast = {enter: ['shinju']};
  for (const line of script.lines) line.audioParts = ['qa_tiny_voice'];
  script.sounds = [];
  return script;
}

async function prepare(active) {
  const id = active.id;
  const script = buildScript(active);
  const rec = await db.cartridges.get(id);
  rec.card.data.extensions.byobu = script;
  await db.cartridges.put(rec);
  await db.assets.put({
    cartridgeId: id, name: 'qa_tiny_voice',
    blob: new Blob([tinyWav()], {type: 'audio/wav'}), mime: 'audio/wav',
  });
  assetResolver.registerImage(id, 'qa_tiny_voice');
  try { await assetResolver.refresh(id); } catch { /* ignore */ }
  await useViewerStore.getState().selectCartridge(id);
  await waitFor(() => {
    const st = useViewerStore.getState();
    return st.activeCartridge?.id === id && !!st.nativeStage;
  }, 'prepared cartridge');
  await sleep(180);
  const fresh = useViewerStore.getState().activeCartridge;
  return {id, script, fresh, persistedJson: JSON.stringify(await dbScript(id))};
}

async function gotoLine(active, index) {
  setLookPreview(null);
  setCastPreview(null);
  clearCastEnded();
  useViewerStore.setState({stagePosition: {owner: active, index}, castTurn: undefined});
  await sleep(120);
  await waitFor(() => !!theatre(), 'theatre stage', 15000);
}

async function closeDirectionPanel() {
  const original = window.confirm;
  window.confirm = () => true;
  try {
    const close = document.querySelector('button.direction-close:not(.cg-fold)');
    if (dir() && close) close.click();
    await waitFor(() => !dir(), 'direction panel closed', 10000);
  } finally { window.confirm = original; }
  await sleep(100);
}

async function runStagePreviewChecks(active, prepared, ok) {
  const {id, script, persistedJson} = prepared;

  // Start state at line 0 has four initial actors; end preview adds onyx without saving.
  await gotoLine(active, 0);
  await waitFor(() => names().length === 4 && names().includes('ルビー') && !names().includes('オニキス'), 'line0 start');
  setCastPreview({owner: id, index: 0, script, timing: 'end'});
  await waitFor(() => names().length === 5 && names().includes('オニキス'), 'line0 end preview onyx');
  ok('preview end of line 0 renders entered onyx in slot 5', assetOf('オニキス') === 'onyx_standing_normal', JSON.stringify(names()));
  ok('preview does not mutate persisted script', JSON.stringify(await dbScript(id)) === persistedJson
    && JSON.stringify(useViewerStore.getState().activeCartridge.card.data.extensions.byobu) === persistedJson);
  setCastPreview(null);
  await waitFor(() => names().length === 4 && !names().includes('オニキス'), 'preview clear restores line0 start');
  ok('clearing preview restores start state', names().length === 4 && !names().includes('オニキス'), JSON.stringify(names()));

  // Start preview ignores line.afterCast; other owners do not hijack the stage.
  setCastPreview({owner: id, index: 0, script, timing: 'start'});
  await sleep(120);
  ok('start preview does not apply afterCast early', !names().includes('オニキス') && names().length === 4, JSON.stringify(names()));
  setCastPreview({owner: 'other-work', index: 0, script, timing: 'end'});
  await sleep(120);
  ok('preview for another owner is ignored', !names().includes('オニキス') && names().length === 4, JSON.stringify(names()));
  setCastPreview(null);

  // Exit afterCast preview at line 7 end removes shinju.
  await gotoLine(active, 7);
  await waitFor(() => names().includes('シンジュ') && names().includes('オニキス') && names().length === 5, 'line7 start');
  setCastPreview({owner: id, index: 7, script, timing: 'end'});
  await waitFor(() => !names().includes('シンジュ') && names().length === 4, 'line7 end preview hides shinju');
  ok('preview end afterCast exit hides only the exited actor', names().includes('オニキス') && names().includes('ルビー') && !names().includes('シンジュ'), JSON.stringify(names()));
  ok('exit preview does not mutate persisted script', JSON.stringify(await dbScript(id)) === persistedJson);
  setCastPreview(null);
  await waitFor(() => names().includes('シンジュ') && names().length === 5, 'preview clear restores shinju');

  // Same-slot replacement preview at line 10 end swaps cuilu for onyx with its own asset.
  await gotoLine(active, 10);
  await waitFor(() => names().includes('ツイリュ') && !names().includes('オニキス') && names().length === 4, 'line10 start cuilu');
  setCastPreview({owner: id, index: 10, script, timing: 'end'});
  await waitFor(() => names().includes('オニキス') && !names().includes('ツイリュ') && names().length === 4, 'line10 end preview onyx');
  ok('preview end same-slot replacement shows replacing actor asset', assetOf('オニキス') === 'onyx_standing_normal' && assetOf('ツイリュ') === null, JSON.stringify(names()));
  setCastPreview(null);
  await waitFor(() => names().includes('ツイリュ') && !names().includes('オニキス'), 'preview clear restores cuilu');
}

async function runBehindCgPreviewChecks(active, prepared, ok) {
  const {id, script, persistedJson} = prepared;
  await gotoLine(active, 6);
  await waitFor(() => !!stageArt(), 'baseline CG at line 7');
  const cgSrc = stageArtSrc();
  const editBtn = document.querySelector('.byobu-viewer-bar button[aria-label="演出"]');
  ok('theatre edit button available', !!editBtn && !editBtn.disabled, editBtn ? editBtn.outerHTML.slice(0, 120) : 'missing');
  if (!editBtn) return;
  if (editBtn.getAttribute('aria-expanded') !== 'true') editBtn.click();
  await waitFor(() => !!dir() && !!findDirBtn('CG編集'), 'direction panel with CG編集', 20000);
  findDirBtn('CG編集')?.click();
  await waitFor(() => !!dir()?.querySelector('select[aria-label="CG画像"]'), 'CG editor open', 12000);
  await waitFor(() => dir()?.querySelector('select[aria-label="CG画像"]')?.value === 'entrance', 'CG image options loaded', 8000);
  const selectBefore = dir()?.querySelector('select[aria-label="CG画像"]')?.value ?? '';
  const cgBefore = stageArtSrc();
  ok('five-stage baseline at CG line before preview', names().includes('サフィール') && names().length === 5, JSON.stringify(names()));
  const previewScript = planCastCue(script, 6, 'end', {exit: ['saphir']});
  ok('CG preview plan does not mutate persisted script', JSON.stringify(await dbScript(id)) === persistedJson);
  setCastPreview({owner: id, index: 6, script: previewScript, timing: 'end'});
  await waitFor(() => !names().includes('サフィール') && names().length === 4, 'behind CG preview hides saphir');
  const selectDuring = dir()?.querySelector('select[aria-label="CG画像"]')?.value ?? '';
  ok('behind-CG stage shows cast end preview', names().includes('オニキス') && names().includes('シンジュ') && !names().includes('サフィール'), JSON.stringify(names()));
  ok('CG image/draft untouched while cast preview shows', selectBefore === selectDuring && !!stageArt() && stageArtSrc() === cgBefore, JSON.stringify({selectBefore, selectDuring, cgBefore, during: stageArtSrc()}));
  ok('behind-CG preview does not persist script', JSON.stringify(await dbScript(id)) === persistedJson);
  setCastPreview(null);
  await waitFor(() => names().includes('サフィール') && names().length === 5, 'behind CG preview clear restores saphir');
  ok('clearing preview restores stage behind open CG editor', names().includes('サフィール') && !!stageArt() && stageArtSrc() === cgBefore && JSON.stringify(await dbScript(id)) === persistedJson);
  await closeDirectionPanel();
  await waitFor(() => !!theatre() && !!stageArt(), 'return to stage viewer');
  ok('CG restored after closing editor without saves', stageArtSrc() === cgSrc && JSON.stringify(await dbScript(id)) === persistedJson, JSON.stringify({cgSrc, after: stageArtSrc()}));
}

async function runPlaybackChecks(active, prepared, ok, notes, mobile = false) {
  const {id, persistedJson} = prepared;

  // Single-line playback: afterCast applies only after the line actually ends.
  await gotoLine(active, 0);
  await waitFor(() => names().length === 4 && !names().includes('オニキス'), 'play line0 start');
  rowButton(0)?.click();
  await waitFor(() => {
    const t = useViewerStore.getState().castTurn;
    return t?.index === 0 && t.playing;
  }, 'line0 playing', 8000);
  await sleep(70);
  ok('during line0 playback afterCast is not applied early', !names().includes('オニキス') && names().length === 4, JSON.stringify(names()));
  ok('line0 playback shows no end marker yet', useCastEnd.getState().end === null, JSON.stringify(useCastEnd.getState().end));
  await waitFor(() => !useViewerStore.getState().castTurn, 'line0 single playback ended', 8000);
  await waitFor(() => names().includes('オニキス') && names().length === 5, 'line0 end onyx displayed');
  ok('single-line end applies afterCast and stays on the line', useViewerStore.getState().stagePosition?.index === 0
    && useCastEnd.getState().end?.owner === id && useCastEnd.getState().end?.index === 0
    && assetOf('オニキス') === 'onyx_standing_normal', JSON.stringify({pos: useViewerStore.getState().stagePosition?.index, end: useCastEnd.getState().end, names: names()}));
  ok('playback does not mutate persisted script', JSON.stringify(await dbScript(id)) === persistedJson);

  if (mobile) {
    // Mobile subset: verify replay start clears end state, and final line continuous end.
    rowButton(0)?.click();
    await waitFor(() => {
      const t = useViewerStore.getState().castTurn;
      return t?.index === 0 && t.playing;
    }, 'line0 replay playing', 8000);
    await sleep(70);
    ok('mobile replay clears end state at line start', !names().includes('オニキス') && useCastEnd.getState().end === null, JSON.stringify({names: names(), end: useCastEnd.getState().end}));
    await waitFor(() => !useViewerStore.getState().castTurn, 'line0 replay ended', 8000);
    await waitFor(() => names().includes('オニキス'), 'mobile line0 replay end onyx');

    await gotoLine(active, 13);
    await waitFor(() => !names().includes('シンジュ'), 'mobile final start no shinju');
    dblclick(lineText(13), 'line14 text');
    await waitFor(() => useViewerStore.getState().castTurn?.index === 13, 'mobile final continuous playing', 8000);
    await waitFor(() => !useViewerStore.getState().castTurn, 'mobile final continuous done', 8000);
    await waitFor(() => names().includes('シンジュ') && names().length === 5, 'mobile final afterCast enter shinju');
    ok('mobile final line afterCast applied and stays on final line', useViewerStore.getState().stagePosition?.index === 13
      && useCastEnd.getState().end?.index === 13 && names().includes('シンジュ'), JSON.stringify({names: names(), end: useCastEnd.getState().end}));
    notes.push('mobile preview/subset playback verified');
    return;
  }

  // Replay clears the end state at start and re-applies at end.
  rowButton(0)?.click();
  await waitFor(() => {
    const t = useViewerStore.getState().castTurn;
    return t?.index === 0 && t.playing;
  }, 'line0 replay playing', 8000);
  await sleep(70);
  ok('replay clears end state at line start', !names().includes('オニキス') && useCastEnd.getState().end === null, JSON.stringify({names: names(), end: useCastEnd.getState().end}));
  await waitFor(() => !useViewerStore.getState().castTurn, 'line0 replay ended', 8000);
  await waitFor(() => names().includes('オニキス') && names().length === 5, 'line0 replay end onyx');

  // Pause mid-line must not apply afterCast; resume completes and applies it.
  await gotoLine(active, 7);
  await waitFor(() => names().includes('シンジュ') && names().includes('オニキス') && names().length === 5, 'line7 start shinju');
  rowButton(7)?.click();
  await waitFor(() => {
    const t = useViewerStore.getState().castTurn;
    return t?.index === 7 && t.playing;
  }, 'line7 playing', 8000);
  await sleep(70);
  document.querySelector('[data-cast-play]')?.click();
  await waitFor(() => useViewerStore.getState().castTurn?.paused === true, 'line7 paused', 4000);
  await sleep(760);
  ok('pause does not apply afterCast early', useViewerStore.getState().castTurn?.index === 7
    && useViewerStore.getState().castTurn?.paused === true
    && useCastEnd.getState().end === null
    && names().includes('シンジュ') && names().length === 5,
    JSON.stringify({turn: useViewerStore.getState().castTurn, end: useCastEnd.getState().end, names: names()}));
  document.querySelector('[data-cast-play]')?.click();
  await waitFor(() => !useViewerStore.getState().castTurn, 'line7 resumed ended', 8000);
  await waitFor(() => !names().includes('シンジュ') && names().length === 4, 'line7 end hides shinju');
  ok('resuming pause applies afterCast exit at actual end', useCastEnd.getState().end?.index === 7 && !names().includes('シンジュ'), JSON.stringify(names()));

  // Abort mid-line must not apply afterCast.
  await gotoLine(active, 10);
  await waitFor(() => names().includes('ツイリュ') && !names().includes('オニキス') && names().length === 4, 'line10 start cuilu');
  rowButton(10)?.click();
  await waitFor(() => {
    const t = useViewerStore.getState().castTurn;
    return t?.index === 10 && t.playing;
  }, 'line10 playing', 8000);
  await sleep(70);
  rowButton(10)?.click();
  await waitFor(() => !useViewerStore.getState().castTurn, 'line10 aborted', 8000);
  await sleep(160);
  ok('abort does not apply afterCast early', useCastEnd.getState().end === null
    && useViewerStore.getState().stagePosition?.index === 10
    && names().includes('ツイリュ') && !names().includes('オニキス') && names().length === 4,
    JSON.stringify({turn: useViewerStore.getState().castTurn, end: useCastEnd.getState().end, names: names()}));

  // Same-slot replacement at end of line 10 during real playback.
  rowButton(10)?.click();
  await waitFor(() => useViewerStore.getState().castTurn?.index === 10, 'line10 second play', 8000);
  await waitFor(() => !useViewerStore.getState().castTurn, 'line10 second ended', 8000);
  await waitFor(() => names().includes('オニキス') && !names().includes('ツイリュ') && names().length === 4, 'line10 end onyx');
  ok('afterCast same-slot replacement applies on real playback end', useCastEnd.getState().end?.index === 10
    && assetOf('オニキス') === 'onyx_standing_normal' && assetOf('ツイリュ') === null, JSON.stringify({names: names(), onyx: assetOf('オニキス')}));

  // Continuous playback: line 9 -> line 10 -> line 11 carries line 10 end replacement.
  await gotoLine(active, 9);
  await waitFor(() => names().includes('ツイリュ') && !names().includes('オニキス'), 'line9 start cuilu');
  dblclick(lineText(9), 'line10 text');
  await waitFor(() => useViewerStore.getState().castTurn?.index === 9, 'continuous line9', 8000);
  await waitFor(() => useViewerStore.getState().castTurn?.index === 10, 'continuous line10', 8000);
  await waitFor(() => names().includes('ツイリュ') && !names().includes('オニキス'), 'continuous line10 start cuilu', 4000);
  await waitFor(() => useViewerStore.getState().castTurn?.index === 11, 'continuous line11', 8000);
  await waitFor(() => names().includes('オニキス') && !names().includes('ツイリュ'), 'continuous line11 onyx after line10 end', 4000);
  document.querySelector('[data-cast-play]')?.click();
  await waitFor(() => useViewerStore.getState().castTurn?.paused === true || !useViewerStore.getState().castTurn, 'pause/freeze line11', 4000);
  ok('continuous playback carries afterCast into the next line', names().includes('オニキス') && !names().includes('ツイリュ')
    && names().length === 4 && focused().includes('ルビー'), JSON.stringify({names: names(), focused: focused(), turn: useViewerStore.getState().castTurn?.index}));
  rowButton(11)?.click();
  await waitFor(() => !useViewerStore.getState().castTurn, 'continuous aborted', 8000);
  await sleep(120);
  ok('aborting continuous line mid-line does not regress cast', names().includes('オニキス') && !names().includes('ツイリュ') && useCastEnd.getState().end === null, JSON.stringify({names: names(), end: useCastEnd.getState().end}));

  // Final line continuous playback applies final afterCast and remains on final line.
  await gotoLine(active, 13);
  await waitFor(() => !names().includes('シンジュ') && names().length === 4, 'final line start no shinju');
  dblclick(lineText(13), 'final line text');
  await waitFor(() => useViewerStore.getState().castTurn?.index === 13, 'final continuous playing', 8000);
  await waitFor(() => !useViewerStore.getState().castTurn, 'final continuous done', 8000);
  await waitFor(() => names().includes('シンジュ') && names().length === 5, 'final afterCast enter shinju');
  ok('final line continuous playback applies afterCast and stays on final line', useViewerStore.getState().stagePosition?.index === 13
    && useCastEnd.getState().end?.owner === id && useCastEnd.getState().end?.index === 13
    && names().includes('シンジュ') && names().length === 5,
    JSON.stringify({pos: useViewerStore.getState().stagePosition?.index, end: useCastEnd.getState().end, names: names()}));

  // Seek clears the end state; replaying final line reapplies it.
  lineText(13)?.click();
  await waitFor(() => useViewerStore.getState().stagePosition?.index === 13 && useCastEnd.getState().end === null, 'seek clears end', 4000);
  await waitFor(() => !names().includes('シンジュ') && names().length === 4, 'seek restores final line start');
  ok('seek restores final line start state', !names().includes('シンジュ') && useCastEnd.getState().end === null, JSON.stringify(names()));
  dblclick(lineText(13), 'final line replay text');
  await waitFor(() => useViewerStore.getState().castTurn?.index === 13, 'final replay playing', 8000);
  await waitFor(() => !useViewerStore.getState().castTurn, 'final replay done', 8000);
  await waitFor(() => names().includes('シンジュ') && names().length === 5, 'final replay afterCast');
  ok('replaying final line reapplies its afterCast', useCastEnd.getState().end?.index === 13 && names().includes('シンジュ'));

  // Offstage speaker after afterCast replacement: voice-only, no focus, no sprite.
  await gotoLine(active, 12);
  await waitFor(() => !names().includes('ツイリュ') && names().includes('オニキス') && names().length === 4, 'line12 cuilu offstage');
  rowButton(12)?.click();
  await waitFor(() => {
    const t = useViewerStore.getState().castTurn;
    return t?.index === 12 && t.playing;
  }, 'line12 playing', 8000);
  await sleep(70);
  ok('offstage speaker takes no focus and is not rendered during playback', !names().includes('ツイリュ')
    && names().includes('オニキス') && focused().length === 0 && useViewerStore.getState().castTurn?.slot === 0,
    JSON.stringify({names: names(), focused: focused(), slot: useViewerStore.getState().castTurn?.slot}));
  await waitFor(() => !useViewerStore.getState().castTurn, 'line12 done', 8000);
  await sleep(80);
  ok('offstage speaker remains unfocused after stop', focused().length === 0 && !names().includes('ツイリュ') && names().includes('オニキス'),
    JSON.stringify({names: names(), focused: focused()}));
  ok('final playback checks did not mutate persisted script', JSON.stringify(await dbScript(id)) === persistedJson);
  notes.push('desktop real playback start/end/pause/abort/continuous/seek/replay/replacement/offstage verified');
}

export async function desktop(fixtureUrl) {
  if (location.origin !== 'http://localhost:4185') throw Error('Use isolated castStage287 origin http://localhost:4185');
  const checks = [];
  const failed = [];
  const notes = [];
  const ok = (name, cond, detail = '') => { if (cond) checks.push(name); else failed.push(name + (detail ? `: ${detail}` : '')); };
  try {
    await resetApp();
    const imported = await importFixture(fixtureUrl);
    const prepared = await prepare(imported);
    await runStagePreviewChecks(prepared.fresh, prepared, ok);
    await runBehindCgPreviewChecks(prepared.fresh, prepared, ok);
    await runPlaybackChecks(prepared.fresh, prepared, ok, notes);
    ok('desktop checks left no preview residue and end marker on last played line',
      useCastPreview.getState().preview === null && useCastEnd.getState().end?.owner === prepared.id && useCastEnd.getState().end?.index === 12,
      JSON.stringify({preview: useCastPreview.getState().preview, end: useCastEnd.getState().end}));
    try { ttsClient.stopPlaybackOnly?.(); } catch { /* ignore */ }
    closeScript();
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e));
  }
  return {checks, failed, notes};
}

export async function mobile(fixtureUrl) {
  if (location.origin !== 'http://localhost:4185') throw Error('Use isolated castStage287 origin http://localhost:4185');
  const checks = [];
  const failed = [];
  const notes = [];
  const ok = (name, cond, detail = '') => { if (cond) checks.push(name); else failed.push(name + (detail ? `: ${detail}` : '')); };
  try {
    await resetApp();
    const imported = await importFixture(fixtureUrl);
    const prepared = await prepare(imported);
    await runStagePreviewChecks(prepared.fresh, prepared, ok);
    await runPlaybackChecks(prepared.fresh, prepared, ok, notes, true);
    ok('mobile checks left no preview residue and end marker on final line',
      useCastPreview.getState().preview === null && useCastEnd.getState().end?.owner === prepared.id && useCastEnd.getState().end?.index === 13,
      JSON.stringify({preview: useCastPreview.getState().preview, end: useCastEnd.getState().end}));
    try { ttsClient.stopPlaybackOnly?.(); } catch { /* ignore */ }
    closeScript();
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e));
  }
  return {checks, failed, notes};
}
