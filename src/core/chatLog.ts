/**
 * One chat as a file. The conversation sits where RisuAI logs have it; what only
 * this editor knows (stage, place, memory, the script it started from) is kept
 * beside it in `byobu`. Reading trusts nothing: every field is rebuilt.
 */
import type { ChatMessage, SessionRecord } from '../types/storage';
import type { ChatStageSnapshot } from './chatStageParser';
import { cleanMotionNow } from './motionNow.ts';
import { sanitizeSessionBackdrop, type SessionBackdropEvent } from './backdrop.ts';
import { normalizeSessionMemory } from './longTermMemory.ts';
import { sanitizeScriptContext } from './scriptContext.ts';

export const CHAT_LOG_FORMAT = 'byobu-chat';
export const CHAT_LOG_VERSION = 1;
export const CHAT_LOG_MAX_BYTES = 50 * 1024 * 1024;
const MAX_MESSAGES = 100_000;
const MAX_EVENTS = 10_000;
function checkEventCount(events: unknown): void {
  if (Array.isArray(events) && events.length > MAX_EVENTS) throw Error('チャットの操作履歴が1万件を超えています。1ファイルのチャットログでは扱えません。作品棚のバックアップをお使いください。');
}

export type ParsedChatLog = Omit<SessionRecord, 'id' | 'cartridgeId' | 'updatedAt'> & { work: string };

type Obj = Record<string, any>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const UNSAFE = new Set(['__proto__', 'prototype', 'constructor']);

function record<T>(raw: unknown, keep: (v: unknown) => v is T): Record<string, T> | undefined {
  if (!isObj(raw)) return undefined;
  const entries = Object.entries(raw).filter((e): e is [string, T] => !UNSAFE.has(e[0]) && keep(e[1]));
  return entries.length ? Object.fromEntries(entries) : undefined;
}
const str = (v: unknown): v is string => typeof v === 'string';
const bool = (v: unknown): v is boolean => typeof v === 'boolean';

/** Values of a script engine: plain JSON, without keys that reach a prototype. */
const TOO_DEEP = 'チャットログの変数の入れ子が深すぎるため、読み込めません。';
function plainValue(raw: unknown, depth = 0, tooDeep = TOO_DEEP): unknown {
  if (raw === null || str(raw) || bool(raw) || num(raw)) return raw;
  if (depth > 64) throw Error(tooDeep);
  if (Array.isArray(raw)) return raw.map((v) => plainValue(v, depth + 1, tooDeep) ?? null);
  if (!isObj(raw)) return undefined;
  return Object.fromEntries(Object.entries(raw).filter(([k]) => !UNSAFE.has(k)).map(([k, v]) => [k, plainValue(v, depth + 1, tooDeep)]).filter(([, v]) => v !== undefined));
}

function snapshot(raw: unknown): ChatStageSnapshot | undefined {
  if (!isObj(raw)) return undefined;
  const axes = record(raw.axes, str), flags = record(raw.flags, bool), stats = record(raw.stats, str), motions = cleanMotionNow(raw.motions);
  return {
    emotions: record(raw.emotions, str) ?? {},
    ...(text(raw.activeSpeaker) ? { activeSpeaker: raw.activeSpeaker } : {}),
    ...(axes ? { axes } : {}), ...(text(raw.location) ? { location: raw.location } : {}),
    ...(flags ? { flags } : {}), ...(stats ? { stats } : {}),
    ...(Object.keys(motions).length ? { motions } : {}),
  };
}

function message(raw: unknown, number: number, used: Set<string>): ChatMessage {
  if (!isObj(raw) || (raw.role !== 'user' && raw.role !== 'char') || typeof raw.data !== 'string') {
    throw Error(`チャットログの${number}件目の発言が不正です。`);
  }
  const out: ChatMessage = { role: raw.role, data: raw.data };
  if (num(raw.time)) out.time = raw.time;
  if (text(raw.id)) {
    if (used.has(raw.id)) throw Error(`チャットログの${number}件目の発言が不正です。`);
    used.add(raw.id); out.id = raw.id;
  }
  if (Array.isArray(raw.swipes) && raw.swipes.length) {
    const at = raw.activeSwipe ?? 0;
    // The reply on screen is one of its variants; anything else would change on a swipe.
    if (!raw.swipes.every(str) || !Number.isInteger(at) || raw.swipes[at] !== raw.data) throw Error(`チャットログの${number}件目の発言が不正です。`);
    out.swipes = [...raw.swipes]; out.activeSwipe = at;
    if (Array.isArray(raw.stageSnapshots)) out.stageSnapshots = raw.swipes.map((_: string, i: number) => snapshot(raw.stageSnapshots[i]));
    if (Array.isArray(raw.cuts) && raw.cuts.includes(true)) out.cuts = raw.swipes.map((_: string, i: number) => raw.cuts[i] === true);
    if (Array.isArray(raw.sentFrom)) {
      const ids = raw.swipes.map((_: string, i: number) => {
        const id = raw.sentFrom[i];
        return text(id) && id !== out.id && used.has(id) ? id : null;
      });
      if (ids.some(Boolean)) out.sentFrom = ids;
    }
    if (Array.isArray(raw.scriptSent)) {
      const sent = raw.swipes.map((_: string, i: number) => {
        const s = raw.scriptSent[i];
        return isObj(s) && Number.isInteger(s.lines) && s.lines >= 0 ? { lines: s.lines, ...(s.part === true ? { part: true as const } : {}) } : null;
      });
      if (sent.some(Boolean)) out.scriptSent = sent;
    }
  }
  if (num(raw.elapsedMs)) out.elapsedMs = raw.elapsedMs;
  if (text(raw.presetName)) out.presetName = raw.presetName;
  const backdrop = sanitizeSessionBackdrop(raw.backdrop);
  if (backdrop) out.backdrop = backdrop;
  if (text(raw.locationId)) out.locationId = raw.locationId;
  return out;
}

export function buildChatLog(session: SessionRecord, work: string, exportedAt = Date.now()): string {
  const { messages, title, fmIndex, scriptstate, kind, memory, worldManualEvents, backdropEvents, worldVars, engineOptionIds, scriptContext, scriptContextOff } = session;
  checkEventCount(worldManualEvents);
  const log = {
    type: 'risuChat',
    ver: 1,
    data: { name: title, message: messages, fmIndex, scriptstate },
    byobu: {
      format: CHAT_LOG_FORMAT, version: CHAT_LOG_VERSION, exportedAt, work, kind: kind ?? 'chat',
      memory, worldManualEvents, backdropEvents, worldVars, engineOptionIds, scriptContext,
      ...(scriptContextOff ? { scriptContextOff } : {}),
    },
  };
  // What cannot be read back is not written.
  plainValue(worldVars, 0, 'チャットの変数の入れ子が深すぎるため、1つのファイルに保存できません。作品棚のバックアップなら保存できます。');
  // Easy to read while small. A large one must still open again.
  const size = (s: string) => new TextEncoder().encode(s).length;
  const compact = JSON.stringify(log);
  if (size(compact) > CHAT_LOG_MAX_BYTES || messages.length > MAX_MESSAGES) {
    throw Error('チャットが大きすぎるため、1つのファイルに保存できません（上限 50MB）。作品棚のバックアップなら保存できます。');
  }
  return compact.length < 1_000_000 ? JSON.stringify(log, null, 1) : compact;
}

export function isChatLog(raw: unknown): boolean {
  return isObj(raw) && isObj(raw.byobu) && raw.byobu.format === CHAT_LOG_FORMAT;
}

export function parseChatLog(raw: any): ParsedChatLog {
  const own = raw.byobu as Obj, body = raw.data;
  if (Number.isInteger(own.version) && own.version > CHAT_LOG_VERSION) throw Error('新しい版の屏風エディタで保存されたチャットログのため、読み込めません。');
  if (own.version !== CHAT_LOG_VERSION || !isObj(body) || !Array.isArray(body.message) || body.message.length > MAX_MESSAGES) throw Error('チャットログの内容が不正です。');
  const used = new Set<string>();
  const messages = body.message.map((m: unknown, i: number) => message(m, i + 1, used));
  const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.slice(-MAX_EVENTS).filter(isObj) : []);
  const anchor = (v: unknown): string | null => (text(v) ? v : null);

  checkEventCount(own.worldManualEvents);
  const manual = list(own.worldManualEvents).flatMap((e) => {
    const axes = record(e.axes, str);
    return axes ? [{ atMessageId: anchor(e.atMessageId), axes, ...(num(e.createdAt) ? { createdAt: e.createdAt } : {}) }] : [];
  });
  const events = list(own.backdropEvents).flatMap((e, i): SessionBackdropEvent[] => {
    const clean = sanitizeSessionBackdrop(e) ?? (text(e.locationId) ? { locationId: e.locationId } : null);
    return clean ? [{ ...clean, id: text(e.id) ? e.id : `log-${i}`, atMessageId: anchor(e.atMessageId), ...(num(e.createdAt) ? { createdAt: e.createdAt } : {}) }] : [];
  });
  const vars = isObj(own.worldVars) ? plainValue(own.worldVars) as Record<string, unknown> : {};
  const options = record(own.engineOptionIds, (v): v is string[] => Array.isArray(v) && v.every(str));
  const memory = isObj(own.memory) ? normalizeSessionMemory(own.memory as any, true) : undefined;
  if (memory) memory.summarizedUpTo = Math.max(0, Math.min(messages.length, Math.floor(Number(memory.summarizedUpTo)) || 0));
  const script = sanitizeScriptContext(own.scriptContext);
  return {
    work: str(own.work) ? own.work : '',
    kind: own.kind === 'risu' ? 'risu' : 'chat',
    title: str(body.name) && body.name.trim() ? body.name.trim().slice(0, 200) : 'チャット',
    fmIndex: Number.isInteger(body.fmIndex) && body.fmIndex >= -1 && body.fmIndex < 1000 ? body.fmIndex : 0,
    messages,
    scriptstate: record(body.scriptstate, str) ?? {},
    ...(memory ? { memory } : {}),
    ...(manual.length ? { worldManualEvents: manual } : {}),
    ...(events.length ? { backdropEvents: events } : {}),
    ...(Object.keys(vars).length ? { worldVars: vars } : {}),
    ...(options ? { engineOptionIds: options } : {}),
    ...(script ? { scriptContext: script } : own.scriptContextOff === true ? { scriptContextOff: true } : {}),
  };
}

/** A title not yet used in the work: "チャット 1 (2)". */
export function uniqueChatTitle(title: string, taken: ReadonlyArray<string>): string {
  let next = title;
  for (let n = 2; taken.includes(next); n += 1) next = `${title} (${n})`;
  return next;
}

export function chatLogFileName(work: string, title: string, at = new Date()): string {
  const clean = (s: string) => s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim().slice(0, 60);
  const day = [at.getFullYear(), at.getMonth() + 1, at.getDate()].map((n) => String(n).padStart(2, '0')).join('');
  return `${clean(work) || 'byobu'}_${clean(title) || 'chat'}_${day}.json`;
}
