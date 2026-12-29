import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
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
  TTS_PROVIDER_LIMITATIONS,
  TTS_PROVIDER_ORDER,
  assertTtsKeyTransport,
  buildTtsProviderPayload,
  buildTtsProviderRequest,
  canonicalTtsEndpointForCache,
  clearTtsProvidersConfig,
  defaultTtsProvidersConfig,
  defaultTtsProviderSettings,
  getTtsCapabilities,
  loadTtsProvidersConfig,
  loadTtsProvidersConfigForPrefs,
  planTtsAudio,
  resolveSpeechEndpoint,
  sanitizeTtsErrorText,
  sanitizeTtsProvidersConfig,
  saveTtsProvidersConfig,
  ttsCacheVariant,
  validateTtsEndpointUrl,
} = await import('../src/core/ttsProviders.ts');
const {
  clearTtsSessionKeys,
  deleteTtsSessionKey,
  getTtsSessionKey,
  hasTtsSessionKey,
  setTtsSessionKey,
  ttsSecretId,
} = await import('../src/core/ttsSecrets.ts');
const { makeChunkCacheKey } = await import('../src/core/ttsKeys.ts');
const { normalizeTTS } = await import('../src/core/ttsText.ts');
const { concatWavBuffers, wrapPcm16LeAsWav } = await import('../src/core/ttsWav.ts');
const { IrodoriTtsClient } = await import('../src/core/ttsClient.ts');

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function runtime(provider, overrides = {}) {
  return {
    provider,
    ...defaultTtsProviderSettings(provider),
    periodMode: 'comma',
    splitMode: 'none',
    ...overrides,
  };
}

function makePcmWav(samples, { sampleRate = 24000, channels = 1 } = {}) {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  samples.forEach((sample, i) => view.setInt16(i * 2, sample, true));
  return wrapPcm16LeAsWav(bytes.buffer, sampleRate, channels);
}

function ascii(buffer, offset, length) {
  const bytes = new Uint8Array(buffer);
  return String.fromCharCode(...bytes.slice(offset, offset + length));
}

function memoryStorage() {
  const data = new Map();
  return {
    data,
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
  };
}

test('TTS providers: capabilities switch per provider and model', () => {
  assert.deepEqual(TTS_PROVIDER_ORDER, ['irodori', 'openai', 'drama3', 'elevenlabs']);
  assert.equal(defaultTtsProvidersConfig().activeProvider, 'irodori');

  const irodori = getTtsCapabilities('irodori', 'Irodori-TTS-v5-Small');
  assert.equal(irodori.seed, true);
  assert.equal(irodori.captionMode, 'voice_caption');
  assert.equal(irodori.periodMode, true);
  assert.equal(irodori.instructions, false);

  const drama = getTtsCapabilities('drama3', 'drama-3');
  assert.equal(drama.seed, true);
  assert.equal(drama.captionMode, 'text_cue');
  assert.equal(drama.periodMode, false);
  assert.equal(drama.instructions, false);

  const tts1 = getTtsCapabilities('openai', 'tts-1');
  assert.equal(tts1.seed, false);
  assert.equal(tts1.captionMode, 'none');
  assert.equal(tts1.instructions, false);
  assert.equal(tts1.speed, true);

  const mini = getTtsCapabilities('openai', 'gpt-4o-mini-tts');
  assert.equal(mini.instructions, true);
  assert.equal(mini.captionMode, 'instructions');
  assert.equal(mini.seed, false);

  const eleven = getTtsCapabilities('elevenlabs', 'eleven_multilingual_v2');
  assert.equal(eleven.seed, false);
  assert.equal(eleven.captionMode, 'none');
  assert.equal(eleven.voiceSettings, true);
  assert.equal(eleven.style, true);
  assert.equal(getTtsCapabilities('elevenlabs', 'eleven_v3').style, false);
});

test('TTS payloads: Irodori legacy builder and caption voice are unchanged', () => {
  const opts = runtime('irodori', { seed: 43 });
  const payload = buildTtsProviderPayload(opts, 'yantar', 'こんにちは。', 43);
  assert.deepEqual(payload, {
    model: 'Irodori-TTS-v5-Small',
    input: 'こんにちは。',
    voice: 'yantar',
    response_format: 'wav',
    seed: 43,
  });
  const caption = buildTtsProviderPayload(opts, 'caption:落ち着いた女性', 'おはよう', null);
  assert.deepEqual(caption, {
    model: 'Irodori-TTS-v5-Small',
    input: 'おはよう',
    voice: 'none',
    voice_caption: '落ち着いた女性',
    response_format: 'wav',
  });
});

test('TTS payloads: OpenAI compatible switches features per model and supports caption instructions', () => {
  const mini = runtime('openai', {
    model: 'gpt-4o-mini-tts',
    defaultVoice: 'coral',
    instructions: 'ゆっくり丁寧に',
    speed: 1.1,
    seed: 99,
  });
  const req = buildTtsProviderRequest(mini, 'nova', 'こんにちは', 99, 'sk-test-secret');
  assert.equal(req.url, 'https://api.openai.com/v1/audio/speech');
  assert.equal(req.headers.Authorization, 'Bearer sk-test-secret');
  assert.deepEqual(req.body, {
    model: 'gpt-4o-mini-tts',
    input: 'こんにちは',
    voice: 'nova',
    response_format: 'wav',
    instructions: 'ゆっくり丁寧に',
    speed: 1.1,
  });
  assert.equal('seed' in req.body, false);

  const caption = buildTtsProviderPayload(mini, 'caption:明るく元気に', 'やあ', null);
  assert.equal(caption.instructions, '明るく元気に');
  assert.equal(caption.voice, 'coral');
  assert.equal('seed' in caption, false);

  const tts1 = runtime('openai', {
    model: 'tts-1',
    defaultVoice: 'alloy',
    instructions: 'これは送らない',
    speed: null,
    seed: 7,
  });
  const tts1Payload = buildTtsProviderPayload(tts1, 'ash', 'テスト', 7);
  assert.equal('instructions' in tts1Payload, false);
  assert.equal('speed' in tts1Payload, false);
  assert.equal('seed' in tts1Payload, false);
  assert.throws(() => buildTtsProviderPayload(tts1, 'caption:明るく', 'テスト', null), /caption:/);
});

test('TTS payloads: Drama 3 uses speech.cpp fields and converts caption into a text cue', () => {
  const opts = runtime('drama3', { model: 'drama-3', defaultVoice: 'none', seed: 45 });
  const payload = buildTtsProviderPayload(opts, 'caption:明るい若い女性の声', '<|speaker:0|> こんにちは', 45);
  assert.deepEqual(payload, {
    model: 'drama-3',
    input: '[明るい若い女性の声] <|speaker:0|> こんにちは',
    voice: 'none',
    response_format: 'wav',
    seed: 45,
  });
  const added = buildTtsProviderPayload(opts, 'cast', '[laughs] うん', 1);
  assert.equal(added.voice, 'cast');
  assert.equal(added.input, '[laughs] うん');
  assert.equal('instructions' in added, false);
  assert.equal('speed' in added, false);
  assert.equal(resolveSpeechEndpoint('http://127.0.0.1:8080/v1', 'drama3'), 'http://127.0.0.1:8080/v1/audio/speech');
});

test('TTS payloads: ElevenLabs request uses xi-api-key, voice path and PCM output settings', () => {
  const opts = runtime('elevenlabs', {
    model: 'eleven_multilingual_v2',
    defaultVoice: 'voice-123',
    outputFormat: 'pcm_24000',
    stability: 0.4,
    similarity: 0.8,
    style: 0.2,
    speakerBoost: true,
    seed: 55,
  });
  const req = buildTtsProviderRequest(opts, 'voice-123', 'こんにちは', 55, 'el-secret');
  assert.equal(req.url, 'https://api.elevenlabs.io/v1/text-to-speech/voice-123?output_format=pcm_24000');
  assert.equal(req.headers['xi-api-key'], 'el-secret');
  assert.equal(req.headers.Authorization, undefined);
  assert.equal(req.responseKind, 'pcm');
  assert.equal(req.pcmSampleRate, 24000);
  assert.deepEqual(req.body, {
    text: 'こんにちは',
    model_id: 'eleven_multilingual_v2',
    voice_settings: {
      stability: 0.4,
      similarity_boost: 0.8,
      style: 0.2,
      use_speaker_boost: true,
    },
  });
  assert.equal('seed' in req.body, false);
  assert.throws(() => buildTtsProviderPayload(opts, 'caption:優しい声', 'x', null), /caption:/);
  assert.throws(() => buildTtsProviderRequest(runtime('elevenlabs', { defaultVoice: 'voice-1' }), 'voice-1', 'x', null, ''), /API キーが未設定/);
  assert.throws(() => buildTtsProviderPayload(runtime('elevenlabs', { defaultVoice: '' }), '', 'x', null), /音声IDが未設定/);

  const v3 = runtime('elevenlabs', { model: 'eleven_v3', defaultVoice: 'voice-123', style: 0.5, speakerBoost: true });
  const v3payload = buildTtsProviderPayload(v3, 'voice-123', 'x', null);
  assert.equal('voice_settings' in v3payload, false, 'no settings configured -> server defaults');
  const v3b = buildTtsProviderPayload({ ...v3, stability: 0.5 }, 'voice-123', 'x', null);
  assert.equal(v3b.voice_settings.stability, 0.5);
  assert.equal('style' in v3b.voice_settings, false);
  assert.equal('use_speaker_boost' in v3b.voice_settings, false);
});

test('TTS endpoint safety: rejects embedded credentials, key queries and unsafe key transport', () => {
  assert.equal(validateTtsEndpointUrl('').ok, false);
  assert.equal(validateTtsEndpointUrl('ftp://example.com/x').ok, false);
  assert.equal(validateTtsEndpointUrl('https://user:pass@example.com/v1/audio/speech').ok, false);
  assert.equal(validateTtsEndpointUrl('https://api.openai.com/v1/audio/speech?api_key=leak').ok, false);
  assert.equal(validateTtsEndpointUrl('https://api.openai.com/v1/audio/speech?token=leak').ok, false);
  assert.equal(validateTtsEndpointUrl('https://api.openai.com/v1/audio/speech?api-version=2024-02-01').ok, true);
  assert.equal(canonicalTtsEndpointForCache('https://api.openai.com/v1/audio/speech?api-version=1'), 'https://api.openai.com/v1/audio/speech');

  assert.doesNotThrow(() => assertTtsKeyTransport('https://api.elevenlabs.io/v1/text-to-speech/x', 'k'));
  assert.doesNotThrow(() => assertTtsKeyTransport('http://127.0.0.1:8080/v1/audio/speech', 'k'));
  assert.throws(() => assertTtsKeyTransport('http://example.com/v1/audio/speech', 'k'), /HTTPS/);

  const official = runtime('openai', { model: 'gpt-4o-mini-tts' });
  assert.throws(() => buildTtsProviderRequest(official, 'alloy', 'x', null, ''), /API キーが未設定/);
  const local = runtime('openai', { endpointUrl: 'http://127.0.0.1:8000/v1/audio/speech' });
  assert.doesNotThrow(() => buildTtsProviderRequest(local, 'alloy', 'x', null, ''));
  const localKey = buildTtsProviderRequest(local, 'alloy', 'x', null, 'local-secret');
  assert.equal(localKey.headers.Authorization, 'Bearer local-secret');
});

test('TTS caches: provider/model/settings create distinct keys while Irodori keeps legacy keys', () => {
  const text = 'こんにちは、今日はいい天気ですね。';
  const endpoint = 'https://api.openai.com/v1/audio/speech?api-version=2024-02-01';
  const irodoriOpts = runtime('irodori', { endpointUrl: 'http://127.0.0.1:8092/v1/audio/speech' });
  const irodori = planTtsAudio(irodoriOpts, 'yantar', text);
  assert.equal(
    irodori.keys[0],
    makeChunkCacheKey(
      'http://127.0.0.1:8092/v1/audio/speech',
      'Irodori-TTS-v5-Small',
      'yantar',
      null,
      'comma',
      normalizeTTS(text, 'comma'),
    ),
  );
  assert.equal(ttsCacheVariant(irodoriOpts, 'yantar'), undefined);

  const openai = runtime('openai', { endpointUrl: endpoint, model: 'gpt-4o-mini-tts', seed: 9 });
  const drama = runtime('drama3', { endpointUrl: 'http://127.0.0.1:8080/v1/audio/speech', model: 'drama-3', seed: 9 });
  const eleven = runtime('elevenlabs', { endpointUrl: 'https://api.elevenlabs.io', defaultVoice: 'v1' });
  const keys = [irodori, openai, drama, eleven].map((opts, i) => {
    const voice = i === 2 ? 'none' : i === 3 ? 'v1' : 'yantar';
    return planTtsAudio(opts, voice, text).keys[0];
  });
  assert.equal(new Set(keys).size, 4, 'each provider must use a distinct cache key');

  const openaiA = planTtsAudio(openai, 'alloy', text).keys[0];
  const openaiSeed = planTtsAudio({ ...openai, seed: 10 }, 'alloy', text).keys[0];
  assert.equal(openaiSeed, openaiA, 'unsupported seed must not alter OpenAI cache');
  const openaiInstr = planTtsAudio({ ...openai, instructions: '明るく' }, 'alloy', text).keys[0];
  assert.notEqual(openaiInstr, openaiA);
  const openaiSpeed = planTtsAudio({ ...openai, speed: 1.2 }, 'alloy', text).keys[0];
  assert.notEqual(openaiSpeed, openaiA);
  assert.equal(openaiA.includes('api-version'), false, 'query strings are excluded from cache keys');
  assert.equal(openaiA.includes('sk-'), false);

  const dramaA = planTtsAudio(drama, 'none', text).keys[0];
  const dramaSeed = planTtsAudio({ ...drama, seed: 10 }, 'none', text).keys[0];
  assert.notEqual(dramaSeed, dramaA, 'Drama 3 seed is part of the cache key');

  const elevenA = planTtsAudio(eleven, 'v1', text).keys[0];
  const elevenStable = planTtsAudio({ ...eleven, stability: 0.5 }, 'v1', text).keys[0];
  assert.notEqual(elevenStable, elevenA);
  const elevenFmt = planTtsAudio({ ...eleven, outputFormat: 'pcm_24000' }, 'v1', text).keys[0];
  assert.notEqual(elevenFmt, elevenA);

  const long = 'デスマが会議室に入ってから十一分が経っていた。'.repeat(12);
  const rawPlan = planTtsAudio(drama, 'none', long);
  assert.ok(rawPlan.chunks.length >= 2);
  assert.equal(rawPlan.legacyKey, null);
  assert.equal(rawPlan.chunks.join('').replace(/\s+/g, ''), long.replace(/\s+/g, ''));
  for (const chunk of rawPlan.chunks) assert.ok(chunk.length <= 220);
});

test('TTS WAV helper wraps PCM16 and concatenates compatible chunks', () => {
  const wavA = makePcmWav([1, 2, 3], { sampleRate: 24000 });
  const wavB = makePcmWav([4, 5], { sampleRate: 24000 });
  assert.equal(ascii(wavA, 0, 4), 'RIFF');
  assert.equal(ascii(wavA, 8, 4), 'WAVE');
  const view = new DataView(wavA);
  assert.equal(view.getUint16(20, true), 1);
  assert.equal(view.getUint16(22, true), 1);
  assert.equal(view.getUint32(24, true), 24000);
  assert.equal(view.getUint16(34, true), 16);
  assert.equal(view.getUint32(40, true), 6);
  const joined = concatWavBuffers([wavA, wavB]);
  const samples = Array.from({ length: 5 }, (_, i) => new DataView(joined).getInt16(44 + i * 2, true));
  assert.deepEqual(samples, [1, 2, 3, 4, 5]);
  assert.throws(() => wrapPcm16LeAsWav(new ArrayBuffer(0), 24000), /空/);
  assert.throws(() => wrapPcm16LeAsWav(new ArrayBuffer(4), 1000), /サンプルレート/);
});

test('TTS session secrets: origin-bound memory only, no work/storage leakage', () => {
  clearTtsSessionKeys();
  assert.equal(ttsSecretId('openai'), 'tts:openai');
  setTtsSessionKey('openai', '  sk-session-secret  ', 'https://api.openai.com/v1/audio/speech');
  assert.equal(getTtsSessionKey('openai', 'https://api.openai.com/v1/audio/speech?x=1'), 'sk-session-secret');
  assert.equal(hasTtsSessionKey('openai', 'https://api.openai.com/other'), true);
  assert.equal(getTtsSessionKey('openai', 'https://evil.example/v1/audio/speech'), '');
  assert.equal(getTtsSessionKey('elevenlabs', 'https://api.openai.com/v1/audio/speech'), '');
  setTtsSessionKey('openai', '', 'https://api.openai.com/v1/audio/speech');
  assert.equal(getTtsSessionKey('openai', 'https://api.openai.com/v1/audio/speech'), '');

  // Invalid origin fails closed and never stores the key.
  setTtsSessionKey('elevenlabs', 'el-secret', 'not a url');
  assert.equal(getTtsSessionKey('elevenlabs', 'not a url'), '');
  setTtsSessionKey('elevenlabs', 'el-secret', 'https://api.elevenlabs.io');
  assert.equal(getTtsSessionKey('elevenlabs', 'https://api.elevenlabs.io/v1/text-to-speech/x'), 'el-secret');
  deleteTtsSessionKey('elevenlabs');
  assert.equal(getTtsSessionKey('elevenlabs', 'https://api.elevenlabs.io'), '');

  const secretsSrc = read('src/core/ttsSecrets.ts');
  assert.doesNotMatch(secretsSrc, /localStorage|sessionStorage|indexedDB/);
  clearTtsSessionKeys();
});

test('TTS provider config: sanitises safely, ignores apiKey fields, and keeps keys out of storage', () => {
  const fake = memoryStorage();
  const base = defaultTtsProvidersConfig();
  base.activeProvider = 'openai';
  base.providers.openai = {
    ...base.providers.openai,
    model: 'tts-1',
    endpointUrl: 'https://api.openai.com/v1/audio/speech?api-version=2024-02-01',
    instructions: 'hello',
    speed: 1.5,
    apiKey: 'sk-must-not-persist',
  };
  const saved = saveTtsProvidersConfig(base, fake);
  assert.equal(saved.version, 1);
  assert.equal(saved.activeProvider, 'openai');
  assert.equal(saved.providers.openai.model, 'tts-1');
  assert.equal('apiKey' in saved.providers.openai, false);
  assert.equal(saved.providers.elevenlabs.outputFormat, 'pcm_44100');
  const storedText = [...fake.data.values()].join('');
  assert.equal(storedText.includes('sk-must-not-persist'), false);
  assert.equal(storedText.includes('apiKey'), false);

  const loaded = loadTtsProvidersConfig(fake);
  assert.equal(loaded.activeProvider, 'openai');
  assert.equal(loaded.providers.openai.model, 'tts-1');

  const injected = sanitizeTtsProvidersConfig({
    activeProvider: 'unknown',
    providers: {
      openai: { model: 'gpt-4o-mini-tts', apiKey: 'INJECTED', key: 'INJECTED', token: 'INJECTED' },
      elevenlabs: { endpointUrl: 'https://api.elevenlabs.io', apiKey: 'INJECTED' },
    },
  });
  assert.equal(injected.activeProvider, 'irodori');
  assert.equal(JSON.stringify(injected).includes('INJECTED'), false);

  const prefStorage = memoryStorage();
  const fresh = loadTtsProvidersConfigForPrefs('http://127.0.0.1:9999/v1/audio/speech', 'Legacy-Model', prefStorage);
  assert.equal(fresh.activeProvider, 'irodori');
  assert.equal(fresh.providers.irodori.endpointUrl, 'http://127.0.0.1:9999/v1/audio/speech');
  assert.equal(fresh.providers.irodori.model, 'Legacy-Model');
  prefStorage.setItem('byobu.tts.providers.v1', JSON.stringify({ ...base, activeProvider: 'drama3' }));
  const reopened = loadTtsProvidersConfigForPrefs('http://127.0.0.1:9999/v1/audio/speech', 'Legacy-Model', prefStorage);
  assert.equal(reopened.activeProvider, 'drama3');
  clearTtsProvidersConfig(prefStorage);
  assert.equal(prefStorage.getItem('byobu.tts.providers.v1'), null);
});

test('ttsClient fetchSpeech: mocked OpenAI, Drama 3 and ElevenLabs requests (no real network)', async () => {
  const origFetch = globalThis.fetch;
  const calls = [];
  let nextResponse = () => new Response(makePcmWav([1, 2, 3]), { status: 200 });
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return nextResponse();
  };
  try {
    clearTtsSessionKeys();
    const client = new IrodoriTtsClient();
    const signal = () => new AbortController().signal;

    // OpenAI: key from session secret, bearer header, no seed in body.
    setTtsSessionKey('openai', 'sk-test-secret', 'https://api.openai.com/v1/audio/speech');
    client.configure({
      ...runtime('openai', { model: 'gpt-4o-mini-tts', defaultVoice: 'coral', instructions: 'ゆっくり', speed: 1.2, seed: 99 }),
    });
    await client.fetchSpeech('nova', 'こんにちは', 99, signal());
    assert.equal(calls.at(-1).url, 'https://api.openai.com/v1/audio/speech');
    assert.equal(calls.at(-1).init.headers.Authorization, 'Bearer sk-test-secret');
    assert.equal(calls.at(-1).init.credentials, 'omit');
    const openaiBody = JSON.parse(calls.at(-1).init.body);
    assert.equal(openaiBody.model, 'gpt-4o-mini-tts');
    assert.equal(openaiBody.voice, 'nova');
    assert.equal(openaiBody.instructions, 'ゆっくり');
    assert.equal(openaiBody.speed, 1.2);
    assert.equal('seed' in openaiBody, false);
    assert.equal(calls.at(-1).url.includes('sk-test-secret'), false);
    assert.equal(calls.at(-1).init.body.includes('sk-test-secret'), false);

    // Caption maps to instructions on gpt-4o-mini-tts.
    await client.fetchSpeech('caption:明るく元気に', 'やあ', null, signal());
    const capBody = JSON.parse(calls.at(-1).init.body);
    assert.equal(capBody.instructions, '明るく元気に');
    assert.equal(capBody.voice, 'coral');

    // Error text echoes the key: it must be scrubbed.
    nextResponse = () =>
      new Response('invalid api key sk-test-secret', { status: 401 });
    await assert.rejects(
      () => client.fetchSpeech('nova', 'こんにちは', null, signal()),
      (error) => {
        assert.match(error.message, /HTTP 401/);
        assert.equal(error.message.includes('sk-test-secret'), false);
        return true;
      },
    );
    assert.equal(sanitizeTtsErrorText('token sk-test-secret here', 'sk-test-secret'), 'token *** here');

    // Missing key on official OpenAI fails before fetch.
    nextResponse = () => new Response(makePcmWav([1]), { status: 200 });
    clearTtsSessionKeys();
    const before = calls.length;
    await assert.rejects(() => client.fetchSpeech('nova', 'こんにちは', null, signal()), /API キーが未設定/);
    assert.equal(calls.length, before);

    // Drama 3: no Authorization, caption cue, seed preserved.
    client.configure({
      ...runtime('drama3', { endpointUrl: 'http://127.0.0.1:8080/v1/audio/speech', model: 'drama-3', defaultVoice: 'none', seed: 45 }),
    });
    await client.fetchSpeech('caption:明るい女性の声', '<|speaker:0|> こんにちは', 45, signal());
    assert.equal(calls.at(-1).url, 'http://127.0.0.1:8080/v1/audio/speech');
    assert.equal(calls.at(-1).init.headers.Authorization, undefined);
    assert.equal(calls.at(-1).init.headers['xi-api-key'], undefined);
    const dramaBody = JSON.parse(calls.at(-1).init.body);
    assert.equal(dramaBody.voice, 'none');
    assert.equal(dramaBody.input, '[明るい女性の声] <|speaker:0|> こんにちは');
    assert.equal(dramaBody.seed, 45);
    assert.equal('instructions' in dramaBody, false);

    // ElevenLabs: PCM response is wrapped as WAV, key sent in xi-api-key header.
    setTtsSessionKey('elevenlabs', 'el-session-secret', 'https://api.elevenlabs.io');
    client.configure({
      ...runtime('elevenlabs', {
        endpointUrl: 'https://api.elevenlabs.io',
        model: 'eleven_multilingual_v2',
        defaultVoice: 'voice-123',
        outputFormat: 'pcm_24000',
        stability: 0.4,
        similarity: 0.8,
        style: 0.2,
        speakerBoost: true,
      }),
    });
    nextResponse = () =>
      new Response(new Uint8Array([0, 0, 1, 0, 2, 0]), {
        status: 200,
        headers: { 'Content-Type': 'audio/pcm' },
      });
    const pcmWrapped = await client.fetchSpeech('voice-123', 'こんにちは', null, signal());
    assert.equal(
      calls.at(-1).url,
      'https://api.elevenlabs.io/v1/text-to-speech/voice-123?output_format=pcm_24000',
    );
    assert.equal(calls.at(-1).init.headers['xi-api-key'], 'el-session-secret');
    assert.equal(calls.at(-1).init.headers.Authorization, undefined);
    const elBody = JSON.parse(calls.at(-1).init.body);
    assert.equal(elBody.model_id, 'eleven_multilingual_v2');
    assert.equal(elBody.voice_settings.stability, 0.4);
    assert.equal('seed' in elBody, false);
    assert.equal(ascii(pcmWrapped, 0, 4), 'RIFF');
    assert.equal(new DataView(pcmWrapped).getUint32(24, true), 24000);
    assert.equal(new DataView(pcmWrapped).getUint32(40, true), 6);

    // Connection test uses each provider's default voice and never leaks the key in URLs.
    nextResponse = () => new Response(makePcmWav([1, 2]), { status: 200 });
    const tested = await client.testConnection();
    assert.equal(tested.ok, true);
    const testBody = JSON.parse(calls.at(-1).init.body);
    assert.equal(testBody.text, 'テスト');
    assert.equal(calls.at(-1).url.includes('el-session-secret'), false);

    // Voice listing for ElevenLabs sends header, not query key.
    nextResponse = () =>
      new Response(JSON.stringify({ voices: [{ voice_id: 'v2', name: 'B' }, { voice_id: 'v1', name: 'A' }] }), { status: 200 });
    assert.deepEqual(await client.listVoices(), ['v1', 'v2']);
    assert.equal(calls.at(-1).url, 'https://api.elevenlabs.io/v1/voices?page_size=100');
    assert.equal(calls.at(-1).init.headers['xi-api-key'], 'el-session-secret');
    assert.equal(calls.at(-1).url.includes('el-session-secret'), false);

    // OpenAI voice suggestions do not touch the network; Drama 3 exposes 'none'.
    const beforeVoices = calls.length;
    client.configure({ ...runtime('openai') });
    assert.ok((await client.listVoices()).includes('alloy'));
    assert.equal(calls.length, beforeVoices);
    client.configure({ ...runtime('drama3') });
    assert.deepEqual(await client.listVoices(), ['none']);
    assert.equal(calls.length, beforeVoices);

    // ElevenLabs without a key returns [] without network.
    clearTtsSessionKeys();
    client.configure({ ...runtime('elevenlabs') });
    assert.deepEqual(await client.listVoices(), []);
    assert.equal(calls.length, beforeVoices);
  } finally {
    globalThis.fetch = origFetch;
    clearTtsSessionKeys();
  }
});

test('ttsClient restores persisted provider settings (without keys) and defaults per provider', () => {
  const storage = memoryStorage();
  const cfg = defaultTtsProvidersConfig();
  cfg.activeProvider = 'drama3';
  cfg.providers.drama3 = { ...cfg.providers.drama3, model: 'drama-3:q8_0', seed: 12, endpointUrl: 'http://127.0.0.1:8081/v1/audio/speech' };
  storage.setItem('byobu.tts.providers.v1', JSON.stringify(cfg));
  const previous = globalThis.localStorage;
  globalThis.localStorage = storage;
  try {
    const client = new IrodoriTtsClient();
    const restored = client.getConfig();
    assert.equal(restored.model, 'drama-3:q8_0');
    assert.equal(restored.endpointUrl, 'http://127.0.0.1:8081/v1/audio/speech');
    assert.equal(restored.seed, 12);
    assert.equal(JSON.stringify(restored).includes('apiKey'), false);
    // Switching provider alone fills that provider's defaults.
    client.configure({ provider: 'openai' });
    assert.equal(client.getConfig().model, 'gpt-4o-mini-tts');
    assert.equal(client.getConfig().seed, null);
    client.configure({ provider: 'irodori' });
    assert.equal(client.getConfig().model, 'Irodori-TTS-v5-Small');
  } finally {
    if (previous === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = previous;
  }
});

test('TTS UI wiring and provider dictionary: providers, key password field, Japanese limitations', () => {
  const settings = read('src/components/SettingsModal.tsx');
  assert.match(settings, /TtsSettingsSection/);
  assert.match(settings, /setTtsConfig=\{setTtsConfig\}/);
  const ui = read('src/components/TtsSettingsSection.tsx');
  assert.match(ui, /data-tts-provider/);
  assert.match(ui, /type="password"/);
  assert.match(ui, /autoComplete="off"/);
  assert.match(ui, /keyConfigured/);
  assert.match(ui, /setTtsSessionKey/);
  assert.match(ui, /getTtsSessionKey/);
  assert.match(ui, /deleteTtsSessionKey/);
  assert.match(ui, /残っている制限（日本語）/);
  assert.match(ui, /作品・バックアップ・端末保存には含めません/);
  assert.doesNotMatch(ui, /localStorage|indexedDB|sessionStorage/);
  assert.match(ui, /data-tts-speed/);
  assert.match(ui, /data-tts-instructions/);
  assert.match(ui, /data-tts-stability/);
  assert.match(ui, /data-tts-seed/);

  const dict = JSON.parse(read('dict/ttsProviders.json'));
  assert.equal(dict.version, 1);
  assert.equal(dict.defaultProvider, 'irodori');
  assert.equal(dict.apiKeyStorage, 'session-memory-only');
  assert.deepEqual(dict.providers.map((p) => p.id), TTS_PROVIDER_ORDER);
  assert.deepEqual(dict.limitations, TTS_PROVIDER_LIMITATIONS);
  for (const provider of dict.providers) {
    assert.ok(provider.models.length > 0);
    for (const model of provider.models) assert.equal(typeof model.features, 'object');
  }
  assert.equal(dict.providers.find((p) => p.id === 'elevenlabs').requiresApiKey, true);
  assert.equal(dict.providers.find((p) => p.id === 'irodori').requiresApiKey, false);
});
