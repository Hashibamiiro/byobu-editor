import type { CartridgeRecord, ChatMessage, SessionRecord } from '../types/storage';
import { appearanceAt, lookBefore, OUTFIT_KEYS, wornIn } from './appearance.ts';
import { applySessionBackdrop, backdropAt, lineBackdropAssets, resolveSessionBackdrop } from './backdrop.ts';
import { castIds, castIdsAtPosition } from './castCue.ts';
import { parseChatReply, stripOuterDialogueBrackets } from './chatStageParser.ts';
import { camera, cueAt } from './curtain.ts';
import { replayWorldStateWithManual } from './interactiveBoard.ts';
import { nativeVars } from './native.ts';
import { isInfoOnlyLine } from './playback.ts';
import { applyRegexRules, type RegexRule } from './regexEngine.ts';
import { validSounds, type SoundTrack } from './sound.ts';
import { at as directionAt } from './placement.ts';
import { uuid } from './stable.ts';

/**
 * An episode is a small script of its own, played by itself: it is called, and when it is over the reader is back where it was
 * called from. It is a copy. What is changed in the script or the chat later on does not change it. Only the cast is shared.
 */
export type EpisodeScript = {
  lines: any[];
  initialCast: string[];
  background?: string;
  sounds?: SoundTrack[];
  book?: any;
  direction?: any;
};
export type Episode = {
  id: string;
  /** What it is for. */
  kind: 'memory';
  title: string;
  /** Under which heading it stands in the menu of a character. */
  group?: string;
  /** In the words of the author. Without it, the day on which it was kept. */
  date?: string;
  createdAt: number;
  cover?: string;
  /** Names of those who are in it, by id: of some the cast may know nothing, or not any more. */
  who: Record<string, string>;
  script: EpisodeScript;
};
/** In the work, and given away with it; or kept by the reader of a chat, and never part of what is given away. */
export type EpisodePlace = 'work' | 'own';
export type ShelfItem = { place: EpisodePlace; episode: Episode };

export const EPISODES_KEY = 'byobuEpisodes';
/** Sound files made only for an episode, from the chosen takes of its lines. */
export const EPISODE_VOICE = 'byobu_episode_';
/** Lines of an episode have numbers of their own, far from those of the script, whose takes and checks are kept by number. */
export const EPISODE_LINES = 1_000_000;
/** A work as it is while an episode of it is played. Never stored. */
export type StageWork = CartridgeRecord & { episode?: string };
export const voiceLine = (work: StageWork | null | undefined, index: number): number =>
  (work?.episode ? EPISODE_LINES + index - (isLead(work.card.data.extensions?.byobu?.lines?.[0]) ? 1 : 0) : index);
/** The number a reader sees before such a line. */
export const lineNumber = (line: number): number => (line >= EPISODE_LINES ? line - EPISODE_LINES : line) + 1;

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const filled = (v: unknown): v is string => typeof v === 'string' && !!v.trim();
const hasOwn = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);
const safeId = (id: string): boolean => !!id && !['__proto__', 'constructor', 'prototype'].includes(id);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter(filled) : []);

/** The first line may stand for how things were when it began. There is nothing in it to read. */
export const isLead = (line: any): boolean => line?.lead === true;
export const readable = (episode: Episode): any[] => episode.script.lines.filter((l) => !isLead(l));

/** As far as it can be played; null for what cannot. What a file brings along is not trusted. */
export function readEpisode(raw: unknown): Episode | null {
  if (!isObj(raw) || !filled(raw.id) || !isObj(raw.script) || !Array.isArray(raw.script.lines)) return null;
  const own = raw.script;
  const lines = own.lines.filter((l: unknown): l is Record<string, any> => isObj(l) && typeof l.text === 'string' && filled(l.speaker) && safeId(l.speaker)).map((l: any) => {
    const line = { ...l };
    if (line.audioParts !== undefined && !(Array.isArray(line.audioParts) && line.audioParts.every(filled))) delete line.audioParts;
    if (line.art !== undefined && !(isObj(line.art) && filled(line.art.asset))) delete line.art;
    return line;
  });
  if (lines.length !== own.lines.length || !lines.some((l: any) => !isLead(l))) return null;
  const who = Object.fromEntries(Object.entries(isObj(raw.who) ? raw.who : {}).filter(([id, name]) => safeId(id) && typeof name === 'string')) as Record<string, string>;
  return {
    ...(raw as Episode),
    kind: 'memory',
    title: typeof raw.title === 'string' ? raw.title : '',
    group: filled(raw.group) ? raw.group : undefined,
    date: filled(raw.date) ? raw.date : undefined,
    cover: filled(raw.cover) ? raw.cover : undefined,
    createdAt: Number.isFinite(raw.createdAt) ? raw.createdAt : 0,
    who,
    script: {
      lines,
      initialCast: strings(own.initialCast),
      ...(filled(own.background) ? { background: own.background } : {}),
      ...(Array.isArray(own.sounds) && validSounds(own.sounds, lines.length) ? { sounds: own.sounds } : {}),
      ...(isObj(own.book) && isObj(own.book.base) && isObj(own.book.scenes) && isObj(own.book.lines) ? { book: own.book } : {}),
      ...(isObj(own.direction) ? { direction: own.direction } : {}),
    },
  };
}

/** Whether two are the same in everything that is shown or played. */
export const sameEpisode = (a: unknown, b: unknown): boolean => JSON.stringify(readEpisode(a)) === JSON.stringify(readEpisode(b));

const rawEpisodes = (card: any): unknown[] => {
  const list = card?.data?.extensions?.[EPISODES_KEY]?.items;
  return Array.isArray(list) ? list : [];
};
/** Those of the work. */
export function workEpisodes(card: any): Episode[] {
  const seen = new Set<string>();
  return rawEpisodes(card).map(readEpisode).filter((e): e is Episode => !!e && !seen.has(e.id) && !!seen.add(e.id));
}
/** The card with one of them put in, changed or taken out. Others stay as they are written, also those this version cannot read. */
export function withEpisode(card: any, id: string, episode: Episode | null): any {
  const items = rawEpisodes(card), at = items.findIndex((e) => isObj(e) && e.id === id);
  const next = at < 0 ? [...items, ...(episode ? [episode] : [])] : items.flatMap((e, i) => (i !== at ? [e] : episode ? [episode] : []));
  const { [EPISODES_KEY]: before, ...rest } = card.data.extensions ?? {};
  return { ...card, data: { ...card.data, extensions: { ...rest, ...(next.length ? { [EPISODES_KEY]: { ...(isObj(before) ? before : {}), version: 1, items: next } } : {}) } } };
}

/** Every material an episode names itself; those of the cast belong to the cast. */
export function episodeAssets(episode: Episode): string[] {
  const { lines, background, sounds } = episode.script;
  return [...new Set([
    episode.cover, background, ...(sounds ?? []).map((t) => t.asset),
    ...lines.flatMap((l) => [...(l.audioParts ?? []), l.art?.asset, l.image, ...lineBackdropAssets(l)]),
  ].filter(filled))];
}
export const episodeVoices = (episode: Episode): string[] => [...new Set(episode.script.lines.flatMap((l) => strings(l.audioParts)))];

/** Who comes in with a line, at its beginning or its end. */
const comesIn = (line: any): string[] => [line, line?.afterCast].flatMap((cue) => (isObj(cue) ? [...strings(cue.enter), ...(isObj(cue.replace) ? strings(Object.values(cue.replace)) : [])] : []));

/** Who speaks in it, or is there. Somebody who only stands by counts as well: it is a memory of theirs. */
export function peopleIn(episode: Episode): string[] {
  const there = new Set(episode.script.initialCast);
  for (const line of episode.script.lines) {
    if (!isLead(line)) there.add(line.speaker);
    for (const id of comesIn(line)) there.add(id);
  }
  there.delete('narrator');
  return [...there];
}

/** What stands on its card: the picture chosen for it, or else the first there is. */
export function coverOf(episode: Episode, cast: Record<string, any> | undefined): string {
  if (episode.cover) return episode.cover;
  const { lines, background } = episode.script;
  const art = lines.find((l) => l.art?.asset)?.art.asset;
  if (art) return art;
  const scene = lines.flatMap(lineBackdropAssets)[0] ?? (isLead(lines[0]) && lines[0].backdrop?.start?.op === 'hide' ? '' : background);
  if (scene) return scene;
  const speaker = lines.find((l) => cast && hasOwn(cast, l.speaker) && cast[l.speaker]?.slot > 0);
  const actor = speaker ? cast![speaker.speaker] : cast?.[episode.script.initialCast.find((id) => cast && hasOwn(cast, id)) ?? ''];
  const faces = actor?.expressions ?? actor?.sprites;
  const wanted = speaker?.lineLooks?.[speaker.speaker]?.expression ?? speaker?.looks?.[speaker.speaker]?.expression ?? speaker?.expression;
  return [faces?.[wanted], faces?.normal, ...Object.values(faces ?? {})].find(filled) ?? '';
}

/** The work with the episode in the place of its script. Everything that shows or plays a script can take it as it is. */
export function episodeWork(work: CartridgeRecord, episode: Episode): StageWork {
  const own: any = work.card.data.extensions?.byobu ?? { cast: {} };
  const cast: Record<string, any> = { ...own.cast };
  const nobody = (id: string) => { if (!hasOwn(cast, id)) cast[id] = { name: episode.who[id] ?? (id === 'narrator' ? '地の文' : id), voice: '', slot: 0 }; };
  for (const id of ['narrator', ...Object.keys(episode.who), ...episode.script.lines.map((l) => l.speaker)]) nobody(id);
  const { lines: _lines, initialCast: _initial, sounds: _sounds, book: _book, direction: _direction, background: _background, ...rest } = own;
  let script = { ...rest, cast, ...episode.script, initialCast: episode.script.initialCast.filter((id) => hasOwn(cast, id)) };
  if (!nativeVars(script)) {
    // The cast is another one by now: somebody has gone, or two share a place. It can still be read, with those there is room for.
    const taken = new Set<number>();
    const room = script.initialCast.filter((id: string) => cast[id].slot > 0 && !taken.has(cast[id].slot) && !!taken.add(cast[id].slot));
    script = { ...script, initialCast: room, lines: script.lines.map(({ enter: _1, exit: _2, replace: _3, afterCast: _4, ...line }: any) => line) };
  }
  return { ...work, sceneManifest: undefined, episode: episode.id, card: { ...work.card, data: { ...work.card.data, extensions: { ...work.card.data.extensions, byobu: script } } } };
}

const DRAFTS = ['takeDraft', 'voiceReview', 'detachedAudioParts', 'lineId', 'translation'];
const copyOf = (line: any): any => {
  const copy = structuredClone(line);
  for (const key of DRAFTS) delete copy[key];
  return { lineId: uuid(), ...copy };
};
const named = (cast: any, ids: Iterable<string>): Record<string, string> =>
  Object.fromEntries([...new Set(ids)].filter((id) => isObj(cast) && hasOwn(cast, id)).map((id) => [id, filled(cast[id]?.name) ? cast[id].name : id]));
/** How far an ease-in-out (cubic-bezier(.42, 0, .58, 1)) has come when `x` of its time is over. */
const eased = (x: number): number => {
  let low = 0, high = 1;
  for (let i = 0; i < 30; i++) { const t = (low + high) / 2; if (3 * (1 - t) ** 2 * t * 0.42 + 3 * (1 - t) * t * t * 0.58 + t ** 3 < x) low = t; else high = t; }
  return 3 * low * low - 2 * low ** 3;
};
/**
 * The camera for a part of the lines that its picture lies over, from `start` to `end` of them (0 to 1). Only one that goes along with the
 * voices has a part of its way there; any other has arrived once its first line is over, and takes the time it takes if it begins there.
 */
const cameraOf = (moving: any, start: number, end: number): any => {
  const way = camera(moving);
  if (!way.sync) return start > 0 ? { ...way, before: 0, from: { ...way.to } } : way;
  if (start <= 0 && end >= 1) return way;
  const at = (share: number) => { const x = way.ease === 'linear' ? share : eased(share), between = (a: number, b: number) => Math.round((a + (b - a) * x) * 100) / 100; return { zoom: between(way.from.zoom, way.to.zoom), x: between(way.from.x, way.to.x), y: between(way.from.y, way.to.y) }; };
  return { ...way, ease: 'linear', before: start > 0 ? 0 : Math.round((way.before ?? 0) * end), after: end < 1 ? 0 : Math.round((way.after ?? 0) * (1 - start)), from: at(start), to: at(end) };
};
/** A picture that had been there for a while: it does not come in again, and its camera goes on from where it was. */
const goingOn = (art: any, start: number, end: number): any => {
  const { savedCamera: _saved, endLine: _end, enter: _enter, ms, camera: moving, ...rest } = structuredClone(art);
  // How long it took to come in is also how long it takes to go, unless that has been set.
  return { ...rest, ...(rest.exitMs === undefined && ms !== undefined ? { exitMs: ms } : {}), ...(moving ? { camera: cameraOf(moving, start, end) } : {}) };
};
const leadLine = (had: Record<string, unknown>): any => ({ lineId: uuid(), speaker: 'narrator', text: '', infoOnly: true, lead: true, ...had });

/**
 * Lines `from` to `to` of a script, both counted from 0. Who was there, what they wore, the backdrop, the picture and the music
 * that had begun before come along. `voice`: the sound files that stand for the chosen take of a line, or null if it has no valid sound.
 */
export function episodeFromScript(script: any, from: number, to: number, voice: (index: number) => string[] | null | undefined = () => undefined): Pick<Episode, 'who' | 'script'> {
  const all: any[] = script?.lines ?? [];
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from || to >= all.length) throw Error('台本の範囲を確認してください。');
  const initialCast = castIdsAtPosition(script, from);
  const had: Record<string, unknown> = {};

  const looks: Record<string, unknown> = {};
  // Also of those who come in later on.
  if (from > 0) for (const id of Object.keys(isObj(script.cast) ? script.cast : {})) {
    const look = lookBefore(script, from, id);
    if (look.outfit || (look.expression && look.expression !== 'normal')) looks[id] = look;
  }
  if (Object.keys(looks).length) had.looks = looks;

  const base = filled(script.background) ? script.background.trim() : '', now = from > 0 ? backdropAt(script, from - 1, 'end') : base;
  if (now !== base) had.backdrop = { start: now ? { op: 'show', asset: now } : { op: 'hide' } };
  const picture = from > 0 ? cueAt(all, from) : null, open = picture && picture.start < from ? picture : null;
  const shift = open || Object.keys(had).length ? 1 : 0, count = to - from + 1 + shift, last = (end: number) => Math.min(end - from + shift, count);
  if (open) {
    const span = open.end - open.start + 1;
    had.art = { ...goingOn(open.art, (from - open.start) / span, (Math.min(to, open.end) + 1 - open.start) / span), endLine: last(open.end + 1) };
  }

  const lines = all.slice(from, to + 1).map((line, i) => {
    const copy = copyOf(line), parts = isInfoOnlyLine(line) ? undefined : voice(from + i);
    if (parts === null) delete copy.audioParts;
    else if (parts) copy.audioParts = parts;
    if (copy.art) {
      delete copy.art.savedCamera;
      const shown = cueAt(all, from + i);
      if (copy.art.camera && shown?.start === from + i && shown.end > to) copy.art.camera = cameraOf(copy.art.camera, 0, (to + 1 - shown.start) / (shown.end + 1 - shown.start));
      if (Number.isSafeInteger(copy.art.endLine)) { const end = last(copy.art.endLine); if (end > i + shift + 1) copy.art.endLine = end; else delete copy.art.endLine; }
    }
    return copy;
  });
  if (shift) lines.unshift(leadLine(had));

  const sounds = ((script.sounds ?? []) as SoundTrack[]).filter((t) => t.enabled && t.end > from && t.start <= to + 1 && (t.start > from || t.kind !== 'se' || t.loop)).map((t) => {
    const copy = { ...structuredClone(t), start: Math.max(t.start, from + 1) - from + shift, end: last(t.end) };
    // It was there already, and does not wait for anything.
    if (t.start <= from) { copy.timing = 'start'; delete copy.offsetMs; }
    return copy;
  });

  const source = script.book;
  let book: any;
  if (isObj(source) && isObj(source.base)) {
    const scenes: Record<string, unknown> = {}, rows: Record<string, unknown> = {};
    const begun = Object.keys(source.scenes ?? {}).map(Number).filter((k) => k <= from).sort((a, b) => b - a)[0];
    if (begun !== undefined) scenes[0] = structuredClone(source.scenes[begun]);
    for (const [k, v] of Object.entries(source.scenes ?? {})) if (+k > from && +k <= to) scenes[+k - from + shift] = structuredClone(v);
    for (const [k, v] of Object.entries(source.lines ?? {})) if (+k >= from && +k <= to) rows[+k - from + shift] = structuredClone(v);
    book = { base: structuredClone(source.base), scenes, lines: rows };
  }
  const people = new Set([...initialCast, ...lines.flatMap((l) => [l.speaker, ...comesIn(l)])]);
  return {
    who: named(script.cast, people),
    script: {
      lines, initialCast,
      ...(base ? { background: base } : {}),
      ...(sounds.length ? { sounds } : {}),
      ...(book ? { book } : isObj(script.direction) ? { direction: structuredClone(script.direction) } : {}),
    },
  };
}

export type ChatSource = {
  script: any;
  world: unknown;
  session: Pick<SessionRecord, 'messages'> & Partial<Pick<SessionRecord, 'worldManualEvents' | 'backdropEvents' | 'engineOptionIds'>>;
  regex: RegexRule[];
  /** Who writes the messages of the reader. */
  user: { name: string; actorId?: string | null };
  /** The line of the script that is on stage under the chat; -1 before the first. */
  stageIndex: number;
};

const shownSnapshot = (m: ChatMessage) => m.stageSnapshots?.[Math.max(0, Math.min(m.activeSwipe ?? 0, (m.stageSnapshots?.length ?? 1) - 1))];

/** Messages `from` to `to` of a chat as they were seen: faces, clothes and backdrop change where they changed in the chat. */
export function episodeFromChat(source: ChatSource, from: number, to: number): Pick<Episode, 'who' | 'script'> {
  const { script, session, regex, user, stageIndex } = source, messages = session.messages;
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from || to >= messages.length) throw Error('会話の範囲を確認してください。');
  const cast: Record<string, any> = isObj(script?.cast) ? script.cast : {};
  const known = (id: string) => hasOwn(cast, id);
  const face = (id: string, name: unknown): name is string => filled(name) && known(id) && (filled(cast[id].expressions?.[name]) || filled(cast[id].sprites?.[name]));
  const dress = (id: string, name: string) => known(id) && OUTFIT_KEYS.some((k) => filled(cast[id][k]?.[name]));
  let reader = filled(user.actorId) && known(user.actorId) ? user.actorId : 'reader';
  while (reader !== user.actorId && known(reader)) reader += '_';

  const who: Record<string, string> = {};
  const until = (i: number) => {
    // What was done after this message belongs to the next one.
    const ids = new Set(messages.slice(0, i).map((m) => m.id)), seen = messages.slice(0, i + 1);
    const earlier = (e: { atMessageId?: string | null }) => !e?.atMessageId || ids.has(e.atMessageId);
    const faces: Record<string, string> = {};
    for (const m of seen) Object.assign(faces, shownSnapshot(m)?.emotions);
    const { axes } = replayWorldStateWithManual(source.world, seen, session.worldManualEvents?.filter(earlier), { ...(session.engineOptionIds ? { extraOptions: session.engineOptionIds } : {}), backdropEvents: session.backdropEvents?.filter(earlier) });
    return { faces, worn: wornIn(axes), backdrop: applySessionBackdrop(beneath, resolveSessionBackdrop(seen, session.backdropEvents?.filter(earlier))) };
  };
  const count = Array.isArray(script?.lines) ? script.lines.length : 0, index = Math.min(stageIndex, count - 1);
  const base = filled(script?.background) ? script.background.trim() : '', beneath = count ? backdropAt(script, index, 'start') : base;
  let initialCast: string[] = [];
  try { if (count) initialCast = castIds(script, Math.max(0, index), index < 0 ? 'before' : 'start'); } catch { /* read without anybody on stage */ }

  const lines: any[] = [];
  let now = until(from);
  const atFirst = messages[from] ? { ...now, faces: from > 0 ? until(from - 1).faces : {} } : now;
  const state = { faces: { ...atFirst.faces } as Record<string, string>, worn: { ...now.worn } as Record<string, string>, backdrop: now.backdrop };
  const changed = (to: typeof now): any => {
    const line: any = {}, looks: Record<string, any> = {}, usual: string[] = [];
    for (const [id, name] of Object.entries(to.faces)) if (state.faces[id] !== name && face(id, name)) { looks[id] = { expression: name }; state.faces[id] = name; }
    for (const id of new Set([...Object.keys(state.worn), ...Object.keys(to.worn)])) {
      const outfit = to.worn[id] ?? '';
      if ((state.worn[id] ?? '') === outfit || !known(id)) continue;
      state.worn[id] = outfit;
      if (outfit && dress(id, outfit)) looks[id] = { ...looks[id], outfit }; else if (!outfit) usual.push(id);
    }
    if (Object.keys(looks).length) line.looks = looks;
    if (usual.length) line.usualOutfit = usual;
    if (to.backdrop !== state.backdrop) { line.backdrop = { start: to.backdrop ? { op: 'show', asset: to.backdrop } : { op: 'hide' } }; state.backdrop = to.backdrop; }
    return line;
  };
  for (let i = from; i <= to; i++) {
    const message = messages[i], text = applyRegexRules(message.data, regex, 'display');
    now = until(i);
    const own: any[] = [];
    if (message.role === 'user') {
      for (const part of text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)) own.push({ speaker: reader, text: reader === user.actorId ? stripOuterDialogueBrackets(part) : part });
      if (own.length) who[reader] = user.name;
    } else for (const line of parseChatReply(text, script).lines) {
      const speaker = filled(line.speaker) && safeId(line.speaker) ? line.speaker : 'narrator';
      const said = speaker === 'narrator' ? line.text.trim() : stripOuterDialogueBrackets(line.text);
      if (!said) continue;
      if (speaker !== 'narrator') who[speaker] = line.speakerName || speaker;
      const expression = face(speaker, line.emotion) ? line.emotion : undefined;
      own.push({ speaker, text: said, ...(expression ? { looks: { [speaker]: { expression } } } : {}) });
    }
    if (!own.length) continue;
    // A face that is told in a line changes there, and not at the beginning of the reply.
    const told = new Set(own.flatMap((l) => Object.keys(l.looks ?? {})));
    const first = changed({ ...now, faces: Object.fromEntries(Object.entries(now.faces).filter(([id]) => !told.has(id))) });
    for (const id of told) state.faces[id] = now.faces[id] ?? state.faces[id];
    const { looks, ...rest } = first;
    own[0] = { ...own[0], ...rest, ...(looks || own[0].looks ? { looks: { ...looks, ...own[0].looks } } : {}) };
    lines.push(...own.map((l) => ({ lineId: uuid(), ...l })));
  }
  if (!lines.length) throw Error('思い出に残せる言葉がありません。');

  // Whoever speaks is there from the beginning, as far as there is a place.
  const places = new Set(initialCast.map((id) => cast[id].slot));
  for (const { speaker } of lines) if (known(speaker) && cast[speaker].slot > 0 && !initialCast.includes(speaker) && !places.has(cast[speaker].slot)) { initialCast.push(speaker); places.add(cast[speaker].slot); }
  const had: Record<string, unknown> = {}, looks: Record<string, any> = {};
  for (const id of initialCast) {
    const worn = atFirst.worn[id], script0 = count && index >= 0 ? appearanceAt(script, index, id) : {};
    const outfit = worn === undefined ? script0.outfit : worn && dress(id, worn) ? worn : undefined;
    const expression = face(id, atFirst.faces[id]) ? atFirst.faces[id] : script0.expression;
    if (outfit || (expression && expression !== 'normal')) looks[id] = { ...(expression ? { expression } : {}), ...(outfit ? { outfit } : {}) };
  }
  if (Object.keys(looks).length) had.looks = looks;
  if (atFirst.backdrop !== base) had.backdrop = { start: atFirst.backdrop ? { op: 'show', asset: atFirst.backdrop } : { op: 'hide' } };
  // The picture that lay over the stage under the chat lay there all the time.
  const picture = count && index >= 0 ? cueAt(script.lines, index) : null;
  if (picture) {
    had.art = { ...goingOn(picture.art, 1, 1), endLine: lines.length + 1 };
  }
  if (Object.keys(had).length) lines.unshift(leadLine(had));
  const book = script?.book ?? (isObj(script?.direction) ? { base: script.direction, scenes: {}, lines: {} } : undefined);
  return {
    who: { ...named(cast, initialCast), ...who },
    script: { lines, initialCast, ...(base ? { background: base } : {}), ...(isObj(book?.base) ? { book: { base: structuredClone(directionAt(book, Math.max(0, index))), scenes: {}, lines: {} } } : {}) },
  };
}

/** What it is called until it is given a name: its first words. */
export function firstWords(lines: readonly any[], length = 24): string {
  const line = lines.find((l) => !isLead(l) && l.speaker !== 'narrator' && filled(l.text)) ?? lines.find((l) => !isLead(l) && filled(l.text));
  const text = [...String(line?.text ?? '').replace(/\s+/g, ' ').trim()];
  return text.slice(0, length).join('') + (text.length > length ? '…' : '');
}

/** For how long a line without a voice stays, in milliseconds. */
export const readingTime = (text: string): number => Math.min(14000, 1400 + [...text].reduce((ms, c) => ms + (/[\u3040-\u9fff\uac00-\ud7af]/.test(c) ? 110 : 45), 0));

/** By heading, in the order in which they were kept, for the menu of one character. Without one each stands for itself. */
export function shelfGroups(items: readonly ShelfItem[], actorId: string): Array<{ label: string; items: ShelfItem[] }> {
  const groups = new Map<string, { label: string; items: ShelfItem[] }>();
  for (const item of [...items].sort((a, b) => a.episode.createdAt - b.episode.createdAt)) {
    if (!peopleIn(item.episode).includes(actorId)) continue;
    const key = item.episode.group ? `g:${item.episode.group}` : `e:${item.place}:${item.episode.id}`;
    const group = groups.get(key);
    if (group) group.items.push(item); else groups.set(key, { label: item.episode.group ?? item.episode.title, items: [item] });
  }
  return [...groups.values()];
}
