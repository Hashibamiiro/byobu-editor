import { t } from '../i18n/runtime';
import { projectRecord, verifyProduction } from './projectFormat';
import {
  BACKUP_FORMAT,
  BACKUP_LIMITS,
  MAX_BACKUP_BYTES,
  backupFileName,
  canReplaceAll,
  estimatePartBytes,
  isCompleteManifest,
  planBackupGroups,
  uniqueWorkName,
  validateAudioRows,
  validateManifest,
  type BackupAssetMeta,
  type BackupAssetMetaEntry,
  type BackupAudioMeta,
  type BackupKind,
  type BackupLineTrashAudioMeta,
  type BackupLineTrashMeta,
  type BackupManifest,
  type BackupPartRef,
  type BackupScope,
  type BackupTrashMeta,
  type WorkLineTrashPayload,
  type WorkPayload,
} from './backupModel';
import { archive } from './archive';
import { uuid } from './stable';
import { unzip } from 'fflate';
import Dexie, { type Table } from 'dexie';
import { db, type AssetTrashRecord, type LineTrashAudioRecord, type LineTrashRecord } from '../db/database';
import { takesTheirPlace } from '../db/sameWork.ts';
import { guessMimeForName } from './assetTrashModel';
import { withLeftNote } from './assetTrash';
import {
  applyAssetMeta,
  clearAssetMeta,
  collectAssetMeta,
  trashMetaValue,
  restoreAssetMetaSnapshot,
  snapshotAssetMeta,
  type AssetMetaEntry,
} from './assetMeta';
import {
  countTakeDraftsInWork,
  pruneTakeDraftConsent,
  readTakeDraft,
  sanitizeTakeDraftOnLine,
  sanitizeTakeDraftsInWork,
  stripTakeDraftFromLine,
  stripTakeDraftsFromCard,
  stripTakeDraftsFromWork,
} from './takeDraft';
import type { AssetRecord, CartridgeRecord, PrefRecord, SessionRecord } from '../types/storage';

export type {
  BackupKind,
  BackupScope,
  BackupPartRef,
  BackupManifest,
  BackupAssetMetaEntry,
  BackupTrashMeta,
} from './backupModel';

export type ExportMode = 'auto' | 'single' | 'split';

export interface ExportOptions {
  mode?: ExportMode;
  /** Subset of local cartridge IDs. Omit to export every local work. */
  workIds?: string[];
  /** Include asset aliases/memos (full ZIP only). Defaults to false. */
  includeMeta?: boolean;
  /** Include asset trash rows and groups (full ZIP only). Defaults to false. */
  includeTrash?: boolean;
  /** Include deleted-line archive rows and takes/memos (full ZIP only). Defaults to false. */
  includeLineTrash?: boolean;
  /** Include reading-text drafts (full ZIP only). Defaults to false. */
  includeTakeDraft?: boolean;
  signal?: AbortSignal;
}

export interface ExportPart {
  index: number;
  total: number;
  fileName: string;
  size: number;
  blob: Blob;
  scope: BackupScope;
  workIds: string[];
  workNames: string[];
}

export interface BackupExportResult {
  kind: BackupKind;
  mode: 'single' | 'split';
  complete: boolean;
  exportedAt: string;
  parts: ExportPart[];
}

export interface BackupWorkInfo {
  id: string;
  name: string;
  fileName: string;
  assetCount: number;
  sessions: number;
  audio: number;
  projectAudio: number;
  localMatch?: boolean;
}

export interface BackupInfo {
  fileName: string;
  kind: BackupKind;
  version: number;
  scope: BackupScope;
  complete: boolean;
  oldFormat: boolean;
  exportedAt: string;
  works: BackupWorkInfo[];
  assetCount: number;
  /** Chats; the memories of the reader, which are kept in the same table, are counted by themselves. */
  sessionCount: number;
  memoryCount?: number;
  audioCount: number;
  prefsCount: number;
  includeMeta: boolean;
  includeTrash: boolean;
  metaCount: number;
  trashCount: number;
  includeLineTrash?: boolean;
  /** Number of archived deleted lines (not their audio rows). */
  lineTrash?: number;
  includeTakeDraft?: boolean;
  takeDraftCount?: number;
  part?: BackupPartRef;
  warnings: string[];
}

type AudioRow = { owner: string; key: string; data: ArrayBuffer };

interface PreparedTrash {
  meta: BackupTrashMeta;
  blob: Blob;
}

interface PreparedLineTrash {
  meta: BackupLineTrashMeta;
  audio: Array<{ key: string; data: ArrayBuffer }>;
}

interface PreparedMedia {
  assets: AssetRecord[];
  rows: AudioRow[];
  trash: PreparedTrash[];
  lineTrash: PreparedLineTrash[];
}

export interface OpenedBackup {
  info: BackupInfo;
  manifest: BackupManifest;
  /** Extracted ZIP entries (empty for light JSON). */
  files: Map<string, Uint8Array>;
  /** @internal validated media, reused by restore */
  media: PreparedMedia;
}

export interface RestoreOptions {
  /** Default is 'new': selected works are added with fresh IDs. */
  mode?: 'new' | 'replace';
  /** Default is every work in the backup. */
  workIds?: string[];
  signal?: AbortSignal;
  /** Test hook. Defaults to window.confirm for replace-all. */
  confirm?: (message: string) => boolean | Promise<boolean>;
}

export interface RestoreResult {
  cartridges: number;
  assets: number;
  sessions: number;
  audio: number;
  prefs: number;
  meta: number;
  trash: number;
  lineTrash: number;
  mode: 'new' | 'replace';
  ids: string[];
  /** Of these, the ones that were here before as well: only for them does what is kept outside the database still hold. */
  stayed: string[];
}

function abortError(message: string): Error {
  const error = new Error(message);
  error.name = 'AbortError';
  return error;
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

function checkAbort(signal: AbortSignal | undefined, message: string): void {
  if (signal?.aborted) throw abortError(message);
}

const encoder = new TextEncoder();
const identity = (c: CartridgeRecord) =>
  // Local reading drafts are excluded from backup identity/matching as well as payloads.
  JSON.stringify([c.name, c.fileName, c.importedAt, c.assetCount, stripTakeDraftsFromCard(c.card), c.sceneManifest]);

const chatsIn = (sessions: readonly { kind?: string }[]): number => sessions.filter((s) => s.kind !== 'memory').length;

function tooManyPrefs(prefs: PrefRecord[]): Error {
  return new Error(
    `設定数（${prefs.length}件）が一括バックアップの上限${BACKUP_LIMITS.prefs}件を超えています。` +
      '設定を減らすか、書き出す作品を選択してください。',
  );
}

function singleOverflowError(
  kind: BackupKind,
  payloads: WorkPayload[],
  prefs: PrefRecord[],
  allWorks: boolean,
): Error {
  const works = payloads.length;
  const assets = payloads.reduce((n, p) => n + p.assets.length, 0);
  const audio = payloads.reduce((n, p) => n + p.audio.length, 0);
  const metaCount = payloads.reduce((n, p) => n + (p.meta?.length ?? 0), 0);
  const trash = payloads.reduce((n, p) => n + (p.trash?.length ?? 0), 0);
  const lineTrash = payloads.reduce((n, p) => n + (p.lineTrash?.length ?? 0), 0);
  const lineTrashAudio = payloads.reduce(
    (n, p) => n + (p.lineTrash ?? []).reduce((m, row) => m + row.audio.length, 0),
    0,
  );
  const sessions = payloads.reduce((n, p) => n + p.sessions.length, 0);
  let reason = '';
  if (works > BACKUP_LIMITS.works) {
    reason = `作品数（${works}件）が一括バックアップの上限${BACKUP_LIMITS.works}件を超えています。`;
  } else if (assets > BACKUP_LIMITS.assets) {
    reason = `素材数（${assets}件）が一括バックアップの上限を超えています。`;
  } else if (audio > BACKUP_LIMITS.audio) {
    reason = `音声・制作記録（${audio}件）が一括バックアップの上限を超えています。`;
  } else if (metaCount > BACKUP_LIMITS.meta) {
    reason = `素材の表示名・メモ（${metaCount}件）が一括バックアップの上限を超えています。`;
  } else if (trash > BACKUP_LIMITS.trash) {
    reason = `ごみ箱の素材（${trash}件）が一括バックアップの上限を超えています。`;
  } else if (lineTrash > BACKUP_LIMITS.lineTrash) {
    reason = `削除した行（${lineTrash}件）が一括バックアップの上限を超えています。`;
  } else if (lineTrashAudio > BACKUP_LIMITS.lineTrashAudio) {
    reason = `削除した行の音声（${lineTrashAudio}件）が一括バックアップの上限を超えています。`;
  } else if (assets + audio + trash + lineTrashAudio > BACKUP_LIMITS.assetsAndAudio) {
    reason = `素材・音声・ごみ箱の合計（${assets + audio + trash + lineTrashAudio}件）が一括バックアップの上限を超えています。`;
  } else if (sessions > BACKUP_LIMITS.sessions) {
    reason = `ログ数（${sessions}件）が一括バックアップの上限を超えています。`;
  } else if (allWorks && prefs.length > BACKUP_LIMITS.prefs) {
    reason = `設定数（${prefs.length}件）が一括バックアップの上限を超えています。`;
  } else if (allWorks) {
    reason = '設定を含むとバックアップの容量が復元上限1GBを超えます。';
  } else {
    reason = 'バックアップの容量が単一ファイルの上限1GBを超えています。';
  }
  const hint = kind === 'full' ? '分割バックアップを使用するか、' : '作品を分けるか、';
  return new Error(
    `${reason}単一ファイルにはまとめられません。${hint}` +
      '作品棚の各作品の［制作保存］から .byobu を保存してください。',
  );
}

interface ExportSnapshot {
  cartridges: CartridgeRecord[];
  assets: AssetRecord[];
  allAudio: AudioRow[];
  prefs: PrefRecord[];
  payloads: WorkPayload[];
  assetByKey: Map<string, AssetRecord>;
  audioByOwner: Map<string, AudioRow[]>;
  trash: AssetTrashRecord[];
  trashByKey: Map<string, AssetTrashRecord>;
  lineTrash: LineTrashRecord[];
  lineTrashAudio: LineTrashAudioRecord[];
  lineTrashAudioByTrash: Map<string, LineTrashAudioRecord[]>;
  isAll: boolean;
}

const assetKey = (cartridgeId: string, name: string) => JSON.stringify([cartridgeId, name]);

function toBackupLineTrashMeta(row: LineTrashRecord, includeTakeDraft = false): BackupLineTrashMeta {
  const meta: BackupLineTrashMeta = {
    id: row.id,
    owner: row.owner,
    index: row.index,
    created: row.created,
    speaker: row.speaker,
    text: row.text,
    line: includeTakeDraft
      ? sanitizeTakeDraftOnLine(structuredClone(row.line))
      : stripTakeDraftFromLine(structuredClone(row.line)),
    takeCount: row.takeCount,
    memoCount: row.memoCount,
  };
  if (row.lineId !== undefined) meta.lineId = row.lineId;
  if (row.prevLineId !== undefined) meta.prevLineId = row.prevLineId;
  if (row.nextLineId !== undefined) meta.nextLineId = row.nextLineId;
  if (row.transferredCast !== undefined) meta.transferredCast = [...row.transferredCast];
  if (row.transferredCg !== undefined) meta.transferredCg = row.transferredCg;
  if (row.closedCg !== undefined) meta.closedCg = { ...row.closedCg };
  if (row.heldCg !== undefined) meta.heldCg = { ...row.heldCg };
  if (row.transferredBackdrop !== undefined) meta.transferredBackdrop = row.transferredBackdrop;
  if (row.backdropTransferProof !== undefined) meta.backdropTransferProof = row.backdropTransferProof;
  return meta;
}

function toBackupTrashMeta(row: AssetTrashRecord, includeMeta: boolean): BackupTrashMeta {
  const meta: BackupTrashMeta = {
    id: row.id,
    owner: row.owner,
    name: row.name,
    created: row.created,
    reason: row.reason,
    ...(row.materialFamily !== undefined ? {materialFamily: row.materialFamily} : {}),
    mime: row.blob.type || guessMimeForName(row.name) || 'application/octet-stream',
    size: row.blob.size,
  };
  if (includeMeta) {
    const alias = trashMetaValue(row.name, 'alias', row.alias), memo = trashMetaValue(row.name, 'memo', row.memo);
    if (alias !== undefined) meta.alias = alias;
    if (memo !== undefined) meta.memo = memo;
  }
  if (row.groupId !== undefined) meta.groupId = row.groupId;
  if (row.groupSize !== undefined) meta.groupSize = row.groupSize;
  if (row.groupIndex !== undefined) meta.groupIndex = row.groupIndex;
  return meta;
}

async function readSnapshot(
  kind: BackupKind,
  workIds: string[] | undefined,
  includeMeta: boolean,
  includeTrash: boolean,
  includeLineTrash: boolean,
  includeTakeDraft: boolean,
): Promise<ExportSnapshot> {
  const full = kind === 'full';
  const metaOn = full && includeMeta;
  const trashOn = full && includeTrash;
  const lineTrashOn = full && includeLineTrash;
  const takeDraftOn = full && includeTakeDraft;
  const lineTrashDraftOn = lineTrashOn && takeDraftOn;
  return db.transaction('r', db.tables, async () => {
    const allCartridges = await db.cartridges.toArray();
    // What a tab has written for a work after it was deleted belongs to none, and is never seen: no reason to give no backup at all.
    const everyId = new Set(allCartridges.map((c) => c.id)), owned = <T extends { owner: string }>(rows: T[]): T[] => rows.filter((row) => everyId.has(row.owner));
    let cartridges = allCartridges;
    if (workIds !== undefined) {
      if (!Array.isArray(workIds) || !workIds.length) throw new Error('作品を選択してください。');
      if (new Set(workIds).size !== workIds.length) throw new Error('選択した作品が重複しています。');
      const wanted = new Set(workIds);
      cartridges = allCartridges.filter((c) => wanted.has(c.id));
      if (cartridges.length !== wanted.size) throw new Error('選択した作品が見つかりません。');
    }
    if (!cartridges.length) {
      throw new Error(
        full
          ? '作品を登録してから制作ZIPを保存してください。'
          : '作品を含まないバックアップは使用できません。',
      );
    }
    const ids = new Set(cartridges.map((c) => c.id));
    const isAll = cartridges.length === allCartridges.length && allCartridges.every((c) => ids.has(c.id));
    // Strip local reading drafts unless explicitly opted in for a full ZIP backup.
    cartridges = cartridges.map(({ workFileInstance: _local, ...c }) => (takeDraftOn ? sanitizeTakeDraftsInWork(c) : stripTakeDraftsFromWork(c)));
    const allRequested = workIds === undefined || isAll;
    const [allAssets, allSessions, prefs, everyAudio, allTrash, everyLineTrash, everyLineTrashAudio] = await Promise.all([
      db.assets.toArray(),
      db.sessions.toArray(),
      db.prefs.toArray(),
      full ? db.audio.toArray() : Promise.resolve([] as AudioRow[]),
      trashOn ? db.assetTrash.toArray() : Promise.resolve([] as AssetTrashRecord[]),
      lineTrashOn ? db.lineTrash.toArray() : Promise.resolve([] as LineTrashRecord[]),
      lineTrashOn ? db.lineTrashAudio.toArray() : Promise.resolve([] as LineTrashAudioRecord[]),
    ]);
    const allAudioRaw = owned(everyAudio), allLineTrashRaw = owned(everyLineTrash), allLineTrashAudioRaw = owned(everyLineTrashAudio);
    const assets = allAssets.filter((a) => ids.has(a.cartridgeId));
    if (assets.some((a) => !a.blob?.size)) throw new Error('空の素材は保存できません。');
    const sessions = allSessions.filter((s) => ids.has(s.cartridgeId));
    const allAudio: AudioRow[] = allAudioRaw.map(({ owner, key, data }) => ({ owner, key, data }));
    const audio =
      !full
        ? []
        : workIds === undefined || isAll
          ? allAudio
          : allAudio.filter((r) => ids.has(r.owner));
    const trash = trashOn
      ? allTrash.filter((row) => ids.has(row.owner)).sort((a, b) => a.id.localeCompare(b.id))
      : [];
    if (trash.some((row) => !row.blob?.size)) throw new Error('空のごみ箱素材は保存できません。');
    if (lineTrashOn && allRequested && allLineTrashRaw.some((row) => !ids.has(row.owner))) {
      throw new Error('削除した行の情報が不正です。');
    }
    const lineTrash = lineTrashOn
      ? allLineTrashRaw.filter((row) => ids.has(row.owner)).sort((a, b) => a.id.localeCompare(b.id))
      : [];
    const lineTrashIds = new Set(lineTrash.map((row) => row.id));
    const lineTrashAudio = lineTrashOn
      ? allLineTrashAudioRaw.filter((row) => {
          if (!ids.has(row.owner)) {
            if (allRequested) throw new Error('削除した行の音声情報が不正です。');
            return false;
          }
          if (!lineTrashIds.has(row.trashId)) throw new Error('削除した行の音声情報が不正です。');
          return true;
        }).sort((a, b) => (a.trashId + '\0' + a.key).localeCompare(b.trashId + '\0' + b.key))
      : [];
    const lineTrashAudioByTrash = new Map<string, LineTrashAudioRecord[]>();
    for (const row of lineTrashAudio) {
      const list = lineTrashAudioByTrash.get(row.trashId) ?? [];
      list.push(row);
      lineTrashAudioByTrash.set(row.trashId, list);
    }
    const assetByKey = new Map<string, AssetRecord>();
    for (const asset of assets) assetByKey.set(assetKey(asset.cartridgeId, asset.name), asset);
    const audioByOwner = new Map<string, AudioRow[]>();
    for (const row of audio) {
      const list = audioByOwner.get(row.owner) ?? [];
      list.push(row);
      audioByOwner.set(row.owner, list);
    }
    if (full && (workIds === undefined || isAll)) {
      // Validate orphan/duplicate/cache rows before any splitting drops them.
      validateAudioRows({ cartridges } as BackupManifest, audio);
    }
    const payloads: WorkPayload[] = cartridges.map((work) => {
      const wa = assets.filter((a) => a.cartridgeId === work.id);
      const wrows = audioByOwner.get(work.id) ?? [];
      const ws = sessions.filter((s) => s.cartridgeId === work.id);
      const wrested = trash.filter((row) => row.owner === work.id), left = new Map<string, AssetTrashRecord>();
      if (metaOn) {
        // What an earlier version left under the name of a deleted material is with none of those that are there.
        const live = new Set(wa.map((a) => a.name)), named = new Map<string, AssetTrashRecord[]>();
        for (const row of wrested) if (!live.has(row.name)) named.set(row.name, [...(named.get(row.name) ?? []), row]);
        for (const rows of named.values()) { const row = withLeftNote(work.id, rows, false); if (row) left.set(row.id, row); }
      }
      const wtrash = wrested.map((row) => toBackupTrashMeta(left.get(row.id) ?? row, metaOn));
      let wlineTrash: WorkLineTrashPayload[] = [];
      if (lineTrashOn) {
        wlineTrash = lineTrash.filter((row) => row.owner === work.id).map((row) => ({
          meta: toBackupLineTrashMeta(row, lineTrashDraftOn),
          audio: (lineTrashAudioByTrash.get(row.id) ?? []).map((audioRow) => ({
            key: audioRow.key,
            size: audioRow.data.byteLength,
          })),
        }));
      }
      let wmeta: BackupAssetMetaEntry[] = [];
      if (metaOn) {
        const entries = collectAssetMeta(work.id, wa.map((a) => a.name), { aliases: true, memos: true });
        wmeta = entries.map((entry) => ({
          cartridgeId: work.id,
          name: entry.name,
          ...(entry.alias !== undefined ? { alias: entry.alias } : {}),
          ...(entry.memo !== undefined ? { memo: entry.memo } : {}),
        }));
      }
      return {
        work,
        assets: wa.map((a) => ({ cartridgeId: a.cartridgeId, name: a.name, mime: a.mime, size: a.blob.size })),
        sessions: ws,
        audio: full ? wrows.map((r) => ({ key: r.key, size: r.data.byteLength })) : [],
        meta: wmeta,
        trash: wtrash,
        lineTrash: wlineTrash,
        blobBytes: full ? wa.reduce((n, a) => n + a.blob.size, 0) : 0,
        audioBytes: full ? wrows.reduce((n, r) => n + r.data.byteLength, 0) : 0,
        trashBytes: full ? wtrash.reduce((n, r) => n + r.size, 0) : 0,
        lineTrashBytes: full
          ? wlineTrash.reduce((n, row) => n + row.audio.reduce((m, a) => m + a.size, 0), 0)
          : 0,
      };
    });
    return {
      cartridges, assets, allAudio, prefs, payloads, assetByKey, audioByOwner, isAll,
      trash, trashByKey: new Map(trash.map((row) => [row.id, row])),
      lineTrash, lineTrashAudio, lineTrashAudioByTrash,
    };
  });
}

async function buildPart(args: {
  kind: BackupKind;
  items: WorkPayload[];
  version: number;
  scope: BackupScope;
  part?: BackupPartRef;
  includePrefs: boolean;
  includeMeta: boolean;
  includeTrash: boolean;
  includeLineTrash: boolean;
  includeTakeDraft: boolean;
  prefs: PrefRecord[];
  snapshot: ExportSnapshot;
  exportedAt: string;
  date: string;
  index: number;
  total: number;
  signal?: AbortSignal;
}): Promise<ExportPart> {
  const { kind, items, snapshot, scope, signal } = args;
  checkAbort(signal, 'バックアップの作成を取り消しました。');
  const assets: BackupAssetMeta[] = [];
  const assetBlobs: Blob[] = [];
  const audioMeta: BackupAudioMeta[] = [];
  const audioRows: AudioRow[] = [];
  const metaEntries: BackupAssetMetaEntry[] = [];
  const trashMeta: BackupTrashMeta[] = [];
  const trashBlobs: Blob[] = [];
  const lineTrashMeta: BackupLineTrashMeta[] = [];
  const lineTrashAudioMeta: BackupLineTrashAudioMeta[] = [];
  const lineTrashAudioRows: LineTrashAudioRecord[] = [];
  const sessions: SessionRecord[] = [];
  for (const item of items) {
    for (const asset of item.assets) {
      const key = assetKey(asset.cartridgeId, asset.name);
      const record = snapshot.assetByKey.get(key);
      if (!record) throw new Error(`素材「${asset.name}」が見つかりません。`);
      assets.push({
        cartridgeId: asset.cartridgeId,
        name: asset.name,
        mime: asset.mime,
        ...(kind === 'full' ? { path: `assets/${assets.length}` } : {}),
      });
      assetBlobs.push(record.blob);
    }
    sessions.push(...item.sessions);
    if (kind === 'full') {
      const rows = snapshot.audioByOwner.get(item.work.id) ?? [];
      for (const row of rows) {
        audioMeta.push({ owner: row.owner, key: row.key, size: row.data.byteLength });
        audioRows.push(row);
      }
      if (args.includeMeta) {
        for (const entry of item.meta ?? []) {
          metaEntries.push({
            cartridgeId: item.work.id,
            name: entry.name,
            ...(entry.alias !== undefined ? { alias: entry.alias } : {}),
            ...(entry.memo !== undefined ? { memo: entry.memo } : {}),
          });
        }
      }
      if (args.includeTrash) {
        for (const row of item.trash ?? []) {
          const record = snapshot.trashByKey.get(row.id);
          if (!record || record.owner !== item.work.id) {
            throw new Error(`ごみ箱「${row.name}」が見つかりません。`);
          }
          const mime = record.blob.type || guessMimeForName(record.name) || 'application/octet-stream';
          trashMeta.push({
            id: row.id,
            owner: item.work.id,
            name: row.name,
            created: row.created,
            reason: row.reason,
            ...(row.materialFamily !== undefined ? {materialFamily: row.materialFamily} : {}),
            ...(args.includeMeta && row.alias !== undefined ? { alias: row.alias } : {}),
            ...(args.includeMeta && row.memo !== undefined ? { memo: row.memo } : {}),
            ...(row.groupId !== undefined ? { groupId: row.groupId } : {}),
            ...(row.groupSize !== undefined ? { groupSize: row.groupSize } : {}),
            ...(row.groupIndex !== undefined ? { groupIndex: row.groupIndex } : {}),
            mime,
            size: record.blob.size,
            path: `trash/${trashMeta.length}`,
          });
          trashBlobs.push(record.blob);
        }
      }
      if (args.includeLineTrash) {
        for (const row of item.lineTrash ?? []) {
          const stored = snapshot.lineTrashAudioByTrash.get(row.meta.id) ?? [];
          const byKey = new Map(stored.map((audio) => [audio.key, audio]));
          lineTrashMeta.push({
            id: row.meta.id,
            owner: item.work.id,
            index: row.meta.index,
            created: row.meta.created,
            speaker: row.meta.speaker,
            text: row.meta.text,
            line: (args.includeLineTrash && args.includeTakeDraft)
              ? sanitizeTakeDraftOnLine(structuredClone(row.meta.line))
              : stripTakeDraftFromLine(structuredClone(row.meta.line)),
            ...(row.meta.lineId !== undefined ? { lineId: row.meta.lineId } : {}),
            ...(row.meta.prevLineId !== undefined ? { prevLineId: row.meta.prevLineId } : {}),
            ...(row.meta.nextLineId !== undefined ? { nextLineId: row.meta.nextLineId } : {}),
            ...(row.meta.transferredCast !== undefined
              ? { transferredCast: [...row.meta.transferredCast] }
              : {}),
            ...(row.meta.transferredCg !== undefined ? { transferredCg: row.meta.transferredCg } : {}),
            ...(row.meta.closedCg !== undefined ? { closedCg: { ...row.meta.closedCg } } : {}),
            ...(row.meta.heldCg !== undefined ? { heldCg: { ...row.meta.heldCg } } : {}),
            ...(row.meta.transferredBackdrop !== undefined ? { transferredBackdrop: row.meta.transferredBackdrop } : {}),
            ...(row.meta.backdropTransferProof !== undefined ? { backdropTransferProof: row.meta.backdropTransferProof } : {}),
            takeCount: row.meta.takeCount,
            memoCount: row.meta.memoCount,
          });
          for (const audio of row.audio) {
            const record = byKey.get(audio.key);
            if (!record || record.owner !== item.work.id || record.data.byteLength !== audio.size) {
              throw new Error(`削除した行の音声「${audio.key}」が見つかりません。`);
            }
            byKey.delete(audio.key);
            lineTrashAudioMeta.push({
              trashId: row.meta.id,
              owner: item.work.id,
              key: audio.key,
              size: record.data.byteLength,
              path: `lineTrashAudio/${lineTrashAudioMeta.length}`,
            });
            lineTrashAudioRows.push(record);
          }
          if (byKey.size) throw new Error('削除した行の音声情報が不正です。');
        }
      }
    }
  }
  const manifest: BackupManifest = {
    format: BACKUP_FORMAT,
    version: args.version,
    exportedAt: args.exportedAt,
    kind,
    ...(args.version === 3 ? { scope } : {}),
    ...(args.part ? { part: args.part } : {}),
    cartridges: items.map((i) => i.work),
    assets,
    sessions,
    prefs: args.includePrefs ? args.prefs : [],
    ...(kind === 'full' ? { audio: audioMeta } : {}),
    ...(kind === 'full' && args.includeMeta ? { includeMeta: true, meta: metaEntries } : {}),
    ...(kind === 'full' && args.includeTrash ? { includeTrash: true, trash: trashMeta } : {}),
    ...(kind === 'full' && args.includeLineTrash
      ? { includeLineTrash: true, lineTrash: lineTrashMeta, lineTrashAudio: lineTrashAudioMeta }
      : {}),
    ...(kind === 'full' && args.includeTakeDraft ? { includeTakeDraft: true } : {}),
  };
  validateManifest(manifest);
  if (kind === 'full') await checkAudio(manifest, audioRows);
  checkAbort(signal, 'バックアップの作成を取り消しました。');
  const metadata = encoder.encode(JSON.stringify(manifest));
  let estimated = metadata.length + audioRows.reduce((n, r) => n + r.data.byteLength, 0);
  if (kind === 'full') {
    estimated += assetBlobs.reduce((n, b) => n + b.size, 0);
    estimated += trashBlobs.reduce((n, b) => n + b.size, 0);
    estimated += lineTrashAudioRows.reduce((n, r) => n + r.data.byteLength, 0);
  }
  const sizeError = () =>
    new Error(kind === 'light' ? '軽量版が復元上限1GBを超えます。' : '制作ZIPが復元上限1GBを超えます。');
  if (estimated > MAX_BACKUP_BYTES) throw sizeError();

  let blob: Blob;
  if (kind === 'full') {
    const zip = archive();
    zip.add('manifest.json', metadata);
    for (let i = 0; i < assetBlobs.length; i += 1) {
      checkAbort(signal, 'バックアップの作成を取り消しました。');
      zip.add(`assets/${i}`, new Uint8Array(await assetBlobs[i].arrayBuffer()));
    }
    for (let i = 0; i < audioRows.length; i += 1) {
      checkAbort(signal, 'バックアップの作成を取り消しました。');
      zip.add(`audio/${i}`, new Uint8Array(audioRows[i].data));
    }
    for (let i = 0; i < trashBlobs.length; i += 1) {
      checkAbort(signal, 'バックアップの作成を取り消しました。');
      zip.add(`trash/${i}`, new Uint8Array(await trashBlobs[i].arrayBuffer()));
    }
    for (let i = 0; i < lineTrashAudioRows.length; i += 1) {
      checkAbort(signal, 'バックアップの作成を取り消しました。');
      zip.add(`lineTrashAudio/${i}`, new Uint8Array(lineTrashAudioRows[i].data));
    }
    blob = zip.finish();
    if (blob.size > MAX_BACKUP_BYTES) throw sizeError();
  } else {
    blob = new Blob([JSON.stringify(manifest)], { type: 'application/json' });
    if (blob.size > MAX_BACKUP_BYTES) throw sizeError();
  }
  const workIds = items.map((i) => i.work.id);
  const workNames = items.map((i) => i.work.name);
  return {
    index: args.index,
    total: args.total,
    fileName: backupFileName(kind, {
      date: args.date,
      scope,
      index: args.index,
      total: args.total,
    }),
    size: blob.size,
    blob,
    scope,
    workIds,
    workNames,
  };
}

/**
 * Export all or selected works.
 * - single: one file; fails with a clear limit error when it cannot fit.
 * - split: independent files in limit-bounded groups (one file if it fits).
 * - auto (default): single when it fits, split otherwise.
 * Only a complete single backup contains settings and can later replace all.
 */
export async function exportBackup(
  kind: BackupKind,
  options: ExportOptions = {},
): Promise<BackupExportResult> {
  if (kind !== 'light' && kind !== 'full') throw new Error('書き出し形式の指定が不正です。');
  const mode = options.mode ?? 'auto';
  if (!['auto', 'single', 'split'].includes(mode)) throw new Error('書き出し方法の指定が不正です。');
  if (options.includeMeta !== undefined && typeof options.includeMeta !== 'boolean') {
    throw new Error('書き出しオプションの指定が不正です。');
  }
  if (options.includeTrash !== undefined && typeof options.includeTrash !== 'boolean') {
    throw new Error('書き出しオプションの指定が不正です。');
  }
  if (options.includeLineTrash !== undefined && typeof options.includeLineTrash !== 'boolean') {
    throw new Error('書き出しオプションの指定が不正です。');
  }
  if (options.includeTakeDraft !== undefined && typeof options.includeTakeDraft !== 'boolean') {
    throw new Error('書き出しオプションの指定が不正です。');
  }
  const requestedMeta = options.includeMeta === true;
  const requestedTrash = options.includeTrash === true;
  const requestedLineTrash = options.includeLineTrash === true;
  if (kind === 'light' && (requestedMeta || requestedTrash || requestedLineTrash)) {
    throw new Error('軽量バックアップには素材の表示名・メモやごみ箱、削除した行を含められません。');
  }
  const includeMeta = kind === 'full' && requestedMeta;
  const includeTrash = kind === 'full' && requestedTrash;
  const includeLineTrash = kind === 'full' && requestedLineTrash;
  const includeTakeDraft = kind === 'full' && options.includeTakeDraft === true;
  const signal = options.signal;
  checkAbort(signal, 'バックアップの作成を取り消しました。');
  const snap = await readSnapshot(kind, options.workIds, includeMeta, includeTrash, includeLineTrash, includeTakeDraft);
  checkAbort(signal, 'バックアップの作成を取り消しました。');
  const exportedAt = new Date().toISOString();
  const date = exportedAt.slice(0, 10);
  const payloads = snap.payloads;
  const isAll = snap.isAll;
  const prefsBytes = isAll ? encoder.encode(JSON.stringify(snap.prefs)).length : 0;
  const prefsTooMany = isAll && snap.prefs.length > BACKUP_LIMITS.prefs;
  const flags = { includeMeta, includeTrash, includeLineTrash, includeTakeDraft };
  // Planning with the strictest limits; a single work that cannot fit throws here.
  let groups = planBackupGroups(payloads, { kind, prefsBytes: 0, ...flags });
  const baseFits = groups.length <= 1 && estimatePartBytes(kind, payloads, 0, flags) <= MAX_BACKUP_BYTES;
  const singleFits =
    baseFits && (!isAll || (!prefsTooMany && estimatePartBytes(kind, payloads, prefsBytes, flags) <= MAX_BACKUP_BYTES));

  if (mode === 'single' && !singleFits) {
    if (prefsTooMany && baseFits) throw tooManyPrefs(snap.prefs);
    throw singleOverflowError(kind, payloads, snap.prefs, isAll);
  }
  if ((mode === 'single' || mode === 'auto' || mode === 'split') && singleFits) {
    const scope: BackupScope = isAll ? 'complete' : 'selected';
    const version = 3;
    const part = await buildPart({
      kind,
      items: payloads,
      version,
      scope,
      includePrefs: isAll,
      includeMeta,
      includeTrash,
      includeLineTrash,
      includeTakeDraft,
      prefs: snap.prefs,
      snapshot: snap,
      exportedAt,
      date,
      index: 1,
      total: 1,
      signal,
    });
    return {
      kind,
      mode: 'single',
      complete: isAll,
      exportedAt,
      parts: [part],
    };
  }
  if (baseFits) {
    // The works fit in one group; only settings (count/bytes) prevent a single.
    if (prefsTooMany) throw tooManyPrefs(snap.prefs);
    throw singleOverflowError(kind, payloads, snap.prefs, isAll);
  }
  groups = planBackupGroups(payloads, { kind, prefsBytes: 0, ...flags });
  if (groups.length < 2) throw singleOverflowError(kind, payloads, snap.prefs, isAll);
  const total = groups.length;
  const groupId = uuid();
  const parts: ExportPart[] = [];
  for (let i = 0; i < total; i += 1) {
    checkAbort(signal, 'バックアップの作成を取り消しました。');
    const part = await buildPart({
      kind,
      items: groups[i],
      version: 3,
      scope: 'split',
      part: { index: i + 1, total, groupId },
      includePrefs: false,
      includeMeta,
      includeTrash,
      includeLineTrash,
      includeTakeDraft,
      prefs: [],
      snapshot: snap,
      exportedAt,
      date,
      index: i + 1,
      total,
      signal,
    });
    parts.push(part);
  }
  return { kind, mode: 'split', complete: false, exportedAt, parts };
}

/** Legacy whole-environment single-file exports. */
export async function exportLightBackup(): Promise<Blob> {
  const result = await exportBackup('light', { mode: 'single' });
  return result.parts[0].blob;
}

export async function exportFullBackup(): Promise<Blob> {
  const result = await exportBackup('full', { mode: 'single' });
  return result.parts[0].blob;
}

async function checkAudio(manifest: BackupManifest, rows: AudioRow[]): Promise<void> {
  const byOwner = validateAudioRows(manifest, rows);
  for (const c of manifest.cartridges) {
    await verifyProduction(byOwner.get(c.id)!, c.card.data.extensions?.byobu?.lines?.length ?? 0);
  }
}

/** Decode adopted takes inside archived deleted lines before accepting a backup. */
async function checkLineTrashAudio(items: PreparedLineTrash[]): Promise<void> {
  for (const item of items) {
    if (!item.audio.some((row) => row.key.startsWith('choice:'))) continue;
    await verifyProduction(
      item.audio.map((row) => ({ key: row.key, data: row.data })),
      item.meta.index + 1,
    );
  }
}

async function unzipBackup(bytes: Uint8Array): Promise<Record<string, Uint8Array>> {
  return new Promise<Record<string, Uint8Array>>((resolve, reject) => {
    let sum = 0;
    const paths = new Set<string>();
    unzip(
      bytes,
      {
        filter: (f) => {
          if (paths.has(f.name)) throw Error('ZIP内に同じ名前のファイルが重複しています。');
          if (paths.size >= BACKUP_LIMITS.entries || (sum += f.originalSize) > MAX_BACKUP_BYTES) {
            throw Error('ZIPの上限を超えました。');
          }
          paths.add(f.name);
          return true;
        },
      },
      (err, data) => (err ? reject(err) : resolve(data)),
    );
  })
    .catch((e) => {
      if (e instanceof Error && (e.message.includes('上限') || e.message.includes('重複'))) throw e;
      throw new Error('バックアップZIPを展開できませんでした。');
    })
    .then((files) => {
      if (Object.values(files).reduce((n, v) => n + v.length, 0) > MAX_BACKUP_BYTES) {
        throw new Error('展開容量が上限を超えました。');
      }
      return files;
    });
}

/** @internal Exported for focused duplicate-path regression tests. */
export function materializeFull(manifest: BackupManifest, files: Map<string, Uint8Array>): PreparedMedia {
  validateManifest(manifest);
  const assets: AssetRecord[] = [];
  const usedPaths = new Set<string>(['manifest.json']);
  const claimPath = (path: string | undefined): string => {
    if (!path || usedPaths.has(path)) throw new Error('ZIPのファイル参照が重複しています。');
    usedPaths.add(path);
    return path;
  };
  for (const meta of manifest.assets) {
    const path = claimPath(meta.path);
    const bytes = files.get(path);
    if (!bytes?.length) throw new Error(`バックアップ内のアセット「${meta.name}」が見つかりません。`);
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    assets.push({
      cartridgeId: meta.cartridgeId,
      name: meta.name,
      mime: meta.mime,
      blob: new Blob([copy.buffer], { type: meta.mime }),
    });
  }
  const ids = new Set(manifest.cartridges.map((c) => c.id));
  const rows: AudioRow[] = (manifest.audio ?? []).map(({ owner, key, size }, i) => {
    const path = claimPath(`audio/${i}`);
    const bytes = files.get(path);
    if (!ids.has(owner) || typeof key !== 'string' || !bytes || bytes.length !== size) {
      throw new Error('制作音声の参照またはサイズが不正です。');
    }
    return { owner, key, data: new Uint8Array(bytes).buffer };
  });
  const trash: PreparedTrash[] = (manifest.trash ?? []).map((meta, i) => {
    if (meta.path && usedPaths.has(meta.path)) throw new Error('ZIPのファイル参照が重複しています。');
    const path = meta.path ? claimPath(meta.path) : undefined;
    const bytes = path ? files.get(path) : undefined;
    if (!bytes || !bytes.length || bytes.length !== meta.size) {
      throw new Error(`バックアップ内のごみ箱素材「${meta.name}」が見つかりません。`);
    }
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return {
      meta: { ...meta, path: `trash/${i}` },
      blob: new Blob([copy.buffer], { type: meta.mime }),
    };
  });
  const keepLineTrashDraft = manifest.kind === 'full' && manifest.includeLineTrash === true && manifest.includeTakeDraft === true;
  const lineTrash: PreparedLineTrash[] = (manifest.lineTrash ?? []).map((meta) => ({
    meta: {
      ...meta,
      ...(meta.lineId !== undefined ? { lineId: meta.lineId } : {}),
      ...(meta.prevLineId !== undefined ? { prevLineId: meta.prevLineId } : {}),
      ...(meta.nextLineId !== undefined ? { nextLineId: meta.nextLineId } : {}),
      line: keepLineTrashDraft
        ? sanitizeTakeDraftOnLine(structuredClone(meta.line))
        : stripTakeDraftFromLine(structuredClone(meta.line)),
    },
    audio: [],
  }));
  const lineTrashById = new Map(lineTrash.map((item) => [item.meta.id, item]));
  (manifest.lineTrashAudio ?? []).forEach((meta, i) => {
    const path = claimPath(meta.path || `lineTrashAudio/${i}`);
    if (path !== `lineTrashAudio/${i}`) {
      throw new Error('削除した行の音声の参照またはサイズが不正です。');
    }
    const bytes = files.get(path);
    if (!bytes || bytes.length !== meta.size) {
      throw new Error('削除した行の音声の参照またはサイズが不正です。');
    }
    const target = lineTrashById.get(meta.trashId);
    if (!target || target.meta.owner !== meta.owner) {
      throw new Error('削除した行の音声の参照またはサイズが不正です。');
    }
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    target.audio.push({ key: meta.key, data: copy.buffer });
  });
  const decoder = new TextDecoder('utf-8', { fatal: true });
  for (const item of lineTrash) {
    const takeIds = new Set<string>();
    for (const row of item.audio) {
      if (!row.key.startsWith('take:')) continue;
      try {
        const take = JSON.parse(row.key.slice(5));
        takeIds.add(take.id);
      } catch {
        throw new Error('削除した行の音声情報が不正です。');
      }
    }
    for (const row of item.audio) {
      if (row.key.startsWith('choice:')) {
        let chosen: string;
        try { chosen = decoder.decode(row.data); }
        catch { throw new Error('削除した行の音声情報が不正です。'); }
        if (!takeIds.has(chosen)) throw new Error('削除した行の音声情報が不正です。');
      } else if (row.key.startsWith('note:')) {
        if (!takeIds.has(row.key.slice(5))) throw new Error('削除した行の音声情報が不正です。');
        try { decoder.decode(row.data); }
        catch { throw new Error('削除した行の音声情報が不正です。'); }
      }
    }
  }
  if (files.size !== usedPaths.size) {
    throw new Error('ZIPのファイル数が一致しません。');
  }
  for (const path of files.keys()) {
    if (!usedPaths.has(path)) throw new Error('ZIPのファイル数が一致しません。');
  }
  return { assets, rows, trash, lineTrash };
}

async function localLightMatch(
  manifest: BackupManifest,
  work: CartridgeRecord,
): Promise<{ match: boolean; localWork?: CartridgeRecord; assets: AssetRecord[] }> {
  const localWork = await db.cartridges.get(work.id);
  const localAssets = await db.assets.where('cartridgeId').equals(work.id).toArray();
  const metaAssets = manifest.assets.filter((a) => a.cartridgeId === work.id);
  if (
    !localWork ||
    identity(localWork) !== identity(work) ||
    localWork.assetCount !== metaAssets.length ||
    localAssets.length !== metaAssets.length
  ) {
    return { match: false, localWork, assets: localAssets };
  }
  const byName = new Map(localAssets.map((a) => [a.name, a]));
  const match =
    byName.size === metaAssets.length &&
    metaAssets.every((m) => {
      const a = byName.get(m.name);
      return !!a && a.cartridgeId === work.id && a.mime === m.mime && !!a.blob?.size;
    });
  return { match, localWork, assets: localAssets };
}

function buildInfo(
  file: File,
  manifest: BackupManifest,
  lightMatches: Map<string, boolean>,
): BackupInfo {
  const assetCounts = new Map<string, number>();
  for (const a of manifest.assets) assetCounts.set(a.cartridgeId, (assetCounts.get(a.cartridgeId) ?? 0) + 1);
  const sessionCounts = new Map<string, number>();
  for (const s of manifest.sessions) if (s.kind !== 'memory') sessionCounts.set(s.cartridgeId, (sessionCounts.get(s.cartridgeId) ?? 0) + 1);
  const audioCounts = new Map<string, number>();
  const projectCounts = new Map<string, number>();
  for (const r of manifest.audio ?? []) {
    audioCounts.set(r.owner, (audioCounts.get(r.owner) ?? 0) + 1);
    if (projectRecord(r.key)) projectCounts.set(r.owner, (projectCounts.get(r.owner) ?? 0) + 1);
  }
  const scope: BackupScope = manifest.version === 3 ? manifest.scope! : 'complete';
  const warnings: string[] = [];
  if (manifest.version < 3) {
    warnings.push('旧形式のバックアップです。作品は新しいIDで追加するか、完全な単一バックアップのときだけすべて置き換えられます。');
  }
  if (manifest.kind === 'light') {
    warnings.push('軽量版には素材・制作音声が含まれないため、端末にある一致する作品から複製します。');
    const missing = manifest.cartridges.filter((c) => lightMatches.get(c.id) === false);
    if (missing.length) {
      warnings.push(
        `端末に一致する作品がないため復元できない作品があります（${missing.map((c) => c.name).join('、')}）。素材を含む制作ZIPを使用してください。`,
      );
    }
  }
  if (scope === 'selected') warnings.push('選択した作品だけのバックアップです。設定は含まれず、すべて置き換えはできません。');
  if (scope === 'split') {
    warnings.push(
      `分割バックアップの一部です（${manifest.part?.index}/${manifest.part?.total}）。すべて置き換えはできません。`,
    );
  }
  const includeTakeDraft = manifest.kind === 'full' && manifest.includeTakeDraft === true;
  let takeDraftCount = 0;
  if (includeTakeDraft) {
    for (const c of manifest.cartridges) takeDraftCount += countTakeDraftsInWork(c);
    if (manifest.includeLineTrash === true) {
      for (const row of manifest.lineTrash ?? []) {
        if (readTakeDraft(row.line)) takeDraftCount += 1;
      }
    }
  }
  return {
    fileName: file.name,
    kind: manifest.kind,
    version: manifest.version,
    scope,
    complete: isCompleteManifest(manifest),
    oldFormat: manifest.version < 3,
    exportedAt: manifest.exportedAt ?? '',
    works: manifest.cartridges.map((c) => ({
      id: c.id,
      name: c.name,
      fileName: c.fileName,
      assetCount: c.assetCount,
      sessions: sessionCounts.get(c.id) ?? 0,
      audio: audioCounts.get(c.id) ?? 0,
      projectAudio: projectCounts.get(c.id) ?? 0,
      ...(manifest.kind === 'light' ? { localMatch: lightMatches.get(c.id) ?? false } : {}),
    })),
    assetCount: manifest.assets.length,
    sessionCount: chatsIn(manifest.sessions),
    memoryCount: manifest.sessions.length - chatsIn(manifest.sessions),
    audioCount: manifest.audio?.length ?? 0,
    prefsCount: manifest.prefs.length,
    includeMeta: manifest.includeMeta === true,
    includeTrash: manifest.includeTrash === true,
    metaCount: manifest.meta?.length ?? 0,
    trashCount: manifest.trash?.length ?? 0,
    includeLineTrash: manifest.includeLineTrash === true,
    lineTrash: manifest.lineTrash?.length ?? 0,
    includeTakeDraft,
    takeDraftCount,
    ...(manifest.part ? { part: manifest.part } : {}),
    warnings,
  };
}

/** Parse and fully validate a backup before any user confirmation or DB write. */
export async function openBackup(
  file: File,
  options: { signal?: AbortSignal } = {},
): Promise<OpenedBackup> {
  const signal = options.signal;
  checkAbort(signal, '復元を取り消しました。現在のデータは変更されていません。');
  if (file.size > MAX_BACKUP_BYTES) throw new Error('バックアップファイルが大きすぎます（上限1GB）。');
  const bytes = new Uint8Array(await file.arrayBuffer());
  checkAbort(signal, '復元を取り消しました。現在のデータは変更されていません。');
  const isZip = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
  let manifest: BackupManifest;
  let files = new Map<string, Uint8Array>();
  let media: PreparedMedia = { assets: [], rows: [], trash: [], lineTrash: [] };
  if (!isZip) {
    try {
      manifest = JSON.parse(new TextDecoder().decode(bytes)) as BackupManifest;
    } catch {
      throw new Error('バックアップJSONを読み取れませんでした。');
    }
    if (manifest?.kind !== 'light') throw Error('軽量版JSONではありません。');
    validateManifest(manifest);
  } else {
    const unzipped = await unzipBackup(bytes);
    checkAbort(signal, '復元を取り消しました。現在のデータは変更されていません。');
    const manifestBytes = unzipped['manifest.json'];
    if (!manifestBytes) throw new Error('バックアップZIPに manifest.json がありません。');
    try {
      manifest = JSON.parse(new TextDecoder().decode(manifestBytes)) as BackupManifest;
    } catch {
      throw new Error('バックアップの manifest.json を読み取れませんでした。');
    }
    if (manifest?.kind !== 'full') throw Error('制作ZIPではありません。');
    validateManifest(manifest);
    files = new Map(Object.entries(unzipped));
    media = materializeFull(manifest, files);
    await checkAudio(manifest, media.rows);
    await checkLineTrashAudio(media.lineTrash);
  }
  checkAbort(signal, '復元を取り消しました。現在のデータは変更されていません。');
  const lightMatches = new Map<string, boolean>();
  if (manifest.kind === 'light') {
    for (const work of manifest.cartridges) {
      checkAbort(signal, '復元を取り消しました。現在のデータは変更されていません。');
      const result = await localLightMatch(manifest, work);
      lightMatches.set(work.id, result.match);
    }
  }
  const info = buildInfo(file, manifest, lightMatches);
  return { info, manifest, files, media };
}

async function checkLight(manifest: BackupManifest): Promise<void> {
  const local = await db.cartridges.toArray();
  const incoming = new Map(manifest.cartridges.map((c) => [c.id, c]));
  if (
    local.length !== incoming.size ||
    local.some((c) => {
      const other = incoming.get(c.id);
      return !other || identity(c) !== identity(other);
    })
  ) {
    throw Error('軽量版と現在の作品が一致しません。素材を含む制作ZIPを使用してください。');
  }
  const here = new Set(local.map((c) => c.id)), assets = (await db.assets.toArray()).filter((a) => here.has(a.cartridgeId));
  const expected = new Map(manifest.assets.map((a) => [JSON.stringify([a.cartridgeId, a.name]), a.mime]));
  if (
    assets.length !== expected.size ||
    assets.some((a) => !a.blob?.size || expected.get(JSON.stringify([a.cartridgeId, a.name])) !== a.mime)
  ) {
    throw Error('軽量版の復元に必要な素材が端末にありません。制作ZIPを使用してください。');
  }
}

/** Rows of works that are no more, left by a tab that did not know: whatever is kept as it is must not become that of a work put back. */
async function dropOwnerless(): Promise<void> {
  const known = new Set((await db.cartridges.toCollection().primaryKeys()).map(String));
  for (const [table, of] of [[db.assets, 'cartridgeId'], [db.audio, 'owner'], [db.lineTrash, 'owner'], [db.lineTrashAudio, 'owner']] as Array<[Table, string]>) {
    for (const owner of await table.orderBy(of).uniqueKeys()) if (!known.has(String(owner))) await table.where(of).equals(owner as string).delete();
  }
}

async function checkLegacyAudio(manifest: BackupManifest): Promise<void> {
  const incoming = new Map(manifest.cartridges.map((c) => [c.id, c]));
  const local = await db.cartridges.toArray();
  for (const c of local) {
    if (!(await db.audio.where('owner').equals(c.id).count())) continue;
    const replacement = incoming.get(c.id);
    if (!replacement || JSON.stringify(stripTakeDraftsFromCard(replacement.card)) !== JSON.stringify(stripTakeDraftsFromCard(c.card))) {
      throw Error('保存音声がある作品と旧版または軽量バックアップが一致しないため、復元を中止しました。');
    }
  }
}

async function readLightSource(
  manifest: BackupManifest,
  work: CartridgeRecord,
): Promise<{ source: CartridgeRecord; assets: AssetRecord[]; audio: AudioRow[]; signature: string }> {
  const result = await localLightMatch(manifest, work);
  if (!result.match || !result.localWork) {
    throw Error('軽量版と現在の作品が一致しません。素材を含む制作ZIPを使用してください。');
  }
  const audio = (await db.audio.where('owner').equals(work.id).toArray()).map(({ owner, key, data }) => ({
    owner,
    key,
    data,
  }));
  const assetDigests: Array<[string, string, number, string]> = [];
  for (const asset of result.assets) {
    const digest = await Dexie.waitFor(blobDigest(asset.blob));
    assetDigests.push([asset.name, asset.mime, asset.blob.size, digest]);
  }
  const audioDigests = audio.map((row) => {
    const info = dataDigest(row.data);
    return [row.key, info.size, info.digest];
  });
  const signature = JSON.stringify([
    identity(result.localWork),
    assetDigests.sort(),
    audioDigests.sort(),
  ]);
  return { source: result.localWork, assets: result.assets, audio, signature };
}

interface PlannedAdd {
  oldId: string;
  newId: string;
  source: CartridgeRecord;
  assets: AssetRecord[];
  sessions: SessionRecord[];
  audio: AudioRow[];
  meta: AssetMetaEntry[];
  trash: AssetTrashRecord[];
  lineTrash: Array<{ record: LineTrashRecord; audio: LineTrashAudioRecord[] }>;
  lightSignature?: string;
}

function metaEntriesFor(manifest: BackupManifest, workId: string): AssetMetaEntry[] {
  if (manifest.includeMeta !== true) return [];
  return (manifest.meta ?? [])
    .filter((entry) => entry.cartridgeId === workId)
    .map((entry) => ({
      name: entry.name,
      ...(entry.alias !== undefined ? { alias: entry.alias } : {}),
      ...(entry.memo !== undefined ? { memo: entry.memo } : {}),
    }));
}

function trashRecordFromMeta(
  meta: BackupTrashMeta,
  blob: Blob,
  opts: { owner: string; id: string; groupId?: string; includeMeta: boolean },
): AssetTrashRecord {
  const row: AssetTrashRecord = {
    id: opts.id,
    owner: opts.owner,
    name: meta.name,
    blob,
    created: meta.created,
    reason: meta.reason,
    ...(meta.materialFamily !== undefined ? {materialFamily: meta.materialFamily} : {}),
  };
  if (opts.includeMeta && meta.alias !== undefined) row.alias = meta.alias;
  if (opts.includeMeta && meta.memo !== undefined) row.memo = meta.memo;
  if (meta.groupId !== undefined) {
    row.groupId = opts.groupId ?? meta.groupId;
    if (meta.groupSize !== undefined) row.groupSize = meta.groupSize;
    if (meta.groupIndex !== undefined) row.groupIndex = meta.groupIndex;
  }
  return row;
}

function sameMetaSnapshot(a: Map<string, string>, b: Map<string, string>): boolean {
  if (a.size !== b.size) return false;
  for (const [key, value] of a) if (b.get(key) !== value) return false;
  return true;
}

const HASH_CHUNK = 1024 * 1024;
const summaryEncoder = new TextEncoder();

function canonical(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) {
    return '[' + value.map((item) => (item === undefined ? 'null' : canonical(item))).join(',') + ']';
  }
  if (typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const parts: string[] = [];
    for (const key of Object.keys(source).sort()) {
      const item = source[key];
      if (item === undefined) continue;
      parts.push(JSON.stringify(key) + ':' + canonical(item));
    }
    return '{' + parts.join(',') + '}';
  }
  if (typeof value === 'number' && !Number.isFinite(value)) return JSON.stringify(String(value));
  const encoded = JSON.stringify(value);
  return encoded === undefined ? 'null' : encoded;
}

function createHasher() {
  let first = 0x811c9dc5;
  let second = 0xc2b2ae35;
  let length = 0;
  const update = (bytes: Uint8Array) => {
    let a = first;
    let b = second;
    for (let i = 0; i < bytes.length; i += 1) {
      const value = bytes[i];
      a = Math.imul(a ^ value, 0x01000193) >>> 0;
      b = Math.imul(b ^ value, 0x85ebca6b) >>> 0;
    }
    first = a;
    second = b;
    length += bytes.length;
  };
  const writeText = (text: string) => {
    const bytes = summaryEncoder.encode(text);
    update(new Uint8Array([
      bytes.length & 0xff,
      (bytes.length >>> 8) & 0xff,
      (bytes.length >>> 16) & 0xff,
      (bytes.length >>> 24) & 0xff,
    ]));
    update(bytes);
  };
  const write = (value: unknown) => writeText(canonical(value));
  const hex = () =>
    `${length.toString(16)}:${first.toString(16).padStart(8, '0')}${second.toString(16).padStart(8, '0')}`;
  return { update, write, writeText, hex };
}

type SummaryHasher = ReturnType<typeof createHasher>;

async function blobDigest(blob: Blob): Promise<string> {
  const hasher = createHasher();
  const size = blob.size;
  for (let offset = 0; offset < size; offset += HASH_CHUNK) {
    const end = Math.min(size, offset + HASH_CHUNK);
    const chunk = await blob.slice(offset, end).arrayBuffer();
    hasher.update(new Uint8Array(chunk));
  }
  hasher.writeText(`size:${size}`);
  return hasher.hex();
}

function dataDigest(data: ArrayBuffer | undefined): { size: number; digest: string } {
  const hasher = createHasher();
  const bytes = data ? new Uint8Array(data) : new Uint8Array(0);
  for (let offset = 0; offset < bytes.length; offset += HASH_CHUNK) {
    hasher.update(bytes.subarray(offset, Math.min(bytes.length, offset + HASH_CHUNK)));
  }
  hasher.writeText(`size:${bytes.length}`);
  return { size: bytes.length, digest: hasher.hex() };
}

function sortedKeys(keys: unknown[]): unknown[] {
  return keys.slice().sort((a, b) => {
    const left = Array.isArray(a) ? JSON.stringify(a) : String(a);
    const right = Array.isArray(b) ? JSON.stringify(b) : String(b);
    return left < right ? -1 : left > right ? 1 : 0;
  });
}

function finishHasher(hasher: SummaryHasher, rows: number): string {
  hasher.writeText(`rows:${rows}`);
  return hasher.hex();
}

interface Summary {
  counts: [number, number, number, number, number, number];
  digest: string;
}

/**
 * Content signature of every table plus localStorage. Rows are read one at a
 * time and large blobs are hashed in chunks so a failed replace check stays
 * bounded in memory. Any read/hash failure surfaces as an error, which aborts
 * the replace transaction instead of proceeding on incomplete data.
 */
async function summary(): Promise<Summary> {
  const cartridgeKeys = sortedKeys(await db.cartridges.toCollection().primaryKeys());
  const cartridgeHasher = createHasher();
  for (const key of cartridgeKeys) {
    const row = await db.cartridges.get(key as string);
    if (!row) throw new Error('確認中にデータを読み取れませんでした。');
    cartridgeHasher.write(key);
    cartridgeHasher.write(row);
  }

  const assetKeys = sortedKeys(await db.assets.toCollection().primaryKeys());
  const assetHasher = createHasher();
  for (const key of assetKeys) {
    const row = await db.assets.get(key as [string, string]);
    if (!row?.blob) throw new Error('確認中にデータを読み取れませんでした。');
    const content = await Dexie.waitFor(blobDigest(row.blob));
    assetHasher.write(key);
    assetHasher.write(row.cartridgeId);
    assetHasher.write(row.name);
    assetHasher.write(row.mime);
    assetHasher.write(row.blob.type);
    assetHasher.write(row.blob.size);
    assetHasher.write(content);
  }

  const sessionKeys = sortedKeys(await db.sessions.toCollection().primaryKeys());
  const sessionHasher = createHasher();
  for (const key of sessionKeys) {
    const row = await db.sessions.get(key as string);
    if (!row) throw new Error('確認中にデータを読み取れませんでした。');
    sessionHasher.write(key);
    sessionHasher.write(row);
  }

  const audioKeys = sortedKeys(await db.audio.toCollection().primaryKeys());
  const audioHasher = createHasher();
  for (const key of audioKeys) {
    const row = await db.audio.get(key as [string, string]);
    if (!row) throw new Error('確認中にデータを読み取れませんでした。');
    const content = dataDigest(row.data);
    audioHasher.write(key);
    audioHasher.write(row.owner);
    audioHasher.write(row.key);
    audioHasher.write(content.size);
    audioHasher.write(content.digest);
  }

  const prefKeys = sortedKeys(await db.prefs.toCollection().primaryKeys());
  const prefHasher = createHasher();
  for (const key of prefKeys) {
    const row = await db.prefs.get(key as string);
    if (!row) throw new Error('確認中にデータを読み取れませんでした。');
    prefHasher.write(key);
    prefHasher.write(row.key);
    prefHasher.write(row.value);
  }

  // Replacement does not clear the deleted-line archive; refuse while local
  // archived lines exist rather than mixing or discarding them.
  const works = (await db.cartridges.toCollection().primaryKeys()) as string[];
  if (await db.lineTrash.where('owner').anyOf(works).count() || await db.lineTrashAudio.where('owner').anyOf(works).count()) {
    throw new Error('削除した台詞の保管分があるため全置換できません。別作品として追加するか、保管中の台詞を確認してから再度お試しください。');
  }
  const trashKeys = sortedKeys(await db.assetTrash.toCollection().primaryKeys());
  const trashHasher = createHasher();
  for (const key of trashKeys) {
    const row = await db.assetTrash.get(key as string);
    if (!row?.blob) throw new Error('確認中にデータを読み取れませんでした。');
    const content = await Dexie.waitFor(blobDigest(row.blob));
    trashHasher.write(key);
    trashHasher.write(row.id);
    trashHasher.write(row.owner);
    trashHasher.write(row.name);
    trashHasher.write(row.created);
    trashHasher.write(row.reason);
    trashHasher.write(row.materialFamily ?? null);
    trashHasher.write(row.alias ?? null);
    trashHasher.write(row.memo ?? null);
    trashHasher.write(row.groupId ?? null);
    trashHasher.write(row.groupSize ?? null);
    trashHasher.write(row.groupIndex ?? null);
    trashHasher.write(row.blob.type);
    trashHasher.write(row.blob.size);
    trashHasher.write(content);
  }

  let storageKeys: string[];
  try {
    storageKeys = Object.keys(localStorage).sort();
  } catch (error) {
    throw new Error('確認中にデータを読み取れませんでした。', { cause: error });
  }
  const storageHasher = createHasher();
  for (const key of storageKeys) {
    let value: string | null;
    try { value = localStorage.getItem(key); }
    catch (error) { throw new Error('確認中にデータを読み取れませんでした。', { cause: error }); }
    storageHasher.write(key);
    storageHasher.write(value);
  }

  const counts: Summary['counts'] = [
    cartridgeKeys.length,
    assetKeys.length,
    sessionKeys.length,
    audioKeys.length,
    prefKeys.length,
    trashKeys.length,
  ];
  const digest = [
    finishHasher(cartridgeHasher, counts[0]),
    finishHasher(assetHasher, counts[1]),
    finishHasher(sessionHasher, counts[2]),
    finishHasher(audioHasher, counts[3]),
    finishHasher(prefHasher, counts[4]),
    finishHasher(trashHasher, counts[5]),
    finishHasher(storageHasher, storageKeys.length),
  ].join('|');
  return { counts, digest };
}

/**
 * Restore selected works. Default mode 'new' adds fresh IDs and never touches
 * existing works/assets/sessions/audio/prefs. 'replace' is an explicit
 * whole-environment replacement and is only allowed for a complete single
 * backup with every work selected.
 */
export async function restoreOpenedBackup(
  opened: OpenedBackup,
  options: RestoreOptions = {},
): Promise<RestoreResult> {
  const signal = options.signal;
  const abortMessage = '復元を取り消しました。現在のデータは変更されていません。';
  checkAbort(signal, abortMessage);
  const manifest = opened.manifest;
  validateManifest(manifest);
  const allIds = manifest.cartridges.map((c) => c.id);
  const selected = options.workIds ?? allIds;
  if (!Array.isArray(selected) || !selected.length) throw new Error('復元する作品を選択してください。');
  if (new Set(selected).size !== selected.length) throw new Error('復元する作品の指定が重複しています。');
  if (selected.some((id) => !allIds.includes(id))) throw new Error('復元する作品の指定が不正です。');
  const mode = options.mode ?? 'new';
  if (mode !== 'new' && mode !== 'replace') throw new Error('復元方法の指定が不正です。');

  let media = opened.media;
  let mediaRecomputed = false;
  if (manifest.kind === 'full') {
    if (
      !media ||
      media.assets.length !== manifest.assets.length ||
      (media.rows?.length ?? 0) !== (manifest.audio?.length ?? 0) ||
      (media.trash?.length ?? 0) !== (manifest.trash?.length ?? 0) ||
      (media.lineTrash?.length ?? 0) !== (manifest.lineTrash?.length ?? 0)
    ) {
      media = materializeFull(manifest, opened.files);
      mediaRecomputed = true;
    }
    validateAudioRows(manifest, media.rows);
    if (mediaRecomputed) await checkLineTrashAudio(media.lineTrash);
  } else {
    media = { assets: [], rows: [], trash: [], lineTrash: [] };
  }

  const workById = new Map(manifest.cartridges.map((c) => [c.id, c]));
  const selectedWorks = selected.map((id) => workById.get(id)!);
  const keepTakeDraft = manifest.kind === 'full' && manifest.includeTakeDraft === true;
  const keepLineTrashDraft = keepTakeDraft && manifest.includeLineTrash === true;

  if (mode === 'replace') {
    const allowed = canReplaceAll(manifest, selected);
    if (!allowed.ok) throw new Error(allowed.reason);
    if (manifest.kind === 'light') {
      await db.transaction('r', db.tables, () => checkLight(manifest));
    }
    if (manifest.audio === undefined) {
      await db.transaction('r', db.tables, () => checkLegacyAudio(manifest));
    }
    const before = await db.transaction('r', db.tables, summary);
    const afterAssets = manifest.kind === 'full' ? media.assets.length : '現状を保持';
    const afterAudio = manifest.audio !== undefined ? media.rows.length : '現状を保持';
    const metaRequested = manifest.kind === 'full' && manifest.includeMeta === true;
    const trashRequested = manifest.kind === 'full' && manifest.includeTrash === true;
    const lineTrashRequested = manifest.kind === 'full' && manifest.includeLineTrash === true;
    const afterTrash = trashRequested ? media.trash.length : 0;
    const afterMetaCount = metaRequested ? manifest.meta?.length ?? 0 : 0;
    const trashGrouped = trashRequested && media.trash.some((item) => item.meta.groupId !== undefined);
    const metaBefore = metaRequested ? snapshotAssetMeta() : null;
    // Each sentence by itself: as a whole it is in no dictionary, and the first is not to be missed.
    const kept = (n: number | string) => typeof n === 'number' ? n : t(n);
    const message = [
      t('ほかのタブやウィンドウで屏風を開いている場合は、先にすべて閉じてください。古い版の画面が残っていると、復元した作品がそこから変わったり、消えたりすることがあります。'),
      '',
      t('復元前の確認（追加ではなく置換） 現在 → 復元後'),
      t('作品 {0} → {1} 件', [before.counts[0], manifest.cartridges.length]),
      t('素材 {0} → {1}', [before.counts[1], kept(afterAssets)]),
      t('ログと自分の思い出 {0} → {1} 件', [before.counts[2], manifest.sessions.length]),
      t('音声・制作記録 {0} → {1}', [before.counts[3], kept(afterAudio)]),
      t('設定 {0} → {1} 件', [before.counts[4], manifest.prefs.length]),
      t('ごみ箱 {0} → {1} 件', [before.counts[5], afterTrash]),
      '',
      t('設定も置換します。'),
      trashRequested
        ? t('ごみ箱はバックアップの内容{0}で置き換えます。現在のごみ箱（{1}件）は失われます。', [trashGrouped ? t('（素材グループも保持）') : '', before.counts[5]])
        : t('素材のごみ箱は全作品分を完全に削除します。現在のごみ箱（{0}件）は失われ、このバックアップにはごみ箱が含まれていません。必要な素材を戻してから実行してください。', [before.counts[5]]),
      metaRequested
        ? t('素材の表示名・メモはバックアップの内容（{0}件）で置き換えます。バックアップに含まれない現在の表示名・メモは失われます。', [afterMetaCount])
        : t('素材の表示名・メモはバックアップに含まれていません。残る作品の現在の表示名・メモは保持され、削除される作品の分は失われます。'),
      ...(lineTrashRequested ? [t('削除した行の保管（{0}件）はバックアップの内容で復元します。', [media.lineTrash.length])] : []),
      '',
      t('確認中にデータが変化した場合は中止します。復元しますか？'),
    ].join('\n');
    const ask = options.confirm ?? ((msg: string) => window.confirm(msg));
    if (!(await ask(message))) {
      throw Error('復元を取り消しました。現在のデータは変更されていません。');
    }
    checkAbort(signal, abortMessage);
    let metaTouched = false;
    let stayed: string[] = [];
    let counts: {
      cartridges: number;
      assets: number;
      sessions: number;
      audio: number;
      prefs: number;
      meta: number;
      trash: number;
      lineTrash: number;
    };
    try {
      counts = await db.transaction('rw', db.tables, async (tx) => {
        takesTheirPlace(tx);
        const current = await summary();
        if (
          current.digest !== before.digest ||
          current.counts.some((value, index) => value !== before.counts[index])
        ) {
          throw Error('確認中にデータが変化しました。再度お試しください。');
        }
        const here = new Set(await db.cartridges.toCollection().primaryKeys());
        stayed = allIds.filter((id) => here.has(id));
        if (manifest.kind === 'light') await checkLight(manifest);
        if (manifest.audio === undefined) await checkLegacyAudio(manifest);
        await dropOwnerless();
        let metaApplied = 0;
        if (metaRequested) {
          const metaNow = snapshotAssetMeta();
          if (!metaBefore || !sameMetaSnapshot(metaNow, metaBefore)) {
            throw Error('確認中にデータが変化しました。再度お試しください。');
          }
          metaTouched = true;
          clearAssetMeta();
          const byOwner = new Map<string, AssetMetaEntry[]>();
          for (const entry of manifest.meta ?? []) {
            const list = byOwner.get(entry.cartridgeId) ?? [];
            list.push({
              name: entry.name,
              ...(entry.alias !== undefined ? { alias: entry.alias } : {}),
              ...(entry.memo !== undefined ? { memo: entry.memo } : {}),
            });
            byOwner.set(entry.cartridgeId, list);
          }
          for (const [owner, entries] of byOwner) {
            metaApplied += applyAssetMeta(owner, entries, { aliases: true, memos: true });
          }
        }
        if (manifest.audio !== undefined) {
          await db.audio.clear();
          for (let i = 0; i < media.rows.length; i += 200) {
            await db.audio.bulkAdd(media.rows.slice(i, i + 200));
          }
        }
        await Promise.all([
          db.cartridges.clear(),
          db.assetTrash.clear(),
          db.sessions.clear(),
          db.prefs.clear(),
          ...(manifest.kind === 'full' ? [db.assets.clear()] : []),
        ]);
        if (manifest.cartridges.length) {
          await db.cartridges.bulkPut(
            manifest.cartridges.map((c) => ({ ...(keepTakeDraft ? sanitizeTakeDraftsInWork(c) : stripTakeDraftsFromWork(c)), workFileInstance: uuid() })),
          );
        }
        for (let i = 0; i < media.assets.length; i += 100) {
          await db.assets.bulkPut(media.assets.slice(i, i + 100));
        }
        if (manifest.sessions.length) await db.sessions.bulkPut(manifest.sessions);
        if (manifest.prefs.length) await db.prefs.bulkPut(manifest.prefs);
        if (trashRequested && media.trash.length) {
          const rows = media.trash.map(({ meta, blob }) =>
            trashRecordFromMeta(meta, blob, {
              owner: meta.owner,
              id: meta.id,
              includeMeta: manifest.includeMeta === true,
            }),
          );
          for (let i = 0; i < rows.length; i += 100) {
            await db.assetTrash.bulkPut(rows.slice(i, i + 100));
          }
        }
        if (lineTrashRequested && media.lineTrash.length) {
          const records: LineTrashRecord[] = media.lineTrash.map(({ meta }) => ({
            id: meta.id,
            owner: meta.owner,
            index: meta.index,
            created: meta.created,
            speaker: meta.speaker,
            text: meta.text,
            line: keepLineTrashDraft
              ? sanitizeTakeDraftOnLine(structuredClone(meta.line))
              : stripTakeDraftFromLine(structuredClone(meta.line)),
            ...(meta.lineId !== undefined ? { lineId: meta.lineId } : {}),
            ...(meta.prevLineId !== undefined ? { prevLineId: meta.prevLineId } : {}),
            ...(meta.nextLineId !== undefined ? { nextLineId: meta.nextLineId } : {}),
            ...(meta.transferredCast !== undefined ? { transferredCast: [...meta.transferredCast] } : {}),
            ...(meta.transferredCg !== undefined ? { transferredCg: meta.transferredCg } : {}),
            ...(meta.closedCg !== undefined ? { closedCg: { ...meta.closedCg } } : {}),
            ...(meta.heldCg !== undefined ? { heldCg: { ...meta.heldCg } } : {}),
            ...(meta.transferredBackdrop !== undefined ? { transferredBackdrop: meta.transferredBackdrop } : {}),
            ...(meta.backdropTransferProof !== undefined ? { backdropTransferProof: meta.backdropTransferProof } : {}),
            takeCount: meta.takeCount,
            memoCount: meta.memoCount,
          }));
          const audio: LineTrashAudioRecord[] = [];
          for (const item of media.lineTrash) {
            for (const row of item.audio) {
              audio.push({
                trashId: item.meta.id,
                owner: item.meta.owner,
                key: row.key,
                data: row.data.slice(0),
              });
            }
          }
          for (let i = 0; i < records.length; i += 100) {
            await db.lineTrash.bulkPut(records.slice(i, i + 100));
          }
          for (let i = 0; i < audio.length; i += 200) {
            await db.lineTrashAudio.bulkPut(audio.slice(i, i + 200));
          }
        }
        return {
          cartridges: manifest.cartridges.length,
          assets: manifest.kind === 'full' ? media.assets.length : await db.assets.count(),
          sessions: chatsIn(manifest.sessions),
          audio: await db.audio.count(),
          prefs: manifest.prefs.length,
          meta: metaApplied,
          trash: trashRequested ? media.trash.length : 0,
          lineTrash: lineTrashRequested ? media.lineTrash.length : 0,
        };
      });
    } catch (error) {
      if (metaTouched && metaBefore) {
        try { restoreAssetMetaSnapshot(metaBefore); }
        catch { /* Best effort: the original error is reported below. */ }
      }
      throw error;
    }
    try {
      pruneTakeDraftConsent(new Set(stayed));
    } catch {
      /* Best effort: restored DB is already committed. */
    }
    return {
      ...counts,
      mode: 'replace',
      ids: manifest.cartridges.map((c) => c.id),
      stayed,
    };
  }

  // mode === 'new': add selected works under fresh IDs, preserving production audio keys.
  const planned: PlannedAdd[] = [];
  for (const work of selectedWorks) {
    checkAbort(signal, abortMessage);
    const newId = uuid();
    const sessions = manifest.sessions
      .filter((s) => s.cartridgeId === work.id)
      .map((s) => ({ ...s, id: uuid(), cartridgeId: newId }));
    if (manifest.kind === 'full') {
      const assets = media.assets
        .filter((a) => a.cartridgeId === work.id)
        .map((a) => ({ ...a, cartridgeId: newId }));
      const audio = media.rows
        .filter((r) => r.owner === work.id)
        .map((r) => ({ owner: newId, key: r.key, data: r.data.slice(0) }));
      const meta = metaEntriesFor(manifest, work.id);
      const trash: AssetTrashRecord[] = [];
      const lineTrash: PlannedAdd['lineTrash'] = [];
      if (manifest.includeLineTrash === true) {
        const preparedById = new Map(media.lineTrash.map((item) => [item.meta.id, item]));
        for (const rowMeta of manifest.lineTrash ?? []) {
          if (rowMeta.owner !== work.id) continue;
          const prepared = preparedById.get(rowMeta.id);
          if (!prepared) throw new Error('削除した行の情報が不正です。');
          const newTrashId = uuid();
          const record: LineTrashRecord = {
            id: newTrashId,
            owner: newId,
            index: rowMeta.index,
            created: rowMeta.created,
            speaker: rowMeta.speaker,
            text: rowMeta.text,
            line: keepLineTrashDraft
              ? sanitizeTakeDraftOnLine(structuredClone(rowMeta.line))
              : stripTakeDraftFromLine(structuredClone(rowMeta.line)),
            ...(rowMeta.lineId !== undefined ? { lineId: rowMeta.lineId } : {}),
            ...(rowMeta.prevLineId !== undefined ? { prevLineId: rowMeta.prevLineId } : {}),
            ...(rowMeta.nextLineId !== undefined ? { nextLineId: rowMeta.nextLineId } : {}),
            ...(rowMeta.transferredCast !== undefined
              ? { transferredCast: [...rowMeta.transferredCast] }
              : {}),
            ...(rowMeta.transferredCg !== undefined ? { transferredCg: rowMeta.transferredCg } : {}),
            ...(rowMeta.closedCg !== undefined ? { closedCg: { ...rowMeta.closedCg } } : {}),
            ...(rowMeta.heldCg !== undefined ? { heldCg: { ...rowMeta.heldCg } } : {}),
            ...(rowMeta.transferredBackdrop !== undefined ? { transferredBackdrop: rowMeta.transferredBackdrop } : {}),
            ...(rowMeta.backdropTransferProof !== undefined ? { backdropTransferProof: rowMeta.backdropTransferProof } : {}),
            takeCount: rowMeta.takeCount,
            memoCount: rowMeta.memoCount,
          };
          const lineTrashAudio: LineTrashAudioRecord[] = prepared.audio.map((row) => ({
            trashId: newTrashId,
            owner: newId,
            key: row.key,
            data: row.data.slice(0),
          }));
          lineTrash.push({ record, audio: lineTrashAudio });
        }
      }
      if (manifest.includeTrash === true) {
        const groupIds = new Map<string, string>();
        for (const { meta: rowMeta, blob } of media.trash) {
          if (rowMeta.owner !== work.id) continue;
          let groupId: string | undefined;
          if (rowMeta.groupId !== undefined) {
            groupId = groupIds.get(rowMeta.groupId);
            if (!groupId) {
              groupId = uuid();
              groupIds.set(rowMeta.groupId, groupId);
            }
          }
          trash.push(trashRecordFromMeta(rowMeta, blob, {
            owner: newId,
            id: uuid(),
            groupId,
            includeMeta: manifest.includeMeta === true,
          }));
        }
      }
      planned.push({
        oldId: work.id,
        newId,
        source: keepTakeDraft ? sanitizeTakeDraftsInWork(work) : stripTakeDraftsFromWork(work),
        assets,
        sessions,
        audio,
        meta,
        trash,
        lineTrash,
      });
    } else {
      const local = await readLightSource(manifest, work);
      const audio = local.audio.map((r) => ({
        owner: newId,
        key: r.key,
        data: r.data.slice(0),
      }));
      const lines = work.card.data.extensions?.byobu?.lines?.length ?? 0;
      const pseudo = {...manifest, cartridges: [{...work, id: newId}]};
      const byOwner = validateAudioRows(pseudo, audio);
      await verifyProduction(byOwner.get(newId)!, lines);
      const assets = local.assets.map((a) => ({ ...a, cartridgeId: newId }));
      planned.push({
        oldId: work.id,
        newId,
        source: stripTakeDraftsFromWork(work),
        assets,
        sessions,
        audio,
        meta: [],
        trash: [],
        lineTrash: [],
        lightSignature: local.signature,
      });
    }
  }
  checkAbort(signal, abortMessage);

  const metaTouchedIds: string[] = [];
  let result: {
    cartridges: number;
    assets: number;
    sessions: number;
    audio: number;
    meta: number;
    trash: number;
    lineTrash: number;
  };
  try {
    result = await db.transaction(
      'rw',
      [db.cartridges, db.assets, db.sessions, db.audio, db.assetTrash, db.lineTrash, db.lineTrashAudio],
      async () => {
        // Re-check light sources inside the transaction so stale copies are never added.
        if (manifest.kind === 'light') {
          for (const item of planned) {
            const again = await readLightSource(manifest, workById.get(item.oldId)!);
            if (again.signature !== item.lightSignature) {
              throw Error('確認中にデータが変化しました。再度お試しください。');
            }
          }
        }
        const names = (await db.cartridges.toArray()).map((c) => c.name);
        const now = Date.now();
        let metaApplied = 0;
        let trashAdded = 0;
        let lineTrashAdded = 0;
        for (const item of planned) {
          if (await db.cartridges.get(item.newId)) throw Error('復元先の作品IDが重複しています。');
          const name = uniqueWorkName(item.source.name, names);
          names.push(name);
          await db.cartridges.add({ ...item.source, id: item.newId, workFileInstance: uuid(), name, importedAt: now });
          if (manifest.kind === 'full' && manifest.includeMeta === true && item.meta.length) {
            metaTouchedIds.push(item.newId);
            metaApplied += applyAssetMeta(item.newId, item.meta, { aliases: true, memos: true });
          }
          for (let i = 0; i < item.assets.length; i += 100) {
            await db.assets.bulkPut(item.assets.slice(i, i + 100));
          }
          if (item.sessions.length) await db.sessions.bulkPut(item.sessions);
          for (let i = 0; i < item.audio.length; i += 200) {
            await db.audio.bulkAdd(item.audio.slice(i, i + 200));
          }
          for (let i = 0; i < item.trash.length; i += 100) {
            await db.assetTrash.bulkPut(item.trash.slice(i, i + 100));
          }
          trashAdded += item.trash.length;
          for (const entry of item.lineTrash) {
            await db.lineTrash.add(entry.record);
            for (let i = 0; i < entry.audio.length; i += 200) {
              await db.lineTrashAudio.bulkPut(entry.audio.slice(i, i + 200));
            }
          }
          lineTrashAdded += item.lineTrash.length;
        }
        return {
          cartridges: planned.length,
          assets: planned.reduce((n, p) => n + p.assets.length, 0),
          sessions: planned.reduce((n, p) => n + chatsIn(p.sessions), 0),
          audio: planned.reduce((n, p) => n + p.audio.length, 0),
          meta: metaApplied,
          trash: trashAdded,
          lineTrash: lineTrashAdded,
        };
      },
    );
  } catch (error) {
    for (const id of metaTouchedIds) {
      try { clearAssetMeta(id); }
      catch { /* Best effort: the original error is reported below. */ }
    }
    throw error;
  }
  return { ...result, prefs: 0, mode: 'new', ids: planned.map((p) => p.newId), stayed: [] };
}

/** Parse + restore. Default is safest: selected works are added as new IDs. */
export async function importBackup(file: File, options: RestoreOptions = {}): Promise<RestoreResult> {
  const opened = await openBackup(file, { signal: options.signal });
  return restoreOpenedBackup(opened, options);
}

/** `begun`: gives what stops it, false if it is too late for that. `done`: at the very moment all of it is gone. */
export async function deleteAllData(begun?: (stop: () => boolean) => void, done?: () => void): Promise<void> {
  await db.transaction('rw', db.tables, async (tx) => {
    let gone: boolean | undefined;
    tx.on('complete', () => { gone = true; done?.(); });
    tx.on('abort', () => { gone = false; });
    begun?.(() => {
      if (gone !== undefined) return !gone;
      // It cannot be stopped where it has just failed by itself, or is through; nobody has been told yet which it is.
      try { tx.idbtrans.abort(); return !(gone = false); } catch { return !tx.active || !!tx.idbtrans.error; }
    });
    await db.lineTrashAudio.clear();
    await db.lineTrash.clear();
    await db.assetTrash.clear();
    await db.audio.clear();
    await Promise.all([db.cartridges.clear(), db.assets.clear(), db.sessions.clear(), db.prefs.clear()]);
  });
}