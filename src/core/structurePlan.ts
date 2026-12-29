import { ensureLineIds, scriptEditIssue } from './scriptEdit.ts';
import { speakerGroupsAtPosition, type SpeakerGroups } from './speakerEdit.ts';
import { validSounds } from './sound.ts';
import { moveLineIndex } from './structureMove.ts';
import { castIds, castIdsAtPosition, afterCastIssue, validateChronology } from './castCue.ts';
import { castAnimSpecIssue, replaceAnimSpecIssue } from './castAnim.ts';
import { uuid } from './stable.ts';
import { cueAt } from './curtain.ts';

/**
 * Pure, non-mutating planning for inserting, deleting and moving script lines.
 *
 * Line numbers stored elsewhere are numeric (book keys are zero-based line
 * indices; CG endLine and sound starts/ends are one-based inclusive). Every
 * operation remaps them so existing references keep pointing at the same
 * lines. Deleting a line asks explicitly what to do with structures anchored
 * at that line per track and refuses to overwrite a structure already present
 * on the next line.
 *
 * [API contract for store/UI agents — line move]
 * - StructureOp accepts `{ kind: 'move'; to: number }` where `index` (the
 *   second argument of planStructure/moveImpact) is the current zero-based
 *   line and `to` is the FINAL zero-based destination after removal.
 * - planStructure(script, index, { kind: 'move', to }) returns a new script:
 *   the line object (including lineId, reaction, art, unknown fields) moves to
 *   `to`; book.scenes/book.lines keys, art.endLine and sounds start/end are
 *   remapped by line identity with moveLineIndex. It rejects out-of-range
 *   targets, reversed/overlapping CG or sound spans and any invalid staging
 *   (book, reactions, cast references, duplicate line IDs) via assertScript.
 *   `to === index` is a valid no-op. The input script is never mutated.
 * - moveImpact(script, index, to) validates the same way and returns a
 *   Japanese string[] summary of changed CG / sound / scene / line-direction /
 *   entrance-exit-replacement timing, explicitly noting when the moved line
 *   enters or leaves a span. It returns [] when nothing referenced changes and
 *   throws when planStructure would reject the move. Callers should catch that
 *   error to disable or explain an invalid drop target.
 * - StructureChange in structureAudio.ts has the matching
 *   `{ kind: 'move'; index: number; to: number }` variant; run
 *   planStructureAudioRows, applyStructureAudioChange and remapStructureCursor
 *   with that same change after commit (see the API comments there).
 */

export type NextDrop = 'next' | 'drop';

export interface OffstageSpeakerWarning {
  lineId: string;
  speaker: string;
  speakerName: string;
  text: string;
  beforeLine: number | null;
  afterLine: number;
  hasVoice: boolean;
}

export interface DramatizePart {
  text: string;
  speaker: string;
  reading?: string;
}

export interface DramaBatchRow {
  index: number;
  source: string;
  lineId?: string;
  parts: DramatizePart[];
}

export interface SceneInsertRow {
  speaker: string;
  text: string;
  expression?: string;
  /** `ambient`: until the end of the scene. */
  sounds?: Array<{ asset: string; ambient?: boolean }>;
}

export type StructureOp =
  | { kind: 'insert'; before: boolean; speaker: string; text: string; includeOffstage?: boolean }
  | {
      kind: 'delete';
      cast: NextDrop;
      cg: NextDrop;
      scene: NextDrop;
      direction: NextDrop;
      sounds: Record<string, NextDrop>;
      /** Required only when the deleted line changes the stage backdrop. */
      backdrop?: NextDrop;
    }
  | { kind: 'move'; to: number }
  /** A whole scene, with its sounds and the picture it was written from. The materials have to be there. */
  | { kind: 'scene'; before: boolean; rows: SceneInsertRow[]; cg?: string }
  | { kind: 'dramatize'; source: string; parts: DramatizePart[] }
  | { kind: 'dramaBatch'; rows: DramaBatchRow[] };

const isObject = (value: unknown): value is Record<string, any> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const hasOwn = (value: object, key: string): boolean => Object.hasOwn(value, key);

function validStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string' && item.trim().length > 0);
}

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
    if (!Array.isArray(book.presets) || book.presets.some((preset: any) =>
      !isObject(preset) || typeof preset.name !== 'string' || !preset.name.trim() || !isObject(preset.value))) {
      throw Error('演出データが不正です。');
    }
  }
}

function assertSounds(sounds: unknown, count: number): void {
  if (sounds === undefined) return;
  if (!validSounds(sounds, count)) throw Error('音響の指定が不正です。');
}

/** Validate native-stage structure the same way playback and persistence rely on it. */
function assertScript(script: any): void {
  if (!isObject(script) || !Array.isArray(script.lines) || !script.lines.length) {
    throw Error('台本がありません。');
  }
  if (!isObject(script.cast)) throw Error('台本の配役がありません。');
  const editIssue = scriptEditIssue(script);
  if (editIssue) throw Error(editIssue);

  const { cast, lines } = script;
  for (const [id, actor] of Object.entries(cast)) {
    if (!isObject(actor)) throw Error(`配役「${id}」が不正です。`);
  }
  if (script.initialCast !== undefined) {
    if (!Array.isArray(script.initialCast)) {
      throw Error('initialCast は登場人物IDの配列で指定してください。');
    }
    for (const id of script.initialCast) {
      if (typeof id !== 'string' || !hasOwn(cast, id)) {
        throw Error(`initialCast に未登録の人物「${String(id)}」がいます。`);
      }
    }
  }

  const count = lines.length;
  let previousArtEnd = -1;
  for (const [i, line] of lines.entries()) {
    if (!isObject(line)) throw Error(`${i + 1}行目の行データが不正です。`);
    if (typeof line.speaker !== 'string' || !hasOwn(cast, line.speaker) || typeof line.text !== 'string') {
      throw Error(`${i + 1}行目の話者または本文を確認してください。`);
    }
    if (line.audioParts !== undefined && !validStringList(line.audioParts)) {
      throw Error(`${i + 1}行目の音声参照が不正です。`);
    }
    for (const [field, label] of [['enter', '登場'], ['exit', '退場']] as const) {
      const cues = line[field];
      if (cues === undefined) continue;
      if (!Array.isArray(cues) || cues.some((id: unknown) => typeof id !== 'string' || !hasOwn(cast, id))) {
        throw Error(`${i + 1}行目の${label}指定を確認してください。`);
      }
    }
    if (line.replace !== undefined) {
      if (!isObject(line.replace)) throw Error(`${i + 1}行目の交代指定を確認してください。`);
      for (const [from, to] of Object.entries(line.replace)) {
        const source = cast[from];
        const target = typeof to === 'string' ? cast[to] : undefined;
        const slotsComparable = Number.isInteger(source?.slot) && Number.isInteger(target?.slot);
        if (typeof to !== 'string' || !source || !target || from === to
          || (slotsComparable && (source.slot <= 0 || source.slot !== target.slot))) {
          throw Error(`${i + 1}行目の交代指定を確認してください。`);
        }
      }
    }
    const enterAnimIssue = castAnimSpecIssue(line.enterAnim, '登場', `${i + 1}行目の`);
    if (enterAnimIssue) throw Error(enterAnimIssue);
    const exitAnimIssue = castAnimSpecIssue(line.exitAnim, '退場', `${i + 1}行目の`);
    if (exitAnimIssue) throw Error(exitAnimIssue);
    const replaceAnimIssue = replaceAnimSpecIssue(line.replaceAnim, `${i + 1}行目の`);
    if (replaceAnimIssue) throw Error(replaceAnimIssue);
    const afterIssue = afterCastIssue(cast, line.afterCast, `${i + 1}行目の`);
    if (afterIssue) throw Error(afterIssue);
    if (line.reaction !== undefined) {
      if (!isObject(line.reaction)) throw Error(`${i + 1}行目のリアクションが不正です。`);
      for (const [id, emotion] of Object.entries(line.reaction)) {
        const actor = cast[id];
        const expressions = actor?.expressions;
        if (!hasOwn(cast, id) || typeof emotion !== 'string' || !emotion.trim()
          || !isObject(expressions) || typeof expressions[emotion] !== 'string' || !expressions[emotion].trim()) {
          throw Error(`${i + 1}行目のリアクションが不正です。`);
        }
      }
    }
    if (line.art !== undefined) {
      const art = line.art;
      if (!isObject(art) || typeof art.asset !== 'string' || !art.asset.trim()) {
        throw Error(`${i + 1}行目のCG表示範囲が不正です。`);
      }
      if (art.endLine !== undefined) {
        if (!Number.isSafeInteger(art.endLine) || art.endLine < i + 1 || art.endLine > count) {
          throw Error(`${i + 1}行目のCG表示範囲が不正です。`);
        }
      }
      if (i <= previousArtEnd) throw Error('CGの表示範囲が重なっています。');
      previousArtEnd = art.endLine === undefined ? i : art.endLine - 1;
    }
  }

  assertBook(script.book, count);
  assertSounds(script.sounds, count);
}

function onstageAt(script: any, position: number): Set<string> {
  try {
    return new Set(castIdsAtPosition(script, position));
  } catch {
    const { cast, lines } = script;
    const onstage = new Set<string>();
    if (Array.isArray(script.initialCast)) {
      for (const id of script.initialCast) if (hasOwn(cast, id)) onstage.add(id);
    } else {
      for (const [id, actor] of Object.entries(cast)) {
        if (isObject(actor) && Number.isInteger(actor.slot) && actor.slot > 0) onstage.add(id);
      }
    }
    for (let i = 0; i < Math.min(position, lines.length); i += 1) {
      const line = lines[i];
      if (!isObject(line)) continue;
      for (const cue of [line, line.afterCast]) {
        if (!isObject(cue)) continue;
        if (Array.isArray(cue.enter)) for (const id of cue.enter) if (hasOwn(cast, id)) onstage.add(id);
        if (Array.isArray(cue.exit)) for (const id of cue.exit) if (typeof id === 'string') onstage.delete(id);
        if (isObject(cue.replace)) {
          for (const [from, to] of Object.entries(cue.replace)) {
            onstage.delete(from);
            if (typeof to === 'string' && hasOwn(cast, to)) onstage.add(to);
          }
        }
      }
    }
    return onstage;
  }
}

function onstageDuringAt(script: any, index: number): Set<string> {
  try {
    return new Set(castIds(script, index, 'start'));
  } catch {
    const { cast, lines } = script;
    const onstage = new Set<string>();
    if (Array.isArray(script.initialCast)) {
      for (const id of script.initialCast) if (hasOwn(cast, id)) onstage.add(id);
    } else {
      for (const [id, actor] of Object.entries(cast)) {
        if (isObject(actor) && Number.isInteger(actor.slot) && actor.slot > 0) onstage.add(id);
      }
    }
    for (let i = 0; i <= Math.min(index, lines.length - 1); i += 1) {
      const line = lines[i];
      if (!isObject(line)) continue;
      if (Array.isArray(line.enter)) for (const id of line.enter) if (hasOwn(cast, id)) onstage.add(id);
      if (Array.isArray(line.exit)) for (const id of line.exit) if (typeof id === 'string') onstage.delete(id);
      if (isObject(line.replace)) {
        for (const [from, to] of Object.entries(line.replace)) {
          onstage.delete(from);
          if (typeof to === 'string' && hasOwn(cast, to)) onstage.add(to);
        }
      }
    }
    return onstage;
  }
}

export interface SpeakerChoiceOptions {
  includeOffstage?: boolean;
}

/**
 * Grouped insertion-point choices: real cast members partitioned into
 * narrator, onstage and offstage after applying cues before the insertion
 * point (the line's own cues are not applied when inserting before it).
 */
export function availableSpeakerGroups(script: any, index: number, before: boolean): SpeakerGroups {
  assertScript(script);
  if (!Number.isInteger(index) || index < 0 || index >= script.lines.length) {
    throw Error('行番号が不正です。');
  }
  if (typeof before !== 'boolean') throw Error('挿入位置が不正です。');
  const position = before ? index : index + 1;
  return speakerGroupsAtPosition(script, position);
}

/**
 * Actor IDs that can speak at the insertion point: narrator plus everyone
 * on stage before the new line. Returned in cast order. With `includeOffstage`,
 * real offstage cast members are appended (narrator, onstage, offstage) as
 * explicit voice-only choices; the default guard is unchanged.
 */
export function availableSpeakers(
  script: any,
  index: number,
  before: boolean,
  options: SpeakerChoiceOptions = {},
): string[] {
  assertScript(script);
  if (!Number.isInteger(index) || index < 0 || index >= script.lines.length) {
    throw Error('行番号が不正です。');
  }
  if (typeof before !== 'boolean') throw Error('挿入位置が不正です。');
  if (options?.includeOffstage !== undefined && typeof options.includeOffstage !== 'boolean') {
    throw Error('舞台外話者の指定が不正です。');
  }
  const position = before ? index : index + 1;
  if (options?.includeOffstage === true) {
    const groups = speakerGroupsAtPosition(script, position);
    return [...groups.narrator, ...groups.onstage, ...groups.offstage];
  }
  const onstage = onstageAt(script, position);
  return Object.keys(script.cast).filter((id) => id === 'narrator' || onstage.has(id));
}

/**
 * Compare speaker presence before and after a structural edit by line ID.
 * Returns lines whose speaker was onstage (or which are newly restored/inserted)
 * before the edit and is offstage at the same line ID afterwards. The result is
 * advisory: callers must ask for explicit confirmation instead of rejecting.
 */
export function offstageSpeakerWarnings(before: any, after: any): OffstageSpeakerWarning[] {
  if (!isObject(before) || !Array.isArray(before.lines) || !isObject(after) || !Array.isArray(after.lines)) {
    return [];
  }
  const cast = isObject(after.cast) ? after.cast : {};
  const beforeIndexById = new Map<string, number>();
  for (let i = 0; i < before.lines.length; i += 1) {
    const line: any = before.lines[i];
    if (!isObject(line) || typeof line.lineId !== 'string' || !line.lineId.trim()) continue;
    if (!beforeIndexById.has(line.lineId)) beforeIndexById.set(line.lineId, i);
  }
  const beforeStates = before.lines.map((_: any, i: number) => onstageDuringAt(before, i));
  const afterStates = after.lines.map((_: any, i: number) => onstageDuringAt(after, i));
  const warnings: OffstageSpeakerWarning[] = [];
  for (let i = 0; i < after.lines.length; i += 1) {
    const line: any = after.lines[i];
    if (!isObject(line) || typeof line.speaker !== 'string') continue;
    const speaker = line.speaker;
    if (speaker === 'narrator' || cast[speaker]?.slot === 0) continue;
    if (afterStates[i].has(speaker)) continue;
    const lineId = typeof line.lineId === 'string' ? line.lineId : '';
    const beforeIndex = lineId ? beforeIndexById.get(lineId) : undefined;
    if (beforeIndex !== undefined && !beforeStates[beforeIndex].has(speaker)) continue;
    const name = cast[speaker]?.name;
    warnings.push({
      lineId,
      speaker,
      speakerName: typeof name === 'string' && name.trim() ? name : speaker,
      text: typeof line.text === 'string' ? line.text : '',
      beforeLine: beforeIndex !== undefined ? beforeIndex + 1 : null,
      afterLine: i + 1,
      hasVoice: (Array.isArray(line.audioParts) && line.audioParts.length > 0)
        || (Array.isArray(line.detachedAudioParts) && line.detachedAudioParts.length > 0)
        || !!line.voiceReview,
    });
  }
  return warnings;
}

function shiftBookGroup(group: Record<string, any>, position: number, direction: number): Record<string, any> {
  const entries: Array<[number, any]> = [];
  for (const [key, value] of Object.entries(group)) {
    const k = Number(key);
    const next = k >= position ? k + direction : k;
    entries.push([next, structuredClone(value)]);
  }
  entries.sort((a, b) => a[0] - b[0]);
  return Object.fromEntries(entries.map(([key, value]) => [String(key), value]));
}

function planInsert(base: any, index: number, op: any, rows: ReadonlyArray<{ speaker: string; text: string }> = [op]): any {
  if (typeof op.before !== 'boolean') throw Error('挿入位置は真偽値で指定してください。');
  if (op.includeOffstage !== undefined && typeof op.includeOffstage !== 'boolean') {
    throw Error('舞台外話者の指定が不正です。');
  }
  for (const row of rows) {
    if (typeof row.speaker !== 'string' || !hasOwn(base.cast, row.speaker) || !isObject(base.cast[row.speaker])) throw Error('指定した話者が配役にありません。');
    if (typeof row.text !== 'string') throw Error('本文は文字列で指定してください。');
  }

  const count = rows.length, position = op.before ? index : index + 1;
  const lines: any[] = base.lines;

  // Absolute 1-based end lines: lines at or after the insertion shift down.
  for (const line of lines) {
    const art = line.art;
    if (isObject(art) && Number.isSafeInteger(art.endLine) && art.endLine > position) {
      art.endLine += count;
    }
  }

  if (base.book !== undefined) {
    base.book = {
      ...base.book,
      scenes: shiftBookGroup(base.book.scenes, position, count),
      lines: shiftBookGroup(base.book.lines, position, count),
    };
  }

  if (base.sounds !== undefined) {
    base.sounds = base.sounds.map((track: any) => {
      const copy = structuredClone(track);
      if (copy.start > position) copy.start += count;
      if (copy.end > position) copy.end += count;
      return copy;
    });
  }

  const nextLines = [...lines.slice(0, position), ...rows.map(({ speaker, text }) => ({ speaker, text })), ...lines.slice(position)];
  base.lines = nextLines;
  const next = ensureLineIds(base);
  assertScript(next);
  return next;
}

function planScene(base: any, index: number, op: any): any {
  if (!Array.isArray(op.rows) || !op.rows.length) throw Error('台本に入れる行がありません。');
  const position = op.before ? index : index + 1, count = op.rows.length;
  if (!hasOwn(base.cast, 'narrator')) base.cast.narrator = { name: '地の文', slot: 0, voice: '' };
  const next = planInsert(base, index, { before: op.before }, op.rows);
  const sounds: any[] = [];
  op.rows.forEach((row: SceneInsertRow, i: number) => {
    const line = next.lines[position + i], actor = next.cast[row.speaker];
    if (row.expression && [actor.expressions, actor.sprites].some((all) => isObject(all) && hasOwn(all, row.expression!))) line.expression = row.expression;
    for (const { asset, ambient } of row.sounds ?? []) {
      const start = position + i + 1;
      sounds.push(ambient
        ? { id: uuid(), kind: 'ambient', asset, start, end: position + count, volume: 30, loop: true, enabled: true, fadeInMs: 600, fadeOutMs: 800 }
        : { id: uuid(), kind: 'se', asset, start, end: start, volume: 50, loop: false, enabled: true, tail: 'wait' });
    }
  });
  if (sounds.length) next.sounds = [...(next.sounds ?? []), ...sounds];
  if (op.cg) {
    if ((cueAt(next.lines, position)?.end ?? -1) >= position) throw Error('この位置には別のCGが表示されています。入れる位置を変えるか、画像をCGとして付けるのをやめてください。');
    next.lines[position].art = { asset: op.cg, ...(count > 1 ? { endLine: position + count } : {}) };
  }
  assertScript(next);
  return next;
}

function planDelete(base: any, index: number, op: any): any {
  if (op.cast !== 'next' && op.cast !== 'drop') throw Error('削除の設定が不正です。');
  if (op.cg !== 'next' && op.cg !== 'drop') throw Error('削除の設定が不正です。');
  if (op.scene !== 'next' && op.scene !== 'drop') throw Error('削除の設定が不正です。');
  if (op.direction !== 'next' && op.direction !== 'drop') throw Error('削除の設定が不正です。');
  if (!isObject(op.sounds)) throw Error('削除の音響設定が不正です。');

  const lines: any[] = base.lines;
  if (lines.length <= 1) throw Error('最後の1行は削除できません。');
  const deleted = lines[index];
  const nextLine = index + 1 < lines.length ? lines[index + 1] : undefined;
  const deletedLineNumber = index + 1;

  // Cast track: entrance, exit, replacement, animation specs and end-of-line cues anchored at the deleted line.
  // Orphan animation specs without a paired cue are discarded rather than transferred.
  const castFields = ['enter', 'exit', 'replace', 'enterAnim', 'exitAnim', 'replaceAnim', 'afterCast'] as const;
  const animOwner = { enterAnim: 'enter', exitAnim: 'exit', replaceAnim: 'replace' } as const;
  const shouldTransferCastField = (field: (typeof castFields)[number]): boolean => {
    if (deleted[field] === undefined) return false;
    if (field === 'enterAnim' || field === 'exitAnim' || field === 'replaceAnim') {
      return deleted[animOwner[field]] !== undefined;
    }
    return true;
  };
  for (const field of castFields) {
    if (!shouldTransferCastField(field)) continue;
    if (op.cast !== 'next') continue;
    const label = field === 'afterCast' ? '終了時の登場・退場・交代' : '登場・退場・交代';
    if (!nextLine) throw Error(`次の行がないため${label}を移動できません。`);
    if (nextLine[field] !== undefined) {
      throw Error(`次の行に既に${label}の指定があるため上書きできません。`);
    }
  }

  // CG track: ongoing spans lose the deleted line; later spans keep their coverage.
  for (const [i, line] of lines.entries()) {
    if (i === index) continue;
    const art = line.art;
    if (!isObject(art) || !Number.isSafeInteger(art.endLine)) continue;
    if (i < index) {
      if (art.endLine >= deletedLineNumber) art.endLine -= 1;
    } else {
      art.endLine -= 1;
    }
  }
  if (isObject(deleted.art)) {
    if (op.cg === 'next') {
      if (!nextLine) throw Error('次の行がないためCGを移動できません。');
      if (nextLine.art !== undefined) throw Error('次の行に既にCGがあるため上書きできません。');
      const art = structuredClone(deleted.art);
      if (art.endLine !== undefined) art.endLine = Math.max(deletedLineNumber, art.endLine - 1);
      nextLine.art = art;
    }
  }

  // Backdrop: the picture this line leaves behind can be handed to the next
  // line. A next line with its own start instruction overrides it anyway.
  if (deleted.backdrop !== undefined) {
    if (op.backdrop !== 'next' && op.backdrop !== 'drop') throw Error('背景の切り替えの削除方法が指定されていません。');
    if (op.backdrop === 'next') {
      if (!nextLine) throw Error('次の行がないため背景の切り替えを移動できません。');
      if (!nextLine.backdrop?.start) {
        nextLine.backdrop = {
          ...(nextLine.backdrop ?? {}),
          start: structuredClone(deleted.backdrop.end ?? deleted.backdrop.start),
        };
      }
    }
  }

  // Cast move happens after conflict checks so no partial update leaks on error.
  if (nextLine && op.cast === 'next') {
    for (const field of castFields) {
      if (!shouldTransferCastField(field)) continue;
      nextLine[field] = structuredClone(deleted[field]);
    }
  }

  // Book tracks: scene starts and line-only direction overrides are keyed by
  // zero-based line index. Delete the anchored key or move it to the next line.
  if (base.book !== undefined) {
    const remapBookGroup = (group: Record<string, any>, decision: NextDrop, label: string): Record<string, any> => {
      const hasAtDeleted = hasOwn(group, String(index));
      if (hasAtDeleted && decision === 'next') {
        if (!nextLine) throw Error(`次の行がないため${label}を移動できません。`);
        if (hasOwn(group, String(index + 1))) {
          throw Error(`次の行に既に${label}の指定があるため上書きできません。`);
        }
      }
      const entries: Array<[number, any]> = [];
      for (const [key, value] of Object.entries(group)) {
        const k = Number(key);
        if (k === index) {
          if (decision === 'next' && hasAtDeleted) entries.push([index, structuredClone(value)]);
        } else if (k > index) {
          entries.push([k - 1, structuredClone(value)]);
        } else {
          entries.push([k, structuredClone(value)]);
        }
      }
      entries.sort((a, b) => a[0] - b[0]);
      return Object.fromEntries(entries.map(([key, value]) => [String(key), value]));
    };
    base.book = {
      ...base.book,
      scenes: remapBookGroup(base.book.scenes, op.scene, '場面'),
      lines: remapBookGroup(base.book.lines, op.direction, '演出'),
    };
  }

  // Sound tracks: each anchored start needs its own decision. Explicit drops
  // remove a track even when it is not anchored at this line.
  const tracks: any[] = base.sounds === undefined ? [] : base.sounds;
  const trackIds = new Set(tracks.map((track) => track.id));
  for (const [id, decision] of Object.entries(op.sounds)) {
    if (decision !== 'next' && decision !== 'drop') throw Error('削除の音響設定が不正です。');
    if (!trackIds.has(id)) throw Error(`音響「${id}」が見つかりません。`);
  }
  const nextSounds: any[] = [];
  for (const track of tracks) {
    if (track.start === deletedLineNumber) {
      const decision = op.sounds[track.id];
      if (decision === undefined) {
        throw Error(`音響「${track.id}」の削除方法が指定されていません。`);
      }
      if (decision === 'drop') continue;
      if (!nextLine) throw Error('次の行がないため音響を移動できません。');
      const copy = structuredClone(track);
      copy.end = Math.max(deletedLineNumber, track.end - 1);
      nextSounds.push(copy);
    } else if (op.sounds[track.id] === 'drop') {
      continue;
    } else {
      const copy = structuredClone(track);
      if (track.start > deletedLineNumber) {
        copy.start -= 1;
        copy.end -= 1;
      } else if (track.end >= deletedLineNumber) {
        copy.end = Math.max(track.start, track.end - 1);
      }
      nextSounds.push(copy);
    }
  }
  if (base.sounds !== undefined) base.sounds = nextSounds;

  base.lines = [...lines.slice(0, index), ...lines.slice(index + 1)];
  const next = ensureLineIds(base);
  assertScript(next);
  return next;
}

function hasNonEmpty(value: unknown): boolean {
  if (value === undefined) return false;
  if (Array.isArray(value)) return value.length > 0;
  if (isObject(value)) return Object.keys(value).length > 0;
  return true;
}

const DRAMATIZE_AUDIO_FIELDS = ['audioParts', 'detachedAudioParts', 'voiceReview'] as const;
const DRAMATIZE_READING_FIELDS = ['reading', 'ttsText', 'takeDraft', 'acting', 'actingTags'] as const;
const DRAMATIZE_CUE_FIELDS = [
  'enter', 'exit', 'replace', 'enterAnim', 'exitAnim', 'replaceAnim', 'afterCast', 'art', 'reaction', 'backdrop',
] as const;
const DRAMATIZE_UNSAFE_FIELDS = new Set<string>([
  ...DRAMATIZE_AUDIO_FIELDS,
  ...DRAMATIZE_READING_FIELDS,
  ...DRAMATIZE_CUE_FIELDS,
  'infoOnly',
]);

/**
 * Replace one line with multiple assigned lines while keeping the exact
 * original text as their concatenation. The original line is only eligible
 * when it has no audio/takes/reading/performance data or line-anchored cues
 * to lose; those cases are rejected with localized reasons. All references
 * to later lines (CG end anchors, book keys, sound spans) shift by the added
 * line count, while the first split line keeps the original lineId and every
 * other existing line keeps its own ID.
 */
function planDramatize(base: any, index: number, op: any): any {
  const lines: any[] = base.lines;
  const sourceLine = lines[index];
  if (!isObject(sourceLine)) throw Error('行データが不正です。');
  if (typeof op.source !== 'string') throw Error('分割元の本文が指定されていません。');
  if (op.source !== sourceLine.text) {
    throw Error('分割元の本文が現在の行と一致しません。台本を読み込み直してください。');
  }
  if (sourceLine.infoOnly === true) {
    throw Error('情報のみの行は分割できません。先に情報のみを解除してください。');
  }
  if (!Array.isArray(op.parts)) throw Error('分割後の行が指定されていません。');
  if (op.parts.length < 2) throw Error('行を分割するには2つ以上の本文が必要です。');

  for (const [i, part] of op.parts.entries()) {
    if (!isObject(part)) throw Error(`${i + 1}番目の分割後の行が不正です。`);
    if (typeof part.text !== 'string') {
      throw Error(`${i + 1}番目の分割後の本文は文字列で指定してください。`);
    }
    if (part.text.length === 0) throw Error(`${i + 1}番目の分割後の本文が空です。`);
    if (typeof part.speaker !== 'string' || !hasOwn(base.cast, part.speaker)
      || !isObject(base.cast[part.speaker])) {
      throw Error(`${i + 1}番目の分割後の話者が配役にありません。`);
    }
    if (part.reading !== undefined
      && (typeof part.reading !== 'string' || !part.reading.trim())) {
      throw Error(`${i + 1}番目の分割後の読み上げ指定が不正です。`);
    }
  }
  if (op.parts.map((part: any) => part.text).join('') !== sourceLine.text) {
    throw Error('分割後の本文を合わせると元の本文と一致しません。');
  }

  // Refuse any line state that would lose audio, takes, readings or cues.
  for (const field of DRAMATIZE_AUDIO_FIELDS) {
    if (hasNonEmpty(sourceLine[field])) {
      throw Error('音声・テイクが残っている行は分割できません。先に音声を解除してください。');
    }
  }
  for (const field of DRAMATIZE_READING_FIELDS) {
    if (hasNonEmpty(sourceLine[field])) {
      throw Error('読み上げ・演技の指定がある行は分割できません。先に指定を解除してください。');
    }
  }
  for (const field of DRAMATIZE_CUE_FIELDS) {
    if (hasNonEmpty(sourceLine[field])) {
      throw Error('この行に登場・退場・CG・リアクションなどの演出指定があるため分割できません。先に指定を解除してください。');
    }
  }
  if (base.book !== undefined) {
    if (isObject(base.book.scenes) && hasOwn(base.book.scenes, String(index))) {
      throw Error('この行に場面の指定があるため分割できません。先に場面の指定を解除してください。');
    }
    if (isObject(base.book.lines) && hasOwn(base.book.lines, String(index))) {
      throw Error('この行に演出の指定があるため分割できません。先に演出の指定を解除してください。');
    }
  }
  if (Array.isArray(base.sounds)) {
    for (const track of base.sounds) {
      if (isObject(track) && track.start === index + 1) {
        throw Error('この行から始まる音響（BGM・効果音）があるため分割できません。先に音響の設定を変更してください。');
      }
    }
  }

  const extra = op.parts.length - 1;

  // Shift old numeric anchors so they keep pointing at the same later lines.
  for (const line of lines) {
    const art = line.art;
    if (isObject(art) && Number.isSafeInteger(art.endLine) && art.endLine >= index + 1) {
      art.endLine += extra;
    }
  }
  if (base.book !== undefined) {
    const remapGroup = (group: Record<string, any>): Record<string, any> => {
      const entries: Array<[number, any]> = Object.entries(group).map(([key, value]) => {
        const k = Number(key);
        return [k > index ? k + extra : k, structuredClone(value)];
      });
      entries.sort((a, b) => a[0] - b[0]);
      return Object.fromEntries(entries.map(([key, value]) => [String(key), value]));
    };
    base.book = {
      ...base.book,
      scenes: remapGroup(base.book.scenes),
      lines: remapGroup(base.book.lines),
    };
  }
  if (base.sounds !== undefined) {
    base.sounds = base.sounds.map((track: any) => {
      const copy = structuredClone(track);
      if (copy.start > index + 1) copy.start += extra;
      if (copy.end >= index + 1) copy.end += extra;
      return copy;
    });
  }

  // Preserve harmless line appearance/unknown fields on every split part;
  // unsafe audio/reading/cue fields are refused above and never copied.
  const template: Record<string, any> = {};
  for (const [key, value] of Object.entries(sourceLine)) {
    if (key === 'lineId' || key === 'speaker' || key === 'text' || key === 'reading') continue;
    if (DRAMATIZE_UNSAFE_FIELDS.has(key)) continue;
    template[key] = structuredClone(value);
  }
  const splitLines = op.parts.map((part: any, i: number) => {
    const next: Record<string, any> = {
      ...structuredClone(template),
      speaker: part.speaker,
      text: part.text,
    };
    if (i === 0) next.lineId = sourceLine.lineId;
    if (part.reading !== undefined) next.reading = part.reading;
    return next;
  });
  base.lines = [...lines.slice(0, index), ...splitLines, ...lines.slice(index + 1)];
  const next = ensureLineIds(base);
  assertScript(next);
  return next;
}

function planDramaBatch(base: any, _index: number, op: any): any {
  const lines: any[] = base.lines;
  if (!Array.isArray(op.rows) || op.rows.length === 0) {
    throw Error('一括分割する行が指定されていません。');
  }
  const seen = new Set<number>();
  const normalized: DramaBatchRow[] = [];
  for (const [rowPos, row] of op.rows.entries()) {
    if (!isObject(row)) throw Error(`${rowPos + 1}番目の一括分割行が不正です。`);
    const rowIndex = row.index;
    if (!Number.isInteger(rowIndex) || rowIndex < 0 || rowIndex >= lines.length) {
      throw Error('一括分割する行の行番号が不正です。');
    }
    if (seen.has(rowIndex)) throw Error('一括分割する行が重複しています。');
    seen.add(rowIndex);
    const sourceLine = lines[rowIndex];
    if (!isObject(sourceLine)) throw Error('行データが不正です。');
    if (typeof row.source !== 'string') throw Error('分割元の本文が指定されていません。');
    if (row.source !== sourceLine.text) {
      throw Error('分割元の本文が現在の行と一致しません。台本を読み込み直してください。');
    }
    if (row.lineId !== undefined) {
      if (typeof row.lineId !== 'string' || !row.lineId.trim()) throw Error('分割元の行IDが不正です。');
      if (row.lineId !== sourceLine.lineId) {
        throw Error('分割元の行IDが現在の行と一致しません。台本を読み込み直してください。');
      }
    }
    if (sourceLine.infoOnly === true) {
      throw Error('情報のみの行は分割できません。先に情報のみを解除してください。');
    }
    if (!Array.isArray(row.parts) || row.parts.length < 1) {
      throw Error('分割後の行が指定されていません。');
    }
    for (const [i, part] of row.parts.entries()) {
      if (!isObject(part)) throw Error(`${i + 1}番目の分割後の行が不正です。`);
      if (typeof part.text !== 'string') {
        throw Error(`${i + 1}番目の分割後の本文は文字列で指定してください。`);
      }
      if (part.text.length === 0) throw Error(`${i + 1}番目の分割後の本文が空です。`);
      if (typeof part.speaker !== 'string' || !hasOwn(base.cast, part.speaker)
        || !isObject(base.cast[part.speaker])) {
        throw Error(`${i + 1}番目の分割後の話者が配役にありません。`);
      }
      if (part.reading !== undefined
        && (typeof part.reading !== 'string' || !part.reading.trim())) {
        throw Error(`${i + 1}番目の分割後の読み上げ指定が不正です。`);
      }
    }
    if (row.parts.map((part: any) => part.text).join('') !== sourceLine.text) {
      throw Error('分割後の本文を合わせると元の本文と一致しません。');
    }

    // Same safety guarantees as single-line dramatize: no audio/takes, readings,
    // line-anchored cues, scene/direction overrides or sounds starting here.
    for (const field of DRAMATIZE_AUDIO_FIELDS) {
      if (hasNonEmpty(sourceLine[field])) {
        throw Error('音声・テイクが残っている行は分割できません。先に音声を解除してください。');
      }
    }
    for (const field of DRAMATIZE_READING_FIELDS) {
      if (hasNonEmpty(sourceLine[field])) {
        throw Error('読み上げ・演技の指定がある行は分割できません。先に指定を解除してください。');
      }
    }
    for (const field of DRAMATIZE_CUE_FIELDS) {
      if (hasNonEmpty(sourceLine[field])) {
        throw Error('この行に登場・退場・CG・リアクションなどの演出指定があるため分割できません。先に指定を解除してください。');
      }
    }
    if (base.book !== undefined) {
      if (isObject(base.book.scenes) && hasOwn(base.book.scenes, String(rowIndex))) {
        throw Error('この行に場面の指定があるため分割できません。先に場面の指定を解除してください。');
      }
      if (isObject(base.book.lines) && hasOwn(base.book.lines, String(rowIndex))) {
        throw Error('この行に演出の指定があるため分割できません。先に演出の指定を解除してください。');
      }
    }
    if (Array.isArray(base.sounds)) {
      for (const track of base.sounds) {
        if (isObject(track) && track.start === rowIndex + 1) {
          throw Error('この行から始まる音響（BGM・効果音）があるため分割できません。先に音響の設定を変更してください。');
        }
      }
    }
    normalized.push({ index: rowIndex, source: row.source, ...(row.lineId !== undefined ? { lineId: row.lineId } : {}), parts: row.parts });
  }

  normalized.sort((a, b) => a.index - b.index);
  const newLen: number[] = lines.map(() => 1);
  for (const row of normalized) newLen[row.index] = row.parts.length;
  const newStart: number[] = new Array(lines.length);
  let cursor = 0;
  for (let i = 0; i < lines.length; i += 1) {
    newStart[i] = cursor;
    cursor += newLen[i];
  }

  // Remap old numeric anchors by line identity before replacing target lines.
  for (const line of lines) {
    const art = line.art;
    if (isObject(art) && Number.isSafeInteger(art.endLine)) {
      const oldEnd = art.endLine - 1;
      art.endLine = newStart[oldEnd] + newLen[oldEnd];
    }
  }
  if (base.book !== undefined) {
    const remapGroup = (group: Record<string, any>): Record<string, any> => {
      const entries: Array<[number, any]> = Object.entries(group).map(([key, value]) => {
        return [newStart[Number(key)], structuredClone(value)];
      });
      entries.sort((a, b) => a[0] - b[0]);
      return Object.fromEntries(entries.map(([key, value]) => [String(key), value]));
    };
    base.book = {
      ...base.book,
      scenes: remapGroup(base.book.scenes),
      lines: remapGroup(base.book.lines),
    };
  }
  if (base.sounds !== undefined) {
    base.sounds = base.sounds.map((track: any) => {
      const copy = structuredClone(track);
      const startIndex = track.start - 1;
      const endIndex = track.end - 1;
      copy.start = newStart[startIndex] + 1;
      copy.end = newStart[endIndex] + newLen[endIndex];
      if (copy.start > copy.end) throw Error('音響の指定が不正です。');
      return copy;
    });
  }

  const rowByIndex = new Map<number, DramaBatchRow>(normalized.map((row) => [row.index, row]));
  const usedIds = new Set<string>();
  for (const line of lines) {
    if (typeof line.lineId === 'string') usedIds.add(line.lineId);
  }
  const nextLines: any[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const row = rowByIndex.get(i);
    if (!row) {
      nextLines.push(lines[i]);
      continue;
    }
    const sourceLine = lines[i];
    const template: Record<string, any> = {};
    for (const [key, value] of Object.entries(sourceLine)) {
      if (key === 'lineId' || key === 'speaker' || key === 'text' || key === 'reading') continue;
      if (DRAMATIZE_UNSAFE_FIELDS.has(key)) continue;
      template[key] = structuredClone(value);
    }
    for (const part of row.parts) {
      let lineId: string;
      do {
        lineId = `line-${uuid()}`;
      } while (usedIds.has(lineId));
      usedIds.add(lineId);
      const nextLine: Record<string, any> = {
        ...structuredClone(template),
        lineId,
        speaker: part.speaker,
        text: part.text,
      };
      if (part.reading !== undefined) nextLine.reading = part.reading;
      nextLines.push(nextLine);
    }
  }
  base.lines = nextLines;
  const next = ensureLineIds(base);
  assertScript(next);
  return next;
}

function hasChronologySlots(script: any): boolean {
  if (!isObject(script) || !isObject(script.cast)) return false;
  return Object.entries(script.cast).some(([id, actor]) =>
    id !== 'narrator' && isObject(actor) && Number.isInteger(actor.slot) && actor.slot > 0);
}

function planMove(base: any, index: number, op: any): any {
  const count: number = base.lines.length;
  if (!Number.isInteger(op.to) || op.to < 0 || op.to >= count) {
    throw Error('移動先の行番号が不正です。');
  }
  const to: number = op.to;
  if (to === index) {
    assertScript(base);
    return base;
  }
  const map = (position: number) => moveLineIndex(position, index, to);

  // CG end anchors are absolute 1-based line numbers: follow the old end line
  // by identity before reordering.
  for (const line of base.lines) {
    const art = line.art;
    if (isObject(art) && Number.isSafeInteger(art.endLine)) {
      art.endLine = map(art.endLine - 1) + 1;
    }
  }

  const moved = base.lines[index];
  const nextLines = base.lines.filter((_: any, i: number) => i !== index);
  nextLines.splice(to, 0, moved);
  base.lines = nextLines;

  if (base.book !== undefined) {
    const remapGroup = (group: Record<string, any>): Record<string, any> => {
      const entries: Array<[number, any]> = Object.entries(group).map(([key, value]) => {
        return [map(Number(key)), structuredClone(value)];
      });
      entries.sort((a, b) => a[0] - b[0]);
      return Object.fromEntries(entries.map(([key, value]) => [String(key), value]));
    };
    base.book = {
      ...base.book,
      scenes: remapGroup(base.book.scenes),
      lines: remapGroup(base.book.lines),
    };
  }

  if (base.sounds !== undefined) {
    base.sounds = base.sounds.map((track: any) => {
      const copy = structuredClone(track);
      const nextStart = map(track.start - 1) + 1;
      const nextEnd = map(track.end - 1) + 1;
      if (nextStart > nextEnd) throw Error('音響の指定が不正です。');
      copy.start = nextStart;
      copy.end = nextEnd;
      return copy;
    });
  }

  // Validates reversed/overlapping CG spans (and sound/book/reaction conflicts)
  // on the resulting order before returning it.
  assertScript(base);
  if (hasChronologySlots(base)) validateChronology(base);
  return base;
}

/**
 * Human-readable Japanese summary of what a move changes for CG spans, sound
 * tracks, scene/direction keys and appearance cue timing. Throws when the move
 * itself is invalid (same validation as planStructure). See the API contract
 * above for store/UI usage.
 */
export function moveImpact(script: any, index: number, to: number): string[] {
  planStructure(script, index, { kind: 'move', to });
  if (index === to) return [];
  const lines: any[] = script.lines;
  const map = (position: number) => moveLineIndex(position, index, to);
  const range = (start: number, end: number) => (start === end ? `${start}行目` : `${start}〜${end}行目`);
  const crossingNote = (oldInside: boolean, newInside: boolean): string => {
    if (oldInside === newInside) return '';
    return oldInside ? '（移動行が範囲から外れます）' : '（移動行が範囲内に入ります）';
  };
  const out: string[] = [];

  // CG spans follow their start line object and remapped endLine anchor.
  for (const [i, line] of lines.entries()) {
    const art = line.art;
    if (!isObject(art) || typeof art.asset !== 'string' || !art.asset.trim()) continue;
    const oldStart = i + 1;
    const oldEnd = Number.isSafeInteger(art.endLine) ? art.endLine : oldStart;
    const newStart = map(i) + 1;
    const newEnd = Number.isSafeInteger(art.endLine) ? map(art.endLine - 1) + 1 : newStart;
    const oldInside = index >= oldStart - 1 && index <= oldEnd - 1;
    const newInside = to >= newStart - 1 && to <= newEnd - 1;
    if (oldStart === newStart && oldEnd === newEnd && oldInside === newInside) continue;
    out.push(`CG「${art.asset}」: ${range(oldStart, oldEnd)} → ${range(newStart, newEnd)}${crossingNote(oldInside, newInside)}`);
  }

  // Sound endpoints are one-based inclusive line anchors.
  if (Array.isArray(script.sounds)) {
    for (const track of script.sounds) {
      if (!isObject(track) || !Number.isInteger(track.start) || !Number.isInteger(track.end)) continue;
      const oldStart: number = track.start;
      const oldEnd: number = track.end;
      const newStart = map(oldStart - 1) + 1;
      const newEnd = map(oldEnd - 1) + 1;
      if (newStart > newEnd) continue;
      const oldInside = index + 1 >= oldStart && index + 1 <= oldEnd;
      const newInside = to + 1 >= newStart && to + 1 <= newEnd;
      if (oldStart === newStart && oldEnd === newEnd && oldInside === newInside) continue;
      out.push(`音響「${String(track.id)}」: ${range(oldStart, oldEnd)} → ${range(newStart, newEnd)}${crossingNote(oldInside, newInside)}`);
    }
  }

  // Book keys are zero-based line indices; report them with one-based line labels.
  if (isObject(script.book)) {
    const reportGroup = (group: unknown, label: string) => {
      if (!isObject(group)) return;
      const keys = Object.keys(group).map(Number).filter((key) => Number.isInteger(key)).sort((a, b) => a - b);
      for (const key of keys) {
        const next = map(key);
        if (next !== key) out.push(`${label}: ${key + 1}行目 → ${next + 1}行目`);
      }
    };
    reportGroup(script.book.scenes, '場面');
    reportGroup(script.book.lines, '演出');
  }

  // Appearance cue timing shifts with the line carrying enter/exit/replace/afterCast.
  for (const [i, line] of lines.entries()) {
    const next = map(i);
    if (next === i) continue;
    const shift = `${i + 1}行目 → ${next + 1}行目`;
    if (isObject(line.backdrop)) out.push(`背景の切り替え: ${shift}`);
    if (Array.isArray(line.enter) && line.enter.length > 0) {
      out.push(`登場: ${line.enter.join('、')} ${shift}`);
    }
    if (Array.isArray(line.exit) && line.exit.length > 0) {
      out.push(`退場: ${line.exit.join('、')} ${shift}`);
    }
    if (isObject(line.replace) && Object.keys(line.replace).length > 0) {
      const swaps = Object.entries(line.replace).map(([from, target]) => `${from}→${String(target)}`).join('、');
      out.push(`交代: ${swaps} ${shift}`);
    }
    if (isObject(line.afterCast)) {
      const after = line.afterCast;
      if (Array.isArray(after.enter) && after.enter.length > 0) {
        out.push(`終了時の登場: ${after.enter.join('、')} ${shift}`);
      }
      if (Array.isArray(after.exit) && after.exit.length > 0) {
        out.push(`終了時の退場: ${after.exit.join('、')} ${shift}`);
      }
      if (isObject(after.replace) && Object.keys(after.replace).length > 0) {
        const swaps = Object.entries(after.replace).map(([from, target]) => `${from}→${String(target)}`).join('、');
        out.push(`終了時の交代: ${swaps} ${shift}`);
      }
    }
  }

  return out;
}

export function planStructure(script: any, index: number, op: StructureOp): any {
  assertScript(script);
  if (!Number.isInteger(index) || index < 0 || index >= script.lines.length) {
    throw Error('行番号が不正です。');
  }
  if (!isObject(op) || (op.kind !== 'insert' && op.kind !== 'delete' && op.kind !== 'move' && op.kind !== 'scene' && op.kind !== 'dramatize' && op.kind !== 'dramaBatch')) {
    throw Error('編集操作が不正です。');
  }
  const base = ensureLineIds(script);
  if (op.kind === 'insert') return planInsert(base, index, op);
  if (op.kind === 'scene') return planScene(base, index, op);
  if (op.kind === 'delete') return planDelete(base, index, op);
  if (op.kind === 'dramatize') return planDramatize(base, index, op);
  if (op.kind === 'dramaBatch') return planDramaBatch(base, index, op);
  return planMove(base, index, op);
}
