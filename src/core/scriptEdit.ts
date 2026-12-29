import { uuid } from './stable.ts';
import { lineAppearanceIssue } from './appearance.ts';
import { castAnimSpecIssue, replaceAnimSpecIssue } from './castAnim.ts';
import { lineBackdropIssue } from './backdrop.ts';

const REVIEW_STATUSES = ['pending', 'keep', 'detach'] as const;
type ReviewStatus = typeof REVIEW_STATUSES[number];

const isObject = (value: unknown): value is Record<string, any> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

function validReview(value: any): boolean {
  return isObject(value)
    && typeof value.originalText === 'string'
    && (REVIEW_STATUSES as readonly string[]).includes(value.status)
    && (value.reviewedText === undefined || typeof value.reviewedText === 'string')
    && (value.originalSpeaker === undefined
      || (typeof value.originalSpeaker === 'string' && !!value.originalSpeaker.trim()))
    && (value.reviewedSpeaker === undefined
      || (typeof value.reviewedSpeaker === 'string' && !!value.reviewedSpeaker.trim()))
    && (value.detachedTakeId === undefined
      || (typeof value.detachedTakeId === 'string' && !!value.detachedTakeId.trim()));
}

/**
 * Keep optional speaker-origin and former-take metadata across review decisions.
 * The former take id is production-only review metadata; it is stripped from
 * public exports together with the rest of voiceReview.
 */
function reviewMeta(previous: any, includeDetached: boolean): Record<string, string> {
  if (!isObject(previous)) return {};
  const meta: Record<string, string> = {};
  if (typeof previous.originalSpeaker === 'string') meta.originalSpeaker = previous.originalSpeaker;
  if (typeof previous.reviewedSpeaker === 'string') meta.reviewedSpeaker = previous.reviewedSpeaker;
  if (includeDetached && typeof previous.detachedTakeId === 'string' && previous.detachedTakeId.trim()) {
    meta.detachedTakeId = previous.detachedTakeId;
  }
  return meta;
}

/** Non-mutating structural check shared by native import and project validation. */
export function scriptEditIssue(script: any): string | null {
  if (!script || !Array.isArray(script.lines)) return null;
  const ids = new Set<string>();
  for (const [i, line] of script.lines.entries()) {
    if (!isObject(line)) continue;
    if (line.lineId !== undefined) {
      if (typeof line.lineId !== 'string' || !line.lineId.trim()) return `${i + 1}行目の行IDが不正です。`;
      if (ids.has(line.lineId)) return `${i + 1}行目の行IDが重複しています。`;
      ids.add(line.lineId);
    }
    if (line.infoOnly !== undefined && typeof line.infoOnly !== 'boolean') {
      return `${i + 1}行目の情報のみ指定が不正です。`;
    }
    if (line.reading !== undefined && (typeof line.reading !== 'string' || !line.reading.trim())) {
      return `${i + 1}行目の読み上げ指定が不正です。`;
    }
    if (line.voiceReview !== undefined && !validReview(line.voiceReview)) {
      return `${i + 1}行目の音声確認情報が不正です。`;
    }
    if (line.detachedAudioParts !== undefined && (
      !Array.isArray(line.detachedAudioParts)
      || line.detachedAudioParts.some((name: unknown) => typeof name !== 'string' || !name.trim())
    )) {
      return `${i + 1}行目の切り離し音声情報が不正です。`;
    }
    const lookIssue = lineAppearanceIssue(script, line, i);
    if (lookIssue) return lookIssue;
    const enterAnimIssue = castAnimSpecIssue(line.enterAnim, '登場', `${i + 1}行目の`);
    if (enterAnimIssue) return enterAnimIssue;
    const exitAnimIssue = castAnimSpecIssue(line.exitAnim, '退場', `${i + 1}行目の`);
    if (exitAnimIssue) return exitAnimIssue;
    const replaceAnimIssue = replaceAnimSpecIssue(line.replaceAnim, `${i + 1}行目の`);
    if (replaceAnimIssue) return replaceAnimIssue;
    const backdropIssue = lineBackdropIssue(line.backdrop, `${i + 1}行目の`);
    if (backdropIssue) return backdropIssue;
  }
  return null;
}

/** True only for the explicit manual `infoOnly === true` marker. */
export function lineInfoOnly(line: any): boolean {
  return isObject(line) && line.infoOnly === true;
}

/**
 * Persistently mark or unmark one line as information-only without touching
 * its text, audioParts/detachedAudioParts, voice review, reading, cues or any
 * other field. Turning the marker off restores the exact prior line payload.
 */
export function setLineInfoOnly(script: any, index: number, infoOnly: boolean): any {
  if (!isObject(script) || !Array.isArray(script.lines)) throw Error('台本がありません。');
  if (!Number.isInteger(index) || index < 0 || index >= script.lines.length) {
    throw Error('行番号が不正です。');
  }
  const line = script.lines[index];
  if (!isObject(line)) throw Error('行データが不正です。');
  if (typeof infoOnly !== 'boolean') throw Error('情報のみの指定は真偽値で指定してください。');
  if (line.infoOnly !== undefined && typeof line.infoOnly !== 'boolean') {
    throw Error(`${index + 1}行目の情報のみ指定が不正です。`);
  }
  const next = structuredClone(script);
  if (infoOnly) next.lines[index].infoOnly = true;
  else delete next.lines[index].infoOnly;
  return next;
}

/** Clone the script and give every legacy line without an ID a stable unique ID. */
export function ensureLineIds(script: any): any {
  if (!isObject(script)) throw Error('台本がありません。');
  const next = structuredClone(script);
  if (!Array.isArray(next.lines)) return next;
  const used = new Set<string>();
  for (const line of next.lines) {
    if (!isObject(line)) throw Error('行データが不正です。');
    if (line.lineId === undefined) continue;
    if (typeof line.lineId !== 'string' || !line.lineId.trim()) throw Error('行IDが不正です。');
    if (used.has(line.lineId)) throw Error('行IDが重複しています。');
    used.add(line.lineId);
  }
  for (const line of next.lines) {
    if (line.lineId !== undefined) continue;
    let id: string;
    do {
      id = `line-${uuid()}`;
    } while (used.has(id));
    used.add(id);
    line.lineId = id;
  }
  return next;
}

/**
 * Edit one line's text immutably. Existing audio is kept as-is; when it no
 * longer matches the new text, a pending voice review records the original
 * reading. Reverting to that reading clears a text-only review, and any new
 * text invalidates a prior keep/detach approval. Speaker-change provenance is
 * preserved until the speaker is changed back or a decision is re-applied.
 */
export function editText(script: any, index: number, text: string, hasTake = false): any {
  if (!isObject(script) || !Array.isArray(script.lines)) throw Error('台本がありません。');
  if (!Number.isInteger(index) || index < 0 || index >= script.lines.length) throw Error('行番号が不正です。');
  if (typeof text !== 'string') throw Error('本文は文字列で指定してください。');
  const next = structuredClone(script);
  const line = next.lines[index];
  if (!isObject(line)) throw Error('行データが不正です。');
  if (line.text === text) return next;
  const previous = line.voiceReview;
  if (previous !== undefined && !validReview(previous)) throw Error('音声確認情報が不正です。');
  const previousText = line.text;
  const originalText = isObject(previous) ? previous.originalText : previousText;
  const meta = reviewMeta(previous, true);
  const speakerMismatch = isObject(previous)
    && typeof previous.originalSpeaker === 'string'
    && previous.originalSpeaker !== line.speaker;
  line.text = text;
  const hasDetached = Array.isArray(line.detachedAudioParts) && line.detachedAudioParts.length > 0;
  const detachedMeta = isObject(previous) && typeof previous.detachedTakeId === 'string';
  const hasPerformance = (Array.isArray(line.audioParts) && line.audioParts.length > 0) || hasTake || (hasDetached && detachedMeta);

  const preserved = () => {
    if (previous.status === 'pending') {
      return { ...meta, originalText, status: 'pending', reviewedText: text };
    }
    return { ...meta, originalText, status: previous.status, reviewedText: text };
  };

  if (!hasPerformance) {
    if (speakerMismatch) line.voiceReview = preserved();
    else delete line.voiceReview;
    return next;
  }
  if (text === originalText) {
    if (speakerMismatch) line.voiceReview = preserved();
    else delete line.voiceReview;
    return next;
  }
  line.voiceReview = {
    ...meta,
    originalText,
    status: 'pending',
    ...(speakerMismatch ? { reviewedText: text } : {}),
  };
  return next;
}

export function needsReview(line: any): boolean {
  return isObject(line) && line.voiceReview?.status === 'pending';
}

/** Resolve the pending review without touching the draft's existing audio. */
export function resolveVoice(script: any, index: number, decision: 'keep' | 'detach'): any {
  if (!isObject(script) || !Array.isArray(script.lines)) throw Error('台本がありません。');
  if (!Number.isInteger(index) || index < 0 || index >= script.lines.length) throw Error('行番号が不正です。');
  if (decision !== 'keep' && decision !== 'detach') throw Error('音声の確認結果が不正です。');
  const next = structuredClone(script);
  const line = next.lines[index];
  if (!isObject(line)) throw Error('行データが不正です。');
  const previous = line.voiceReview;
  if (previous !== undefined && !validReview(previous)) throw Error('音声確認情報が不正です。');
  const originalText = isObject(previous) ? previous.originalText : line.text;
  const status: ReviewStatus = decision;
  line.voiceReview = {
    // Re-adopting the voice clears the former-take pointer; detaching keeps it
    // until persistence overwrites it with the take actually being detached.
    ...reviewMeta(previous, decision === 'detach'),
    originalText,
    status,
    reviewedText: line.text,
  };
  return next;
}

/**
 * Record or clear the production-only former saved take id on a line review.
 * Returns a clone; invalid metadata or line indices throw before any write.
 */
export function setDetachedTakeId(script: any, index: number, takeId: string | undefined): any {
  if (!isObject(script) || !Array.isArray(script.lines)) throw Error('台本がありません。');
  if (!Number.isInteger(index) || index < 0 || index >= script.lines.length) throw Error('行番号が不正です。');
  const line = script.lines[index];
  if (!isObject(line)) throw Error('行データが不正です。');
  if (takeId !== undefined && (typeof takeId !== 'string' || !takeId.trim())) {
    throw Error('以前の保存テイク情報が不正です。');
  }
  const next = structuredClone(script);
  const target = next.lines[index];
  if (takeId === undefined) {
    if (isObject(target.voiceReview)) delete target.voiceReview.detachedTakeId;
    return next;
  }
  if (!isObject(target.voiceReview)) throw Error('音声確認情報がありません。');
  if (!validReview(target.voiceReview)) throw Error('音声確認情報が不正です。');
  target.voiceReview.detachedTakeId = takeId;
  return next;
}
