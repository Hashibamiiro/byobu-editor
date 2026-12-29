/**
 * Explicit reading-text drafts (読み上げ文の下書き).
 *
 * A draft stores only the reading text (including tags), voice id and seed for
 * one stable native line (`line.lineId`). It is kept separately from the
 * displayed script text, the adopted take/audio and the .charx/.byobu/backup
 * formats. Drafts never generate or adopt audio.
 *
 * Pure helpers here are shared by TakeEditor, the targeted store transaction
 * and the export exclusions (publicVoice, packAudio, project, backup).
 */

export const TAKE_DRAFT_FIELD = 'takeDraft';
export const TAKE_DRAFT_CONSENT_PREFIX = 'byobu:take-draft-consent:v1:';
export const TAKE_DRAFT_LIMITS = {
  text: 100000,
  voice: 200,
  seed: 20,
} as const;

export type TakeDraftSnapshot = {
  text: string;
  voice: string;
  seed: string;
};

export type TakeDraft = TakeDraftSnapshot & {
  /** Script line text when the draft was saved (used only for a stale hint). */
  sourceText: string;
  /** Script line speaker id when the draft was saved (used only for a stale hint). */
  sourceSpeaker: string;
  /** Revision stamp; changes on every save, even within the same millisecond. */
  savedAt: number;
};

export type TakeDraftOptions = {
  lineId?: string;
  expectedSavedAt?: number | null;
  now?: number;
  lineIdFactory?: (used: Set<string>) => string;
};

export type TakeDraftSavePlan = {
  script: any;
  lineIndex: number;
  lineId: string;
  draft: TakeDraft;
};

export type TakeDraftDeletePlan = {
  script: any;
  lineIndex: number;
  lineId: string;
};

const isObject = (value: unknown): value is Record<string, any> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const isSafeRevision = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

function validSeed(seed: string): boolean {
  if (seed === '') return true;
  if (!/^\d+$/.test(seed)) return false;
  if (seed.length > TAKE_DRAFT_LIMITS.seed) return false;
  const value = Number(seed);
  return Number.isSafeInteger(value) && value >= 0;
}

/** Validate editor input without trimming away tags or the exact seed text. */
export function normalizeTakeDraftInput(raw: unknown): TakeDraftSnapshot {
  if (!isObject(raw)) throw Error('下書きの内容が不正です。');
  const { text, voice, seed } = raw;
  if (typeof text !== 'string' || text.length > TAKE_DRAFT_LIMITS.text) {
    throw Error(`下書きの読み上げ文は${TAKE_DRAFT_LIMITS.text}文字以内の文字列で指定してください。`);
  }
  if (typeof voice !== 'string' || voice.length > TAKE_DRAFT_LIMITS.voice) {
    throw Error(`下書きの音声IDは${TAKE_DRAFT_LIMITS.voice}文字以内の文字列で指定してください。`);
  }
  if (typeof seed !== 'string' || !validSeed(seed)) {
    throw Error('下書きのSeedは0以上の整数で指定してください。');
  }
  return { text, voice, seed };
}

/** Read a stored draft; malformed or missing values are treated as no draft. */
export function readTakeDraft(line: unknown): TakeDraft | null {
  if (!isObject(line)) return null;
  const raw = line[TAKE_DRAFT_FIELD];
  if (raw === undefined || raw === null) return null;
  if (!isObject(raw)) return null;
  const { text, voice, seed, sourceText, sourceSpeaker, savedAt } = raw;
  if (typeof text !== 'string' || text.length > TAKE_DRAFT_LIMITS.text) return null;
  if (typeof voice !== 'string' || voice.length > TAKE_DRAFT_LIMITS.voice) return null;
  if (typeof seed !== 'string' || !validSeed(seed)) return null;
  if (typeof sourceText !== 'string' || typeof sourceSpeaker !== 'string') return null;
  if (!isSafeRevision(savedAt)) return null;
  return { text, voice, seed, sourceText, sourceSpeaker, savedAt };
}

export function sameTakeDraftSnapshot(
  a: Pick<TakeDraftSnapshot, 'text' | 'voice' | 'seed'>,
  b: Pick<TakeDraftSnapshot, 'text' | 'voice' | 'seed'>,
): boolean {
  return a.text === b.text && a.voice === b.voice && a.seed === b.seed;
}

/** True when the script line text or speaker changed after the draft was saved. */
export function draftSourceChanged(
  draft: TakeDraft,
  line: { text?: unknown; speaker?: unknown } | null | undefined,
): boolean {
  return draft.sourceText !== line?.text || draft.sourceSpeaker !== line?.speaker;
}

function resolveLineIndex(script: any, index: number, lineId?: string): number {
  if (!isObject(script) || !Array.isArray(script.lines)) throw Error('台本がありません。');
  if (lineId !== undefined) {
    if (typeof lineId !== 'string' || !lineId.trim()) throw Error('行IDが不正です。');
    const found = script.lines.findIndex((line: any) => isObject(line) && line.lineId === lineId);
    if (found < 0) {
      throw Error('行が移動または削除されたため下書きを操作できません。台本を読み込み直してください。');
    }
    return found;
  }
  if (!Number.isInteger(index) || index < 0 || index >= script.lines.length) {
    throw Error('行番号が不正です。');
  }
  if (!isObject(script.lines[index])) throw Error('行データが不正です。');
  return index;
}

function usedLineIds(script: any, skipIndex: number): Set<string> {
  const used = new Set<string>();
  for (const [i, line] of script.lines.entries()) {
    if (i === skipIndex || !isObject(line)) continue;
    if (typeof line.lineId === 'string' && line.lineId.trim()) used.add(line.lineId);
  }
  return used;
}

function lineIdentity(script: any, index: number, line: any, options: TakeDraftOptions): string {
  if (typeof line.lineId === 'string' && line.lineId.trim()) return line.lineId;
  const used = usedLineIds(script, index);
  const factory = options.lineIdFactory ?? (() => `line-${defaultId()}`);
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const candidate = factory(used);
    if (typeof candidate === 'string' && candidate.trim() && !used.has(candidate)) return candidate;
  }
  throw Error('下書きを紐づける行IDを作成できませんでした。');
}

function defaultId(): string {
  const c = (globalThis as any).crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  if (c && typeof c.getRandomValues === 'function') {
    const b = c.getRandomValues(new Uint8Array(16));
    return Array.from(b, (v: number) => v.toString(16).padStart(2, '0')).join('');
  }
  return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`;
}

function nextSavedAt(existing: TakeDraft | null, now?: number): number {
  let stamp = Math.trunc(now ?? Date.now());
  if (!Number.isSafeInteger(stamp) || stamp < 0) stamp = 0;
  if (existing && stamp <= existing.savedAt) stamp = existing.savedAt + 1;
  return stamp;
}

function assertExpectedRevision(existing: TakeDraft | null, options: TakeDraftOptions): void {
  if (options.expectedSavedAt === undefined) return;
  const actual = existing?.savedAt ?? null;
  if (options.expectedSavedAt !== actual) {
    throw Error('下書きがほかの編集で更新されています。読み込み直してください。');
  }
}

/**
 * Put a draft on one line (resolved by stable lineId when provided). The line
 * text, speaker, audio references, voice review and every other field stay
 * untouched. A legacy line without an id receives one so later insert/move
 * keeps the draft attached to the same native line.
 */
export function planTakeDraftSave(
  script: any,
  index: number,
  input: unknown,
  options: TakeDraftOptions = {},
): TakeDraftSavePlan {
  const snapshot = normalizeTakeDraftInput(input);
  const lineIndex = resolveLineIndex(script, index, options.lineId);
  const sourceLine = script.lines[lineIndex];
  if (typeof sourceLine.text !== 'string' || typeof sourceLine.speaker !== 'string') {
    throw Error('下書きを保存する行の本文または話者が不正です。');
  }
  const existing = readTakeDraft(sourceLine);
  assertExpectedRevision(existing, options);
  const lineId = lineIdentity(script, lineIndex, sourceLine, options);
  const next = structuredClone(script);
  const nextLine = next.lines[lineIndex];
  nextLine.lineId = lineId;
  const draft: TakeDraft = {
    ...snapshot,
    sourceText: sourceLine.text,
    sourceSpeaker: sourceLine.speaker,
    savedAt: nextSavedAt(existing, options.now),
  };
  nextLine[TAKE_DRAFT_FIELD] = draft;
  return { script: next, lineIndex, lineId, draft };
}

/** Remove only the draft from one line. Other fields and lines are untouched. */
export function planTakeDraftDelete(
  script: any,
  index: number,
  options: TakeDraftOptions = {},
): TakeDraftDeletePlan {
  const lineIndex = resolveLineIndex(script, index, options.lineId);
  const sourceLine = script.lines[lineIndex];
  const existing = readTakeDraft(sourceLine);
  const hasField = Object.hasOwn(sourceLine, TAKE_DRAFT_FIELD);
  if (!existing && !hasField) throw Error('削除する下書きがありません。');
  if (options.expectedSavedAt !== undefined) {
    if (existing) assertExpectedRevision(existing, options);
    else if (options.expectedSavedAt !== null) assertExpectedRevision(null, options);
  }
  const lineId = typeof sourceLine.lineId === 'string' && sourceLine.lineId.trim() ? sourceLine.lineId : '';
  const next = structuredClone(script);
  delete next.lines[lineIndex][TAKE_DRAFT_FIELD];
  return { script: next, lineIndex, lineId };
}

/**
 * Remove draft metadata from one line. Returns the original object when there
 * is nothing to strip so export code can skip extra copies on clean data.
 */
export function stripTakeDraftFromLine<T>(line: T): T {
  if (!isObject(line) || !Object.hasOwn(line, TAKE_DRAFT_FIELD)) return line;
  const copy: Record<string, any> = { ...line };
  delete copy[TAKE_DRAFT_FIELD];
  return copy as T;
}

export function stripTakeDraftsFromScript(script: any): any {
  if (!isObject(script) || !Array.isArray(script.lines)) return script;
  if (!script.lines.some((line: any) => isObject(line) && Object.hasOwn(line, TAKE_DRAFT_FIELD))) return script;
  return { ...script, lines: script.lines.map((line: any) => stripTakeDraftFromLine(line)) };
}

export function stripTakeDraftsFromCard(card: any): any {
  if (!isObject(card) || !isObject(card.data) || !isObject(card.data.extensions)) return card;
  const script = card.data.extensions.byobu;
  const stripped = stripTakeDraftsFromScript(script);
  if (stripped === script) return card;
  return {
    ...card,
    data: {
      ...card.data,
      extensions: { ...card.data.extensions, byobu: stripped },
    },
  };
}

export function stripTakeDraftsFromWork<T>(work: T): T {
  if (!isObject(work)) return work;
  const card = (work as any).card;
  const stripped = stripTakeDraftsFromCard(card);
  if (stripped === card) return work;
  return { ...(work as any), card: stripped } as T;
}

/** Validate a line's optional takeDraft field; returns an error message if malformed. */
export function takeDraftIssue(line: unknown, prefix = ''): string | null {
  if (!isObject(line) || !Object.hasOwn(line, TAKE_DRAFT_FIELD) || line[TAKE_DRAFT_FIELD] === undefined) {
    return null;
  }
  if (readTakeDraft(line)) return null;
  return `${prefix}読み上げ下書きの形式が不正です。`;
}

/**
 * Normalize a valid draft on one line (dropping unknown extra fields) or strip
 * it if malformed. Returns the original object when there is no draft field.
 */
export function sanitizeTakeDraftOnLine<T>(line: T): T {
  if (!isObject(line) || !Object.hasOwn(line, TAKE_DRAFT_FIELD)) return line;
  const draft = readTakeDraft(line);
  if (!draft) return stripTakeDraftFromLine(line);
  return { ...line, [TAKE_DRAFT_FIELD]: draft } as T;
}

export function sanitizeTakeDraftsInScript(script: any): any {
  if (!isObject(script) || !Array.isArray(script.lines)) return script;
  if (!script.lines.some((line: any) => isObject(line) && Object.hasOwn(line, TAKE_DRAFT_FIELD))) return script;
  return { ...script, lines: script.lines.map((line: any) => sanitizeTakeDraftOnLine(line)) };
}

export function sanitizeTakeDraftsInCard(card: any): any {
  if (!isObject(card) || !isObject(card.data) || !isObject(card.data.extensions)) return card;
  const script = card.data.extensions.byobu;
  const sanitized = sanitizeTakeDraftsInScript(script);
  if (sanitized === script) return card;
  return {
    ...card,
    data: {
      ...card.data,
      extensions: { ...card.data.extensions, byobu: sanitized },
    },
  };
}

export function sanitizeTakeDraftsInWork<T>(work: T): T {
  if (!isObject(work)) return work;
  const card = (work as any).card;
  const sanitized = sanitizeTakeDraftsInCard(card);
  if (sanitized === card) return work;
  return { ...(work as any), card: sanitized } as T;
}

export function countTakeDraftsInScript(script: any): number {
  if (!isObject(script) || !Array.isArray(script.lines)) return 0;
  let count = 0;
  for (const line of script.lines) {
    if (readTakeDraft(line)) count += 1;
  }
  return count;
}

export function countTakeDraftsInCard(card: any): number {
  if (!isObject(card) || !isObject(card.data) || !isObject(card.data.extensions)) return 0;
  return countTakeDraftsInScript(card.data.extensions.byobu);
}

export function countTakeDraftsInWork(work: any): number {
  if (!isObject(work)) return 0;
  return countTakeDraftsInCard((work as any).card);
}

export function takeDraftConsentKey(workId: string): string {
  if (typeof workId !== 'string' || !workId.trim()) throw Error('作品IDが不正です。');
  return TAKE_DRAFT_CONSENT_PREFIX + workId;
}

type ConsentReadStorage = Pick<Storage, 'getItem'>;
type ConsentWriteStorage = Pick<Storage, 'setItem' | 'removeItem'>;
type ConsentClearStorage = Pick<Storage, 'removeItem'> & Partial<Pick<Storage, 'length' | 'key'>>;

function defaultLocalStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function consentStorageKeys(target: ConsentClearStorage): string[] {
  if (typeof target.key === 'function' && typeof target.length === 'number') {
    const keys: string[] = [];
    for (let i = 0; i < target.length; i += 1) {
      const key = target.key(i);
      if (typeof key === 'string') keys.push(key);
    }
    return keys;
  }
  return Object.keys(target);
}

export function hasTakeDraftConsent(
  workId: string,
  storage?: ConsentReadStorage | null,
): boolean {
  const target = storage === undefined ? defaultLocalStorage() : storage;
  if (!target) return false;
  try {
    return target.getItem(takeDraftConsentKey(workId)) === '1';
  } catch {
    return false;
  }
}

export function setTakeDraftConsent(
  workId: string,
  allowed: boolean,
  storage?: ConsentWriteStorage | null,
): void {
  const target = storage === undefined ? defaultLocalStorage() : storage;
  if (!target) throw Error('このブラウザでは下書きの端末保存設定を保存できません。');
  const key = takeDraftConsentKey(workId);
  try {
    if (allowed) target.setItem(key, '1');
    else target.removeItem(key);
  } catch (error) {
    throw Error('下書きの端末保存設定を保存できませんでした。空き容量やブラウザの設定を確認してください。', { cause: error });
  }
}

export function clearAllTakeDraftConsent(storage?: ConsentClearStorage | null): void {
  const target = storage === undefined ? defaultLocalStorage() : storage;
  if (!target) return;
  for (const key of consentStorageKeys(target)) {
    if (!key.startsWith(TAKE_DRAFT_CONSENT_PREFIX)) continue;
    try { target.removeItem(key); } catch { /* Best effort cleanup */ }
  }
}

export function pruneTakeDraftConsent(
  validIds: Set<string>,
  storage?: ConsentClearStorage | null,
): void {
  const target = storage === undefined ? defaultLocalStorage() : storage;
  if (!target) return;
  for (const key of consentStorageKeys(target)) {
    if (!key.startsWith(TAKE_DRAFT_CONSENT_PREFIX)) continue;
    const workId = key.slice(TAKE_DRAFT_CONSENT_PREFIX.length);
    if (!validIds.has(workId)) {
      try { target.removeItem(key); } catch { /* Best effort cleanup */ }
    }
  }
}

function quotaLike(error: unknown): boolean {
  const e = error as { name?: unknown; code?: unknown; message?: unknown } | null;
  return e?.name === 'QuotaExceededError' || e?.name === 'NS_ERROR_DOM_QUOTA_REACHED'
    || e?.code === 22 || e?.code === 1014 || /quota/i.test(String(e?.message ?? ''));
}

export function takeDraftError(error: unknown, action: 'save' | 'delete'): Error {
  const verb = action === 'save' ? '保存' : '削除';
  if (quotaLike(error)) {
    return Error(`下書きを${verb}できませんでした。端末の保存容量が不足しています（QuotaExceededError）。`, { cause: error });
  }
  if (error instanceof Error && error.message && /[\u3040-\u30ff\u4e00-\u9fff]/.test(error.message)) {
    return error;
  }
  return Error(`下書きを${verb}できませんでした。`, { cause: error });
}
