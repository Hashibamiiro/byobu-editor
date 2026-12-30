/**
 * Ink cover animation for the Byobu shelf.
 *
 * Ported from the standalone ink-cover prototype into a self-contained engine
 * that follows the real shelf theme (`--fuf-bg` luminance) instead of a
 * prototype mode attribute. The engine owns only the cover canvas and
 * its listeners; React mounting/unmounting is handled by ByobuInk.tsx.
 */

export type InkMode = 'dark' | 'light';
export type Rgb = [number, number, number];

interface InkPaletteEntry {
  readonly hex: string;
  readonly weight: number;
}

interface InkPalette {
  readonly blend: GlobalCompositeOperation;
  readonly list: readonly InkPaletteEntry[];
}

export const INK_PALETTES: Readonly<Record<InkMode, InkPalette>> = {
  dark: {
    blend: 'screen',
    // 添付7景（星の夜／雪の庭／白樺の秋／棚田／ポピー／ラベンダー／海）から採った明部
    list: [
      { hex: '#3a444f', weight: 20 }, // 雪の白 → 黒に沈むまで深く（s2）
      { hex: '#1b3a54', weight: 12 }, // 海の浅い青 → 深く（s7）
      { hex: '#4a3614', weight: 13 }, // 秋の麦金 → 深く（s3）
      { hex: '#5c3216', weight: 15 }, // 夕陽の桃 → 深く（s5）
      { hex: '#3b2c4a', weight: 10 }, // ラベンダーの淡紫 → 深く（s6）
      { hex: '#383e44', weight: 9 }, // 棚田の霧 → 深く（s4）
      { hex: '#2c3c18', weight: 11 }, // 棚田の若緑 → 深く（s4）
      { hex: '#661d13', weight: 10 }, // ポピーの朱 → 深く（s5）
    ],
  },
  light: {
    blend: 'multiply',
    // 同じ7景の暗部・中明度
    list: [
      { hex: '#1f3550', weight: 22 }, // 星の夜の藍（s1）
      { hex: '#266e92', weight: 11 }, // 海の深い青（s7）
      { hex: '#33471c', weight: 14 }, // 棚田の松葉を深く（s4）
      { hex: '#3e5420', weight: 10 }, // 棚田の若緑を深く（s4）
      { hex: '#8f1a10', weight: 16 }, // ポピーの朱を深く（s5）
      { hex: '#5c100e', weight: 8 }, // 深紅（s5 の赤を影へ）
      { hex: '#9a6a24', weight: 9 }, // 白樺の秋金（s3）
      { hex: '#6c5077', weight: 10 }, // ラベンダーの深紫（s6）
    ],
  },
};

export const INK_STORAGE_KEY = 'byobu.inkCover';

export function hexToRgb(hex: string): Rgb {
  const value = hex.trim();
  const full = value.length === 4
    ? `#${value[1]}${value[1]}${value[2]}${value[2]}${value[3]}${value[3]}`
    : value;
  return [
    parseInt(full.slice(1, 3), 16),
    parseInt(full.slice(3, 5), 16),
    parseInt(full.slice(5, 7), 16),
  ];
}

/** Parses the colour formats used by CSS custom properties (hex/rgb/rgba). */
export function parseCssColor(input: string | null | undefined): Rgb | null {
  if (!input) return null;
  const value = input.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(value);
  if (hex) return hexToRgb(value);
  const rgb = /^rgba?\(\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)(?:\s*[,/]\s*[0-9.%]+)?\s*\)$/.exec(value);
  if (rgb) {
    const clampByte = (n: string) => Math.max(0, Math.min(255, Math.round(Number(n))));
    return [clampByte(rgb[1]), clampByte(rgb[2]), clampByte(rgb[3])];
  }
  return null;
}

/** Relative luminance (WCAG) used to choose the ink palette from --fuf-bg. */
export function relativeLuminance(rgb: Rgb): number {
  const channel = (value: number) => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
}

/** Light paper (luminance >= 0.5) uses the multiply palette, dark uses screen. */
export function inkModeForColor(color: string | null | undefined): InkMode {
  const rgb = parseCssColor(color);
  if (!rgb) return 'dark';
  return relativeLuminance(rgb) >= 0.5 ? 'light' : 'dark';
}

/** Reads the real shelf/theme background, resolving CSS variables. */
export function readInkMode(probe?: Element | null): InkMode {
  if (typeof window === 'undefined' || typeof document === 'undefined') return 'dark';
  const root = document.documentElement;
  const candidates = [
    probe ?? null,
    document.getElementById('root'),
    document.body,
  ].filter((el): el is HTMLElement => !!el);
  for (const el of candidates) {
    const computedBg = window.getComputedStyle(el).backgroundColor;
    if (!computedBg || computedBg === 'transparent' || /,\s*0(?:\.0+)?\s*\)$/.test(computedBg)) continue;
    if (parseCssColor(computedBg)) return inkModeForColor(computedBg);
  }
  const token = window.getComputedStyle(root).getPropertyValue('--fuf-bg');
  return inkModeForColor(token);
}

export function readStoredInkEnabled(storage?: Pick<Storage, 'getItem'> | null): boolean {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
    if (!store) return true;
    const value = store.getItem(INK_STORAGE_KEY);
    return value !== '0' && value !== 'false' && value !== 'off';
  } catch {
    return true;
  }
}

export function writeStoredInkEnabled(enabled: boolean, storage?: Pick<Storage, 'setItem'> | null): void {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
    store?.setItem(INK_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    /* private mode / quota: the in-memory toggle still works */
  }
}

export interface InkEngine {
  destroy(): void;
  getMode(): InkMode;
  isRunning(): boolean;
}

interface Drop {
  burst?: boolean;
  speck?: boolean;
  long?: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  landY: number;
  col: Rgb;
}

interface Star {
  x: number;
  y: number;
  q: number;
  r: number;
  big: boolean;
  ph: number;
  hz: number;
  col: string;
}

interface Stain {
  wet: HTMLCanvasElement;
  dry: HTMLCanvasElement;
  S: number;
  paint(front: number): void;
  full: boolean;
  stars: Star[];
  x: number;
  y: number;
  R: number;
  t0: number;
  bloom: number;
  dryStart: number;
  dryMs: number;
  fadeMs: number;
}

const TAU = Math.PI * 2;
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
const smooth = (t: number) => {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};
const rgba = (c: Rgb, a: number) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
const jitter = (c: Rgb): Rgb => {
  const d = rand(-6, 6);
  const w = rand(-3, 3);
  return [clamp(c[0] + d + w, 0, 255), clamp(c[1] + d, 0, 255), clamp(c[2] + d - w, 0, 255)];
};

const hash = (x: number, y: number) => {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

function noise(x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const u = smooth(x - xi);
  const v = smooth(y - yi);
  return lerp(
    lerp(hash(xi, yi), hash(xi + 1, yi), u),
    lerp(hash(xi, yi + 1), hash(xi + 1, yi + 1), u),
    v,
  );
}

/** How far the outline of a stain reaches at each angle, once around. Per pixel, the spikes alone took most of the time a drop needs to land. */
const ANGLES = 4096;
export function stainEdge(seed: number, spikes: readonly (readonly [number, number, number])[]): Float32Array {
  const edge = new Float32Array(ANGLES + 1);
  for (let n = 0; n <= ANGLES; n++) {
    const a = (n / ANGLES) * TAU - Math.PI;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    let e = 1
      + (noise(ca * 1.7 + seed, sa * 1.7) - 0.5) * 0.42
      + (noise(ca * 7 + seed, sa * 7) - 0.5) * 0.16;
    for (const [sA, len, wid] of spikes) { // 着地の衝撃で飛び出すトゲ
      const da = Math.atan2(Math.sin(a - sA), Math.cos(a - sA));
      e += len * Math.exp(-(da * da) / (wid * wid));
    }
    edge[n] = e;
  }
  return edge;
}

type CanvasPair = {
  cv: HTMLCanvasElement;
  g: CanvasRenderingContext2D;
  img: ImageData;
};

function makeStain(
  R: number,
  rgb: Rgb,
  x: number,
  y: number,
  dir: number,
  stretch: number,
  spikes: number,
  dpr: number,
): Omit<Stain, 'x' | 'y' | 'R' | 't0' | 'bloom' | 'dryStart' | 'dryMs' | 'fadeMs'> {
  const res = Math.min(1.5, dpr);
  const S = Math.ceil(R * 3.6);
  const P = Math.ceil(S * res);
  const mk = (): CanvasPair => {
    const cv = document.createElement('canvas');
    cv.width = cv.height = P;
    const g = cv.getContext('2d');
    if (!g) throw new Error('2D canvas is unavailable');
    return { cv, g, img: g.createImageData(P, P) };
  };
  const wet = mk();
  const dry = mk();
  const Q = new Float32Array(P * P); // 中心0 → 縁1（インクが届く順番）
  const D = new Float32Array(P * P); // 濡れているときの濃さ
  const E = new Float32Array(P * P); // 乾いたあとの濃さ
  const seed = rand(0, 100);
  const cos = Math.cos(dir);
  const sin = Math.sin(dir);
  const sp = Array.from({ length: spikes }, () => [rand(-Math.PI, Math.PI), rand(0.2, 0.65), rand(0.035, 0.09)] as const);
  const edges = stainEdge(seed, sp);
  const reach = R * edges.reduce((m, e) => Math.max(m, e), 0) * 1.47; // beyond it q is over 1.22: neither wet nor dry
  const inked: number[] = []; // the pixels the ink ever gets to

  for (let j = 0, i = 0; j < P; j++) {
    for (let k = 0; k < P; k++, i++) {
      const lx = k / res - S / 2;
      const ly = j / res - S / 2;
      const u = (lx * cos + ly * sin) / stretch;
      const v = -lx * sin + ly * cos;
      const d = Math.hypot(u, v);
      if (d > reach) {
        Q[i] = 9;
        continue;
      }
      const at = ((Math.atan2(v, u) + Math.PI) / TAU) * ANGLES;
      const n = Math.min(ANGLES - 1, Math.floor(at));
      const edge = lerp(edges[n], edges[n + 1], at - n);
      const wx = x + lx;
      const wy = y + ly;
      const fiber = noise(wx * 0.09, wy * 0.6); // 横に流れる繊維
      const grain = noise(wx * 0.7, wy * 0.7); // 紙の粒
      const blot = noise(wx * 0.09 + seed, wy * 0.09);
      const q = d / (R * edge) - (fiber - 0.5) * 0.34 - (grain - 0.5) * 0.14;
      Q[i] = q;
      if (q >= 1.22) continue;
      if (q < 1.15) inked.push(i);
      D[i] = clamp(0.74 + blot * 0.24 + (grain - 0.5) * 0.16, 0, 1);

      const inside = 1 - smooth((q - 0.96) / 0.08);
      const ring = Math.exp(-Math.pow((q - 0.92) / 0.065, 2)) * (0.3 + 0.5 * blot);
      const body = (0.14 + 0.34 * blot) * (0.45 + 1.1 * grain); // 顔料の粒状ムラ
      let e = inside * (body + ring);
      if (q > 0.98 && q < 1.22) e = Math.max(e, 0.12 * (1.22 - q) / 0.24 * fiber * 1.6); // 水だけが先に進んだ跡
      E[i] = clamp(e, 0, 1);

      const gloss = Math.max(0, 1 - Math.hypot(lx + R * 0.28, ly + R * 0.32) / (R * 0.55)) * 46;
      const p = i * 4;
      for (let c = 0; c < 3; c++) {
        wet.img.data[p + c] = rgb[c] + gloss * gloss / 46;
        dry.img.data[p + c] = rgb[c];
      }
      dry.img.data[p + 3] = E[i] * 255;
    }
  }
  dry.g.putImageData(dry.img, 0, 0);

  // front まで染み出した状態を描く
  const paint = (front: number) => {
    const data = wet.img.data;
    for (const i of inked) {
      const t = (front - Q[i]) / 0.09;
      data[i * 4 + 3] = t <= 0 ? 0 : D[i] * (t >= 1 ? 1 : t) * 235;
    }
    wet.g.putImageData(wet.img, 0, 0);
  };
  paint(0.4);

  // ラメ：染みの内側に散らす。大半は微かな粒、ごく一部が十字に光る星
  const stars: Star[] = [];
  const want = Math.round(R * 0.55);
  for (let n = 0; n < want * 4 && stars.length < want; n++) {
    const i = Math.floor(Math.random() * Q.length);
    if (Q[i] > 0.95) continue;
    const big = Math.random() < 0.07;
    stars.push({
      x: (i % P) / res - S / 2,
      y: Math.floor(i / P) / res - S / 2,
      q: Q[i],
      r: big ? rand(0.9, 1.4) : rand(0.35, 0.8),
      big,
      ph: rand(0, TAU),
      hz: rand(0.0012, 0.0035),
      col: ['#fff6dc', '#cfe2ff', '#e8d4ff', '#ffe2a8'][Math.floor(Math.random() * 4)],
    });
  }
  return { wet: wet.cv, dry: dry.cv, S, paint, full: false, stars };
}

/**
 * Creates the ink canvas animation bound to a mounted <canvas>.
 * The caller must call destroy() on unmount to cancel the frame loop and
 * remove every window/document/media-query listener.
 */
export function createByobuInkEngine(canvas: HTMLCanvasElement): InkEngine {
  const ctx = canvas.getContext('2d', { alpha: true });
  if (!ctx) {
    return { destroy() {}, getMode: () => 'dark', isRunning: () => false };
  }
  const win = window;
  const doc = document;
  const media = typeof win.matchMedia === 'function'
    ? win.matchMedia('(prefers-reduced-motion: reduce)')
    : null;
  let reduceMotion = !!media?.matches;
  let mode: InkMode = readInkMode(canvas.parentElement);
  let pal: InkPalette = INK_PALETTES[mode];
  canvas.dataset.inkMode = mode;
  let destroyed = false;
  let running = false;
  let raf = 0;
  let nextDrop = 0;
  let last = performance.now();
  let W = 0;
  let H = 0;
  let DPR = 1;
  const MAX_OBJECTS = 150;
  const air: Drop[] = [];
  const stains: Stain[] = [];

  function resize() {
    DPR = Math.min(2, win.devicePixelRatio || 1);
    W = win.innerWidth;
    H = win.innerHeight;
    canvas.width = Math.round(W * DPR);
    canvas.height = Math.round(H * DPR);
    ctx!.setTransform(DPR, 0, 0, DPR, 0, 0);
  }
  resize();

  // ── ポインタ ─────────────────────────────────────────────────
  let px = win.innerWidth / 2;
  let py = win.innerHeight / 2;
  let pvx = 0;
  let pvy = 0;
  let lastMoveT = -1e9;
  let inside = true;
  let spawnAcc = 0;
  let idleAcc = 0;

  function onPointerMove(e: PointerEvent) {
    if (destroyed) return;
    const now = performance.now();
    const dt = Math.max(0.004, (now - (lastMoveT > 0 ? lastMoveT : now - 16)) / 1000);
    const dx = e.clientX - px;
    const dy = e.clientY - py;
    pvx += (dx / dt - pvx) * 0.4;
    pvy += (dy / dt - pvy) * 0.4;
    px = e.clientX;
    py = e.clientY;
    lastMoveT = now;
    inside = true;
    wake();
  }

  function pickColor(): Rgb {
    const list = pal.list;
    let total = 0;
    for (const item of list) total += item.weight;
    let r = Math.random() * total;
    for (const item of list) {
      r -= item.weight;
      if (r <= 0) return jitter(hexToRgb(item.hex));
    }
    return jitter(hexToRgb(list[0].hex));
  }

  function spawnAir(drop: Drop) {
    if (air.length + stains.length >= MAX_OBJECTS) return;
    air.push(drop);
  }

  function spawnMain(x: number, y: number, speed: number) {
    const size = lerp(15, 6, clamp(speed / 1300, 0, 1)) * rand(0.7, 1.1);
    spawnAir({
      x: x + rand(-4, 4),
      y: y + rand(-3, 3),
      vx: pvx * 0.07 + rand(-20, 20),
      vy: rand(45, 115),
      r: size,
      landY: y + rand(8, 22) + Math.min(34, speed * 0.016),
      col: pickColor(),
    });
  }

  function spawnSplash(d: Drop) {
    if (d.speck || (!d.burst && (d.r < 9 || Math.random() > 0.3))) return;
    const n = d.burst ? 6 + Math.floor(rand(0, 6)) : 1 + Math.floor(rand(0, 3));
    for (let i = 0; i < n; i++) {
      const dir = Math.random() < 0.5 ? -1 : 1;
      spawnAir({
        x: d.x,
        y: d.landY - 1,
        vx: dir * rand(45, 190),
        vy: -rand(55, 155),
        r: Math.max(1.4, d.r * rand(0.12, 0.22)),
        landY: d.landY + rand(4, 24),
        col: d.col,
        speck: true,
        long: d.burst, // クリックの飛沫は本体と同じ速さでにじみ、同じだけ残る
      });
    }
  }

  function land(d: Drop, now: number) {
    const R = Math.max(2.4, d.speck ? d.r * rand(1.8, 2.8) : d.r * rand(2.7, 3.9));
    // 勢いのある滴ほど進行方向に伸び、トゲが増える
    const hit = Math.hypot(d.vx, d.vy);
    const spr = makeStain(
      R,
      d.col,
      d.x,
      d.landY,
      Math.atan2(d.vy * 0.3, d.vx),
      1 + clamp(Math.abs(d.vx) / 600, 0, 0.5),
      d.speck ? 0 : d.burst ? 9 + Math.floor(rand(0, 6)) : Math.floor(rand(1, 3 + hit / 90)),
      DPR,
    );
    const quick = d.speck && !d.long;
    const bloom = quick ? rand(300, 550) : 650 + R * 14 + rand(0, 450);
    stains.push({
      ...spr,
      x: d.x,
      y: d.landY,
      R,
      t0: now,
      bloom,
      dryStart: bloom + (quick ? rand(400, 800) : rand(1000, 2400)),
      dryMs: quick ? rand(1200, 2200) : rand(3200, 5200),
      fadeMs: quick ? rand(1000, 1800) : rand(2400, 4200),
    });
    spawnSplash(d);
  }

  function onPointerDown(e: PointerEvent) {
    if (destroyed || reduceMotion) return;
    px = e.clientX;
    py = e.clientY;
    lastMoveT = performance.now();
    spawnAir({
      burst: true,
      x: px + rand(-5, 5),
      y: py + rand(-4, 4),
      vx: rand(-25, 25),
      vy: rand(35, 80),
      r: rand(8, 13),
      landY: py + rand(10, 26),
      col: pickColor(),
    });
    wake();
  }

  function onPointerLeave() { inside = false; win.clearTimeout(nextDrop); }
  function onPointerEnter() { inside = true; wake(); }
  function onBlur() { inside = false; win.clearTimeout(nextDrop); }

  // ── ラメ（夜の紙だけ） ────────────────────────────────────────
  function drawStars(s: Stain, now: number, t: number, alpha: number) {
    const front = t < s.bloom ? 0.4 + 0.75 * (1 - Math.pow(1 - t / s.bloom, 2.6)) : 1.15;
    ctx!.globalCompositeOperation = 'lighter';
    for (const st of s.stars) {
      if (st.q > front) continue; // インクが届いた所から灯る
      const tw = Math.pow(0.5 + 0.5 * Math.sin(now * st.hz + st.ph), 4);
      const x = s.x + st.x;
      const y = s.y + st.y;
      ctx!.globalAlpha = alpha * (0.12 + 0.68 * tw);
      ctx!.fillStyle = st.col;
      ctx!.beginPath();
      ctx!.arc(x, y, st.r, 0, TAU);
      ctx!.fill();
      if (st.big) {
        const len = st.r * (2 + 3 * tw);
        ctx!.globalAlpha = alpha * tw * 0.55;
        ctx!.fillRect(x - len, y - 0.35, len * 2, 0.7);
        ctx!.fillRect(x - 0.35, y - len, 0.7, len * 2);
      }
    }
    ctx!.globalCompositeOperation = pal.blend;
  }

  // ── 描画ループ ────────────────────────────────────────────────
  function frame(now: number) {
    if (destroyed || !running) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;

    // 速度の減衰（止まったら急に落ちる）
    const idle = now - lastMoveT;
    let speed = Math.hypot(pvx, pvy);
    if (idle > 120) speed *= Math.max(0, 1 - (idle - 120) / 520);
    if (idle > 420) {
      pvx *= 0.86;
      pvy *= 0.86;
    }
    speed = Math.min(speed, 2800);

    if (!reduceMotion && inside) {
      // 動きに比例して滴らせる
      spawnAcc += dt * (speed / 1000) * 0.6;
      if (spawnAcc > 1) spawnAcc = 1;
      while (spawnAcc >= 1) {
        spawnAcc -= 1;
        spawnMain(px, py, speed);
      }
      // 止まっていても、ときどき一滴
      if (idle > 1700) {
        idleAcc += dt;
        if (idleAcc > 24.0) {
          idleAcc = 0;
          spawnAir({
            x: px + rand(-3, 3),
            y: py + rand(-2, 2),
            vx: rand(-8, 8),
            vy: rand(30, 55),
            r: rand(6, 9.5),
            landY: py + rand(10, 20),
            col: pickColor(),
          });
        }
      } else idleAcc = 0;
    }

    // 空中の滴
    for (let i = air.length - 1; i >= 0; i--) {
      const d = air[i];
      d.vy += 1500 * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      if (d.vy > 0 && d.y >= d.landY) {
        land(d, now);
        air.splice(i, 1);
      } else if (d.x < -80 || d.x > W + 80 || d.y > H + 80) {
        air.splice(i, 1);
      }
    }

    ctx!.clearRect(0, 0, W, H);
    ctx!.globalCompositeOperation = pal.blend;

    // 染み：にじみ → 乾燥 → 消失
    for (let i = stains.length - 1; i >= 0; i--) {
      const s = stains[i];
      const t = now - s.t0;
      const total = s.dryStart + s.dryMs + s.fadeMs;
      if (t >= total) {
        stains.splice(i, 1);
        continue;
      }

      let wetA = 0;
      let dryA = 0;
      if (t < s.bloom) {
        const p = t / s.bloom;
        // 最初にすっと入って、そのあとゆっくり毛細で這っていく
        s.paint(0.4 + 0.75 * (1 - Math.pow(1 - p, 2.6)));
        wetA = 0.5 + 0.5 * easeOutCubic(Math.min(1, p * 3));
      } else if (t < s.dryStart) {
        if (!s.full) {
          s.paint(1.15);
          s.full = true;
        }
        wetA = 1;
      } else if (t < s.dryStart + s.dryMs) {
        const e = smooth((t - s.dryStart) / s.dryMs);
        wetA = 1 - e;
        dryA = e * 0.95;
      } else {
        const q = (t - s.dryStart - s.dryMs) / s.fadeMs;
        dryA = 0.95 * (1 - Math.pow(q, 1.6));
      }

      const w = s.S;
      const dx = s.x - w / 2;
      const dy = s.y - w / 2;
      if (wetA > 0.003) {
        ctx!.globalAlpha = wetA;
        ctx!.drawImage(s.wet, dx, dy, w, w);
      }
      if (dryA > 0.003) {
        ctx!.globalAlpha = dryA;
        ctx!.drawImage(s.dry, dx, dy, w, w);
      }
      if (mode === 'dark') drawStars(s, now, t, Math.min(1, wetA + dryA));
    }

    // 空中の滴（ブレンドは通常合成に戻す）
    ctx!.globalCompositeOperation = 'source-over';
    for (const d of air) {
      const ang = Math.atan2(d.vy, d.vx) - Math.PI / 2;
      const rr = Math.max(1.1, d.r * 0.5);
      const tail = rr * (1.6 + clamp(Math.abs(d.vy) / 420, 0, 1.4));
      ctx!.save();
      ctx!.translate(d.x, d.y);
      ctx!.rotate(ang);
      const g = ctx!.createLinearGradient(0, -tail, 0, rr);
      g.addColorStop(0, rgba(d.col, 0.0));
      g.addColorStop(0.35, rgba(d.col, 0.72));
      g.addColorStop(0.8, rgba(d.col, 0.95));
      g.addColorStop(1, rgba(d.col, 0.9));
      ctx!.globalAlpha = 0.92;
      ctx!.fillStyle = g;
      ctx!.beginPath();
      ctx!.moveTo(0, -tail);
      ctx!.bezierCurveTo(rr * 0.5, -tail * 0.35, rr, -rr * 0.2, rr, rr * 0.35);
      ctx!.arc(0, rr * 0.35, rr, 0, Math.PI);
      ctx!.bezierCurveTo(-rr, -rr * 0.2, -rr * 0.5, -tail * 0.35, 0, -tail);
      ctx!.closePath();
      ctx!.fill();
      ctx!.restore();
    }
    ctx!.globalAlpha = 1;

    // Nothing is left to draw: rest until the pointer moves, or until the drop that falls now and then.
    if (!air.length && !stains.length && (!inside || idle > 1700)) {
      raf = 0;
      pvx = pvy = 0;
      if (inside) nextDrop = win.setTimeout(() => { idleAcc = 24.1; wake(); }, Math.max(0, 24 - idleAcc) * 1000);
      return;
    }
    raf = win.requestAnimationFrame(frame);
  }

  function wake() {
    if (destroyed || !running || raf) return;
    win.clearTimeout(nextDrop);
    last = performance.now();
    raf = win.requestAnimationFrame(frame);
  }

  function clearInk() {
    air.length = 0;
    stains.length = 0;
    ctx!.clearRect(0, 0, W, H);
    ctx!.globalAlpha = 1;
    spawnAcc = 0;
    idleAcc = 0;
  }

  function start() {
    if (destroyed || running || reduceMotion) return;
    running = true;
    last = performance.now();
    raf = win.requestAnimationFrame(frame);
  }

  function stop() {
    running = false;
    if (raf) win.cancelAnimationFrame(raf);
    win.clearTimeout(nextDrop);
    raf = 0;
  }

  function refreshTheme() {
    if (destroyed) return;
    const next = readInkMode(canvas.parentElement);
    if (next === mode) return;
    mode = next;
    pal = INK_PALETTES[mode];
    canvas.dataset.inkMode = mode;
    clearInk();
  }

  function onReducedMotionChange(event?: MediaQueryListEvent) {
    reduceMotion = event ? event.matches : !!media?.matches;
    if (reduceMotion) {
      stop();
      clearInk();
    } else {
      start();
    }
  }

  function onResize() {
    resize();
    clearInk();
  }

  function onVisibility() {
    if (doc.hidden) {
      stop();
    } else {
      start();
    }
  }

  win.addEventListener('pointermove', onPointerMove, { passive: true });
  win.addEventListener('pointerdown', onPointerDown, { passive: true });
  doc.addEventListener('pointerenter', onPointerEnter);
  win.addEventListener('blur', onBlur);
  win.addEventListener('resize', onResize);
  doc.addEventListener('pointerleave', onPointerLeave);
  doc.addEventListener('visibilitychange', onVisibility);
  if (media) {
    if (typeof media.addEventListener === 'function') media.addEventListener('change', onReducedMotionChange);
    else if (typeof media.addListener === 'function') media.addListener(onReducedMotionChange);
  }

  // Theme switches mutate CSS custom properties / classes on html/body/root.
  let themeObserver: MutationObserver | null = null;
  if (typeof MutationObserver === 'function') {
    themeObserver = new MutationObserver(refreshTheme);
    themeObserver.observe(doc.documentElement, { attributes: true });
    if (doc.body) themeObserver.observe(doc.body, { attributes: true });
    const root = doc.getElementById('root');
    if (root) themeObserver.observe(root, { attributes: true });
    if (canvas.parentElement) themeObserver.observe(canvas.parentElement, { attributes: true });
  }

  if (!reduceMotion && !doc.hidden) start();

  return {
    destroy() {
      if (destroyed) return;
      destroyed = true;
      stop();
      themeObserver?.disconnect();
      themeObserver = null;
      win.removeEventListener('pointermove', onPointerMove);
      win.removeEventListener('pointerdown', onPointerDown);
      doc.removeEventListener('pointerenter', onPointerEnter);
      win.removeEventListener('blur', onBlur);
      win.removeEventListener('resize', onResize);
      doc.removeEventListener('pointerleave', onPointerLeave);
      doc.removeEventListener('visibilitychange', onVisibility);
      if (media) {
        if (typeof media.removeEventListener === 'function') media.removeEventListener('change', onReducedMotionChange);
        else if (typeof media.removeListener === 'function') media.removeListener(onReducedMotionChange);
      }
      try {
        ctx!.clearRect(0, 0, W, H);
      } catch {
        /* canvas may already be detached */
      }
      air.length = 0;
      stains.length = 0;
    },
    getMode: () => mode,
    isRunning: () => running,
  };
}
