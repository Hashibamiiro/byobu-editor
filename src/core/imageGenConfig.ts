/**
 * Image Generation Provider Configuration (Phase 4.1a).
 *
 * - Supports Gemini Native (Nano Banana 3 / Gemini Image), OpenAI-compatible
 *   Images API, Local Stable Diffusion WebUI (Forge / Automatic1111), and
 *   External Assistant mode (Muse / Web ChatGPT / Web Gemini copy+D&D workflow).
 * - API keys are NEVER stored in localStorage config; they live strictly in
 *   the AES-GCM encrypted `secretVault` (`imggen:<presetId>`).
 */

import { browserLocalStorage } from './browserLocalStorage.ts';
import { COMFY_URL, comfyName, comfyUrl } from './comfy.ts';

export const IMAGE_GEN_CONFIG_STORAGE_KEY = 'byobu:imagegen:config:v1';

export type ImageGenProviderKind = 'gemini' | 'openai' | 'sdwebui' | 'comfyui' | 'novelai' | 'external';

export type ImageGenPreset = {
  id: string;
  name: string;
  provider: ImageGenProviderKind;
  baseUrl: string;
  model: string;
  defaultSize?: string;
  defaultStylePrompt?: string;
  promptPrefix?: string;
  promptSuffix?: string;
  defaultNegativePrompt?: string;
  workflowJson?: string;
  /** NovelAI V5 Full: the lighter model, which uses less of the allowance. */
  naiEconomy?: boolean;
};

export type ImageGenConfig = {
  version: 1;
  activePresetId: string;
  presets: ImageGenPreset[];
};

export function imageGenSecretId(presetId: string): string {
  return `imggen:${presetId}`;
}

export function isValidHttpUrl(raw: string): boolean {
  const s = raw.trim();
  if (!s) return false;
  try {
    const u = new URL(s);
    if (u.username || u.password) return false;
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

export function isValidImageGenEndpoint(raw: string): boolean {
  const s = raw.trim();
  if (!s) return false;
  if (isValidHttpUrl(s)) return true;
  // Allow same-origin Vite dev proxy paths like "/comfy" (no "//" or "..").
  return /^\/[a-zA-Z0-9._/-]*$/.test(s) && !s.includes('//') && !s.includes('..');
}

export function defaultImageGenPresets(): ImageGenPreset[] {
  return [
    {
      id: 'gemini_nanobanana',
      name: 'Gemini (Nano Banana 3 / Gemini Image)',
      provider: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      model: 'gemini-2.5-flash-image-preview',
      defaultSize: '3:4',
      defaultStylePrompt: 'anime visual novel illustration, clean lineart, high quality',
    },
    {
      id: 'openai_compat',
      name: 'OpenAI 互換 (gpt-image-1 / Proxy)',
      provider: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-image-1',
      defaultSize: '1024x1536',
      defaultStylePrompt: 'anime visual novel illustration, clean lineart, high quality',
    },
    {
      id: 'local_sdwebui',
      name: 'ローカル生成 (Forge / A1111 WebUI)',
      provider: 'sdwebui',
      baseUrl: 'http://127.0.0.1:7860',
      model: '',
      defaultSize: '832x1216',
      defaultStylePrompt: 'masterpiece, best quality, anime style',
      defaultNegativePrompt: 'lowres, bad anatomy, bad hands, text, error, watermark, blurry',
    },
    {
      id: 'external_assistant',
      name: '外部生成アシスタント (Muse / Web版向け)',
      provider: 'external',
      baseUrl: '',
      model: '',
      defaultSize: '3:4',
      defaultStylePrompt: 'アニメ調ビジュアルノベル立ち絵、高品質、統一された絵柄',
    },
    {
      id: 'local_comfyui',
      name: 'ローカル ComfyUI',
      provider: 'comfyui',
      baseUrl: COMFY_URL,
      model: '',
      defaultSize: '832x1216',
      defaultStylePrompt: 'masterpiece, best quality, anime style',
      defaultNegativePrompt: 'lowres, bad anatomy, bad hands, text, error, watermark, blurry',
      workflowJson: '',
    },
    {
      id: 'novelai_v45',
      name: 'NovelAI Diffusion',
      provider: 'novelai',
      baseUrl: 'https://image.novelai.net',
      model: 'nai-diffusion-4-5-full',
      defaultSize: '832x1216',
      defaultStylePrompt: 'masterpiece, best quality, very aesthetic, absurdres',
      defaultNegativePrompt: 'lowres, bad anatomy, bad hands, text, error, missing fingers, blurry, watermark',
    },
  ];
}

export function defaultImageGenConfig(): ImageGenConfig {
  const presets = defaultImageGenPresets();
  return {
    version: 1,
    activePresetId: presets[0].id,
    presets,
  };
}

export function sanitizeImageGenConfig(raw: unknown): ImageGenConfig {
  const fallback = defaultImageGenConfig();
  if (!raw || typeof raw !== 'object') return fallback;
  const obj = raw as Record<string, unknown>;
  const rawPresets = Array.isArray(obj.presets) ? obj.presets : [];
  const presets: ImageGenPreset[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < Math.min(rawPresets.length, 20); i++) {
    const p = rawPresets[i] as Record<string, unknown>;
    if (!p || typeof p !== 'object') continue;
    const id = typeof p.id === 'string' && p.id.trim() ? p.id.trim().slice(0, 64) : `img_preset_${i + 1}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const provider: ImageGenProviderKind =
      p.provider === 'gemini' ||
      p.provider === 'openai' ||
      p.provider === 'sdwebui' ||
      p.provider === 'comfyui' ||
      p.provider === 'novelai' ||
      p.provider === 'external'
        ? p.provider
        : 'gemini';
    const baseUrlRaw = typeof p.baseUrl === 'string' ? p.baseUrl.trim().replace(/\/+$/, '').slice(0, 300) : '';
    const baseUrl =
      provider === 'external'
        ? ''
        : provider === 'comfyui' || provider === 'novelai'
          ? isValidImageGenEndpoint(baseUrlRaw)
            ? provider === 'comfyui' ? comfyUrl(baseUrlRaw) : baseUrlRaw
            : ''
          : isValidHttpUrl(baseUrlRaw)
            ? baseUrlRaw
            : '';
    presets.push({
      id,
      name: typeof p.name === 'string' && p.name.trim() ? comfyName(p.name.trim().slice(0, 100)) : id,
      provider,
      baseUrl,
      model: typeof p.model === 'string' ? p.model.trim().slice(0, 120) : '',
      ...(typeof p.defaultSize === 'string' && p.defaultSize.trim() ? { defaultSize: p.defaultSize.trim().slice(0, 32) } : {}),
      ...(typeof p.defaultStylePrompt === 'string' && p.defaultStylePrompt.trim()
        ? { defaultStylePrompt: p.defaultStylePrompt.trim().slice(0, 1000) }
        : {}),
      ...(typeof p.promptPrefix === 'string' && p.promptPrefix.trim()
        ? { promptPrefix: p.promptPrefix.slice(0, 2000) }
        : {}),
      ...(typeof p.promptSuffix === 'string' && p.promptSuffix.trim()
        ? { promptSuffix: p.promptSuffix.slice(0, 2000) }
        : {}),
      ...(typeof p.defaultNegativePrompt === 'string' && p.defaultNegativePrompt.trim()
        ? { defaultNegativePrompt: p.defaultNegativePrompt.trim().slice(0, 1000) }
        : {}),
      ...(typeof p.workflowJson === 'string' && p.workflowJson.trim()
        ? { workflowJson: p.workflowJson.slice(0, 200_000) }
        : {}),
      ...(provider === 'novelai' && p.naiEconomy === true ? { naiEconomy: true } : {}),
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
export function parseImageGenConfig(raw: string | null): ImageGenConfig {
  try { return raw ? sanitizeImageGenConfig(JSON.parse(raw)) : defaultImageGenConfig(); } catch { return defaultImageGenConfig(); }
}

export function loadImageGenConfig(
  storage?: Pick<Storage, 'getItem'> | null,
): ImageGenConfig {
  const st = storage === undefined ? browserLocalStorage() : storage;
  try { return parseImageGenConfig(st?.getItem(IMAGE_GEN_CONFIG_STORAGE_KEY) ?? null); } catch { return defaultImageGenConfig(); }
}

export function saveImageGenConfig(
  config: ImageGenConfig,
  storage?: Pick<Storage, 'setItem'> | null,
): ImageGenConfig {
  const clean = sanitizeImageGenConfig(config);
  const st = storage === undefined ? browserLocalStorage() : storage;
  if (st) {
    try {
      st.setItem(IMAGE_GEN_CONFIG_STORAGE_KEY, JSON.stringify(clean));
    } catch {
      // ignore quota error
    }
  }
  return clean;
}

export function clearImageGenConfig(
  storage?: Pick<Storage, 'removeItem'> | null,
): void {
  const st = storage === undefined ? browserLocalStorage() : storage;
  if (!st) return;
  try {
    st.removeItem(IMAGE_GEN_CONFIG_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}
