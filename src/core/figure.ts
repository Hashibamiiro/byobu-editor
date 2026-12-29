/**
 * What can be told about a standing picture from its outline alone: where the chest is, what hangs
 * loose, and what is near. Works on a small copy; nothing here knows of a page.
 */

/** Leftmost and rightmost painted place in a row, as shares of the width; left is beyond right in an empty one. */
export type Row = { left: number; right: number };
/** An ellipse: its middle and how far it reaches, as shares of the width and the height. */
export type Part = { x: number; y: number; rx: number; ry: number };

/** Keep a localized part motion one-to-one even with a very narrow ellipse or overlapping parts.
 * (1-r²)² has maximum gradient 8/(3√3); include the frame-edge fade when a part reaches it. */
export function partScales(parts: readonly Part[], travel: readonly number[]): number[] {
  const limits = parts.map((p, i) => {
    const fx = p.x - p.rx < 0.03 || p.x + p.rx > 0.97 ? 50 : 0;
    const fy = p.y + p.ry > 0.95 ? 30 : 0;
    return travel[i] * (1.54 / Math.max(1e-6, Math.min(p.rx, p.ry)) + Math.hypot(fx, fy));
  });
  return parts.map((a) => {
    let sum = 0;
    for (let j = 0; j < parts.length; ++j) {
      const b = parts[j];
      if (Math.abs(a.x - b.x) < a.rx + b.rx && Math.abs(a.y - b.y) < a.ry + b.ry) sum += limits[j];
    }
    return sum > 0.8 ? 0.8 / sum : 1;
  });
}
export type Head = { x: number; y: number; /** Of the height. */ r: number };
export type Body = {
  top: number;
  bottom: number;
  /** It has a background of its own, which must not move. */
  whole: boolean;
  rows: Row[];
  /** Red: how loosely it hangs. Green: how near it is. Blue: whether it is painted. */
  mask: { width: number; height: number; data: Uint8Array };
  /** How near it is on the whole. */
  near: number;
};

const clamp = (n: number, a = 0, b = 1) => Math.max(a, Math.min(b, n));
const middle = (all: number[]) => all.sort((a, b) => a - b)[all.length >> 1];

/** Distance of every marked place from the nearest one that is not. The frame itself is no edge. */
export function inward(marked: ArrayLike<number>, width: number, height: number): Float32Array {
  const d = new Float32Array(width * height), D = Math.SQRT2;
  for (let i = 0; i < d.length; i++) d[i] = marked[i] ? 1e6 : 0;
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i++) {
    if (!d[i]) continue;
    let n = d[i];
    if (x) n = Math.min(n, d[i - 1] + 1);
    if (y) { n = Math.min(n, d[i - width] + 1); if (x) n = Math.min(n, d[i - width - 1] + D); if (x + 1 < width) n = Math.min(n, d[i - width + 1] + D); }
    d[i] = n;
  }
  for (let y = height - 1, i = d.length - 1; y >= 0; y--) for (let x = width - 1; x >= 0; x--, i--) {
    if (!d[i]) continue;
    let n = d[i];
    if (x + 1 < width) n = Math.min(n, d[i + 1] + 1);
    if (y + 1 < height) { n = Math.min(n, d[i + width] + 1); if (x) n = Math.min(n, d[i + width - 1] + D); if (x + 1 < width) n = Math.min(n, d[i + width + 1] + D); }
    d[i] = n;
  }
  return d;
}

/** Each value becomes the mean of those around it; at the frame, of those there are. */
function softened(from: Float32Array, width: number, height: number, reach: number): Float32Array {
  const pass = (src: Float32Array, step: number, length: number, other: number, lines: number) => {
    const out = new Float32Array(src.length);
    for (let l = 0; l < lines; l++) for (let i = 0; i < length; i++) {
      let sum = 0, n = 0;
      for (let k = Math.max(0, i - reach); k <= Math.min(length - 1, i + reach); k++) { sum += src[l * other + k * step]; n++; }
      out[l * other + i * step] = sum / n;
    }
    return out;
  };
  return pass(pass(from, 1, width, width, height), width, height, 1, width);
}

/** Thicker than twice this, as a share of the width, a thing carries itself; hair, ribbons and sleeves are thinner. */
const THICK = 0.05;
/** So far from what is thick, it hangs quite loose. */
const LOOSE = 0.13;

/** `data` as from getImageData. */
export function bodyOf(data: ArrayLike<number>, width: number, height: number): Body {
  const solid = new Uint8Array(width * height), rows: Row[] = [];
  let first = -1, last = 0, count = 0;
  for (let y = 0, i = 0; y < height; y++) {
    let left = width, right = -1;
    for (let x = 0; x < width; x++, i++) {
      const a = data[i * 4 + 3];
      if (a > 24) { count++; last = y; if (first < 0) first = y; }
      if (a > 128) { solid[i] = 1; if (x < left) left = x; right = x; }
    }
    rows.push(right < 0 ? { left: 1, right: 0 } : { left: left / width, right: (right + 1) / width });
  }
  const whole = first < 0 || count > width * height * 0.97, mask = new Uint8Array(width * height * 4);
  for (let i = 3; i < mask.length; i += 4) mask[i] = 255;
  const body: Body = { top: first < 0 ? 0 : first / height, bottom: first < 0 ? 1 : (last + 1) / height, whole, rows, mask: { width, height, data: mask }, near: 0.5 };
  if (whole) return body;

  const deep = inward(solid, width, height), thick = Math.max(2, width * THICK);
  let most = 1;
  for (const d of deep) if (d > most) most = d;
  const thin = new Uint8Array(solid.length);
  let carried = false;
  for (let i = 0; i < thin.length; i++) { thin[i] = deep[i] < thick ? 1 : 0; carried ||= !thin[i]; }
  // Told for the empty places as well: what moves there comes from beside them, and must not tear off.
  const off = inward(thin, width, height), loose = new Float32Array(solid.length), near = new Float32Array(solid.length);
  for (let i = 0; i < loose.length; i++) {
    const away = carried ? clamp((off[i] - thick - 1) / (width * LOOSE)) : 0;
    loose[i] = away * (2 - away);
    near[i] = Math.sqrt(deep[i] / most);
  }
  const soft = softened(loose, width, height, 2), round = softened(near, width, height, 2);
  let sum = 0, n = 0;
  for (let i = 0; i < solid.length; i++) {
    mask[i * 4] = Math.round(clamp(soft[i]) * 255);
    mask[i * 4 + 1] = Math.round(clamp(round[i]) * 255);
    mask[i * 4 + 2] = solid[i] * 255;
    if (solid[i]) { sum += round[i]; n++; }
  }
  return { ...body, near: n ? sum / n : 0.5 };
}

const rowAt = (rows: ReadonlyArray<Row>, share: number) => Math.round(clamp(share) * (rows.length - 1));
/** The middle line and half the width between two heights; null where too little is painted. */
function trunkOf(rows: ReadonlyArray<Row>, from: number, to: number): { axis: number; half: number } | null {
  const band = rows.slice(rowAt(rows, from), rowAt(rows, to) + 1).filter((r) => r.right > r.left);
  return band.length < 4 ? null : { axis: middle(band.map((r) => (r.left + r.right) / 2)), half: middle(band.map((r) => (r.right - r.left) / 2)) };
}

export type Ribs = { axis: number; reach: number; peak: number };
/** Where the chest widens with a breath: its middle, how far that reaches, and the height at which it is most. */
export function chestOf(rows: ReadonlyArray<Row>, from: number, to: number): Ribs | null {
  const trunk = trunkOf(rows, from, to);
  // Nothing there, or a picture with a background.
  if (!trunk || trunk.half <= 0.01 || trunk.half >= 0.48) return null;
  // Half of it, so that the arms are not pushed outwards.
  return { axis: trunk.axis, reach: Math.max(0.02, trunk.half * 0.5), peak: from + (to - from) * 0.45 };
}
/** How far a place moves to the side with a breath, as a share of the width. The shader does the same. */
export function swellShift(x: number, y: number, ribs: Ribs, [from, to]: readonly [number, number], swell: number): number {
  const rise = (a: number, b: number) => { const t = clamp((y - a) / (b - a)); return t * t * (3 - 2 * t); }, t = (x - ribs.axis) / ribs.reach;
  return swell * rise(from, ribs.peak) * (1 - rise(ribs.peak, to)) * t * Math.exp(-t * t);
}

/** Where chest and hips are, unless the author has placed them. */
export function partsOf(rows: ReadonlyArray<Row>, from: number, to: number): { chest: Part; hip: Part } {
  const { axis, half } = trunkOf(rows, from, to) ?? { axis: 0.5, half: 0.16 }, span = to - from;
  return {
    chest: { x: axis, y: from + span * 0.4, rx: clamp(half * 0.75, 0.05, 0.36), ry: Math.max(0.02, span * 0.26) },
    hip: { x: axis, y: Math.min(0.92, to + span * 0.35), rx: clamp(half * 0.8, 0.05, 0.36), ry: Math.max(0.02, span * 0.3) },
  };
}

/** One chest as two, each nearer to its side and narrower. */
export function halves(chest: Part): { left: Part; right: Part } {
  const shift = chest.rx * 0.45, rx = chest.rx * 0.58;
  return { left: { ...chest, x: chest.x - shift, rx }, right: { ...chest, x: chest.x + shift, rx } };
}
/** And the other way round. */
export function joined(left: Part, right: Part): Part {
  return { x: (left.x + right.x) / 2, y: (left.y + right.y) / 2, rx: (Math.abs(right.x - left.x) / 2 + (left.rx + right.rx) / 2) / 1.03, ry: (left.ry + right.ry) / 2 };
}

/**
 * Where the eyes are, from how much the picture with them shut differs from the one with them open (`diff`, 0 to 255): what is
 * seen of an eye differs most. Shares of what is given; `L` is on the left as one looks at it. With one of them behind the hair
 * there is no `R`. Null when none can be told: then they had better not stir.
 */
export function eyesOf(diff: ArrayLike<number>, w: number, h: number): { L: Part; R: Part | null } | null {
  type Spot = { n: number; x: number; y: number; x0: number; x1: number; y0: number; y1: number };
  let one: Spot | null = null;
  const part = (s: Spot): Part => ({ x: (s.x / s.n + 0.5) / w, y: (s.y / s.n + 0.5) / h, rx: ((s.x1 - s.x0) / 2 + 1) / w, ry: ((s.y1 - s.y0) / 2 + 1) / h });
  for (const least of [60, 45, 80, 100]) {
    const seen = new Uint8Array(w * h), found: Spot[] = [];
    for (let i = 0; i < seen.length; i++) {
      if (seen[i] || !(diff[i] > least)) continue;
      const all = [i], s: Spot = { n: 0, x: 0, y: 0, x0: w, x1: 0, y0: h, y1: 0 };
      seen[i] = 1;
      for (let k = 0; k < all.length; k++) {
        const x = all[k] % w, y = (all[k] - x) / w;
        s.n++; s.x += x; s.y += y; s.x0 = Math.min(s.x0, x); s.x1 = Math.max(s.x1, x); s.y0 = Math.min(s.y0, y); s.y1 = Math.max(s.y1, y);
        for (let v = Math.max(0, y - 1); v <= Math.min(h - 1, y + 1); v++) for (let u = Math.max(0, x - 1); u <= Math.min(w - 1, x + 1); u++) { const j = v * w + u; if (!seen[j] && diff[j] > least) { seen[j] = 1; all.push(j); } }
      }
      if (s.n >= 20) found.push(s);
    }
    // A lock of hair may cut one eye in two: what lies side by side at the same height, all but touching, is one. A brow is above it.
    for (let i = 0; i < found.length; i++) for (let j = i + 1; j < found.length; j++) {
      const p = found[i], q = found[j], near = 0.15 * Math.max(p.x1 - p.x0, q.x1 - q.x0);
      if (Math.max(p.x0, q.x0) - Math.min(p.x1, q.x1) > near || Math.max(p.y0, q.y0) > Math.min(p.y1, q.y1)) continue;
      found[i] = { n: p.n + q.n, x: p.x + q.x, y: p.y + q.y, x0: Math.min(p.x0, q.x0), x1: Math.max(p.x1, q.x1), y0: Math.min(p.y0, q.y0), y1: Math.max(p.y1, q.y1) };
      found.splice(j, 1); i = -1; break;
    }
    const [first, ...rest] = found.sort((p, q) => q.n - p.n);
    if (!first) continue;
    one ??= first;
    // The other one is beside it, not above it, and not a mere speck.
    const other = rest.find((s) => s.n > first.n * 0.15 && Math.max(s.x0, first.x0) > Math.min(s.x1, first.x1) && Math.abs(s.y / s.n - first.y / first.n) < Math.abs(s.x / s.n - first.x / first.n) * 0.7);
    if (!other) continue;
    const [L, R] = first.x / first.n < other.x / other.n ? [first, other] : [other, first];
    return { L: part(L), R: part(R) };
  }
  return one && { L: part(one), R: null };
}

/** Where the head is: around the eyes if there are pictures of them, or else above the shoulders. */
export function headOf(body: Pick<Body, 'top' | 'rows'>, shoulder: number, eyes?: readonly [number, number, number, number]): Head {
  const above = Math.max(0.02, shoulder - body.top);
  if (eyes) { const y = (eyes[1] + eyes[3]) / 2; return { x: (eyes[0] + eyes[2]) / 2, y, r: clamp((shoulder - y) * 0.85, 0.05, 0.15) }; }
  const trunk = trunkOf(body.rows, body.top + above * 0.35, body.top + above * 0.8);
  return { x: trunk?.axis ?? 0.5, y: body.top + above * 0.58, r: clamp(above * 0.42, 0.04, 0.15) };
}
