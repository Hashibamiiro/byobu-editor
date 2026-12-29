import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ASSET_LIMITS,
  imageMimeFromBytes,
  audioMimeFromFile,
  imageError,
  relatedAssetName,
  assetUsages,
  usagesForAsset,
  canDeleteAsset,
  tracksForAsset,
  checkTrimRange,
  checkSourceDuration,
  checkReplacementTrim,
  formatDurationMs,
  guessMimeForName,
  workSizeError,
} from '../src/core/assetTrashModel.ts';

function fixtureCard() {
  return {
    spec: 'chara_card_v3',
    data: {
      name: 'test',
      extensions: {
        byobu: {
          background: 'bg_evening',
          cast: {
            rubi: {
              name: 'ルビー', voice: 'v1', slot: 1,
              expressions: {normal: 'rubi_standing_normal', happy: 'rubi_standing_happy', armed: 'rubi_standing_armed'},
              outfits: {swimsuit: 'rubi_swimsuit'},
            },
            onyx: {
              name: 'オニキス', voice: 'v2', slot: 2,
              expressions: {normal: 'onyx_standing_normal'},
              sprites: {normal: 'onyx_sprite_normal'},
            },
          },
          initialCast: ['rubi'],
          lines: [
            {speaker: 'rubi', text: 'おはよう', image: 'cg_line', audioParts: ['voice_1'], art: {asset: 'cg_art'}},
            {speaker: 'rubi', text: 'またね', audioParts: ['voice_1', 'voice_2']},
          ],
          sounds: [
            {id: 's1', kind: 'se', asset: 'se_bell', start: 1, end: 1, volume: 50, loop: false, enabled: true, trimStartMs: 100, trimEndMs: 900},
            {id: 's2', kind: 'bgm', asset: 'bgm_old', start: 1, end: 2, volume: 20, loop: true, enabled: false},
          ],
        },
      },
    },
  };
}
const fixtureScenes = {
  version: 1,
  scenes: [{id: 'x', charId: 'rubi', label: '場面A', stages: [{index: 0, label: '平常', image: 'scene_img', text: '', audio: 'scene_voice'}]}],
};

test('usage map enumerates every byobu reference including disabled sounds, cast outfits and scenes', () => {
  const map = assetUsages(fixtureCard(), fixtureScenes);
  const labels = name => map.get(name) ?? [];
  assert.ok(labels('bg_evening').some(x => x.includes('背景')));
  assert.ok(labels('rubi_standing_normal').some(x => x.includes('rubi')));
  assert.ok(labels('rubi_swimsuit').some(x => x.includes('rubi')));
  assert.ok(labels('onyx_sprite_normal').some(x => x.includes('onyx')));
  assert.ok(labels('cg_line').some(x => x.includes('画像 1行')));
  assert.ok(labels('cg_art').some(x => x.includes('一枚絵 1行')));
  assert.ok(labels('voice_1').length >= 2, 'deduped labels for both lines');
  assert.ok(labels('voice_2').some(x => x.includes('台詞 2行')));
  assert.ok(labels('se_bell').some(x => x.includes('効果音') && x.includes('50%')));
  assert.ok(labels('bgm_old').some(x => x.includes('（無効）')), 'disabled saved sound is still referenced');
  assert.ok(labels('scene_img').some(x => x.includes('場面A')));
  assert.ok(labels('scene_voice').some(x => x.includes('場面A')));
  assert.deepEqual(labels('unused_sound'), []);
  assert.deepEqual(labels('clocktower'), []);
});

test('unused assets are deletable, used assets are blocked with a readable reason', () => {
  const card = fixtureCard(), scenes = fixtureScenes;
  assert.deepEqual(canDeleteAsset(card, 'clocktower', {scenes}), {ok: true, usages: [], reason: undefined});
  for (const used of ['bg_evening', 'rubi_standing_normal', 'voice_1', 'se_bell', 'scene_voice']) {
    const res = canDeleteAsset(card, used, {scenes});
    assert.equal(res.ok, false, used);
    assert.ok(res.usages.length > 0, used);
    assert.ok(res.reason.includes('使用中'), used);
  }
});

test('variant suffixes and disabled sound tracks are treated as related references', () => {
  assert.equal(relatedAssetName('rubi_standing_normal_01', 'rubi_standing_normal'), true);
  assert.equal(relatedAssetName('rubi_standing_normal', 'rubi_standing_normal_02'), true);
  assert.equal(relatedAssetName('rubi_standing_normal_01', 'rubi_standing_normal_02'), true);
  assert.equal(relatedAssetName('rubi_standing_normal', 'rubi_standing_happy'), false);
  const card = fixtureCard();
  const res = canDeleteAsset(card, 'rubi_standing_normal_03', {scenes: fixtureScenes});
  assert.equal(res.ok, false, 'a variant of a referenced base can still be selected by the resolver');
  assert.ok(res.usages.some(x => x.includes('rubi')));
  assert.equal(usagesForAsset(card, 'rubi_standing_normal_03', {scenes: fixtureScenes}).length > 0, true);
});

test('session logs/initial variables referencing an asset make deletion unsafe', () => {
  const card = fixtureCard();
  const sessions = [{messages: [{role: 'char', data: '前の場面で [[FUF:image=log_only_img]] を使った'}], scriptstate: {fuf_s1: 'var_img'}}];
  assert.equal(canDeleteAsset(card, 'clocktower', {scenes: fixtureScenes, sessions}).ok, true);
  assert.equal(canDeleteAsset(card, 'log_only_img', {scenes: fixtureScenes, sessions}).ok, false);
  assert.equal(canDeleteAsset(card, 'var_img', {scenes: fixtureScenes, sessions}).ok, false);
  const map = assetUsages(card, fixtureScenes, undefined, sessions);
  assert.ok((map.get('log_only_img') ?? []).some(x => x.includes('保存ログ')));
  assert.ok((map.get('var_img') ?? []).some(x => x.includes('初期変数') || x.includes('保存ログ')));

  const withVars = fixtureCard();
  withVars.data.extensions.risuai = {defaultVariables: 'fuf_s1=var_only_img\nfuf_cp1=通常=cp_img|事後=cp_img2'};
  assert.equal(canDeleteAsset(withVars, 'cp_img2', {scenes: fixtureScenes}).ok, false);
  assert.equal(canDeleteAsset(withVars, 'clocktower', {scenes: fixtureScenes}).ok, true);
});

test('legacy (non-native) cards cannot prove safety and disallow deletion', () => {
  const legacy = {spec: 'chara_card_v3', data: {name: 'legacy', extensions: {byobu: {cast: {}, lines: []}}}};
  const res = canDeleteAsset(legacy, 'some_image', {});
  assert.equal(res.ok, false);
  assert.ok(res.reason.includes('従来'));
  assert.equal(canDeleteAsset({data: {}}, 'some_image', {}).ok, false);
});

test('tracksForAsset combines saved sounds and live rows for trim constraints', () => {
  const card = fixtureCard();
  const tracks = tracksForAsset(card, [{id: 'live', kind: 'se', asset: 'se_bell', start: 2, end: 2, volume: 50, loop: false, enabled: true, trimStartMs: 50, trimEndMs: 1200}], 'se_bell');
  assert.equal(tracks.length, 2);
  assert.equal(checkSourceDuration(1200, tracks).ok, true);
  const short = checkSourceDuration(1000, tracks);
  assert.equal(short.ok, false);
  assert.ok(short.error.includes('1200'));
  assert.equal(checkSourceDuration(100, tracks).ok, false);
});

test('tracksForAsset keeps saved trim limits conservatively when a draft shortens them', () => {
  const card = fixtureCard();
  const tracks = tracksForAsset(card, [
    {id: 'live', kind: 'se', asset: 'se_bell', start: 1, end: 1, volume: 50, loop: false, enabled: true, trimStartMs: 0, trimEndMs: 400},
  ], 'se_bell');
  const short = checkSourceDuration(800, tracks);
  assert.equal(short.ok, false);
  assert.ok(short.error.includes('900'));
});

test('trim range validation blocks non-integer, out-of-range, reversed and empty ranges', () => {
  assert.deepEqual(checkTrimRange(2000, 0, 2000), {ok: true, start: 0, end: 2000, full: true});
  const cut = checkTrimRange(2000, 250, 1750);
  assert.deepEqual(cut, {ok: true, start: 250, end: 1750, full: false});
  for (const [s, e] of [[-1, 100], [10.5, 100], [100, 100], [300, 100], [0, 2001], [0, 0], [NaN, 100], [100, undefined]]) {
    const res = checkTrimRange(2000, s, e);
    assert.equal(res.ok, false, `${s}..${e}`);
    assert.ok(res.error.length > 0);
  }
});

test('replacement trim must keep existing referenced ranges playable', () => {
  const tracks = [{asset: 'se_bell', trimStartMs: 250, trimEndMs: 1750}];
  const ok = checkReplacementTrim(2200, 300, 2200, tracks);
  assert.equal(ok.ok, true);
  assert.equal(ok.full, false);
  const tooShort = checkReplacementTrim(2200, 300, 1800, tracks);
  assert.equal(tooShort.ok, false, 'effective 1500ms cannot satisfy 1750ms reference');
  assert.ok(tooShort.error.includes('1750'));
  const sourceShort = checkReplacementTrim(1200, 0, 1200, tracks);
  assert.equal(sourceShort.ok, false);
  assert.equal(checkReplacementTrim(2200, 0, 2200, [{asset: 'x'}]).ok, true);
});

test('media helpers detect image magic bytes, sound extensions and enforce limits', () => {
  assert.equal(imageMimeFromBytes(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'image/png');
  assert.equal(imageMimeFromBytes(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg');
  assert.equal(imageMimeFromBytes(Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])), 'image/webp');
  assert.equal(imageMimeFromBytes(Uint8Array.from([0x00, 0x01, 0x02])), '');
  assert.equal(imageMimeFromBytes(Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45])), '');

  assert.deepEqual(audioMimeFromFile('a.WAV', 'audio/wav'), {ext: 'wav', mime: 'audio/wav'});
  assert.deepEqual(audioMimeFromFile('voice.m4a', 'audio/mp4'), {ext: 'm4a', mime: 'audio/mp4'});
  assert.deepEqual(audioMimeFromFile('loop.flac', ''), {ext: 'flac', mime: 'audio/flac'});
  assert.equal(audioMimeFromFile('evil.wav', 'text/plain'), null);
  assert.equal(audioMimeFromFile('evil.exe', 'application/octet-stream'), null);
  assert.equal(audioMimeFromFile('nocase', 'audio/wav'), null);

  assert.equal(imageError({size: 0, width: 10, height: 10}).includes('空'), true);
  assert.equal(imageError({size: 10, width: 10, height: 10}), '');
  assert.ok(imageError({size: ASSET_LIMITS.singleBytes + 1, width: 10, height: 10}).includes('128MB'));
  assert.ok(imageError({size: 10, width: 1, height: 0}).includes('読み取れません'));
  assert.ok(imageError({size: 10, width: 8000, height: 6001}).includes('4800万画素'));
  assert.equal(imageError({size: 10, width: 8000, height: 6000}), '');
});

test('formatting and mime guessing helpers stay stable', () => {
  assert.equal(guessMimeForName('sound.wav'), 'audio/wav');
  assert.equal(guessMimeForName('pic.png'), 'image/png');
  assert.equal(guessMimeForName('plain'), '');
  assert.match(formatDurationMs(1250), /1\.25/);
  assert.match(formatDurationMs(1250), /1250/);
});

test('work total size guard allows same-size replacement and blocks overflow', () => {
  const total = ASSET_LIMITS.workBytes;
  assert.equal(workSizeError(total, 100, 100), '');
  assert.equal(workSizeError(total, 200, 100), '');
  assert.match(workSizeError(total, 100, 101), /512MB/);
  assert.equal(workSizeError(total - 50, 100, 150), '');
  assert.match(workSizeError(total - 50, 100, 151), /512MB/);
  assert.equal(workSizeError(NaN, 1, 2), '');
});
