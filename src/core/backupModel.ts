import { lineBackdropIssue } from './backdrop.ts';
import { checkWorks, projectRecord } from './projectFormat.ts';
import { isValidAssetMetaValue } from './assetMeta.ts';
import { allowArchivedAssetFallback, validateArchivedLineReferences } from './lineTrashRefs.ts';
import { TAKE_DRAFT_FIELD, readTakeDraft } from './takeDraft.ts';
import { afterCastIssue } from './castCue.ts';
import { castAnimSpecIssue, replaceAnimSpecIssue } from './castAnim.ts';
import type { CartridgeRecord, PrefRecord, SessionRecord } from '../types/storage.ts';

export const BACKUP_FORMAT = 'byobu-viewer-backup';
export const BACKUP_VERSION = 3;
export const MAX_BACKUP_BYTES = 1024 * 1024 * 1024;
export const BACKUP_LIMITS = {
  works: 1000,
  assets: 10000,
  audio: 30000,
  /** Live assets + audio rows + trash blobs share the ZIP entry budget. */
  assetsAndAudio: 30000,
  meta: 10000,
  metaBytes: 16 * 1024 * 1024,
  trash: 10000,
  lineTrash: 10000,
  lineTrashAudio: 30000,
  sessions: 10000,
  prefs: 10000,
  entries: 30001,
  bytes: MAX_BACKUP_BYTES,
} as const;

export type BackupKind = 'light' | 'full';
export type BackupScope = 'complete' | 'selected' | 'split';

export interface BackupAssetMeta {
  cartridgeId: string;
  name: string;
  mime: string;
  path?: string;
}

export interface BackupAssetMetaEntry {
  cartridgeId: string;
  name: string;
  alias?: string;
  memo?: string;
}

export interface BackupTrashMeta {
  id: string;
  owner: string;
  name: string;
  created: number;
  reason: 'replace' | 'delete';
  materialFamily?: string;
  alias?: string;
  memo?: string;
  groupId?: string;
  groupSize?: number;
  groupIndex?: number;
  mime: string;
  size: number;
  path?: string;
}

export interface BackupAudioMeta {
  owner: string;
  key: string;
  size: number;
}

export interface BackupLineTrashMeta {
  id: string;
  owner: string;
  index: number;
  created: number;
  speaker: string;
  text: string;
  line: unknown;
  lineId?: string;
  prevLineId?: string;
  nextLineId?: string;
  transferredCast?: string[];
  transferredCg?: boolean;
  closedCg?: { lineId: string; asset: string; span: number; after?: string; tail?: string[] };
  heldCg?: { lines: string[]; until?: string; before?: string; others?: string[] };
  transferredBackdrop?: boolean;
  /** Only written when the original next line was known to have no start cue. */
  backdropTransferProof?: 'verified-next-v1';
  takeCount: number;
  memoCount: number;
}

export interface BackupLineTrashAudioMeta {
  trashId: string;
  owner: string;
  key: string;
  size: number;
  path: string;
}

export interface BackupPartRef {
  index: number;
  total: number;
  groupId: string;
}

export interface BackupManifest {
  format: typeof BACKUP_FORMAT;
  version: number;
  exportedAt: string;
  kind: BackupKind;
  scope?: BackupScope;
  part?: BackupPartRef;
  audio?: BackupAudioMeta[];
  includeMeta?: boolean;
  meta?: BackupAssetMetaEntry[];
  includeTrash?: boolean;
  trash?: BackupTrashMeta[];
  includeLineTrash?: boolean;
  lineTrash?: BackupLineTrashMeta[];
  lineTrashAudio?: BackupLineTrashAudioMeta[];
  includeTakeDraft?: boolean;
  cartridges: CartridgeRecord[];
  assets: BackupAssetMeta[];
  sessions: SessionRecord[];
  prefs: PrefRecord[];
}

export interface WorkAssetPayload {
  cartridgeId: string;
  name: string;
  mime: string;
  size: number;
}

export interface WorkAudioPayload {
  key: string;
  size: number;
}

export interface WorkLineTrashPayload {
  meta: BackupLineTrashMeta;
  audio: Array<{ key: string; size: number }>;
}

export interface WorkPayload {
  work: CartridgeRecord;
  assets: WorkAssetPayload[];
  sessions: SessionRecord[];
  audio: WorkAudioPayload[];
  meta?: BackupAssetMetaEntry[];
  trash?: BackupTrashMeta[];
  lineTrash?: WorkLineTrashPayload[];
  lineTrashBytes?: number;
  blobBytes: number;
  audioBytes: number;
  trashBytes?: number;
}

export interface PlanLimits {
  works?: number;
  assets?: number;
  audio?: number;
  assetsAndAudio?: number;
  meta?: number;
  metaBytes?: number;
  trash?: number;
  lineTrash?: number;
  lineTrashAudio?: number;
  sessions?: number;
  bytes?: number;
}

export interface EstimateFlags {
  includeMeta?: boolean;
  includeTrash?: boolean;
  includeLineTrash?: boolean;
  includeTakeDraft?: boolean;
}

const plain = (x: unknown): x is Record<string, unknown> =>
  !!x && typeof x === 'object' && !Array.isArray(x);
const encoder = new TextEncoder();
const encodedSize = (value: unknown) => encoder.encode(JSON.stringify(value)).length;

function validPart(part: unknown): part is BackupPartRef {
  if (!plain(part)) return false;
  return (
    Number.isSafeInteger(part.index) &&
    Number.isSafeInteger(part.total) &&
    (part.index as number) >= 1 &&
    (part.total as number) >= 2 &&
    (part.index as number) <= (part.total as number) &&
    typeof part.groupId === 'string' &&
    part.groupId.length > 0
  );
}

function validateMetaEntries(
  manifest: Partial<BackupManifest>,
  entries: BackupAssetMetaEntry[],
): void {
  const invalid = () => new Error('素材の表示名・メモの情報が不正です。');
  const workIds = new Set((manifest.cartridges ?? []).map((c) => c.id));
  const assetKeys = new Set(
    (manifest.assets ?? []).map((a) => JSON.stringify([a.cartridgeId, a.name])),
  );
  const seen = new Set<string>();
  for (const entry of entries) {
    if (!plain(entry)) throw invalid();
    const { cartridgeId, name, alias, memo } = entry;
    if (typeof cartridgeId !== 'string' || !workIds.has(cartridgeId) || typeof name !== 'string' || !name) {
      throw invalid();
    }
    const key = JSON.stringify([cartridgeId, name]);
    if (!assetKeys.has(key) || seen.has(key)) throw invalid();
    seen.add(key);
    if (alias === undefined && memo === undefined) throw invalid();
    if (alias !== undefined && !isValidAssetMetaValue(alias, 'alias')) throw invalid();
    if (memo !== undefined && !isValidAssetMetaValue(memo, 'memo')) throw invalid();
  }
  let bytes: number;
  try { bytes = encodedSize(entries); } catch { throw invalid(); }
  if (bytes > BACKUP_LIMITS.metaBytes) {
    throw new Error('素材の表示名・メモの容量が上限を超えています。');
  }
}

function validateTrashEntries(
  manifest: Partial<BackupManifest>,
  entries: BackupTrashMeta[],
): void {
  const invalid = () => new Error('ごみ箱の情報が不正です。');
  const metaAllowed = manifest.includeMeta === true;
  const workIds = new Set((manifest.cartridges ?? []).map((c) => c.id));
  const seenIds = new Set<string>();
  const groups = new Map<string, {
    owner: string;
    size: number;
    indices: Set<number>;
    names: Set<string>;
    count: number;
  }>();
  let totalBytes = 0;
  for (const [index, row] of entries.entries()) {
    if (!plain(row)) throw invalid();
    const r = row as unknown as Record<string, unknown>;
    if (typeof r.id !== 'string' || !r.id || seenIds.has(r.id)) throw invalid();
    seenIds.add(r.id);
    if (typeof r.owner !== 'string' || !workIds.has(r.owner)) throw invalid();
    if (typeof r.name !== 'string' || !r.name) throw invalid();
    if (typeof r.created !== 'number' || !Number.isFinite(r.created) || r.created < 0) throw invalid();
    if (r.reason !== 'replace' && r.reason !== 'delete') throw invalid();
    if (r.materialFamily !== undefined && (typeof r.materialFamily !== 'string' || r.materialFamily.length > 128)) throw invalid();
    if (typeof r.mime !== 'string' || !r.mime) throw invalid();
    if (!Number.isSafeInteger(r.size) || (r.size as number) <= 0) throw invalid();
    if (r.path !== `trash/${index}`) throw invalid();
    if (r.alias !== undefined && (!metaAllowed || !isValidAssetMetaValue(r.alias, 'alias'))) throw invalid();
    if (r.memo !== undefined && (!metaAllowed || !isValidAssetMetaValue(r.memo, 'memo'))) throw invalid();
    totalBytes += r.size as number;
    if (totalBytes > MAX_BACKUP_BYTES) throw new Error('ごみ箱の容量が上限を超えています。');
    if (r.groupId === undefined) {
      if (r.groupSize !== undefined || r.groupIndex !== undefined) throw invalid();
    } else {
      if (typeof r.groupId !== 'string' || !r.groupId) throw invalid();
      if (!Number.isSafeInteger(r.groupSize) || (r.groupSize as number) < 1 ||
        (r.groupSize as number) > BACKUP_LIMITS.trash) throw invalid();
      if (!Number.isSafeInteger(r.groupIndex) || (r.groupIndex as number) < 0 ||
        (r.groupIndex as number) >= (r.groupSize as number)) throw invalid();
      let group = groups.get(r.groupId);
      if (!group) {
        group = { owner: r.owner, size: r.groupSize as number, indices: new Set(), names: new Set(), count: 0 };
        groups.set(r.groupId, group);
      }
      if (group.owner !== r.owner) throw invalid();
      if (group.size !== r.groupSize) throw invalid();
      if (group.indices.has(r.groupIndex as number)) throw invalid();
      group.indices.add(r.groupIndex as number);
      if (group.names.has(r.name)) throw invalid();
      group.names.add(r.name);
      group.count += 1;
    }
  }
  for (const group of groups.values()) {
    if (group.count !== group.size || group.indices.size !== group.size) throw invalid();
    for (let index = 0; index < group.size; index += 1) {
      if (!group.indices.has(index)) throw invalid();
    }
  }
}

const MAX_ARCHIVED_LINE_INDEX = 100000;

function validateLineTrashEntries(
  manifest: Partial<BackupManifest>,
  entries: BackupLineTrashMeta[],
  audioEntries: BackupLineTrashAudioMeta[],
): void {
  const invalidRow = () => new Error('削除した行の情報が不正です。');
  const invalidAudio = () => new Error('削除した行の音声情報が不正です。');
  const workIds = new Set((manifest.cartridges ?? []).map((c) => c.id));
  const mimesByOwner = new Map<string, Map<string, string>>();
  for (const asset of manifest.assets ?? []) {
    if (typeof asset?.cartridgeId !== 'string' || typeof asset?.name !== 'string') continue;
    let map = mimesByOwner.get(asset.cartridgeId);
    if (!map) {
      map = new Map();
      mimesByOwner.set(asset.cartridgeId, map);
    }
    if (!map.has(asset.name)) map.set(asset.name, asset.mime);
  }
  const scriptsByOwner = new Map<string, any>();
  for (const cartridge of manifest.cartridges ?? []) {
    const script = cartridge?.card?.data?.extensions?.byobu;
    if (plain(script)) scriptsByOwner.set(cartridge.id, script);
  }
  const rowsById = new Map<string, BackupLineTrashMeta>();
  for (const row of entries) {
    if (!plain(row)) throw invalidRow();
    const r = row as unknown as Record<string, unknown>;
    if (typeof r.id !== 'string' || !r.id || rowsById.has(r.id)) throw invalidRow();
    if (typeof r.owner !== 'string' || !workIds.has(r.owner)) throw invalidRow();
    if (!Number.isSafeInteger(r.index) || (r.index as number) < 0 || (r.index as number) > MAX_ARCHIVED_LINE_INDEX) {
      throw invalidRow();
    }
    const ownerScript = scriptsByOwner.get(r.owner);
    if (typeof r.created !== 'number' || !Number.isFinite(r.created) || r.created < 0) throw invalidRow();
    if (typeof r.speaker !== 'string' || !r.speaker) throw invalidRow();
    if (typeof r.text !== 'string') throw invalidRow();
    if (!Number.isSafeInteger(r.takeCount) || (r.takeCount as number) < 0) throw invalidRow();
    if (!Number.isSafeInteger(r.memoCount) || (r.memoCount as number) < 0) throw invalidRow();
    if (r.transferredCast !== undefined) {
      if (
        !Array.isArray(r.transferredCast) ||
        r.transferredCast.some((field) =>
          field !== 'enter' && field !== 'exit' && field !== 'replace' && field !== 'afterCast') ||
        new Set(r.transferredCast).size !== r.transferredCast.length
      ) {
        throw invalidRow();
      }
    }
    if (r.transferredCg !== undefined && typeof r.transferredCg !== 'boolean') throw invalidRow();
    if (r.closedCg !== undefined) {
      const cg = r.closedCg;
      if (!plain(cg) || typeof cg.lineId !== 'string' || !cg.lineId.trim() || typeof cg.asset !== 'string'
        || !Number.isSafeInteger(cg.span) || (cg.span as number) < 1
        || (cg.after !== undefined && (typeof cg.after !== 'string' || !cg.after.trim()))
        || (cg.tail !== undefined && (!Array.isArray(cg.tail) || !cg.tail.every((id) => typeof id === 'string' && !!id.trim())))) throw invalidRow();
    }
    if (r.heldCg !== undefined) {
      const held = r.heldCg, id = (v: unknown) => typeof v === 'string' && !!v.trim();
      if (!plain(held) || !Array.isArray(held.lines) || !held.lines.every(id) || (held.until !== undefined && !id(held.until)) || (held.before !== undefined && !id(held.before)) || (held.others !== undefined && (!Array.isArray(held.others) || !held.others.every(id)))) throw invalidRow();
    }
    if (r.transferredBackdrop !== undefined && typeof r.transferredBackdrop !== 'boolean') throw invalidRow();
    if (r.backdropTransferProof !== undefined && (r.backdropTransferProof !== 'verified-next-v1'
      || r.transferredBackdrop !== true || typeof r.nextLineId !== 'string' || !r.nextLineId.trim())) throw invalidRow();
    if (lineBackdropIssue((r.line as Record<string, unknown> | undefined)?.backdrop)) throw invalidRow();
    if (!plain(r.line)) throw invalidRow();
    const line = r.line as Record<string, unknown>;
    if (typeof line.speaker !== 'string' || line.speaker !== r.speaker) throw invalidRow();
    if (typeof line.text !== 'string' || line.text !== r.text) throw invalidRow();
    if (line.infoOnly !== undefined && typeof line.infoOnly !== 'boolean') throw invalidRow();
    if (line.reading !== undefined && (typeof line.reading !== 'string' || !line.reading.trim())) throw invalidRow();
    if (line.audioParts !== undefined) {
      if (
        !Array.isArray(line.audioParts) ||
        line.audioParts.some((part) => typeof part !== 'string' || !part.trim())
      ) {
        throw invalidRow();
      }
    }
    for (const field of ['enter', 'exit'] as const) {
      const cues = line[field];
      if (cues !== undefined && (!Array.isArray(cues) || cues.some((id) => typeof id !== 'string' || !id))) {
        throw invalidRow();
      }
    }
    if (line.detachedAudioParts !== undefined) {
      if (
        !Array.isArray(line.detachedAudioParts) ||
        line.detachedAudioParts.some((part) => typeof part !== 'string' || !part.trim())
      ) {
        throw invalidRow();
      }
    }
    if (line.replace !== undefined) {
      if (
        !plain(line.replace) ||
        Object.entries(line.replace).some(([from, to]) =>
          !from || typeof to !== 'string' || !to || from === to)
      ) {
        throw invalidRow();
      }
    }
    if (castAnimSpecIssue(line.enterAnim, '登場')) throw invalidRow();
    if (castAnimSpecIssue(line.exitAnim, '退場')) throw invalidRow();
    if (replaceAnimSpecIssue(line.replaceAnim)) throw invalidRow();
    if (line.afterCast !== undefined) {
      if (ownerScript) {
        if (afterCastIssue(ownerScript.cast, line.afterCast)) throw invalidRow();
      } else {
        if (!plain(line.afterCast)) throw invalidRow();
        const after = line.afterCast as Record<string, unknown>;
        for (const key of Object.keys(after)) {
          if (
            key !== 'enter' && key !== 'exit' && key !== 'replace' &&
            key !== 'enterAnim' && key !== 'exitAnim' && key !== 'replaceAnim'
          ) {
            throw invalidRow();
          }
        }
        for (const field of ['enter', 'exit'] as const) {
          const cues = after[field];
          if (cues !== undefined && (!Array.isArray(cues) || cues.some((id) => typeof id !== 'string' || !id.trim()))) {
            throw invalidRow();
          }
        }
        if (after.replace !== undefined) {
          if (
            !plain(after.replace) ||
            Object.entries(after.replace as Record<string, unknown>).some(([from, to]) =>
              !from || typeof to !== 'string' || !to.trim() || from === to)
          ) {
            throw invalidRow();
          }
        }
        if (castAnimSpecIssue(after.enterAnim, '登場')) throw invalidRow();
        if (castAnimSpecIssue(after.exitAnim, '退場')) throw invalidRow();
        if (replaceAnimSpecIssue(after.replaceAnim)) throw invalidRow();
      }
    }
    if (line.reaction !== undefined) {
      if (
        !plain(line.reaction) ||
        Object.values(line.reaction).some((emotion) => typeof emotion !== 'string' || !emotion.trim())
      ) {
        throw invalidRow();
      }
    }
    if (line.art !== undefined) {
      if (
        !plain(line.art) ||
        typeof line.art.asset !== 'string' || !line.art.asset.trim() ||
        (line.art.endLine !== undefined && (
          !Number.isSafeInteger(line.art.endLine) ||
          (line.art.endLine as number) < (r.index as number) + 1
        ))
      ) {
        throw invalidRow();
      }
    }
    if (r.lineId !== undefined) {
      if (typeof r.lineId !== 'string' || !r.lineId) throw invalidRow();
      if (line.lineId !== r.lineId) throw invalidRow();
    } else if (typeof line.lineId === 'string' && line.lineId.trim()) {
      throw invalidRow();
    }
    for (const field of ['prevLineId', 'nextLineId'] as const) {
      if (r[field] !== undefined && (typeof r[field] !== 'string' || !(r[field] as string))) {
        throw invalidRow();
      }
    }
    if (Object.hasOwn(line, TAKE_DRAFT_FIELD) && line[TAKE_DRAFT_FIELD] !== undefined) {
      if (manifest.includeTakeDraft !== true || !readTakeDraft(line)) throw invalidRow();
    }
    if (ownerScript) {
      try {
        validateArchivedLineReferences({
          line,
          cast: ownerScript.cast,
          mimeOf: (name) => mimesByOwner.get(r.owner as string)?.get(name),
          allowFallback: allowArchivedAssetFallback(ownerScript),
        });
      } catch (error) {
        throw error instanceof Error ? error : invalidRow();
      }
    }
    rowsById.set(r.id, row);
  }

  type ParsedAudio =
    | { kind: 'take'; id: string; size: number }
    | { kind: 'choice'; takeId: string | null; size: number }
    | { kind: 'note'; takeId: string; size: number };
  const parsedByTrash = new Map<string, ParsedAudio[]>();
  const seenKeys = new Set<string>();
  const seenPaths = new Set<string>();
  let totalBytes = 0;
  for (const [index, row] of audioEntries.entries()) {
    if (!plain(row)) throw invalidAudio();
    const r = row as unknown as Record<string, unknown>;
    if (typeof r.trashId !== 'string' || !rowsById.has(r.trashId)) throw invalidAudio();
    const lineRow = rowsById.get(r.trashId)!;
    if (typeof r.owner !== 'string' || r.owner !== lineRow.owner) throw invalidAudio();
    if (typeof r.key !== 'string' || !r.key) throw invalidAudio();
    if (!Number.isSafeInteger(r.size) || (r.size as number) < 0) throw invalidAudio();
    if (r.path !== `lineTrashAudio/${index}` || seenPaths.has(String(r.path))) throw invalidAudio();
    seenPaths.add(String(r.path));
    const compound = JSON.stringify([r.trashId, r.key]);
    if (seenKeys.has(compound)) throw invalidAudio();
    seenKeys.add(compound);
    totalBytes += r.size as number;
    if (totalBytes > BACKUP_LIMITS.bytes) {
      throw new Error('削除した行の音声容量が上限を超えています。');
    }
    const key = r.key;
    const list = parsedByTrash.get(r.trashId) ?? [];
    if (key.startsWith('take:')) {
      let take: unknown;
      try {
        take = JSON.parse(key.slice(5));
      } catch {
        throw invalidAudio();
      }
      if (!plain(take)) throw invalidAudio();
      const t = take as Record<string, unknown>;
      if (typeof t.id !== 'string' || !t.id) throw invalidAudio();
      if (!Number.isInteger(t.line) || t.line !== lineRow.index) throw invalidAudio();
      if (typeof t.voice !== 'string' || typeof t.text !== 'string') throw invalidAudio();
      if (typeof t.seconds !== 'number' || !Number.isFinite(t.seconds) || t.seconds <= 0) throw invalidAudio();
      if (t.seed !== undefined && (!Number.isSafeInteger(t.seed) || (t.seed as number) < 0)) throw invalidAudio();
      if (t.createdAt !== undefined && (typeof t.createdAt !== 'number' || !Number.isFinite(t.createdAt))) {
        throw invalidAudio();
      }
      if ((r.size as number) <= 0) throw invalidAudio();
      list.push({ kind: 'take', id: t.id, size: r.size as number });
    } else if (key.startsWith('choice:')) {
      const match = /^choice:(0|[1-9]\d*)$/.exec(key);
      if (!match || Number(match[1]) !== lineRow.index) throw invalidAudio();
      if ((r.size as number) <= 0) throw invalidAudio();
      list.push({ kind: 'choice', takeId: null, size: r.size as number });
    } else if (key.startsWith('note:')) {
      const takeId = key.slice(5);
      if (!takeId) throw invalidAudio();
      list.push({ kind: 'note', takeId, size: r.size as number });
    } else {
      throw invalidAudio();
    }
    parsedByTrash.set(r.trashId, list);
  }

  for (const [id, lineRow] of rowsById) {
    const list = parsedByTrash.get(id) ?? [];
    const takeIds = new Set<string>();
    let takeCount = 0;
    let noteCount = 0;
    let choiceCount = 0;
    for (const item of list) {
      if (item.kind === 'take') {
        if (takeIds.has(item.id)) throw invalidAudio();
        takeIds.add(item.id);
        takeCount += 1;
      } else if (item.kind === 'choice') {
        choiceCount += 1;
        if (choiceCount > 1) throw invalidAudio();
      } else {
        noteCount += 1;
      }
    }
    for (const item of list) {
      if (item.kind === 'note' && !takeIds.has(item.takeId)) throw invalidAudio();
    }
    if (lineRow.takeCount !== takeCount || lineRow.memoCount !== noteCount) throw invalidRow();
  }
}

/**
 * Accepts the legacy whole-environment formats (v1 light/full, v2 full) and the
 * scoped v3 format. v1 with audio, v2 light and unknown versions are rejected
 * instead of being guessed at, because the restore safety differs by format.
 */
export function validateManifest(parsedInput: unknown): void {
  const parsed = parsedInput as Partial<BackupManifest> | null | undefined;
  const version = parsed?.version;
  const legacy = version === 1 && parsed?.audio === undefined;
  const v2Full = version === 2 && parsed?.kind === 'full' && Array.isArray(parsed?.audio);
  const scoped =
    version === 3 &&
    (parsed?.kind === 'light' || parsed?.kind === 'full') &&
    (parsed?.kind === 'light' ? parsed?.audio === undefined : Array.isArray(parsed?.audio)) &&
    ['complete', 'selected', 'split'].includes(String(parsed?.scope)) &&
    (parsed?.scope !== 'split' || validPart(parsed?.part));
  if (
    !parsed ||
    parsed.format !== BACKUP_FORMAT ||
    !['light', 'full'].includes(String(parsed.kind)) ||
    !(legacy || v2Full || scoped)
  ) {
    throw new Error('対応していないバックアップ形式です。');
  }
  const hasNewFields =
    parsed.includeMeta !== undefined || parsed.meta !== undefined ||
    parsed.includeTrash !== undefined || parsed.trash !== undefined ||
    parsed.includeLineTrash !== undefined ||
    parsed.lineTrash !== undefined || parsed.lineTrashAudio !== undefined ||
    parsed.includeTakeDraft !== undefined;
  if (hasNewFields && version !== 3) throw new Error('対応していないバックアップ形式です。');
  if (parsed.includeMeta !== undefined && typeof parsed.includeMeta !== 'boolean') {
    throw new Error('バックアップの内容が壊れています。');
  }
  if (parsed.includeTrash !== undefined && typeof parsed.includeTrash !== 'boolean') {
    throw new Error('バックアップの内容が壊れています。');
  }
  if (parsed.includeLineTrash !== undefined && typeof parsed.includeLineTrash !== 'boolean') {
    throw new Error('バックアップの内容が壊れています。');
  }
  if (parsed.includeTakeDraft !== undefined && typeof parsed.includeTakeDraft !== 'boolean') {
    throw new Error('バックアップの内容が壊れています。');
  }
  if (parsed.includeTakeDraft === true && parsed.kind !== 'full') {
    throw new Error('対応していないバックアップ形式です。');
  }
  if (parsed.meta !== undefined && !Array.isArray(parsed.meta)) {
    throw new Error('バックアップの内容が壊れています。');
  }
  if (parsed.trash !== undefined && !Array.isArray(parsed.trash)) {
    throw new Error('バックアップの内容が壊れています。');
  }
  if (parsed.lineTrash !== undefined && !Array.isArray(parsed.lineTrash)) {
    throw new Error('バックアップの内容が壊れています。');
  }
  if (parsed.lineTrashAudio !== undefined && !Array.isArray(parsed.lineTrashAudio)) {
    throw new Error('バックアップの内容が壊れています。');
  }
  if (parsed.includeMeta === true) {
    if (parsed.kind !== 'full') throw new Error('対応していないバックアップ形式です。');
    if (!Array.isArray(parsed.meta)) throw new Error('バックアップの内容が壊れています。');
  } else if (parsed.meta !== undefined) {
    throw new Error('バックアップの内容が壊れています。');
  }
  if (parsed.includeTrash === true) {
    if (parsed.kind !== 'full') throw new Error('対応していないバックアップ形式です。');
    if (!Array.isArray(parsed.trash)) throw new Error('バックアップの内容が壊れています。');
  } else if (parsed.trash !== undefined) {
    throw new Error('バックアップの内容が壊れています。');
  }
  if (parsed.includeLineTrash === true) {
    if (parsed.kind !== 'full') throw new Error('対応していないバックアップ形式です。');
    if (!Array.isArray(parsed.lineTrash) || !Array.isArray(parsed.lineTrashAudio)) {
      throw new Error('バックアップの内容が壊れています。');
    }
  } else if (parsed.lineTrash !== undefined || parsed.lineTrashAudio !== undefined) {
    throw new Error('バックアップの内容が壊れています。');
  }
  if (
    !Array.isArray(parsed.cartridges) ||
    !Array.isArray(parsed.assets) ||
    !Array.isArray(parsed.sessions) ||
    !Array.isArray(parsed.prefs)
  ) {
    throw new Error('バックアップの内容が壊れています。');
  }
  const metaEntries = parsed.meta ?? [];
  const trashEntries = parsed.trash ?? [];
  const lineTrashEntries = parsed.lineTrash ?? [];
  const lineTrashAudioEntries = parsed.lineTrashAudio ?? [];
  if (metaEntries.length > BACKUP_LIMITS.meta) {
    throw new Error('素材の表示名・メモの件数が上限を超えています。');
  }
  if (trashEntries.length > BACKUP_LIMITS.trash) {
    throw new Error('ごみ箱の件数が上限を超えています。');
  }
  if (lineTrashEntries.length > BACKUP_LIMITS.lineTrash) {
    throw new Error('削除した行の件数が上限を超えています。');
  }
  if (lineTrashAudioEntries.length > BACKUP_LIMITS.lineTrashAudio) {
    throw new Error('削除した行の音声件数が上限を超えています。');
  }
  if (
    parsed.prefs.length > BACKUP_LIMITS.prefs ||
    (parsed.audio?.length ?? 0) > BACKUP_LIMITS.audio ||
    parsed.cartridges.length > BACKUP_LIMITS.works ||
    parsed.assets.length + (parsed.audio?.length ?? 0) + trashEntries.length + lineTrashAudioEntries.length >
      BACKUP_LIMITS.assetsAndAudio ||
    parsed.assets.length > BACKUP_LIMITS.assets ||
    parsed.sessions.length > BACKUP_LIMITS.sessions
  ) {
    throw new Error('バックアップ内の件数が上限を超えています。');
  }
  if (!parsed.cartridges.length) throw new Error('作品を含まないバックアップは使用できません。');
  checkWorks(
    parsed.cartridges,
    parsed.assets,
    parsed.sessions,
    parsed.prefs,
    parsed.kind === 'full',
  );
  if (parsed.includeMeta === true) validateMetaEntries(parsed, metaEntries);
  if (parsed.includeTrash === true) validateTrashEntries(parsed, trashEntries);
  if (parsed.includeLineTrash === true) {
    validateLineTrashEntries(parsed, lineTrashEntries, lineTrashAudioEntries);
  }
}

/** Old whole-environment backups are complete; v3 says so explicitly. */
export function isCompleteManifest(manifest: BackupManifest): boolean {
  return manifest.version < 3 || manifest.scope === 'complete';
}

export function canReplaceAll(
  manifest: BackupManifest,
  selectedIds: string[],
): { ok: boolean; reason?: string } {
  if (!isCompleteManifest(manifest)) {
    if (manifest.version === 3 && manifest.scope === 'split') {
      return { ok: false, reason: '分割バックアップではすべて置き換えできません。作品は新しいIDで追加してください。' };
    }
    return { ok: false, reason: '選択した作品のバックアップではすべて置き換えできません。作品は新しいIDで追加してください。' };
  }
  const ids = manifest.cartridges.map((c) => c.id);
  const selected = new Set(selectedIds);
  if (
    selectedIds.length !== ids.length ||
    selected.size !== ids.length ||
    ids.some((id) => !selected.has(id))
  ) {
    return { ok: false, reason: 'すべての作品を選択した場合だけ、すべて置き換えできます。' };
  }
  return { ok: true };
}

/** Pure structural audio checks. Audio decoding happens in the browser layer. */
export function validateAudioRows<T extends { owner: string; key: string; data?: ArrayBuffer; size?: number }>(
  manifest: BackupManifest,
  rows: T[],
): Map<string, T[]> {
  const byOwner = new Map(manifest.cartridges.map((c) => [c.id, [] as T[]]));
  const unique = new Set<string>();
  for (const row of rows) {
    const group = byOwner.get(row.owner);
    if (!group || typeof row.key !== 'string') throw new Error('制作音声の所属またはキーが不正です。');
    if (projectRecord(row.key)) group.push(row);
    const key = JSON.stringify([row.owner, row.key]);
    const length = row.data ? row.data.byteLength : (row.size ?? -1);
    if (
      unique.has(key) ||
      (length <= 0 && row.key !== 'enabled' && !row.key.startsWith('note:'))
    ) {
      throw new Error('音声の重複または欠落があります。');
    }
    unique.add(key);
    if (!projectRecord(row.key) && row.key !== 'enabled') {
      let cache: unknown;
      try {
        cache = JSON.parse(row.key);
      } catch {
        /* handled below */
      }
      if (!Array.isArray(cache) || cache.length !== 6) throw new Error('音声キャッシュの形式が不正です。');
    }
  }
  return byOwner;
}

export function estimatePartBytes(
  kind: BackupKind,
  items: WorkPayload[],
  prefsBytes = 0,
  flags?: EstimateFlags,
): number {
  const full = kind === 'full';
  const metaOn = full && (flags?.includeMeta ?? items.some((item) => (item.meta?.length ?? 0) > 0));
  const trashOn = full && (flags?.includeTrash ?? items.some((item) => (item.trash?.length ?? 0) > 0));
  const lineTrashOn = full && flags?.includeLineTrash === true;
  const takeDraftOn = full && flags?.includeTakeDraft === true;
  const cartridges = items.map((item) => item.work);
  const assets: BackupAssetMeta[] = [];
  const sessions: SessionRecord[] = [];
  const audio: BackupAudioMeta[] = [];
  const metaEntries: BackupAssetMetaEntry[] = [];
  const trashMeta: BackupTrashMeta[] = [];
  const lineTrashMeta: BackupLineTrashMeta[] = [];
  const lineTrashAudioMeta: BackupLineTrashAudioMeta[] = [];
  let entries = 0;
  let blobBytes = 0;
  let audioBytes = 0;
  let trashBytes = 0;
  let lineTrashBytes = 0;
  for (const item of items) {
    blobBytes += item.blobBytes;
    audioBytes += item.audioBytes;
    entries += item.assets.length + item.audio.length;
    for (const asset of item.assets) {
      assets.push({
        cartridgeId: asset.cartridgeId,
        name: asset.name,
        mime: asset.mime,
        ...(full ? { path: `assets/${assets.length}` } : {}),
      });
    }
    sessions.push(...item.sessions);
    for (const row of item.audio) audio.push({ owner: item.work.id, key: row.key, size: row.size });
    if (metaOn) {
      for (const entry of item.meta ?? []) metaEntries.push(entry);
    }
    if (trashOn) {
      let sum = 0;
      for (const row of item.trash ?? []) {
        trashMeta.push({
          id: row.id,
          owner: row.owner,
          name: row.name,
          created: row.created,
          reason: row.reason,
          ...(row.materialFamily !== undefined ? {materialFamily: row.materialFamily} : {}),
          ...(metaOn && row.alias !== undefined ? { alias: row.alias } : {}),
          ...(metaOn && row.memo !== undefined ? { memo: row.memo } : {}),
          ...(row.groupId !== undefined ? { groupId: row.groupId } : {}),
          ...(row.groupSize !== undefined ? { groupSize: row.groupSize } : {}),
          ...(row.groupIndex !== undefined ? { groupIndex: row.groupIndex } : {}),
          mime: row.mime,
          size: row.size,
          path: `trash/${trashMeta.length}`,
        });
        sum += row.size;
      }
      trashBytes += item.trashBytes ?? sum;
      entries += item.trash?.length ?? 0;
    }
    if (lineTrashOn) {
      let sum = 0;
      for (const row of item.lineTrash ?? []) {
        lineTrashMeta.push({ ...row.meta });
        for (const audioRow of row.audio) {
          lineTrashAudioMeta.push({
            trashId: row.meta.id,
            owner: item.work.id,
            key: audioRow.key,
            size: audioRow.size,
            path: `lineTrashAudio/${lineTrashAudioMeta.length}`,
          });
          sum += audioRow.size;
          entries += 1;
        }
      }
      lineTrashBytes += item.lineTrashBytes ?? sum;
    }
  }
  const manifest = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: '',
    kind,
    scope: 'split',
    part: { index: 1, total: 2, groupId: '' },
    cartridges,
    assets,
    sessions,
    prefs: [],
    ...(full ? { audio } : {}),
    ...(metaOn ? { includeMeta: true, meta: metaEntries } : {}),
    ...(trashOn ? { includeTrash: true, trash: trashMeta } : {}),
    ...(lineTrashOn
      ? { includeLineTrash: true, lineTrash: lineTrashMeta, lineTrashAudio: lineTrashAudioMeta }
      : {}),
    ...(takeDraftOn ? { includeTakeDraft: true } : {}),
  };
  let bytes = encodedSize(manifest) + prefsBytes;
  if (full) bytes += blobBytes + audioBytes + trashBytes + lineTrashBytes + 4096 + entries * 256;
  else bytes += 4096;
  return bytes;
}

function tooBig(item: WorkPayload, reason: string): Error {
  return new Error(
    `「${item.work.name}」1件だけでバックアップの${reason}上限を超えています。分割できません。` +
      '作品棚の各作品の［制作保存］（.byobu）を試すか、不要なログ・音声を整理してください（.byobuも上限を超える場合は保存できません）。',
  );
}

/**
 * Greedily packs complete works into independent groups that each satisfy the
 * existing backup limits. A work is never split across groups.
 */
export function planBackupGroups(
  items: WorkPayload[],
  opts: {
    kind: BackupKind;
    prefsBytes?: number;
    limits?: PlanLimits;
    includeMeta?: boolean;
    includeTrash?: boolean;
    includeLineTrash?: boolean;
    includeTakeDraft?: boolean;
  },
): WorkPayload[][] {
  const lim = {
    works: BACKUP_LIMITS.works,
    assets: BACKUP_LIMITS.assets,
    audio: BACKUP_LIMITS.audio,
    assetsAndAudio: BACKUP_LIMITS.assetsAndAudio,
    meta: BACKUP_LIMITS.meta,
    metaBytes: BACKUP_LIMITS.metaBytes,
    trash: BACKUP_LIMITS.trash,
    lineTrash: BACKUP_LIMITS.lineTrash,
    lineTrashAudio: BACKUP_LIMITS.lineTrashAudio,
    sessions: BACKUP_LIMITS.sessions,
    bytes: BACKUP_LIMITS.bytes,
    ...opts.limits,
  };
  const prefsBytes = opts.prefsBytes ?? 0;
  const metaOn = opts.kind === 'full' && (opts.includeMeta ?? items.some((item) => (item.meta?.length ?? 0) > 0));
  const trashOn = opts.kind === 'full' && (opts.includeTrash ?? items.some((item) => (item.trash?.length ?? 0) > 0));
  const lineTrashOn = opts.kind === 'full' && opts.includeLineTrash === true;
  const takeDraftOn = opts.kind === 'full' && opts.includeTakeDraft === true;
  const groups: WorkPayload[][] = [];
  let current: WorkPayload[] = [];
  let counts = {
    assets: 0, audio: 0, sessions: 0, meta: 0, metaBytes: 0, trash: 0,
    lineTrash: 0, lineTrashAudio: 0,
  };

  const reset = () => {
    current = [];
    counts = {
      assets: 0, audio: 0, sessions: 0, meta: 0, metaBytes: 0, trash: 0,
      lineTrash: 0, lineTrashAudio: 0,
    };
  };
  const exceeds = (next: typeof counts, works: number) =>
    works > lim.works ||
    next.assets > lim.assets ||
    next.audio > lim.audio ||
    next.assets + next.audio + next.trash + next.lineTrashAudio > lim.assetsAndAudio ||
    next.meta > lim.meta ||
    next.metaBytes > lim.metaBytes ||
    next.trash > lim.trash ||
    next.lineTrash > lim.lineTrash ||
    next.lineTrashAudio > lim.lineTrashAudio ||
    next.sessions > lim.sessions;
  const estimateFlags = { includeMeta: metaOn, includeTrash: trashOn, includeLineTrash: lineTrashOn, includeTakeDraft: takeDraftOn };

  for (const item of items) {
    const ownLineTrash = lineTrashOn ? item.lineTrash ?? [] : [];
    const own = {
      assets: item.assets.length,
      audio: item.audio.length,
      sessions: item.sessions.length,
      meta: metaOn ? item.meta?.length ?? 0 : 0,
      metaBytes: metaOn ? encodedSize(item.meta ?? []) : 0,
      trash: trashOn ? item.trash?.length ?? 0 : 0,
      lineTrash: ownLineTrash.length,
      lineTrashAudio: ownLineTrash.reduce((n, row) => n + row.audio.length, 0),
    };
    if (own.metaBytes > lim.metaBytes) throw tooBig(item, '容量');
    if (exceeds(own, 1)) throw tooBig(item, '件数');
    if (estimatePartBytes(opts.kind, [item], prefsBytes, estimateFlags) > lim.bytes) {
      throw tooBig(item, '容量');
    }
    const next = {
      assets: counts.assets + own.assets,
      audio: counts.audio + own.audio,
      sessions: counts.sessions + own.sessions,
      meta: counts.meta + own.meta,
      metaBytes: counts.metaBytes + own.metaBytes,
      trash: counts.trash + own.trash,
      lineTrash: counts.lineTrash + own.lineTrash,
      lineTrashAudio: counts.lineTrashAudio + own.lineTrashAudio,
    };
    if (
      current.length &&
      (exceeds(next, current.length + 1) ||
        estimatePartBytes(opts.kind, [...current, item], prefsBytes, estimateFlags) > lim.bytes)
    ) {
      groups.push(current);
      reset();
    }
    current.push(item);
    counts = {
      assets: counts.assets + own.assets,
      audio: counts.audio + own.audio,
      sessions: counts.sessions + own.sessions,
      meta: counts.meta + own.meta,
      metaBytes: counts.metaBytes + own.metaBytes,
      trash: counts.trash + own.trash,
      lineTrash: counts.lineTrash + own.lineTrash,
      lineTrashAudio: counts.lineTrashAudio + own.lineTrashAudio,
    };
  }
  if (current.length) groups.push(current);
  return groups;
}

export function uniqueWorkName(name: string, existing: Iterable<string>, suffix = '復元'): string {
  const taken = new Set(existing);
  if (!taken.has(name)) return name;
  const first = `${name}（${suffix}）`;
  if (!taken.has(first)) return first;
  for (let i = 2; ; i += 1) {
    const candidate = `${name}（${suffix}${i}）`;
    if (!taken.has(candidate)) return candidate;
  }
}

export function backupFileName(
  kind: BackupKind,
  opts: { date: string; scope: BackupScope; index?: number; total?: number },
): string {
  const ext = kind === 'light' ? 'json' : 'zip';
  if (opts.scope === 'selected') return `byobu-backup-${kind}-selected-${opts.date}.${ext}`;
  if (opts.scope === 'split') {
    return `byobu-backup-${kind}-split-${opts.date}-${opts.index ?? 1}of${opts.total ?? 2}.${ext}`;
  }
  return `byobu-backup-${kind}-${opts.date}.${ext}`;
}
