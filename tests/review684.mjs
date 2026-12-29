import assert from 'node:assert/strict';
import test from 'node:test';
import { canTellOfWipe, noteSharedSettingsWipe, settingsWipeGeneration } from '../src/core/browserLocalStorage.ts';
import { between } from '../src/core/mouthRim.ts';

/** Storage with room for so many characters. */
function storage(room, was = {}) {
  const data = new Map(Object.entries(was)), used = () => [...data].reduce((n, [k, v]) => n + k.length + v.length, 0);
  const st = new Proxy({ get length() { return data.size; }, getItem: (k) => data.get(k) ?? null, removeItem: (k) => { data.delete(k); },
    setItem: (k, v) => { if (used() - (data.has(k) ? k.length + data.get(k).length : 0) + k.length + v.length > room) throw new DOMException('full', 'QuotaExceededError'); data.set(k, v); } },
  { ownKeys: () => [...data.keys()], getOwnPropertyDescriptor: (_t, k) => (data.has(k) ? { configurable: true, enumerable: true, value: data.get(k) } : undefined) });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: st }); return data;
}
const big = 'x'.repeat(200);
const length = (all) => Object.entries(all).reduce((n, [k, v]) => n + k.length + v.length, 0);
test('where storage is full, the settings that are to go make room for the sign, and none is touched before', () => {
  const was = { small: 'a', one: big, two: big, other: big }, data = storage(length(was), was);
  assert.equal(canTellOfWipe(['none', 'small', 'one', 'two']), true); assert.deepEqual(Object.fromEntries(data), was); assert.equal(settingsWipeGeneration(), null, 'nobody is told yet');
  for (const key of ['small', 'one', 'two']) data.delete(key); assert.equal(noteSharedSettingsWipe(), true); assert.ok(settingsWipeGeneration());
});
test('where even that would not be enough, it is not begun; where nothing can be stored at all, it can be', () => {
  // Exactly enough, and one character short of it.
  const sign = 'byobu:setting-wipe-generation:v1'.length + 36; for (const [size, enough] of [[sign - 1, true], [sign - 2, false]]) { const was = { k: 'x'.repeat(size), other: big }, data = storage(length(was), was); assert.equal(canTellOfWipe(['k']), enough, String(size)); assert.deepEqual(Object.fromEntries(data), was); if (enough) { data.delete('k'); assert.equal(noteSharedSettingsWipe(), true); } }
  storage(9999, { small: 'a' }); assert.equal(canTellOfWipe(['small']), true); delete globalThis.localStorage; assert.equal(canTellOfWipe(['small']), true);
});
test('a mouth that is nearly round does not turn the others about', () => {
  // As measured in a drawing: a small round mouth seemed to lie at 41 degrees, the open one at -8.
  const rims = [{ x: 0.5, y: 0.25, rx: 0.012, ry: 0.004, turn: -0.1 }, { x: 0.5, y: 0.25, rx: 0.018, ry: 0.011, turn: -0.134 }, { x: 0.5, y: 0.25, rx: 0.0062, ry: 0.0041, turn: 0.72 }];
  for (let v = 0; v <= 1; v += 0.05) { const m = between(rims, [0, 1 - v, v]); m.turns.forEach((t, i) => { if (m.seen[i] > 0) assert.ok(Math.abs(m.rim.turn - t) < 0.14, `${v} ${i} ${m.rim.turn - t}`); }); }
  // One that is wide is turned with the rest of them.
  const wide = between([rims[0], null, null], [1, 0, 0]); assert.ok(Math.abs(wide.rim.turn + 0.1) < 1e-3);
});
