/**
 * Phase 6.0: Three-part base prompt assembly (Prefix / Middle / Suffix),
 * surrounding prose extraction, character imagePrompt mapping, and
 * LLM-assisted or offline (LLM-free) scene prompt builders.
 */

export const MAX_ACTOR_IMAGE_PROMPT_CHARS = 4000;
export const MAX_PRESET_AFFIX_CHARS = 2000;

export interface SceneActorPromptInfo {
  id: string;
  name: string;
  imagePrompt: string;
  imageNegativePrompt: string;
}

export interface SurroundingContextResult {
  source: 'chat' | 'script' | 'none';
  excerpt: string;
  detectedActors: SceneActorPromptInfo[];
}

function cleanPart(raw: string | undefined | null): string {
  if (!raw) return '';
  return raw
    .trim()
    .replace(/^[,\s]+/, '')
    .replace(/[,\s]+$/, '');
}

/**
 * Join 3 base-prompt parts (fixed prefix, dynamic middle situation, fixed suffix)
 * with ", " (comma + single ASCII space), omitting empty parts and avoiding duplicate commas.
 */
export function joinThreePartPrompt(
  prefix: string | undefined | null,
  middle: string | undefined | null,
  suffix: string | undefined | null,
): string {
  const parts = [cleanPart(prefix), cleanPart(middle), cleanPart(suffix)].filter(Boolean);
  return parts.join(', ');
}

function sanitizeExcerptText(raw: string): string {
  return raw
    .replace(/\[\[byobu:[^\]]*\]\]/gi, '')
    .replace(/\[\[FUF\]\]/gi, '')
    .replace(/<<\s*act\s*:[^>]*>>/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extract surrounding lines from active chat messages (when chatMode / session has messages)
 * or from the script lines around `focusLineIndex`, and identify participating cast members
 * along with their stored `imagePrompt` / `imageNegativePrompt`.
 */
export function extractSurroundingContext(args: {
  cast?: Record<string, any> | null;
  scriptLines?: ReadonlyArray<{ speaker?: string; text?: string }> | null;
  focusLineIndex?: number;
  chatMessages?: ReadonlyArray<{ role?: string; data?: string }> | null;
  preferChat?: boolean;
  maxLines?: number;
}): SurroundingContextResult {
  const maxLines = Math.max(1, Math.min(args.maxLines ?? 6, 16));
  const castMap = args.cast && typeof args.cast === 'object' ? args.cast : {};
  const allActors: SceneActorPromptInfo[] = [];
  for (const [id, a] of Object.entries(castMap)) {
    if (id === 'narrator' || !a || typeof a !== 'object') continue;
    allActors.push({
      id,
      name: typeof a.name === 'string' && a.name.trim() ? a.name.trim() : id,
      imagePrompt: typeof a.imagePrompt === 'string' ? a.imagePrompt.trim() : '',
      imageNegativePrompt: typeof a.imageNegativePrompt === 'string' ? a.imageNegativePrompt.trim() : '',
    });
  }

  const lines: string[] = [];
  const detectedIds = new Set<string>();
  let source: 'chat' | 'script' | 'none' = 'none';

  const chatMsgs = Array.isArray(args.chatMessages) ? args.chatMessages : [];
  const scriptLines = Array.isArray(args.scriptLines) ? args.scriptLines : [];

  if ((args.preferChat || scriptLines.length === 0) && chatMsgs.length > 0) {
    source = 'chat';
    const slice = chatMsgs.slice(-maxLines);
    for (const m of slice) {
      const cleaned = sanitizeExcerptText(String(m?.data ?? ''));
      if (!cleaned) continue;
      const rolePrefix = m.role === 'user' ? 'ユーザー' : '応答';
      lines.push(`${rolePrefix}: ${cleaned.slice(0, 300)}`);
    }
  } else if (scriptLines.length > 0) {
    source = 'script';
    const idx = Number.isInteger(args.focusLineIndex) && (args.focusLineIndex as number) >= 0
      ? Math.min(args.focusLineIndex as number, scriptLines.length - 1)
      : 0;
    const half = Math.floor(maxLines / 2);
    const start = Math.max(0, Math.min(idx - half, Math.max(0, scriptLines.length - maxLines)));
    const slice = scriptLines.slice(start, start + maxLines);
    for (const l of slice) {
      const cleaned = sanitizeExcerptText(String(l?.text ?? ''));
      if (!cleaned) continue;
      const spk = typeof l?.speaker === 'string' ? l.speaker : '';
      if (spk && spk !== 'narrator' && Object.hasOwn(castMap, spk)) {
        detectedIds.add(spk);
        const actorName = castMap[spk]?.name || spk;
        lines.push(`${actorName}「${cleaned.slice(0, 260)}」`);
      } else {
        lines.push(cleaned.slice(0, 260));
      }
    }
  }

  const excerpt = lines.join('\n');
  // Also match actors mentioned by display name in the excerpt
  for (const actor of allActors) {
    if (detectedIds.has(actor.id)) continue;
    if (actor.name.length >= 2 && excerpt.includes(actor.name)) {
      detectedIds.add(actor.id);
    }
  }

  // Keep order of cast definition, up to 6 actors (matches NAI max character limit)
  const detectedActors = allActors.filter((a) => detectedIds.has(a.id)).slice(0, 6);
  return { source, excerpt, detectedActors };
}

/**
 * Offline (LLM-free) scene prompt builder:
 * Returns a clean situation snippet for the middle part plus character prompts
 * ready to fill NovelAI character slots or inline into general image prompts.
 */
export function buildOfflineScenePrompt(ctx: SurroundingContextResult): {
  middlePrompt: string;
  characterSlots: Array<{ actorId: string; name: string; prompt: string; negativePrompt: string }>;
  inlineCharactersSummary: string;
} {
  const count = ctx.detectedActors.length;
  const countTag = count === 1 ? '1character' : count >= 2 ? `${count}characters` : '';
  const compactExcerpt = ctx.excerpt
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(-4)
    .join(' / ')
    .slice(0, 420);

  const middlePrompt = [countTag, compactExcerpt].filter(Boolean).join(', ');
  const characterSlots = ctx.detectedActors
    .filter((a) => !!a.imagePrompt)
    .map((a) => ({
      actorId: a.id,
      name: a.name,
      prompt: a.imagePrompt,
      negativePrompt: a.imageNegativePrompt,
    }));
  const inlineCharactersSummary = characterSlots.map((c) => c.prompt).join(', ');
  return { middlePrompt, characterSlots, inlineCharactersSummary };
}

/**
 * Build chat-completion messages for optional LLM summarization of surrounding prose
 * into a concise scene/situation prompt (middle part only; fixed prefix/suffix and
 * per-character appearance tags are handled separately).
 */
export function buildLlmSceneSummaryMessages(args: {
  excerpt: string;
  detectedActors: ReadonlyArray<SceneActorPromptInfo>;
  forNovelAi?: boolean;
}): Array<{ role: 'system' | 'user'; content: string }> {
  const actorInfo = args.detectedActors.length
    ? args.detectedActors
        .map((a, i) => `- 人物${i + 1}: ${a.name}${a.imagePrompt ? ` (外見タグ登録済み)` : ''}`)
        .join('\n')
    : '（特定された人物なし）';

  const system = args.forNovelAi
    ? [
        'あなたは NovelAI 画像生成用の場面プロンプト作成アシスタントです。',
        '与えられた小説・会話の抜粋から、場面の「状況・動作・表情・構図・背景・時間帯・照明・雰囲気」を表す簡潔な英語の Danbooru 風カンマ区切りタグ列だけを出力してください。',
        '品質タグ（masterpiece, best quality 等）や、登録済みキャラクターの固定外見タグ（髪色・瞳色・基本服装）は出力しないでください。',
        '解説・前置き・コードブロック・改行は不要です。カンマ区切りのタグ列のみを 1 行で返してください。',
      ].join('\n')
    : [
        'あなたはビジュアルノベル場面絵・イベントCG用の画像生成プロンプト作成アシスタントです。',
        '与えられた小説・会話の抜粋から、場面の「状況・動作・表情・構図・背景・時間帯・照明・雰囲気」を表す簡潔な英語プロンプト（カンマ区切り）だけを出力してください。',
        '品質タグ（masterpiece 等）や余計な解説・コードブロックは不要です。1 行の英語プロンプトのみを返してください。',
      ].join('\n');

  const user = [
    '【登場人物】',
    actorInfo,
    '',
    '【周囲の本文】',
    args.excerpt.slice(0, 2000),
    '',
    'この場面の視覚的な状況プロンプト（中央パート）を 1 行で出力してください。',
  ].join('\n');

  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

export function parseLlmScenePromptReply(raw: string): string {
  if (!raw) return '';
  let text = raw.trim();
  const fenced = text.match(/```(?:\w+)?\s*([\s\S]*?)```/);
  if (fenced) text = fenced[1].trim();
  text = text
    .replace(/^(?:prompt|tags|scene)\s*:\s*/i, '')
    .replace(/\r?\n+/g, ', ')
    .replace(/,\s*,+/g, ',')
    .replace(/\s*,\s*/g, ', ')
    .replace(/^[,\s]+|[,\s]+$/g, '');
  return text.slice(0, 1200);
}
