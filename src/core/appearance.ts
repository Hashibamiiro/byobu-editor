/**
 * Appearance (expression / outfit) resolution and safe editing for native
 * stage scripts.
 *
 * Shared public API (also documented in docs/appearance.md):
 *   type Look = {expression?: string; outfit?: string}
 *   appearanceAt(script, index, id): Look
 *   applyLook(script, index, id, look, scope): cloned script
 *   lookOptions(script, id): Array<{expression, outfit?, asset}>
 *   lookAsset(script, id, look): string | undefined
 *   Store: useViewerStore.saveLook(index, id, look, scope, baseScript)
 *
 * Storage on a line (both maps are keyed by cast id):
 *   line.looks     - forward declaration: applies to this line and later lines
 *                    until another explicit appearance for that character
 *                    (line.looks, line.lineLooks, legacy speaker expression /
 *                    reaction / outfit) or until exit/replace.
 *   line.lineLooks - this-line-only explicit look (higher priority than
 *                    line.looks and legacy fields on that line).
 *
 *   line.usualOutfit - ids of those who wear their usual clothes again from this
 *                    line on; what an earlier line has declared ends here.
 *
 * Legacy per-line fields (speaker expression/emotion/outfit/costume and
 * reaction[id]) remain supported as this-line appearances. Partial look
 * declarations merge per field (expression and outfit are independent layers),
 * so a later line that only changes the expression keeps the carried outfit.
 * Exit and replace reset the carried forward state for the leaving actor and
 * for the actor entering by replacement.
 */
export const OUTFIT_KEYS = ['outfits', 'outfit', 'costume'] as const;
/** Pictures of a character beside its expressions: outfits, and the faces that go on them. */
export const WARDROBE_KEYS = [...OUTFIT_KEYS, 'faces'] as const;
export type Look = {expression?: string; outfit?: string};
/** Backwards-compatible alias used by rendering/preview helpers. */
export type LookAppearance = Look;
export type LookOption = {expression: string; outfit?: string; asset: string};
export type LookScope = 'line' | 'forward';
import { castIds } from './castCue.ts';
import { faceFor, facesOn } from './faceParts.ts';

type MapLike = Record<string, unknown>;

function isObject(value: unknown): value is MapLike {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

function hasOwn(value: object, key: string): boolean {
  return Object.hasOwn(value, key);
}

function actorFor(script: any, id: string): MapLike | undefined {
  const cast = isObject(script?.cast) ? script.cast : undefined;
  if (!cast || typeof id !== 'string' || !hasOwn(cast, id)) return undefined;
  const actor = cast[id];
  return isObject(actor) ? actor : undefined;
}

export function toLook(value: unknown): Look {
  const str = text(value);
  if (str) return {expression: str};
  const map = isObject(value) ? value : undefined;
  if (!map) return {};
  const expression = text(map.expression) ?? text(map.emotion);
  const outfit = text(map.outfit) ?? text(map.costume);
  const out: Look = {};
  if (expression) out.expression = expression;
  if (outfit) out.outfit = outfit;
  return out;
}

/** Optional explicit asset-name registry if a caller attaches one to script. */
function registeredAssets(script: any): Set<string> | null {
  for (const key of ['assets', 'assetNames', 'registeredAssets']) {
    const list = script?.[key];
    const names = new Set<string>();
    if (Array.isArray(list)) {
      for (const item of list) {
        const name = typeof item === 'string' ? text(item) : text(isObject(item) ? item.name : undefined);
        if (name) names.add(name);
      }
      return names;
    }
    if (isObject(list)) {
      for (const name of Object.keys(list)) if (text(name)) names.add(name);
      if (names.size) return names;
    }
  }
  return null;
}

function assetAllowed(script: any, asset: string): boolean {
  const registry = registeredAssets(script);
  return !registry || registry.has(asset);
}

function mapEntry(actor: MapLike | undefined, fields: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  if (!actor) return out;
  for (const field of fields) {
    const map = actor[field];
    if (!isObject(map)) continue;
    for (const [key, value] of Object.entries(map)) {
      const label = text(key);
      const asset = text(value);
      if (label && asset && !hasOwn(out, label)) out[label] = asset;
    }
  }
  return out;
}

function expressionLabels(script: any, id: string): Record<string, string> {
  return mapEntry(actorFor(script, id), ['expressions', 'sprites']);
}

export function outfitLabels(script: any, id: string): Record<string, string> {
  return mapEntry(actorFor(script, id), OUTFIT_KEYS);
}

function expressionAsset(script: any, id: string, expression: string | undefined): string | undefined {
  const actor = actorFor(script, id);
  if (!actor) return undefined;
  const maps = [isObject(actor.expressions) ? actor.expressions : undefined, isObject(actor.sprites) ? actor.sprites : undefined];
  if (expression) {
    for (const map of maps) {
      const value = text(map?.[expression]);
      if (value) return value;
    }
  }
  for (const map of maps) {
    const value = text(map?.normal);
    if (value) return value;
  }
  return text(actor.image);
}

function outfitAsset(script: any, id: string, outfit: string | undefined): string | undefined {
  if (!outfit) return undefined;
  return outfitLabels(script, id)[outfit];
}

/** Asset for one look; outfit art wins over expression art, unless there is a face made for it. */
export function lookAsset(script: any, id: string, look: Look): string | undefined {
  const outfit = outfitAsset(script, id, look.outfit);
  if (outfit) return faceFor(actorFor(script, id), outfit, look.expression) ?? outfit;
  return expressionAsset(script, id, look.expression);
}

/** All selectable looks for a character, including expression-only options. */
export function lookOptions(script: any, id: string): LookOption[] {
  if (!actorFor(script, id)) return [];
  const options: LookOption[] = [];
  const seen = new Set<string>();
  const push = (option: LookOption) => {
    if (!option.asset || !assetAllowed(script, option.asset)) return;
    const key = `${option.expression}\u0000${option.outfit ?? ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    options.push(option);
  };
  // Only real expression-map entries: never synthesize `<id>_standing_<name>`.
  const direct: Record<string, string> = {};
  const actor = actorFor(script, id)!;
  for (const field of ['expressions', 'sprites']) {
    const map = actor[field];
    if (!isObject(map)) continue;
    for (const [expression, value] of Object.entries(map)) {
      const label = text(expression);
      const asset = text(value);
      if (label && asset && !hasOwn(direct, label)) direct[label] = asset;
    }
  }
  const names = Object.keys(direct);
  const ordered = names.includes('normal') ? ['normal', ...names.filter(name => name !== 'normal')] : names;
  for (const expression of ordered) push({expression, asset: direct[expression]});

  // Registered outfit maps only; no guessed outfit filenames when absent.
  const outfits = outfitLabels(script, id);
  const defaultExpression = names.includes('normal') ? 'normal' : (names[0] ?? 'normal');
  for (const [outfit, asset] of Object.entries(outfits)) {
    push({expression: defaultExpression, outfit, asset});
    const own = names.flatMap(name => { const face = faceFor(actor, asset, name); return face ? [{key: name, name: face}] : []; });
    // The name of a face has its expression in simple letters; the character may write it otherwise.
    for (const face of [...own, ...facesOn(actor, asset).filter(f => !own.some(o => o.name === f.name))]) {
      push({expression: face.key, outfit, asset: face.name});
    }
  }
  return options;
}

/** Stage membership during line `index` (after start cues, before afterCast). */
export function onstageAt(script: any, index: number): Set<string> {
  const cast = isObject(script?.cast) ? script.cast : {};
  const lines = Array.isArray(script?.lines) ? script.lines : [];
  try {
    if (lines.length) return new Set(castIds(script, Math.max(0, Math.min(index, lines.length - 1)), 'start'));
  } catch {
    // Rendering stays tolerant of malformed scripts.
  }
  const onstage = new Set<string>();
  if (Array.isArray(script?.initialCast)) {
    for (const id of script.initialCast) {
      if (typeof id === 'string' && hasOwn(cast, id)) onstage.add(id);
    }
  } else {
    for (const [id, actor] of Object.entries(cast)) {
      if (isObject(actor) && Number.isInteger(actor.slot) && (actor.slot as number) > 0) onstage.add(id);
    }
  }
  const last = Math.min(index, lines.length - 1);
  for (let i = 0; i <= last; i += 1) {
    const line = lines[i];
    if (!isObject(line)) continue;
    if (Array.isArray(line.enter)) {
      for (const id of line.enter) if (typeof id === 'string' && hasOwn(cast, id)) onstage.add(id);
    }
    if (Array.isArray(line.exit)) {
      for (const id of line.exit) if (typeof id === 'string') onstage.delete(id);
    }
    if (isObject(line.replace)) {
      for (const [from, to] of Object.entries(line.replace)) {
        onstage.delete(from);
        if (typeof to === 'string' && hasOwn(cast, to)) onstage.add(to);
      }
    }
  }
  return onstage;
}

function lookFromMap(line: MapLike, field: 'looks' | 'lineLooks', id: string): Look {
  const map = line[field];
  if (!isObject(map) || !hasOwn(map, id)) return {};
  return toLook(map[id]);
}

function declaredAtLine(line: MapLike, id: string): Look {
  return lookFromMap(line, 'looks', id);
}

function lineOnlyAtLine(line: MapLike, id: string): Look {
  return lookFromMap(line, 'lineLooks', id);
}

function legacyAtLine(line: MapLike, id: string): Look {
  const out: Look = {};
  if (line.speaker === id) {
    const expression = text(line.expression) ?? text(line.emotion);
    const outfit = text(line.outfit) ?? text(line.costume);
    if (expression) out.expression = expression;
    if (outfit) out.outfit = outfit;
  }
  if (isObject(line.reaction) && hasOwn(line.reaction, id)) {
    const reaction = line.reaction[id];
    const expression = text(reaction) ?? text(isObject(reaction) ? reaction.expression : undefined);
    if (expression) out.expression = expression;
  }
  return out;
}

function resetsAtCue(cue: unknown, id: string): boolean {
  if (!isObject(cue)) return false;
  if (Array.isArray(cue.exit) && cue.exit.includes(id)) return true;
  if (isObject(cue.replace)) {
    if (hasOwn(cue.replace, id)) return true;
    for (const to of Object.values(cue.replace)) if (to === id) return true;
  }
  return false;
}

function resetsAtLine(line: MapLike, id: string): boolean {
  return resetsAtCue(line, id);
}

function mergeLook(base: Look, over: Look): Look {
  const out: Look = {};
  if (base.expression) out.expression = base.expression;
  if (base.outfit) out.outfit = base.outfit;
  if (over.expression) out.expression = over.expression;
  if (over.outfit) out.outfit = over.outfit;
  return out;
}

/**
 * Effective appearance of one cast member at line `index`.
 * Returns {} for unknown/offstage characters (including after exit/replace).
 * Legacy expression/reaction/outfit fields still resolve on their own line;
 * a character with no active appearance falls back to its registered
 * `normal` expression when available.
 */
export function appearanceAt(script: any, index: number, id: string): Look {
  if (!isObject(script) || !isObject(script.cast) || typeof id !== 'string' || !id) return {};
  if (!hasOwn(script.cast, id)) return {};
  const actor = actorFor(script, id);
  if (!actor) return {};
  const lines = Array.isArray(script.lines) ? script.lines : [];
  if (!lines.length) return {};
  if (!Number.isFinite(index)) return {};
  const last = Math.max(0, Math.min(Math.floor(index), lines.length - 1));
  if (!onstageAt(script, last).has(id)) return {};

  const { effective } = looksUntil(lines, last, id);
  if (!effective.expression && !effective.outfit) {
    const labels = expressionLabels(script, id);
    if (labels.normal && assetAllowed(script, labels.normal)) return {expression: 'normal'};
  }
  return effective;
}

/** What a character will wear and look like when line `index` begins, on stage or not: somebody may be given clothes before coming in. */
export function lookBefore(script: any, index: number, id: string): Look {
  if (!isObject(script) || !isObject(script.cast) || !hasOwn(script.cast, id) || !Array.isArray(script.lines) || index <= 0) return {};
  return looksUntil([...script.lines.slice(0, index), {}], Math.min(index, script.lines.length), id).state;
}

function looksUntil(lines: any[], last: number, id: string): { state: Look; effective: Look } {
  let state: Look = {};
  let effective: Look = {};
  for (let i = 0; i <= last; i += 1) {
    const line = lines[i];
    if (!isObject(line)) continue;
    if (resetsAtLine(line, id)) state = {};
    if (Array.isArray(line.usualOutfit) && line.usualOutfit.includes(id)) delete state.outfit;
    const declared = declaredAtLine(line, id);
    state = mergeLook(state, declared);
    const explicit = mergeLook(legacyAtLine(line, id), lineOnlyAtLine(line, id));
    // A new range starts on this row, even if the source script already supplied a reaction.
    effective = mergeLook(mergeLook(mergeLook(state, legacyAtLine(line, id)), declared), lineOnlyAtLine(line, id));
    if (i < last) {
      // An explicit appearance on a line ends the carried forward value of
      // those fields from the next line onward, unless that same line also
      // declared a new forward look for the field.
      if (explicit.expression && !declared.expression) delete state.expression;
      if (explicit.outfit && !declared.outfit) delete state.outfit;
      // End-of-line exit/replace also resets carried forward state for the next line.
      if (resetsAtCue(line.afterCast, id)) state = {};
    }
  }
  return { state, effective };
}

function cleanLook(look: unknown): Look {
  if (!isObject(look)) throw Error('見た目の指定が不正です。');
  for (const key of Object.keys(look)) {
    if (key !== 'expression' && key !== 'outfit') throw Error('見た目の指定が不正です。');
  }
  const out: Look = {};
  if (look.expression !== undefined) {
    const expression = text(look.expression);
    if (!expression) throw Error('見た目の表情が不正です。');
    out.expression = expression;
  }
  if (look.outfit !== undefined) {
    const outfit = text(look.outfit);
    if (!outfit) throw Error('見た目の衣装が不正です。');
    out.outfit = outfit;
  }
  if (!out.expression && !out.outfit) throw Error('見た目の指定が不正です。');
  return out;
}

function assertLookRefs(script: any, id: string, look: Look): void {
  if (look.expression !== undefined) {
    const expressions = expressionLabels(script, id);
    const direct = expressions[look.expression];
    const optionExpression = lookOptions(script, id).some(option =>
      option.expression === look.expression && !!option.asset);
    if ((!direct || !assetAllowed(script, direct)) && !optionExpression) {
      throw Error('指定した表情は登録されていません。');
    }
  }
  if (look.outfit !== undefined) {
    const outfits = outfitLabels(script, id);
    const direct = outfits[look.outfit];
    if (!direct || !assetAllowed(script, direct)) {
      throw Error('指定した衣装が登録されていません。');
    }
  }
}

function deleteLookEntry(target: MapLike, field: 'looks' | 'lineLooks', id: string): void {
  const map = target[field];
  if (!isObject(map) || !hasOwn(map, id)) return;
  delete map[id];
  if (!Object.keys(map).length) delete target[field];
}

/**
 * Return a cloned script with one character's look applied at line `index`.
 *  - scope 'line'    -> line.lineLooks[id] (this line only)
 *  - scope 'forward' -> line.looks[id] (from here until next explicit look)
 * Passing `look = null` clears that layer. Validates cast membership, stage
 * presence at the line, scope, and registered expression/outfit references.
 * Never mutates the input and never touches audio fields.
 */
export function applyLook(
  script: any,
  index: number,
  id: string,
  look: Look | null,
  scope: LookScope | 'wear',
): any {
  if (!isObject(script) || !Array.isArray(script.lines) || !script.lines.length) {
    throw Error('台本がありません。');
  }
  if (!isObject(script.cast)) throw Error('台本の配役がありません。');
  if (!Number.isInteger(index) || index < 0 || index >= script.lines.length) {
    throw Error('行番号が不正です。');
  }
  if (typeof id !== 'string' || !id || !actorFor(script, id)) {
    throw Error('指定した人物が配役にありません。');
  }
  if (scope !== 'line' && scope !== 'forward' && scope !== 'wear') {
    throw Error('見た目の保存範囲が不正です。');
  }
  const originalLine = script.lines[index];
  if (!isObject(originalLine)) throw Error('行データが不正です。');
  if (!onstageAt(script, index).has(id)) {
    throw Error('指定した人物はこの行で舞台にいません。');
  }
  if (scope === 'wear') return wearFrom(script, index, id, look?.outfit ?? '');
  const field = scope === 'line' ? 'lineLooks' : 'looks';
  let next: any;
  if (look === null) {
    next = structuredClone(script);
    const line = next.lines[index];
    if (isObject(line)) { deleteLookEntry(line, field, id); if (field === 'looks') usualFrom(line, id, false); }
    return next;
  }
  // Said to be none, the outfit of an earlier line ends as well.
  const usual = look.outfit === '';
  const cleaned = cleanLook(usual ? { expression: look.expression } : look);
  assertLookRefs(script, id, cleaned);
  next = structuredClone(script);
  const line = next.lines[index];
  if (!isObject(line[field])) line[field] = {};
  line[field][id] = cleaned;
  if (field === 'looks') {
    usualFrom(line, id, false);
    if (usual && appearanceAt(next, index, id).outfit) usualFrom(line, id, true);
  }
  return next;
}

function usualFrom(line: MapLike, id: string, on: boolean): void {
  const others = (Array.isArray(line.usualOutfit) ? line.usualOutfit : []).filter((x) => x !== id), all = on ? [...others, id] : others;
  if (all.length) line.usualOutfit = all; else delete line.usualOutfit;
}
/** Other clothes from this line on, '' the usual ones; the expression stays as it was. */
function wearFrom(script: any, index: number, id: string, outfit: string): any {
  if (outfit) assertLookRefs(script, id, { outfit });
  const next = structuredClone(script), line = next.lines[index];
  for (const field of ['looks', 'lineLooks'] as const) {
    const { outfit: _was, ...rest } = isObject(line[field]) && isObject(line[field][id]) ? line[field][id] as MapLike : {} as MapLike;
    const look = { ...rest, ...(field === 'looks' && outfit ? { outfit } : {}) };
    if (Object.keys(look).length) (line[field] ??= {})[id] = look; else deleteLookEntry(line, field, id);
  }
  usualFrom(line, id, false);
  if (!outfit && appearanceAt(next, index, id).outfit) {
    if (line.speaker === id) { delete line.outfit; delete line.costume; }
    if (appearanceAt(next, index, id).outfit) usualFrom(line, id, true);
  }
  return next;
}
/** The script as it looks to someone in a chat, where some have changed their clothes; '' is the usual ones. */
export function dressedFor(script: any, index: number, worn: Record<string, string>): any {
  const at = Math.max(0, index);
  if (!Object.keys(worn).length || !isObject(script?.cast) || !isObject(script.lines?.[at])) return script;
  // Only the line that is seen is another one; the rest is shared.
  let line = script.lines[at];
  for (const [id, outfit] of Object.entries(worn)) {
    if (!actorFor(script, id) || (outfit && !outfitLabels(script, id)[outfit]) || !onstageAt(script, at).has(id)) continue;
    line = wearFrom({ ...script, lines: script.lines.map((l: any, i: number) => (i === at ? line : l)) }, at, id, outfit).lines[at];
  }
  return line === script.lines[at] ? script : { ...script, lines: script.lines.map((l: any, i: number) => (i === at ? line : l)) };
}
/** What someone wears is kept with the axes chosen in a chat, under a name no axis has, and so goes along with it everywhere. */
const WEAR = 'byobu-wear:';
export const wearKey = (id: string): string => WEAR + id;
export const wearValue = (outfit: string): string => `=${outfit}`;
export const wornIn = (axes: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(axes).filter(([k, v]) => k.startsWith(WEAR) && typeof v === 'string' && v.startsWith('=')).map(([k, v]) => [k.slice(WEAR.length), v.slice(1)]));
/** A recorded choice must still refer to the apparel the author saw. Normal clothes and other axes have no outfit reference. */
export function wornMappingsMatch(shown: any, stored: any, axes: Record<string, string>): boolean {
  return Object.entries(wornIn(axes)).every(([id, outfit]) => {
    // One that neither knows has been deleted, and is worn by nobody.
    return !outfit || outfitLabels(shown, id)[outfit] === outfitLabels(stored, id)[outfit];
  });
}
/** With the new names of outfits; the same object if none of them is worn. */
export function renameWorn(axes: Record<string, string>, id: string, renames: ReadonlyMap<string, string>): Record<string, string> {
  const to = renames.get(wornIn(axes)[id] ?? '');
  return to === undefined ? axes : { ...axes, [wearKey(id)]: wearValue(to) };
}
/** Without them: what a script engine is told of the axes. */
export const axesOnly = (axes: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(axes).filter(([k]) => !k.startsWith(WEAR)));
/** What someone wears, '' the usual clothes: what was put on for now, or in this chat, or by the script. */
export function wornBy(script: any, index: number, id: string, forNow?: string, inChat?: string): string {
  const has = outfitLabels(script, id);
  if (forNow === '') return '';
  for (const outfit of [forNow, inChat]) if (outfit && has[outfit]) return outfit;
  return inChat === '' ? '' : appearanceAt(script, Math.max(0, index), id).outfit ?? '';
}
/** One line for the prompt. */
export function describeWorn(axes: Record<string, string>, cast: unknown): string {
  const said = Object.entries(wornIn(axes)).flatMap(([id, outfit]) => {
    const actor = isObject(cast) && hasOwn(cast, id) ? cast[id] : undefined;
    // One that is no more is not seen either.
    return isObject(actor) && (!outfit || outfitLabels({ cast }, id)[outfit]) ? [`${text(actor.name)?.trim() ?? id}は${outfit ? `「${outfit}」` : 'いつもの服'}`] : [];
  });
  return said.length ? `服装: ${said.join('、')}` : '';
}

/**
 * Structural validation for stored native look maps on one line. Returns a
 * Japanese issue message or null. Shared by script/project validators.
 */
export function lineAppearanceIssue(script: any, line: unknown, index = 0): string | null {
  if (!isObject(line)) return null;
  const prefix = `${index + 1}行目の見た目が不正です。`;
  const cast = isObject(script?.cast) ? script.cast : undefined;
  for (const field of ['looks', 'lineLooks'] as const) {
    if (!hasOwn(line, field)) continue;
    const map = line[field];
    if (!isObject(map)) return prefix;
    for (const [id, raw] of Object.entries(map)) {
      if (!cast || !hasOwn(cast, id) || !isObject(cast[id])) {
        return `${index + 1}行目の見た目（${id}）が配役にありません。`;
      }
      if (!isObject(raw)) return prefix;
      for (const key of Object.keys(raw)) {
        if (key !== 'expression' && key !== 'emotion' && key !== 'outfit') return prefix;
      }
      // Older native works may use emotion here. Validate its shape, then
      // use the same precedence as toLook without changing the stored data.
      if (raw.emotion !== undefined && !text(raw.emotion)) return prefix;
      const expression = raw.expression !== undefined ? raw.expression : raw.emotion;
      const outfit = raw.outfit;
      if ((expression !== undefined && !text(expression)) || (outfit !== undefined && !text(outfit))) {
        return prefix;
      }
      if (!text(expression) && !text(outfit)) return prefix;
      if (expression !== undefined) {
        const expressions = expressionLabels(script, id);
        const direct = expressions[text(expression)!];
        const optionExpression = lookOptions(script, id).some(option => option.expression === text(expression));
        if ((!direct || !assetAllowed(script, direct)) && !optionExpression) {
          return `${index + 1}行目の見た目（${id}）の表情が登録されていません。`;
        }
      }
      if (outfit !== undefined) {
        const outfits = outfitLabels(script, id);
        const direct = outfits[text(outfit)!];
        if (!direct || !assetAllowed(script, direct)) {
          return `${index + 1}行目の見た目（${id}）の衣装が登録されていません。`;
        }
      }
    }
  }
  return null;
}
