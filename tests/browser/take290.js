// Isolated browser checks for TakeEditor exit/dirty behavior (take290) on localhost:4185.
// ALL TTS generation is mocked locally in-page; no real TTS endpoint or external service is contacted.
// Resolve modules from the app's already-loaded module URLs so the test shares
// the exact module instances (store, ttsClient, db) that the mounted app uses,
// even when Vite appends HMR timestamps to imports.
let db, ttsClient, useViewerStore, useScriptNav, requestTakeEditor, setSoundLine, useDirectionNav, useEditorControls;
async function appImport(pathname) {
  const urls = performance.getEntriesByType('resource').map(e => e.name).filter(name => {
    try { const u = new URL(name); return u.origin === location.origin && u.pathname === pathname; } catch { return false; }
  });
  urls.sort((a, b) => Number(b.includes('?t=')) - Number(a.includes('?t=')));
  const pick = urls[0];
  const spec = pick ? new URL(pick).pathname + new URL(pick).search : pathname;
  // Hide the dynamic import from Vite's dev transform so it does not append
  // `?import` (which would create a second module instance).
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
const textBuf = value => new TextEncoder().encode(value).buffer;
const ORIGIN = 'http://localhost:4185';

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
  let el = document.getElementById('take290-mock-label');
  if (el) return;
  el = document.createElement('div');
  el.id = 'take290-mock-label';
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
const guide = () => editor()?.querySelector('[data-take-guide]')?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const editorText = () => editor()?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const dirtyState = () => editor()?.querySelector('[data-take-state]')?.getAttribute('data-take-state') ?? null;
const alertText = () => editor()?.querySelector('[role="alert"]')?.textContent ?? '';
const takeCount = line => ttsClient.takes.filter(t => t.line === line).length;

async function resetApp() {
  try { if (editor()) { resetConfirm(true); footerClose()?.click() ?? editor()?.querySelector('button[aria-label="音声編集を閉じる"]')?.click(); await sleep(80); } } catch {}
  await ttsClient.openAudio('');
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map(t => t.clear())));
  try { localStorage.clear(); } catch { /* ignore */ }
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
async function lineMeta(id, index) {
  const script = await dbScript(id);
  const line = script.lines[index];
  return {text: line.text, voice: script.cast[line.speaker]?.voice ?? ''};
}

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
  try {
    await waitFor(() => document.querySelector('[data-line="0"]'), 'chat story rows', 15000);
  } catch (e) {
    const st = useViewerStore.getState();
    const urls = performance.getEntriesByType('resource').map(r => r.name).filter(n => /useViewerStore|ttsClient|database/.test(n));
    throw Error(`chat story rows missing: ready=${st.ready} active=${st.activeCartridge?.id ?? null} error=${st.error ?? null} body=${document.body.innerText.slice(0, 100).replace(/\s+/g, ' ')} urls=${JSON.stringify(urls)}`);
  }
  return id;
}

async function seedTake(owner, line, voice, text, seed) {
  const take = {id: 'tk290-' + line + '-' + Date.now(), line, voice, text, seed, seconds: 0.5, createdAt: 100};
  await db.audio.bulkPut([
    {owner, key: 'take:' + JSON.stringify(take), data: makeWav(90, 8000, 550)},
    {owner, key: 'choice:' + line, data: textBuf(take.id)},
  ]);
  await ttsClient.openAudio(owner);
  await sleep(160);
  return take;
}

function installMockTts() {
  const orig = ttsClient.fetchSpeech;
  const state = {mode: 'ok', calls: [], pending: []};
  ttsClient.fetchSpeech = (voice, speech, seed, signal) => {
    state.calls.push({voice, speech: String(speech), seed});
    if (state.mode === 'fail') return Promise.reject(new Error('モック生成失敗 (mocked failure)'));
    if (state.mode === 'hold') return new Promise((res, rej) => {
      const wav = makeWav(100, 8000, 440);
      const item = {
        settled: false,
        resolve: () => { if (item.settled) return; item.settled = true; res(wav); },
        reject: e => { if (item.settled) return; item.settled = true; rej(e); },
      };
      signal?.addEventListener('abort', () => item.reject(new DOMException('Aborted', 'AbortError')), {once: true});
      state.pending.push(item);
    });
    return Promise.resolve(makeWav(100, 8000, 440));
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

async function closeViaFooter() {
  const btn = footerClose();
  if (!btn) throw Error('footer close/done button missing');
  btn.click();
  await sleep(140);
  return !!editor();
}
async function clickGenerate() {
  const btn = genBtn();
  if (!btn) throw Error('generate button missing');
  if (btn.disabled) throw Error('generate button disabled');
  btn.click();
  await sleep(50);
}
async function waitTakes(line, n) {
  await waitFor(() => takeCount(line) >= n, `take count ${n} on line ${line + 1}`, 8000);
  await sleep(140);
}
async function waitNotBusy() {
  await waitFor(() => !genBtn()?.textContent?.includes('中止') && !ttsClient.editingTake, 'generation idle', 8000);
  await sleep(140);
}

export async function exerciseDesktop(fixtureUrl) {
  if (location.origin !== ORIGIN) throw Error('Use isolated take290 origin ' + ORIGIN);
  await loadAppModules();
  const failed = [];
  const notes = [];
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); };
  installMockLabel();
  installConfirm();
  const scenario = async (name, fn) => {
    const before = failed.length;
    try { await fn(); }
    catch (e) { failed.push(name + ' exception: ' + (e?.stack ?? e?.message ?? e)); }
    finally {
      try {
        if (editor()) {
          resetConfirm(true);
          (footerClose() ?? editor()?.querySelector('button[aria-label="音声編集を閉じる"]'))?.click();
          await sleep(120);
        }
      } catch { /* ignore */ }
    }
    notes.push(`${name}: ${failed.length === before ? 'ok' : failed.slice(before).join(' | ')}`);
  };

  try {
    const res = await fetch(fixtureUrl);
    if (!res.ok) throw Error('fixture fetch failed: ' + res.status);
    const fixtureBytes = new Uint8Array(await res.arrayBuffer());

    await scenario('guide/no-auto/dirty-exit', async () => {
      const id = await importFresh(fixtureBytes);
      const keys0 = await audioKeys(id);
      const mock = installMockTts();
      try {
        await openTake(0);
        const g = guide();
        ok('guide explains 生成→試聴→採用→閉じる', /生成→試聴→採用→閉じる/.test(g), g);
        ok('guide says reading text is not saved standalone', /単独では保存されません/.test(g), g);
        ok('device OFF distinction is visible', /端末保存 OFF/.test(editorText()) && /一時的|再読込/.test(g), editorText().slice(0, 500));
        const btn = footerClose();
        ok('visible footer 閉じる/完了 button exists', !!btn && /^(閉じる|完了)$/.test((btn.textContent ?? '').trim()), btn?.textContent ?? 'missing');
        ok('no auto generation on open', mock.state.calls.length === 0 && takeCount(0) === 0, JSON.stringify(mock.state.calls));
        ok('no auto adoption on open', ttsClient.chosen(0) === undefined && !(await audioKeys(id)).some(k => k.startsWith('choice:')), JSON.stringify(await audioKeys(id)));
        ok('no DB writes on open', JSON.stringify(await audioKeys(id)) === JSON.stringify(keys0), JSON.stringify(await audioKeys(id)));
        const orig = area().value;
        setInput(area(), orig + ' テスト');
        await sleep(90);
        ok('editing marks dirty', dirtyState() === 'dirty', String(dirtyState()));
        ok('editing never auto-generates', mock.state.calls.length === 0 && takeCount(0) === 0, JSON.stringify(mock.state.calls));
        resetConfirm(false);
        footerClose()?.click();
        await sleep(140);
        ok('dirty close asks before exit', !!editor() && confirmLog.length === 1, JSON.stringify(confirmLog));
        ok('dirty confirm explains flow and no standalone save', /未保存の読み上げ文/.test(confirmLog[0] ?? '') && /単独では保存されません/.test(confirmLog[0] ?? '') && /生成→試聴→採用→閉じる/.test(confirmLog[0] ?? ''), confirmLog[0] ?? 'missing');
        ok('cancelled close keeps editor open', !!editor());
        ok('cancelled close has no side effects', mock.state.calls.length === 0 && takeCount(0) === 0 && ttsClient.chosen(0) === undefined && JSON.stringify(await audioKeys(id)) === JSON.stringify(keys0), JSON.stringify({calls: mock.state.calls, keys: await audioKeys(id)}));
        resetConfirm(true);
        footerClose()?.click();
        await waitFor(() => !editor(), 'editor closed after accepted discard', 4000);
        await sleep(100);
        ok('accepted dirty close confirms once then closes', confirmLog.length === 1 && !editor(), JSON.stringify(confirmLog));
        ok('close never generates/adopts/persists', mock.state.calls.length === 0 && takeCount(0) === 0 && ttsClient.chosen(0) === undefined && JSON.stringify(await audioKeys(id)) === JSON.stringify(keys0), JSON.stringify({calls: mock.state.calls, keys: await audioKeys(id)}));
      } finally { mock.restore(); }
    });

    await scenario('device-on-distinction', async () => {
      const id = await importFresh(fixtureBytes);
      const mock = installMockTts();
      try {
        await ttsClient.setSaving(true);
        await sleep(180);
        await openTake(0);
        ok('device ON distinction is shown', /端末保存 ON/.test(editorText()) && /端末に保存/.test(guide()), editorText().slice(0, 500));
        resetConfirm(true);
        ok('clean ON close needs no confirm', !(await closeViaFooter()) && confirmLog.length === 0, JSON.stringify(confirmLog));
      } finally { mock.restore(); }
    });

    await scenario('load-existing-take-clean', async () => {
      const id = await importFresh(fixtureBytes);
      const meta = await lineMeta(id, 1);
      const take = await seedTake(id, 1, meta.voice, '既存の読み上げ', 7);
      const keys = await audioKeys(id);
      const mock = installMockTts();
      try {
        await openTake(1);
        ok('opening existing adopted take is clean', dirtyState() === 'clean' && area().value === take.text && seedInput().value === '', JSON.stringify({state: dirtyState(), text: area().value, seed: seedInput().value}));
        resetConfirm(true);
        ok('closing existing take unchanged shows no discard confirm', !(await closeViaFooter()) && confirmLog.length === 0, JSON.stringify(confirmLog));
        await openTake(1);
        editor()?.querySelector('.take-info')?.click();
        await sleep(110);
        ok('loading existing take settings (nonempty seed) is clean', area().value === take.text && seedInput().value === String(take.seed) && dirtyState() === 'clean', JSON.stringify({state: dirtyState(), text: area().value, seed: seedInput().value}));
        resetConfirm(true);
        ok('closing after loading existing take shows no false discard', !(await closeViaFooter()) && confirmLog.length === 0, JSON.stringify(confirmLog));
        await openTake(1);
        editor()?.querySelector('.take-info')?.click();
        await sleep(110);
        setInput(area(), take.text + ' 変更');
        await sleep(90);
        ok('editing after loading existing take is dirty', dirtyState() === 'dirty', String(dirtyState()));
        resetConfirm(false);
        footerClose()?.click();
        await sleep(140);
        ok('real dirty edit after loading take warns on close', !!editor() && confirmLog.some(m => /未保存の読み上げ文/.test(m)), JSON.stringify(confirmLog));
        ok('existing take data and DB untouched', mock.state.calls.length === 0 && JSON.stringify(await audioKeys(id)) === JSON.stringify(keys), JSON.stringify(await audioKeys(id)));
      } finally { mock.restore(); }
    });

    await scenario('generated-success-nonempty-seed', async () => {
      const id = await importFresh(fixtureBytes);
      const keys0 = await audioKeys(id);
      const mock = installMockTts();
      try {
        await openTake(0);
        const edited = '生成テストの読み上げ';
        setInput(area(), edited);
        setInput(voiceInput(), 'mockvoice290');
        setInput(seedInput(), '42');
        await sleep(110);
        ok('edited text/voice/seed marks dirty', dirtyState() === 'dirty', String(dirtyState()));
        await clickGenerate();
        await waitTakes(0, 1);
        const take = ttsClient.takes.find(t => t.line === 0);
        ok('mocked generation called once with snapshot', mock.state.calls.length === 1 && mock.state.calls[0].speech === edited && mock.state.calls[0].voice === 'mockvoice290' && mock.state.calls[0].seed === 42, JSON.stringify(mock.state.calls));
        ok('generated take matches text/voice/nonempty seed', take?.text === edited && take?.voice === 'mockvoice290' && take?.seed === 42, JSON.stringify(take));
        ok('successful matching generation clears dirty', dirtyState() === 'clean', String(dirtyState()));
        ok('footer visible control becomes 完了 after success', /完了/.test(footerClose()?.textContent ?? ''), footerClose()?.textContent ?? 'missing');
        ok('generation never auto-adopts', ttsClient.chosen(0) === undefined && !(await audioKeys(id)).some(k => k.startsWith('choice:')), JSON.stringify(await audioKeys(id)));
        ok('device OFF generation leaves DB untouched', JSON.stringify(await audioKeys(id)) === JSON.stringify(keys0), JSON.stringify(await audioKeys(id)));
        resetConfirm(true);
        footerClose()?.click();
        await waitFor(() => !editor(), 'editor closed after clean generation', 4000);
        await sleep(120);
        ok('closing matching generated snapshot needs no confirm', confirmLog.length === 0, JSON.stringify(confirmLog));
        ok('generated take remains temporary in memory after close', ttsClient.takes.some(t => t.id === take?.id) && JSON.stringify(await audioKeys(id)) === JSON.stringify(keys0), JSON.stringify(await audioKeys(id)));
        await ttsClient.openAudio(id);
        await sleep(180);
        ok('device OFF reload drops temporary generated take', takeCount(0) === 0, JSON.stringify(ttsClient.takes));
      } finally { mock.restore(); }
    });

    await scenario('failed-generation-keeps-dirty', async () => {
      const id = await importFresh(fixtureBytes);
      const keys0 = await audioKeys(id);
      const mock = installMockTts();
      try {
        await openTake(0);
        setInput(area(), '失敗テストの読み上げ');
        await sleep(90);
        mock.state.mode = 'fail';
        resetConfirm(true);
        await clickGenerate();
        await waitFor(() => /モック生成失敗/.test(alertText()), 'mocked failure alert', 6000);
        await waitNotBusy();
        ok('failed mocked generation shows error alert', /モック生成失敗/.test(alertText()), alertText());
        ok('failed generation keeps dirty state', dirtyState() === 'dirty' && takeCount(0) === 0, JSON.stringify({state: dirtyState(), takes: takeCount(0)}));
        resetConfirm(false);
        footerClose()?.click();
        await sleep(140);
        ok('failed generation still warns on close', !!editor() && confirmLog.some(m => /未保存の読み上げ文/.test(m)), JSON.stringify(confirmLog));
        ok('failed generation created no take/DB row', takeCount(0) === 0 && JSON.stringify(await audioKeys(id)) === JSON.stringify(keys0), JSON.stringify(await audioKeys(id)));
      } finally { mock.restore(); }
    });

    await scenario('aborted-generation-keeps-dirty', async () => {
      const id = await importFresh(fixtureBytes);
      const keys0 = await audioKeys(id);
      const mock = installMockTts();
      try {
        await openTake(0);
        setInput(area(), '中止テストの読み上げ');
        await sleep(90);
        mock.state.mode = 'hold';
        resetConfirm(true);
        await clickGenerate();
        await waitFor(() => mock.state.pending.length === 1, 'mock fetch pending', 6000);
        ok('busy generate control becomes 中止', /中止/.test(genBtn()?.textContent ?? ''), genBtn()?.textContent ?? 'missing');
        genBtn()?.click();
        await waitFor(() => mock.state.pending[0].settled, 'mock abort settled', 6000);
        await waitNotBusy();
        ok('aborted generation creates no take', takeCount(0) === 0 && JSON.stringify(await audioKeys(id)) === JSON.stringify(keys0), JSON.stringify(await audioKeys(id)));
        ok('aborted generation keeps dirty state', dirtyState() === 'dirty', String(dirtyState()));
        resetConfirm(false);
        footerClose()?.click();
        await sleep(140);
        ok('aborted generation still warns on close', !!editor() && confirmLog.some(m => /未保存の読み上げ文/.test(m)), JSON.stringify(confirmLog));
      } finally { mock.restore(); }
    });

    await scenario('mid-generation-change-keeps-dirty', async () => {
      const id = await importFresh(fixtureBytes);
      const mock = installMockTts();
      try {
        await openTake(0);
        setInput(area(), '生成前スナップショット');
        setInput(seedInput(), '7');
        await sleep(90);
        mock.state.mode = 'hold';
        resetConfirm(true);
        await clickGenerate();
        await waitFor(() => mock.state.pending.length === 1, 'mock fetch pending', 6000);
        setInput(area(), '生成中に変更した読み');
        setInput(seedInput(), '8');
        await sleep(110);
        ok('mid-generation change is dirty while waiting', dirtyState() === 'dirty', String(dirtyState()));
        mock.state.pending[0].resolve();
        await waitTakes(0, 1);
        await waitNotBusy();
        const take = ttsClient.takes.find(t => t.line === 0);
        ok('generated take uses pre-edit snapshot', take?.text === '生成前スナップショット' && take?.seed === 7, JSON.stringify(take));
        ok('mid-generation change keeps dirty after success', dirtyState() === 'dirty', String(dirtyState()));
        resetConfirm(false);
        footerClose()?.click();
        await sleep(140);
        ok('mid-generation change warns on close', !!editor() && confirmLog.some(m => /未保存の読み上げ文/.test(m)), JSON.stringify(confirmLog));
      } finally { mock.restore(); }
    });

    await scenario('deleted-generated-take-restores-dirty', async () => {
      const id = await importFresh(fixtureBytes);
      const mock = installMockTts();
      try {
        await openTake(0);
        setInput(area(), '削除テストの読み上げ');
        await sleep(90);
        resetConfirm(true);
        await clickGenerate();
        await waitTakes(0, 1);
        ok('generated snapshot is clean before delete', dirtyState() === 'clean', String(dirtyState()));
        resetConfirm(true);
        const del = editor()?.querySelector('button[title="テイク削除"]');
        ok('generated take delete control is available', !!del && !del.disabled, String(del?.disabled));
        del?.click();
        await waitFor(() => takeCount(0) === 0, 'generated take deleted', 6000);
        await sleep(160);
        ok('delete confirmation was used', confirmLog.some(m => /このテイクを削除/.test(m)), JSON.stringify(confirmLog));
        ok('deleting generated take restores dirty warning', dirtyState() === 'dirty', String(dirtyState()));
        resetConfirm(false);
        footerClose()?.click();
        await sleep(140);
        ok('closing after deleted generated take warns', !!editor() && confirmLog.some(m => /未保存の読み上げ文/.test(m)), JSON.stringify(confirmLog));
      } finally { mock.restore(); }
    });

    // Leave a visibly labeled mocked-generation showcase open for the desktop screenshot.
    const mockShot = installMockTts();
    try {
      const id = await importFresh(fixtureBytes);
      await openTake(0);
      setInput(area(), 'モック生成で確認する読み上げ文');
      setInput(seedInput(), '290');
      await sleep(90);
      await clickGenerate();
      await waitTakes(0, 1);
      notes.push('showcase left open on line 1 with mocked generation (take290 screenshot)');
    } catch (e) {
      notes.push('showcase failed: ' + (e?.message ?? e));
    } finally { mockShot.restore(); }
  } catch (e) {
    failed.push('desktop fatal: ' + (e?.stack ?? e?.message ?? e));
  }
  return {failed, notes};
}

export async function exerciseMobile(fixtureUrl) {
  if (location.origin !== ORIGIN) throw Error('Use isolated take290 origin ' + ORIGIN);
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
    const keys0 = await audioKeys(id);
    await openTake(0);
    const g = guide();
    ok('mobile guide explains flow', /生成→試聴→採用→閉じる/.test(g), g);
    ok('mobile guide says no standalone persistence', /単独では保存されません/.test(g), g);
    ok('mobile device OFF distinction visible', /端末保存 OFF/.test(editorText()) && /再読込/.test(g), editorText().slice(0, 500));
    const btn = footerClose();
    const r = btn?.getBoundingClientRect();
    probe.footer = r ? {x: r.x, y: r.y, w: r.width, h: r.height, text: btn.textContent ?? '', vw: innerWidth, vh: innerHeight} : null;
    ok('mobile visible footer close/done button exists', !!btn && /^(閉じる|完了)$/.test((btn.textContent ?? '').trim()), btn?.textContent ?? 'missing');
    ok('mobile footer button is inside the viewport', !!r && r.width > 0 && r.height > 0 && r.left >= 0 && r.right <= innerWidth + 1 && r.top >= 0 && r.bottom <= innerHeight + 1, JSON.stringify(probe.footer));
    const cx = r ? r.left + r.width / 2 : 0, cy = r ? r.top + r.height / 2 : 0;
    const hit = r ? document.elementFromPoint(cx, cy) : null;
    ok('mobile footer button is not covered by other UI', !!hit && (hit === btn || btn?.contains(hit)), hit?.outerHTML?.slice(0, 120) ?? 'none');
    setInput(area(), 'モバイル編集テスト');
    await sleep(90);
    ok('mobile edit marks dirty', dirtyState() === 'dirty', String(dirtyState()));
    resetConfirm(false);
    btn?.click();
    await sleep(150);
    ok('mobile dirty close warns and stays', !!editor() && confirmLog.some(m => /未保存の読み上げ文/.test(m)), JSON.stringify(confirmLog));
    resetConfirm(true);
    footerClose()?.click();
    await waitFor(() => !editor(), 'mobile editor closed after discard', 4000);
    await openTake(0);
    setInput(area(), 'モバイル生成テスト');
    setInput(seedInput(), '77');
    await sleep(90);
    await clickGenerate();
    await waitTakes(0, 1);
    ok('mobile matching generation clears dirty', dirtyState() === 'clean', String(dirtyState()));
    ok('mobile done label visible after success', /完了/.test(footerClose()?.textContent ?? ''), footerClose()?.textContent ?? 'missing');
    ok('mobile no auto-adopt/persist', ttsClient.chosen(0) === undefined && JSON.stringify(await audioKeys(id)) === JSON.stringify(keys0), JSON.stringify({chosen: ttsClient.getChoiceId(0), keys: await audioKeys(id)}));
    resetConfirm(true);
    footerClose()?.click();
    await waitFor(() => !editor(), 'mobile editor closed after clean generation', 4000);
    await sleep(100);
    ok('mobile close after success needs no confirm', confirmLog.length === 0, JSON.stringify(confirmLog));
    // Leave a clean generated showcase open for the mobile screenshot.
    await openTake(0);
    notes.push('mobile showcase open on line 1 with mocked generation');
  } catch (e) {
    failed.push('mobile fatal: ' + (e?.stack ?? e?.message ?? e));
  } finally { mock.restore(); }
  return {failed, notes, probe};
}
