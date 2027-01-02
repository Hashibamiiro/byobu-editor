// Pure rules for asset replacement, trash safety and validation.
// No browser-only or Dexie imports so node tests can exercise these directly.
import { lineBackdropAssets } from './backdrop.ts';
import { nativeVars } from './native.ts';
import { collectEngineAssetRefs, collectWorldAudioRefs, collectWorldImageRefs } from './interactiveBoard.ts';
import { WARDROBE_KEYS } from './appearance.ts';
import { declaredAssets, missingAliases } from './assetAliases.ts';
import { episodeAssets, readEpisode, workEpisodes, type Episode } from './episodes.ts';
import { AUDIO_EXT_MIMES, audioMimeForExt, audioMimeForFile } from './audioMime.ts';
export { AUDIO_EXT_MIMES };

// Kept local so the pure model stays runnable in Node without the adapter's
// re-export graph (catalog.ts). Mirrors parseDefaultVars in adapters/fuf.
function parseDefaultVars(raw?: string): Record<string, string> {
  const map: Record<string, string> = {};
  if (!raw) return map;
  const text = String(raw).trim();
  const entries = text.includes('\n')
    ? text.split(/\r?\n/)
    : text.split(/\s+(?=[A-Za-z0-9_.-]+=)/);
  for (const entry of entries) {
    const eq = entry.indexOf('=');
    if (eq > 0) map[entry.slice(0, eq).trim()] = entry.slice(eq + 1).trim();
  }
  return map;
}

export const ASSET_LIMITS = {
  singleBytes: 128 * 1024 * 1024,
  imagePixels: 48_000_000,
  workBytes: 512 * 1024 * 1024,
} as const;

const IMAGE_MIMES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  avif: 'image/avif',
};

export type SoundTrackLike = {
  id?: string;
  kind?: string;
  asset?: string;
  start?: number;
  end?: number;
  volume?: number;
  enabled?: boolean;
  trimStartMs?: number;
  trimEndMs?: number;
};

export type SessionLike = {
  messages?: Array<{ data?: unknown; role?: unknown; time?: unknown }>;
  scriptstate?: Record<string, unknown>;
  episode?: unknown;
};

export type DeleteCheck = { ok: boolean; usages: string[]; reason?: string };

/** Metadata-only shape of a deleted-line archive row (never reads audio bytes). */
export type ArchivedLineLike = {
  id?: unknown;
  index?: unknown;
  line?: unknown;
} | null | undefined;

export type ArchivedAssetRef = {
  trashId: string;
  index?: number;
  kinds: string[];
};

export type AssetReferenceSummary = {
  live: string[];
  liveCount: number;
  liveLineCount: number;
  deleted: ArchivedAssetRef[];
  deletedCount: number;
  deletedKinds: string[];
  shared: boolean;
  totalCount: number;
};

const SOUND_LABELS: Record<string, string> = { bgm: 'BGM', ambient: '環境音', se: '効果音' };

const LINE_REF_KINDS = [
  ['audioParts', '台詞音声'],
  ['detachedAudioParts', '保留音声'],
] as const;

/** Asset names referenced by one script line, with a metadata label per reference kind. */
export function lineAssetRefs(line: unknown): Array<{ name: string; kind: string }> {
  const out: Array<{ name: string; kind: string }> = [];
  if (!line || typeof line !== 'object') return out;
  const source = line as Record<string, unknown>;
  for (const [field, kind] of LINE_REF_KINDS) {
    const list = source[field];
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (typeof item === 'string' && item.trim()) out.push({ name: item, kind });
    }
  }
  if (typeof source.image === 'string' && source.image.trim()) {
    out.push({ name: source.image, kind: '画像' });
  }
  const art = source.art;
  if (art && typeof art === 'object') {
    const asset = (art as Record<string, unknown>).asset;
    if (typeof asset === 'string' && asset.trim()) out.push({ name: asset, kind: '一枚絵' });
  }
  for (const name of lineBackdropAssets(source)) out.push({ name, kind: '背景' });
  return out;
}

/**
 * Deleted-line references for one asset. Only line metadata is inspected
 * (audioParts / detachedAudioParts / image / art.asset); archived audio bytes
 * and deleted line text never take part.
 */
export function archivedAssetRefs(
  archivedLines: readonly ArchivedLineLike[] | null | undefined,
  name: string,
  /** With these, a line that uses another name of the same file counts, too. */
  files?: { card: any; available?: ReadonlySet<string> },
): ArchivedAssetRef[] {
  if (!name || !Array.isArray(archivedLines)) return [];
  const names = [name];
  if (files?.available) {
    const used = new Set(archivedLines.flatMap((row) => lineAssetRefs(row?.line).map((ref) => ref.name)));
    names.push(...missingAliases(declaredAssets(files.card), files.available, used).get(name) ?? []);
  }
  const refs: ArchivedAssetRef[] = [];
  for (const row of archivedLines) {
    if (!row || typeof row !== 'object') continue;
    const kinds: string[] = [];
    for (const ref of lineAssetRefs(row.line)) {
      if (!names.some((n) => relatedAssetName(ref.name, n))) continue;
      if (!kinds.includes(ref.kind)) kinds.push(ref.kind);
    }
    if (!kinds.length) continue;
    const entry: ArchivedAssetRef = {
      trashId: typeof row.id === 'string' ? row.id : '',
      kinds,
    };
    if (Number.isInteger(row.index)) entry.index = row.index as number;
    refs.push(entry);
  }
  return refs;
}

/** Combine live references with deleted-line metadata references into one summary. */
export function assetReferenceSummary(
  card: any,
  name: string,
  opts: { scenes?: unknown; rows?: SoundTrackLike[]; sessions?: SessionLike[]; archivedLines?: readonly ArchivedLineLike[] | null; available?: ReadonlySet<string> } = {},
): AssetReferenceSummary {
  const live = usagesForAsset(card, name, opts);
  const deleted = archivedAssetRefs(opts.archivedLines, name, { card, available: opts.available });
  const deletedKinds: string[] = [];
  for (const ref of deleted) {
    for (const kind of ref.kinds) if (!deletedKinds.includes(kind)) deletedKinds.push(kind);
  }
  const script = card?.data?.extensions?.byobu;
  let liveLineCount = 0;
  if (script && Array.isArray(script.lines)) {
    for (const line of script.lines) {
      if (lineAssetRefs(line).some(ref => relatedAssetName(ref.name, name))) liveLineCount += 1;
    }
  }
  return {
    live,
    liveCount: live.length,
    liveLineCount,
    deleted,
    deletedCount: deleted.length,
    deletedKinds,
    shared: live.length > 0 && deleted.length > 0,
    totalCount: live.length + deleted.length,
  };
}

/** Explicit warning lines shown before replacing a deleted-line-referenced asset. */
export function assetReferenceWarningLines(
  summary: Pick<AssetReferenceSummary, 'liveCount' | 'deletedCount' | 'deletedKinds' | 'shared'>,
): string[] {
  if (!summary.deletedCount) return [];
  const kinds = summary.deletedKinds.length ? `（${summary.deletedKinds.join('・')}）` : '';
  const shared = summary.shared ? `（使用中の参照 ${summary.liveCount}件と共有）` : '';
  return [
    `この素材は削除した行 ${summary.deletedCount}件${kinds}から参照されています${shared}。`,
    '置き換えても素材名は変わらないため、削除した行を復元した場合も新しい素材が使われます。',
    '元の素材はごみ箱に保存されます。ごみ箱から元に戻すと、現在の素材と入れ替わって元の素材が復元されます。',
  ];
}

export function imageMimeFromBytes(bytes: Uint8Array | ArrayLike<number>): string {
  const b = bytes;
  if (!b || b.length < 4) return '';
  if (
    b.length >= 8 &&
    b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 &&
    b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a
  ) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (
    b.length >= 12 &&
    b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
    b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50
  ) return 'image/webp';
  // ISO BMFF ftyp box: check major brand or compatible brands for 'avif' / 'avis'
  if (
    b.length >= 12 &&
    b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70
  ) {
    const boxSize = ((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) >>> 0;
    const limit = boxSize >= 12 ? Math.min(b.length, boxSize) : b.length;
    const isAvifBrand = (off: number) =>
      off + 4 <= limit &&
      b[off] === 0x61 && b[off + 1] === 0x76 && b[off + 2] === 0x69 &&
      (b[off + 3] === 0x66 || b[off + 3] === 0x73);
    if (isAvifBrand(8)) return 'image/avif';
    for (let off = 16; off + 4 <= limit; off += 4) {
      if (isAvifBrand(off)) return 'image/avif';
    }
  }
  return '';
}

export function audioMimeFromFile(name: string, type?: string): { ext: string; mime: string } | null {
  return audioMimeForFile(name, type);
}

export function guessMimeForName(name: string): string {
  const m = /\.([a-z0-9]+)$/i.exec(String(name || ''));
  const ext = m ? m[1].toLowerCase() : '';
  return IMAGE_MIMES[ext] || audioMimeForExt(ext);
}

export function imageError(meta: { size: number; width: number; height: number }): string {
  if (!meta.size) return '空のファイルは置き換えできません。';
  if (meta.size > ASSET_LIMITS.singleBytes) return '画像は128MB以内で選択してください。';
  if (!(meta.width > 0) || !(meta.height > 0)) return '画像を読み取れません。';
  if (meta.width * meta.height > ASSET_LIMITS.imagePixels) return '画像を4800万画素以下に縮小してください。';
  return '';
}

export function formatDurationMs(ms: number): string {
  return `${(ms / 1000).toFixed(2)}秒（${ms}ms）`;
}

export function workSizeError(totalBytes: number, oldSize: number, newSize: number): string {
  if (![totalBytes, oldSize, newSize].every(v => Number.isFinite(v) && v >= 0)) return '';
  if (totalBytes - oldSize + newSize > ASSET_LIMITS.workBytes) {
    return '作品の素材の合計容量が上限（512MB）を超えます。';
  }
  return '';
}

/** Resolver variants base_01..base_06 and plain base can stand in for one another. */
export function relatedAssetName(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const base = (s: string) => s.replace(/_0[1-6]$/, '');
  return base(a) === base(b);
}

function pushUsage(map: Map<string, string[]>, name: unknown, label: string) {
  if (typeof name !== 'string' || !name.trim()) return;
  const list = map.get(name) ?? [];
  if (!list.includes(label)) list.push(label);
  map.set(name, list);
}

function walkStrings(value: unknown, visit: (s: string) => void, depth = 0) {
  if (depth > 12) return;
  if (typeof value === 'string') { visit(value); return; }
  if (Array.isArray(value)) { for (const v of value) walkStrings(v, visit, depth + 1); return; }
  if (value && typeof value === 'object') {
    for (const v of Object.values(value as Record<string, unknown>)) walkStrings(v, visit, depth + 1);
  }
}

function soundLabel(t: SoundTrackLike): string {
  const kind = SOUND_LABELS[String(t.kind)] ?? '音響';
  const start = t.start ?? 0, end = t.end ?? start;
  const range = start === end ? `${start}` : `${start}〜${end}`;
  return `${kind} ${range}行・音量 ${t.volume ?? 0}%${t.enabled === false ? '（無効）' : ''}`;
}

function addSoundTracks(map: Map<string, string[]>, tracks: SoundTrackLike[] | undefined) {
  for (const t of tracks ?? []) {
    if (!t || typeof t.asset !== 'string' || !t.asset.trim()) continue;
    pushUsage(map, t.asset, soundLabel(t));
  }
}

function addVariableTokens(map: Map<string, string[]>, raw: string | undefined, label: string) {
  if (typeof raw !== 'string' || !raw.trim()) return;
  const vars = parseDefaultVars(raw);
  for (const value of Object.values(vars)) {
    if (typeof value !== 'string' || !value) continue;
    pushUsage(map, value, label);
    for (const token of value.split(/\s*[=|\n\r]+\s*|\s*::\s*/)) {
      const part = token.trim();
      if (part) pushUsage(map, part, label);
    }
  }
}

function addEpisode(map: Map<string, string[]>, episode: Episode, what: string) {
  for (const name of episodeAssets(episode)) pushUsage(map, name, `${what}「${episode.title}」`);
}

function addSessionTokens(map: Map<string, string[]>, sessions: SessionLike[] | undefined, label: string) {
  for (const session of sessions ?? []) {
    if (!session) continue;
    const kept = session.episode ? readEpisode(session.episode) : null;
    if (kept) addEpisode(map, kept, '思い出');
    if (session.scriptstate && typeof session.scriptstate === 'object') {
      for (const value of Object.values(session.scriptstate)) {
        if (typeof value === 'string' && value.trim()) {
          pushUsage(map, value, label);
          for (const token of value.split(/\s*[=|\n\r]+\s*|\s*::\s*/)) {
            const part = token.trim();
            if (part) pushUsage(map, part, label);
          }
        }
      }
    }
    for (const message of session.messages ?? []) {
      if (!message || typeof message !== 'object') continue;
      walkStrings(message, value => {
        if (!value.trim()) return;
        pushUsage(map, value, label);
        for (const match of value.matchAll(/\[\[([^\]]+)\]\]/g)) {
          for (const token of match[1].split(/[=:,\s|]+/)) {
            if (token.trim()) pushUsage(map, token.trim(), label);
          }
        }
      });
    }
  }
}

function addScenes(map: Map<string, string[]>, scenes: unknown) {
  const list = (scenes as { scenes?: unknown } | null | undefined)?.scenes;
  if (!Array.isArray(list)) return;
  for (const scene of list) {
    if (!scene || typeof scene !== 'object') continue;
    const s = scene as { label?: unknown; stages?: unknown };
    const title = typeof s.label === 'string' && s.label ? s.label : '場面';
    const label = `場面「${title}」`;
    const stages = Array.isArray(s.stages) ? s.stages : [];
    for (const stage of stages) {
      if (!stage || typeof stage !== 'object') continue;
      const st = stage as Record<string, unknown>;
      for (const field of ['image', 'audio', 'outfit']) {
        const val = st[field];
        if (typeof val === 'string') pushUsage(map, val, label);
        else if (val && typeof val === 'object') walkStrings(val, v => pushUsage(map, v, label));
      }
    }
  }
}

function addCast(map: Map<string, string[]>, cast: unknown) {
  if (!cast || typeof cast !== 'object') return;
  for (const [id, raw] of Object.entries(cast as Record<string, unknown>)) {
    if (!raw || typeof raw !== 'object') continue;
    const actor = raw as Record<string, unknown>;
    const spriteLabel = `立ち絵・表情（${id}）`;
    for (const field of ['sprites', 'expressions', 'image']) {
      walkStrings(actor[field], v => pushUsage(map, v, spriteLabel));
    }
    for (const field of WARDROBE_KEYS) {
      walkStrings(actor[field], v => pushUsage(map, v, `衣装（${id}）`));
    }
  }
}

/**
 * Enumerate references to assets that can be proven from the saved work.
 * Sound rows passed in (for example from an editor draft) are merged with saved sounds.
 */
export function assetUsages(
  card: any,
  scenes?: unknown,
  rows?: SoundTrackLike[],
  sessions?: SessionLike[],
): Map<string, string[]> {
  const map = new Map<string, string[]>();
  const data = card?.data;
  const script = data?.extensions?.byobu;
  if (script && typeof script === 'object') {
    if (typeof script.background === 'string') pushUsage(map, script.background, '背景');
    addCast(map, script.cast);
    if (Array.isArray(script.lines)) {
      script.lines.forEach((line: any, i: number) => {
        if (!line || typeof line !== 'object') return;
        const speaker = typeof line.speaker === 'string' && line.speaker ? line.speaker : '地の文';
        if (Array.isArray(line.detachedAudioParts)) {
          for (const part of line.detachedAudioParts) pushUsage(map, part, `保留中の台詞音声 ${i + 1}行`);
        }
        if (Array.isArray(line.audioParts)) {
          for (const part of line.audioParts) pushUsage(map, part, `台詞 ${i + 1}行（${speaker}）`);
        }
        if (typeof line.image === 'string') pushUsage(map, line.image, `画像 ${i + 1}行`);
        if (typeof line.art?.asset === 'string') pushUsage(map, line.art.asset, `一枚絵 ${i + 1}行`);
        for (const name of lineBackdropAssets(line)) pushUsage(map, name, `背景 ${i + 1}行`);
      });
    }
    addSoundTracks(map, Array.isArray(script.sounds) ? script.sounds : undefined);
    addSoundTracks(map, rows);
  }
  for (const episode of workEpisodes(card)) addEpisode(map, episode, '作品の思い出');
  if (data?.extensions?.byobuWorld) {
    for (const ref of [...collectWorldImageRefs(data.extensions.byobuWorld), ...collectWorldAudioRefs(data.extensions.byobuWorld)]) {
      pushUsage(map, ref.asset, ref.label);
    }
  }
  if (data?.extensions?.byobuEngine) {
    for (const ref of collectEngineAssetRefs(data.extensions.byobuEngine)) {
      pushUsage(map, ref.asset, ref.label);
    }
  }
  addScenes(map, scenes);
  addVariableTokens(map, data?.extensions?.risuai?.defaultVariables, '初期変数');
  addSessionTokens(map, sessions, '保存ログ');
  return map;
}

function containsRelated(text: string, name: string): boolean {
  if (!text || !name) return false;
  if (text.includes(name)) return true;
  const base = name.replace(/_0[1-6]$/, '');
  return base !== name && base.length >= 4 && text.includes(base);
}

/**
 * References to one asset, including resolver variants and free-text log/variable mentions.
 * `available`: names of the materials there are. Another name of the same file that has none of
 * its own stands for this one, and is written into the export from it.
 */
export function usagesForAsset(
  card: any,
  name: string,
  opts: { scenes?: unknown; rows?: SoundTrackLike[]; sessions?: SessionLike[]; available?: ReadonlySet<string> } = {},
): string[] {
  const usages: string[] = [];
  const push = (label: string) => { if (!usages.includes(label)) usages.push(label); };
  const map = assetUsages(card, opts.scenes, opts.rows, opts.sessions);
  for (const [key, labels] of map) {
    if (relatedAssetName(key, name)) for (const label of labels) push(label);
  }
  if (opts.available) {
    const second = missingAliases(declaredAssets(card), opts.available, new Set(map.keys())).get(name) ?? [];
    for (const [key, labels] of map) if (second.some((n) => relatedAssetName(key, n))) for (const label of labels) push(label);
  }
  const rawVars = card?.data?.extensions?.risuai?.defaultVariables;
  if (typeof rawVars === 'string' && containsRelated(rawVars, name)) push('初期変数');
  for (const session of opts.sessions ?? []) {
    if (!session) continue;
    let hit = false;
    walkStrings(session, value => {
      if (!hit && containsRelated(value, name)) hit = true;
    });
    if (hit) push('保存ログ');
  }
  return usages;
}

export function canDeleteAsset(
  card: any,
  name: string,
  opts: { scenes?: unknown; rows?: SoundTrackLike[]; sessions?: SessionLike[]; archivedLines?: readonly ArchivedLineLike[] | null; available?: ReadonlySet<string> } = {},
): DeleteCheck {
  const script = card?.data?.extensions?.byobu;
  const native = !!nativeVars(script);
  const usages = usagesForAsset(card, name, opts);
  if (!native) {
    return {
      ok: false,
      usages,
      reason: '従来形式の作品では参照を完全に確認できないため削除できません。',
    };
  }
  const deleted = archivedAssetRefs(opts.archivedLines, name, { card, available: opts.available });
  if (deleted.length) {
    const kinds: string[] = [];
    for (const ref of deleted) for (const kind of ref.kinds) if (!kinds.includes(kind)) kinds.push(kind);
    const deletedText = `削除した行 ${deleted.length}件${kinds.length ? `（${kinds.join('・')}）` : ''}`;
    if (usages.length) {
      return {
        ok: false,
        usages,
        reason: `使用中のため削除できません：${usages.join(' ／ ')} ／ 削除した行が参照：${deletedText}`,
      };
    }
    return {
      ok: false,
      usages: [],
      reason: `削除した行が参照しているため削除できません：${deletedText}。台本の「削除した行」を先に確認してください。`,
    };
  }
  if (usages.length) {
    return { ok: false, usages, reason: `使用中のため削除できません：${usages.join(' ／ ')}` };
  }
  return { ok: true, usages: [], reason: undefined };
}

export function tracksForAsset(card: any, rows: SoundTrackLike[] | undefined, name: string, sessions?: SessionLike[]): SoundTrackLike[] {
  const script = card?.data?.extensions?.byobu;
  const saved = Array.isArray(script?.sounds) ? script.sounds : [];
  // A scene may use part of a sound, too; a replacement has to be long enough for it.
  const voices = collectWorldAudioRefs(card?.data?.extensions?.byobuWorld)
    .map(({ asset, startMs, endMs }) => ({ asset, trimStartMs: startMs, trimEndMs: endMs }) as SoundTrackLike);
  const own = (sessions ?? []).flatMap((s) => (s?.episode ? readEpisode(s.episode) ?? [] : []));
  const remembered = [...workEpisodes(card), ...own].flatMap((e) => (e.script.sounds ?? []) as SoundTrackLike[]);
  return [...saved, ...(rows ?? []), ...remembered, ...voices].filter((t: SoundTrackLike) => t && t.asset === name);
}

export type TrimRange =
  | { ok: true; start: number; end: number; full: boolean }
  | { ok: false; start: number; end: number; full: boolean; error: string };

export function checkTrimRange(durationMs: number, start: number, end: number): TrimRange {
  const fail = (error: string): TrimRange => ({ ok: false, start: 0, end: 0, full: false, error });
  if (!Number.isFinite(durationMs) || durationMs <= 0) return fail('音声の長さを確認できません。');
  if (!Number.isInteger(start) || start < 0) return fail('使用開始は0以上の整数（ms）で指定してください。');
  if (!Number.isInteger(end) || end <= 0) return fail('使用終了は1以上の整数（ms）で指定してください。');
  if (end > durationMs) return fail(`使用終了は音声の長さ（${durationMs}ms）以内で指定してください。`);
  if (end <= start) return fail('使用終了は使用開始より後にしてください。');
  return { ok: true, start, end, full: start === 0 && end === durationMs };
}

export function checkSourceDuration(
  durationMs: number,
  tracks: SoundTrackLike[],
): { ok: true } | { ok: false; error: string } {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return { ok: false, error: '音声の長さを確認できません。' };
  let maxEnd = 0, maxStart = 0;
  let endStart: number | null = null;
  for (const t of tracks ?? []) {
    if (!t) continue;
    if (Number.isInteger(t.trimEndMs) && t.trimEndMs! > maxEnd) {
      maxEnd = t.trimEndMs!;
      endStart = Number.isInteger(t.trimStartMs) && t.trimStartMs! >= 0 ? t.trimStartMs! : null;
    }
    if (Number.isInteger(t.trimStartMs)) maxStart = Math.max(maxStart, t.trimStartMs!);
  }
  if (maxEnd > 0 && durationMs < maxEnd) {
    // Report one coherent track range; mixing maxStart/maxEnd across tracks can invert it.
    const range = endStart !== null && endStart < maxEnd ? `${endStart}〜${maxEnd}ms` : `${maxEnd}ms`;
    return {
      ok: false,
      error: `この素材を使用する音響の使用範囲（${range}）より短いため置き換えできません。`,
    };
  }
  if (maxStart > 0 && durationMs <= maxStart) {
    return {
      ok: false,
      error: `この素材を使用する音響の使用開始（${maxStart}ms）より長い音声が必要です。`,
    };
  }
  return { ok: true };
}

export function checkReplacementTrim(
  durationMs: number,
  start: number,
  end: number,
  tracks: SoundTrackLike[],
): TrimRange {
  const range = checkTrimRange(durationMs, start, end);
  if (!range.ok) return range;
  const effective = range.end - range.start;
  const duration = checkSourceDuration(effective, tracks);
  if (!duration.ok) return { ok: false, start: range.start, end: range.end, full: range.full, error: duration.error };
  return range;
}
