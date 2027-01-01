import { inward } from './figure.ts';

/**
 * Makes a generated patch fit the picture it is laid on: services give it back a little lighter or
 * darker, half transparent, or with hard edges. Nothing is written anew unless something changes.
 */
export type Tune = {
  /** Take back a change of brightness, told from what is otherwise the same in both. */
  bright: boolean;
  /** Let the edge fade inwards. */
  soft: boolean;
  /** Nothing half transparent: what lies below would be seen through it. */
  solid: boolean;
};
export const FACE_TUNE: Tune = { bright: true, soft: false, solid: false };
export const BLINK_TUNE: Tune = { bright: true, soft: true, solid: false };

/** Less than this is not seen, and may come from what was really painted. */
const DRIFT = 0.06;
/** On a picture 832 wide. */
const FADE = 14;

type Pixels = { data: Uint8ClampedArray; width: number; height: number };

/**
 * How much brighter the patch is where nothing else has changed; 1 when that cannot be told.
 * Light changes all colours by the same factor. Services are not that exact, so the middle one is taken,
 * with what lies near it.
 */
export function driftOf(patch: Pixels, below: Pixels): number {
  const a = patch.data, b = below.data, votes = new Uint32Array(200), mine = new Float64Array(200), theirs = new Float64Array(200);
  let count = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (a[i + 3] <= 200 || b[i + 3] <= 200) continue;
    const r = a[i], g = a[i + 1], l = a[i + 2], R = b[i], G = b[i + 1], L = b[i + 2];
    // What has reached the end of the scale does not tell how far it would have gone.
    const cr = r < 254 && R < 254, cg = g < 254 && G < 254, cl = l < 254 && L < 254;
    if (+cr + +cg + +cl < 2) continue;
    const m = (cr ? r : 0) + (cg ? g : 0) + (cl ? l : 0), t = (cr ? R : 0) + (cg ? G : 0) + (cl ? L : 0);
    // Black stays black in any light, and anything whose colours have changed differently has been painted.
    if (m < 36 || t < 36) continue;
    const gain = m / t;
    if (gain < 0.7 || gain > 1.4) continue;
    if ((cr && Math.abs(r - gain * R) > 5) || (cg && Math.abs(g - gain * G) > 5) || (cl && Math.abs(l - gain * L) > 5)) continue;
    const at = Math.floor(gain * 100);
    votes[at]++; mine[at] += m; theirs[at] += t; count++;
  }
  if (count < 400) return 1;
  let half = 0, middle = 0;
  while ((half += votes[middle]) * 2 < count) middle++;
  let up = 0, down = 0;
  for (let i = Math.max(0, middle - 10); i <= middle + 10; i++) { up += mine[i]; down += theirs[i]; }
  return up / down;
}

/** Distance of every painted pixel from what is not painted. */
function depth({ data, width, height }: Pixels): Float32Array {
  const painted = new Uint8Array(width * height);
  for (let i = 0; i < painted.length; i++) painted[i] = data[i * 4 + 3] > 128 ? 1 : 0;
  return inward(painted, width, height);
}

/** Whether the patch has come with an edge that fades already; doing it twice would eat into the eyes. */
function faded(data: Uint8ClampedArray): boolean {
  let painted = 0, thin = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] > 10) { painted++; if (data[i] < 245) thin++; }
  return thin > painted * 0.2;
}

/** Changes the pixels of the patch; false when there was nothing to change. */
export function tunePixels(patch: Pixels, below: Pixels, tune: Tune): boolean {
  const { data } = patch;
  let changed = false;
  const drift = tune.bright ? driftOf(patch, below) : 1;
  if (Math.abs(drift - 1) >= DRIFT) {
    for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c++) data[i + c] = Math.round(data[i + c] / drift);
    changed = true;
  }
  if (tune.solid) for (let i = 3; i < data.length; i += 4) {
    const to = data[i] >= 128 ? 255 : 0;
    if (data[i] !== to) { data[i] = to; changed = true; }
  }
  if (tune.soft && !faded(data)) {
    const d = depth(patch), fade = (FADE * patch.width) / 832;
    for (let i = 0; i < d.length; i++) {
      const t = Math.min(1, d[i] / fade), k = t * t * (3 - 2 * t);
      if (k < 1 && data[i * 4 + 3]) { data[i * 4 + 3] = Math.round(data[i * 4 + 3] * k); changed = true; }
    }
  }
  return changed;
}

async function pixels(picture: ImageBitmap, width: number, height: number): Promise<{ canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; image: ImageData }> {
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw Error('画像を準備できませんでした。');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(picture, 0, 0, width, height);
  return { canvas, ctx, image: ctx.getImageData(0, 0, width, height) };
}

/** `shown` is the whole picture below the patch. */
export async function tunePatch(patch: Blob, shown: Blob, tune: Tune): Promise<Blob> {
  if (!tune.bright && !tune.soft && !tune.solid) return patch;
  const [a, b] = await Promise.all([createImageBitmap(patch), createImageBitmap(shown)]);
  try {
    const mine = await pixels(a, a.width, a.height), below = await pixels(b, a.width, a.height);
    if (!tunePixels(mine.image, below.image, tune)) return patch;
    mine.ctx.putImageData(mine.image, 0, 0);
    // Browsers cannot write AVIF. Those that cannot write WebP either give back a PNG.
    return await new Promise<Blob>((done) => mine.canvas.toBlob((made) => done(made ?? patch), 'image/webp', 0.95));
  } finally {
    a.close(); b.close();
  }
}

/** How much the patch differs from the picture at every place of a small copy, 0 to 255; 0 also where either is not painted. */
export async function diffOf(patch: Blob, shown: Blob): Promise<{ diff: Uint8Array; /** Where the patch is the lighter one. */ lighter: Uint8Array; w: number; h: number }> {
  const [a, b] = await Promise.all([createImageBitmap(patch), createImageBitmap(shown)]);
  try {
    const w = 416, h = Math.max(1, Math.round((w * a.height) / a.width));
    const { image: { data: p } } = await pixels(a, w, h), { image: { data: q } } = await pixels(b, w, h);
    const diff = new Uint8Array(w * h), lighter = new Uint8Array(w * h);
    for (let i = 0; i < p.length; i += 4) if (p[i + 3] > 200 && q[i + 3] > 200) {
      const r = p[i] - q[i], g = p[i + 1] - q[i + 1], l = p[i + 2] - q[i + 2];
      diff[i / 4] = Math.max(Math.abs(r), Math.abs(g), Math.abs(l)); lighter[i / 4] = r + g + l > 0 ? 1 : 0;
    }
    return { diff, lighter, w, h };
  } finally {
    a.close(); b.close();
  }
}

/** How much of the picture a patch changes. Of two pictures of the eyes, the closed ones change more. */
export async function changeOf(patch: Blob, shown: Blob): Promise<number> {
  return (await diffOf(patch, shown)).diff.reduce((sum, off) => (off > 40 ? sum + off : sum), 0);
}
