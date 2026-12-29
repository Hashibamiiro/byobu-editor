import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildLlmSceneSummaryMessages,
  buildOfflineScenePrompt,
  extractSurroundingContext,
  joinThreePartPrompt,
  parseLlmScenePromptReply,
} from '../src/core/scenePrompt.ts';
import { sanitizeImageGenConfig } from '../src/core/imageGenConfig.ts';
import { planAddActor, planUpdateActor } from '../src/core/castManager.ts';

const ROOT = path.resolve(import.meta.dirname, '..');

test('Phase 6.0: joinThreePartPrompt joins Prefix / Middle / Suffix with ", " and cleans stray commas', () => {
  assert.equal(
    joinThreePartPrompt('masterpiece, best quality,', ' , girl in library, ', ', cinematic lighting '),
    'masterpiece, best quality, girl in library, cinematic lighting',
  );
  assert.equal(joinThreePartPrompt('', 'only middle', ''), 'only middle');
  assert.equal(joinThreePartPrompt('prefix only', '', ''), 'prefix only');
  assert.equal(joinThreePartPrompt('', '', 'suffix only'), 'suffix only');
  assert.equal(joinThreePartPrompt('', '   ', ''), '');
});

test('Phase 6.0: ImageGenPreset persists promptPrefix and promptSuffix per preset', () => {
  const cfg = sanitizeImageGenConfig({
    version: 1,
    activePresetId: 'novelai_v45',
    presets: [
      {
        id: 'novelai_v45',
        name: 'NAI',
        provider: 'novelai',
        baseUrl: '/nai',
        model: 'nai-diffusion-4-5-full',
        promptPrefix: 'masterpiece, best quality',
        promptSuffix: 'detailed lighting',
      },
    ],
  });
  assert.equal(cfg.presets[0].promptPrefix, 'masterpiece, best quality');
  assert.equal(cfg.presets[0].promptSuffix, 'detailed lighting');
});

test('Phase 6.0: castManager stores, updates, and clears actor imagePrompt & imageNegativePrompt', () => {
  const baseScript = {
    cast: { narrator: { name: '地の文', slot: 0, voice: '' } },
    lines: [{ speaker: 'narrator', text: '始まり。' }],
  };
  const added = planAddActor(baseScript, {
    name: 'ロッビア',
    slot: 1,
    startOnStage: true,
    imagePrompt: 'girl, silver hair, maid dress',
    imageNegativePrompt: 'hat',
  });
  assert.equal(added.script.cast[added.actorId].imagePrompt, 'girl, silver hair, maid dress');
  assert.equal(added.script.cast[added.actorId].imageNegativePrompt, 'hat');

  const updated = planUpdateActor(added.script, added.actorId, {
    name: 'ロッビア',
    slot: 1,
    imagePrompt: 'girl, silver hair, kimono',
    imageNegativePrompt: '',
  });
  assert.equal(updated.script.cast[added.actorId].imagePrompt, 'girl, silver hair, kimono');
  assert.equal(updated.script.cast[added.actorId].imageNegativePrompt, undefined);
});

test('Phase 6.0: extractSurroundingContext & buildOfflineScenePrompt detect speakers and mentioned actors', () => {
  const cast = {
    narrator: { name: '地の文', slot: 0 },
    robbia: { name: 'ロッビア', slot: 1, imagePrompt: '1girl, crimson hair', imageNegativePrompt: 'glasses' },
    yantar: { name: 'ヤンタリ', slot: 2, imagePrompt: '1girl, amber eyes' },
    other: { name: '別キャラ', slot: 3, imagePrompt: '1boy, blue hair' },
  };
  const scriptLines = [
    { speaker: 'narrator', text: '夕暮れの時計塔で、ヤンタリが窓の外を見つめていた。' },
    { speaker: 'robbia', text: 'お茶が入りましたよ。[[byobu:emo=robbia:smile]]' },
  ];

  const ctx = extractSurroundingContext({
    cast,
    scriptLines,
    focusLineIndex: 1,
    preferChat: false,
  });
  assert.equal(ctx.source, 'script');
  assert.equal(ctx.excerpt.includes('[[byobu:'), false);
  assert.deepEqual(ctx.detectedActors.map((a) => a.id), ['robbia', 'yantar']);

  const offline = buildOfflineScenePrompt(ctx);
  assert.match(offline.middlePrompt, /2characters/);
  assert.equal(offline.characterSlots.length, 2);
  assert.equal(offline.characterSlots[0].prompt, '1girl, crimson hair');
  assert.equal(offline.characterSlots[0].negativePrompt, 'glasses');
  assert.equal(offline.inlineCharactersSummary, '1girl, crimson hair, 1girl, amber eyes');

  const msgs = buildLlmSceneSummaryMessages({
    excerpt: ctx.excerpt,
    detectedActors: ctx.detectedActors,
    forNovelAi: true,
  });
  assert.equal(msgs.length, 2);
  assert.match(msgs[1].content, /ロッビア/);
  assert.equal(
    parseLlmScenePromptReply('```txt\nprompt: sunset, clock tower, pouring tea,\nwarm glow\n```'),
    'sunset, clock tower, pouring tea, warm glow',
  );
});

test('Phase 6.0: CastManager and ImageGenModal UI wiring checks', () => {
  const castSrc = fs.readFileSync(path.join(ROOT, 'src/components/RightPane/CastManager.tsx'), 'utf8');
  assert.match(castSrc, /data-cast-image-prompt/);
  assert.match(castSrc, /data-cast-image-neg-prompt/);
  assert.match(castSrc, /data-cast-import-nai-png/);

  const imgSrc = fs.readFileSync(path.join(ROOT, 'src/components/ImageGenModal.tsx'), 'utf8');
  assert.match(imgSrc, /data-imggen-scene-picker-toggle/);
  assert.match(imgSrc, /data-imggen-scene-llm/);
  assert.match(imgSrc, /data-imggen-prefix/);
  assert.match(imgSrc, /data-imggen-suffix/);
  assert.match(imgSrc, /joinThreePartPrompt\(/);
});
