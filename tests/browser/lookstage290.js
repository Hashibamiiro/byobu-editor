// Isolated real-backend browser checks for lookstage290: live look preview on
// the actual native stage (speaker + non-speaking, per-line + forward, CG
// behind, offstage focus, placement, cancel, normal seek/play persisted looks).
import {db} from '/src/db/database.ts';
import {useViewerStore} from '/src/store/useViewerStore.ts';
import {useScriptNav} from '/src/store/scriptNav.ts';
import {useSoundNav,setSoundLine} from '/src/store/soundNav.ts';
import {useDirectionNav} from '/src/store/directionNav.ts';
import {useLookPreview,setLookPreview,lookPreviewFor} from '/src/store/lookPreview.ts';
import {applyLook} from '/src/core/appearance.ts';
import {nativeVars} from '/src/core/native.ts';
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
const dbScript = async id => (await db.cartridges.get(id)).card.data.extensions.byobu;
const theatre = () => document.querySelector('.theatre');
const players = () => [...document.querySelectorAll('.theatre > button[data-sprite]')];
const player = name => players().find(b => b.getAttribute('aria-label') === name);
const assetOf = name => player(name)?.getAttribute('data-sprite') ?? null;
const focused = () => players().filter(b => b.getAttribute('data-focus') === 'true').map(b => b.getAttribute('aria-label'));
const stageArt = () => document.querySelector('.stage-art');
const stageArtSrc = () => stageArt()?.querySelector('img')?.getAttribute('src') ?? '';
const dir = () => document.querySelector('.direction-panel');
const findDirBtn = text => [...(dir()?.querySelectorAll('button') ?? [])].find(b => b.textContent?.trim() === text);

async function resetApp() {
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map(t => t.clear())));
  try { localStorage.clear(); } catch { /* ignore */ }
  setLookPreview(null);
  useViewerStore.setState({
    overlayMode: '', activeCartridge: null, activeSession: null, sessions: [], error: null, notice: null,
    stagePosition: undefined, castTurn: undefined, nativeStage: null, localVarOverrides: {}, loading: false,
    viewMode: 'multi', openMenu: '', clothingPreview: null, clothingConfirmed: {}, syncOverrideImage: '',
  });
  useScriptNav.setState({open: false, index: 0, minimized: false, dirty: false, takeLine: null, leave: null});
  setSoundLine(null);
  useDirectionNav.setState({nav: null, opening: false});
  await sleep(200);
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
  await sleep(300);
  return active;
}

async function gotoLine(active, index) {
  setLookPreview(null);
  useViewerStore.setState({stagePosition: {owner: active, index}, castTurn: undefined});
  await sleep(140);
  await waitFor(() => !!theatre(), 'theatre stage', 15000);
}

function setPreview(active, index, script) {
  setLookPreview({owner: active.id, index, script});
}

async function closeDirectionPanel() {
  const original = window.confirm;
  window.confirm = () => true;
  try {
    const close = document.querySelector('button.direction-close:not(.cg-fold)');
    if (dir() && close) close.click();
    await waitFor(() => !dir(), 'direction panel closed', 10000);
  } finally { window.confirm = original; }
  await sleep(120);
}

async function runChecks(fixtureUrl, view) {
  const failed = [];
  const notes = [];
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(`${view}: ${name}${detail ? ': ' + detail : ''}`); };
  try {
    await resetApp();
    const active = await importFixture(fixtureUrl);
    const id = active.id;
    const persisted = active.card.data.extensions.byobu;
    const persistedJson = JSON.stringify(persisted);
    if (persisted.lines.length !== 14) throw Error('unexpected fixture line count: ' + persisted.lines.length);

    // Baseline: line 2 (index 1) speaker rubi requests 'surprised' which is not
    // registered, so the existing fallback shows normal and rubi has focus.
    await gotoLine(active, 1);
    await waitFor(() => assetOf('ルビー') === 'rubi_standing_normal', 'baseline rubi normal');
    ok('baseline speaker focus on rubi', JSON.stringify(focused()) === JSON.stringify(['ルビー']), JSON.stringify(focused()));

    // 1. Live preview: speaker expression + non-speaking line-only look.
    const previewA = applyLook(
      applyLook(persisted, 1, 'rubi', {expression: 'happy'}, 'line'),
      1, 'ametista', {expression: 'angry'}, 'line',
    );
    setPreview(active, 1, previewA);
    await waitFor(() => assetOf('ルビー') === 'rubi_standing_happy', 'preview rubi happy');
    await waitFor(() => assetOf('アメティスタ') === 'ametista_standing_angry', 'preview ametista angry');
    ok('preview non-speaking fallback stays normal', assetOf('サフィール') === 'saphir_standing_normal' && assetOf('シンジュ') === 'shinju_standing_normal', JSON.stringify({saphir: assetOf('サフィール'), shinju: assetOf('シンジュ')}));
    ok('preview shows only the cloned script at selected line', assetOf('ルビー') === 'rubi_standing_happy' && assetOf('アメティスタ') === 'ametista_standing_angry');
    ok('preview does not write persisted script', JSON.stringify(await dbScript(id)) === persistedJson);
    ok('preview does not change active cartridge', JSON.stringify(useViewerStore.getState().activeCartridge.card) === JSON.stringify(active.card));
    ok('preview focus follows the preview line speaker', JSON.stringify(focused()) === JSON.stringify(['ルビー']), JSON.stringify(focused()));

    // 2. Cancel restores original stage.
    setLookPreview(null);
    await waitFor(() => assetOf('ルビー') === 'rubi_standing_normal' && assetOf('アメティスタ') === 'ametista_standing_normal', 'cancel restores baseline');

    // 3. Forward look: a forward look declared on line 5 carries to line 6
    //    for a silent rubi, without touching the selected line speaker.
    const previewForward = applyLook(persisted, 4, 'rubi', {expression: 'happy'}, 'forward');
    setPreview(active, 4, previewForward);
    await waitFor(() => assetOf('ルビー') === 'rubi_standing_happy', 'forward rubi happy at line 5');
    ok('forward preview shows selected line silent look', assetOf('ルビー') === 'rubi_standing_happy' && assetOf('アメティスタ') === 'ametista_standing_normal', JSON.stringify({rubi: assetOf('ルビー'), ametista: assetOf('アメティスタ')}));
    setPreview(active, 5, previewForward);
    await waitFor(() => assetOf('ルビー') === 'rubi_standing_happy' && player('シンジュ')?.getAttribute('data-sprite') === 'shinju_standing_surprised', 'forward carried to line 6');
    ok('forward look carries to the next line for a silent actor', assetOf('ルビー') === 'rubi_standing_happy', assetOf('ルビー') ?? 'null');
    setLookPreview(null);
    await gotoLine(active, 1);
    await waitFor(() => assetOf('ルビー') === 'rubi_standing_normal', 'restored after forward');

    // 4. Existing placement emotion wins over the preview expression.
    const previewPlacement = applyLook(persisted, 1, 'rubi', {expression: 'happy'}, 'line');
    previewPlacement.book = {base: {}, scenes: {}, lines: {1: {actors: {rubi: {emotion: 'angry'}}}}};
    setPreview(active, 1, previewPlacement);
    await waitFor(() => assetOf('ルビー') === 'rubi_standing_angry', 'placement emotion precedence');
    ok('placement emotion respected during preview', assetOf('ルビー') === 'rubi_standing_angry', assetOf('ルビー') ?? 'null');
    setLookPreview(null);
    await waitFor(() => assetOf('ルビー') === 'rubi_standing_normal', 'restored after placement');

    // 5. Preview at CG line: speaker + silent reactions render behind unchanged CG.
    await gotoLine(active, 6);
    await waitFor(() => !!stageArt(), 'baseline CG at line 7');
    const cgBefore = stageArtSrc();
    const previewCG = applyLook(persisted, 6, 'onyx', {expression: 'blush'}, 'line');
    setPreview(active, 6, previewCG);
    await waitFor(() => assetOf('オニキス') === 'onyx_standing_blush', 'preview onyx blush');
    await waitFor(() => assetOf('アメティスタ') === 'ametista_standing_annoyed', 'reaction ametista');
    ok('CG remains rendered while look preview is active', !!stageArt() && stageArtSrc() === cgBefore, `before=${cgBefore} during=${stageArtSrc()}`);
    ok('non-speaking reaction look rendered in preview', assetOf('アメティスタ') === 'ametista_standing_annoyed' && assetOf('シンジュ') === 'shinju_standing_surprised', JSON.stringify({ametista: assetOf('アメティスタ'), shinju: assetOf('シンジュ')}));
    ok('CG line preview does not modify persisted CG', JSON.stringify(await dbScript(id)) === persistedJson);
    setLookPreview(null);
    await waitFor(() => assetOf('オニキス') === 'onyx_standing_normal', 'cancel restores onyx');
    ok('cancel restores stage and CG unchanged', !!stageArt() && stageArtSrc() === cgBefore && assetOf('アメティスタ') === 'ametista_standing_annoyed', JSON.stringify({cg: stageArtSrc(), onyx: assetOf('オニキス')}));

    // 6. Offstage speaker in preview must not take focus or appear on stage.
    await gotoLine(active, 1);
    await waitFor(() => assetOf('ルビー') === 'rubi_standing_normal', 'line 2 baseline');
    const previewOffstage = structuredClone(persisted);
    previewOffstage.lines[1].speaker = 'cuilu';
    setPreview(active, 1, previewOffstage);
    await sleep(160);
    ok('offstage preview speaker is not rendered', assetOf('ツイリュ') === null && players().length === 4, JSON.stringify(players().map(b => b.getAttribute('aria-label'))));
    ok('offstage preview speaker takes no focus', focused().length === 0, JSON.stringify(focused()));
    setLookPreview(null);
    await waitFor(() => assetOf('ルビー') === 'rubi_standing_normal' && focused().includes('ルビー'), 'cancel restores focus');

    // 7. Normal seek uses persisted looks and clears any preview.
    setPreview(active, 1, previewA);
    await waitFor(() => assetOf('ルビー') === 'rubi_standing_happy', 'preview before seek');
    document.querySelector('.byobu-chat-scroll [data-line="2"] .audio-line')?.click();
    await waitFor(() => useViewerStore.getState().stagePosition?.index === 2, 'seek line 3');
    await waitFor(() => assetOf('アメティスタ') === 'ametista_standing_annoyed', 'persisted seek look');
    ok('normal seek clears preview and uses persisted line look', useLookPreview.getState().preview === null && assetOf('アメティスタ') === 'ametista_standing_annoyed' && assetOf('ルビー') === 'rubi_standing_normal', JSON.stringify({preview: useLookPreview.getState().preview, rubi: assetOf('ルビー'), ametista: assetOf('アメティスタ')}));

    // 8. Normal playback uses persisted looks and clears preview state.
    await gotoLine(active, 1);
    setPreview(active, 1, previewA);
    await waitFor(() => assetOf('ルビー') === 'rubi_standing_happy', 'preview before play');
    const playBtn = document.querySelector('.byobu-chat-scroll [data-line="2"] button[aria-label^="アメティスタ"]');
    playBtn?.click();
    await waitFor(() => useViewerStore.getState().castTurn?.index === 2, 'playback turn line 3', 8000);
    const turn = useViewerStore.getState().castTurn;
    ok('normal playback clears preview and uses persisted speaker look', useLookPreview.getState().preview === null && turn?.image === 'ametista_standing_annoyed', JSON.stringify({preview: useLookPreview.getState().preview, image: turn?.image}));
    await waitFor(() => assetOf('アメティスタ') === 'ametista_standing_annoyed', 'playing stage persisted look');
    ok('theatre viewer uses persisted looks during playback', assetOf('アメティスタ') === 'ametista_standing_annoyed');
    const stopBtn = document.querySelector('.byobu-chat-scroll [data-line="2"] button[aria-label^="アメティスタ"]');
    stopBtn?.click();
    await waitFor(() => !useViewerStore.getState().castTurn, 'playback stopped', 8000);
    ttsClient.stopPlaybackOnly?.();

    // 9. Theatre stage editor behind CG: preview updates the stage behind CG,
    //    cancel restores it, and pending CG editing state is untouched.
    await gotoLine(active, 6);
    await waitFor(() => !!stageArt(), 'CG baseline for editor');
    const cgSrcBeforeEdit = stageArtSrc();
    const editBtn = document.querySelector('.byobu-viewer-bar button[aria-label="演出"]');
    ok('theatre edit button available', !!editBtn && !editBtn.disabled, editBtn ? editBtn.outerHTML.slice(0, 120) : 'missing');
    if (editBtn) {
      if (editBtn.getAttribute('aria-expanded') !== 'true') editBtn.click();
      await waitFor(() => !!dir() && !!findDirBtn('CG編集'), 'direction panel with CG編集', 20000);
      const cgBtn = findDirBtn('CG編集');
      cgBtn?.click();
      await waitFor(() => !!dir()?.querySelector('select[aria-label="CG画像"]'), 'CG editor open', 12000);
      const selectBefore = dir()?.querySelector('select[aria-label="CG画像"]')?.value ?? '';
      setPreview(active, 6, previewCG);
      await waitFor(() => assetOf('オニキス') === 'onyx_standing_blush', 'editor behind CG preview onyx blush');
      const selectDuring = dir()?.querySelector('select[aria-label="CG画像"]')?.value ?? '';
      ok('CG editor stage behind CG shows look preview', assetOf('オニキス') === 'onyx_standing_blush' && assetOf('アメティスタ') === 'ametista_standing_annoyed', JSON.stringify({onyx: assetOf('オニキス'), ametista: assetOf('アメティスタ')}));
      ok('CG draft/art untouched while previewing', selectBefore === selectDuring && !!stageArt(), JSON.stringify({selectBefore, selectDuring, art: stageArtSrc()}));
      setLookPreview(null);
      await waitFor(() => assetOf('オニキス') === 'onyx_standing_normal', 'editor cancel restores stage behind CG');
      ok('cancel restores stage behind open CG editor', assetOf('オニキス') === 'onyx_standing_normal' && assetOf('アメティスタ') === 'ametista_standing_annoyed' && !!stageArt(), JSON.stringify({onyx: assetOf('オニキス'), ametista: assetOf('アメティスタ'), art: stageArtSrc()}));
      await closeDirectionPanel();
      await waitFor(() => !!theatre() && !!stageArt(), 'return to stage viewer');
      ok('CG restored after closing editor without saves', stageArtSrc() === cgSrcBeforeEdit && JSON.stringify(await dbScript(id)) === persistedJson, JSON.stringify({before: cgSrcBeforeEdit, after: stageArtSrc()}));
    }

    // 10. Persisted look metadata from core renders in normal theatre viewer.
    await gotoLine(active, 11);
    await waitFor(() => assetOf('ツイリュ') === 'cuilu_standing_annoyed', 'persisted line reaction on seek');
    ok('normal theatre viewer resolves persisted reaction look', assetOf('ツイリュ') === 'cuilu_standing_annoyed', assetOf('ツイリュ') ?? 'null');

    // 11. Multi-portrait (stage choice "カットイン") uses the same preview and
    //     restores persisted portraits on cancel.
    await gotoLine(active, 1);
    const choice = document.querySelector('select.stage-choice');
    if (choice) {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
      setter.call(choice, 'cut');
      choice.dispatchEvent(new Event('change', {bubbles: true}));
      await waitFor(() => !!document.querySelector('.fuf-multi figure[data-portrait]'), 'multi portraits');
      const portrait = slot => document.querySelectorAll('.fuf-multi figure[data-portrait]')[slot - 1]?.getAttribute('data-portrait');
      await waitFor(() => portrait(1) === 'rubi_standing_normal', 'multi baseline rubi');
      setPreview(active, 1, previewA);
      await waitFor(() => portrait(1) === 'rubi_standing_happy' && portrait(2) === 'ametista_standing_angry', 'multi preview portraits');
      ok('multi portrait preview shows speaker and non-speaking looks', portrait(1) === 'rubi_standing_happy' && portrait(2) === 'ametista_standing_angry' && portrait(3) === 'saphir_standing_normal', JSON.stringify([1,2,3].map(portrait)));
      setLookPreview(null);
      await waitFor(() => portrait(1) === 'rubi_standing_normal' && portrait(2) === 'ametista_standing_normal', 'multi cancel restores');
      ok('multi cancel restores persisted portraits', portrait(1) === 'rubi_standing_normal' && portrait(2) === 'ametista_standing_normal');
      setter.call(choice, 'stage');
      choice.dispatchEvent(new Event('change', {bubbles: true}));
      await waitFor(() => !!theatre(), 'back to theatre');
    }

    // 12. Real 表情・衣装 panel flow: choosing a thumbnail updates the live
    //     stage; cancel restores it without saving.
    const openEditorBtn = document.querySelector('.byobu-viewer-bar button[aria-label="台本"]') ?? document.querySelector('.byobu-viewer-bar button[title="台本"]');
    if (!openEditorBtn) throw Error('台本 button missing');
    openEditorBtn.click();
    const scriptPanel = await waitFor(() => document.querySelector('dialog.script-editor'), 'script editor open', 10000);
    document.querySelector('.byobu-chat-scroll [data-line="1"] .audio-line')?.click();
    await sleep(180);
    const lookBtn = scriptPanel.querySelector('[data-look-open]');
    if (!lookBtn) throw Error('look open button missing');
    if (lookBtn.disabled) await waitFor(() => !scriptPanel.querySelector('[data-look-open]')?.disabled, 'look button enabled', 5000);
    scriptPanel.querySelector('[data-look-open]')?.click();
    const lookPanel = await waitFor(() => document.querySelector('dialog.look-editor'), 'look panel open', 10000);
    const happyTile = lookPanel.querySelector('[data-look-kind="expression"][data-look-option="happy"]');
    if (!happyTile) throw Error('happy look tile missing');
    happyTile.click();
    await waitFor(() => useLookPreview.getState().preview?.script?.lines?.[1]?.lineLooks?.rubi?.expression === 'happy' || useLookPreview.getState().preview?.script?.lines?.[1]?.looks?.rubi?.expression === 'happy', 'look panel sets preview');
    await waitFor(() => assetOf('ルビー') === 'rubi_standing_happy', 'UI look preview on stage');
    ok('real 表情・衣装 panel preview renders on live stage', assetOf('ルビー') === 'rubi_standing_happy', assetOf('ルビー') ?? 'null');
    lookPanel.querySelector('[data-look-cancel]')?.click();
    await waitFor(() => !document.querySelector('dialog.look-editor') && useLookPreview.getState().preview === null, 'look panel cancel clears');
    await waitFor(() => assetOf('ルビー') === 'rubi_standing_normal', 'UI look cancel restores stage');
    ok('real 表情・衣装 cancel restores stage without saving', assetOf('ルビー') === 'rubi_standing_normal' && JSON.stringify(await dbScript(id)) === persistedJson);
    const closeScript = scriptPanel.querySelector('button[aria-label="台本編集を閉じる"]');
    if (closeScript && document.querySelector('dialog.script-editor')) { closeScript.click(); await waitFor(() => !document.querySelector('dialog.script-editor'), 'script editor closed', 10000); }

    // Final sanity: no preview state left, persisted script untouched.
    ok('no preview remains after cancel', useLookPreview.getState().preview === null);
    ok('persisted script unchanged after all previews', JSON.stringify(await dbScript(id)) === persistedJson);
    notes.push(`${view}: lines=${persisted.lines.length} players=${players().length} previewFlow=ok`);
  } catch (e) {
    failed.push(`${view}: exception: ${e?.stack || e}`);
  }
  return {failed, notes};
}

export async function desktopLookStage(fixtureUrl) {
  if (location.origin !== 'http://localhost:4185') throw Error('Use isolated lookstage290 origin http://localhost:4185');
  return runChecks(fixtureUrl, 'desktop');
}

export async function mobileLookStage(fixtureUrl) {
  if (location.origin !== 'http://localhost:4185') throw Error('Use isolated lookstage290 origin http://localhost:4185');
  return runChecks(fixtureUrl, 'mobile');
}
