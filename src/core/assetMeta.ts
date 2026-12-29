// Browser-only annotations. Never attach them to a cartridge or asset record.
export type AssetMeta = {alias:string; memo:string};
export type AssetMetaEntry = {name:string; alias?:string; memo?:string};
export type AssetMetaOptions = {aliases?:boolean; memos?:boolean};
export const ASSET_META_LIMITS = {alias:200, memo:4000} as const;
const prefix = 'byobu:asset-meta:v1:';
const workPrefix = (workId:string) => prefix + JSON.stringify(workId) + ':';

export function isValidAssetMetaValue(value:unknown, kind:'alias'|'memo'):value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= ASSET_META_LIMITS[kind];
}

/** For a backup with annotations: what is in the trash either goes in as it is, or the backup says that it cannot. It is never just left out. */
export function trashMetaValue(name:string, kind:'alias'|'memo', value:unknown):string|undefined {
  if(value === undefined || value === '') return undefined;
  if(isValidAssetMetaValue(value, kind)) return value;
  throw new AssetMetaValidationError(`ごみ箱の素材「${name}」の${kind === 'alias' ? '表示名' : 'メモ'}が上限${ASSET_META_LIMITS[kind]}文字を超えているため、バックアップに入れられません。ごみ箱から戻して素材管理で短くするか、不要ならごみ箱から完全に削除してから、もう一度お試しください。今の内容は端末に残っています。`);
}

/** Validation failures callers can distinguish from storage (quota/security) errors. */
export class AssetMetaValidationError extends Error {
  constructor(message:string) {
    super(message);
    this.name = 'AssetMetaValidationError';
  }
}

function metaValueError(name:string, kind:'alias'|'memo', value:unknown) {
  const label = kind === 'alias' ? '表示名' : 'メモ';
  const limit = ASSET_META_LIMITS[kind];
  if(typeof value !== 'string') {
    return `素材「${name}」の${label}は文字列で保存してください。`;
  }
  return `素材「${name}」の${label}が上限${limit}文字を超えています（現在${value.length}文字）。素材管理で${limit}文字以内に短くしてから、もう一度お試しください。`;
}

function quotaLike(error:unknown) {
  const e = error as {name?:unknown; code?:unknown; message?:unknown} | null;
  return e?.name === 'QuotaExceededError' || e?.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    e?.code === 22 || e?.code === 1014 || /quota/i.test(String(e?.message ?? ''));
}

function storageError(action:'read'|'write', error:unknown) {
  const quota = quotaLike(error);
  const verb = action === 'read' ? '読み取れませんでした' : '保存できませんでした';
  const detail = quota
    ? '端末の保存容量が不足しています（QuotaExceededError）。'
    : 'ブラウザの保存設定を確認してください。';
  return new Error(`素材の表示名・メモを${verb}。${detail}`, {cause:error});
}

/** `strict`: where it goes into a backup or into the trash, that the storage cannot be read is said, and not taken for nothing. */
export function assetMeta(workId:string, name:string, strict = false):AssetMeta {
  let raw:string|null = null;
  try { raw = localStorage.getItem(workPrefix(workId) + name); }
  catch(error) { if(strict) throw storageError('read', error); }
  try {
    const data = JSON.parse(raw ?? 'null');
    if(typeof data?.alias === 'string' && typeof data.memo === 'string') {
      return {alias:data.alias, memo:data.memo};
    }
  } catch { /* Missing or unreadable annotations must not block previews. */ }
  return {alias:'', memo:''};
}

export function saveAssetMeta(workId:string, name:string, {alias,memo}:AssetMeta) {
  const key = workPrefix(workId) + name;
  if(typeof alias !== 'string' || alias.length > ASSET_META_LIMITS.alias) {
    throw new AssetMetaValidationError(metaValueError(name, 'alias', alias));
  }
  if(typeof memo !== 'string' || memo.length > ASSET_META_LIMITS.memo) {
    throw new AssetMetaValidationError(metaValueError(name, 'memo', memo));
  }
  try {
    if(alias || memo) localStorage.setItem(key, JSON.stringify({alias,memo}));
    else localStorage.removeItem(key);
  } catch(error) {
    throw storageError('write', error);
  }
}

/**
 * What is written about a material goes where the material goes: into the trash with it, and back. Under its name nothing may
 * stay for another one that is added later. Gives back how to undo it.
 */
export function moveAssetMeta(workId:string, name:string, next:Partial<AssetMeta>):() => void {
  const key = workPrefix(workId) + name;
  let was:string|null;
  try { was = localStorage.getItem(key); }
  catch(error) {
    // Where nothing can be kept there is nothing to move, either.
    if(!next.alias && !next.memo) return () => {};
    throw storageError('read', error);
  }
  // As it is, also when it is longer than may be written today: to move it is not to write it anew.
  const alias = next.alias ?? '', memo = next.memo ?? '';
  try {
    if(alias || memo) localStorage.setItem(key, JSON.stringify({alias,memo}));
    else if(was !== null) localStorage.removeItem(key);
  } catch(error) {
    throw storageError('write', error);
  }
  return () => { try { if(was === null) localStorage.removeItem(key); else localStorage.setItem(key, was); } catch { /* as it is now, then */ } };
}

export function clearAssetMeta(workId?:string) {
  const scope = workId === undefined ? prefix : workPrefix(workId);
  for(const key of Object.keys(localStorage)) {
    if(key.startsWith(scope)) localStorage.removeItem(key);
  }
}

export function pruneAssetMeta(workIds:Iterable<string>) {
  const keep = Array.from(workIds, workPrefix);
  for(const key of Object.keys(localStorage)) {
    if(!key.startsWith(prefix)) continue;
    if(!keep.some(scope => key.startsWith(scope))) localStorage.removeItem(key);
  }
}

/**
 * Read bounded annotations for the named assets of one work. Defaults mirror
 * .byobu transfer: aliases on, memos off. Unlike assetMeta() this does not
 * swallow storage read failures, so callers can report them honestly.
 */
export function collectAssetMeta(workId:string, names:Iterable<string>, options:AssetMetaOptions = {}):AssetMetaEntry[] {
  const includeAliases = options.aliases ?? true;
  const includeMemos = options.memos ?? false;
  if(!includeAliases && !includeMemos) return [];
  const entries:AssetMetaEntry[] = [];
  const seen = new Set<string>();
  for(const name of names) {
    if(typeof name !== 'string' || !name || seen.has(name)) continue;
    seen.add(name);
    let raw:string|null;
    try { raw = localStorage.getItem(workPrefix(workId) + name); }
    catch(error) { throw storageError('read', error); }
    if(raw === null) continue;
    let data:unknown;
    try { data = JSON.parse(raw); } catch { continue; }
    if(!data || typeof data !== 'object' || Array.isArray(data)) continue;
    const source = data as {alias?:unknown; memo?:unknown};
    if(typeof source.alias !== 'string' || typeof source.memo !== 'string') continue;
    const entry:AssetMetaEntry = {name};
    if(includeAliases && source.alias.length > 0) {
      if(!isValidAssetMetaValue(source.alias, 'alias')) throw new AssetMetaValidationError(metaValueError(name, 'alias', source.alias));
      entry.alias = source.alias;
    }
    if(includeMemos && source.memo.length > 0) {
      if(!isValidAssetMetaValue(source.memo, 'memo')) throw new AssetMetaValidationError(metaValueError(name, 'memo', source.memo));
      entry.memo = source.memo;
    }
    if(entry.alias !== undefined || entry.memo !== undefined) entries.push(entry);
  }
  return entries;
}

/**
 * Write filtered annotations under one owner. Invalid/oversized fields are
 * dropped; if the browser rejects a write (for example a quota error), every
 * key already changed by this call is restored before the error is rethrown.
 */
export function applyAssetMeta(workId:string, entries:Iterable<AssetMetaEntry>, options:AssetMetaOptions = {}):number {
  const includeAliases = options.aliases ?? true;
  const includeMemos = options.memos ?? false;
  const writes:{key:string; previous:string|null}[] = [];
  const rollback = () => {
    for(const item of [...writes].reverse()) {
      try {
        if(item.previous === null) localStorage.removeItem(item.key);
        else localStorage.setItem(item.key, item.previous);
      } catch { /* Best effort: the original storage error is reported below. */ }
    }
  };
  try {
    for(const entry of entries) {
      if(!entry || typeof entry !== 'object') continue;
      const name = (entry as {name?:unknown}).name;
      if(typeof name !== 'string' || !name) continue;
      const alias = includeAliases && isValidAssetMetaValue((entry as {alias?:unknown}).alias, 'alias')
        ? (entry as {alias:string}).alias : '';
      const memo = includeMemos && isValidAssetMetaValue((entry as {memo?:unknown}).memo, 'memo')
        ? (entry as {memo:string}).memo : '';
      if(!alias && !memo) continue;
      const key = workPrefix(workId) + name;
      let previous:string|null;
      try { previous = localStorage.getItem(key); }
      catch(error) { throw storageError('read', error); }
      writes.push({key, previous});
      try { localStorage.setItem(key, JSON.stringify({alias, memo})); }
      catch(error) { throw storageError('write', error); }
    }
    return writes.length;
  } catch(error) {
    rollback();
    throw error;
  }
}

const snapshotStorageError = (action: 'read' | 'write', error: unknown) => storageError(action, error);

/**
 * Capture every stored asset annotation raw value. Used by full-environment
 * replace restore so annotation changes can be rolled back if the database
 * transaction fails. Unrelated localStorage keys are never captured.
 */
export function snapshotAssetMeta(): Map<string, string> {
  let keys: string[];
  try { keys = Object.keys(localStorage); }
  catch (error) { throw snapshotStorageError('read', error); }
  const snapshot = new Map<string, string>();
  for (const key of keys) {
    if (!key.startsWith(prefix)) continue;
    let value: string | null;
    try { value = localStorage.getItem(key); }
    catch (error) { throw snapshotStorageError('read', error); }
    if (value !== null) snapshot.set(key, value);
  }
  return snapshot;
}

/** Restore a snapshot produced by snapshotAssetMeta(); other keys stay untouched. */
export function restoreAssetMetaSnapshot(snapshot: Map<string, string>): void {
  if (!(snapshot instanceof Map)) throw Error('素材の表示名・メモの復元情報が不正です。');
  let keys: string[];
  try { keys = Object.keys(localStorage); }
  catch (error) { throw snapshotStorageError('read', error); }
  for (const key of keys) {
    if (!key.startsWith(prefix) || snapshot.has(key)) continue;
    try { localStorage.removeItem(key); }
    catch (error) { throw snapshotStorageError('write', error); }
  }
  for (const [key, value] of snapshot) {
    if (!key.startsWith(prefix)) continue;
    let current: string | null;
    try { current = localStorage.getItem(key); }
    catch (error) { throw snapshotStorageError('read', error); }
    if (current === value) continue;
    try { localStorage.setItem(key, value); }
    catch (error) { throw snapshotStorageError('write', error); }
  }
}

/** Aliases exported for reusable backup/project annotation transfer. */
export const exportAssetMeta = collectAssetMeta;
export const importAssetMeta = applyAssetMeta;
