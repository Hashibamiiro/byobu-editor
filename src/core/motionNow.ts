import { STRENGTHS, strengthOf, UTMOST, type Motion, type Strength } from './poise.ts';

/**
 * How much more or less a character moves just now than it usually does, as a reply or a script engine
 * has said: out of breath, or quite still. Kept flat, `actor:strength` -> how many times the usual, like
 * the other states that hang on messages; 1 is as usual again.
 */
export type MotionNow = Record<string, number>;

const MOST = 4;
const UNSAFE = new Set(['__proto__', 'constructor', 'prototype']);
/** What an LLM writes when it goes by the words of the guide. */
const WORDS: Record<string, Strength> = { 呼吸: 'breath', 首: 'head', 髪: 'sway', 重心: 'lean', 胸: 'chest', 胸元: 'chest', 腰: 'hip', 腰まわり: 'hip', 口: 'mouth', 目: 'eye' };
const AS_USUAL = /^(normal|reset|標準|通常)$/i;

const strengthNamed = (name: string): Strength | undefined => (STRENGTHS as ReadonlyArray<string>).includes(name) ? (name as Strength) : Object.hasOwn(WORDS, name) ? WORDS[name] : undefined;
function times(raw: unknown): number | undefined {
  const text = typeof raw === 'string' ? raw.trim() : raw, share = typeof text === 'string' && text.endsWith('%');
  const n = typeof text === 'number' ? text : typeof text === 'string' && text ? Number(share ? text.slice(0, -1) : text) : NaN;
  return Number.isFinite(n) ? Math.round(Math.max(0, Math.min(MOST, share ? n / 100 : n)) * 100) / 100 : undefined;
}

/** By id, by name, or all of them. */
function actorsNamed(name: string, cast: unknown): string[] {
  if (!cast || typeof cast !== 'object') return [];
  const all = Object.entries(cast as Record<string, any>).filter(([id, a]) => id !== 'narrator' && !UNSAFE.has(id) && a && typeof a === 'object').map(([id, a]) => [id, typeof a.name === 'string' ? a.name.trim() : ''] as const);
  if (name === '*') return all.map(([id]) => id);
  const one = all.find(([id]) => id === name) ?? all.find(([, called]) => called === name);
  return one ? [one[0]] : [];
}
const usual = (id: string): MotionNow => Object.fromEntries(STRENGTHS.map((s) => [`${id}:${s}`, 1]));

/** `{ gofun: { breath: 2 }, "*": "normal" }`, as a script engine gives it. */
export function readMotionNow(raw: unknown, cast: unknown): MotionNow {
  const out: MotionNow = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  // Whoever is named goes before all.
  for (const [name, value] of Object.entries(raw).sort(([a], [b]) => Number(b === '*') - Number(a === '*'))) {
    for (const id of actorsNamed(name.trim(), cast)) {
      if (typeof value === 'string' && AS_USUAL.test(value.trim())) Object.assign(out, usual(id));
      else if (value && typeof value === 'object') for (const [word, much] of Object.entries(value)) {
        const strength = strengthNamed(word), n = times(much);
        if (strength && n !== undefined) out[`${id}:${strength}`] = n;
      }
    }
  }
  return out;
}

/** What stands in `[[byobu:motion=胡粉:breath=2,head=1.5]]`, or `胡粉:normal`. */
export function parseMotionTag(text: string, cast: unknown): MotionNow {
  const said = text.replace(/[：]/g, ':').replace(/[＝]/g, '=').replace(/[，、]/g, ','), cut = said.indexOf(':');
  if (cut < 1) return {};
  const name = said.slice(0, cut).trim(), rest = said.slice(cut + 1).trim();
  return readMotionNow({ [name]: AS_USUAL.test(rest) ? rest : Object.fromEntries(rest.split(',').map((p) => p.split('=').map((x) => x.trim())).filter((p) => p.length === 2)) }, cast);
}

/** The same from a file or a stored chat. */
export function cleanMotionNow(raw: unknown): MotionNow {
  const out: MotionNow = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  // One legal cast may have far more than 256 actor-strength pairs. The file reader
  // enforces its byte limit; validate each own value without duplicating the entry list.
  for (const key in raw) {
    if (!Object.hasOwn(raw, key)) continue;
    const value = (raw as Record<string, unknown>)[key];
    const cut = key.lastIndexOf(':'), n = typeof value === 'number' ? times(value) : undefined;
    if (cut > 0 && !UNSAFE.has(key.slice(0, cut)) && (STRENGTHS as ReadonlyArray<string>).includes(key.slice(cut + 1)) && n !== undefined) out[key] = n;
  }
  return out;
}

/** The movement of a character as it is just now. What its author has stopped stays still. */
export function movedBy(motion: Motion, id: string, now: MotionNow): Motion {
  let out = motion;
  for (const s of STRENGTHS) {
    const n = now[`${id}:${s}`];
    if (n === undefined || n === 1) continue;
    const v = Math.min(UTMOST[s], strengthOf(motion, s) * n);
    out = { ...out, [s]: s === 'breath' ? v || false : v };
  }
  return out;
}

/** By character, as a script engine is told of it; what is as usual is left out. */
export function motionNowByActor(now: MotionNow): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  for (const [key, n] of Object.entries(now)) if (n !== 1) { const cut = key.lastIndexOf(':'); (out[key.slice(0, cut)] ??= {})[key.slice(cut + 1)] = n; }
  return out;
}

/** One line for the prompt, so that a reply knows what an earlier one has left going on. */
export function describeMotionNow(now: MotionNow, cast: unknown): string {
  const said = Object.entries(motionNowByActor(now)).flatMap(([id, all]) => {
    const actor = (cast as Record<string, any> | undefined)?.[id];
    return actor ? [`${typeof actor.name === 'string' && actor.name.trim() ? actor.name.trim() : id}（${Object.entries(all).map(([s, n]) => `${s}=${n}`).join(', ')}）`] : [];
  });
  return said.length ? `立ち絵の動き: ${said.join('、')}` : '';
}
