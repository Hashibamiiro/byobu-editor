// Shared audio container table. Pure so Node tests and the browser share one
// source of truth for accepting, storing, exporting and re-importing audio.
export const AUDIO_EXT_MIMES: Record<string, string> = {
  wav: 'audio/wav',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  flac: 'audio/flac',
  opus: 'audio/ogg',
  aac: 'audio/aac',
};

const AUDIO_MIME_EXTS: Record<string, string> = {
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/ogg': 'ogg',
  'audio/opus': 'opus',
  'audio/x-opus': 'opus',
  'audio/vorbis': 'ogg',
  'audio/mp4': 'm4a',
  'audio/m4a': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/flac': 'flac',
  'audio/x-flac': 'flac',
  'audio/aac': 'aac',
  'audio/aacp': 'aac',
  'audio/webm': 'webm',
};

const RELAXED_AUDIO_CONTAINERS = new Set([
  'video/mp4',
  'video/ogg',
  'application/ogg',
  'application/x-ogg',
]);

const VIDEO_FTYP_BRANDS = ['avc1', 'avc3', 'hev1', 'hvc1', 'vp08', 'vp09', 'av01', 'mp4v', 'encv', 'M4V ', 'qt  '];
const AUDIO_FTYP_BRANDS = new Set(['M4A ', 'M4B ', 'M4P ', 'F4A ']);
const GENERIC_FTYP_BRANDS = new Set(['isom', 'iso2', 'mp41', 'mp42', 'mp71']);

const safeExt = (value: string) => /^[a-z0-9]{1,12}$/i.test(value);
const rawBytes = (bytes: Uint8Array | ArrayLike<number> | null | undefined): ArrayLike<number> => bytes ?? [];

function tag(b: ArrayLike<number>, offset: number): string {
  if (b.length < offset + 4) return '';
  return String.fromCharCode(b[offset], b[offset + 1], b[offset + 2], b[offset + 3]);
}

function hasSeq(b: ArrayLike<number>, seq: string, end: number): boolean {
  const limit = Math.min(b.length, end) - seq.length;
  for (let i = 0; i <= limit; i += 1) {
    let match = true;
    for (let j = 0; j < seq.length; j += 1) {
      if (b[i + j] !== seq.charCodeAt(j)) { match = false; break; }
    }
    if (match) return true;
  }
  return false;
}

function ftypBox(b: ArrayLike<number>, length: number): { major: string; end: number } | null {
  if (length < 12 || tag(b, 4) !== 'ftyp') return null;
  const size = ((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) >>> 0;
  const end = Math.min(length, size >= 12 ? size : 64);
  return { major: tag(b, 8), end };
}

function oggFirstPageEnd(b: ArrayLike<number>): number {
  if (b.length < 27) return b.length;
  const segments = b[26];
  const headerEnd = 27 + segments;
  if (b.length < headerEnd) return b.length;
  let payload = 0;
  for (let i = 0; i < segments; i += 1) payload += b[27 + i];
  return Math.min(b.length, headerEnd + payload);
}

/**
 * True when the supplied head bytes prove a video container (MP4 with a video
 * brand/codec, or an Ogg Theora stream). Used to keep video out of audio slots.
 */
export function videoContainerFromBytes(bytes: Uint8Array | ArrayLike<number>): boolean {
  const b = rawBytes(bytes);
  if (b.length < 4) return false;
  if (tag(b, 0) === 'OggS' && hasSeq(b, 'theora', oggFirstPageEnd(b))) return true;
  const box = ftypBox(b, b.length);
  if (!box) return false;
  if (VIDEO_FTYP_BRANDS.includes(box.major)) return true;
  for (const brand of VIDEO_FTYP_BRANDS) {
    if (brand !== box.major && hasSeq(b, brand, box.end)) return true;
  }
  return false;
}

/** Detect an audio container from its magic bytes only. */
export function audioMimeFromBytes(bytes: Uint8Array | ArrayLike<number>): string {
  const b = rawBytes(bytes);
  if (b.length < 4) return '';
  const first = tag(b, 0);
  if (first === 'RIFF') {
    return b.length >= 12 && tag(b, 8) === 'WAVE' ? 'audio/wav' : '';
  }
  if (first === 'fLaC') return 'audio/flac';
  if (first === 'OggS') {
    if (hasSeq(b, 'theora', oggFirstPageEnd(b))) return '';
    return 'audio/ogg';
  }
  if (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) return 'audio/mpeg'; // ID3 tag
  if (first === 'ADIF') return 'audio/aac';
  if (b[0] === 0xff && b.length >= 3) {
    // ADTS AAC: 12-bit sync, layer 00.
    if ((b[1] & 0xf6) === 0xf0) return 'audio/aac';
    // MPEG audio frame: 11-bit sync with a valid version, layer, bitrate and rate.
    if ((b[1] & 0xe0) === 0xe0) {
      const version = (b[1] >> 3) & 3;
      const layer = (b[1] >> 1) & 3;
      const bitrate = (b[2] >> 4) & 15;
      const sampleRate = (b[2] >> 2) & 3;
      if (version !== 1 && layer !== 0 && bitrate !== 0 && bitrate !== 15 && sampleRate !== 3) return 'audio/mpeg';
    }
  }
  const box = ftypBox(b, b.length);
  if (box) {
    if (videoContainerFromBytes(b)) return '';
    if (AUDIO_FTYP_BRANDS.has(box.major) || GENERIC_FTYP_BRANDS.has(box.major)) return 'audio/mp4';
  }
  return '';
}

export function normalizeMime(type?: string): string {
  return String(type || '').split(';')[0].trim().toLowerCase();
}

export function audioMimeForExt(ext: string): string {
  const key = String(ext || '').replace(/^\./, '').toLowerCase();
  return Object.hasOwn(AUDIO_EXT_MIMES, key) ? AUDIO_EXT_MIMES[key] : '';
}

export function audioMimeForFile(name: string, type?: string): { ext: string; mime: string } | null {
  const m = /\.([a-z0-9]+)$/i.exec(String(name || ''));
  const ext = m ? m[1].toLowerCase() : '';
  const mime = audioMimeForExt(ext);
  if (!mime) return null;
  const declared = normalizeMime(type);
  if (!declared || declared === 'application/octet-stream' || declared === 'binary/octet-stream') return { ext, mime };
  if (declared.startsWith('audio/')) return { ext, mime };
  if (declared === 'application/ogg' || declared === 'application/x-ogg' || declared === 'video/ogg') {
    return ext === 'ogg' || ext === 'opus' ? { ext, mime } : null;
  }
  if (declared === 'video/mp4') {
    return ext === 'mp4' || ext === 'm4a' ? { ext, mime } : null;
  }
  return null;
}

export function isRelaxedAudioContainer(mime?: string): boolean {
  return RELAXED_AUDIO_CONTAINERS.has(normalizeMime(mime));
}

export type AudioCandidate =
  | { ok: true; ext: string; mime: string }
  | { ok: false; reason: 'type' | 'bytes' | 'video' };

/**
 * Validate a picked audio file against its name/type and real bytes. The
 * container found in the bytes wins over a conflicting extension or MIME.
 */
export function resolveAudioCandidate(
  name: string,
  type: string | undefined,
  bytes: Uint8Array | ArrayLike<number>,
): AudioCandidate {
  const info = audioMimeForFile(name, type);
  if (!info) return { ok: false, reason: 'type' };
  const magic = audioMimeFromBytes(bytes);
  if (!magic) return { ok: false, reason: videoContainerFromBytes(bytes) ? 'video' : 'bytes' };
  return { ok: true, ext: audioExtForMime(magic, info.ext), mime: magic };
}

/**
 * Choose the archive suffix for audio bytes. Containers with more than one
 * common suffix (Ogg/Opus, MP4/M4A) keep a consistent original suffix so an
 * uncut asset round-trips under its own name; otherwise use the canonical one.
 */
export function audioExtForMime(mime: string, original?: string): string {
  const raw = normalizeMime(mime);
  const originalExt = String(original ?? '').replace(/^\./, '').toLowerCase();
  if (originalExt && safeExt(originalExt) && audioMimeForExt(originalExt) === raw) return originalExt;
  const known = AUDIO_MIME_EXTS[raw];
  if (known) return known;
  const subtype = raw.split('/')[1] ?? '';
  return safeExt(subtype) ? subtype.toLowerCase() : 'bin';
}
