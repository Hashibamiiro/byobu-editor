/**
 * Speech-to-Text (ASR) Client (Phase 6.1).
 *
 * Supports OpenAI Whisper-compatible `POST /v1/audio/transcriptions` endpoints
 * (both OpenAI API and local Whisper / faster-whisper / whisper.cpp servers).
 *
 * SECURITY:
 * - Enforces HTTPS-only API key transport for non-local URLs.
 * - Uses `credentials: 'omit'` on all outbound requests.
 * - Validates audio payload bytes and file size before upload.
 */

import { isValidImageGenEndpoint } from './imageGenConfig.ts';
import { inferTargetAddressSpace, isLocalOrPrivateUrl } from './lnaPermission.ts';
import { reach } from './reach.ts';
import { audioMimeFromBytes, videoContainerFromBytes } from './audioMime.ts';
import type { AsrPreset } from './asrConfig.ts';

export const ASR_MAX_AUDIO_BYTES = 25 * 1024 * 1024; // 25 MB (OpenAI Whisper limit)

export type AsrTranscribeRequest = {
  audioBlob: Blob;
  filename?: string;
  language?: string;
  prompt?: string;
  timeoutMs?: number;
};

export type AsrSegment = {
  start: number;
  end: number;
  text: string;
};

export type AsrTranscribeResult = {
  text: string;
  language?: string;
  durationSec?: number;
  segments: AsrSegment[];
  elapsedMs: number;
};

function assertSafeAsrApiKeyTransport(endpointUrl: string, apiKey: string): void {
  if (!apiKey.trim()) return;
  let u: URL;
  try {
    u = new URL(endpointUrl);
  } catch {
    throw Error('API キーを送信できる有効なエンドポイント URL（HTTPS またはローカル）を指定してください。');
  }
  if (u.protocol === 'http:' && !isLocalOrPrivateUrl(u.toString())) {
    throw Error('ローカル以外の HTTP 接続先へは API キーを送信できません。HTTPS の URL を指定してください。');
  }
}

function isWebmAudioHeader(bytes: Uint8Array): boolean {
  // EBML header 0x1A 0x45 0xDF 0xA3 (used by MediaRecorder audio/webm)
  return (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x1a &&
    bytes[1] === 0x45 &&
    bytes[2] === 0xdf &&
    bytes[3] === 0xa3
  );
}

/**
 * Validate uploaded or recorded audio bytes before sending to ASR endpoint.
 */
export async function validateAsrAudioBlob(blob: Blob): Promise<{ mime: string; ext: string }> {
  if (!blob || blob.size === 0) {
    throw Error('音声データが空です。ファイルを選択するか録音してから実行してください。');
  }
  if (blob.size > ASR_MAX_AUDIO_BYTES) {
    throw Error(`音声ファイルが大きすぎます（上限 25MB、現在 ${(blob.size / (1024 * 1024)).toFixed(1)}MB）。`);
  }
  const head = new Uint8Array(await blob.slice(0, 512).arrayBuffer());
  const detected = audioMimeFromBytes(head);
  if (detected) {
    const extMap: Record<string, string> = {
      'audio/wav': 'wav',
      'audio/mpeg': 'mp3',
      'audio/ogg': 'ogg',
      'audio/mp4': 'm4a',
      'audio/flac': 'flac',
      'audio/aac': 'aac',
    };
    return { mime: detected, ext: extMap[detected] ?? 'wav' };
  }
  if (isWebmAudioHeader(head)) {
    const declared = (blob.type || '').toLowerCase();
    if (!declared.startsWith('video/')) {
      return { mime: 'audio/webm', ext: 'webm' };
    }
  }
  if (videoContainerFromBytes(head)) {
    throw Error('動画ファイルは文字起こしできません。音声ファイル（MP3 / WAV / OGG / M4A / FLAC / WebM）を選択してください。');
  }
  throw Error('対応していない音声形式です（MP3 / WAV / OGG / M4A / FLAC / AAC / WebM に対応）。');
}

function parseAsrSegments(raw: unknown): AsrSegment[] {
  if (!Array.isArray(raw)) return [];
  const out: AsrSegment[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const text = typeof obj.text === 'string' ? obj.text.trim() : '';
    if (!text) continue;
    const start = typeof obj.start === 'number' && Number.isFinite(obj.start) ? obj.start : 0;
    const end = typeof obj.end === 'number' && Number.isFinite(obj.end) ? obj.end : start;
    out.push({ start, end, text });
  }
  return out;
}

/**
 * Split a transcribed block of text into clean non-empty lines for script insertion.
 */
export function splitTranscriptIntoLines(text: string): string[] {
  const normalized = (text || '').replace(/\r\n?/g, '\n').trim();
  if (!normalized) return [];
  const rawLines = normalized
    .split('\n')
    .flatMap((line) => line.split(/(?<=[。！？!?])\s*/))
    .map((line) => line.trim())
    .filter(Boolean);
  return rawLines;
}

/**
 * Send audio to an OpenAI Whisper-compatible `/v1/audio/transcriptions` endpoint.
 */
export async function transcribeAudio(
  preset: AsrPreset,
  apiKey: string,
  req: AsrTranscribeRequest,
  signal?: AbortSignal,
): Promise<AsrTranscribeResult> {
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  const started = Date.now();
  const endpoint = preset.baseUrl.trim();
  if (!isValidImageGenEndpoint(endpoint)) {
    throw Error('有効な文字起こしエンドポイント URL（HTTPS またはローカル）を設定してください。');
  }
  if (preset.provider === 'openai_whisper' && !apiKey.trim()) {
    throw Error('OpenAI Whisper API キーが未設定です。「接続先・APIキー」タブで登録してください。');
  }
  assertSafeAsrApiKeyTransport(endpoint, apiKey);

  const { ext } = await validateAsrAudioBlob(req.audioBlob);
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  const safeName = (req.filename?.trim() || `recording.${ext}`).replace(/[\\/:*?"<>|]+/g, '_');

  const form = new FormData();
  form.append('file', req.audioBlob, safeName);
  form.append('model', preset.model.trim() || 'whisper-1');
  const lang = (req.language ?? preset.language ?? '').trim();
  if (lang) form.append('language', lang);
  const hint = (req.prompt ?? '').trim();
  if (hint) form.append('prompt', hint);
  form.append('response_format', 'verbose_json');

  const headers: Record<string, string> = {};
  if (apiKey.trim()) {
    headers.Authorization = `Bearer ${apiKey.trim()}`;
  }

  const ac = new AbortController();
  const onAbort = () => ac.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  if (signal?.aborted) {
    signal.removeEventListener('abort', onAbort);
    throw new DOMException('Aborted', 'AbortError');
  }
  const timeoutMs = Math.max(5000, Math.min(300000, req.timeoutMs ?? 120000));
  const timer = setTimeout(() => ac.abort(), timeoutMs);

  try {
    const space = inferTargetAddressSpace(endpoint);
    const init: RequestInit & { targetAddressSpace?: string } = {
      method: 'POST',
      credentials: 'omit',
      headers,
      body: form,
      signal: ac.signal,
    };
    if (space) init.targetAddressSpace = space;
    const res = await reach(endpoint, init);
    const rawBody = await res.text();
    if (!res.ok) {
      let detail = rawBody.slice(0, 220);
      try {
        const parsed = JSON.parse(rawBody) as { error?: { message?: string } | string };
        if (typeof parsed.error === 'string') detail = parsed.error;
        else if (parsed.error && typeof parsed.error.message === 'string') detail = parsed.error.message;
      } catch {
        // keep plain detail
      }
      throw Error(`文字起こしに失敗しました (${res.status}): ${detail || res.statusText}`);
    }

    const trimmed = rawBody.trim();
    if (!trimmed) {
      return { text: '', segments: [], elapsedMs: Date.now() - started };
    }

    // Try JSON first (OpenAI verbose_json / json), fall back to plain text
    try {
      const json = JSON.parse(trimmed) as Record<string, unknown>;
      const text = typeof json.text === 'string' ? json.text.trim() : '';
      const language = typeof json.language === 'string' ? json.language : undefined;
      const durationSec =
        typeof json.duration === 'number' && Number.isFinite(json.duration) ? json.duration : undefined;
      const segments = parseAsrSegments(json.segments);
      return {
        text: text || segments.map((s) => s.text).join('\n'),
        language,
        durationSec,
        segments,
        elapsedMs: Date.now() - started,
      };
    } catch {
      return {
        text: trimmed,
        segments: [],
        elapsedMs: Date.now() - started,
      };
    }
  } finally {
    signal?.removeEventListener('abort', onAbort);
    clearTimeout(timer);
  }
}
