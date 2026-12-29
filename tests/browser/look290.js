// Isolated real-backend browser checks for native appearance persistence (look290, localhost:4185).
import {db} from '/src/db/database.ts';
import {parseAndStoreCharx} from '/src/core/charxParser.ts';
import {useViewerStore} from '/src/store/useViewerStore.ts';
import {appearanceAt, lookOptions} from '/src/core/appearance.ts';
import {ttsClient} from '/src/core/ttsClient.ts';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function hashBytes(data) {
  const b = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  let h = 2166136261;
  for (let i = 0; i < b.length; i += 1) { h ^= b[i]; h = Math.imul(h, 16777619); }
  return `${b.length}:${(h >>> 0).toString(16)}`;
}
async function snapshotAudio() {
  const rows = await db.audio.toArray();
  return rows.map(r => `${r.owner}|${r.key}|${hashBytes(r.data)}`).sort();
}
async function snapshotAssets() {
  const rows = await db.assets.toArray();
  return rows.map(r => `${r.cartridgeId}|${r.name}|${r.mime}|${r.blob.size}`).sort();
}
async function rejectMessage(fn) {
  try { await fn(); return ''; } catch (e) { return String(e?.message ?? e); }
}
async function resetApp() {
  await ttsClient.openAudio('');
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map(t => t.clear())));
  try { localStorage.clear(); } catch { /* ignore */ }
  useViewerStore.setState({
    overlayMode: '', activeCartridge: null, activeSession: null, sessions: [], error: null, notice: null,
    stagePosition: undefined, castTurn: undefined, nativeStage: null, localVarOverrides: {}, loading: false,
    fmIndex: -1, canUndoStructure: false, canRedoStructure: false, cartridges: [],
  });
  await sleep(180);
}
const activeScript = () => useViewerStore.getState().activeCartridge.card.data.extensions.byobu;
const dbScript = async id => (await db.cartridges.get(id)).card.data.extensions.byobu;

async function importFixture(fixtureUrl) {
  const res = await fetch(fixtureUrl);
  if (!res.ok) throw Error('fixture fetch failed: ' + res.status);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const {id} = await parseAndStoreCharx(new File([bytes], 'bell-287-qa.charx', {type: 'application/octet-stream'}));
  await useViewerStore.getState().bootstrap();
  await useViewerStore.getState().selectCartridge(id);
  await sleep(250);
  return id;
}

export async function exercise(fixtureUrl) {
  const failed = [];
  const notes = [];
  const ok = (label, cond, detail) => {
    if (!cond) failed.push(detail ? `${label}: ${detail}` : label);
    else notes.push(label);
  };
  await resetApp();
  const id = await importFixture(fixtureUrl);
  const store = () => useViewerStore.getState();
  const initialScript = activeScript();
  ok('fixture loaded 14 lines', initialScript.lines.length === 14, `lines=${initialScript.lines.length}`);
  const audio0 = await snapshotAudio();
  const assets0 = await snapshotAssets();
  const audioText0 = JSON.stringify(audio0);

  // Options only from registered maps and no fabricated outfits.
  const rubiOptions = lookOptions(initialScript, 'rubi');
  const assetNames = new Set((await db.assets.where('cartridgeId').equals(id).primaryKeys()).map(([, name]) => name));
  ok('lookOptions uses registered expression assets', rubiOptions.length > 0 && rubiOptions.every(o => assetNames.has(o.asset)));
  ok('lookOptions invents no outfit when absent', rubiOptions.every(o => !('outfit' in o)));

  // A: line-scoped look for the speaker.
  await store().saveLook(1, 'rubi', {expression: 'happy'}, 'line', structuredClone(initialScript));
  ok('A: active state updated by saveLook', appearanceAt(activeScript(), 1, 'rubi').expression === 'happy');
  ok('A: line scope does not leak', appearanceAt(activeScript(), 2, 'rubi').expression === 'normal');
  ok('A: db persisted', appearanceAt(await dbScript(id), 1, 'rubi').expression === 'happy');
  ok('A: notice set', /見た目/.test(store().notice ?? ''));

  // B: forward look from line 1; line 7 legacy speaker expression stops it.
  const afterA = activeScript();
  await store().saveLook(1, 'rubi', {expression: 'sad'}, 'forward', structuredClone(afterA));
  ok('B: this-line beats forward', appearanceAt(activeScript(), 1, 'rubi').expression === 'happy');
  ok('B: forward applies line 2', appearanceAt(activeScript(), 2, 'rubi').expression === 'sad');
  ok('B: forward applies line 5', appearanceAt(activeScript(), 5, 'rubi').expression === 'sad');
  ok('B: legacy expression at line 7 overrides', appearanceAt(activeScript(), 7, 'rubi').expression === 'blush');
  ok('B: forward ended after legacy line 7', appearanceAt(activeScript(), 8, 'rubi').expression === 'normal');

  // C: silent reaction carried forward for a non-speaking onstage actor.
  const afterB = activeScript();
  await store().saveLook(3, 'ametista', {expression: 'happy'}, 'forward', structuredClone(afterB));
  ok('C: silent reaction line 3', appearanceAt(activeScript(), 3, 'ametista').expression === 'happy');
  ok('C: silent forward line 5', appearanceAt(activeScript(), 5, 'ametista').expression === 'happy');
  ok('C: legacy reaction overrides line 6', appearanceAt(activeScript(), 6, 'ametista').expression === 'annoyed');
  ok('C: silent forward ended after legacy reaction', appearanceAt(activeScript(), 7, 'ametista').expression === 'normal');

  ok('audio rows untouched by appearance saves', JSON.stringify(await snapshotAudio()) === audioText0);
  ok('assets untouched by appearance saves', JSON.stringify(await snapshotAssets()) === JSON.stringify(assets0));

  // D: invalid/stale requests are rejected without writing.
  const dbBeforeInvalid = JSON.stringify(await dbScript(id));
  ok('reject offstage actor', /舞台|選べ/.test(await rejectMessage(() => store().saveLook(0, 'onyx', {expression: 'happy'}, 'line', structuredClone(activeScript())))));
  ok('reject unknown expression ref', /表情/.test(await rejectMessage(() => store().saveLook(1, 'rubi', {expression: 'ghost'}, 'line', structuredClone(activeScript())))));
  ok('reject absent outfit ref', /衣装/.test(await rejectMessage(() => store().saveLook(1, 'rubi', {expression: 'happy', outfit: 'armor'}, 'line', structuredClone(activeScript())))));
  ok('reject bad scope', /範囲/.test(await rejectMessage(() => store().saveLook(1, 'rubi', {expression: 'happy'}, 'sideways', structuredClone(activeScript())))));
  ok('reject stale baseScript', /更新|読み込み直|中止/.test(await rejectMessage(() => store().saveLook(1, 'rubi', {expression: 'sad'}, 'line', structuredClone(initialScript)))));
  ok('invalid saves did not write db', JSON.stringify(await dbScript(id)) === dbBeforeInvalid);

  // External change: stale write must not overwrite the other change.
  const external = structuredClone(await dbScript(id));
  external.lines[0].text = '外部更新';
  const rec = await db.cartridges.get(id);
  await db.cartridges.put({...rec, card: {...rec.card, data: {...rec.card.data, extensions: {...rec.card.data.extensions, byobu: external}}}});
  ok('reject external card change', /更新|読み込み直|中止/.test(await rejectMessage(() => store().saveLook(1, 'rubi', {expression: 'sad'}, 'line', structuredClone(activeScript())))));
  ok('external change preserved', (await dbScript(id)).lines[0].text === '外部更新');
  // Restore db to active card for the remaining operations.
  const activeRec = store().activeCartridge;
  await db.cartridges.put({...activeRec, card: activeRec.card});

  // E: structural undo history is invalidated by an appearance save.
  await store().duplicateScriptLine(2, {appearance: false, reading: false, voice: false, direction: false, se: false});
  ok('duplicate line created undo history', store().canUndoStructure === true);
  ok('duplicate default did not copy appearance', activeScript().lines[3].looks === undefined || activeScript().lines[3].looks.rubi === undefined);
  const afterDup = activeScript();
  await store().saveLook(0, 'rubi', {expression: 'happy'}, 'line', structuredClone(afterDup));
  ok('saveLook invalidates structure undo', store().canUndoStructure === false && store().canRedoStructure === false);
  ok('final persisted line-scope look', appearanceAt(await dbScript(id), 0, 'rubi').expression === 'happy');
  ok('final persisted forward look', appearanceAt(await dbScript(id), 2, 'rubi').expression === 'sad');
  ok('audio rows untouched overall', JSON.stringify(await snapshotAudio()) === audioText0);
  ok('assets untouched overall', JSON.stringify(await snapshotAssets()) === JSON.stringify(assets0));

  try { localStorage.setItem('look290-audio', audioText0); localStorage.setItem('look290-assets', JSON.stringify(assets0)); } catch { /* ignore */ }
  return {failed, notes};
}

export async function exerciseReload() {
  const failed = [];
  const notes = [];
  const ok = (label, cond, detail) => {
    if (!cond) failed.push(detail ? `${label}: ${detail}` : label);
    else notes.push(label);
  };
  const store = useViewerStore.getState();
  await store.bootstrap();
  const rec = (await db.cartridges.toArray())[0];
  if (!rec) return {failed: ['no cartridge after reload'], notes};
  await store.selectCartridge(rec.id);
  await sleep(250);
  const script = activeScript();
  ok('reload kept 15 lines', script.lines.length === 15, `lines=${script.lines.length}`);
  ok('reload kept line-scope look', appearanceAt(script, 0, 'rubi').expression === 'happy');
  ok('reload kept this-line look', appearanceAt(script, 1, 'rubi').expression === 'happy');
  ok('reload kept forward look', appearanceAt(script, 2, 'rubi').expression === 'sad');
  ok('reload kept forward silent look', appearanceAt(script, 4, 'ametista').expression === 'happy');
  ok('reload kept silent look line 6', appearanceAt(script, 6, 'ametista').expression === 'happy');
  ok('reload legacy reaction still wins', appearanceAt(script, 7, 'ametista').expression === 'annoyed');
  ok('reload legacy override still wins', appearanceAt(script, 8, 'rubi').expression === 'blush');
  const audioText0 = localStorage.getItem('look290-audio');
  const assets0 = localStorage.getItem('look290-assets');
  ok('reload audio unchanged', JSON.stringify(await snapshotAudio()) === audioText0);
  ok('reload assets unchanged', JSON.stringify(await snapshotAssets()) === assets0);
  return {failed, notes};
}
