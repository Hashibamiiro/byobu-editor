// Findings of the independent 6.4.5 reviews.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { planStructure } from '../src/core/structurePlan.ts';
import { planLineTrashArchive, planLineTrashRestore } from '../src/core/lineTrash.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const del = { kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {} };

/** L2 has its own picture; another picture is held from L4 to L6. */
function parked() {
  let script = { background: 'base', cast: { a: { name: 'A', slot: 1, voice: 'v', expressions: { normal: 'a.png' } } }, initialCast: ['a'],
    lines: Array.from({ length: 6 }, (_, i) => ({ lineId: `L${i + 1}`, speaker: 'a', text: `line${i + 1}` })) };
  script.lines[1].art = { asset: 'rain', enter: 'fade' };
  script.lines[3].art = { asset: 'base', endLine: 6, enter: 'fade' };
  const record = { ...planLineTrashArchive('w', script, 1, [], del).metadata, id: 't2', created: 1 };
  for (const id of ['L2', 'L1', 'L3']) script = planStructure(script, script.lines.findIndex((l) => l.lineId === id), del);
  return { script, record };
}

test('a line is not restored into a held picture by silently dropping its own', () => {
  const { script, record } = parked();
  const before = structuredClone({ script, record });
  let message = '';
  try { planLineTrashRestore('w', record, [], script, 1, []); } catch (e) { message = e.message; }
  assert.match(message, /1〜3行目のCGと重なります/);
  assert.deepEqual({ script, record }, before, 'nothing changes, so it can be tried again');
  const back = planLineTrashRestore('w', record, [], script, 0, []).script;
  assert.deepEqual(back.lines[0].art, { asset: 'rain', enter: 'fade' });
  assert.deepEqual(back.lines[1].art, { asset: 'base', enter: 'fade', endLine: 4 });
  // The end of the script is always possible.
  assert.equal(planLineTrashRestore('w', record, [], script, 3, []).script.lines[3].art.asset, 'rain');
  const key = message.replace('1〜3', '{0}');
  assert.equal(JSON.parse(read('src/i18n/dict/review643.json'))[key]?.length, 4);
});

test('a line without a picture still goes anywhere', () => {
  const { script, record } = parked();
  delete record.line.art;
  assert.equal(planLineTrashRestore('w', record, [], script, 1, []).script.lines.length, 4);
});

test('the development server knows every package before the first page', () => {
  // Found late, one of them makes the server reload the page in the middle of a test.
  assert.match(read('vite.config.ts'), /optimizeDeps: \{ include: \['wasmoon'\] \}/);
});
