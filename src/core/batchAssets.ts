// Atomic batch asset replacement and reversible group restore.
// Every batch keeps db.assets, db.assetTrash and db.cartridges consistent in one Dexie transaction.
import type { CheckFileOwner } from './settingsImportText';
import { db, type AssetTrashRecord } from '../db/database';
import type { AssetRecord } from '../types/storage';
import {
  ASSET_LIMITS,
  imageError,
  checkSourceDuration,
  checkReplacementTrim,
  tracksForAsset,
  workSizeError,
  type SoundTrackLike,
} from './assetTrashModel';
import type { PreparedReplacement } from './assetReplace';
import { annotation, createdAfter, swapMaterialFamily, restoreMime, withMeta, withType, inspectRestoreAudio, sniffAudioBlob } from './assetTrash';
import { moveAssetMeta } from './assetMeta';
import { sameShownTrash, TRASH_CHANGED as STALE } from './shownTrash.ts';
import { uuid } from './stable';

const AUDIO_ONLY = '音声ファイル（WAV・MP3・OGG・M4A・FLAC・OPUS・AAC）を選択してください。';

function validatePrepared(
  current: Pick<AssetRecord, 'mime'>,
  prepared: PreparedReplacement,
  tracks: SoundTrackLike[],
  magic?: string,
): { blob: Blob; mime: string } {
  if (!prepared || !(prepared.blob instanceof Blob)) throw Error('この素材は置き換えできません。');
  const blob = prepared.blob;
  if (!blob.size) throw Error('空のファイルは置き換えできません。');
  if (blob.size > ASSET_LIMITS.singleBytes) throw Error('ファイルは128MB以内で選択してください。');
  if (!Number.isFinite(prepared.size) || prepared.size !== blob.size) throw Error('置き換える素材が不正です。');
  const mime = String(prepared.mime ?? '');

  if (current.mime.startsWith('image/')) {
    if (prepared.kind !== 'image') throw Error('画像素材は画像ファイルでのみ置き換えできます。');
    if (!/^image\/(png|jpeg|webp|avif)$/.test(mime)) throw Error('PNG・JPEG・WebP・AVIF画像を選択してください。');
    const error = imageError({ size: blob.size, width: prepared.width, height: prepared.height });
    if (error) throw Error(error);
    return { blob, mime };
  }

  if (current.mime.startsWith('audio/')) {
    if (prepared.kind !== 'audio') throw Error(AUDIO_ONLY);
    if (!mime.startsWith('audio/')) throw Error(AUDIO_ONLY);
    if (magic !== undefined) {
      if (!magic.startsWith('audio/')) throw Error('音声を読み取れません。');
      // Real bytes win over a stale/mismatched declared MIME.
      const normalized = magic;
      const durationMs = prepared.durationMs;
      if (!Number.isFinite(durationMs) || durationMs <= 0) throw Error('音声の長さを確認できません。');
      const duration = checkSourceDuration(durationMs, tracks);
      if (!duration.ok) throw Error(duration.error);
      return { blob, mime: normalized };
    }
    const durationMs = prepared.durationMs;
    if (!Number.isFinite(durationMs) || durationMs <= 0) throw Error('音声の長さを確認できません。');
    const duration = checkSourceDuration(durationMs, tracks);
    if (!duration.ok) throw Error(duration.error);
    return { blob, mime };
  }

  throw Error('この素材は置き換えできません。');
}

function validateGroupRows(rows: AssetTrashRecord[], groupId: string): AssetTrashRecord[] {
  if (!rows.length) throw Error('まとめて元に戻す対象が見つかりません。');
  const size = rows[0].groupSize;
  if (typeof size !== 'number' || !Number.isInteger(size) || size < 1 || rows.length !== size) {
    throw Error(STALE);
  }
  const indices = new Set<number>();
  const names = new Set<string>();
  for (const row of rows) {
    if (row.groupId !== groupId || row.groupSize !== size) throw Error(STALE);
    const index = row.groupIndex;
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= size) throw Error(STALE);
    if (indices.has(index)) throw Error(STALE);
    indices.add(index);
    if (typeof row.name !== 'string' || !row.name || names.has(row.name)) throw Error(STALE);
    names.add(row.name);
    if (!(row.blob instanceof Blob) || !row.blob.size) throw Error(STALE);
  }
  for (let i = 0; i < size; i += 1) if (!indices.has(i)) throw Error(STALE);
  return [...rows].sort((a, b) => (a.groupIndex as number) - (b.groupIndex as number));
}

function rowSnapshot(row: AssetTrashRecord): string {
  return JSON.stringify([
    row.id,
    row.owner,
    row.name,
    row.created,
    row.blob?.size ?? -1,
    row.blob?.type ?? '',
    row.reason,
    row.materialFamily ?? null,
    row.alias ?? '',
    row.memo ?? '',
    row.groupId ?? '',
    row.groupSize ?? -1,
    row.groupIndex ?? -1,
  ]);
}

/** Replace several assets under their existing names as one atomic, undoable group. */
export async function replaceBatch(
  owner: string,
  items: { name: string; prepared: PreparedReplacement }[],
  checkOwner?: CheckFileOwner,
): Promise<void> {
  if (!owner) throw Error('作品が見つかりません。');
  if (!Array.isArray(items) || !items.length) throw Error('置き換える素材を選択してください。');
  const seen = new Set<string>();
  for (const item of items) {
    const name = typeof item?.name === 'string' ? item.name : '';
    if (!name) throw Error('置き換える素材が見つかりません。');
    if (seen.has(name)) throw Error('同じ素材を複数回置き換えることはできません。');
    seen.add(name);
  }

  const magics = new Map<number, string>();
  for (let i = 0; i < items.length; i += 1) {
    const prepared = items[i]?.prepared;
    if (prepared?.kind === 'audio' && prepared.blob instanceof Blob) {
      magics.set(i, await sniffAudioBlob(prepared.blob));
    }
  }

  await db.transaction('rw', db.assets, db.assetTrash, db.cartridges, db.sessions, async () => {
    const work = await db.cartridges.get(owner);
    checkOwner?.(work ?? null);
    if (!work) throw Error('作品が見つかりません。');
    const sessions = await db.sessions.where('cartridgeId').equals(owner).toArray();
    const currentRows: AssetRecord[] = [];
    for (const item of items) {
      const current = await db.assets.get([owner, item.name]);
      if (!current) throw Error('置き換える素材が見つかりません。');
      currentRows.push(current);
    }
    const siblings = await db.assets.where('cartridgeId').equals(owner).toArray();
    const total = siblings.reduce((n, a) => n + a.blob.size, 0);
    const oldSum = currentRows.reduce((n, a) => n + a.blob.size, 0);
    const built = items.map((item, i) =>
      validatePrepared(
        currentRows[i],
        item.prepared,
        tracksForAsset(work.card, undefined, item.name, sessions),
        item.prepared?.kind === 'audio' ? magics.get(i) ?? '' : undefined,
      ),
    );
    const newSum = built.reduce((n, b) => n + b.blob.size, 0);
    const sizeError = workSizeError(total, oldSum, newSum);
    if (sizeError) throw Error(sizeError);

    const groupId = uuid();
    const created = createdAfter(await db.assetTrash.where('owner').equals(owner).toArray());
    const groupSize = items.length;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      const current = currentRows[i];
      const meta = annotation(owner, item.name);
      const trash: AssetTrashRecord = {
        id: uuid(),
        owner,
        name: item.name,
        blob: withType(current.blob, current.mime || current.blob.type),
        created,
        reason: 'replace',
        materialFamily: '',
        ...meta,
        groupId,
        groupSize,
        groupIndex: i,
      };
      await db.assetTrash.add(trash);
    }
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      const next = built[i];
      await db.assets.put({
        cartridgeId: owner,
        name: item.name,
        mime: next.mime,
        blob: withType(next.blob, next.mime),
      });
    }
  });
}

/**
 * Restore a complete batch group atomically. Current live assets are swapped back
 * into the same trash rows, so calling this again redoes the batch.
 */
export async function restoreBatch(owner: string, groupId: string, draftRows?: SoundTrackLike[], shown?: AssetTrashRecord[]): Promise<void> {
  if (!owner || !groupId) throw Error('まとめて元に戻す対象が見つかりません。');
  const rows = await db.assetTrash.where('owner').equals(owner).toArray();
  const members = rows.filter(r => r.groupId === groupId);
  if (shown && !members.length) throw Error(STALE);
  const grouped = validateGroupRows(members, groupId);
  if (shown) {
    const expected = validateGroupRows(shown, groupId);
    if (expected.length !== grouped.length || grouped.some((r, i) => !sameShownTrash(r, expected[i]))) throw Error(STALE);
  }
  const snapshot = grouped.map(rowSnapshot);
  const work = await db.cartridges.get(owner);
  if (!work) throw Error('作品が見つかりません。');

  const remembered = await db.sessions.where('cartridgeId').equals(owner).toArray();
  // Decode archived audio before the transaction; stale rows are checked again inside.
  const durations = new Map<string, number>();
  const magics = new Map<string, string>();
  let decoder: OfflineAudioContext | undefined;
  for (const row of grouped) {
    const beforeAsset = await db.assets.get([owner, row.name]);
    const media = await inspectRestoreAudio({
      name: row.name,
      blob: row.blob,
      currentMime: beforeAsset?.mime,
      card: work.card,
      scenes: work.sceneManifest,
      rows: draftRows,
      sessions: remembered,
    });
    magics.set(row.id, media.magic);
    if (media.isAudio) {
      try {
        decoder ??= new OfflineAudioContext(1, 1, 48000);
        const decoded = await decoder.decodeAudioData(await row.blob.arrayBuffer());
        durations.set(row.id, Math.round(decoded.duration * 1000));
      } catch {
        throw Error('音声を読み取れませんでした。');
      }
    }
  }

  await withMeta((moved) => db.transaction('rw', db.assets, db.assetTrash, db.cartridges, db.sessions, async () => {
    const freshAll = await db.assetTrash.where('owner').equals(owner).toArray();
    let sorted: AssetTrashRecord[];
    try {
      sorted = validateGroupRows(freshAll.filter(r => r.groupId === groupId), groupId);
    } catch {
      throw Error(STALE);
    }
    if (sorted.length !== snapshot.length || sorted.some((row, i) => rowSnapshot(row) !== snapshot[i])) {
      throw Error(STALE);
    }
    const card = await db.cartridges.get(owner);
    if (!card) throw Error('作品が見つかりません。');
    const sessions = await db.sessions.where('cartridgeId').equals(owner).toArray();
    // Validate referenced trims before the current-swap checks so a short archived
    // source still reports the audio constraint, even when the live asset is gone.
    for (const row of sorted) {
      const duration = durations.get(row.id);
      if (duration === undefined) continue;
      const check = checkReplacementTrim(duration, 0, duration, tracksForAsset(card.card, draftRows, row.name, sessions));
      if (!check.ok) throw Error(`復元できません。${check.error}`);
    }
    const assets = await db.assets.where('cartridgeId').equals(owner).toArray();
    const byName = new Map(assets.map(a => [a.name, a]));
    const currents: AssetRecord[] = [];
    for (const row of sorted) {
      const current = byName.get(row.name);
      if (!current) throw Error('素材が変更されました。先に最新の状態を確認してください。');
      currents.push(current);
    }
    const total = assets.reduce((n, a) => n + a.blob.size, 0);
    const currentSum = currents.reduce((n, a) => n + a.blob.size, 0);
    const restoredSum = sorted.reduce((n, r) => n + r.blob.size, 0);
    const issue = workSizeError(total, currentSum, restoredSum);
    if (issue) throw Error(issue);

    const created = createdAfter(freshAll);
    for (let i = 0; i < sorted.length; i += 1) {
      const row = sorted[i];
      const current = currents[i];
      const restoredMime = restoreMime(row.blob.type, current.mime, row.name, magics.get(row.id) ?? '');
      const restoredBlob = withType(row.blob, restoredMime);
      const meta = annotation(owner, row.name);
      const { another, outgoing, note } = await swapMaterialFamily(owner, row, freshAll, true);
      const trash: AssetTrashRecord = {
        id: row.id,
        owner,
        name: row.name,
        blob: withType(current.blob, current.mime || current.blob.type),
        created,
        reason: another ? 'delete' : 'replace',
        materialFamily: outgoing,
        ...meta,
        groupId: row.groupId,
        groupSize: row.groupSize,
        groupIndex: row.groupIndex,
      };
      await db.assetTrash.put(trash);
      await db.assets.put({
        cartridgeId: owner,
        name: row.name,
        mime: restoredMime,
        blob: restoredBlob,
      });
      if (another) moved(moveAssetMeta(owner, row.name, note));
    }
    const latest = await db.cartridges.get(owner);
    if (latest) {
      const assetCount = await db.assets.where('cartridgeId').equals(owner).count();
      if (latest.assetCount !== assetCount) await db.cartridges.put({ ...latest, assetCount });
    }
  }));
}
