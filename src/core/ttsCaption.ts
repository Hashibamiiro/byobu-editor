/**
 * Caption-based (reference-audio-free) TTS voice specification helpers (Phase 6.1).
 *
 * Allows specifying a voice style description using the `caption:` prefix
 * (e.g. `caption:落ち着いた低い女性の声、ゆっくり丁寧に`) in any existing
 * `voice` string field (`cast[actorId].voice`, `Take.voice`, etc.) without
 * breaking backward compatibility with `.charx` / `.byobu` files or standard
 * voice ID requests.
 */

export const VOICE_CAPTION_PREFIX = 'caption:';

export type ParsedVoiceSpec =
  | {
      mode: 'id';
      voice: string;
      caption: '';
      normalized: string;
    }
  | {
      mode: 'caption';
      voice: 'none';
      caption: string;
      normalized: string;
    };

export type VoiceCaptionPreset = {
  id: string;
  label: string;
  caption: string;
};

export const VOICE_CAPTION_PRESETS: ReadonlyArray<VoiceCaptionPreset> = [
  {
    id: 'calm_female',
    label: '落ち着いた女性',
    caption: '落ち着いた透明感のある女性の声、ややゆっくり丁寧に話す',
  },
  {
    id: 'bright_girl',
    label: '明るい少女',
    caption: '明るく元気な少女の声、軽やかで表情豊かに話す',
  },
  {
    id: 'gentle_narrator',
    label: '穏やかな語り手',
    caption: '穏やかで聞き取りやすいナレーションの声、落ち着いた抑揚',
  },
  {
    id: 'low_male',
    label: '低い男性',
    caption: '落ち着いた低い男性の声、静かで安定感のあるトーン',
  },
  {
    id: 'whisper_soft',
    label: '柔らかい囁き',
    caption: '柔らかく優しい声質、静かに寄り添うような話し方',
  },
];

/**
 * Parse a raw voice string into either a standard voice ID or a caption spec.
 * Supports ASCII `caption:` and full-width `caption：` (case-insensitive).
 */
export function parseVoiceSpec(rawVoice: string): ParsedVoiceSpec {
  const trimmed = typeof rawVoice === 'string' ? rawVoice.trim() : '';
  const match = /^caption\s*[:：]\s*([\s\S]*)$/i.exec(trimmed);
  if (match) {
    const caption = match[1].trim();
    if (caption) {
      return {
        mode: 'caption',
        voice: 'none',
        caption,
        normalized: `${VOICE_CAPTION_PREFIX}${caption}`,
      };
    }
    return {
      mode: 'id',
      voice: '',
      caption: '',
      normalized: '',
    };
  }
  return {
    mode: 'id',
    voice: trimmed,
    caption: '',
    normalized: trimmed,
  };
}

/**
 * Format a caption description into the canonical `caption:...` voice string.
 */
export function formatCaptionVoice(caption: string): string {
  const trimmed = typeof caption === 'string' ? caption.trim() : '';
  if (!trimmed) return '';
  const existing = parseVoiceSpec(trimmed);
  if (existing.mode === 'caption') return existing.normalized;
  return `${VOICE_CAPTION_PREFIX}${trimmed}`;
}

/**
 * Human-readable badge label for a voice string.
 */
export function formatVoiceDisplayLabel(rawVoice: string): string {
  const spec = parseVoiceSpec(rawVoice);
  if (spec.mode === 'caption') {
    const short = spec.caption.length > 22 ? `${spec.caption.slice(0, 22)}…` : spec.caption;
    return `声指定: ${short}`;
  }
  return spec.voice || '未設定';
}

/**
 * Build the JSON payload for `/v1/audio/speech`.
 *
 * - For normal voice IDs, emits the exact legacy payload `{ model, input, voice, response_format: 'wav', seed? }`.
 * - For `caption:...` voices, emits `{ model, input, voice: 'none', voice_caption: caption, response_format: 'wav', seed? }`
 *   matching speech.cpp / Irodori-TTS without requiring reference audio.
 */
export function buildTtsSpeechPayload(
  model: string,
  rawVoice: string,
  speech: string,
  seed: number | null,
): Record<string, unknown> {
  const spec = parseVoiceSpec(rawVoice);
  if (spec.mode === 'caption') {
    const payload: Record<string, unknown> = {
      model,
      input: speech,
      voice: 'none',
      voice_caption: spec.caption,
      response_format: 'wav',
    };
    if (seed !== null) payload.seed = seed;
    return payload;
  }

  const payload: Record<string, unknown> = {
    model,
    input: speech,
    voice: spec.voice,
    response_format: 'wav',
  };
  if (seed !== null) payload.seed = seed;
  return payload;
}
