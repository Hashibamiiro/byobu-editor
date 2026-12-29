// Findings of the independent 6.4.8 reviews.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { planStructure } from '../src/core/structurePlan.ts';
import { planLineTrashArchive, planLineTrashRestore, relinkPurgedLine } from '../src/core/lineTrash.ts';
import { sanitizeWorldManifest, missingWorldImage } from '../src/core/interactiveBoard.ts';
import { planWorldSave } from '../src/core/worldSave.ts';
import { mergeWorldManifests } from '../src/core/worldManifestMerge.ts';
import { stripPrivateForAudience } from '../src/core/audienceStrip.ts';
import { isGameHand, reportResult, sanitizeWorldScenes, sceneReport } from '../src/core/worldScene.ts';
import { appearanceAt } from '../src/core/appearance.ts';
import { retrieveMemoryChunks } from '../src/core/longTermMemory.ts';
import { buildChatLog, parseChatLog } from '../src/core/chatLog.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const cast = { narrator: { name: '地の文', slot: 0, voice: 'n' }, a: { name: 'ヤンタリ', slot: 1, voice: 'v', expressions: { normal: 'a.png' } } };
const drop = { kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {} };
const script = (n, arts = {}) => ({ background: 'inn', cast, initialCast: ['a'],
  lines: Array.from({ length: n }, (_, i) => ({ lineId: `l${i + 1}`, speaker: 'a', text: `${i + 1}行目`, ...(arts[i + 1] ? { art: arts[i + 1] } : {}) })) });

/** A script and its trash, as the store keeps them. */
function desk(s) {
  const trash = new Map(); let clock = 0;
  const d = {
    get script() { return s; }, trash,
    remove(id, how = drop) { const i = s.lines.findIndex((l) => l.lineId === id); trash.set(id, { ...planLineTrashArchive('w', s, i, [], how).metadata, id: `t-${id}`, created: clock += 1 }); s = planStructure(s, i, how); },
    restore(id, slot = s.lines.filter((l) => Number(l.lineId.slice(1)) < Number(id.slice(1))).length) {
      const r = trash.get(id);
      const plan = planLineTrashRestore('w', r, [], s, slot, [], undefined, [...trash.values()].filter((x) => x !== r));
      trash.delete(id);
      for (const row of plan.trash ?? []) trash.set(row.lineId, row);
      s = plan.script;
    },
    purge(id) { const r = trash.get(id); for (const row of relinkPurgedLine(r, [...trash.values()])) trash.set(row.lineId, row); trash.delete(id); },
    insert(at, id) { s = planStructure(s, at, { kind: 'insert', before: true, speaker: 'a', text: 'new' }); s.lines[at].lineId = id; },
    /** The lines each picture covers. */
    covers: () => s.lines.flatMap((l, i) => (l.art ? [[l.art.asset, ...s.lines.slice(i, l.art.endLine ?? i + 1).map((x) => x.lineId)].join(' ')] : [])),
  };
  return d;
}
const orders = (list) => (list.length < 2 ? [list] : list.flatMap((x, i) => orders(list.filter((_, j) => j !== i)).map((rest) => [x, ...rest])));
const subsets = (list) => list.reduce((all, x) => [...all, ...all.map((s) => [...s, x])], [[]]).filter((s) => s.length);

test('a CG covers the same lines again, whatever was deleted and restored in whatever order', () => {
  let cases = 0;
  for (const gone of subsets(['l2', 'l3', 'l4', 'l5'])) for (const out of orders(gone)) for (const back of orders(gone)) {
    const d = desk(script(7, { 2: { asset: 'rain', endLine: 4 } }));
    for (const id of out) d.remove(id);
    for (const id of back) d.restore(id);
    assert.deepEqual(d.covers(), ['rain l2 l3 l4'], `${out} / ${back}`); cases += 1;
  }
  assert.ok(cases > 600);
});

test('a line emptied from the trash does not cut off the others', () => {
  for (const gone of subsets(['l2', 'l3', 'l4'])) for (const out of orders(gone)) for (const lost of gone.filter((id) => id !== 'l2')) for (const back of orders(gone.filter((id) => id !== lost))) {
    const d = desk(script(6, { 2: { asset: 'rain', endLine: 4 } }));
    for (const id of out) d.remove(id);
    d.purge(lost);
    for (const id of back) d.restore(id);
    assert.deepEqual(d.covers(), [`rain ${['l2', 'l3', 'l4'].filter((id) => id !== lost).join(' ')}`], `${out} / ${lost} / ${back}`);
  }
});

test('handed to the next line, the picture still finds its other lines', () => {
  const next = { ...drop, cg: 'next' };
  for (const back of orders(['l2', 'l3', 'l4'])) {
    const d = desk(script(6, { 2: { asset: 'rain', endLine: 5 } }));
    d.remove('l4'); d.remove('l2', next); d.remove('l3', next);
    for (const id of back) d.restore(id);
    // The first lines gave the picture away; it now starts where it was handed to.
    assert.deepEqual(d.covers(), ['rain l5'], back.join());
  }
  const d = desk(script(6, { 2: { asset: 'rain', endLine: 4 } }));
  d.remove('l4'); d.remove('l2', next); d.restore('l4');
  assert.deepEqual(d.covers(), ['rain l3 l4']);
});

test('only its own place brings a line back into the picture', () => {
  const d = desk(script(6, { 1: { asset: 'rain', endLine: 4 } }));
  for (const id of ['l4', 'l3', 'l2']) d.remove(id);
  d.restore('l4', 0); d.restore('l3', 3);
  assert.deepEqual(d.covers(), ['rain l1']);
  // Lines added in between belong to the range, before and after the start is back.
  const e = desk(script(6, { 1: { asset: 'rain', endLine: 3 } }));
  e.remove('l1'); e.insert(1, 'l2.5'); e.restore('l1', 0);
  assert.deepEqual(e.covers(), ['rain l1 l2 l2.5 l3']);
  // One of its lines moved far away does not stretch it over the whole script.
  const f = desk(script(6, { 1: { asset: 'rain', endLine: 2 } }));
  f.remove('l1'); f.script.lines.push(...f.script.lines.splice(0, 1)); f.restore('l1', 0);
  assert.deepEqual(f.covers(), ['rain l1']);
});

test('another picture in the way refuses the whole restore, and old records work as before', () => {
  const d = desk(script(6, { 1: { asset: 'rain', endLine: 3 } }));
  d.remove('l1'); d.script.lines[1].art = { asset: 'snow' };
  const before = structuredClone([d.script, [...d.trash.values()]]);
  assert.throws(() => d.restore('l1', 0), /重なります/);
  assert.deepEqual([d.script, [...d.trash.values()]], before);
  const e = desk(script(6, { 1: { asset: 'rain', endLine: 3 } }));
  e.remove('l1'); const { heldCg, ...old } = e.trash.get('l1'); assert.ok(heldCg); e.trash.set('l1', old); e.restore('l1', 0);
  assert.deepEqual(e.covers(), ['rain l1 l2 l3']);
});

/* ---------- scenes ---------- */
const scene = (i, extra = {}) => ({ id: `s${i}`, label: `場面${i}`, actor: 'a', backdrop: 'inn', axes: [], ...extra });
const world = (scenes) => ({ version: 2, axes: [], boards: [], statusItems: [], ...(scenes ? { scenes } : {}) });

test('saving another field keeps every scene and every letter that was there', () => {
  const long = { ...scene(0), summary: 'あ'.repeat(1000) + '!', axes: [{ id: 'x', label: 'x', dock: 'left', applyMode: 'confirm', options: Array.from({ length: 15 }, (_, i) => ({ id: `o${i}`, label: 'ん'.repeat(130) + i })) }] };
  for (const n of [1, 24, 25, 40]) {
    const stored = world([long, ...Array.from({ length: n - 1 }, (_, i) => scene(i + 1))]);
    const base = sanitizeWorldManifest(stored), draft = structuredClone(base);
    draft.scenes[0].label = 'new';
    for (const plan of [planWorldSave({ storedWorld: stored, cast, draft, base }), planWorldSave({ storedWorld: stored, cast, draft })]) {
      assert.ok(plan.ok); assert.equal(plan.world.scenes.length, n);
      assert.deepEqual(plan.world.scenes[0], { ...long, label: 'new' });
      assert.deepEqual(plan.world.scenes.slice(1), stored.scenes.slice(1));
    }
  }
  // Two scenes of one name are both kept.
  assert.deepEqual(sanitizeWorldScenes([scene(1), { ...scene(1), label: 'B' }]).map((s) => [s.id, s.label]), [['s1', '場面1'], ['s1_2', 'B']]);
});

test('two tabs: too many together is refused, removing all against adding is not', () => {
  const list = (from, n) => Array.from({ length: n }, (_, i) => scene(from + i));
  const base = world(list(0, 23));
  const r = mergeWorldManifests(base, world([...list(0, 23), scene(100)]), world([...list(0, 23), scene(200)]));
  assert.equal(r.ok, false); assert.match(r.conflicts[0].message, /上限/);
  // A work that already has more may still be edited.
  const big = world(list(0, 30)), edited = structuredClone(big); edited.scenes[3].label = 'x';
  assert.ok(mergeWorldManifests(big, big, edited).ok);
  const one = world([scene(1)]);
  for (const [latest, draft] of [[world(), world([scene(1), scene(2)])], [world([scene(1), scene(2)]), world()]]) {
    const m = mergeWorldManifests(one, latest, draft);
    assert.ok(m.ok, JSON.stringify(m)); assert.deepEqual(m.manifest.scenes.map((s) => s.id), ['s2']);
  }
  assert.equal('scenes' in mergeWorldManifests(one, one, world()).manifest, false);
});

test('a work for viewing leaves out scenes nobody can enter, and pictures that are gone', () => {
  const hand = { id: 'h', label: 'h', dock: 'right', applyMode: 'confirm', versus: true, options: [{ id: 'r', label: 'グー', expression: 'グー' }, { id: 'n', label: '-', expression: 'normal' }] };
  const card = { data: { extensions: { byobu: script(1), byobuWorld: world([scene(1, { axes: [hand] }), { ...scene(2), actor: 'gone', backdrop: 'only-there', summary: '内緒' }]) } } };
  stripPrivateForAudience(card);
  const w = card.data.extensions.byobuWorld;
  assert.deepEqual(w.scenes.map((s) => s.id), ['s1']);
  assert.deepEqual(w.scenes[0].axes[0].options, [{ id: 'r', label: 'グー' }, { id: 'n', label: '-', expression: 'normal' }]);
  assert.equal(missingWorldImage(w, (n) => n === 'inn'), null);
  const none = { data: { extensions: { byobu: script(1), byobuWorld: world([{ ...scene(2), actor: 'gone' }]) } } };
  stripPrivateForAudience(none); assert.equal('scenes' in none.data.extensions.byobuWorld, false);
});

test('an expression the script uses in its old form is still offered to the AI', () => {
  const scenes = [{ actor: 'a', axes: [{ versus: true, options: [{ expression: 'hand' }] }] }];
  for (const field of ['looks', 'lineLooks']) for (const [shape, used] of [['hand', true], [{ emotion: 'hand' }, true], [{ expression: ' ', emotion: 'hand' }, true], [{ expression: 'hand' }, true], [{ expression: 'normal', emotion: 'hand' }, false]]) {
    const s = { cast: { a: { slot: 1, expressions: { normal: 'n', hand: 'h' } } }, lines: [{ speaker: 'a', [field]: { a: shape } }] };
    assert.equal(appearanceAt(s, 0, 'a').expression === 'hand', used);
    assert.equal(isGameHand(scenes, s, 'a', 'hand'), !used, JSON.stringify(shape));
  }
});

test('the AI is told both hands and who won', () => {
  const [s] = sanitizeWorldScenes([{ ...scene(1), axes: [{ id: 'hand', label: 'じゃんけん', dock: 'right', versus: true, options: [{ id: 'r', label: 'グー' }, { id: 'p', label: 'パー' }] }] }]);
  const play = (result) => ({ chosen: {}, preview: {}, drawn: { axis: 'hand', mine: 'r', theirs: 'p', result }, tally: { win: 0, lose: 0, draw: 0 } });
  const say = (key, values = []) => key.replace(/\{(\d)\}/g, (_, i) => values[i]);
  assert.equal(sceneReport(s, play('lose'), '胡粉', say), '（胡粉とじゃんけん。こちらはグー、相手はパー。胡粉の勝ち）');
  assert.equal(sceneReport({ ...s, report: '{mine}対{theirs}で{result}。{mine}！' }, play('draw'), '胡粉', say), 'グー対パーであいこ。グー！');
  assert.equal(reportResult('win', '胡粉', say), 'こちらの勝ち');
  assert.equal(sceneReport(s, { ...play('win'), drawn: null }, '胡粉', say), '');
  assert.equal(sanitizeWorldScenes([{ ...scene(1), report: ' x ' }])[0].report, ' x ', 'as the author wrote it');
});

/* ---------- chats ---------- */
test('an old reply is generated without memories of what came later', () => {
  const chunk = (id, fromIndex, toIndex, pinned = false) => ({ id, summary: id, keywords: [], importance: 3, pinned, fromIndex, toIndex, createdAt: 1 });
  const memory = { revision: 1, clearRevision: 0, summarizedUpTo: 8, chunks: [chunk('early', 0, 3), chunk('across', 2, 6), chunk('late', 4, 7, true), chunk('note', 8, 8, true)] };
  const ids = (before) => retrieveMemoryChunks({ memory, recentTexts: [], maxChunks: 9, before }).map((c) => c.id);
  assert.deepEqual(ids(5), ['early', 'note'], 'what the author wrote by hand stays');
  assert.deepEqual(ids(undefined), ['early', 'across', 'late', 'note']);
  assert.deepEqual(ids(1), ['note']);
});

test('variables nested too deeply are refused instead of losing their end', () => {
  const make = (depth) => { let v = 'end'; for (let i = 0; i < depth; i += 1) v = { v }; return JSON.parse(buildChatLog({ id: 's', cartridgeId: 'w', title: 't', updatedAt: 1, fmIndex: 0, scriptstate: {}, messages: [], worldVars: v }, 'w')); };
  assert.deepEqual(parseChatLog(make(10)).worldVars, make(10).byobu.worldVars);
  assert.throws(() => parseChatLog(make(200)), /入れ子/);
});

test('every new sentence has four translations', () => {
  const dict = Object.assign({}, ...readdirSync(new URL('../src/i18n/dict/', import.meta.url)).map((f) => JSON.parse(read('src/i18n/dict/' + f))));
  for (const value of Object.values(JSON.parse(read('src/i18n/dict/review649.json')))) assert.equal(value.length, 4);
  for (const file of ['src/core/worldScene.ts', 'src/store/worldScene.ts', 'src/components/RightPane/WorldSceneStage.tsx', 'src/components/WorldSceneEditorTab.tsx', 'src/components/LeftPane/ChatLinePlay.tsx']) {
    for (const [, key] of read(file).matchAll(/\b(?:t|say|ui)\('([^']+)'/g)) assert.equal(dict[key]?.length, 4, `${file}: ${key}`);
  }
});
