// Stage backdrop cues: script track, board commits, references, structure edits.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  backdropAt, backdropTransition, hasBackdrop, lineBackdropIssue, planBackdropCue,
  scriptBackdropAssets, resolveSessionBackdrop, applySessionBackdrop, sanitizeBackdropCue, findBoardBackdrop,
} from '../src/core/backdrop.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const cast = { narrator: { name: '地の文', slot: 0, voice: '' }, a: { name: 'A', slot: 1, voice: 'v', expressions: { normal: 'a.png' } } };
const L = (text, backdrop) => ({ lineId: `l-${text}`, speaker: 'a', text, ...(backdrop ? { backdrop } : {}) });
const show = (asset, extra = {}) => ({ op: 'show', asset, ...extra });
const script = () => ({
  background: 'inn', cast, initialCast: ['a'],
  lines: [L('1'), L('2', { start: show('forest', { fx: 'fade', ms: 600 }) }), L('3', { end: { op: 'hide' } }), L('4'),
    L('5', { start: { op: 'reset' }, end: show('rain') }), L('6')],
});

test('the backdrop of a line depends only on the script, never on how it was reached', () => {
  const s = script();
  const at = s.lines.map((_, i) => [backdropAt(s, i, 'start'), backdropAt(s, i, 'end')]);
  assert.deepEqual(at, [['inn', 'inn'], ['forest', 'forest'], ['forest', ''], ['', ''], ['inn', 'rain'], ['rain', 'rain']]);
  assert.equal(backdropAt(s, 1, 'start'), 'forest');
  assert.equal(backdropAt(s, -1, 'start'), 'inn');
});

test('works without backdrop cues keep showing script.background', () => {
  const old = { background: ' inn ', cast, lines: [L('1'), L('2')] };
  assert.equal(backdropAt(old, 1, 'end'), 'inn');
  assert.equal(hasBackdrop(old), true);
  assert.equal(hasBackdrop({ cast, lines: [L('1')] }), false);
  assert.equal(hasBackdrop({ cast, lines: [L('1', { end: show('x') })] }), true);
  assert.equal(backdropAt(undefined, 0, 'start'), '');
});

test('malformed cues are rejected with the line number', () => {
  for (const bad of [null, [], {}, { start: {} }, { start: { op: 'show' } }, { start: show('  ') }, { start: { op: 'hide', asset: 'x' } },
    { start: show('a', { fx: 'spin' }) }, { start: show('a', { ms: -1 }) }, { start: show('a', { ms: 3001 }) }, { start: show('a', { url: 'http://x' }) }, { middle: show('a') },
    { start: show('https://example.com/a.png') }, { start: show('data:image/png;base64,AA') }]) {
    assert.match(lineBackdropIssue(bad, '3行目の') ?? '', /^3行目の/, JSON.stringify(bad));
  }
  assert.equal(lineBackdropIssue(undefined), null);
  assert.equal(lineBackdropIssue({ start: show('森 (夜).png', { fx: 'fade', ms: 0 }), end: { op: 'reset', fx: 'cut' } }), null);
});

test('planBackdropCue edits one timing without mutating the input', () => {
  const s = script(); const before = structuredClone(s);
  const a = planBackdropCue(s, 1, 'end', { op: 'hide', fx: 'fade', ms: 300 });
  assert.deepEqual(a.lines[1].backdrop, { start: show('forest', { fx: 'fade', ms: 600 }), end: { op: 'hide', fx: 'fade', ms: 300 } });
  const b = planBackdropCue(planBackdropCue(a, 1, 'end', null), 1, 'start', null);
  assert.equal(Object.hasOwn(b.lines[1], 'backdrop'), false);
  assert.deepEqual(s, before);
  assert.throws(() => planBackdropCue(s, 99, 'start', null), /行番号/);
  assert.throws(() => planBackdropCue(s, 0, 'start', { op: 'show', asset: '' }), /背景/);
});

test('only forward playback animates; seeking lands on the finished state', () => {
  const s = script();
  assert.deepEqual(backdropTransition(s, { line: 0, timing: 'start', playing: true }, { line: 1, timing: 'start', playing: true }), { fx: 'fade', ms: 600 });
  assert.equal(backdropTransition(s, { line: 0, timing: 'start', playing: false }, { line: 1, timing: 'start', playing: false }), null);
  assert.equal(backdropTransition(s, { line: 4, timing: 'start', playing: true }, { line: 1, timing: 'start', playing: true }), null);
  // An end cue skipped because the next line started right away still uses its own effect.
  const e = planBackdropCue(s, 4, 'end', show('rain', { fx: 'fade', ms: 900 }));
  assert.deepEqual(backdropTransition(e, { line: 4, timing: 'start', playing: true }, { line: 4, timing: 'end', playing: true }), { fx: 'fade', ms: 900 });
  assert.deepEqual(backdropTransition(e, { line: 4, timing: 'start', playing: true }, { line: 5, timing: 'start', playing: true }), { fx: 'fade', ms: 900 });
  assert.equal(backdropTransition(e, { line: 4, timing: 'end', playing: true }, { line: 5, timing: 'start', playing: true }), null);
});

test('scriptBackdropAssets lists every declared image once', () => {
  assert.deepEqual(scriptBackdropAssets(script()), ['forest', 'rain']);
});

test('session backdrop is replayed from surviving messages and manual commits', () => {
  const m = (id, extra = {}) => ({ id, role: 'user', data: id, ...extra });
  const forest = { cue: show('forest'), boardId: 'map', itemId: 'p1', locationId: 'p1' };
  const messages = [m('1'), m('2', { backdrop: forest }), m('3')];
  assert.equal(resolveSessionBackdrop(messages, []).cue.asset, 'forest');
  const events = [{ id: 'e1', atMessageId: '3', cue: show('lit'), boardId: 'items', itemId: 'lantern' }];
  assert.equal(resolveSessionBackdrop(messages, events).cue.asset, 'lit');
  // Rewinding removes the message the event was anchored to, so the older state returns.
  assert.equal(resolveSessionBackdrop(messages.slice(0, 2), events).cue.asset, 'forest');
  assert.equal(resolveSessionBackdrop(messages.slice(0, 1), events), null);
  assert.equal(resolveSessionBackdrop([], [{ id: 'e0', atMessageId: null, cue: show('start') }]).cue.asset, 'start');
  assert.equal(resolveSessionBackdrop([m('1', { backdrop: { cue: { op: 'show' } } })], [{ junk: 1 }]), null, 'broken logs are ignored');
});

test('session override: show, hide and reset are three different results', () => {
  assert.equal(applySessionBackdrop('inn', { cue: show('forest') }), 'forest');
  assert.equal(applySessionBackdrop('inn', { cue: { op: 'hide' } }), '');
  assert.equal(applySessionBackdrop('inn', { cue: { op: 'reset' } }), 'inn');
  assert.equal(applySessionBackdrop('inn', null), 'inn');
});

test('board rules are looked up by id; locked cards and unknown items never apply', () => {
  const world = { boards: [
    { id: 'map', kind: 'pin', pins: [{ id: 'p', label: '森', stageBackdrop: show('forest') }] },
    { id: 'bag', kind: 'cards', pins: [], cards: [{ id: 'c', title: '鍵', locked: true, stageBackdrop: show('open') }, { id: 'd', title: 'ランタン', stageBackdrop: { op: 'reset' } }] },
  ] };
  assert.deepEqual(findBoardBackdrop(world, 'map', 'p'), { cue: show('forest'), label: '森', isPin: true });
  assert.equal(findBoardBackdrop(world, 'bag', 'c'), null);
  assert.equal(findBoardBackdrop(world, 'bag', 'd').cue.op, 'reset');
  assert.equal(findBoardBackdrop(world, 'map', 'none'), null);
  assert.equal(sanitizeBackdropCue({ op: 'show', asset: ' forest ', fx: 'fade', ms: 99999, junk: 1 }).ms, 3000);
  assert.equal(sanitizeBackdropCue({ op: 'show', asset: 'https://x/y.png' }), undefined);
});

/* ---------- references: a backdrop image can never be lost ---------- */
const png = (name) => ({ name, mime: 'image/png' });
const worldWith = (cue) => ({ version: 2, axes: [], statusItems: [], boards: [
  { id: 'map', label: '地図', backgroundImage: '', pins: [{ id: 'p', label: '森', x: 1, y: 1, stageBackdrop: cue }] },
  { id: 'bag', label: '鞄', kind: 'cards', backgroundImage: '', pins: [], cards: [{ id: 'c', title: 'ランタン', stageBackdrop: { op: 'show', asset: 'lit' } }] },
] });

test('audience export keeps line and board backdrops as required images', async () => {
  const { optionalImages } = await import('../src/core/packed.ts');
  const records = ['inn', 'forest', 'rain', 'cave', 'lit', 'unused'].map(png);
  assert.deepEqual(optionalImages(records, [], script(), undefined, true, worldWith(show('cave'))), ['unused']);
  assert.match(read('src/core/packAudio.ts'), /scriptBackdropAssets\(script\)/);
});

test('asset usage, deleted-line guards and validation all see backdrop images', async () => {
  const { assetUsages, lineAssetRefs } = await import('../src/core/assetTrashModel.ts');
  const { archivedLineAssetRefs, validateArchivedLineReferences } = await import('../src/core/lineTrashRefs.ts');
  const usage = assetUsages({ data: { extensions: { byobu: script(), byobuWorld: worldWith(show('cave')) } } });
  for (const name of ['inn', 'forest', 'rain', 'cave', 'lit']) assert.ok(usage.get(name)?.length, name);
  const line = script().lines[4];
  assert.deepEqual(archivedLineAssetRefs(line).image, ['rain']);
  assert.deepEqual(lineAssetRefs(line), [{ name: 'rain', kind: '背景' }]);
  const check = (mime) => validateArchivedLineReferences({ line, cast, mimeOf: (n) => (n === 'rain' ? mime : undefined) });
  assert.doesNotThrow(() => check('image/png'));
  assert.throws(() => check(undefined), /rain/);
  assert.throws(() => check('audio/wav'), /画像素材ではありません/);
});

test('saved scripts with malformed or missing backdrops are refused on import', async () => {
  const { scriptEditIssue } = await import('../src/core/scriptEdit.ts');
  const { checkWorks } = await import('../src/core/projectFormat.ts');
  const bad = script(); bad.lines[1].backdrop = { start: { op: 'show', asset: 'http://x/y.png' } };
  assert.match(scriptEditIssue(bad), /2行目の背景/);
  assert.equal(scriptEditIssue(script()), null);
  const work = (s, n) => [{ id: 'w', name: 'w', fileName: 'w', importedAt: 1, assetCount: n, card: { data: { name: 'w', extensions: { byobu: s } } } }];
  const assets = (names) => names.map((name, i) => ({ cartridgeId: 'w', name, mime: 'image/png', path: `assets/${i}` }));
  const names = ['a.png', 'inn', 'forest', 'rain'];
  assert.doesNotThrow(() => checkWorks(work(script(), 4), assets(names), [], [], true));
  assert.throws(() => checkWorks(work(script(), 3), assets(names.slice(0, 3)), [], [], true), /背景/);
});

/* ---------- structure edits ---------- */
const del = (extra) => ({ kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {}, ...extra });

test('deleting a line asks about its backdrop; "next" keeps every later picture unchanged', async () => {
  const { planStructure } = await import('../src/core/structurePlan.ts');
  const s = script();
  assert.throws(() => planStructure(s, 1, del({})), /背景/);
  const kept = planStructure(s, 1, del({ backdrop: 'next' }));
  assert.deepEqual(kept.lines.map((_, i) => backdropAt(kept, i, 'start')), ['inn', 'forest', '', 'inn', 'rain']);
  const dropped = planStructure(s, 1, del({ backdrop: 'drop' }));
  assert.deepEqual(dropped.lines.map((_, i) => backdropAt(dropped, i, 'start')), ['inn', 'inn', '', 'inn', 'rain']);
  // The line's final state wins, and a following instruction is never overwritten.
  const both = planStructure(s, 4, del({ backdrop: 'next' }));
  assert.deepEqual(both.lines[4].backdrop.start, show('rain'));
  const s2 = planBackdropCue(s, 5, 'start', show('sea'));
  assert.equal(planStructure(s2, 4, del({ backdrop: 'next' })).lines[4].backdrop.start.asset, 'sea');
  assert.throws(() => planStructure(planBackdropCue(s, 5, 'start', show('sea')), 5, del({ backdrop: 'next' })), /次の行がない/);
  assert.doesNotThrow(() => planStructure(s, 0, del({})), 'lines without a backdrop need no answer');
});

test('the delete dialog lists the backdrop and passes the answer on', async () => {
  const m = await import('../src/components/LeftPane/structureModel.ts');
  const anchors = m.collectDeleteAnchors(script(), 1);
  assert.deepEqual(anchors.map((a) => a.kind), ['backdrop']);
  assert.match(anchors[0].detail, /forest/);
  assert.equal(m.probeNextAvailability(script(), 1, anchors).backdrop, true);
  assert.equal(m.buildDeleteOp(anchors, { backdrop: 'next' }).backdrop, 'next');
});

test('moving and duplicating lines never doubles or strands a backdrop; splitting refuses to lose one', async () => {
  const { planStructure } = await import('../src/core/structurePlan.ts');
  const { planLineDuplicate } = await import('../src/core/duplicateLine.ts');
  const moved = planStructure(script(), 1, { kind: 'move', to: 2 });
  assert.equal(moved.lines[2].backdrop.start.asset, 'forest');
  const dup = planLineDuplicate(script(), 1, { appearance: true, reading: true, voice: true, direction: true, se: true });
  assert.equal(dup.nextScript.lines[2].backdrop, undefined);
  assert.throws(() => planStructure(script(), 1, { kind: 'dramatize', source: '2', parts: [{ speaker: 'a', text: '' }, { speaker: 'a', text: '2' }] }));
  const s = script(); s.lines[1].text = 'ab';
  assert.throws(() => planStructure(s, 1, { kind: 'dramatize', source: 'ab', parts: [{ speaker: 'a', text: 'a' }, { speaker: 'a', text: 'b' }] }), /演出指定/);
});

test('restoring a deleted line does not repeat a backdrop that was handed to the next line', async () => {
  const { planLineTrashArchive, planLineTrashRestore } = await import('../src/core/lineTrash.ts');
  const { planStructure } = await import('../src/core/structurePlan.ts');
  const s = script();
  for (const choice of ['next', 'drop']) {
    const op = del({ backdrop: choice });
    const archive = planLineTrashArchive('w', s, 1, [], op);
    assert.equal(archive.metadata.transferredBackdrop, choice === 'next');
    assert.equal(archive.metadata.line.backdrop.start.asset, 'forest', 'the archived line keeps its image reference');
    const after = planStructure(s, 1, op);
    const back = planLineTrashRestore('w', archive.metadata, [], after, 1, []).script;
    assert.equal(back.lines[1].backdrop?.start.asset, 'forest', 'an untouched hand-over returns to its line');
    assert.equal(back.lines[2].backdrop?.start, undefined);
    assert.equal(backdropAt(back, 2, 'start'), 'forest');
  }
});

/* ---------- boards ---------- */
test('board backdrop rules survive saving, merging and unknown keys', async () => {
  const { sanitizeWorldManifest, collectWorldImageRefs } = await import('../src/core/interactiveBoard.ts');
  const { mergeWorldManifests, FIELD_LABELS } = await import('../src/core/worldManifestMerge.ts');
  const clean = sanitizeWorldManifest(worldWith({ ...show('cave', { fx: 'fade', ms: 700 }), evil: 1 }));
  assert.deepEqual(clean.boards[0].pins[0].stageBackdrop, show('cave', { fx: 'fade', ms: 700 }));
  assert.deepEqual(clean.boards[1].cards[0].stageBackdrop, show('lit'));
  assert.equal(sanitizeWorldManifest(worldWith({ op: 'show' })).boards[0].pins[0].stageBackdrop, undefined);
  assert.deepEqual(collectWorldImageRefs(clean).map((r) => r.asset), ['cave', 'lit']);
  assert.equal(FIELD_LABELS.stageBackdrop, '確定時の舞台背景');
  const edited = structuredClone(clean); edited.boards[0].pins[0].stageBackdrop = { op: 'hide' };
  const other = structuredClone(clean); other.boards[0].label = '新しい地図';
  const merged = mergeWorldManifests(clean, other, edited);
  assert.equal(merged.ok, true);
  assert.equal(merged.manifest.boards[0].label, '新しい地図');
  assert.equal(merged.manifest.boards[0].pins[0].stageBackdrop.op, 'hide');
  other.boards[0].pins[0].stageBackdrop = show('lit');
  const clash = mergeWorldManifests(clean, other, edited);
  assert.equal(clash.ok, false);
  assert.match(clash.conflicts[0].message, /確定時の舞台背景/);
});

test('place and picture confirmed together are replayed together', async () => {
  const { replayWorldStateWithManual } = await import('../src/core/interactiveBoard.ts');
  const world = worldWith(show('cave'));
  world.boards[0].pins.push({ id: 'q', label: '港', x: 2, y: 2 });
  const messages = [
    { id: '1', role: 'user', data: 'x', backdrop: { cue: show('cave'), boardId: 'map', itemId: 'p', locationId: 'p' } },
    { id: '2', role: 'char', data: 'y', stageSnapshots: [{ location: 'q' }], activeSwipe: 0 },
  ];
  const loc = (list, events) => replayWorldStateWithManual(world, list, undefined, { backdropEvents: events }).location;
  assert.equal(loc(messages.slice(0, 1)), 'p');
  assert.equal(loc(messages), 'q', 'a later reply can still move the party');
  assert.equal(loc(messages, [{ id: 'e', atMessageId: '2', cue: show('cave'), locationId: 'p' }]), 'p');
  assert.equal(loc(messages, [{ id: 'e', atMessageId: 'gone', cue: show('cave'), locationId: 'p' }]), 'q');
});

test('every backdrop message is translated into the four other languages', () => {
  const dict = JSON.parse(read('src/i18n/dict/backdrop.json'));
  const slots = (s) => (s.match(/\{\d\}/g) ?? []).sort().join();
  for (const [key, tuple] of Object.entries(dict)) {
    assert.equal(tuple.length, 4, key);
    for (const value of tuple) {
      assert.equal(slots(value), slots(key), key);
      assert.doesNotMatch(value, /[\u3040-\u30ff]/, key);
    }
  }
  const editor = read('src/components/LeftPane/BackdropEditor.tsx') + read('src/components/BackdropCueFields.tsx');
  for (const [, key] of editor.matchAll(/\bt\('([^']+)'/g)) assert.ok(dict[key], key);
});
