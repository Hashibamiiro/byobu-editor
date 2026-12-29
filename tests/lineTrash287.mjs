import test from 'node:test';
import assert from 'node:assert/strict';
import {
  planLineTrashArchive,
  planLineTrashRestore,
} from '../src/core/lineTrash.ts';
import { archivedLineAssetRefs, validateArchivedLineReferences } from '../src/core/lineTrashRefs.ts';
import { planStructure } from '../src/core/structurePlan.ts';
import { planStructureAudioRows } from '../src/core/structureAudio.ts';
import { BACKUP_FORMAT, validateManifest } from '../src/core/backupModel.ts';

const encoder = new TextEncoder();

const scriptFixture = () => ({
  cast: {
    narrator: { name: '語り', slot: 0, voice: 'vn' },
    a: { name: 'A', slot: 1, voice: 'va', expressions: { normal: 'a_normal', smile: 'a_smile' } },
    b: { name: 'B', slot: 2, voice: 'vb', expressions: { normal: 'b_normal' } },
    b2: { name: 'B2', slot: 2, voice: 'vb2', expressions: { normal: 'b2_normal' } },
  },
  initialCast: ['a', 'b'],
  lines: [
    { lineId: 'l0', speaker: 'narrator', text: 'zero' },
    {
      lineId: 'l1', speaker: 'a', text: 'one',
      audioParts: ['voice'], detachedAudioParts: ['detached'], image: 'pic',
      enter: ['b'], exit: ['b'], replace: { b: 'b2' }, reaction: { a: 'normal' },
      art: { asset: 'cg', endLine: 3 },
    },
    { lineId: 'l2', speaker: 'b', text: 'two' },
  ],
});

const DELETE_NEXT = {
  kind: 'delete', cast: 'next', cg: 'next', scene: 'next', direction: 'next', sounds: {},
};
const DELETE_DROP = {
  kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {},
};

const take = (id, line = 1) => ({
  id, line, voice: 'va', text: 't-' + id, seed: 1, seconds: 0.5, createdAt: 100,
});
const rowsFor = (owner = 'a') => [
  { owner, key: 'take:' + JSON.stringify(take('t1', 1)), data: new Uint8Array([1, 2, 3]).buffer },
  { owner, key: 'choice:1', data: encoder.encode('t1').buffer },
  { owner, key: 'note:t1', data: encoder.encode('memo').buffer },
];

test('D2 archive records transferred cast keys and CG from the delete decision', () => {
  const script = scriptFixture();
  const plan = planLineTrashArchive('w1', script, 1, rowsFor('w1'), DELETE_NEXT);
  assert.deepEqual(plan.metadata.transferredCast, ['enter', 'exit', 'replace']);
  assert.equal(plan.metadata.transferredCg, true);
  // Line is still archived in full.
  assert.equal(plan.metadata.line.art.asset, 'cg');
  assert.deepEqual(plan.metadata.line.enter, ['b']);

  const dropped = planLineTrashArchive('w1', script, 1, [], DELETE_DROP);
  assert.deepEqual(dropped.metadata.transferredCast, []);
  assert.equal(dropped.metadata.transferredCg, false);
  // Dropped CG reference is retained on the archived line for guards/validation.
  assert.equal(dropped.metadata.line.art.asset, 'cg');
  assert.deepEqual(archivedLineAssetRefs(dropped.metadata.line), {
    audio: ['voice', 'detached'],
    image: ['pic', 'cg'],
  });

  // Legacy callers omit the decision and keep old metadata shape.
  const legacy = planLineTrashArchive('w1', script, 1, []);
  assert.equal('transferredCast' in legacy.metadata, false);
  assert.equal('transferredCg' in legacy.metadata, false);

  for (const bad of [
    null,
    'next',
    { kind: 'insert', cast: 'next', cg: 'next' },
    { cast: 1, cg: 'next' },
    { cast: 'next', cg: 'missing' },
    { cast: 'next', cg: 'next', scene: 'bad' },
    { cast: 'next', cg: 'next', sounds: [] },
    { cast: 'next', cg: 'next', sounds: { s: 'bad' } },
  ]) {
    assert.throws(() => planLineTrashArchive('w1', script, 1, [], bad), /削除の設定が不正/);
  }
});

test('D2 restore never clones recorded transferred cast/CG even after holder is removed', () => {
  const owner = 'w1';
  const script = scriptFixture();
  const rows = rowsFor(owner);
  const archive = planLineTrashArchive(owner, script, 1, rows, DELETE_NEXT);
  const metadata = { id: 'trash1', owner, created: 1, ...archive.metadata };
  const deleted = planStructure(script, 1, DELETE_NEXT);
  // Next line initially carries the transferred effects.
  assert.deepEqual(deleted.lines[1].enter, ['b']);
  assert.equal(deleted.lines[1].art.asset, 'cg');
  // Holder is later edited to remove every transferred effect, or deleted.
  delete deleted.lines[1].enter;
  delete deleted.lines[1].exit;
  delete deleted.lines[1].replace;
  delete deleted.lines[1].art;
  const deleteRows = planStructureAudioRows(rows, 3, { kind: 'delete', index: 1 }, owner).afterRows;

  const restored = planLineTrashRestore(owner, metadata, archive.audioRows, deleted, 1, deleteRows, () => 'fixed');
  const line = restored.script.lines[1];
  assert.equal(line.lineId, 'l1');
  assert.equal(line.enter, undefined, 'transferred enter is not cloned back');
  assert.equal(line.exit, undefined, 'transferred exit is not cloned back');
  assert.equal(line.replace, undefined, 'transferred replace is not cloned back');
  assert.equal(line.art, undefined, 'transferred CG is not cloned back');
  // Non-transferred reaction comes back.
  assert.deepEqual(line.reaction, { a: 'normal' });

  // Also when the holder line was removed entirely from the current script.
  const withoutHolder = structuredClone(deleted);
  withoutHolder.lines.splice(1, 1);
  const restored2 = planLineTrashRestore(owner, metadata, [], withoutHolder, 1, [], () => 'fixed');
  assert.equal(restored2.script.lines[1].enter, undefined);
  assert.equal(restored2.script.lines[1].art, undefined);
});

test('D3 validateManifest checks archived refs against owner assets MIME and cast', () => {
  const script = scriptFixture();
  const work = {
    id: 'a', name: 'W', fileName: 'a.charx', importedAt: 1, assetCount: 8,
    card: { data: { name: 'W', extensions: { byobu: script } } },
  };
  const assets = [
    { cartridgeId: 'a', name: 'voice', mime: 'audio/wav', path: 'assets/0' },
    { cartridgeId: 'a', name: 'detached', mime: 'audio/wav', path: 'assets/1' },
    { cartridgeId: 'a', name: 'pic', mime: 'image/png', path: 'assets/2' },
    { cartridgeId: 'a', name: 'cg', mime: 'image/png', path: 'assets/3' },
    { cartridgeId: 'a', name: 'a_normal', mime: 'image/png', path: 'assets/4' },
    { cartridgeId: 'a', name: 'a_smile', mime: 'image/png', path: 'assets/5' },
    { cartridgeId: 'a', name: 'b_normal', mime: 'image/png', path: 'assets/6' },
    { cartridgeId: 'a', name: 'b2_normal', mime: 'image/png', path: 'assets/7' },
  ];
  const lineRow = (extra = {}) => ({
    id: 'lt1', owner: 'a', index: 1, created: 200, speaker: 'a', text: 'one',
    line: structuredClone(script.lines[1]),
    lineId: 'l1', prevLineId: 'l0', nextLineId: 'l2',
    takeCount: 1, memoCount: 1,
    ...extra,
  });
  const audioRows = [
    { trashId: 'lt1', owner: 'a', key: 'take:' + JSON.stringify(take('t1', 1)), size: 3, path: 'lineTrashAudio/0' },
    { trashId: 'lt1', owner: 'a', key: 'choice:1', size: 2, path: 'lineTrashAudio/1' },
    { trashId: 'lt1', owner: 'a', key: 'note:t1', size: 4, path: 'lineTrashAudio/2' },
  ];
  const manifest = (extra = {}) => ({
    format: BACKUP_FORMAT, version: 3, exportedAt: '2026-12-18T00:00:00.000Z',
    kind: 'full', scope: 'complete', audio: [],
    cartridges: [work], assets, sessions: [], prefs: [],
    includeLineTrash: true, lineTrash: [lineRow()], lineTrashAudio: audioRows,
    ...extra,
  });
  validateManifest(manifest());
  validateManifest(manifest({
    includeLineTrash: true,
    lineTrash: [lineRow({
      index: 3, takeCount: 0, memoCount: 0,
      line: { ...structuredClone(script.lines[1]), art: { asset: 'cg', endLine: 4 } },
    })],
    lineTrashAudio: [],
  }));
  validateManifest(manifest({ lineTrash: [lineRow({ transferredCast: ['enter', 'exit'], transferredCg: true })] }));

  const lineWith = (patch) => lineRow({ line: { ...structuredClone(script.lines[1]), ...patch } });
  const badManifests = [
    ['missing audioParts', manifest({ lineTrash: [lineWith({ audioParts: ['missing'] })] })],
    ['audioParts wrong MIME', manifest({ lineTrash: [lineWith({ audioParts: ['pic'] })] })],
    ['missing detached', manifest({ lineTrash: [lineWith({ detachedAudioParts: ['missing'] })] })],
    ['detached wrong MIME', manifest({ lineTrash: [lineWith({ detachedAudioParts: ['cg'] })] })],
    ['missing image', manifest({ lineTrash: [lineWith({ image: 'missing' })] })],
    ['image wrong MIME', manifest({ lineTrash: [lineWith({ image: 'voice' })] })],
    ['missing art', manifest({ lineTrash: [lineWith({ art: { asset: 'missing' } })] })],
    ['art wrong MIME', manifest({ lineTrash: [lineWith({ art: { asset: 'voice' } })] })],
    ['unknown enter cast', manifest({ lineTrash: [lineWith({ enter: ['ghost'] })] })],
    ['unknown exit cast', manifest({ lineTrash: [lineWith({ exit: ['ghost'] })] })],
    ['unknown replace cast', manifest({ lineTrash: [lineWith({ replace: { ghost: 'a' } })] })],
    ['replace slot mismatch', manifest({ lineTrash: [lineWith({ replace: { b: 'a' } })] })],
    ['unknown reaction cast', manifest({ lineTrash: [lineWith({ reaction: { ghost: 'normal' } })] })],
    ['unknown reaction expression', manifest({ lineTrash: [lineWith({ reaction: { a: 'ghost' } })] })],
    ['index beyond script lines', manifest({
      includeLineTrash: true,
      lineTrash: [lineRow({ index: 4, takeCount: 0, memoCount: 0 })],
      lineTrashAudio: [],
    })],
    ['bad transferredCast key', manifest({ lineTrash: [lineRow({ transferredCast: ['speaker'] })] })],
    ['duplicate transferredCast', manifest({ lineTrash: [lineRow({ transferredCast: ['enter', 'enter'] })] })],
    ['non-boolean transferredCg', manifest({ lineTrash: [lineRow({ transferredCg: 'yes' })] })],
  ];
  for (const [label, value] of badManifests) {
    assert.throws(() => validateManifest(value), /削除した行/, label);
  }
});

test('D3 helper rejects owner asset/cast references directly', () => {
  const script = scriptFixture();
  const mimes = new Map([
    ['voice', 'audio/wav'], ['detached', 'audio/wav'],
    ['pic', 'image/png'], ['cg', 'image/png'],
    ['a_normal', 'image/png'], ['a_smile', 'image/png'],
    ['b_normal', 'image/png'], ['b2_normal', 'image/png'],
  ]);
  const validate = (line, cast = script.cast) => validateArchivedLineReferences({
    line, cast, mimeOf: (name) => mimes.get(name),
  });
  validate(script.lines[1]);
  assert.throws(() => validate({ ...script.lines[1], audioParts: ['pic'] }), /音声素材ではありません/);
  assert.throws(() => validate({ ...script.lines[1], art: { asset: 'voice' } }), /画像素材ではありません/);
  assert.throws(() => validate({ ...script.lines[1], speaker: 'ghost' }), /話者/);
  assert.throws(() => validate({ ...script.lines[1], enter: ['ghost'] }), /登場/);
});
