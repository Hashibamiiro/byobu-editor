// Only call on the structured clone for distribution, never the editable script.
export type PublicVoiceReview = {
  originalText?: string;
  status: string;
  reviewedText?: string;
  originalSpeaker?: string;
  reviewedSpeaker?: string;
};
export type PublicLine = {
  speaker?: string;
  text: string;
  audioParts?: string[];
  detachedAudioParts?: string[];
  voiceReview?: PublicVoiceReview;
  /** Local-only reading draft; always excluded from audience exports. */
  takeDraft?: unknown;
};
export type PublicVoiceResult = {discardVoice: Set<number>};

function explicitlyKept(line: PublicLine): boolean {
  const review = line.voiceReview;
  if (!review || review.status !== 'keep' || review.reviewedText !== line.text) return false;
  if (typeof review.reviewedSpeaker === 'string' && review.reviewedSpeaker !== line.speaker) return false;
  if (typeof review.originalSpeaker === 'string' && review.originalSpeaker !== line.speaker && review.reviewedSpeaker !== line.speaker) return false;
  return true;
}

export function preparePublicVoice(
  lines: PublicLine[],
  ask: (message: string) => boolean,
): PublicVoiceResult {
  const prompt: number[] = [];
  const display: string[] = [];
  const discardVoice = new Set<number>();
  for (const [i, line] of lines.entries()) {
    const review = line.voiceReview;
    if (!review) continue;
    const kept = explicitlyKept(line);
    // Pending text or speaker changes are both unresolved: every source
    // (embedded audioParts and adopted takes) is discarded unless explicitly kept.
    const needsReview = review.status === 'pending'
      || (review.status === 'keep' && !kept);
    if (needsReview) {
      prompt.push(i);
      display.push(`${i + 1}行目`);
    }
    if (!kept) discardVoice.add(i);
  }
  if (prompt.length && !ask(
    `本文または話者の変更後に音声を確認していない行が${display.length}件あります（${display.slice(0, 12).join('、')}${display.length > 12 ? ' ほか' : ''}）。\n`
    + '以前の音声と現在の本文・話者が異なる可能性があります。このまま鑑賞版の収録確認に進みますか？\n'
    + 'キャンセルすると台本から確認できます。',
  )) throw Error('鑑賞版の書き出しを取り消しました。');
  for (const line of lines) {
    if (line.voiceReview && !explicitlyKept(line)) {
      // Never export unapproved old live audio under changed text or speaker.
      delete line.audioParts;
    }
    delete line.voiceReview;
    delete line.detachedAudioParts;
    delete line.takeDraft;
  }
  return {discardVoice};
}
