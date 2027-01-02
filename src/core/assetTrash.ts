// Atomic asset replacement / trash operations. Every mutation keeps db.assets,
// db.assetTrash and db.cartridges consistent inside one Dexie transaction.
import type { CheckFileOwner } from './settingsImportText';
import { db, type AssetTrashRecord } from '../db/database';
import { assetMeta, moveAssetMeta } from './assetMeta';
import { sameShownTrash, TRASH_CHANGED } from './shownTrash.ts';
import { uuid } from './stable';
import { episodeVoices, readEpisode, workEpisodes } from './episodes.ts';
import type { SessionRecord } from '../types/storage';
import { tracksForAsset, checkReplacementTrim, canDeleteAsset, guessMimeForName, workSizeError, type SoundTrackLike } from './assetTrashModel';
import { audioMimeForExt, audioMimeFromBytes, isRelaxedAudioContainer, videoContainerFromBytes } from './audioMime.ts';

const OCTET = 'application/octet-stream';
export const knownMime = (type?: string) => (type && type !== OCTET ? type : '');
/** Resolve an effective MIME when a stored blob has an empty or generic type. */
export function restoreMime(rowMime: string | undefined, currentMime: string | undefined, name: string, magic = ''): string {
  const rowKnown = knownMime(rowMime);
  if (magic && (!rowKnown || rowKnown.startsWith('audio/') || isRelaxedAudioContainer(rowKnown))) return magic;
  return rowKnown || knownMime(currentMime) || guessMimeForName(name) || rowMime || currentMime || OCTET;
}

export function withType(blob: Blob, mime?: string): Blob {
  const type = mime || blob.type || OCTET;
  return blob.type === type ? blob : new Blob([blob], { type });
}

/** `strict`: that it cannot be read is not the same as that nothing is written. */
export function annotation(owner: string, name: string, strict = false) {
  const { alias, memo } = assetMeta(owner, name, strict);
  return {
    ...(alias ? { alias } : {}),
    ...(memo ? { memo } : {}),
  };
}

/**
 * Whether `row` is of another material than the one that has its name now (`live`). A file that was only replaced is of the same one,
 * and what is written about that one stays; one that was deleted brings back its own.
 */
export function ofAnother(row: AssetTrashRecord, kept: readonly AssetTrashRecord[], live: boolean): boolean {
  return !live || (row.materialFamily !== undefined ? row.materialFamily !== '' :
    row.reason === 'delete' || kept.some((r) => r.name === row.name && r.reason === 'delete' && r.created >= row.created));
}

const newestFirst = (a: AssetTrashRecord, b: AssetTrashRecord) => b.created - a.created;
const written = (r: AssetTrashRecord): boolean => !!(r.alias || r.memo);
/** The time for a new row. Which one is the latest decides whose note counts, so it is after all that are there, also if the clock was set back. */
export const createdAfter = (kept: readonly AssetTrashRecord[]): number => kept.reduce((time, r) => Math.max(time, r.created + 1), Date.now());

/**
 * Earlier versions left what was written about a deleted material under its name. It is about the one that was deleted last, never
 * about whichever is taken out first. Gives that row together with it. `rows`: all of that name; `live`: something has the name now.
 */
export function withLeftNote(owner: string, rows: readonly AssetTrashRecord[], live: boolean): AssetTrashRecord | null {
  const deleted = rows.filter((r) => r.reason === 'delete'), [last] = [...(deleted.length ? deleted : rows)].sort(newestFirst);
  if (live || !last || last.materialFamily !== undefined || written(last)) return null;
  const row = { ...last, ...annotation(owner, last.name, true) };
  return written(row) ? row : null;
}

/** Rows of an earlier version do not say which material they are of. It is settled while it can still be told: before a row, or its time, changes. */
export async function materialFamilies(owner: string, name: string, kept: readonly AssetTrashRecord[], live: boolean): Promise<AssetTrashRecord[]> {
  const rows = kept.filter((r) => r.owner === owner && r.name === name), given = new Map<string, string>();
  const deleted = rows.filter((r) => r.reason === 'delete').sort(newestFirst).reverse(), left = withLeftNote(owner, rows, live);
  if (left) Object.assign(rows.find((r) => r.id === left.id)!, left);
  for (const row of rows) {
    if (row.materialFamily !== undefined) continue;
    const until = row.reason === 'delete' ? row : deleted.find((r) => r.created >= row.created);
    let family = '';
    if (until) {
      family = until.materialFamily || given.get(until.id) || uuid();
      given.set(until.id, family);
    } else if (!live) {
      family = given.get('') ?? uuid();
      given.set('', family);
    }
    row.materialFamily = family;
    await db.assetTrash.put(row);
  }
  return rows;
}

/** The files of the material that is taken out of the trash go with it, and those of the one that makes room go with that one. The row itself is replaced by the caller. */
export async function swapMaterialFamily(owner: string, row: AssetTrashRecord, kept: readonly AssetTrashRecord[], live: boolean) {
  const rows = await materialFamilies(owner, row.name, kept, live), own = rows.find((r) => r.id === row.id) ?? row;
  const family = own.materialFamily ?? '', another = !live || family !== '', outgoing = another ? uuid() : '';
  // What is written is about the material, not about one of its files: whichever file comes back, it is as it was left last. Left empty, it is empty.
  const note = rows.filter((r) => r.materialFamily === family).sort(newestFirst)[0] ?? own;
  if (another) {
    for (const sibling of rows) {
      if (sibling.id === row.id) continue;
      if (sibling.materialFamily === family) sibling.materialFamily = '';
      else if (sibling.materialFamily === '') sibling.materialFamily = outgoing;
      else continue;
      await db.assetTrash.put(sibling);
    }
  }
  return { another, outgoing, note: { alias: note.alias, memo: note.memo } };
}

/** Runs `job`; what it has moved in the annotations is moved back if the database does not take the rest. */
export async function withMeta<T>(job: (moved: (undo: () => void) => void) => Promise<T>): Promise<T> {
  const undo: Array<() => void> = [];
  try { return await job((one) => undo.unshift(one)); } catch (e) { for (const one of undo) one(); throw e; }
}

/**
 * For new materials, in the transaction that adds them (with `assetTrash`) and in `withMeta`: they start with nothing written. What an earlier
 * version left under such a name is about one in the trash, and goes there first.
 */
export async function startMaterials(owner: string, names: readonly string[], moved: (undo: () => void) => void): Promise<void> {
  if (!names.length) return;
  const wanted = new Set(names), byName = new Map<string, AssetTrashRecord[]>();
  for (const row of await db.assetTrash.where('owner').equals(owner).toArray()) {
    if (!wanted.has(row.name)) continue;
    const list = byName.get(row.name);
    if (list) list.push(row); else byName.set(row.name, [row]);
  }
  for (const name of wanted) {
    const related = byName.get(name);
    if (related) await materialFamilies(owner, name, related, false);
    moved(moveAssetMeta(owner, name, {}));
  }
}

/** A row detached from its batch group after an individual restore/delete. */
function withoutGroup(row: AssetTrashRecord): AssetTrashRecord {
  const copy = { ...row };
  delete copy.groupId;
  delete copy.groupSize;
  delete copy.groupIndex;
  return copy;
}

/** Individual restore/purge makes the rest of a batch group non-restorable. */
async function breakGroup(owner: string, groupId: string, exceptId?: string): Promise<void> {
  if (!groupId) return;
  const rows = await db.assetTrash.where('owner').equals(owner).toArray();
  for (const row of rows) {
    if (row.groupId !== groupId || row.id === exceptId) continue;
    await db.assetTrash.put(withoutGroup(row));
  }
}

export function trashMime(row: Pick<AssetTrashRecord, 'name' | 'blob'>): string {
  return restoreMime(row.blob?.type, undefined, row.name);
}

async function headBytes(blob: Blob): Promise<Uint8Array> {
  if (!(blob instanceof Blob) || !blob.size) return new Uint8Array(0);
  return new Uint8Array(await blob.slice(0, 512).arrayBuffer());
}

/** Audio container magic from the first bytes of a blob. */
export async function sniffAudioBlob(blob: Blob): Promise<string> {
  try {
    return audioMimeFromBytes(await headBytes(blob));
  } catch {
    return '';
  }
}

/** True when the first bytes prove a video container. */
export async function isVideoBlob(blob: Blob): Promise<boolean> {
  try {
    return videoContainerFromBytes(await headBytes(blob));
  } catch {
    return false;
  }
}

/** Whether the saved work or draft references this name as audio. */
export function referencedAsAudio(
  card: any,
  scenes: unknown,
  rows: SoundTrackLike[] | undefined,
  name: string,
  sessions?: readonly SessionRecord[],
): boolean {
  if (!name) return false;
  if (tracksForAsset(card, rows, name, sessions as SessionRecord[] | undefined).length) return true;
  const script = card?.data?.extensions?.byobu;
  if (Array.isArray(script?.lines)) {
    for (const line of script.lines) {
      if (Array.isArray(line?.audioParts) && line.audioParts.includes(name)) return true;
    }
  }
  const own = (sessions ?? []).flatMap((s) => (s.episode ? readEpisode(s.episode) ?? [] : []));
  if ([...workEpisodes(card), ...own].some((e) => episodeVoices(e).includes(name))) return true;
  const list = (scenes as { scenes?: unknown } | null | undefined)?.scenes;
  if (Array.isArray(list)) {
    for (const scene of list) {
      const stages = (scene as { stages?: unknown } | null | undefined)?.stages;
      if (!Array.isArray(stages)) continue;
      for (const stage of stages) {
        if ((stage as { audio?: unknown } | null | undefined)?.audio === name) return true;
      }
    }
  }
  const meta = Array.isArray(card?.data?.assets)
    ? (card.data.assets as Array<{ name?: unknown; type?: unknown; ext?: unknown; uri?: unknown }>).find(a => a?.name === name)
    : undefined;
  if (meta) {
    if (String(meta.type ?? '').toLowerCase() === 'audio') return true;
    const ext = String(meta.ext ?? '').toLowerCase();
    if (ext && audioMimeForExt(ext)) return true;
    const m = /\.([a-z0-9]+)$/i.exec(String(meta.uri ?? ''));
    if (m && audioMimeForExt(m[1])) return true;
  }
  const extra = card?.data?.extensions?.risuai?.additionalAssets;
  if (Array.isArray(extra)) {
    for (const item of extra) {
      if (Array.isArray(item) && item[0] === name && audioMimeForExt(String(item[2] ?? ''))) return true;
    }
  }
  return false;
}

export type RestoreAudioInfo = { isAudio: boolean; mime: string; magic: string };

/**
 * Decide whether a trashed blob is audio even when its name has no extension
 * and its stored MIME is empty/generic, then resolve its real MIME.
 */
export async function inspectRestoreAudio(opts: {
  name: string;
  blob: Blob;
  currentMime?: string;
  card?: any;
  scenes?: unknown;
  rows?: SoundTrackLike[];
  sessions?: readonly SessionRecord[];
}): Promise<RestoreAudioInfo> {
  const rowKnown = knownMime(opts.blob?.type);
  const magic = await sniffAudioBlob(opts.blob);
  const sourceMime = restoreMime(opts.blob?.type, opts.currentMime, opts.name, magic);
  const declaredAudio = rowKnown.startsWith('audio/');
  const generic = !rowKnown;
  const relaxed = isRelaxedAudioContainer(rowKnown);
  const currentAudio = knownMime(opts.currentMime).startsWith('audio/');
  const referenced = referencedAsAudio(opts.card, opts.scenes, opts.rows, opts.name, opts.sessions);
  const nameAudio = guessMimeForName(opts.name).startsWith('audio/');
  const magicAudio = !!magic && (!rowKnown || declaredAudio || relaxed);
  const isAudio = magicAudio || declaredAudio ||
    (generic && (sourceMime.startsWith('audio/') || currentAudio || nameAudio || referenced)) ||
    (relaxed && (referenced || currentAudio));
  if (!isAudio) return { isAudio: false, mime: sourceMime, magic: '' };
  if (magicAudio) return { isAudio: true, mime: sourceMime, magic };
  // A mismatched or missing audio container must not pass as an image/video payload.
  if (await isVideoBlob(opts.blob)) throw Error('音声を読み取れませんでした。');
  if (relaxed) throw Error('音声を読み取れませんでした。');
  return { isAudio: true, mime: sourceMime, magic: '' };
}

/** Replace one asset under the same logical name; the previous blob is archived first. */
export async function replaceAsset(
  owner: string,
  name: string,
  next: { blob: Blob; mime: string },
  checkOwner?: CheckFileOwner,
): Promise<{ trashId: string; name: string }> {
  const meta = annotation(owner, name);
  return db.transaction('rw', db.assets, db.assetTrash, db.cartridges, async () => {
    checkOwner?.((await db.cartridges.get(owner)) ?? null);
    const current = await db.assets.get([owner, name]);
    if (!current) throw Error('置き換える素材が見つかりません。');
    const siblings = await db.assets.where('cartridgeId').equals(owner).toArray();
    const total = siblings.reduce((n, a) => n + a.blob.size, 0);
    const sizeError = workSizeError(total, current.blob.size, next.blob.size);
    if (sizeError) throw Error(sizeError);
    const trash: AssetTrashRecord = {
      id: uuid(),
      owner,
      name,
      blob: withType(current.blob, current.mime || current.blob.type),
      created: createdAfter(await db.assetTrash.where('owner').equals(owner).toArray()),
      reason: 'replace',
      materialFamily: '',
      ...meta,
    };
    await db.assetTrash.add(trash);
    await db.assets.put({
      cartridgeId: owner,
      name,
      mime: next.mime,
      blob: withType(next.blob, next.mime),
    });
    return { trashId: trash.id, name };
  });
}

/**
 * Restore a trashed blob as the live asset. If a live asset with the same name
 * exists, it is swapped into the trash row in the same transaction.
 */
export async function restoreTrash(
  owner: string,
  trashId: string,
  rows?: SoundTrackLike[],
  shown?: AssetTrashRecord,
): Promise<{ name: string; swapped: boolean; assetCount?: number }> {
  // Decode before the transaction; reject a concurrent swap instead of restoring stale bytes.
  const source = await db.assetTrash.get(trashId);
  if (!source || source.owner !== owner) throw Error(shown ? TRASH_CHANGED : 'ごみ箱の素材が見つかりません。');
  if (shown && !sameShownTrash(shown, source)) throw Error(TRASH_CHANGED);
  const beforeAsset = await db.assets.get([owner, source.name]);
  const workForRefs = await db.cartridges.get(owner);
  const media = await inspectRestoreAudio({
    name: source.name,
    blob: source.blob,
    currentMime: beforeAsset?.mime,
    card: workForRefs?.card,
    scenes: workForRefs?.sceneManifest,
    rows,
    sessions: await db.sessions.where('cartridgeId').equals(owner).toArray(),
  });
  let duration: number | undefined;
  if (media.isAudio) {
    try {
      const ctx = new OfflineAudioContext(1, 1, 48000);
      const decoded = await ctx.decodeAudioData(await source.blob.arrayBuffer());
      duration = Math.round(decoded.duration * 1000);
    } catch {
      throw Error('音声を読み取れませんでした。');
    }
  }
  return withMeta((moved) => db.transaction('rw', db.assets, db.assetTrash, db.cartridges, db.sessions, async () => {
    const row = await db.assetTrash.get(trashId);
    if (!row || row.owner !== owner) throw Error(shown ? TRASH_CHANGED : 'ごみ箱の素材が見つかりません。');
    const current = await db.assets.get([owner, row.name]);
    if (!sameShownTrash(row, source)) throw Error(TRASH_CHANGED);
    const work = await db.cartridges.get(owner);
    if (!work) throw Error('作品が見つかりません。');
    const assets = await db.assets.where('cartridgeId').equals(owner).toArray();
    const issue = workSizeError(assets.reduce((n,a)=>n+a.blob.size,0), current?.blob.size ?? 0, row.blob.size);
    if (issue) throw Error(issue);
    if (duration !== undefined) {
      const check = checkReplacementTrim(duration, 0, duration, tracksForAsset(work.card, rows, row.name, await db.sessions.where('cartridgeId').equals(owner).toArray()));
      if (!check.ok) throw Error(`復元できません。${check.error}`);
    }
    const kept = await db.assetTrash.where('owner').equals(owner).toArray(), { another, outgoing, note } = await swapMaterialFamily(owner, row, kept, !!current);
    if (row.groupId) await breakGroup(owner, row.groupId, row.id);
    const restoredMime = restoreMime(row.blob.type, current?.mime, row.name, media.magic);
    const restoredBlob = withType(row.blob, restoredMime);

    if (current) {
      const meta = annotation(owner, row.name);
      await db.assetTrash.put({
        id: row.id,
        owner,
        name: row.name,
        blob: withType(current.blob, current.mime || current.blob.type),
        created: createdAfter(kept),
        reason: another ? 'delete' : 'replace',
        materialFamily: outgoing,
        ...meta,
      });
    } else {
      await db.assetTrash.delete(row.id);
    }
    await db.assets.put({
      cartridgeId: owner,
      name: row.name,
      mime: restoredMime,
      blob: restoredBlob,
    });

    const card = await db.cartridges.get(owner);
    let assetCount: number | undefined;
    if (card) {
      assetCount = await db.assets.where('cartridgeId').equals(owner).count();
      if (card.assetCount !== assetCount) await db.cartridges.put({ ...card, assetCount });
    }
    if (another) moved(moveAssetMeta(owner, row.name, note));
    return { name: row.name, swapped: !!current, assetCount };
  }));
}

/** Move an asset to the trash only when references prove it is unused. */
export async function deleteUnusedAsset(
  owner: string,
  name: string,
  rows?: SoundTrackLike[],
): Promise<{ name: string; assetCount: number }> {
  return withMeta((moved) => db.transaction('rw', [db.assets, db.assetTrash, db.cartridges, db.sessions, db.lineTrash], async () => {
    const card = await db.cartridges.get(owner);
    if (!card) throw Error('作品が見つかりません。');
    const asset = await db.assets.get([owner, name]);
    if (!asset) throw Error('削除する素材が見つかりません。');
    const archivedLines = await db.lineTrash.where('owner').equals(owner).toArray();
    const sessions = await db.sessions.where('cartridgeId').equals(owner).toArray();
    const check = canDeleteAsset(card.card, name, {
      scenes: card.sceneManifest,
      rows,
      sessions: sessions.map(s => ({ messages: s.messages, scriptstate: s.scriptstate, episode: s.episode })),
      archivedLines,
      available: new Set((await db.assets.where('cartridgeId').equals(owner).primaryKeys()).map(([, n]) => n)),
    });
    if (!check.ok) throw Error(check.reason || `使用中のため削除できません：${check.usages.join(' ／ ')}`);

    const meta = annotation(owner, name);
    const outgoing = uuid();
    const kept = await db.assetTrash.where('owner').equals(owner).toArray(), familyRows = await materialFamilies(owner, name, kept, true);
    for (const sibling of familyRows) if (sibling.materialFamily === '') {
      await db.assetTrash.put({...sibling, materialFamily: outgoing});
    }
    const trash: AssetTrashRecord = {
      id: uuid(),
      owner,
      name,
      blob: withType(asset.blob, asset.mime || asset.blob.type),
      created: createdAfter(kept),
      reason: 'delete',
      materialFamily: outgoing,
      ...meta,
    };
    await db.assetTrash.add(trash);
    await db.assets.delete([owner, name]);
    const assetCount = await db.assets.where('cartridgeId').equals(owner).count();
    await db.cartridges.put({ ...card, assetCount });
    moved(moveAssetMeta(owner, name, {}));
    return { name, assetCount };
  }));
}

/** Permanent deletion from the trash. UI must obtain explicit confirmation first. */
export async function purgeTrash(owner: string, trashId: string, shown?: AssetTrashRecord): Promise<{ name: string }> {
  return withMeta((moved) => db.transaction('rw', db.assets, db.assetTrash, async () => {
    const row = await db.assetTrash.get(trashId);
    if (!row || row.owner !== owner) throw Error(shown ? TRASH_CHANGED : 'ごみ箱の素材が見つかりません。');
    if (shown && !sameShownTrash(shown, row)) throw Error(TRASH_CHANGED);
    const live = !!await db.assets.get([owner, row.name]), named = (await db.assetTrash.where('owner').equals(owner).toArray()).filter((r) => r.name === row.name);
    // The only one of its name leaves nothing to anyone: whose note it is need not be found out, and it goes also where the notes cannot be read.
    const rows = named.length > 1 ? await materialFamilies(owner, row.name, named, live) : named;
    // Other files of the material stay, and with them how it was left last, also if that is empty.
    const own = rows.find((r) => r.id === row.id)!, others = rows.filter((r) => r !== own && r.materialFamily === own.materialFamily).sort(newestFirst);
    if (own.materialFamily && others.length && own.created > others[0].created) await db.assetTrash.put({ ...others[0], alias: own.alias, memo: own.memo });
    // Each row has its own by now. Under the name nothing stays of what is gone for good.
    if (!live) moved(moveAssetMeta(owner, row.name, {}));
    if (row.groupId) await breakGroup(owner, row.groupId, row.id);
    await db.assetTrash.delete(trashId);
    return { name: row.name };
  }));
}

export async function listTrash(owner: string): Promise<AssetTrashRecord[]> {
  const rows = await db.assetTrash.where('owner').equals(owner).toArray();
  return rows.sort((a, b) => b.created - a.created);
}
