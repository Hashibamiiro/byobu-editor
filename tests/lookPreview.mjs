import test from 'node:test';
import assert from 'node:assert/strict';
import {
  useLookPreview,
  setLookPreview,
  lookPreviewFor,
  appearanceAsset,
  voiceOnlySpeaker,
} from '../src/store/lookPreview.ts';
import {appearanceAt, lookOptions} from '../src/core/appearance.ts';

function fixture() {
  return {
    cast: {
      narrator: {name: '地の文', slot: 0, voice: 'vn'},
      rubi: {
        name: 'ルビー', slot: 1, voice: 'vr',
        expressions: {normal: 'rubi_normal', happy: 'rubi_happy'},
        sprites: {normal: 'rubi_normal'},
        outfits: {armor: 'rubi_armor'},
      },
      ametista: {
        name: 'アメティスタ', slot: 2, voice: 'va',
        expressions: {normal: 'ametista_normal', annoyed: 'ametista_annoyed'},
        sprites: {normal: 'ametista_normal', annoyed: 'ametista_annoyed'},
      },
      onyx: {name: 'オニキス', slot: 3, voice: 'vo', expressions: {normal: 'onyx_normal'}},
      cuilu: {name: 'ツイリュ', slot: 3, voice: 'vc', expressions: {normal: 'cuilu_normal'}},
    },
    initialCast: ['rubi', 'ametista'],
    lines: [
      {lineId: 'l0', speaker: 'rubi', expression: 'happy', text: 'a'},
      {lineId: 'l1', speaker: 'narrator', reaction: {ametista: 'annoyed'}, text: 'b'},
      {lineId: 'l2', speaker: 'narrator', looks: {ametista: {expression: 'normal'}}, text: 'c'},
      {lineId: 'l3', speaker: 'narrator', text: 'd'},
    ],
  };
}

test('setLookPreview stores and clears a preview immediately and ignores other owners', () => {
  setLookPreview(null);
  assert.equal(useLookPreview.getState().preview, null);
  const script = fixture();
  const preview = {owner: 'work-1', index: 1, script};
  setLookPreview(preview);
  assert.equal(useLookPreview.getState().preview, preview);
  assert.equal(lookPreviewFor(useLookPreview.getState().preview, 'work-1', script).active, true);
  assert.equal(lookPreviewFor(useLookPreview.getState().preview, 'work-2', script).active, false);
  assert.equal(lookPreviewFor(useLookPreview.getState().preview, 'work-1', script).index, 1);

  // Index is clamped inside the script; invalid preview scripts fall back to persisted.
  setLookPreview({owner: 'work-1', index: 99, script});
  assert.equal(lookPreviewFor(useLookPreview.getState().preview, 'work-1', script).index, 3);
  setLookPreview({owner: 'work-1', index: 0, script: {cast: {}, lines: []}});
  const fallbackScript = fixture();
  const restored = lookPreviewFor(useLookPreview.getState().preview, 'work-1', fallbackScript);
  assert.equal(restored.active, false);
  assert.equal(restored.script, fallbackScript);
  assert.equal(restored.index, null);
  setLookPreview(null);
  assert.equal(useLookPreview.getState().preview, null);
});

test('lookPreviewFor returns the cloned preview script and selected line without mutating persisted script', () => {
  const persisted = fixture();
  const cloned = structuredClone(persisted);
  cloned.lines[0].expression = 'normal';
  setLookPreview({owner: 'work-1', index: 2, script: cloned});
  const result = lookPreviewFor(useLookPreview.getState().preview, 'work-1', persisted);
  assert.equal(result.active, true);
  assert.equal(result.script, cloned);
  assert.equal(result.index, 2);
  assert.equal(persisted.lines[0].expression, 'happy');
  assert.equal(cloned.lines[0].expression, 'normal');
  setLookPreview(null);
});

test('appearanceAsset prefers placement emotion, then exact core look option, then outfit/expression fallbacks', () => {
  const script = fixture();
  const fakeOptions = [
    {expression: 'normal', asset: 'opt_normal'},
    {expression: 'happy', asset: 'opt_happy'},
  ];
  assert.equal(
    appearanceAsset(script, 0, 'rubi', {
      placementEmotion: 'happy',
      appearanceAt: () => ({expression: 'normal'}),
      lookOptions: () => fakeOptions,
    }),
    'rubi_happy', // placement merges actor expressions + sprites so expressions-only keys resolve
    'placement emotion takes precedence over script looks',
  );
  assert.equal(
    appearanceAsset(script, 0, 'rubi', {
      appearanceAt: () => ({expression: 'happy'}),
      lookOptions: () => fakeOptions,
    }),
    'opt_happy',
    'core lookOptions asset is preferred for the exact expression',
  );
  assert.equal(
    appearanceAsset(script, 0, 'rubi', {
      appearanceAt: () => ({expression: 'happy', outfit: 'armor'}),
      lookOptions: () => fakeOptions,
    }),
    'rubi_armor',
    'outfit asset resolves when no exact look option exists',
  );
  assert.equal(
    appearanceAsset(script, 0, 'rubi', {
      appearanceAt: () => ({expression: 'missing'}),
      lookOptions: () => fakeOptions,
    }),
    'rubi_normal',
    'unknown expression falls back to normal',
  );
});

test('appearanceAsset keeps legacy per-line speaker expression, reaction, line.image and normal fallback', () => {
  const script = fixture();
  // Speaker expression from legacy line field when core returns nothing.
  assert.equal(appearanceAsset(script, 0, 'rubi', {appearanceAt: () => ({}), lookOptions: () => []}), 'rubi_happy');
  // Non-speaking reaction.
  assert.equal(appearanceAsset(script, 1, 'ametista', {appearanceAt: () => ({}), lookOptions: () => []}), 'ametista_annoyed');
  // Unmentioned non-speaker uses normal.
  assert.equal(appearanceAsset(script, 1, 'rubi', {appearanceAt: () => ({}), lookOptions: () => []}), 'rubi_normal');
  // Explicit line.image keeps priority for the speaker on legacy scripts.
  const withImage = fixture();
  withImage.lines[0].image = 'rubi_special';
  assert.equal(appearanceAsset(withImage, 0, 'rubi', {appearanceAt: () => ({}), lookOptions: () => []}), 'rubi_special');
  // Unknown actor is empty rather than throwing.
  assert.equal(appearanceAsset(script, 0, 'ghost'), undefined);
});

test('core appearanceAt handles per-line and forward looks for speaker and non-speaking actors', () => {
  const script = fixture();
  // Legacy speaker expression and reaction.
  assert.deepEqual(appearanceAt(script, 0, 'rubi'), {expression: 'happy'});
  assert.deepEqual(appearanceAt(script, 1, 'ametista'), {expression: 'annoyed'});
  // Forward-declared look carries to later lines until overridden.
  assert.deepEqual(appearanceAt(script, 1, 'rubi'), {expression: 'normal'}, 'line 0 speaker look does not leak');
  const forward = fixture();
  forward.lines[1].looks = {rubi: {expression: 'happy', outfit: 'armor'}};
  assert.deepEqual(appearanceAt(forward, 1, 'rubi'), {expression: 'happy', outfit: 'armor'});
  assert.deepEqual(appearanceAt(forward, 3, 'rubi'), {expression: 'happy', outfit: 'armor'});
  forward.lines[3].looks = {rubi: {expression: 'normal'}};
  assert.deepEqual(appearanceAt(forward, 3, 'rubi'), {expression: 'normal', outfit: 'armor'});
  // lookOptions exposes expressions and outfits with assets.
  const options = lookOptions(script, 'rubi');
  assert.ok(options.some(o => o.expression === 'happy' && o.asset === 'rubi_happy'));
  assert.ok(options.some(o => o.outfit === 'armor' && o.asset === 'rubi_armor'));
  assert.equal(appearanceAsset(script, 0, 'rubi'), 'rubi_happy');
  // Offstage voice-only speaker detection is preserved for stage focus.
  assert.equal(voiceOnlySpeaker(script, 0, 'cuilu'), true);
  assert.equal(voiceOnlySpeaker(script, 0, 'rubi'), false);
});
