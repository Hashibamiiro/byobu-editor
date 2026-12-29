import test from 'node:test';
import assert from 'node:assert/strict';

import {
  EXTERNAL_ART_LANGUAGES,
  EXTERNAL_ART_UI,
  EXTERNAL_EXPRESSION_PRESETS,
  buildExternalArtOutputName,
  buildExternalExpressionVariantPrompt,
  buildExternalExpressionVariantsPrompt,
  buildExternalSingleImagePrompt,
  getExternalArtUi,
  normalizeExternalArtLanguage,
  resolveExternalSourceDimensions,
  sanitizeExternalArtSlug,
} from '../src/core/externalArt.ts';

const LANGS = ['ja', 'en', 'zh-CN', 'zh-TW', 'ko'];

test('externalArt: UI translations are complete for all five languages and differ correctly', () => {
  assert.deepEqual([...EXTERNAL_ART_LANGUAGES], LANGS);
  for (const lang of LANGS) {
    const ui = getExternalArtUi(lang);
    assert.ok(ui.laneTitle.length > 0, `${lang} laneTitle`);
    assert.ok(ui.laneHelp.length > 0, `${lang} laneHelp`);
    assert.ok(ui.backgroundWhite.length > 0);
    assert.ok(ui.backgroundTransparent.length > 0);
    assert.ok(ui.noCropLabel.length > 0);
    assert.ok(ui.paddingLabel.length > 0);
    assert.ok(ui.preserveAlphaLabel.length > 0);
    assert.ok(ui.noCheckerboardNote.length > 0);
    for (const key of EXTERNAL_EXPRESSION_PRESETS.map((p) => p.key)) {
      assert.ok(ui.expressionLabels[key], `${lang} expression label ${key}`);
    }
    for (const [k, v] of Object.entries(ui)) {
      if (typeof v === 'string') assert.ok(v.trim().length > 0, `${lang}.${k} not empty`);
    }
  }
  assert.notEqual(EXTERNAL_ART_UI.ja.laneTitle, EXTERNAL_ART_UI.en.laneTitle);
  assert.notEqual(EXTERNAL_ART_UI['zh-CN'].backgroundWhite, EXTERNAL_ART_UI['zh-TW'].backgroundWhite);
  assert.equal(normalizeExternalArtLanguage('zh-Hans-HK'), 'zh-CN');
  assert.equal(normalizeExternalArtLanguage('zh-Hant-CN'), 'zh-TW');
  assert.equal(normalizeExternalArtLanguage('ko_KR'), 'ko');
  assert.equal(getExternalArtUi('unknown'), EXTERNAL_ART_UI.ja);
});

test('externalArt: single prompt supports original, white (plain), and transparent backgrounds in every language', () => {
  for (const lang of LANGS) {
    const base = { language: lang, purpose: 'standing', subject: '赤いドレスの少女', stylePrompt: 'anime style' };

    const original = buildExternalSingleImagePrompt({ ...base, background: 'original' });
    const white = buildExternalSingleImagePrompt({ ...base, background: 'white' });
    const transparent = buildExternalSingleImagePrompt({ ...base, background: 'transparent' });

    assert.ok(original.includes('anime style'));
    assert.ok(original.includes('赤いドレスの少女'));
    assert.ok(white.includes('#FFFFFF'));
    assert.ok(white.includes('anime style'));
    assert.ok(transparent.includes('PNG'));
    assert.notEqual(white, transparent);
    assert.notEqual(original, white);

    // No checkerboards for white/transparent, and white vs alpha are distinguished.
    assert.match(white, /checkerboard|市松模様|棋盘格|棋盤格|체커보드/i);
    assert.match(transparent, /alpha|アルファ|阿尔法|Alpha|알파/i);
    assert.match(transparent, /checkerboard|市松模様|棋盘格|棋盤格|체커보드/i);

    // Existing transparentBgHint behavior maps only standing to plain white.
    const legacy = buildExternalSingleImagePrompt({ ...base, transparentBgHint: true });
    assert.ok(legacy.includes('#FFFFFF'));
    const legacyBg = buildExternalSingleImagePrompt({ ...base, purpose: 'background', transparentBgHint: true });
    assert.ok(!legacyBg.includes('#FFFFFF'));
  }
});

test('externalArt: single prompt no-crop parts and padding options work', () => {
  for (const lang of LANGS) {
    const full = buildExternalSingleImagePrompt({
      language: lang,
      purpose: 'standing',
      subject: 'hero',
      noCrop: true,
    });
    assert.match(full, /8\s*%/);

    const custom = buildExternalSingleImagePrompt({
      language: lang,
      purpose: 'standing',
      subject: 'hero',
      noCrop: true,
      keepParts: ['head', 'hair', 'accessories', 'arms'],
      padding: 'large',
    });
    assert.match(custom, /12\s*%/);
    assert.match(custom, /(head|頭|头|頭|머리)/i);
    assert.match(custom, /(accessor|アクセサリー|配饰|配件|액세서리)/i);
    assert.match(custom, /(arm|腕|臂|雙臂|양팔)/i);

    const noPad = buildExternalSingleImagePrompt({
      language: lang,
      purpose: 'standing',
      subject: 'hero',
      noCrop: true,
      padding: 'none',
    });
    assert.ok(!noPad.includes('%'));

    const off = buildExternalSingleImagePrompt({
      language: lang,
      purpose: 'standing',
      subject: 'hero',
      noCrop: false,
    });
    assert.ok(!/never cut them off|端で切らない|不得在任意边缘裁掉|不得在任意邊緣裁掉|어느 가장자리에서도 자르지/i.test(off));
  }
});

test('externalArt: single prompt preserves author text, model tags, prefix/suffix, and size', () => {
  const author = '作者の特別な指示：青いリボン, masterpiece, best quality';
  for (const lang of LANGS) {
    const prompt = buildExternalSingleImagePrompt({
      language: lang,
      purpose: 'standing',
      prompt: author,
      stylePrompt: 'my-custom-style-tag',
      promptPrefix: 'masterpiece, best quality',
      promptSuffix: 'cinematic lighting',
      negativePrompt: 'lowres, bad hands',
      modelTags: ['my-model-tag', 'v4.5'],
      model: 'custom-model-v9',
      authorText: '著者メモ：そのまま',
      extraNotes: '目を大切に',
      size: '1024x1536',
      actorId: 'Yantar',
      expressionKey: 'Normal',
      format: 'png',
    });
    assert.ok(prompt.includes(author), `${lang} preserves author prompt`);
    assert.ok(prompt.includes('masterpiece, best quality, ' + author + ', cinematic lighting'));
    assert.ok(prompt.includes('my-custom-style-tag'));
    assert.ok(prompt.includes('lowres, bad hands'));
    assert.ok(prompt.includes('my-model-tag, v4.5'));
    assert.ok(prompt.includes('custom-model-v9'));
    assert.ok(prompt.includes('著者メモ：そのまま'));
    assert.ok(prompt.includes('目を大切に'));
    assert.ok(prompt.includes('1024x1536'));
    assert.ok(prompt.includes('1024x1536px'));
    assert.ok(prompt.includes('yantar_standing_normal.png'));
  }
});

test('externalArt: output names and sanitize match modal conventions', () => {
  assert.equal(sanitizeExternalArtSlug('  Yantar ID!! '), 'yantar_id');
  assert.equal(sanitizeExternalArtSlug('!!!'), 'asset');
  assert.equal(buildExternalArtOutputName({ actorId: 'Yantar', expressionKey: 'happy' }), 'yantar_standing_happy.png');
  assert.equal(buildExternalArtOutputName({ fileName: 'generated art' }), 'generated_art.png');
  assert.equal(
    buildExternalArtOutputName({ actorId: 'yantar', expressionKey: 'happy', format: 'jpg', preserveAlpha: true }),
    'yantar_standing_happy.png',
  );
  assert.equal(
    buildExternalArtOutputName({ fileName: 'bg', format: 'jpg', targetBackground: 'white' }),
    'bg.jpg',
  );
  const customName = buildExternalSingleImagePrompt({
    purpose: 'background',
    subject: 'night city',
    outputName: 'My Exact Output.png',
  });
  assert.ok(customName.includes('My Exact Output.png'));
});

test('externalArt: variants resolve dynamic source dimensions without hard-coded defaults', () => {
  assert.deepEqual(resolveExternalSourceDimensions({ sourceWidth: 640, sourceHeight: 960 }), {
    width: 640,
    height: 960,
  });
  assert.deepEqual(resolveExternalSourceDimensions({ sourceSize: '1536x2048' }), {
    width: 1536,
    height: 2048,
  });
  assert.deepEqual(resolveExternalSourceDimensions({ sourceDimensions: { width: 900, height: 1200 } }), {
    width: 900,
    height: 1200,
  });
  assert.equal(resolveExternalSourceDimensions({}), null);

  const dynamic = buildExternalExpressionVariantPrompt({
    characterName: 'ヤンタリ',
    expressionKey: 'happy',
    sourceWidth: 777,
    sourceHeight: 1234,
  });
  assert.ok(dynamic.includes('777x1234px'));
  assert.ok(!dynamic.includes('832x1216'));

  const fallback = buildExternalExpressionVariantPrompt({
    characterName: 'ヤンタリ',
    expressionKey: 'happy',
  });
  assert.ok(!fallback.includes('832x1216'));
});

test('externalArt: variants distinguish white versus alpha and never use checkerboards in every language', () => {
  for (const lang of LANGS) {
    const common = {
      language: lang,
      characterName: 'Yantar',
      expressionKey: 'happy',
      sourceWidth: 832,
      sourceHeight: 1216,
      actorId: 'yantar',
    };
    const alpha = buildExternalExpressionVariantPrompt({
      ...common,
      sourceBackground: 'alpha',
      preserveAlpha: true,
      referenceAttached: true,
      referenceName: 'yantar_base.png',
    });
    const white = buildExternalExpressionVariantPrompt({
      ...common,
      sourceBackground: 'white',
      preserveAlpha: true,
      referenceAttached: true,
      referenceName: 'yantar_base.png',
    });
    const flattened = buildExternalExpressionVariantPrompt({
      ...common,
      sourceBackground: 'alpha',
      preserveAlpha: false,
      referenceAttached: true,
    });
    const whiteToAlpha = buildExternalExpressionVariantPrompt({
      ...common,
      sourceBackground: 'white',
      outputBackground: 'transparent',
      referenceAttached: true,
    });

    assert.notEqual(alpha, white);
    assert.ok(alpha.includes('832x1216px'));
    assert.ok(alpha.includes('yantar_standing_happy.png'));
    assert.ok(alpha.includes('yantar_base.png'));
    assert.match(alpha, /alpha|アルファ|阿尔法|알파/i);
    assert.match(white, /#FFFFFF/);
    assert.match(white, /NOT transparency|透過ではない|不是透明|不是透明|투명이 아닙니다/);
    assert.match(flattened, /#FFFFFF/);
    assert.match(whiteToAlpha, /alpha|アルファ|阿尔法|알파/i);
    for (const p of [alpha, white, flattened, whiteToAlpha]) {
      assert.match(p, /checkerboard|市松模様|棋盘格|棋盤格|체커보드/i);
      assert.ok(!p.includes('市松模様（チェッカー柄）を描いて'));
    }
  }
});

test('externalArt: variants handle reference attachment, author text, model tags, notes, names', () => {
  for (const lang of LANGS) {
    const attached = buildExternalExpressionVariantPrompt({
      language: lang,
      characterName: 'ヤンタリ',
      expression: { key: 'blush', labelJa: '照れ', promptHint: 'blushing cheeks' },
      sourceDimensions: '640x960',
      referenceAttached: true,
      referenceName: 'base.png',
      extraNotes: '少し大人びた雰囲気で',
      stylePrompt: 'anime style, masterpiece',
      modelTags: 'my-tag, v2',
      model: 'model-x',
      negativePrompt: 'blurry',
      authorText: '作者からの一言',
      promptPrefix: 'prefix-tag',
      promptSuffix: 'suffix-tag',
      actorId: 'Actor One',
      outputFormat: 'jpg',
      sourceBackground: 'alpha',
    });
    assert.ok(attached.includes('base.png'));
    assert.ok(attached.includes('ヤンタリ'));
    assert.ok(attached.includes('照れ'));
    assert.ok(attached.includes('blushing cheeks'));
    assert.ok(attached.includes('少し大人びた雰囲気で'));
    assert.ok(attached.includes('anime style, masterpiece'));
    assert.ok(attached.includes('my-tag, v2'));
    assert.ok(attached.includes('model-x'));
    assert.ok(attached.includes('blurry'));
    assert.ok(attached.includes('作者からの一言'));
    assert.ok(attached.includes('prefix-tag'));
    assert.ok(attached.includes('suffix-tag'));
    assert.ok(attached.includes('640x960px'));
    // Alpha source upgrades JPEG to PNG.
    assert.ok(attached.includes('actor_one_standing_blush.png'));
    assert.ok(!attached.includes('actor_one_standing_blush.jpg'));

    const missing = buildExternalExpressionVariantPrompt({
      language: lang,
      characterName: 'ヤンタリ',
      expressionKey: 'happy',
      sourceWidth: 512,
      sourceHeight: 512,
      referenceAttached: false,
      referenceName: 'base.png',
    });
    assert.ok(missing.includes('base.png'));
    assert.match(missing, /attach|添付|附加|첨부/i);
  }

  // Existing English helper text is preserved.
  const en = buildExternalExpressionVariantPrompt({
    language: 'en',
    characterName: 'Yantar',
    expressionKey: 'happy',
    sourceWidth: 832,
    sourceHeight: 1216,
  });
  assert.ok(
    en.includes(
      'Keep the exact same character (Yantar), hairstyle, outfit, pose, camera framing, lighting, art style, and plain background from the reference image.',
    ),
  );
  assert.ok(en.includes('Change ONLY the facial expression to: 笑顔 (bright cheerful smile, happy eyes, joyful expression).'));
  assert.ok(en.includes('Do not alter clothing, body proportions, or background.'));
});

test('externalArt: batch variants keep legacy headers, per-expression names, and selected keys', () => {
  const batch = buildExternalExpressionVariantsPrompt({
    language: 'ja',
    characterName: 'ヤンタリ',
    actorId: 'yantar',
    sourceWidth: 832,
    sourceHeight: 1216,
    sourceBackground: 'alpha',
    expressionKeys: ['happy', 'sad'],
    referenceAttached: true,
  });
  assert.ok(batch.includes('=== 笑顔 (happy) ==='));
  assert.ok(batch.includes('=== 悲しみ (sad) ==='));
  assert.ok(batch.includes('yantar_standing_happy.png'));
  assert.ok(batch.includes('yantar_standing_sad.png'));
  assert.ok(batch.includes('832x1216px'));
  assert.ok(!batch.includes('=== 怒り (angry) ==='));

  const customBatch = buildExternalExpressionVariantsPrompt({
    language: 'en',
    characterName: 'Yantar',
    expressions: [{ key: 'custom', labelJa: 'Custom Face', promptHint: 'custom hint' }],
    sourceSize: '1000x1500',
  });
  assert.ok(customBatch.includes('=== Custom Face (custom) ==='));
  assert.ok(customBatch.includes('actor_standing_custom.png'));
  assert.ok(customBatch.includes('1000x1500px'));
});
