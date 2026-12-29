import { create } from 'zustand';
import { ttsClient } from '../core/ttsClient';

/** The line of a chat reply that is being read aloud, or made ready for it. */
export type ChatVoice = { key: string; line: number; playing: boolean };
export type ChatVoiceLine = { line: number; voice: string; text: string; speaker?: string };

export const useChatVoice = create<{ now: ChatVoice | null }>(() => ({ now: null }));

let turn = 0;

/** A reply together with the variant shown; another variant is another text. */
export function chatVoiceKey(message: { id?: string; swipes?: string[]; activeSwipe?: number }, index: number): string {
  const count = message.swipes?.length || 1;
  const at = typeof message.activeSwipe === 'number' ? Math.max(0, Math.min(message.activeSwipe, count - 1)) : count - 1;
  return `${message.id ?? index}:${at}`;
}

export function voicedLines(lines: ReadonlyArray<{ voice?: string; text: string; speaker?: string }>): ChatVoiceLine[] {
  return lines.flatMap((l, line) => (l.voice && l.text.trim() ? [{ line, voice: l.voice, text: l.text, ...(l.speaker ? { speaker: l.speaker } : {}) }] : []));
}

/** Read lines one after another. Whatever else starts or stops the sound ends it. */
export function playChatLines(
  key: string,
  lines: ReadonlyArray<ChatVoiceLine>,
  { may = () => true, onError }: { may?: () => boolean; onError?: (message: string) => void } = {},
): void {
  const mine = (turn += 1);
  ttsClient.cancelTurn(true);
  useChatVoice.setState({ now: null });
  const play = (i: number): void => {
    if (mine !== turn) return;
    const cur = lines[i];
    if (!cur || !may()) {
      useChatVoice.setState({ now: null });
      return;
    }
    let over = false;
    const next = () => {
      if (over || mine !== turn) return;
      over = true;
      release();
      play(i + 1);
    };
    const show = (playing: boolean) => useChatVoice.setState({ now: { key, line: cur.line, playing } });
    const release = ttsClient.bindTurn({
      speaker: cur.speaker,
      onPlaybackStart: () => { if (!over && mine === turn) show(true); },
      onLineEnd: next,
      onError: (message) => {
        if (over || mine !== turn) return;
        onError?.(message);
        queueMicrotask(next);
      },
      onRelease: () => {
        if (over || mine !== turn) return;
        turn += 1;
        useChatVoice.setState({ now: null });
      },
    });
    show(false);
    void ttsClient.speak(cur.voice, cur.text);
  };
  play(0);
  if (lines.length > 1) ttsClient.prefetchBatch(lines.slice(1).map(({ voice, text }) => ({ voice, text })));
}

export function stopChatVoice(): void {
  if (useChatVoice.getState().now) ttsClient.cancelTurn(true);
}
