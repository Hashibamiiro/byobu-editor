/**
 * Pictures of a face alone, laid over a standing picture. Which belong together is told by
 * their names: "aki_default_standing_angry_patch.avif" goes on "aki_default_standing_normal.png",
 * and on no other outfit, where the face may be somewhere else.
 */
const EXT = /\.[a-z0-9]{2,5}$/i;
const PART = /^(.+)_([^_]+)_patch(?:_\d+)?$/i;
const bare = (name: string) => name.trim().replace(EXT, '');

export const isFacePart = (name: string): boolean => PART.test(bare(name));

/** What the names of a standing picture and of its faces begin with. */
const wholeStem = (name: string): string => bare(name).replace(/_trans(?:parent)?$/i, '').replace(/_normal(?:_trans(?:parent)?)?(?:_\d+)?$/i, '');
export const pictureStem = (name: string): string => wholeStem(name).toLowerCase();
const faceKey = (expression: string): string => expression.trim().toLowerCase().replace(/[\s_./\\:*?"<>|]+/g, '-') || 'face';
const partOf = (name: string): { stem: string; key: string } | null => {
  const m = PART.exec(bare(name));
  return m ? { stem: m[1].toLowerCase(), key: m[2].toLowerCase() } : null;
};

/** Pictures of one pose have their eyes and mouth in the same place: a standing picture and the faces made for it. */
export const poseOf = (picture: string): string => partOf(picture)?.stem ?? pictureStem(picture);

export function facePartName(base: string, expression: string, ext: string): string {
  return `${wholeStem(base)}_${faceKey(expression)}_patch.${ext}`;
}

/**
 * The name for a picture that takes the place of `was`, so that the faces and eyes made for that one
 * go on it; empty when there are none, or when `next` is named that way already.
 */
export function successorName(actor: any, was: unknown, next: string, ext: string): string {
  if (typeof was !== 'string' || !was || was === next || isFacePart(was) || pictureStem(was) === pictureStem(next)) return '';
  const stem = pictureStem(was), all = [...strings(actor?.expressions), ...strings(actor?.sprites), ...strings(actor?.faces)];
  return all.some((n) => partOf(n)?.stem === stem || madeFor(n, was)) ? `${wholeStem(was)}_normal.${ext}` : '';
}

/** The pictures a face can go on. */
export function facePartBases(part: string, names: Iterable<string>): string[] {
  const of = partOf(part);
  return of ? [...names].filter((n) => !isFacePart(n) && pictureStem(n) === of.stem).sort() : [];
}

/**
 * Pictures of the eyes, laid over any picture of a character for a moment: "…_angry_blink1" half
 * closed and "…_angry_blink2" closed, on "…_angry_patch" as well as on a whole picture "…_angry".
 */
const BLINK = /^(.+)_blink([12])(?:_\d+)?$/i;
export type BlinkState = 'half' | 'closed';
export const isBlink = (name: string): boolean => BLINK.test(bare(name));
export const blinkState = (name: string): BlinkState | undefined => { const m = BLINK.exec(bare(name)); return m ? (m[2] === '1' ? 'half' : 'closed') : undefined; };
const blinkTarget = (picture: string): string => {
  const m = PART.exec(bare(picture));
  return m ? `${m[1]}_${m[2]}` : bare(picture).replace(/_trans(?:parent)?$/i, '');
};
export const blinkName = (picture: string, state: BlinkState, ext: string): string => `${blinkTarget(picture)}_blink${state === 'half' ? 1 : 2}.${ext}`;
/** Whether these eyes, or this mouth, were made for this picture, or for the one whose place it has taken ("…_normal_1"). */
function madeFor(part: string, picture: string): 'exact' | 'before' | null {
  const of = (BLINK.exec(bare(part)) ?? LIP.exec(bare(part)))?.[1].toLowerCase(), target = blinkTarget(picture).toLowerCase();
  return !of || isOverlay(picture) ? null : of === target ? 'exact' : of === target.replace(/_\d+$/, '') || of === target.replace(/_normal(?:_\d+)?$/, '') ? 'before' : null;
}
/**
 * Pictures of the mouth, laid over a picture while the character speaks: "…_angry_lip1" a little open,
 * "…_angry_lip2" open and "…_angry_lip3" rounded. They belong to a picture by the same rules as the eyes.
 */
const LIP = /^(.+)_lip([123])(?:_\d+)?$/i;
export const LIPS = ['slight', 'open', 'round'] as const;
export type LipState = (typeof LIPS)[number];
export const lipState = (name: string): LipState | undefined => { const m = LIP.exec(bare(name)); return m ? LIPS[Number(m[2]) - 1] : undefined; };
/** Eyes or a mouth: nothing that is shown by itself. */
export const isOverlay = (name: string): boolean => isBlink(name) || !!lipState(name);
export type OverlayState = BlinkState | LipState;
export const overlayState = (name: string): OverlayState | undefined => blinkState(name) ?? lipState(name);
export const overlayName = (picture: string, state: OverlayState, ext: string): string =>
  state === 'half' || state === 'closed' ? blinkName(picture, state, ext) : `${blinkTarget(picture)}_lip${LIPS.indexOf(state) + 1}.${ext}`;
const WORN = ['expressions', 'sprites', 'outfits', 'outfit', 'costume'];
/** Those of one kind for a picture of a character; none without the one that matters. */
function overlaysFor<S extends OverlayState>(actor: any, picture: string, stateOf: (name: string) => S | undefined, states: ReadonlyArray<S>, main: S): Partial<Record<S, string>> {
  if (!picture) return {};
  const all = strings(actor?.faces).filter((n) => !isOverlay(n) || stateOf(n));
  // Eyes are handed on from a picture that is gone, not from one that is still used: "art_2" may be another pose of its own.
  const others = [...WORN.flatMap((k) => strings(actor?.[k])), ...all].filter((n) => n !== picture);
  for (const how of ['exact', 'before'] as const) {
    const mine = all.filter((n) => stateOf(n) && madeFor(n, picture) === how && (how === 'exact' || !others.some((o) => madeFor(n, o) === 'exact'))), of = (s: S) => mine.filter((n) => stateOf(n) === s).at(-1);
    if (of(main)) return Object.fromEntries(states.map((s) => [s, of(s)])) as Partial<Record<S, string>>;
  }
  return {};
}
/** The eyes for a picture of a character. Without closed ones there is no blink. */
export const blinksFor = (actor: any, picture: string): { half?: string; closed?: string } => overlaysFor(actor, picture, blinkState, ['half', 'closed'] as const, 'closed');
/** The mouth for a picture of a character. Without an open one it does not move. */
export const lipsFor = (actor: any, picture: string): Partial<Record<LipState, string>> => overlaysFor(actor, picture, lipState, LIPS, 'open');
/** Whether a picture is one of this character, and not something else that is shown in its place. */
export const ownsPicture = (actor: any, name: string): boolean =>
  !!name && [...WORN, 'faces'].some((k) => strings(actor?.[k]).includes(name));

const strings = (value: unknown): string[] => (value && typeof value === 'object' ? Object.values(value).filter((v): v is string => typeof v === 'string' && !!v) : []);

/** The face of this expression made for this picture. */
export function faceFor(actor: any, base: string | undefined, expression: string | undefined): string | undefined {
  if (!actor || !base || !expression || isFacePart(base)) return undefined;
  const stem = pictureStem(base), key = faceKey(expression);
  return [...strings(actor.faces), ...strings(actor.expressions), ...strings(actor.sprites)].find((n) => {
    const of = partOf(n);
    return of?.stem === stem && of.key === key;
  });
}
/** The expressions there are faces of for this picture, as written in their names. */
export const facesOn = (actor: any, base: string): Array<{ key: string; name: string }> =>
  strings(actor?.faces).flatMap((name) => {
    const of = partOf(name);
    return of && of.stem === pictureStem(base) ? [{ key: of.key, name }] : [];
  });

/**
 * `faces` of a character: those of its outfits, and every picture that has faces, so that none
 * of them is taken for an unused one. A new face takes the place of the one before it.
 * `once`: the expressions before this change. The picture under a face may have been among them.
 * `outfits`: what is worn besides the expressions. A picture that has been replaced is not kept.
 */
export function mergeFaces(before: unknown, added: ReadonlyArray<string>, expressions: unknown, once?: unknown, outfits?: unknown): string[] {
  const whole = [...strings(expressions), ...strings(once)].filter((n) => !isFacePart(n));
  const list = [...new Set([...strings(before), ...added, ...whole])];
  const id = (n: string) => { const of = partOf(n); return of ? `${of.stem}\n${of.key}` : isOverlay(n) ? bare(n).toLowerCase().replace(/(_blink[12]|_lip[123])_\d+$/, '$1') : null; };
  const last = new Map(list.flatMap((n) => { const k = id(n); return k ? [[k, n] as const] : []; }));
  const faces = list.filter((n) => { const k = id(n); return !!k && last.get(k) === n; });
  const stems = new Set([...faces, ...strings(expressions)].flatMap((n) => partOf(n)?.stem ?? []));
  // Eyes and a mouth go with the picture they were made for.
  const pictures = [...strings(expressions), ...strings(outfits), ...faces];
  const worn = new Set([...strings(expressions), ...strings(outfits)].filter((n) => !isFacePart(n)));
  const replaced = new Set([...worn].map(pictureStem));
  return [...list.filter((n) => !isFacePart(n) && stems.has(pictureStem(n)) && (worn.has(n) || !replaced.has(pictureStem(n)))), ...faces.filter((n) => !isOverlay(n) || pictures.some((p) => madeFor(n, p)))];
}

export type Coverage = { width: number; height: number; share: number; bottom: number };
/**
 * 'part': a face alone, in the frame of the whole picture. 'shape': little is painted, but the
 * frame is another one, so that nobody can tell where it belongs.
 */
export function tellFacePart(picture: Coverage, base: Coverage): 'part' | 'whole' | 'shape' {
  // Of a picture with a background everything is painted, which says nothing about the size of the figure.
  if (!picture.share || picture.share > Math.min(base.share, 0.5) * 0.6 || picture.bottom > base.bottom - 0.1) return 'whole';
  return Math.abs(Math.log((picture.width / picture.height) / (base.width / base.height))) < 0.02 ? 'part' : 'shape';
}

export async function coverageOf(blob: Blob): Promise<Coverage> {
  const picture = await createImageBitmap(blob);
  try {
    const { width, height } = picture, w = 120, h = Math.max(1, Math.round((w * height) / width));
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw Error('画像を準備できませんでした。');
    ctx.drawImage(picture, 0, 0, w, h);
    const { data } = ctx.getImageData(0, 0, w, h);
    let painted = 0, bottom = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] > 24) { painted++; bottom = Math.floor(i / 4 / w) + 1; }
    return { width, height, share: painted / (w * h), bottom: bottom / h };
  } finally {
    picture.close();
  }
}

/**
 * Which of these new expressions are faces alone, made for the usual picture. `lay` is what the
 * author has decided. `broken`: files that are no pictures, so that they can be taken out.
 */
export async function facesAmong<K extends { file?: File; lay?: boolean }>(normal: Blob | null | undefined, others: ReadonlyArray<K>): Promise<{ faces: Set<K>; broken: string[] }> {
  const found = new Set<K>(), broken: string[] = [];
  const base = normal ? await coverageOf(normal).catch(() => null) : null;
  if (!base && normal instanceof File) broken.push(normal.name);
  for (const one of others) {
    if (!one.file) continue;
    const seen = await coverageOf(one.file).catch(() => null);
    if (!seen) broken.push(one.file.name);
    else if (base && (one.lay ?? tellFacePart(seen, base) === 'part')) found.add(one);
  }
  return { faces: found, broken };
}

/** One picture of both, as large as the standing one: everything that shows a picture can show it. */
export async function layFace(base: Blob, face: Blob): Promise<Blob> {
  const [below, above] = await Promise.all([createImageBitmap(base), createImageBitmap(face)]);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = below.width; canvas.height = below.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return base;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(below, 0, 0);
    ctx.drawImage(above, 0, 0, below.width, below.height);
    return await new Promise<Blob>((done) => canvas.toBlob((made) => done(made ?? base), 'image/png'));
  } finally {
    below.close(); above.close();
  }
}
