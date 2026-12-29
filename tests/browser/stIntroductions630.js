// Synthetic browser verification for multiple introductions (first_mes + alternate_greetings)
// on the new-import shelf flow: JSON / PNG / .charx, preview selection, cancel safety and
// no-overwrite guarantees. Uses only in-memory synthetic files and IndexedDB.
let db, useViewerStore;

async function appImport(pathname) {
  const urls = performance.getEntriesByType('resource').map(e => e.name).filter(name => {
    try {
      const u = new URL(name);
      return u.origin === location.origin && u.pathname === pathname;
    } catch { return false; }
  });
  urls.sort((a, b) => Number(b.includes('?t=')) - Number(a.includes('?t=')));
  const pick = urls[0];
  const spec = pick ? new URL(pick).pathname + new URL(pick).search : pathname;
  return new Function('spec', 'return import(spec)')(spec);
}

async function ensureModules() {
  if (!db) db = (await appImport('/src/db/database.ts')).db;
  if (!useViewerStore) useViewerStore = (await appImport('/src/store/useViewerStore.ts')).useViewerStore;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
const json = value => JSON.stringify(value);
const same = (a, b) => json(a) === json(b);

function collect() {
  const checks = [];
  const failed = [];
  const notes = [];
  const ok = (name, cond, detail = '') => {
    if (cond) checks.push(name);
    else failed.push(detail ? `${name}: ${detail}` : name);
  };
  return {checks, failed, notes, ok};
}

const q = (sel, rootEl = document) => rootEl.querySelector(sel);
const qa = (sel, rootEl = document) => Array.from(rootEl.querySelectorAll(sel));

async function waitFor(fn, label, ms = 8000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try {
      const value = await fn();
      if (value) return value;
    } catch { /* retry */ }
    await sleep(30);
  }
  throw Error('timeout: ' + label);
}

async function resetApp() {
  await ensureModules();
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map(t => t.clear())));
  try { localStorage.clear(); } catch { /* ignore */ }
  useViewerStore.setState({
    overlayMode: '', activeCartridge: null, activeSession: null, sessions: [], error: null, notice: null,
    cartridges: [], stagePosition: undefined, castTurn: undefined, nativeStage: null,
    localVarOverrides: {}, loading: false, chatMode: false, chatGenerating: false,
    chatStreamingText: '', chatStageSnapshot: null, fmIndex: -1,
    stOpeningMode: 'scenario', stImportPreview: null,
  });
  await sleep(150);
}

function fileData(file) {
  const dt = new DataTransfer();
  dt.items.add(file);
  const input = q('input[accept*=".byobu"]');
  if (!input) throw Error('shelf file input not found');
  input.files = dt.files;
  input.dispatchEvent(new Event('change', {bubbles: true}));
}

function makeJsonCard(data) {
  return new File([json({spec: 'chara_card_v2', spec_version: '2.0', data})], 'synthetic-card.json', {type: 'application/json'});
}

function makeV1Card(fields) {
  return new File([json(fields)], 'synthetic-v1.json', {type: 'application/json'});
}

let crcTable;
function crc32(bytes) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBytes = new TextEncoder().encode(type);
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  out.set(typeBytes, 4);
  out.set(data, 8);
  const crcInput = new Uint8Array(typeBytes.length + data.length);
  crcInput.set(typeBytes, 0);
  crcInput.set(data, typeBytes.length);
  view.setUint32(8 + data.length, crc32(crcInput), false);
  return out;
}

function concatBytes(parts) {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function b64(value) {
  const bytes = new TextEncoder().encode(json(value));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function makePngFile(card, name = 'synthetic-card.png') {
  const signature = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, 1, false);
  ihdrView.setUint32(4, 1, false);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const text = concatBytes([
    new TextEncoder().encode('ccv3'),
    Uint8Array.of(0),
    new TextEncoder().encode(b64(card)),
  ]);
  const bytes = concatBytes([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('tEXt', text),
    pngChunk('IEND', new Uint8Array(0)),
  ]);
  return new File([bytes], name, {type: 'image/png'});
}

function zipStore(entries) {
  const encoder = new TextEncoder();
  const locals = [];
  const centrals = [];
  let offset = 0;
  const u16 = value => Uint8Array.of(value & 0xff, (value >>> 8) & 0xff);
  const u32 = value => Uint8Array.of(value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff);
  for (const [name, raw] of Object.entries(entries)) {
    const nameBytes = encoder.encode(name);
    const data = typeof raw === 'string' ? encoder.encode(raw) : raw;
    const crc = crc32(data);
    const local = concatBytes([
      u32(0x04034b50), u16(20), u16(0), u16(0), u16(0), u16(0),
      u32(crc), u32(data.length), u32(data.length), u16(nameBytes.length), u16(0),
      nameBytes, data,
    ]);
    locals.push(local);
    centrals.push(concatBytes([
      u32(0x02014b50), u16(20), u16(20), u16(0), u16(0), u16(0), u16(0),
      u32(crc), u32(data.length), u32(data.length), u16(nameBytes.length),
      u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset), nameBytes,
    ]));
    offset += local.length;
  }
  const central = concatBytes(centrals);
  const end = concatBytes([
    u32(0x06054b50), u16(0), u16(0), u16(Object.keys(entries).length), u16(Object.keys(entries).length),
    u32(central.length), u32(offset), u16(0),
  ]);
  return concatBytes([...locals, central, end]);
}

function makeCharxFile(cardJson, name = 'synthetic-card.charx') {
  const bytes = zipStore({'card.json': json(cardJson)});
  return new File([bytes], name, {type: 'application/zip'});
}

async function previewText() {
  return q('[data-st-intro-preview-text]')?.textContent ?? '';
}

export async function run() {
  const {checks, failed, notes, ok} = collect();
  try {
    await resetApp();
    const input = await waitFor(() => q('input[accept*=".byobu"]'), 'shelf rendered');
    ok('fresh shelf renders file input', !!input);

    const v2 = {
      name: '合成カード',
      description: 'desc',
      first_mes: '最初の導入です。\n\n二段落目です。',
      alternate_greetings: ['代替その1。\n\n続き。', '代替その2。'],
      extensions: {custom: {keep: true}},
    };
    const v2File = makeJsonCard(v2);

    // 1. Preview appears, nothing is stored yet, and cancel is a no-op.
    fileData(v2File);
    await waitFor(() => q('[data-st-import-preview]'), 'preview panel');
    ok('preview panel appears for multiple introductions', true);
    ok('preview is not saved before confirmation', (await db.cartridges.count()) === 0);
    ok('preview shows first_mes text initially', (await previewText()) === v2.first_mes, await previewText());
    ok('preview lists first_mes and both alternates', qa('[data-st-introduction-option]').length === 3);
    ok('preview labels mark first_mes and alternate_greetings',
      document.querySelector('[data-st-import-preview]')?.textContent.includes('first_mes') &&
      document.querySelector('[data-st-import-preview]')?.textContent.includes('alternate_greetings'));
    ok('mode stays scenario for preview', q('[data-st-import-preview]')?.textContent.includes('シナリオ（地の文・カード名なし）'));

    q('[data-st-introduction-option="2"]').click();
    await waitFor(async () => (await previewText()) === '代替その2。', 'preview switches to alternate 2');
    ok('preview text updates when selecting alternate', true);
    ok('store tracks selected introduction', useViewerStore.getState().stImportPreview?.selectedIntroduction === 2);

    // Opening mode stays usable while previewing; the preview reflects the choice.
    q('[data-st-opening-mode-option="character"]').click();
    await waitFor(() => q('[data-st-import-preview]')?.textContent.includes('キャラクター（カード名で発言）'), 'mode updates during preview');
    ok('mode can change during preview and is captured',
      useViewerStore.getState().stOpeningMode === 'character' &&
      useViewerStore.getState().stImportPreview?.openingMode === 'character');
    q('[data-st-opening-mode-option="scenario"]').click();
    await waitFor(() => q('[data-st-import-preview]')?.textContent.includes('シナリオ（地の文・カード名なし）'), 'mode back to scenario');

    q('[data-st-import-cancel]').click();
    await waitFor(() => !q('[data-st-import-preview]'), 'preview cancelled');
    ok('cancel closes preview', true);
    ok('cancel stores nothing', (await db.cartridges.count()) === 0);
    ok('cancel leaves active work unchanged', useViewerStore.getState().activeCartridge === null);
    await waitFor(() => !q('input[accept*=".byobu"]').disabled, 'input unlocked after cancel');

    // 2. Character mode + selected alternate -> stored native script uses alternate, metadata untouched.
    q('[data-st-opening-mode-option="character"]').click();
    await waitFor(() => useViewerStore.getState().stOpeningMode === 'character', 'character mode selected');
    fileData(v2File);
    await waitFor(() => q('[data-st-import-preview]'), 'preview panel (character)');
    ok('preview shows character mode', q('[data-st-import-preview]')?.textContent.includes('キャラクター（カード名で発言）'));
    q('[data-st-introduction-option="1"]').click();
    await waitFor(async () => (await previewText()) === v2.alternate_greetings[0], 'alternate 1 preview');
    q('[data-st-import-confirm]').click();
    await waitFor(() => !q('[data-st-import-preview]') && !useViewerStore.getState().loading && useViewerStore.getState().activeCartridge?.card?.data?.name === v2.name, 'confirmed import selected');
    const rec1 = await db.cartridges.orderBy('importedAt').first();
    ok('confirm stores exactly one new work', (await db.cartridges.count()) === 1);
    const byobu1 = rec1.card.data.extensions.byobu;
    const actor1 = Object.keys(byobu1.cast).find(id => id !== 'narrator');
    ok('selected alternate becomes script lines', same(byobu1.lines.map(l => l.text), ['代替その1。', '続き。']), json(byobu1.lines));
    ok('character mode assigns alternate lines to card actor',
      byobu1.lines.every(l => l.speaker === actor1) && byobu1.cast[actor1].name === v2.name);
    ok('stored metadata first_mes unchanged', rec1.card.data.first_mes === v2.first_mes);
    ok('stored metadata alternate_greetings unchanged', same(rec1.card.data.alternate_greetings, v2.alternate_greetings));
    const stCards = await appImport('/src/core/stCards.ts');
    const exported1 = stCards.buildStCardJson(rec1);
    ok('JSON export keeps original first_mes', exported1.data.first_mes === v2.first_mes);
    ok('JSON export keeps original alternate_greetings', same(exported1.data.alternate_greetings, v2.alternate_greetings));
    ok('JSON export keeps original extensions', same(exported1.data.extensions, v2.extensions), json(exported1.data.extensions));
    ok('JSON export has no internal metadata', !json(exported1).includes('stCard') && !json(exported1).includes('selectedIntroduction'));
    const originalCardJson = json(rec1.card);

    // 3. Importing the same file again adds a new work and never overwrites the first.
    useViewerStore.getState().closeCartridge();
    await waitFor(() => q('input[accept*=".byobu"]') && !q('input[accept*=".byobu"]').disabled, 'input unlocked after confirm');
    fileData(v2File);
    await waitFor(() => q('[data-st-import-preview]'), 'second preview');
    q('[data-st-import-confirm]').click();
    await waitFor(async () => (await db.cartridges.count()) === 2 && !useViewerStore.getState().loading, 'second import stored');
    const all2 = await db.cartridges.orderBy('importedAt').toArray();
    ok('second import creates a separate work', all2.length === 2 && all2[0].id !== all2[1].id);
    ok('first work is not overwritten (same card data)', json((await db.cartridges.get(rec1.id)).card) === originalCardJson);
    ok('second work defaulted to first_mes', same(all2[1].card.data.extensions.byobu.lines.map(l => l.text), ['最初の導入です。', '二段落目です。']));

    // 4. V1 JSON with alternate_greetings is selectable too.
    useViewerStore.getState().closeCartridge();
    await waitFor(() => q('input[accept*=".byobu"]') && !q('input[accept*=".byobu"]').disabled, 'input unlocked after 2nd');
    const v1File = makeV1Card({
      name: 'V1 合成',
      first_mes: 'V1 最初。',
      alternate_greetings: ['V1 代替。'],
    });
    fileData(v1File);
    await waitFor(() => q('[data-st-import-preview]'), 'v1 preview');
    ok('V1 alternate preview available', qa('[data-st-introduction-option]').length === 2);
    q('[data-st-introduction-option="1"]').click();
    await waitFor(async () => (await previewText()) === 'V1 代替。', 'v1 alternate preview');
    q('[data-st-import-confirm]').click();
    await waitFor(async () => (await db.cartridges.count()) === 3 && !useViewerStore.getState().loading, 'v1 stored');
    const recV1 = (await db.cartridges.orderBy('importedAt').toArray())[2];
    ok('V1 selected alternate becomes opening', same(recV1.card.data.extensions.byobu.lines.map(l => l.text), ['V1 代替。']));
    ok('V1 metadata first_mes unchanged', recV1.card.data.first_mes === 'V1 最初。');
    ok('V1 normalizes to V2 export with metadata intact', stCards.buildStCardJson(recV1).data.first_mes === 'V1 最初。' &&
      same(stCards.buildStCardJson(recV1).data.alternate_greetings, ['V1 代替。']));

    // 5. PNG ccv3 preview + selection + avatar asset.
    useViewerStore.getState().closeCartridge();
    await waitFor(() => q('input[accept*=".byobu"]') && !q('input[accept*=".byobu"]').disabled, 'input unlocked after v1');
    const pngCard = {
      spec: 'chara_card_v3',
      spec_version: '3.0',
      data: {
        name: 'PNG 合成',
        first_mes: 'PNG first.',
        alternate_greetings: ['PNG alt one.\n\nPNG alt two.'],
      },
    };
    fileData(makePngFile(pngCard));
    await waitFor(() => q('[data-st-import-preview]'), 'png preview');
    ok('PNG preview source is png', q('[data-st-import-preview]')?.getAttribute('data-st-import-source') === 'png');
    ok('PNG preview lists 2 introductions', qa('[data-st-introduction-option]').length === 2);
    q('[data-st-introduction-option="1"]').click();
    await waitFor(async () => (await previewText()) === pngCard.data.alternate_greetings[0], 'png alternate preview');
    q('[data-st-import-confirm]').click();
    await waitFor(async () => (await db.cartridges.count()) === 4 && !useViewerStore.getState().loading, 'png stored');
    const recPng = (await db.cartridges.orderBy('importedAt').toArray())[3];
    const byobuPng = recPng.card.data.extensions.byobu;
    const actorPng = Object.keys(byobuPng.cast).find(id => id !== 'narrator');
    ok('PNG alternate selected and split', same(byobuPng.lines.map(l => l.text), ['PNG alt one.', 'PNG alt two.']));
    ok('PNG avatar asset wired to card actor', byobuPng.cast[actorPng].expressions.normal === 'avatar' &&
      recPng.assetCount === 1 && (await db.assets.where('cartridgeId').equals(recPng.id).count()) === 1);
    ok('PNG metadata unchanged', recPng.card.data.first_mes === 'PNG first.' && same(recPng.card.data.alternate_greetings, ['PNG alt one.\n\nPNG alt two.']));

    // 6. .charx card.json without authored script uses the chooser and builds selected opening.
    useViewerStore.getState().closeCartridge();
    await waitFor(() => q('input[accept*=".byobu"]') && !q('input[accept*=".byobu"]').disabled, 'input unlocked after png');
    const charxCard = {
      spec: 'chara_card_v3',
      spec_version: '3.0',
      data: {
        name: 'Charx 合成',
        first_mes: 'Charx first.',
        alternate_greetings: ['Charx alt one.', 'Charx alt two.'],
      },
    };
    fileData(makeCharxFile(charxCard));
    await waitFor(() => q('[data-st-import-preview]'), 'charx preview');
    ok('charx preview kind/source is charx',
      q('[data-st-import-preview]')?.getAttribute('data-st-import-kind') === 'charx' &&
      q('[data-st-import-preview]')?.getAttribute('data-st-import-source') === 'charx');
    ok('charx preview lists 3 introductions', qa('[data-st-introduction-option]').length === 3);
    q('[data-st-introduction-option="2"]').click();
    await waitFor(async () => (await previewText()) === 'Charx alt two.', 'charx alternate preview');
    q('[data-st-import-confirm]').click();
    await waitFor(async () => (await db.cartridges.count()) === 5 && !useViewerStore.getState().loading, 'charx stored');
    const recCharx = (await db.cartridges.orderBy('importedAt').toArray())[4];
    ok('charx selected alternate becomes native script', same(recCharx.card.data.extensions.byobu?.lines?.map(l => l.text), ['Charx alt two.']));
    ok('charx metadata unchanged', recCharx.card.data.first_mes === 'Charx first.' && same(recCharx.card.data.alternate_greetings, charxCard.data.alternate_greetings));

    // 7. .charx with authored script imports directly (no chooser) and never overwrites its script.
    useViewerStore.getState().closeCartridge();
    await waitFor(() => q('input[accept*=".byobu"]') && !q('input[accept*=".byobu"]').disabled, 'input unlocked after charx');
    const authoredScript = {
      cast: {narrator: {name: '地の文', slot: 0, voice: ''}},
      lines: [{speaker: 'narrator', text: 'Authored line.'}],
    };
    const authoredCard = {
      spec: 'chara_card_v3',
      spec_version: '3.0',
      data: {
        name: 'Authored 合成',
        first_mes: 'Metadata first.',
        alternate_greetings: ['Metadata alt.'],
        extensions: {byobu: authoredScript},
      },
    };
    fileData(makeCharxFile(authoredCard, 'synthetic-authored.charx'));
    await waitFor(async () => (await db.cartridges.count()) === 6 && !useViewerStore.getState().loading, 'authored charx direct import');
    ok('authored charx imports without preview', !q('[data-st-import-preview]'));
    const recAuthored = (await db.cartridges.orderBy('importedAt').toArray())[5];
    ok('authored charx script is preserved', same(recAuthored.card.data.extensions.byobu.lines, authoredScript.lines));
    ok('authored charx metadata is preserved', recAuthored.card.data.first_mes === 'Metadata first.');

    // No previous work was replaced during any import.
    const ids = (await db.cartridges.toArray()).map(c => c.id);
    ok('all works remain distinct (6 total)', ids.length === 6 && new Set(ids).size === 6);
    ok('first work still intact at end', json((await db.cartridges.get(rec1.id)).card) === originalCardJson);
    notes.push('stored works: ' + ids.length);
  } catch (e) {
    failed.push('exception: ' + (e instanceof Error ? e.stack || e.message : String(e)));
  }
  return {checks, failed, notes};
}
