import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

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

const {
  planAddActor,
  planUpdateActor,
  planSetBackground,
  planUpdateNarratorVoice,
} = await import('../src/core/castManager.ts');
const { buildNewWorkCard } = await import('../src/core/newWork.ts');
const { nativeVars } = await import('../src/core/native.ts');
const { source } = await import('../src/core/packed.ts');

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

function baseScript() {
  return {
    version: 1,
    cast: {
      narrator: { name: '地の文', slot: 0, voice: '' },
      alice: {
        name: 'アリス',
        slot: 1,
        voice: 'yantar',
        expressions: { normal: 'alice_normal.png', happy: 'alice_happy.png' },
        sprites: { normal: 'alice_normal.png', happy: 'alice_happy.png' },
      },
    },
    initialCast: ['alice'],
    lines: [
      { lineId: 'l1', speaker: 'narrator', text: '静かな朝だった。', audioParts: ['line_0.wav'] },
      { lineId: 'l2', speaker: 'alice', text: 'おはよう！' },
    ],
  };
}

test('Bug 1: ChatStream allows narrator/empty-voice playback when bundled or adopted audio exists', () => {
  assert.equal(source(false, ['line_0.wav']), 'embedded');
  assert.equal(source(true, undefined), 'take');
  assert.equal(source(false, undefined), 'generated');
  assert.equal(source(false, ['']), 'generated');

  const chat = read('src/components/LeftPane/ChatStream.tsx');
  assert.doesNotMatch(chat, /if\s*\(!actor\?\.voice\)\s*return;/);
  assert.match(chat, /const\s+hasAudio\s*=\s*!!ttsClient\.chosen\(at\(index\)\)\s*\|\|\s*\(!!line\.audioParts\?\.length\s*&&\s*source\(false,\s*line\.audioParts\)\s*===\s*'embedded'\)/);
  assert.match(chat, /if\s*\(!silent && \(!actor\s*\|\|\s*\(!actor\.voice\s*&&\s*!hasAudio\)\)\)/);
  assert.match(chat, /if\s*\(continuous\s*&&\s*index\s*\+\s*1\s*<\s*lines\.length\)\s*\{\s*play\(index\s*\+\s*1,\s*true,\s*run\);/);
  // prepare skips empty-voice standard jobs
  assert.match(chat, /origins\[j\.quoteIndex\]==='generated'&&!!j\.voice/);
});

test('Bug 3: VisualPane prioritizes portraitSel[cid] over lookAssetFor(cid) when !previewActive', () => {
  const vp = read('src/components/RightPane/VisualPane.tsx');
  assert.match(
    vp,
    /singleAsset\s*=\s*previewActive\s*\?\s*\(lookAssetFor\(cid\)\s*\?\?\s*clothingOverride\(cid,\s*portraitSel\[cid\]\s*\|\|\s*pd\.defaultAsset\)\)\s*:\s*clothingOverride\(cid,\s*portraitSel\[cid\]\s*\|\|\s*lookAssetFor\(cid\)\s*\|\|\s*pd\.defaultAsset\);/,
  );
});

test('Bug 4a: VisualPane & TheatreViewer support stage mode even when script.background is empty', () => {
  const vp = read('src/components/RightPane/VisualPane.tsx');
  assert.doesNotMatch(vp, /const\s+theatre=!!bg&&style!=='cut';/);
  assert.match(vp, /const\s+theatre=!!nativeStage&&effectiveStyle!=='cut';/);
  assert.match(vp, /\{nativeStage&&<select\s+aria-label="舞台表示"/);
  assert.match(vp, /\{bgMode&&<option\s+value="bg">背景のみ<\/option>\}/);

  const tv = read('src/components/RightPane/TheatreViewer.tsx');
  assert.match(tv, /const\s+bgAsset=/);
  assert.match(tv, /<BackdropLayer owner=\{work\.id\}/);
  const layer = read('src/components/RightPane/BackdropLayer.tsx');
  assert.match(layer, /className="theatre-backdrop theatre-backdrop-empty"/);
  assert.match(layer, /data-empty-bg="true"/);
});

test('Bug 4b: planSetBackground sets and clears script.background immutably', () => {
  const script = baseScript();
  const snap = structuredClone(script);

  const setRes = planSetBackground(script, '  bg_garden.png  ');
  assert.deepEqual(script, snap, 'input script must not be mutated');
  assert.equal(setRes.script.background, 'bg_garden.png');

  const clearedNull = planSetBackground(setRes.script, null);
  assert.equal('background' in clearedNull.script, false);

  const clearedBlank = planSetBackground(setRes.script, '   ');
  assert.equal('background' in clearedBlank.script, false);

  assert.throws(() => planSetBackground(null, 'bg.png'), /配役がありません/);
});

test('Bug 4c: planUpdateNarratorVoice updates narrator.voice immutably and validates narrator presence', () => {
  const script = baseScript();
  const snap = structuredClone(script);

  const res = planUpdateNarratorVoice(script, '  narrator_v1  ');
  assert.deepEqual(script, snap, 'input script must not be mutated');
  assert.equal(res.script.cast.narrator.voice, 'narrator_v1');
  assert.equal(res.script.cast.narrator.name, '地の文');
  assert.equal(res.script.cast.narrator.slot, 0);

  const cleared = planUpdateNarratorVoice(res.script, '   ');
  assert.equal(cleared.script.cast.narrator.voice, '');

  const noNarrator = structuredClone(script);
  delete noNarrator.cast.narrator;
  assert.throws(() => planUpdateNarratorVoice(noNarrator, 'yantar'), /地の文（narrator）/);
});

test('Bug 4d: planAddActor, planUpdateActor, and buildNewWorkCard auto-fill normal expression for stage slots', () => {
  const script = baseScript();

  // planAddActor with slot >= 1 and no "normal" key -> auto-fills "normal" from first asset
  const added = planAddActor(script, {
    name: 'ボブ',
    voice: 'ken',
    slot: 2,
    startOnStage: true,
    expressions: { happy: 'bob_happy.png', angry: 'bob_angry.png' },
  });
  assert.equal(added.script.cast[added.actorId].expressions.normal, 'bob_happy.png');
  assert.equal(added.script.cast[added.actorId].sprites.normal, 'bob_happy.png');
  assert.ok(nativeVars(added.script), 'nativeVars must succeed when normal is auto-filled');

  // planAddActor with slot === 0 (offstage) does not force normal
  const offstage = planAddActor(script, {
    name: '声のみ',
    voice: 'mio',
    slot: 0,
    expressions: { happy: 'voice_happy.png' },
  });
  assert.equal('normal' in offstage.script.cast[offstage.actorId].expressions, false);

  // planUpdateActor with slot >= 1 and no "normal" key -> auto-fills "normal"
  const updated = planUpdateActor(added.script, added.actorId, {
    name: 'ボブ改',
    voice: 'ken',
    slot: 2,
    startOnStage: true,
    expressions: { smile: 'bob_smile.png' },
  });
  assert.equal(updated.script.cast[added.actorId].expressions.normal, 'bob_smile.png');
  assert.equal(updated.script.cast[added.actorId].sprites.normal, 'bob_smile.png');
  assert.ok(nativeVars(updated.script), 'nativeVars must succeed after update without explicit normal');

  // buildNewWorkCard without explicit "normal" key -> auto-fills "normal" so nativeVars succeeds
  const built = buildNewWorkCard({
    title: '無背景テスト',
    firstLineText: 'はじめまして！',
    character: {
      name: 'キャロル',
      voice: 'yantar',
      expressions: { happy: 'carol_happy.png', blush: 'carol_blush.png' },
    },
  });
  const byobu = built.card.data.extensions.byobu;
  assert.equal(byobu.background, undefined);
  assert.equal(byobu.cast[built.actorId].expressions.normal, 'carol_happy.png');
  assert.equal(byobu.cast[built.actorId].sprites.normal, 'carol_happy.png');
  assert.ok(nativeVars(byobu), 'nativeVars must succeed for new work without explicit normal or background');
});

test('Bug 4e: useViewerStore exposes atomic setStageBackground and updateNarratorVoice actions', () => {
  const store = read('src/store/useViewerStore.ts');
  assert.match(store, /planSetBackground/);
  assert.match(store, /planUpdateNarratorVoice/);
  assert.match(store, /setStageBackground:\s*\(asset:\s*PendingImageAsset\s*\|\s*null\)\s*=>\s*Promise<void>/);
  assert.match(store, /updateNarratorVoice:\s*\(voice:\s*string\)\s*=>\s*Promise<void>/);
  assert.match(store, /setStageBackground:\s*async\s*\(asset\)\s*=>/);
  assert.match(store, /updateNarratorVoice:\s*async\s*\(voice\)\s*=>/);
  assert.match(store, /舞台の背景画像を設定しました。/);
  assert.match(store, /舞台の背景画像を解除しました。/);
  assert.match(store, /地の文の声を「\$\{trimmed\}」に設定しました。/);
});
