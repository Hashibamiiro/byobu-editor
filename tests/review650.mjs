// Findings of the independent 6.4.9 reviews, and the voices of a scene.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { planStructure } from '../src/core/structurePlan.ts';
import { planLineTrashArchive, planLineTrashRestore, relinkPurgedLine } from '../src/core/lineTrash.ts';
import { collectWorldAudioRefs, collectWorldImageRefs, sanitizeWorldManifest } from '../src/core/interactiveBoard.ts';
import { planWorldSave } from '../src/core/worldSave.ts';
import { mergeWorldManifests } from '../src/core/worldManifestMerge.ts';
import { stripPrivateForAudience } from '../src/core/audienceStrip.ts';
import { SCENE_VOICES, SCENE_VOICE_LABELS, resultVoice, sanitizeWorldScenes } from '../src/core/worldScene.ts';
import { assetUsages, checkReplacementTrim, tracksForAsset } from '../src/core/assetTrashModel.ts';
import { optionalImages } from '../src/core/packed.ts';
import { buildChatLog, parseChatLog } from '../src/core/chatLog.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const cast = { narrator: { name: '地の文', slot: 0, voice: 'n' }, a: { name: 'ヤンタリ', slot: 1, voice: 'v', expressions: { normal: 'a.png' } } };
const drop = { kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {} };
const next = { ...drop, cg: 'next' };
const script = (n, arts = {}) => ({ background: 'inn', cast, initialCast: ['a'],
  lines: Array.from({ length: n }, (_, i) => ({ lineId: `l${i + 1}`, speaker: 'a', text: `${i + 1}行目`, ...(arts[i + 1] ? { art: arts[i + 1] } : {}) })) });
function desk(s) {
  const trash = new Map(); let clock = 0;
  return {
    get script() { return s; }, trash,
    remove(id, how = drop) { const i = s.lines.findIndex((l) => l.lineId === id); trash.set(id, { ...planLineTrashArchive('w', s, i, [], how).metadata, id: `t-${id}`, created: clock += 1 }); s = planStructure(s, i, how); },
    restore(id, slot = s.lines.filter((l) => Number(l.lineId.slice(1)) < Number(id.slice(1))).length) {
      const r = trash.get(id); const plan = planLineTrashRestore('w', r, [], s, slot, [], undefined, [...trash.values()].filter((x) => x !== r));
      trash.delete(id); for (const row of plan.trash ?? []) trash.set(row.lineId, row); s = plan.script;
    },
    purge(id) { const r = trash.get(id); for (const row of relinkPurgedLine(r, [...trash.values()])) trash.set(row.lineId, row); trash.delete(id); },
    covers: () => s.lines.flatMap((l, i) => (l.art ? [[l.art.asset, ...s.lines.slice(i, l.art.endLine ?? i + 1).map((x) => x.lineId)].join(' ')] : [])),
  };
}

test('the first line of a CG put back somewhere else does not reach over the lines between', () => {
  for (const slot of [0, 20, 39]) {
    const d = desk(script(60, { 50: { asset: 'rain', endLine: 52 } })); d.remove('l50'); d.restore('l50', slot);
    assert.deepEqual(d.covers(), ['rain l50'], String(slot));
  }
  const home = desk(script(60, { 50: { asset: 'rain', endLine: 52 } })); home.remove('l50'); home.restore('l50');
  assert.deepEqual(home.covers(), ['rain l50 l51 l52']);
  // It covered the script to its end; its other line was moved behind new ones.
  const end = desk(script(2, { 1: { asset: 'rain', endLine: 2 } })); end.remove('l1');
  end.script.lines.unshift(...['l3', 'l4', 'l5'].map((lineId) => ({ lineId, speaker: 'a', text: lineId }))); end.restore('l1', 0);
  assert.deepEqual(end.covers(), ['rain l1']);
  // A line added right behind the place it had is within the picture, as before.
  const inner = desk(script(6, { 2: { asset: 'rain', endLine: 4 } })); inner.remove('l2');
  inner.script.lines.splice(1, 0, { lineId: 'l2.5', speaker: 'a', text: 'new' }); inner.restore('l2', 1);
  assert.deepEqual(inner.covers(), ['rain l2 l2.5 l3 l4']);
});

test('moving the left anchor away does not legitimize the gap', () => {
  const d = desk(script(10, { 8: { asset: 'rain', endLine: 9 } })); d.remove('l8');
  d.script.lines.unshift(...d.script.lines.splice(6, 1)); d.restore('l8', 2);
  assert.deepEqual(d.covers(), ['rain l8']);
});

test('at its original slot a 6.4.9 trash record still includes a new interior line', () => {
  const d = desk(script(6, { 2: { asset: 'rain', endLine: 4 } })); d.remove('l2');
  delete d.trash.get('l2').heldCg.before;
  d.script.lines.splice(1, 0, { lineId: 'added', speaker: 'a', text: 'new' }); d.restore('l2', 1);
  assert.deepEqual(d.covers(), ['rain l2 added l3 l4']);
});

test('a CG handed on twice keeps its last line, whichever line between is used up first', () => {
  for (const use of ['purge', 'restore', 'none']) {
    const d = desk(script(6, { 1: { asset: 'rain', endLine: 4 } }));
    d.remove('l4'); d.remove('l1', next); d.remove('l2', next);
    if (use !== 'none') d[use]('l2');
    d.restore('l4');
    assert.deepEqual(d.covers(), ['rain l3 l4'], use);
  }
});

/* ---------- voices ---------- */
const hand = { id: 'h', label: 'h', dock: 'right', applyMode: 'confirm', versus: true, options: [{ id: 'r', label: 'グー' }] };
const scene = (id, extra = {}) => ({ id, label: id, actor: 'a', backdrop: '', axes: [hand], ...extra });
const world = (...scenes) => ({ version: 2, axes: [], boards: [], statusItems: [], scenes });
const voices = { open: { audio: 'open.wav' }, ready: { audio: 'call.wav', endMs: 1300 }, call: { audio: 'call.wav', startMs: 1750 }, draw: { text: ' あいこ ' } };

test('the voices of a scene survive cleaning, saving, merging and a work for viewing', () => {
  const stored = world(scene('s', { voices, summary: '　{tally}だった。　', report: ' {mine} ' }));
  const base = sanitizeWorldManifest(stored); assert.deepEqual(base.scenes, stored.scenes);
  const draft = structuredClone(base); draft.scenes[0].label = 'new';
  const plan = planWorldSave({ storedWorld: stored, cast, draft, base });
  assert.deepEqual(plan.world.scenes[0], { ...stored.scenes[0], label: 'new' });
  const mine = structuredClone(base), theirs = structuredClone(base);
  mine.scenes[0].voices.leave = { text: 'またね' }; theirs.scenes[0].voices.ready.endMs = 1200;
  const m = mergeWorldManifests(base, theirs, mine); assert.ok(m.ok);
  assert.deepEqual(m.manifest.scenes[0].voices, { ...voices, ready: { audio: 'call.wav', endMs: 1200 }, leave: { text: 'またね' } });
  const card = { data: { extensions: { byobu: script(1), byobuWorld: structuredClone(stored) } } }; stripPrivateForAudience(card);
  assert.deepEqual(card.data.extensions.byobuWorld.scenes[0].voices, voices);
  // Works without voices do not get any.
  assert.equal('voices' in sanitizeWorldScenes([scene('s')])[0], false);
});

test('what cannot be a voice is left out, and nothing is cut short', () => {
  const clean = (raw) => sanitizeWorldScenes([scene('s', { voices: raw })])[0].voices;
  assert.equal(clean({ open: {}, call: { text: '  ', audio: 5 }, other: { text: 'x' }, __proto__: { draw: { text: 'x' } } }), undefined);
  assert.equal(clean([1]), undefined);
  assert.deepEqual(clean({ open: { audio: 'a', startMs: -5, endMs: 1.5 }, call: { audio: 'a', startMs: 900, endMs: 900 }, draw: { text: 'x', startMs: 9 } }), { open: { audio: 'a' }, call: { audio: 'a', startMs: 900 }, draw: { text: 'x' } });
  assert.equal(clean({ open: { text: 'あ'.repeat(500) } }).open.text.length, 500);
});

test('winning is the character\'s', () => {
  assert.deepEqual(['win', 'lose', 'draw'].map(resultVoice), ['actorLose', 'actorWin', 'draw']);
  assert.deepEqual(Object.keys(SCENE_VOICE_LABELS), [...SCENE_VOICES]);
});

test('a sound a scene uses is a sound in use', () => {
  const w = world(scene('s', { voices })); const card = { data: { extensions: { byobu: script(1), byobuWorld: w } } };
  assert.deepEqual(collectWorldAudioRefs(w).map((r) => r.asset), ['open.wav', 'call.wav', 'call.wav']);
  assert.equal(collectWorldImageRefs(w).length, 0, 'not looked for among the pictures');
  assert.deepEqual(assetUsages(card).get('call.wav'), ['場面の声（s／手を選び始めたとき）', '場面の声（s／手を出すとき）']);
  const records = ['open.wav', 'call.wav', 'spare.wav'].map((name) => ({ name, mime: 'audio/wav' }));
  assert.deepEqual(optionalImages(records, [], script(1), undefined, true, w), ['spare.wav']);
  // A replacement must reach the part that is used.
  const tracks = tracksForAsset(card, [], 'call.wav'); assert.equal(tracks.length, 2);
  assert.equal(checkReplacementTrim(1000, 0, 1000, tracks).ok, false); assert.equal(checkReplacementTrim(2500, 0, 2500, tracks).ok, true);
});

/* ---------- the rest ---------- */
test('two tabs may not exceed the limits within a scene either', () => {
  const opts = (n, from = 0) => Array.from({ length: n }, (_, i) => ({ id: `o${from + i}`, label: 'o' }));
  const axes = (n, from = 0) => Array.from({ length: n }, (_, i) => ({ id: `x${from + i}`, label: 'x', dock: 'left', applyMode: 'confirm', options: [] }));
  const put = (list) => world(scene('s', { axes: list })), one = (options) => put([{ ...axes(1)[0], options }]);
  for (const [base, a, b, ok] of [
    [put(axes(7)), put(axes(8)), put([...axes(7), ...axes(1, 50)]), false], [put(axes(6)), put(axes(7)), put([...axes(6), ...axes(1, 50)]), true],
    [one(opts(11)), one(opts(12)), one([...opts(11), ...opts(1, 50)]), false], [one(opts(20)), one(opts(20)), one(opts(20).map((o, i) => (i ? o : { ...o, label: 'new' }))), true],
  ]) {
    const m = mergeWorldManifests(base, a, b); assert.equal(m.ok, ok, JSON.stringify(m.conflicts));
    if (!ok) assert.match(m.conflicts[0].message, /上限/);
  }
});

test('a chat log that could not be opened again is not written', () => {
  const log = (depth) => { let v = 'end'; for (let i = 0; i < depth; i += 1) v = { v }; return buildChatLog({ id: 's', cartridgeId: 'w', title: 't', updatedAt: 1, fmIndex: 0, scriptstate: {}, messages: [], worldVars: { v } }, 'w'); };
  assert.ok(parseChatLog(JSON.parse(log(60))));
  assert.throws(() => log(80), /入れ子が深すぎるため、1つのファイルに保存できません/);
});

test('every new sentence has four translations, and the names in them are left alone', () => {
  const dict = Object.assign({}, ...readdirSync(new URL('../src/i18n/dict/', import.meta.url)).map((f) => JSON.parse(read('src/i18n/dict/' + f))));
  for (const [key, value] of Object.entries(JSON.parse(read('src/i18n/dict/review650.json')))) { assert.equal(value.length, 4, key); assert.ok(value.every((v) => v.trim()), key); }
  for (const label of Object.values(SCENE_VOICE_LABELS)) assert.equal(dict[label]?.length, 4, label);
  const top = read('src/components/ByobuEmpty.tsx');
  for (const key of Object.keys(dict).filter((k) => /^インストール不要|^\.charxカートリッジ/.test(k))) assert.ok(top.includes(key));
});
