import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { zipSync } from 'fflate';
import { isLocalOrPrivateUrl } from '../src/core/lnaPermission.ts';
import { buildNovelAiPayload, generateImage } from '../src/core/imageGenClient.ts';
import {
  clearSfxGenConfig,
  defaultSfxGenConfig,
  loadSfxGenConfig,
  saveSfxGenConfig,
  SFX_GEN_CONFIG_STORAGE_KEY,
  sfxGenSecretId,
} from '../src/core/sfxGenConfig.ts';
import {
  buildComfyAudioWorkflow,
  bytesToValidatedAudioBlob,
  generateSfx,
  SFX_QUICK_TEMPLATES,
} from '../src/core/sfxGenClient.ts';
import {
  clearMemorySecrets,
  getSecret,
  lockVault,
  pruneOrphanSecrets,
  saveEncryptedVault,
  setSessionSecret,
  unlockEncryptedVault,
} from '../src/core/secretVault.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// Minimal RIFF/WAVE header (valid audio/wav magic bytes)
const TINY_WAV_BYTES = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, // "RIFF"
  0x24, 0x00, 0x00, 0x00,
  0x57, 0x41, 0x56, 0x45, // "WAVE"
  0x66, 0x6d, 0x74, 0x20, // "fmt "
  0x10, 0x00, 0x00, 0x00,
]);
const TINY_WAV_B64 = Buffer.from(TINY_WAV_BYTES).toString('base64');

test('Phase 4.1a-r2 final polish: lnaPermission rejects spoofed private-IP prefix hostnames', () => {
  assert.equal(isLocalOrPrivateUrl('http://10.attacker.example/v1'), false);
  assert.equal(isLocalOrPrivateUrl('http://192.168.evil.example/v1'), false);
  assert.equal(isLocalOrPrivateUrl('http://172.16.evil.example/v1'), false);
  assert.equal(isLocalOrPrivateUrl('http://169.254.evil.example/v1'), false);
  assert.equal(isLocalOrPrivateUrl('http://10.0.0.5:7860'), true);
  assert.equal(isLocalOrPrivateUrl('http://192.168.1.10:8188'), true);
  assert.equal(isLocalOrPrivateUrl('http://172.16.0.1:8188'), true);
  assert.equal(isLocalOrPrivateUrl('http://127.0.0.1:8188'), true);

  const imgModal = read('src/components/ImageGenModal.tsx');
  assert.match(imgModal, /disabled=\{vaultLocked\}/);
  assert.match(imgModal, /actorId:\s*targetActorId/);
});

test('sfxGenConfig: default presets, sanitization, no API keys in localStorage, and clear', () => {
  const cfg = defaultSfxGenConfig();
  assert.equal(cfg.version, 1);
  assert.ok(cfg.presets.length >= 4);
  const providers = new Set(cfg.presets.map((p) => p.provider));
  assert.ok(providers.has('elevenlabs'));
  assert.ok(providers.has('comfyui_audio'));
  assert.ok(providers.has('local_http'));
  assert.ok(providers.has('external'));

  const mem = new Map();
  const storage = {
    getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => mem.set(k, v),
    removeItem: (k) => mem.delete(k),
  };

  const saved = saveSfxGenConfig(
    {
      version: 1,
      activePresetId: 'el',
      presets: [
        { id: 'el', name: 'EL', provider: 'elevenlabs', baseUrl: 'javascript:alert(1)', apiKey: 'SECRET-SFX' },
        { id: 'ca', name: 'Comfy', provider: 'comfyui_audio', baseUrl: '/comfy', defaultDurationSec: 5 },
      ],
    },
    storage,
  );
  assert.equal(saved.presets[0].baseUrl, '');
  assert.equal(saved.presets[1].baseUrl, '/comfy');
  assert.ok(!mem.get(SFX_GEN_CONFIG_STORAGE_KEY).includes('SECRET-SFX'));

  const reloaded = loadSfxGenConfig(storage);
  assert.equal(reloaded.presets[1].baseUrl, '/comfy');
  clearSfxGenConfig(storage);
  assert.equal(mem.has(SFX_GEN_CONFIG_STORAGE_KEY), false);
  assert.equal(sfxGenSecretId('elevenlabs_sfx'), 'sfxgen:elevenlabs_sfx');
});

test('sfxGenClient: ElevenLabs, local_http (binary + JSON), ComfyUI Audio, and fail-closed guards', async () => {
  assert.ok(SFX_QUICK_TEMPLATES.length >= 6);

  // Single-pass ComfyUI Audio workflow substitution
  const tpl = '{"1":{"inputs":{"prompt":"{{prompt}}","seconds":{{duration}},"seed":{{seed}}}}}';
  const wf = buildComfyAudioWorkflow(tpl, { prompt: 'door with {{seed}} click', duration: 3.5, seed: 777 });
  assert.equal(wf['1'].inputs.prompt, 'door with {{seed}} click');
  assert.equal(wf['1'].inputs.seconds, 3.5);
  assert.equal(wf['1'].inputs.seed, 777);

  // Fail-closed audio magic bytes
  assert.throws(() => bytesToValidatedAudioBlob(new TextEncoder().encode('<html>not audio</html>')), /有効な音声形式/);
  assert.equal(bytesToValidatedAudioBlob(TINY_WAV_BYTES).mime, 'audio/wav');

  const origFetch = globalThis.fetch;
  const calls = [];
  let histPolls = 0;

  globalThis.fetch = async (url, init) => {
    const u = String(url);
    calls.push({ url: u, headers: init?.headers ?? {}, credentials: init?.credentials, body: init?.body ? String(init.body) : '' });
    if (u.endsWith('/sound-generation')) {
      return new Response(TINY_WAV_BYTES, { status: 200, headers: { 'Content-Type': 'audio/wav' } });
    }
    if (u === 'http://127.0.0.1:7865/generate') {
      return new Response(JSON.stringify({ audio_base64: TINY_WAV_B64 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (u === '/comfy/prompt') {
      return new Response(JSON.stringify({ prompt_id: 'sfx-1' }), { status: 200 });
    }
    if (u === '/comfy/history/sfx-1') {
      histPolls++;
      if (histPolls === 1) return new Response(JSON.stringify({}), { status: 200 });
      return new Response(
        JSON.stringify({
          'sfx-1': {
            status: { completed: true, status_str: 'success' },
            outputs: { '9': { audio: [{ filename: 'se_0001.wav', subfolder: '', type: 'output' }] } },
          },
        }),
        { status: 200 },
      );
    }
    if (u.startsWith('/comfy/view?')) {
      return new Response(TINY_WAV_BYTES, { status: 200, headers: { 'Content-Type': 'audio/wav' } });
    }
    throw Error(`unexpected url: ${u}`);
  };

  try {
    // Non-local HTTP with API key is blocked before fetch
    await assert.rejects(
      () =>
        generateSfx(
          { id: 'bad', name: 'bad', provider: 'elevenlabs', baseUrl: 'http://10.attacker.example/v1' },
          'xi-secret',
          { prompt: 'rain' },
        ),
      /HTTPS/,
    );
    assert.equal(calls.length, 0);

    // ElevenLabs
    const r1 = await generateSfx(
      { id: 'el', name: 'EL', provider: 'elevenlabs', baseUrl: 'https://api.elevenlabs.io/v1' },
      'xi-test-key',
      { prompt: 'soft rain', durationSec: 4, promptInfluence: 0.4 },
    );
    assert.equal(r1.mime, 'audio/wav');
    assert.equal(calls[0].headers['xi-api-key'], 'xi-test-key');
    assert.equal(calls[0].credentials, 'omit');

    // Local HTTP JSON base64
    const r2 = await generateSfx(
      { id: 'lh', name: 'LH', provider: 'local_http', baseUrl: 'http://127.0.0.1:7865/generate' },
      '',
      { prompt: 'footsteps', durationSec: 2 },
    );
    assert.equal(r2.mime, 'audio/wav');
    assert.equal(calls[1].credentials, 'omit');

    // ComfyUI Audio 3-step flow
    const r3 = await generateSfx(
      { id: 'ca', name: 'CA', provider: 'comfyui_audio', baseUrl: '/comfy', workflowJson: tpl },
      '',
      { prompt: 'bell chime', durationSec: 5, seed: 99, comfyPollMs: 1, comfyTimeoutMs: 5000 },
    );
    assert.equal(r3.mime, 'audio/wav');
    assert.equal(histPolls, 2);

    // External mode rejects with guidance
    await assert.rejects(
      () => generateSfx({ id: 'ex', name: 'EX', provider: 'external', baseUrl: '' }, '', { prompt: 'x' }),
      /外部生成アシスタント/,
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Phase 4.2 wiring: secretVault preserves sfxgen:* and SfxGenFeature is wired into app', async () => {
  const mem = new Map();
  const storage = {
    getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => mem.set(k, v),
    removeItem: (k) => mem.delete(k),
  };
  clearMemorySecrets();
  const sfxKeyId = sfxGenSecretId('elevenlabs_sfx');
  setSessionSecret('llm_a', 'sk-llm', 'https://api.openai.com');
  setSessionSecret(sfxKeyId, 'xi-sfx', 'https://api.elevenlabs.io');
  await saveEncryptedVault('pass-1234', storage);
  lockVault();
  await unlockEncryptedVault('pass-1234', storage);
  assert.equal(pruneOrphanSecrets(new Set(['llm_a', sfxKeyId])), 0);
  assert.equal(getSecret(sfxKeyId, 'https://api.elevenlabs.io'), 'xi-sfx');
  clearMemorySecrets();

  const lazy = read('src/components/lazyFeatures.ts');
  const store = read('src/store/useViewerStore.ts');
  const bar = read('src/components/LeftPane/WorldStatusBar.tsx');
  const app = read('src/App.tsx');
  const llmModal = read('src/components/LlmSettingsModal.tsx');
  const sfxModal = read('src/components/SfxGenModal.tsx');

  assert.match(lazy, /export const SfxGenFeature = createLazyFeature/);
  assert.match(store, /sfxGenOpen:\s*boolean/);
  assert.match(store, /addAudioAsset:/);
  assert.match(store, /clearSfxGenConfig\(\)/);
  assert.match(bar, /data-sfx-gen-open/);
  assert.match(app, /SfxGenFeature\.Component/);
  assert.match(llmModal, /sfxGenSetting\.current\(\)\.presets/);
  assert.match(sfxModal, /RangeInput/);
  assert.match(sfxModal, /disabled=\{vaultLocked\}/);
  assert.match(sfxModal, /data-switch-to-image/);
  assert.match(bar, /data-gen-studio-open/);
});

test('Phase 4.2 NovelAI: payload builder, ZIP extraction via fflate, fail-closed, and /nai proxy', async () => {
  const v45 = buildNovelAiPayload({
    model: 'nai-diffusion-4-5-full',
    prompt: '1girl, maid',
    negativePrompt: 'lowres',
    width: 830,
    height: 1210,
    seed: 12345,
  });
  assert.equal(v45.model, 'nai-diffusion-4-5-full');
  assert.equal(v45.parameters.width, 832);
  assert.equal(v45.parameters.height, 1216);
  assert.equal(v45.parameters.params_version, 3);
  assert.equal(v45.parameters.v4_prompt.caption.base_caption, '1girl, maid');
  assert.equal('sm' in v45.parameters, false);
  assert.equal('sm_dyn' in v45.parameters, false);

  const v5 = buildNovelAiPayload({
    model: 'nai-diffusion-5-full',
    prompt: '1girl, silver hair maid',
    negativePrompt: 'lowres, blurry',
    width: 832,
    height: 1216,
    seed: 555,
  });
  assert.equal(v5.model, 'nai-diffusion-5-full');
  assert.equal(v5.parameters.params_version, 4);
  assert.equal(v5.parameters.v4_prompt.caption.base_caption, '1girl, silver hair maid');
  assert.equal(v5.parameters.v4_negative_prompt.caption.base_caption, 'lowres, blurry');
  assert.equal('sm' in v5.parameters, false);
  assert.equal('sm_dyn' in v5.parameters, false);

  const v3 = buildNovelAiPayload({
    model: 'nai-diffusion-3',
    prompt: '1girl',
    negativePrompt: 'blurry',
    width: 832,
    height: 1216,
    seed: 99,
  });
  assert.equal(v3.parameters.params_version, 1);
  assert.equal('v4_prompt' in v3.parameters, false);

  const pngBytes = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  ]);
  const validZip = zipSync({ 'image_0.png': pngBytes });
  const badZip = zipSync({ 'image_0.png': new TextEncoder().encode('<html>bad</html>') });

  const origFetch = globalThis.fetch;
  let seenUrl = '';
  let seenHeaders = {};
  let seenCreds = '';
  let returnBad = false;

  globalThis.fetch = async (url, init) => {
    seenUrl = String(url);
    seenHeaders = init?.headers ?? {};
    seenCreds = init?.credentials ?? '';
    return new Response(returnBad ? badZip : validZip, {
      status: 200,
      headers: { 'Content-Type': 'application/x-zip-compressed' },
    });
  };

  try {
    const preset = {
      id: 'novelai_v45',
      name: 'NovelAI',
      provider: 'novelai',
      baseUrl: '/nai',
      model: 'nai-diffusion-4-5-full',
    };
    const res = await generateImage(preset, 'pst-test-token', { prompt: 'maid', size: '832x1216', seed: 42 });
    assert.equal(res.mime, 'image/png');
    assert.equal(seenUrl, '/nai/ai/generate-image');
    assert.equal(seenHeaders.Authorization, 'Bearer pst-test-token');
    assert.equal(seenCreds, 'omit');

    returnBad = true;
    await assert.rejects(() => generateImage(preset, 'pst-test-token', { prompt: 'maid' }), /有効な画像形式/);
  } finally {
    globalThis.fetch = origFetch;
  }

  const viteCfg = read('vite.config.ts');
  const imgModal = read('src/components/ImageGenModal.tsx');
  assert.match(viteCfg, /'\/nai'/);
  assert.match(viteCfg, /https:\/\/image\.novelai\.net/);
  assert.match(imgModal, /data-switch-to-sfx/);
  assert.match(imgModal, /value="novelai"/);
});
