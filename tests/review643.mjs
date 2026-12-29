// Findings of the independent 6.4.2 reviews.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { planStructure } from '../src/core/structurePlan.ts';
import { planLineTrashArchive, planLineTrashRestore } from '../src/core/lineTrash.ts';
import { filterRosterNotesForCast, replayWorldStateWithManual, missingWorldImage } from '../src/core/interactiveBoard.ts';
import { smoothLoopBuffer } from '../src/core/soundLoop.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const show = (asset, extra = {}) => ({ op: 'show', asset, ...extra });
const cast = { a: { name: 'A', slot: 1, voice: 'v', expressions: { normal: 'a.png' } } };
const script = (...cues) => ({ background: 'inn', cast, initialCast: ['a'],
  lines: cues.map((backdrop, i) => ({ lineId: `l${i + 1}`, speaker: 'a', text: `${i + 1}`, ...(backdrop ? { backdrop } : {}) })) });
const del = (backdrop) => ({ kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {}, backdrop });
const picture = (s) => s.lines.map((l) => [l.lineId, l.backdrop ?? null]);

/** The trash as the store keeps it, without a database. */
class Work {
  constructor(s) { this.script = s; this.trash = []; }
  at(id) { return this.script.lines.findIndex((l) => l.lineId === id); }
  remove(id, choice = 'next') {
    const i = this.at(id), op = del(this.script.lines[i].backdrop ? choice : undefined);
    this.trash.push({ ...planLineTrashArchive('w', this.script, i, [], op).metadata, id: `t-${id}`, created: this.trash.length + 1 });
    this.script = planStructure(this.script, i, op);
  }
  restore(id, slot) {
    const record = this.trash.find((r) => r.lineId === id);
    const plan = planLineTrashRestore('w', record, [], this.script, slot, [], undefined, this.trash.filter((r) => r !== record));
    this.script = plan.script;
    this.trash = this.trash.filter((r) => r !== record).map((r) => plan.trash?.find((x) => x.id === r.id) ?? r);
  }
}

test('lines deleted one after another come back unchanged in either order', () => {
  for (const first of [{ start: show('forest', { fx: 'fade', ms: 500 }) }, { start: show('rain'), end: show('forest') }]) {
    for (const second of [undefined, { end: show('sea') }]) {
      for (const choice of ['next', 'drop']) {
        for (const order of [['l2', 'l3'], ['l3', 'l2']]) {
          const w = new Work(script(undefined, first, second, undefined)), before = picture(w.script);
          w.remove('l2'); w.remove('l3', choice);
          for (const id of order) w.restore(id, id === 'l3' && order[0] === 'l2' ? 2 : 1);
          assert.deepEqual(picture(w.script), before, JSON.stringify({ first, second, choice, order }));
        }
      }
    }
  }
  const w = new Work(script(undefined, { start: show('forest') }, undefined, undefined, undefined)), before = picture(w.script);
  for (const id of ['l2', 'l3', 'l4']) w.remove(id);
  w.restore('l2', 1);
  assert.deepEqual(picture(w.script), [['l1', null], ['l2', { start: show('forest') }], ['l5', null]]);
  w.restore('l3', 2); w.restore('l4', 3);
  assert.deepEqual(picture(w.script), before);
});

test('an edited line in the trash keeps what its author gave it', () => {
  const w = new Work(script(undefined, { start: show('forest') }, undefined, undefined));
  w.remove('l2');
  w.script.lines[1].backdrop = { start: show('sea') };
  w.remove('l3', 'drop'); w.restore('l2', 1); w.restore('l3', 2);
  assert.deepEqual(picture(w.script), [['l1', null], ['l2', { start: show('forest') }], ['l3', { start: show('sea') }], ['l4', null]]);
});

test('a record from an older version never removes a cue that may be the author\'s own', () => {
  for (const mine of [{ start: show('forest') }, { start: show('rain'), end: show('forest') }]) {
    const s = script(undefined, mine, { start: show('forest') }, undefined);
    const { metadata } = planLineTrashArchive('w', s, 1, [], del('next'));
    metadata.transferredBackdrop = true; delete metadata.backdropTransferProof;
    const back = planLineTrashRestore('w', metadata, [], planStructure(s, 1, del('next')), 1, []).script;
    assert.deepEqual(picture(back), picture(s));
  }
});

test('the proof survives a production backup and a broken one is refused', () => {
  const backup = read('src/core/backup.ts');
  assert.ok((backup.match(/backdropTransferProof/g) ?? []).length >= 9, 'export, split parts and both restore paths');
  const s = script(undefined, { start: show('forest') }, undefined);
  const { metadata } = planLineTrashArchive('w', s, 1, [], del('next'));
  assert.equal(metadata.backdropTransferProof, 'verified-next-v1');
  for (const bad of [{ backdropTransferProof: 'x' }, { transferredBackdrop: false }, { nextLineId: undefined }]) {
    assert.throws(() => planLineTrashRestore('w', { ...metadata, ...bad }, [], planStructure(s, 1, del('next')), 1, []), /ごみ箱/);
  }
});

test('a place sent without its picture is replayed from the message', () => {
  const world = { version: 2, axes: [], statusItems: [], boards: [{ id: 'map', label: '地図', pins: [{ id: 'woods', label: '森', x: 1, y: 1 }, { id: 'inn', label: '宿', x: 2, y: 2 }] }] };
  const user = { id: 'u', role: 'user', data: '森へ', locationId: 'woods' };
  assert.equal(replayWorldStateWithManual(world, [user, { id: 'c', role: 'char', data: 'はい' }]).location, 'woods');
  assert.equal(replayWorldStateWithManual(world, [user, { id: 'c', role: 'char', data: 'x', stageSnapshots: [{ location: 'inn' }] }]).location, 'inn');
  assert.equal(replayWorldStateWithManual(world, [{ ...user, locationId: 'gone' }]).location, null);
});

test('every image a board uses is checked before the audience edition is written', () => {
  const pin = (extra) => ({ version: 2, axes: [], statusItems: [], boards: [{ id: 'map', label: '地図', pins: [{ id: 'w', label: '森', x: 1, y: 1 }], ...extra }] });
  const cases = [
    [pin({ backgroundImage: 'x' }), /ボード背景（地図）/],
    [pin({ pins: [{ id: 'w', label: '森', x: 1, y: 1, previewImage: 'x' }] }), /ピン画像（地図／森）/],
    [pin({ kind: 'cards', pins: [], cards: [{ id: 'c', title: '鍵', image: 'x' }] }), /カード画像（地図／鍵）/],
    [{ version: 2, boards: [], statusItems: [], axes: [{ id: 't', label: '時間', options: [{ id: 'n', label: '夜', image: 'x' }] }] }, /軸画像（時間／夜）/],
  ];
  for (const [world, label] of cases) {
    assert.match(missingWorldImage(world, () => false) ?? '', label);
    assert.equal(missingWorldImage(world, (n) => n === 'x'), null);
    assert.equal(missingWorldImage(world, (n) => n === 'x_02'), null, 'numbered variants are what the screen shows');
  }
  const stage = pin({ pins: [{ id: 'w', label: '森', x: 1, y: 1, stageBackdrop: show('x') }] });
  assert.match(missingWorldImage(stage, (n) => n === 'x_02') ?? '', /舞台背景/, 'stage backdrops are matched by exact name');
});

test('the memo under the exact id is the one shown for editing', () => {
  for (const notes of [{ a: { role: 'own' }, ' a ': { role: 'other' } }, { ' a ': { role: 'other' }, a: { role: 'own' } }]) {
    assert.deepEqual(filterRosterNotesForCast(notes, ['a']), { a: { role: 'own' } });
  }
  assert.deepEqual(filterRosterNotesForCast({ ' a ': { role: 'only' } }, ['a']), { a: { role: 'only' } });
});

class FakeBuffer {
  constructor({ numberOfChannels, length, sampleRate }) {
    Object.assign(this, { numberOfChannels, length, sampleRate, duration: length / sampleRate });
    this.data = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
  }
  getChannelData(i) { return this.data[i]; }
}
test('a smoothed loop copies only the part it plays and keeps a steady tone level', () => {
  const src = new FakeBuffer({ numberOfChannels: 1, length: 60000, sampleRate: 1000 });
  src.data[0].forEach((_, i) => { src.data[0][i] = Math.sin((i * 2 * Math.PI) / 50); });
  const out = smoothLoopBuffer(src, 50, 55, FakeBuffer);
  assert.equal(out.buffer.length, 5000);
  assert.deepEqual([out.from, out.loopStart, out.loopEnd], [0, 1.25, 5]);
  const rms = (a, b) => Math.sqrt(out.buffer.data[0].subarray(a, b).reduce((n, v) => n + v * v, 0) / (b - a));
  assert.ok(Math.abs(rms(4000, 4750) / rms(0, 3500) - 1) < 0.03, `${rms(4000, 4750)} / ${rms(0, 3500)}`);
});

test('texts added in 6.4.3 exist in every language', () => {
  const dict = JSON.parse(read('src/i18n/dict/review643.json'));
  assert.ok(Object.keys(dict).length >= 6);
  for (const [key, texts] of Object.entries(dict)) {
    assert.equal(texts.length, 4, key);
    texts.forEach((s) => assert.doesNotMatch(s, /[\u3041-\u3096\u30a1-\u30fa]/, key));
  }
});
