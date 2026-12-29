type ParsedWav = {
  fmt: Uint8Array;
  audioFormat: number;
  channels: number;
  sampleRate: number;
  byteRate: number;
  blockAlign: number;
  bitsPerSample: number;
  data: Uint8Array;
};

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) out += String.fromCharCode(bytes[offset + i]);
  return out;
}

function parseWav(buffer: ArrayBuffer): ParsedWav {
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 12 || ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WAVE') {
    throw Error('WAV形式ではない音声は結合できません。');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 12;
  let fmt: Uint8Array | null = null;
  const dataParts: Uint8Array[] = [];
  while (offset + 8 <= bytes.length) {
    const id = ascii(bytes, offset, 4);
    const size = view.getUint32(offset + 4, true);
    const start = offset + 8;
    if (start + size > bytes.length) throw Error('WAVデータが破損しています。');
    if (id === 'fmt ' && !fmt) {
      fmt = bytes.slice(start, start + size);
    } else if (id === 'data') {
      if (size > 0) dataParts.push(bytes.slice(start, start + size));
    }
    offset = start + size + (size & 1);
  }
  if (!fmt || fmt.byteLength < 16) throw Error('WAV形式を読み取れません。');
  if (!dataParts.length) throw Error('WAV音声データが空です。');
  const fmtView = new DataView(fmt.buffer, fmt.byteOffset, fmt.byteLength);
  const audioFormat = fmtView.getUint16(0, true);
  const channels = fmtView.getUint16(2, true);
  const sampleRate = fmtView.getUint32(4, true);
  const byteRate = fmtView.getUint32(8, true);
  const blockAlign = fmtView.getUint16(12, true);
  const bitsPerSample = fmtView.getUint16(14, true);
  if ((audioFormat !== 1 && audioFormat !== 3) || !blockAlign) {
    throw Error('結合できないWAV形式です。');
  }
  const total = dataParts.reduce((sum, part) => sum + part.byteLength, 0);
  const data = new Uint8Array(total);
  let cursor = 0;
  for (const part of dataParts) {
    data.set(part, cursor);
    cursor += part.byteLength;
  }
  if (data.byteLength % blockAlign !== 0) throw Error('WAV音声データが途中で切れています。');
  return {
    fmt,
    audioFormat,
    channels,
    sampleRate,
    byteRate,
    blockAlign,
    bitsPerSample,
    data,
  };
}

/**
 * Wrap raw signed 16-bit little-endian PCM (mono) in a WAV container so the
 * existing playback, validation and chunk concatenation paths work unchanged.
 */
export function wrapPcm16LeAsWav(
  pcm: ArrayBuffer,
  sampleRate: number,
  channels = 1,
): ArrayBuffer {
  const rate = Math.trunc(sampleRate);
  if (!Number.isFinite(rate) || rate < 8000 || rate > 192000) {
    throw Error('PCMのサンプルレートが不正です。');
  }
  if (!Number.isInteger(channels) || channels < 1 || channels > 8) {
    throw Error('PCMのチャンネル数が不正です。');
  }
  const source = new Uint8Array(pcm);
  const dataLength = source.byteLength - (source.byteLength & 1);
  if (dataLength <= 0) throw Error('PCM音声データが空です。');
  const bytesPerFrame = 2 * channels;
  const alignedLength = dataLength - (dataLength % bytesPerFrame);
  if (alignedLength <= 0) throw Error('PCM音声データが途中で切れています。');
  const blockAlign = bytesPerFrame;
  const byteRate = rate * blockAlign;
  const out = new Uint8Array(44 + alignedLength);
  const view = new DataView(out.buffer);
  const ascii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) out[offset + i] = text.charCodeAt(i);
  };
  ascii(0, 'RIFF');
  view.setUint32(4, 36 + alignedLength, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  ascii(36, 'data');
  view.setUint32(40, alignedLength, true);
  out.set(source.subarray(0, alignedLength), 44);
  return out.buffer;
}

/**
 * Concatenate WAV chunks into one valid WAV buffer. Only compatible PCM /
 * IEEE-float WAV chunks are joined; any mismatch or malformed input throws
 * instead of returning corrupted audio.
 */
export function concatWavBuffers(buffers: ArrayBuffer[]): ArrayBuffer {
  if (!buffers.length) throw Error('結合する音声がありません。');
  if (buffers.length === 1) return buffers[0];
  const parsed = buffers.map(parseWav);
  const first = parsed[0];
  for (const wav of parsed.slice(1)) {
    if (
      wav.audioFormat !== first.audioFormat ||
      wav.channels !== first.channels ||
      wav.sampleRate !== first.sampleRate ||
      wav.byteRate !== first.byteRate ||
      wav.blockAlign !== first.blockAlign ||
      wav.bitsPerSample !== first.bitsPerSample
    ) {
      throw Error('長文音声の形式が一致しないため結合できません。');
    }
  }
  const dataLength = parsed.reduce((sum, wav) => sum + wav.data.byteLength, 0);
  const fmtPad = first.fmt.byteLength & 1;
  const dataPad = dataLength & 1;
  const fmtChunkLength = 8 + first.fmt.byteLength + fmtPad;
  const totalLength = 12 + fmtChunkLength + 8 + dataLength + dataPad;
  if (totalLength > 0xffffffff) throw Error('結合後の音声が大きすぎます。');
  const out = new Uint8Array(totalLength);
  const outView = new DataView(out.buffer);
  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) out[offset + i] = text.charCodeAt(i);
  };
  writeAscii(0, 'RIFF');
  outView.setUint32(4, totalLength - 8, true);
  writeAscii(8, 'WAVE');
  let offset = 12;
  writeAscii(offset, 'fmt ');
  outView.setUint32(offset + 4, first.fmt.byteLength, true);
  out.set(first.fmt, offset + 8);
  offset += 8 + first.fmt.byteLength + fmtPad;
  writeAscii(offset, 'data');
  outView.setUint32(offset + 4, dataLength, true);
  offset += 8;
  for (const wav of parsed) {
    out.set(wav.data, offset);
    offset += wav.data.byteLength;
  }
  return out.buffer;
}
