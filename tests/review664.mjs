import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanMotion, editMotion, Poise, REST } from '../src/core/poise.ts';
import { halves, joined } from '../src/core/figure.ts';
import { motionIn, motionOf, outfitOf, partsAmong } from '../src/core/outfitMotion.ts';
import { appearanceAt, applyLook, axesOnly, describeWorn, dressedFor, lineAppearanceIssue, wearKey, wearValue, wornBy, wornIn } from '../src/core/appearance.ts';
import { guessOutfitFromFileName, planAddActor, planUpdateActor } from '../src/core/castManager.ts';
import { planLineDuplicate } from '../src/core/duplicateLine.ts';
import { replayWorldStateWithManual, validateWorldSnapshotUpdates } from '../src/core/interactiveBoard.ts';
import { parseChatReply } from '../src/core/chatStageParser.ts';
import { buildChatLog, parseChatLog } from '../src/core/chatLog.ts';
import { ableOf, canPick, confirmPicks, needOf, pickOption, sanitizeWorldScenes, sceneStage, sceneTemplate, startPlay } from '../src/core/worldScene.ts';

const near = (a, b, by = 1e-6) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);

/* ---------- two halves of the chest ---------- */
test('a chest is parted into two, and put together again', () => {
  const chest = { x: 0.5, y: 0.43, rx: 0.2, ry: 0.08 }, { left, right } = halves(chest), back = joined(left, right);
  near(left.x, 0.41); near(right.x, 0.59); near(left.rx, 0.116); near(right.rx, 0.116); assert.deepEqual([left.y, left.ry, right.y, right.ry], [0.43, 0.08, 0.43, 0.08]);
  for (const k of ['x', 'y', 'rx', 'ry']) near(back[k], chest[k]);
  assert.deepEqual(cleanMotion({ chestPart2: { x: 2, y: -1, rx: 0, ry: 0.5 } }), { chestPart2: { x: 1, y: 0, rx: 0.02, ry: 0.5 } });
});
const seeded = (n) => () => { n = (n * 16807) % 2147483647; return n / 2147483647; };
/** The pointer goes to and fro; every place either half is in. */
const swung = (pair) => { const p = new Poise(seeded(3)), out = []; for (let i = 0; i < 1800; i++) out.push({ ...p.at(10 + i / 60, { motion: { look: 'all' }, breath: 0, seen: { x: Math.floor(i / 25) % 2 ? 1 : -1, y: 0 }, chestAt: 0.43, hipAt: 0.7, ...(pair ? { chest2At: 0.43 } : {}) }) }); return out; };
test('one chest moves as before; two halves each in their own time, at moments against each other', () => {
  const one = swung(false), two = swung(true); assert.ok(one.every((p) => p.chest2X === 0 && p.chest2Y === 0)); assert.deepEqual([REST.chest2X, REST.chest2Y], [0, 0]);
  const most = (k) => Math.max(...two.map((p) => Math.abs(p[k]))); assert.ok(most('chestX') > 0.001 && most('chest2X') > 0.001 && most('chestX') < 0.025 && most('chest2X') < 0.025, `${most('chestX')} ${most('chest2X')}`);
  assert.ok(two.some((p) => p.chestX * p.chest2X < 0 && Math.min(Math.abs(p.chestX), Math.abs(p.chest2X)) > 0.0003)); assert.ok(two.every((p, i) => p.hipX === one[i].hipX));
});

/* ---------- what is saved ---------- */
test('only what was changed is written; the rest stays as it is, known or not', () => {
  const stored = { sway: 1.12525, breath: true, later: { a: 1 }, chestPart: { x: 0.46123, y: 0.45, rx: 0.2, ry: 0.12, tilt: 3 } };
  assert.deepEqual(editMotion(stored, cleanMotion(stored)), stored); assert.deepEqual(editMotion(stored, { ...cleanMotion(stored), head: 0.8 }), { ...stored, head: 0.8 });
  assert.deepEqual(editMotion(stored, { ...cleanMotion(stored), chestPart: { ...cleanMotion(stored).chestPart, y: 0.4 } }).chestPart, { x: 0.46123, y: 0.4, rx: 0.2, ry: 0.12, tilt: 3 });
  assert.deepEqual(editMotion(stored, {}), { breath: true, later: { a: 1 } }); assert.equal(editMotion({ head: 1 }, {}), undefined); assert.equal(editMotion(undefined, {}), undefined); assert.deepEqual(editMotion('x', { head: 1 }), { head: 1 });
});
const actor = () => ({ name: 'A', slot: 1, voice: 'a', expressions: { normal: 'aki_standing_normal.png' }, outfits: { 制服: 'aki_uniform_standing_normal.png', 浴衣: 'aki_yukata.png' }, faces: ['aki_uniform_standing_angry_patch.png'], motion: { head: 1 }, outfitMotions: { 浴衣: { sway: 2, later: 1 } } });
const book = (lines = 5) => ({ cast: { a: actor(), b: { name: 'B', slot: 2, voice: 'b', expressions: { normal: 'b.png' } } }, initialCast: ['a'], lines: Array.from({ length: lines }, (_, i) => ({ lineId: `l${i}`, speaker: 'a', text: 'x' })) });
const saved = (more) => { const { name, slot, voice, expressions, outfits } = actor(); return planUpdateActor(book(), 'a', { name, slot, voice, expressions, outfits, ...more }).script.cast.a; };
test('an outfit has movement of its own, and loses it with the outfit', () => {
  assert.deepEqual(saved({}).outfitMotions, { 浴衣: { sway: 2, later: 1 } }); assert.deepEqual(saved({ outfitMotions: { 浴衣: { sway: 2 }, 制服: {}, 無い: { head: 1 } } }).outfitMotions, { 浴衣: { sway: 2, later: 1 }, 制服: {} });
  assert.equal('outfitMotions' in saved({ outfitMotions: {} }), false); assert.equal('outfitMotions' in saved({ outfits: { 制服: 'aki_uniform_standing_normal.png' } }), false);
  assert.deepEqual(planAddActor(book(), { name: 'C', slot: 0, expressions: { normal: 'c.png' }, outfits: { x: 'cx.png' }, outfitMotions: { x: { head: 9 } } }).script.cast[planAddActor(book(), { name: 'C', slot: 0, expressions: { normal: 'c.png' } }).actorId].outfitMotions, { x: { head: 2 } });
});
test('which movement it is follows from the picture that is shown', () => {
  const a = { ...actor(), outfitMotions: { 制服: { breath: 2 }, 浴衣: {} } };
  assert.deepEqual([outfitOf(a, 'aki_uniform_standing_normal.png'), outfitOf(a, 'aki_uniform_standing_angry_patch.png'), outfitOf(a, 'aki_standing_normal.png'), outfitOf(a, '')], ['制服', '制服', undefined, undefined]);
  assert.deepEqual(motionOf(a, 'aki_uniform_standing_angry_patch.png'), { breath: 2 }); assert.deepEqual(motionOf(a, 'aki_yukata.png'), {}); assert.deepEqual(motionOf(a, 'aki_standing_normal.png'), { head: 1 }); assert.deepEqual(motionOf(undefined, 'x'), {}); assert.equal(motionIn(a, '__proto__'), undefined);
  assert.deepEqual(partsAmong(['aki_uniform_standing_angry_patch.png', 'aki_uniform_standing_angry_blink2.png', 'aki_uniform_standing_normal.png', 'aki_uniform_standing_normal_blink1.png', 'aki_uniform_standing_normal_blink2.png', 'aki_standing_sad_patch.png'], 'aki_uniform_standing_normal.png').sort(), ['aki_uniform_standing_angry_blink2.png', 'aki_uniform_standing_angry_patch.png', 'aki_uniform_standing_normal_blink1.png', 'aki_uniform_standing_normal_blink2.png']);
});
test('an outfit is named after its picture', () => { assert.deepEqual(['aki_yukata_standing_normal.png', 'aki_制服_02.avif', 'aki_standing_normal.png', 'dir/a-b.c.png'].map((n) => guessOutfitFromFileName(n, 'aki')), ['yukata', '制服', '', 'c']); });

/* ---------- clothes in the script ---------- */
const at = (s, i) => appearanceAt(s, i, 'a');
test('clothes are put on from a line on, and taken off again', () => {
  const plain = book(), on = applyLook(plain, 1, 'a', { outfit: '浴衣' }, 'wear'), off = applyLook(on, 3, 'a', { outfit: '' }, 'wear');
  assert.deepEqual([0, 1, 4].map((i) => at(on, i).outfit), [undefined, '浴衣', '浴衣']); assert.deepEqual([1, 2, 3, 4].map((i) => at(off, i).outfit), ['浴衣', '浴衣', undefined, undefined]); assert.deepEqual(off.lines[3].usualOutfit, ['a']);
  assert.deepEqual(applyLook(on, 1, 'a', { outfit: '' }, 'wear'), plain, 'on the same line nothing is left of it'); assert.deepEqual(applyLook(off, 3, 'a', { outfit: '浴衣' }, 'wear').lines[3], { ...plain.lines[3], looks: { a: { outfit: '浴衣' } } });
  assert.ok(off.lines.every((l, i) => lineAppearanceIssue(off, l, i) === null)); assert.throws(() => applyLook(plain, 0, 'a', { outfit: '無い' }, 'wear')); assert.throws(() => applyLook(plain, 0, 'b', { outfit: '' }, 'wear'), /舞台/);
});
test('the expression stays, and what the line itself said of clothes gives way', () => {
  const s = book(); s.lines[1].looks = { a: { expression: 'normal' } }; s.lines[1].lineLooks = { a: { outfit: '制服' } }; s.lines[1].outfit = '制服';
  const on = applyLook(s, 1, 'a', { outfit: '浴衣' }, 'wear'); assert.deepEqual([on.lines[1].looks.a, on.lines[1].lineLooks, at(on, 1).outfit], [{ expression: 'normal', outfit: '浴衣' }, undefined, '浴衣']);
  const off = applyLook(s, 1, 'a', { outfit: '' }, 'wear'); assert.equal(at(off, 1).outfit, undefined); assert.equal(s.lines[1].outfit, '制服');
});
test('in the look editor the usual clothes end an outfit of an earlier line, too', () => {
  const on = applyLook(book(), 1, 'a', { outfit: '浴衣' }, 'wear'), off = applyLook(on, 3, 'a', { expression: 'normal', outfit: '' }, 'forward'); assert.deepEqual([2, 3, 4].map((i) => at(off, i).outfit), ['浴衣', undefined, undefined]);
  assert.deepEqual(applyLook(off, 3, 'a', null, 'forward'), on); assert.equal(at(applyLook(off, 3, 'a', { outfit: '制服' }, 'forward'), 3).outfit, '制服'); assert.equal('usualOutfit' in applyLook(book(), 3, 'a', { expression: 'normal', outfit: '' }, 'forward').lines[3], false);
});
test('a copied line takes it along', () => {
  const off = applyLook(applyLook(book(), 1, 'a', { outfit: '浴衣' }, 'wear'), 3, 'a', { outfit: '' }, 'wear'), copied = (o) => planLineDuplicate(off, 3, o).nextScript.lines[4].usualOutfit; assert.deepEqual([copied({ appearance: true }), copied({})], [['a'], undefined]);
});

/* ---------- clothes in a chat ---------- */
test('in a chat the line that is seen looks otherwise, and only there', () => {
  const s = applyLook(book(), 0, 'a', { outfit: '制服' }, 'wear'), before = structuredClone(s);
  assert.equal(at(dressedFor(s, 2, { a: '浴衣' }), 2).outfit, '浴衣'); assert.equal(at(dressedFor(s, 2, { a: '' }), 2).outfit, undefined); assert.deepEqual(s, before);
  for (const none of [{}, { a: '無い' }, { b: '' }, { x: '浴衣' }]) assert.equal(dressedFor(s, 2, none), s); assert.equal(dressedFor(undefined, 0, { a: '' }), undefined); assert.equal(at(dressedFor(s, -1, { a: '浴衣' }), 0).outfit, '浴衣');
});
test('it is kept with the chat, goes back with it, and is no axis for anybody else', () => {
  const axes = { [wearKey('a')]: wearValue('浴衣'), time: 'night' }, none = { [wearKey('a')]: wearValue('') }, m = [{ id: '1', role: 'user' }, { id: '2', role: 'char' }], events = [{ atMessageId: null, axes }, { atMessageId: '2', axes: none }];
  assert.deepEqual(wornIn(axes), { a: '浴衣' }); assert.deepEqual(axesOnly(axes), { time: 'night' });
  assert.deepEqual([wornIn(replayWorldStateWithManual(undefined, m.slice(0, 1), events.slice(0, 1)).axes), wornIn(replayWorldStateWithManual(undefined, m, events).axes)], [{ a: '浴衣' }, { a: '' }]);
  assert.deepEqual(validateWorldSnapshotUpdates(undefined, { axes }).axes, {}, 'a reply cannot say so');
  const log = parseChatLog(JSON.parse(buildChatLog({ id: 's', cartridgeId: 'c', title: 't', updatedAt: 1, messages: [], worldManualEvents: events.slice(0, 1) }, 'w'))); assert.deepEqual(log.worldManualEvents.map((e) => e.axes), [axes]);
  assert.equal(describeWorn(axes, book().cast), '服装: Aは「浴衣」'); assert.equal(describeWorn(none, book().cast), '服装: Aはいつもの服'); assert.equal(describeWorn({ time: 'x' }, book().cast), '');
});
test('what was put on last counts, if there is such an outfit', () => {
  const s = applyLook(book(), 0, 'a', { outfit: '制服' }, 'wear');
  assert.deepEqual([wornBy(s, 2, 'a'), wornBy(s, 2, 'a', '浴衣', '制服'), wornBy(s, 2, 'a', '無い', '浴衣'), wornBy(s, 2, 'a', undefined, ''), wornBy(s, 2, 'a', undefined, '無い'), wornBy(s, 2, 'b')], ['制服', '浴衣', '浴衣', '', '制服', '']);
});

/* ---------- scenes ---------- */
const clothes = () => sceneTemplate('outfit', { id: 's', actor: 'a', name: 'A', backdrop: '', expressions: [], outfits: ['制服', '浴衣'] });
test('one comes into a scene as one is dressed, and leaves it so', () => {
  const s = clothes(), [axis] = s.axes, pick = (p, id) => confirmPicks(s, pickOption(s, p, 'outfit', id)); let p = startPlay(s);
  assert.deepEqual([p.chosen.outfit, p.worn], ['usual', undefined]); p = startPlay(s, '浴衣'); assert.deepEqual([p.chosen.outfit, p.worn, sceneStage(s, p).look.outfit], ['outfit_2', '浴衣', '浴衣']);
  assert.equal(sceneStage(s, pickOption(s, p, 'outfit', 'outfit_1')).look.outfit, '制服', 'seen before it is confirmed'); assert.equal(sceneStage(s, pickOption(s, p, 'outfit', 'usual')).look.outfit, undefined); assert.equal(pickOption(s, p, 'outfit', 'outfit_1').worn, '浴衣');
  p = pick(p, 'outfit_1'); assert.deepEqual([p.worn, sceneStage(s, p).look.outfit], ['制服', '制服']); p = pick(p, 'usual'); assert.deepEqual([p.worn, sceneStage(s, p).look.outfit], ['', undefined]);
  assert.deepEqual(startPlay(s, '着ぐるみ').chosen, {}, 'nothing of it is marked as chosen'); assert.equal(axis.options.length, 3);
});
test('where clothes are not what one chooses, they stay as they are', () => {
  const [s] = sanitizeWorldScenes([{ id: 's', actor: 'a', axes: [{ id: 'time', applyMode: 'immediate', options: [{ id: 'day' }, { id: 'night', backdrop: 'n' }] }, { id: 'act', act: true, applyMode: 'immediate', options: [{ id: 'talk', tell: 'x' }, { id: 'change', outfit: '制服' }] }] }]);
  let p = startPlay(s, '浴衣'); for (const [a, o] of [['time', 'night'], ['act', 'talk']]) p = pickOption(s, p, a, o); assert.deepEqual([p.worn, sceneStage(s, p).look.outfit], ['浴衣', '浴衣']); p = pickOption(s, p, 'act', 'change'); assert.equal(p.worn, '制服'); p = pickOption(s, p, 'act', 'talk'); assert.deepEqual([p.worn, sceneStage(s, p).look.outfit], ['制服', '制服']);
});

/* ---------- the review of 6.6.3 ---------- */
test('a marker is never read out, however it is written', () => {
  const cast = { cast: { a: { name: 'アリス', voice: 'a' } } }, said = (s) => { const { lines, stageSnapshot } = parseChatReply(s, cast); return [lines.map((l) => l.text), stageSnapshot.motions]; };
  for (const m of ['[[byobu:motion=アリス:breath=2]', '[byobu:motion=アリス:breath=2]', '[[byobu: motion=アリス:breath=2]]', '[[byobu:motion =アリス:breath=2]]', '[[byobu:motion＝アリス:breath=2]]', '[[byobu:motin=アリス:breath=2]]', '[[byobu:motion=]]', '［［byobu:motion=アリス:breath=2］］', '[[byobu:motion=アリス:breath=2']) assert.deepEqual(said(`「はい」\n${m}\n「次」`)[0], ['「はい」', '「次」'], m);
  for (const m of ['[[byobu:motion=アリス:breath=2]]', '`[[byobu:motion=アリス:breath=2]]`', '[[byobu:motion=アリス:breath=2]]\n。', '[[byobu:motion=アリス:breath=2]]。']) assert.deepEqual(said(`「はい」\n${m}`), [['「はい」'], { 'a:breath': 2 }], m);
  assert.deepEqual(said('`code` と [注] は残る。\n…。')[0], ['`code` と [注] は残る。', '…。']); assert.deepEqual(said('[[byobu:motion=アリス 「続く」')[0], ['「続く」']);
});

/* ---------- the reviews of 6.6.2 ---------- */
const axis = (id, options, more = {}) => ({ id, label: id, dock: 'left', act: true, applyMode: 'confirm', ...more, options: options.map((o) => (typeof o === 'string' ? { id: o, label: o } : { label: o.id, ...o })) });
const tea = (mode = 'immediate') => ({ id: 'tea', label: 'tea', actor: 'a', backdrop: '', axes: [axis('menu', ['green', 'roast'], { applyMode: mode }), axis('cup', [{ id: 'sip', stays: true }, { id: 'done', needs: 'sip' }], { after: 'menu' }), axis('pour', ['away'], { after: 'menu' }), axis('music', ['chime'])] });
for (const mode of ['immediate', 'confirm']) for (const again of ['green', 'roast']) test(`with a new cup (${mode}, ${again}) nothing is done that was meant for the old one`, () => {
  const s = tea(mode); let p = startPlay(s); const pick = (a, o) => { p = pickOption(s, p, a, o); }, go = () => { p = confirmPicks(s, p); };
  pick('menu', 'green'); if (mode === 'confirm') go(); pick('cup', 'sip'); go(); pick('cup', 'done'); pick('music', 'chime'); pick('menu', again);
  assert.equal(p.preview.cup, undefined); assert.equal(p.preview.music, 'chime', 'what has nothing to do with it stays'); if (mode === 'confirm') { assert.equal(canPick(s, p, s.axes[1], s.axes[1].options[0]), false); go(); }
  assert.equal(canPick(s, p, s.axes[1], s.axes[1].options[1]), false); assert.deepEqual(ableOf(s, p, { cup: 'done', music: 'chime' }), { music: 'chime' }); assert.equal(confirmPicks(s, { ...p, preview: { cup: 'done' } }).chosen.menu, again);
  pick('cup', 'sip'); go(); pick('cup', 'done'); go(); assert.equal(p.chosen.menu, undefined);
});
test('one cup is emptied once', () => {
  const s = tea(); let p = pickOption(s, startPlay(s), 'menu', 'green'); p = confirmPicks(s, pickOption(s, p, 'cup', 'sip')); p = pickOption(s, p, 'cup', 'done'); p = pickOption(s, p, 'pour', 'away'); assert.deepEqual(p.preview, { pour: 'away' });
  p = pickOption(s, p, 'cup', 'sip'); assert.deepEqual(p.preview, { pour: 'away', cup: 'sip' }, 'a sip empties nothing');
});
test('what an axis no longer shows does not hold it back', () => { const a = { ...axis('x', ['one', { id: 'two', needs: 'one' }]) }; assert.equal(needOf(a, a.options[1])?.id, 'one'); assert.equal(needOf({ ...a, act: false }, a.options[1]), undefined); });
test('a name is changed, and nothing is lost of a long prompt', () => {
  const long = 'p'.repeat(4000) + '!', s = book(); Object.assign(s.cast.a, { imagePrompt: long, imageNegativePrompt: long }); const { name: _n, ...rest } = s.cast.a, input = { ...rest, name: 'neu' };
  const next = planUpdateActor(s, 'a', input).script.cast.a; assert.deepEqual([next.name, next.imagePrompt, next.imageNegativePrompt], ['neu', long, long]); assert.throws(() => planUpdateActor(s, 'a', { ...input, imagePrompt: `x${long}` }), /4000/);
});
