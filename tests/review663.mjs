import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanMotion, isStill, STILL, strengthOf, USUAL, UTMOST } from '../src/core/poise.ts';
import { cleanMotionNow, describeMotionNow, motionNowByActor, movedBy, parseMotionTag, readMotionNow } from '../src/core/motionNow.ts';
import { parseChatReply } from '../src/core/chatStageParser.ts';
import { carrySnapshot } from '../src/core/chatEdit.ts';
import { buildChatLog, parseChatLog } from '../src/core/chatLog.ts';
import { replayWorldStateWithManual, validateWorldSnapshotUpdates } from '../src/core/interactiveBoard.ts';
import { buildCastStageGuide } from '../src/core/llmConfig.ts';
import { createSandboxedLuaRuntime } from '../src/core/byobuEngineRuntime.ts';
import { canPick, needOf, pickOption, sanitizeWorldScenes, startPlay } from '../src/core/worldScene.ts';
import { ENGINE_TEMPLATES } from '../src/core/byobuEngineTemplates.ts';

const cast = { narrator: { name: '語り' }, gofun: { name: '胡粉', voice: 'g' }, shilu: { name: 'シーリュ', voice: 's' } };

/* ---------- how deep a breath goes ---------- */
test('the depth of a breath is a strength like the others, and none is still written as before', () => {
  assert.deepEqual(cleanMotion({ breath: 1.6 }), { breath: 1.6 }); assert.deepEqual(cleanMotion({ breath: 9 }), { breath: UTMOST.breath });
  for (const none of [false, 0, -1]) assert.deepEqual(cleanMotion({ breath: none }), { breath: false }, 'an older version has to know it');
  for (const odd of [true, 'deep', null]) assert.equal(cleanMotion({ breath: odd }), undefined);
  assert.deepEqual([strengthOf({}, 'breath'), strengthOf({ breath: false }, 'breath'), strengthOf({ breath: 2 }, 'breath')], [USUAL.breath, 0, 2]);
  assert.ok(isStill(STILL) && isStill({ ...STILL, breath: 0 }) && !isStill({ ...STILL, breath: 0.1 }));
});

/* ---------- more or less than usual ---------- */
test('a reply names a character and how many times the usual', () => {
  assert.deepEqual(parseMotionTag('胡粉:breath=2,head=1.5', cast), { 'gofun:breath': 2, 'gofun:head': 1.5 });
  assert.deepEqual(parseMotionTag('gofun：呼吸＝200%、 髪 = 0', cast), { 'gofun:breath': 2, 'gofun:sway': 0 });
  assert.deepEqual(parseMotionTag('胡粉:normal', cast), Object.fromEntries(['breath', 'head', 'sway', 'lean', 'chest', 'hip', 'mouth', 'eye'].map((s) => [`gofun:${s}`, 1])));
  assert.deepEqual(parseMotionTag('胡粉:breath=99', cast), { 'gofun:breath': 4 });
  for (const odd of ['', '胡粉', '胡粉:', ':breath=2', '誰か:breath=2', 'narrator:breath=2', '胡粉:breath', '胡粉:breath=x', '胡粉:breath=', '胡粉:color=2', '__proto__:breath=2', '胡粉:constructor=2']) assert.deepEqual(parseMotionTag(odd, cast), {}, odd);
});
test('a script engine can name one, or all, and the one goes first', () => {
  assert.deepEqual(readMotionNow({ 胡粉: { breath: 1 }, '*': { breath: 2 } }, cast), { 'gofun:breath': 1, 'shilu:breath': 2 });
  assert.equal(Object.keys(readMotionNow({ '*': 'normal' }, cast)).length, 16);
  for (const odd of [null, undefined, 3, 'x', [], { gofun: 2 }, { gofun: null }, { gofun: { breath: NaN } }]) assert.deepEqual(readMotionNow(odd, cast), {});
  assert.deepEqual(readMotionNow({ gofun: { breath: 2 } }, undefined), {});
});
test('it goes by what the author has set, within bounds, and wakes nothing that was stopped', () => {
  const set = { breath: 0.5, head: 1.5, chest: 0, hip: false, look: 'off' };
  assert.deepEqual(movedBy(set, 'gofun', { 'gofun:breath': 2, 'gofun:head': 2, 'gofun:chest': 4, 'shilu:lean': 0 }), { ...set, breath: 1, head: UTMOST.head });
  assert.equal(movedBy(set, 'gofun', {}), set); assert.equal(movedBy(set, 'gofun', { 'gofun:breath': 1 }), set);
  assert.deepEqual(movedBy({}, 'gofun', { 'gofun:breath': 0 }), { breath: false }); assert.deepEqual(movedBy({ breath: false }, 'gofun', { 'gofun:breath': 3 }), { breath: false });
});
test('what is kept in a file is checked again', () => {
  assert.deepEqual(cleanMotionNow({ 'gofun:breath': 2, 'a:b:head': 9, 'gofun:colour': 2, breath: 2, ':breath': 2, '__proto__:breath': 2, 'gofun:head': '2' }), { 'gofun:breath': 2, 'a:b:head': 4 });
  assert.deepEqual(motionNowByActor({ 'gofun:breath': 2, 'gofun:head': 1, 'a:b:head': 0 }), { gofun: { breath: 2 }, 'a:b': { head: 0 } });
  assert.equal(describeMotionNow({ 'gofun:breath': 2, 'gofun:sway': 0.5, 'shilu:head': 1, 'gone:head': 2 }, cast), '立ち絵の動き: 胡粉（breath=2, sway=0.5）'); assert.equal(describeMotionNow({ 'gofun:head': 1 }, cast), '');
});

/* ---------- in a chat ---------- */
const reply = (text) => parseChatReply(text, { cast });
test('the mark is taken out of what is said and read', () => {
  const { lines, stageSnapshot } = reply('[[byobu:motion=胡粉:breath=2.5]]\n胡粉「はぁ……っ」\n走ってきた。[[byobu:motion=シーリュ:lean=0]]');
  assert.deepEqual(lines.map((l) => [l.speaker, l.text]), [['gofun', '「はぁ……っ」'], ['narrator', '走ってきた。']]); assert.deepEqual(stageSnapshot.motions, { 'gofun:breath': 2.5, 'shilu:lean': 0 });
  assert.equal('motions' in reply('胡粉「ええ。」').stageSnapshot, false); assert.equal(reply('[[byobu:motion=誰か:breath=2]]\n風。').lines.length, 1);
});
test('it lasts until it is changed, goes back with the chat, and needs no world', () => {
  const m = (id, ...texts) => ({ id, role: 'char', data: texts[0], swipes: texts, activeSwipe: 0, stageSnapshots: texts.map((t) => reply(t).stageSnapshot) });
  const all = [m('1', '[[byobu:motion=胡粉:breath=2,head=2]]', 'なし'), m('2', '胡粉「…」'), m('3', '[[byobu:motion=胡粉:breath=1]]')], at = (n, list = all) => replayWorldStateWithManual(undefined, list.slice(0, n), []).motions;
  assert.deepEqual([at(0), at(1), at(2), at(3)], [{}, { 'gofun:breath': 2, 'gofun:head': 2 }, { 'gofun:breath': 2, 'gofun:head': 2 }, { 'gofun:breath': 1, 'gofun:head': 2 }]);
  assert.deepEqual(at(2, [{ ...all[0], activeSwipe: 1 }, all[1]]), {}); assert.deepEqual(validateWorldSnapshotUpdates(undefined, null).motions, {});
});
test('a reply that is rewritten takes along only what a script had added', () => {
  const was = reply('[[byobu:motion=胡粉:breath=2]]\nあ').stageSnapshot, stored = { ...was, motions: { ...was.motions, 'shilu:head': 2 } };
  assert.deepEqual(carrySnapshot(stored, was, reply('い').stageSnapshot).motions, { 'shilu:head': 2 }); assert.deepEqual(carrySnapshot(stored, was, reply('[[byobu:motion=胡粉:breath=3]]\nい').stageSnapshot).motions, { 'gofun:breath': 3, 'shilu:head': 2 });
});
test('a log keeps it', () => {
  const snap = { emotions: {}, motions: { 'gofun:breath': 2 } }, session = { id: 's', cartridgeId: 'c', title: 't', updatedAt: 1, messages: [{ id: 'm', role: 'char', data: 'x', swipes: ['x'], activeSwipe: 0, stageSnapshots: [snap] }] };
  assert.deepEqual(parseChatLog(JSON.parse(buildChatLog(session, 'w'))).messages[0].stageSnapshots, [snap]);
});
test('the guide tells of it, with a name to put in', () => { const guide = buildCastStageGuide({ cast }); assert.match(guide, /\[\[byobu:motion=キャラ名:breath=2\]\]/); assert.match(guide, /normal/); });

/* ---------- from a script ---------- */
test('the template runs, reads and gives it', async () => {
  const lua = ENGINE_TEMPLATES.find((t) => t.id === 'figure_motion').lua, rt = await createSandboxedLuaRuntime(lua + '\nfunction init(ctx) local m = ctx.state.motion.gofun; host.log(m.breath); return { state = { motion = { ["胡粉"] = { breath = m.breath + 1 } } } } end');
  try {
    const ctx = { api: 1, surface: 'stage', state: { axes: {}, location: null, flags: {}, stats: {}, vars: {}, motion: { gofun: { breath: 1.5 } } }, pending: {}, seed: 1 };
    const ui = await rt.callHook('ui', ctx); assert.equal(ui.ui.buttons.length, 3);
    const press = async (id) => readMotionNow((await rt.callHook('on_button', ctx, id)).statePatch.motion, cast);
    assert.deepEqual(await press('motion_excited'), { 'gofun:breath': 2.5, 'gofun:chest': 1.5, 'shilu:breath': 2.5, 'shilu:chest': 1.5 }); assert.equal(Object.values(await press('motion_normal')).every((n) => n === 1), true); assert.equal((await press('motion_still'))['gofun:lean'], 0);
    const own = await rt.callHook('init', ctx); assert.deepEqual(readMotionNow(own.statePatch.motion, cast), { 'gofun:breath': 2.5 });
  } finally { rt.close(); }
});

/* ---------- the review of 6.6.2 ---------- */
test('no option waits for what can never be done', () => {
  const axis = (after, ...options) => ({ id: 'x', act: true, ...(after ? { after: 'src' } : {}), options: options.map(([id, needs, stays]) => ({ id, label: id, ...(needs ? { needs } : {}), ...(stays ? { stays } : {}) })) }), need = (a) => a.options.map((o) => needOf(a, o)?.id);
  assert.deepEqual(need(axis(true, ['sip', '', true], ['done', 'sip'])), [undefined, 'sip'], 'as it is meant');
  assert.deepEqual(need(axis(true, ['sip', 'done', true], ['done'])), [undefined, undefined], 'not counted'); assert.deepEqual(need(axis(true, ['one', 'two', true], ['two', 'one', true])), [undefined, undefined], 'each for the other');
  assert.deepEqual(need(axis(false, ['a', 'b'], ['b', 'c'], ['c', 'b'], ['d', 'gone'])), ['b', undefined, undefined, undefined]); assert.deepEqual(need({ ...axis(false, ['a', 'b'], ['b']), versus: true }), [undefined, undefined]);
  const [scene] = sanitizeWorldScenes([{ id: 's', actor: 'a', axes: [{ id: 'src', act: true, options: [{ id: 'pour' }] }, { ...axis(true, ['one', 'two', true], ['two', 'one', true]), after: 'src' }] }]); let play = startPlay(scene); const x = scene.axes[1], can = () => x.options.map((o) => canPick(scene, play, x, o));
  assert.equal(x.options[0].needs, 'two', 'what was written stays written'); assert.deepEqual(can(), [false, false]); play = pickOption(scene, play, 'src', 'pour'); assert.deepEqual(can(), [true, true]);
});
