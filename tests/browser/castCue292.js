// Isolated browser verification for cast event core + store saveCastCue (castCue292, localhost:4185).
// Uses only E:/byobu-viewer/qa-astra/bell-287-qa.charx, fresh profile, no external/TTS calls.
let db, ttsClient, useViewerStore, castCue, stageAt, speakerEdit;
async function appImport(pathname) {
  const urls = performance.getEntriesByType('resource').map(e => e.name).filter(name => {
    try { const u = new URL(name); return u.origin === location.origin && u.pathname === pathname; } catch { return false; }
  });
  urls.sort((a, b) => Number(b.includes('?t=')) - Number(a.includes('?t=')));
  const pick = urls[0];
  const spec = pick ? new URL(pick).pathname + new URL(pick).search : pathname;
  return new Function('spec', 'return import(spec)')(spec);
}
async function loadModules() {
  db = (await appImport('/src/db/database.ts')).db;
  ttsClient = (await appImport('/src/core/ttsClient.ts')).ttsClient;
  useViewerStore = (await appImport('/src/store/useViewerStore.ts')).useViewerStore;
  castCue = await appImport('/src/core/castCue.ts');
  stageAt = (await appImport('/src/core/stage.ts')).stageAt;
  speakerEdit = await appImport('/src/core/speakerEdit.ts');
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const dbScript = async id => (await db.cartridges.get(id)).card.data.extensions.byobu;
async function waitFor(fn, label, timeout = 15000) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    try { const value = await fn(); if (value) return value; } catch (e) { last = e; }
    await sleep(50);
  }
  throw Error('timeout: ' + label + (last ? ` (${last?.message ?? last})` : ''));
}
async function reset() {
  await ttsClient.openAudio('');
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map(t => t.clear())));
  try { localStorage.clear(); } catch { /* ignore */ }
  useViewerStore.setState({
    overlayMode: '', activeCartridge: null, activeSession: null, sessions: [], error: null, notice: null,
    stagePosition: undefined, castTurn: undefined, nativeStage: null, localVarOverrides: {}, loading: false,
    fmIndex: -1, canUndoStructure: false, canRedoStructure: false, cartridges: [],
  });
  await sleep(100);
}
async function importFixture(fixtureUrl) {
  const res = await fetch(fixtureUrl);
  if (!res.ok) throw Error('fixture fetch failed: ' + res.status);
  const bytes = new Uint8Array(await res.arrayBuffer());
  await reset();
  await useViewerStore.getState().bootstrap();
  await useViewerStore.getState().importCharx(new File([bytes], 'bell-287-qa.charx', {type: 'application/octet-stream'}));
  const state = useViewerStore.getState();
  const id = state.activeCartridge?.id ?? state.cartridges[0]?.id;
  if (!id) throw Error('fixture import failed: ' + (state.error ?? 'no active cartridge'));
  await sleep(180);
  return id;
}

export async function exercise(fixtureUrl) {
  await loadModules();
  const failed = [];
  const notes = [];
  const id = await importFixture(fixtureUrl);
  const base = structuredClone(await dbScript(id));
  const audioBefore = (await db.audio.where('owner').equals(id).toArray()).map(r => r.key).sort();
  if (base.lines.length !== 14) failed.push('expected 14 fixture lines');
  // castIds reflects existing start cues and afterCast end timing.
  const before9 = castCue.castIds(base, 9, 'before');
  if (!before9.includes('onyx') || before9.includes('cuilu')) failed.push('castIds before line 10 wrong: ' + JSON.stringify(before9));
  const start9 = castCue.castIds(base, 9, 'start');
  if (!start9.includes('cuilu') || start9.includes('onyx')) failed.push('castIds start line 10 wrong: ' + JSON.stringify(start9));
  if (!stageAt(base, 9).slots?.includes(5)) failed.push('stageAt line 10 missing slot 5');
  if (!speakerEdit.speakerChoices(base, 9).includes('cuilu')) failed.push('speakerChoices line 10 missing cuilu');

  // planCastCue returns clone / clears full timing and validates chronology.
  const planned = castCue.planCastCue(base, 9, 'end', {exit: ['cuilu']});
  if (base.lines[9].afterCast !== undefined) failed.push('planCastCue mutated input');
  if (planned.lines[9].afterCast?.exit?.[0] !== 'cuilu') failed.push('planCastCue did not set afterCast');
  const cleared = castCue.planCastCue(planned, 9, 'end', {});
  if ('afterCast' in cleared.lines[9]) failed.push('planCastCue {} did not clear afterCast');
  let duplicateRejected = false;
  try { castCue.planCastCue(base, 0, 'start', {enter: ['rubi']}); } catch { duplicateRejected = true; }
  if (!duplicateRejected) failed.push('duplicate entrance not rejected');

  // Offstage consent gate: afterCast exit of cuilu makes line 13 speaker cuilu offstage.
  let gateMessage = '';
  try {
    await useViewerStore.getState().saveCastCue(9, 'end', {exit: ['cuilu']}, base, false);
  } catch (e) { gateMessage = e.message; }
  if (!/舞台にいない話者|許可/.test(gateMessage)) failed.push('offstage gate message missing: ' + gateMessage);
  const afterReject = await dbScript(id);
  if (afterReject.lines[9].afterCast !== undefined) failed.push('rejected save wrote to DB');

  // Explicit consent succeeds; only cartridges row changes and stale base is rejected.
  await useViewerStore.getState().saveCastCue(9, 'end', {exit: ['cuilu']}, base, true);
  const saved = await dbScript(id);
  if (saved.lines[9].afterCast?.exit?.[0] !== 'cuilu') failed.push('saveCastCue did not persist afterCast');
  const active = useViewerStore.getState().activeCartridge;
  if (active?.card?.data?.extensions?.byobu?.lines?.[9]?.afterCast?.exit?.[0] !== 'cuilu') failed.push('activeCartridge not updated');
  if (!/保存/.test(useViewerStore.getState().notice ?? '')) failed.push('notice not updated');
  const audioAfter = (await db.audio.where('owner').equals(id).toArray()).map(r => r.key).sort();
  if (JSON.stringify(audioAfter) !== JSON.stringify(audioBefore)) failed.push('saveCastCue touched audio rows');
  if (castCue.castIds(planned, 9, 'end').includes('cuilu')) failed.push('castIds end should apply afterCast exit');
  if (!castCue.castIds(cleared, 9, 'end').includes('cuilu')) failed.push('castIds cleared end should keep cuilu');

  let staleMessage = '';
  try { await useViewerStore.getState().saveCastCue(9, 'end', {}, base, true); } catch (e) { staleMessage = e.message; }
  if (!/更新|読み込み直/.test(staleMessage)) failed.push('stale base not rejected: ' + staleMessage);

  // Clear with the fresh base succeeds and removes afterCast.
  const fresh = await dbScript(id);
  await useViewerStore.getState().saveCastCue(9, 'end', {}, fresh, false);
  const finalScript = await dbScript(id);
  if ('afterCast' in finalScript.lines[9]) failed.push('clear did not persist');
  // Save a final afterCast for reload persistence check.
  await useViewerStore.getState().saveCastCue(9, 'end', {enter: ['onyx']}, await dbScript(id), false).catch(async e => {
    // If onyx slot conflict? line 9 start replaced onyx->cuilu so onyx is offstage, slot5 occupied by cuilu -> must reject.
    notes.push('expected slot conflict on enter onyx while cuilu onstage: ' + e.message);
  });
  await useViewerStore.getState().saveCastCue(9, 'end', {exit: ['cuilu']}, await dbScript(id), true);
  notes.push('fixture=' + id + ' lines=' + finalScript.lines.length);
  return {failed, notes};
}

export async function verifyReload() {
  await loadModules();
  const failed = [];
  const notes = [];
  await useViewerStore.getState().bootstrap();
  const rows = await db.cartridges.toArray();
  if (!rows.length) failed.push('no cartridge after reload');
  const script = rows[0]?.card?.data?.extensions?.byobu;
  if (script?.lines?.[9]?.afterCast?.exit?.[0] !== 'cuilu') failed.push('afterCast not persisted across reload');
  notes.push('reload cartridges=' + rows.length);
  return {failed, notes};
}
