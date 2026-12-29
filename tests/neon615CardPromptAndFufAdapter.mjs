import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  expandPromptMacros,
  buildPromptPipeline,
} from '../src/core/promptPipeline.ts';
import { defaultLlmConfig } from '../src/core/llmConfig.ts';

const ROOT = path.resolve(import.meta.dirname, '..');

test('Phase 6.1.5: expandPromptMacros expands {{getvar::...}} safely without double expansion or $ bugs', () => {
  const ctx = {
    charName: 'ヤンタリ',
    userName: '太郎',
    vars: {
      fuf_act: 'missionary',
      price: '$100 $& $1',
      nested: '{{getvar::fuf_act}}',
      flag: 'true',
    },
  };

  assert.equal(
    expandPromptMacros('act={{getvar::fuf_act}} / upper={{ GETVAR :: fuf_act }} / missing={{getvar::unknown}}', ctx),
    'act=missionary / upper=missionary / missing=',
  );

  // Dollar signs in values must not trigger String.prototype.replace special patterns
  assert.equal(
    expandPromptMacros('cost={{getvar::price}}', ctx),
    'cost=$100 $& $1',
  );

  // Single-pass: macro-like text inside a variable value must NOT be expanded again
  assert.equal(
    expandPromptMacros('val={{getvar::nested}}', ctx),
    'val={{getvar::fuf_act}}',
  );

  // Backward compatibility when vars is omitted
  assert.equal(
    expandPromptMacros('{{char}}と{{user}}と{{getvar::fuf_act}}', { charName: 'A', userName: 'B' }),
    'AとBと',
  );
});

test('Phase 6.1.5: buildPromptPipeline injects RisuAI cardPrompt (description/scenario/phi) with getvar expansion and respects includeCardPrompt', () => {
  const basePreset = {
    ...defaultLlmConfig().presets[0],
    systemPrompt: 'SYSTEM_BASE',
    phiPrompt: 'PRESET_PHI',
    includeCardPrompt: true,
  };

  const resOn = buildPromptPipeline({
    preset: basePreset,
    workName: 'FUF',
    script: { cast: {}, lines: [] },
    stageTagGuide: false,
    history: [{ role: 'user', content: 'hello' }],
    userInput: 'go',
    cardPrompt: {
      description: 'CARD_DESC {{getvar::fuf_who}}',
      scenario: 'CARD_SCENARIO {{getvar::fuf_loc}}',
      phi: 'CARD_PHI {{getvar::fuf_act}}',
    },
    vars: {
      fuf_who: 'yantar',
      fuf_loc: 'hall',
      fuf_act: 'missionary',
    },
  });

  // First system message contains SYSTEM_BASE, CARD_DESC, CARD_SCENARIO in order
  const firstSys = resOn.messages[0].content;
  assert.match(firstSys, /SYSTEM_BASE/);
  assert.match(firstSys, /CARD_DESC yantar/);
  assert.match(firstSys, /CARD_SCENARIO hall/);
  assert.ok(firstSys.indexOf('SYSTEM_BASE') < firstSys.indexOf('CARD_DESC yantar'));
  assert.ok(firstSys.indexOf('CARD_DESC yantar') < firstSys.indexOf('CARD_SCENARIO hall'));

  // Suffix has PRESET_PHI followed by CARD_PHI after user input
  const lastTwo = resOn.messages.slice(-2);
  assert.equal(lastTwo[0].content, 'PRESET_PHI');
  assert.equal(lastTwo[1].content, 'CARD_PHI missionary');
  assert.equal(resOn.messages.some((m) => m.content.includes('{{getvar::')), false);

  // includeCardPrompt = false produces identical output to no cardPrompt
  const resOff = buildPromptPipeline({
    preset: { ...basePreset, includeCardPrompt: false },
    workName: 'FUF',
    script: { cast: {}, lines: [] },
    stageTagGuide: false,
    history: [{ role: 'user', content: 'hello' }],
    userInput: 'go',
    cardPrompt: {
      description: 'CARD_DESC',
      scenario: 'CARD_SCENARIO',
      phi: 'CARD_PHI',
    },
  });
  const resNone = buildPromptPipeline({
    preset: basePreset,
    workName: 'FUF',
    script: { cast: {}, lines: [] },
    stageTagGuide: false,
    history: [{ role: 'user', content: 'hello' }],
    userInput: 'go',
  });
  assert.deepEqual(resOff.messages, resNone.messages);
});

test('Phase 6.1.5: WorldAxisBar active override, floating ASR modal and ImageGen line picker', () => {
  const axisBarSrc = fs.readFileSync(path.join(ROOT, 'src/components/RightPane/WorldAxisBar.tsx'), 'utf8');
  assert.match(axisBarSrc, /engineActiveByAxis/);
  assert.match(axisBarSrc, /isEngineManaged[\s\S]*engineActiveByAxis\.get\(axis\.id\)/);

  const asrSrc = fs.readFileSync(path.join(ROOT, 'src/components/AsrTranscribeModal.tsx'), 'utf8');
  assert.match(asrSrc, /data-asr-drag-handle/);
  assert.match(asrSrc, /data-asr-minimized/);
  assert.match(asrSrc, /resetPosition/);

  const imgSrc = fs.readFileSync(path.join(ROOT, 'src/components/ImageGenModal.tsx'), 'utf8');
  assert.match(imgSrc, /data-imggen-scene-picker/);
  assert.match(imgSrc, /data-imggen-scene-picker-apply/);
});
