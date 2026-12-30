/**
 * Sound Effect (SE) Generation Provider Configuration (Phase 4.2).
 *
 * - Supports ElevenLabs Sound Effects API (`xi-api-key`), Local ComfyUI Audio
 *   workflows (`/comfy` dev proxy or direct URL), Generic Local HTTP SE server
 *   (AudioCraft / Stable Audio WebUI / custom endpoint), and External Assistant
 *   mode (copy prompt + audio file drop).
 * - API keys are NEVER stored in localStorage config; they live strictly in
 *   the AES-GCM encrypted `secretVault` (`sfxgen:<presetId>`).
 */

import { browserLocalStorage } from './browserLocalStorage.ts';
import { COMFY_URL, comfyName, comfyUrl } from './comfy.ts';

import { isValidHttpUrl, isValidImageGenEndpoint } from './imageGenConfig.ts';

export const SFX_GEN_CONFIG_STORAGE_KEY = 'byobu:sfxgen:config:v1';

export type SfxGenProviderKind = 'elevenlabs' | 'comfyui_audio' | 'local_http' | 'external';

export type SfxGenPreset = {
  id: string;
  name: string;
  provider: SfxGenProviderKind;
  baseUrl: string;
  defaultDurationSec?: number;
  defaultPromptInfluence?: number;
  workflowJson?: string;
};

export type SfxGenConfig = {
  version: 1;
  activePresetId: string;
  presets: SfxGenPreset[];
};

export function sfxGenSecretId(presetId: string): string {
  return `sfxgen:${presetId}`;
}

export function defaultSfxGenPresets(): SfxGenPreset[] {
  return [
    {
      id: 'elevenlabs_sfx',
      name: 'ElevenLabs Sound Effects',
      provider: 'elevenlabs',
      baseUrl: 'https://api.elevenlabs.io/v1',
      defaultDurationSec: 3.0,
      defaultPromptInfluence: 0.3,
    },
    {
      id: 'local_comfyui_audio',
      name: 'ローカル ComfyUI Audio',
      provider: 'comfyui_audio',
      baseUrl: COMFY_URL,
      defaultDurationSec: 4.0,
      workflowJson: '',
    },
    {
      id: 'local_http_sfx',
      name: 'ローカル HTTP SE 生成 (AudioCraft / Stable Audio 等)',
      provider: 'local_http',
      baseUrl: 'http://127.0.0.1:7865/generate',
      defaultDurationSec: 4.0,
    },
    {
      id: 'external_sfx_assistant',
      name: '外部生成アシスタント (Web版 ElevenLabs / 効果音ツール向け)',
      provider: 'external',
      baseUrl: '',
      defaultDurationSec: 3.0,
    },
  ];
}

export function defaultSfxGenConfig(): SfxGenConfig {
  const presets = defaultSfxGenPresets();
  return {
    version: 1,
    activePresetId: presets[0].id,
    presets,
  };
}

function clampNum(v: unknown, min: number, max: number): number | undefined {
  if (typeof v !== 'number' || !Number.isFinite(v)) return undefined;
  return Math.round(Math.max(min, Math.min(max, v)) * 100) / 100;
}

export function sanitizeSfxGenConfig(raw: unknown): SfxGenConfig {
  const fallback = defaultSfxGenConfig();
  if (!raw || typeof raw !== 'object') return fallback;
  const obj = raw as Record<string, unknown>;
  const rawPresets = Array.isArray(obj.presets) ? obj.presets : [];
  const presets: SfxGenPreset[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < Math.min(rawPresets.length, 20); i++) {
    const p = rawPresets[i] as Record<string, unknown>;
    if (!p || typeof p !== 'object') continue;
    const id = typeof p.id === 'string' && p.id.trim() ? p.id.trim().slice(0, 64) : `sfx_preset_${i + 1}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const provider: SfxGenProviderKind =
      p.provider === 'elevenlabs' ||
      p.provider === 'comfyui_audio' ||
      p.provider === 'local_http' ||
      p.provider === 'external'
        ? p.provider
        : 'elevenlabs';
    const baseUrlRaw = typeof p.baseUrl === 'string' ? p.baseUrl.trim().replace(/\/+$/, '').slice(0, 300) : '';
    const baseUrl =
      provider === 'external'
        ? ''
        : provider === 'comfyui_audio'
          ? isValidImageGenEndpoint(baseUrlRaw)
            ? comfyUrl(baseUrlRaw)
            : ''
          : isValidHttpUrl(baseUrlRaw)
            ? baseUrlRaw
            : '';
    const dur = clampNum(p.defaultDurationSec, 0.5, 22);
    const inf = clampNum(p.defaultPromptInfluence, 0, 1);
    presets.push({
      id,
      name: typeof p.name === 'string' && p.name.trim() ? comfyName(p.name.trim().slice(0, 100)) : id,
      provider,
      baseUrl,
      ...(dur !== undefined ? { defaultDurationSec: dur } : {}),
      ...(inf !== undefined ? { defaultPromptInfluence: inf } : {}),
      ...(typeof p.workflowJson === 'string' && p.workflowJson.trim()
        ? { workflowJson: p.workflowJson.slice(0, 200_000) }
        : {}),
    });
  }

  const finalPresets = presets.length > 0 ? presets : fallback.presets;
  const activeId =
    typeof obj.activePresetId === 'string' && finalPresets.some((p) => p.id === obj.activePresetId)
      ? obj.activePresetId
      : finalPresets[0].id;

  return {
    version: 1,
    activePresetId: activeId,
    presets: finalPresets,
  };
}

/** As it is stored. */
export function parseSfxGenConfig(raw: string | null): SfxGenConfig {
  try { return raw ? sanitizeSfxGenConfig(JSON.parse(raw)) : defaultSfxGenConfig(); } catch { return defaultSfxGenConfig(); }
}

export function loadSfxGenConfig(storage?: Pick<Storage, 'getItem'> | null): SfxGenConfig {
  const st = storage === undefined ? browserLocalStorage() : storage;
  try { return parseSfxGenConfig(st?.getItem(SFX_GEN_CONFIG_STORAGE_KEY) ?? null); } catch { return defaultSfxGenConfig(); }
}

export function saveSfxGenConfig(
  config: SfxGenConfig,
  storage?: Pick<Storage, 'setItem'> | null,
): SfxGenConfig {
  const clean = sanitizeSfxGenConfig(config);
  const st = storage === undefined ? browserLocalStorage() : storage;
  if (st) {
    try {
      st.setItem(SFX_GEN_CONFIG_STORAGE_KEY, JSON.stringify(clean));
    } catch {
      // ignore quota error
    }
  }
  return clean;
}

export function clearSfxGenConfig(storage?: Pick<Storage, 'removeItem'> | null): void {
  const st = storage === undefined ? browserLocalStorage() : storage;
  if (!st) return;
  try {
    st.removeItem(SFX_GEN_CONFIG_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}
