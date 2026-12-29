// What a JPEG or WebP says besides its picture: where and by whom it was taken, or the prompt it was made with.
// An audience copy keeps the picture itself, untouched and not encoded anew, its colours and which way is up.

export type PhotoKind = 'jpeg' | 'webp';
export const photoKind = (b: Uint8Array): PhotoKind | null =>
  b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'jpeg' : b.length > 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP' ? 'webp' : null;

const ascii = (b: Uint8Array, at: number, n: number): string => String.fromCharCode(...b.subarray(at, at + n));
const broken = (): Error => new Error('画像ファイルが壊れています。');

/** 1–8 as stored in Exif data (a TIFF header onwards); 1, upright, if it does not say. */
function orientationIn(tiff: Uint8Array): number {
  if (tiff.length < 14) return 1;
  const little = ascii(tiff, 0, 2) === 'II', v = new DataView(tiff.buffer, tiff.byteOffset, tiff.length), at = v.getUint32(4, little);
  if ((!little && ascii(tiff, 0, 2) !== 'MM') || at + 2 > tiff.length) return 1;
  for (let i = 0, p = at + 2; i < v.getUint16(at, little) && p + 12 <= tiff.length; i += 1, p += 12) {
    if (v.getUint16(p, little) === 0x112) { const o = v.getUint16(p + 8, little); return o >= 1 && o <= 8 ? o : 1; }
  }
  return 1;
}
/** Exif data that says nothing else. */
const onlyOrientation = (o: number): Uint8Array => new Uint8Array([0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, o, 0, 0, 0, 0, 0, 0]);
const EXIF = [0x45, 0x78, 0x69, 0x66, 0, 0];
const join = (parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};

function jpeg(b: Uint8Array): Uint8Array {
  const parts = [b.subarray(0, 2)];
  let at = 2, orientation = 1, seenExif = false, dropped = false;
  while (at < b.length) {
    if (b[at] !== 0xff) {
      // Stray bytes between two segments: every viewer skips them.
      const next = b.indexOf(0xff, at);
      if (next < 0) throw broken();
      at = next; dropped = true;
    }
    while (b[at + 1] === 0xff) at += 1;
    const mark = b[at + 1];
    // The end; phones put a film or a second picture behind it.
    if (mark === 0xd9) { parts.push(b.subarray(at, at + 2)); dropped ||= at + 2 < b.length; at = b.length; break; }
    const end = at + 2 + ((b[at + 2] << 8) | b[at + 3]);
    if (at + 4 > b.length || end < at + 4 || end > b.length) throw broken();
    const body = b.subarray(at + 4, end), says = ascii(body, 0, 12);
    // JFIF, the colour profile and Adobe's note on colours belong to the picture.
    const keep = mark === 0xe0 ? says.startsWith('JFIF\0') : mark === 0xe2 ? says === 'ICC_PROFILE\0' : mark === 0xee ? says.startsWith('Adobe') : mark !== 0xfe && !(mark >= 0xe1 && mark <= 0xef);
    // Keep JFIF density/version, not its optional independent RGB thumbnail.
    // A photo editor may have cropped the main image without updating its preview.
    if (mark === 0xe0 && keep && body.length >= 14 && (body.length !== 14 || body[12] || body[13])) {
      const basic = b.slice(at, at + 18);
      basic[2] = 0; basic[3] = 16; basic[16] = 0; basic[17] = 0;
      parts.push(basic); dropped = true;
    } else if (keep) parts.push(b.subarray(at, end));
    else {
      dropped = true;
      if (mark === 0xe1 && says.startsWith('Exif\0\0') && !seenExif) { seenExif = true; orientation = orientationIn(body.subarray(6)); }
    }
    at = end;
    if (mark !== 0xda) continue;
    const from = at;
    while (at < b.length && !(b[at] === 0xff && at + 1 < b.length && b[at + 1] !== 0 && b[at + 1] !== 0xff && !(b[at + 1] >= 0xd0 && b[at + 1] <= 0xd7))) at += 1;
    parts.push(b.subarray(from, at));
  }
  if (!dropped) return b;
  if (orientation !== 1) {
    const body = new Uint8Array([...EXIF, ...onlyOrientation(orientation)]);
    // Behind JFIF, which has to be the first.
    parts.splice(parts[1]?.[1] === 0xe0 ? 2 : 1, 0, new Uint8Array([0xff, 0xe1, 0, body.length + 2, ...body]));
  }
  return join(parts);
}

const WEBP = new Set(['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ANIM', 'ANMF', 'ICCP']);
function webp(b: Uint8Array): Uint8Array {
  const v = new DataView(b.buffer, b.byteOffset, b.length), stop = Math.min(b.length, v.getUint32(4, true) + 8), parts: Uint8Array[] = [];
  let at = 12, orientation = 1, seenExif = false, dropped = stop < b.length, head: Uint8Array | null = null;
  while (at + 8 <= stop) {
    const kind = ascii(b, at, 4), size = v.getUint32(at + 4, true), end = at + 8 + size;
    if (end > stop) throw broken();
    // Of odd length: one more byte, which some leave out at the end.
    const next = Math.min(stop, end + (size & 1));
    if (WEBP.has(kind)) { const chunk = b.slice(at, next); if (kind === 'VP8X') head = chunk; parts.push(chunk); if (size & 1 && next === end) parts.push(new Uint8Array(1)); }
    else {
      dropped = true;
      if (kind === 'EXIF' && !seenExif) { seenExif = true; const body = b.subarray(at + 8, end); orientation = orientationIn(ascii(body, 0, 6) === 'Exif\0\0' ? body.subarray(6) : body); }
    }
    at = next;
  }
  if (!parts.some((p) => /^(?:VP8[ L]|ANMF)$/.test(ascii(p, 0, 4)))) throw broken();
  if (!dropped) return b;
  // Says which of the two there are: XMP is 4, Exif 8.
  if (head) head[8] = (head[8] & ~0x0c) | (orientation === 1 ? 0 : 8);
  if (head && orientation !== 1) { const body = onlyOrientation(orientation); parts.push(new Uint8Array([0x45, 0x58, 0x49, 0x46, body.length, 0, 0, 0, ...body])); }
  const all = join([b.slice(0, 12), ...parts]);
  new DataView(all.buffer).setUint32(4, all.length - 8, true);
  return all;
}

/** The same bytes if there is nothing to take out. */
export function stripPhotoMetadata(b: Uint8Array): Uint8Array {
  const kind = photoKind(b);
  return kind === 'jpeg' ? jpeg(b) : kind === 'webp' ? webp(b) : b;
}

// The segment walker edits metadata; a valid segment length is not proof of a viewable image.
// Check the sanitized primary image, releasing decoder resources before the next asset.
export async function verifyAudiencePhoto(bytes: Uint8Array, mime: string): Promise<void> {
  const blob = new Blob([bytes], { type: mime });
  if (typeof createImageBitmap === 'function') {
    const img = await createImageBitmap(blob, { resizeWidth: 1, resizeHeight: 1 });
    try { if (!img.width || !img.height) throw broken(); } finally { img.close(); }
  } else {
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      if (!img.naturalWidth || !img.naturalHeight) throw broken();
    } finally { URL.revokeObjectURL(url); }
  }
}
