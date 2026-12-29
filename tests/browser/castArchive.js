// Isolated browser checks for cast deletion archive / restore (B案).
// Synthetic fixtures stored only in the isolated IndexedDB; no external network.
import { db } from '/src/db/database.ts';
import { useViewerStore } from '/src/store/useViewerStore.ts';
import { setLanguage } from '/src/i18n/runtime.ts';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, label, timeout = 15000) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (e) {
      last = e;
    }
    await sleep(50);
  }
  throw Error('timeout: ' + label + (last ? ` (${last?.message ?? last})` : ''));
}

const clone = (v) => JSON.parse(JSON.stringify(v));
const json = (v) => JSON.stringify(v);
const note = (role, profile, tags) => ({
  role,
  profile,
  ...(tags ? { tags } : {}),
});

function makeCard({
  id = 'synth-cast-archive',
  cast,
  initialCast,
  worldNotes,
  archive,
  world,
} = {}) {
  const baseCast = cast ?? {
    narrator: { name: '地の文', slot: 0, voice: '' },
    a1: {
      name: 'アリス',
      slot: 1,
      voice: 'voice_a1',
      expressions: { normal: 'a1_normal.png' },
      guestProfile: 'アリスの設定',
    },
    a2: {
      name: 'ボブ',
      slot: 2,
      voice: 'voice_a2',
      expressions: { normal: 'a2_normal.png', happy: 'a2_happy.png' },
      outfits: { 普段着: 'a2_outfit.png' },
    },
  };
  const defaultInitial = ['a1', 'a2'].every((key) => Object.hasOwn(baseCast, key))
    ? ['a1', 'a2']
    : undefined;
  const extensions = {
    byobu: {
      cast: clone(baseCast),
      ...(initialCast !== undefined
        ? { initialCast: clone(initialCast) }
        : defaultInitial
          ? { initialCast: defaultInitial }
          : {}),
      lines: [{ speaker: 'narrator', text: 'テスト行' }],
    },
  };
  if (world !== undefined) {
    extensions.byobuWorld = clone(world);
  } else if (worldNotes !== undefined) {
    extensions.byobuWorld = {
      version: 2,
      axes: [],
      boards: [],
      statusItems: [],
      rosterNotes: clone(worldNotes),
    };
  }
  if (archive !== undefined) extensions.byobuCastArchive = clone(archive);
  return {
    spec: 'chara_card_v3',
    data: { name: '合成テスト作品', extensions },
  };
}

async function resetAll() {
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map((t) => t.clear())));
  try {
    localStorage.clear();
  } catch {
    /* ignore */
  }
  useViewerStore.setState({
    activeCartridge: null,
    activeSession: null,
    sessions: [],
    cartridges: [],
    error: null,
    notice: null,
    stagePosition: undefined,
    castTurn: undefined,
    nativeStage: null,
    localVarOverrides: {},
    loading: false,
    overlayMode: '',
    ready: true,
  });
  await sleep(60);
}

async function seed(card, id = 'synth-cast-archive') {
  const record = {
    id,
    name: '合成テスト作品',
    fileName: 'synthetic-test.charx',
    importedAt: Date.now(),
    assetCount: 0,
    card,
  };
  await db.cartridges.put(record);
  return record;
}

async function selectWork(id) {
  await useViewerStore.getState().bootstrap();
  await useViewerStore.getState().selectCartridge(id);
  await waitFor(
    () => useViewerStore.getState().activeCartridge?.id === id && !useViewerStore.getState().loading,
    'select work ' + id,
  );
  await sleep(100);
}

async function openCastManager() {
  const btn = await waitFor(
    () => document.querySelector('button[aria-label="人物"]'),
    '人物 toolbar button',
  );
  btn.click();
  await waitFor(() => document.querySelector('[data-cast-manager]'), 'cast manager open');
  await sleep(150);
}

async function closeCastManager() {
  const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  (document.activeElement || document.body).dispatchEvent(esc);
  await sleep(100);
}

async function record(id = 'synth-cast-archive') {
  return db.cartridges.get(id);
}

const ext = (rec) => rec.card.data.extensions;
const archiveOf = (rec) => ext(rec).byobuCastArchive ?? [];
const notesOf = (rec) => ext(rec).byobuWorld?.rosterNotes ?? {};

export async function run() {
  const checks = [];
  const failed = [];
  const ok = (name, cond, detail = '') => {
    if (cond) checks.push(name);
    else failed.push(detail ? `${name}: ${detail}` : name);
  };

  try {
    /* ---------- 1. UI delete archives actor + note; UI restore brings both back ---------- */
    await resetAll();
    const seeded = await seed(makeCard({
      worldNotes: {
        a1: note('主人公', 'アリスの紹介'),
        a2: note('相棒', 'ボブの紹介', ['仲間']),
        orphanOld: note('孤立', '今は使われていないメモ'),
      },
    }));
    await selectWork(seeded.id);
    await openCastManager();
    await waitFor(() => document.querySelector('[data-cast-actor="a2"]'), 'actor a2 row');
    ok('archive section hidden before any deletion', !document.querySelector('[data-cast-archive]'));

    document.querySelector('[data-cast-delete="a2"]').click();
    await waitFor(() => document.querySelector('[data-cast-delete-confirm-ok="a2"]'), 'delete confirm');
    document.querySelector('[data-cast-delete-confirm-ok="a2"]').click();
    await waitFor(async () => {
      const rec = await record();
      return rec && !Object.hasOwn(ext(rec).byobu.cast, 'a2')
        && Array.isArray(ext(rec).byobuCastArchive)
        && ext(rec).byobuCastArchive.length === 1;
    }, 'a2 deleted and archived in DB');
    await waitFor(() => document.querySelector('[data-cast-archive-entry="a2"]'), 'archive row shown');

    let rec = await record();
    let entry = archiveOf(rec)[0];
    ok('delete keeps archive at card.data.extensions.byobuCastArchive (array)',
      Array.isArray(ext(rec).byobuCastArchive) && !Object.hasOwn(ext(rec).byobu, 'byobuCastArchive'));
    ok('archived entry contains actorId, actor snapshot and roster note',
      entry.actorId === 'a2' && entry.actor?.name === 'ボブ' && entry.actor?.voice === 'voice_a2'
        && entry.actor?.slot === 2 && entry.note?.role === '相棒' && entry.note?.profile === 'ボブの紹介'
        && Array.isArray(entry.note?.tags) && entry.note.tags[0] === '仲間',
      json(entry));
    ok('archived actor keeps initialCast marker', entry.initialCast === true);
    ok('deleted roster note removed from byobuWorld.rosterNotes',
      !Object.hasOwn(notesOf(rec), 'a2'));
    ok('other roster notes preserved after delete',
      notesOf(rec).a1?.role === '主人公' && notesOf(rec).orphanOld?.role === '孤立');
    ok('only a2 removed from cast', !Object.hasOwn(ext(rec).byobu.cast, 'a2')
      && ext(rec).byobu.cast.a1?.name === 'アリス');
    ok('archive UI renders count and entry note',
      document.querySelector('[data-cast-archive-count="1"]')
        && (document.querySelector('[data-cast-archive-note="a2"]')?.textContent ?? '').includes('ボブの紹介'));

    // restore via UI
    document.querySelector('[data-cast-archive-restore="a2"]').click();
    await waitFor(async () => {
      const r = await record();
      return r && Object.hasOwn(ext(r).byobu.cast, 'a2')
        && Array.isArray(ext(r).byobuCastArchive) && ext(r).byobuCastArchive.length === 0;
    }, 'a2 restored in DB');
    await waitFor(() => document.querySelector('[data-cast-actor="a2"]'), 'a2 row restored in UI');
    rec = await record();
    ok('restore returns actor fields (name/voice/slot/expressions/outfits)',
      ext(rec).byobu.cast.a2?.name === 'ボブ'
        && ext(rec).byobu.cast.a2?.voice === 'voice_a2'
        && ext(rec).byobu.cast.a2?.expressions?.happy === 'a2_happy.png'
        && ext(rec).byobu.cast.a2?.outfits?.普段着 === 'a2_outfit.png',
      json(ext(rec).byobu.cast.a2));
    ok('restore returns roster note to byobuWorld',
      notesOf(rec).a2?.role === '相棒' && notesOf(rec).a2?.profile === 'ボブの紹介');
    ok('restore returns initialCast membership',
      Array.isArray(ext(rec).byobu.initialCast) && ext(rec).byobu.initialCast.includes('a2'));
    ok('archive entry removed and archive section hidden after restore',
      archiveOf(rec).length === 0 && !document.querySelector('[data-cast-archive]'));
    ok('duplicate archived entry is not created on restore',
      archiveOf(rec).filter((e) => e.actorId === 'a2').length === 0);

    // second restore attempt (already restored) rejects clearly
    let secondRestoreError = '';
    try {
      await useViewerStore.getState().restoreCastArchiveEntry('a2');
    } catch (e) {
      secondRestoreError = e?.message ?? String(e);
    }
    ok('second restore is rejected (no duplicate person)', /見つかりません/.test(secondRestoreError),
      secondRestoreError);

    /* ---------- 2. orphan notes: archived before world save, no stale reintroduction ---------- */
    await resetAll();
    const seeded2 = await seed(makeCard({
      worldNotes: {
        a1: note('主人公', 'アリス'),
        a2: note('相棒', 'ボブ'),
        orphanOld: note('孤立役', '昔の孤立メモ'),
      },
    }));
    await selectWork(seeded2.id);
    const baseWorld = clone(ext(seeded2).byobuWorld);

    await useViewerStore.getState().deleteCastActor('a2');
    // stale tab draft captured before deletion
    const staleDraft = clone(baseWorld);
    staleDraft.rosterNotes.a1 = note('主人公改', 'アリス編集');
    staleDraft.rosterNotes.a2 = note('相棒', 'ボブ'); // reintroduced by stale tab
    staleDraft.rosterNotes.ghostNew = note('新規ゴースト', 'キャストにいない新規メモ');
    const result = await useViewerStore.getState().saveWorldManifest(staleDraft, seeded2.id, { base: baseWorld });
    ok('stale-tab world save succeeds while preserving latest cast boundary', result.ok === true,
      json(result));
    rec = await record();
    ok('orphan roster note existing before save is archived with its content',
      archiveOf(rec).some((e) => e.actorId === 'orphanOld' && e.note?.role === '孤立役' && e.note?.profile === '昔の孤立メモ'),
      json(archiveOf(rec)));
    ok('stale-tab deleted actor note is not reintroduced into world',
      !Object.hasOwn(notesOf(rec), 'a2') && !Object.hasOwn(notesOf(rec), 'ghostNew')
        && !Object.hasOwn(notesOf(rec), 'orphanOld'));
    ok('current cast note edit from draft is kept',
      notesOf(rec).a1?.role === '主人公改' && notesOf(rec).a1?.profile === 'アリス編集');
    ok('deleted actor archive entry is not duplicated by stale world save',
      archiveOf(rec).filter((e) => e.actorId === 'a2').length === 1
        && archiveOf(rec).find((e) => e.actorId === 'a2')?.actor?.name === 'ボブ',
      json(archiveOf(rec).map((e) => e.actorId)));
    ok('non-cast draft note is not applied but preserved in archive',
      archiveOf(rec).some((e) => e.actorId === 'ghostNew' && e.note?.profile === 'キャストにいない新規メモ')
        && !Object.hasOwn(notesOf(rec), 'ghostNew'));

    // saving again with the same orphan/stale notes must not duplicate archive entries
    const currentWorld = clone(ext(rec).byobuWorld);
    const draftAgain = clone(currentWorld);
    draftAgain.rosterNotes.orphanOld = note('孤立役', '昔の孤立メモ');
    draftAgain.rosterNotes.a2 = note('相棒', 'ボブ');
    const resultAgain = await useViewerStore.getState().saveWorldManifest(draftAgain, seeded2.id, { base: currentWorld });
    rec = await record();
    ok('repeated stale world save is idempotent (no archive duplicates)',
      resultAgain.ok === true
        && archiveOf(rec).filter((e) => e.actorId === 'a2').length === 1
        && archiveOf(rec).filter((e) => e.actorId === 'orphanOld').length === 1
        && archiveOf(rec).filter((e) => e.actorId === 'ghostNew').length === 1,
      json(archiveOf(rec).map((e) => e.actorId)));

    /* ---------- 3. new actor cannot reuse archived ID / inherit orphan note ---------- */
    await resetAll();
    const seeded3 = await seed(makeCard({
      cast: {
        narrator: { name: '地の文', slot: 0, voice: '' },
        a1: { name: 'アリス', slot: 1, voice: '' },
      },
      initialCast: ['a1'],
      worldNotes: {
        a1: note('主人公', 'アリス'),
        hero: note('元の英雄', '新人物に引き継いではいけない'),
      },
      archive: [
        { actorId: 'legacy', actor: { name: '旧人物', slot: 0, voice: '' }, archivedAt: 1, reason: 'actor-delete' },
      ],
    }));
    await selectWork(seeded3.id);
    const newId = await useViewerStore.getState().saveCastActor(null, {
      name: 'Hero', slot: 0, voice: '',
    });
    rec = await record();
    ok('new actor ID avoids archived ID and orphan note key',
      newId !== 'hero' && newId !== 'legacy' && Object.hasOwn(ext(rec).byobu.cast, newId)
        && !Object.hasOwn(ext(rec).byobu.cast, 'hero') && !Object.hasOwn(ext(rec).byobu.cast, 'legacy'),
      `newId=${newId}`);
    ok('new actor does not gain the orphan note for the avoided ID',
      !Object.hasOwn(notesOf(rec), newId) && notesOf(rec).hero?.role === '元の英雄');
    let explicitReuseError = '';
    try {
      await useViewerStore.getState().saveCastActor(null, {
        id: 'hero', name: 'Hero2', slot: 0, voice: '',
      });
    } catch (e) {
      explicitReuseError = e?.message ?? String(e);
    }
    ok('explicit reuse of orphan-note ID is rejected',
      /退避データまたは名簿メモ/.test(explicitReuseError), explicitReuseError);
    let explicitArchivedError = '';
    try {
      await useViewerStore.getState().saveCastActor(null, {
        id: 'legacy', name: 'Legacy', slot: 0, voice: '',
      });
    } catch (e) {
      explicitArchivedError = e?.message ?? String(e);
    }
    ok('explicit reuse of archived actor ID is rejected',
      /退避データまたは名簿メモ/.test(explicitArchivedError), explicitArchivedError);

    /* ---------- 4. 64 cap before sanitize, empty notes excluded ---------- */
    // 65 meaningful cast notes -> reject before sanitize (no silent drop)
    await resetAll();
    const cast65 = { narrator: { name: '地の文', slot: 0, voice: '' } };
    const notes65 = {};
    for (let i = 0; i < 65; i += 1) {
      cast65[`c${i}`] = { name: `人物${i}`, slot: 0, voice: '' };
      notes65[`c${i}`] = note(`役${i}`, '');
    }
    const seeded65 = await seed(makeCard({
      cast: cast65,
      initialCast: [],
      worldNotes: notes65,
    }));
    await selectWork(seeded65.id);
    let capError = '';
    try {
      await useViewerStore.getState().saveWorldManifest(ext(seeded65).byobuWorld, seeded65.id);
    } catch (e) {
      capError = e?.message ?? String(e);
    }
    rec = await record();
    ok('65 meaningful roster notes rejected before sanitize truncation',
      /名簿メモは64人まで/.test(capError), capError);
    ok('failed 65-note save leaves stored notes intact (no data loss)',
      Object.keys(notesOf(rec)).length === 65);

    // 64 meaningful + 2 empty -> succeeds, empties dropped, all 64 kept
    await resetAll();
    const cast64 = { narrator: { name: '地の文', slot: 0, voice: '' } };
    const notes64 = {};
    for (let i = 0; i < 64; i += 1) {
      cast64[`c${i}`] = { name: `人物${i}`, slot: 0, voice: '' };
      notes64[`c${i}`] = note(`役${i}`, '');
    }
    notes64.__emptyA = { role: '   ', profile: '' };
    notes64.__emptyB = {};
    const seeded64 = await seed(makeCard({
      cast: cast64,
      initialCast: [],
      worldNotes: notes64,
    }));
    await selectWork(seeded64.id);
    const saved64 = await useViewerStore.getState().saveWorldManifest(
      {
        ...ext(seeded64).byobuWorld,
        rosterNotes: clone(notes64),
      },
      seeded64.id,
    );
    rec = await record();
    ok('64 meaningful notes + empty notes save succeeds (empty excluded from cap)',
      saved64.ok === true && Object.keys(notesOf(rec)).length === 64
        && !Object.hasOwn(notesOf(rec), '__emptyA') && !Object.hasOwn(notesOf(rec), '__emptyB')
        && Object.hasOwn(notesOf(rec), 'c63'),
      json(Object.keys(notesOf(rec)).length));

    // 65th archive entry rejected on delete; no data discarded
    await resetAll();
    const fullArchive = Array.from({ length: 64 }, (_, i) => ({
      actorId: `arc${i}`,
      actor: { name: `退避${i}`, slot: 0, voice: '' },
      archivedAt: 100 + i,
      reason: 'actor-delete',
    }));
    const seededFull = await seed(makeCard({
      worldNotes: { a1: note('主人公', 'アリス'), a2: note('相棒', 'ボブ') },
      archive: fullArchive,
    }));
    await selectWork(seededFull.id);
    let archiveFullError = '';
    try {
      await useViewerStore.getState().deleteCastActor('a2');
    } catch (e) {
      archiveFullError = e?.message ?? String(e);
    }
    rec = await record();
    ok('deleting into a full 64-entry archive is rejected', /上限（64件）/.test(archiveFullError), archiveFullError);
    ok('failed delete leaves actor, note, and archive untouched',
      Object.hasOwn(ext(rec).byobu.cast, 'a2') && notesOf(rec).a2?.role === '相棒'
        && archiveOf(rec).length === 64);

    /* ---------- 5. restore guards: live same-ID, stale snapshot conflict, orphan note ---------- */
    // same ID already live -> reject (wrong-person inheritance guard) and show error in UI
    await resetAll();
    const seededConflict = await seed(makeCard({
      worldNotes: { a2: note('現在のボブ', '') },
      archive: [{
        actorId: 'a2',
        actor: { name: '別のボブ', slot: 2, voice: '' },
        note: { role: '過去の役' },
        archivedAt: 10,
        reason: 'actor-delete',
      }],
    }));
    await selectWork(seededConflict.id);
    await openCastManager();
    await waitFor(() => document.querySelector('[data-cast-archive-restore="a2"]'), 'conflict archive restore button');
    document.querySelector('[data-cast-archive-restore="a2"]').click();
    await waitFor(() => {
      const alert = document.querySelector('[data-cast-manager] [role="alert"]');
      return alert && /すでに使われています/.test(alert.textContent ?? '');
    }, 'same-ID restore error shown');
    rec = await record();
    ok('restore with same actorId already in cast is refused (UI + DB)',
      ext(rec).byobu.cast.a2?.name === 'ボブ' && archiveOf(rec).length === 1
        && archiveOf(rec)[0].actor?.name === '別のボブ');
    await closeCastManager();

    // stale tab restore after another tab restored -> conflict error, DB not overwritten
    await resetAll();
    const seededRace = await seed(makeCard({
      worldNotes: { a1: note('主人公', 'アリス'), a2: note('相棒', 'ボブ') },
    }));
    await selectWork(seededRace.id);
    await useViewerStore.getState().deleteCastActor('a2');
    const staleRecord = clone(useViewerStore.getState().activeCartridge);
    await useViewerStore.getState().restoreCastArchiveEntry('a2');
    // Simulate stale tab whose store/UI still holds the pre-restore snapshot.
    useViewerStore.setState({ activeCartridge: staleRecord });
    let staleError = '';
    try {
      await useViewerStore.getState().restoreCastArchiveEntry('a2');
    } catch (e) {
      staleError = e?.message ?? String(e);
    }
    rec = await record();
    ok('stale-tab restore conflict is rejected instead of overwriting latest DB',
      /ほかの画面で作品が更新されています/.test(staleError), staleError);
    ok('DB retains the first (latest) restore result',
      Object.hasOwn(ext(rec).byobu.cast, 'a2') && archiveOf(rec).length === 0);

    // note-only orphan archive entry restore via UI (no actor data -> offstage minimal actor)
    await resetAll();
    const seededOrphan = await seed(makeCard({
      cast: {
        narrator: { name: '地の文', slot: 0, voice: '' },
        a1: { name: 'アリス', slot: 1, voice: '' },
      },
      initialCast: ['a1'],
      worldNotes: {},
      archive: [{
        actorId: 'ghost',
        note: { role: '旧役', profile: '孤立した名簿メモの内容' },
        archivedAt: 20,
        reason: 'orphan-note',
      }],
    }));
    await selectWork(seededOrphan.id);
    await openCastManager();
    await waitFor(() => document.querySelector('[data-cast-archive-entry="ghost"]'), 'orphan note archive row');
    ok('archive UI shows note-only entry with its preserved text',
      (document.querySelector('[data-cast-archive-note="ghost"]')?.textContent ?? '').includes('孤立した名簿メモの内容')
        && (document.querySelector('[data-cast-archive-entry="ghost"]')?.textContent ?? '').includes('名簿メモのみ'));
    document.querySelector('[data-cast-archive-restore="ghost"]').click();
    await waitFor(async () => {
      const r = await record();
      return r && Object.hasOwn(ext(r).byobu.cast, 'ghost');
    }, 'orphan note restored as actor');
    rec = await record();
    ok('note-only orphan restore creates offstage actor and restores note',
      ext(rec).byobu.cast.ghost?.slot === 0 && ext(rec).byobu.cast.ghost?.name === 'ghost'
        && notesOf(rec).ghost?.role === '旧役'
        && notesOf(rec).ghost?.profile === '孤立した名簿メモの内容'
        && archiveOf(rec).length === 0,
      json({ actor: ext(rec).byobu.cast.ghost, notes: notesOf(rec), archive: archiveOf(rec) }));

    // note-only archive entry attaches to an existing actor with that ID
    await resetAll();
    const seededAttach = await seed(makeCard({
      worldNotes: {},
      archive: [{
        actorId: 'a1',
        note: { role: '復元役', profile: '既存人物に戻すメモ' },
        archivedAt: 21,
        reason: 'orphan-note',
      }],
    }));
    await selectWork(seededAttach.id);
    await useViewerStore.getState().restoreCastArchiveEntry('a1');
    rec = await record();
    ok('note-only archive entry attaches to existing actor without replacing it',
      ext(rec).byobu.cast.a1?.name === 'アリス' && ext(rec).byobu.cast.a1?.voice === 'voice_a1'
        && notesOf(rec).a1?.role === '復元役' && archiveOf(rec).length === 0);

    /* ---------- r6: lossless archive, legacy ids, localized archive UI ---------- */
    await resetAll();
    const longText = '設'.repeat(20000) + 'ENDQA!';
    const legacyCast = {
      narrator: { name: '地の文', slot: 0, voice: '' },
      a1: { name: 'アリス', slot: 1, voice: '', expressions: {} },
      long: { name: '長文さん', slot: 0, voice: 'v', expressions: {}, guestProfile: longText,
        outfits: Object.fromEntries(Array.from({ length: 150 }, (_, i) => [`衣装${i}`, `o${i}.png`])) },
      constructor: { name: 'Constructor', slot: 0, voice: '', expressions: {} },
    };
    const seededLong = await seed(makeCard({ cast: legacyCast, initialCast: ['a1'], worldNotes: { constructor: note('旧ID', '残るメモ') } }));
    await selectWork(seededLong.id);
    await openCastManager();
    const deleteByUi = async (id) => {
      (await waitFor(() => document.querySelector(`[data-cast-delete="${id}"]`), 'delete ' + id)).click();
      (await waitFor(() => document.querySelector(`[data-cast-delete-confirm-ok="${id}"]`), 'confirm ' + id)).click();
      await waitFor(async () => !Object.hasOwn(ext(await record()).byobu.cast, id), 'deleted ' + id);
      await sleep(80);
    };
    await deleteByUi('long');
    await deleteByUi('constructor');
    rec = await record();
    const legacyRow = archiveOf(rec).find((e) => e.actor?.name === 'Constructor');
    ok('r6 a legacy actor with id "constructor" can be deleted by UI and keeps its memo under a new id',
      legacyRow?.actorId === 'constructor_1' && legacyRow?.note?.profile === '残るメモ', json(legacyRow));
    document.querySelector('[data-cast-archive-restore="long"]').click();
    await waitFor(async () => Object.hasOwn(ext(await record()).byobu.cast, 'long'), 'long actor restored');
    rec = await record();
    ok('r6 20,006 characters and 150 outfits survive delete -> second delete -> restore',
      ext(rec).byobu.cast.long.guestProfile === longText && Object.keys(ext(rec).byobu.cast.long.outfits).length === 150);
    await closeCastManager();

    await resetAll();
    const seededEn = await seed(makeCard({
      cast: { narrator: { name: '地の文', slot: 0, voice: '' }, a1: { name: 'Alice', slot: 1, voice: '', expressions: {} } },
      initialCast: ['a1'],
      archive: [
        { actorId: 'bob', actor: { name: 'Bob', slot: 1, voice: '', expressions: {} }, reason: 'actor-delete', archivedAt: 1,
          note: { role: 'Knight', profile: 'A calm guide。 Long text beyond the forty character capture limit.', tags: ['night'] } },
        { actorId: 'a1', note: { role: 'Hero' }, reason: 'orphan-note', archivedAt: 2 },
      ],
    }));
    await selectWork(seededEn.id);
    await openCastManager();
    const archiveBox = await waitFor(() => document.querySelector('[data-cast-archive]'), 'archive section');
    for (const lang of ['en', 'zh-CN', 'zh-TW', 'ko']) {
      setLanguage(lang, { persist: false });
      await sleep(200);
      ok(`r6 archive list has no Japanese left in ${lang}`,
        !/[\u3040-\u30ff]|退避した|役職/.test(archiveBox.textContent) && !/Restored/.test(archiveBox.textContent), archiveBox.textContent);
    }
    setLanguage('en', { persist: false });
    await sleep(150);
    ok('r6 English labels: Restore character / Role / Tags / Slot',
      ['Restore character', 'Restore roster note', 'Role: Knight', 'Tags: night', 'Slot 1', '(2)'].every((x) => archiveBox.textContent.includes(x)), archiveBox.textContent);
    // Narrow pane: the text keeps a usable width and nothing overflows sideways.
    const oldWidth = archiveBox.style.width;
    archiveBox.style.width = '300px';
    await sleep(80);
    const cards = [...archiveBox.querySelectorAll('.cast-archive-card')].map((c) => ({
      over: c.scrollWidth > c.clientWidth + 1, info: c.querySelector('.cast-archive-info').getBoundingClientRect().width }));
    ok('r6 archive cards wrap at 300px without overflow', cards.every((c) => !c.over && c.info >= 180), json(cards));
    archiveBox.style.width = oldWidth;
    const realConfirm = window.confirm;
    let asked = '';
    window.confirm = (m) => { asked = m; return false; };
    document.querySelector('[data-cast-archive-restore="a1"]').click();
    await sleep(150);
    rec = await record();
    ok('r6 a memo-only entry asks before attaching to the live actor; cancel changes nothing',
      /Alice/.test(asked) && !/[\u3040-\u30ff]/.test(asked) && archiveOf(rec).length === 2 && !notesOf(rec).a1, asked);
    window.confirm = realConfirm;
    setLanguage('ja', { persist: false });
    await closeCastManager();

    /* ---------- no external network ---------- */
    ok('no external fetch attempted during test', (window.__castArchiveFetchCalls ?? []).length === 0,
      json(window.__castArchiveFetchCalls));
  } catch (e) {
    failed.push('exception: ' + (e?.stack ?? e?.message ?? String(e)));
  }

  return { checks, failed };
}
