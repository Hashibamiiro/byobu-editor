import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { icon, manifest, pwaSwitch, worker } from '../src/pwa/build.mjs';
import { BEFORE, isAsked, isOurs, keepAsked } from '../src/pwa/asked.ts';
import { registerTranslations, t } from '../src/i18n/runtime.ts';

const read = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');

test('the worker holds the files it is given, and changes with any of them', () => {
  const how = { version: '1.2.3', on: true }, a = worker({ 'index.html': 'aa', 'assets/$&.js': 'bb' }, how), stamp = (s) => /STAMP = "(\w{16})"/.exec(s)[1];
  assert.match(a, /VERSION = "1\.2\.3"/); assert.match(a, /FILES = \{"assets\/\$&\.js":"bb","index\.html":"aa"\};/); assert.doesNotMatch(a, /__[A-Z]+__/); new Function('self', a.replace(/^self\./gm, 'self.'));
  assert.equal(stamp(a), stamp(worker({ 'assets/$&.js': 'bb', 'index.html': 'aa' }, how))); assert.notEqual(stamp(a), stamp(worker({ 'index.html': 'ab', 'assets/$&.js': 'bb' }, how))); assert.notEqual(stamp(a), stamp(worker({ 'index.html': 'aa', 'assets/$&.js': 'bb' }, { ...how, version: '1.2.4' })));
  // Turned off it takes itself away, and keeps nothing.
  const off = worker({}, { ...how, on: false }); assert.match(off, /unregister\(\)/); assert.doesNotMatch(off, /cache\.put|caches\.open\(MINE/);
  assert.deepEqual(pwaSwitch({}), JSON.parse(read('pwa/switch.json'))); assert.equal(pwaSwitch({ BYOBU_PWA: 'off' }).on, false);
});

test('the icons are pictures of the size they are said to be', () => {
  const pixel = (png, size, x, y) => { const at = png.indexOf('IDAT'), rows = inflateSync(png.subarray(at + 4, at + 4 + png.readUInt32BE(at - 4))), i = y * (size * 4 + 1) + 1 + x * 4; return [...rows.subarray(i, i + 4)]; };
  for (const [size, full] of [[192, false], [512, true]]) { const png = icon(size, full); assert.equal(png.readUInt32BE(16), size); assert.equal(png.readUInt32BE(20), size); assert.deepEqual(pixel(png, size, size / 2, size / 2), [0xba, 0xa2, 0x7b, 255]); assert.equal(pixel(png, size, 0, 0)[3], full ? 255 : 0); }
  // On GitHub Pages the root of the site is shared: nothing here may refer to it.
  const m = manifest(); assert.equal(m.id, undefined); assert.equal(m.scope, './'); for (const i of m.icons) assert.doesNotMatch(i.src, /^\//);
});

test('what is said of it is there in every language', () => {
  const words = JSON.parse(read('i18n/dict/review700.json')), source = read('components/PwaParts.tsx'); registerTranslations(words);
  for (const [, said] of source.matchAll(/'([^'\n]*[ぁ-んァ-ヶ一-龠][^'\n]*)'/g)) assert.ok(words[said], said);
  for (const key of Object.keys(words)) { for (const lang of ['en', 'zh-CN', 'zh-TW', 'ko']) { const told = t(key, ['7.0.0'], lang); assert.notEqual(told, t(key, ['7.0.0'], 'ja'), `${lang} ${key}`); assert.doesNotMatch(told, /[ぁ-んァ-ヶ]|\{\d\}/); if (key.includes('{0}')) assert.ok(told.includes('7.0.0')); } }
});

test('what was asked for holds for one folder, and goes on from 7.0.1', () => {
  const store = (first = {}, room = Infinity) => { const m = new Map(Object.entries(first)), used = () => [...m].reduce((n, [k, v]) => n + k.length + v.length, 0); return { m, getItem: (k) => m.get(k) ?? null, removeItem: (k) => void m.delete(k), setItem: (k, v) => { const had = m.get(k); m.set(k, v); if (used() > room) { if (had === undefined) m.delete(k); else m.set(k, had); throw Error('full'); } } }; };
  const A = 'https://example.test/a/', B = 'https://example.test/b/'; let st = store();
  assert.equal(isAsked(st, A), false); assert.equal(isAsked(null, A), false); assert.equal(keepAsked(st, A, true), true); assert.equal(isAsked(st, A), true); assert.equal(isAsked(st, B), false); assert.equal(keepAsked(st, A, false), true); assert.equal(isAsked(st, A), false); assert.equal(st.m.has(BEFORE), false);
  // Asked for in another folder that is still 7.0.1: it stays off here.
  st.setItem(BEFORE, 'on'); assert.equal(isAsked(st, A), false); assert.equal(isAsked(st, B), true);
  // Asked for in 7.0.1: still so, until it is turned off here, also where there is no room.
  for (const room of [Infinity, BEFORE.length + 2]) { st = store({ [BEFORE]: 'on' }, room); assert.equal(isAsked(st, A), true); assert.equal(keepAsked(st, A, true), true); assert.equal(keepAsked(st, A, false), true); assert.equal(isAsked(st, A), false); assert.equal(st.m.has(BEFORE), false); assert.ok(![...st.m.values()].includes('on')); }
  // Taken over in both folders, each goes its own way.
  st = store({ [BEFORE]: 'on' }); keepAsked(st, A, true); keepAsked(st, B, true); keepAsked(st, A, false); assert.equal(isAsked(st, A), false); assert.equal(isAsked(st, B), true);
  st = store({ [BEFORE]: 'off' }); assert.equal(isAsked(st, A), false); assert.equal(keepAsked(st, A, true), true); assert.equal(isAsked(st, A), true);
  st = store({}, 3); assert.equal(keepAsked(st, A, true), false); assert.equal(isAsked(st, A), false); assert.equal(keepAsked(null, A, true), false); assert.equal(keepAsked(null, A, false), true);
});

test('a worker of another app is known by its name', () => {
  const A = 'https://example.test/a/', sw = (name) => ({ scriptURL: new URL(name, A).href }), reg = { scope: A, installing: null, waiting: null, active: sw('sw.js') };
  assert.ok(isOurs(reg, A)); assert.ok(isOurs({ ...reg, waiting: sw('sw.js') }, A)); assert.ok(!isOurs(reg, `${A}b/`)); assert.ok(!isOurs({ ...reg, active: sw('other.js') }, A)); assert.ok(!isOurs({ ...reg, waiting: sw('other.js') }, A));
});

test('where what was kept cannot be read, the page comes from the server', async () => {
  const heard = {}, A = 'https://example.test/a/', self = { registration: { scope: A }, location: { origin: 'https://example.test' }, addEventListener: (type, fn) => { heard[type] = fn; } };
  for (const broken of ['match', 'keys']) {
    const caches = { match: async () => { if (broken === 'match') throw Error('broken'); return undefined; }, keys: async () => { throw Error('broken'); } };
    new Function('self', 'caches', 'fetch', worker({ 'index.html': 'aa', 'assets/a.js': 'bb' }, { version: '1.2.3', on: true }))(self, caches, async (r) => `from the server: ${r.url}`);
    for (const [url, mode] of [[A, 'navigate'], [`${A}assets/a.js`, 'cors']]) { let answer; heard.fetch({ request: { method: 'GET', url, mode }, respondWith: (p) => { answer = p; } }); assert.equal(await answer, `from the server: ${url}`); }
  }
});
