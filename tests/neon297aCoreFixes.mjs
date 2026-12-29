import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { zipSync, strToU8 } from 'fflate';

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (
        (specifier.startsWith('./') || specifier.startsWith('../')) &&
        !specifier.endsWith('.ts') &&
        !specifier.endsWith('.js')
      ) {
        return nextResolve(`${specifier}.ts`, context);
      }
      throw err;
    }
  },
});

const { nativeVars, nativeIssue } = await import('../src/core/native.ts');
const { planAddActor, planUpdateActor } = await import('../src/core/castManager.ts');
const { buildNewWorkCard } = await import('../src/core/newWork.ts');
const { lookOptions, lookAsset, applyLook } = await import('../src/core/appearance.ts');
const { parseAndStoreCharx } = await import('../src/core/charxParser.ts');

// ---------------------------------------------------------------------------
// 1. [HIGH-1 & HIGH-3] nativeVars & nativeIssue lockout prevention
// ---------------------------------------------------------------------------

test('HIGH-1/HIGH-3: nativeVars & nativeIssue allow narration-only works', () => {
  const { card } = buildNewWorkCard({
    title: '語りだけの夜',
    firstLineText: '静かな風が通り過ぎた。',
    character: null,
  });
  const byobu = card.data.extensions.byobu;
  assert.deepEqual(nativeVars(byobu), { fuf_markat: '0', fuf_scnt: '0' });
  assert.equal(nativeIssue(byobu), null);
});

test('HIGH-1/HIGH-3: nativeVars & nativeIssue allow initialCast: [] (all actors offstage)', () => {
  const script = {
    cast: {
      narrator: { name: '地の文', slot: 0, voice: '' },
      alice: { name: 'アリス', slot: 1, voice: 'yantar', expressions: { normal: 'alice_normal.png' } },
    },
    initialCast: [],
    lines: [
      { speaker: 'narrator', text: 'まだ誰もいない。' },
      { speaker: 'alice', text: 'お待たせ！', enter: ['alice'] },
    ],
  };
  assert.deepEqual(nativeVars(script, -1), { fuf_markat: '0', fuf_scnt: '0' });
  assert.deepEqual(nativeVars(script, 0), { fuf_markat: '0', fuf_scnt: '0' });
  const v1 = nativeVars(script, 1);
  assert.equal(v1?.fuf_sn1, 'alice');
  assert.equal(v1?.fuf_scnt, '1');
  assert.equal(nativeIssue(script), null);
});

test('HIGH-1/HIGH-3: nativeVars & nativeIssue allow stage actors without expressions.normal', () => {
  const scriptNoExpr = {
    cast: {
      narrator: { name: '地の文', slot: 0, voice: '' },
      alice: { name: 'アリス', slot: 1, voice: 'yantar', expressions: {} },
    },
    initialCast: ['alice'],
    lines: [{ speaker: 'alice', text: '立ち絵はまだありません。' }],
  };
  const v = nativeVars(scriptNoExpr);
  assert.ok(v, 'nativeVars must return vars object even without expressions.normal');
  assert.equal(v.fuf_sn1, 'alice');
  assert.equal(v.fuf_snm1, 'アリス');
  assert.equal(v.fuf_scnt, '1');
  assert.equal(v.fuf_s1, undefined);
  assert.equal(v.fuf_cp1, undefined);
  assert.equal(nativeIssue(scriptNoExpr), null);

  // Also test missing expressions property entirely
  const scriptUndefExpr = {
    cast: {
      narrator: { name: '地の文', slot: 0, voice: '' },
      bob: { name: 'ボブ', slot: 2, voice: '' },
    },
    initialCast: ['bob'],
    lines: [{ speaker: 'bob', text: 'よろしく。' }],
  };
  const v2 = nativeVars(scriptUndefExpr);
  assert.equal(v2?.fuf_sn2, 'bob');
  assert.equal(v2?.fuf_scnt, '2');
  assert.equal(v2?.fuf_s2, undefined);
  assert.equal(nativeIssue(scriptUndefExpr), null);
});

test('HIGH-1/HIGH-3: nativeVars & nativeIssue allow non-contiguous stage slots (e.g. slots 1 and 3)', () => {
  const script = {
    cast: {
      narrator: { name: '地の文', slot: 0, voice: '' },
      alice: { name: 'アリス', slot: 1, voice: 'yantar', expressions: { normal: 'alice_n.png' } },
      carol: { name: 'キャロル', slot: 3, voice: 'mio', expressions: { normal: 'carol_n.png' } },
    },
    initialCast: ['alice', 'carol'],
    lines: [{ speaker: 'alice', text: '2番は空いています。' }],
  };
  const v = nativeVars(script);
  assert.equal(v?.fuf_sn1, 'alice');
  assert.equal(v?.fuf_sn2, undefined);
  assert.equal(v?.fuf_sn3, 'carol');
  assert.equal(v?.fuf_scnt, '3');
  assert.equal(nativeIssue(script), null);
});

test('HIGH-1/HIGH-3: nativeVars & nativeIssue still reject truly invalid scripts', () => {
  // Invalid slot out of range (< 0 or > 7)
  const badSlotHigh = {
    cast: { a: { name: 'A', slot: 8, voice: '', expressions: { normal: 'a.png' } } },
    lines: [{ speaker: 'a', text: 'x' }],
  };
  assert.equal(nativeVars(badSlotHigh), null);
  assert.match(nativeIssue(badSlotHigh) ?? '', /0〜7/);

  const badSlotNeg = {
    cast: { a: { name: 'A', slot: -1, voice: '', expressions: { normal: 'a.png' } } },
    lines: [{ speaker: 'a', text: 'x' }],
  };
  assert.equal(nativeVars(badSlotNeg), null);
  assert.match(nativeIssue(badSlotNeg) ?? '', /0〜7/);

  // Duplicate slots in initialCast
  const dupSlot = {
    cast: {
      a: { name: 'A', slot: 1, voice: '', expressions: { normal: 'a.png' } },
      b: { name: 'B', slot: 1, voice: '', expressions: { normal: 'b.png' } },
    },
    initialCast: ['a', 'b'],
    lines: [{ speaker: 'a', text: 'x' }],
  };
  assert.equal(nativeVars(dupSlot), null);
  assert.match(nativeIssue(dupSlot) ?? '', /重複/);
});

// ---------------------------------------------------------------------------
// 2. [HIGH-2] Flat Record<string, string> outfits in castManager.ts
// ---------------------------------------------------------------------------

test('HIGH-2: planAddActor and planUpdateActor use flat Record<string, string> outfits compatible with appearance.ts', () => {
  const base = {
    cast: {
      narrator: { name: '地の文', slot: 0, voice: '' },
      alice: {
        name: 'アリス',
        slot: 1,
        voice: 'yantar',
        expressions: { normal: 'alice_normal.png' },
        sprites: { normal: 'alice_normal.png' },
      },
    },
    initialCast: ['alice'],
    lines: [{ lineId: 'l1', speaker: 'alice', text: 'こんにちは' }],
  };

  const added = planAddActor(base, {
    id: 'bob',
    name: 'ボブ',
    voice: 'ken',
    slot: 2,
    startOnStage: true,
    expressions: { normal: 'bob_normal.png' },
    outfits: { ' 制服 ': ' bob_uniform.png ', 空欄: '   ' },
  });
  assert.deepEqual(added.script.cast.bob.outfits, { 制服: 'bob_uniform.png' });

  // Verify appearance.ts recognizes the flat outfits directly
  const opts = lookOptions(added.script, 'bob');
  assert.ok(opts.some((o) => o.outfit === '制服' && o.asset === 'bob_uniform.png'));
  assert.equal(lookAsset(added.script, 'bob', { outfit: '制服' }), 'bob_uniform.png');
  const applied = applyLook(added.script, 0, 'bob', { outfit: '制服' }, 'line');
  assert.equal(applied.lines[0].lineLooks.bob.outfit, '制服');
});

test('HIGH-2: planUpdateActor preserves legacy outfit/costume and non-string fields safely', () => {
  const script = {
    cast: {
      narrator: { name: '地の文', slot: 0, voice: '' },
      alice: {
        name: 'アリス',
        slot: 1,
        voice: 'yantar',
        expressions: { normal: 'alice_normal.png' },
        outfits: { 制服: 'old_uniform.png', legacyNested: { normal: 'legacy.png' } },
        outfit: { 制服: 'legacy_uniform.png', 水着: 'alice_swim.png' },
        costume: { 浴衣: 'alice_yukata.png' },
        customMeta: { tag: 'keep-me' },
      },
    },
    initialCast: ['alice'],
    lines: [{ lineId: 'l1', speaker: 'alice', text: 'テスト' }],
  };

  // Editing only name/voice (outfits omitted) must NOT wipe any outfit/costume/legacy fields
  const nameOnly = planUpdateActor(script, 'alice', {
    name: 'アリス改',
    voice: 'yantar2',
    slot: 1,
  });
  assert.deepEqual(nameOnly.script.cast.alice.outfits, script.cast.alice.outfits);
  assert.deepEqual(nameOnly.script.cast.alice.outfit, script.cast.alice.outfit);
  assert.deepEqual(nameOnly.script.cast.alice.costume, script.cast.alice.costume);
  assert.deepEqual(nameOnly.script.cast.alice.customMeta, { tag: 'keep-me' });

  // Passing patch.outfits reconciles legacy outfit/costume string entries so deleted legacy outfits never resurrect, while keeping legacyNested
  const replaced = planUpdateActor(script, 'alice', {
    name: 'アリス',
    voice: 'yantar',
    slot: 1,
    outfits: { 制服: 'new_uniform.png', 水着: 'alice_swim.png', 浴衣: 'alice_yukata.png' },
  });
  assert.deepEqual(replaced.script.cast.alice.outfits, {
    制服: 'new_uniform.png',
    水着: 'alice_swim.png',
    浴衣: 'alice_yukata.png',
    legacyNested: { normal: 'legacy.png' },
  });
  assert.equal(replaced.script.cast.alice.outfit, undefined);
  assert.equal(replaced.script.cast.alice.costume, undefined);

  // Clearing flat outfits with {} removes legacy string entries while keeping non-string legacyNested intact
  const cleared = planUpdateActor(script, 'alice', {
    name: 'アリス',
    voice: 'yantar',
    slot: 1,
    outfits: {},
  });
  assert.deepEqual(cleared.script.cast.alice.outfits, {
    legacyNested: { normal: 'legacy.png' },
  });
  assert.equal(cleared.script.cast.alice.outfit, undefined);
  assert.equal(cleared.script.cast.alice.costume, undefined);
});

// ---------------------------------------------------------------------------
// 3. [MED-2] Exclude replace target IDs when materializing implicit initialCast
// ---------------------------------------------------------------------------

test('MED-2: planAddActor & planUpdateActor exclude line.replace and afterCast.replace targets from materialized initialCast', () => {
  const scriptWithStartReplace = {
    cast: {
      narrator: { name: '地の文', slot: 0, voice: '' },
      alice: { name: 'アリス', slot: 1, voice: 'yantar', expressions: { normal: 'a.png' } },
      alice_alt: { name: 'アリス交代', slot: 1, voice: 'yantar', expressions: { normal: 'a2.png' } },
    },
    // initialCast intentionally omitted
    lines: [
      { lineId: 'l1', speaker: 'alice', text: '交代前' },
      { lineId: 'l2', speaker: 'alice_alt', text: '交代後', replace: { alice: 'alice_alt' } },
    ],
  };

  // Adding a new actor on slot 2 (startOnStage: true) must NOT include alice_alt in initialCast
  const addedOn = planAddActor(scriptWithStartReplace, {
    id: 'bob',
    name: 'ボブ',
    slot: 2,
    startOnStage: true,
    expressions: { normal: 'b.png' },
  });
  assert.deepEqual(addedOn.script.initialCast, ['alice', 'bob']);

  // Adding a new actor on slot 2 (startOnStage: false) must NOT include alice_alt in initialCast
  const addedOff = planAddActor(scriptWithStartReplace, {
    id: 'bob',
    name: 'ボブ',
    slot: 2,
    startOnStage: false,
    expressions: { normal: 'b.png' },
  });
  assert.deepEqual(addedOff.script.initialCast, ['alice']);

  // Same for afterCast.replace + planUpdateActor
  const scriptWithAfterReplace = {
    cast: {
      narrator: { name: '地の文', slot: 0, voice: '' },
      alice: { name: 'アリス', slot: 1, voice: 'yantar', expressions: { normal: 'a.png' } },
      alice_alt: { name: 'アリス交代', slot: 1, voice: 'yantar', expressions: { normal: 'a2.png' } },
    },
    lines: [
      { lineId: 'l1', speaker: 'alice', text: '交代前', afterCast: { replace: { alice: 'alice_alt' } } },
      { lineId: 'l2', speaker: 'alice_alt', text: '交代後' },
    ],
  };
  const updated = planUpdateActor(scriptWithAfterReplace, 'alice', {
    name: 'アリス改',
    slot: 1,
    startOnStage: true,
  });
  assert.deepEqual(updated.script.initialCast, ['alice']);
});

// ---------------------------------------------------------------------------
// 4. [MED-2 / LOW-3] Optional id?: string in NewWorkCharacterInput
// ---------------------------------------------------------------------------

test('MED-2/LOW-3: buildNewWorkCard respects custom character.id and falls back on invalid/narrator', () => {
  const custom = buildNewWorkCard({
    title: 'カスタムID作品',
    firstLineText: 'はじめまして。',
    character: {
      id: '  robbia_01  ',
      name: 'ロビア',
      voice: 'yantar',
      expressions: { normal: 'robbia_normal.png' },
    },
  });
  assert.equal(custom.actorId, 'robbia_01');
  const byobu = custom.card.data.extensions.byobu;
  assert.ok(byobu.cast.robbia_01);
  assert.equal(byobu.cast.robbia_01.name, 'ロビア');
  assert.deepEqual(byobu.initialCast, ['robbia_01']);
  assert.equal(byobu.lines[0].speaker, 'robbia_01');

  // 'narrator' or whitespace falls back to generateActorId
  const narratorId = buildNewWorkCard({
    title: 'フォールバック1',
    firstLineText: 'こんにちは。',
    character: { id: 'narrator', name: 'アリス' },
  });
  assert.equal(narratorId.actorId, 'actor');

  const blankId = buildNewWorkCard({
    title: 'フォールバック2',
    firstLineText: 'こんにちは。',
    character: { id: '   ', name: 'Alice' },
  });
  assert.equal(blankId.actorId, 'alice');
});

// ---------------------------------------------------------------------------
// 5. [DEEPSEEK R1] Validate afterCast during .charx import
// ---------------------------------------------------------------------------

function makeCharxFile(cardObj) {
  const zipped = zipSync({
    'card.json': strToU8(JSON.stringify(cardObj)),
  });
  const blob = new Blob([zipped], { type: 'application/zip' });
  return Object.assign(blob, { name: 'test.charx' });
}

test('DEEPSEEK R1: parseAndStoreCharx rejects malformed afterCast (bad exitAnim, unknown actor, extra keys)', async () => {
  const makeCard = (afterCast) => ({
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data: {
      name: 'afterCast検証テスト',
      extensions: {
        byobu: {
          cast: {
            narrator: { name: '地の文', slot: 0, voice: '' },
            alice: { name: 'アリス', slot: 1, voice: 'yantar', expressions: { normal: 'a.png' } },
          },
          initialCast: ['alice'],
          lines: [
            { lineId: 'l1', speaker: 'alice', text: 'さようなら。', afterCast },
          ],
        },
      },
    },
  });

  // 1. Bad exitAnim preset
  await assert.rejects(
    () => parseAndStoreCharx(makeCharxFile(makeCard({ exit: ['alice'], exitAnim: { preset: 'not-a-preset' } }))),
    /1行目の終了時の退場のアニメーション指定が不正/,
  );

  // 2. Unknown actor in afterCast.exit
  await assert.rejects(
    () => parseAndStoreCharx(makeCharxFile(makeCard({ exit: ['ghost'] }))),
    /1行目の終了時の退場指定/,
  );

  // 3. Extra unknown key in afterCast
  await assert.rejects(
    () => parseAndStoreCharx(makeCharxFile(makeCard({ exit: ['alice'], bogusKey: 123 }))),
    /1行目の終了時の登場・退場・交代の指定が不正/,
  );
});
