import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { transcribeAudio } from '../src/core/asrClient.ts';
import {
  createSandboxedLuaRuntime,
  DEFAULT_ENGINE_TIMEOUT_MS,
} from '../src/core/byobuEngineRuntime.ts';
import { buildPromptPipeline } from '../src/core/promptPipeline.ts';
import { defaultLlmConfig } from '../src/core/llmConfig.ts';
import { splitSpeechChunks, TTS_LONG_SAFE_THRESHOLD } from '../src/core/ttsText.ts';

const ROOT = path.resolve(import.meta.dirname, '..');

function makeMinimalWavBlob() {
  const buf = new Uint8Array(44);
  buf.set([0x52, 0x49, 0x46, 0x46], 0);
  buf.set([0x24, 0x00, 0x00, 0x00], 4);
  buf.set([0x57, 0x41, 0x56, 0x45], 8);
  buf.set([0x66, 0x6d, 0x74, 0x20], 12);
  buf.set([0x10, 0x00, 0x00, 0x00], 16);
  buf.set([0x01, 0x00, 0x01, 0x00], 20);
  buf.set([0x64, 0x61, 0x74, 0x61], 36);
  return new Blob([buf], { type: 'audio/wav' });
}

test('Phase 6.1.5-r1: transcribeAudio rejects pre-aborted signal before calling fetch', async () => {
  const origFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    return new Response(JSON.stringify({ text: 'should not happen' }), { status: 200 });
  };

  try {
    const ac = new AbortController();
    ac.abort();
    await assert.rejects(
      () =>
        transcribeAudio(
          {
            id: 'local-whisper',
            name: 'Local',
            provider: 'local_whisper',
            baseUrl: 'http://127.0.0.1:8000/v1/audio/transcriptions',
            model: 'large-v3-turbo',
            language: 'ja',
          },
          '',
          { audioBlob: makeMinimalWavBlob(), filename: 'qa.wav' },
          ac.signal,
        ),
      (err) => err && err.name === 'AbortError',
    );
    assert.equal(fetchCalls, 0);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Phase 6.1.5-r1: callHook resets fufVars from ctx.state.vars so deleted/other-session vars never leak', async () => {
  const lua = `
    function ui(ctx)
      local act = getChatVar("byobu", "fuf_act") or ""
      if act == "" then
        return { axes = {}, status = {} }
      end
      return {
        axes = {},
        status = { { id = "act", label = "Act", value = act, kind = "text" } }
      }
    end
  `;
  const rt = await createSandboxedLuaRuntime(lua);
  try {
    assert.ok(DEFAULT_ENGINE_TIMEOUT_MS >= 600);

    const res1 = await rt.callHook('ui', {
      surface: 'stage',
      state: { vars: { fuf_act: 'missionary' }, axes: {}, flags: {}, status: {} },
    });
    assert.equal(res1.ok, true);
    assert.equal(res1.ui?.status?.[0]?.value, 'missionary');

    // Second call with empty vars (e.g. switched session or cleared var) must NOT retain 'missionary'
    const res2 = await rt.callHook('ui', {
      surface: 'stage',
      state: { vars: {}, axes: {}, flags: {}, status: {} },
    });
    assert.equal(res2.ok, true);
    assert.equal(res2.ui?.status?.length ?? 0, 0);
  } finally {
    rt.close();
  }
});

test('Phase 6.1.5-r1: buildPromptPipeline reports fixedTokensExceededBy when cardPrompt exceeds context budget', () => {
  const preset = {
    ...defaultLlmConfig().presets[0],
    maxContextTokens: 1024,
    maxTokens: 256,
    systemPrompt: 'base',
    phiPrompt: 'phi',
    includeCardPrompt: true,
  };
  const res = buildPromptPipeline({
    preset,
    workName: 'BigCard',
    script: { cast: {}, lines: [] },
    stageTagGuide: false,
    history: [{ role: 'user', content: 'hi' }],
    userInput: 'next',
    cardPrompt: {
      description: 'あ'.repeat(4000),
      phi: 'い'.repeat(4000),
    },
  });
  assert.ok(res.fixedTokensExceededBy > 0);
});

test('Phase 6.1.5-r1: ASR origin binding, recording generation guard, and WorldAxisBar visibleWhen', () => {
  const asrSrc = fs.readFileSync(path.join(ROOT, 'src/components/AsrTranscribeModal.tsx'), 'utf8');
  assert.match(asrSrc, /getSecret\(asrSecretId\(activePreset\.id\), origin\)/);
  assert.match(asrSrc, /setSessionSecret\(sid, trimmed, origin\)/);
  assert.match(asrSrc, /recordGenRef/);
  assert.match(asrSrc, /hasEncryptedVault\(\) && !isVaultUnlocked\(\)/);

  const axisSrc = fs.readFileSync(path.join(ROOT, 'src/components/RightPane/WorldAxisBar.tsx'), 'utf8');
  assert.match(axisSrc, /ov\.visibleWhen/);
  assert.match(axisSrc, /ov\.target/);
  assert.match(axisSrc, /isEngineOnly/);

  const llmModalSrc = fs.readFileSync(path.join(ROOT, 'src/components/LlmSettingsModal.tsx'), 'utf8');
  assert.doesNotMatch(llmModalSrc, /llm-settings-checkbox/);
});

test('Phase 6.1.5-r2: callHook returns handled=false when Lua hook returns nil (enables B_* compat fallback)', async () => {
  const lua = `
    function on_button(ctx, id)
      if id == "fuf_go" then
        return { text = "GO" }
      end
      return nil
    end
  `;
  const rt = await createSandboxedLuaRuntime(lua);
  try {
    const ctx = { surface: 'stage', state: { vars: {}, axes: {}, flags: {}, status: {} } };
    const handledRes = await rt.callHook('on_button', ctx, 'fuf_go');
    assert.equal(handledRes.ok, true);
    assert.equal(handledRes.handled, true);
    assert.equal(handledRes.text, 'GO');

    const fallbackRes = await rt.callHook('on_button', ctx, 'B_ACT_SHOT');
    assert.equal(fallbackRes.ok, true);
    assert.equal(fallbackRes.handled, false);
  } finally {
    rt.close();
  }
});

test('Phase 6.1.5-r2: splitSpeechChunks keeps <=220 chars single-chunk and auto-splits long paragraphs safely', () => {
  const shortText = '短い台詞です。これは1チャンクのままになります。';
  assert.ok(shortText.length <= TTS_LONG_SAFE_THRESHOLD);
  const shortChunks = splitSpeechChunks(shortText, 'comma', 'none');
  assert.equal(shortChunks.length, 1);

  const sentence = 'デスマが会議室に入ってから十一分が経っていた。最初の七分間は更新書類の整理に費やした。';
  const longText = sentence.repeat(8); // ~350+ chars (>60s in Irodori-TTS)
  assert.ok(longText.length > TTS_LONG_SAFE_THRESHOLD);
  const longChunks = splitSpeechChunks(longText, 'comma', 'none');
  assert.ok(longChunks.length >= 2, `expected >=2 chunks, got ${longChunks.length}`);
  for (const ch of longChunks) {
    assert.ok(ch.length <= 220, `chunk too long: ${ch.length}`);
  }
});

test('Phase 6.1.5-r2: buildPromptPipeline detects budget overflow on regeneration path (long history message)', () => {
  const preset = {
    ...defaultLlmConfig().presets[0],
    maxContextTokens: 1024,
    maxTokens: 256,
    systemPrompt: 'base',
    phiPrompt: 'phi',
    includeCardPrompt: true,
  };
  const res = buildPromptPipeline({
    preset,
    workName: 'Regen',
    script: { cast: {}, lines: [] },
    stageTagGuide: false,
    history: [{ role: 'user', content: 'あ'.repeat(1440) }],
  });
  assert.ok(res.fixedTokensExceededBy > 0);
});

test('Phase 6.1.5-r3: splitSpeechChunks preserves UTF-16 surrogate pairs and splits overlong scope tags safely', () => {
  // Surrogate pair right across the 210-unit forced split boundary
  const surrogateText = `${'あ'.repeat(209)}🌸𠮷${'い'.repeat(30)}`;
  const surrogateChunks = splitSpeechChunks(surrogateText, 'comma', 'none');
  assert.ok(surrogateChunks.length >= 2);
  for (const ch of surrogateChunks) {
    assert.equal(ch.isWellFormed(), true, 'Chunk must not split a UTF-16 surrogate pair');
  }

  // Overlong <whisper>...</whisper> (>220 chars) must split into <=210-char chunks without cutting tag delimiters
  const overlongWhisper = `<whisper>${'静かに囁く台詞が続きます。'.repeat(22)}</whisper>`;
  const tagChunks = splitSpeechChunks(overlongWhisper, 'comma', 'none');
  assert.ok(tagChunks.length >= 2);
  for (const ch of tagChunks) {
    assert.ok(ch.length <= 220, `overlong tag chunk too long: ${ch.length}`);
  }
});

test('Phase 6.1.5-r3: WorldAxisBar buildFormatCtx uses evalState.axes and AsrTranscribeModal sits above ScriptEditor', () => {
  const axisSrc = fs.readFileSync(path.join(ROOT, 'src/components/RightPane/WorldAxisBar.tsx'), 'utf8');
  assert.match(axisSrc, /buildFormatCtx\(evalState\.axes\)/);
  assert.match(axisSrc, /buildFormatCtx\(\{ \.\.\.evalState\.axes, \[axis\.id\]: opt\.id \}\)/);

  const asrSrc = fs.readFileSync(path.join(ROOT, 'src/components/AsrTranscribeModal.tsx'), 'utf8');
  assert.match(asrSrc, /zIndex:\s*5200/);
});
