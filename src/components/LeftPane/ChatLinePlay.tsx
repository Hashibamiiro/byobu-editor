import React from 'react';
import { ttsClient } from '../../core/ttsClient';
import { useViewerStore } from '../../store/useViewerStore';
import { chatVoiceKey, playChatLines, stopChatVoice, useChatVoice, voicedLines, type ChatVoiceLine } from '../../store/chatVoice';
import { t, translateText as ui, useLanguage } from '../../i18n/runtime';

const MARKS = { idle: '🔊', cached: '▶', playing: '▶', queued: '⏳', error: '⚠' } as const;

/** The play button of one line of a reply, with the same signs as in the script. */
export const ChatLinePlay: React.FC<{ voiceKey: string; line: ChatVoiceLine; following: ReadonlyArray<ChatVoiceLine>; name: string }> = ({ voiceKey, line, following, name }) => {
  const lang = useLanguage();
  const now = useChatVoice((s) => (s.now?.key === voiceKey && s.now.line === line.line ? s.now : null));
  const [status, setStatus] = React.useState(() => ttsClient.getLineStatus(line.voice, line.text));
  React.useEffect(() => {
    const read = () => setStatus(ttsClient.getLineStatus(line.voice, line.text));
    read();
    return ttsClient.setCallbacks({ onStatusChange: read });
  }, [line.voice, line.text]);
  // Read by someone else, or over a moment ago: this button does not stop it, so it does not say so.
  const shown = status === 'playing' ? 'cached' : status;
  const state = now ? (now.playing ? '再生中' : '生成中') : '再生';
  const failure = !now && status === 'error' ? ttsClient.failure(line.voice, line.text) : undefined;
  return (
    <button
      type="button"
      className="byobu-chat-line-play"
      data-chat-voice={now ? (now.playing ? 'playing' : 'loading') : shown}
      data-i18n-ignore
      aria-label={`${name} ${ui(state)}`}
      title={failure ? ui(failure) : now ? t('{0}を停止', [name], lang) : t('{0}を再生（後続の台詞も先読み生成）', [name], lang)}
      onClick={() => {
        if (now) { stopChatVoice(); return; }
        playChatLines(voiceKey, [line], { onError: (message) => useViewerStore.setState({ notice: message }) });
        if (following.length) ttsClient.prefetchBatch(following.map(({ voice, text }) => ({ voice, text })));
      }}
    >
      {now ? (now.playing ? '■' : '⏳') : MARKS[shown]}
    </button>
  );
};

/** For a reply whose shown lines do not match the spoken ones. */
export const ChatReplyPlay: React.FC<{ voiceKey: string; lines: ReadonlyArray<ChatVoiceLine>; disabled: boolean }> = ({ voiceKey, lines, disabled }) => {
  const now = useChatVoice((s) => (s.now?.key === voiceKey ? s.now : null));
  return (
    <button
      type="button"
      aria-label={now ? '応答の再生を停止' : '応答全体を再生'}
      title={now ? '応答の再生を停止' : '表示ルールと行数が異なるため、応答全体を読み上げ用テキストで順次再生します'}
      data-chat-voice={now ? (now.playing ? 'playing' : 'loading') : 'idle'}
      disabled={disabled && !now}
      onClick={() => (now ? stopChatVoice() : playChatLines(voiceKey, lines))}
    >
      {now ? (now.playing ? '■ 停止' : '⏳ 生成中') : '🔊 再生'}
    </button>
  );
};

export { chatVoiceKey, voicedLines };
