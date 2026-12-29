import test from 'node:test';
import assert from 'node:assert/strict';

import {
  splitSpeechChunks,
  normalizeTTS,
  TTS_LONG_SAFE_THRESHOLD,
} from '../src/core/ttsText.ts';
import { concatWavBuffers } from '../src/core/ttsWav.ts';
import { makeChunkCacheKey, planStandardAudio } from '../src/core/ttsKeys.ts';

const PARAGRAPH =
  'デスマが会議室に入ってから十一分が経っていた。最初の七分間は更新書類の整理に費やした。'.repeat(8);
const LONG_PARAGRAPH = PARAGRAPH;

function assertBalancedScopes(chunk) {
  const stack = [];
  const re = /<(\/?)(whisper|emphasis|soft|fast|slow|stress|forceful)>/g;
  let m;
  while ((m = re.exec(chunk)) !== null) {
    if (m[1]) {
      assert.equal(stack.pop(), m[2], `unexpected close tag in ${chunk.slice(0, 40)}`);
    } else {
      stack.push(m[2]);
    }
  }
  assert.deepEqual(stack, [], `unclosed scope in ${chunk.slice(0, 40)}`);
}

function stripScopes(text) {
  return text.replace(/<\/?(?:whisper|emphasis|soft|fast|slow|stress|forceful)>/g, '');
}

function makePcm16Wav(samples, { sampleRate = 24000, channels = 1, bitsPerSample = 16 } = {}) {
  const blockAlign = channels * (bitsPerSample / 8);
  const byteRate = sampleRate * blockAlign;
  const dataLength = samples.length * 2;
  const bytes = new Uint8Array(44 + dataLength);
  const view = new DataView(bytes.buffer);
  const ascii = (offset, text) => {
    for (let i = 0; i < text.length; i++) bytes[offset + i] = text.charCodeAt(i);
  };
  ascii(0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  ascii(36, 'data');
  view.setUint32(40, dataLength, true);
  for (let i = 0; i < samples.length; i++) view.setInt16(44 + i * 2, samples[i], true);
  return bytes.buffer;
}

test('review620 r3: long scoped paragraphs close and reopen scope tags on every chunk', () => {
  assert.ok(LONG_PARAGRAPH.length > TTS_LONG_SAFE_THRESHOLD);
  const plain = splitSpeechChunks(LONG_PARAGRAPH, 'comma', 'none');
  const soft = splitSpeechChunks(`<soft>${LONG_PARAGRAPH}</soft>`, 'comma', 'none');
  assert.ok(soft.length >= 2);
  assert.equal(soft.length, plain.length);
  for (const chunk of soft) {
    assert.ok(chunk.startsWith('<soft>'), 'chunk must reopen the active scope');
    assert.ok(chunk.endsWith('</soft>'), 'chunk must close the active scope');
    assert.ok(chunk.length <= 220, `scoped chunk too long: ${chunk.length}`);
    assertBalancedScopes(chunk);
  }
  assert.equal(soft.map(stripScopes).join(''), plain.join(''));

  const soft120 = splitSpeechChunks(`<soft>${LONG_PARAGRAPH}</soft>`, 'comma', '120');
  assert.ok(soft120.length >= 3);
  for (const chunk of soft120) {
    assert.ok(chunk.startsWith('<soft>') && chunk.endsWith('</soft>'));
    assert.ok(chunk.length <= 120, `120-mode scoped chunk too long: ${chunk.length}`);
    assertBalancedScopes(chunk);
  }
});

test('review620 r3: nested long scopes keep outer-to-inner open order and inner-to-outer close order', () => {
  const nested = splitSpeechChunks(`<whisper><slow>${LONG_PARAGRAPH}</slow></whisper>`, 'comma', 'none');
  assert.ok(nested.length >= 2);
  for (const chunk of nested) {
    assert.ok(chunk.startsWith('<whisper><slow>'), 'must reopen outer then inner');
    assert.ok(chunk.endsWith('</slow></whisper>'), 'must close inner then outer');
    assert.ok(chunk.length <= 220);
    assertBalancedScopes(chunk);
  }
  assert.equal(
    nested.map(stripScopes).join('').replace(/[、。]/g, ''),
    normalizeTTS(LONG_PARAGRAPH, 'comma').replace(/[、。]/g, ''),
  );
});

test('review620 r3: dictionary expansion past the safe length is split after normalization', () => {
  const raw = '榛色、'.repeat(61);
  assert.equal(raw.length, 183);
  assert.ok(raw.length <= TTS_LONG_SAFE_THRESHOLD);
  const normalized = normalizeTTS(raw, 'comma');
  assert.equal(normalized.length, 365);
  const chunks = splitSpeechChunks(raw, 'comma', 'none');
  assert.ok(chunks.length >= 2);
  for (const chunk of chunks) {
    assert.ok(chunk.length <= 220, `expanded chunk too long: ${chunk.length}`);
    assert.equal(chunk.isWellFormed(), true);
  }
  assert.equal(chunks.join(''), normalized);

  const scoped = splitSpeechChunks(`<soft>${raw}</soft>`, 'comma', 'none');
  assert.ok(scoped.length >= 2);
  for (const chunk of scoped) {
    assert.ok(chunk.startsWith('<soft>') && chunk.endsWith('</soft>'));
    assertBalancedScopes(chunk);
    assert.ok(chunk.length <= 220, `expanded scoped chunk too long: ${chunk.length}`);
  }
});

test('review620 r3: legacy whole-line key is exact and separate from split chunk keys', () => {
  const endpointUrl = 'http://127.0.0.1:8092/v1/audio/speech';
  const model = 'Irodori-TTS-v5-Small';
  const voice = 'yantar';
  const seed = 43;
  const text = LONG_PARAGRAPH;
  assert.ok(text.length > TTS_LONG_SAFE_THRESHOLD);
  const plan = planStandardAudio(endpointUrl, model, voice, seed, 'comma', 'none', text);
  assert.ok(plan.chunks.length >= 2);
  assert.equal(plan.keys.length, plan.chunks.length);
  const expectedLegacy = makeChunkCacheKey(endpointUrl, model, voice, seed, 'comma', normalizeTTS(text, 'comma'));
  assert.equal(plan.legacyKey, expectedLegacy);
  assert.equal(plan.keys.includes(expectedLegacy), false);

  const shortText = '短い台詞です。';
  const shortPlan = planStandardAudio(endpointUrl, model, voice, seed, 'comma', 'none', shortText);
  assert.equal(shortPlan.chunks.length, 1);
  assert.equal(shortPlan.keys.length, 1);
  assert.equal(shortPlan.legacyKey, null);
  assert.equal(shortPlan.keys[0], makeChunkCacheKey(endpointUrl, model, voice, seed, 'comma', normalizeTTS(shortText, 'comma')));
});

test('review620 r3: concatWavBuffers joins compatible WAV chunks into one valid WAV', () => {
  const a = makePcm16Wav([1, 2, 3]);
  const b = makePcm16Wav([4, 5]);
  const joined = concatWavBuffers([a, b]);
  const bytes = new Uint8Array(joined);
  const view = new DataView(joined);
  const ascii = (offset, length) => String.fromCharCode(...bytes.slice(offset, offset + length));
  assert.equal(ascii(0, 4), 'RIFF');
  assert.equal(ascii(8, 4), 'WAVE');
  assert.equal(view.getUint32(4, true), joined.byteLength - 8);
  assert.equal(ascii(12, 4), 'fmt ');
  assert.equal(view.getUint16(20, true), 1);
  assert.equal(view.getUint32(24, true), 24000);
  assert.equal(ascii(36, 4), 'data');
  assert.equal(view.getUint32(40, true), 10);
  const samples = Array.from({ length: 5 }, (_, i) => view.getInt16(44 + i * 2, true));
  assert.deepEqual(samples, [1, 2, 3, 4, 5]);
  assert.equal(joined.byteLength, 44 + 10);

  assert.equal(concatWavBuffers([a]), a);
  assert.throws(() => concatWavBuffers([a, makePcm16Wav([4, 5], { sampleRate: 48000 })]), /形式が一致しない/);
  const bad = new Uint8Array([1, 2, 3, 4]).buffer;
  assert.throws(() => concatWavBuffers([bad, bad]), /WAV形式ではない/);
});
