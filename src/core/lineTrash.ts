/**
 * Durable deleted-line archive ("line trash").
 *
 * - `archiveDeletedLine`: stores one deleted line's metadata in db.lineTrash
 *   and its persisted generated take/choice/memo rows (exact bytes) in
 *   db.lineTrashAudio. Original embedded audio (`line.audioParts` pointing at
 *   db.assets blobs) is preserved only as a reference on the cloned line;
 *   db.assets is never read, modified, or copied, and no blob/path/URL is
 *   stored. Ephemeral takes and non-structural audio rows are never archived.
 * - `listDeletedLines`: reads metadata only (never touches db.lineTrashAudio),
 *   optionally suggesting an insertion slot from adjacent line IDs.
 * - `restoreDeletedLine`: plans through `planStructure` insert + structural
 *   audio shift, restores the full archived line at the 0-based slot, keeps
 *   transferred effects on the following line, resolves line/take ID
 *   collisions, and removes the trash record only after planning succeeds.
 * - `purgeDeletedLine`: removes metadata and audio bytes permanently.
 *
 * Store integration: call archive/restore inside the same `rw` transaction as
 * the cartridge/audio write and include db.lineTrash + db.lineTrashAudio in
 * the transaction tables. Archive before applying the structural audio delete.
 * Restore returns the full replacement `{script, audioRows}`.
 */
import Dexie from 'dexie';
import { db, type LineTrashRecord } from '../db/database.ts';
import { planStructure, type NextDrop } from './structurePlan.ts';
import { verifyProduction } from './projectFormat.ts';
import { allowArchivedAssetFallback, validateArchivedLineReferences } from './lineTrashRefs.ts';
import {
  STRUCTURE_CHOICE_PREFIX,
  STRUCTURE_NOTE_PREFIX,
  STRUCTURE_TAKE_PREFIX,
  planStructureAudioRows,
  validateStructureAudioRows,
  type StructureAudioRow,
} from './structureAudio.ts';
import { scriptEditIssue } from './scriptEdit.ts';
import { lineAppearanceIssue } from './appearance.ts';
import { afterCastIssue } from './castCue.ts';
import { castAnimSpecIssue, replaceAnimSpecIssue } from './castAnim.ts';
import { sameValue } from './scriptPersist.ts';
import { uuid } from './stable.ts';

/** Written only when a cue really moved to the next line. */
const PROOF = 'verified-next-v1';

export interface LineTrashSummary {
  id: string;
  index: number;
  speaker: string;
  text: string;
  created: number;
  takeCount: number;
  memoCount: number;
  suggestedIndex?: number;
  /** Deleted by a version that did not record whether its backdrop really moved. */
  backdropUnverified?: boolean;
}

export type LineTrashMetadata = Omit<LineTrashRecord, 'id' | 'created'>;

export interface LineTrashArchivePlan {
  metadata: LineTrashMetadata;
  audioRows: Array<{ owner: string; key: string; data: ArrayBuffer }>;
}

export interface LineTrashRestorePlan {
  script: any;
  audioRows: StructureAudioRow[];
  /** Records of other trashed lines that no longer hold a cue of this one. */
  trash?: LineTrashRecord[];
}

/**
 * Delete decisions passed by the store when archiving a deleted line.
 * Legacy callers may omit it; restore then keeps the old holder-match behaviour.
 */
export interface LineTrashDeleteDecision {
  kind?: 'delete';
  cast?: NextDrop;
  cg?: NextDrop;
  scene?: NextDrop;
  direction?: NextDrop;
  sounds?: Record<string, NextDrop>;
  backdrop?: NextDrop;
}

const isObject = (value: unknown): value is Record<string, any> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const hasOwn = (value: object, key: string): boolean => Object.hasOwn(value, key);
const encoder = new TextEncoder();
const decoder = new TextDecoder();

const MAX_ARCHIVED_LINE_INDEX = 100000;

function validStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string' && item.trim().length > 0);
}

function assertOwner(owner: unknown): asserts owner is string {
  if (typeof owner !== 'string' || !owner.trim()) throw Error('作品IDが不正です。');
}

function cloneBytes(data: unknown): ArrayBuffer {
  if (data instanceof ArrayBuffer) return data.slice(0);
  if (ArrayBuffer.isView(data)) {
    const view = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    return view.slice().buffer;
  }
  throw Error('音声情報が不正です。');
}

function encodeText(text: string): ArrayBuffer {
  return encoder.encode(text).buffer;
}

function decodeText(data: ArrayBuffer): string {
  try {
    return decoder.decode(data);
  } catch {
    throw Error('音声情報が不正です。');
  }
}

function parseTakeKeyOrThrow(key: string): any {
  if (!key.startsWith(STRUCTURE_TAKE_PREFIX)) throw Error('保存済みのテイク情報が不正です。');
  let take: any;
  try {
    take = JSON.parse(key.slice(STRUCTURE_TAKE_PREFIX.length));
  } catch {
    throw Error('保存済みのテイク情報が不正です。');
  }
  if (!take || typeof take !== 'object' || Array.isArray(take)
    || typeof take.id !== 'string' || !take.id
    || !Number.isInteger(take.line)
    || typeof take.voice !== 'string' || typeof take.text !== 'string'
    || !Number.isFinite(take.seconds) || take.seconds <= 0
    || (take.seed !== undefined && (!Number.isSafeInteger(take.seed) || take.seed < 0))
    || (take.createdAt !== undefined && !Number.isFinite(take.createdAt))) {
    throw Error('保存済みのテイク情報が不正です。');
  }
  return take;
}

function parseChoiceLineOrThrow(key: string): number {
  const match = /^choice:(0|[1-9]\d*)$/.exec(key);
  if (!match) throw Error('保存済みの採用情報が不正です。');
  return Number(match[1]);
}

function assertArchiveScript(script: any, index: number): void {
  if (!isObject(script) || !Array.isArray(script.lines) || !script.lines.length) {
    throw Error('台本がありません。');
  }
  if (!isObject(script.cast)) throw Error('台本の配役がありません。');
  if (!Number.isInteger(index) || index < 0 || index >= script.lines.length) {
    throw Error('行番号が不正です。');
  }
  const line = script.lines[index];
  if (!isObject(line)) throw Error(`${index + 1}行目の行データが不正です。`);
  if (typeof line.speaker !== 'string' || !hasOwn(script.cast, line.speaker) || typeof line.text !== 'string') {
    throw Error(`${index + 1}行目の話者または本文を確認してください。`);
  }
  if (line.audioParts !== undefined && !validStringList(line.audioParts)) {
    throw Error(`${index + 1}行目の音声参照が不正です。`);
  }
  const enterAnimIssue = castAnimSpecIssue(line.enterAnim, '登場', `${index + 1}行目の`);
  if (enterAnimIssue) throw Error(enterAnimIssue);
  const exitAnimIssue = castAnimSpecIssue(line.exitAnim, '退場', `${index + 1}行目の`);
  if (exitAnimIssue) throw Error(exitAnimIssue);
  const replaceAnimIssue = replaceAnimSpecIssue(line.replaceAnim, `${index + 1}行目の`);
  if (replaceAnimIssue) throw Error(replaceAnimIssue);
  const afterIssue = afterCastIssue(script.cast, line.afterCast, `${index + 1}行目の`);
  if (afterIssue) throw Error(afterIssue);
}

function normalizeArchiveDecision(op: unknown): { cast: NextDrop; cg: NextDrop; backdrop?: NextDrop } | undefined {
  if (op === undefined) return undefined;
  if (!isObject(op) || Array.isArray(op)) throw Error('削除の設定が不正です。');
  if (op.kind !== undefined && op.kind !== 'delete') throw Error('削除の設定が不正です。');
  if (op.cast !== 'next' && op.cast !== 'drop') throw Error('削除の設定が不正です。');
  if (op.cg !== 'next' && op.cg !== 'drop') throw Error('削除の設定が不正です。');
  for (const field of ['scene', 'direction', 'backdrop'] as const) {
    if (op[field] !== undefined && op[field] !== 'next' && op[field] !== 'drop') {
      throw Error('削除の設定が不正です。');
    }
  }
  if (op.sounds !== undefined) {
    if (!isObject(op.sounds)) throw Error('削除の設定が不正です。');
    for (const decision of Object.values(op.sounds)) {
      if (decision !== 'next' && decision !== 'drop') throw Error('削除の設定が不正です。');
    }
  }
  return { cast: op.cast, cg: op.cg, backdrop: op.backdrop };
}

/**
 * Preview which cast keys / CG a delete decision will transfer to the next
 * line, for UI confirmation before the store archives and deletes.
 */
export function previewLineTrashTransfers(
  line: any,
  decision?: LineTrashDeleteDecision,
  nextLine?: any,
): { transferredCast: string[]; transferredCg: boolean; transferredBackdrop?: boolean } | undefined {
  const normalized = normalizeArchiveDecision(decision);
  if (!normalized || !isObject(line)) return undefined;
  return {
    transferredCast: normalized.cast === 'next'
      ? (['enter', 'exit', 'replace', 'afterCast'] as const).filter((field) => line[field] !== undefined)
      : [],
    transferredCg: normalized.cg === 'next' && isObject(line.art),
    // A next line with its own start cue is never overwritten, so nothing moves.
    ...(isObject(line.backdrop)
      ? { transferredBackdrop: normalized.backdrop === 'next' && !nextLine?.backdrop?.start }
      : {}),
  };
}

/**
 * Pure archive planner: captures the full original line, adjacent line IDs,
 * and only the persisted structural audio rows belonging to the deleted line.
 * When the 5th delete-decision argument is present, the keys actually moved to
 * the following line are recorded so restore never clones them back even if
 * that holder is later edited or removed. Dropped CG keeps its `art` reference
 * on the archived line (asset guards and validation still see it).
 */
export function planLineTrashArchive(
  owner: string,
  script: any,
  index: number,
  audioRows: any[],
  decision?: LineTrashDeleteDecision,
): LineTrashArchivePlan {
  assertOwner(owner);
  assertArchiveScript(script, index);
  if (!Array.isArray(audioRows)) throw Error('音声情報が不正です。');
  const normalizedDecision = normalizeArchiveDecision(decision);
  const sourceLine = script.lines[index];
  const line = structuredClone(sourceLine);

  const takes: Array<{ take: any; row: any }> = [];
  const takeIds = new Set<string>();
  const choiceRows: any[] = [];
  for (const row of audioRows) {
    if (!row || typeof row.key !== 'string' || row.owner !== owner) continue;
    if (row.key.startsWith(STRUCTURE_TAKE_PREFIX)) {
      const take = parseTakeKeyOrThrow(row.key);
      if (take.line === index) {
        if (takeIds.has(take.id)) throw Error('保存済みのテイク情報が不正です。');
        takeIds.add(take.id);
        takes.push({ take, row });
      }
    } else if (row.key.startsWith(STRUCTURE_CHOICE_PREFIX)) {
      const lineNumber = parseChoiceLineOrThrow(row.key);
      if (lineNumber === index) choiceRows.push(row);
    }
  }
  // Notes can appear before takes in the input; collect after takeIds is complete.
  const noteRows: Array<{ takeId: string; row: any }> = [];
  for (const row of audioRows) {
    if (!row || row.owner !== owner || typeof row.key !== 'string') continue;
    if (!row.key.startsWith(STRUCTURE_NOTE_PREFIX)) continue;
    const takeId = row.key.slice(STRUCTURE_NOTE_PREFIX.length);
    if (takeId && takeIds.has(takeId)) noteRows.push({ takeId, row });
  }

  if (choiceRows.length > 1) throw Error('保存済みの採用情報が不正です。');
  const archivedRows: Array<{ owner: string; key: string; data: ArrayBuffer }> = [];
  if (choiceRows.length === 1) {
    const choiceId = decodeText(cloneBytes(choiceRows[0].data));
    if (!takeIds.has(choiceId)) throw Error('保存済みの採用情報が不正です。');
    archivedRows.push({ owner, key: STRUCTURE_CHOICE_PREFIX + index, data: cloneBytes(choiceRows[0].data) });
  }
  for (const { row } of takes) {
    archivedRows.push({ owner, key: row.key, data: cloneBytes(row.data) });
  }
  for (const { takeId, row } of noteRows) {
    archivedRows.push({ owner, key: STRUCTURE_NOTE_PREFIX + takeId, data: cloneBytes(row.data) });
  }
  archivedRows.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

  const lineId = typeof line.lineId === 'string' && line.lineId.trim() ? line.lineId : undefined;
  const prev = index > 0 ? script.lines[index - 1] : undefined;
  const next = index + 1 < script.lines.length ? script.lines[index + 1] : undefined;
  const prevLineId = isObject(prev) && typeof prev.lineId === 'string' && prev.lineId.trim() ? prev.lineId : undefined;
  const nextLineId = isObject(next) && typeof next.lineId === 'string' && next.lineId.trim() ? next.lineId : undefined;

  const transferred = previewLineTrashTransfers(line, decision, next) ?? { transferredCast: [], transferredCg: false };
  const { transferredCast, transferredCg } = transferred;
  const transferredBackdrop = 'transferredBackdrop' in transferred ? transferred.transferredBackdrop : undefined;

  // A line within a CG range of another line; remember whose it was.
  const holderAt = script.lines.findIndex((l: any, i: number) => i < index && isObject(l) && isObject(l.art)
    && l.art.endLine >= index + 1 && typeof l.lineId === 'string' && !!l.lineId.trim());
  const holder = holderAt < 0 ? undefined : script.lines[holderAt];

  const idAt = (i: number): string | undefined => {
    const id = script.lines[i]?.lineId;
    return typeof id === 'string' && id.trim() ? id : undefined;
  };
  // The first line of a CG: which lines it covers, and the one after them.
  const artEnd = isObject(line.art) && !transferredCg && lineId !== undefined ? Math.max(index + 1, Number(line.art.endLine) || 0) : 0;
  const until = idAt(artEnd), before = idAt(index - 1);
  // The other lines there were: one of them in between later has been moved there, not written for it.
  const others = artEnd > index + 1 ? script.lines.flatMap((_: any, i: number) => (i < index || i >= artEnd ? idAt(i) ?? [] : [])) : [];

  const metadata: LineTrashMetadata = {
    owner,
    index,
    speaker: sourceLine.speaker,
    text: sourceLine.text,
    line,
    ...(lineId !== undefined ? { lineId } : {}),
    ...(prevLineId !== undefined ? { prevLineId } : {}),
    ...(nextLineId !== undefined ? { nextLineId } : {}),
    ...(normalizedDecision
      ? {
          transferredCast: [...transferredCast],
          transferredCg,
          ...(transferredBackdrop !== undefined ? { transferredBackdrop } : {}),
          ...(transferredBackdrop === true && nextLineId ? { backdropTransferProof: PROOF } : {}),
        }
      : {}),
    ...(holder ? { closedCg: { lineId: holder.lineId, asset: String(holder.art.asset ?? ''), span: index - holderAt, after: prevLineId ?? holder.lineId } } : {}),
    ...(artEnd ? { heldCg: { lines: script.lines.slice(index, artEnd).flatMap((_: any, i: number) => idAt(index + i) ?? []), ...(until ? { until } : {}), ...(before ? { before } : {}), ...(others.length ? { others } : {}) } } : {}),
    takeCount: takes.length,
    memoCount: noteRows.length,
  };
  return { metadata, audioRows: archivedRows };
}

/**
 * Lines already in the trash when the first line of a CG goes there are no new ones when they
 * come back. (Those of the CG itself are added to `heldCg.lines` as they return.)
 */
export function knowTrashedLines(record: LineTrashRecord, trashed: ReadonlyArray<Pick<LineTrashRecord, 'lineId'>>): LineTrashRecord {
  const held = record.heldCg;
  if (!held) return record;
  const others = new Set(held.others);
  for (const { lineId } of trashed) if (lineId && !held.lines.includes(lineId)) others.add(lineId);
  return others.size ? { ...record, heldCg: { ...held, others: [...others] } } : record;
}

/** Last line (1-based) of a CG whose first line returns to `slot`, by the lines it covered. */
function heldCgEnd(lines: any[], slot: number, held: NonNullable<LineTrashRecord['heldCg']>, legacyPrev?: string): number {
  const own = new Set(held.lines), others = new Set(held.others);
  // What was added in between counts, as long as it is certain where the range ended.
  const bounded = held.until === undefined || lines.some((l, i) => i > slot && l?.lineId === held.until);
  // Lines right after the first one are only its own when it is back behind the line
  // it followed. Put somewhere else, it must not reach over what lies between.
  // Old records lack held.before, but already store the original left neighbor.
  const before = held.before ?? legacyPrev;
  const home = before === undefined ? slot === 0 && held.until !== undefined : slot > 0 && lines[slot - 1]?.lineId === before;
  let end = slot + 1;
  for (let i = slot + 1; i < lines.length && lines[i]?.lineId !== held.until; i += 1) {
    if (own.has(lines[i]?.lineId)) end = i + 1;
    else if (!bounded || !home || others.has(lines[i]?.lineId)) break;
  }
  return end;
}

function buildLineIdIndex(script: any): Map<string, number> | undefined {
  if (!script || !Array.isArray(script.lines)) return undefined;
  const map = new Map<string, number>();
  for (let i = 0; i < script.lines.length; i += 1) {
    const line = script.lines[i];
    if (!isObject(line) || typeof line.lineId !== 'string' || !line.lineId.trim()) continue;
    if (!map.has(line.lineId)) map.set(line.lineId, i);
  }
  return map;
}

function suggestFromIndex(
  record: Pick<LineTrashRecord, 'prevLineId' | 'nextLineId'>,
  index: Map<string, number>,
  lineCount: number,
): number | undefined {
  if (typeof record.nextLineId === 'string' && index.has(record.nextLineId)) {
    return index.get(record.nextLineId);
  }
  if (typeof record.prevLineId === 'string' && index.has(record.prevLineId)) {
    const prev = index.get(record.prevLineId)!;
    return Math.min(prev + 1, Math.max(0, lineCount));
  }
  return undefined;
}

/** Suggest a 0-based insertion slot from the archived adjacent line IDs. */
export function suggestDeletedLineIndex(
  record: Pick<LineTrashRecord, 'prevLineId' | 'nextLineId'>,
  script?: any,
): number | undefined {
  const index = buildLineIdIndex(script);
  if (!index) return undefined;
  return suggestFromIndex(record, index, script.lines.length);
}

function newLineId(used: Set<string>, makeId: () => string): string {
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const raw = makeId();
    if (typeof raw !== 'string' || !raw.trim()) continue;
    const candidate = raw.startsWith('line-') ? raw : `line-${raw}`;
    if (!used.has(candidate)) {
      used.add(candidate);
      return candidate;
    }
  }
  throw Error('復元する行の行IDを生成できませんでした。');
}

function newTakeId(used: Set<string>, makeId: () => string): string {
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const candidate = makeId();
    if (typeof candidate === 'string' && candidate.trim() && !used.has(candidate)) {
      used.add(candidate);
      return candidate;
    }
  }
  throw Error('復元するテイクIDを生成できませんでした。');
}

function validateRestoredScriptLine(script: any, index: number): void {
  const line = script.lines[index];
  const count = script.lines.length;
  if (!isObject(line) || typeof line.speaker !== 'string'
    || !hasOwn(script.cast, line.speaker) || typeof line.text !== 'string') {
    throw Error(`${index + 1}行目の話者または本文を確認してください。`);
  }
  if (line.audioParts !== undefined && !validStringList(line.audioParts)) {
    throw Error(`${index + 1}行目の音声参照が不正です。`);
  }
  for (const [field, label] of [['enter', '登場'], ['exit', '退場']] as const) {
    const cues = line[field];
    if (cues === undefined) continue;
    if (!Array.isArray(cues) || cues.some((id: unknown) => typeof id !== 'string' || !hasOwn(script.cast, id))) {
      throw Error(`${index + 1}行目の${label}指定を確認してください。`);
    }
  }
  if (line.replace !== undefined) {
    if (!isObject(line.replace)) throw Error(`${index + 1}行目の交代指定を確認してください。`);
    for (const [from, to] of Object.entries(line.replace)) {
      const source = script.cast[from];
      const target = typeof to === 'string' ? script.cast[to] : undefined;
      const slotsComparable = Number.isInteger(source?.slot) && Number.isInteger(target?.slot);
      if (typeof to !== 'string' || !source || !target || from === to
        || (slotsComparable && (source.slot <= 0 || source.slot !== target.slot))) {
        throw Error(`${index + 1}行目の交代指定を確認してください。`);
      }
    }
  }
  const enterAnimIssue = castAnimSpecIssue(line.enterAnim, '登場', `${index + 1}行目の`);
  if (enterAnimIssue) throw Error(enterAnimIssue);
  const exitAnimIssue = castAnimSpecIssue(line.exitAnim, '退場', `${index + 1}行目の`);
  if (exitAnimIssue) throw Error(exitAnimIssue);
  const replaceAnimIssue = replaceAnimSpecIssue(line.replaceAnim, `${index + 1}行目の`);
  if (replaceAnimIssue) throw Error(replaceAnimIssue);
  const afterIssue = afterCastIssue(script.cast, line.afterCast, `${index + 1}行目の`);
  if (afterIssue) throw Error(afterIssue);
  if (line.reaction !== undefined) {
    if (!isObject(line.reaction)) throw Error(`${index + 1}行目のリアクションが不正です。`);
    for (const [id, emotion] of Object.entries(line.reaction)) {
      const actor = script.cast[id];
      const expressions = actor?.expressions;
      if (!hasOwn(script.cast, id) || typeof emotion !== 'string' || !emotion.trim()
        || !isObject(expressions) || typeof expressions[emotion] !== 'string' || !expressions[emotion].trim()) {
        throw Error(`${index + 1}行目のリアクションが不正です。`);
      }
    }
  }
  const lookIssue = lineAppearanceIssue(script, line, index);
  if (lookIssue) throw Error(lookIssue);
  let previousArtEnd = -1;
  for (const [i, item] of script.lines.entries()) {
    if (!isObject(item) || item.art === undefined) continue;
    const art = item.art;
    if (!isObject(art) || typeof art.asset !== 'string' || !art.asset.trim()) {
      throw Error(`${i + 1}行目のCG表示範囲が不正です。`);
    }
    if (art.endLine !== undefined
      && (!Number.isSafeInteger(art.endLine) || art.endLine < i + 1 || art.endLine > count)) {
      throw Error(`${i + 1}行目のCG表示範囲が不正です。`);
    }
    if (i <= previousArtEnd) throw Error('CGの表示範囲が重なっています。');
    previousArtEnd = art.endLine === undefined ? i : art.endLine - 1;
  }
  const issue = scriptEditIssue(script);
  if (issue) throw Error(issue);
}

function dropBackdropCue(line: any, field: 'start' | 'end'): void {
  const { [field]: _dropped, ...rest } = line.backdrop;
  if (Object.keys(rest).length) line.backdrop = rest;
  else delete line.backdrop;
}

/**
 * Pure restore planner. `slot` is a 0-based insertion index into the current
 * `script`; returned audioRows are the full post-insert rows for that script.
 */
export function planLineTrashRestore(
  owner: string,
  record: Pick<LineTrashRecord, 'index' | 'line' | 'lineId'> & Partial<LineTrashRecord>,
  archivedRows: Array<{ owner?: string; key: string; data: ArrayBuffer }>,
  script: any,
  slot: number,
  audioRows: any[],
  makeId: () => string = () => uuid(),
  /** Other lines still in the trash; a cue may have been handed to one of them. */
  siblings: ReadonlyArray<LineTrashRecord> = [],
): LineTrashRestorePlan {
  assertOwner(owner);
  if (!isObject(script) || !Array.isArray(script.lines) || !script.lines.length) {
    throw Error('台本がありません。');
  }
  if (!isObject(script.cast)) throw Error('台本の配役がありません。');
  const count = script.lines.length;
  if (!Number.isInteger(slot) || slot < 0 || slot > count) {
    throw Error('挿入位置が不正です。');
  }
  if (!Array.isArray(audioRows)) throw Error('音声情報が不正です。');
  if (!Array.isArray(archivedRows)) throw Error('行のごみ箱の音声情報が不正です。');
  if (!record || !Number.isInteger(record.index) || record.index < 0 || record.index > MAX_ARCHIVED_LINE_INDEX || !isObject(record.line)) {
    throw Error('行のごみ箱の情報が不正です。');
  }
  if (record.transferredCast !== undefined) {
    if (!Array.isArray(record.transferredCast)
      || record.transferredCast.some((field: unknown) =>
        field !== 'enter' && field !== 'exit' && field !== 'replace' && field !== 'afterCast')
      || new Set(record.transferredCast).size !== record.transferredCast.length) {
      throw Error('行のごみ箱の情報が不正です。');
    }
  }
  if (record.transferredCg !== undefined && typeof record.transferredCg !== 'boolean') {
    throw Error('行のごみ箱の情報が不正です。');
  }
  if (record.transferredBackdrop !== undefined && typeof record.transferredBackdrop !== 'boolean') {
    throw Error('行のごみ箱の情報が不正です。');
  }
  if (record.backdropTransferProof !== undefined && (
    record.backdropTransferProof !== PROOF ||
    record.transferredBackdrop !== true || typeof record.nextLineId !== 'string' || !record.nextLineId.trim()
  )) throw Error('行のごみ箱の背景引き継ぎ情報が不正です。');
  const sourceLine = record.line;
  if (typeof sourceLine.speaker !== 'string' || typeof sourceLine.text !== 'string') {
    throw Error('行のごみ箱の情報が不正です。');
  }

  // Parse and validate archived audio bytes before planning/mutating anything.
  const takes: Array<{ take: any; row: any }> = [];
  const seenTakeIds = new Set<string>();
  const choices: Array<{ takeId: string }> = [];
  const notes: Array<{ takeId: string; row: any }> = [];
  for (const row of archivedRows) {
    if (!row || typeof row.key !== 'string') throw Error('行のごみ箱の音声情報が不正です。');
    if (row.owner !== undefined && row.owner !== owner) throw Error('行のごみ箱の音声情報が不正です。');
    if (row.key.startsWith(STRUCTURE_TAKE_PREFIX)) {
      const take = parseTakeKeyOrThrow(row.key);
      if (take.line !== record.index || seenTakeIds.has(take.id)) {
        throw Error('行のごみ箱の音声情報が不正です。');
      }
      seenTakeIds.add(take.id);
      takes.push({ take, row });
    } else if (row.key.startsWith(STRUCTURE_CHOICE_PREFIX)) {
      const lineNumber = parseChoiceLineOrThrow(row.key);
      if (lineNumber !== record.index || choices.length) throw Error('行のごみ箱の音声情報が不正です。');
      choices.push({ takeId: decodeText(cloneBytes(row.data)) });
    } else if (row.key.startsWith(STRUCTURE_NOTE_PREFIX)) {
      const takeId = row.key.slice(STRUCTURE_NOTE_PREFIX.length);
      if (!takeId) throw Error('行のごみ箱の音声情報が不正です。');
      notes.push({ takeId, row });
    } else {
      throw Error('行のごみ箱の音声情報が不正です。');
    }
  }
  for (const choice of choices) {
    if (!seenTakeIds.has(choice.takeId)) throw Error('行のごみ箱の音声情報が不正です。');
  }
  for (const note of notes) {
    if (!seenTakeIds.has(note.takeId)) throw Error('行のごみ箱の音声情報が不正です。');
  }

  // Use planStructure insert for structural remapping (book, CG, sounds).
  const before = slot < count;
  const anchor = before ? slot : count - 1;
  const nextScript = planStructure(script, anchor, {
    kind: 'insert', before, speaker: sourceLine.speaker, text: sourceLine.text,
  });

  // Restore full archived line content with collision-safe identity.
  const restoredLine = structuredClone(sourceLine);
  const usedLineIds = new Set<string>();
  for (const line of script.lines) {
    if (isObject(line) && typeof line.lineId === 'string' && line.lineId.trim()) usedLineIds.add(line.lineId);
  }
  let lineId: string;
  if (typeof restoredLine.lineId === 'string' && restoredLine.lineId.trim() && !usedLineIds.has(restoredLine.lineId)) {
    lineId = restoredLine.lineId;
    usedLineIds.add(lineId);
  } else {
    lineId = newLineId(usedLineIds, makeId);
  }
  restoredLine.lineId = lineId;

  // Never duplicate or take back effects transferred to the original following
  // line. New records list the exact transferred keys, so this still holds when
  // that holder was edited or removed. Legacy records (no recorded keys) keep
  // the holder-match heuristic.
  const recordedCast = Array.isArray(record.transferredCast)
    ? new Set(record.transferredCast)
    : undefined;
  const transferredCg = record.transferredCg === true;
  const transferredLine = typeof record.nextLineId === 'string'
    ? script.lines.find((line: any) => isObject(line) && line.lineId === record.nextLineId)
    : undefined;
  const effectHolder = isObject(transferredLine) ? transferredLine : (slot < count ? script.lines[slot] : undefined);
  const castAnimPair = { enter: 'enterAnim', exit: 'exitAnim', replace: 'replaceAnim' } as const;
  const clearTransferredField = (field: 'enter' | 'exit' | 'replace' | 'afterCast') => {
    delete restoredLine[field];
    if (field !== 'afterCast') delete restoredLine[castAnimPair[field]];
  };
  if (isObject(effectHolder)) {
    for (const field of ['enter', 'exit', 'replace', 'afterCast'] as const) {
      if (restoredLine[field] === undefined) continue;
      const moved = recordedCast !== undefined
        ? recordedCast.has(field)
        : effectHolder[field] !== undefined && sameValue(restoredLine[field], effectHolder[field]);
      if (moved) clearTransferredField(field);
    }
  } else if (isObject(restoredLine) && recordedCast !== undefined) {
    for (const field of ['enter', 'exit', 'replace', 'afterCast'] as const) {
      if (restoredLine[field] !== undefined && recordedCast.has(field)) clearTransferredField(field);
    }
  }
  // An old true flag, even with an exact value match, is not provenance:
  // 6.4.0 also wrote it if the holder already had an independent, identical cue.
  // Preserve both cues when ambiguous rather than silently removing authored data.
  let updatedTrash: LineTrashRecord[] = [];
  const inTrashNow = () => siblings.filter((r) => r.owner === owner).map((r) => updatedTrash.find((u) => u.id === r.id) ?? r);
  const keep = (row: LineTrashRecord) => { updatedTrash = [...updatedTrash.filter((r) => r.id !== row.id), row]; };
  if (record.backdropTransferProof === PROOF && isObject(restoredLine.backdrop)) {
    // If the holder was deleted as well, follow its own record to wherever the
    // cue went; otherwise bringing both lines back would leave it in each.
    const key = restoredLine.backdrop.end ? 'end' : 'start';
    const moved = restoredLine.backdrop[key];
    const inTrash: LineTrashRecord[] = [];
    let holderId = record.nextLineId;
    for (;;) {
      const holderAt = nextScript.lines.findIndex((line: any) => isObject(line) && line.lineId === holderId);
      if (holderAt >= 0) {
        const holder = nextScript.lines[holderAt];
        if (sameValue(holder.backdrop?.start, moved)) {
          // Like moving a line: wherever it returns to, each line has its own cues again.
          dropBackdropCue(holder, 'start');
        }
        break;
      }
      const found = siblings
        .filter((r) => r.owner === owner && r.lineId === holderId && !inTrash.some((x) => x.id === r.id))
        .sort((a, b) => b.created - a.created)[0];
      if (!found || !sameValue(found.line?.backdrop?.start, moved)) break;
      const edited = structuredClone(found);
      const passedOn = edited.backdropTransferProof === PROOF && !edited.line.backdrop.end;
      dropBackdropCue(edited.line, 'start');
      if (passedOn || !edited.line.backdrop) {
        delete edited.transferredBackdrop;
        delete edited.backdropTransferProof;
      }
      inTrash.push(edited);
      if (!passedOn) break;
      holderId = found.nextLineId;
    }
    updatedTrash = inTrash;
  }
  if (isObject(restoredLine.art)) {
    const art = restoredLine.art;
    let keepArt = !transferredCg;
    // Guessing by the picture's name is only for records that did not note it.
    const guess = record.transferredCg === undefined;
    if (keepArt && guess && isObject(effectHolder) && isObject(effectHolder.art) && effectHolder.art.asset === art.asset) {
      keepArt = false;
    }
    if (keepArt && guess) {
      const followingAfter = slot + 1 < nextScript.lines.length ? nextScript.lines[slot + 1] : undefined;
      if (isObject(followingAfter) && isObject(followingAfter.art) && followingAfter.art.asset === art.asset) {
        keepArt = false;
      }
    }
    if (keepArt) {
      const newNumber = slot + 1;
      const newCount = count + 1;
      const originalArt = isObject(sourceLine.art) ? sourceLine.art : art;
      const span = Number.isSafeInteger(originalArt.endLine)
        ? Math.max(0, originalArt.endLine - (record.index + 1))
        : 0;
      const held = record.heldCg;
      // Up to 6.4.8 no list of covered line IDs was kept. Do not copy its
      // old numeric length onto unrelated lines at a different restore slot.
      const left = slot > 0 ? nextScript.lines[slot - 1]?.lineId : undefined;
      const right = nextScript.lines[slot + 1]?.lineId;
      const oldHome = record.prevLineId && nextScript.lines.some((l: any) => l?.lineId === record.prevLineId)
        ? record.prevLineId === left
        : record.nextLineId ? record.nextLineId === right && (record.prevLineId !== undefined || slot === 0)
        : slot === record.index;
      const end = held ? heldCgEnd(nextScript.lines, slot, held, record.prevLineId)
        : oldHome ? Math.min(newCount, newNumber + span) : newNumber;
      for (let i = 0; i < nextScript.lines.length; i += 1) {
        if (i === slot) continue;
        const otherLine = nextScript.lines[i];
        if (!isObject(otherLine) || !isObject(otherLine.art)) continue;
        const otherStart = i + 1;
        const otherEnd = Number.isSafeInteger(otherLine.art.endLine) ? otherLine.art.endLine : otherStart;
        if (newNumber <= otherEnd && otherStart <= end) {
          // Restoring uses up the record, so refuse rather than lose the picture.
          // The numbers are those of the script as it is now.
          const from = i < slot ? otherStart : otherStart - 1;
          const heldTo = script.lines[from - 1].art.endLine;
          const range = Number.isSafeInteger(heldTo) && heldTo > from ? `${from}〜${heldTo}行目` : `${from}行目`;
          throw Error(`この行のCGが、${range}のCGと重なります。別の位置を選ぶか、そのCGの範囲を変えるか外してから復元してください。削除した行はごみ箱に残っています。`);
        }
      }
      if (Number.isSafeInteger(originalArt.endLine) || end > newNumber) restoredLine.art.endLine = end;
      else delete restoredLine.art.endLine;
      // Lines of it that were deleted later do not know yet whose they were.
      for (const r of held ? inTrashNow() : []) {
        if (r.closedCg || isObject(r.line?.art) || !r.lineId || !held!.lines.includes(r.lineId)) continue;
        keep({ ...r, closedCg: { lineId, asset: String(art.asset ?? ''), span: 1, after: lineId } });
      }
    }
    if (!keepArt) delete restoredLine.art;
  }
  if (transferredCg && record.nextLineId) {
    // The picture went on to the next line; so do the lines that belonged to it.
    const rows = inTrashNow();
    const ancestors = cgTransferParents({ ...record, owner }, rows);
    for (const r of rows) if (r.closedCg && (r.closedCg.lineId === record.lineId
      || (r.closedCg.asset === record.line.art?.asset && ancestors.has(r.closedCg.lineId)))) {
      keep({ ...r, closedCg: { ...r.closedCg, lineId: record.nextLineId } });
    }
  }
  // Put back right after the end of the CG range it was in, a line belongs to it again.
  // (Within the range it does so anyway.)
  const closed = record.closedCg;
  if (isObject(closed) && !isObject(restoredLine.art)) {
    let holderId = closed.lineId;
    for (const passed = new Set<string>(); !passed.has(holderId);) {
      passed.add(holderId);
      const at = script.lines.findIndex((l: any) => isObject(l) && l.lineId === holderId);
      if (at >= 0) {
        const art = script.lines[at].art;
        const last = isObject(art) && Number.isSafeInteger(art.endLine) ? art.endLine : at + 1;
        // Records of 6.4.7 do not say whether the author has set the picture anew.
        if (!isObject(art) || art.asset !== closed.asset || slot !== last || !(closed.after || last - at === closed.span)) break;
        let end = last + 1;
        // Records of 6.4.8 name the lines that came back before this one.
        for (const id of closed.tail ?? []) {
          const follower = nextScript.lines[end];
          if (!isObject(follower) || follower.lineId !== id || isObject(follower.art)) break;
          end += 1;
        }
        nextScript.lines[at].art.endLine = end;
        break;
      }
      const first = inTrashNow().find((r) => r.lineId === holderId);
      if (first?.transferredCg && first.nextLineId) holderId = first.nextLineId;
      else if (first?.heldCg && first.line?.art?.asset === closed.asset) {
        // The first line is still in the trash and will look for this one.
        keep({ ...first, heldCg: { ...first.heldCg, lines: [...new Set([...first.heldCg.lines, lineId])] } });
      }
    }
  }
  nextScript.lines[slot] = restoredLine;
  validateRestoredScriptLine(nextScript, slot);

  // Shift existing audio rows exactly like a structural insert, then restore
  // archived takes/choice/memos into the insertion slot.
  const shifted = planStructureAudioRows(audioRows, count, { kind: 'insert', position: slot }, owner);
  const resultRows: StructureAudioRow[] = shifted.afterRows.map((row) => ({
    owner: row.owner, key: row.key, data: row.data,
  }));
  const keys = new Set(resultRows.map((row) => row.key));
  const usedTakeIds = new Set<string>();
  for (const row of resultRows) {
    if (!row.key.startsWith(STRUCTURE_TAKE_PREFIX)) continue;
    usedTakeIds.add(parseTakeKeyOrThrow(row.key).id);
  }
  const idMap = new Map<string, string>();
  const additions: StructureAudioRow[] = [];
  for (const { take, row } of takes) {
    let nextId = take.id;
    if (usedTakeIds.has(nextId)) nextId = newTakeId(usedTakeIds, makeId);
    else usedTakeIds.add(nextId);
    idMap.set(take.id, nextId);
    const nextTake = { ...take, line: slot, id: nextId };
    const key = STRUCTURE_TAKE_PREFIX + JSON.stringify(nextTake);
    if (keys.has(key)) throw Error('保存先の音声情報が重複しています。');
    keys.add(key);
    additions.push({ owner, key, data: cloneBytes(row.data) });
  }
  for (const choice of choices) {
    const nextId = idMap.get(choice.takeId);
    if (!nextId) throw Error('行のごみ箱の音声情報が不正です。');
    const key = STRUCTURE_CHOICE_PREFIX + slot;
    if (keys.has(key)) throw Error('保存先の音声情報が重複しています。');
    keys.add(key);
    additions.push({ owner, key, data: encodeText(nextId) });
  }
  for (const note of notes) {
    const nextId = idMap.get(note.takeId);
    if (!nextId) throw Error('行のごみ箱の音声情報が不正です。');
    const key = STRUCTURE_NOTE_PREFIX + nextId;
    if (keys.has(key)) throw Error('保存先の音声情報が重複しています。');
    keys.add(key);
    additions.push({ owner, key, data: cloneBytes(note.row.data) });
  }
  const allRows = [...resultRows, ...additions]
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  validateStructureAudioRows(allRows, count + 1);
  return { script: nextScript, audioRows: allRows, ...(updatedTrash.length ? { trash: updatedTrash } : {}) };
}

/**
 * Archive one deleted script line inside the caller's store transaction.
 * Returns the trash record id.
 */
export async function archiveDeletedLine(
  owner: string,
  script: any,
  index: number,
  audioRows: any[],
  decision?: LineTrashDeleteDecision,
): Promise<string> {
  const plan = planLineTrashArchive(owner, script, index, audioRows, decision);
  return db.transaction('rw', db.lineTrash, db.lineTrashAudio, async () => {
    let id = '';
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const candidate = uuid();
      if (!(await db.lineTrash.get(candidate))) {
        id = candidate;
        break;
      }
    }
    if (!id) throw Error('行のごみ箱IDを生成できませんでした。');
    const trashed = plan.metadata.heldCg ? await db.lineTrash.where('owner').equals(owner).toArray() : [];
    const record = knowTrashedLines({ ...plan.metadata, id, created: Date.now() }, trashed);
    await db.lineTrash.add(record);
    if (plan.audioRows.length) {
      await db.lineTrashAudio.bulkAdd(plan.audioRows.map((row) => ({
        trashId: id, owner: row.owner, key: row.key, data: row.data,
      })));
    }
    return id;
  });
}

export async function listDeletedLines(owner: string, script?: any): Promise<LineTrashSummary[]> {
  assertOwner(owner);
  const records = await db.lineTrash.where('owner').equals(owner).toArray();
  records.sort((a, b) => (b.created - a.created) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const index = script !== undefined ? buildLineIdIndex(script) : undefined;
  const lineCount = Array.isArray(script?.lines) ? script.lines.length : 0;
  return records.map((record) => {
    const item: LineTrashSummary = {
      id: record.id,
      index: record.index,
      speaker: record.speaker,
      text: record.text,
      created: record.created,
      takeCount: record.takeCount ?? 0,
      memoCount: record.memoCount ?? 0,
      ...(record.transferredBackdrop === true && !record.backdropTransferProof ? { backdropUnverified: true } : {}),
    };
    if (index) {
      const suggested = suggestFromIndex(record, index, lineCount);
      if (suggested !== undefined) item.suggestedIndex = suggested;
    }
    return item;
  });
}

/**
 * Restore a trashed line into the 0-based insertion slot of the current
 * script and audio rows, then remove the trash record on success.
 */
export async function restoreDeletedLine(
  owner: string,
  id: string,
  script: any,
  index: number,
  audioRows: any[],
  mode: 'restore' | 'undo' = 'restore',
): Promise<{ script: any; audioRows: any[] }> {
  assertOwner(owner);
  if (typeof id !== 'string' || !id) throw Error('行のごみ箱が見つかりません。');
  // The store transaction must include db.assets (see caller contract).
  return db.transaction('rw', [db.lineTrash, db.lineTrashAudio, db.assets], async () => {
    const record = await db.lineTrash.get(id);
    if (!record || record.owner !== owner) throw Error('行のごみ箱が見つかりません。');
    const archivedRows = await db.lineTrashAudio.where('trashId').equals(id).toArray();
    if (!isObject(script) || !isObject(script.cast)) throw Error('台本の配役がありません。');
    const assets = await db.assets.where('cartridgeId').equals(owner).toArray();
    const mimes = new Map(assets.map((asset) => [asset.name, asset.mime]));
    validateArchivedLineReferences({
      line: record.line,
      cast: script.cast,
      mimeOf: (name) => mimes.get(name),
      allowFallback: allowArchivedAssetFallback(script),
    });
    // Decode adopted takes before anything is consumed. Any failure below
    // throws inside the transaction, leaving the trash record untouched.
    await Dexie.waitFor(verifyProduction(archivedRows, record.index + 1));
    const siblings = (await db.lineTrash.where('owner').equals(owner).toArray()).filter((r) => r.id !== id);
    const plan = planLineTrashRestore(owner, record, archivedRows, script, index, audioRows, undefined, siblings);
    if (plan.trash) {
      // Undo replaces the script with the pre-delete snapshot. CG handoffs
      // made by a manual restore did not occur in that snapshot.
      const old = mode === 'undo' ? new Map(siblings.map((r) => [r.id, r])) : null;
      for (const changed of plan.trash) {
        const previous = old?.get(changed.id);
        if (!previous) continue;
        if (previous.closedCg) changed.closedCg = previous.closedCg; else delete changed.closedCg;
        if (previous.heldCg) changed.heldCg = previous.heldCg; else delete changed.heldCg;
      }
      await db.lineTrash.bulkPut(plan.trash);
    }
    await db.lineTrashAudio.where('trashId').equals(id).delete();
    await db.lineTrash.delete(id);
    return plan;
  });
}

/**
 * A cue handed on through `gone` has moved past it. Once that record is emptied
 * the lines before it must point to where the cue went.
 */
function cgTransferParents(gone: Partial<LineTrashRecord>, siblings: ReadonlyArray<LineTrashRecord>): Set<string> {
  const found = new Set<string>();
  const asset = gone.line?.art?.asset;
  if (!gone.transferredCg || !gone.lineId || !asset) return found;
  const parents = new Map<string, string[]>();
  const count = new Map<string, number>();
  for (const r of siblings) {
    if (r.owner !== gone.owner || !r.lineId || r.id === gone.id) continue;
    count.set(r.lineId, (count.get(r.lineId) ?? 0) + 1);
    if (!r.nextLineId || !r.transferredCg || r.line?.art?.asset !== asset) continue;
    const list = parents.get(r.nextLineId) ?? [];
    list.push(r.lineId);
    parents.set(r.nextLineId, list);
  }
  const todo = [gone.lineId];
  const seen = new Set(todo);
  while (todo.length) {
    for (const id of parents.get(todo.pop()!) ?? []) {
      if (seen.has(id) || count.get(id) !== 1) continue;
      found.add(id); seen.add(id); todo.push(id);
    }
  }
  return found;
}

export function relinkPurgedLine(gone: LineTrashRecord, siblings: ReadonlyArray<LineTrashRecord>): LineTrashRecord[] {
  const cue = gone.backdropTransferProof === PROOF && !gone.line?.backdrop?.end ? gone.line?.backdrop?.start : undefined;
  const ancestors = cgTransferParents(gone, siblings);
  return siblings.flatMap((r) => {
    if (r.id === gone.id || r.owner !== gone.owner) return [];
    let next = r;
    if (cue && r.backdropTransferProof === PROOF && r.nextLineId === gone.lineId
      && sameValue(r.line?.backdrop?.end ?? r.line?.backdrop?.start, cue)) next = { ...next, nextLineId: gone.nextLineId };
    // The same for a CG that went on to the next line.
    if (gone.transferredCg && gone.nextLineId && r.closedCg && (r.closedCg.lineId === gone.lineId
      || (r.closedCg.asset === gone.line?.art?.asset && ancestors.has(r.closedCg.lineId)))) {
      next = { ...next, closedCg: { ...r.closedCg, lineId: gone.nextLineId } };
    }
    return next === r ? [] : [next];
  });
}

/**
 * The author changed the start cue of `lineId`: from now on it is theirs, even
 * if it is set to the same value again. Call inside a transaction on lineTrash.
 */
export async function claimBackdropCue(owner: string, lineId: string): Promise<void> {
  await db.lineTrash.where('owner').equals(owner)
    .filter((r) => r.nextLineId === lineId && r.backdropTransferProof === PROOF)
    .modify((r) => { r.transferredBackdrop = false; delete r.backdropTransferProof; });
}

export async function purgeDeletedLine(owner: string, id: string): Promise<void> {
  assertOwner(owner);
  if (typeof id !== 'string' || !id) throw Error('行のごみ箱が見つかりません。');
  await db.transaction('rw', db.lineTrash, db.lineTrashAudio, async () => {
    const record = await db.lineTrash.get(id);
    if (!record || record.owner !== owner) throw Error('行のごみ箱が見つかりません。');
    await db.lineTrash.bulkPut(relinkPurgedLine(record, await db.lineTrash.where('owner').equals(owner).toArray()));
    await db.lineTrashAudio.where('trashId').equals(id).delete();
    await db.lineTrash.delete(id);
  });
}
