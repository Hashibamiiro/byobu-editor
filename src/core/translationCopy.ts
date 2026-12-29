/**
 * Pure planner for creating an independent translated copy of one work.
 *
 * The source script and work record are never mutated. Every translated line
 * keeps its speaker, line ID and stage cues, but drops performance state that
 * belongs to the old language (explicit readings, acting tags, take drafts,
 * embedded/detached audio references and voice-review history). Untranslated
 * lines keep their complete original payload.
 */

import { scriptEditIssue } from './scriptEdit.ts';

export const TRANSLATION_COPY_STALE_FIELDS = [
  'reading',
  'ttsText',
  'acting',
  'actingTags',
  'takeDraft',
  'audioParts',
  'detachedAudioParts',
  'voiceReview',
] as const;

export interface TranslationCopyInput {
  workId: string;
  source: string[];
  translated: string[];
  language: string;
}

export interface TranslationCopyPlan {
  script: any;
  language: string;
  translatedLines: number[];
  unchangedLines: number[];
}

const isObject = (value: unknown): value is Record<string, any> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/**
 * Plan the translated script without touching the input script.
 * `source`/`translated` must cover every line of the script in order.
 */
export function planTranslationCopy(
  script: any,
  input: Pick<TranslationCopyInput, 'source' | 'translated' | 'language'>,
): TranslationCopyPlan {
  if (!isObject(script) || !Array.isArray(script.lines) || script.lines.length === 0) {
    throw Error('台本がありません。');
  }
  if (!isObject(script.cast)) throw Error('台本の配役がありません。');
  if (!isObject(input)
    || !Array.isArray(input.source)
    || !Array.isArray(input.translated)) {
    throw Error('翻訳版の指定が不正です。');
  }
  const language = typeof input.language === 'string' ? input.language.trim() : '';
  if (!language) throw Error('翻訳先の言語が指定されていません。');

  const lines: any[] = script.lines;
  if (input.source.length !== lines.length || input.translated.length !== lines.length) {
    throw Error('翻訳元と翻訳後の行数が台本と一致しません。');
  }

  for (let i = 0; i < lines.length; i += 1) {
    const sourceText = input.source[i];
    const translatedText = input.translated[i];
    if (typeof sourceText !== 'string' || typeof translatedText !== 'string') {
      throw Error('翻訳元と翻訳後の本文は文字列で指定してください。');
    }
    const line = lines[i];
    if (!isObject(line) || typeof line.speaker !== 'string' || typeof line.text !== 'string') {
      throw Error('台本の行データが不正です。');
    }
    if (!Object.hasOwn(script.cast, line.speaker) || !isObject(script.cast[line.speaker])) {
      throw Error('台本の配役がありません。');
    }
    if (sourceText !== line.text) {
      throw Error('翻訳元の本文が現在の台本と一致しません。台本を読み込み直してください。');
    }
    if (translatedText !== sourceText && !translatedText.trim()) {
      throw Error('翻訳後の本文が空の行があります。');
    }
  }

  const issue = scriptEditIssue(script);
  if (issue) throw Error(issue);

  const next = structuredClone(script);
  const translatedLines: number[] = [];
  const unchangedLines: number[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (input.translated[i] === input.source[i]) {
      unchangedLines.push(i);
      continue;
    }
    const line = next.lines[i];
    line.text = input.translated[i];
    for (const field of TRANSLATION_COPY_STALE_FIELDS) delete line[field];
    translatedLines.push(i);
  }

  const nextIssue = scriptEditIssue(next);
  if (nextIssue) throw Error(nextIssue);

  return { script: next, language, translatedLines, unchangedLines };
}

/**
 * Build a shelf title that carries the target language and never collides
 * with an existing work name. Mirrors the suffix counting used for copies.
 */
export function translationCopyTitle(
  name: string,
  language: string,
  existingNames: Iterable<string> = [],
): string {
  const base = typeof name === 'string' && name.trim() ? name : '作品';
  const lang = typeof language === 'string' ? language.trim() : '';
  if (!lang) throw Error('翻訳先の言語が指定されていません。');
  const taken = new Set<string>();
  for (const existing of existingNames) {
    if (typeof existing === 'string') taken.add(existing);
  }
  const first = `${base}（${lang}）`;
  if (!taken.has(first)) return first;
  for (let i = 2; ; i += 1) {
    const candidate = `${base}（${lang}${i}）`;
    if (!taken.has(candidate)) return candidate;
  }
}

export function translationCopyFileName(title: string): string {
  return `${title}.byobu`;
}
