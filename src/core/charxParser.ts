import {validSounds} from './sound';
import {uuid} from './stable';
import { unzip } from 'fflate';
import { db } from '../db/database';
import type { CharxCardJson } from '../types/charx';
import type { AssetRecord } from '../types/storage';
import { namesInUse, packedPath, usesName } from './assetAliases.ts';
import type { ByobuScenesManifest } from '../types/scenes';
import {parseScenesManifest} from './sceneManifestParser';
import {AUDIO_EXT_MIMES, audioMimeFromBytes, videoContainerFromBytes} from './audioMime.ts';
import {sceneAudioNames} from './trimExport.ts';
import {scriptEditIssue} from './scriptEdit.ts';
import {afterCastIssue} from './castCue.ts';
import {parseStCard, listStIntroductions, resolveStIntroductionIndex, buildStNativeScript, type StCardImportOptions, type StCardImportPreview} from './stCards.ts';

export const CHARX_LIMITS = {
  fileBytes: 512 * 1024 * 1024,
  expandedBytes: 1024 * 1024 * 1024,
  entries: 5000,
  assets: 3000,
  singleEntryBytes: 128 * 1024 * 1024,
  cardBytes: 10 * 1024 * 1024,
} as const;

const MIME_MAP: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  avif: 'image/avif',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  ...AUDIO_EXT_MIMES,
};

function guessExt(path: string, fallback = 'png'): string {
  const m = /\.([a-zA-Z0-9]+)$/.exec(path);
  return m ? m[1].toLowerCase() : fallback.toLowerCase();
}

export async function parseAndStoreStCard(
  file: File,
  options?: StCardImportOptions,
): Promise<{ id: string; warning?: string }> {
  const parsed = await parseStCard(file, options);
  const card = parsed.card as unknown as CharxCardJson;
  const cartridgeId = uuid();
  const assetRecords: AssetRecord[] = parsed.assets.map((asset) => ({
    cartridgeId,
    name: asset.name,
    mime: asset.mime,
    blob: asset.blob,
  }));
  const name = card.data.name.trim() || file.name.replace(/\.(?:json|png)$/i, '');
  await db.transaction('rw', db.cartridges, db.assets, async () => {
    await db.cartridges.put({
      id: cartridgeId,
      name,
      fileName: file.name,
      importedAt: Date.now(),
      card,
      assetCount: assetRecords.length,
    });
    for (let i = 0; i < assetRecords.length; i += 100) {
      await db.assets.bulkPut(assetRecords.slice(i, i + 100));
    }
  });
  const warnings = [...parsed.warnings];
  return {
    id: cartridgeId,
    warning: warnings.length ? warnings.join(' ') : undefined,
  };
}

async function readCharxFiles(buf: Uint8Array): Promise<Record<string, Uint8Array>> {
  let entryCount = 0;
  let expandedBytes = 0;
  return new Promise<Record<string, Uint8Array>>((resolve, reject) => {
    unzip(
      buf,
      {
        filter: (entry) => {
          entryCount += 1;
          expandedBytes += entry.originalSize;
          if (entryCount > CHARX_LIMITS.entries) {
            reject(new Error(`.charx 内のファイル数が多すぎます（上限${CHARX_LIMITS.entries}件）。`));
            return false;
          }
          if (entry.originalSize > CHARX_LIMITS.singleEntryBytes) {
            reject(new Error(`.charx 内の「${entry.name}」が大きすぎます（上限128MB）。`));
            return false;
          }
          if (expandedBytes > CHARX_LIMITS.expandedBytes) {
            reject(new Error('.charx の展開後容量が大きすぎます（上限1GB）。'));
            return false;
          }
          return true;
        },
      },
      (err, data) => (err ? reject(err) : resolve(data)),
    );
  }).catch((e) => {
    if (e instanceof Error) throw e;
    throw new Error('.charx を展開できませんでした。ZIP形式か確認してください。');
  });
}

const isProjectFileName = (name: string) => /\.byobu(?:\s*\(\d+\))?(?:\.zip)?$/i.test(name);
const isStCardFileName = (name: string) => /\.(?:json|png)(?:\s*\(\d+\))?$/i.test(name);

/**
 * Ensure a charx card with ST greeting metadata but no authored Byobu script
 * gets a native script built from the selected introduction. Authored scripts
 * are never overwritten and the input object is not mutated.
 */
export function prepareCharxCard(
  cardJson: CharxCardJson,
  options?: StCardImportOptions,
  warnings: string[] = [],
): CharxCardJson {
  if (!cardJson || typeof cardJson !== 'object' || !cardJson.data || typeof cardJson.data !== 'object') {
    throw new Error('card.json の data フィールドが不正です。');
  }
  const data = cardJson.data;
  const existingExtensions = data.extensions && typeof data.extensions === 'object'
    ? data.extensions
    : undefined;
  if (existingExtensions && existingExtensions.byobu !== undefined) return cardJson;
  if (!listStIntroductions(data as any).length) return cardJson;
  const byobu = buildStNativeScript(data as any, options, undefined, warnings);
  return {
    ...cardJson,
    data: {
      ...data,
      extensions: {
        ...(existingExtensions ?? {}),
        byobu: byobu as any,
      },
    },
  };
}

function isStCardFile(
  file: File,
  fileName = typeof file.name === 'string' ? file.name : '',
): boolean {
  return isStCardFileName(fileName) || file.type === 'image/png' || file.type === 'application/json';
}

/**
 * Inspect a file before storing anything so the shelf can offer a greeting
 * chooser. Returns null for `.byobu` project files.
 */
export async function previewCardImport(
  file: File,
  options?: StCardImportOptions,
): Promise<StCardImportPreview | null> {
  if (!file || typeof file.arrayBuffer !== 'function') {
    throw new Error('カードファイルを読み取れませんでした。');
  }
  const fileName = typeof file.name === 'string' && file.name ? file.name : 'card';
  if (isProjectFileName(fileName)) return null;
  if (isStCardFile(file, fileName)) {
    const parsed = await parseStCard(file, options);
    return {
      kind: 'st-card',
      fileName: parsed.fileName,
      cardName: parsed.card.data.name,
      source: parsed.source,
      version: parsed.version,
      introductions: parsed.introductions,
      selectedIntroduction: parsed.selectedIntroduction,
      canChooseIntroduction: parsed.introductions.length > 1,
      warnings: parsed.warnings,
    };
  }
  if (typeof file.size === 'number' && file.size > CHARX_LIMITS.fileBytes) {
    throw new Error(`.charx が大きすぎます（${Math.ceil(file.size / 1024 / 1024)}MB / 上限512MB）。`);
  }
  const buf = new Uint8Array(await file.arrayBuffer());
  const files = await readCharxFiles(buf);
  const cardBytes = files['card.json'];
  if (!cardBytes) {
    throw new Error('card.json が見つかりません。有効な .charx ファイルか確認してください。');
  }
  if (cardBytes.byteLength > CHARX_LIMITS.cardBytes) {
    throw new Error('card.json が大きすぎます（上限10MB）。');
  }
  let cardJson: CharxCardJson;
  try {
    cardJson = JSON.parse(new TextDecoder('utf-8').decode(cardBytes)) as CharxCardJson;
  } catch {
    throw new Error('card.json をJSONとして読み取れませんでした。');
  }
  const data = cardJson?.data;
  if (!data) {
    throw new Error('card.json の data フィールドが不正です。');
  }
  const hasNativeScript = Boolean(data.extensions && (data.extensions as any).byobu !== undefined);
  const introductions = listStIntroductions(data as any);
  const selectedIntroduction = resolveStIntroductionIndex(data as any, options);
  const specVersion = typeof cardJson.spec_version === 'string' ? cardJson.spec_version : '';
  const version = cardJson.spec === 'chara_card_v3' || /^3(?:\.|$)/.test(specVersion)
    ? 3
    : cardJson.spec === 'chara_card_v2' || /^2(?:\.|$)/.test(specVersion)
      ? 2
      : cardJson.spec === 'chara_card_v1'
        ? 1
        : undefined;
  return {
    kind: 'charx',
    fileName,
    cardName: typeof data.name === 'string' && data.name.trim()
      ? data.name
      : fileName.replace(/\.(?:charx|zip)$/i, ''),
    source: 'charx',
    ...(version ? { version } : {}),
    introductions,
    selectedIntroduction,
    canChooseIntroduction: !hasNativeScript && introductions.length > 1,
    hasNativeScript,
    warnings: [],
  };
}

export async function parseAndStoreCharx(
  file: File,
  options?: StCardImportOptions,
): Promise<{ id: string; warning?: string }> {
  if (isStCardFile(file)) {
    return parseAndStoreStCard(file, options);
  }
  if (file.size > CHARX_LIMITS.fileBytes) {
    throw new Error(`.charx が大きすぎます（${Math.ceil(file.size / 1024 / 1024)}MB / 上限512MB）。`);
  }
  const buf = new Uint8Array(await file.arrayBuffer());
  const files = await readCharxFiles(buf);

  const cardBytes = files['card.json'];
  if (cardBytes && cardBytes.byteLength > CHARX_LIMITS.cardBytes) {
    throw new Error('card.json が大きすぎます（上限10MB）。');
  }
  if (!cardBytes) {
    throw new Error('card.json が見つかりません。有効な .charx ファイルか確認してください。');
  }

  const rawCardJson = JSON.parse(new TextDecoder('utf-8').decode(cardBytes)) as CharxCardJson;
  if (!rawCardJson.data) {
    throw new Error('card.json の data フィールドが不正です。');
  }
  const warnings: string[] = [];
  const cardJson = prepareCharxCard(rawCardJson, options, warnings);
  const data = cardJson.data;

  const cartridgeId = uuid();
  const assetEntries: Array<{ name: string; path: string; ext: string }> = [];

  if (Array.isArray(data.assets)) {
    for (const a of data.assets) {
      if (a.name && a.uri) {
        assetEntries.push({
          name: a.name,
          path: packedPath(a.uri),
          ext: a.ext || guessExt(a.uri),
        });
      }
    }
  }

  const risuAdd = data.extensions?.risuai?.additionalAssets;
  if (Array.isArray(risuAdd)) {
    for (const [name, path, ext] of risuAdd) {
      if (name && path) {
        assetEntries.push({
          name,
          path: packedPath(path),
          ext: ext || guessExt(path),
        });
      }
    }
  }

  if (assetEntries.length > CHARX_LIMITS.assets) {
    throw new Error(`アセット定義が多すぎます（${assetEntries.length}件 / 上限${CHARX_LIMITS.assets}件）。`);
  }
  const assetRecords: AssetRecord[] = [];
  const listed=new Set<Uint8Array>();
  const seenMimes = new Map<string, string>();
  const { byobu: usedByScript, byobuWorld: usedByWorld, byobuEngine: usedByEngine, byobuEpisodes: usedByEpisodes } = (data.extensions ?? {}) as Record<string, unknown>;
  const scenesText = files['byobu/scenes.json'] ? new TextDecoder().decode(files['byobu/scenes.json']) : '';
  let usedByScenes: unknown;
  // Reported further below if it cannot be read.
  try { usedByScenes = scenesText ? JSON.parse(scenesText) : undefined; } catch { usedByScenes = undefined; }
  const used = namesInUse(usedByScript, usedByWorld, usedByEngine, usedByEpisodes, usedByScenes);

  for (const entry of assetEntries) {
    const path = [entry.path, `assets/${entry.path}`, entry.path.replace(/^assets\//, '')].find((p) => Object.hasOwn(files, p));
    const rawBytes = path === undefined ? undefined : files[path];

    if (!rawBytes) continue;
    // A second name of a file is worth a material only if the work uses it.
    if (listed.has(rawBytes) && (seenMimes.has(entry.name) || !usesName(used, entry.name))) continue;
    if (seenMimes.has(entry.name)) {
      warnings.push(`同名の素材「${entry.name}」が複数の形式で含まれているため、後続の素材を除外しました。`);
      listed.add(rawBytes);
      continue;
    }
    listed.add(rawBytes);

    let mime = MIME_MAP[entry.ext.toLowerCase()] ?? 'application/octet-stream';
    const head = rawBytes.subarray(0, Math.min(rawBytes.length, 512));
    if (mime.startsWith('audio/') && videoContainerFromBytes(head)) {
      throw Error(`音声素材「${entry.name}」に動画ファイルが含まれています。`);
    }
    if (mime.startsWith('audio/') || mime === 'application/octet-stream') {
      const magic = audioMimeFromBytes(head);
      if (magic) mime = magic;
    }
    seenMimes.set(entry.name, mime);
    const copy = new Uint8Array(rawBytes.byteLength);
    copy.set(rawBytes);

    assetRecords.push({
      cartridgeId,
      name: entry.name,
      mime,
      blob: new Blob([copy.buffer], { type: mime }),
    });
  }

  // Formal Byobu cartridge form: ordinary files under assets/ are usable
  // even when card.json does not enumerate every one. The basename without
  // extension becomes the asset name.
  for (const [path, rawBytes] of Object.entries(files)) {
    if (listed.has(rawBytes)) continue;
    if (!path.startsWith('assets/') || path.endsWith('/')) continue;
    const base = path.split('/').pop() ?? '';
    const dot = base.lastIndexOf('.');
    if (dot <= 0) continue;
    const name = base.slice(0, dot);
    const ext = base.slice(dot + 1).toLowerCase();
    if (!(ext in MIME_MAP)) continue;
    const declaredMime = MIME_MAP[ext];
    const head = rawBytes.subarray(0, Math.min(rawBytes.length, 512));
    if (declaredMime.startsWith('audio/') && videoContainerFromBytes(head)) {
      warnings.push(`動画ファイル「${base}」は音声素材として読み込めません。`);
      listed.add(rawBytes);
      continue;
    }
    let mime = declaredMime;
    if (declaredMime.startsWith('audio/')) {
      const magic = audioMimeFromBytes(head);
      if (magic) mime = magic;
    }
    if (seenMimes.has(name)) {
      warnings.push(`同名の素材「${name}」が複数の形式で含まれているため、「${base}」を除外しました。`);
      listed.add(rawBytes);
      continue;
    }
    if (assetRecords.length >= CHARX_LIMITS.assets) {
      throw new Error(`アセット数が多すぎます（上限${CHARX_LIMITS.assets}件）。`);
    }
    listed.add(rawBytes);
    seenMimes.set(name, mime);
    const copy = new Uint8Array(rawBytes.byteLength);
    copy.set(rawBytes);
    assetRecords.push({ cartridgeId, name, mime, blob: new Blob([copy.buffer], { type: mime }) });
  }

  let sceneManifest: ByobuScenesManifest | undefined;
  const manifestBytes = files['byobu/scenes.json'];
  if (manifestBytes) {
    try {
      sceneManifest = parseScenesManifest(manifestBytes);
    } catch (e) {
      throw new Error(e instanceof Error ? e.message : 'byobu/scenes.json を読み取れませんでした。');
    }
  }

  const audioNames = new Set(assetRecords.filter(a => a.mime.startsWith('audio/')).map(a => a.name));
  if (sceneManifest) {
    for (const name of sceneAudioNames(sceneManifest)) {
      if (!assetRecords.some(a => a.name === name)) throw Error('場面音声の素材が不足しています。');
      if (!audioNames.has(name)) throw Error('場面音声の素材が音声ではありません。');
    }
  }
  const script = data.extensions?.byobu;
  const editIssue = scriptEditIssue(script);
  if (editIssue) throw Error(editIssue);
  if (Array.isArray(script?.lines)) {
    for (const [i, line] of script.lines.entries()) {
      if (line?.afterCast !== undefined) {
        const afterIssue = afterCastIssue(script.cast, line.afterCast, `${i + 1}行目の`);
        if (afterIssue) throw Error(afterIssue);
      }
    }
    for (const line of script.lines) {
      if (line?.detachedAudioParts === undefined) continue;
      if (!Array.isArray(line.detachedAudioParts) || line.detachedAudioParts.some((name: any) => !audioNames.has(name))) {
        throw Error('切り離し音声の素材が不足しているか、音声ではありません。');
      }
    }
  }
  if (script?.sounds !== undefined) {
    if (!Array.isArray(script.lines) || !validSounds(script.sounds, script.lines.length) || script.sounds.some(t => !audioNames.has(t.asset))) {
      throw Error('音響の指定または音声素材が不正です。');
    }
  }
  await db.transaction('rw' , db.cartridges, db.assets, async () => {
    await db.cartridges.put({
      id: cartridgeId,
      name: data.name || file.name.replace(/\.charx$/i, ''),
      fileName: file.name,
      importedAt: Date.now(),
      card: cardJson,
      assetCount: assetRecords.length,
      sceneManifest,
    });
    for (let i = 0; i < assetRecords.length; i += 100) {
      await db.assets.bulkPut(assetRecords.slice(i, i + 100));
    }
  });

  const hasModule = Boolean(files['module.risum']);
  if (hasModule && assetRecords.length <= 2) {
    warnings.unshift('module.risum を検出しました。現在は通常assets形式が正式カートリッジで、module.risum内の素材はまだ展開できません。');
  }
  return {
    id: cartridgeId,
    warning: warnings.length ? warnings.join(' ') : undefined,
  };
}