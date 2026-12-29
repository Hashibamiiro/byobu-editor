import type { TtsPeriodMode, TtsSplitMode } from '../types/tts';
import { normalizeTTS, splitSpeechChunks } from './ttsText.ts';

export function makeChunkCacheKey(
  endpointUrl: string,
  model: string,
  voice: string,
  seed: number | null,
  periodMode: string,
  chunk: string,
  variant?: string,
): string {
  const key: unknown[] = [endpointUrl, model, voice, seed, periodMode, chunk];
  if (variant) key.push(variant);
  return JSON.stringify(key);
}

export type StandardAudioPlan = {
  chunks: string[];
  keys: string[];
  /** Exact legacy whole-line key (pre auto-split cache format), when chunks > 1. */
  legacyKey: string | null;
};

/**
 * Plan standard-audio cache keys for a line. Short lines keep the original
 * single key. Long lines use chunk keys, plus the exact legacy whole-line key
 * so previously cached audio can still be read without rewriting or deleting it.
 */
export function planStandardAudio(
  endpointUrl: string,
  model: string,
  voice: string,
  seed: number | null,
  periodMode: TtsPeriodMode,
  splitMode: TtsSplitMode,
  text: string,
  variant?: string,
): StandardAudioPlan {
  const chunks = splitSpeechChunks(text, periodMode, splitMode);
  const keys = chunks.map((chunk) =>
    makeChunkCacheKey(endpointUrl, model, voice, seed, periodMode, chunk, variant),
  );
  let legacyKey: string | null = null;
  if (chunks.length > 1) {
    const full = normalizeTTS(text, periodMode);
    if (full) {
      const key = makeChunkCacheKey(endpointUrl, model, voice, seed, periodMode, full, variant);
      if (!keys.includes(key)) legacyKey = key;
    }
  }
  return { chunks, keys, legacyKey };
}
