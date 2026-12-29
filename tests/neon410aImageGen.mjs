import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  clearImageGenConfig,
  defaultImageGenConfig,
  IMAGE_GEN_CONFIG_STORAGE_KEY,
  imageGenSecretId,
  isValidHttpUrl,
  isValidImageGenEndpoint,
  loadImageGenConfig,
  sanitizeImageGenConfig,
  saveImageGenConfig,
} from '../src/core/imageGenConfig.ts';
import {
  buildComfyWorkflow,
  buildExpressionPrompt,
  buildImagePrompt,
  EXPRESSION_PRESETS,
  generateImage,
  isDistilledFlux2Klein,
  parsePixelDimensions,
} from '../src/core/imageGenClient.ts';
import {
  clearMemorySecrets,
  getSecret,
  lockVault,
  pruneOrphanSecrets,
  saveEncryptedVault,
  setSessionSecret,
  unlockEncryptedVault,
} from '../src/core/secretVault.ts';
import { detectUnsafeRegexPattern } from '../src/core/regexEngine.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// 1x1 PNG magic header + minimal valid bytes (sufficient for imageMimeFromBytes)
const TINY_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
]);
const TINY_PNG_B64 = Buffer.from(TINY_PNG_BYTES).toString('base64');

test('imageGenConfig: default presets cover gemini, openai, sdwebui, external and never persist API keys', () => {
  const cfg = defaultImageGenConfig();
  assert.equal(cfg.version, 1);
  assert.ok(cfg.presets.length >= 4);
  const providers = new Set(cfg.presets.map((p) => p.provider));
  assert.ok(providers.has('gemini'));
  assert.ok(providers.has('openai'));
  assert.ok(providers.has('sdwebui'));
  assert.ok(providers.has('external'));

  const mem = new Map();
  const storage = {
    getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => mem.set(k, v),
    removeItem: (k) => mem.delete(k),
  };

  // Inject forbidden fields + bad URL scheme
  const dirty = {
    version: 1,
    activePresetId: 'p1',
    presets: [
      {
        id: 'p1',
        name: 'Custom Gemini',
        provider: 'gemini',
        baseUrl: 'javascript:alert(1)',
        model: 'gemini-3-pro-image-preview',
        apiKey: 'SECRET-SHOULD-NOT-SAVE',
      },
      {
        id: 'p2',
        name: 'Local Forge',
        provider: 'sdwebui',
        baseUrl: 'http://127.0.0.1:7860///',
        model: '',
      },
    ],
  };

  const saved = saveImageGenConfig(dirty, storage);
  assert.equal(saved.presets[0].baseUrl, '');
  assert.equal(saved.presets[1].baseUrl, 'http://127.0.0.1:7860');
  const rawJson = mem.get(IMAGE_GEN_CONFIG_STORAGE_KEY);
  assert.ok(rawJson && !rawJson.includes('SECRET-SHOULD-NOT-SAVE'));

  const reloaded = loadImageGenConfig(storage);
  assert.equal(reloaded.activePresetId, 'p1');
  assert.equal(reloaded.presets[1].baseUrl, 'http://127.0.0.1:7860');

  clearImageGenConfig(storage);
  assert.equal(mem.has(IMAGE_GEN_CONFIG_STORAGE_KEY), false);

  assert.equal(imageGenSecretId('gemini-nano-banana'), 'imggen:gemini-nano-banana');
  assert.equal(isValidHttpUrl('https://generativelanguage.googleapis.com/v1beta'), true);
  assert.equal(isValidHttpUrl('http://127.0.0.1:7860'), true);
  assert.equal(isValidHttpUrl('file:///etc/passwd'), false);
  assert.equal(isValidHttpUrl('javascript:alert(1)'), false);
});

test('imageGenClient: prompt builders and pixel dimension parser work for all purposes', () => {
  const standing = buildImagePrompt({
    purpose: 'standing',
    subject: '銀髪のメイド、青い瞳',
    stylePrompt: 'アニメ塗り',
    transparentBgHint: true,
  });
  assert.match(standing, /銀髪のメイド/);
  assert.match(standing, /single character standing portrait/);
  assert.match(standing, /plain solid uniform white background/);

  const bg = buildImagePrompt({
    purpose: 'background',
    subject: '夕暮れの教室',
  });
  assert.match(bg, /visual novel background art.*no characters/);

  const expr = buildExpressionPrompt({
    characterName: 'アイ',
    expressionLabelJa: '笑顔',
    expressionHint: 'gentle warm smile',
    extraNotes: '少し頬を染める',
  });
  assert.match(expr, /アイ/);
  assert.match(expr, /gentle warm smile/);
  assert.match(expr, /少し頬を染める/);
  assert.ok(EXPRESSION_PRESETS.length >= 6);

  assert.deepEqual(parsePixelDimensions('1024x1536'), { width: 1024, height: 1536 });
  assert.deepEqual(parsePixelDimensions('3:4'), { width: 832, height: 1216 });
  assert.deepEqual(parsePixelDimensions('16:9'), { width: 1280, height: 720 });
  assert.deepEqual(parsePixelDimensions('1:1'), { width: 1024, height: 1024 });
});

test('imageGenClient: generateImage sends Gemini x-goog-api-key header (never query param) and validates PNG magic bytes', async () => {
  const origFetch = globalThis.fetch;
  let seenUrl = '';
  let seenHeaders = {};
  let seenBody = null;

  globalThis.fetch = async (url, init) => {
    seenUrl = String(url);
    seenHeaders = init?.headers ?? {};
    seenBody = JSON.parse(String(init?.body ?? '{}'));
    return new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                { inlineData: { mimeType: 'image/png', data: TINY_PNG_B64 } },
              ],
            },
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  try {
    const preset = {
      id: 'gemini-test',
      name: 'Gemini Test',
      provider: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      model: 'gemini-3-pro-image-preview',
    };
    const refBlob = new Blob([TINY_PNG_BYTES], { type: 'image/png' });
    const res = await generateImage(preset, 'AIza-secret-test-key', {
      prompt: 'test standing portrait',
      size: '3:4',
      referenceBlob: refBlob,
    });
    assert.equal(res.mime, 'image/png');
    assert.equal(seenHeaders['x-goog-api-key'], 'AIza-secret-test-key');
    assert.ok(!seenUrl.includes('AIza-secret-test-key'), 'API key must never appear in URL query string');
    assert.equal(seenBody.contents[0].parts.length, 2, 'should include reference inlineData + text prompt');
    assert.equal(seenBody.generationConfig.imageConfig.aspectRatio, '3:4');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('imageGenClient: generateImage supports OpenAI-compatible and local SDWebUI txt2img/img2img, and blocks external mode', async () => {
  const origFetch = globalThis.fetch;
  const calls = [];

  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), headers: init?.headers ?? {}, body: JSON.parse(String(init?.body ?? '{}')) });
    if (String(url).includes('/images/generations')) {
      return new Response(JSON.stringify({ data: [{ b64_json: TINY_PNG_B64 }] }), { status: 200 });
    }
    return new Response(JSON.stringify({ images: [TINY_PNG_B64] }), { status: 200 });
  };

  try {
    const openaiPreset = {
      id: 'oa',
      name: 'OpenAI',
      provider: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-image-1',
    };
    const r1 = await generateImage(openaiPreset, 'sk-test', { prompt: 'hello', size: '1024x1536' });
    assert.equal(r1.mime, 'image/png');
    assert.equal(calls[0].headers.Authorization, 'Bearer sk-test');

    const sdPreset = {
      id: 'sd',
      name: 'Local SD',
      provider: 'sdwebui',
      baseUrl: 'http://127.0.0.1:7860',
      model: '',
    };
    await generateImage(sdPreset, '', { prompt: 'hello', size: '3:4' });
    assert.match(calls[1].url, /\/sdapi\/v1\/txt2img$/);
    assert.equal(calls[1].body.steps, 24);
    assert.equal(calls[1].body.cfg_scale, 7);

    assert.equal(isDistilledFlux2Klein(''), false);
    assert.equal(isDistilledFlux2Klein('sd_xl_base_1.0.safetensors'), false);
    assert.equal(isDistilledFlux2Klein('flux-2-klein-4b-Q3_K_M.gguf'), true);
    assert.equal(isDistilledFlux2Klein('FLUX-KLEIN-FP8'), true);

    const sdKleinPreset = {
      ...sdPreset,
      model: 'flux-2-klein-4b-Q3_K_M.gguf',
    };
    await generateImage(sdKleinPreset, '', { prompt: 'hello klein', size: '3:4' });
    assert.match(calls[2].url, /\/sdapi\/v1\/txt2img$/);
    assert.equal(calls[2].body.steps, 4);
    assert.equal(calls[2].body.cfg_scale, 1);

    const refBlob = new Blob([TINY_PNG_BYTES], { type: 'image/png' });
    await generateImage(sdPreset, '', { prompt: 'smile', size: '3:4', referenceBlob: refBlob, denoisingStrength: 0.35 });
    assert.match(calls[3].url, /\/sdapi\/v1\/img2img$/);
    assert.equal(calls[3].body.denoising_strength, 0.35);
    assert.equal(calls[3].body.steps, 24);
    assert.equal(calls[3].body.cfg_scale, 7);

    const extPreset = { id: 'ext', name: 'External', provider: 'external', baseUrl: '', model: '' };
    await assert.rejects(() => generateImage(extPreset, '', { prompt: 'x' }), /外部生成アシスタント/);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('imageGenClient: ComfyUI workflow substitution and /prompt -> /history -> /view flow', async () => {
  assert.equal(isValidImageGenEndpoint('/comfy'), true);
  assert.equal(isValidImageGenEndpoint('http://127.0.0.1:8188'), true);
  assert.equal(isValidImageGenEndpoint('//evil.example/comfy'), false);
  assert.equal(isValidImageGenEndpoint('/comfy/../secret'), false);

  const template = JSON.stringify({
    '3': { class_type: 'KSampler', inputs: { seed: '{{seed}}', steps: 4, cfg: 1 } },
    '5': { class_type: 'EmptyLatentImage', inputs: { width: '{{width}}', height: '{{height}}' } },
    '6': { class_type: 'CLIPTextEncode', inputs: { text: '{{prompt}}' } },
    '7': { class_type: 'CLIPTextEncode', inputs: { text: '{{negative}}' } },
  }).replaceAll('"{{seed}}"', '{{seed}}').replaceAll('"{{width}}"', '{{width}}').replaceAll('"{{height}}"', '{{height}}');

  const built = buildComfyWorkflow(template, {
    prompt: 'maid "silver"\nline2',
    negative: 'bad hands',
    width: 832,
    height: 1216,
    seed: 12345,
  });
  assert.equal(built['3'].inputs.seed, 12345);
  assert.equal(built['5'].inputs.width, 832);
  assert.equal(built['5'].inputs.height, 1216);
  assert.equal(built['6'].inputs.text, 'maid "silver"\nline2');
  assert.equal(built['7'].inputs.text, 'bad hands');

  const origFetch = globalThis.fetch;
  const seen = [];
  let historyPolls = 0;

  globalThis.fetch = async (url, init) => {
    const u = String(url);
    seen.push({ url: u, method: init?.method ?? 'GET', body: init?.body ? String(init.body) : '' });
    if (u === '/comfy/prompt') {
      return new Response(JSON.stringify({ prompt_id: 'pid-999' }), { status: 200 });
    }
    if (u === '/comfy/history/pid-999') {
      historyPolls++;
      if (historyPolls === 1) {
        return new Response(JSON.stringify({}), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          'pid-999': {
            status: { completed: true, status_str: 'success' },
            outputs: {
              '9': {
                images: [{ filename: 'ComfyUI_00001_.png', subfolder: 'byobu', type: 'output' }],
              },
            },
          },
        }),
        { status: 200 },
      );
    }
    if (u.startsWith('/comfy/view?')) {
      return new Response(TINY_PNG_BYTES, { status: 200, headers: { 'Content-Type': 'image/png' } });
    }
    throw Error(`unexpected url: ${u}`);
  };

  try {
    const comfyPreset = {
      id: 'local_comfyui',
      name: 'ComfyUI',
      provider: 'comfyui',
      baseUrl: '/comfy',
      model: '',
      workflowJson: template,
    };
    const res = await generateImage(comfyPreset, '', {
      prompt: 'silver hair maid',
      negativePrompt: 'blurry',
      size: '832x1216',
      seed: 42,
      comfyPollMs: 1,
      comfyTimeoutMs: 5000,
    });
    assert.equal(res.mime, 'image/png');
    assert.equal(seen[0].url, '/comfy/prompt');
    assert.equal(seen[0].method, 'POST');
    const sentPrompt = JSON.parse(seen[0].body);
    assert.equal(sentPrompt.prompt['6'].inputs.text, 'silver hair maid');
    assert.equal(sentPrompt.prompt['3'].inputs.seed, 42);
    assert.ok(typeof sentPrompt.client_id === 'string' && sentPrompt.client_id.length > 0);
    assert.equal(historyPolls, 2);
    assert.equal(seen[seen.length - 1].url, '/comfy/view?filename=ComfyUI_00001_.png&subfolder=byobu&type=output');

    const ac = new AbortController();
    ac.abort();
    await assert.rejects(
      () => generateImage(comfyPreset, '', { prompt: 'x', comfyPollMs: 1 }, ac.signal),
      /Abort|タイムアウト/,
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Phase 4.1a wiring: ImageGenFeature is lazy-loaded and wired into store, WorldStatusBar, and App', () => {
  const lazy = read('src/components/lazyFeatures.ts');
  const store = read('src/store/useViewerStore.ts');
  const bar = read('src/components/LeftPane/WorldStatusBar.tsx');
  const app = read('src/App.tsx');
  const modal = read('src/components/ImageGenModal.tsx');
  const cast = read('src/components/RightPane/CastManager.tsx');
  const viteCfg = read('vite.config.ts');

  assert.match(lazy, /export const ImageGenFeature = createLazyFeature/);
  assert.match(store, /imageGenOpen:\s*boolean/);
  assert.match(store, /setImageGenOpen:\s*\(open:\s*boolean\)\s*=>\s*void/);
  assert.match(store, /clearImageGenConfig\(\)/);
  assert.match(bar, /data-image-gen-open/);
  assert.match(bar, /ImageGenFeature\.preload\(\)/);
  assert.match(app, /ImageGenFeature\.Component/);
  assert.match(app, /boardEditorOpen\|\|imageGenOpen/);
  assert.match(modal, /batchResultsRef\.current/);
  assert.match(modal, /removeOuterBackground/);
  assert.match(modal, /data-imggen-download-single/);
  assert.match(modal, /data-imggen-comfy-workflow/);
  assert.match(cast, /data-cast-pick-from-assets/);
  assert.match(viteCfg, /'\/comfy'/);
  assert.match(viteCfg, /http:\/\/127\.0\.0\.1:8188/);
});

test('Phase 4.1a-r2: secretVault unlock + combined prune keeps imggen:* API keys intact', async () => {
  const mem = new Map();
  const storage = {
    getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => mem.set(k, v),
    removeItem: (k) => mem.delete(k),
  };
  clearMemorySecrets();
  const imgKeyId = imageGenSecretId('gemini_nanobanana');
  setSessionSecret('llm_a', 'sk-llm-123', 'https://api.openai.com');
  setSessionSecret(imgKeyId, 'AIza-img-456', 'https://generativelanguage.googleapis.com');
  await saveEncryptedVault('test-passphrase-1234', storage);
  lockVault();
  assert.equal(getSecret(imgKeyId, 'https://generativelanguage.googleapis.com'), '');

  const restored = await unlockEncryptedVault('test-passphrase-1234', storage);
  assert.equal(restored, 2);
  const removed = pruneOrphanSecrets(new Set(['llm_a', imgKeyId]));
  assert.equal(removed, 0);
  assert.equal(getSecret(imgKeyId, 'https://generativelanguage.googleapis.com'), 'AIza-img-456');
  assert.equal(getSecret('llm_a', 'https://api.openai.com'), 'sk-llm-123');
  clearMemorySecrets();

  const llmModal = read('src/components/LlmSettingsModal.tsx');
  assert.match(llmModal, /own\.img\.map\(\(p\) => imageGenSecretId\(p\.id\)\)/);
});

test('Phase 4.1a-r2: fail-closed image magic bytes, HTTPS API key guard, OpenAI gpt-image-1, ComfyUI single-pass, ReDoS', async () => {
  // ComfyUI single-pass: prompt containing {{seed}} and {{width}} must NOT be re-substituted
  const tpl = '{"3":{"inputs":{"seed":{{seed}},"width":{{width}}}},"6":{"inputs":{"text":"{{prompt}}"}}}';
  const wf = buildComfyWorkflow(tpl, {
    prompt: 'girl with {{seed}} tattoo and {{width}}px',
    negative: '',
    width: 832,
    height: 1216,
    seed: 4242,
  });
  assert.equal(wf['6'].inputs.text, 'girl with {{seed}} tattoo and {{width}}px');
  assert.equal(wf['3'].inputs.seed, 4242);

  // URL validation rejects userinfo and middle //
  assert.equal(isValidHttpUrl('https://user:pass@example.com/v1'), false);
  assert.equal(isValidImageGenEndpoint('/a//b'), false);

  // ReDoS bypass (?:a(?:a?){1})+ is detected
  assert.ok(detectUnsafeRegexPattern('(?:a(?:a?){1})+'));

  // Non-local HTTP with API key is rejected before fetch
  const origFetch = globalThis.fetch;
  let fetchCalled = false;
  globalThis.fetch = async () => {
    fetchCalled = true;
    return new Response(JSON.stringify({ images: [Buffer.from('<html>not png</html>').toString('base64')] }), { status: 200 });
  };
  try {
    await assert.rejects(
      () =>
        generateImage(
          { id: 'bad', name: 'bad', provider: 'openai', baseUrl: 'http://example.com/v1', model: 'gpt-image-1' },
          'sk-secret',
          { prompt: 'hi' },
        ),
      /HTTPS/,
    );
    assert.equal(fetchCalled, false);

    // Non-image bytes with declared image/png must be rejected (fail-closed)
    await assert.rejects(
      () =>
        generateImage(
          { id: 'sd', name: 'sd', provider: 'sdwebui', baseUrl: 'http://127.0.0.1:7860', model: '' },
          '',
          { prompt: 'hi' },
        ),
      /有効な画像形式/,
    );

    // OpenAI gpt-image-1 must NOT send response_format; dall-e-3 MUST send response_format='b64_json'
    const sentBodies = [];
    globalThis.fetch = async (_url, init) => {
      sentBodies.push(JSON.parse(String(init?.body ?? '{}')));
      return new Response(JSON.stringify({ data: [{ b64_json: TINY_PNG_B64 }] }), { status: 200 });
    };
    await generateImage(
      { id: 'oa1', name: 'oa1', provider: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-image-1' },
      'sk-test',
      { prompt: 'hi' },
    );
    await generateImage(
      { id: 'oa2', name: 'oa2', provider: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'dall-e-3' },
      'sk-test',
      { prompt: 'hi' },
    );
    assert.equal('response_format' in sentBodies[0], false);
    assert.equal(sentBodies[1].response_format, 'b64_json');
  } finally {
    globalThis.fetch = origFetch;
  }

  // Wiring checks for Phase 4.1a-r2 guards
  const modal = read('src/components/ImageGenModal.tsx');
  const store = read('src/store/useViewerStore.ts');
  const bar = read('src/components/LeftPane/ViewerBar.tsx');
  const shortcuts = read('src/hooks/useShortcuts.ts');
  assert.match(modal, /singleAbortRef/);
  assert.match(modal, /batchAbortRef/);
  assert.match(modal, /savingBatch/);
  assert.match(modal, /expectedWorkId/);
  assert.doesNotMatch(modal, /outfits:\s*entry\.actor\.outfits/);
  assert.match(store, /worldManualAxes/);
  assert.match(bar, /boardEditorOpen&&st\.boardEditorDirty/);
  assert.match(shortcuts, /byobu-floating-pane/);
});
