import { ensureLineIds, scriptEditIssue } from './scriptEdit.ts';
import { changeSpeakerDraft, type SpeakerDecision } from './speakerEdit.ts';

/**
 * Pure planning for text-only native script saves and existing-line speaker
 * changes.
 *
 * The draft keeps its existing audioParts while a voice decision is pending
 * (see scriptEdit.ts). Persistence applies the explicit decision:
 *  - detach: live embedded audioParts move to detachedAudioParts and are
 *    removed from live playback; take records and memos stay untouched.
 *  - keep/re-adopt: previously detached audioParts return to live audioParts.
 * No other structural field may change and line identity/order must match.
 */

export type ScriptReviewStatus = 'pending' | 'keep' | 'detach';

export interface ScriptTextSavePlan {
  /** Normalized script ready to store in the card. */
  nextScript: any;
  changed: boolean;
  textChangedLines: number[];
  /** Lines whose final decision is detach; live adopted choices must be cleared. */
  detachLines: number[];
  /** Lines whose detached audio was restored; a remembered adopted choice may be restored. */
  reattachLines: number[];
  /** Lines which must not silently play old audio until reviewed. */
  blockedLines: number[];
}

const EDITABLE = new Set(['lineId', 'text', 'voiceReview', 'detachedAudioParts', 'audioParts']);
const isObject = (value: unknown): value is Record<string, any> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/** Compare JSON-like values while treating absent keys and undefined as equal. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined) return a === undefined && b === undefined;
  if (a === null || b === null) return a === b;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!sameValue(a[i], b[i])) return false;
    }
    return true;
  }
  if (typeof a === 'object' && typeof b === 'object') {
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    const ak = Object.keys(a as object).filter(k => (a as any)[k] !== undefined);
    const bk = Object.keys(b as object).filter(k => (b as any)[k] !== undefined);
    if (ak.length !== bk.length) return false;
    for (const key of ak) {
      if (!Object.hasOwn(b, key) || !sameValue((a as any)[key], (b as any)[key])) return false;
    }
    return true;
  }
  return false;
}

function stringList(value: unknown, label: string, index: number): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some(v => typeof v !== 'string' || !v.trim())) {
    throw Error(`${index + 1}行目の${label}が不正です。`);
  }
  return [...value];
}

const unique = (values: string[]) => [...new Set(values)];

/**
 * Pure blocked-playback calculation used both right after saving and when
 * reloading stored audio state. A pending decision, an unapproved keep, an
 * unapproved speaker change, or a detach that still has live audio must never
 * silently play stale audio.
 */
export function stalePlaybackLines(
  script: any,
  hasLiveChoice?: (line: number) => boolean,
): number[] {
  if (!isObject(script) || !Array.isArray(script.lines)) return [];
  const blocked: number[] = [];
  for (const [i, line] of script.lines.entries()) {
    if (!isObject(line)) continue;
    const review = line.voiceReview;
    const hasEmbedded = Array.isArray(line.audioParts) && line.audioParts.length > 0;
    const hasChoice = !!hasLiveChoice?.(i);
    if (!isObject(review)) {
      // Defensive: a detached line must never keep live audio even without a review record.
      if (Array.isArray(line.detachedAudioParts) && line.detachedAudioParts.length > 0 && (hasEmbedded || hasChoice)) {
        blocked.push(i);
      }
      continue;
    }
    if (review.status === 'pending') {
      blocked.push(i);
    } else if (review.status === 'detach') {
      if (hasEmbedded || hasChoice) blocked.push(i);
    } else if (review.status === 'keep') {
      if (review.reviewedText !== line.text) blocked.push(i);
      else if (typeof review.reviewedSpeaker === 'string' && review.reviewedSpeaker !== line.speaker) blocked.push(i);
      else if (typeof review.originalSpeaker === 'string' && review.originalSpeaker !== line.speaker
        && review.reviewedSpeaker !== line.speaker) {
        blocked.push(i);
      }
    }
  }
  return blocked;
}

interface PlanOptions {
  allowSpeakerIndex?: number;
  hasDetachedChoiceLine?: (line: number) => boolean;
}

function planScriptSave(
  storedScript: any,
  draftScript: any,
  hasAdoptedChoice?: (line: number) => boolean,
  options: PlanOptions = {},
): ScriptTextSavePlan {
  if (!isObject(draftScript) || !Array.isArray(draftScript.lines)) {
    throw Error('台本の形式が不正です。');
  }
  const issue = scriptEditIssue(draftScript);
  if (issue) throw Error(issue);
  if (!isObject(storedScript) || !Array.isArray(storedScript.lines)) {
    throw Error('保存先の台本が見つかりません。');
  }

  // Only line content may change; cast, sounds, background, book, direction, etc. are structural.
  const topKeys = new Set([...Object.keys(storedScript), ...Object.keys(draftScript)]);
  topKeys.delete('lines');
  for (const key of topKeys) {
    if (!sameValue(draftScript[key], storedScript[key])) {
      throw Error('本文以外の台本設定は変更できません。');
    }
  }

  const storedLines = storedScript.lines;
  const draftLines = draftScript.lines;
  if (storedLines.length !== draftLines.length) {
    throw Error('行の追加・削除・並べ替えは保存できません。');
  }

  const next = structuredClone(storedScript);
  const nextLines = next.lines as any[];
  const textChangedLines: number[] = [];
  const detachLines: number[] = [];
  const reattachLines: number[] = [];
  const seenIds = new Set<string>();

  for (let i = 0; i < storedLines.length; i += 1) {
    const storedLine = storedLines[i];
    const draftLine = draftLines[i];
    if (!isObject(storedLine) || !isObject(draftLine)) {
      throw Error(`${i + 1}行目の行データが不正です。`);
    }

    // Identity: every draft line must carry an ID; stored IDs and order must match exactly.
    if (typeof draftLine.lineId !== 'string' || !draftLine.lineId.trim()) {
      throw Error(`${i + 1}行目の行IDがありません。台本を読み込み直してください。`);
    }
    if (seenIds.has(draftLine.lineId)) {
      throw Error(`${i + 1}行目の行IDが重複しています。`);
    }
    seenIds.add(draftLine.lineId);
    if (storedLine.lineId !== undefined && draftLine.lineId !== storedLine.lineId) {
      throw Error(`${i + 1}行目の行IDが保存済みの台本と一致しません。台本を読み込み直してください。`);
    }

    // Everything except the editable fields (and the explicitly allowed speaker) must stay identical.
    const lineKeys = new Set([...Object.keys(storedLine), ...Object.keys(draftLine)]);
    for (const key of lineKeys) {
      if (EDITABLE.has(key)) continue;
      if (key === 'speaker' && i === options.allowSpeakerIndex) continue;
      if (!sameValue(draftLine[key], storedLine[key])) {
        throw Error(`${i + 1}行目は本文以外の設定を変更できません。`);
      }
    }
    if (draftLine.speaker !== storedLine.speaker && i !== options.allowSpeakerIndex) {
      throw Error(`${i + 1}行目は本文以外の設定を変更できません。`);
    }
    if (typeof draftLine.speaker !== 'string' || typeof draftLine.text !== 'string') {
      throw Error(`${i + 1}行目の話者または本文が不正です。`);
    }
    if (!isObject(draftScript.cast) || !Object.hasOwn(draftScript.cast, draftLine.speaker)) {
      throw Error(`${i + 1}行目の話者が配役にありません。`);
    }

    const storedLive = stringList(storedLine.audioParts, '音声参照', i);
    const storedDetached = stringList(storedLine.detachedAudioParts, '切り離し音声情報', i);
    const draftLive = stringList(draftLine.audioParts, '音声参照', i);
    const draftDetached = stringList(draftLine.detachedAudioParts, '切り離し音声情報', i);
    const allowedRefs = new Set([...storedLive, ...storedDetached]);
    if (draftLive.some(name => !allowedRefs.has(name))) {
      throw Error(`${i + 1}行目の音声の参照は変更できません。`);
    }
    if (draftDetached.some(name => !allowedRefs.has(name))) {
      throw Error(`${i + 1}行目の切り離し音声情報は変更できません。`);
    }

    let restored = false;
    if (!sameValue(draftLive, storedLive)) {
      const restoreExact = storedDetached.length > 0 && sameValue(draftLive, storedDetached);
      const restoreUnion = storedDetached.length > 0
        && sameValue(draftLive, unique([...storedLive, ...storedDetached]));
      if (!restoreExact && !restoreUnion) {
        throw Error(`${i + 1}行目の音声の参照は変更できません。`);
      }
      restored = true;
    }
    if (!sameValue(draftDetached, storedDetached)) {
      const remaining = restored ? storedDetached.filter(name => !draftLive.includes(name)) : null;
      if (!remaining || !sameValue(draftDetached, remaining)) {
        throw Error(`${i + 1}行目の切り離し音声情報は変更できません。`);
      }
    }

    const draftReview = draftLine.voiceReview;
    const storedReview = storedLine.voiceReview;
    const expectedOriginal = isObject(storedReview) ? storedReview.originalText : storedLine.text;
    const storedSpeakerReview = isObject(storedReview) && typeof storedReview.originalSpeaker === 'string';
    const expectedOriginalSpeaker = storedSpeakerReview ? storedReview.originalSpeaker : storedLine.speaker;
    const speakerReviewActive = storedSpeakerReview && storedReview.originalSpeaker !== storedLine.speaker;

    if (isObject(draftReview)) {
      if (draftReview.originalText !== expectedOriginal) {
        throw Error(`${i + 1}行目の音声確認情報が古いため保存できません。台本を読み込み直してください。`);
      }
      if (draftReview.originalSpeaker !== undefined && draftReview.originalSpeaker !== expectedOriginalSpeaker) {
        throw Error(`${i + 1}行目の音声確認情報が古いため保存できません。台本を読み込み直してください。`);
      }
      if (speakerReviewActive && typeof draftReview.originalSpeaker !== 'string') {
        throw Error(`${i + 1}行目の音声確認情報が古いため保存できません。台本を読み込み直してください。`);
      }
      if (draftReview.reviewedSpeaker !== undefined && draftReview.reviewedSpeaker !== draftLine.speaker) {
        throw Error(`${i + 1}行目の音声確認情報が古いため保存できません。台本を読み込み直してください。`);
      }
      if (speakerReviewActive && draftReview.reviewedSpeaker !== draftLine.speaker) {
        throw Error(`${i + 1}行目の音声確認情報が古いため保存できません。台本を読み込み直してください。`);
      }
      if (draftReview.status === 'keep') {
        if (draftReview.reviewedText !== undefined && draftReview.reviewedText !== draftLine.text) {
          throw Error(`${i + 1}行目の確認済みの本文が現在の本文と一致しません。音声を確認し直してください。`);
        }
        if (draftReview.reviewedText === undefined && draftLine.text !== storedLine.text) {
          throw Error(`${i + 1}行目の確認済みの本文がありません。音声を確認し直してください。`);
        }
      }
    } else if (isObject(storedReview)) {
      if (speakerReviewActive) {
        throw Error(`${i + 1}行目の音声確認情報を削除できません。`);
      }
      const reverted = draftLine.text === expectedOriginal;
      const alreadyDetached = storedReview.status === 'detach'
        && storedLive.length === 0 && draftLive.length === 0
        && !(hasAdoptedChoice?.(i) ?? false);
      if (!reverted && !alreadyDetached) {
        throw Error(`${i + 1}行目の音声確認情報を削除できません。`);
      }
    } else if (draftLine.text !== storedLine.text) {
      const hasPerformance = storedLive.length > 0 || draftLive.length > 0 || (hasAdoptedChoice?.(i) ?? false);
      if (hasPerformance) {
        throw Error(`${i + 1}行目は音声があるため、本文変更時に音声の確認が必要です。`);
      }
    }

    if (restored && draftReview?.status === 'detach') {
      throw Error(`${i + 1}行目は音声を戻す場合は「音声を残す」を選んでください。`);
    }

    let finalLive = storedLive;
    let finalDetached = storedDetached;
    let reattach = false;
    if (restored) {
      finalLive = draftLive;
      finalDetached = storedDetached.filter(name => !draftLive.includes(name));
      reattach = true;
    } else if (draftReview?.status === 'detach') {
      finalLive = [];
      finalDetached = unique([...storedDetached, ...storedLive]);
    } else if (draftReview?.status === 'keep' && (storedDetached.length > 0 || (options.hasDetachedChoiceLine?.(i) ?? false))) {
      // Re-adopting a detached line: only now do the original parts return to live audio.
      finalLive = unique([...storedLive, ...storedDetached]);
      finalDetached = [];
      reattach = true;
    }

    const nextLine = structuredClone(storedLine);
    nextLine.lineId = draftLine.lineId;
    nextLine.speaker = draftLine.speaker;
    nextLine.text = draftLine.text;
    // A text change makes any stored reading stale; never silently voice the
    // old pronunciation for the new text.
    if (draftLine.text !== storedLine.text) delete nextLine.reading;
    if (isObject(draftReview)) nextLine.voiceReview = structuredClone(draftReview);
    else delete nextLine.voiceReview;
    if (finalLive.length) nextLine.audioParts = finalLive;
    else delete nextLine.audioParts;
    if (finalDetached.length) nextLine.detachedAudioParts = finalDetached;
    else delete nextLine.detachedAudioParts;
    nextLines[i] = nextLine;

    if (draftLine.text !== storedLine.text) textChangedLines.push(i);
    if (draftReview?.status === 'detach') detachLines.push(i);
    if (reattach) reattachLines.push(i);
  }

  const nextIssue = scriptEditIssue(next);
  if (nextIssue) throw Error(nextIssue);

  const finalHasChoice = (line: number) => detachLines.includes(line) ? false : (hasAdoptedChoice?.(line) ?? false);
  const blockedLines = stalePlaybackLines(next, finalHasChoice);

  return {
    nextScript: next,
    changed: !sameValue(next, storedScript),
    textChangedLines,
    detachLines,
    reattachLines,
    blockedLines,
  };
}

export function planScriptTextSave(
  storedScript: any,
  draftScript: any,
  hasAdoptedChoice?: (line: number) => boolean,
): ScriptTextSavePlan {
  return planScriptSave(storedScript, draftScript, hasAdoptedChoice);
}

export interface ScriptSpeakerSavePlan extends ScriptTextSavePlan {
  previousSpeaker: string;
  speaker: string;
  decision: SpeakerDecision;
  speakerChanged: boolean;
}

export interface ScriptSpeakerSaveOptions {
  /** A live adopted take is currently selected for the target line. */
  hasLiveChoice?: boolean;
  /** A detached adopted take is remembered for the target line. */
  hasDetachedChoice?: boolean;
  /** Live or persisted adopted take lookup used for playback blocking. */
  hasAdoptedChoice?: (line: number) => boolean;
}

/**
 * Plan an existing-line speaker change through the same identity/review/audio
 * pipeline as text saves. The speaker field is only editable for `index`.
 */
export function planScriptSpeakerSave(
  storedScript: any,
  index: number,
  speaker: string,
  decision: SpeakerDecision,
  options: ScriptSpeakerSaveOptions = {},
): ScriptSpeakerSavePlan {
  if (!isObject(storedScript) || !Array.isArray(storedScript.lines)) {
    throw Error('台本の形式が不正です。');
  }
  if (!Number.isInteger(index) || index < 0 || index >= storedScript.lines.length) {
    throw Error('行番号が不正です。');
  }
  const storedLine = storedScript.lines[index];
  if (!isObject(storedLine)) throw Error(`${index + 1}行目の行データが不正です。`);
  if (typeof storedLine.speaker !== 'string') throw Error(`${index + 1}行目の話者を確認してください。`);

  // Validate the stage/speaker/decision and same-speaker guard before adding IDs.
  changeSpeakerDraft(storedScript, index, speaker, decision);

  const base = ensureLineIds(storedScript);
  const draft = changeSpeakerDraft(base, index, speaker, decision);
  const plan = planScriptSave(base, draft, options.hasAdoptedChoice, {
    allowSpeakerIndex: index,
    hasDetachedChoiceLine: options.hasDetachedChoice ? (line) => line === index : undefined,
  });
  return {
    ...plan,
    previousSpeaker: storedLine.speaker,
    speaker,
    decision,
    speakerChanged: storedLine.speaker !== speaker,
  };
}
