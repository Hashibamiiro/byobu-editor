/** Where the mouth is in a picture of it, so that one shape can grow out of another instead of only taking its place. */

/** The middle, as shares of the picture of the figure; half as wide and half as high, both as shares of its height; and how far it is tilted. */
export type Rim = { x: number; y: number; rx: number; ry: number; turn: number };

/**
 * A picture of a mouth has skin all around it. What stands out from that skin is the mouth: the oval that holds it, corners
 * and all, in pixels. Null if there is nothing that could be told from the rest, or no skin around it: such a picture is shown as it is.
 * `within`: only there, and all that is there: the line of a mouth that is shut is often a broken one.
 */
export function mouthIn(rgba: ArrayLike<number>, w: number, h: number, within?: Rim): Rim | null {
  const solid = (i: number) => rgba[4 * i + 3] > 200, skin: number[][] = [[], [], []];
  // The outermost pixels that are not see-through, from all four sides.
  const add = (i: number) => { for (let c = 0; c < 3; c++) skin[c].push(rgba[4 * i + c]); };
  for (let y = 0; y < h; y++) { let a = 0, b = w - 1; while (a < w && !solid(y * w + a)) a++; while (b > a && !solid(y * w + b)) b--; if (a < b) { add(y * w + a); add(y * w + b); } }
  for (let x = 0; x < w; x++) { let a = 0, b = h - 1; while (a < h && !solid(a * w + x)) a++; while (b > a && !solid(b * w + x)) b--; if (a < b) { add(a * w + x); add(b * w + x); } }
  if (skin[0].length < 16) return null;
  const usual = skin.map((v) => v.sort((a, b) => a - b)[v.length >> 1]), far = new Float32Array(w * h);
  let most = 0;
  const inside = (i: number): boolean => {
    if (!within) return true;
    const dx = (i % w) + 0.5 - within.x, dy = Math.floor(i / w) + 0.5 - within.y, c = Math.cos(within.turn), s = Math.sin(within.turn);
    return Math.hypot((dx * c + dy * s) / within.rx, (dy * c - dx * s) / within.ry) <= 1.15;
  };
  for (let i = 0; i < w * h; i++) if (solid(i) && inside(i)) { far[i] = Math.abs(rgba[4 * i] - usual[0]) + Math.abs(rgba[4 * i + 1] - usual[1]) + Math.abs(rgba[4 * i + 2] - usual[2]); most = Math.max(most, far[i]); }
  if (most < 90) return null;
  // The largest piece of it; a shadow below the lip or a stray line beside it is not the mouth.
  const least = Math.max(70, most * 0.3), seen = new Uint8Array(w * h);
  let best: number[] = [];
  for (let from = 0; from < w * h; from++) {
    if (seen[from] || far[from] < least) continue;
    const piece = [from]; seen[from] = 1;
    for (let k = 0; k < piece.length; k++) {
      const i = piece[k], x = i % w;
      for (const [to, there] of [[i - 1, x > 0], [i + 1, x < w - 1], [i - w, i >= w], [i + w, i < w * (h - 1)]] as const) if (there && !seen[to] && far[to] >= least) { seen[to] = 1; piece.push(to); }
    }
    if (within) { if (piece.length > 2) best.push(...piece); } else if (piece.length > best.length) best = piece;
  }
  if (best.length < 6) return null;
  let x = 0, y = 0, xx = 0, yy = 0, xy = 0;
  for (const i of best) { x += i % w; y += Math.floor(i / w); }
  x /= best.length; y /= best.length;
  for (const i of best) { const dx = i % w - x, dy = Math.floor(i / w) - y; xx += dx * dx; yy += dy * dy; xy += dx * dy; }
  // The way it lies: never more than half a right angle, so that wide stays wide and high stays high.
  const turn = Math.atan2(2 * xy, Math.abs(xx - yy) + 1e-9) / 2 * (xx < yy ? -1 : 1), cos = Math.cos(turn), sin = Math.sin(turn);
  const ends = (of: number[]): [number, number] => { of.sort((p, q) => p - q); const cut = Math.floor(of.length * 0.01); return [of[cut] - 0.5, of[of.length - 1 - cut] + 0.5]; };
  const along = best.map((i) => (i % w - x) * cos + (Math.floor(i / w) - y) * sin), across = best.map((i) => (Math.floor(i / w) - y) * cos - (i % w - x) * sin);
  const [l, r] = ends([...along]), [t, b] = ends([...across]), u = (l + r) / 2, v = (t + b) / 2, rx = (r - l) / 2, ry = (b - t) / 2;
  // An oval as wide and as high as the mouth would leave out the corners of a smile.
  const reach = along.map((p, k) => Math.hypot((p - u) / rx, (across[k] - v) / ry)).sort((p, q) => p - q), more = Math.max(1, Math.min(1.6, reach[Math.floor(reach.length * 0.995)]));
  const rim = { x: x + 0.5 + u * cos - v * sin, y: y + 0.5 + u * sin + v * cos, rx: rx * more, ry: ry * more, turn };
  // Skin on every side, or there is nowhere for it to give way.
  const wide = Math.hypot(rx * cos, ry * sin), high = Math.hypot(rx * sin, ry * cos);
  return rim.x - wide < 1 || rim.y - high < 1 || rim.x + wide > w - 1 || rim.y + high > h - 1 ? null : rim;
}

/**
 * The same picture, but where nothing of it is seen it has the colour of what lies nearest, more or less. A mouth that is stretched
 * takes its colours from there, and never more of the figure is covered: how much is seen stays as it was.
 */
export function edgeless(rgba: Uint8ClampedArray, w: number, h: number): Uint8Array {
  const out = new Uint8Array(rgba), far = new Uint16Array(w * h);
  // Not from the edge, almost clear: its colour cannot be told, and often it has something of the line of the chin. What is thin further in was drawn like that.
  const edge: number[] = [], add = (i: number) => { if (!far[i] && rgba[4 * i + 3] < 100) { far[i] = 65535; edge.push(i); } };
  for (let x = 0; x < w; x++) { add(x); add(w * (h - 1) + x); }
  for (let y = 0; y < h; y++) { add(y * w); add(y * w + w - 1); }
  for (let k = 0; k < edge.length; k++) { const i = edge[k]; if (i % w) add(i - 1); if ((i + 1) % w) add(i + 1); if (i >= w) add(i - w); if (i < w * (h - 1)) add(i + w); }
  // A hole has no colour of its own, wherever it is; left as it is, it would be black.
  for (let i = 0; i < w * h; i++) if (!rgba[4 * i + 3]) far[i] = 65535;
  const take = (i: number, from: number) => { if (far[from] + 1 < far[i]) { far[i] = far[from] + 1; for (let c = 0; c < 3; c++) out[4 * i + c] = out[4 * from + c]; } };
  for (let i = 0; i < w * h; i++) if (far[i]) { if (i % w) take(i, i - 1); if (i >= w) take(i, i - w); }
  for (let i = w * h - 1; i >= 0; i--) if (far[i]) { if ((i + 1) % w) take(i, i + 1); if (i < w * (h - 1)) take(i, i + w); }
  return out;
}

/** As loud as this, a mouth is as large as it was drawn. */
export const AS_DRAWN = 0.7;
const smooth = (a: number, b: number, n: number) => { const t = Math.max(0, Math.min(1, (n - a) / (b - a))); return t * t * (3 - 2 * t); };
const LEAD = 1.6;
/** How surely the way it lies can be told: a round mouth lies no way at all, and one that is nearly round seems to lie any way. */
const lies = (r: Rim): number => smooth(0.45, 0.9, Math.abs(Math.log(r.rx / r.ry)));
/**
 * The mouth on its way between the shapes. `rims`: where it is in the pictures of it, a little open, open, rounded; `seen`: how much of
 * each, the rest being shut. All of them are drawn as large as `rim`, so that they lie on each other while one gives way to the next.
 * It shuts by getting as small as the mouth of the figure below, `rest`, and only then goes. `turns`: how each of them lies, seen from
 * there. Null if it is not known where one of them has its mouth.
 */
export function between(rims: ReadonlyArray<Rim | null>, seen: ReadonlyArray<number>, wide = AS_DRAWN, rest: Rim | null = null): { rim: Rim; seen: number[]; turns: number[] } | null {
  const all = seen.reduce((a, b) => a + b, 0), like = rims[0] ?? rims[1];
  if (!(all > 0) || !like || seen.some((v, i) => v > 0 && !rims[i])) return null;
  const shut = Math.max(0, 1 - all), sum = shut + all, rim: Rim = { x: 0, y: 0, rx: 0, ry: 0, turn: 0 };
  let sure = 1e-6;
  const add = (r: Rim, share: number) => { const way = lies(r) * share; rim.x += r.x * share; rim.y += r.y * share; rim.rx += r.rx * share; rim.ry += r.ry * share; rim.turn += r.turn * way; sure += way; };
  // Flatter than this nothing of it could be made out.
  const least = like.ry * 0.16;
  add(rest ? { ...rest, ry: Math.max(rest.ry, least) } : { ...like, ry: least }, shut / sum);
  seen.forEach((v, i) => { if (v > 0) add(rims[i]!, v / sum); });
  rim.turn /= sure;
  // A loud syllable opens it a little further than a soft one of the same shape.
  rim.ry *= 1 + 0.3 * (1 - shut / sum) * Math.max(-0.4, Math.min(0.3, wide - AS_DRAWN));
  // The one that is stretched or squeezed least leads: far from its own size a drawing falls apart.
  const near = seen.map((v, i) => (v > 0 ? v * Math.exp(-LEAD * (Math.log(rim.rx / rims[i]!.rx) ** 2 + Math.log(rim.ry / rims[i]!.ry) ** 2)) : 0)), led = near.reduce((a, b) => a + b, 0) || 1, there = smooth(0.04, 0.4, all / sum);
  return { rim, seen: near.map((v) => (v / led) * there), turns: rims.map((r) => (r ? rim.turn + (r.turn - rim.turn) * lies(r) : rim.turn)) };
}

/** The mouth of the figure itself, cut out where its pictures of the mouth go: only if it is about where theirs is, and no larger than a mouth. `open`: where that is, in pixels. */
export function restIn(rgba: ArrayLike<number>, w: number, h: number, open: Rim): Rim | null {
  const r = mouthIn(rgba, w, h, open);
  return r && Math.hypot(r.x - open.x, r.y - open.y) < open.rx * 0.7 && r.rx < open.rx * 1.6 && r.ry < open.ry * 1.6 ? r : null;
}
