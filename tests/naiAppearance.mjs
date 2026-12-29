import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildSpliced,
  composeHead,
  normTag,
  parseNaiPng,
  readPngTextChunks,
  spliceBeforeCursor,
  splitAppearance,
  splitAt,
} from '../src/core/naiAppearance.ts';
import {
  buildNovelAiPayload,
  fetchNovelAiSubscription,
  isNovelAiOpusFreeEligible,
  resolveNovelAiApiBase,
} from '../src/core/imageGenClient.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function makePngWithTextChunks(chunks) {
  const sig = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const enc = new TextEncoder();
  const parts = [sig];

  for (const { type = 'tEXt', key, value } of chunks) {
    const kBytes = enc.encode(key);
    const vBytes = enc.encode(value);
    const data = new Uint8Array(kBytes.length + 1 + vBytes.length);
    data.set(kBytes, 0);
    data[kBytes.length] = 0;
    data.set(vBytes, kBytes.length + 1);

    const chunk = new Uint8Array(12 + data.length);
    const dv = new DataView(chunk.buffer);
    dv.setUint32(0, data.length);
    chunk.set(enc.encode(type), 4);
    chunk.set(data, 8);
    // CRC left 0 (parser reads length/type/data only)
    parts.push(chunk);
  }

  // Append IEND
  const iend = new Uint8Array(12);
  iend.set(enc.encode('IEND'), 4);
  parts.push(iend);

  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

test('naiAppearance: PNG tEXt Comment parsing, error cases, and multi-character extraction', () => {
  const notPng = parseNaiPng(new Uint8Array([1, 2, 3, 4]));
  assert.equal(notPng.ok, false);
  assert.match(notPng.error, /PNG/);

  const noComment = parseNaiPng(makePngWithTextChunks([{ key: 'Software', value: 'NovelAI' }]));
  assert.equal(noComment.ok, false);
  assert.match(noComment.error, /Comment/);

  const badJson = parseNaiPng(makePngWithTextChunks([{ key: 'Comment', value: '{broken' }]));
  assert.equal(badJson.ok, false);
  assert.match(badJson.error, /JSON/);

  const commentPayload = {
    prompt: 'legacy base',
    width: 832,
    height: 1216,
    steps: 25,
    scale: 5.5,
    cfg_rescale: 0.5,
    sampler: 'k_euler_ancestral',
    seed: 3712314158,
    v4_prompt: {
      use_coords: true,
      caption: {
        base_caption: '1girl, masterpiece, studio lighting',
        char_captions: [
          { char_caption: 'girl, silver hair, blue eyes, standing, smile', centers: [{ x: 0.3, y: 0.5 }] },
          { char_caption: 'boy, black hair, sitting', centers: [{ x: 0.7, y: 0.5 }] },
        ],
      },
    },
    v4_negative_prompt: {
      caption: {
        base_caption: 'lowres',
        char_captions: [
          { char_caption: 'extra fingers', centers: [{ x: 0.3, y: 0.5 }] },
          { char_caption: '', centers: [{ x: 0.7, y: 0.5 }] },
        ],
      },
    },
  };
  const png = makePngWithTextChunks([{ key: 'Comment', value: JSON.stringify(commentPayload) }]);
  const chunks = readPngTextChunks(png);
  assert.ok(chunks && chunks.Comment);

  const parsed = parseNaiPng(png);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.base, '1girl, masterpiece, studio lighting');
  assert.equal(parsed.chars.length, 2);
  assert.equal(parsed.chars[0].positive, 'girl, silver hair, blue eyes, standing, smile');
  assert.equal(parsed.chars[0].negative, 'extra fingers');
  assert.deepEqual(parsed.chars[0].centers, [{ x: 0.3, y: 0.5 }]);
  assert.equal(parsed.settings.width, 832);
  assert.equal(parsed.settings.height, 1216);
  assert.equal(parsed.settings.steps, 25);
  assert.equal(parsed.settings.scale, 5.5);
  assert.equal(parsed.settings.cfgRescale, 0.5);
  assert.equal(parsed.settings.sampler, 'k_euler_ancestral');
  assert.equal(parsed.settings.seed, 3712314158);
  assert.equal(parsed.settings.useCoords, true);
});

test('naiAppearance: normTag, splitAppearance (dict/quote/none), splitAt, buildSpliced, and spliceBeforeCursor', () => {
  assert.equal(normTag('3::standing::'), 'standing');
  assert.equal(normTag('-1.5::Out of Frame::'), 'out of frame');

  // Dict rule with weighted state tag
  const sp1 = splitAppearance('girl, silver hair, 3::sidelocks::, 0.4::sleepy::, looking at viewer');
  assert.equal(sp1.rule, 'dict');
  assert.equal(sp1.appearance, 'girl, silver hair, 3::sidelocks::');
  assert.equal(sp1.state, '0.4::sleepy::, looking at viewer');

  // Quote rule
  const sp2 = splitAppearance('"old, a," s1, s2,');
  assert.equal(sp2.rule, 'quote');
  assert.equal(sp2.appearance, 'old, a');
  assert.equal(sp2.state, 's1, s2,');

  // Manual splitAt
  const sp3 = splitAt(['a', 'b', 'c'], 1);
  assert.equal(sp3.rule, 'manual');
  assert.equal(sp3.appearance, 'a');
  assert.equal(sp3.state, 'b, c');

  // Trailing comma preservation inside quotes
  const h = composeHead('girl, red hair, blue eyes,', true);
  assert.equal(h?.head, '"girl, red hair, blue eyes,"');
  const spliced = buildSpliced(sp2, 'girl, red hair, blue eyes,', {
    quote: true,
    keepState: true,
    keepTrailingComma: true,
  });
  assert.equal(spliced.ok, true);
  assert.equal(spliced.text, '"girl, red hair, blue eyes," s1, s2,');

  // Empty appearance returns error
  assert.equal(buildSpliced(sp2, '', {}).ok, false);

  // Cursor-prefix replacement (userscript semantics)
  const target = 'old girl, brown hair, standing, smiling';
  const cursorPos = 'old girl, brown hair,'.length;
  const curRes = spliceBeforeCursor(target, cursorPos, 'new girl, silver hair', { quote: false });
  assert.equal(curRes.ok, true);
  assert.equal(curRes.text, 'new girl, silver hair, standing, smiling');
});

test('buildNovelAiPayload: multi-character captions, custom vs auto coords, steps/scale/cfg_rescale/sampler', () => {
  const payload = buildNovelAiPayload({
    model: 'nai-diffusion-5-full',
    prompt: '2girls, outdoor park',
    negativePrompt: 'lowres',
    width: 832,
    height: 1216,
    seed: 123456,
    steps: 25,
    scale: 6.0,
    cfgRescale: 0.5,
    sampler: 'k_dpmpp_2m_sde',
    useCoords: true,
    characters: [
      { caption: 'girl, silver hair', negative: 'hat', centers: [{ x: 0.3, y: 0.5 }] },
      { caption: 'girl, red hair', negative: '', centers: [{ x: 0.7, y: 0.5 }] },
    ],
  });

  assert.equal(payload.parameters.params_version, 4);
  assert.equal(payload.parameters.steps, 25);
  assert.equal(payload.parameters.scale, 6);
  assert.equal(payload.parameters.cfg_rescale, 0.5);
  assert.equal(payload.parameters.sampler, 'k_dpmpp_2m_sde');
  assert.equal(payload.parameters.v4_prompt.use_coords, true);
  assert.equal(payload.parameters.v4_prompt.caption.char_captions.length, 2);
  assert.deepEqual(payload.parameters.v4_prompt.caption.char_captions[0].centers, [{ x: 0.3, y: 0.5 }]);
  assert.equal(payload.parameters.v4_negative_prompt.caption.char_captions[0].char_caption, 'hat');

  // Auto coords resets centers to [0.5, 0.5] and use_coords to false
  const autoPayload = buildNovelAiPayload({
    model: 'nai-diffusion-4-5-full',
    prompt: '1girl',
    negativePrompt: '',
    width: 832,
    height: 1216,
    seed: 1,
    useCoords: false,
    characters: [{ caption: 'girl, maid', centers: [{ x: 0.1, y: 0.9 }] }],
  });
  assert.equal(autoPayload.parameters.v4_prompt.use_coords, false);
  assert.deepEqual(autoPayload.parameters.v4_prompt.caption.char_captions[0].centers, [{ x: 0.5, y: 0.5 }]);
});

test('NaiStudioPanel wiring: NovelAI mode renders tabs, characters, custom grid, splice panel, and params bar', () => {
  const modal = read('src/components/ImageGenModal.tsx');
  const panel = read('src/components/NaiStudioPanel.tsx');
  assert.match(modal, /activePreset\.provider === 'novelai'/);
  assert.match(modal, /<NaiStudioPanel/);
  assert.match(panel, /data-nai-base-tab="pos"/);
  assert.match(panel, /data-nai-base-tab="neg"/);
  assert.match(panel, /data-nai-pos-mode="auto"/);
  assert.match(panel, /data-nai-pos-mode="custom"/);
  assert.match(panel, /data-nai-add-char/);
  assert.match(panel, /data-nai-pos-grid/);
  assert.match(panel, /data-nai-appearance-splice/);
  assert.match(panel, /data-nai-splice-cursor/);
  assert.match(panel, /data-nai-selective-import/);
  assert.match(panel, /data-nai-import-char-mode/);
  assert.match(panel, /data-nai-params-bar/);
  assert.match(panel, /data-nai-anlas-bar/);
  assert.match(modal, /data-imggen-history-rail/);
  assert.match(modal, /application\/x-byobu-gen-history/);
  assert.match(modal, /useState<'webp' \| 'png'>\('png'\)/);
});

test('NovelAI subscription: resolveNovelAiApiBase, Opus eligibility, and Anlas fetch', async () => {
  assert.equal(resolveNovelAiApiBase('/nai'), '/nai');
  assert.equal(resolveNovelAiApiBase('https://image.novelai.net'), 'https://image.novelai.net');
  assert.equal(isNovelAiOpusFreeEligible(832, 1216, 28), true);
  assert.equal(isNovelAiOpusFreeEligible(1024, 1024, 28), true);
  assert.equal(isNovelAiOpusFreeEligible(1024, 1024, 29), false);
  assert.equal(isNovelAiOpusFreeEligible(1344, 1344, 25), false);
  // 864x1200 snaps to 896x1216 = 1,089,536 > 1,048,576 -> NOT free eligible
  assert.equal(isNovelAiOpusFreeEligible(864, 1200, 28), false);

  // uint32 seed 3000000000 must be preserved without modulo truncation
  const seedPayload = buildNovelAiPayload({
    model: 'nai-diffusion-5-full',
    prompt: '1girl',
    negativePrompt: '',
    width: 832,
    height: 1216,
    seed: 3000000000,
  });
  assert.equal(seedPayload.parameters.seed, 3000000000);

  // Non-quoted headWithSep must not produce double commas
  const noDoubleComma = spliceBeforeCursor(', rest', 0, 'head,', { quote: false });
  assert.equal(noDoubleComma.ok, true);
  assert.equal(noDoubleComma.text, 'head, rest');

  // vite.config.ts must define /nai-api BEFORE /nai
  const viteCfg = read('vite.config.ts');
  assert.ok(
    viteCfg.indexOf("'/nai-api'") > 0 && viteCfg.indexOf("'/nai-api'") < viteCfg.indexOf("'/nai'"),
    '/nai-api must be defined before /nai in vite.config.ts',
  );

  // fetchNovelAiSubscription rejects protocol-relative URL //attacker.example
  await assert.rejects(
    () => fetchNovelAiSubscription('//attacker.example', 'pst-key'),
    /エンドポイント/,
  );

  const origFetch = globalThis.fetch;
  let seenUrl = '';
  globalThis.fetch = async (url) => {
    seenUrl = String(url);
    return new Response(
      JSON.stringify({
        tier: 3,
        active: true,
        trainingStepsLeft: { fixedTrainingStepsLeft: 5000, purchasedTrainingSteps: 688 },
        perks: { unlimitedImageGenerationLimits: [{ resolution: 1048576, maxPrompts: 1 }] },
      }),
      { status: 200 },
    );
  };
  try {
    const info = await fetchNovelAiSubscription('/nai', 'pst-key');
    assert.equal(seenUrl, '/nai/user/subscription');
    assert.equal(info.totalAnlas, 5688);
    assert.equal(info.fixedAnlas, 5000);
    assert.equal(info.purchasedAnlas, 688);
    assert.equal(info.opusUnlimited, true);
  } finally {
    globalThis.fetch = origFetch;
  }
});