import { sameValue } from './scriptPersist.ts';
import { moveLineIndex } from './structureMove.ts';

/**
 * Pure helpers for persisting script-line insertion/deletion/move and for
 * session-only structural undo/redo. No UI or database access lives here.
 *
 * [API contract for store/history agents — line move]
 * - StructureChange includes `{ kind: 'move'; index: number; to: number }`,
 *   with zero-based `index` and FINAL zero-based `to` matching the
 *   StructureOp accepted by planStructure (structurePlan.ts).
 * - planStructureAudioRows(rows, lineCount, change, owner) keeps the same
 *   lineCount for a move, remaps every take.line and choice:<line> key by line
 *   identity (deleting old keys and putting preserved bytes under new keys),
 *   leaves note:<takeId>, non-structural rows and input rows untouched, and
 *   validates the result. index===to produces no deletes/puts.
 * - applyStructureAudioChange(state, change) remaps takes (including detached
 *   and temporary takes), choices, detachedChoices, staleLines and structural
 *   saved keys; notes and temporary buffers are keyed by take id and stay
 *   attached. Removed-take cleanup is delete-only.
 * - remapStructureCursor(value, change, newLineCount) follows line identity:
 *   cursor on the moved line goes to `to`, crossed lines shift by one, then
 *   clamps to the new range.
 * - Store/history integration (not in this core file): changeScriptStructure
 *   and inferStructureChange (structureHistory.ts, owned by the history agent)
 *   must accept {kind:'move', to} and infer {kind:'move', index, to} after
 *   verifying the lines were reordered from index to to. ttsClient already
 *   delegates live updates to applyStructureAudioChange, so passing the same
 *   change remaps live state and undo snapshots consistently.
 */

/** Bounded structural undo/redo history. Oldest entries are discarded. */
export const STRUCTURE_HISTORY_LIMIT = 20;

export interface StructureAudioTake {
  id: string;
  line: number;
  voice: string;
  text: string;
  seed: number;
  seconds: number;
  createdAt?: number;
}

export interface StructureAudioSnapshot {
  takes: StructureAudioTake[];
  choices: Map<number, string>;
  detachedChoices: Map<number, string>;
  staleLines: Set<number>;
  notes: Map<string, string>;
  saved: Set<string>;
  temporary: Map<string, ArrayBuffer>;
  persistedChoices?: Map<number, string>;
  persistedNotes?: Map<string, string>;
}

export interface StructureAudioState {
  takes: StructureAudioTake[];
  choices: Map<number, string>;
  detachedChoices: Map<number, string>;
  staleLines: Set<number>;
  notes: Map<string, string>;
  saved: Set<string>;
  temporary: Map<string, ArrayBuffer>;
  /** Last persisted choice/note baseline used to distinguish temporary edits from cross-tab changes. */
  persistedChoices?: Map<number, string>;
  persistedNotes?: Map<string, string>;
}

export interface StructureAudioRow {
  owner: string;
  key: string;
  data: ArrayBuffer;
}

export type StructureChange =
  | { kind: 'insert'; position: number; /** How many lines; one unless said. */ count?: number }
  | { kind: 'delete'; index: number }
  | { kind: 'move'; index: number; to: number }
  | { kind: 'dramatize'; index: number; count: number }
  | { kind: 'dramaBatch'; rows: Array<{ index: number; count: number }> };

export interface DramaBatchEdit {
  index: number;
  count: number;
}

export const STRUCTURE_TAKE_PREFIX = 'take:';
export const STRUCTURE_CHOICE_PREFIX = 'choice:';
export const STRUCTURE_NOTE_PREFIX = 'note:';

export function isStructureAudioKey(key: string): boolean {
  return key.startsWith(STRUCTURE_TAKE_PREFIX)
    || key.startsWith(STRUCTURE_CHOICE_PREFIX)
    || key.startsWith(STRUCTURE_NOTE_PREFIX);
}

function parseTakeKey(key: string): StructureAudioTake {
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
  return take as StructureAudioTake;
}

function parseChoiceKey(key: string): number {
  const match = /^choice:(0|[1-9]\d*)$/.exec(key);
  if (!match) throw Error('保存済みの採用情報が不正です。');
  return Number(match[1]);
}

function decodeText(data: ArrayBuffer): string {
  try {
    return new TextDecoder().decode(data);
  } catch {
    return '';
  }
}

function takeKey(take: StructureAudioTake): string {
  return STRUCTURE_TAKE_PREFIX + JSON.stringify(take);
}

function normalizeDramaBatchRows(rows: unknown): DramaBatchEdit[] {
  if (!Array.isArray(rows) || rows.length === 0) throw Error('一括分割の指定が不正です。');
  const seen = new Set<number>();
  const out: DramaBatchEdit[] = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      throw Error('一括分割の指定が不正です。');
    }
    const { index, count } = row as any;
    if (!Number.isInteger(index) || index < 0 || !Number.isInteger(count) || count < 1) {
      throw Error('一括分割の指定が不正です。');
    }
    if (seen.has(index)) throw Error('一括分割の指定が不正です。');
    seen.add(index);
    out.push({ index, count });
  }
  out.sort((a, b) => a.index - b.index);
  return out;
}

function batchLineShift(line: number, rows: DramaBatchEdit[]): number {
  let shift = 0;
  for (const row of rows) {
    if (row.index < line) shift += row.count - 1;
  }
  return shift;
}

function mapDramaBatchLine(line: number, rows: DramaBatchEdit[]): number {
  return line + batchLineShift(line, rows);
}

function dramaBatchLineDelta(rows: DramaBatchEdit[]): number {
  return rows.reduce((sum, row) => sum + row.count - 1, 0);
}

export function pickStructureRows(rows: StructureAudioRow[]): StructureAudioRow[] {
  return rows.filter((row) => isStructureAudioKey(row.key))
    .map((row) => ({ owner: row.owner, key: row.key, data: row.data }));
}

function sortRows(rows: StructureAudioRow[]): StructureAudioRow[] {
  return rows.slice().sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

function sameBuffer(a: ArrayBuffer, b: ArrayBuffer): boolean {
  if (a === b) return true;
  if (a.byteLength !== b.byteLength) return false;
  const ua = new Uint8Array(a);
  const ub = new Uint8Array(b);
  for (let i = 0; i < ua.length; i += 1) {
    if (ua[i] !== ub[i]) return false;
  }
  return true;
}

/** Compare row collections by key + exact data bytes (order independent of input). */
export function structureRowsEqual(a: StructureAudioRow[], b: StructureAudioRow[]): boolean {
  const sa = sortRows(a);
  const sb = sortRows(b);
  if (sa.length !== sb.length) return false;
  for (let i = 0; i < sa.length; i += 1) {
    if (sa[i].key !== sb[i].key || !sameBuffer(sa[i].data, sb[i].data)) return false;
  }
  return true;
}

export interface ParsedStructureAudio {
  takes: Map<string, StructureAudioTake>;
  choices: Map<number, string>;
  notes: Map<string, string>;
  structuralKeys: Set<string>;
}

/**
 * Validate persisted structural audio rows for a script with `lineCount`
 * lines. Rejects malformed keys, out-of-range lines, choices pointing at a
 * take on another line, and orphan memos before any remap is attempted.
 */
export function validateStructureAudioRows(rows: StructureAudioRow[], lineCount: number): ParsedStructureAudio {
  if (!Number.isInteger(lineCount) || lineCount < 0) throw Error('台本の行数が不正です。');
  const takes = new Map<string, StructureAudioTake>();
  const choices = new Map<number, string>();
  const notes = new Map<string, string>();
  const structuralKeys = new Set<string>();
  for (const row of rows) {
    if (!isStructureAudioKey(row.key)) continue;
    structuralKeys.add(row.key);
    if (row.key.startsWith(STRUCTURE_TAKE_PREFIX)) {
      const take = parseTakeKey(row.key);
      if (take.line < 0 || take.line >= lineCount || takes.has(take.id)) {
        throw Error('保存済みのテイク情報が不正です。');
      }
      takes.set(take.id, take);
    }
  }
  for (const row of rows) {
    if (!row.key.startsWith(STRUCTURE_CHOICE_PREFIX)) continue;
    const line = parseChoiceKey(row.key);
    if (line < 0 || line >= lineCount) throw Error('保存済みの採用情報が不正です。');
    const takeId = decodeText(row.data);
    const take = takes.get(takeId);
    if (!take || take.line !== line || choices.has(line)) {
      throw Error('保存済みの採用情報が不正です。');
    }
    choices.set(line, takeId);
  }
  for (const row of rows) {
    if (!row.key.startsWith(STRUCTURE_NOTE_PREFIX)) continue;
    const takeId = row.key.slice(STRUCTURE_NOTE_PREFIX.length);
    if (!takeId || !takes.has(takeId)) throw Error('保存済みのテイクメモが不正です。');
    notes.set(takeId, decodeText(row.data));
  }
  return { takes, choices, notes, structuralKeys };
}

export interface StructureRowsPlan {
  /** Full pre-change row snapshot (structural and untouched non-structural rows). */
  beforeRows: StructureAudioRow[];
  /** Full post-change row snapshot. */
  afterRows: StructureAudioRow[];
  /** Structural keys that no longer exist after the change. */
  deletes: string[];
  /** Structural rows that must be put after the change. */
  puts: StructureAudioRow[];
}

/**
 * Plan persisted structural audio rows for inserting a line at `position` or
 * deleting the line at `index`. Returned rows never share objects with the
 * input; audio buffers are intentionally reused by reference (immutable data).
 */
export function planStructureAudioRows(
  rows: StructureAudioRow[],
  lineCount: number,
  change: StructureChange,
  owner: string,
): StructureRowsPlan {
  if (!Number.isInteger(lineCount) || lineCount < 0) throw Error('台本の行数が不正です。');
  if (change.kind === 'insert') {
    if (!Number.isInteger(change.position) || change.position < 0 || change.position > lineCount) {
      throw Error('行の挿入位置が範囲外です。');
    }
    if (change.count !== undefined && (!Number.isInteger(change.count) || change.count < 1)) throw Error('行の挿入数が不正です。');
  } else if (change.kind === 'delete') {
    if (!Number.isInteger(change.index) || change.index < 0 || change.index >= lineCount) {
      throw Error('行の削除位置が範囲外です。');
    }
  } else if (change.kind === 'move') {
    if (!Number.isInteger(change.index) || change.index < 0 || change.index >= lineCount
      || !Number.isInteger(change.to) || change.to < 0 || change.to >= lineCount) {
      throw Error('行の移動位置が範囲外です。');
    }
  } else if (change.kind === 'dramatize') {
    if (!Number.isInteger(change.index) || change.index < 0 || change.index >= lineCount
      || !Number.isInteger(change.count) || change.count < 2) {
      throw Error('行の分割位置が範囲外です。');
    }
  } else if (change.kind === 'dramaBatch') {
    const rows = normalizeDramaBatchRows(change.rows);
    if (rows.some((row) => row.index >= lineCount)) {
      throw Error('行の一括分割位置が範囲外です。');
    }
  } else {
    throw Error('構造変更の指定が不正です。');
  }
  validateStructureAudioRows(rows, lineCount);
  const beforeRows = sortRows(rows.map((row) => ({ owner: row.owner, key: row.key, data: row.data })));
  const deletes: string[] = [];
  const puts: StructureAudioRow[] = [];
  const nextRows = new Map<string, StructureAudioRow>(beforeRows.map((row) => [row.key, row]));
  const deleteKey = (key: string) => {
    if (!isStructureAudioKey(key)) throw Error('保存先の音声情報が不正です。');
    deletes.push(key);
  };
  const putRow = (key: string, data: ArrayBuffer) => {
    puts.push({ owner, key, data });
  };

  if (change.kind === 'insert') {
    const position = change.position, count = change.count ?? 1;
    for (const row of beforeRows) {
      if (row.key.startsWith(STRUCTURE_TAKE_PREFIX)) {
        const take = parseTakeKey(row.key);
        if (take.line >= position) {
          const next: StructureAudioTake = { ...take, line: take.line + count };
          deleteKey(row.key);
          putRow(takeKey(next), row.data);
        }
      } else if (row.key.startsWith(STRUCTURE_CHOICE_PREFIX)) {
        const line = parseChoiceKey(row.key);
        if (line >= position) {
          deleteKey(row.key);
          putRow(STRUCTURE_CHOICE_PREFIX + (line + count), row.data);
        }
      }
    }
  } else if (change.kind === 'move') {
    const { index, to } = change;
    // Collect first, then delete every old key before putting new keys: a
    // permutation target can equal another old key that is still present.
    const removals: string[] = [];
    const additions: Array<[string, ArrayBuffer]> = [];
    for (const row of beforeRows) {
      if (row.key.startsWith(STRUCTURE_TAKE_PREFIX)) {
        const take = parseTakeKey(row.key);
        const line = moveLineIndex(take.line, index, to);
        if (line !== take.line) {
          removals.push(row.key);
          additions.push([takeKey({ ...take, line }), row.data]);
        }
      } else if (row.key.startsWith(STRUCTURE_CHOICE_PREFIX)) {
        const line = parseChoiceKey(row.key);
        const nextLine = moveLineIndex(line, index, to);
        if (nextLine !== line) {
          removals.push(row.key);
          additions.push([STRUCTURE_CHOICE_PREFIX + nextLine, row.data]);
        }
      }
    }
    for (const key of removals) deleteKey(key);
    for (const [key, data] of additions) putRow(key, data);
  } else if (change.kind === 'dramatize') {
    const { index, count } = change;
    const extra = count - 1;
    // A split line is replaced by new lines; existing audio/takes anchored on
    // it cannot be preserved, so refuse before changing any row.
    for (const row of beforeRows) {
      if (row.key.startsWith(STRUCTURE_TAKE_PREFIX)) {
        const take = parseTakeKey(row.key);
        if (take.line === index) {
          throw Error('音声テイクが残っている行は分割できません。先に音声を解除してください。');
        }
      } else if (row.key.startsWith(STRUCTURE_CHOICE_PREFIX)) {
        if (parseChoiceKey(row.key) === index) {
          throw Error('音声テイクが残っている行は分割できません。先に音声を解除してください。');
        }
      }
    }
    const removals: string[] = [];
    const additions: Array<[string, ArrayBuffer]> = [];
    for (const row of beforeRows) {
      if (row.key.startsWith(STRUCTURE_TAKE_PREFIX)) {
        const take = parseTakeKey(row.key);
        if (take.line > index) {
          removals.push(row.key);
          additions.push([takeKey({ ...take, line: take.line + extra }), row.data]);
        }
      } else if (row.key.startsWith(STRUCTURE_CHOICE_PREFIX)) {
        const line = parseChoiceKey(row.key);
        if (line > index) {
          removals.push(row.key);
          additions.push([STRUCTURE_CHOICE_PREFIX + (line + extra), row.data]);
        }
      }
    }
    for (const key of removals) deleteKey(key);
    for (const [key, data] of additions) putRow(key, data);
  } else if (change.kind === 'dramaBatch') {
    const rows = normalizeDramaBatchRows(change.rows);
    const targets = new Set(rows.map((row) => row.index));
    // Every replaced line must be free of audio/takes before any row changes.
    for (const row of beforeRows) {
      if (row.key.startsWith(STRUCTURE_TAKE_PREFIX)) {
        const take = parseTakeKey(row.key);
        if (targets.has(take.line)) {
          throw Error('音声テイクが残っている行は分割できません。先に音声を解除してください。');
        }
      } else if (row.key.startsWith(STRUCTURE_CHOICE_PREFIX)) {
        if (targets.has(parseChoiceKey(row.key))) {
          throw Error('音声テイクが残っている行は分割できません。先に音声を解除してください。');
        }
      }
    }
    const removals: string[] = [];
    const additions: Array<[string, ArrayBuffer]> = [];
    for (const row of beforeRows) {
      if (row.key.startsWith(STRUCTURE_TAKE_PREFIX)) {
        const take = parseTakeKey(row.key);
        if (targets.has(take.line)) continue;
        const line = mapDramaBatchLine(take.line, rows);
        if (line !== take.line) {
          removals.push(row.key);
          additions.push([takeKey({ ...take, line }), row.data]);
        }
      } else if (row.key.startsWith(STRUCTURE_CHOICE_PREFIX)) {
        const line = parseChoiceKey(row.key);
        if (targets.has(line)) continue;
        const nextLine = mapDramaBatchLine(line, rows);
        if (nextLine !== line) {
          removals.push(row.key);
          additions.push([STRUCTURE_CHOICE_PREFIX + nextLine, row.data]);
        }
      }
    }
    for (const key of removals) deleteKey(key);
    for (const [key, data] of additions) putRow(key, data);
  } else {
    const index = change.index;
    const removedTakeIds = new Set<string>();
    for (const row of beforeRows) {
      if (!row.key.startsWith(STRUCTURE_TAKE_PREFIX)) continue;
      const take = parseTakeKey(row.key);
      if (take.line === index) removedTakeIds.add(take.id);
    }
    for (const row of beforeRows) {
      if (row.key.startsWith(STRUCTURE_TAKE_PREFIX)) {
        const take = parseTakeKey(row.key);
        if (take.line === index) {
          deleteKey(row.key);
        } else if (take.line > index) {
          deleteKey(row.key);
          putRow(takeKey({ ...take, line: take.line - 1 }), row.data);
        }
      } else if (row.key.startsWith(STRUCTURE_CHOICE_PREFIX)) {
        const line = parseChoiceKey(row.key);
        if (line === index) deleteKey(row.key);
        else if (line > index) {
          deleteKey(row.key);
          putRow(STRUCTURE_CHOICE_PREFIX + (line - 1), row.data);
        }
      } else if (row.key.startsWith(STRUCTURE_NOTE_PREFIX)) {
        const takeId = row.key.slice(STRUCTURE_NOTE_PREFIX.length);
        if (removedTakeIds.has(takeId)) deleteKey(row.key);
      }
    }
  }

  const occupied = new Set<string>(beforeRows.map((row) => row.key));
  for (const key of deletes) occupied.delete(key);
  for (const put of puts) {
    if (occupied.has(put.key)) throw Error('保存先の音声情報が重複しています。');
    occupied.add(put.key);
  }
  // As it is stored: all old keys go before any new one comes, since a new one may be the old one of another line.
  for (const key of deletes) nextRows.delete(key);
  for (const row of puts) nextRows.set(row.key, row);
  const afterRows = sortRows([...nextRows.values()]);
  validateStructureAudioRows(
    afterRows,
    change.kind === 'insert'
      ? lineCount + (change.count ?? 1)
      : change.kind === 'delete'
        ? lineCount - 1
        : change.kind === 'dramatize'
          ? lineCount + change.count - 1
          : change.kind === 'dramaBatch'
            ? lineCount + dramaBatchLineDelta(normalizeDramaBatchRows(change.rows))
            : lineCount,
  );
  return { beforeRows, afterRows, deletes, puts };
}

export interface StructureRowsReplacePlan {
  deletes: string[];
  puts: StructureAudioRow[];
}

/** Plan replacing all structural rows of an owner while leaving other keys untouched. */
export function planReplaceStructureRows(
  currentRows: StructureAudioRow[],
  targetRows: StructureAudioRow[],
  owner: string,
): StructureRowsReplacePlan {
  const deletes = pickStructureRows(currentRows).map((row) => row.key);
  const puts = pickStructureRows(targetRows).map((row) => ({ owner, key: row.key, data: row.data }));
  const seen = new Set<string>();
  for (const put of puts) {
    if (seen.has(put.key)) throw Error('保存先の音声情報が重複しています。');
    seen.add(put.key);
  }
  return { deletes, puts };
}

/** Shift one cursor index for a structural change, clamping to the new range. */
export function remapStructureCursor(value: number, change: StructureChange, newLineCount: number): number {
  if (!Number.isFinite(value)) return 0;
  let next = Math.floor(value);
  if (change.kind === 'insert') {
    if (next >= change.position) next += change.count ?? 1;
  } else if (change.kind === 'move') {
    if (Number.isInteger(change.index) && Number.isInteger(change.to)
      && next >= 0 && next < newLineCount) {
      next = moveLineIndex(next, change.index, change.to);
    }
  } else if (change.kind === 'dramatize') {
    if (Number.isInteger(change.index) && Number.isInteger(change.count) && change.count >= 2
      && next > change.index) {
      next += change.count - 1;
    }
  } else if (change.kind === 'dramaBatch') {
    const rows = normalizeDramaBatchRows(change.rows);
    next = mapDramaBatchLine(next, rows);
  } else {
    if (next > change.index) next -= 1;
  }
  const max = Math.max(0, newLineCount - 1);
  return Math.max(0, Math.min(next, max));
}

/** Reject a live audio state that no longer matches persisted structural rows (cross-tab edit). */
export function validateLiveAudioAgainstRows(
  state: StructureAudioState,
  rows: StructureAudioRow[],
  lineCount: number,
): void {
  const parsed = validateStructureAudioRows(rows, lineCount);
  const savedStructural = new Set([...state.saved].filter(isStructureAudioKey));
  if (savedStructural.size !== parsed.structuralKeys.size
    || [...savedStructural].some((key) => !parsed.structuralKeys.has(key))) {
    throw Error('音声情報がほかの画面で更新されています。台本を読み込み直してください。');
  }
  for (const [id, take] of parsed.takes) {
    const live = state.takes.find((item) => item.id === id);
    if (!live || !sameValue(live, take)) {
      throw Error('音声情報がほかの画面で更新されています。台本を読み込み直してください。');
    }
  }
  // Compare persisted rows against the persisted baseline, not live memory:
  // OFF-mode temporary choice/memo edits must not look like cross-tab updates.
  const baselineChoices = state.persistedChoices ?? state.choices;
  const baselineNotes = state.persistedNotes ?? state.notes;
  for (const [line, takeId] of parsed.choices) {
    if (baselineChoices.get(line) !== takeId) {
      throw Error('音声情報がほかの画面で更新されています。台本を読み込み直してください。');
    }
  }
  for (const [id, note] of parsed.notes) {
    if (baselineNotes.get(id) !== note) {
      throw Error('音声情報がほかの画面で更新されています。台本を読み込み直してください。');
    }
  }
}

export function snapshotStructureAudio(state: StructureAudioState): StructureAudioSnapshot {
  return {
    takes: structuredClone(state.takes),
    choices: new Map(state.choices),
    detachedChoices: new Map(state.detachedChoices),
    staleLines: new Set(state.staleLines),
    notes: new Map(state.notes),
    saved: new Set(state.saved),
    temporary: new Map(state.temporary),
    ...(state.persistedChoices ? {persistedChoices: new Map(state.persistedChoices)} : {}),
    ...(state.persistedNotes ? {persistedNotes: new Map(state.persistedNotes)} : {}),
  };
}

export function restoreStructureAudio(state: StructureAudioState, snapshot: StructureAudioSnapshot): void {
  state.takes = structuredClone(snapshot.takes);
  state.choices = new Map(snapshot.choices);
  state.detachedChoices = new Map(snapshot.detachedChoices);
  state.staleLines = new Set(snapshot.staleLines);
  state.notes = new Map(snapshot.notes);
  state.saved = new Set(snapshot.saved);
  state.temporary = new Map(snapshot.temporary);
  if (snapshot.persistedChoices) state.persistedChoices = new Map(snapshot.persistedChoices);
  else delete state.persistedChoices;
  if (snapshot.persistedNotes) state.persistedNotes = new Map(snapshot.persistedNotes);
  else delete state.persistedNotes;
}

const sortedEntries = <K, V>(map: Map<K, V>) =>
  [...map.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0])));

export function sameStructureAudioSnapshot(a: StructureAudioSnapshot, b: StructureAudioSnapshot): boolean {
  if (!sameValue(a.takes, b.takes)) return false;
  if (!sameValue(sortedEntries(a.choices), sortedEntries(b.choices))) return false;
  if (!sameValue(sortedEntries(a.detachedChoices), sortedEntries(b.detachedChoices))) return false;
  if (!sameValue([...a.staleLines].sort((x, y) => x - y), [...b.staleLines].sort((x, y) => x - y))) return false;
  if (!sameValue(sortedEntries(a.notes), sortedEntries(b.notes))) return false;
  if (!sameValue(sortedEntries(a.persistedChoices ?? new Map()), sortedEntries(b.persistedChoices ?? new Map()))) return false;
  if (!sameValue(sortedEntries(a.persistedNotes ?? new Map()), sortedEntries(b.persistedNotes ?? new Map()))) return false;
  if (!sameValue([...a.saved].sort(), [...b.saved].sort())) return false;
  const tempA = [...a.temporary.entries()].map(([id, data]) => [id, data.byteLength] as const).sort((x, y) => x[0].localeCompare(y[0]));
  const tempB = [...b.temporary.entries()].map(([id, data]) => [id, data.byteLength] as const).sort((x, y) => x[0].localeCompare(y[0]));
  return sameValue(tempA, tempB);
}

function remapSavedKey(key: string, change: StructureChange): string | null {
  if (key.startsWith(STRUCTURE_TAKE_PREFIX)) {
    let take: any;
    try {
      take = JSON.parse(key.slice(STRUCTURE_TAKE_PREFIX.length));
    } catch {
      return key;
    }
    if (!take || typeof take !== 'object' || !Number.isInteger(take.line)) return key;
    if (change.kind === 'insert') {
      return take.line >= change.position ? takeKey({ ...take, line: take.line + (change.count ?? 1) }) : key;
    }
    if (change.kind === 'move') {
      const line = moveLineIndex(take.line, change.index, change.to);
      return line === take.line ? key : takeKey({ ...take, line });
    }
    if (change.kind === 'dramaBatch') {
      const rows = normalizeDramaBatchRows(change.rows);
      if (rows.some((row) => row.index === take.line)) return null;
      const line = mapDramaBatchLine(take.line, rows);
      return line === take.line ? key : takeKey({ ...take, line });
    }
    if (change.kind === 'dramatize') {
      if (take.line === change.index) return null;
      return take.line > change.index
        ? takeKey({ ...take, line: take.line + change.count - 1 })
        : key;
    }
    if (take.line === change.index) return null;
    return take.line > change.index ? takeKey({ ...take, line: take.line - 1 }) : key;
  }
  if (key.startsWith(STRUCTURE_CHOICE_PREFIX)) {
    const match = /^choice:(0|[1-9]\d*)$/.exec(key);
    if (!match) return key;
    const line = Number(match[1]);
    if (change.kind === 'insert') {
      return line >= change.position ? STRUCTURE_CHOICE_PREFIX + (line + (change.count ?? 1)) : key;
    }
    if (change.kind === 'move') {
      const nextLine = moveLineIndex(line, change.index, change.to);
      return nextLine === line ? key : STRUCTURE_CHOICE_PREFIX + nextLine;
    }
    if (change.kind === 'dramaBatch') {
      const rows = normalizeDramaBatchRows(change.rows);
      if (rows.some((row) => row.index === line)) return null;
      const nextLine = mapDramaBatchLine(line, rows);
      return nextLine === line ? key : STRUCTURE_CHOICE_PREFIX + nextLine;
    }
    if (change.kind === 'dramatize') {
      if (line === change.index) return null;
      return line > change.index
        ? STRUCTURE_CHOICE_PREFIX + (line + change.count - 1)
        : key;
    }
    if (line === change.index) return null;
    return line > change.index ? STRUCTURE_CHOICE_PREFIX + (line - 1) : key;
  }
  if (key.startsWith(STRUCTURE_NOTE_PREFIX) && change.kind === 'delete') {
    const id = key.slice(STRUCTURE_NOTE_PREFIX.length);
    // Notes belong to takes; delete only when the whole take is removed.
    return id ? key : null;
  }
  return key;
}

/**
 * Mutate live ephemeral take/choice/memo state for an insert/delete/move.
 * Notes are kept on surviving takes; deleting a line removes its takes, chosen
 * id, memo and temporary audio (the caller keeps a session-only snapshot for
 * undo). A move keeps every take and buffer attached and only remaps the
 * line-keyed state by identity.
 */
export function applyStructureAudioChange(state: StructureAudioState, change: StructureChange): void {
  if (change.kind === 'insert') {
    const position = change.position, count = change.count ?? 1;
    state.takes = state.takes.map((take) => (take.line >= position ? { ...take, line: take.line + count } : take));
    const nextChoices = new Map<number, string>();
    for (const [line, id] of state.choices) nextChoices.set(line >= position ? line + count : line, id);
    state.choices = nextChoices;
    if (state.persistedChoices) {
      const nextPersisted = new Map<number, string>();
      for (const [line, id] of state.persistedChoices) nextPersisted.set(line >= position ? line + count : line, id);
      state.persistedChoices = nextPersisted;
    }
    const nextDetached = new Map<number, string>();
    for (const [line, id] of state.detachedChoices) nextDetached.set(line >= position ? line + count : line, id);
    state.detachedChoices = nextDetached;
    state.staleLines = new Set([...state.staleLines].map((line) => (line >= position ? line + count : line)));
    const nextSaved = new Set<string>();
    for (const key of state.saved) {
      const mapped = remapSavedKey(key, change);
      if (mapped !== null) nextSaved.add(mapped);
    }
    state.saved = nextSaved;
    return;
  }

  if (change.kind === 'move') {
    const { index, to } = change;
    if (!Number.isInteger(index) || !Number.isInteger(to) || index < 0 || to < 0) {
      throw Error('構造変更の指定が不正です。');
    }
    state.takes = state.takes.map((take) => {
      const line = moveLineIndex(take.line, index, to);
      return line === take.line ? take : { ...take, line };
    });
    const remapLineMap = (map: Map<number, string>): Map<number, string> => {
      const next = new Map<number, string>();
      for (const [line, id] of map) next.set(moveLineIndex(line, index, to), id);
      return next;
    };
    state.choices = remapLineMap(state.choices);
    if (state.persistedChoices) state.persistedChoices = remapLineMap(state.persistedChoices);
    state.detachedChoices = remapLineMap(state.detachedChoices);
    state.staleLines = new Set([...state.staleLines].map((line) => moveLineIndex(line, index, to)));
    const nextSaved = new Set<string>();
    for (const key of state.saved) {
      const mapped = remapSavedKey(key, change);
      if (mapped !== null) nextSaved.add(mapped);
    }
    state.saved = nextSaved;
    // Notes and temporary buffers are keyed by take id and stay attached.
    return;
  }

  if (change.kind === 'dramaBatch') {
    const rows = normalizeDramaBatchRows(change.rows);
    const targets = new Set(rows.map((row) => row.index));
    // Refuse live audio/takes anchored on any replaced line before touching state.
    const unsafe = '音声テイクが残っている行は分割できません。先に音声を解除してください。';
    if (state.takes.some((take) => targets.has(take.line))
      || [...targets].some((line) =>
        state.choices.has(line)
        || state.detachedChoices.has(line)
        || state.staleLines.has(line)
        || state.persistedChoices?.has(line))) {
      throw Error(unsafe);
    }
    for (const key of state.saved) {
      if (key.startsWith(STRUCTURE_TAKE_PREFIX)) {
        let take: any;
        try { take = JSON.parse(key.slice(STRUCTURE_TAKE_PREFIX.length)); } catch { continue; }
        if (take && typeof take === 'object' && targets.has(take.line)) throw Error(unsafe);
      } else if (key.startsWith(STRUCTURE_CHOICE_PREFIX)) {
        const match = /^choice:(0|[1-9]\d*)$/.exec(key);
        if (match && targets.has(Number(match[1]))) throw Error(unsafe);
      }
    }
    const mapLine = (line: number) => mapDramaBatchLine(line, rows);
    state.takes = state.takes.map((take) => {
      const line = mapLine(take.line);
      return line === take.line ? take : { ...take, line };
    });
    const remapLineMap = (map: Map<number, string>): Map<number, string> => {
      const next = new Map<number, string>();
      for (const [line, id] of map) next.set(mapLine(line), id);
      return next;
    };
    state.choices = remapLineMap(state.choices);
    if (state.persistedChoices) state.persistedChoices = remapLineMap(state.persistedChoices);
    state.detachedChoices = remapLineMap(state.detachedChoices);
    state.staleLines = new Set([...state.staleLines].map((line) => mapLine(line)));
    const nextSaved = new Set<string>();
    for (const key of state.saved) {
      const mapped = remapSavedKey(key, change);
      if (mapped !== null) nextSaved.add(mapped);
    }
    state.saved = nextSaved;
    // Notes and temporary buffers are keyed by take id and stay attached.
    return;
  }

  if (change.kind === 'dramatize') {
    const { index, count } = change;
    if (!Number.isInteger(index) || index < 0 || !Number.isInteger(count) || count < 2) {
      throw Error('構造変更の指定が不正です。');
    }
    const extra = count - 1;
    // Refuse live audio/takes anchored on the split line before touching any
    // other live record, matching the persisted-row safety rule.
    const unsafe = '音声テイクが残っている行は分割できません。先に音声を解除してください。';
    if (state.takes.some((take) => take.line === index)
      || state.choices.has(index)
      || state.detachedChoices.has(index)
      || state.staleLines.has(index)
      || state.persistedChoices?.has(index)) {
      throw Error(unsafe);
    }
    for (const key of state.saved) {
      if (key.startsWith(STRUCTURE_TAKE_PREFIX)) {
        let take: any;
        try { take = JSON.parse(key.slice(STRUCTURE_TAKE_PREFIX.length)); } catch { continue; }
        if (take && typeof take === 'object' && take.line === index) throw Error(unsafe);
      } else if (key.startsWith(STRUCTURE_CHOICE_PREFIX)) {
        const match = /^choice:(0|[1-9]\d*)$/.exec(key);
        if (match && Number(match[1]) === index) throw Error(unsafe);
      }
    }
    state.takes = state.takes.map((take) => (take.line > index ? { ...take, line: take.line + extra } : take));
    const remapLineMap = (map: Map<number, string>): Map<number, string> => {
      const next = new Map<number, string>();
      for (const [line, id] of map) next.set(line > index ? line + extra : line, id);
      return next;
    };
    state.choices = remapLineMap(state.choices);
    if (state.persistedChoices) state.persistedChoices = remapLineMap(state.persistedChoices);
    state.detachedChoices = remapLineMap(state.detachedChoices);
    state.staleLines = new Set([...state.staleLines].map((line) => (line > index ? line + extra : line)));
    const nextSaved = new Set<string>();
    for (const key of state.saved) {
      const mapped = remapSavedKey(key, change);
      if (mapped !== null) nextSaved.add(mapped);
    }
    state.saved = nextSaved;
    return;
  }

  const index = change.index;
  const removedIds = new Set(state.takes.filter((take) => take.line === index).map((take) => take.id));
  state.takes = state.takes
    .filter((take) => take.line !== index)
    .map((take) => (take.line > index ? { ...take, line: take.line - 1 } : take));
  const nextChoices = new Map<number, string>();
  for (const [line, id] of state.choices) {
    if (line === index) continue;
    nextChoices.set(line > index ? line - 1 : line, id);
  }
  state.choices = nextChoices;
  if (state.persistedChoices) {
    const nextPersisted = new Map<number, string>();
    for (const [line, id] of state.persistedChoices) {
      if (line === index) continue;
      nextPersisted.set(line > index ? line - 1 : line, id);
    }
    state.persistedChoices = nextPersisted;
  }
  if (state.persistedNotes) {
    const nextPersistedNotes = new Map(state.persistedNotes);
    for (const id of removedIds) nextPersistedNotes.delete(id);
    state.persistedNotes = nextPersistedNotes;
  }
  const nextDetached = new Map<number, string>();
  for (const [line, id] of state.detachedChoices) {
    if (line === index) continue;
    nextDetached.set(line > index ? line - 1 : line, id);
  }
  state.detachedChoices = nextDetached;
  state.staleLines = new Set([...state.staleLines]
    .filter((line) => line !== index)
    .map((line) => (line > index ? line - 1 : line)));
  for (const id of removedIds) {
    state.notes.delete(id);
    state.temporary.delete(id);
  }
  const nextSaved = new Set<string>();
  for (const key of state.saved) {
    if (key.startsWith(STRUCTURE_NOTE_PREFIX)) {
      const id = key.slice(STRUCTURE_NOTE_PREFIX.length);
      if (removedIds.has(id)) continue;
      nextSaved.add(key);
      continue;
    }
    if (key.startsWith(STRUCTURE_TAKE_PREFIX)) {
      let take: any;
      try {
        take = JSON.parse(key.slice(STRUCTURE_TAKE_PREFIX.length));
      } catch {
        nextSaved.add(key);
        continue;
      }
      if (take && typeof take === 'object' && take.line === index) continue;
    }
    const mapped = remapSavedKey(key, change);
    if (mapped !== null) nextSaved.add(mapped);
  }
  state.saved = nextSaved;
}
