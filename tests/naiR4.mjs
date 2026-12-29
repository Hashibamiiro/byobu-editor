import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseNaiPng } from '../src/core/naiAppearance.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const fixture = JSON.parse(read('tests/browser/naiR4.json'));

function makePng(comment) {
  const enc = new TextEncoder();
  const sig = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const kb = enc.encode('Comment');
  const vb = enc.encode(JSON.stringify(comment));
  const data = new Uint8Array(kb.length + 1 + vb.length);
  data.set(kb, 0);
  data[kb.length] = 0;
  data.set(vb, kb.length + 1);
  const chunk = new Uint8Array(12 + data.length);
  new DataView(chunk.buffer).setUint32(0, data.length);
  chunk.set(enc.encode('tEXt'), 4);
  chunk.set(data, 8);
  const total = sig.length + chunk.length;
  const out = new Uint8Array(total);
  out.set(sig, 0);
  out.set(chunk, sig.length);
  return out;
}

test('naiR4 fixture: zero-character PNG parses base prompt with 0 characters', () => {
  const parsed = parseNaiPng(makePng(fixture.pngComments.zeroChars));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.chars.length, 0);
  assert.equal(parsed.base, 'masterpiece, empty room, blue sky, night, rain');
  assert.equal(parsed.negativeBase, 'lowres, blurry');

  const two = parseNaiPng(makePng(fixture.pngComments.twoChars));
  assert.equal(two.ok, true);
  assert.equal(two.chars.length, 2);
  assert.equal(two.chars[1].positive, 'boy, black hair, blue eyes');
});

test('naiR4: NaiStudioPanel never redirects an emptied character edit to the base prompt', () => {
  const src = read('src/components/NaiStudioPanel.tsx');
  assert.equal(src.includes("setSpliceTarget('base')"), false,
    'a zero-character replace must let the identity guard clear the target, not switch to base');
  assert.match(src, /Do not implicitly redirect a character edit to the base/);
});

test('naiR4: selected target resolves reordered chars, and rejects duplicate/unknown IDs', () => {
  const src = read('src/components/NaiStudioPanel.tsx');
  const code = src.match(/function targetIndex[^\n]+\n([\s\S]+?)\n}/);
  assert.ok(code);
  const resolve = Function('characters', 'target', code[1]);
  const a = { uid: 'auto' };
  const b = { uid: 'manual' };
  assert.equal(resolve([b, a], 'char:manual'), 0);
  assert.equal(resolve([a, b], 'char:manual'), 1);
  assert.equal(resolve([a], 'char:missing'), -1, 'unknown ID must not match');
  assert.equal(resolve([b, b], 'char:manual'), -1, 'duplicate ID must not be misapplied');
  assert.equal(resolve([a, b], 'base'), -1, 'base is not a character index');
});

test('naiR4: auto scene character UIDs are actor-stable, not order-indexed', () => {
  const src = read('src/components/ImageGenModal.tsx');
  assert.match(src, /uid:\s*`scene_char_\$\{s\.actorId\}`/,
    'auto scene character UID must depend only on the actor, so reordering keeps identity');
  assert.equal(/uid:\s*`scene_char_\$\{s\.actorId\}_\$\{idx\}`/.test(src), false,
    'order-indexed UID drops identity when summarization order changes');
});
