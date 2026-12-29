// Browser-only validation, probe and trimming for asset replacement.
import {
  ASSET_LIMITS,
  imageMimeFromBytes,
  imageError,
  checkSourceDuration,
  checkReplacementTrim,
  type SoundTrackLike,
} from './assetTrashModel';
import { resolveAudioCandidate } from './audioMime.ts';
import { segmentWav } from './trimExport';

export type PreparedImage = {
  kind: 'image';
  blob: Blob;
  mime: string;
  size: number;
  width: number;
  height: number;
  fileName: string;
};

export type PreparedAudio = {
  kind: 'audio';
  blob: Blob;
  mime: string;
  ext: string;
  size: number;
  durationMs: number;
  audioBuffer: AudioBuffer;
  fileName: string;
};

export type PreparedReplacement = PreparedImage | PreparedAudio;

export type ReplacementTrim = { startMs: number; endMs: number };

const AUDIO_ONLY = '音声ファイル（WAV・MP3・OGG・M4A・FLAC・OPUS・AAC）を選択してください。';

/** Validate a candidate file against the current asset kind before any save. */
export async function prepareReplacement(
  current: { mime: string },
  file: File,
  tracks: SoundTrackLike[] = [],
): Promise<PreparedReplacement> {
  if (!file.size) throw Error('空のファイルは置き換えできません。');
  if (file.size > ASSET_LIMITS.singleBytes) throw Error('ファイルは128MB以内で選択してください。');

  if (current.mime.startsWith('image/')) {
    const head = new Uint8Array(await file.slice(0, 64).arrayBuffer());
    const mime = imageMimeFromBytes(head);
    if (!mime) {
      if (file.type.startsWith('audio/')) throw Error('画像素材は画像ファイルでのみ置き換えできます。');
      throw Error('PNG・JPEG・WebP・AVIF画像を選択してください。');
    }
    const blob = file.slice(0, file.size, mime);
    let width = 0, height = 0;
    try {
      const bitmap = await createImageBitmap(blob);
      width = bitmap.width;
      height = bitmap.height;
      bitmap.close();
    } catch {
      throw Error('画像を読み取れません。');
    }
    const error = imageError({ size: blob.size, width, height });
    if (error) throw Error(error);
    return { kind: 'image', blob, mime, size: blob.size, width, height, fileName: file.name };
  }

  if (current.mime.startsWith('audio/')) {
    const head = new Uint8Array(await file.slice(0, 512).arrayBuffer());
    const candidate = resolveAudioCandidate(file.name, file.type, head);
    if (!candidate.ok) {
      if (candidate.reason === 'type') throw Error(AUDIO_ONLY);
      if (candidate.reason === 'video') throw Error('動画ファイルは音声素材として使用できません。');
      throw Error('音声を読み取れません。');
    }
    const { ext, mime } = candidate;
    const blob = file.slice(0, file.size, mime);
    let audioBuffer: AudioBuffer;
    try {
      const ctx = new OfflineAudioContext(1, 1, 48000);
      audioBuffer = await ctx.decodeAudioData(await blob.arrayBuffer());
    } catch {
      throw Error('音声を読み取れません。');
    }
    const durationMs = Math.round(audioBuffer.duration * 1000);
    if (!(durationMs > 0) || !Number.isFinite(durationMs)) throw Error('音声の長さを確認できません。');
    const duration = checkSourceDuration(durationMs, tracks);
    if (!duration.ok) throw Error(duration.error);
    return {
      kind: 'audio',
      blob,
      mime,
      ext,
      size: blob.size,
      durationMs,
      audioBuffer,
      fileName: file.name,
    };
  }

  throw Error('この素材は置き換えできません。');
}

/** Build the blob that will be written: untouched original, or a trimmed 48kHz/16bit WAV. */
export async function buildReplacementBlob(
  prepared: PreparedReplacement,
  trim: ReplacementTrim | undefined,
  tracks: SoundTrackLike[] = [],
): Promise<{ blob: Blob; mime: string }> {
  if (prepared.kind === 'image') return { blob: prepared.blob, mime: prepared.mime };
  const start = trim?.startMs ?? 0;
  const end = trim?.endMs ?? prepared.durationMs;
  const range = checkReplacementTrim(prepared.durationMs, start, end, tracks);
  if (!range.ok) throw Error(range.error);
  if (range.full) return { blob: prepared.blob, mime: prepared.mime };
  const bytes = segmentWav(prepared.audioBuffer, range.start, range.end, ASSET_LIMITS.singleBytes);
  return { blob: new Blob([bytes], { type: 'audio/wav' }), mime: 'audio/wav' };
}
