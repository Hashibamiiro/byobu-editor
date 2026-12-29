// Pure mapping/validation rules for batch asset replacement.
// No browser-only or Dexie imports so Node tests can exercise these directly.
import { audioMimeForExt } from './audioMime.ts';

export const BATCH_LIMITS = {
  maxFiles: 20,
  maxFileBytes: 128 * 1024 * 1024,
  maxTotalBytes: 128 * 1024 * 1024,
  maxAudioMs: 10 * 60 * 1000,
} as const;

export type BatchKind = 'image' | 'audio';

export type BatchAssetLike = { name: string; mime: string };

export type BatchPreparedState = { error?: string; pending?: boolean };

export type BatchFolderFile = { fileName: string; relativePath?: string };

export type BatchRow = {
  key: string;
  fileName: string;
  base: string;
  kind: BatchKind | '';
  target: string;
  auto: boolean;
  suggestions: string[];
  error: string;
  /** Exact compatible matches for folder picks (base and/or parent_base). Never paths. */
  candidates?: string[];
  /** Which naming rule produced an automatic folder assignment. */
  mapping?: 'base' | 'parent' | '';
};

const IMAGE_KIND: Record<string, BatchKind> = { png: 'image', jpg: 'image', jpeg: 'image', webp: 'image', avif: 'image' };

/** File basename without folder or final extension. */
export function logicalBaseName(fileName: string): string {
  const clean = String(fileName ?? '').split(/[\\/]/).pop() ?? '';
  const dot = clean.lastIndexOf('.');
  if (dot === 0) return '';
  if (dot < 0) return clean.trim();
  return clean.slice(0, dot).trim();
}

export function batchKindForFile(fileName: string): BatchKind | '' {
  const base = logicalBaseName(fileName);
  if (!base) return '';
  const m = /\.([a-z0-9]+)$/i.exec(String(fileName ?? '').split(/[\\/]/).pop() ?? '');
  const ext = m ? m[1].toLowerCase() : '';
  if (!ext) return '';
  if (IMAGE_KIND[ext]) return IMAGE_KIND[ext];
  return audioMimeForExt(ext) ? 'audio' : '';
}

export function assetKind(asset: BatchAssetLike): BatchKind | '' {
  if (asset.mime.startsWith('image/')) return 'image';
  if (asset.mime.startsWith('audio/')) return 'audio';
  return '';
}

function compatibleAssets(assets: BatchAssetLike[], kind: BatchKind | ''): BatchAssetLike[] {
  if (!kind) return [];
  return assets.filter(a => assetKind(a) === kind);
}

function normalizeTokens(value: string): string {
  return String(value ?? '').normalize('NFKC').toLowerCase().replace(/[\s_\-.,・=/\\]+/g, '');
}

function distance(a: string, b: string): number {
  const s = [...a], t = [...b];
  if (!s.length) return t.length;
  if (!t.length) return s.length;
  let prev = Array.from({length: t.length + 1}, (_, i) => i);
  for (let i = 1; i <= s.length; i++) {
    const cur = [i];
    for (let j = 1; j <= t.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (s[i - 1] === t[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[t.length];
}

function similarity(base: string, name: string): number {
  if (!base || !name) return 0;
  if (base === name) return 100;
  const b = base.toLowerCase(), n = name.toLowerCase();
  if (b === n) return 90;
  const bn = normalizeTokens(base), nn = normalizeTokens(name);
  if (bn && bn === nn) return 80;
  const short = Math.min(base.length, name.length);
  if (short >= 2 && (base.includes(name) || name.includes(base))) {
    return 60 + Math.round(15 * short / Math.max(base.length, name.length));
  }
  let prefix = 0;
  while (prefix < short && base[prefix].toLowerCase() === name[prefix].toLowerCase()) prefix++;
  if (prefix >= 3 && prefix >= Math.min(4, Math.ceil(short * 0.6))) {
    return 35 + Math.round(15 * prefix / Math.max(base.length, name.length));
  }
  if (short >= 4) {
    const d = distance(b, n);
    if (d <= 2) return 50 - d * 5;
  }
  return 0;
}

/** Similar (but not exact) compatible asset names, ordered by closeness. */
export function suggestionsFor(base: string, kind: BatchKind | '', assets: BatchAssetLike[], exact = ''): string[] {
  return compatibleAssets(assets, kind)
    .filter(a => a.name !== exact && a.name !== base)
    .map(a => ({name: a.name, score: similarity(base, a.name)}))
    .filter(x => x.score > 0)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'ja'))
    .slice(0, 3)
    .map(x => x.name);
}

export function exactTargetFor(base: string, kind: BatchKind | '', assets: BatchAssetLike[]): string {
  if (!base || !kind) return '';
  const matches = compatibleAssets(assets, kind).filter(a => a.name === base);
  return matches.length === 1 ? matches[0].name : '';
}

/** Map picked files by exact basename. Similar names are suggestions only. */
export function assignBatchFiles(files: {fileName: string}[], assets: BatchAssetLike[]): BatchRow[] {
  const seen = new Map<string, number>();
  return files.map(file => {
    const fileName = String(file.fileName ?? '');
    const base = logicalBaseName(fileName);
    const kind = batchKindForFile(fileName);
    const target = exactTargetFor(base, kind, assets);
    const suggestions = suggestionsFor(base, kind, assets, target);
    const n = seen.get(fileName) ?? 0;
    seen.set(fileName, n + 1);
    return {
      key: n === 0 ? fileName : `${fileName}#${n}`,
      fileName,
      base,
      kind,
      target,
      auto: !!target,
      suggestions,
      error: kind ? '' : '対応していないファイル形式です。',
    };
  });
}

export type BatchFolderParts = {
  fileName: string;
  parent: string;
  base: string;
  parentBase: string;
  hidden: boolean;
};

/** Split a picked folder file into display basename and naming candidates. Never returns the full path. */
export function folderFileParts(file: BatchFolderFile): BatchFolderParts {
  const rawName = String(file.fileName ?? '');
  const rel = String(file.relativePath ?? '').replace(/\\/g, '/');
  const segments = rel.split('/').filter(s => s !== '' && s !== '.');
  const fileName = rawName.split(/[\\/]/).pop() || segments[segments.length - 1] || '';
  const parent = segments.length >= 2 ? segments[segments.length - 2] : '';
  const base = logicalBaseName(fileName);
  const hidden = fileName.startsWith('.')
    || segments.some(s => s.startsWith('.') || s === '__MACOSX');
  const parentBase = parent && base ? `${parent}_${base}` : '';
  return {fileName, parent, base, parentBase, hidden};
}

export type FolderFilterResult<T extends BatchFolderFile = BatchFolderFile> = {
  files: T[];
  ignoredHidden: number;
  ignoredUnsupported: number;
};

/**
 * Drop hidden/macOS-metadata entries and unsupported extensions before limits are applied.
 * Kept entries are returned unchanged so browser File handles can stay paired by index.
 */
export function filterFolderBatchFiles<T extends BatchFolderFile>(files: T[]): FolderFilterResult<T> {
  const kept: T[] = [];
  let ignoredHidden = 0;
  let ignoredUnsupported = 0;
  for (const file of files) {
    const parts = folderFileParts(file);
    if (parts.hidden) { ignoredHidden += 1; continue; }
    if (!batchKindForFile(parts.fileName)) { ignoredUnsupported += 1; continue; }
    kept.push(file);
  }
  return {files: kept, ignoredHidden, ignoredUnsupported};
}

/**
 * Folder picks may match an asset by the file basename or by
 * immediate-parent + "_" + basename. Auto-assignment happens only when exactly
 * one compatible asset matches and no other picked file claims the same target;
 * every other row stays manual with its candidates/suggestions offered.
 */
export type FolderMode = 'auto'|'base'|'parent'|'manual';
export function assignFolderFiles(files: BatchFolderFile[], assets: BatchAssetLike[], mode:FolderMode='auto'): BatchRow[] {
  const seen = new Map<string, number>();
  const draft = files.map(file => {
    const {fileName, base, parentBase} = folderFileParts(file);
    const kind = batchKindForFile(fileName);
    const baseMatch = mode==='parent' || mode==='manual' ? '' : exactTargetFor(base, kind, assets);
    const parentMatch = mode!=='base' && mode!=='manual' && parentBase && parentBase !== base ? exactTargetFor(parentBase, kind, assets) : '';
    const candidates: string[] = [];
    if (baseMatch) candidates.push(baseMatch);
    if (parentMatch && !candidates.includes(parentMatch)) candidates.push(parentMatch);
    let target = '';
    let mapping: 'base' | 'parent' | '' = '';
    if (candidates.length === 1) {
      target = candidates[0];
      mapping = baseMatch === target ? 'base' : 'parent';
    }
    const n = seen.get(fileName) ?? 0;
    seen.set(fileName, n + 1);
    return {
      key: n === 0 ? fileName : `${fileName}#${n}`,
      fileName,
      base,
      parentBase,
      kind,
      candidates,
      target,
      mapping,
    };
  });

  // Two picked files resolving to the same target are ambiguous: neither is auto-assigned.
  const claims = new Map<string, number>();
  for (const row of draft) if (row.target) claims.set(row.target, (claims.get(row.target) ?? 0) + 1);
  for (const row of draft) {
    if (row.target && (claims.get(row.target) ?? 0) > 1) {
      row.target = '';
      row.mapping = '';
    }
  }

  return draft.map(row => {
    const similar: string[] = [];
    for (const source of [row.base, row.parentBase]) {
      if (!source) continue;
      for (const name of suggestionsFor(source, row.kind, assets, row.target)) {
        if (!similar.includes(name)) similar.push(name);
      }
    }
    const suggestions = similar
      .filter(name => name !== row.target && !row.candidates.includes(name))
      .slice(0, 3);
    return {
      key: row.key,
      fileName: row.fileName,
      base: row.base,
      kind: row.kind,
      target: row.target,
      auto: !!row.target,
      suggestions,
      error: row.kind ? '' : '対応していないファイル形式です。',
      candidates: row.candidates,
      mapping: row.mapping,
    };
  });
}

/** Alias kept for callers that name the folder variant alongside assignBatchFiles. */
export const assignBatchFolderFiles = assignFolderFiles;
export const filterBatchFolderFiles = filterFolderBatchFiles;

export function findDuplicateTargets(rows: {target: string}[]): Set<string> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (!row.target) continue;
    counts.set(row.target, (counts.get(row.target) ?? 0) + 1);
  }
  return new Set([...counts].filter(([, count]) => count > 1).map(([name]) => name));
}

export function validateBatchRows(
  rows: BatchRow[],
  assets: BatchAssetLike[],
  opts: {preparedByKey?: Map<string, BatchPreparedState>} = {},
): {ok: boolean; errors: string[]} {
  const errors: string[] = [];
  if (!rows.length) return {ok: false, errors: ['差し替え先のファイルを選択してください。']};
  const duplicates = findDuplicateTargets(rows);
  const byName = new Map(assets.map(a => [a.name, a]));
  for (const row of rows) {
    const label = row.fileName || '(ファイル名なし)';
    if (row.error) { errors.push(`${label}: ${row.error}`); continue; }
    if (!row.kind) { errors.push(`${label}: 対応していないファイル形式です。`); continue; }
    if (!row.target) {
      errors.push(`${label}: 置き換え先の素材を選んでください。`);
    } else {
      const asset = byName.get(row.target);
      if (!asset) errors.push(`${label}: 置き換え先「${row.target}」の素材が見つかりません。`);
      else if (assetKind(asset) !== row.kind) errors.push(`${label}: 素材「${row.target}」とは種類が一致しません。`);
      if (duplicates.has(row.target)) errors.push(`${label}: 同じ素材「${row.target}」に複数のファイルが割り当てられています。`);
    }
    const prepared = opts.preparedByKey?.get(row.key);
    if (prepared?.pending) errors.push(`${label}: ファイルを確認中です。`);
    if (prepared?.error) errors.push(`${label}: ${prepared.error}`);
  }
  return {ok: errors.length === 0, errors};
}

export function batchAudioDurationError(
  totalMs: number,
  limits: {maxAudioMs: number} = BATCH_LIMITS,
): string {
  if (!Number.isFinite(totalMs) || totalMs <= limits.maxAudioMs) return '';
  return `選択した音声の合計が${Math.round(limits.maxAudioMs / 60000)}分を超えます。分けて差し替えてください。`;
}

export function batchSelectionError(
  entries: {size: number}[],
  limits: {maxFiles: number; maxFileBytes: number; maxTotalBytes: number} = BATCH_LIMITS,
): string {
  if (!entries.length) return '差し替えるファイルを選択してください。';
  if (entries.length > limits.maxFiles) return `一度に差し替えできるのは${limits.maxFiles}件までです。`;
  if (entries.some(e => !e.size)) return '空のファイルは差し替えできません。';
  if (entries.some(e => e.size > limits.maxFileBytes)) {
    return `1ファイルは${Math.round(limits.maxFileBytes / 1024 / 1024)}MB以内で選択してください。`;
  }
  const total = entries.reduce((n, e) => n + e.size, 0);
  if (total > limits.maxTotalBytes) {
    return `選択したファイルの合計が${Math.round(limits.maxTotalBytes / 1024 / 1024)}MBを超えます。分けて実行してください。`;
  }
  return '';
}
