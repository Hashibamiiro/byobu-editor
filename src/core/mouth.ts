/**
 * How a mouth goes with a voice. All of a clip is there before it is heard, so the shapes are worked out
 * from it at once: every clip by its own loudness and its own colour, whoever recorded it and however loud.
 */

/** Shut, a little open, open, and rounded, as in "u" and "o". */
export type MouthShape = 0 | 1 | 2 | 3;
export const SHUT = 0, SLIGHT = 1, WIDE = 2, ROUND = 3;
/** So many shapes for each second of the voice. */
export const FRAMES = 60;
/** Shorter than this no shape is held: seen, it would only be a flicker. */
export const LEAST = 3;
/** Two syllables are at least so many frames apart: nobody speaks faster than that for long. */
const APART = 6;
/** A gap no longer than this is within a word. The mouth does not go back to that of the picture for it, which may well be open: that of a surprised face, say. */
const GAP = 8;
/** The mouth is a little ahead of what is heard, as it is when one speaks. */
const AHEAD = 0.03;

/** For every frame: how far the mouth is open, 0 to 1, and whether the sound is a dark one or a hiss; and the frames in which one syllable gives way to the next. */
export type Speech = { open: Float32Array; dark: Uint8Array; hiss: Uint8Array; breaks: ReadonlyArray<number> };
export type Clip = { numberOfChannels: number; sampleRate: number; duration: number; getChannelData: (channel: number) => Float32Array };

const clamp = (n: number, a = 0, b = 1) => Math.max(a, Math.min(b, n));
const decibels = (power: number) => 10 * Math.log10(power + 1e-10);
/** The value below which so much of them lies. */
function part(values: number[], share: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))];
}

/** Lets through what is above, or below, a pitch. */
function filtered(x: Float32Array, rate: number, pitch: number, above: boolean): Float32Array {
  const w = (2 * Math.PI * Math.min(pitch, rate * 0.45)) / rate, cos = Math.cos(w), alpha = Math.sin(w) / Math.SQRT2, a0 = 1 + alpha;
  const b1 = (above ? -(1 + cos) : 1 - cos) / a0, b0 = Math.abs(b1) / 2, a1 = (-2 * cos) / a0, a2 = (1 - alpha) / a0;
  const out = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const y = b0 * x[i] + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = y; out[i] = y;
  }
  return out;
}

/** Between two peaks that both stand out against what lies between them, a new syllable begins at the lowest point. */
function syllables(level: ReadonlyArray<number>, rise: number): number[] {
  const smooth = level.map((_, f) => (level[Math.max(0, f - 1)] + 2 * level[f] + level[Math.min(level.length - 1, f + 1)]) / 4), out: number[] = [];
  let peak = -Infinity, peakAt = 0, low = Infinity, lowAt = 0;
  smooth.forEach((v, f) => {
    if (v < low) { low = v; lowAt = f; }
    if (peak - low >= rise && v - low >= rise && f - peakAt >= APART - 2) { if (!out.length || lowAt - out[out.length - 1] >= APART) out.push(lowAt); peak = v; peakAt = f; low = v; lowAt = f; }
    else if (v > peak) { peak = v; peakAt = f; low = v; lowAt = f; }
  });
  return out;
}

/** Listens to a clip, or to a part of it. */
export function listen(clip: Clip, from = 0, seconds = clip.duration - from): Speech {
  const frames = Math.max(0, Math.ceil(seconds * FRAMES)), open = new Float32Array(frames), dark = new Uint8Array(frames), hiss = new Uint8Array(frames);
  // A voice has what matters here below 5 kHz.
  const step = Math.max(1, Math.round(clip.sampleRate / 12000)), rate = clip.sampleRate / step, start = Math.floor(from * clip.sampleRate);
  const length = Math.max(0, Math.floor(seconds * rate)), reach = Math.round(rate * 0.016), near = Math.round(rate * 0.011);
  // Each channel is listened to by itself: added up, two that are out of phase would be silence.
  const bands = Array.from({ length: 6 }, () => new Float64Array(frames));
  for (let c = 0; c < clip.numberOfChannels; c++) {
    const data = clip.getChannelData(c), x = new Float32Array(length);
    for (let i = 0, at = start; i < x.length; i++) {
      let sum = 0; for (let k = 0; k < step; k++, at++) sum += data[at] ?? 0;
      x[i] = sum / step;
    }
    const band = (from: number, to: number) => filtered(filtered(x, rate, from, true), rate, to, false);
    const add = (samples: Float32Array, energy: Float64Array, wide = reach) => {
      for (let f = 0; f < frames; f++) {
        const middle = Math.round(((f + 0.5) * rate) / FRAMES);
        const a = Math.max(0, middle - wide), b = Math.min(samples.length, middle + wide); let sum = 0;
        for (let i = a; i < b; i++) sum += samples[i] * samples[i];
        energy[f] += sum / Math.max(1, b - a);
      }
    };
    add(x, bands[0]);
    add(band(180, 1000), bands[1]); add(band(1400, 4200), bands[2]);
    add(band(620, 1150), bands[3]); add(band(200, 430), bands[4]);
    add(band(550, 3600), bands[5], near);
  }
  const [power, low, high, jawDown, jawUp, spoken] = bands.map((b) => Array.from(b, (v) => decibels(v / Math.max(1, clip.numberOfChannels))));
  const loud = power, clear = spoken, tilt = high.map((v, i) => v - low[i]), jaw = jawDown.map((v, i) => v - jawUp[i]);
  const heard = loud.filter((v) => v > -58);
  if (!heard.length) return { open, dark, hiss, breaks: [] };
  // Loud and quiet are those of this clip; what goes on under it all, a room or an engine, does not open the mouth.
  const top = part(heard, 0.92), under = part(loud, 0.08), shut = Math.min(top - 10, Math.max(top - 24, under + 6));
  const voiced = loud.map((v) => v > shut + 6), among = (of: number[]) => { const some = of.filter((_, f) => voiced[f]); return some.length ? part(some, 0.5) : 0; };
  // Dark or bright, high or low against how this voice sounds as a rule.
  const jawAs = among(jaw), tiltAs = among(tilt);
  for (let f = 0; f < frames; f++) {
    open[f] = loud[f] <= shut ? 0 : clamp(((loud[f] - shut) / (top - 3 - shut)) * (0.72 + clamp((jaw[f] - jawAs) / 22, -0.38, 0.28)));
    dark[f] = tilt[f] < tiltAs - 5 ? 1 : 0; hiss[f] = tilt[f] > tiltAs + 8 ? 1 : 0;
  }
  return { open, dark, hiss, breaks: syllables(clear, 3) };
}

/** The shapes for a speech. `strength`: 1 as usual, less for a mouth that hardly opens, 0 for one that stays shut. */
export function shapes({ open, dark, hiss, breaks }: Speech, strength = 1): Uint8Array {
  const out = new Uint8Array(open.length), ends = [...breaks, out.length];
  let from = 0;
  for (const to of ends) {
    // The parts of it that are heard at all; each has one shape, that of its middle.
    for (let a = from; a < to;) {
      if (open[a] * strength < 0.13) { a++; continue; }
      let b = a, sum = 0, best = 0, round = 0, sharp = 0;
      while (b < to && open[b] * strength >= 0.13) { sum += open[b]; best = Math.max(best, open[b]); round += dark[b]; sharp += hiss[b]; b++; }
      const v = ((sum / (b - a) + best) / 2) * strength, half = (b - a) / 2;
      out.fill(sharp > half ? SLIGHT : round > half && v >= 0.24 ? ROUND : v < 0.46 ? SLIGHT : WIDE, a, b);
      a = b;
    }
    from = to;
  }
  // The mouth nearly shuts between two syllables that look the same; else the change itself is seen.
  for (const at of breaks) if (at > 1 && at + 1 < out.length && out[at - 2] === out[at + 1] && out[at] !== SHUT) out.fill(SLIGHT, at - 1, at + 2);
  for (let a = 1; a < out.length; a++) {
    if (out[a] !== SHUT || out[a - 1] === SHUT) continue;
    let b = a;
    while (b < out.length && out[b] === SHUT) b++;
    if (b < out.length && b - a <= GAP) out.fill(SLIGHT, a, b);
    a = b;
  }
  // Whatever is too short goes to the shape before it; at the very beginning, to the one behind.
  for (let a = 0; a < out.length;) {
    let b = a;
    while (b < out.length && out[b] === out[a]) b++;
    if (b - a < LEAST && b < out.length) out.fill(a ? out[a - 1] : out[b], a, b);
    a = b;
  }
  return out;
}

/** To see how a mouth moves without any voice. */
export function pretended(seconds = 3.2): Speech {
  const n = Math.round(seconds * FRAMES), open = new Float32Array(n), dark = new Uint8Array(n);
  for (let f = 0; f < n; f++) {
    const t = f / FRAMES, syllable = Math.floor(t * 6.2 + 1e-9), rest = syllable % 9 === 8;
    open[f] = rest ? 0 : clamp((0.35 + 0.65 * Math.sin(((t * 6.2) % 1) * Math.PI)) * [0.95, 0.55, 0.8, 0.7, 1, 0.45, 0.75, 0.9][syllable % 8]);
    dark[f] = [2, 3, 7].includes(syllable % 9) ? 1 : 0;
  }
  return { open, dark, hiss: new Uint8Array(n), breaks: Array.from({ length: Math.floor(seconds * 6.2) }, (_, i) => Math.round(((i + 1) * FRAMES) / 6.2)) };
}

/** `who`: the key of a figure. `at`: how much of it has been heard, in seconds; null while it is held up. */
type Voice = { who: string; speech: () => Speech | Promise<Speech>; at: () => number | null };
let now: (Voice & { asked?: boolean; heard?: Speech; strength?: number; made?: Uint8Array }) | null = null;
/** Only one voice at a time. Gives what ends it again. */
export function speaks(voice: Voice): () => void {
  const mine = { ...voice };
  now = mine;
  return () => { if (now === mine) now = null; };
}
export const isSpeaking = (who: string): boolean => now?.who === who;
/** How much of each shape is seen: a little open, open, rounded. What is left of 1 is shut. `wide`: how loud it is just then, 0 to 1. */
export type Mouth = { seen: [number, number, number]; wide: number };
/** So many frames before and behind a change it is under way. As all of the voice is known, half of that lies before it: nothing comes later for being smooth. */
const EASE = 3.6;
/** How much of a raised cosine as wide as that lies before `x`. */
const upTo = (x: number): number => { const t = clamp(x / EASE, -1, 1); return (1 + t + Math.sin(Math.PI * t) / Math.PI) / 2; };
/** The mouth at a moment, in frames: between the shapes, not only one of them. */
export function mouthBetween(made: Uint8Array, open: Float32Array, frame: number): Mouth {
  const seen: Mouth['seen'] = [0, 0, 0];
  let wide = 0;
  for (let f = Math.max(0, Math.floor(frame - EASE)); f < Math.min(made.length, frame + EASE); f++) {
    const share = upTo(f + 1 - frame) - upTo(f - frame);
    if (made[f] !== SHUT) seen[made[f] - 1] += share;
    wide += open[f] * share;
  }
  return { seen, wide };
}
/** Null while this one says nothing. */
export function mouthOf(who: string, strength: number): Mouth | null {
  if (now?.who !== who || !(strength > 0)) return null;
  const at = now.at();
  if (at === null) return null;
  // Listened to only when there is a mouth that moves with it.
  let { heard } = now;
  if (!heard) {
    // Worked out beside the page, it is there a little later; until then the mouth waits.
    if (now.asked) return null;
    const mine = now, got = mine.speech();
    mine.asked = true;
    if (got instanceof Promise) { void got.then((speech) => { mine.heard = speech; }, () => {}); return null; }
    heard = mine.heard = got;
  }
  if (!now.made || now.strength !== strength) { now.made = shapes(heard, strength); now.strength = strength; }
  return mouthBetween(now.made, heard.open, (at + AHEAD) * FRAMES);
}
