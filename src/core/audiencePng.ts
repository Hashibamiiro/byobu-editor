// Audience distribution PNG sanitization.
//
// SillyTavern cards are PNG files whose tEXt/zTXt/iTXt chunks can contain the
// entire original character card (lore, glossaries, private readings).  An
// audience export must keep the picture byte-for-byte (dimensions, pixels,
// transparency) while dropping card/private metadata.  We copy only known
// render-relevant chunks, so unknown/private ancillary chunks are dropped too.
//
// Two separate fail-closed stages:
//   1. stripAudiencePngMetadata(): structural/CRC validation + allowlisted chunk copy.
//      Rejects malformed/truncated files, bad CRCs and oversized inputs.
//   2. verifyAudiencePngDecodes(): real browser decode via createImageBitmap plus
//      IHDR dimension match. Corrupted pixel data (even with recomputed CRCs)
//      stops the export here, after stage 1 succeeded.
//
// Explicit policies:
// - Limits: at most 128MB and 48,000,000 pixels (matching the editor image limits).
//   Larger PNGs are rejected before pixel decoding.
// - Color profile: rendering/color chunks (iCCP, sRGB, gAMA, cHRM, cICP, mDCV,
//   cLLI, sBIT, bKGD, hIST, pHYs, sPLT, tRNS) are preserved verbatim so colors
//   stay identical.
// - APNG: animation chunks (acTL, fcTL, fdAT) are preserved; the default/first
//   frame is decoded and checked. Only PNG chunks are supported here; other
//   image formats are passed through untouched by the caller.
// - If the PNG cannot be parsed safely or decoded we fail closed with a reason.

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Hard limits enforced before decoding an audience PNG. */
export const AUDIENCE_PNG_LIMITS = {
  maxBytes: 128 * 1024 * 1024,
  maxPixels: 48_000_000,
} as const;

/** Chunk types that are always safe to carry into an audience PNG. */
const SAFE_PNG_CHUNKS = new Set([
  'IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS',
  'cHRM', 'gAMA', 'iCCP', 'sBIT', 'sRGB', 'bKGD', 'hIST', 'pHYs', 'sPLT',
  'acTL', 'fcTL', 'fdAT',
  'cICP', 'mDCV', 'cLLI',
]);

/** Metadata/private chunk kinds documented for tests and diagnostics. */
export const AUDIENCE_PNG_STRIP_CHUNKS = [
  'tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME', 'dSIG', 'pCAL', 'sCAL',
] as const;

/** Valid bit depths per PNG color type (0 gray, 2 RGB, 3 palette, 4 gray+alpha, 6 RGBA). */
const VALID_BIT_DEPTHS: Record<number, readonly number[]> = {
  0: [1, 2, 4, 8, 16],
  2: [8, 16],
  3: [1, 2, 4, 8],
  4: [8, 16],
  6: [8, 16],
};

let crcTable: Uint32Array | undefined;

function crc32(bytes: Uint8Array, start: number, end: number): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = start; i < end; i += 1) crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

export function isPngBytes(bytes: Uint8Array): boolean {
  if (bytes.length < PNG_SIGNATURE.length) return false;
  for (let i = 0; i < PNG_SIGNATURE.length; i += 1) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return false;
  }
  return true;
}

const isAsciiLetter = (byte: number) => (byte >= 0x41 && byte <= 0x5a) || (byte >= 0x61 && byte <= 0x7a);

/**
 * Remove card/private metadata from a PNG while preserving IHDR, pixel data
 * (IDAT), palette/alpha (PLTE, tRNS), color profile and APNG chunks verbatim.
 * Returns the original array when it is already clean.
 */
export function stripAudiencePngMetadata(bytes: Uint8Array): Uint8Array {
  if (!isPngBytes(bytes)) throw new Error('PNGファイルではありません。');
  if (bytes.length > AUDIENCE_PNG_LIMITS.maxBytes) {
    throw new Error('PNGが大きすぎるため、メタデータを除去できません。');
  }
  const length = bytes.length;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ranges: Array<[number, number]> = [];
  let offset = 8;
  let first = true;
  let sawIhdr = false;
  let sawIdat = false;
  let sawIend = false;
  let stripped = false;

  while (offset + 12 <= length) {
    const chunkLength = view.getUint32(offset, false);
    if (chunkLength > length - offset - 12) {
      throw new Error('PNGが途中で切れているため、メタデータを除去できません。');
    }
    for (let i = 4; i < 8; i += 1) {
      if (!isAsciiLetter(bytes[offset + i])) {
        throw new Error('PNGのチャンク種別が壊れているため、メタデータを除去できません。');
      }
    }
    const type = String.fromCharCode(
      bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7],
    );
    const end = offset + 12 + chunkLength;
    const storedCrc = view.getUint32(offset + 8 + chunkLength, false);
    if (crc32(bytes, offset + 4, offset + 8 + chunkLength) !== storedCrc) {
      throw new Error('PNGのチャンクが壊れているため、メタデータを除去できません。');
    }

    if (first) {
      first = false;
      if (type !== 'IHDR') {
        throw new Error('PNGの先頭がIHDRではないため、メタデータを除去できません。');
      }
    }

    if (type === 'IHDR') {
      if (chunkLength !== 13 || sawIhdr) {
        throw new Error('PNGのIHDRが不正なため、メタデータを除去できません。');
      }
      const width = view.getUint32(offset + 8, false);
      const height = view.getUint32(offset + 12, false);
      if (!width || !height) {
        throw new Error('PNGの画像サイズが不正なため、メタデータを除去できません。');
      }
      if (
        width > AUDIENCE_PNG_LIMITS.maxPixels
        || height > AUDIENCE_PNG_LIMITS.maxPixels
        || width * height > AUDIENCE_PNG_LIMITS.maxPixels
      ) {
        throw new Error('PNGの画素数が多すぎるため、メタデータを除去できません（上限4800万画素）。');
      }
      const bitDepth = bytes[offset + 16];
      const colorType = bytes[offset + 17];
      const compression = bytes[offset + 18];
      const filter = bytes[offset + 19];
      const interlace = bytes[offset + 20];
      if (
        !VALID_BIT_DEPTHS[colorType]?.includes(bitDepth)
        || compression !== 0
        || filter !== 0
        || (interlace !== 0 && interlace !== 1)
      ) {
        throw new Error('PNGのIHDRが不正なため、メタデータを除去できません。');
      }
      sawIhdr = true;
      ranges.push([offset, end]);
    } else if (type === 'IEND') {
      if (chunkLength !== 0) {
        throw new Error('PNGのIENDが不正なため、メタデータを除去できません。');
      }
      sawIend = true;
      ranges.push([offset, end]);
      offset = end;
      break;
    } else if (SAFE_PNG_CHUNKS.has(type)) {
      if (type === 'IDAT') sawIdat = true;
      ranges.push([offset, end]);
    } else {
      const critical = bytes[offset + 4] >= 0x41 && bytes[offset + 4] <= 0x5a;
      if (critical) {
        throw new Error(`PNGに未対応の必須チャンク「${type}」があるため、安全に書き出せません。`);
      }
      stripped = true;
    }
    offset = end;
  }

  if (!sawIhdr) throw new Error('PNGにIHDRがないため、メタデータを除去できません。');
  if (!sawIend) throw new Error('PNGが途中で切れているため、メタデータを除去できません。');
  if (!sawIdat) throw new Error('PNGに画像データ（IDAT）がないため、メタデータを除去できません。');
  if (offset < length) stripped = true; // drop anything appended after IEND

  if (!stripped) return bytes;

  const total = 8 + ranges.reduce((sum, [start, end]) => sum + (end - start), 0);
  const out = new Uint8Array(total);
  out.set(bytes.subarray(0, 8), 0);
  let at = 8;
  for (const [start, end] of ranges) {
    out.set(bytes.subarray(start, end), at);
    at += end - start;
  }
  return out;
}

export type AudiencePngDecoded = { width: number; height: number };
export type AudiencePngDecoder = (bytes: Uint8Array) => Promise<AudiencePngDecoded> | AudiencePngDecoded;

async function browserDecodePng(bytes: Uint8Array): Promise<AudiencePngDecoded> {
  if (typeof createImageBitmap !== 'function') {
    throw new Error('PNGをデコードできる環境ではありません。');
  }
  const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
  try {
    return { width: bitmap.width, height: bitmap.height };
  } finally {
    bitmap.close?.();
  }
}

/**
 * Verify that the sanitized PNG really decodes in the current environment and
 * that its decoded dimensions match the IHDR header. Metadata stripping alone
 * is not proof of a valid image, so callers run this as a separate stage.
 */
export async function verifyAudiencePngDecodes(
  bytes: Uint8Array,
  decode: AudiencePngDecoder = browserDecodePng,
): Promise<AudiencePngDecoded> {
  if (!isPngBytes(bytes)) throw new Error('PNGファイルではありません。');
  if (bytes.length < 33) throw new Error('PNGのヘッダーが途中で切れています。');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(8, false) !== 13) throw new Error('PNGのIHDRが不正なため、デコードできません。');
  const type = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
  if (type !== 'IHDR') throw new Error('PNGの先頭がIHDRではないため、デコードできません。');
  const width = view.getUint32(16, false);
  const height = view.getUint32(20, false);
  if (!width || !height) throw new Error('PNGの画像サイズが不正なため、デコードできません。');

  let decoded: AudiencePngDecoded;
  try {
    decoded = await decode(bytes);
  } catch {
    throw new Error('PNGを実際にデコードできませんでした（画像データが破損している可能性があります）。');
  }
  if (!decoded || decoded.width !== width || decoded.height !== height) {
    throw new Error('PNGのデコード結果が画像サイズと一致しませんでした。');
  }
  return { width: decoded.width, height: decoded.height };
}
