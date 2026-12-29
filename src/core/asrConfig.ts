/**
 * Speech-to-Text (ASR) provider configuration & persistence (Phase 6.1).
 *
 * SECURITY:
 * - API keys are NEVER stored here or in localStorage.
 * - Keys live strictly in `secretVault.ts` keyed by `asrSecretId(presetId)`.
 */

export type AsrProviderKind = 'local_whisper' | 'openai_whisper';

export type AsrPreset = {
  id: string;
  name: string;
  provider: AsrProviderKind;
  baseUrl: string;
  model: string;
  language: string; // e.g. 'ja', 'en', '' (auto)
};

export type AsrConfig = {
  activePresetId: string;
  presets: AsrPreset[];
};

export const ASR_CONFIG_STORAGE_KEY = 'byobu.asr.config.v1';

export function asrSecretId(presetId: string): string {
  return `asr:${presetId}`;
}

export function defaultAsrPresets(): AsrPreset[] {
  return [
    {
      id: 'local-whisper',
      name: 'ローカル Whisper（APIキー不要）',
      provider: 'local_whisper',
      baseUrl: 'http://127.0.0.1:8000/v1/audio/transcriptions',
      model: 'large-v3-turbo',
      language: 'ja',
    },
    {
      id: 'openai-whisper',
      name: 'OpenAI Whisper API',
      provider: 'openai_whisper',
      baseUrl: 'https://api.openai.com/v1/audio/transcriptions',
      model: 'whisper-1',
      language: 'ja',
    },
  ];
}

export function defaultAsrConfig(): AsrConfig {
  const presets = defaultAsrPresets();
  return {
    activePresetId: presets[0].id,
    presets,
  };
}

function sanitizeProvider(raw: unknown): AsrProviderKind {
  return raw === 'openai_whisper' ? 'openai_whisper' : 'local_whisper';
}

export function sanitizeAsrConfig(raw: unknown): AsrConfig {
  const fallback = defaultAsrConfig();
  if (!raw || typeof raw !== 'object') return fallback;
  const obj = raw as Record<string, unknown>;
  const rawPresets = Array.isArray(obj.presets) ? obj.presets : [];
  const seen = new Set<string>();
  const presets: AsrPreset[] = [];
  for (const item of rawPresets) {
    if (!item || typeof item !== 'object') continue;
    const p = item as Record<string, unknown>;
    const id = typeof p.id === 'string' && p.id.trim() ? p.id.trim().slice(0, 64) : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    presets.push({
      id,
      name: typeof p.name === 'string' && p.name.trim() ? p.name.trim().slice(0, 80) : id,
      provider: sanitizeProvider(p.provider),
      baseUrl: typeof p.baseUrl === 'string' ? p.baseUrl.trim().slice(0, 512) : '',
      model: typeof p.model === 'string' ? p.model.trim().slice(0, 128) : '',
      language: typeof p.language === 'string' ? p.language.trim().slice(0, 16) : 'ja',
    });
  }
  if (presets.length === 0) return fallback;
  const activeId =
    typeof obj.activePresetId === 'string' && presets.some((p) => p.id === obj.activePresetId)
      ? obj.activePresetId
      : presets[0].id;
  return {
    activePresetId: activeId,
    presets,
  };
}

/** As it is stored. */
export function parseAsrConfig(raw: string | null): AsrConfig {
  try { return raw ? sanitizeAsrConfig(JSON.parse(raw)) : defaultAsrConfig(); } catch { return defaultAsrConfig(); }
}

export function loadAsrConfig(): AsrConfig {
  try { return parseAsrConfig(localStorage.getItem(ASR_CONFIG_STORAGE_KEY)); } catch { return defaultAsrConfig(); }
}

export function saveAsrConfig(config: AsrConfig): AsrConfig {
  const clean = sanitizeAsrConfig(config);
  try {
    localStorage.setItem(ASR_CONFIG_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // ignore quota errors
  }
  return clean;
}

export function clearAsrConfig(): void {
  try {
    localStorage.removeItem(ASR_CONFIG_STORAGE_KEY);
  } catch {
    // ignore
  }
}
