/**
 * SillyTavern character card import (V1/V2/V3 JSON + PNG) and JSON export.
 *
 * Design rules:
 * - Everything is parsed locally from the File bytes. No network fetch, no
 *   remote image/asset loading, and no execution of imported scripts/regexes.
 * - All original card metadata is preserved.
 * - Foreign `data.extensions` are moved into an inert snapshot
 *   (`data.extensions.stCard`) so Byobu never treats imported RisuAI/Byobu
 *   extensions as active scripts, engines, regex rules or assets.
 * - The imported card also gets a minimal native Byobu script (`first_mes`
 *   as the first line) so it is immediately editable/playable as a new work.
 */

import { generateActorId } from './castManager.ts';
import { scriptEditIssue } from './scriptEdit.ts';
import { nativeIssue } from './native.ts';
import type { CharxCardJson } from '../types/charx';

export const ST_CARD_LIMITS = {
  /** Raw file cap for PNG/JSON character cards. */
  fileBytes: 128 * 1024 * 1024,
  /** JSON card payload cap (matches the Byobu/Charx card.json limit). */
  jsonBytes: 10 * 1024 * 1024,
  /** Decoded character-card JSON cap inside PNG text chunks. */
  cardBytes: 10 * 1024 * 1024,
  /** Safety bound for scanning PNG chunks. */
  pngChunks: 20000,
} as const;

export type StCardVersion = 1 | 2 | 3;
export type StCardSource = 'json' | 'png';

/** How the imported `first_mes` is spoken in the native Byobu script. */
export type StOpeningMode = 'scenario' | 'character';
export type StOpeningSpeaker = 'narrator' | 'character';

/** One selectable opening text from `first_mes` or `alternate_greetings`. */
export type StCardIntroduction = {
  /** Stable combined index: 0 = first_mes, 1.. = alternate_greetings[0..]. */
  index: number;
  source: 'first_mes' | 'alternate_greetings';
  /** Zero-based index inside `alternate_greetings` (undefined for first_mes). */
  alternateIndex?: number;
  /** Original opening text, unmodified. */
  text: string;
};
export type StIntroduction = StCardIntroduction;

export type StCardImportOptions = {
  /** `scenario` (default) = narrator / 地の文, `character` = the card's character. */
  openingMode?: StOpeningMode;
  mode?: StOpeningMode;
  openingSpeaker?: StOpeningSpeaker | StOpeningMode;
  speaker?: StOpeningSpeaker | StOpeningMode;
  /** Combined introduction index (0 = first_mes, 1 = alternate_greetings[0], ...). */
  introductionIndex?: number;
  openingIndex?: number;
  greetingIndex?: number;
  selectedIntroduction?: number;
  /** Index inside `alternate_greetings` only (0 = first alternate). */
  alternateGreetingIndex?: number;
  alternateIndex?: number;
};

/**
 * Split a SillyTavern opening into paragraph-sized script lines.
 * Blank-line separated blocks are paragraphs; when the text only uses single
 * line breaks they are treated as paragraph breaks too. Never mutates the
 * original `first_mes` stored in the card metadata.
 */
export function splitStOpeningParagraphs(text: string): string[] {
  const normalized = String(text ?? '').replace(/\r\n?/g, '\n').trim();
  if (!normalized) return [];
  const blocks = normalized
    .split(/\n[ \t\u3000]*\n+/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (blocks.length > 1) return blocks;
  const lines = normalized
    .split('\n')
    .map((part) => part.trim())
    .filter(Boolean);
  return lines.length > 1 ? lines : blocks;
}

function resolveOpeningMode(options?: StCardImportOptions | null): StOpeningMode {
  const raw = options?.openingMode ?? options?.mode ?? options?.openingSpeaker ?? options?.speaker;
  return raw === 'character' ? 'character' : 'scenario';
}

function introductionData(input: unknown): Plain | null {
  if (!isPlain(input)) return null;
  if (isPlain(input.data)) return input.data;
  return input;
}

function introductionAt(
  data: Plain,
  index: number,
): { index: number; source: 'first_mes' | 'alternate_greetings'; alternateIndex?: number; text: string } | null {
  if (!Number.isInteger(index) || index < 0) return null;
  if (index === 0) {
    return typeof data.first_mes === 'string'
      ? { index: 0, source: 'first_mes', text: data.first_mes }
      : null;
  }
  const alts = Array.isArray(data.alternate_greetings) ? data.alternate_greetings : [];
  const alternateIndex = index - 1;
  if (alternateIndex < 0 || alternateIndex >= alts.length) return null;
  if (typeof alts[alternateIndex] !== 'string') return null;
  return {
    index,
    source: 'alternate_greetings',
    alternateIndex,
    text: alts[alternateIndex],
  };
}

/**
 * List available, non-empty introductions in display order.
 * `index` stays stable (0 = first_mes, 1.. = alternate_greetings[0..]) even
 * when some entries are blank and omitted.
 */
export function listStIntroductions(input: unknown): StCardIntroduction[] {
  const data = introductionData(input);
  if (!data) return [];
  const out: StCardIntroduction[] = [];
  if (typeof data.first_mes === 'string' && data.first_mes.trim()) {
    out.push({ index: 0, source: 'first_mes', text: data.first_mes });
  }
  const alts = Array.isArray(data.alternate_greetings) ? data.alternate_greetings : [];
  for (let i = 0; i < alts.length; i += 1) {
    const text = alts[i];
    if (typeof text !== 'string' || !text.trim()) continue;
    out.push({
      index: i + 1,
      source: 'alternate_greetings',
      alternateIndex: i,
      text,
    });
  }
  return out;
}
export const extractStIntroductions = listStIntroductions;
export const getStIntroductions = listStIntroductions;

/** Resolve an explicitly requested intro index, or null when missing/invalid/blank. */
function requestedStIntroductionIndex(data: Plain, options?: StCardImportOptions | null): number | null {
  if (!options) return null;
  const asInt = (value: unknown): number | null =>
    typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : null;
  const altRaw = asInt(options.alternateGreetingIndex ?? options.alternateIndex);
  if (altRaw !== null) {
    if (altRaw >= 0) {
      const item = introductionAt(data, altRaw + 1);
      if (item && item.text.trim()) return item.index;
    }
    return null;
  }
  const combinedRaw = asInt(
    options.introductionIndex
      ?? options.openingIndex
      ?? options.greetingIndex
      ?? options.selectedIntroduction,
  );
  if (combinedRaw === null) return null;
  if (combinedRaw < 0) return null;
  const item = introductionAt(data, combinedRaw);
  if (!item || !item.text.trim()) return null;
  return item.index;
}

/**
 * Resolve the introduction index that will be used: explicit valid selection,
 * otherwise the first available entry (first_mes first, then alternate_greetings).
 */
export function resolveStIntroductionIndex(input: unknown, options?: StCardImportOptions | null): number {
  const data = introductionData(input);
  if (!data) return 0;
  const explicit = requestedStIntroductionIndex(data, options);
  if (explicit !== null) return explicit;
  return listStIntroductions(data)[0]?.index ?? 0;
}

export type ParsedStCardAsset = {
  name: string;
  mime: string;
  blob: Blob;
};

export type StCardParseResult = {
  /** Normalized Byobu-storable card (`data.extensions.byobu` + inert stCard metadata). */
  card: { spec: string; spec_version?: string; data: any };
  version: StCardVersion;
  source: StCardSource;
  fileName: string;
  warnings: string[];
  /** Available, non-empty intros from first_mes + alternate_greetings. */
  introductions: StCardIntroduction[];
  /** Combined index of the intro used to build the native script. */
  selectedIntroduction: number;
  /** Actual assets to persist for this work (the PNG avatar for PNG cards). */
  assets: ParsedStCardAsset[];
  avatarBlob?: Blob;
  pngTextChunk?: 'chara' | 'ccv3';
};

/** Preview data shown before a new import is confirmed. */
export type StCardImportPreview = {
  kind: 'st-card' | 'charx';
  fileName: string;
  cardName: string;
  source: StCardSource | 'charx';
  version?: StCardVersion;
  introductions: StCardIntroduction[];
  selectedIntroduction: number;
  canChooseIntroduction: boolean;
  hasNativeScript?: boolean;
  warnings: string[];
};

type Plain = Record<string, any>;

const isPlain = (value: unknown): value is Plain =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/** Define an own property without invoking Object.prototype setters (e.g. __proto__). */
function putOwn(target: Plain, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

function cloneValue<T>(value: T): T {
  if (value === undefined) return value;
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(value);
    } catch {
      /* fall through */
    }
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function isPngBytes(bytes: Uint8Array): boolean {
  if (bytes.length < PNG_SIGNATURE.length) return false;
  for (let i = 0; i < PNG_SIGNATURE.length; i += 1) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return false;
  }
  return true;
}

function indexOfNull(bytes: Uint8Array, from = 0): number {
  for (let i = from; i < bytes.length; i += 1) {
    if (bytes[i] === 0) return i;
  }
  return -1;
}

async function inflateZlib(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined' || typeof Response === 'undefined') {
    throw new Error('この環境では圧縮されたPNGテキストを読み取れません。');
  }
  const stream = new Blob([data as unknown as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream('deflate'));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > ST_CARD_LIMITS.cardBytes) {
        throw new Error('PNG内のカード情報が大きすぎます（上限10MB）。');
      }
      chunks.push(value);
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      /* stream already closed */
    }
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

type PngTextCandidate = { keyword: 'chara' | 'ccv3'; text: string };

async function readPngTextChunks(bytes: Uint8Array): Promise<PngTextCandidate[]> {
  if (!isPngBytes(bytes)) throw new Error('PNGファイルではありません。');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const latin1 = new TextDecoder('latin1');
  const utf8 = new TextDecoder('utf-8');
  const found: PngTextCandidate[] = [];
  let offset = 8;
  let count = 0;
  while (offset + 8 <= bytes.length) {
    count += 1;
    if (count > ST_CARD_LIMITS.pngChunks) throw new Error('PNGのチャンク数が多すぎます。');
    const length = view.getUint32(offset, false);
    const type = String.fromCharCode(
      bytes[offset + 4],
      bytes[offset + 5],
      bytes[offset + 6],
      bytes[offset + 7],
    );
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (length > bytes.length || dataEnd + 4 > bytes.length) {
      throw new Error('PNGファイルが壊れています。');
    }
    const data = bytes.subarray(dataStart, dataEnd);

    if (type === 'tEXt') {
      const nul = indexOfNull(data);
      if (nul > 0) {
        const keyword = latin1.decode(data.subarray(0, nul));
        if (keyword === 'chara' || keyword === 'ccv3') {
          found.push({ keyword, text: latin1.decode(data.subarray(nul + 1)) });
        }
      }
    } else if (type === 'zTXt') {
      const nul = indexOfNull(data);
      if (nul > 0 && nul + 2 <= data.length) {
        const keyword = latin1.decode(data.subarray(0, nul));
        if ((keyword === 'chara' || keyword === 'ccv3') && data[nul + 1] === 0) {
          try {
            const inflated = await inflateZlib(data.subarray(nul + 2));
            found.push({ keyword, text: utf8.decode(inflated) });
          } catch {
            /* Unreadable compressed chunk: ignore; caller reports missing card. */
          }
        }
      }
    } else if (type === 'iTXt') {
      const nul = indexOfNull(data);
      if (nul > 0 && nul + 3 <= data.length) {
        const keyword = latin1.decode(data.subarray(0, nul));
        if (keyword === 'chara' || keyword === 'ccv3') {
          const compressionFlag = data[nul + 1];
          const compressionMethod = data[nul + 2];
          const langEnd = indexOfNull(data, nul + 3);
          if (langEnd >= 0) {
            const transEnd = indexOfNull(data, langEnd + 1);
            if (transEnd >= 0) {
              const rawText = data.subarray(transEnd + 1);
              try {
                if (compressionFlag === 0) {
                  if (rawText.length > ST_CARD_LIMITS.cardBytes * 2) {
                    throw new Error('PNG内のカード情報が大きすぎます（上限10MB）。');
                  }
                  found.push({ keyword, text: utf8.decode(rawText) });
                } else if (compressionFlag === 1 && compressionMethod === 0) {
                  const inflated = await inflateZlib(rawText);
                  found.push({ keyword, text: utf8.decode(inflated) });
                }
              } catch {
                /* ignore unreadable chunk */
              }
            }
          }
        }
      }
    }

    offset = dataEnd + 4;
    if (type === 'IEND') break;
  }
  return found;
}

function decodeBase64Bytes(text: string): Uint8Array {
  let compact = text.replace(/\s+/g, '');
  if (!compact) throw new Error('カード情報が空です。');
  compact = compact.replace(/-/g, '+').replace(/_/g, '/');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(compact)) {
    throw new Error('カード情報のBase64を読み取れませんでした。');
  }
  const padded = compact + '='.repeat((4 - (compact.length % 4)) % 4);
  const padding = padded.endsWith('==') ? 2 : padded.endsWith('=') ? 1 : 0;
  const expected = Math.floor((padded.length * 3) / 4) - padding;
  if (expected > ST_CARD_LIMITS.cardBytes) {
    throw new Error('カード情報が大きすぎます（上限10MB）。');
  }
  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    throw new Error('カード情報のBase64を読み取れませんでした。');
  }
  if (binary.length > ST_CARD_LIMITS.cardBytes) {
    throw new Error('カード情報が大きすぎます（上限10MB）。');
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function parseJsonText(text: string, label: string): unknown {
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  if (source.length > ST_CARD_LIMITS.cardBytes) {
    throw new Error(`${label}が大きすぎます（上限10MB）。`);
  }
  try {
    return JSON.parse(source);
  } catch {
    throw new Error(`${label}をJSONとして読み取れませんでした。`);
  }
}

function parseEmbeddedCardJson(text: string, keyword: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) throw new Error(`PNG内の${keyword}情報が空です。`);
  if (trimmed.startsWith('{')) return parseJsonText(trimmed, `PNG内の${keyword}情報`);
  const bytes = decodeBase64Bytes(trimmed);
  const decoded = new TextDecoder('utf-8').decode(bytes);
  try {
    return parseJsonText(decoded, `PNG内の${keyword}情報`);
  } catch (error) {
    if (error instanceof Error && !error.message.includes('JSON')) throw error;
    throw new Error(`PNG内の${keyword}情報をJSONとして読み取れませんでした。`);
  }
}

type NormalizedStCard = {
  name: string;
  version: StCardVersion;
  spec: string;
  specVersion: string;
  data: Plain;
  originalExtensions: Plain;
  topLevelExtra: Plain;
};

function normalizeStCard(raw: unknown, warnings: string[]): NormalizedStCard {
  if (!isPlain(raw)) {
    throw new Error('キャラクターカードJSONの形式が不正です。');
  }
  let version: StCardVersion;
  let sourceData: Plain;
  let spec = typeof raw.spec === 'string' ? raw.spec : '';
  let specVersion = typeof raw.spec_version === 'string' ? raw.spec_version : '';
  const topLevelExtra: Plain = {};

  if (isPlain(raw.data)) {
    if (
      spec === 'chara_card_v3' ||
      /^3(?:\.|$)/.test(specVersion) ||
      raw.data.spec === 'chara_card_v3'
    ) {
      version = 3;
    } else if (
      spec === 'chara_card_v2' ||
      /^2(?:\.|$)/.test(specVersion) ||
      raw.data.spec === 'chara_card_v2'
    ) {
      version = 2;
    } else {
      version = 2;
      if (spec) warnings.push(`未対応のカード形式「${spec}」を V2 として読み込みます。`);
    }
    sourceData = cloneValue(raw.data);
    for (const [key, value] of Object.entries(raw)) {
      if (key === 'spec' || key === 'spec_version' || key === 'data') continue;
      putOwn(topLevelExtra, key, cloneValue(value));
    }
  } else if (typeof raw.name === 'string') {
    version = 1;
    spec = '';
    specVersion = '';
    sourceData = {};
    for (const [key, value] of Object.entries(raw)) {
      if (key === 'spec' || key === 'spec_version') continue;
      putOwn(sourceData, key, cloneValue(value));
    }
  } else {
    throw new Error(
      'SillyTavern のキャラクターカード形式ではありません（name または data が見つかりません）。',
    );
  }

  if (!isPlain(sourceData)) throw new Error('キャラクターカードの data が不正です。');
  const name = typeof sourceData.name === 'string' ? sourceData.name : '';
  if (!name.trim()) throw new Error('キャラクター名（name）がありません。');

  let originalExtensions: Plain = {};
  if (sourceData.extensions !== undefined) {
    if (isPlain(sourceData.extensions)) {
      originalExtensions = cloneValue(sourceData.extensions);
    } else {
      warnings.push('拡張情報（extensions）の形式が不正なため、不活性データとして保持します。');
    }
  }

  return {
    name,
    version,
    spec,
    specVersion,
    data: sourceData,
    originalExtensions,
    topLevelExtra,
  };
}

type BuiltNativeByobu = { byobu: Plain; selectedIntroduction: number };

function buildNativeByobu(
  name: string,
  data: Plain,
  avatarAssetName: string | undefined,
  warnings: string[],
  options?: StCardImportOptions,
): BuiltNativeByobu {
  const cast: Plain = {
    narrator: { name: '地の文', slot: 0, voice: '' },
  };
  const actorId = generateActorId(cast, name);
  const actor: Plain = {
    name,
    slot: 1,
    voice: '',
    expressions: avatarAssetName ? { normal: avatarAssetName } : {},
  };
  if (avatarAssetName) actor.sprites = { normal: avatarAssetName };
  cast[actorId] = actor;

  const explicitIndex = requestedStIntroductionIndex(data, options);
  let lineText: string;
  let selectedIntroduction: number;
  if (explicitIndex !== null) {
    const chosen = introductionAt(data, explicitIndex)!;
    lineText = chosen.text;
    selectedIntroduction = chosen.index;
    if (chosen.source === 'alternate_greetings') {
      warnings.push(
        `alternate_greetings の${(chosen.alternateIndex ?? 0) + 1}番目を導入文として取り込みました。`,
      );
    }
  } else {
    const firstMes = typeof data.first_mes === 'string' ? data.first_mes : '';
    if (firstMes.trim()) {
      lineText = firstMes;
      selectedIntroduction = 0;
    } else {
      const alternate = listStIntroductions(data).find((entry) => entry.source === 'alternate_greetings');
      if (alternate) {
        lineText = alternate.text;
        selectedIntroduction = alternate.index;
        warnings.push('first_mes が空のため、alternate_greetings の最初の文を1行目に使いました。');
      } else {
        lineText = '（導入文なし）';
        selectedIntroduction = 0;
        warnings.push('first_mes が空のため、1行目を「（導入文なし）」にしました。');
      }
    }
  }

  const openingMode = resolveOpeningMode(options);
  const paragraphs = splitStOpeningParagraphs(lineText);
  const openingLines = paragraphs.length ? paragraphs : ['（導入文なし）'];
  const speaker = openingMode === 'character' ? actorId : 'narrator';
  const lines = openingLines.map((text, index) => ({
    lineId: `line_${index + 1}`,
    speaker,
    text,
  }));

  // Never change the opening silently: the stored first_mes / alternate_greetings
  // stay untouched for exact JSON export, while the script lines are a separate
  // editable copy of the selected introduction.
  if (openingLines.length > 1) {
    const label = selectedIntroduction === 0 ? 'first_mes' : '導入文';
    warnings.push(`${label} を段落ごとに${openingLines.length}行へ分割して取り込みました。`);
  }
  if (openingMode === 'character') {
    warnings.push(`導入文はキャラクター「${name}」の発言として取り込みました。`);
  } else {
    warnings.push('導入文は地の文（ナレーター）として取り込みました。');
  }

  const byobu: Plain = {
    cast,
    initialCast: [actorId],
    lines,
  };
  const issue = scriptEditIssue(byobu) ?? nativeIssue(byobu as any);
  if (issue) throw new Error(`取り込んだ作品の台本を準備できませんでした：${issue}`);
  return { byobu, selectedIntroduction };
}

/** Build only the native Byobu script from ST-like card data (used by charx too). */
export function buildStNativeScript(
  data: Plain,
  options?: StCardImportOptions,
  avatarAssetName?: string,
  warnings: string[] = [],
): Plain {
  if (!isPlain(data)) throw new Error('キャラクターカードの data が不正です。');
  const rawName = typeof data.name === 'string' ? data.name : '';
  const name = rawName.trim() ? rawName : 'キャラクター';
  return buildNativeByobu(name, data, avatarAssetName, warnings, options).byobu;
}

/** Build native script and also report which combined intro index was used. */
export function buildStNativeScriptWithSelection(
  data: Plain,
  options?: StCardImportOptions,
  avatarAssetName?: string,
  warnings: string[] = [],
): BuiltNativeByobu {
  if (!isPlain(data)) throw new Error('キャラクターカードの data が不正です。');
  const rawName = typeof data.name === 'string' ? data.name : '';
  const name = rawName.trim() ? rawName : 'キャラクター';
  return buildNativeByobu(name, data, avatarAssetName, warnings, options);
}

function buildStoredCard(
  normalized: NormalizedStCard,
  avatarAssetName: string | undefined,
  warnings: string[],
  options?: StCardImportOptions,
): { card: { spec: string; spec_version: string; data: any }; selectedIntroduction: number } {
  const { byobu, selectedIntroduction } = buildNativeByobu(
    normalized.name,
    normalized.data,
    avatarAssetName,
    warnings,
    options,
  );
  const data = cloneValue(normalized.data);
  const stCard: Plain = {
    source: 'sillytavern',
    version: normalized.version,
    spec: normalized.spec || (normalized.version === 1 ? 'chara_card_v1' : `chara_card_v${normalized.version}`),
    specVersion:
      normalized.specVersion ||
      (normalized.version === 1 ? '1.0' : normalized.version === 3 ? '3.0' : '2.0'),
    extensions: cloneValue(normalized.originalExtensions),
    selectedIntroduction,
  };
  if (Object.keys(normalized.topLevelExtra).length) {
    stCard.topLevel = cloneValue(normalized.topLevelExtra);
  }
  data.extensions = { byobu, stCard };

  const spec = normalized.version === 3 ? 'chara_card_v3' : 'chara_card_v2';
  const specVersion =
    normalized.version === 3
      ? normalized.specVersion || '3.0'
      : normalized.version === 2
        ? normalized.specVersion || '2.0'
        : '2.0';

  const card: Plain = {};
  for (const [key, value] of Object.entries(normalized.topLevelExtra)) {
    putOwn(card, key, cloneValue(value));
  }
  card.spec = spec;
  card.spec_version = specVersion;
  card.data = data;
  return {
    card: card as { spec: string; spec_version: string; data: any },
    selectedIntroduction,
  };
}

/**
 * Parse a SillyTavern V1/V2/V3 JSON or PNG character card into an
 * import-ready Byobu work card. Never fetches remote resources.
 */
export async function parseStCard(
  file: File,
  options?: StCardImportOptions,
): Promise<StCardParseResult> {
  if (!file || typeof file.arrayBuffer !== 'function') {
    throw new Error('カードファイルを読み取れませんでした。');
  }
  if (typeof file.size === 'number' && file.size > ST_CARD_LIMITS.fileBytes) {
    throw new Error(
      `カードファイルが大きすぎます（${Math.ceil(file.size / 1024 / 1024)}MB / 上限${ST_CARD_LIMITS.fileBytes / 1024 / 1024}MB）。`,
    );
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length > ST_CARD_LIMITS.fileBytes) {
    throw new Error(
      `カードファイルが大きすぎます（${Math.ceil(bytes.length / 1024 / 1024)}MB / 上限${ST_CARD_LIMITS.fileBytes / 1024 / 1024}MB）。`,
    );
  }
  const fileName = typeof file.name === 'string' && file.name ? file.name : 'card';
  const warnings: string[] = [];
  let raw: unknown;
  let source: StCardSource;
  let avatarBlob: Blob | undefined;
  let pngTextChunk: 'chara' | 'ccv3' | undefined;

  if (isPngBytes(bytes)) {
    source = 'png';
    const chunks = await readPngTextChunks(bytes);
    if (!chunks.length) {
      throw new Error('PNGにキャラクターカード情報（chara / ccv3）が含まれていません。');
    }
    const ccv3 = chunks.filter((chunk) => chunk.keyword === 'ccv3').reverse();
    const chara = chunks.filter((chunk) => chunk.keyword === 'chara').reverse();
    const candidates = [...ccv3, ...chara];
    let firstError: unknown;
    for (const candidate of candidates) {
      try {
        raw = parseEmbeddedCardJson(candidate.text, candidate.keyword);
        pngTextChunk = candidate.keyword;
        break;
      } catch (error) {
        if (!firstError) firstError = error;
      }
    }
    if (raw === undefined) {
      if (firstError instanceof Error) throw firstError;
      throw new Error('PNG内のキャラクターカード情報を読み取れませんでした。');
    }
    if (pngTextChunk === 'chara' && ccv3.length) {
      warnings.push('PNG内の ccv3 情報を読み取れなかったため chara を使用しました。');
    }
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    avatarBlob = new Blob([copy.buffer], { type: 'image/png' });
  } else {
    source = 'json';
    if (bytes.length > ST_CARD_LIMITS.jsonBytes) {
      throw new Error('カードJSONが大きすぎます（上限10MB）。');
    }
    const text = new TextDecoder('utf-8').decode(bytes);
    raw = parseJsonText(text, 'キャラクターカードJSON');
  }

  const normalized = normalizeStCard(raw, warnings);
  if (normalized.version === 1) {
    warnings.push('V1 カードを V2 形式へ正規化して取り込みました。');
  }
  const assets: ParsedStCardAsset[] = [];
  let avatarAssetName: string | undefined;
  if (source === 'png' && avatarBlob) {
    avatarAssetName = 'avatar';
    assets.push({ name: avatarAssetName, mime: 'image/png', blob: avatarBlob });
  }
  if (Array.isArray(normalized.data.assets) && normalized.data.assets.length) {
    warnings.push(
      `カード内の素材定義（${normalized.data.assets.length}件）はメタデータとしてのみ保持し、外部取得は行いません。`,
    );
  }
  const stored = buildStoredCard(normalized, avatarAssetName, warnings, options);
  const result: StCardParseResult = {
    card: stored.card,
    version: normalized.version,
    source,
    fileName,
    warnings,
    introductions: listStIntroductions(normalized.data),
    selectedIntroduction: stored.selectedIntroduction,
    assets,
  };
  if (avatarBlob) result.avatarBlob = avatarBlob;
  if (pngTextChunk) result.pngTextChunk = pngTextChunk;
  return result;
}

/* -------------------------------------------------------------------------- */
/* JSON export                                                                 */
/* -------------------------------------------------------------------------- */

const INTERNAL_EXTENSION_KEYS = new Set([
  'byobu',
  'byobuWorld',
  'byobuEngine',
  'byobuLore',
  'byobuRegex',
  'byobuTerms',
  'byobuEpisodes',
  'stCard',
]);

/**
 * Build a SillyTavern-compatible JSON card from a Byobu work/card/data object.
 * Preserves metadata and restores imported foreign extensions verbatim as
 * inert JSON data. Never fetches or executes anything.
 */
export function buildStCardJson(input: any): Record<string, any> {
  if (!isPlain(input)) throw new Error('書き出す作品カードがありません。');
  const card = isPlain(input.card) && isPlain(input.card.data)
    ? input.card
    : isPlain(input.data)
      ? input
      : { data: input };
  const data = card.data;
  if (!isPlain(data)) throw new Error('書き出す作品カードがありません。');

  const extensions: Plain = isPlain(data.extensions) ? data.extensions : {};
  const stMeta: Plain | null = isPlain(extensions.stCard) ? extensions.stCard : null;

  const outData: Plain = {};
  for (const [key, value] of Object.entries(data)) {
    if (key === 'extensions') continue;
    putOwn(outData, key, cloneValue(value));
  }
  if (typeof outData.name !== 'string' || !outData.name.trim()) {
    throw new Error('作品名が空のため、キャラクターカードJSONを書き出せません。');
  }

  let outExtensions: Plain = {};
  if (stMeta && isPlain(stMeta.extensions)) {
    outExtensions = cloneValue(stMeta.extensions);
  } else {
    for (const [key, value] of Object.entries(extensions)) {
      if (INTERNAL_EXTENSION_KEYS.has(key)) continue;
      putOwn(outExtensions, key, cloneValue(value));
    }
  }
  outData.extensions = outExtensions;

  // For native Byobu works, offer the first script line as a starting greeting.
  if (!stMeta && outData.first_mes === undefined) {
    const script = extensions.byobu;
    const line = Array.isArray(script?.lines)
      ? script.lines.find(
          (entry: any) => entry && typeof entry.text === 'string' && entry.text.trim().length > 0,
        )
      : null;
    if (line) outData.first_mes = line.text;
  }

  let spec = 'chara_card_v2';
  let specVersion = '2.0';
  if (stMeta) {
    const version = stMeta.version === 3 ? 3 : stMeta.version === 1 ? 1 : 2;
    if (version === 3) {
      spec = 'chara_card_v3';
      specVersion = typeof stMeta.specVersion === 'string' && stMeta.specVersion ? stMeta.specVersion : '3.0';
    } else if (version === 2) {
      spec = 'chara_card_v2';
      specVersion = typeof stMeta.specVersion === 'string' && stMeta.specVersion ? stMeta.specVersion : '2.0';
    }
  }

  const out: Plain = {};
  if (stMeta && isPlain(stMeta.topLevel)) {
    for (const [key, value] of Object.entries(stMeta.topLevel)) {
      putOwn(out, key, cloneValue(value));
    }
  }
  out.spec = spec;
  out.spec_version = specVersion;
  out.data = outData;
  return out;
}

/** Serialize a work/card as pretty-printed SillyTavern card JSON. */
export function serializeStCardJson(input: any, space = 2): string {
  return JSON.stringify(buildStCardJson(input), null, space);
}

/** Safe `.json` download filename for a character card name. */
export function stCardJsonFilename(name: string): string {
  const base = String(name ?? '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .trim()
    .slice(0, 120);
  return `${base || 'character'}.json`;
}

export type { CharxCardJson };
