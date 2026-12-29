import test from 'node:test';
import assert from 'node:assert/strict';
import {
  defaultInsertSpeaker,
  insertTargetIndex,
  structureTargetIndex,
  afterDeleteIndex,
  collectDeleteAnchors,
  defaultDeleteChoices,
  buildDeleteOp,
  previewStructure,
  probeNextAvailability,
  safeAvailableSpeakers,
} from '../src/components/LeftPane/structureModel.ts';

const CAST = {
  narrator: {name: '地の文'},
  rubi: {name: 'ルビー'},
  onyx: {name: 'オニキス'},
  cuilu: {name: 'ツイリュ'},
};

function baseScript() {
  return {
    cast: CAST,
    lines: [
      {lineId: 'l0', speaker: 'narrator', text: 'zero'},
      {
        lineId: 'l1', speaker: 'onyx', text: 'one',
        enter: ['onyx'], exit: ['rubi'], replace: {onyx: 'cuilu'},
        art: {asset: 'evening', endLine: 3},
      },
      {lineId: 'l2', speaker: 'rubi', text: 'two'},
      {lineId: 'l3', speaker: 'cuilu', text: 'three'},
    ],
    book: {
      base: {},
      scenes: {0: {changes: {}}, 1: {changes: {}}},
      lines: {1: {changes: {}}},
    },
    sounds: [
      {id: 'bgm', kind: 'bgm', asset: 'theme', start: 1, end: 4, volume: 20, loop: true, enabled: true},
      {id: 'se1', kind: 'se', asset: 'bell', start: 2, end: 2, volume: 30, loop: false, enabled: true},
      {id: 'se2', kind: 'se', asset: 'door', start: 2, end: 3, volume: 25, loop: false, enabled: true},
      {id: 'amb', kind: 'ambient', asset: 'air', start: 3, end: 4, volume: 15, loop: true, enabled: true},
      {id: 'tail', kind: 'se', asset: 'closing', start: 4, end: 4, volume: 20, loop: false, enabled: true},
    ],
  };
}

test('insert speaker defaults to same speaker when available, else narrator, only available ids', () => {
  assert.equal(defaultInsertSpeaker(['rubi', 'narrator', 'onyx'], 'rubi'), 'rubi');
  assert.equal(defaultInsertSpeaker(['narrator', 'onyx'], 'rubi'), 'narrator');
  assert.equal(defaultInsertSpeaker(['onyx', 'rubi'], 'rubi'), 'rubi');
  assert.equal(defaultInsertSpeaker(['onyx', 'cuilu'], 'rubi'), 'onyx');
  assert.equal(defaultInsertSpeaker([], 'rubi'), '');
});

test('insert/delete target indices are one-based-line safe in zero-based UI state', () => {
  assert.equal(insertTargetIndex(2, true), 2);
  assert.equal(insertTargetIndex(2, false), 3);
  assert.equal(afterDeleteIndex(2, 5), 2);
  assert.equal(afterDeleteIndex(4, 5), 3);
  assert.equal(afterDeleteIndex(0, 1), 0);
});

test('structural undo/redo target picks the inserted line or the line that followed a removal', () => {
  const before = [
    {lineId: 'a', speaker: 'a', text: '0'},
    {lineId: 'b', speaker: 'b', text: '1'},
    {lineId: 'c', speaker: 'a', text: '2'},
  ];
  const inserted = [
    before[0],
    {lineId: 'new', speaker: 'a', text: 'x'},
    before[1],
    before[2],
  ];
  assert.equal(structureTargetIndex(before, inserted, 0), 1);
  assert.equal(structureTargetIndex(inserted, before, 3), 1);
  assert.equal(structureTargetIndex([before[0], before[2]], before, 0), 1);
  assert.equal(structureTargetIndex(before, [before[0], before[2]], 0), 1);
  // Legacy lines without IDs still align by speaker/text.
  const legacy = before.map(({lineId, ...rest}) => rest);
  assert.equal(structureTargetIndex(legacy, inserted.map(({lineId, ...rest}) => rest), 0), 1);
  assert.equal(structureTargetIndex(legacy, [legacy[0], legacy[2]], 0), 1);
});

test('collectDeleteAnchors lists cast, cg, scene, direction and every sound anchored to the line', () => {
  const script = baseScript();
  const before = structuredClone(script);
  const anchors = collectDeleteAnchors(script, 1);
  assert.deepEqual(script, before, 'must not mutate input');
  assert.deepEqual(anchors.map(a => a.key), ['cast', 'cg', 'scene', 'direction', 'sound:se1', 'sound:se2']);
  const byKey = Object.fromEntries(anchors.map(a => [a.key, a]));
  assert.equal(byKey.cast.kind, 'cast');
  assert.match(byKey.cast.label, /登場/);
  assert.match(byKey.cast.detail, /オニキス/);
  assert.match(byKey.cast.detail, /ルビー/);
  assert.match(byKey.cast.detail, /ツイリュ/);
  assert.equal(byKey.cg.kind, 'cg');
  assert.match(byKey.cg.detail, /evening/);
  assert.equal(byKey.scene.kind, 'scene');
  assert.equal(byKey.direction.kind, 'direction');
  assert.equal(byKey['sound:se1'].soundId, 'se1');
  assert.match(byKey['sound:se1'].label, /効果音/);
  assert.match(byKey['sound:se1'].detail, /bell/);
  assert.match(byKey['sound:se2'].detail, /door/);
});

test('collectDeleteAnchors finds nothing on a plain line and ignores non-anchored sounds', () => {
  const script = baseScript();
  const anchors = collectDeleteAnchors(script, 2);
  assert.deepEqual(anchors.map(a => a.key), ['sound:amb']);
  assert.deepEqual(collectDeleteAnchors({cast: CAST, lines: [{speaker: 'rubi', text: 'x'}]}, 0), []);
  assert.deepEqual(collectDeleteAnchors(script, 99), []);
});

test('delete choices have no destructive default when transfer conflicts and explicit drop completes the op', () => {
  const script = baseScript();
  const anchors = collectDeleteAnchors(script, 1);
  const nextAvailable = {cast: true, cg: false, scene: true, direction: true, 'sound:se1': false, 'sound:se2': true};
  const choices = defaultDeleteChoices(anchors, nextAvailable);
  assert.equal(choices.cast, 'next');
  assert.equal(choices.cg, undefined, 'conflicting anchor must not default to drop');
  assert.equal(choices['sound:se1'], undefined, 'conflicting sound must not default to drop');
  assert.equal(choices.scene, 'next');
  assert.equal(choices.direction, 'next');
  assert.equal(choices['sound:se2'], 'next');
  assert.equal(buildDeleteOp(anchors, choices), null, 'incomplete choices cannot produce an op');

  const completed = {...choices, cg: 'drop', 'sound:se1': 'drop'};
  const op = buildDeleteOp(anchors, completed);
  assert.deepEqual(op, {
    kind: 'delete',
    cast: 'next',
    cg: 'drop',
    scene: 'next',
    direction: 'next',
    sounds: {se1: 'drop', se2: 'next'},
  });
});

test('delete op uses drop for absent anchors and omits unanchored sound ids', () => {
  const script = baseScript();
  const anchors = collectDeleteAnchors(script, 2);
  const choices = defaultDeleteChoices(anchors, {'sound:amb': 'next'});
  const op = buildDeleteOp(anchors, choices);
  assert.deepEqual(op, {
    kind: 'delete',
    cast: 'drop',
    cg: 'drop',
    scene: 'drop',
    direction: 'drop',
    sounds: {amb: 'next'},
  });
});

test('probeNextAvailability refuses transfer on the last line instead of defaulting to drop', () => {
  const script = baseScript();
  const anchors = collectDeleteAnchors(script, 3);
  assert.deepEqual(anchors.map(a => a.key), ['sound:tail']);
  const avail = probeNextAvailability(script, 3, anchors);
  assert.deepEqual(avail, {'sound:tail': false});
  const choices = defaultDeleteChoices(anchors, avail);
  assert.deepEqual(choices, {'sound:tail': undefined});
});

test('safeAvailableSpeakers and previewStructure surface backend validation errors', () => {
  const script = baseScript();
  const speakers = safeAvailableSpeakers(script, 1, false);
  assert.ok(Array.isArray(speakers));
  for (const id of speakers) assert.ok(Object.hasOwn(CAST, id));
  assert.ok(speakers.includes('narrator'));

  const ok = previewStructure(script, 1, {kind: 'insert', before: true, speaker: 'rubi', text: 'inserted'});
  assert.equal(ok.error, '');
  assert.equal(ok.next.lines.length, 5);
  assert.equal(ok.next.lines[1].speaker, 'rubi');
  assert.equal(ok.next.lines[1].text, 'inserted');

  const bad = previewStructure(script, 1, {kind: 'insert', before: false, speaker: 'ghost', text: 'x'});
  assert.equal(bad.next, null);
  assert.ok(bad.error.length > 0);
});
