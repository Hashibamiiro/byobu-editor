import test from 'node:test';
import assert from 'node:assert/strict';
import {
  expressionLabel,
  lookViewLabel,
  lookScopeLabel,
  lookScopeNote,
  normalizeLook,
  sameLook,
  formatLook,
  lookOptionLabel,
  optionLook,
  optionsForOutfit,
  resolveOutfitGroup,
  lookForOutfit,
  onstageActorIds,
  defaultLookActor,
  actorHasOutfits,
  outfitAbsenceNote,
  formatApplyNotice,
  nextGridIndex,
  splitOutfitOptions,
} from '../src/components/LeftPane/lookEditorModel.ts';

const cast = {
  narrator: {name: '地の文', slot: 0},
  rubi: {name: 'ルビー', slot: 1, expressions: {normal: 'rubi_normal', happy: 'rubi_happy'}},
  ametista: {name: 'アメティスタ', slot: 2, expressions: {normal: 'ame_normal'}},
  saphir: {name: 'サフィール', slot: 3, expressions: {normal: 'sap_normal'}},
  onyx: {name: 'オニキス', slot: 4, expressions: {normal: 'onyx_normal'}},
  cuilu: {name: 'ツイリュ', slot: 4, expressions: {normal: 'cuilu_normal'}},
};
const script = {
  cast,
  initialCast: ['rubi', 'ametista'],
  lines: [
    {speaker: 'narrator', text: 'narration'},
    {speaker: 'rubi', text: 'one', expression: 'happy'},
    {speaker: 'ametista', text: 'two', enter: ['saphir']},
    {speaker: 'saphir', text: 'three', exit: ['ametista']},
    {speaker: 'narrator', text: 'four', enter: ['onyx']},
    {speaker: 'onyx', text: 'five', replace: {onyx: 'cuilu'}},
    {speaker: 'cuilu', text: 'six'},
  ],
};

test('Japanese labels cover expression names, view mode and scope', () => {
  assert.equal(expressionLabel('normal'), '平常');
  assert.equal(expressionLabel('happy'), '微笑');
  assert.equal(expressionLabel('surprised'), '驚き');
  assert.equal(expressionLabel('武装時'), '武装時', 'unknown expression keys are shown as-is');
  assert.equal(expressionLabel(''), '—');
  assert.equal(lookViewLabel('upper'), '上半身');
  assert.equal(lookViewLabel('full'), '全身');
  assert.equal(lookScopeLabel('line'), 'この行だけ');
  assert.equal(lookScopeLabel('forward'), 'ここから次の指定まで');
  assert.match(lookScopeNote('line'), /この行にだけ/);
  assert.match(lookScopeNote('line'), /次の行/);
  assert.match(lookScopeNote('forward'), /次に.*指定した行/);
});

test('look normalization and formatting', () => {
  assert.equal(normalizeLook({}), null);
  assert.equal(normalizeLook({expression: '  ', outfit: ''}), null);
  assert.deepEqual(normalizeLook({expression: ' happy ', outfit: ' 差分テスト '}), {expression: 'happy', outfit: '差分テスト'});
  assert.deepEqual(normalizeLook({expression: 'happy'}), {expression: 'happy'});
  assert.equal(normalizeLook(null), null);

  assert.equal(sameLook({expression: 'happy'}, {expression: 'happy', outfit: undefined}), true);
  assert.equal(sameLook({expression: 'happy'}, {expression: 'happy', outfit: 'A'}), false);
  assert.equal(sameLook(null, null), true);
  assert.equal(sameLook(null, {expression: 'happy'}), false);

  assert.equal(formatLook({}), '指定なし');
  assert.equal(formatLook(null), '指定なし');
  assert.equal(formatLook({expression: 'happy'}), '表情：微笑');
  assert.equal(formatLook({expression: 'happy', outfit: '差分テスト'}), '表情：微笑・衣装：差分テスト');
  assert.equal(formatLook({outfit: '差分テスト'}), '衣装：差分テスト');
  assert.equal(formatLook({expression: '武装時'}), '表情：武装時');
});

test('look option helpers follow the core option shape', () => {
  const options = [
    {expression: 'normal', asset: 'rubi_normal'},
    {expression: 'happy', asset: 'rubi_happy'},
    {expression: 'normal', outfit: '制服', asset: 'rubi_seifuku_normal'},
    {expression: 'happy', outfit: '制服', asset: 'rubi_seifuku_happy'},
    {expression: 'normal', outfit: '私服', asset: 'rubi_shifuku_normal'},
  ];
  assert.equal(lookOptionLabel({expression: 'happy', asset: 'x'}), '微笑');
  assert.equal(lookOptionLabel({expression: 'happy', outfit: '制服', asset: 'x'}), '微笑・制服');
  assert.deepEqual(optionLook({expression: 'happy', asset: 'x'}), {expression: 'happy'});
  assert.deepEqual(optionLook({expression: 'happy', outfit: '制服', asset: 'x'}), {expression: 'happy', outfit: '制服'});
  assert.equal(optionsForOutfit(options, undefined).length, 2);
  assert.deepEqual(optionsForOutfit(options, '私服').map(o => o.expression), ['normal']);
  assert.deepEqual(optionsForOutfit(options, '存在しない'), []);

  assert.equal(resolveOutfitGroup(options, undefined), undefined, 'base group exists');
  assert.equal(resolveOutfitGroup(options, '制服'), '制服');
  assert.equal(resolveOutfitGroup(options, '存在しない'), undefined, 'falls back to base group');
  const outfitOnly = options.filter(o => o.outfit);
  assert.equal(resolveOutfitGroup(outfitOnly, undefined), '制服', 'falls back to first outfit when no base group');
  assert.equal(resolveOutfitGroup([], '制服'), undefined);

  assert.deepEqual(lookForOutfit(options, '制服', 'happy'), {expression: 'happy', outfit: '制服'});
  assert.deepEqual(lookForOutfit(options, '私服', 'happy'), {expression: 'normal', outfit: '私服'}, 'keeps expression only when the outfit has it');
  assert.deepEqual(lookForOutfit(options, undefined, 'happy'), {expression: 'happy'});
  assert.equal(lookForOutfit(options, '存在しない', 'happy'), null);
});

test('onstage actors include non-speakers and follow enter/exit/replace cues through the line', () => {
  assert.deepEqual(onstageActorIds(script, 0), ['rubi', 'ametista'], 'initial cast, narrator excluded');
  assert.deepEqual(onstageActorIds(script, 1), ['rubi', 'ametista']);
  assert.deepEqual(onstageActorIds(script, 2), ['rubi', 'ametista', 'saphir'], 'line enter applies at its own line');
  assert.deepEqual(onstageActorIds(script, 3), ['rubi', 'saphir'], 'line exit applies at its own line');
  assert.deepEqual(onstageActorIds(script, 4), ['rubi', 'saphir', 'onyx']);
  assert.deepEqual(onstageActorIds(script, 5), ['rubi', 'saphir', 'cuilu'], 'replace swaps actors in cast order');
  assert.deepEqual(onstageActorIds(script, 6), ['rubi', 'saphir', 'cuilu']);
  assert.deepEqual(onstageActorIds(script, 99), ['rubi', 'saphir', 'cuilu'], 'out of range clamps to last line');
  assert.deepEqual(onstageActorIds(script, -3), ['rubi', 'ametista'], 'negative clamps to first line');
});

test('legacy scripts without initialCast use every assigned stage slot and ignore unknown cues', () => {
  const legacy = {
    cast: {
      narrator: {name: '地の文', slot: 0},
      a: {name: 'A', slot: 1},
      b: {name: 'B', slot: 2},
      ghost: {name: 'G', slot: 0},
    },
    lines: [
      {speaker: 'a', text: 'x', enter: ['missing'], exit: ['ghost']},
      {speaker: 'b', text: 'y', exit: ['a']},
    ],
  };
  assert.deepEqual(onstageActorIds(legacy, 0), ['a', 'b']);
  assert.deepEqual(onstageActorIds(legacy, 1), ['b']);
  assert.deepEqual(onstageActorIds(null, 0), []);
  assert.deepEqual(onstageActorIds({cast: {}, lines: []}, 0), []);
});

test('default actor prefers the on-stage speaker, then the first on-stage actor', () => {
  assert.equal(defaultLookActor(script, 1), 'rubi');
  assert.equal(defaultLookActor(script, 0), 'rubi', 'narrator is not selectable; first on-stage actor wins');
  assert.equal(defaultLookActor(script, 3), 'saphir');
  assert.equal(defaultLookActor(script, 5), 'cuilu', 'replaced speaker');
  const none = {cast: {narrator: {name: '地の文', slot: 0}}, initialCast: [], lines: [{speaker: 'narrator', text: 'x'}]};
  assert.equal(defaultLookActor(none, 0), '');
});

test('outfit availability explains absence and missing variant assets', () => {
  assert.equal(actorHasOutfits(cast.ametista), false);
  assert.equal(actorHasOutfits({name: 'X', slot: 1, outfits: {}}), false);
  assert.equal(actorHasOutfits({name: 'X', slot: 1, outfits: {制服: 'x_seifuku'}}), true);
  assert.equal(actorHasOutfits({name: 'X', slot: 1, outfits: {empty: '  '}}), false);

  assert.equal(outfitAbsenceNote(cast.ametista, []), 'この人物には衣装の差分がありません。表情のみ変更できます。');
  assert.equal(outfitAbsenceNote({name: 'X', outfits: {欠落: 'missing'}}, []), '衣装の差分素材が見つからないため、衣装は変更できません。');
  assert.equal(outfitAbsenceNote({name: 'X', outfits: {制服: 'x_seifuku'}}, [{expression: 'normal', outfit: '制服', asset: 'x_seifuku'}]), '');
  assert.equal(actorHasOutfits({name: 'X', outfits: {a: ' ', b: 'x'}}), true);
});

test('apply notices describe the actor, line and scope', () => {
  const text = formatApplyNotice('ルビー', 2, {expression: 'happy', outfit: '制服'});
  assert.match(text, /ルビー/);
  assert.match(text, /3行目/);
  assert.match(text, /表情：微笑・衣装：制服/);
  const removed = formatApplyNotice('ルビー', 2, null);
  assert.match(removed, /ルビー/);
  assert.match(removed, /3行目/);
  assert.match(removed, /解除/);
});

test('outfit option partitioning keeps usable tiles and reports missing assets', () => {
  const options = [
    {expression: 'normal', asset: 'rubi_normal'},
    {expression: 'normal', outfit: '差分テスト', asset: 'rubi_standing_happy'},
    {expression: 'normal', outfit: '欠落', asset: 'missing'},
  ];
  const have = new Set(['rubi_normal', 'rubi_standing_happy']);
  const split = splitOutfitOptions(options, asset => have.has(asset));
  assert.deepEqual(split.usable.map(o => o.outfit), ['差分テスト']);
  assert.deepEqual(split.missing.map(o => o.outfit), ['欠落']);
  assert.deepEqual(splitOutfitOptions([], () => true), {usable: [], missing: []});
  const throws = splitOutfitOptions(options, () => { throw Error('boom'); });
  assert.equal(throws.usable.length, 2, 'a failing probe keeps the option usable instead of hiding it');
});

test('grid arrow keys move focus within bounds and columns', () => {
  assert.equal(nextGridIndex(0, 5, 'ArrowRight', 3), 1);
  assert.equal(nextGridIndex(2, 5, 'ArrowRight', 3), 3);
  assert.equal(nextGridIndex(4, 5, 'ArrowRight', 3), 4);
  assert.equal(nextGridIndex(0, 5, 'ArrowLeft', 3), 0);
  assert.equal(nextGridIndex(4, 5, 'ArrowDown', 3), 4);
  assert.equal(nextGridIndex(1, 5, 'ArrowDown', 3), 4);
  assert.equal(nextGridIndex(4, 5, 'ArrowUp', 3), 1);
  assert.equal(nextGridIndex(0, 6, 'End', 3), 5);
  assert.equal(nextGridIndex(5, 6, 'Home', 3), 0);
  assert.equal(nextGridIndex(0, 0, 'ArrowRight', 3), null);
  assert.equal(nextGridIndex(0, 5, 'a', 3), null);
  assert.equal(nextGridIndex(2, 5, 'ArrowDown', 0), null, 'zero columns are ignored');
});
