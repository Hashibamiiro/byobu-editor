/**
 * Multi-Provider Image Generation Client & Canvas Post-Processing (Phase 4.1a).
 *
 * - Gemini Native (`generativelanguage.googleapis.com`, Nano Banana 3 / Gemini Image)
 *   with `x-goog-api-key` header (never leaks key in URL query strings) and optional
 *   reference image (`inlineData`) for consistent expression/outfit variations.
 * - OpenAI-compatible Images API (`/images/generations`).
 * - Local Stable Diffusion WebUI (Forge / Automatic1111 `/sdapi/v1/txt2img` & `img2img`).
 * - Browser Canvas edge flood-fill chroma-key (background transparency without punching
 *   holes in interior eyes/clothing) and PNG/WebP encoding.
 */

import { isNaiEconomy, NAI_ECONOMY_STEPS, naiReferenceFields, naiRequestModel, naiSourceBase64, prepareNaiReferences, type NaiPrepared, type NaiReference } from './naiImages.ts';
import { unzipSync } from 'fflate';
import { isValidHttpUrl, isValidImageGenEndpoint, type ImageGenPreset } from './imageGenConfig.ts';
import { comfyMissing, COMFY_NO_PROXY } from './comfy.ts';
import { reach } from './reach.ts';
import { imageMimeFromBytes } from './assetTrashModel.ts';
import { isLocalOrPrivateUrl } from './lnaPermission.ts';

export type ImageGenPurpose = 'standing' | 'expression' | 'background' | 'cg' | 'board';

export type ExpressionPreset = {
  key: string;
  labelJa: string;
  promptHint: string;
};

export const EXPRESSION_PRESETS: ReadonlyArray<ExpressionPreset> = [
  { key: 'happy', labelJa: '笑顔', promptHint: 'bright cheerful smile, happy eyes, joyful expression' },
  { key: 'smile', labelJa: '微笑み', promptHint: 'gentle warm smile, soft relaxed eyes' },
  { key: 'angry', labelJa: '怒り', promptHint: 'angry furrowed brows, sharp glare, upset expression' },
  { key: 'sad', labelJa: '悲しみ', promptHint: 'sad downcast eyes, slight frown, melancholic expression' },
  { key: 'surprised', labelJa: '驚き', promptHint: 'wide surprised eyes, slightly open mouth, startled expression' },
  { key: 'blush', labelJa: '照れ', promptHint: 'blushing cheeks, shy embarrassed expression, slightly averted gaze' },
  { key: 'serious', labelJa: '真剣', promptHint: 'serious determined expression, focused gaze' },
  { key: 'annoyed', labelJa: '呆れ', promptHint: 'exasperated expression, unimpressed eyes' },
  { key: 'troubled', labelJa: '困り顔', promptHint: 'troubled worried eyebrows, awkward uneasy smile' },
];

export type NaiCharacterInput = {
  caption: string;
  negative?: string;
  centers?: Array<{ x: number; y: number }>;
};

export const NAI_SAMPLERS: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'k_euler_ancestral', label: 'Euler Ancestral' },
  { id: 'k_euler', label: 'Euler' },
  { id: 'k_dpmpp_2s_ancestral', label: 'DPM++ 2S Ancestral' },
  { id: 'k_dpmpp_2m_sde', label: 'DPM++ 2M SDE' },
  { id: 'k_dpmpp_sde', label: 'DPM++ SDE' },
  { id: 'ddim_v3', label: 'DDIM' },
];

export type ImageGenRequest = {
  prompt: string;
  negativePrompt?: string;
  size?: string; // e.g. '1024x1536', '832x1216', '3:4', '16:9'
  referenceBlob?: Blob | null;
  denoisingStrength?: number; // for sdwebui img2img (0.1..0.95)
  seed?: number;
  comfyTimeoutMs?: number;
  comfyPollMs?: number;
  // NovelAI extended options
  naiCharacters?: ReadonlyArray<NaiCharacterInput>;
  naiUseCoords?: boolean;
  naiSteps?: number;
  naiScale?: number;
  naiCfgRescale?: number;
  naiSampler?: string;
  /** The lighter model of V5 Full. */
  naiEconomy?: boolean;
  /** For img2img; the picture itself is `referenceBlob`, its strength `denoisingStrength`. */
  naiNoise?: number;
  naiTransparent?: boolean;
  naiReferences?: ReadonlyArray<NaiReference>;
};

export function isDistilledFlux2Klein(model: string): boolean {
  return /klein/i.test(model ?? '');
}

export function snap64(n: number, min = 512, max = 1600): number {
  const clamped = Math.max(min, Math.min(max, Math.round(n)));
  return Math.max(min, Math.round(clamped / 64) * 64);
}

export function normalizeNovelAiDims(size?: string): { width: number; height: number } {
  const raw = parsePixelDimensions(size);
  return { width: snap64(raw.width), height: snap64(raw.height) };
}

/**
 * Opus V5 usage allowance, mirroring `usagelimit.Status` in NovelAI's
 * public image API schema (`GET /user/subscription` -> `usage`).
 * - percent: remaining allowance percentage, documented range 0-100+
 * - purchasedPercent: extra percentage from Opus Usage Boosts, range 0-400
 * - isNegative: true means the allowance is currently unavailable
 * - timeUntilNextPercent: seconds until the next +1%; 0 while refilled is
 *   paused above the cap. Missing fields stay null instead of being invented.
 */
export type NovelAiUsageStatus = {
  percent: number;
  purchasedPercent: number | null;
  isNegative: boolean | null;
  timeUntilNextPercent: number | null;
};

/**
 * Parsed `/user/subscription` response. Missing fields are null, never 0:
 * the API can omit optional fields such as `usage`, and a missing Anlas
 * balance must not be displayed as a real zero balance.
 */
export type NovelAiSubscriptionInfo = {
  tier: number | null;
  active: boolean | null;
  expiresAt: number | null;
  isGracePeriod: boolean | null;
  fixedAnlas: number | null;
  purchasedAnlas: number | null;
  totalAnlas: number | null;
  /** True only when the subscription is active and tier >= 3 (Opus). */
  opusUnlimited: boolean;
  /**
   * Legacy display field kept for compatibility. It now reflects the real
   * `usage.percent` only; absent usage stays null (never a fabricated 100).
   */
  opusRemainingPct: number | null;
  usage: NovelAiUsageStatus | null;
  /** Local epoch milliseconds when this snapshot was received. */
  fetchedAt: number;
};

export const NAI_URL = 'https://image.novelai.net';
const NAI_NO_PROXY = 'この環境では、エンドポイント /nai を使えません。エンドポイント URL を https://image.novelai.net に変えてください。';

export function resolveNovelAiApiBase(imageBaseUrl: string): string {
  const clean = imageBaseUrl.trim().replace(/\/+$/, '');
  // /user/subscription is served by the image host, not the general API.
  if (clean === '/nai-api') return '/nai';
  return clean;
}

/** True for NovelAI Diffusion V5 model ids (V5 Full / Full Medium / Curated). */
export function isNovelAiV5Model(model: string): boolean {
  return /^nai-diffusion-5/i.test((model ?? '').trim());
}

/**
 * Partial heuristic for the Opus Anlas-free conditions (single image, no
 * reference, normal resolution up to ~1024x1024, up to 28 steps). This is a
 * UI reference only: NovelAI's FAQ does not guarantee free generations, and
 * V5 Opus generations also draw from the separate `usage` allowance.
 */
export function isNovelAiOpusFreeEligible(width: number, height: number, steps: number): boolean {
  const w = snap64(width);
  const h = snap64(height);
  const s = Math.max(1, Math.min(50, Math.round(steps)));
  return w * h <= 1024 * 1024 && s <= 28;
}

function finiteNumberOrNull(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function parseNovelAiUsageStatus(raw: unknown): NovelAiUsageStatus | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const percent = finiteNumberOrNull(obj.percent);
  // `percent` is required by the official usagelimit.Status schema. Without
  // it we cannot show a meaningful bar, so report "unknown" rather than 0/100.
  if (percent === null) return null;
  const purchasedPercent = finiteNumberOrNull(obj.purchasedPercent);
  const isNegative = typeof obj.isNegative === 'boolean' ? obj.isNegative : null;
  const time = finiteNumberOrNull(obj.timeUntilNextPercent);
  return {
    percent,
    purchasedPercent,
    isNegative,
    timeUntilNextPercent: time === null ? null : Math.max(0, time),
  };
}

export function parseNovelAiSubscriptionResponse(
  raw: unknown,
  fetchedAt: number = Date.now(),
): NovelAiSubscriptionInfo {
  const json =
    raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const tier = finiteNumberOrNull(json.tier);
  const active = typeof json.active === 'boolean' ? json.active : null;
  const expiresAt = finiteNumberOrNull(json.expiresAt);
  const isGracePeriod = typeof json.isGracePeriod === 'boolean' ? json.isGracePeriod : null;
  const stepsLeftRaw = json.trainingStepsLeft;
  const stepsLeft =
    stepsLeftRaw && typeof stepsLeftRaw === 'object' && !Array.isArray(stepsLeftRaw)
      ? (stepsLeftRaw as Record<string, unknown>)
      : null;
  const fixedAnlas = stepsLeft ? finiteNumberOrNull(stepsLeft.fixedTrainingStepsLeft) : null;
  const purchasedAnlas = stepsLeft ? finiteNumberOrNull(stepsLeft.purchasedTrainingSteps) : null;
  const totalAnlas =
    fixedAnlas !== null && purchasedAnlas !== null ? fixedAnlas + purchasedAnlas : null;
  const usage = parseNovelAiUsageStatus(json.usage);
  const opusUnlimited = active === true && tier !== null && tier >= 3;
  return {
    tier,
    active,
    expiresAt,
    isGracePeriod,
    fixedAnlas,
    purchasedAnlas,
    totalAnlas,
    opusUnlimited,
    opusRemainingPct: usage ? usage.percent : null,
    usage,
    fetchedAt: Number.isFinite(fetchedAt) ? fetchedAt : Date.now(),
  };
}

export async function fetchNovelAiSubscription(
  imageBaseUrl: string,
  apiKey: string,
  signal?: AbortSignal,
): Promise<NovelAiSubscriptionInfo> {
  if (!apiKey.trim()) {
    throw Error('NovelAI Persistent API Token が未登録です。');
  }
  if (!isValidImageGenEndpoint(imageBaseUrl)) {
    throw Error('NovelAI エンドポイント（例: /nai または https://image.novelai.net）を設定してください。');
  }
  const apiBase = resolveNovelAiApiBase(imageBaseUrl);
  if (!isValidImageGenEndpoint(apiBase)) {
    throw Error('NovelAI API エンドポイントが不正です。');
  }
  const url = `${apiBase}/user/subscription`;
  if (!apiBase.startsWith('/')) {
    assertSafeApiKeyTransport(url, apiKey);
  }
  const res = await reach(url, {
    method: 'GET',
    credentials: 'omit',
    headers: {
      Authorization: `Bearer ${apiKey.trim()}`,
    },
    signal,
  });
  if (!res.ok) {
    throw Error(`NovelAI サブスクリプション情報の取得に失敗しました (${res.status})。`);
  }
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    throw Error('NovelAI サブスクリプション情報の応答を解析できませんでした。');
  }
  return parseNovelAiSubscriptionResponse(json, Date.now());
}

export function buildNovelAiPayload(params: {
  model: string;
  prompt: string;
  negativePrompt: string;
  width: number;
  height: number;
  seed: number;
  characters?: ReadonlyArray<NaiCharacterInput>;
  useCoords?: boolean;
  steps?: number;
  scale?: number;
  cfgRescale?: number;
  sampler?: string;
  source?: { base64: string; strength: number; noise: number };
  references?: ReadonlyArray<NaiPrepared>;
  /** V5 only: the picture is to have no background. */
  transparent?: boolean;
}): Record<string, unknown> {
  const model = params.model.trim() || 'nai-diffusion-4-5-full';
  const width = snap64(params.width);
  const height = snap64(params.height);
  // NovelAI accepts uint32 seeds (0 .. 4_294_967_295) without modulo truncation.
  const rawSeed = Math.trunc(params.seed);
  const seed = Number.isFinite(rawSeed) ? Math.max(0, Math.min(4_294_967_295, Math.abs(rawSeed))) : 0;
  // The lighter model has its own number of steps and one sampler, and takes neither a rescale nor undesired content.
  const economy = isNaiEconomy(model);
  const steps = economy ? NAI_ECONOMY_STEPS : Math.max(1, Math.min(50, Math.round(params.steps ?? 28)));
  const scale = Math.round(Math.max(1, Math.min(20, params.scale ?? 5.5)) * 10) / 10;
  const cfgRescale = economy ? 0 : Math.round(Math.max(0, Math.min(1, params.cfgRescale ?? 0)) * 100) / 100;
  const sampler = economy ? 'k_euler_ancestral' : (params.sampler || 'k_euler_ancestral').trim() || 'k_euler_ancestral';
  const undesired = economy ? '' : params.negativePrompt;
  const useCoords = !!params.useCoords;
  const isV5 = /^nai-diffusion-5/i.test(model);
  const isV4OrNewer = /^nai-diffusion-(4|5)/i.test(model);
  const activeChars = (params.characters ?? [])
    .slice(0, 6)
    .filter((c) => c && (c.caption.trim() || (c.negative ?? '').trim()));

  const posCharCaptions = activeChars.map((c) => ({
    char_caption: c.caption.trim(),
    centers:
      useCoords && Array.isArray(c.centers) && c.centers.length > 0
        ? c.centers.map((pt) => ({
            x: Math.round(Math.max(0, Math.min(1, pt.x)) * 100) / 100,
            y: Math.round(Math.max(0, Math.min(1, pt.y)) * 100) / 100,
          }))
        : [{ x: 0.5, y: 0.5 }],
  }));
  const negCharCaptions = activeChars.map((c) => ({
    char_caption: economy ? '' : (c.negative ?? '').trim(),
    centers:
      useCoords && Array.isArray(c.centers) && c.centers.length > 0
        ? c.centers.map((pt) => ({
            x: Math.round(Math.max(0, Math.min(1, pt.x)) * 100) / 100,
            y: Math.round(Math.max(0, Math.min(1, pt.y)) * 100) / 100,
          }))
        : [{ x: 0.5, y: 0.5 }],
  }));

  const parameters: Record<string, unknown> = {
    params_version: isV5 ? 4 : isV4OrNewer ? 3 : 1,
    width,
    height,
    scale,
    sampler,
    steps,
    n_samples: 1,
    ucPreset: 0,
    qualityToggle: true,
    cfg_rescale: cfgRescale,
    seed,
    negative_prompt: undesired,
    ...(isV4OrNewer
      ? {
          v4_prompt: {
            caption: { base_caption: params.prompt, char_captions: posCharCaptions },
            use_coords: useCoords,
            use_order: true,
          },
          v4_negative_prompt: {
            caption: { base_caption: undesired, char_captions: negCharCaptions },
          },
          noise_schedule: 'karras',
        }
      : {
          sm: false,
          sm_dyn: false,
        }),
    ...(params.source
      ? {
          image: params.source.base64,
          strength: Math.round(Math.max(0.01, Math.min(0.99, params.source.strength)) * 100) / 100,
          noise: Math.round(Math.max(0, Math.min(0.99, params.source.noise)) * 100) / 100,
          extra_noise_seed: Math.max(1, Math.min(4_294_967_288, seed)),
          color_correct: true,
        }
      : {}),
    ...(isV5 && params.transparent ? { straight_alpha: true, tag_hint_transparent_background: true } : {}),
    ...naiReferenceFields(params.references ?? [], model),
  };
  return {
    input: params.prompt,
    model,
    action: params.source ? 'img2img' : 'generate',
    parameters,
  };
}

function escapeJsonStringContent(value: string): string {
  return JSON.stringify(value).slice(1, -1);
}

export function buildComfyWorkflow(
  templateJson: string,
  vars: {
    prompt: string;
    negative: string;
    width: number;
    height: number;
    seed: number;
    image?: string;
  },
): Record<string, unknown> {
  const raw = templateJson.trim();
  if (!raw) {
    throw Error('ComfyUI API形式ワークフロー(JSON)を「接続先・APIキー」タブで設定してください。');
  }
  const map: Record<string, string> = {
    prompt: escapeJsonStringContent(vars.prompt),
    negative: escapeJsonStringContent(vars.negative),
    width: String(Math.round(vars.width)),
    height: String(Math.round(vars.height)),
    seed: String(Math.trunc(vars.seed)),
    image: escapeJsonStringContent(vars.image ?? ''),
  };
  const replaced = raw.replace(
    /\{\{(prompt|negative|width|height|seed|image)\}\}/g,
    (_, key: string) => map[key] ?? '',
  );
  let parsed: unknown;
  try {
    parsed = JSON.parse(replaced);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw Error(`ComfyUI ワークフロー JSON の解析に失敗しました: ${msg}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw Error('ComfyUI ワークフロー JSON はオブジェクト形式（API形式）である必要があります。');
  }
  return parsed as Record<string, unknown>;
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException('Aborted', 'AbortError'));
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export type ImageGenResult = {
  blob: Blob;
  mime: string;
  revisedText?: string;
  elapsedMs: number;
};

export function buildImagePrompt(params: {
  purpose: ImageGenPurpose;
  subject: string;
  stylePrompt?: string;
  transparentBgHint?: boolean;
}): string {
  const parts: string[] = [];
  if (params.stylePrompt?.trim()) parts.push(params.stylePrompt.trim());
  if (params.purpose === 'standing') {
    parts.push('single character standing portrait, upper body to thighs, facing viewer, visual novel sprite');
    if (params.transparentBgHint) {
      parts.push('plain solid uniform white background, no scenery, no shadows on background');
    }
  } else if (params.purpose === 'background') {
    parts.push('visual novel background art, atmospheric lighting, no characters, wide scenic composition');
  } else if (params.purpose === 'cg') {
    parts.push('visual novel event CG illustration, cinematic lighting, expressive composition');
  } else if (params.purpose === 'board') {
    parts.push('clean illustrated map or game UI card art, clear readable details');
  }
  if (params.subject.trim()) parts.push(params.subject.trim());
  return parts.join(', ');
}

export function buildExpressionPrompt(params: {
  characterName: string;
  expressionLabelJa: string;
  expressionHint: string;
  stylePrompt?: string;
  extraNotes?: string;
}): string {
  const lines = [
    `Keep the exact same character (${params.characterName}), hairstyle, outfit, pose, camera framing, lighting, art style, and plain background from the reference image.`,
    `Change ONLY the facial expression to: ${params.expressionLabelJa} (${params.expressionHint}).`,
    'Do not alter clothing, body proportions, or background.',
  ];
  if (params.extraNotes?.trim()) lines.push(params.extraNotes.trim());
  if (params.stylePrompt?.trim()) lines.push(`Style: ${params.stylePrompt.trim()}`);
  return lines.join('\n');
}

export function parsePixelDimensions(size?: string): { width: number; height: number } {
  const s = (size || '').trim();
  const wh = /^(\d{3,4})\s*[xX×]\s*(\d{3,4})$/.exec(s);
  if (wh) {
    return {
      width: Math.max(256, Math.min(2048, Number(wh[1]))),
      height: Math.max(256, Math.min(2048, Number(wh[2]))),
    };
  }
  if (s === '16:9') return { width: 1280, height: 720 };
  if (s === '4:3') return { width: 1024, height: 768 };
  if (s === '1:1') return { width: 1024, height: 1024 };
  if (s === '9:16') return { width: 720, height: 1280 };
  return { width: 832, height: 1216 }; // default 3:4 portrait
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < buf.length; i += chunk) {
    binary += String.fromCharCode(...buf.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToUint8Array(b64: string): Uint8Array {
  const clean = b64.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
  const binary = atob(clean);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function assertSafeApiKeyTransport(endpointUrl: string, apiKey: string): void {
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

function bytesToValidatedImageBlob(bytes: Uint8Array, _declaredMime?: string): { blob: Blob; mime: string } {
  const detected = imageMimeFromBytes(bytes.subarray(0, 512));
  if (!detected) {
    throw Error('生成されたデータが有効な画像形式（PNG/JPEG/WebP/AVIF）ではありませんでした。');
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return { blob: new Blob([copy.buffer], { type: detected }), mime: detected };
}

export async function generateImage(
  preset: ImageGenPreset,
  apiKey: string,
  req: ImageGenRequest,
  signal?: AbortSignal,
): Promise<ImageGenResult> {
  const started = Date.now();
  const prompt = req.prompt.trim();
  if (!prompt) throw Error('プロンプトを入力してください。');
  if (preset.provider === 'external') {
    throw Error('外部生成アシスタントモードではプロンプトをコピーして外部サービスで生成し、画像をドロップしてください。');
  }
  const baseUrl = preset.baseUrl.trim().replace(/\/+$/, '');
  const validEndpoint =
    preset.provider === 'comfyui' || preset.provider === 'novelai'
      ? isValidImageGenEndpoint(baseUrl)
      : isValidHttpUrl(baseUrl);
  if (!validEndpoint) {
    throw Error(
      preset.provider === 'comfyui'
        ? 'ComfyUI エンドポイント（例: /comfy または http://127.0.0.1:8188）を設定してください。'
        : preset.provider === 'novelai'
          ? 'NovelAI エンドポイント（例: /nai または https://image.novelai.net）を設定してください。'
          : '接続先エンドポイント URL（http:// または https://）を設定してください。',
    );
  }

  if (preset.provider === 'gemini') {
    if (!apiKey.trim()) throw Error('Gemini API キーを「接続先・APIキー」タブで設定してください。');
    const model = preset.model.trim() || 'gemini-2.5-flash-image-preview';
    const url = `${baseUrl}/models/${encodeURIComponent(model)}:generateContent`;
    assertSafeApiKeyTransport(url, apiKey);
    const parts: Array<Record<string, unknown>> = [];
    if (req.referenceBlob) {
      const b64 = await blobToBase64(req.referenceBlob);
      parts.push({
        inlineData: {
          mimeType: req.referenceBlob.type || 'image/png',
          data: b64,
        },
      });
    }
    parts.push({ text: prompt });

    const aspectMatch = /^\d+:\d+$/.test((req.size ?? '').trim()) ? (req.size ?? '').trim() : '';
    const res = await reach(url, {
      method: 'POST',
      credentials: 'omit',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey.trim(),
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig: {
          responseModalities: ['IMAGE', 'TEXT'],
          ...(aspectMatch ? { imageConfig: { aspectRatio: aspectMatch } } : {}),
        },
      }),
      signal,
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw Error(`Gemini 画像生成エラー (${res.status}): ${detail.slice(0, 200) || res.statusText}`);
    }
    const json = (await res.json()) as any;
    const outParts: any[] = json?.candidates?.[0]?.content?.parts ?? [];
    let imgData = '';
    let imgMime = '';
    let textNote = '';
    for (const p of outParts) {
      const inline = p?.inlineData ?? p?.inline_data;
      if (inline?.data && !imgData) {
        imgData = String(inline.data);
        imgMime = String(inline.mimeType ?? inline.mime_type ?? 'image/png');
      }
      if (typeof p?.text === 'string' && p.text.trim()) {
        textNote += (textNote ? '\n' : '') + p.text.trim();
      }
    }
    if (!imgData) {
      throw Error(
        textNote
          ? `画像が返されませんでした（モデル応答: ${textNote.slice(0, 160)}）`
          : 'Gemini から画像データが返されませんでした。モデル名やプロンプトをご確認ください。',
      );
    }
    const validated = bytesToValidatedImageBlob(base64ToUint8Array(imgData), imgMime);
    return { ...validated, ...(textNote ? { revisedText: textNote } : {}), elapsedMs: Date.now() - started };
  }

  if (preset.provider === 'openai') {
    if (!apiKey.trim()) throw Error('OpenAI 互換 API キーを「接続先・APIキー」タブで設定してください。');
    const url = `${baseUrl}/images/generations`;
    assertSafeApiKeyTransport(url, apiKey);
    const model = preset.model.trim() || 'gpt-image-1';
    const body: Record<string, unknown> = {
      model,
      prompt,
      n: 1,
    };
    // GPT Image models reject response_format='b64_json' with 400 and return b64_json by default.
    if (!/(?:^|\/)(gpt-image|chatgpt-image)/i.test(model)) {
      body.response_format = 'b64_json';
    }
    if (req.size && /^\d+x\d+$/i.test(req.size.trim())) {
      body.size = req.size.trim();
    }
    const res = await reach(url, {
      method: 'POST',
      credentials: 'omit',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey.trim()}`,
      },
      body: JSON.stringify(body),
      signal,
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw Error(`OpenAI 互換画像生成エラー (${res.status}): ${detail.slice(0, 200) || res.statusText}`);
    }
    const json = (await res.json()) as any;
    const first = json?.data?.[0];
    if (first?.b64_json) {
      const validated = bytesToValidatedImageBlob(base64ToUint8Array(String(first.b64_json)), 'image/png');
      return {
        ...validated,
        ...(typeof first.revised_prompt === 'string' ? { revisedText: first.revised_prompt } : {}),
        elapsedMs: Date.now() - started,
      };
    }
    if (typeof first?.url === 'string' && isValidHttpUrl(first.url)) {
      const imgRes = await reach(first.url, { credentials: 'omit', signal });
      if (!imgRes.ok) throw Error(`生成画像の取得に失敗しました (${imgRes.status})。`);
      const arr = new Uint8Array(await imgRes.arrayBuffer());
      const validated = bytesToValidatedImageBlob(arr, imgRes.headers.get('content-type') || undefined);
      return { ...validated, elapsedMs: Date.now() - started };
    }
    throw Error('画像生成 API から画像データが返されませんでした。');
  }

  if (preset.provider === 'sdwebui') {
    const dims = parsePixelDimensions(req.size || preset.defaultSize);
    const isImg2Img = !!req.referenceBlob;
    const url = `${baseUrl}/sdapi/v1/${isImg2Img ? 'img2img' : 'txt2img'}`;
    const distilled = isDistilledFlux2Klein(preset.model);
    const payload: Record<string, unknown> = {
      prompt,
      negative_prompt: req.negativePrompt ?? preset.defaultNegativePrompt ?? '',
      width: dims.width,
      height: dims.height,
      steps: distilled ? 4 : 24,
      cfg_scale: distilled ? 1 : 7,
    };
    if (isImg2Img && req.referenceBlob) {
      payload.init_images = [await blobToBase64(req.referenceBlob)];
      payload.denoising_strength = Math.max(0.1, Math.min(0.95, req.denoisingStrength ?? 0.45));
    }
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey.trim()) {
      assertSafeApiKeyTransport(url, apiKey);
      headers.Authorization = `Bearer ${apiKey.trim()}`;
    }
    const res = await reach(url, {
      method: 'POST',
      credentials: 'omit',
      headers,
      body: JSON.stringify(payload),
      signal,
    }, { server: 'sdwebui' });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw Error(`ローカル WebUI 生成エラー (${res.status}): ${detail.slice(0, 200) || res.statusText}`);
    }
    const json = (await res.json()) as any;
    const first = Array.isArray(json?.images) ? json.images[0] : '';
    if (typeof first !== 'string' || !first) {
      throw Error('ローカル WebUI から画像データが返されませんでした。');
    }
    const validated = bytesToValidatedImageBlob(base64ToUint8Array(first), 'image/png');
    return { ...validated, elapsedMs: Date.now() - started };
  }

  if (preset.provider === 'novelai') {
    if (!apiKey.trim()) {
      throw Error('NovelAI Persistent API Token を「接続先・APIキー」タブで設定してください。');
    }
    const url = baseUrl.endsWith('/ai/generate-image') ? baseUrl : `${baseUrl}/ai/generate-image`;
    if (!baseUrl.startsWith('/')) {
      assertSafeApiKeyTransport(url, apiKey);
    }
    const dims = parsePixelDimensions(req.size || preset.defaultSize);
    const seed =
      typeof req.seed === 'number' && Number.isFinite(req.seed)
        ? Math.trunc(req.seed)
        : Math.floor(Math.random() * 2_147_483_647);
    const references = req.naiReferences ?? [];
    const model = naiRequestModel(preset.model.trim() || 'nai-diffusion-4-5-full', !!req.naiEconomy, references.length);
    const target = { width: snap64(dims.width), height: snap64(dims.height) }, transparent = !!req.naiTransparent && isNovelAiV5Model(model);
    const source = req.referenceBlob
      ? { base64: await naiSourceBase64(req.referenceBlob, target.width, target.height, transparent), strength: req.denoisingStrength ?? 0.7, noise: req.naiNoise ?? 0 }
      : undefined;
    const prepared = await prepareNaiReferences(references, model);
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const payload = buildNovelAiPayload({
      model,
      source,
      references: prepared,
      transparent,
      prompt,
      negativePrompt: req.negativePrompt ?? preset.defaultNegativePrompt ?? '',
      width: dims.width,
      height: dims.height,
      seed,
      characters: req.naiCharacters,
      useCoords: req.naiUseCoords,
      steps: req.naiSteps,
      scale: req.naiScale,
      cfgRescale: req.naiCfgRescale,
      sampler: req.naiSampler,
    });
    const res = await reach(url, {
      method: 'POST',
      credentials: 'omit',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/x-zip-compressed',
        Authorization: `Bearer ${apiKey.trim()}`,
      },
      body: JSON.stringify(payload),
      signal,
    });
    // Without the development server the path is just a page that is not there.
    const noProxy = baseUrl === '/nai' && ([404, 405, 501].includes(res.status) || /text\/html/.test(res.headers.get('content-type') ?? ''));
    if (!res.ok || noProxy) {
      const detail = await res.text().catch(() => '');
      if (noProxy) throw Error(NAI_NO_PROXY);
      throw Error(`NovelAI 画像生成エラー (${res.status}): ${detail.slice(0, 200) || res.statusText}`);
    }
    const rawZip = new Uint8Array(await res.arrayBuffer());
    const MAX_ZIP_BYTES = 64 * 1024 * 1024;
    const MAX_ZIP_ENTRIES = 16;
    if (rawZip.byteLength > MAX_ZIP_BYTES) {
      throw Error('NovelAI 応答サイズが大きすぎます（上限 64MB）。');
    }
    let files: Record<string, Uint8Array>;
    let acceptedEntries = 0;
    let totalEstimatedBytes = 0;
    try {
      files = unzipSync(rawZip, {
        filter: (file) => {
          if (acceptedEntries >= MAX_ZIP_ENTRIES) return false;
          if (file.originalSize > MAX_ZIP_BYTES || totalEstimatedBytes + file.originalSize > MAX_ZIP_BYTES) {
            return false;
          }
          acceptedEntries++;
          totalEstimatedBytes += file.originalSize;
          return true;
        },
      });
    } catch {
      // Fallback: some custom proxies return raw PNG/WebP directly instead of ZIP
      const direct = bytesToValidatedImageBlob(rawZip);
      return { ...direct, elapsedMs: Date.now() - started };
    }
    const entries = Object.entries(files);
    let totalActualBytes = 0;
    let pickedBytes: Uint8Array | null = null;
    for (const [, bytes] of entries) {
      if (!bytes || bytes.byteLength === 0) continue;
      totalActualBytes += bytes.byteLength;
      if (totalActualBytes > MAX_ZIP_BYTES) {
        throw Error('NovelAI ZIP 応答の展開サイズが上限（64MB）を超えました。');
      }
      if (!pickedBytes && imageMimeFromBytes(bytes.subarray(0, 512))) {
        pickedBytes = bytes;
      }
    }
    if (!pickedBytes) {
      throw Error('NovelAI の ZIP 応答から有効な画像形式（PNG/JPEG/WebP/AVIF）を展開できませんでした。');
    }
    const validated = bytesToValidatedImageBlob(pickedBytes);
    return { ...validated, elapsedMs: Date.now() - started };
  }

  if (preset.provider === 'comfyui') {
    const dims = parsePixelDimensions(req.size || preset.defaultSize);
    const template = preset.workflowJson ?? '';
    const timeoutMs = Math.max(1000, req.comfyTimeoutMs ?? 180_000);
    const pollMs = Math.max(1, req.comfyPollMs ?? 800);
    const deadline = Date.now() + timeoutMs;

    const ac = new AbortController();
    const onOuterAbort = () => ac.abort();
    if (signal?.aborted) ac.abort();
    else signal?.addEventListener('abort', onOuterAbort, { once: true });
    const timeoutTimer = setTimeout(() => ac.abort(), timeoutMs);

    try {
      let uploadedImageName = '';
      if (req.referenceBlob && template.includes('{{image}}')) {
        const fd = new FormData();
        const ext =
          req.referenceBlob.type === 'image/webp'
            ? 'webp'
            : req.referenceBlob.type === 'image/jpeg'
              ? 'jpg'
              : req.referenceBlob.type === 'image/avif'
                ? 'avif'
                : 'png';
        fd.append('image', req.referenceBlob, `byobu_ref_${Date.now()}.${ext}`);
        const upRes = await reach(`${baseUrl}/upload/image`, {
          method: 'POST',
          credentials: 'omit',
          body: fd,
          signal: ac.signal,
        }, { server: 'comfyui' });
        if (comfyMissing(baseUrl, upRes)) throw Error(COMFY_NO_PROXY);
        if (!upRes.ok) {
          const detail = await upRes.text().catch(() => '');
          throw Error(`ComfyUI 参照画像アップロードエラー (${upRes.status}): ${detail.slice(0, 200) || upRes.statusText}`);
        }
        const upJson = (await upRes.json()) as any;
        uploadedImageName = typeof upJson?.name === 'string' ? upJson.name : '';
      }

      const seed =
        typeof req.seed === 'number' && Number.isFinite(req.seed)
          ? Math.trunc(req.seed)
          : Math.floor(Math.random() * 2_147_483_647);

      const workflow = buildComfyWorkflow(template, {
        prompt,
        negative: req.negativePrompt ?? preset.defaultNegativePrompt ?? '',
        width: dims.width,
        height: dims.height,
        seed,
        image: uploadedImageName,
      });

      const clientId =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `byobu-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

      const promptRes = await reach(`${baseUrl}/prompt`, {
        method: 'POST',
        credentials: 'omit',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: workflow, client_id: clientId }),
        signal: ac.signal,
      }, { server: 'comfyui' });
      if (comfyMissing(baseUrl, promptRes)) throw Error(COMFY_NO_PROXY);
      if (!promptRes.ok) {
        const detail = await promptRes.text().catch(() => '');
        throw Error(`ComfyUI /prompt エラー (${promptRes.status}): ${detail.slice(0, 200) || promptRes.statusText}`);
      }
      const promptJson = (await promptRes.json()) as any;
      const promptId = typeof promptJson?.prompt_id === 'string' ? promptJson.prompt_id : '';
      if (!promptId) {
        throw Error('ComfyUI から prompt_id が返されませんでした。ワークフロー JSON をご確認ください。');
      }

      let foundImage: { filename: string; subfolder: string; type: string } | null = null;
      while (!foundImage) {
        if (ac.signal.aborted) {
          if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
          throw Error('ComfyUI の生成がタイムアウトしました。');
        }
        if (Date.now() > deadline) {
          throw Error('ComfyUI の生成がタイムアウトしました。');
        }

        const histRes = await reach(`${baseUrl}/history/${encodeURIComponent(promptId)}`, {
          method: 'GET',
          credentials: 'omit',
          signal: ac.signal,
        }, { server: 'comfyui' });
        if (!histRes.ok) {
          const detail = await histRes.text().catch(() => '');
          throw Error(`ComfyUI /history エラー (${histRes.status}): ${detail.slice(0, 200) || histRes.statusText}`);
        }
        const histJson = (await histRes.json()) as Record<string, any>;
        const entry = histJson?.[promptId];
        if (entry && typeof entry === 'object') {
          if (entry.status?.status_str === 'error') {
            throw Error('ComfyUI のワークフロー実行がエラーで終了しました。');
          }
          const outputs = entry.outputs && typeof entry.outputs === 'object' ? Object.values<any>(entry.outputs) : [];
          for (const nodeOut of outputs) {
            const imgs = Array.isArray(nodeOut?.images) ? nodeOut.images : [];
            const firstImg = imgs.find((im: any) => im && typeof im.filename === 'string' && im.filename);
            if (firstImg) {
              foundImage = {
                filename: String(firstImg.filename),
                subfolder: typeof firstImg.subfolder === 'string' ? firstImg.subfolder : '',
                type: typeof firstImg.type === 'string' && firstImg.type ? firstImg.type : 'output',
              };
              break;
            }
          }
          if (!foundImage && entry.status?.completed === true) {
            throw Error('ComfyUI の生成は完了しましたが、出力画像が見つかりませんでした（SaveImage ノードをご確認ください）。');
          }
        }
        if (!foundImage) {
          await sleepWithAbort(pollMs, ac.signal);
        }
      }

      const viewParams = new URLSearchParams({
        filename: foundImage.filename,
        subfolder: foundImage.subfolder,
        type: foundImage.type,
      });
      const viewRes = await reach(`${baseUrl}/view?${viewParams.toString()}`, {
        method: 'GET',
        credentials: 'omit',
        signal: ac.signal,
      }, { server: 'comfyui' });
      if (!viewRes.ok) {
        const detail = await viewRes.text().catch(() => '');
        throw Error(`ComfyUI /view 取得エラー (${viewRes.status}): ${detail.slice(0, 200) || viewRes.statusText}`);
      }
      const arr = new Uint8Array(await viewRes.arrayBuffer());
      const validated = bytesToValidatedImageBlob(arr, viewRes.headers.get('content-type') || undefined);
      return { ...validated, elapsedMs: Date.now() - started };
    } catch (e) {
      if (ac.signal.aborted && !signal?.aborted) {
        throw Error('ComfyUI の生成がタイムアウトしました。');
      }
      throw e;
    } finally {
      clearTimeout(timeoutTimer);
      signal?.removeEventListener('abort', onOuterAbort);
    }
  }

  throw Error(`未対応のプロバイダです: ${String(preset.provider)}`);
}

/**
 * Edge flood-fill background removal (chroma-key from image corners).
 * Removes only exterior pixels connected to the 4 corners within `tolerance` (0..120),
 * preserving interior eyes and white clothing. Returns a transparent PNG Blob.
 */
export async function removeOuterBackground(blob: Blob, tolerance = 32): Promise<Blob> {
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') {
    return blob;
  }
  const bmp = await createImageBitmap(blob);
  const w = bmp.width;
  const h = bmp.height;
  if (!w || !h || w * h > 16_000_000) {
    bmp.close();
    throw Error('透過処理の対象サイズ（最大 1600万画素）を超えています。');
  }
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bmp.close();
    return blob;
  }
  ctx.drawImage(bmp, 0, 0);
  bmp.close();

  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;

  // Sample average RGB from 4 corners
  const corners = [
    0,
    (w - 1) * 4,
    (h - 1) * w * 4,
    ((h - 1) * w + (w - 1)) * 4,
  ];
  let br = 0, bg = 0, bb = 0;
  for (const off of corners) {
    br += d[off];
    bg += d[off + 1];
    bb += d[off + 2];
  }
  br = Math.round(br / 4);
  bg = Math.round(bg / 4);
  bb = Math.round(bb / 4);

  const tolSq = tolerance * tolerance * 3;
  const softTolSq = (tolerance + 14) * (tolerance + 14) * 3;
  const visited = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;

  const tryPush = (x: number, y: number) => {
    const idx = y * w + x;
    if (visited[idx]) return;
    const off = idx * 4;
    const dr = d[off] - br;
    const dg = d[off + 1] - bg;
    const db = d[off + 2] - bb;
    if (dr * dr + dg * dg + db * db <= tolSq) {
      visited[idx] = 1;
      queue[tail++] = idx;
    }
  };

  for (let x = 0; x < w; x++) {
    tryPush(x, 0);
    tryPush(x, h - 1);
  }
  for (let y = 1; y < h - 1; y++) {
    tryPush(0, y);
    tryPush(w - 1, y);
  }

  while (head < tail) {
    const idx = queue[head++];
    const x = idx % w;
    const y = (idx - x) / w;
    d[idx * 4 + 3] = 0;
    if (x > 0) tryPush(x - 1, y);
    if (x + 1 < w) tryPush(x + 1, y);
    if (y > 0) tryPush(x, y - 1);
    if (y + 1 < h) tryPush(x, y + 1);
  }

  // Light feathering on 1px boundary pixels to avoid harsh halo
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      if (visited[idx]) continue;
      if (visited[idx - 1] || visited[idx + 1] || visited[idx - w] || visited[idx + w]) {
        const off = idx * 4;
        const dr = d[off] - br;
        const dg = d[off + 1] - bg;
        const db = d[off + 2] - bb;
        const distSq = dr * dr + dg * dg + db * db;
        if (distSq <= softTolSq) {
          d[off + 3] = Math.round(d[off + 3] * 0.45);
        }
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((out) => (out ? resolve(out) : reject(Error('透過画像の書き出しに失敗しました。'))), 'image/png');
  });
}

export async function convertImageBlob(blob: Blob, format: 'png' | 'webp'): Promise<Blob> {
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') return blob;
  const targetMime = format === 'webp' ? 'image/webp' : 'image/png';
  if (blob.type === targetMime) return blob;
  const bmp = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = bmp.width;
  canvas.height = bmp.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bmp.close();
    return blob;
  }
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  return new Promise<Blob>((resolve) => {
    canvas.toBlob(
      (out) => resolve(out ?? blob),
      targetMime,
      format === 'webp' ? 0.9 : undefined,
    );
  });
}
