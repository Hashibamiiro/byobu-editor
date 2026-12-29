// Isolated real-browser shelf287 checks for optional deleted-line backup export (localhost:4184).
// Resolve the exact Vite module URLs used by the page so store/db patches affect the mounted app.
let db;
let useViewerStore;
async function loadAppModules() {
  const loaded = performance.getEntriesByType('resource').map((entry) => entry.name);
  let storeUrl = loaded.find((url) => url.includes('/src/store/useViewerStore.ts'));
  let dbUrl = loaded.find((url) => url.includes('/src/db/database.ts'));
  if (!storeUrl || !dbUrl) {
    const [byobuSrc, loaderSrc] = await Promise.all([
      fetch('/src/components/ByobuEmpty.tsx', {cache: 'no-store'}).then((r) => r.text()),
      fetch('/src/core/lineTrashBackup.ts', {cache: 'no-store'}).then((r) => r.text()),
    ]);
    storeUrl = storeUrl || (byobuSrc.match(/from "([^"]*useViewerStore[^"]*)"/) || [])[1] || '/src/store/useViewerStore.ts';
    dbUrl = dbUrl || (loaderSrc.match(/from "([^"]*database[^"]*)"/) || [])[1] || '/src/db/database.ts';
  }
  const [storeMod, dbMod] = await Promise.all([import(storeUrl), import(dbUrl)]);
  useViewerStore = storeMod.useViewerStore;
  db = dbMod.db;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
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
const txt = (el) => (el?.textContent ?? '').trim();
const buttonByText = (text, root = document) =>
  [...root.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes(text));
const inputByLabel = (text, root = document) =>
  [...root.querySelectorAll('label')].find((l) => (l.textContent ?? '').includes(text))?.querySelector('input');

async function resetApp() {
  useViewerStore.setState({
    overlayMode: '', activeCartridge: null, activeSession: null, sessions: [], error: null, notice: null,
    loading: false, nativeStage: null, stagePosition: undefined,
  });
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map((t) => t.clear())));
  try { localStorage.clear(); } catch { /* ignore */ }
  await useViewerStore.getState().bootstrap();
  await sleep(120);
}

async function importFixture(fixtureUrl) {
  const input = await waitFor(() => document.querySelector('input[type=file][accept*=".charx"]'), 'shelf charx input');
  const zone = input.parentElement;
  const res = await fetch(fixtureUrl);
  if (!res.ok) throw Error('fixture fetch failed: ' + res.status);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const file = new File([bytes], 'bell-278f-qa.charx', {type: 'application/octet-stream'});
  const dt = new DataTransfer();
  dt.items.add(file);
  for (const type of ['dragenter', 'dragover', 'drop']) {
    zone.dispatchEvent(new DragEvent(type, {bubbles: true, cancelable: true, dataTransfer: dt}));
  }
  const active = await waitFor(() => useViewerStore.getState().activeCartridge, 'fixture active', 30000);
  await waitFor(() => document.querySelector('.byobu-viewer-bar'), 'viewer bar', 15000);
  return active;
}

async function backToShelf() {
  useViewerStore.setState({activeCartridge: null, activeSession: null, nativeStage: null, sessions: []});
  await waitFor(() => document.querySelector('[aria-label="作品ファイルを選択"]'), 'shelf visible');
  await sleep(120);
}

function setChecked(el, checked) {
  if (!el) throw Error('checkbox/radio missing');
  if (el.checked !== !!checked) el.click();
}

async function seedLineTrash(fixtureId) {
  const work = await db.cartridges.get(fixtureId);
  const script = work.card.data.extensions.byobu;
  const rows = [
    {
      id: 'lt-287-1', owner: fixtureId, index: 1, created: 1000, speaker: 'rubi',
      text: '削除した台詞A', line: script.lines[1], takeCount: 1, memoCount: 1,
    },
    {
      id: 'lt-287-2', owner: fixtureId, index: 2, created: 2000, speaker: 'onyx',
      text: '削除した台詞B', line: script.lines[2], takeCount: 0, memoCount: 1,
    },
    {
      id: 'lt-287-other', owner: 'other-owner-287', index: 0, created: 3000, speaker: 'x',
      text: '別作品の削除行', line: {speaker: 'x', text: '別作品の削除行'}, takeCount: 0, memoCount: 0,
    },
  ];
  await db.lineTrash.bulkPut(rows);
  await db.lineTrashAudio.bulkPut([
    {trashId: 'lt-287-1', owner: fixtureId, key: 'take:287a', data: new Uint8Array(100).buffer},
    {trashId: 'lt-287-1', owner: fixtureId, key: 'choice:1', data: new Uint8Array(5).buffer},
    {trashId: 'lt-287-2', owner: fixtureId, key: 'note:287b', data: new Uint8Array(7).buffer},
    {trashId: 'lt-287-other', owner: 'other-owner-287', key: 'take:other', data: new Uint8Array(999).buffer},
  ]);
}

function instrumentReads() {
  const counts = {meta: 0, audio: 0};
  const metaTable = db.lineTrash;
  const audioTable = db.lineTrashAudio;
  const origMetaWhere = metaTable.where.bind(metaTable);
  const origAudioWhere = audioTable.where.bind(audioTable);
  metaTable.where = (...args) => { counts.meta += 1; return origMetaWhere(...args); };
  audioTable.where = (...args) => { counts.audio += 1; return origAudioWhere(...args); };
  return {
    counts,
    restore() {
      delete metaTable.where;
      delete audioTable.where;
      metaTable.where = origMetaWhere;
      audioTable.where = origAudioWhere;
    },
  };
}

function fakeOpened(lineTrash, includeLineTrash, kind = 'full') {
  const work = {
    id: 'w-287', name: 'Fixture', fileName: 'bell-278f-qa.charx', importedAt: 1,
    assetCount: 0, card: {data: {name: 'Fixture', extensions: {byobu: {cast: {}, lines: []}}}},
  };
  const manifest = {
    format: 'byobu-viewer-backup', version: 3, exportedAt: '2026-12-18T00:00:00.000Z',
    kind, scope: 'complete', cartridges: [work], assets: [], sessions: [], prefs: [],
    ...(kind === 'full' ? {audio: []} : {}),
  };
  const info = {
    fileName: 'fake-287.zip', kind, version: 3, scope: 'complete', complete: true, oldFormat: false,
    exportedAt: '2026-12-18T00:00:00.000Z',
    works: [{id: 'w-287', name: 'Fixture', fileName: 'bell-278f-qa.charx', assetCount: 0, sessions: 0, audio: 0, projectAudio: 0}],
    assetCount: 0, sessionCount: 0, audioCount: 0, prefsCount: 0,
    includeMeta: false, includeTrash: false, metaCount: 0, trashCount: 0,
    warnings: [],
    ...(includeLineTrash === undefined ? {} : {includeLineTrash}),
    ...(lineTrash === undefined ? {} : {lineTrash}),
  };
  return {info, manifest, files: new Map(), media: {assets: [], rows: [], trash: []}};
}

async function chooseBackupFile(file) {
  // The shelf has another file input before this one, for works and cards.
  const input = await waitFor(() => document.querySelector('input[type=file][accept=".json,.zip,application/json,application/zip"]'), 'backup input');
  const dt = new DataTransfer();
  dt.items.add(file);
  input.files = dt.files;
  input.dispatchEvent(new Event('change', {bubbles: true}));
}

export async function exercise(fixtureUrl) {
  if (location.origin !== 'http://localhost:4184') throw Error('Use isolated shelf287 origin http://localhost:4184');
  const failed = [];
  const notes = [];
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); };
  try {
    await loadAppModules();
    await resetApp();
    const active = await importFixture(fixtureUrl);
    const id = active.id;
    await seedLineTrash(id);
    await backToShelf();
    const io = instrumentReads();
    await sleep(250);

    const lineCheck = () => document.querySelector('[data-line-trash-export]');
    const preflight = () => document.querySelector('[data-line-trash-preflight]');
    const kindRadios = () => [...document.querySelectorAll('input[name="backup-kind"]')];
    const fullKind = () => kindRadios().find((r) => r.closest('label')?.textContent?.includes('制作バックアップ'));
    const lightKind = () => kindRadios().find((r) => r.closest('label')?.textContent?.includes('軽量バックアップ'));
    const metaCheck = () => inputByLabel('素材の表示名・メモを含める');
    const trashCheck = () => inputByLabel('素材のごみ箱を含める');

    const lc = await waitFor(() => lineCheck(), 'line trash checkbox');
    ok('checkbox label is 削除した台詞を含める', (lc.closest('label')?.textContent ?? '').includes('削除した台詞を含める'));
    ok('checkbox defaults OFF', lc.checked === false);
    ok('checkbox is full-only option visible in full backup', fullKind()?.checked === true && lightKind()?.checked === false);
    ok('full-only hint explains light/.byobu/settings exclusion', (document.body.textContent ?? '').includes('.byobu') && (document.body.textContent ?? '').includes('軽量版'));
    ok('default OFF shelf performs no lineTrash metadata reads', io.counts.meta === 0, `meta=${io.counts.meta}`);
    ok('default OFF shelf performs no lineTrashAudio reads', io.counts.audio === 0, `audio=${io.counts.audio}`);
    ok('preflight hidden while OFF', !preflight());

    // Toggle asset meta/trash independently: line trash stays off and unread.
    setChecked(metaCheck(), false);
    setChecked(trashCheck(), true);
    await sleep(120);
    ok('asset trash toggle does not enable line trash', lc.checked === false && !preflight());
    ok('asset trash toggle still performs no lineTrashAudio reads', io.counts.audio === 0, `audio=${io.counts.audio}`);
    setChecked(trashCheck(), false);
    setChecked(metaCheck(), true);
    await sleep(100);

    // Turn line trash ON: preflight reads selected work's metadata + audio only.
    setChecked(lc, true);
    const pf = await waitFor(() => {
      const el = preflight();
      return el && el.dataset.loading === 'false' && el.dataset.records === '2' ? el : null;
    }, 'line trash preflight');
    ok('preflight counts only selected fixture work', pf.dataset.records === '2' && pf.dataset.audio === '3', JSON.stringify(pf.dataset));
    ok('preflight estimate includes metadata + audio bytes', Number(pf.dataset.metadataBytes) > 112 && Number(pf.dataset.audioBytes) === 112 && Number(pf.dataset.extraBytes) === Number(pf.dataset.metadataBytes) + 112, JSON.stringify(pf.dataset));
    ok('preflight text shows counts and extra estimate', txt(pf).includes('削除した台詞 2件') && txt(pf).includes('保存音声 3件') && txt(pf).includes('目安 +'), txt(pf));
    ok('preflight excludes other owner audio size', !txt(pf).includes('1118') && Number(pf.dataset.audioBytes) === 112);
    ok('preflight metadata read once and audio read once', io.counts.meta === 1 && io.counts.audio === 1, JSON.stringify(io.counts));

    // Independence from asset trash/meta toggles and checkbox stays checked.
    setChecked(trashCheck(), true);
    setChecked(metaCheck(), false);
    await sleep(150);
    ok('line trash stays checked independently of asset trash', lc.checked === true);
    ok('preflight unchanged by asset trash toggles', preflight()?.dataset.records === '2' && preflight()?.dataset.audio === '3' && io.counts.audio === 1, JSON.stringify(io.counts));
    setChecked(trashCheck(), false);
    setChecked(metaCheck(), true);
    await sleep(80);

    // Light backup hides/resets the full-only option and never includes it.
    setChecked(lightKind(), true);
    await waitFor(() => lightKind().checked === true, 'light selected');
    await sleep(150);
    ok('light mode hides line trash checkbox and preflight', !lineCheck() && !preflight());
    ok('light mode does not read audio', io.counts.audio === 1, JSON.stringify(io.counts));
    setChecked(fullKind(), true);
    await waitFor(() => fullKind().checked === true, 'full selected again');
    const lc2 = await waitFor(() => lineCheck(), 'line trash checkbox after full');
    ok('returning to full resets checkbox OFF', lc2.checked === false && !preflight());

    // Export options wiring: capture what the UI passes to createBackup.
    const origState = useViewerStore.getState();
    const captured = [];
    useViewerStore.setState({
      createBackup: async (kind, options) => { captured.push({kind, options}); return null; },
    });
    await sleep(80);
    setChecked(lc2, true);
    await waitFor(() => preflight()?.dataset.loading === 'false', 'preflight before export');
    const exportBtn = await waitFor(() => buttonByText('選択した作品を書き出す'), 'export button');
    exportBtn.click();
    await waitFor(() => captured.length === 1, 'createBackup called');
    await waitFor(() => buttonByText('選択した作品を書き出す')?.disabled === false, 'export idle after on');
    const capOn = captured[0];
    ok('export passes full + includeLineTrash true when selected', capOn.kind === 'full' && capOn.options?.includeLineTrash === true, JSON.stringify(capOn));
    ok('selected works export still passes workIds undefined for all selected', capOn.options?.workIds === undefined);
    ok('line trash inclusion independent from asset trash', capOn.options?.includeTrash === false);
    setChecked(lc2, false);
    await sleep(100);
    buttonByText('選択した作品を書き出す').click();
    await waitFor(() => captured.length === 2, 'createBackup called off');
    await waitFor(() => buttonByText('選択した作品を書き出す')?.disabled === false, 'export idle after off');
    const capOff = captured[1];
    ok('export passes includeLineTrash false when OFF', capOff.kind === 'full' && capOff.options?.includeLineTrash === false, JSON.stringify(capOff));
    setChecked(lightKind(), true);
    await waitFor(() => lightKind().checked === true, 'light selected for export');
    await sleep(100);
    buttonByText('選択した作品を書き出す').click();
    await waitFor(() => captured.length === 3, 'createBackup called light');
    const capLight = captured[2];
    ok('light export passes includeLineTrash false', capLight.kind === 'light' && capLight.options?.includeLineTrash === false, JSON.stringify(capLight));
    await waitFor(() => buttonByText('選択した作品を書き出す')?.disabled === false, 'export idle after light');
    useViewerStore.setState({createBackup: origState.createBackup});
    setChecked(fullKind(), true);
    await waitFor(() => fullKind().checked === true, 'full for preview');
    await sleep(80);

    // Restore preview: backend info count/flags -> count + restore note.
    const origPreview = useViewerStore.getState().previewBackup;
    let nextOpened = fakeOpened(2, true, 'full');
    useViewerStore.setState({previewBackup: async () => nextOpened});
    await sleep(80);
    await chooseBackupFile(new File(['{}'], 'fake-287.zip', {type: 'application/zip'}));
    const previewRegion = await waitFor(() => document.querySelector('[aria-label="バックアップ復元の確認"]'), 'preview region');
    const previewLine = await waitFor(() => previewRegion.querySelector('[data-line-trash-preview]'), 'line trash preview');
    ok('preview shows included line trash count', previewLine.dataset.included === 'true' && previewLine.dataset.count === '2' && txt(previewLine).includes('削除した台詞') && txt(previewLine).includes('収録（2件）'), txt(previewLine));
    const restoreNote = previewRegion.querySelector('[data-line-trash-restore-note]');
    ok('preview explains line trash restore', !!restoreNote && txt(restoreNote).includes('2件') && txt(restoreNote).includes('復元'), txt(restoreNote));
    ok('replace guard clarification visible in preview', (previewRegion.textContent ?? '').includes('削除した台詞'), txt(previewRegion).slice(0, 200));
    const cancel = buttonByText('取り消す', previewRegion);
    cancel.click();
    await waitFor(() => !document.querySelector('[aria-label="バックアップ復元の確認"]'), 'preview closed');

    // Older/current backend without line trash fields -> none.
    nextOpened = fakeOpened(undefined, undefined, 'full');
    await chooseBackupFile(new File(['{}'], 'old-287.zip', {type: 'application/zip'}));
    const previewOld = await waitFor(() => document.querySelector('[aria-label="バックアップ復元の確認"]'), 'old preview');
    const oldLine = previewOld.querySelector('[data-line-trash-preview]');
    ok('preview without fields shows なし', oldLine?.dataset.included === 'false' && oldLine?.dataset.count === '0' && txt(oldLine).includes('削除した台詞：なし'), txt(oldLine));
    ok('preview without fields explains not included', txt(previewOld.querySelector('[data-line-trash-restore-note]')).includes('含まれていません'));
    buttonByText('取り消す', previewOld).click();
    await waitFor(() => !document.querySelector('[aria-label="バックアップ復元の確認"]'), 'old preview closed');

    // Light preview -> line trash not included.
    nextOpened = fakeOpened(2, undefined, 'light');
    await chooseBackupFile(new File(['{}'], 'light-287.json', {type: 'application/json'}));
    const previewLight = await waitFor(() => document.querySelector('[aria-label="バックアップ復元の確認"]'), 'light preview');
    ok('light preview shows line trash none', previewLight.querySelector('[data-line-trash-preview]')?.dataset.included === 'false' && txt(previewLight.querySelector('[data-line-trash-restore-note]')).includes('軽量版'));
    buttonByText('取り消す', previewLight).click();
    await waitFor(() => !document.querySelector('[aria-label="バックアップ復元の確認"]'), 'light preview closed');
    useViewerStore.setState({previewBackup: origPreview});
    io.restore();

    // SettingsModal copy: no inclusion control, clear exclusions.
    await useViewerStore.getState().selectCartridge(id);
    await waitFor(() => useViewerStore.getState().activeCartridge?.id === id, 'viewer open');
    useViewerStore.setState({overlayMode: 'settings'});
    const dialog = await waitFor(() => document.querySelector('[role="dialog"][aria-label="UI設定"]'), 'settings dialog');
    ok('settings mentions line trash exclusion from its backups', (dialog.textContent ?? '').includes('削除した台詞') && (dialog.textContent ?? '').includes('制作バックアップZIP（注記・ごみ箱・削除した台詞なし）'));
    ok('settings has no line trash inclusion checkbox', !inputByLabel('削除した台詞を含める', dialog));
    ok('settings data copy keeps full/light calls and replace guard clarity', (dialog.textContent ?? '').includes('作品棚から') && (dialog.textContent ?? '').includes('全置換'));
    useViewerStore.setState({overlayMode: ''});
    await sleep(80);

    // Leave shelf with preflight visible for desktop/mobile screenshots.
    await backToShelf();
    const lcFinal = await waitFor(() => lineCheck(), 'final line checkbox');
    setChecked(lcFinal, true);
    const pfFinal = await waitFor(() => preflight()?.dataset.loading === 'false' ? preflight() : null, 'final preflight');
    pfFinal.scrollIntoView({block: 'center'});
    await sleep(150);
    notes.push(`preflight=${txt(pfFinal)}`);
    return {failed, notes};
  } finally {
    try { await db.transaction('rw', db.tables, () => Promise.all(db.tables.map((t) => t.clear()))); } catch { /* ignore */ }
  }
}

export async function exerciseMobile(fixtureUrl) {
  if (location.origin !== 'http://localhost:4184') throw Error('Use isolated shelf287 origin http://localhost:4184');
  const failed = [];
  const notes = [];
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); };
  try {
    await loadAppModules();
    await resetApp();
    const active = await importFixture(fixtureUrl);
    await seedLineTrash(active.id);
    await backToShelf();
    const io = instrumentReads();
    await sleep(200);
    const lineCheck = () => document.querySelector('[data-line-trash-export]');
    const preflight = () => document.querySelector('[data-line-trash-preflight]');
    const kindRadios = () => [...document.querySelectorAll('input[name="backup-kind"]')];
    const fullKind = () => kindRadios().find((r) => r.closest('label')?.textContent?.includes('制作バックアップ'));
    const lightKind = () => kindRadios().find((r) => r.closest('label')?.textContent?.includes('軽量バックアップ'));
    const lc = await waitFor(() => lineCheck(), 'mobile line checkbox');
    ok('mobile checkbox defaults OFF', lc.checked === false);
    ok('mobile OFF reads no lineTrash audio', io.counts.audio === 0 && io.counts.meta === 0, JSON.stringify(io.counts));
    const rect = lc.closest('label').getBoundingClientRect();
    ok('mobile checkbox fits viewport', rect.left >= 0 && rect.right <= innerWidth + 1 && rect.width > 0, JSON.stringify({left: rect.left, right: rect.right, innerWidth}));
    setChecked(lc, true);
    const pf = await waitFor(() => {
      const el = preflight();
      return el && el.dataset.loading === 'false' && el.dataset.records === '2' ? el : null;
    }, 'mobile preflight');
    ok('mobile preflight counts fixture line trash and audio', pf.dataset.records === '2' && pf.dataset.audio === '3' && Number(pf.dataset.extraBytes) > 112, JSON.stringify(pf.dataset));
    const pfRect = pf.getBoundingClientRect();
    ok('mobile preflight fits viewport', pfRect.left >= 0 && pfRect.right <= innerWidth + 1, JSON.stringify({left: pfRect.left, right: pfRect.right, innerWidth}));
    ok('mobile preflight text visible', txt(pf).includes('削除した台詞 2件') && txt(pf).includes('保存音声 3件'));
    setChecked(lightKind(), true);
    await waitFor(() => lightKind().checked === true, 'mobile light');
    await sleep(120);
    ok('mobile light hides and clears line trash option', !lineCheck() && !preflight());
    setChecked(fullKind(), true);
    await waitFor(() => fullKind().checked === true, 'mobile full');
    ok('mobile full returns checkbox OFF', (await waitFor(() => lineCheck(), 'mobile line checkbox back')).checked === false);
    io.restore();
    // Leave final preflight visible for mobile screenshot.
    const lcFinal = await waitFor(() => lineCheck(), 'mobile final checkbox');
    setChecked(lcFinal, true);
    const pfFinal = await waitFor(() => preflight()?.dataset.loading === 'false' ? preflight() : null, 'mobile final preflight');
    pfFinal.scrollIntoView({block: 'center'});
    await sleep(150);
    notes.push(`mobile preflight=${txt(pfFinal)}`);
    return {failed, notes};
  } finally {
    try { await db.transaction('rw', db.tables, () => Promise.all(db.tables.map((t) => t.clear()))); } catch { /* ignore */ }
  }
}
