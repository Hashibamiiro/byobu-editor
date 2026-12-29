// Isolated browser checks for explicit reading-text drafts (takeDraft292) on localhost:4185.
// ALL TTS generation is mocked locally in-page; no real TTS endpoint or external service is contacted.
// Fixture: E:/byobu-viewer/qa-astra/bell-287-qa.charx only.
let db, ttsClient, useViewerStore, useScriptNav, requestTakeEditor, setSoundLine, useDirectionNav, useEditorControls;
async function appImport(pathname) {
  const urls = performance.getEntriesByType('resource').map(e => e.name).filter(name => {
    try { const u = new URL(name); return u.origin === location.origin && u.pathname === pathname; } catch { return false; }
  });
  urls.sort((a, b) => Number(b.includes('?t=')) - Number(a.includes('?t=')));
  const pick = urls[0];
  const spec = pick ? new URL(pick).pathname + new URL(pick).search : pathname;
  return new Function('spec', 'return import(spec)')(spec);
}
async function loadAppModules() {
  db = (await appImport('/src/db/database.ts')).db;
  ttsClient = (await appImport('/src/core/ttsClient.ts')).ttsClient;
  useViewerStore = (await appImport('/src/store/useViewerStore.ts')).useViewerStore;
  const nav = await appImport('/src/store/scriptNav.ts');
  useScriptNav = nav.useScriptNav; requestTakeEditor = nav.requestTakeEditor;
  setSoundLine = (await appImport('/src/store/soundNav.ts')).setSoundLine;
  useDirectionNav = (await appImport('/src/store/directionNav.ts')).useDirectionNav;
  useEditorControls = (await appImport('/src/store/editorControls.ts')).useEditorControls;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
const ORIGIN = 'http://localhost:4185';
const CONSENT_PREFIX = 'byobu:take-draft-consent:v1:';

function makeWav(ms = 90, rate = 8000, freq = 440) {
  const frames = Math.max(1, Math.round(rate * ms / 1000));
  const buf = new ArrayBuffer(44 + frames * 2);
  const v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i += 1) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + frames * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true);
  v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, frames * 2, true);
  for (let i = 0; i < frames; i += 1) v.setInt16(44 + i * 2, Math.round(Math.sin(2 * Math.PI * freq * i / rate) * 7000), true);
  return buf;
}
async function waitFor(fn, label, timeout = 12000) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    try { const value = await fn(); if (value) return value; } catch (e) { last = e; }
    await sleep(50);
  }
  throw Error('timeout: ' + label + (last ? ` (${last?.message ?? last})` : ''));
}

function installMockLabel() {
  let el = document.getElementById('takeDraft292-mock-label');
  if (el) return;
  el = document.createElement('div');
  el.id = 'takeDraft292-mock-label';
  el.textContent = 'MOCKED GENERATION — local fixture bell-287-qa.charx / no real TTS';
  el.style.cssText = 'position:fixed;right:8px;top:8px;z-index:99999;background:#2f6b2f;color:#fff;font:11px/1.3 monospace;padding:3px 6px;border-radius:4px;pointer-events:none;max-width:46vw;';
  document.body.appendChild(el);
}

let confirmLog = [];
let confirmAnswer = true;
function installConfirm() {
  window.confirm = msg => { confirmLog.push(String(msg)); return typeof confirmAnswer === 'function' ? confirmAnswer(String(msg)) : confirmAnswer; };
}
function resetConfirm(answer = true) { confirmLog = []; confirmAnswer = answer; }

function setInput(el, value) {
  if (!el) throw Error('input missing');
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
  el.dispatchEvent(new Event('input', {bubbles: true}));
}

const editor = () => document.querySelector('section.take-editor:not([data-lazy-loading]):not([data-lazy-error])');
const area = () => editor()?.querySelector('textarea[aria-label="読み上げ文"]');
const seedInput = () => editor()?.querySelector('input[aria-label="Seed"]');
const voiceInput = () => editor()?.querySelector('input[aria-label="音声ID"]');
const genBtn = () => editor()?.querySelector('[data-generate]');
const footerClose = () => editor()?.querySelector('[data-take-close]');
const saveBtn = () => editor()?.querySelector('[data-draft-save]');
const loadBtn = () => editor()?.querySelector('[data-draft-load]');
const deleteBtn = () => editor()?.querySelector('[data-draft-delete]');
const consentBox = () => editor()?.querySelector('[data-draft-consent]');
const draftState = () => editor()?.querySelector('[data-draft-state]')?.getAttribute('data-draft-state') ?? null;
const staleHint = () => editor()?.querySelector('[data-draft-stale-hint]')?.textContent?.trim() ?? '';
const draftMessage = () => editor()?.querySelector('[data-draft-message]')?.textContent?.trim() ?? '';
const dirtyState = () => editor()?.querySelector('[data-take-state]')?.getAttribute('data-take-state') ?? null;
const footerText = () => editor()?.querySelector('[data-take-state]')?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const alertText = () => editor()?.querySelector('[role="alert"]')?.textContent ?? '';
const editorText = () => editor()?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const guide = () => editor()?.querySelector('[data-take-guide]')?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const takeCount = line => ttsClient.takes.filter(t => t.line === line).length;

async function resetApp() {
  try { if (editor()) { resetConfirm(true); footerClose()?.click() ?? editor()?.querySelector('button[aria-label="音声編集を閉じる"]')?.click(); await sleep(80); } } catch {}
  await ttsClient.openAudio('');
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map(t => t.clear())));
  try { localStorage.clear(); } catch {}
  useViewerStore.setState({
    overlayMode: '', activeCartridge: null, activeSession: null, sessions: [], error: null, notice: null,
    stagePosition: undefined, castTurn: undefined, nativeStage: null, localVarOverrides: {}, loading: false,
    fmIndex: -1, canUndoStructure: false, canRedoStructure: false, cartridges: [],
  });
  useScriptNav.setState({open: false, index: 0, minimized: false, dirty: false, takeLine: null, leave: null});
  setSoundLine(null);
  useDirectionNav.setState({nav: null, opening: false});
  useEditorControls.setState({stage: null, sound: null, take: null});
  await sleep(120);
}

const dbScript = async id => (await db.cartridges.get(id)).card.data.extensions.byobu;
const audioKeys = async id => (await db.audio.where('owner').equals(id).toArray()).map(r => r.key).sort();
const lineOf = async (id, index) => (await dbScript(id)).lines[index];

async function importFresh(fixtureBytes) {
  await resetApp();
  await useViewerStore.getState().bootstrap();
  await useViewerStore.getState().importCharx(new File([fixtureBytes.slice()], 'bell-287-qa.charx', {type: 'application/octet-stream'}));
  const state = useViewerStore.getState();
  const id = state.activeCartridge?.id ?? state.cartridges[0]?.id;
  if (!id) throw Error('fixture import failed: ' + (state.error ?? 'no active cartridge'));
  await sleep(160);
  await ttsClient.openAudio(id);
  await sleep(140);
  await waitFor(() => document.querySelector('[data-line="0"]'), 'chat story rows', 15000);
  return id;
}

function installMockTts() {
  const orig = ttsClient.fetchSpeech;
  const state = {mode: 'ok', calls: []};
  ttsClient.fetchSpeech = (voice, speech, seed, signal) => {
    state.calls.push({voice, speech: String(speech), seed});
    if (state.mode === 'fail') return Promise.reject(new Error('モック生成失敗'));
    return Promise.resolve(makeWav(80, 8000, 440));
  };
  return {state, restore: () => { ttsClient.fetchSpeech = orig; }};
}

async function openTake(line) {
  if (editor()) {
    resetConfirm(true);
    (footerClose() ?? editor()?.querySelector('button[aria-label="音声編集を閉じる"]'))?.click();
    await waitFor(() => !editor(), 'existing editor closed', 4000);
  }
  useScriptNav.setState({takeLine: null});
  await sleep(30);
  requestTakeEditor(line);
  await waitFor(() => editor() && area(), 'take editor line ' + (line + 1), 15000);
  await sleep(100);
}
async function closeEditor() {
  resetConfirm(true);
  (footerClose() ?? editor()?.querySelector('button[aria-label="音声編集を閉じる"]'))?.click();
  await waitFor(() => !editor(), 'editor closed', 4000);
  await sleep(80);
}

const DRAFT_TEXT = '<whisper>ささやき</whisper>[hesitant] 下書きの読み上げ';
const DRAFT_VOICE = 'draft-voice-292';
const DRAFT_SEED = '314';

async function saveDraftViaUi({text = DRAFT_TEXT, voice = DRAFT_VOICE, seed = DRAFT_SEED, confirmAll = true} = {}) {
  setInput(area(), text);
  setInput(voiceInput(), voice);
  setInput(seedInput(), seed);
  await sleep(80);
  resetConfirm(confirmAll);
  saveBtn()?.click();
  await waitFor(() => draftState() === 'saved' && !saveBtn()?.disabled, 'draft saved via UI', 8000);
  await sleep(120);
}

function scriptHasDraft(line) {
  return !!line && !!line.takeDraft && typeof line.takeDraft === 'object';
}

export async function exerciseDesktop(fixtureUrl) {
  if (location.origin !== ORIGIN) throw Error('Use isolated takeDraft292 origin ' + ORIGIN);
  await loadAppModules();
  const failed = [];
  const notes = [];
  const probe = {};
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); };
  installMockLabel();
  installConfirm();
  const scenario = async (name, fn) => {
    const before = failed.length;
    try { await fn(); }
    catch (e) { failed.push(name + ' exception: ' + (e?.stack ?? e?.message ?? e)); }
    finally {
      try { if (editor()) await closeEditor(); } catch {}
    }
    notes.push(`${name}: ${failed.length === before ? 'ok' : failed.slice(before).join(' | ')}`);
  };

  try {
    const res = await fetch(fixtureUrl);
    if (!res.ok) throw Error('fixture fetch failed: ' + res.status);
    const fixtureBytes = new Uint8Array(await res.arrayBuffer());

    await scenario('explicit-draft-buttons-consent-save-load-overwrite', async () => {
      const id = await importFresh(fixtureBytes);
      const initialLine = await lineOf(id, 0);
      const initialScript = await dbScript(id);
      const keys0 = await audioKeys(id);
      const mock = installMockTts();
      try {
        await openTake(0);
        ok('draft save button exists with explicit label', !!saveBtn() && /下書き保存/.test(saveBtn().textContent ?? ''), saveBtn()?.outerHTML?.slice(0, 120));
        ok('draft load button exists with explicit label', !!loadBtn() && /下書きを読み込む/.test(loadBtn().textContent ?? ''), loadBtn()?.outerHTML?.slice(0, 120));
        ok('draft delete button exists with explicit label', !!deleteBtn() && /下書きを削除/.test(deleteBtn().textContent ?? ''), deleteBtn()?.outerHTML?.slice(0, 120));
        ok('draft controls start disabled without a draft', loadBtn()?.disabled === true && deleteBtn()?.disabled === true && saveBtn()?.disabled === false, JSON.stringify({save: saveBtn()?.disabled, load: loadBtn()?.disabled, del: deleteBtn()?.disabled}));
        ok('draft state starts none', draftState() === 'none', String(draftState()));
        ok('draft consent starts OFF', consentBox() instanceof HTMLInputElement && consentBox().checked === false, String(consentBox()?.checked));
        ok('guide explains drafts stay out of text/audio/exports', /下書き/.test(guide()) && /書き出し|本文|採用音声/.test(editorText()), guide());
        ok('opening draft UI never generates', mock.state.calls.length === 0 && takeCount(0) === 0, JSON.stringify(mock.state.calls));
        ok('opening draft UI has no audio writes', JSON.stringify(await audioKeys(id)) === JSON.stringify(keys0), JSON.stringify(await audioKeys(id)));

        setInput(area(), DRAFT_TEXT);
        setInput(voiceInput(), DRAFT_VOICE);
        setInput(seedInput(), DRAFT_SEED);
        await sleep(90);
        ok('editing reading text marks dirty', dirtyState() === 'dirty', String(dirtyState()));

        // Explicit consent: cancelling leaves no draft anywhere.
        resetConfirm(false);
        saveBtn()?.click();
        await sleep(180);
        ok('first draft save asks for explicit consent', confirmLog.length === 1 && /下書き/.test(confirmLog[0]) && /同意/.test(confirmLog[0]) && /端末/.test(confirmLog[0]) && /書き出し|バックアップ/.test(confirmLog[0]) && /音声/.test(confirmLog[0]), JSON.stringify(confirmLog));
        ok('cancelled consent writes no draft', !scriptHasDraft(await lineOf(id, 0)) && draftState() === 'none', JSON.stringify(await lineOf(id, 0)));
        ok('cancelled consent writes no lineId or card mutation', JSON.stringify(await dbScript(id)) === JSON.stringify(initialScript) && !(await lineOf(id, 0)).lineId, JSON.stringify(Object.keys(await lineOf(id, 0))));
        ok('cancelled consent keeps reading edits dirty', dirtyState() === 'dirty', String(dirtyState()));
        ok('cancelled consent leaves audio/tts untouched', mock.state.calls.length === 0 && ttsClient.chosen(0) === undefined && JSON.stringify(await audioKeys(id)) === JSON.stringify(keys0), JSON.stringify(await audioKeys(id)));

        // Accepting consent stores the draft locally, independent of the audio setting.
        resetConfirm(true);
        saveBtn()?.click();
        await waitFor(() => draftState() === 'saved' && !saveBtn()?.disabled, 'draft saved', 8000);
        await sleep(160);
        const stored = await lineOf(id, 0);
        const draft = stored.takeDraft;
        ok('saving with consent writes the draft on the line', scriptHasDraft(stored), JSON.stringify(stored));
        ok('draft keeps reading text including tags, voice and seed exactly', draft?.text === DRAFT_TEXT && draft?.voice === DRAFT_VOICE && draft?.seed === DRAFT_SEED, JSON.stringify(draft));
        ok('draft records source text/speaker and revision', draft?.sourceText === initialLine.text && draft?.sourceSpeaker === initialLine.speaker && Number.isSafeInteger(draft?.savedAt) && draft.savedAt > 0, JSON.stringify(draft));
        ok('draft is keyed by a stable native lineId', typeof stored.lineId === 'string' && stored.lineId.length > 0, String(stored.lineId));
        ok('saving a draft never changes displayed text/speaker/audioParts', stored.text === initialLine.text && stored.speaker === initialLine.speaker && JSON.stringify(stored.audioParts) === JSON.stringify(initialLine.audioParts) && stored.voiceReview === undefined, JSON.stringify({text: stored.text, speaker: stored.speaker, audioParts: stored.audioParts, voiceReview: stored.voiceReview}));
        ok('consent is stored separately from the audio device-save setting', localStorage.getItem(CONSENT_PREFIX + id) === '1' && ttsClient.saveEnabled === false, JSON.stringify({consent: localStorage.getItem(CONSENT_PREFIX + id), audioSave: ttsClient.saveEnabled}));
        ok('draft save never generates/adopts/persists audio', mock.state.calls.length === 0 && takeCount(0) === 0 && ttsClient.chosen(0) === undefined && JSON.stringify(await audioKeys(id)) === JSON.stringify(keys0), JSON.stringify({calls: mock.state.calls, keys: await audioKeys(id)}));
        ok('saved draft becomes a clean baseline with an explicit note', dirtyState() === 'clean' && /下書き保存済み/.test(footerText()) && /音声には未反映/.test(footerText()), footerText());
        ok('load/delete become enabled after save', loadBtn()?.disabled === false && deleteBtn()?.disabled === false, JSON.stringify({load: loadBtn()?.disabled, del: deleteBtn()?.disabled}));
        ok('draft saved status/message is visible', /下書き保存済み/.test(editorText()) && /下書きを保存しました/.test(draftMessage()), draftMessage());
        ok('consent checkbox reflects granted consent', consentBox()?.checked === true, String(consentBox()?.checked));

        // Overwrite confirm when saving over a different existing draft.
        setInput(area(), '<soft>上書きする読み</soft>');
        await sleep(80);
        resetConfirm(false);
        saveBtn()?.click();
        await sleep(180);
        ok('saving over a different draft asks before overwriting', confirmLog.length === 1 && /上書き/.test(confirmLog[0]), JSON.stringify(confirmLog));
        ok('cancelled overwrite keeps the old draft and dirty edit', (await lineOf(id, 0)).takeDraft.text === DRAFT_TEXT && dirtyState() === 'dirty' && area().value === '<soft>上書きする読み</soft>', JSON.stringify((await lineOf(id, 0)).takeDraft));
        const oldStamp = (await lineOf(id, 0)).takeDraft.savedAt;
        resetConfirm(true);
        saveBtn()?.click();
        await waitFor(async () => (await lineOf(id, 0)).takeDraft?.text === '<soft>上書きする読み</soft>', 'draft overwritten', 8000);
        await sleep(120);
        const overwritten = await lineOf(id, 0);
        ok('accepted overwrite replaces draft content and advances revision', overwritten.takeDraft.text === '<soft>上書きする読み</soft>' && overwritten.takeDraft.savedAt > oldStamp && overwritten.text === initialLine.text, JSON.stringify(overwritten.takeDraft));
        ok('second save needs no extra consent confirm', confirmLog.length === 1, JSON.stringify(confirmLog));

        // Loading a draft over dirty edits asks before replacing them.
        setInput(area(), '読み込みで消える未保存の編集');
        setInput(voiceInput(), 'temp-voice');
        setInput(seedInput(), '999');
        await sleep(80);
        resetConfirm(false);
        loadBtn()?.click();
        await sleep(160);
        ok('loading over dirty edits asks before overwrite', confirmLog.length === 1 && /下書き|上書き|置き換/.test(confirmLog[0]), JSON.stringify(confirmLog));
        ok('cancelled load keeps current edits', area().value === '読み込みで消える未保存の編集' && voiceInput().value === 'temp-voice' && seedInput().value === '999' && dirtyState() === 'dirty', JSON.stringify({text: area().value, voice: voiceInput().value, seed: seedInput().value}));
        resetConfirm(true);
        loadBtn()?.click();
        await sleep(150);
        ok('accepted load restores draft text/voice/seed', area().value === '<soft>上書きする読み</soft>' && voiceInput().value === DRAFT_VOICE && seedInput().value === DRAFT_SEED, JSON.stringify({text: area().value, voice: voiceInput().value, seed: seedInput().value}));
        ok('loaded draft is a clean draft baseline', dirtyState() === 'clean' && /下書き保存済み/.test(footerText()), footerText());
        ok('load never generates/adopts or writes audio', mock.state.calls.length === 0 && takeCount(0) === 0 && ttsClient.chosen(0) === undefined && JSON.stringify(await audioKeys(id)) === JSON.stringify(keys0), JSON.stringify(await audioKeys(id)));

        // Delete confirm.
        resetConfirm(false);
        deleteBtn()?.click();
        await sleep(150);
        ok('delete asks for confirmation', confirmLog.length === 1 && /下書きを削除/.test(confirmLog[0]), JSON.stringify(confirmLog));
        ok('cancelled delete keeps the draft', scriptHasDraft(await lineOf(id, 0)) && draftState() === 'saved', JSON.stringify(await lineOf(id, 0)));
        resetConfirm(true);
        deleteBtn()?.click();
        await waitFor(async () => !scriptHasDraft(await lineOf(id, 0)), 'draft deleted', 8000);
        await sleep(140);
        const deleted = await lineOf(id, 0);
        ok('accepted delete removes only the draft field', !scriptHasDraft(deleted) && deleted.text === initialLine.text && JSON.stringify(deleted.audioParts) === JSON.stringify(initialLine.audioParts), JSON.stringify(deleted));
        ok('deleted draft message visible', /下書きを削除しました/.test(draftMessage()), draftMessage());
        ok('deleting draft makes the unsaved reading dirty again', dirtyState() === 'dirty', String(dirtyState()));
        ok('deleting draft leaves audio and TTS untouched', mock.state.calls.length === 0 && takeCount(0) === 0 && ttsClient.chosen(0) === undefined && JSON.stringify(await audioKeys(id)) === JSON.stringify(keys0), JSON.stringify(await audioKeys(id)));
        ok('load/delete disabled again after delete', loadBtn()?.disabled === true && deleteBtn()?.disabled === true, JSON.stringify({load: loadBtn()?.disabled, del: deleteBtn()?.disabled}));
        resetConfirm(true);
        const btn = footerClose();
        btn?.click();
        await waitFor(() => !editor(), 'dirty editor closed after discard', 4000);
        ok('dirty close confirm still explains the no-standalone flow', confirmLog.some(m => /未保存の読み上げ文/.test(m) && /単独では保存されません/.test(m)), JSON.stringify(confirmLog));
      } finally { mock.restore(); }
    });

    await scenario('multi-line-only-target-draft', async () => {
      const id = await importFresh(fixtureBytes);
      const mock = installMockTts();
      try {
        await openTake(0);
        await saveDraftViaUi({text: '一行目の下書き', voice: 'v0', seed: '1'});
        await openTake(1);
        await saveDraftViaUi({text: '二行目の下書き', voice: 'v1', seed: '2'});
        const s = await dbScript(id);
        ok('two lines keep independent drafts', s.lines[0].takeDraft?.text === '一行目の下書き' && s.lines[1].takeDraft?.text === '二行目の下書き' && !s.lines[2].takeDraft, JSON.stringify(s.lines.slice(0, 3).map(l => l.takeDraft)));
        ok('each draft line has a distinct stable lineId', s.lines[0].lineId && s.lines[1].lineId && s.lines[0].lineId !== s.lines[1].lineId, JSON.stringify([s.lines[0].lineId, s.lines[1].lineId]));
        await openTake(0);
        resetConfirm(true);
        deleteBtn()?.click();
        await waitFor(async () => !(await lineOf(id, 0)).takeDraft, 'line 0 draft deleted', 8000);
        await sleep(120);
        const after = await dbScript(id);
        ok('deleting line 0 draft leaves line 1 draft intact', !after.lines[0].takeDraft && after.lines[1].takeDraft?.text === '二行目の下書き', JSON.stringify(after.lines.slice(0, 2).map(l => l.takeDraft)));
        ok('multi-line draft work never generates audio', mock.state.calls.length === 0 && takeCount(0) === 0 && takeCount(1) === 0 && ttsClient.chosen(0) === undefined && ttsClient.chosen(1) === undefined, JSON.stringify(mock.state.calls));
      } finally { mock.restore(); }
    });

    await scenario('duplicate-insert-move-preserve-by-lineId', async () => {
      const id = await importFresh(fixtureBytes);
      const mock = installMockTts();
      try {
        await openTake(0);
        await saveDraftViaUi({text: '移動しても残る下書き', voice: 'vmove', seed: '8'});
        await closeEditor();
        const lineId = (await lineOf(id, 0)).lineId;
        ok('saved line received a stable lineId', !!lineId, String(lineId));

        await useViewerStore.getState().duplicateScriptLine(0, {appearance: false, reading: false, voice: false, direction: false, se: false});
        await sleep(220);
        const afterDup = await dbScript(id);
        ok('duplicate does not copy the draft', afterDup.lines.length === 15 && afterDup.lines[0].takeDraft?.text === '移動しても残る下書き' && !('takeDraft' in afterDup.lines[1]), JSON.stringify({count: afterDup.lines.length, dup: afterDup.lines[1]?.takeDraft, source: afterDup.lines[0]?.takeDraft}));
        ok('duplicate line gets its own lineId', afterDup.lines[1].lineId && afterDup.lines[1].lineId !== lineId, JSON.stringify([lineId, afterDup.lines[1].lineId]));

        // Insert before the source line: the draft stays on the same lineId at the shifted index.
        await useViewerStore.getState().changeScriptStructure(0, {kind: 'insert', before: true, speaker: 'narrator', text: '挿入された行'});
        await sleep(260);
        const afterInsert = await dbScript(id);
        const idxInserted = afterInsert.lines.findIndex(l => l.lineId === lineId);
        ok('insert keeps draft attached to the same native line', idxInserted === 1 && afterInsert.lines[idxInserted].takeDraft?.text === '移動しても残る下書き', JSON.stringify({idxInserted, draft: afterInsert.lines[idxInserted]?.takeDraft}));

        // Move the draft line to another position.
        await useViewerStore.getState().changeScriptStructure(idxInserted, {kind: 'move', to: 0});
        await sleep(260);
        const afterMove = await dbScript(id);
        const idxMoved = afterMove.lines.findIndex(l => l.lineId === lineId);
        ok('move keeps draft attached to the same native line', idxMoved === 0 && afterMove.lines[0].lineId === lineId && afterMove.lines[0].takeDraft?.text === '移動しても残る下書き', JSON.stringify({idxMoved, lineId: afterMove.lines[0]?.lineId, draft: afterMove.lines[0]?.takeDraft}));

        await openTake(idxMoved);
        ok('moved draft is loadable in the editor', draftState() === 'saved' && loadBtn()?.disabled === false, JSON.stringify({state: draftState(), disabled: loadBtn()?.disabled}));
        resetConfirm(true);
        loadBtn()?.click();
        await sleep(150);
        ok('loaded moved draft restores text/voice/seed', area().value === '移動しても残る下書き' && voiceInput().value === 'vmove' && seedInput().value === '8' && dirtyState() === 'clean', JSON.stringify({text: area().value, voice: voiceInput().value, seed: seedInput().value, dirty: dirtyState()}));
        ok('structure/duplicate flow never generates/adopts audio', mock.state.calls.length === 0 && takeCount(0) === 0 && ttsClient.chosen(0) === undefined && JSON.stringify(await audioKeys(id)) === '[]', JSON.stringify(mock.state.calls));
      } finally { mock.restore(); }
    });

    await scenario('stale-concurrent-and-hint', async () => {
      const id = await importFresh(fixtureBytes);
      const mock = installMockTts();
      try {
        await openTake(0);
        await saveDraftViaUi({text: '競合テストの下書き', voice: 'vc', seed: '5'});
        const savedStamp = (await lineOf(id, 0)).takeDraft.savedAt;

        // Targeted store check: wrong expected revision is rejected before any write.
        let staleRejected = '';
        try {
          await useViewerStore.getState().updateTakeDraft(0, {text: '別タブの更新', voice: 'vx', seed: ''}, {expectedSavedAt: savedStamp + 123});
        } catch (e) { staleRejected = e?.message ?? String(e); }
        ok('store rejects a stale expected draft revision', /ほかの編集で更新/.test(staleRejected), staleRejected);
        ok('stale store call did not overwrite the draft', (await lineOf(id, 0)).takeDraft.text === '競合テストの下書き', JSON.stringify((await lineOf(id, 0)).takeDraft));

        // UI stale check: another tab updates the card in DB after the editor rendered.
        const freshRec = await db.cartridges.get(id);
        const altered = structuredClone(freshRec);
        altered.card.data.extensions.byobu.lines[0].takeDraft.savedAt = savedStamp + 500;
        altered.card.data.extensions.byobu.lines[0].text = altered.card.data.extensions.byobu.lines[0].text + '（別タブ）';
        await db.cartridges.put(altered);
        setInput(area(), 'UIから古い状態で保存');
        await sleep(80);
        resetConfirm(true);
        saveBtn()?.click();
        await waitFor(() => /更新されています|読み込み直/.test(alertText()), 'stale editor error', 8000);
        ok('UI shows stale concurrent save error', /更新されています|読み込み直/.test(alertText()), alertText());
        const afterStale = await lineOf(id, 0);
        ok('stale UI save did not overwrite the other tab change', afterStale.takeDraft.text === '競合テストの下書き' && afterStale.takeDraft.savedAt === savedStamp + 500 && afterStale.text.endsWith('（別タブ）'), JSON.stringify({draft: afterStale.takeDraft, text: afterStale.text}));
        ok('stale UI save never generates/adopts audio', mock.state.calls.length === 0 && takeCount(0) === 0 && ttsClient.chosen(0) === undefined, JSON.stringify(mock.state.calls));
      } finally { mock.restore(); }
    });

    await scenario('hint-after-text-and-speaker-change', async () => {
      const id = await importFresh(fixtureBytes);
      const mock = installMockTts();
      try {
        await openTake(0);
        await saveDraftViaUi({text: 'ヒント用の下書き', voice: 'vh', seed: '3'});
        ok('no stale hint when source text/speaker match', staleHint() === '', staleHint());
        // Change the script line text + speaker in DB and refresh store state (like another tab's edit).
        const rec = await db.cartridges.get(id);
        const changed = structuredClone(rec);
        changed.card.data.extensions.byobu.lines[0].text = changed.card.data.extensions.byobu.lines[0].text + '（本文変更）';
        await db.cartridges.put(changed);
        useViewerStore.setState({activeCartridge: changed, cartridges: [changed]});
        await sleep(150);
        const textHint = staleHint();
        ok('hint appears after script text changes', /本文/.test(textHint) && /変わ/.test(textHint), textHint);
        const changed2 = structuredClone(changed);
        changed2.card.data.extensions.byobu.lines[0].speaker = 'rubi';
        await db.cartridges.put(changed2);
        useViewerStore.setState({activeCartridge: changed2, cartridges: [changed2]});
        await sleep(150);
        const speakerHint = staleHint();
        ok('hint still appears after speaker change', /話者/.test(speakerHint) && /変わ/.test(speakerHint), speakerHint);
        ok('hint text says to verify before loading', /確認/.test(speakerHint), speakerHint);
        ok('hint does not alter or delete the stored draft', (await lineOf(id, 0)).takeDraft?.text === 'ヒント用の下書き', JSON.stringify((await lineOf(id, 0)).takeDraft));
        resetConfirm(true);
        loadBtn()?.click();
        await sleep(140);
        ok('loading a stale draft still asks confirmation because text/speaker changed or editor differs', confirmLog.some(m => /上書き|置き換|下書き/.test(m)), JSON.stringify(confirmLog));
        ok('hint flow never generates audio', mock.state.calls.length === 0 && takeCount(0) === 0 && ttsClient.chosen(0) === undefined, JSON.stringify(mock.state.calls));
      } finally { mock.restore(); }
    });

    await scenario('isolation-backup-project-deleted-rows', async () => {
      const id = await importFresh(fixtureBytes);
      const mock = installMockTts();
      try {
        await openTake(0);
        await saveDraftViaUi({text: '隔離テストの下書き', voice: 'viso', seed: '9'});
        await closeEditor();
        // Delete the drafted line so it is archived in lineTrash with its full line clone.
        const scriptNow = await dbScript(id);
        const sounds = {};
        for (const t of scriptNow.sounds ?? []) if (t.start === 1) sounds[t.id] = 'drop';
        await useViewerStore.getState().changeScriptStructure(0, {kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds});
        await sleep(300);
        const trashRows = await db.lineTrash.where('owner').equals(id).toArray();
        ok('deleted drafted line is archived locally with its draft clone', trashRows.length >= 1 && scriptHasDraft(trashRows[0].line), JSON.stringify(trashRows.map(r => ({id: r.id, draft: r.line?.takeDraft}))));
        // Save another draft on the remaining first line (old line 1, which shifts to index 0).
        await openTake(0);
        await saveDraftViaUi({text: '残った行の下書き', voice: 'vkeep', seed: '10'});
        await closeEditor();

        const lazy = await appImport('/src/components/lazyFeatures.ts');
        const backup = await lazy.loadBackupModule.load();
        const project = await lazy.loadProjectModule.load();
        // Locate Vite's loaded fflate module to inspect archives with the same code the app uses.
        // From the source as it is served: the list of loaded resources ends at 250.
        const served = await (await fetch('/src/core/backup.ts')).text();
        const fflateUrls = [...served.matchAll(/from\s*["']([^"']*fflate[^"']*)["']/g)].map(m => new URL(m[1], location.href).href);
        ok('fflate module is discoverable for archive inspection', fflateUrls.length > 0, JSON.stringify(fflateUrls.slice(0, 3)));
        const fflateSpec = (() => { const u = new URL(fflateUrls[0]); return u.pathname + u.search; })();
        const fflate = await new Function('spec', 'return import(spec)')(fflateSpec);

        // Full backup including line trash must not contain drafts anywhere.
        const exported = await backup.exportBackup('full', {mode: 'single', includeLineTrash: true, includeMeta: false, includeTrash: false});
        ok('full backup export produces one part', exported.parts?.length === 1, JSON.stringify(exported.parts?.map(p => p.fileName)));
        const zipBytes = new Uint8Array(await exported.parts[0].blob.arrayBuffer());
        const files = fflate.unzipSync(zipBytes);
        const manifestText = fflate.strFromU8(files['manifest.json']);
        ok('backup manifest contains no takeDraft at all (normal and deleted lines)', !manifestText.includes('takeDraft'), manifestText.slice(0, 200));
        const manifest = JSON.parse(manifestText);
        ok('backup manifest still carries the work and lineTrash entries', manifest.cartridges?.length === 1 && (manifest.lineTrash?.length ?? 0) >= 1, JSON.stringify({works: manifest.cartridges?.length, lineTrash: manifest.lineTrash?.length}));
        ok('backup export did not mutate local drafts', scriptHasDraft(await lineOf(id, 0)) && scriptHasDraft((await db.lineTrash.where('owner').equals(id).toArray())[0].line), JSON.stringify({local: (await lineOf(id, 0)).takeDraft}));

        // Light backup manifest must not contain drafts either.
        const light = await backup.exportBackup('light', {mode: 'single'});
        const lightText = await light.parts[0].blob.text();
        ok('light backup JSON contains no takeDraft', !lightText.includes('takeDraft'), lightText.slice(0, 200));

        // .byobu production project must not contain drafts.
        const projectBlob = await project.saveProject(id, false, {aliases: false, memos: false});
        const projectFiles = fflate.unzipSync(new Uint8Array(await projectBlob.arrayBuffer()));
        const projectJson = fflate.strFromU8(projectFiles['project.json']);
        ok('.byobu project.json contains no takeDraft', !projectJson.includes('takeDraft'), projectJson.slice(0, 200));
        ok('.byobu save left local draft intact', scriptHasDraft(await lineOf(id, 0)), JSON.stringify((await lineOf(id, 0)).takeDraft));

        // Audience .charx export through the real packAudio flow (confirm dialog clicked).
        const pack = await lazy.loadPackAudioModule.load();
        let capturedHref = '';
        let capturedName = '';
        const origClick = HTMLAnchorElement.prototype.click;
        HTMLAnchorElement.prototype.click = function () {
          if (typeof this.href === 'string' && this.href.startsWith('blob:') && /\.charx$/.test(this.download || '')) {
            capturedHref = this.href; capturedName = this.download;
            return;
          }
          return origClick.call(this);
        };
        try {
          const work = await db.cartridges.get(id);
          const packPromise = pack.packAudio(work, () => {});
          const dialog = await waitFor(() => document.querySelector('dialog[aria-label="鑑賞版の収録確認"]'), 'packAudio confirm dialog', 15000);
          const exportButton = [...dialog.querySelectorAll('button')].find(b => /鑑賞版を書き出す/.test(b.textContent ?? ''));
          ok('packAudio confirm dialog has export action', !!exportButton, dialog.textContent?.slice(0, 120));
          exportButton?.click();
          const downloadName = await packPromise;
          await sleep(120);
          ok('packAudio completed and produced a .charx download', /\.charx$/.test(downloadName) && !!capturedHref, JSON.stringify({downloadName, capturedName}));
          if (capturedHref) {
            const charxBytes = new Uint8Array(await (await fetch(capturedHref)).arrayBuffer());
            const charxFiles = fflate.unzipSync(charxBytes);
            const charxCardText = fflate.strFromU8(charxFiles['card.json']);
            ok('.charx card.json contains no takeDraft', !charxCardText.includes('takeDraft'), charxCardText.slice(0, 200));
            const charxCard = JSON.parse(charxCardText);
            ok('.charx keeps the script lines without drafts', charxCard.data.extensions.byobu.lines.length > 0 && charxCard.data.extensions.byobu.lines.every(l => !('takeDraft' in l)), JSON.stringify(charxCard.data.extensions.byobu.lines.slice(0, 1)));
          }
          ok('.charx export left local draft intact', scriptHasDraft(await lineOf(id, 0)), JSON.stringify((await lineOf(id, 0)).takeDraft));
        } finally {
          HTMLAnchorElement.prototype.click = origClick;
          if (capturedHref) { try { URL.revokeObjectURL(capturedHref); } catch {} }
        }
        ok('isolation flows never generate/adopt audio', mock.state.calls.length === 0 && takeCount(0) === 0 && ttsClient.chosen(0) === undefined, JSON.stringify(mock.state.calls));
      } finally { mock.restore(); }
    });

    // Prepare a known draft for the real page-reload check performed by the runner.
    await scenario('prepare-reload-draft', async () => {
      const id = await importFresh(fixtureBytes);
      const mock = installMockTts();
      try {
        await openTake(0);
        await saveDraftViaUi({text: '<emphasis>再読込でも残る下書き</emphasis>[soft]', voice: 'vreload', seed: '55'});
        const line = await lineOf(id, 0);
        ok('reload preparation saved draft', line.takeDraft?.text === '<emphasis>再読込でも残る下書き</emphasis>[soft]' && line.takeDraft?.voice === 'vreload' && line.takeDraft?.seed === '55', JSON.stringify(line.takeDraft));
        notes.push(`reload fixture id=${id} lineId=${line.lineId}`);
      } finally { mock.restore(); }
    });
  } catch (e) {
    failed.push('desktop fatal: ' + (e?.stack ?? e?.message ?? e));
  }
  return {failed, notes, probe};
}

export async function verifyReload(fixtureUrl) {
  if (location.origin !== ORIGIN) throw Error('Use isolated takeDraft292 origin ' + ORIGIN);
  await loadAppModules();
  const failed = [];
  const notes = [];
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); };
  installMockLabel();
  installConfirm();
  const mock = installMockTts();
  try {
    await useViewerStore.getState().bootstrap();
    const works = await db.cartridges.toArray();
    if (!works.length) throw Error('no cartridge persisted after reload');
    const id = works[0].id;
    const script = works[0].card.data.extensions.byobu;
    const line = script.lines[0];
    ok('draft survived real page reload in IndexedDB', scriptHasDraft(line), JSON.stringify(line));
    ok('reloaded draft preserves tags/voice/seed', line.takeDraft?.text === '<emphasis>再読込でも残る下書き</emphasis>[soft]' && line.takeDraft?.voice === 'vreload' && line.takeDraft?.seed === '55', JSON.stringify(line.takeDraft));
    ok('reloaded card text itself was never replaced by the draft', line.text !== line.takeDraft.text && typeof line.text === 'string', JSON.stringify({text: line.text, draft: line.takeDraft?.text}));
    const keys0 = await audioKeys(id);
    await useViewerStore.getState().selectCartridge(id);
    await sleep(260);
    await waitFor(() => document.querySelector('[data-line="0"]'), 'chat rows after reload', 15000);
    await openTake(0);
    ok('draft consent persisted after reload', consentBox()?.checked === true && localStorage.getItem(CONSENT_PREFIX + id) === '1', JSON.stringify({checked: consentBox()?.checked, key: localStorage.getItem(CONSENT_PREFIX + id)}));
    ok('draft state/load/delete available after reload', draftState() === 'saved' && loadBtn()?.disabled === false && deleteBtn()?.disabled === false, JSON.stringify({state: draftState(), load: loadBtn()?.disabled, del: deleteBtn()?.disabled}));
    resetConfirm(true);
    loadBtn()?.click();
    await sleep(180);
    ok('load after reload restores tagged reading text/voice/seed', area().value === '<emphasis>再読込でも残る下書き</emphasis>[soft]' && voiceInput().value === 'vreload' && seedInput().value === '55', JSON.stringify({text: area().value, voice: voiceInput().value, seed: seedInput().value}));
    ok('load after reload is clean and does not generate audio', dirtyState() === 'clean' && mock.state.calls.length === 0 && takeCount(0) === 0 && ttsClient.chosen(0) === undefined && JSON.stringify(await audioKeys(id)) === JSON.stringify(keys0), JSON.stringify({calls: mock.state.calls, keys: await audioKeys(id)}));
    ok('reloaded draft still has no audio rows', JSON.stringify(keys0) === '[]', JSON.stringify(keys0));
    const draftBlock = editor()?.querySelector('[data-take-draft]');
    draftBlock?.scrollIntoView({block: 'center'});
    await sleep(120);
    const saveRect = saveBtn()?.getBoundingClientRect();
    const loadRect = loadBtn()?.getBoundingClientRect();
    const deleteRect = deleteBtn()?.getBoundingClientRect();
    const visible = r => !!r && r.width > 0 && r.height > 0 && r.left >= 0 && r.right <= innerWidth + 1 && r.top >= 0 && r.bottom <= innerHeight + 1;
    ok('desktop draft controls are visible in the viewport after scrolling', visible(saveRect) && visible(loadRect) && visible(deleteRect), JSON.stringify({save: saveRect, load: loadRect, del: deleteRect, vw: innerWidth, vh: innerHeight}));
    const saveHit = saveRect ? document.elementFromPoint(saveRect.left + saveRect.width / 2, saveRect.top + saveRect.height / 2) : null;
    ok('desktop draft save control is not covered', !!saveHit && (saveHit === saveBtn() || saveBtn()?.contains(saveHit)), saveHit?.outerHTML?.slice(0, 100) ?? 'none');
  } catch (e) {
    failed.push('reload fatal: ' + (e?.stack ?? e?.message ?? e));
  } finally { mock.restore(); }
  return {failed, notes};
}

export async function exerciseMobile(fixtureUrl) {
  if (location.origin !== ORIGIN) throw Error('Use isolated takeDraft292 origin ' + ORIGIN);
  await loadAppModules();
  const failed = [];
  const notes = [];
  const probe = {};
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); };
  installMockLabel();
  installConfirm();
  const mock = installMockTts();
  try {
    const res = await fetch(fixtureUrl);
    if (!res.ok) throw Error('fixture fetch failed: ' + res.status);
    const fixtureBytes = new Uint8Array(await res.arrayBuffer());
    const id = await importFresh(fixtureBytes);
    const initialLine = await lineOf(id, 0);
    const keys0 = await audioKeys(id);
    await openTake(0);
    ok('mobile draft buttons exist with explicit labels', !!saveBtn() && !!loadBtn() && !!deleteBtn() && /下書き保存/.test(saveBtn().textContent ?? '') && /下書きを読み込む/.test(loadBtn().textContent ?? '') && /下書きを削除/.test(deleteBtn().textContent ?? ''), JSON.stringify({save: saveBtn()?.textContent, load: loadBtn()?.textContent, del: deleteBtn()?.textContent}));
    ok('mobile draft controls start in none state', draftState() === 'none' && loadBtn()?.disabled === true && deleteBtn()?.disabled === true, JSON.stringify({state: draftState(), load: loadBtn()?.disabled, del: deleteBtn()?.disabled}));
    ok('mobile draft consent starts OFF', consentBox()?.checked === false, String(consentBox()?.checked));
    // Layout probe: scroll each draft control into view and verify size/hit target.
    for (const [name, getter] of [['save', saveBtn], ['load', loadBtn], ['delete', deleteBtn]]) {
      const el = getter();
      el?.scrollIntoView({block: 'center'});
      await sleep(60);
      const r = el?.getBoundingClientRect();
      probe['draft_' + name] = r ? {x: r.x, y: r.y, w: r.width, h: r.height, vw: innerWidth, vh: innerHeight} : null;
      ok(`mobile draft ${name} control has a visible touch target`, !!r && r.width >= 32 && r.height >= 28 && r.left >= 0 && r.right <= innerWidth + 1, JSON.stringify(probe['draft_' + name]));
      const hit = r ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null;
      ok(`mobile draft ${name} control is not covered`, !!hit && (hit === el || el?.contains(hit)), hit?.outerHTML?.slice(0, 100) ?? 'none');
    }
    setInput(area(), '<whisper>モバイル下書き</whisper>[fast]');
    setInput(voiceInput(), 'vmobile');
    setInput(seedInput(), '77');
    await sleep(90);
    resetConfirm(true);
    saveBtn()?.click();
    await waitFor(() => draftState() === 'saved', 'mobile draft saved', 8000);
    await sleep(150);
    const line = await lineOf(id, 0);
    ok('mobile save stores tagged reading text/voice/seed only', line.takeDraft?.text === '<whisper>モバイル下書き</whisper>[fast]' && line.takeDraft?.voice === 'vmobile' && line.takeDraft?.seed === '77' && line.text === initialLine.text, JSON.stringify(line.takeDraft));
    ok('mobile save did not generate/adopt audio or change audio setting', mock.state.calls.length === 0 && takeCount(0) === 0 && ttsClient.chosen(0) === undefined && ttsClient.saveEnabled === false && JSON.stringify(await audioKeys(id)) === JSON.stringify(keys0), JSON.stringify(await audioKeys(id)));
    ok('mobile draft consent is independent and persisted', localStorage.getItem(CONSENT_PREFIX + id) === '1' && consentBox()?.checked === true, JSON.stringify({consent: localStorage.getItem(CONSENT_PREFIX + id), audio: ttsClient.saveEnabled}));
    setInput(area(), 'モバイルで読み込み前の編集');
    await sleep(80);
    resetConfirm(true);
    loadBtn()?.click();
    await sleep(160);
    ok('mobile load restores draft and asks before overwrite', area().value === '<whisper>モバイル下書き</whisper>[fast]' && voiceInput().value === 'vmobile' && seedInput().value === '77' && confirmLog.some(m => /上書き|置き換/.test(m)), JSON.stringify({text: area().value, confirm: confirmLog}));
    resetConfirm(true);
    deleteBtn()?.click();
    await waitFor(async () => !(await lineOf(id, 0)).takeDraft, 'mobile draft deleted', 8000);
    await sleep(140);
    ok('mobile delete asks and removes only the draft', confirmLog.some(m => /下書きを削除/.test(m)) && !(await lineOf(id, 0)).takeDraft && (await lineOf(id, 0)).text === initialLine.text, JSON.stringify(confirmLog));
    ok('mobile draft ops never generated audio', mock.state.calls.length === 0 && takeCount(0) === 0 && ttsClient.chosen(0) === undefined && JSON.stringify(await audioKeys(id)) === JSON.stringify(keys0), JSON.stringify(mock.state.calls));
    // Leave a saved draft visible for the mobile screenshot.
    await saveDraftViaUi({text: '<whisper>モバイル下書き</whisper>[fast]', voice: 'vmobile', seed: '77'});
    notes.push('mobile showcase saved draft open on line 1');
  } catch (e) {
    failed.push('mobile fatal: ' + (e?.stack ?? e?.message ?? e));
  } finally { mock.restore(); }
  return {failed, notes, probe};
}
