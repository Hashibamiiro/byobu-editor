/**
 * Cuts the eyes, the mouth or the face out of a standing picture: what lies outside of the ovals
 * becomes transparent, the picture keeps its size. So a patch still tells where it belongs.
 * The preview and the cut are painted by the same function.
 */
export type Oval = {
  /** The middle, and half the width and height, as shares of the picture. */
  x: number; y: number; rx: number; ry: number;
  /** In degrees, clockwise. */
  turn: number;
};
export type Cut = {
  ovals: Oval[];
  /** How much of the way from the edge to the middle fades; 0 is a hard edge. */
  feather: number;
};

/** Even a hard edge is not a staircase. */
const LEAST = 0.01;
const STEPS = 16;

/** How much is left at `r`: 0 is the middle of an oval, 1 its edge. */
export function leftAt(r: number, feather: number): number {
  const t = Math.min(1, Math.max(0, (1 - r) / Math.min(1, Math.max(LEAST, feather))));
  return t * t * (3 - 2 * t);
}

/** Where a point of the picture (as shares of it) lies in an oval: below 1 is inside. */
export function reachOf(o: Oval, x: number, y: number, width: number, height: number): number {
  const a = (o.turn * Math.PI) / 180, dx = (x - o.x) * width, dy = (y - o.y) * height;
  return Math.hypot((dx * Math.cos(a) + dy * Math.sin(a)) / (o.rx * width), (dy * Math.cos(a) - dx * Math.sin(a)) / (o.ry * height));
}

/** An oval around what lies within a box: all of that stays whole, only what is beyond it fades. */
export function around(box: { x: number; y: number; rx: number; ry: number }, feather: number): Oval {
  const whole = 1 - Math.min(0.8, Math.max(0, feather));
  return { x: box.x, y: box.y, rx: Math.min(0.5, box.rx / whole + 0.008), ry: Math.min(0.5, box.ry / whole + 0.012), turn: 0 };
}

/**
 * The mouth, from how much a picture with it open differs (0 to 255): all that has changed much, but for a few specks.
 * Null when too little has.
 */
export function changedBox(diff: ArrayLike<number>, w: number, h: number, least = 40): { x: number; y: number; rx: number; ry: number } | null {
  const cols = new Uint32Array(w), rows = new Uint32Array(h);
  let n = 0;
  for (let i = 0; i < w * h; i++) if (diff[i] > least) { cols[i % w]++; rows[Math.floor(i / w)]++; n++; }
  if (n < 20) return null;
  const ends = (all: Uint32Array) => {
    let from = 0, to = all.length - 1;
    for (let sum = all[from]; sum <= n * 0.02;) sum += all[++from];
    for (let sum = all[to]; sum <= n * 0.02;) sum += all[--to];
    return [from, to + 1];
  };
  const [x0, x1] = ends(cols), [y0, y1] = ends(rows);
  return { x: (x0 + x1) / 2 / w, y: (y0 + y1) / 2 / h, rx: (x1 - x0) / 2 / w, ry: (y1 - y0) / 2 / h };
}

/**
 * Keeps an oval around an eye off the brow: a brow drawn a little higher or lower than before would be seen twice. That is told
 * from a flat piece above the eye that has grown darker in one place and lighter beside it. `lighter` marks the latter.
 */
export function belowBrow(oval: Oval, eye: { x: number; y: number; rx: number; ry: number }, diff: ArrayLike<number>, lighter: ArrayLike<number>, w: number, h: number): Oval {
  const x0 = Math.max(0, Math.floor((eye.x - eye.rx) * w)), x1 = Math.min(w, Math.ceil((eye.x + eye.rx) * w)), top = Math.round((eye.y - eye.ry) * h);
  const from = Math.max(0, Math.floor((oval.y - oval.ry) * h) - 6), seen = new Uint8Array(w * h), brow: number[] = [];
  for (let y = from; y < top; y++) for (let x = x0; x < x1; x++) {
    const start = y * w + x;
    if (seen[start] || !(diff[start] > 25)) continue;
    const all = [start];
    let up = 0, l = x, r = x, t = y, b = y;
    seen[start] = 1;
    for (let k = 0; k < all.length; k++) {
      const u = all[k] % w, v = (all[k] - u) / w;
      up += lighter[all[k]] ? 1 : 0; l = Math.min(l, u); r = Math.max(r, u); t = Math.min(t, v); b = Math.max(b, v);
      for (let j = Math.max(0, v - 1); j <= Math.min(h - 1, v + 1); j++) for (let i = Math.max(0, u - 1); i <= Math.min(w - 1, u + 1); i++) { const n = j * w + i; if (!seen[n] && diff[n] > 25) { seen[n] = 1; all.push(n); } }
    }
    if (all.length >= 12 && b < top && r - l > 1.5 * (b - t) && up > all.length * 0.2 && up < all.length * 0.8) brow.push(...all);
  }
  const inside = (o: Oval) => brow.some((i) => reachOf(o, ((i % w) + 0.5) / w, (Math.floor(i / w) + 0.5) / h, w, h) < 0.96);
  let next = oval;
  // Only the upper end gives way, and never so far that it reaches the eye.
  while (inside(next) && (next.y - next.ry) * h + 0.5 < top - 2) next = { ...next, y: next.y + 0.25 / h, ry: next.ry - 0.25 / h };
  return next;
}

/** Leaves of the changes only those within the face; for the mouth only those below the eyes. */
export function withinFace(diff: Uint8Array, w: number, h: number, face: Cut, below: boolean): Uint8Array {
  const out = new Uint8Array(diff.length);
  for (let i = 0; i < out.length; i++) {
    if (!diff[i]) continue;
    const x = ((i % w) + 0.5) / w, y = (Math.floor(i / w) + 0.5) / h;
    if (face.ovals.some((o) => {
      if (reachOf(o, x, y, w, h) > 1) return false;
      const a = (o.turn * Math.PI) / 180;
      return !below || (y - o.y) * h * Math.cos(a) - (x - o.x) * w * Math.sin(a) > 0.25 * o.ry * h;
    })) out[i] = diff[i];
  }
  return out;
}

/** Paints what is kept. The context may be moved and scaled already, to show a part of the picture. */
export function paintOvals(ctx: CanvasRenderingContext2D, { ovals, feather }: Cut, width: number, height: number): void {
  const fade = Math.min(1, Math.max(LEAST, feather));
  for (const o of ovals) {
    ctx.save();
    ctx.translate(o.x * width, o.y * height);
    ctx.rotate((o.turn * Math.PI) / 180);
    ctx.scale(o.rx * width, o.ry * height);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, '#000');
    for (let i = 0; i <= STEPS; i++) {
      const r = 1 - fade + (fade * i) / STEPS;
      g.addColorStop(Math.min(1, r), `rgba(0,0,0,${leftAt(r, fade).toFixed(4)})`);
    }
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

/**
 * Lets no more through than the mask does. A picture that was cut before it was given away comes back
 * faded already: the lesser of both is taken, so that the edge does not fade twice.
 */
export function holdWithin(picture: Uint8ClampedArray, mask: Uint8ClampedArray): void {
  for (let i = 3; i < picture.length; i += 4) if (picture[i] > mask[i]) picture[i] = mask[i];
}

/** How much of the picture the ovals take up, as a share of it. */
export const areaOf = ({ ovals }: Cut): number => ovals.reduce((sum, o) => sum + Math.PI * o.rx * o.ry, 0);

/**
 * Whether a patch has been finished by hand already, so that another cut would only take away from it. Services give back hard edges,
 * or the very shape they were given; a hand leaves a wide soft edge, or no more than the eyes or the mouth themselves.
 * `given`: what may have been handed over. `use`: what would be left of it. `most`, `least`: shares of the picture; what paints more
 * than `most` has not been cut out, and what paints no more than `least` has, whatever its edge is like.
 * `asked`: a picture has been handed over from here, or an oval moved. Otherwise it was made elsewhere, for ovals that nobody has
 * looked at: its shape tells nothing, and it is never cut.
 */
export function cutAlready(alpha: ArrayLike<number>, w: number, h: number, { given, use, most, least, asked = true }: { given: Cut; use: Cut; most: number; least: number; asked?: boolean }): boolean {
  let painted = 0, thin = 0, all = 0;
  for (let i = 0; i < w * h; i++) if (alpha[i] > 8) { painted++; all += alpha[i]; if (alpha[i] < 247) thin++; }
  if (!painted) return false;
  if (!asked) return true;
  if (painted > most * w * h) return false;
  let same = 0, left = 0;
  const reach = (cut: Cut, x: number, y: number) => cut.ovals.reduce((best, o) => Math.max(best, leftAt(reachOf(o, x, y, w, h), cut.feather)), 0);
  for (let i = 0; i < w * h; i++) {
    if (!(alpha[i] > 8)) continue;
    const x = ((i % w) + 0.5) / w, y = (Math.floor(i / w) + 0.5) / h;
    if (reach(given, x, y) > 0.03) same++;
    left += Math.min(alpha[i], 255 * reach(use, x, y));
  }
  // The shape that was handed over.
  if (same / (painted + areaOf(given) * (1 - 0.1 * given.feather) ** 2 * w * h - same) > 0.85) return false;
  // Hardly anything would be lost.
  if (left > all * 0.9) return false;
  return thin > painted * 0.28 || painted <= least * w * h;
}
/** How much is painted where; small enough to be quick, large enough that an edge does not look softer than it is. */
export async function alphaOf(picture: Blob): Promise<{ alpha: Uint8Array; w: number; h: number }> {
  const image = await createImageBitmap(picture);
  try {
    const w = Math.min(832, image.width), h = Math.max(1, Math.round((w * image.height) / image.width)), canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw Error('画像を準備できませんでした。');
    ctx.drawImage(image, 0, 0, w, h);
    const { data } = ctx.getImageData(0, 0, w, h), alpha = new Uint8Array(w * h);
    for (let i = 0; i < alpha.length; i++) alpha[i] = data[i * 4 + 3];
    return { alpha, w, h };
  } finally {
    image.close();
  }
}

/** The picture in its own size, transparent outside of the ovals. */
export const cutOvals = async (picture: Blob, cut: Cut): Promise<Blob> => (await cutTold(picture, cut)).blob;
/** Less than this much of the ovals painted: they are not where the picture is. */
export const NOTHING = 0.1;
/** A small picture of which so much is cut away may have been finished by hand: a whole head loses its hair, which is no matter. */
export const losesMuch = (lost: number, painted: number, small = 0.05): boolean => lost > 0.3 && painted <= small;
/** With how much of the ovals is painted, how much of the picture is lost, and how much of its room it took; 0 to 1. */
export async function cutTold(picture: Blob, cut: Cut): Promise<{ blob: Blob; filled: number; lost: number; painted: number }> {
  const image = await createImageBitmap(picture);
  try {
    const { width, height } = image;
    const sheet = () => {
      const canvas = document.createElement('canvas');
      canvas.width = width; canvas.height = height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw Error('画像を準備できませんでした。');
      return { canvas, ctx };
    };
    const mine = sheet(), mask = sheet();
    mine.ctx.drawImage(image, 0, 0);
    paintOvals(mask.ctx, cut, width, height);
    const pixels = mine.ctx.getImageData(0, 0, width, height);
    const held = mask.ctx.getImageData(0, 0, width, height).data;
    let had = 0, room = 0, all = 0, painted = 0;
    for (let i = 3; i < held.length; i += 4) { all += pixels.data[i]; if (pixels.data[i] > 8) painted++; }
    holdWithin(pixels.data, held);
    for (let i = 3; i < held.length; i += 4) { had += pixels.data[i]; room += held[i]; }
    mine.ctx.putImageData(pixels, 0, 0);
    const blob = await new Promise<Blob>((done, fail) => mine.canvas.toBlob((made) => (made ? done(made) : fail(Error('画像を準備できませんでした。'))), 'image/png'));
    return { blob, filled: room ? had / room : 0, lost: all ? 1 - had / all : 0, painted: painted / (width * height) };
  } finally {
    image.close();
  }
}
