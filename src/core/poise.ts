import type { Part } from './figure.ts';

/**
 * How a character holds itself while it stands there: it looks about, or at the pointer; its weight
 * shifts; hair, chest and hips come after. One per character, whatever picture of it is shown.
 */
export type Motion = {
  /** How deep a breath goes, as the strengths below; none is written down as `false`, which older versions know. */
  breath?: false | number;
  /** Only `false` is written down: these are there unless turned off. */
  blink?: boolean;
  /** Looks about by itself. */
  glance?: boolean;
  /** Where the lifting of a breath begins to fade and where it ends, as shares of the height of the picture. */
  shoulder?: number;
  waist?: number;
  /** How much of each; see USUAL. 0 is none. */
  head?: number;
  sway?: number;
  lean?: number;
  chest?: number;
  hip?: number;
  /** How far the mouth opens while it speaks. */
  mouth?: number;
  /** How much the eyes stir, where there is a picture of them shut to tell where they are. */
  eye?: number;
  /** Turns to the pointer: when it is on this character (as when nothing is written down), wherever it is, or never. */
  look?: 'hover' | 'all' | 'off';
  /** Placed by the author instead of told from the outline. */
  chestPart?: Part;
  /** Written down, the chest is two halves that move each in its own time; `chestPart` is then the left one. */
  chestPart2?: Part;
  hipPart?: Part;
};
export const PART_NAMES = ['chestPart', 'chestPart2', 'hipPart'] as const;
export type PartName = (typeof PART_NAMES)[number];
export const STRENGTHS = ['breath', 'head', 'sway', 'lean', 'chest', 'hip', 'mouth', 'eye'] as const;
export type Strength = (typeof STRENGTHS)[number];
/** Little of what distorts a picture first: a turned head, and hair that stirs. */
export const USUAL: Record<Strength, number> = { breath: 1, head: 0.15, sway: 0.15, lean: 1, chest: 1, hip: 1, mouth: 1, eye: 1 };
export const UTMOST: Record<Strength, number> = { breath: 3, head: 2, sway: 2.5, lean: 2.5, chest: 2.5, hip: 2.5, mouth: 2, eye: 2.5 };

const clamp = (n: number, a = 0, b = 1) => Math.max(a, Math.min(b, n));
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const share = (v: unknown, most = 1): number | undefined => (isNumber(v) ? Math.round(clamp(v, 0, most) * 1000) / 1000 : undefined);
function cleanPart(raw: unknown): Part | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const p = raw as Record<string, unknown>, x = share(p.x), y = share(p.y), rx = share(p.rx), ry = share(p.ry);
  return x === undefined || y === undefined || rx === undefined || ry === undefined ? undefined : { x, y, rx: Math.max(0.02, rx), ry: Math.max(0.02, ry) };
}
/** What a character has written down about its movement; undefined when there is nothing. */
export function cleanMotion(raw: unknown): Motion | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const m = raw as Record<string, unknown>, out: Motion = {};
  for (const name of ['blink', 'glance'] as const) if (m[name] === false) out[name] = false;
  for (const name of ['shoulder', 'waist'] as const) { const v = share(m[name]); if (v !== undefined) out[name] = v; }
  for (const name of STRENGTHS) { const v = name === 'breath' && m.breath === false ? 0 : share(m[name], UTMOST[name]); if (v !== undefined) Object.assign(out, { [name]: name === 'breath' ? v || false : v }); }
  if (m.look === 'hover' || m.look === 'all' || m.look === 'off') out.look = m.look;
  for (const name of PART_NAMES) { const v = cleanPart(m[name]); if (v) out[name] = v; }
  return Object.keys(out).length ? out : undefined;
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/**
 * What a form has changed, laid into what is stored. All else stays as it is written there: a finer number,
 * or something only a later version knows. Undefined when nothing is left.
 */
export function editMotion(stored: unknown, wanted: Motion): Record<string, unknown> | undefined {
  const out: Record<string, any> = stored && typeof stored === 'object' && !Array.isArray(stored) ? { ...stored } : {}, was = cleanMotion(stored) ?? {}, now = cleanMotion(wanted) ?? {};
  for (const key of new Set([...Object.keys(was), ...Object.keys(now)] as (keyof Motion)[])) {
    const before = was[key], after = now[key];
    if (same(before, after)) continue;
    if (after === undefined) delete out[key];
    else if (typeof after === 'object' && typeof before === 'object') out[key] = { ...out[key], ...Object.fromEntries(Object.entries(after).filter(([k, v]) => v !== before[k as keyof Part])) };
    else out[key] = after;
  }
  return Object.keys(out).length ? out : undefined;
}
/** Everything was stopped before the eyes could stir: then they do not begin to, either. */
const stoppedBefore = (m: Motion): boolean => m.blink === false && m.look === 'off' && (['breath', 'head', 'sway', 'lean', 'chest', 'hip'] as const).every((s) => !m[s] && m[s] !== undefined);
export const strengthOf = (m: Motion, s: Strength): number => (m[s] === false ? 0 : (m[s] as number | undefined) ?? (s === 'eye' && stoppedBefore(m) ? 0 : USUAL[s]));
/** Nothing of it moves. */
export const STILL: Motion = { breath: false, blink: false, head: 0, sway: 0, lean: 0, chest: 0, hip: 0, mouth: 0, eye: 0, look: 'off' };
export const isStill = (m: Motion): boolean => m.blink === false && STRENGTHS.every((s) => strengthOf(m, s) === 0) && m.look === 'off';

/** A number around 0, mostly within 1 of it (Box and Muller). */
export const around = (rnd: () => number): number => Math.sqrt(-2 * Math.log(Math.max(1e-9, rnd()))) * Math.cos(2 * Math.PI * rnd());

/** Eyes are never quite still: now and then a tiny jump, and between them a drift. Both go together. `x` and `y` are about 1 at most. */
export type EyeMove = { x: number; y: number; tx: number; ty: number; next: number; p1: number; p2: number };
export const eyesAtRest = (t: number, rnd: () => number = Math.random): EyeMove => ({ x: 0, y: 0, tx: 0, ty: 0, next: t + 0.45 + rnd() * 0.9, p1: rnd() * 6.283, p2: rnd() * 6.283 });
/** From 0.45 to 2.4 s between the jumps, each done in less than a tenth of one. */
export function eyeStep(e: EyeMove, t: number, dt: number, rnd: () => number = Math.random): void {
  if (t >= e.next) {
    e.next = t + clamp(0.95 * Math.exp(0.45 * around(rnd)), 0.45, 2.4);
    const a = rnd() * Math.PI * 2, r = 0.35 + 0.65 * rnd();
    e.tx = Math.cos(a) * r; e.ty = Math.sin(a) * r * 0.7;
  }
  const dx = 0.2 * Math.sin(t * 0.83 + e.p1) + 0.12 * Math.sin(t * 1.61 + e.p2), dy = 0.14 * Math.sin(t * 0.67 + e.p2) + 0.08 * Math.sin(t * 1.37 + e.p1);
  const k = 1 - Math.exp(-dt / 0.028);
  e.x += (e.tx + dx - e.x) * k;
  e.y += (e.ty + dy - e.y) * k;
}

/** Where something is that is drawn to another place, and how fast it goes. */
export type Spring = { at: number; speed: number };
const spring = (): Spring => ({ at: 0, speed: 0 });
/** `rate`: how quickly. `damping`: from 1 on it does not go past the place. In small steps, whatever time has passed. */
export function drawn(s: Spring, to: number, seconds: number, rate: number, damping: number): void {
  const steps = Math.max(1, Math.ceil(seconds * 120)), h = seconds / steps;
  for (let i = 0; i < steps; i++) {
    s.speed += (rate * rate * (to - s.at) - 2 * damping * rate * s.speed) * h;
    s.at += s.speed * h;
  }
}
const nearer = (now: number, to: number, seconds: number, pace: number) => now + (to - now) * (1 - Math.exp(-seconds / pace));

/** Lengths are shares of the height of the picture, but for the sideways ones of the parts, which are of its width; `tilt` is an angle. */
export type Pose = {
  turnX: number; turnY: number; tilt: number;
  /** Hair at the shoulders, and at its ends. */
  hairNear: number; hairFar: number;
  lean: number; wind: number;
  /** The whole figure against the pointer; what is near goes further. */
  shiftX: number; shiftY: number;
  chestX: number; chestY: number; hipX: number; hipY: number;
  /** The right half, where there are two. */
  chest2X: number; chest2Y: number;
};
export const REST: Readonly<Pose> = { turnX: 0, turnY: 0, tilt: 0, hairNear: 0, hairFar: 0, lean: 0, wind: 0, shiftX: 0, shiftY: 0, chestX: 0, chestY: 0, hipX: 0, hipY: 0, chest2X: 0, chest2Y: 0 };

/** At full strength. */
const TURN = 0.014, NOD = 0.008, TILT = 0.045, HAIR = 0.009, LEAN = 0.003, WIND = 0.0042, SHIFT = 0.007;
/** The chest goes up with a breath, a little late. */
const CHEST_LIFT = 0.0038;
/** After so long without it, a character begins from rest. */
const AWAY = 1;

export type Surroundings = { motion: Motion; breath: number; /** Where the pointer is from the face, each -1 to 1; null when it is of no concern. */ seen: { x: number; y: number } | null; chestAt: number; hipAt: number; /** Of the right half, if the chest is two. */ chest2At?: number };

export class Poise {
  private last = -Infinity;
  private since = 0;
  private pose: Pose = { ...REST };
  private next = 0;
  private aim = { x: 0, y: 0, tilt: 0 };
  private point = { x: 0, y: 0 };
  private attention = 0;
  private turnX = spring(); private turnY = spring(); private tilt = spring();
  private hairNear = spring(); private hairFar = spring();
  private chestX = spring(); private chestY = spring(); private hipX = spring();
  private chest2X = spring(); private chest2Y = spring();
  private chestWas = 0;
  private chest2Was = 0;
  private hipWas = 0;
  private phase: [number, number, number];
  private rnd: () => number;
  constructor(rnd: () => number = Math.random) { this.rnd = rnd; this.phase = [rnd() * 6.28, rnd() * 6.28, rnd() * 6.28]; }

  /** Another place to look at, or straight ahead again, and for how long. */
  private lookAbout(t: number): void {
    const { rnd } = this, ahead = rnd() < 0.35, some = (much: number, most: number) => (ahead ? 0 : clamp(around(rnd) * much, -most, most));
    this.aim = { x: some(0.45, 0.9), y: some(0.3, 0.6), tilt: some(0.4, 0.8) };
    this.next = t + clamp(3.4 * Math.exp(0.45 * around(rnd)), 1.6, 8);
  }

  /** Asked twice about one moment, as by two pictures of the same character, it answers the same. */
  at(t: number, { motion, breath, seen, chestAt, hipAt, chest2At }: Surroundings): Pose {
    if (t <= this.last) return this.pose;
    if (t - this.last > AWAY) {
      for (const s of [this.turnX, this.turnY, this.tilt, this.hairNear, this.hairFar, this.chestX, this.chestY, this.hipX, this.chest2X, this.chest2Y]) s.at = s.speed = 0;
      this.attention = this.chestWas = this.chest2Was = this.hipWas = 0;
      this.since = this.last = t;
      this.aim = { x: 0, y: 0, tilt: 0 };
      this.next = t + 0.6 + this.rnd() * 2;
    }
    const dt = t - this.last, much = (s: Strength) => strengthOf(motion, s), [a, b, c] = this.phase;
    this.last = t;
    if (t >= this.next) this.lookAbout(t);
    const about = motion.glance === false ? { x: 0, y: 0, tilt: 0 } : this.aim;
    if (seen) this.point = { x: seen.x, y: seen.y };
    this.attention = nearer(this.attention, seen ? 1 : 0, dt, seen ? 0.4 : 0.75);
    const mind = this.attention * 0.9, mix = (own: number, there: number) => own + (there - own) * mind;

    drawn(this.turnX, mix(about.x, this.point.x), dt, 4.6, 1);
    drawn(this.turnY, mix(about.y, this.point.y), dt, 4.6, 1);
    drawn(this.tilt, mix(about.tilt, this.point.x * 0.3), dt, 3.6, 1);
    const swing = this.turnX.at + this.tilt.at * 0.6;
    drawn(this.hairNear, swing, dt, 4.8, 0.42);
    drawn(this.hairFar, swing, dt, 3, 0.34);

    // Weight goes from one foot to the other, never quite in the same time.
    const woken = clamp((t - this.since) / 1.5), lean = woken * much('lean') * (0.68 * Math.sin(t * 0.71 + a) + 0.32 * Math.sin(t * 1.13 + b));
    const shiftX = this.point.x * this.attention * SHIFT, shiftY = this.point.y * this.attention * SHIFT * 0.5;
    // Chest and hips are left behind when the body beneath them moves, and catch up: one light, the other heavy.
    const under = (at: number) => lean * LEAN * clamp(1 - at) ** 1.5 - shiftX;
    const chest = under(chestAt), hip = under(hipAt);
    const pair = chest2At !== undefined, chest2 = pair ? under(chest2At) : 0;
    this.chestWas = nearer(this.chestWas, chest, dt, pair ? 0.13 : 0.15);
    this.chest2Was = nearer(this.chest2Was, chest2, dt, 0.14);
    this.hipWas = nearer(this.hipWas, hip, dt, 0.35);
    // Of two halves one is a little quicker, so that they are never quite at one; much more, and the other seems heavy.
    drawn(this.chestX, (this.chestWas - chest) * (pair ? 2.3 : 2.2), dt, pair ? 13 : 12, pair ? 0.3 : 0.32);
    drawn(this.chest2X, (this.chest2Was - chest2) * 2.2, dt, 12.6, 0.31);
    drawn(this.hipX, (this.hipWas - hip) * 3.6, dt, 6.5, 0.45);
    drawn(this.chestY, breath * (pair ? 0.004 : CHEST_LIFT), dt, pair ? 9.5 : 9, pair ? 0.27 : 0.28);
    drawn(this.chest2Y, pair ? breath * 0.0038 : 0, dt, 9.3, 0.28);

    // Only what may stir also follows the head: with bare arms, an author turns that off.
    const head = much('head'), trail = HAIR * head * Math.min(1, much('sway'));
    this.pose = {
      turnX: this.turnX.at * TURN * head, turnY: this.turnY.at * NOD * head, tilt: this.tilt.at * TILT * head,
      hairNear: this.hairNear.at * trail * 0.6, hairFar: this.hairFar.at * trail,
      lean: lean * LEAN,
      // A breeze that grows and dies down.
      wind: woken * much('sway') * WIND * (0.72 + 0.2 * Math.sin(t * 0.37 + c) + 0.08 * Math.sin(t * 0.83 + a)),
      shiftX: motion.look === 'off' ? 0 : shiftX, shiftY: motion.look === 'off' ? 0 : shiftY,
      chestX: this.chestX.at * much('chest'), chestY: -this.chestY.at * much('chest'), hipX: this.hipX.at * much('hip'), hipY: 0,
      chest2X: this.chest2X.at * much('chest'), chest2Y: -this.chest2Y.at * much('chest'),
    };
    return this.pose;
  }
}
