// Scenes one can enter from a character's picture, with 胡粉's rock-paper-scissors as the first.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cancelPicks, confirmPicks, pickOption, sanitizeWorldScenes, sceneStage, sceneSummary, sceneTemplate, startPlay } from '../src/core/worldScene.ts';
import { collectWorldImageRefs, missingWorldImage, sanitizeWorldManifest } from '../src/core/interactiveBoard.ts';
import { buildPromptPipeline } from '../src/core/promptPipeline.ts';
import { optionalImages } from '../src/core/packed.ts';
import { stripPrivateForAudience } from '../src/core/audienceStrip.ts';
import { mergeWorldManifests } from '../src/core/worldManifestMerge.ts';

const janken = () => ({
  id: 'janken', label: '胡粉とじゃんけんをする', actor: 'gofun', exitLabel: '胡粉とのじゃんけんを終える', backdrop: 'view_gofun', summary: '胡粉とじゃんけんをして、{tally}だった。',
  axes: [
    { id: 'time', label: '時間帯', dock: 'left', applyMode: 'confirm', options: [{ id: 'day', label: '通常' }, { id: 'evening', label: '夕方', backdrop: 'view_evening' }, { id: 'night', label: '夜', backdrop: 'view_night' }] },
    { id: 'hand', label: 'じゃんけん', dock: 'right', applyMode: 'confirm', versus: true, options: [
      { id: 'rock', label: 'グー', expression: 'グー', beats: ['scissors'] }, { id: 'scissors', label: 'チョキ', expression: 'チョキ', beats: ['paper'] }, { id: 'paper', label: 'パー', expression: 'パー', beats: ['rock'] }] },
    { id: 'dress', label: '服装', dock: 'bottom', applyMode: 'immediate', options: [{ id: 'usual', label: 'いつもの' }, { id: 'winter', label: '冬着', outfit: '冬着' }] },
  ],
});
const scene = sanitizeWorldScenes([janken()])[0];
const HANDS = ['rock', 'scissors', 'paper'];
const draws = (id) => () => (HANDS.indexOf(id) + 0.5) / 3;

test('a scene starts as it is, with nothing decided', () => {
  const p = startPlay(scene);
  assert.deepEqual(p.chosen, { time: 'day', dress: 'usual' });
  assert.equal(p.drawn, null);
  assert.deepEqual(sceneStage(scene, p), { backdrop: 'view_gofun', look: {} });
});

test('the time of day is seen before it is confirmed, and can be taken back', () => {
  let p = pickOption(scene, startPlay(scene), 'time', 'night');
  assert.equal(sceneStage(scene, p).backdrop, 'view_night');
  assert.equal(sceneStage(scene, cancelPicks(p)).backdrop, 'view_gofun');
  p = confirmPicks(scene, p, () => { throw Error('nothing to draw'); });
  assert.equal(sceneStage(scene, p).backdrop, 'view_night'); assert.deepEqual(p.preview, {});
  assert.deepEqual(pickOption(scene, p, 'time', 'night').preview, {}, 'already so');
});

test('the other hand does not exist before the confirmation', () => {
  const p = pickOption(scene, startPlay(scene), 'hand', 'rock');
  assert.equal(p.drawn, null); assert.deepEqual(sceneStage(scene, p).look, {});
  assert.ok(!JSON.stringify(p).includes('theirs'));
});

test('all nine pairs are judged from the reader', () => {
  const expected = { rock: { rock: 'draw', scissors: 'win', paper: 'lose' }, scissors: { rock: 'lose', scissors: 'draw', paper: 'win' }, paper: { rock: 'win', scissors: 'lose', paper: 'draw' } };
  for (const mine of HANDS) for (const theirs of HANDS) {
    const p = confirmPicks(scene, pickOption(scene, startPlay(scene), 'hand', mine), draws(theirs));
    assert.deepEqual(p.drawn, { axis: 'hand', mine, theirs, result: expected[mine][theirs] });
    assert.equal(sceneStage(scene, p).look.expression, { rock: 'グー', scissors: 'チョキ', paper: 'パー' }[theirs]);
    assert.equal(p.tally[expected[mine][theirs]], 1);
  }
});

test('one confirmation takes both sides and draws once; the hand then stays', () => {
  let calls = 0; const once = () => { calls += 1; return 0.9; };
  let p = pickOption(scene, pickOption(scene, startPlay(scene), 'time', 'evening'), 'hand', 'rock');
  p = confirmPicks(scene, p, once);
  assert.equal(calls, 1);
  assert.deepEqual(sceneStage(scene, p), { backdrop: 'view_evening', look: { expression: 'パー' } });
  assert.equal(confirmPicks(scene, p, once), p, 'nothing new to confirm'); assert.equal(calls, 1);
  // Changing the time leaves the hand; reaching for the next one lowers it.
  assert.equal(sceneStage(scene, pickOption(scene, p, 'time', 'night')).look.expression, 'パー');
  const next = pickOption(scene, p, 'hand', 'rock');
  assert.equal(next.drawn, null); assert.equal(next.tally.lose, 1); assert.deepEqual(next.preview, { hand: 'rock' });
});

test('every hand can come, for any random number', () => {
  const seen = new Set();
  for (const r of [0, 0.32, 0.34, 0.65, 0.67, 0.999999, 1, NaN]) seen.add(confirmPicks(scene, pickOption(scene, startPlay(scene), 'hand', 'rock'), () => r).drawn.theirs);
  assert.deepEqual([...seen].sort(), [...HANDS].sort());
});

test('clothes can sit below, and a hand is shown over them', () => {
  let p = pickOption(scene, startPlay(scene), 'dress', 'winter');
  assert.deepEqual(sceneStage(scene, p).look, { outfit: '冬着' });
  p = confirmPicks(scene, pickOption(scene, p, 'hand', 'rock'), draws('rock'));
  assert.deepEqual(sceneStage(scene, p).look, { expression: 'グー' });
});

test('the summary counts, and says nothing about a game not played', () => {
  const say = (w, l, d) => `${w}勝${l}敗${d}分け`;
  assert.equal(sceneSummary(scene, startPlay(scene), say), '');
  const p = confirmPicks(scene, pickOption(scene, startPlay(scene), 'hand', 'rock'), draws('scissors'));
  assert.equal(sceneSummary(scene, p, say), '胡粉とじゃんけんをして、1勝0敗0分けだった。');
  assert.equal(sceneSummary({ ...scene, summary: undefined }, p, say), '');
});

test('strange data is cleaned, and an edited scene does not break a running one', () => {
  const [s] = sanitizeWorldScenes([{ ...janken(), axes: [...janken().axes, { id: '__proto__', options: [{}] }, { id: 'time', options: [] }, { id: 'second', versus: true, options: [{ id: 'x' }] }], extra: 1 }, null, { id: 'janken' }, 5]);
  assert.equal(s.extra, undefined);
  assert.deepEqual(s.axes.map((a) => a.id), ['time', 'hand', 'dress', 'axis_4', 'time_2', 'second']);
  assert.deepEqual(s.axes.filter((a) => a.versus).map((a) => a.id), ['hand'], 'one hand per scene');
  assert.deepEqual(sanitizeWorldScenes([janken(), janken()]).map((x) => x.id), ['janken', 'janken_2'], 'nothing is lost for its name');
  assert.deepEqual(sanitizeWorldScenes('x'), []);
  const p = confirmPicks(scene, pickOption(scene, startPlay(scene), 'hand', 'rock'), draws('rock'));
  const gone = { ...scene, axes: [] };
  assert.deepEqual(sceneStage(gone, p), { backdrop: 'view_gofun', look: {} });
  assert.equal(pickOption(gone, p, 'hand', 'rock'), p);
  assert.deepEqual(sanitizeWorldScenes(sanitizeWorldScenes([janken()])), sanitizeWorldScenes([janken()]));
});

test('its pictures belong to the work: saved, checked, and merged between tabs', () => {
  const world = { version: 2, axes: [], boards: [], statusItems: [], scenes: [janken()] };
  assert.deepEqual(sanitizeWorldManifest(world).scenes[0].axes.length, 3);
  assert.equal(sanitizeWorldManifest({ version: 2 }).scenes, undefined, 'other works stay as they are');
  assert.deepEqual(collectWorldImageRefs(world).map((r) => r.asset), ['view_gofun', 'view_evening', 'view_night']);
  assert.match(missingWorldImage(world, (n) => ['view_gofun', 'view_evening'].includes(n)), /view_night/);
  const a = structuredClone(world), b = structuredClone(world);
  a.scenes[0].label = 'A'; b.scenes[0].axes[0].options[1].label = 'B';
  const merged = mergeWorldManifests(world, a, b);
  assert.ok(merged.ok); assert.equal(merged.manifest.scenes[0].label, 'A'); assert.equal(merged.manifest.scenes[0].axes[0].options[1].label, 'B');
  b.scenes[0].label = 'C';
  assert.equal(mergeWorldManifests(world, a, b).ok, false);
});

test('the template is a complete game', () => {
  const t = sanitizeWorldScenes([sceneTemplate('janken', { id: 'n', actor: 'gofun', name: '胡粉', backdrop: 'view_gofun', expressions: ['normal', 'グー', 'パー'] })])[0];
  assert.equal(t.label, '胡粉とじゃんけんをする'); assert.equal(t.exitLabel, '胡粉とのじゃんけんを終える');
  assert.deepEqual(t.axes.map((a) => [a.dock, a.applyMode]), [['left', 'confirm'], ['right', 'confirm']]);
  assert.deepEqual(t.axes[1].options.map((o) => o.expression), ['グー', undefined, 'パー'], 'pictures that exist are filled in');
  for (const o of t.axes[1].options) assert.equal(o.beats.length, 1);
});

test('a work for viewing takes the scene and all its pictures along', () => {
  const world = { version: 2, axes: [], boards: [], statusItems: [], scenes: [janken()] };
  const script = { background: 'view_gofun', cast: { gofun: { name: '胡粉', slot: 1, voice: 'v', expressions: { normal: 'n', グー: 'g', チョキ: 'c', パー: 'p' }, outfits: { 冬着: 'w' } } }, lines: [] };
  const records = ['view_gofun', 'view_evening', 'view_night', 'n', 'g', 'c', 'p', 'w', 'unused'].map((name) => ({ name, mime: 'image/png' }));
  assert.deepEqual(optionalImages(records, [], script, undefined, true, world), ['unused']);
  const card = { spec: 'chara_card_v3', data: { name: 'w', extensions: { byobu: script, byobuWorld: world } } };
  const out = stripPrivateForAudience(structuredClone(card)) ?? card;
  assert.deepEqual(out.data.extensions.byobuWorld.scenes, world.scenes);
});

test('the hands of a game are not offered to the AI as expressions', () => {
  const preset = { id: 'p', name: 'p', baseUrl: '', model: '', temperature: 0, maxTokens: 256, maxContextTokens: 8192, stream: false, systemPrompt: '', customPrompts: [], phiPrompt: '' };
  const cast = { gofun: { name: '胡粉', slot: 1, voice: 'v', expressions: { normal: 'n', smile: 's', グー: 'g', チョキ: 'c', パー: 'p' } } };
  const guide = (lines, scenes) => buildPromptPipeline({ preset, script: { cast, lines }, stageTagGuide: true, history: [], userInput: 'x', scenes }).messages[0].content.match(/表情: ([^）]*)）/)[1];
  assert.equal(guide([], undefined), 'normal, smile, グー, チョキ, パー');
  assert.equal(guide([], [scene]), 'normal, smile');
  // One the author uses in the script is an expression like the others.
  assert.equal(guide([{ speaker: 'gofun', text: 'x', looks: { gofun: { expression: 'パー' } } }], [scene]), 'normal, smile, パー');
});
