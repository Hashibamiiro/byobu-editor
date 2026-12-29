import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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

const { parseChatReply } = await import('../src/core/chatStageParser.ts');
const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('ChatComposer CSS implements subtle frosted-glass bottom bar and upward-growing textarea', () => {
  const css = read('src/components/LeftPane/chatComposer.css');

  // Subtle frosted glass (blur(4px) + translucent surface)
  assert.match(css, /\.byobu-chat-composer\s*\{[\s\S]*backdrop-filter:\s*blur\(4px\)/);
  assert.match(css, /-webkit-backdrop-filter:\s*blur\(4px\)/);
  assert.match(css, /background:\s*color-mix\(in srgb,\s*var\(--fuf-surface\)\s*74%,\s*transparent\)/);
  assert.match(css, /border-radius:\s*12px/);
  assert.match(css, /position:\s*absolute/);
  assert.match(css, /bottom:\s*8px/);
  assert.match(css, /z-index:\s*20/);

  // Auto-expanding textarea capped at 40vh
  assert.match(css, /\.byobu-chat-input\s*\{[\s\S]*max-height:\s*40vh/);

  // 44px touch target for Send / Stop button
  assert.match(css, /\.byobu-chat-send-btn\s*\{[\s\S]*min-width:\s*44px[\s\S]*min-height:\s*44px/);

  // Upward popover menu
  assert.match(css, /\.byobu-chat-popover\s*\{[\s\S]*bottom:\s*calc\(100%\s*\+\s*8px\)/);

  // Typography prose-area custom properties
  assert.match(css, /\.byobu-prose-area\s*\{[\s\S]*--byobu-font-family[\s\S]*--byobu-font-size[\s\S]*--byobu-line-height/);
});

test('ChatComposer implements auto-grow textarea, IME composition guard, toolbar controls, and popover menu', () => {
  const tsx = read('src/components/LeftPane/ChatComposer.tsx');

  // Auto-expanding textarea
  assert.match(tsx, /rows=\{1\}/);
  assert.match(tsx, /el\.style\.height\s*=\s*'auto'/);
  assert.match(tsx, /el\.scrollHeight/);

  // Enter to send, Shift+Enter newline, IME composition guard
  assert.match(tsx, /e\.key\s*!==\s*'Enter'\s*\|\|\s*e\.shiftKey/);
  assert.match(tsx, /e\.nativeEvent\.isComposing/);
  assert.match(tsx, /onCompositionStart/);
  assert.match(tsx, /onCompositionEnd/);

  // Active preset pill + LlmSettingsFeature.preload + openLlmSettings
  assert.match(tsx, /LlmSettingsFeature\.preload\(\)/);
  assert.match(tsx, /openLlmSettings\(\)/);
  assert.match(tsx, /byobu-chat-preset-pill/);

  // Elapsed seconds indicator while generating
  assert.match(tsx, /chatGenerating/);
  assert.match(tsx, /chatElapsedMs/);
  assert.match(tsx, /\.toFixed\(1\)}s/);

  // Compact Auto-TTS toggle (autoSpeak)
  assert.match(tsx, /🔊 自動/);
  assert.match(tsx, /autoSpeak:\s*!llmConfig\.autoSpeak/);

  // Send (➤) and Stop (■) buttons
  assert.match(tsx, /➤/);
  assert.match(tsx, /■/);
  assert.match(tsx, /abortChatGeneration/);

  // Upward menu popover items
  assert.match(tsx, /＋ 新しいチャット/);
  assert.match(tsx, /createChatSession/);
  assert.match(tsx, /deleteChatSession/);
  assert.match(tsx, /LLM設定・APIキー/);
  assert.match(tsx, /フォント・表示設定/);
});

test('ChatStream applies .byobu-prose-area, wires chatMode, B-plan prefetchBatch, swipe/regenerate/import, and streaming bubble', () => {
  const tsx = read('src/components/LeftPane/ChatStream.tsx');

  // Prose typography class applied to Script (CastStory) and Chat containers
  assert.match(tsx, /className="byobu-chat-scroll byobu-prose-area"/);
  assert.match(tsx, /className="byobu-chat-scroll byobu-prose-area byobu-chat-mode-scroll"/);

  // Interactive chatMode branch + ChatComposer mount
  assert.match(tsx, /if\s*\(chatMode\)\s*\{\s*return\s*<InteractiveChatView\s*\/>;\s*\}/);
  assert.match(tsx, /<ChatComposer\s*\/>/);

  // parseChatReply + B-plan ttsClient.speak & ttsClient.prefetchBatch
  assert.match(tsx, /parseChatReply\((?:msg\.data|displayData),\s*script\)/);
  assert.match(read('src/components/LeftPane/ChatLinePlay.tsx'), /ttsClient\.prefetchBatch\(following/);
  assert.match(read('src/store/chatVoice.ts'), /ttsClient\.speak\(cur\.voice, cur\.text\)/);

  // Assistant footer controls: swipe, regenerate, import to script
  assert.match(tsx, /swipeChatMessage\(idx,\s*-1\)/);
  assert.match(tsx, /swipeChatMessage\(idx,\s*1\)/);
  assert.match(tsx, /regenerateChatMessage\(idx\)/);
  assert.match(tsx, /importChatReplyToScript\(msg\.data, \{ messageId: msg\.id \}\)/);
  assert.match(tsx, /本編へ取り込む/);

  // Live streaming bubble
  assert.match(tsx, /byobu-chat-bubble-streaming/);
  assert.match(tsx, /chatStreamingText/);
});

test('ViewerBar adds チャット icon button with dirty-guard toggle and active highlight', () => {
  const tsx = read('src/components/LeftPane/ViewerBar.tsx');

  assert.match(tsx, /icon="chat"/);
  assert.match(tsx, /label="チャット"/);
  assert.match(tsx, /title="LLMチャット切替"/);
  assert.match(tsx, /aria-expanded=\{chatMode\}/);
  assert.match(tsx, /toggle\('チャット',\s*\(\)\s*=>\s*setChatMode\(!chatMode\)\)/);
});

test('VisualPane syncs chatStageSnapshot emotions to stage, cut-in, and portrait views when chatMode is active', () => {
  const tsx = read('src/components/RightPane/VisualPane.tsx');

  assert.match(tsx, /chatMode,\s*\r?\n\s*chatStageSnapshot,/);
  assert.match(tsx, /chatEmotionAssetFor/);
  assert.match(tsx, /chatStageSnapshot\.emotions\?\.\[cid\]/);
  assert.match(tsx, /const chatImage = !previewActive \? chatEmotionAssetFor\(cid\) : undefined;/);
  assert.match(tsx, /portraitName = previewActive \? sName : chatImage \?\? castImage \?\? reactions\.get\(slot\) \?\? sName;/);
  assert.match(tsx, /const theatreWork = React\.useMemo\(/);
  assert.match(tsx, /<TheatreViewer[^>]*work=\{theatreWork!\}/);
});

test('parseChatReply produces voiced lines for prefetchBatch and validated stageSnapshot.emotions for VisualPane', () => {
  const script = {
    cast: {
      narrator: { name: '地の文', slot: 0, voice: 'narrator_v' },
      robbia: {
        name: 'ロッビア',
        slot: 1,
        voice: 'robbia_v',
        expressions: { normal: 'rob_normal.png', happy: 'rob_happy.png' },
      },
      alice: {
        name: 'アリス',
        slot: 2,
        voice: 'alice_v',
        expressions: { normal: 'ali_normal.png', blush: 'ali_blush.png' },
      },
    },
  };

  const reply = [
    '夕暮れの風が頬を撫でた。',
    '[ロッビア:happy] 「見て、綺麗な夕焼けだよ！」',
    '[アリス:blush] 「うん……すごく綺麗だね。」',
  ].join('\n');

  const parsed = parseChatReply(reply, script);
  assert.equal(parsed.lines.length, 3);
  assert.equal(parsed.lines[0].speaker, 'narrator');
  assert.equal(parsed.lines[0].voice, 'narrator_v');
  assert.equal(parsed.lines[1].speaker, 'robbia');
  assert.equal(parsed.lines[1].emotion, 'happy');
  assert.equal(parsed.lines[1].voice, 'robbia_v');
  assert.equal(parsed.lines[2].speaker, 'alice');
  assert.equal(parsed.lines[2].emotion, 'blush');
  assert.equal(parsed.lines[2].voice, 'alice_v');

  // Stage snapshot emotions drive VisualPane live sync
  assert.deepEqual(parsed.stageSnapshot.emotions, {
    robbia: 'happy',
    alice: 'blush',
  });
  assert.equal(parsed.stageSnapshot.activeSpeaker, 'alice');

  // Remaining voiced lines after clicking line 0 -> lines 1 & 2 for prefetchBatch
  const remaining = parsed.lines
    .slice(1)
    .filter((l) => !!l.voice && !!l.text)
    .map((l) => ({ voice: l.voice, text: l.text }));
  assert.deepEqual(remaining, [
    { voice: 'robbia_v', text: '「見て、綺麗な夕焼けだよ！」' },
    { voice: 'alice_v', text: '「うん……すごく綺麗だね。」' },
  ]);
});
