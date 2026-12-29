import { ensureLineIds, scriptEditIssue } from './scriptEdit.ts';
import { validSounds, type SoundTrack } from './sound.ts';
import { uuid } from './stable.ts';

export interface DuplicateOptions {
  appearance: boolean;
  reading: boolean;
  voice: boolean;
  direction: boolean;
  se: boolean;
}

const OPTION_LABELS: Record<keyof DuplicateOptions, string> = {
  appearance: '見た目',
  reading: '読み・演技',
  voice: '音声',
  direction: '演出',
  se: '効果音',
};

const NONE: DuplicateOptions = {
  appearance: false,
  reading: false,
  voice: false,
  direction: false,
  se: false,
};

export function normalizeDuplicateOptions(raw: unknown): DuplicateOptions {
  if (raw === undefined) return { ...NONE };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw Error('行複製の設定が不正です。');
  }
  const source = raw as Record<string, unknown>;
  const out: DuplicateOptions = { ...NONE };
  for (const key of Object.keys(OPTION_LABELS) as Array<keyof DuplicateOptions>) {
    const value = source[key];
    if (value === undefined) continue;
    if (typeof value !== 'boolean') {
      throw Error(`行複製の「${OPTION_LABELS[key]}」は真偽値で指定してください。`);
    }
    out[key] = value;
  }
  return out;
}

/** Zero-based line indices: old lines strictly after the insertion point move down by one. */
export function shiftLineIndex(value: number, index: number): number {
  return value > index ? value + 1 : value;
}

const isObject = (value: unknown): value is Record<string, any> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

function assertBook(book: any, count: number): void {
  if (book === undefined) return;
  if (!isObject(book) || !isObject(book.base) || !isObject(book.scenes) || !isObject(book.lines)) {
    throw Error('演出データが不正です。');
  }
  for (const group of [book.lines, book.scenes]) {
    for (const [key, value] of Object.entries(group)) {
      if (!/^([1-9]\d*|0)$/.test(key) || Number(key) >= count || !isObject(value)) {
        throw Error('演出データが不正です。');
      }
    }
  }
  if (book.presets !== undefined) {
    if (!Array.isArray(book.presets) || book.presets.some((p: any) =>
      !isObject(p) || typeof p.name !== 'string' || !p.name.trim() || !isObject(p.value))) {
      throw Error('演出データが不正です。');
    }
  }
}

function assertSounds(sounds: unknown, count: number): void {
  if (sounds === undefined) return;
  if (!validSounds(sounds, count)) throw Error('音響の指定が不正です。');
}

function validStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string' && item.trim());
}

export interface DuplicateScriptPlan {
  nextScript: any;
  /** Zero-based index of the inserted duplicate. */
  position: number;
  lineId: string;
  sourceLine: any;
  duplicateLine: any;
}

export interface DuplicateIds {
  /** Deterministic ID hook for tests. Must not collide with existing line IDs. */
  lineId?: string;
  /** Deterministic ID hook for cloned SE tracks. Must not collide with existing track IDs. */
  soundId?: () => string;
}

/**
 * Pure, non-mutating plan for duplicating one script line after `index`.
 *
 * Only speaker/text are copied unconditionally. Optional fields are copied only
 * when requested. Entrance/exit/replacement markers, scene/CG data, BGM/ambient
 * tracks, voice-review history, detached audio and unknown fields are never
 * duplicated. Every old numeric line reference is shifted so it keeps pointing
 * at the same original line.
 */
export function planLineDuplicate(
  script: any,
  index: number,
  options: DuplicateOptions | unknown,
  ids: DuplicateIds = {},
): DuplicateScriptPlan {
  if (!isObject(script) || !Array.isArray(script.lines) || !script.lines.length) {
    throw Error('台本がありません。');
  }
  if (!isObject(script.cast)) throw Error('台本の配役がありません。');
  if (!Number.isInteger(index) || index < 0 || index >= script.lines.length) {
    throw Error('行番号が不正です。');
  }
  const opts = normalizeDuplicateOptions(options);
  const issue = scriptEditIssue(script);
  if (issue) throw Error(issue);

  const base = ensureLineIds(script);
  const lines: any[] = base.lines;
  const count = lines.length;
  for (const [i, line] of lines.entries()) {
    if (!isObject(line)
      || typeof line.speaker !== 'string'
      || !Object.hasOwn(base.cast, line.speaker)
      || typeof line.text !== 'string') {
      throw Error(`${i + 1}行目の話者または本文を確認してください。`);
    }
    if (line.art !== undefined) {
      if (!isObject(line.art) || typeof line.art.asset !== 'string' || !line.art.asset.trim()) {
        throw Error(`${i + 1}行目のCG表示範囲が不正です。`);
      }
      if (line.art.endLine !== undefined
        && (!Number.isSafeInteger(line.art.endLine) || line.art.endLine < 1 || line.art.endLine > count)) {
        throw Error(`${i + 1}行目のCG表示範囲が不正です。`);
      }
    }
    if (line.audioParts !== undefined && !validStringList(line.audioParts)) {
      throw Error(`${i + 1}行目の音声参照が不正です。`);
    }
  }
  assertBook(base.book, count);
  assertSounds(base.sounds, count);

  const source = lines[index];
  const review = source.voiceReview;
  if (isObject(review)) {
    if (review.status === 'pending') {
      throw Error('音声確認中の行は複製できません。先に音声の確認を保存してください。');
    }
    if (review.status === 'keep' && review.reviewedText !== source.text) {
      throw Error('保存時の音声確認が古いため、この行は複製できません。');
    }
    if (review.status === 'detach' && validStringList(source.audioParts) && source.audioParts.length > 0) {
      throw Error('音声を解除した行の状態が不正なため複製できません。');
    }
  }

  const usedLineIds = new Set(lines.map((line) => line.lineId as string));
  let lineId = ids.lineId;
  if (lineId !== undefined) {
    if (typeof lineId !== 'string' || !lineId.trim() || usedLineIds.has(lineId)) {
      throw Error('複製する行の行IDが不正または重複しています。');
    }
  } else {
    do {
      lineId = `line-${uuid()}`;
    } while (usedLineIds.has(lineId));
  }

  const duplicate: Record<string, any> = {
    lineId,
    speaker: source.speaker,
    text: source.text,
  };
  if (source.infoOnly === true) duplicate.infoOnly = true;
  const copyField = (key: string) => {
    if (source[key] !== undefined) duplicate[key] = structuredClone(source[key]);
  };
  if (opts.appearance) {
    for (const key of ['expression', 'emotion', 'outfit', 'costume', 'looks', 'lineLooks', 'usualOutfit']) copyField(key);
  }
  if (opts.reading) {
    // Reading/acting fields are optional in the script format; copy only when present.
    for (const key of ['reaction', 'reading', 'ttsText', 'acting', 'actingTags']) copyField(key);
  }
  if (opts.voice && validStringList(source.audioParts) && source.audioParts.length > 0) {
    duplicate.audioParts = [...source.audioParts];
  }

  // Shift CG end lines on every old line so the same old lines stay covered.
  for (const line of lines) {
    const art = line.art;
    if (isObject(art) && Number.isSafeInteger(art.endLine)) {
      const oldEndIndex = art.endLine - 1;
      const newEndIndex = oldEndIndex > index ? oldEndIndex + 1 : oldEndIndex;
      art.endLine = newEndIndex + 1;
    }
  }
  const nextLines = [...lines.slice(0, index + 1), duplicate, ...lines.slice(index + 1)];
  base.lines = nextLines;
  const position = index + 1;
  const nextCount = count + 1;

  if (base.book) {
    const book = base.book;
    const shiftGroup = (group: Record<string, any>): Record<string, any> => {
      const out: Record<string, any> = {};
      for (const [key, value] of Object.entries(group)) {
        const oldIndex = Number(key);
        const newIndex = oldIndex > index ? oldIndex + 1 : oldIndex;
        out[newIndex] = structuredClone(value);
      }
      return out;
    };
    const nextBook: Record<string, any> = {
      ...structuredClone(book),
      base: structuredClone(book.base),
      scenes: shiftGroup(book.scenes),
      lines: shiftGroup(book.lines),
    };
    if (book.presets !== undefined) nextBook.presets = structuredClone(book.presets);
    // Only a line-scoped override may be copied; scene-level direction is never copied.
    if (opts.direction && isObject(book.lines) && book.lines[index] !== undefined) {
      nextBook.lines[position] = structuredClone(book.lines[index]);
    }
    base.book = nextBook;
    assertBook(base.book, nextCount);
  }

  if (base.sounds !== undefined) {
    const originalSounds = base.sounds as SoundTrack[];
    const mapLine = (lineNumber: number) =>
      (lineNumber - 1) > index ? lineNumber + 1 : lineNumber;
    const nextSounds: SoundTrack[] = originalSounds.map((track) => {
      const copy = structuredClone(track);
      copy.start = mapLine(track.start);
      copy.end = mapLine(track.end);
      return copy;
    });
    if (opts.se) {
      const usedSoundIds = new Set(nextSounds.map((track) => track.id));
      const allocateId = (): string => {
        for (let attempt = 0; attempt < 1000; attempt += 1) {
          const candidate = ids.soundId ? ids.soundId() : `sound-${uuid()}`;
          if (typeof candidate === 'string' && candidate.trim() && !usedSoundIds.has(candidate)) {
            usedSoundIds.add(candidate);
            return candidate;
          }
          if (!ids.soundId) continue;
        }
        throw Error('複製する効果音のIDを生成できませんでした。');
      };
      for (const track of originalSounds) {
        if (track.kind !== 'se' || track.start !== index + 1) continue;
        const copy = structuredClone(track);
        copy.id = allocateId();
        const span = track.end - track.start;
        copy.start = index + 2;
        copy.end = Math.min(nextCount, index + 2 + span);
        nextSounds.push(copy);
      }
    }
    base.sounds = nextSounds;
    assertSounds(base.sounds, nextCount);
  }

  const nextIssue = scriptEditIssue(base);
  if (nextIssue) throw Error(nextIssue);
  return {
    nextScript: base,
    position,
    lineId,
    sourceLine: structuredClone(source),
    duplicateLine: structuredClone(duplicate),
  };
}
