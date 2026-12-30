/**
 * TTS provider configuration, per-model capabilities, payload/request
 * builders and distinct cache-key planning.
 *
 * Providers:
 * - irodori   : existing local Irodori-TTS / speech.cpp compatible endpoint (default)
 * - openai    : OpenAI Audio Speech compatible endpoint (`/v1/audio/speech`)
 * - drama3    : speech.cpp Drama 3 (`drama-3`) endpoint
 * - elevenlabs: ElevenLabs text-to-speech endpoint
 *
 * SECURITY / PRIVACY:
 * - API keys are NEVER part of this persisted config. They live only in the
 *   tab-session memory store (`ttsSecrets.ts`) bound to the endpoint origin.
 * - Cache keys never contain credentials. The endpoint is canonicalised
 *   (origin + pathname only) for non-Irodori cache keys, so query strings
 *   cannot leak into saved audio records or works.
 */

import type { TtsPeriodMode, TtsSplitMode } from '../types/tts';
import { buildTtsSpeechPayload, parseVoiceSpec } from './ttsCaption.ts';
import { normalizeTTS, splitRawSpeechChunks } from './ttsText.ts';
import { makeChunkCacheKey, planStandardAudio, type StandardAudioPlan } from './ttsKeys.ts';
import { isLocalOrPrivateUrl } from './lnaPermission.ts';

export type TtsProviderId = 'irodori' | 'openai' | 'drama3' | 'elevenlabs';
export type TtsCaptionMode = 'voice_caption' | 'instructions' | 'text_cue' | 'none';
export type TtsKeyPolicy = 'hidden' | 'optional' | 'required';

export type TtsCapabilities = {
  seed: boolean;
  captionMode: TtsCaptionMode;
  periodMode: boolean;
  splitMode: boolean;
  instructions: boolean;
  speed: boolean;
  voiceSettings: boolean;
  style: boolean;
  speakerBoost: boolean;
  outputFormats: readonly string[];
  maxChars: number;
};

export type TtsProviderSettings = {
  endpointUrl: string;
  model: string;
  seed: number | null;
  defaultVoice: string;
  instructions: string;
  speed: number | null;
  stability: number | null;
  similarity: number | null;
  style: number | null;
  speakerBoost: boolean | null;
  outputFormat: string;
};

export type TtsProvidersConfig = {
  version: 1;
  activeProvider: TtsProviderId;
  providers: Record<TtsProviderId, TtsProviderSettings>;
};

export type TtsRuntimeOptions = TtsProviderSettings & {
  provider: TtsProviderId;
  periodMode: TtsPeriodMode;
  splitMode: TtsSplitMode;
};

export type TtsProviderRequest = {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
  responseKind: 'wav' | 'pcm';
  pcmSampleRate?: number;
};

export const TTS_PROVIDER_STORAGE_KEY = 'byobu.tts.providers.v1';
export const TTS_PROVIDER_ORDER: readonly TtsProviderId[] = [
  'irodori',
  'openai',
  'drama3',
  'elevenlabs',
];

export const TTS_PROVIDER_LABELS: Record<TtsProviderId, string> = {
  irodori: 'Irodori-TTS（ローカル・既定）',
  openai: 'OpenAI 互換（/v1/audio/speech）',
  drama3: 'Drama 3（speech.cpp 互換）',
  elevenlabs: 'ElevenLabs',
};

export const TTS_MODEL_SUGGESTIONS: Record<TtsProviderId, readonly string[]> = {
  irodori: ['Irodori-TTS-v5-Small'],
  openai: ['gpt-4o-mini-tts', 'tts-1', 'tts-1-hd', 'gpt-4o-mini-tts-2025-03-20', 'gpt-4o-mini-tts-2025-12-15'],
  drama3: ['drama-3', 'drama-3:q8_0'],
  elevenlabs: ['eleven_multilingual_v2', 'eleven_turbo_v2_5', 'eleven_flash_v2_5', 'eleven_v3'],
};

export const TTS_VOICE_SUGGESTIONS: Record<TtsProviderId, readonly string[]> = {
  irodori: ['yantar', 'purpura', 'cerulean', 'gofun', 'atrament', 'robbia', 'shilu', 'narrator'],
  openai: ['alloy', 'ash', 'ballad', 'coral', 'echo', 'fable', 'onyx', 'nova', 'sage', 'shimmer', 'verse', 'marin', 'cedar'],
  drama3: ['none'],
  elevenlabs: [],
};

/** Remaining limitations, kept in Japanese and mirrored in dict/ttsProviders.json. */
export const TTS_PROVIDER_LIMITATIONS: readonly string[] = [
  'APIキーはこのタブのメモリだけに保持します（セッション限定）。再読み込みやタブ終了で消え、作品・バックアップ・端末保存には含めません。',
  'Irodori の句点変換・読み辞書・<whisper> 等のスコープタグ・caption: の voice_caption 送信は Irodori でのみ有効です。',
  'Drama 3 の caption: は voice=none と本文先頭の [説明] キューに変換します。voice_caption パラメータは送りません。',
  'Drama 3 の話者タグ <|speaker:N|> は自動付与せず、行の読み上げ文をそのまま送ります。声ファイルは speech voice と --add-voice で事前に登録してください。',
  'Drama 3 本体は約20.8GBのモデルと大きなメモリを必要とし、初回起動や推論速度は speech.cpp 側の環境に依存します。',
  'OpenAI 互換は /v1/audio/speech と Bearer 認証のみ対応します。Azure の api-key ヘッダーや Realtime API は未対応です。',
  'OpenAI の tts-1 / tts-1-hd は instructions 非対応のため、caption: 指定はエラーになります。gpt-4o-mini-tts 系でのみ instructions を使えます。',
  'ElevenLabs は PCM（pcm_44100 等）を WAV に変換して扱います。mp3/opus 出力、caption:、ダイアログや音声クローン管理画面は未対応です。',
  '長文の自動分割は Irodori/その他とも 220 文字（120 モードは 120 文字）基準です。プロバイダ側の上限より小さく分割するため、長文は複数リクエストになります。',
  'ローカル以外の HTTP 接続先へは API キーを送信できません。HTTPS またはローカル／プライベートネットワークの URL を指定してください。',
  'speech.cpp の HTTP サーバーは認証を持たないため、必要な場合は --cors-origin でこのアプリのオリジンを許可し、信頼できるローカル接続先のみを指定してください。',
  '「全データ削除」は暗号化保管庫のキーを消去しますが、TTSのセッションキーはこのタブを閉じるまでメモリに残ります。共有端末ではタブを閉じてください。',
  '音声キャッシュはプロバイダ・モデル・音声・各種設定ごとに別キーですが、プロバイダを切り替えても既存の Irodori キャッシュは互換のため旧キー形式のままです。',
];

const DEFAULT_VOICE: Record<TtsProviderId, string> = {
  irodori: 'yantar',
  openai: 'alloy',
  drama3: 'none',
  elevenlabs: '21m00Tcm4TlvDq8ikWAM',
};

export function isTtsProviderId(value: unknown): value is TtsProviderId {
  return value === 'irodori' || value === 'openai' || value === 'drama3' || value === 'elevenlabs';
}

export function defaultIrodoriEndpointUrl(): string {
  // A page opened from a computer at home has the voices on that computer, too, also over HTTPS. A public site has none: there they are on the reader's own.
  const host = typeof location !== 'undefined' && location.hostname && (location.protocol !== 'https:' || isLocalOrPrivateUrl(`http://${location.hostname}/`)) ? location.hostname : '127.0.0.1';
  return `http://${host}:8092/v1/audio/speech`;
}
/** Up to 6.9.2 the public site was itself put in for the reader's computer, and stored. Only there: GitHub Pages never answers on this port, anywhere else someone may have meant it. */
const ownComputer = (url: string): string =>
  typeof location !== 'undefined' && location.protocol === 'https:' && location.hostname.endsWith('.github.io') && url === `http://${location.hostname}:8092/v1/audio/speech` ? defaultIrodoriEndpointUrl() : url;

export function defaultTtsProviderSettings(provider: TtsProviderId): TtsProviderSettings {
  switch (provider) {
    case 'openai':
      return {
        endpointUrl: 'https://api.openai.com/v1/audio/speech',
        model: 'gpt-4o-mini-tts',
        seed: null,
        defaultVoice: DEFAULT_VOICE.openai,
        instructions: '',
        speed: null,
        stability: null,
        similarity: null,
        style: null,
        speakerBoost: null,
        outputFormat: '',
      };
    case 'drama3':
      return {
        endpointUrl: 'http://127.0.0.1:8080/v1/audio/speech',
        model: 'drama-3',
        seed: null,
        defaultVoice: DEFAULT_VOICE.drama3,
        instructions: '',
        speed: null,
        stability: null,
        similarity: null,
        style: null,
        speakerBoost: null,
        outputFormat: '',
      };
    case 'elevenlabs':
      return {
        endpointUrl: 'https://api.elevenlabs.io',
        model: 'eleven_multilingual_v2',
        seed: null,
        defaultVoice: DEFAULT_VOICE.elevenlabs,
        instructions: '',
        speed: null,
        stability: null,
        similarity: null,
        style: null,
        speakerBoost: null,
        outputFormat: 'pcm_44100',
      };
    case 'irodori':
    default:
      return {
        endpointUrl: defaultIrodoriEndpointUrl(),
        model: 'Irodori-TTS-v5-Small',
        seed: null,
        defaultVoice: DEFAULT_VOICE.irodori,
        instructions: '',
        speed: null,
        stability: null,
        similarity: null,
        style: null,
        speakerBoost: null,
        outputFormat: '',
      };
  }
}

export function defaultTtsProvidersConfig(): TtsProvidersConfig {
  return {
    version: 1,
    activeProvider: 'irodori',
    providers: {
      irodori: defaultTtsProviderSettings('irodori'),
      openai: defaultTtsProviderSettings('openai'),
      drama3: defaultTtsProviderSettings('drama3'),
      elevenlabs: defaultTtsProviderSettings('elevenlabs'),
    },
  };
}

export function ttsKeyPolicy(provider: TtsProviderId): TtsKeyPolicy {
  if (provider === 'elevenlabs') return 'required';
  if (provider === 'openai') return 'optional';
  return 'hidden';
}

export function getTtsCapabilities(provider: TtsProviderId, model: string): TtsCapabilities {
  const m = (model || '').trim();
  switch (provider) {
    case 'openai': {
      const supportsInstructions = /gpt-4o-mini-tts/i.test(m) || /gpt-4o.*tts/i.test(m);
      return {
        seed: false,
        captionMode: supportsInstructions ? 'instructions' : 'none',
        periodMode: false,
        splitMode: true,
        instructions: supportsInstructions,
        speed: true,
        voiceSettings: false,
        style: false,
        speakerBoost: false,
        outputFormats: ['wav'],
        maxChars: 4096,
      };
    }
    case 'drama3':
      return {
        seed: true,
        captionMode: 'text_cue',
        periodMode: false,
        splitMode: true,
        instructions: false,
        speed: false,
        voiceSettings: false,
        style: false,
        speakerBoost: false,
        outputFormats: ['wav'],
        maxChars: 8192,
      };
    case 'elevenlabs': {
      const v3 = /^eleven_v3/i.test(m);
      return {
        seed: false,
        captionMode: 'none',
        periodMode: false,
        splitMode: true,
        instructions: false,
        speed: false,
        voiceSettings: true,
        style: !v3,
        speakerBoost: !v3,
        outputFormats: ['pcm_44100', 'pcm_24000', 'pcm_22050', 'pcm_16000'],
        maxChars: v3 ? 3000 : 5000,
      };
    }
    case 'irodori':
    default:
      return {
        seed: true,
        captionMode: 'voice_caption',
        periodMode: true,
        splitMode: true,
        instructions: false,
        speed: false,
        voiceSettings: false,
        style: false,
        speakerBoost: false,
        outputFormats: ['wav'],
        maxChars: 0,
      };
  }
}

export function validateTtsEndpointUrl(
  raw: string,
): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed) return { ok: false, error: '接続先URLを入力してください。' };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: '接続先URLの形式が正しくありません。' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: '接続先URLは http:// または https:// を指定してください。' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: '接続先URLにユーザー名やパスワードを含めないでください。' };
  }
  for (const key of parsed.searchParams.keys()) {
    if (/^(api[_-]?key|key|token|access[_-]?token|auth|authorization|secret|password|passwd|sig|signature)$/i.test(key)) {
      return { ok: false, error: '接続先URLのクエリにAPIキー等の認証情報を含めないでください。' };
    }
  }
  return { ok: true, url: trimmed };
}

export function isValidTtsEndpoint(raw: string): boolean {
  return validateTtsEndpointUrl(raw).ok;
}

/** Credential-free cache identity: origin + pathname only (no query/hash). */
export function canonicalTtsEndpointForCache(raw: string): string {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  try {
    const parsed = new URL(trimmed);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return trimmed;
  }
}

export function assertTtsKeyTransport(endpointUrl: string, apiKey: string): void {
  const key = (apiKey || '').trim();
  if (!key) return;
  let parsed: URL;
  try {
    parsed = new URL(endpointUrl.trim());
  } catch {
    throw Error('API キーを送信できる有効な接続先URL（HTTPS またはローカル）を指定してください。');
  }
  if (parsed.protocol === 'http:' && !isLocalOrPrivateUrl(parsed.toString())) {
    throw Error('ローカル以外の HTTP 接続先へは API キーを送信できません。HTTPS の URL を指定してください。');
  }
}

export function sanitizeTtsErrorText(text: string, apiKey: string): string {
  let out = String(text ?? '');
  const key = (apiKey || '').trim();
  if (key) out = out.split(key).join('***');
  return out;
}

function sanitizeOutputFormat(raw: unknown, fallback: string): string {
  return typeof raw === 'string' && /^pcm_(16000|22050|24000|44100)$/.test(raw.trim())
    ? raw.trim()
    : fallback;
}

function optionalNumber(raw: unknown, min: number, max: number): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
  return Math.min(max, Math.max(min, raw));
}

function sanitizeProviderSettings(provider: TtsProviderId, raw: unknown): TtsProviderSettings {
  const defaults = defaultTtsProviderSettings(provider);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return defaults;
  const src = raw as Record<string, unknown>;
  const endpointCandidate = typeof src.endpointUrl === 'string' ? src.endpointUrl.trim() : '';
  const validEndpoint = validateTtsEndpointUrl(endpointCandidate);
  const endpointUrl = validEndpoint.ok ? (provider === 'irodori' ? ownComputer(validEndpoint.url) : validEndpoint.url).slice(0, 500) : defaults.endpointUrl;
  const model =
    typeof src.model === 'string' && src.model.trim() ? src.model.trim().slice(0, 160) : defaults.model;
  const seed =
    typeof src.seed === 'number' && Number.isSafeInteger(src.seed) && src.seed >= 0
      ? src.seed
      : null;
  const defaultVoice =
    typeof src.defaultVoice === 'string' && src.defaultVoice.trim()
      ? src.defaultVoice.trim().slice(0, 200)
      : defaults.defaultVoice;
  const instructions =
    provider === 'openai' && typeof src.instructions === 'string'
      ? src.instructions.trim().slice(0, 4096)
      : '';
  const speed = provider === 'openai' ? optionalNumber(src.speed, 0.25, 4) : null;
  const stability = provider === 'elevenlabs' ? optionalNumber(src.stability, 0, 1) : null;
  const similarity = provider === 'elevenlabs' ? optionalNumber(src.similarity, 0, 1) : null;
  const style = provider === 'elevenlabs' ? optionalNumber(src.style, 0, 1) : null;
  const speakerBoost =
    provider === 'elevenlabs' && typeof src.speakerBoost === 'boolean' ? src.speakerBoost : null;
  const outputFormat =
    provider === 'elevenlabs'
      ? sanitizeOutputFormat(src.outputFormat, defaults.outputFormat)
      : '';
  // Unknown fields (including any accidentally supplied apiKey/key/token) are ignored.
  return {
    endpointUrl,
    model,
    seed,
    defaultVoice,
    instructions,
    speed,
    stability,
    similarity,
    style,
    speakerBoost,
    outputFormat,
  };
}

export function sanitizeTtsProvidersConfig(raw: unknown): TtsProvidersConfig {
  const fallback = defaultTtsProvidersConfig();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fallback;
  const obj = raw as Record<string, unknown>;
  const providersRaw =
    obj.providers && typeof obj.providers === 'object' && !Array.isArray(obj.providers)
      ? (obj.providers as Record<string, unknown>)
      : {};
  const providers = {} as Record<TtsProviderId, TtsProviderSettings>;
  for (const id of TTS_PROVIDER_ORDER) {
    providers[id] = sanitizeProviderSettings(id, providersRaw[id]);
  }
  return {
    version: 1,
    activeProvider: isTtsProviderId(obj.activeProvider) ? obj.activeProvider : 'irodori',
    providers,
  };
}

function storageOf<T extends 'getItem' | 'setItem' | 'removeItem'>(
  storage: Pick<Storage, T> | null | undefined,
): (Pick<Storage, T> & Partial<Storage>) | null {
  if (storage !== undefined) return storage;
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function hasStoredTtsProvidersConfig(
  storage?: Pick<Storage, 'getItem'> | null,
): boolean {
  const st = storageOf(storage);
  if (!st) return false;
  try {
    return !!st.getItem(TTS_PROVIDER_STORAGE_KEY);
  } catch {
    return false;
  }
}

export function loadTtsProvidersConfig(
  storage?: Pick<Storage, 'getItem'> | null,
): TtsProvidersConfig {
  const st = storageOf(storage);
  if (!st) return defaultTtsProvidersConfig();
  try {
    const raw = st.getItem(TTS_PROVIDER_STORAGE_KEY);
    if (!raw) return defaultTtsProvidersConfig();
    return sanitizeTtsProvidersConfig(JSON.parse(raw));
  } catch {
    return defaultTtsProvidersConfig();
  }
}

/**
 * What is to be stored when one of several tabs saves: what was changed here, over what is stored by now.
 * `shown`: as on the screen that saves; `was`: as it was read there. With another server than the stored one, the settings on screen belong together and stay so; of a provider that is not on screen only when its server was changed here.
 */
export function mergeTtsProviders(
  shown: TtsProvidersConfig,
  was: TtsProvidersConfig,
  storage?: Pick<Storage, 'getItem'> | null,
): TtsProvidersConfig {
  let now: TtsProvidersConfig;
  try {
    const raw = storageOf(storage)?.getItem(TTS_PROVIDER_STORAGE_KEY), stored: unknown = raw ? JSON.parse(raw) : null;
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return shown;
    now = sanitizeTtsProvidersConfig(stored);
  } catch {
    // Nothing there that could be kept.
    return shown;
  }
  const providers = { ...now.providers };
  for (const id of TTS_PROVIDER_ORDER) {
    const mine = shown.providers[id], before = was.providers[id];
    const changed = (Object.keys(mine) as Array<keyof TtsProviderSettings>).filter((k) => mine[k] !== before[k]);
    if (id !== shown.activeProvider && !changed.length) continue;
    const together = mine.endpointUrl !== now.providers[id].endpointUrl && (id === shown.activeProvider || changed.includes('endpointUrl'));
    providers[id] = together ? mine
      : { ...now.providers[id], ...Object.fromEntries(changed.map((k) => [k, mine[k]])) };
  }
  return { ...now, activeProvider: shown.activeProvider, providers };
}

export function saveTtsProvidersConfig(
  config: TtsProvidersConfig,
  storage?: Pick<Storage, 'setItem'> | null,
): TtsProvidersConfig {
  const clean = sanitizeTtsProvidersConfig(config);
  const st = storageOf(storage);
  const text = JSON.stringify(clean);
  try {
    if (!st) throw Error('no storage');
    st.setItem(TTS_PROVIDER_STORAGE_KEY, text);
  } catch (error) {
    // Nothing may be read by an address the next visit does not know of: the caller keeps what was typed, and says why.
    const full = error instanceof Error && /QuotaExceeded|QUOTA_REACHED/.test(error.name);
    throw Error(full ? '端末の保存容量が不足しているため保存できませんでした。' : 'ブラウザに保存できないため、接続先を変えていません。サイトデータの保存を許可してください。', { cause: error });
  }
  return clean;
}

export function clearTtsProvidersConfig(
  storage?: Pick<Storage, 'removeItem'> | null,
): void {
  const st = storageOf(storage);
  if (!st) return;
  try {
    st.removeItem(TTS_PROVIDER_STORAGE_KEY);
  } catch {
    // ignore
  }
}

/**
 * Load the persisted provider config, seeding the Irodori entry from legacy
 * prefs (`ttsEndpoint` / `ttsModel`) the first time so existing users keep
 * their local server settings.
 */
export function loadTtsProvidersConfigForPrefs(
  legacyEndpoint: string,
  legacyModel: string,
  storage?: Pick<Storage, 'getItem'> | null,
): TtsProvidersConfig {
  const stored = hasStoredTtsProvidersConfig(storage);
  const config = loadTtsProvidersConfig(storage);
  if (stored) return config;
  const endpoint = validateTtsEndpointUrl(legacyEndpoint);
  if (endpoint.ok) config.providers.irodori.endpointUrl = ownComputer(endpoint.url);
  if (legacyModel && legacyModel.trim()) config.providers.irodori.model = legacyModel.trim().slice(0, 160);
  return config;
}

export function providerRuntimeDefaults(provider: TtsProviderId): TtsProviderSettings {
  return defaultTtsProviderSettings(provider);
}

export function runtimePatchFromTtsConfig(config: TtsProvidersConfig): Partial<TtsRuntimeOptions> {
  const clean = sanitizeTtsProvidersConfig(config);
  const provider = clean.activeProvider;
  const settings = clean.providers[provider];
  return {
    provider,
    endpointUrl: settings.endpointUrl,
    model: settings.model,
    seed: settings.seed,
    defaultVoice: settings.defaultVoice,
    instructions: settings.instructions,
    speed: settings.speed,
    stability: settings.stability,
    similarity: settings.similarity,
    style: settings.style,
    speakerBoost: settings.speakerBoost,
    outputFormat: settings.outputFormat,
  };
}

export function resolveSpeechEndpoint(rawEndpointUrl: string, provider: TtsProviderId): string {
  const trimmed = rawEndpointUrl.trim();
  if (provider === 'irodori') return trimmed;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return trimmed;
  }
  let path = parsed.pathname.replace(/\/+$/, '');
  if (!/\/audio\/speech$/i.test(path)) {
    path = /\/v1$/i.test(path) ? `${path}/audio/speech` : `${path}/v1/audio/speech`;
  }
  return `${parsed.origin}${path}${parsed.search}`;
}

export function elevenLabsApiBase(rawEndpointUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawEndpointUrl.trim());
  } catch {
    return rawEndpointUrl.trim().replace(/\/+$/, '');
  }
  let path = parsed.pathname.replace(/\/+$/, '');
  path = path.replace(/\/text-to-speech(?:\/[^/]*)?$/i, '').replace(/\/v1$/i, '');
  return `${parsed.origin}${path}`;
}

export function elevenLabsSpeechUrl(
  rawEndpointUrl: string,
  voiceId: string,
  outputFormat: string,
): string {
  const voice = encodeURIComponent(voiceId.trim());
  const format = sanitizeOutputFormat(outputFormat, 'pcm_44100');
  const template = rawEndpointUrl.trim();
  if (/\{voice(?:Id|_?id)?\}/i.test(template)) {
    try {
      const u = new URL(template.replace(/\{voice(?:Id|_?id)?\}/gi, voice));
      u.searchParams.set('output_format', format);
      return u.toString();
    } catch {
      return template
        .replace(/\{voice(?:Id|_?id)?\}/gi, voice)
        .replace(/([?&])output_format=[^&]*/i, '$1output_format=' + format);
    }
  }
  const parsed = new URL(template);
  let path = parsed.pathname.replace(/\/+$/, '');
  if (/\/text-to-speech\/[^/]+$/i.test(path)) {
    path = path.replace(/\/text-to-speech\/[^/]+$/i, `/text-to-speech/${voice}`);
  } else if (/\/text-to-speech$/i.test(path)) {
    path = `${path}/${voice}`;
  } else if (/\/v1$/i.test(path)) {
    path = `${path}/text-to-speech/${voice}`;
  } else {
    path = `${path}/v1/text-to-speech/${voice}`;
  }
  parsed.pathname = path;
  parsed.searchParams.set('output_format', format);
  return parsed.toString();
}

export function pcmSampleRateFromFormat(format: string): number {
  const match = /^pcm_(\d+)$/i.exec((format || '').trim());
  const rate = match ? Number(match[1]) : NaN;
  return Number.isFinite(rate) && rate >= 8000 && rate <= 96000 ? rate : 44100;
}

export function formatDrama3CaptionCue(caption: string): string {
  const text = caption.trim();
  if (!text) return '';
  if (text.startsWith('[') && text.endsWith(']')) return text;
  return `[${text}]`;
}

export type ResolvedTtsUtterance = {
  voice: string;
  input: string;
  instructions: string;
  caption: string;
};

export function resolveTtsUtterance(
  opts: TtsRuntimeOptions,
  rawVoice: string,
  speech: string,
): ResolvedTtsUtterance {
  const spec = parseVoiceSpec(rawVoice);
  const caps = getTtsCapabilities(opts.provider, opts.model);
  if (opts.provider === 'irodori') {
    return {
      voice: spec.mode === 'caption' ? 'none' : spec.voice,
      input: speech,
      instructions: '',
      caption: spec.mode === 'caption' ? spec.caption : '',
    };
  }
  if (opts.provider === 'drama3') {
    if (spec.mode === 'caption') {
      const cue = formatDrama3CaptionCue(spec.caption);
      return {
        voice: 'none',
        input: cue ? `${cue} ${speech}` : speech,
        instructions: '',
        caption: spec.caption,
      };
    }
    return {
      voice: spec.voice || opts.defaultVoice || 'none',
      input: speech,
      instructions: '',
      caption: '',
    };
  }
  if (opts.provider === 'openai') {
    if (spec.mode === 'caption') {
      if (caps.captionMode !== 'instructions') {
        throw Error(
          `このモデル（${opts.model || '未設定'}）は caption: による声指定に対応していません。通常の音声IDを指定してください。`,
        );
      }
      return {
        voice: (opts.defaultVoice || 'alloy').trim() || 'alloy',
        input: speech,
        instructions: spec.caption,
        caption: spec.caption,
      };
    }
    return {
      voice: spec.voice || opts.defaultVoice || 'alloy',
      input: speech,
      instructions: caps.instructions ? opts.instructions.trim() : '',
      caption: '',
    };
  }
  // elevenlabs
  if (spec.mode === 'caption') {
    throw Error('ElevenLabs は caption: による声指定に対応していません。音声IDを指定してください。');
  }
  const voice = (spec.voice || opts.defaultVoice || '').trim();
  if (!voice) throw Error('ElevenLabs の音声IDが未設定です。話者または既定の音声IDを入力してください。');
  return { voice, input: speech, instructions: '', caption: '' };
}

function buildElevenLabsVoiceSettings(
  opts: TtsRuntimeOptions,
  caps: TtsCapabilities,
): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  if (opts.stability !== null && opts.stability !== undefined) out.stability = opts.stability;
  if (opts.similarity !== null && opts.similarity !== undefined) out.similarity_boost = opts.similarity;
  if (caps.style && opts.style !== null && opts.style !== undefined) out.style = opts.style;
  if (caps.speakerBoost && typeof opts.speakerBoost === 'boolean') {
    out.use_speaker_boost = opts.speakerBoost;
  }
  return Object.keys(out).length ? out : undefined;
}

export function buildTtsProviderPayload(
  opts: TtsRuntimeOptions,
  rawVoice: string,
  speech: string,
  seed: number | null,
): Record<string, unknown> {
  if (!speech || !speech.trim()) throw Error('読み上げ文が空です。');
  if (opts.provider === 'irodori') {
    return buildTtsSpeechPayload(opts.model, rawVoice, speech, seed);
  }
  const caps = getTtsCapabilities(opts.provider, opts.model);
  const utterance = resolveTtsUtterance(opts, rawVoice, speech);
  if (opts.provider === 'drama3') {
    const payload: Record<string, unknown> = {
      model: opts.model,
      input: utterance.input,
      voice: utterance.voice,
      response_format: 'wav',
    };
    if (caps.seed && seed !== null && Number.isFinite(seed)) payload.seed = seed;
    return payload;
  }
  if (opts.provider === 'openai') {
    const payload: Record<string, unknown> = {
      model: opts.model,
      input: utterance.input,
      voice: utterance.voice,
      response_format: 'wav',
    };
    if (caps.instructions && utterance.instructions) payload.instructions = utterance.instructions;
    if (caps.speed && opts.speed !== null && Number.isFinite(opts.speed)) {
      payload.speed = Math.min(4, Math.max(0.25, opts.speed));
    }
    return payload;
  }
  // elevenlabs
  const payload: Record<string, unknown> = {
    text: utterance.input,
    model_id: opts.model || 'eleven_multilingual_v2',
  };
  if (caps.voiceSettings) {
    const settings = buildElevenLabsVoiceSettings(opts, caps);
    if (settings) payload.voice_settings = settings;
  }
  return payload;
}

export function isOfficialOpenAiEndpoint(endpointUrl: string): boolean {
  try {
    const host = new URL(endpointUrl).hostname.toLowerCase();
    return host === 'api.openai.com' || host.endsWith('.openai.com');
  } catch {
    return false;
  }
}

export function buildTtsProviderRequest(
  opts: TtsRuntimeOptions,
  rawVoice: string,
  speech: string,
  seed: number | null,
  apiKey: string,
): TtsProviderRequest {
  const endpointCheck = validateTtsEndpointUrl(opts.endpointUrl);
  if (!endpointCheck.ok) throw Error(endpointCheck.error);
  const key = (apiKey || '').trim();
  assertTtsKeyTransport(opts.endpointUrl, key);
  const body = buildTtsProviderPayload(opts, rawVoice, speech, seed);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };

  if (opts.provider === 'irodori') {
    return { url: endpointCheck.url, headers, body, responseKind: 'wav' };
  }
  if (opts.provider === 'openai') {
    if (!key && isOfficialOpenAiEndpoint(endpointCheck.url)) {
      throw Error('OpenAI API キーが未設定です。設定画面で入力してください（このタブのセッション限定で保持します）。');
    }
    if (key) headers.Authorization = `Bearer ${key}`;
    return {
      url: resolveSpeechEndpoint(endpointCheck.url, 'openai'),
      headers,
      body,
      responseKind: 'wav',
    };
  }
  if (opts.provider === 'drama3') {
    return {
      url: resolveSpeechEndpoint(endpointCheck.url, 'drama3'),
      headers,
      body,
      responseKind: 'wav',
    };
  }
  // elevenlabs
  if (!key) {
    throw Error('ElevenLabs API キーが未設定です。設定画面で入力してください（このタブのセッション限定で保持します）。');
  }
  headers['xi-api-key'] = key;
  const utterance = resolveTtsUtterance(opts, rawVoice, speech);
  const outputFormat = sanitizeOutputFormat(opts.outputFormat, 'pcm_44100');
  return {
    url: elevenLabsSpeechUrl(endpointCheck.url, utterance.voice, outputFormat),
    headers,
    body,
    responseKind: 'pcm',
    pcmSampleRate: pcmSampleRateFromFormat(outputFormat),
  };
}

export function defaultTtsTestVoice(opts: TtsRuntimeOptions): string {
  if (opts.provider === 'irodori') return opts.defaultVoice || 'yantar';
  if (opts.provider === 'openai') return opts.defaultVoice || 'alloy';
  if (opts.provider === 'drama3') return opts.defaultVoice || 'none';
  const voice = (opts.defaultVoice || '').trim();
  if (!voice) throw Error('ElevenLabs の音声IDが未設定です。');
  return voice;
}

export function normalizeTtsTextForProvider(
  provider: TtsProviderId,
  text: string,
  periodMode: TtsPeriodMode,
): string {
  return provider === 'irodori' ? normalizeTTS(text, periodMode) : String(text ?? '').trim();
}

/**
 * Provider/model-specific cache variant. Irodori deliberately returns
 * undefined to keep its historical cache keys (and saved audio) compatible.
 */
export function ttsCacheVariant(opts: TtsRuntimeOptions, rawVoice: string): string | undefined {
  if (opts.provider === 'irodori') return undefined;
  const caps = getTtsCapabilities(opts.provider, opts.model);
  const spec = parseVoiceSpec(rawVoice);
  const variant: Record<string, unknown> = { v: 1, provider: opts.provider };
  if (opts.provider === 'openai') {
    if (caps.instructions) {
      const instructions = spec.mode === 'caption' ? spec.caption : opts.instructions.trim();
      if (instructions) variant.instructions = instructions;
      if (spec.mode === 'caption') variant.defaultVoice = (opts.defaultVoice || 'alloy').trim() || 'alloy';
    }
    if (caps.speed && opts.speed !== null) variant.speed = opts.speed;
  } else if (opts.provider === 'elevenlabs') {
    variant.outputFormat = sanitizeOutputFormat(opts.outputFormat, 'pcm_44100');
    if (caps.voiceSettings) {
      if (opts.stability !== null) variant.stability = opts.stability;
      if (opts.similarity !== null) variant.similarity = opts.similarity;
      if (caps.style && opts.style !== null) variant.style = opts.style;
      if (caps.speakerBoost && opts.speakerBoost !== null) variant.speakerBoost = opts.speakerBoost;
    }
  }
  // drama3: caption is part of the raw voice string; seed is a top-level key field.
  return JSON.stringify(variant);
}

export function ttsChunkCacheKey(
  opts: TtsRuntimeOptions,
  voice: string,
  chunk: string,
  seed: number | null,
  periodMode: TtsPeriodMode,
): string {
  if (opts.provider === 'irodori') {
    return makeChunkCacheKey(opts.endpointUrl, opts.model, voice, seed, periodMode, chunk);
  }
  const caps = getTtsCapabilities(opts.provider, opts.model);
  return makeChunkCacheKey(
    canonicalTtsEndpointForCache(opts.endpointUrl),
    opts.model,
    voice,
    caps.seed ? seed : null,
    'none',
    chunk,
    ttsCacheVariant(opts, voice),
  );
}

export function planTtsAudio(
  opts: TtsRuntimeOptions,
  voice: string,
  text: string,
): StandardAudioPlan {
  if (opts.provider === 'irodori') {
    return planStandardAudio(
      opts.endpointUrl,
      opts.model,
      voice,
      opts.seed,
      opts.periodMode,
      opts.splitMode,
      text,
    );
  }
  const chunks = splitRawSpeechChunks(text, opts.splitMode);
  const keys = chunks.map((chunk) =>
    ttsChunkCacheKey(opts, voice, chunk, opts.seed, opts.periodMode),
  );
  return { chunks, keys, legacyKey: null };
}
