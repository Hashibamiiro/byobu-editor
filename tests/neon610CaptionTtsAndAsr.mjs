import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  parseVoiceSpec,
  formatCaptionVoice,
  formatVoiceDisplayLabel,
  buildTtsSpeechPayload,
} from '../src/core/ttsCaption.ts';
import {
  defaultAsrConfig,
  sanitizeAsrConfig,
  asrSecretId,
} from '../src/core/asrConfig.ts';
import {
  validateAsrAudioBlob,
  splitTranscriptIntoLines,
  transcribeAudio,
} from '../src/core/asrClient.ts';

const ROOT = path.resolve(import.meta.dirname, '..');

function makeMinimalWavBlob() {
  // 44-byte valid RIFF/WAVE PCM header
  const buf = new Uint8Array(44);
  buf.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  buf.set([0x24, 0x00, 0x00, 0x00], 4);
  buf.set([0x57, 0x41, 0x56, 0x45], 8); // WAVE
  buf.set([0x66, 0x6d, 0x74, 0x20], 12); // fmt
  buf.set([0x10, 0x00, 0x00, 0x00], 16);
  buf.set([0x01, 0x00, 0x01, 0x00], 20);
  buf.set([0x64, 0x61, 0x74, 0x61], 36); // data
  return new Blob([buf], { type: 'audio/wav' });
}

test('Phase 6.1: parseVoiceSpec & buildTtsSpeechPayload keep normal voice IDs unchanged and support caption mode', () => {
  const normal = parseVoiceSpec('yantar');
  assert.equal(normal.mode, 'id');
  assert.equal(normal.voice, 'yantar');
  assert.equal(normal.normalized, 'yantar');

  const normalPayload = buildTtsSpeechPayload('tts-1', 'yantar', 'こんにちは', 42);
  assert.deepEqual(normalPayload, {
    model: 'tts-1',
    input: 'こんにちは',
    voice: 'yantar',
    response_format: 'wav',
    seed: 42,
  });

  const cap = parseVoiceSpec('CAPTION： 落ち着いた女性の声、ゆっくり丁寧に ');
  assert.equal(cap.mode, 'caption');
  assert.equal(cap.voice, 'none');
  assert.equal(cap.caption, '落ち着いた女性の声、ゆっくり丁寧に');
  assert.equal(cap.normalized, 'caption:落ち着いた女性の声、ゆっくり丁寧に');
  assert.equal(formatCaptionVoice('優しい声'), 'caption:優しい声');
  assert.match(formatVoiceDisplayLabel(cap.normalized), /^声指定:/);

  const capPayload = buildTtsSpeechPayload('irodori-tts', cap.normalized, 'おはよう', null);
  assert.deepEqual(capPayload, {
    model: 'irodori-tts',
    input: 'おはよう',
    voice: 'none',
    voice_caption: '落ち着いた女性の声、ゆっくり丁寧に',
    response_format: 'wav',
  });
  assert.equal('voice_design' in capPayload, false);
  assert.equal('instructions' in capPayload, false);
  assert.equal('seed' in capPayload, false);

  // Empty caption normalizes cleanly to empty string
  assert.equal(parseVoiceSpec('caption:   ').normalized, '');
});

test('Phase 6.1: asrConfig sanitizes safely and never stores API keys', () => {
  const def = defaultAsrConfig();
  assert.equal(def.presets.length, 2);
  assert.equal(asrSecretId('openai-whisper'), 'asr:openai-whisper');

  const sanitized = sanitizeAsrConfig({
    activePresetId: 'missing',
    presets: [
      {
        id: 'custom',
        name: 'My Whisper',
        provider: 'openai_whisper',
        baseUrl: 'https://api.openai.com/v1/audio/transcriptions',
        model: 'whisper-1',
        language: 'ja',
        apiKey: 'sk-should-be-dropped',
      },
    ],
  });
  assert.equal(sanitized.activePresetId, 'custom');
  assert.equal('apiKey' in sanitized.presets[0], false);
});

test('Phase 6.1: validateAsrAudioBlob accepts WAV & WebM audio and rejects invalid bytes', async () => {
  const wav = await validateAsrAudioBlob(makeMinimalWavBlob());
  assert.equal(wav.mime, 'audio/wav');
  assert.equal(wav.ext, 'wav');

  const webm = new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08])], {
    type: 'audio/webm',
  });
  const webmRes = await validateAsrAudioBlob(webm);
  assert.equal(webmRes.mime, 'audio/webm');
  assert.equal(webmRes.ext, 'webm');

  const bad = new Blob([new TextEncoder().encode('<html>not audio</html>')], { type: 'text/html' });
  await assert.rejects(() => validateAsrAudioBlob(bad), /対応していない音声形式/);
});

test('Phase 6.1: splitTranscriptIntoLines splits Japanese sentences cleanly', () => {
  const lines = splitTranscriptIntoLines('こんにちは。今日はいい天気ですね！\n明日も晴れるかな？');
  assert.deepEqual(lines, ['こんにちは。', '今日はいい天気ですね！', '明日も晴れるかな？']);
});

test('Phase 6.1: transcribeAudio sends multipart FormData with credentials: omit and enforces HTTPS for API keys', async () => {
  const origFetch = globalThis.fetch;
  let capturedUrl = '';
  let capturedInit = null;

  globalThis.fetch = async (url, init) => {
    capturedUrl = String(url);
    capturedInit = init;
    return new Response(
      JSON.stringify({
        text: 'テスト音声の文字起こしです。',
        language: 'ja',
        duration: 2.4,
        segments: [{ start: 0, end: 2.4, text: 'テスト音声の文字起こしです。' }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  try {
    const preset = {
      id: 'local-whisper',
      name: 'Local',
      provider: 'local_whisper',
      baseUrl: 'http://127.0.0.1:8000/v1/audio/transcriptions',
      model: 'large-v3-turbo',
      language: 'ja',
    };
    const res = await transcribeAudio(preset, '', {
      audioBlob: makeMinimalWavBlob(),
      filename: 'voice.wav',
      prompt: 'ヤンタリ',
    });
    assert.equal(capturedUrl, 'http://127.0.0.1:8000/v1/audio/transcriptions');
    assert.equal(capturedInit.credentials, 'omit');
    assert.equal(capturedInit.method, 'POST');
    assert.ok(capturedInit.body instanceof FormData);
    assert.equal(res.text, 'テスト音声の文字起こしです。');
    assert.equal(res.segments.length, 1);

    // Non-local HTTP with API key must be rejected
    await assert.rejects(
      () =>
        transcribeAudio(
          {
            ...preset,
            provider: 'openai_whisper',
            baseUrl: 'http://example.com/v1/audio/transcriptions',
          },
          'sk-test-secret',
          { audioBlob: makeMinimalWavBlob() },
        ),
      /HTTPS/,
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Phase 6.1: UI, secretVault pruning, and deleteAll wiring', () => {
  const ttsClientSrc = fs.readFileSync(path.join(ROOT, 'src/core/ttsClient.ts'), 'utf8');
  assert.match(ttsClientSrc, /buildTtsSpeechPayload/);

  const castSrc = fs.readFileSync(path.join(ROOT, 'src/components/RightPane/CastManager.tsx'), 'utf8');
  assert.match(castSrc, /data-cast-voice-mode="caption"/);
  assert.match(castSrc, /data-cast-input-voice-caption/);

  const llmModalSrc = fs.readFileSync(path.join(ROOT, 'src/components/LlmSettingsModal.tsx'), 'utf8');
  assert.match(llmModalSrc, /asrSecretId/);
  assert.match(llmModalSrc, /asrSetting\.current\(\)\.presets/);

  const storeSrc = fs.readFileSync(path.join(ROOT, 'src/store/useViewerStore.ts'), 'utf8');
  assert.match(storeSrc, /clearAsrConfig/);

  const chatSrc = fs.readFileSync(path.join(ROOT, 'src/components/LeftPane/ChatComposer.tsx'), 'utf8');
  assert.match(chatSrc, /AsrTranscribeModal/);
  assert.match(chatSrc, /data-chat-asr-open/);

  const scriptSrc = fs.readFileSync(path.join(ROOT, 'src/components/LeftPane/ScriptEditor.tsx'), 'utf8');
  assert.match(scriptSrc, /AsrTranscribeModal/);
  assert.match(scriptSrc, /data-script-asr-open/);
});
