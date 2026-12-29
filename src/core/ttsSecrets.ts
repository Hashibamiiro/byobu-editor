/**
 * TTS API key session store.
 *
 * Mirrors the existing secure patterns in `secretVault.ts`:
 * - Keys stay strictly in tab process memory; nothing is written to browser
 *   storage, backups, `.byobu` or exported works.
 * - Each key is bound to the normalised endpoint origin, and reads fail
 *   closed when the origin is missing or different.
 * - Kept separate from the LLM vault so LLM-preset pruning never deletes a
 *   TTS key (and vice versa).
 */

import { normalizeOrigin } from './secretVault.ts';
import type { TtsProviderId } from './ttsProviders.ts';

type TtsSecretEntry = {
  key: string;
  origin: string;
};

const ttsSecrets = new Map<string, TtsSecretEntry>();

export function ttsSecretId(provider: TtsProviderId): string {
  return `tts:${provider}`;
}

export function setTtsSessionKey(
  provider: TtsProviderId,
  apiKey: string,
  endpointUrl: string,
): void {
  const id = ttsSecretId(provider);
  const trimmed = typeof apiKey === 'string' ? apiKey.trim() : '';
  if (!trimmed) {
    ttsSecrets.delete(id);
    return;
  }
  const origin = normalizeOrigin(endpointUrl);
  if (!origin) {
    // Fail closed: never keep a key that is not bound to a valid origin.
    ttsSecrets.delete(id);
    return;
  }
  ttsSecrets.set(id, { key: trimmed, origin });
}

export function getTtsSessionKey(provider: TtsProviderId, endpointUrl: string): string {
  const entry = ttsSecrets.get(ttsSecretId(provider));
  if (!entry) return '';
  const expected = normalizeOrigin(endpointUrl);
  if (!expected || !entry.origin || entry.origin !== expected) return '';
  return entry.key;
}

export function hasTtsSessionKey(provider: TtsProviderId, endpointUrl: string): boolean {
  return !!getTtsSessionKey(provider, endpointUrl);
}

export function getTtsSessionKeyOrigin(provider: TtsProviderId): string {
  return ttsSecrets.get(ttsSecretId(provider))?.origin ?? '';
}

export function deleteTtsSessionKey(provider: TtsProviderId): void {
  ttsSecrets.delete(ttsSecretId(provider));
}

export function clearTtsSessionKeys(): void {
  ttsSecrets.clear();
}

export function listTtsSecretIds(): string[] {
  return [...ttsSecrets.keys()];
}
