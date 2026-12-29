import test from 'node:test';
import assert from 'node:assert/strict';
import {
  archivedAssetRefs,
  assetReferenceSummary,
  assetReferenceWarningLines,
  canDeleteAsset,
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
            rubi: { name: 'ルビー', voice: 'v1', slot: 1, expressions: { normal: 'rubi_standing_normal' } },
            onyx: { name: 'オニキス', voice: 'v2', slot: 2, expressions: { normal: 'onyx_standing_normal' } },
          },
          initialCast: ['rubi'],
          lines: [
            { speaker: 'rubi', text: 'おはよう', image: 'cg_line', audioParts: ['voice_1'], art: { asset: 'cg_art' } },
            { speaker: 'rubi', text: 'またね', audioParts: ['voice_1', 'voice_2'] },
          ],
          sounds: [
            { id: 's1', kind: 'se', asset: 'se_bell', start: 1, end: 1, volume: 50, loop: false, enabled: true },
          ],
        },
      },
    },
  };
}

const fixtureScenes = {
  version: 1,
  scenes: [{ id: 'x', charId: 'rubi', label: '場面A', stages: [{ index: 0, label: '平常', image: 'scene_img', text: '', audio: 'scene_voice' }] }],
};

test('archived line metadata refs cover art.asset, audioParts, detachedAudioParts and image', () => {
  const archived = [
    {
      id: 't-art',
      index: 6,
      line: {
        speaker: 'onyx',
        text: '秘密の本文',
        art: { asset: 'entrance', endLine: 8 },
        audioParts: ['voice7'],
        detachedAudioParts: ['detached7'],
        image: 'line_image7',
      },
    },
    { id: 't-other', index: 2, line: { art: { asset: 'evening' }, image: 'unrelated_img' } },
  ];
  const artRefs = archivedAssetRefs(archived, 'entrance');
  assert.equal(artRefs.length, 1);
  assert.equal(artRefs[0].trashId, 't-art');
  assert.equal(artRefs[0].index, 6);
  assert.deepEqual(artRefs[0].kinds, ['一枚絵']);
  assert.deepEqual(archivedAssetRefs(archived, 'voice7')[0].kinds, ['台詞音声']);
  assert.deepEqual(archivedAssetRefs(archived, 'detached7')[0].kinds, ['保留音声']);
  assert.deepEqual(archivedAssetRefs(archived, 'line_image7')[0].kinds, ['画像']);
  assert.deepEqual(archivedAssetRefs(archived, 'unused'), []);

  // Malformed archived rows are ignored instead of throwing.
  assert.deepEqual(archivedAssetRefs([
    null,
    undefined,
    { id: 'bad', line: null },
    { id: 'bad2', line: { audioParts: 'not-an-array', image: '   ' } },
  ], 'entrance'), []);
});

test('archived refs match resolver variants and count each deleted line once', () => {
  const archived = [{
    id: 'a',
    index: 0,
    line: { audioParts: ['voice_01'], image: 'line_base', art: { asset: 'art_base' } },
  }];
  assert.equal(archivedAssetRefs(archived, 'voice').length, 1);
  assert.equal(archivedAssetRefs(archived, 'voice_02').length, 1);
  assert.equal(archivedAssetRefs(archived, 'line_base_01').length, 1);
  assert.equal(archivedAssetRefs(archived, 'art_base_03').length, 1);
  assert.equal(archivedAssetRefs(archived, 'other').length, 0);
  assert.deepEqual(archivedAssetRefs(archived, 'art_base')[0].kinds, ['一枚絵']);
});

test('canDeleteAsset blocks archived-only refs with count and kind and keeps unused deletable', () => {
  const card = fixtureCard();
  const archived = [{
    id: 't-cg',
    index: 6,
    line: {
      speaker: 'onyx',
      text: '秘密の本文',
      art: { asset: 'entrance' },
      audioParts: ['voice_7'],
      detachedAudioParts: ['detached_1'],
      image: 'line_img',
    },
  }];
  for (const [name, kind] of [
    ['entrance', '一枚絵'],
    ['voice_7', '台詞音声'],
    ['detached_1', '保留音声'],
    ['line_img', '画像'],
  ]) {
    const res = canDeleteAsset(card, name, { scenes: fixtureScenes, archivedLines: archived });
    assert.equal(res.ok, false, name);
    assert.ok(res.reason.includes('削除した行'), `${name}: ${res.reason}`);
    assert.ok(res.reason.includes('1件'), `${name}: ${res.reason}`);
    assert.ok(res.reason.includes(kind), `${name}: ${res.reason}`);
    // Only metadata counts/kind labels are exposed; archived text/speaker stay out of the reason.
    assert.ok(!res.reason.includes('秘密の本文'), `${name}: ${res.reason}`);
    assert.ok(!res.reason.includes('オニキス'), `${name}: ${res.reason}`);
  }
  assert.equal(canDeleteAsset(card, 'unused_item', { scenes: fixtureScenes, archivedLines: archived }).ok, true);
  // No archived lines keeps the pre-existing behavior.
  assert.equal(canDeleteAsset(card, 'entrance', { scenes: fixtureScenes }).ok, true);
});

test('shared live + archived references report both counts and stay undeletable', () => {
  const card = fixtureCard();
  const archived = [{ id: 't1', index: 6, line: { audioParts: ['voice_1'], art: { asset: 'cg_art' } } }];
  const summary = assetReferenceSummary(card, 'voice_1', { scenes: fixtureScenes, archivedLines: archived });
  assert.ok(summary.live.length >= 2);
  assert.equal(summary.liveCount, summary.live.length);
  assert.equal(summary.liveLineCount, 2);
  assert.equal(summary.deletedCount, 1);
  assert.equal(summary.shared, true);
  assert.deepEqual(summary.deletedKinds, ['台詞音声']);
  const res = canDeleteAsset(card, 'voice_1', { scenes: fixtureScenes, archivedLines: archived });
  assert.equal(res.ok, false);
  assert.ok(res.reason.includes('使用中'), res.reason);
  assert.ok(res.reason.includes('削除した行'), res.reason);
  assert.ok(res.reason.includes('1件'), res.reason);

  const artSummary = assetReferenceSummary(card, 'cg_art', {
    scenes: fixtureScenes,
    archivedLines: [{ id: 't2', index: 3, line: { art: { asset: 'cg_art' } } }],
  });
  assert.equal(artSummary.shared, true);
  assert.deepEqual(artSummary.deletedKinds, ['一枚絵']);

  const liveOnly = assetReferenceSummary(card, 'voice_2', { scenes: fixtureScenes, archivedLines: archived });
  assert.ok(liveOnly.liveCount > 0);
  assert.equal(liveOnly.deletedCount, 0);
  assert.equal(liveOnly.shared, false);
});

test('asset reference summary keeps live and deleted metadata counts separate', () => {
  const card = fixtureCard();
  const archived = [{ id: 't1', index: 1, line: { image: 'archived_img' } }];
  const summary = assetReferenceSummary(card, 'archived_img', { scenes: fixtureScenes, archivedLines: archived });
  assert.deepEqual(summary.live, []);
  assert.equal(summary.liveCount, 0);
  assert.equal(summary.liveLineCount, 0);
  assert.equal(summary.deletedCount, 1);
  assert.equal(summary.shared, false);
  assert.equal(summary.totalCount, 1);
  assert.deepEqual(summary.deleted.map(d => d.trashId), ['t1']);
  assert.deepEqual(summary.deletedKinds, ['画像']);
});

test('replacement warnings state deleted count, shared live refs and swap/restore effects', () => {
  const archivedOnly = assetReferenceSummary(fixtureCard(), 'archived_img', {
    scenes: fixtureScenes,
    archivedLines: [{ id: 't1', line: { image: 'archived_img' } }],
  });
  const lines = assetReferenceWarningLines(archivedOnly);
  const text = lines.join('\n');
  assert.ok(lines.length >= 3);
  assert.match(text, /削除した行 1件（画像）/);
  assert.ok(text.includes('素材名'));
  assert.ok(text.includes('新しい'));
  assert.ok(text.includes('元の素材'));
  assert.ok(text.includes('ごみ箱'));
  assert.ok(text.includes('入れ替わ'));
  assert.ok(text.includes('元に戻す'));
  assert.ok(!text.includes('使用中'));

  const shared = assetReferenceSummary(fixtureCard(), 'voice_1', {
    scenes: fixtureScenes,
    archivedLines: [{ id: 't1', line: { audioParts: ['voice_1'] } }],
  });
  const sharedText = assetReferenceWarningLines(shared).join('\n');
  assert.ok(sharedText.includes('削除した行 1件（台詞音声）'));
  assert.ok(sharedText.includes('使用中'));
  assert.ok(sharedText.includes('共有'));

  assert.deepEqual(assetReferenceWarningLines(assetReferenceSummary(fixtureCard(), 'voice_1', { scenes: fixtureScenes })), []);
});
