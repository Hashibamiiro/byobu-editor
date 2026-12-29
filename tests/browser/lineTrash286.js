// Isolated browser checks for durable deleted-line archive (localhost:4184, fresh profile).
import { db } from '/src/db/database.ts';
import {
  archiveDeletedLine,
  listDeletedLines,
  restoreDeletedLine,
  purgeDeletedLine,
} from '/src/core/lineTrash.ts';
import { planStructure } from '/src/core/structurePlan.ts';
import { planStructureAudioRows, validateStructureAudioRows } from '/src/core/structureAudio.ts';

const ENC = new TextEncoder();
const DEC = new TextDecoder();
const checks = [];
const failed = [];
function ok(name, cond, detail = '') {
  if (cond) checks.push(name);
  else failed.push(detail ? `${name}: ${detail}` : name);
}
const bytes = (buf) => [...new Uint8Array(buf)];

function fixture() {
  return {
    cast: {
      narrator: { name: '語り', slot: 0, voice: 'vn' },
      a: { name: 'A', slot: 1, voice: 'va', expressions: { normal: 'a_normal', smile: 'a_smile' } },
      b: { name: 'B', slot: 2, voice: 'vb', expressions: { normal: 'b_normal' } },
      c: { name: 'C', slot: 3, voice: 'vc', expressions: { normal: 'c_normal' } },
    },
    initialCast: ['a'],
    lines: [
      { lineId: 'l0', speaker: 'narrator', text: 'zero', audioParts: ['embedded0'] },
      {
        lineId: 'l1', speaker: 'a', text: 'one', audioParts: ['embedded1'],
        enter: ['b'], reaction: { b: 'normal' },
        art: { asset: 'cg1', endLine: 3, enter: 'fade' },
        voiceReview: { originalText: 'one', status: 'keep', reviewedText: 'one' },
      },
      { lineId: 'l2', speaker: 'b', text: 'two' },
      { lineId: 'l3', speaker: 'a', text: 'three' },
      { lineId: 'l4', speaker: 'b', text: 'four' },
    ],
    book: {
      base: { zoom: 100 },
      scenes: { 1: { zoom: 110 } },
      lines: { 1: { zoom: 130 } },
    },
    sounds: [
      { id: 'bgm', kind: 'bgm', asset: 'music', start: 1, end: 5, volume: 20, loop: true, enabled: true },
      { id: 'se1', kind: 'se', asset: 'bell', start: 2, end: 2, volume: 30, loop: false, enabled: true },
    ],
  };
}

const take = (id, line) => ({
  id, line, voice: 'va', text: 't-' + id, seed: 1, seconds: 0.5, createdAt: 100,
});

function rowsFor(owner) {
  const t0 = take('t0', 0);
  const t1 = take('t1', 1);
  const t2 = take('t2', 1);
  const t3 = take('t3', 4);
  return [
    { owner, key: 'enabled', data: new ArrayBuffer(0) },
    { owner, key: 'take:' + JSON.stringify(t0), data: new Uint8Array([9]).buffer },
    { owner, key: 'take:' + JSON.stringify(t1), data: new Uint8Array([1, 2, 3]).buffer },
    { owner, key: 'take:' + JSON.stringify(t2), data: new Uint8Array([4, 5]).buffer },
    { owner, key: 'take:' + JSON.stringify(t3), data: new Uint8Array([6, 7]).buffer },
    { owner, key: 'choice:0', data: ENC.encode('t0').buffer },
    { owner, key: 'choice:1', data: ENC.encode('t1').buffer },
    { owner, key: 'choice:4', data: ENC.encode('t3').buffer },
    { owner, key: 'note:t0', data: ENC.encode('memo0').buffer },
    { owner, key: 'note:t1', data: ENC.encode('memo1').buffer },
    { owner, key: 'note:t2', data: ENC.encode('memo2').buffer },
    { owner, key: 'note:t3', data: ENC.encode('memo3').buffer },
    { owner, key: 'cache-chunk', data: new Uint8Array([8, 8]).buffer },
  ];
}

async function cleanupOwner(owner) {
  const trash = await db.lineTrash.where('owner').equals(owner).toArray();
  for (const row of trash) await db.lineTrashAudio.where('trashId').equals(row.id).delete();
  await db.lineTrash.where('owner').equals(owner).delete();
  await db.audio.where('owner').equals(owner).delete();
  await db.assets.where('cartridgeId').equals(owner).delete();
}

async function putRows(rows) {
  await db.audio.bulkPut(rows.map((row) => ({ owner: row.owner, key: row.key, data: row.data })));
}

const DELETE_DROP = {
  kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop',
  sounds: { se1: 'drop' },
};

export async function exercise() {
  const tag = String(Date.now()).slice(-7);
  const owners = [];
  try {
    ok('db v4 tables exist', db.verno >= 4 && !!db.lineTrash && !!db.lineTrashAudio
      && typeof db.lineTrash.where === 'function' && typeof db.lineTrashAudio.where === 'function',
      `verno=${db.verno}`);

    /* ---------- archive / list / restore basic flow ---------- */
    const owner = `archive286-a-${tag}`;
    owners.push(owner);
    await cleanupOwner(owner);
    const script = fixture();
    const rows = rowsFor(owner);
    await putRows(rows);
    const assetBlob = new Blob([Uint8Array.of(1, 2, 3, 4)], { type: 'audio/wav' });
    await db.assets.put({ cartridgeId: owner, name: 'embedded1', mime: 'audio/wav', blob: assetBlob });
    const assetBefore = await db.assets.get([owner, 'embedded1']);
    const scriptBefore = JSON.stringify(script);
    const rowsBefore = rows.map((r) => r.key).sort();
    const dbAudioBefore = (await db.audio.where('owner').equals(owner).toArray()).map((r) => r.key).sort();

    const id = await archiveDeletedLine(owner, script, 1, rows);
    ok('archiveDeletedLine returns id', typeof id === 'string' && id.length > 0);
    ok('archive does not mutate script/rows', JSON.stringify(script) === scriptBefore
      && JSON.stringify(rows.map((r) => r.key).sort()) === JSON.stringify(rowsBefore));
    const meta = await db.lineTrash.get(id);
    ok('metadata stored', !!meta && meta.owner === owner && meta.index === 1 && meta.speaker === 'a'
      && meta.text === 'one' && meta.lineId === 'l1' && meta.prevLineId === 'l0' && meta.nextLineId === 'l2'
      && meta.takeCount === 2 && meta.memoCount === 2 && typeof meta.created === 'number');
    ok('metadata keeps full line and embedded reference', meta?.line?.audioParts?.[0] === 'embedded1'
      && meta?.line?.art?.asset === 'cg1' && meta?.line?.reaction?.b === 'normal'
      && meta?.line?.voiceReview?.status === 'keep', JSON.stringify(meta?.line));
    const storedAudio = await db.lineTrashAudio.where('trashId').equals(id).toArray();
    const storedKeys = storedAudio.map((r) => r.key).sort();
    const expectedKeys = [
      'choice:1', 'note:t1', 'note:t2',
      'take:' + JSON.stringify(take('t1', 1)),
      'take:' + JSON.stringify(take('t2', 1)),
    ].sort();
    ok('only persisted takes/choice/memos stored', JSON.stringify(storedKeys) === JSON.stringify(expectedKeys), JSON.stringify(storedKeys));
    const byStored = Object.fromEntries(storedAudio.map((r) => [r.key, r]));
    ok('stored bytes exact', JSON.stringify(bytes(byStored['take:' + JSON.stringify(take('t1', 1))].data)) === '[1,2,3]'
      && JSON.stringify(bytes(byStored['take:' + JSON.stringify(take('t2', 1))].data)) === '[4,5]'
      && DEC.decode(byStored['choice:1'].data) === 't1'
      && DEC.decode(byStored['note:t1'].data) === 'memo1'
      && DEC.decode(byStored['note:t2'].data) === 'memo2');
    ok('archive leaves db.audio and db.assets untouched', JSON.stringify(
      (await db.audio.where('owner').equals(owner).toArray()).map((r) => r.key).sort()) === JSON.stringify(dbAudioBefore)
      && (await db.assets.get([owner, 'embedded1']))?.blob?.size === assetBefore?.blob?.size
      && bytes(await (await db.assets.get([owner, 'embedded1'])).blob.arrayBuffer()).join(',') === '1,2,3,4');

    const listNoScript = await listDeletedLines(owner);
    ok('list returns one summary with exact fields', listNoScript.length === 1
      && listNoScript[0].id === id && listNoScript[0].index === 1 && listNoScript[0].speaker === 'a'
      && listNoScript[0].text === 'one' && listNoScript[0].takeCount === 2 && listNoScript[0].memoCount === 2
      && typeof listNoScript[0].created === 'number'
      && JSON.stringify(Object.keys(listNoScript[0]).sort()) === JSON.stringify(['created', 'id', 'index', 'memoCount', 'speaker', 'takeCount', 'text']),
      JSON.stringify(listNoScript));
    ok('list for other owner is empty', (await listDeletedLines(`archive286-other-${tag}`)).length === 0);

    // Simulate store delete with planStructure + planStructureAudioRows.
    const afterScript = planStructure(script, 1, DELETE_DROP);
    const afterRows = planStructureAudioRows(rows, 5, { kind: 'delete', index: 1 }, owner).afterRows;
    await db.audio.where('owner').equals(owner).delete();
    await putRows(afterRows);
    const listWithScript = await listDeletedLines(owner, afterScript);
    ok('list suggests original slot from adjacent IDs', listWithScript[0]?.suggestedIndex === 1, JSON.stringify(listWithScript));

    const restored = await restoreDeletedLine(owner, id, afterScript, 1, afterRows);
    ok('restore returns new script and full rows', restored.script.lines.length === 5
      && restored.audioRows.length > 0 && Array.isArray(restored.audioRows));
    const line = restored.script.lines[1];
    ok('restore reinstates full line content', line.speaker === 'a' && line.text === 'one'
      && line.lineId === 'l1' && line.audioParts?.[0] === 'embedded1'
      && line.reaction?.b === 'normal' && line.art?.asset === 'cg1'
      && line.voiceReview?.status === 'keep', JSON.stringify(line));
    ok('restore does not steal dropped-original other line fields', restored.script.lines[2].lineId === 'l2'
      && restored.script.lines[2].speaker === 'b' && restored.script.lines[2].text === 'two');
    const parsed = validateStructureAudioRows(restored.audioRows, 5);
    ok('restore audio takes/choice/notes valid and placed', parsed.choices.get(1) === 't1'
      && [...parsed.takes.values()].filter((t) => t.line === 1).length === 2
      && parsed.notes.get('t1') === 'memo1' && parsed.notes.get('t2') === 'memo2'
      && parsed.choices.get(0) === 't0' && parsed.choices.get(4) === 't3');
    const restoredByKey = Object.fromEntries(restored.audioRows.map((r) => [r.key, r]));
    ok('restore bytes exact and nonstructural preserved', JSON.stringify(
      bytes(restoredByKey['take:' + JSON.stringify(take('t1', 1))].data)) === '[1,2,3]'
      && !!restoredByKey.enabled && !!restoredByKey['cache-chunk']);
    ok('restore removes trash metadata and bytes', (await db.lineTrash.get(id)) === undefined
      && (await db.lineTrashAudio.where('trashId').equals(id).count()) === 0);
    ok('restore errors are readable on second restore', await restoreDeletedLine(owner, id, afterScript, 1, afterRows)
      .then(() => false, (e) => /見つかりません/.test(String(e?.message ?? e))));

    /* ---------- collision-safe restore ---------- */
    const owner2 = `archive286-b-${tag}`;
    owners.push(owner2);
    await cleanupOwner(owner2);
    const script2 = fixture();
    const rows2 = rowsFor(owner2);
    const id2 = await archiveDeletedLine(owner2, script2, 1, rows2);
    const after2 = planStructure(script2, 1, DELETE_DROP);
    after2.lines[0].lineId = 'l1';
    const collisionRows = [
      { owner: owner2, key: 'take:' + JSON.stringify(take('t1', 0)), data: new Uint8Array([7]).buffer },
      { owner: owner2, key: 'choice:0', data: ENC.encode('t1').buffer },
      { owner: owner2, key: 'note:t1', data: ENC.encode('existing memo').buffer },
    ];
    const restored2 = await restoreDeletedLine(owner2, id2, after2, 1, collisionRows);
    const ids2 = restored2.script.lines.map((l) => l.lineId);
    ok('collision-safe lineId', new Set(ids2).size === ids2.length && restored2.script.lines[1].lineId !== 'l1',
      JSON.stringify(ids2));
    const parsed2 = validateStructureAudioRows(restored2.audioRows, 5);
    ok('collision-safe take id keeps existing take', parsed2.takes.get('t1')?.line === 0);
    const restoredTakes2 = [...parsed2.takes.values()].filter((t) => t.line === 1);
    const renamed = restoredTakes2.find((t) => t.text === 't-t1');
    ok('collision renamed take and remapped choice/memo', restoredTakes2.length === 2 && !!renamed
      && renamed.id !== 't1' && parsed2.choices.get(1) === renamed.id
      && parsed2.notes.get(renamed.id) === 'memo1' && parsed2.notes.get('t1') === 'existing memo');

    /* ---------- transferred effects are never stolen ---------- */
    const owner3 = `archive286-c-${tag}`;
    owners.push(owner3);
    await cleanupOwner(owner3);
    const script3 = fixture();
    const id3 = await archiveDeletedLine(owner3, script3, 1, []);
    const after3 = planStructure(script3, 1, {
      kind: 'delete', cast: 'next', cg: 'next', scene: 'next', direction: 'next',
      sounds: { se1: 'next' },
    });
    ok('fixture delete with next transferred effects', after3.lines[1].enter?.[0] === 'b'
      && after3.lines[1].art?.asset === 'cg1' && after3.book?.lines?.['1'] && after3.book?.scenes?.['1'],
      JSON.stringify({ line: after3.lines[1], book: after3.book }));
    const restored3 = await restoreDeletedLine(owner3, id3, after3, 1, []);
    const next3 = restored3.script.lines[2];
    ok('transferred effects remain on following line', next3.lineId === 'l2' && next3.enter?.[0] === 'b'
      && next3.art?.asset === 'cg1', JSON.stringify(next3));
    ok('restored line does not duplicate transferred effects', restored3.script.lines[1].enter === undefined
      && restored3.script.lines[1].art === undefined, JSON.stringify(restored3.script.lines[1]));
    ok('transferred book/sounds stay with following line', !!restored3.script.book?.lines?.['2']
      && !!restored3.script.book?.scenes?.['2']
      && restored3.script.sounds.find((t) => t.id === 'se1')?.start === 3,
      JSON.stringify({ book: restored3.script.book, sounds: restored3.script.sounds }));
    // Restoring the same archived transfer situation at a different slot must also not duplicate.
    const id4 = await archiveDeletedLine(owner3, script3, 1, []);
    const restored4 = await restoreDeletedLine(owner3, id4, after3, 4, []);
    ok('restore at another slot still does not re-add transferred effects',
      restored4.script.lines[4].lineId === 'l1'
      && restored4.script.lines[4].enter === undefined
      && restored4.script.lines[4].art === undefined,
      JSON.stringify(restored4.script.lines[4]));

    /* ---------- purge ---------- */
    const owner4 = `archive286-d-${tag}`;
    owners.push(owner4);
    await cleanupOwner(owner4);
    const script4 = fixture();
    const id5 = await archiveDeletedLine(owner4, script4, 0, rowsFor(owner4));
    ok('purge wrong owner rejected and row kept', await purgeDeletedLine('someone-else', id5)
      .then(() => false, () => true) && !!(await db.lineTrash.get(id5)));
    await purgeDeletedLine(owner4, id5);
    ok('purge removes metadata and audio', (await db.lineTrash.get(id5)) === undefined
      && (await db.lineTrashAudio.where('trashId').equals(id5).count()) === 0);

    /* ---------- caller transaction integration (nested + rollback) ---------- */
    const owner5 = `archive286-tx-${tag}`;
    owners.push(owner5);
    await cleanupOwner(owner5);
    const script5 = fixture();
    const rows5 = rowsFor(owner5);
    let nestedId = '';
    await db.transaction('rw', db.cartridges, db.audio, db.lineTrash, db.lineTrashAudio, async () => {
      nestedId = await archiveDeletedLine(owner5, script5, 1, rows5);
    });
    ok('archive joins caller store transaction', typeof nestedId === 'string'
      && !!(await db.lineTrash.get(nestedId))
      && (await db.lineTrashAudio.where('trashId').equals(nestedId).count()) === 5);
    const after5 = planStructure(script5, 1, DELETE_DROP);
    const afterRows5 = planStructureAudioRows(rows5, 5, { kind: 'delete', index: 1 }, owner5).afterRows;
    let nestedResult;
    await db.transaction('rw', db.cartridges, db.audio, db.lineTrash, db.lineTrashAudio, async () => {
      nestedResult = await restoreDeletedLine(owner5, nestedId, after5, 1, afterRows5);
    });
    ok('restore joins caller store transaction and clears trash', nestedResult?.script?.lines?.length === 5
      && (await db.lineTrash.get(nestedId)) === undefined
      && (await db.lineTrashAudio.where('trashId').equals(nestedId).count()) === 0);
    let rolledId = '';
    let aborted = false;
    try {
      await db.transaction('rw', db.cartridges, db.audio, db.lineTrash, db.lineTrashAudio, async () => {
        rolledId = await archiveDeletedLine(owner5, script5, 1, rows5);
        throw Error('store write failed');
      });
    } catch { aborted = true; }
    ok('store transaction failure rolls back archive', aborted && typeof rolledId === 'string'
      && (await db.lineTrash.get(rolledId)) === undefined
      && (await db.lineTrashAudio.where('trashId').equals(rolledId).count()) === 0);

    /* ---------- measure listing (metadata only, no audio reads) ---------- */
    const ownerList = `archive286-list-${tag}`;
    owners.push(ownerList);
    await cleanupOwner(ownerList);
    const bulkMeta = [];
    const bulkAudio = [];
    const bigLine = { lineId: '', speaker: 'a', text: 'x'.repeat(200), audioParts: ['embedded'] };
    for (let i = 0; i < 300; i += 1) {
      const tid = `list-${i}`;
      bulkMeta.push({
        id: tid, owner: ownerList, index: 2, created: 1000 + i, speaker: 'a', text: `line ${i}`,
        line: bigLine, lineId: `line-${i}`, prevLineId: 'l0', nextLineId: 'l1',
        takeCount: 1, memoCount: 1,
      });
      bulkAudio.push({ trashId: tid, owner: ownerList, key: 'take:x', data: new ArrayBuffer(1024) });
    }
    await db.lineTrash.bulkPut(bulkMeta);
    await db.lineTrashAudio.bulkPut(bulkAudio);
    let audioReads = 0;
    let spy = false;
    const table = db.lineTrashAudio;
    const savedMethods = {};
    try {
      for (const name of ['get', 'bulkGet', 'toArray', 'where', 'toCollection', 'orderBy', 'count', 'each']) {
        if (typeof table[name] !== 'function') continue;
        savedMethods[name] = table[name];
        table[name] = function (...args) { audioReads += 1; return savedMethods[name].apply(this, args); };
      }
      spy = true;
    } catch { /* fall back to timing-only check */ }
    const started = performance.now();
    const listed = await listDeletedLines(ownerList, script);
    const ms = performance.now() - started;
    for (const [name, fn] of Object.entries(savedMethods)) { try { table[name] = fn; } catch { /* ignore */ } }
    const listKeys = JSON.stringify(Object.keys(listed[0]).sort());
    const expectedListKeys = JSON.stringify(['created', 'id', 'index', 'memoCount', 'speaker', 'suggestedIndex', 'takeCount', 'text']);
    const badItems = listed.filter((item) => item.takeCount !== 1 || item.memoCount !== 1 || item.suggestedIndex !== 1);
    ok('listing returns all metadata without reading audio table', listed.length === 300
      && (!spy || audioReads === 0) && listed[0].id === 'list-299'
      && listKeys === expectedListKeys && badItems.length === 0,
      JSON.stringify({ count: listed.length, audioReads, spy, head: listed[0], ms, listKeys, expectedListKeys, bad: badItems.slice(0, 2) }));
    ok('listing 300 rows is fast', ms < 1500, `${ms.toFixed(1)}ms`);
    return {
      ok: failed.length === 0,
      checks: checks.length,
      failed,
      measure: { listingCount: listed.length, listingMs: Math.round(ms * 10) / 10, audioReads, spy },
    };
  } finally {
    for (const owner of owners) {
      try { await cleanupOwner(owner); } catch { /* best-effort cleanup */ }
    }
  }
}
