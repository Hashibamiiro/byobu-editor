// Findings of the independent 6.4.4 reviews.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { planStructure } from '../src/core/structurePlan.ts';
import { planLineTrashArchive, planLineTrashRestore, relinkPurgedLine } from '../src/core/lineTrash.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const show = (asset) => ({ op: 'show', asset });
const cast = { a: { name: 'A', slot: 1, voice: 'v', expressions: { normal: 'a.png' } } };

/** Backdrops are handed on where possible; event pictures always stay with their line. */
class Work {
  constructor(lines) {
    this.script = { background: 'inn', cast, initialCast: ['a'], lines: lines.map((l, i) => ({ lineId: `l${i + 1}`, speaker: 'a', text: `${i + 1}`, ...structuredClone(l) })) };
    this.trash = [];
  }
  state(skip = []) { return Object.fromEntries(this.script.lines.filter((l) => !skip.includes(l.lineId)).map((l) => [l.lineId, [l.backdrop ?? null, l.art ?? null]]).sort()); }
  remove(id) {
    const i = this.script.lines.findIndex((l) => l.lineId === id), line = this.script.lines[i], next = this.script.lines[i + 1];
    const op = { kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {}, backdrop: line.backdrop ? (!next || next.backdrop?.start ? 'drop' : 'next') : undefined };
    this.trash.push({ ...planLineTrashArchive('w', this.script, i, [], op).metadata, id: `t-${id}`, created: this.trash.length + 1 });
    this.script = planStructure(this.script, i, op);
  }
  purge(id) {
    const gone = this.trash.find((r) => r.lineId === id);
    this.trash = this.trash.filter((r) => r !== gone);
    for (const r of relinkPurgedLine(gone, this.trash)) this.trash = this.trash.map((x) => (x.id === r.id ? r : x));
  }
  restore(id, slot) {
    const record = this.trash.find((r) => r.lineId === id);
    const plan = planLineTrashRestore('w', record, [], this.script, slot, [], undefined, this.trash.filter((r) => r !== record));
    this.script = plan.script;
    this.trash = this.trash.filter((r) => r !== record).map((r) => plan.trash?.find((x) => x.id === r.id) ?? r);
  }
}

test('an event picture that stayed with its line comes back, whoever else shows the same picture', () => {
  const art = { asset: 'rain', enter: 'fade' };
  const w = new Work([{}, { backdrop: { start: show('forest') }, art }, {}, { art }, {}, {}]);
  const before = w.state(['l3']);
  w.remove('l2'); w.remove('l3'); w.purge('l3'); w.restore('l2', w.script.lines.length);
  assert.deepEqual(w.state(), before);
  // The same without anything in between, side by side.
  const near = new Work([{}, { art }, { art }, {}]), all = near.state();
  near.remove('l2'); near.restore('l2', 1);
  assert.deepEqual(near.state(), all);
});

test('backdrops and event pictures survive any mix of deleting, emptying and restoring', () => {
  let s = 5; const pick = (n) => { s = (s * 16807) % 2147483647; return s % n; };
  let purged = 0;
  for (let round = 0; round < 3000; round += 1) {
    const lines = Array.from({ length: 7 }, () => {
      const start = pick(3) === 0 && show(['forest', 'rain'][pick(2)]), end = pick(3) === 0 && show(['forest', 'rain'][pick(2)]);
      return { ...(start || end ? { backdrop: { ...(start && { start }), ...(end && { end }) } } : {}), ...(pick(2) ? { art: { asset: ['x', 'y'][pick(2)], enter: 'fade' } } : {}) };
    });
    const w = new Work(lines), whole = w.state(), log = [], gone = [];
    const ids = ['l1', 'l2', 'l3', 'l4', 'l5', 'l6', 'l7'].sort(() => pick(3) - 1).slice(0, 2 + pick(4));
    for (const id of ids) { log.push(id); w.remove(id); }
    for (const id of [...ids].sort(() => pick(3) - 1)) {
      // Emptying a line with its own cue would leave that cue with the next line, as chosen.
      if (gone.length < ids.length - 1 && !lines[id[1] - 1].backdrop && pick(2)) { w.purge(id); gone.push(id); purged += 1; log.push(['purge', id]); } else { const slot = pick(w.script.lines.length + 1); w.restore(id, slot); log.push([id, slot]); }
    }
    assert.deepEqual(w.state(), Object.fromEntries(Object.entries(whole).filter(([id]) => !gone.includes(id))), JSON.stringify({ lines, log }));
  }
  assert.ok(purged > 500);
});

test('a record from before the hand-over was noted still guesses, and never doubles a picture', () => {
  const art = { asset: 'rain' };
  const w = new Work([{}, { art }, {}, {}]);
  w.remove('l2'); delete w.trash[0].transferredCg; delete w.trash[0].transferredCast;
  w.script.lines[1].art = { ...art };
  w.restore('l2', 1);
  assert.equal(w.script.lines.filter((l) => l.art).length, 1);
});

test('the delete dialog explains the present rule in every language', () => {
  const dialog = read('src/components/LeftPane/StructureDialog.tsx');
  const text = dialog.match(/<small>(次の行へ引き継いだ背景は[^<]+)<\/small>/)[1];
  assert.doesNotMatch(text, /元の位置/);
  assert.equal(JSON.parse(read('src/i18n/dict/review642.json'))[text]?.length, 4);
});

test('no name of another work is left, short ones included', () => {
  const short = /(?<![ァ-ヶー])(?:アラ|ナリ|ソイ|ミレ)(?![ァ-ヶー])|\b(?:ara|nari)\b/;
  for (const f of readdirSync(new URL('../src/', import.meta.url), { recursive: true }).map(String).filter((n) => /\.(?:tsx?|json)$/.test(n))) {
    assert.doesNotMatch(read('src/' + f.replaceAll('\\', '/')), short, f);
  }
});
