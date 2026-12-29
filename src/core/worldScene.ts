/**
 * Scenes entered from a character's own picture and left again: a small stage of
 * its own, with choices at the left, right and bottom. Nothing in the script or
 * the chat changes while one is open, so leaving is enough to be back.
 *
 * A `versus` axis is a game: the reader's choice is confirmed first, then the
 * character draws one of the same options, and `beats` decides.
 */
import { OUTFIT_KEYS, toLook, type Look } from './appearance.ts';

export type WorldSceneDock = 'left' | 'right' | 'bottom';

export type WorldSceneOption = {
  id: string;
  label: string;
  /** Picture behind the character; without one, the backdrop of the scene. */
  backdrop?: string;
  /** Registered expression / outfit of the character. For a versus axis: shown when drawn. */
  expression?: string;
  outfit?: string;
  /** What is seen and heard, one after another, when this is chosen. */
  steps?: SceneStep[];
  /** Told to the character in the chat, who then answers; its set lines are left out. {after} is the choice this one follows. */
  tell?: string;
  /** In an axis that follows another: what was chosen there is not used up, so this can be done again and again. */
  stays?: boolean;
  /** Another option of the same axis that has to be done first: one puts down a cup one has drunk from. */
  needs?: string;
  /** Options of the same axis this one wins against. */
  beats?: string[];
};

export type WorldSceneAxis = {
  id: string;
  label: string;
  dock: WorldSceneDock;
  applyMode: 'immediate' | 'confirm';
  versus?: boolean;
  /** Things to do, one at a time and as often as one likes, not a state one of them always describes. */
  act?: boolean;
  /** Only once something has been chosen in this other axis, which is used up by it: one drinks what has been poured. */
  after?: string;
  options: WorldSceneOption[];
};

/** One sound of a scene: a material, or part of it; otherwise the text is read aloud. */
export type SceneVoiceCue = { text?: string; audio?: string; startMs?: number; endMs?: number };

/** A sound of its own, heard together with the voice. `volume` is in percent. */
export type SceneSound = { audio: string; startMs?: number; endMs?: number; volume?: number };

export type SceneStep = {
  /** A registered expression, or any picture of the work. Without either, what was seen before stays. */
  expression?: string;
  picture?: string;
  /** Its text is also shown. */
  voice?: SceneVoiceCue;
  /** One after another. */
  sounds?: SceneSound[];
  /** At least this long. */
  ms?: number;
  /** Said in a chat as well, where the character otherwise finds its own words. */
  keep?: boolean;
  /** Only after this option of the axis it follows. */
  only?: string;
  /** Only the first time, only from the second on; or, of several in a row, another one each time. What `stays` begins anew with every new choice before it. */
  turn?: 'first' | 'again' | 'each';
};

/** `ready` is said while the reader chooses a hand, `call` as the hands are shown. Winning is the character's. */
export const SCENE_VOICES = ['open', 'ready', 'call', 'actorWin', 'actorLose', 'draw', 'leave'] as const;
export type SceneVoiceKey = (typeof SCENE_VOICES)[number];
export const SCENE_VOICE_LABELS: Record<SceneVoiceKey, string> = {
  open: '始めたとき',
  ready: '手を選び始めたとき',
  call: '手を出すとき',
  actorWin: '人物が勝ったとき',
  actorLose: '人物が負けたとき',
  draw: 'あいこのとき',
  leave: '終えるとき',
};

export type WorldScene = {
  id: string;
  /** Text of the button on the character's picture. */
  label: string;
  /** Cast id. */
  actor: string;
  exitLabel?: string;
  backdrop: string;
  /** Registered expression shown while no choice has one, as before the first hand. */
  expression?: string;
  /** Any picture of the work instead. */
  picture?: string;
  /** Drafted into the chat on leaving; {tally} is the score. */
  summary?: string;
  /** Sent into the chat after each round; {mine}, {theirs} and {result}. A sentence of its own when empty. */
  report?: string;
  voices?: Partial<Record<SceneVoiceKey, SceneVoiceCue>>;
  axes: WorldSceneAxis[];
};

export type SceneResult = 'win' | 'lose' | 'draw';

export type ScenePlay = {
  /** The outfit put on, '' the usual clothes; undefined as long as nothing is known of it. */
  worn?: string;
  chosen: Record<string, string>;
  preview: Record<string, string>;
  /** Made at the confirmation and kept: drawing the page again never draws the hand again. */
  drawn: { axis: string; mine: string; theirs: string; result: SceneResult } | null;
  /** What the character says just now. */
  said?: string;
  /** What the last step has left on the stage. */
  shown?: { expression?: string; picture?: string };
  /** How often something has been done, by axis, and by option with the one it followed. */
  done?: Record<string, number>;
  /** By axis: how often each option has been done with what is chosen in the axis it follows. */
  since?: Record<string, Record<string, number>>;
  tally: Record<SceneResult, number>;
};

/** Limits of the editor. */
export const MAX_WORLD_SCENES = 24;
export const MAX_SCENE_AXES = 8;
export const MAX_SCENE_OPTIONS = 12;

const UNSAFE = new Set(['__proto__', 'constructor', 'prototype']);
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const key = (v: unknown, fallback = ''): string => { const s = text(v); return s && !UNSAFE.has(s) ? s : fallback; };

/** What the author wrote, spaces and all; '' when there is nothing but spaces. */
const prose = (v: unknown): string => (typeof v === 'string' && v.trim() ? v : '');

function sanitizeVoices(raw: unknown): WorldScene['voices'] {
  if (!isObj(raw)) return undefined;
  const out: NonNullable<WorldScene['voices']> = {};
  for (const name of SCENE_VOICES) {
    const cue = sanitizeCue(Object.hasOwn(raw, name) ? raw[name] : undefined);
    if (cue) out[name] = cue;
  }
  return Object.keys(out).length ? out : undefined;
}

const whole = (v: unknown) => (Number.isSafeInteger(v) && (v as number) > 0 ? v as number : 0);
function sanitizeCue(cue: unknown): SceneVoiceCue | undefined {
  if (!isObj(cue)) return undefined;
  const said = prose(cue.text), audio = text(cue.audio);
  if (!said && !audio) return undefined;
  const startMs = audio ? whole(cue.startMs) : 0, endMs = audio ? whole(cue.endMs) : 0;
  return {
    ...(said ? { text: said } : {}), ...(audio ? { audio } : {}),
    ...(startMs ? { startMs } : {}), ...(endMs > startMs ? { endMs } : {}),
  };
}

function sanitizeSteps(raw: unknown): SceneStep[] {
  return (Array.isArray(raw) ? raw : []).filter(isObj).map((s): SceneStep => {
    const expression = text(s.expression), picture = expression ? '' : text(s.picture), voice = sanitizeCue(s.voice), only = key(s.only), ms = whole(s.ms);
    const sounds = (Array.isArray(s.sounds) ? s.sounds : []).flatMap((x: unknown): SceneSound[] => {
      const cue = isObj(x) ? sanitizeCue({ ...x, text: '' }) : undefined, volume = isObj(x) ? whole(x.volume) : 0;
      return cue?.audio ? [{ ...cue, audio: cue.audio, ...(volume && volume !== 100 ? { volume } : {}) }] : [];
    });
    return {
      ...(expression ? { expression } : {}), ...(picture ? { picture } : {}), ...(voice ? { voice } : {}), ...(sounds.length ? { sounds } : {}),
      ...(ms ? { ms } : {}), ...(s.keep === true ? { keep: true } : {}), ...(only ? { only } : {}),
      ...(s.turn === 'first' || s.turn === 'again' || s.turn === 'each' ? { turn: s.turn } : {}),
    };
  });
}

/** Clean each item. Of equal ids, the later ones get a new one. */
function list<T extends { id: string }>(raw: unknown, clean: (item: Record<string, any>, index: number) => T): T[] {
  const out: T[] = [], seen = new Set<string>(), reserved = new Set<string>();
  // Generated IDs must never claim an unambiguous author-supplied reference.
  const explicit = new Set<string>(), generated = new Set<T>();
  const nextSuffix = new Map<string, number>();
  for (const [i, item] of (Array.isArray(raw) ? raw : []).entries()) {
    if (!isObj(item)) continue;
    const next = clean(item, i);
    out.push(next);
    reserved.add(next.id);
    if (key(item.id)) explicit.add(next.id);
    else generated.add(next);
  }
  for (const next of out) {
    const id = next.id;
    if (seen.has(id) || (generated.has(next) && explicit.has(id))) {
      let n = nextSuffix.get(id) ?? 2;
      do { next.id = `${id}_${n++}`; } while (reserved.has(next.id) || seen.has(next.id));
      nextSuffix.set(id, n);
    }
    seen.add(next.id);
  }
  return out;
}

/**
 * What this returns is written back when any other field is saved, so nothing is
 * shortened or left out for its size; the editor limits what is newly entered.
 */
export function sanitizeWorldScenes(raw: unknown): WorldScene[] {
  return list(raw, (s, i): WorldScene => {
    let versus = false;
    const id = key(s.id, `scene_${i + 1}`), exitLabel = text(s.exitLabel), rest = text(s.expression), restPicture = rest ? '' : text(s.picture), summary = prose(s.summary), report = prose(s.report);
    const voices = sanitizeVoices(s.voices);
    return {
      id,
      label: text(s.label) || id,
      actor: key(s.actor),
      ...(exitLabel ? { exitLabel } : {}),
      backdrop: text(s.backdrop),
      ...(rest ? { expression: rest } : {}),
      ...(restPicture ? { picture: restPicture } : {}),
      ...(summary ? { summary } : {}),
      ...(report ? { report } : {}),
      ...(voices ? { voices } : {}),
      axes: list(s.axes, (a, j): WorldSceneAxis => {
        const isVersus = a.versus === true && !versus;
        versus ||= isVersus;
        const axisId = key(a.id, `axis_${j + 1}`), after = isVersus ? '' : key(a.after);
        // Not said: what changes neither place nor clothes is something to do.
        const some = (...fields: string[]) => (Array.isArray(a.options) ? a.options : []).some((o: unknown) => isObj(o) && fields.some((f) => (Array.isArray(o[f]) ? o[f].length : text(o[f]))));
        const act = isVersus ? undefined : typeof a.act === 'boolean' ? a.act : some('steps', 'line', 'tell') && !some('backdrop', 'outfit', 'expression') ? true : undefined;
        return {
          id: axisId,
          label: text(a.label) || axisId,
          dock: a.dock === 'left' || a.dock === 'right' ? a.dock : 'bottom',
          applyMode: isVersus || a.applyMode === 'confirm' ? 'confirm' : 'immediate',
          ...(isVersus ? { versus: true } : {}),
          ...(act !== undefined ? { act } : {}),
          ...(after && after !== axisId ? { after } : {}),
          options: list(a.options, (o, k): WorldSceneOption => {
            const optionId = key(o.id, `opt_${k + 1}`);
            const backdrop = text(o.backdrop), expression = text(o.expression), outfit = text(o.outfit);
            const tell = prose(o.tell), said = prose(o.line), steps = sanitizeSteps(Array.isArray(o.steps) && o.steps.length ? o.steps : said ? [{ voice: { text: said } }] : []);
            const needs = key(o.needs);
            const beats: string[] = Array.isArray(o.beats) ? [...new Set<string>(o.beats.map((b: unknown) => key(b)).filter(Boolean))] : [];
            return {
              id: optionId,
              label: text(o.label) || optionId,
              ...(backdrop ? { backdrop } : {}),
              ...(expression ? { expression } : {}),
              ...(outfit ? { outfit } : {}),
              ...(steps.length ? { steps } : {}),
              ...(tell ? { tell } : {}),
              ...(after && o.stays === true ? { stays: true } : {}),
              ...(needs && needs !== optionId ? { needs } : {}),
              ...(beats.length ? { beats } : {}),
            };
          }),
        };
      }),
    };
  });
}

const optionOf = (scene: WorldScene, axisId: string, optionId: string | undefined) =>
  scene.axes.find((a) => a.id === axisId)?.options.find((o) => o.id === optionId);

/** The option the axis follows, once it is chosen; undefined for an axis that follows none. */
const sourceOf = (scene: WorldScene, play: ScenePlay, axis: WorldSceneAxis) => (axis.after ? optionOf(scene, axis.after, play.chosen[axis.after]) : undefined);

/** Whether something can be chosen here now. */
export const isOpen = (scene: WorldScene, play: ScenePlay, axis: WorldSceneAxis): boolean =>
  !axis.after || !scene.axes.some((a) => a.id === axis.after && !a.versus) || !!sourceOf(scene, play, axis);

/** What an option gives to wear, '' the usual clothes. Among outfits to choose from, one without any stands for those. */
export function outfitIn(axis: WorldSceneAxis, option: WorldSceneOption): string | undefined {
  return axis.versus ? undefined : option.outfit ?? (!axis.act && !axis.after && axis.options.some((o) => o.outfit) ? '' : undefined);
}

/** What has to be done before an option. Nothing where that could never be: it is gone, is not counted, or waits for this one itself. */
export function needOf(axis: WorldSceneAxis, option: WorldSceneOption): WorldSceneOption | undefined {
  const next = (o: WorldSceneOption) => { const n = o.needs && axis.act && !axis.versus ? axis.options.find((x) => x.id === o.needs) : undefined; return n && (!axis.after || n.stays) ? n : undefined; };
  const need = next(option), seen = new Set<WorldSceneOption>();
  for (let o = need; o && !seen.has(o); o = next(o)) { if (o === option) return undefined; seen.add(o); }
  return need;
}
/** Whether this one can. */
export const canPick = (scene: WorldScene, play: ScenePlay, axis: WorldSceneAxis, option: WorldSceneOption): boolean => {
  const need = needOf(axis, option);
  // Something new to choose from is about to be confirmed: what follows it has to wait.
  return isOpen(scene, play, axis) && !(axis.after && play.preview[axis.after]) && (!need || !!(axis.after ? play.since?.[axis.id]?.[need.id] : play.done?.[doneKey(axis.id, need.id)]));
};

/** The axes in the order in which their choices happen: a cup is sipped from before it is poured away. State, words and sound all go by it. */
export function inTurn(scene: WorldScene, picks: Record<string, string>): WorldSceneAxis[] {
  const done = (a: WorldSceneAxis) => (a.after && !a.versus ? optionOf(scene, a.id, picks[a.id]) : undefined);
  const ends = (a: WorldSceneAxis) => { const o = done(a); return !!o && !o.stays && scene.axes.some((b) => b !== a && b.after === a.after && !!done(b)?.stays); };
  return [...scene.axes.filter((a) => !ends(a)), ...scene.axes.filter(ends)];
}

/** What the character is told about these choices. */
export const tellOf = (scene: WorldScene, picks: Record<string, string>, play?: ScenePlay): string =>
  inTurn(scene, picks).flatMap((a) => (a.versus ? [] : [(optionOf(scene, a.id, picks[a.id])?.tell ?? '').split('{after}').join((play && sourceOf(scene, play, a)?.label) ?? '')])).filter(Boolean).join('\n');

const doneKey = (axis: string, option: string, source = '') => `${axis}/${option}/${source}`;

/** What is seen and heard for these choices. `told`: the character answers them in the chat, in words of its own. */
export function stepsFor(scene: WorldScene, play: ScenePlay, picks: Record<string, string>, told: boolean): SceneStep[] {
  return inTurn(scene, picks).flatMap((axis) => {
    const option = axis.versus ? undefined : optionOf(scene, axis.id, picks[axis.id]);
    if (!option?.steps) return [];
    const source = sourceOf(scene, play, axis)?.id, again = option.stays ? play.since?.[axis.id]?.[option.id] ?? 0 : undefined;
    const before = again ?? play.done?.[axis.id] ?? 0, round = again ?? play.done?.[doneKey(axis.id, option.id, source)] ?? 0;
    const now = option.steps.filter((s) => (!s.only || s.only === source) && (s.turn !== 'first' || !before) && (s.turn !== 'again' || !!before));
    const out: SceneStep[] = [];
    for (let i = 0; i < now.length;) {
      let end = i + 1;
      if (now[i].turn === 'each') { while (now[end]?.turn === 'each') end++; out.push(now[i + (round % (end - i))]); } else out.push(now[i]);
      i = end;
    }
    if (!told || !option.tell) return out;
    return out.map((s): SceneStep => { const { voice, ...rest } = s; return s.keep ? s : rest; }).filter((s) => s.voice || s.expression || s.picture || s.sounds);
  });
}

/** `worn`: what the character comes in, '' the usual clothes. */
export function startPlay(scene: WorldScene, worn = ''): ScenePlay {
  const first = (a: WorldSceneAxis) => a.options.find((o) => outfitIn(a, o) === worn) ?? (worn && a.options.some((o) => o.outfit) ? undefined : a.options[0]);
  return {
    ...(worn ? { worn } : {}),
    chosen: Object.fromEntries(scene.axes.filter((a) => !a.versus && !a.act && !a.after).flatMap((a) => { const o = first(a); return o ? [[a.id, o.id]] : []; })),
    preview: {},
    drawn: null,
    tally: { win: 0, lose: 0, draw: 0 },
  };
}

const without = (map: Record<string, string>, id: string) => Object.fromEntries(Object.entries(map).filter(([k]) => k !== id));

export function pickOption(scene: WorldScene, play: ScenePlay, axisId: string, optionId: string): ScenePlay {
  const axis = scene.axes.find((a) => a.id === axisId), option = optionOf(scene, axisId, optionId);
  if (!axis || !option || !canPick(scene, play, axis, option)) return play;
  // Reaching for the next hand ends the last round.
  if (axis.versus) return { ...play, drawn: null, said: undefined, shown: undefined, chosen: without(play.chosen, axisId), preview: { ...play.preview, [axisId]: optionId } };
  const others = without(play.preview, axisId);
  if (axis.applyMode !== 'immediate' && play.chosen[axisId] === optionId && !axis.act && !axis.after) return { ...play, preview: others };
  // What was about to be done with the one before is not done with this one; and one cup is emptied only once.
  const uses = (a: WorldSceneAxis | undefined, o: WorldSceneOption | undefined) => (a?.after && !o?.stays ? a.after : '');
  const rest = Object.fromEntries(Object.entries(others).filter(([id, o]) => { const a = scene.axes.find((x) => x.id === id); return a?.after !== axisId && !(uses(axis, option) && uses(a, optionOf(scene, id, o)) === axis.after); }));
  if (axis.applyMode !== 'immediate') return { ...play, preview: { ...rest, [axisId]: optionId } };
  const next = confirmPicks(scene, { ...play, preview: { [axisId]: optionId } });
  return { ...next, preview: ableOf(scene, next, rest) };
}

/** Those of these choices that can be made now. State, words and sound all go by it. */
export function ableOf(scene: WorldScene, play: ScenePlay, picks: Record<string, string>): Record<string, string> {
  const now = { ...play, preview: picks };
  return Object.fromEntries(Object.entries(picks).filter(([axisId, optionId]) => {
    const axis = scene.axes.find((a) => a.id === axisId), option = optionOf(scene, axisId, optionId);
    return !!axis && !!option && canPick(scene, now, axis, option);
  }));
}

export const cancelPicks = (play: ScenePlay): ScenePlay => ({ ...play, preview: {} });

/** Evenly distributed; not predictable, unlike a number taken from the place in the chat. */
export const randomShare = (): number => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;

export function confirmPicks(scene: WorldScene, play: ScenePlay, random: () => number = randomShare): ScenePlay {
  const able = ableOf(scene, play, play.preview), picked = inTurn(scene, able).flatMap((a): [string, string][] => (Object.hasOwn(able, a.id) ? [[a.id, able[a.id]]] : []));
  if (!picked.length) return play;
  const next: ScenePlay = { ...play, said: undefined, chosen: { ...play.chosen, ...Object.fromEntries(picked) }, preview: {}, done: { ...play.done } };
  for (const [axisId, optionId] of picked) {
    const from = scene.axes.find((a) => a.id === axisId)!, option = optionOf(scene, axisId, optionId)!;
    if (from.versus) continue;
    for (const k of [axisId, doneKey(axisId, optionId, sourceOf(scene, play, from)?.id)]) next.done![k] = (next.done![k] ?? 0) + 1;
    if (from.after && option.stays) {
      next.chosen = without(next.chosen, axisId);
      next.since = { ...next.since, [axisId]: { ...next.since?.[axisId], [optionId]: (next.since?.[axisId]?.[optionId] ?? 0) + 1 } };
    } else if (from.after) {
      // What was poured has been drunk.
      next.chosen = without(without(next.chosen, from.after), axisId);
      next.since = { ...next.since, [axisId]: {} };
    }
    // Poured anew.
    for (const a of scene.axes) if (a.after === axisId) next.since = { ...next.since, [a.id]: {} };
    if (option.expression || option.outfit) next.shown = undefined;
    next.worn = outfitIn(from, option) ?? next.worn;
  }
  const axis = scene.axes.find((a) => a.versus && picked.some(([id]) => id === a.id));
  if (axis) {
    const mine = optionOf(scene, axis.id, next.chosen[axis.id])!;
    const share = random();
    const at = Number.isFinite(share) ? Math.floor(share * axis.options.length) : 0;
    const theirs = axis.options[Math.max(0, Math.min(axis.options.length - 1, at))];
    const result: SceneResult = mine.beats?.includes(theirs.id) ? 'win' : theirs.beats?.includes(mine.id) ? 'lose' : 'draw';
    next.shown = undefined;
    next.drawn = { axis: axis.id, mine: mine.id, theirs: theirs.id, result };
    next.tally = { ...play.tally, [result]: play.tally[result] + 1 };
  }
  return next;
}

/** What is on the stage now. A hand still being chosen changes nothing there. */
export function sceneStage(scene: WorldScene, play: ScenePlay): { backdrop: string; look: Look; picture?: string } {
  let picture = scene.picture, backdrop = scene.backdrop, look: Look = { ...(scene.expression ? { expression: scene.expression } : {}), ...(play.worn ? { outfit: play.worn } : {}) };
  for (const axis of scene.axes) {
    if (axis.versus) continue;
    const option = optionOf(scene, axis.id, play.preview[axis.id] ?? play.chosen[axis.id]);
    if (option?.backdrop) backdrop = option.backdrop;
    if (option?.expression || option?.outfit) picture = undefined;
    // What has been put on stays on, whatever else is chosen; what is only looked at is seen all the same.
    const outfit = option && (play.preview[axis.id] || play.worn === undefined) ? outfitIn(axis, option) : undefined;
    look = { ...look, ...(option?.expression ? { expression: option.expression } : {}) };
    if (outfit) look.outfit = outfit; else if (outfit === '') delete look.outfit;
  }
  if (play.shown?.picture) picture = play.shown.picture;
  else if (play.shown?.expression) { picture = undefined; look = { ...look, expression: play.shown.expression }; }
  const hand = play.drawn ? optionOf(scene, play.drawn.axis, play.drawn.theirs) : undefined;
  // An outfit picture hides expressions, so the hand stands alone.
  if (hand?.expression || hand?.outfit) picture = undefined;
  if (hand?.expression || hand?.outfit) look = { ...(hand.expression ? { expression: hand.expression } : {}), ...(hand.outfit ? { outfit: hand.outfit } : {}) };
  return { backdrop, look, ...(picture ? { picture } : {}) };
}

export function sceneSummary(scene: WorldScene, play: ScenePlay, say: (win: number, lose: number, draw: number) => string): string {
  const { win, lose, draw } = play.tally;
  return scene.summary && win + lose + draw > 0 ? scene.summary.split('{tally}').join(say(win, lose, draw)) : '';
}

/** `result` is the reader's, the voice is the character's. */
export const resultVoice = (result: SceneResult): SceneVoiceKey => (result === 'win' ? 'actorLose' : result === 'lose' ? 'actorWin' : 'draw');

type Say = (key: string, values?: (string | number)[]) => string;

export function reportResult(result: SceneResult, name: string, say: Say): string {
  return result === 'win' ? say('こちらの勝ち') : result === 'lose' ? say('{0}の勝ち', [name]) : say('あいこ');
}

/** What the character is told about the round just played; '' before the first. */
export function sceneReport(scene: WorldScene, play: ScenePlay, name: string, say: Say): string {
  const axis = play.drawn && scene.axes.find((a) => a.id === play.drawn!.axis);
  if (!axis || !play.drawn) return '';
  const label = (id: string) => axis.options.find((o) => o.id === id)?.label ?? id;
  const values: Record<string, string> = { mine: label(play.drawn.mine), theirs: label(play.drawn.theirs), result: reportResult(play.drawn.result, name, say) };
  if (scene.report) return scene.report.replace(/\{(mine|theirs|result)\}/g, (_, k: string) => values[k]);
  return say('（{0}と{1}。こちらは{2}、相手は{3}。{4}）', [name, axis.label, values.mine, values.theirs, values.result]);
}

/**
 * For a work that is only viewed: without scenes whose character is gone, and
 * without pictures the character does not have. The editor keeps both, marked,
 * since the character may be brought back.
 */
export function liveScenes(raw: unknown, script: any): WorldScene[] {
  const actorOf = (id: string) => (isObj(script?.cast) && Object.hasOwn(script.cast, id) && isObj(script.cast[id]) ? script.cast[id] : undefined);
  const has = (actor: Record<string, any>, fields: ReadonlyArray<string>, name: string) => fields.some((f) => isObj(actor[f]) && Object.hasOwn(actor[f], name));
  return sanitizeWorldScenes(raw).flatMap(({ expression: rest, ...scene }) => {
    const actor = actorOf(scene.actor);
    if (!actor) return [];
    return [{ ...scene, ...(rest && has(actor, ['expressions', 'sprites'], rest) ? { expression: rest } : {}), axes: scene.axes.map((axis) => ({ ...axis, options: axis.options.map(({ expression, outfit, steps, ...option }) => ({
      ...option,
      ...(steps ? { steps: steps.map(({ expression: look, ...s }) => ({ ...s, ...(look && has(actor, ['expressions', 'sprites'], look) ? { expression: look } : {}) })) } : {}),
      ...(expression && has(actor, ['expressions', 'sprites'], expression) ? { expression } : {}),
      ...(outfit && has(actor, OUTFIT_KEYS, outfit) ? { outfit } : {}),
    })) })) }];
  });
}

/** Expressions that are only hands of a game, or how one waits for them: not for the AI to choose in a reply. */
export function isGameHand(scenes: ReadonlyArray<WorldScene> | undefined, script: any, actor: string, expression: string): boolean {
  if (expression === 'normal' || !scenes?.some((s) => s.actor === actor && s.axes.some((a) => a.versus && (s.expression === expression || a.options.some((o) => o.expression === expression))))) return false;
  const lines: any[] = Array.isArray(script?.lines) ? script.lines : [];
  const said = (look: any) => (typeof look === 'string' ? look : look?.expression) === expression;
  // These two may still hold the older `emotion`.
  const looks = (look: unknown) => toLook(look).expression === expression;
  return !lines.some((l) => looks(l?.looks?.[actor]) || looks(l?.lineLooks?.[actor]) || said(l?.reaction?.[actor]) || (l?.speaker === actor && (said(l.expression) || said(l.emotion))));
}

/** Starting points for the editor; everything in them can be changed. Pictures the character already has are filled in by name. */
export const SCENE_TEMPLATES = ['blank', 'act', 'empty', 'outfit', 'janken'] as const;
export type SceneTemplate = (typeof SCENE_TEMPLATES)[number];
export function sceneTemplate(
  kind: SceneTemplate,
  { id, actor, name, backdrop, expressions, outfits = [] }: { id: string; actor: string; name: string; backdrop: string; expressions: ReadonlyArray<string>; outfits?: ReadonlyArray<string> },
): WorldScene {
  const look = (label: string) => (expressions.includes(label) ? { expression: label } : {});
  const time: WorldSceneAxis = { id: 'time', label: '時間帯', dock: 'left', applyMode: 'confirm', options: [{ id: 'day', label: '通常' }, { id: 'evening', label: '夕方' }, { id: 'night', label: '夜' }] };
  const base = { id, label: `${name}と過ごす`, actor, exitLabel: '元の場面に戻る', backdrop };
  if (kind === 'blank') return { ...base, axes: [] };
  if (kind === 'empty') return { ...base, axes: [time] };
  if (kind === 'act') return {
    ...base, axes: [{
      id: 'act', label: 'すること', dock: 'right', applyMode: 'confirm', act: true,
      options: [
        { id: 'talk', label: '話しかける', tell: `${name}に話しかける。` },
        { id: 'tea', label: 'お茶を出す', tell: `${name}にお茶を出す。` },
        { id: 'view', label: '景色を眺める', tell: `${name}と一緒に景色を眺める。` },
      ],
    }],
  };
  if (kind === 'outfit') return {
    ...base, label: `${name}の着替え`, axes: [{
      id: 'outfit', label: '衣装', dock: 'right', applyMode: 'confirm',
      options: [{ id: 'usual', label: 'いつもの服' }, ...outfits.slice(0, MAX_SCENE_OPTIONS - 1).map((outfit, i) => ({ id: `outfit_${i + 1}`, label: outfit, outfit }))],
    }],
  };
  return {
    id, label: `${name}とじゃんけんをする`, actor, exitLabel: `${name}とのじゃんけんを終える`, backdrop, ...(expressions.includes('じゃんけん') ? { expression: 'じゃんけん' } : {}), summary: `${name}とじゃんけんをして、{tally}だった。`,
    axes: [time, {
      id: 'hand', label: 'じゃんけん', dock: 'right', applyMode: 'confirm', versus: true,
      options: [
        { id: 'rock', label: 'グー', ...look('グー'), beats: ['scissors'] },
        { id: 'scissors', label: 'チョキ', ...look('チョキ'), beats: ['paper'] },
        { id: 'paper', label: 'パー', ...look('パー'), beats: ['rock'] },
      ],
    }],
  };
}
