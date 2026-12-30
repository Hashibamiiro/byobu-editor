import { bodyOf, chestOf, eyesOf, halves, headOf, partScales, partsOf, type Body, type Head, type Part, type Ribs } from './figure.ts';
import { isSpeaking, mouthOf, type MouthShape } from './mouth.ts';
import { AS_DRAWN, between, edgeless, mouthIn, restIn, type Rim } from './mouthRim.ts';
import { around, eyesAtRest, eyeStep, Poise, REST, STRENGTHS, strengthOf, type EyeMove, type Motion, type Pose, type Strength } from './poise.ts';

/**
 * Standing pictures that move a little: they breathe, blink, look about, and their hair stirs. The <img>
 * stays where it is and keeps the layout; a canvas over it shows the same picture, each place of it
 * taken from a little beside, with the eyes half closed and closed laid over it, and the mouth of the one who speaks. All canvases are drawn
 * by one WebGL context, since a browser allows only a few of them.
 */
export { cleanMotion, type Motion } from './poise.ts';
/** Part of a picture, and where in it: left, top, right and bottom as shares. */
export type Patch = { picture: ImageBitmap; box: [number, number, number, number]; /** Of a mouth: where in the picture of the figure it is, if that can be told. */ rim?: Rim | null; /** And the picture to draw it from, if so. */ lips?: Pixels };
type Pixels = { width: number; height: number; /** Colours not multiplied by their alpha. */ data: Uint8Array };

/** Of the height of the picture. */
export const BREATH_LIFT = 0.005;
/** So little cannot be seen on a small figure, as when many stand on the stage of a phone: at least so many pixels, within limits. */
const BREATH_LEAST = 1.6, BREATH_MOST = 0.01;
export const liftFor = (height: number): number => Math.max(BREATH_LIFT, Math.min(BREATH_MOST, BREATH_LEAST / Math.max(height, 1)));
/** The chest also widens: of the width of the picture, of which it moves 0.429 to each side. */
export const SWELL = 0.008;
const SWELL_LEAST = 2.6, SWELL_MOST = 0.016;
export const swellFor = (width: number): number => Math.max(SWELL, Math.min(SWELL_MOST, SWELL_LEAST / Math.max(width, 1)));
export const BREATH_SECONDS = 4.2;
/** Room above the picture, so that hair touching its edge is not cut off when it is lifted. */
export const HEADROOM = 64 / 1216;
export const CLOSE = 0.075, HOLD = 0.06, OPEN = 0.2;
/** With the deepest of a breath the mouth opens by so much of `_lip1`, unless it speaks; and never by more than that. */
export const BREATH_MOUTH = 0.14, BREATH_MOUTH_MOST = 0.35;
/** The chest grows from its middle with a breath, by so much of itself. More than the second would fold the picture over. */
export const CHEST_SWELL = 0.06, CHEST_SWELL_MOST = 0.25;
/** Of a picture 1216 high, how far the eyes stir. */
const EYE_PX = 0.8, EYE_OF = 1216;
/** Now and then the eyes close twice in a row. */
export const DOUBLE = 0.08, DOUBLE_GAP = 0.14;

const clamp = (n: number, a = 0, b = 1) => Math.max(a, Math.min(b, n));
const smooth = (a: number, b: number, n: number) => { const t = clamp((n - a) / (b - a)); return t * t * (3 - 2 * t); };

/** 0 to 1 and back: in for 38% of the time, out for the rest. */
export function breathAt(seconds: number): number {
  const p = (((seconds % BREATH_SECONDS) + BREATH_SECONDS) % BREATH_SECONDS) / BREATH_SECONDS;
  return smooth(0, 1, p < 0.38 ? p / 0.38 : 1 - (p - 0.38) / 0.62);
}
/** How far the eyes are closed so many seconds after they began to; null once they are open again. A lid sets off and arrives gently; it opens at once, and settles. */
export function blinkAt(seconds: number): number | null {
  if (seconds < CLOSE) return smooth(0, 1, seconds / CLOSE);
  if (seconds < CLOSE + HOLD) return 1;
  if (seconds >= CLOSE + HOLD + OPEN) return null;
  const u = (seconds - CLOSE - HOLD) / OPEN, e = Math.exp(-5);
  return (Math.exp(-5 * u) - e) / (1 - e);
}
const HALF_BY = 0.45, SHUT_BY = 0.85;
/** How much of each picture of the eyes is seen. The half closed ones stay whole while the closed ones come over them, so that nothing of the open eye shows through. */
export const blinkWeights = (blink: number): { half: number; closed: number } =>
  blink <= HALF_BY ? { half: smooth(0, HALF_BY, blink), closed: 0 } : blink >= SHUT_BY ? { half: 0, closed: 1 } : { half: 1, closed: smooth(HALF_BY, SHUT_BY, blink) };

/** How soon the mouth is where the voice has it, in seconds: less than a frame of film. When the voice breaks off, it takes a little longer to shut. */
const LIP_PACE = 0.018, LIP_REST = 0.045;
/** Seconds until the next blink: mostly about 4.5, never quite the same. */
export const waitFor = (rnd: () => number = Math.random): number => clamp(4.5 * Math.exp(0.35 * around(rnd)), 2.5, 9);

/** One per character, so that another expression, or another picture of it, goes on where the last one was. */
export class Rhythm {
  private phase: number;
  /** When the eyes begin to close again. */
  private next: number;
  private began: number | null = null;
  /** Whether that is the second time in a row, after which there is no third. */
  private second = false;
  private rnd: () => number;
  constructor(phase: number, now: number, first: number, rnd: () => number = Math.random) { this.phase = phase; this.next = now + first; this.rnd = rnd; }
  breath(t: number): number { return breathAt(t + this.phase); }
  blink(t: number): number {
    if (this.began === null) {
      if (t < this.next) return 0;
      // Not where it should have begun, if that is long ago: the page may have slept.
      this.began = t - this.next < 0.1 ? this.next : t;
    }
    const value = blinkAt(t - this.began);
    if (value !== null) return value;
    const over = this.began + CLOSE + HOLD + OPEN;
    this.second = !this.second && this.rnd() < DOUBLE;
    this.next = this.second ? over + DOUBLE_GAP : Math.max(t, over) + waitFor(this.rnd);
    this.began = null;
    return 0;
  }
}
const rhythms = new Map<string, Rhythm>(), poises = new Map<string, Poise>(), gazes = new Map<string, { move: EyeMove; last: number }>();
/** Where the eyes of a character were last; its other pictures may have none. */
const heads = new Map<string, { ratio: number; eyes: Patch['box'] }>();
const seconds = () => performance.now() / 1000;
function rhythmOf(key: string, slot: number): Rhythm {
  let r = rhythms.get(key);
  if (!r) rhythms.set(key, r = new Rhythm(slot * 1.31, seconds(), 0.8 + slot * 0.9));
  return r;
}
function poiseOf(key: string): Poise {
  let p = poises.get(key);
  if (!p) poises.set(key, p = new Poise());
  return p;
}
/** Asked twice about one moment, as by two pictures of the same character, it answers the same. */
function gazeOf(key: string, t: number): EyeMove {
  let g = gazes.get(key);
  if (!g) gazes.set(key, g = { move: eyesAtRest(t), last: t });
  if (t > g.last) { eyeStep(g.move, t, t - g.last); g.last = t; }
  return g.move;
}
/** Holds every figure at one moment, to look at it closely: with a breath held, it stands straight, but for what `pose` says. */
export const held: { breath: number | null; blink: number | null; pose: Partial<Pose> | null; time: number | null; mouth: MouthShape | null; /** In pixels of a picture 1216 high. */ eyeShift: [number, number] | null } = { breath: null, blink: null, pose: null, time: null, mouth: null, eyeShift: null };

const VERTEX = 'attribute vec2 a; varying vec2 v; void main(){ v = vec2(a.x * 0.5 + 0.5, 0.5 - a.y * 0.5); gl_Position = vec4(a, 0.0, 1.0); }';
// Colours are multiplied by their alpha throughout, so that edges stay clean when the picture is made smaller.
// `go` is where a place of the picture has moved to, in shares of its height; what is seen there is looked up at the place it came from.
const FRAGMENT = `precision highp float;
varying vec2 v;
uniform sampler2D u_img, u_half, u_closed, u_mask, u_lip1, u_lip2, u_lip3;
uniform vec3 u_lips, u_free;
uniform vec4 u_way, u_rim, u_rim1, u_rim2, u_rim3, u_boxLip1, u_boxLip2, u_boxLip3, u_boxHalf, u_boxClosed, u_chest, u_chest2, u_hip, u_parts, u_eyeL, u_eyeR;
uniform vec3 u_ribs, u_head, u_turn, u_shift;
uniform vec2 u_body, u_tall, u_hair, u_parts2, u_grow, u_eyeShift;
uniform float u_aspect, u_room, u_lift, u_swell, u_lean, u_wind, u_time, u_wHalf, u_wClosed;
vec4 at(sampler2D t, vec2 p) {
  return texture2D(t, p, -0.5) * step(0.0, p.x) * step(p.x, 1.0) * step(0.0, p.y) * step(p.y, 1.0);
}
// A mouth as large as u_rim has it, whatever its own size: what is within the lips is stretched, and the skin around it gives way,
// less and less, up to where nothing has moved. It never covers more than it did.
const float AROUND = 0.25;
vec2 turned(vec2 p, float by) { float c = cos(by), s = sin(by); return vec2(c * p.x - s * p.y, s * p.x + c * p.y); }
vec4 lip(sampler2D t, vec4 box, vec4 own, float lies, float free, vec2 p) {
  if (free < 0.5) return at(t, (p - box.xy) / (box.zw - box.xy));
  vec2 flat2 = vec2(u_aspect, 1.0), size = box.zw - box.xy, d = p - u_rim.xy;
  vec2 q = turned(d * flat2, -u_way.x) / u_rim.zw;
  float r = length(q);
  vec2 lips = q / max(r, 1.0), to = own.xy + turned(lips * own.zw, lies) / flat2 - u_rim.xy - turned(lips * u_rim.zw, u_way.x) / flat2;
  // Just around the lips, as they are here and in its own picture: the line of the chin stays where it is.
  vec2 wide = own.zw + AROUND * own.w, a = turned((u_rim.xy - own.xy) * flat2, -lies) / wide, b = turned(d * flat2, -lies) / wide;
  float ab = dot(a, b), bb = max(dot(b, b), 1e-9), out2 = (sqrt(max(ab * ab - bb * (dot(a, a) - 1.0), 0.0)) - ab) / bb;
  float edge = max(r * max(out2, 1.0 / max(length(q * u_rim.zw / (u_rim.zw + AROUND * u_rim.w)), 1e-4)), 1.001), near = r > 1.0 ? clamp((edge - r) / (edge - 1.0), 0.0, 1.0) : 1.0;
  // Its colours come from there, how much of it is seen from here: not one pixel is covered that was not before.
  return vec4(texture2D(t, (p + to * near - box.xy) / size, -0.5).rgb, 1.0) * at(t, (p - box.xy) / size).a;
}
vec4 over(vec4 d, vec4 s) { return s + d * (1.0 - s.a); }
// Exactly nothing outside: a bell curve would still reach the face.
float within(vec2 p, vec4 e) { vec2 q = (p - e.xy) / e.zw; float k = max(0.0, 1.0 - dot(q, q)); return k * k; }
void main() {
  vec2 uv = vec2(v.x, v.y * (1.0 + u_room) - u_room), go = vec2(0.0);
  vec3 m = texture2D(u_mask, uv).rgb;

  // The head moves as one, with all that is beside it, and the neck gives way. Its middle, being nearest, goes furthest.
  vec2 d = vec2((uv.x - u_head.x) * u_aspect, uv.y - u_head.y);
  float r = u_head.z, neck = max(u_body.x + (u_body.y - u_body.x) * 0.12, u_head.y + r * 1.3), aside = abs(d.x);
  float head = (1.0 - smoothstep(r * 1.8, r * 3.4, aside)) * (1.0 - smoothstep(u_head.y + r * 0.45, neck, uv.y));
  float ball = max(0.0, 1.0 - dot(d, d) / (r * r * 1.9));
  go += head * (u_turn.xy * (0.4 + 0.6 * ball) + u_turn.z * vec2(neck - uv.y, d.x));

  // What hangs down from it follows, the ends last; and all that is loose stirs, but for the face.
  go.x += m.r * (1.0 - head) * (1.0 - smoothstep(r * 2.0, r * 5.0, aside)) * mix(u_hair.x, u_hair.y, smoothstep(u_body.x, u_body.y, uv.y));
  float stir = m.r * u_wind * (1.0 - min(1.0, ball * 2.5)) * (1.0 - 0.55 * head);
  go += stir * vec2(sin(u_time * 1.15 - uv.y * 6.5 + uv.x * 2.0) + 0.4 * sin(u_time * 2.45 - uv.y * 10.5 - uv.x * 3.0 + 2.1), 0.2 * cos(u_time * 0.95 - uv.y * 4.5));

  float high = clamp((u_tall.y - uv.y) / (u_tall.y - u_tall.x), 0.0, 1.1);
  go.x += u_lean * high * sqrt(high);
  go -= u_shift.xy * (0.45 + 0.55 * m.g / max(u_shift.z, 0.1));
  // Where the picture is cut off by its frame, it stays there.
  go *= smoothstep(0.0, 0.06, uv.x) * (1.0 - smoothstep(0.94, 1.0, uv.x)) * (1.0 - smoothstep(0.88, 1.0, uv.y));

  // Also beside the figure: its outline goes along, as smoothly as the rest. The mask is far too coarse to end it there.
  float chest = within(uv, u_chest), hip = within(uv, u_hip);
  // These may be placed close to the frame, and fade only there.
  float edge = smoothstep(0.0, 0.03, uv.x) * (1.0 - smoothstep(0.97, 1.0, uv.x)) * (1.0 - smoothstep(0.95, 1.0, uv.y));
  go += edge * vec2(u_aspect, 1.0) * (chest * u_parts.xy + within(uv, u_chest2) * u_parts2 + hip * u_parts.zw);
  // Grown from its middle, more than moved. At the frame nothing opens: what is seen there comes from further in.
  go += vec2(u_aspect, 1.0) * (u_grow.x * chest * (uv - u_chest.xy) + u_grow.y * within(uv, u_chest2) * (uv - u_chest2.xy));
  go += u_eyeShift * (within(uv, u_eyeL) + within(uv, u_eyeR));
  float t = (uv.x - u_ribs.x) / u_ribs.y, ribs = smoothstep(u_body.x, u_ribs.z, uv.y) * (1.0 - smoothstep(u_ribs.z, u_body.y, uv.y));
  go.x += edge * u_aspect * u_swell * ribs * t * exp(-t * t);
  go.y -= u_lift * (1.0 - smoothstep(u_body.x, u_body.y, uv.y));

  vec2 p = uv - vec2(go.x / u_aspect, go.y);
  vec4 c = at(u_img, p);
  // While one gives way to another they are mixed first, so that nothing of the picture below shows through.
  if (u_lips.x + u_lips.y + u_lips.z > 0.0) c = over(c, lip(u_lip1, u_boxLip1, u_rim1, u_way.y, u_free.x, p) * u_lips.x + lip(u_lip2, u_boxLip2, u_rim2, u_way.z, u_free.y, p) * u_lips.y + lip(u_lip3, u_boxLip3, u_rim3, u_way.w, u_free.z, p) * u_lips.z);
  // The two pictures of the lids may cover different places: the whole face gives way to the next one, so that nothing vanishes at once.
  vec4 lids = over(c, at(u_half, (p - u_boxHalf.xy) / (u_boxHalf.zw - u_boxHalf.xy)) * u_wHalf);
  c = mix(lids, over(c, at(u_closed, (p - u_boxClosed.xy) / (u_boxClosed.zw - u_boxClosed.xy))), u_wClosed);
  gl_FragColor = c;
}`;

type GL = WebGLRenderingContext | WebGL2RenderingContext;
const UNIFORMS = ['u_img', 'u_half', 'u_closed', 'u_mask', 'u_boxHalf', 'u_boxClosed', 'u_chest', 'u_chest2', 'u_hip', 'u_parts', 'u_parts2', 'u_grow', 'u_eyeL', 'u_eyeR', 'u_eyeShift', 'u_ribs', 'u_head', 'u_turn', 'u_shift',
  'u_body', 'u_tall', 'u_hair', 'u_aspect', 'u_room', 'u_lift', 'u_swell', 'u_lean', 'u_wind', 'u_time', 'u_wHalf', 'u_wClosed', 'u_lip1', 'u_lip2', 'u_lip3', 'u_boxLip1', 'u_boxLip2', 'u_boxLip3', 'u_lips', 'u_free', 'u_way', 'u_rim', 'u_rim1', 'u_rim2', 'u_rim3'] as const;
/** What does not change from one frame to the next. */
type Shape = { body: [number, number]; tall: [number, number]; ribs: Ribs | null; head: Head; chest: Part; chest2: Part | null; hip: Part; near: number; aspect: number };

class Painter {
  readonly canvas = document.createElement('canvas');
  private gl: GL | null = null;
  private at = {} as Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>;
  private none: WebGLTexture | null = null;
  /** Asked for, and not looked at yet: looking would wait until it is there. */
  private coming: { gl: GL; program: WebGLProgram } | null = null;
  largest = 0;
  constructor() {
    this.canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.gl = this.coming = null; for (const s of sprites) s.hide(); });
    this.canvas.addEventListener('webglcontextrestored', () => { this.start(); for (const s of sprites) s.take(); });
    this.start();
  }
  /** Whether the program is there, told without waiting for it. */
  get done(): boolean { const c = this.coming, ext = c && c.gl.getExtension('KHR_parallel_shader_compile'); return !c || (!!ext && !!c.gl.getProgramParameter(c.program, ext.COMPLETION_STATUS_KHR)); }
  used = false;
  /** The driver finishes its work only with the first picture: one that nobody sees. */
  practise(): void {
    if (!this.works || this.used) return;
    const gl = this.gl!, to = document.createElement('canvas');
    to.width = to.height = this.canvas.width = this.canvas.height = 2;
    gl.viewport(0, 0, 2, 2);
    for (let i = 0; i < 4 + LIP_AT.length; i++) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, this.none); }
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    to.getContext('2d')?.drawImage(this.canvas, 0, 0);
  }
  get works(): boolean { if (this.coming) this.finish(); return !!this.gl; }
  private start(): void {
    const options = { alpha: true, premultipliedAlpha: true, antialias: false, depth: false };
    const gl = (this.canvas.getContext('webgl2', options) ?? this.canvas.getContext('webgl', options)) as GL | null;
    if (!gl) return;
    const program = gl.createProgram()!;
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source); gl.compileShader(shader); gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    this.coming = { gl, program };
  }
  private finish(): void {
    const { gl, program } = this.coming!;
    this.coming = null;
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const a = gl.getAttribLocation(program, 'a');
    gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.disable(gl.BLEND);
    for (const name of UNIFORMS) this.at[name] = gl.getUniformLocation(program, name);
    gl.uniform1i(this.at.u_img, 0); gl.uniform1i(this.at.u_half, 1); gl.uniform1i(this.at.u_closed, 2); gl.uniform1i(this.at.u_mask, 3);
    LIP_AT.forEach(([name], i) => gl.uniform1i(this.at[name], 4 + i));
    gl.uniform1f(this.at.u_room, HEADROOM);
    this.largest = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    this.none = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.none);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    this.gl = gl;
  }
  texture(source: TexImageSource | Pixels): WebGLTexture | null {
    const { gl } = this;
    if (!gl) return null;
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t);
    if ('data' in source && source.data instanceof Uint8Array) {
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, source.width, source.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, source.data);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    } else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source as TexImageSource);
    // Pictures are mostly shown smaller than they are; only WebGL 2 can prepare any size for that.
    const steps = 'texStorage2D' in gl;
    if (steps) gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, steps ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }
  /** Small, and never shown itself. */
  mask({ width, height, data }: Body['mask']): WebGLTexture | null {
    const { gl } = this;
    if (!gl) return null;
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, name, value);
    return t;
  }
  drop(t: WebGLTexture | null | undefined): void { if (t) this.gl?.deleteTexture(t); }
  paint(to: HTMLCanvasElement, s: { base: WebGLTexture; mask: WebGLTexture | null; half?: Eye | null; closed?: Eye | null; lips: ReadonlyArray<Eye | null>; mouth: ReadonlyArray<number>; wide: number; rest: Rim | null; shape: Shape; pose: Pose; time: number; lift: number; swell: number; grow: number; eyes: Eyes | null; eyeShift: readonly [number, number]; blink: number }): void {
    const { gl, canvas, at } = this;
    if (!gl) return;
    this.used = true;
    const { width, height } = to;
    if (canvas.width < width) canvas.width = width;
    if (canvas.height < height) canvas.height = height;
    gl.viewport(0, 0, width, height);
    const w = blinkWeights(s.blink);
    ([[s.base, 0], [s.half?.texture, 1], [s.closed?.texture, 2], [s.mask, 3], ...LIP_AT.map((_, i) => [s.lips[i]?.texture, 4 + i] as const)] as const).forEach(([t, i]) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t ?? this.none); });
    gl.uniform4fv(at.u_boxHalf, s.half?.box ?? [0, 0, 1, 1]); gl.uniform4fv(at.u_boxClosed, s.closed?.box ?? [0, 0, 1, 1]);
    gl.uniform1f(at.u_wHalf, s.half ? w.half : 0); gl.uniform1f(at.u_wClosed, s.closed ? w.closed : 0);
    // One that is not there weighs nothing: laid over the whole figure, it would darken it.
    const seen = LIP_AT.map((_, i) => (s.lips[i] ? s.mouth[i] : 0)), rims = s.lips.map((l) => l?.rim ?? null);
    // All of them can be stretched or none is: else the size would jump when one that cannot comes in.
    const made = s.lips.some((l) => l && !l.rim) ? null : between(rims, seen, s.wide, s.rest);
    gl.uniform3fv(at.u_free, LIP_AT.map((_, i) => (s.lips[i]?.rim ? 1 : 0)));
    gl.uniform3fv(at.u_lips, made?.seen ?? seen);
    if (seen.some((v) => v > 0)) {
      const four = ({ x, y, rx, ry }: Rim) => [x, y, rx + ry * LIPS_TOO, ry + ry * LIPS_TOO], rim = made?.rim ?? { x: 0.5, y: 0.5, rx: 0.1, ry: 0.1, turn: 0 }, [one, two, three] = made?.turns ?? [0, 0, 0];
      gl.uniform4f(at.u_way, rim.turn, one, two, three);
      gl.uniform4fv(at.u_rim, four(rim));
      // One that is as large as it is to be stays as it is.
      LIP_AT.forEach(([, box, own], i) => { gl.uniform4fv(at[box], s.lips[i]?.box ?? [0, 0, 1, 1]); gl.uniform4fv(at[own], four((made && rims[i]) || rim)); });
    }
    const { shape, pose: p } = s, { ribs, head, chest, hip } = shape, chest2 = shape.chest2 ?? chest;
    gl.uniform2fv(at.u_body, shape.body); gl.uniform2fv(at.u_tall, shape.tall); gl.uniform1f(at.u_aspect, shape.aspect);
    gl.uniform3f(at.u_ribs, ribs?.axis ?? 0.5, ribs?.reach ?? 0.08, ribs?.peak ?? 0.5); gl.uniform3f(at.u_head, head.x, head.y, head.r);
    gl.uniform4f(at.u_chest, chest.x, chest.y, chest.rx, chest.ry); gl.uniform4f(at.u_hip, hip.x, hip.y, hip.rx, hip.ry);
    const [left, right, waist] = partScales([chest, chest2, hip], [
      Math.hypot(p.chestX, p.chestY), shape.chest2 ? Math.hypot(p.chest2X, p.chest2Y) : 0, Math.hypot(p.hipX, p.hipY),
    ]);
    gl.uniform4f(at.u_chest2, chest2.x, chest2.y, chest2.rx, chest2.ry); gl.uniform2f(at.u_parts2, shape.chest2 ? right * p.chest2X : 0, shape.chest2 ? right * p.chest2Y : 0);
    gl.uniform3f(at.u_turn, p.turnX, p.turnY, p.tilt); gl.uniform2f(at.u_hair, p.hairNear, p.hairFar); gl.uniform3f(at.u_shift, p.shiftX, p.shiftY, shape.near);
    gl.uniform4f(at.u_parts, left * p.chestX, left * p.chestY, waist * p.hipX, waist * p.hipY); gl.uniform1f(at.u_lean, p.lean); gl.uniform1f(at.u_wind, p.wind); gl.uniform1f(at.u_time, s.time);
    gl.uniform2f(at.u_grow, s.grow, shape.chest2 ? s.grow : 0);
    // A little higher than what is seen of the eye, for the lashes.
    for (const [name, e] of [[at.u_eyeL, s.eyes?.L], [at.u_eyeR, s.eyes?.R]] as const) gl.uniform4f(name, e?.x ?? -9, e?.y ?? -9, e?.rx ?? 1, (e?.ry ?? 1) * 1.15);
    gl.uniform2f(at.u_eyeShift, s.eyes ? s.eyeShift[0] : 0, s.eyes ? s.eyeShift[1] : 0);
    gl.uniform1f(at.u_lift, s.lift); gl.uniform1f(at.u_swell, ribs ? Math.min(s.swell, ribs.reach * 0.7) : 0); // more would fold the picture over
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    const ctx = to.getContext('2d');
    if (!ctx) return;
    ctx.globalCompositeOperation = 'copy';
    ctx.drawImage(canvas, 0, canvas.height - height, width, height, 0, 0, width, height);
  }
}
type Eyes = { L: Part; R: Part | null };
type Eye = { texture: WebGLTexture; box: Patch['box']; rim?: Rim | null };
/** The lips, too, are around what is open of the mouth, and go with it: so much of its height. */
const LIPS_TOO = 0.2;
const LIP_AT = [['u_lip1', 'u_boxLip1', 'u_rim1'], ['u_lip2', 'u_boxLip2', 'u_rim2'], ['u_lip3', 'u_boxLip3', 'u_rim3']] as const;

let painter: Painter | null = null;
const sprites = new Set<LiveSprite>();
/** Called where characters are going to be seen, before the first of them is. */
export function readyPainter(): void {
  if (painter) return;
  const made = painter = new Painter();
  let tries = 0;
  const look = () => { if (painter !== made || made.used) return; if (made.done || ++tries > 40) made.practise(); else setTimeout(look, 50); };
  setTimeout(look, 50);
}
let ticking = 0;
/** For the settings: whether figures can be moved here at all, and how many are. */
export const liveNow = (): { works: boolean; figures: number } =>
  ({ works: !painter || painter.works, figures: new Set([...sprites].flatMap((s) => (s.moving ? [s.key] : []))).size });
const tick = (now: number) => {
  ticking = 0;
  // Everything is read before anything is drawn: mixed, every figure would have the page laid out anew.
  const due = [...sprites].flatMap((s) => { const plan = s.plan(now); return plan ? [{ s, plan }] : []; });
  regarded = whoIsRegarded(due, now);
  for (const { s, plan } of due) s.draw(plan);
  if (sprites.size) ticking = requestAnimationFrame(tick);
};

/** A finger lies on the picture only to press something. */
const pointer: { x: number; y: number; at: number; over: Element | null } = { x: 0, y: 0, at: -Infinity, over: null };
/** Resting so long, it is no longer looked at. */
const ATTENTION_MS = 2600;
if (typeof window !== 'undefined') {
  window.addEventListener('pointermove', (e) => { if (e.pointerType !== 'touch') Object.assign(pointer, { x: e.clientX, y: e.clientY, at: performance.now(), over: e.target instanceof Element ? e.target : null }); }, { passive: true });
  document.documentElement.addEventListener('pointerleave', () => { pointer.at = -Infinity; });
}
/** Windows and panes the pointer is in: whoever stands behind one of them is not looked at through it. */
let within: { over: Element | null; panes: Element[] } = { over: null, panes: [] };
function panesOver(over: Element | null): Element[] {
  if (within.over !== over) {
    const panes: Element[] = [];
    for (let e = over; e; e = e.parentElement) if (e.matches('dialog,[role=dialog],[role=alertdialog],.byobu-left') || getComputedStyle(e).position === 'fixed') panes.push(e);
    within = { over, panes };
  }
  return within.panes;
}
/** The one the pointer is on, by its key; of several whose pictures lie over each other, the one it is closest to. */
let regarded = '';
function whoIsRegarded(due: ReadonlyArray<{ s: LiveSprite; plan: Plan }>, now: number): string {
  if (now - pointer.at > ATTENTION_MS) return '';
  let found = '', best = Infinity;
  for (const { s, plan } of due) {
    // One that looks nowhere, or everywhere, must not stand in the way of another.
    if ((s.motion.look ?? 'hover') !== 'hover') continue;
    const off = Math.hypot(pointer.x - plan.face.x, pointer.y - plan.face.y);
    if (off < best && s.isBeneath(pointer.over) && s.isAt(plan, pointer.x, pointer.y)) { best = off; found = s.key; }
  }
  return found;
}
/** For the editor: where chest and hips of a figure on the page are when the author has not placed them. */
export function autoParts(key: string): { chest: Part; hip: Part } | null {
  for (const s of sprites) if (s.key.endsWith(`:${key}`) && s.moving) return s.autoParts;
  return null;
}

/** The part of its box that a picture fills, by the rules of CSS. */
export function pictureBox(box: { width: number; height: number }, picture: { width: number; height: number }, fit: string, position: string): { x: number; y: number; w: number; h: number } {
  if (fit !== 'contain' && fit !== 'cover') return { x: 0, y: 0, w: box.width, h: box.height };
  const k = (fit === 'contain' ? Math.min : Math.max)(box.width / picture.width, box.height / picture.height);
  const w = picture.width * k, h = picture.height * k, [px = '50%', py = '50%'] = position.split(' ');
  const place = (v: string, room: number) => (v.endsWith('%') ? (room * parseFloat(v)) / 100 : parseFloat(v)) || 0;
  return { x: place(px, box.width - w), y: place(py, box.height - h), w, h };
}

export class LiveSprite {
  private canvas: HTMLCanvasElement;
  private img: HTMLImageElement;
  private rhythm: Rhythm;
  private base: WebGLTexture | null = null;
  private half: Eye | null = null;
  private closed: Eye | null = null;
  /** The mouth a little open, open, and rounded. */
  private lips: Array<Eye | null> = [];
  /** The picture they are for. */
  private lipsOf = '';
  private spoken: { name: string; lips: ReadonlyArray<Patch | null>; rest: Rim | null } = { name: '', lips: [], rest: null };
  /** The mouth of the picture itself. */
  private rest: Rim | null = null;
  /** How much of each is seen. */
  private mouth = [0, 0, 0];
  /** It speaks, or has only just stopped: then it is drawn in every frame. */
  private talking = false;
  /** Where its own eyes are, in this picture. */
  private eyeRim: Eyes | null = null;
  /** How loud it is. */
  private wide = AS_DRAWN;
  private born = performance.now();
  private last = 0;
  private moved = 0;
  private drawn = '';
  private mask: WebGLTexture | null = null;
  private painted: Body = bodyOf([], 0, 0);
  private shaped: { by: string; motion: Motion; eyes?: Patch['box']; shape: Shape } | null = null;
  private frame = { width: 0, height: 0 };
  /** The picture shown, by name: eyes made for another one are not laid on it. */
  private name = '';
  private ready = '';
  private eyes: { name: string; half?: Patch | null; closed?: Patch | null } = { name: '' };
  private place = '';
  private held = false;
  /** How strongly it moves just now; another strength is come to by and by. */
  private strong: Record<Strength, number> | null = null;
  readonly key: string;
  motion: Motion = {};

  constructor(canvas: HTMLCanvasElement, img: HTMLImageElement, key: string, slot: number) {
    this.canvas = canvas;
    this.img = img;
    this.key = key;
    this.rhythm = rhythmOf(key, slot);
    painter ??= new Painter();
    sprites.add(this);
    if (!ticking) ticking = requestAnimationFrame(tick);
  }
  get moving(): boolean { return !!this.base; }
  private wait(on: boolean): void {
    // A picture that cannot be read has no size when it is taken, and is shown as it is.
    for (const kind of ['load', 'error'] as const) if (on) this.img.addEventListener(kind, this.take, { once: true }); else this.img.removeEventListener(kind, this.take);
  }
  dispose(): void {
    this.wait(false);
    this.hide();
    sprites.delete(this);
  }
  /** Back to the still picture. */
  hide(): void {
    delete this.img.dataset.live;
    // Nothing may be left lying over the still picture.
    this.canvas.width = this.canvas.height = 1;
    for (const t of [this.base, this.mask, this.half?.texture, this.closed?.texture, ...this.lips.map((l) => l?.texture)]) painter?.drop(t);
    this.base = this.mask = this.half = this.closed = this.eyeRim = null;
    this.lips = []; this.lipsOf = ''; this.mouth = [0, 0, 0];
    this.ready = this.drawn = '';
  }
  /** Another picture is in the <img>, or soon will be. What was drawn stays until then. */
  show(name: string): void {
    this.name = name;
    this.wait(false);
    if (this.img.complete) this.take(); else this.wait(true);
  }
  take = (): void => {
    this.wait(false);
    if (!this.img.complete) { if (this.name) this.wait(true); return; }
    // A scene has all its pictures there from the start. Of very many, the ones not seen wait until they are.
    if (this.held && !this.base && [...sprites].filter((s) => s.base).length >= MANY) return;
    const { img } = this, width = img.naturalWidth, height = img.naturalHeight, url = img.src;
    if (!painter?.works || !width || Math.max(width, height) > painter.largest) { this.hide(); return; }
    const made = decoded.get(url)?.done;
    if (made === undefined) {
      // Until then the picture itself is seen, or the one drawn before.
      const { name } = this;
      void warm(url).then(() => { if (sprites.has(this) && this.name === name && img.src === url && img.complete) this.take(); });
      return;
    }
    try {
      const old = this.base;
      this.base = painter.texture(made?.picture ?? img);
      painter.drop(old);
      this.painted = made?.painted ?? paintedOf(img);
      painter.drop(this.mask);
      this.mask = painter.mask(this.painted.mask);
      this.shaped = null;
    } catch { this.hide(); return; }
    this.frame = { width, height };
    this.ready = this.name;
    this.see();
    this.step(performance.now())?.();
  };
  /** One that is not seen is not drawn. Seen again, it is drawn at once, in step with the one before it. */
  hold(on: boolean): void {
    if (this.held === on) return;
    this.held = on;
    if (!on && !this.base && this.name && this.img.complete) this.take();
    if (!on) { this.last = 0; this.step(performance.now())?.(); }
  }
  look(name: string, half: Patch | null, closed: Patch | null): void { this.eyes = { name, half, closed }; this.see(); }
  /** The mouth for a picture, as the shapes are numbered; `rest`: that of the picture itself. */
  talk(name: string, lips: ReadonlyArray<Patch | null>, rest: Rim | null = null): void { this.spoken = { name, lips, rest }; this.see(); }
  private see(): void {
    for (const e of [this.half, this.closed]) painter?.drop(e?.texture);
    this.half = this.closed = this.eyeRim = null;
    // The mouth of the next picture may be known before that picture is there: until then this one goes on speaking.
    if (this.spoken.name === this.ready || this.lipsOf !== this.ready) { for (const l of this.lips) painter?.drop(l?.texture); this.lips = []; this.lipsOf = this.ready; }
    // Another file under the same name looks the same from here.
    this.drawn = '';
    if (!painter?.works) return;
    const load = (p: Patch | null | undefined, asDrawn = false): Eye | null => { const texture = p && painter!.texture(asDrawn ? p.picture : (p.lips ?? p.picture)); return texture ? { texture, box: p.box, rim: asDrawn ? null : p.rim } : null; };
    // Another expression has another mouth; it goes on from where this one is.
    if (this.spoken.name === this.ready && this.spoken.lips[1]) { const plain = this.spoken.lips.some((p) => p && !p.rim); this.lips = this.spoken.lips.map((p) => load(p, plain)); this.rest = this.spoken.rest; }
    if (this.eyes.name !== this.ready) return;
    this.half = load(this.eyes.half); this.closed = load(this.eyes.closed);
    const eyes = this.closed?.box ?? this.half?.box;
    if (this.closed && this.eyes.closed && !this.painted.whole) this.eyeRim = eyesFor(this.img, this.eyes.closed);
    if (eyes) heads.set(this.key, { ratio: this.frame.width / this.frame.height, eyes });
    this.shaped = null;
  }
  /** Not covered by a window it is not in itself. */
  isBeneath(over: Element | null): boolean { return panesOver(over).every((pane) => pane.contains(this.img)); }
  /** Whether something of the figure is painted there, not only its box: many of those lie over each other. */
  isAt({ box: { x, y, w, h }, flip }: Plan, px: number, py: number): boolean {
    const u = (px - x) / w, v = (py - y) / h, { mask, whole } = this.painted;
    if (whole || !(u >= 0 && u < 1 && v >= 0 && v < 1)) return false;
    return mask.data[4 * (Math.floor(v * mask.height) * mask.width + Math.min(mask.width - 1, Math.floor((flip ? 1 - u : u) * mask.width))) + 2] > 0;
  }
  get autoParts(): { chest: Part; hip: Part } { return partsOf(this.painted.rows, ...this.band()); }
  private band(): [number, number] {
    const { shoulder, waist } = this.motion, { top, bottom } = this.painted, from = shoulder ?? top + (bottom - top) * 0.3;
    return [from, Math.max(from + 0.02, waist ?? top + (bottom - top) * 0.62)];
  }
  private shape(): Shape {
    const { frame, painted, motion } = this, aspect = frame.width / frame.height, known = heads.get(this.key);
    const eyes = known && Math.abs(known.ratio - aspect) < 0.02 ? known.eyes : undefined;
    // Asked in every frame; mostly nothing has changed.
    if (this.shaped && this.shaped.motion === motion && this.shaped.eyes === eyes) return this.shaped.shape;
    const by = JSON.stringify([motion.shoulder, motion.waist, motion.chestPart, motion.chestPart2, motion.hipPart, eyes]);
    if (this.shaped?.by === by) Object.assign(this.shaped, { motion, eyes });
    else {
      const body = this.band(), auto = partsOf(painted.rows, ...body), chest2 = motion.chestPart2 ?? null;
      this.shaped = { by, motion, eyes, shape: { body, tall: [painted.top, painted.bottom], ribs: chestOf(painted.rows, ...body), head: headOf(painted, body[0], eyes), chest: motion.chestPart ?? (chest2 ? halves(auto.chest).left : auto.chest), chest2, hip: motion.hipPart ?? auto.hip, near: painted.near, aspect } };
    }
    return this.shaped!.shape;
  }
  /** What is to be done now. Only reads: were it mixed with writing, every figure would have the page laid out anew. */
  plan(now: number): Plan | null {
    const { img, frame } = this;
    if (!this.base || !painter || this.held) return null;
    if (!img.offsetWidth || !img.offsetHeight) return null;
    // These are whole pixels: on its way to another place or size, the figure would tremble beside its picture.
    const css = getComputedStyle(img), laid = css.position === 'absolute', exact = (whole: number, own: string) => { const v = parseFloat(own); return Math.abs(v - whole) <= 0.6 ? v : whole; };
    const width = exact(img.offsetWidth, css.width), height = exact(img.offsetHeight, css.height), atLeft = laid ? exact(img.offsetLeft, `${parseFloat(css.left) + (parseFloat(css.marginLeft) || 0)}`) : img.offsetLeft, atTop = laid ? exact(img.offsetTop, css.top) : img.offsetTop;
    const box = pictureBox({ width, height }, frame, css.objectFit, css.objectPosition);
    // Wherever the picture is moved or enlarged to, about the same point.
    const above = box.h * HEADROOM - box.y, [ox, oy] = css.transformOrigin.split(' ').map(parseFloat);
    const place = [`${atLeft + box.x}px`, `${atTop - above}px`, `${box.w}px`, `${box.h + box.h * HEADROOM}px`, css.transform, `${ox - box.x}px ${oy + above}px`, `${width}px`, `${height}px`].join('|');
    // Pictures may be enlarged on the stage; in steps, since an entrance changes it all the time.
    const seen = img.getBoundingClientRect(), k = seen.height / height, zoom = clamp(Math.ceil((k - 0.05) * 2) / 2, 1, 3);
    const { head, ribs } = this.shape(), { top, bottom } = this.painted, flip = /^matrix(?:3d)?\(\s*-/.test(css.transform), x = seen.left + (flip ? width - box.x - box.w : box.x) * k, y = seen.top + box.y * k, w = box.w * k, h = box.h * k, wide = Math.max(0.12, (ribs?.reach ?? 0.1) * 2.4), across = (n: number) => (flip ? 1 - n : n), axis = across(ribs?.axis ?? head.x);
    const face = { x: x + across(head.x) * w, y: y + head.y * h, left: x + (axis - wide) * w, right: x + (axis + wide) * w, top: y + top * h, bottom: y + bottom * h };
    return { now, place, face, box: { x, y, w, h }, flip, wide: box.w, tall: box.h, fine: Math.max(1, Math.round(Math.min(box.w * devicePixelRatio * zoom, frame.width))) };
  }
  /** The canvas goes with its picture in every frame; what is in it changes slowly, but for the eyes. */
  step(now: number): (() => void) | null {
    const plan = this.plan(now);
    return plan && (() => this.draw(plan));
  }
  /** Where the pointer is from the face, if this character looks at it. */
  private seen({ now, face, flip }: Plan): { x: number; y: number } | null {
    const { look } = this.motion;
    if (look === 'off' || (look === 'all' ? now - pointer.at > ATTENTION_MS || !this.isBeneath(pointer.over) : regarded !== this.key)) return null;
    return { x: (flip ? -1 : 1) * clamp((pointer.x - face.x) / ((face.right - face.left) * 0.6), -1, 1), y: clamp((pointer.y - face.y) / ((face.bottom - face.top) * 0.45), -1, 1) };
  }
  private strengths(seconds: number): Record<Strength, number> {
    const near = held.breath !== null || !this.strong || seconds > 1 ? 1 : 1 - Math.exp(-seconds / 0.4), was = this.strong;
    this.strong = Object.fromEntries(STRENGTHS.map((s) => {
      const to = strengthOf(this.motion, s), from = was?.[s] ?? to, at = from + (to - from) * near;
      return [s, Math.abs(to - at) < 0.004 ? to : at];
    })) as Record<Strength, number>;
    return this.strong;
  }
  /** The mouth the voice asks for just now. A shape there is no picture of is shown by the next best. */
  private speak(seconds: number, air: number): void {
    const { lips, mouth } = this;
    if (!lips[1]) { mouth.fill(0); this.talking = false; return; }
    const says = held.mouth === null ? mouthOf(this.key, strengthOf(this.motion, 'mouth')) : { seen: [1, 2, 3].map((n) => (held.mouth === n ? 1 : 0)), wide: AS_DRAWN }, to = [0, 0, 0];
    says?.seen.forEach((v, i) => { to[lips[i] ? i : 1] += v; });
    // Drawn open as far as that already, a breath would only make it smaller; and where that cannot be told, the face stays as it was drawn.
    const slight = lips[0]?.rim, opens = !!this.rest && !!slight && this.rest.ry <= slight.ry * 0.9, breath = says || !opens ? 0 : Math.min(BREATH_MOUTH_MOST, air * air * BREATH_MOUTH * strengthOf(this.motion, 'mouth'));
    to[0] = Math.max(to[0], breath);
    const near = held.mouth !== null || seconds > 0.25 ? 1 : 1 - Math.exp(-seconds / (says ? LIP_PACE : LIP_REST));
    for (let i = 0; i < 3; i++) { const at = mouth[i] + (to[i] - mouth[i]) * near; mouth[i] = Math.abs(to[i] - at) < 0.004 ? to[i] : at; }
    this.talking = !!says || mouth.some((v, i) => Math.abs(v - (i ? 0 : breath)) > 0.02);
    // Once it has shut, how loud the last word was is forgotten.
    this.wide += ((says ? says.wide : this.talking ? this.wide : AS_DRAWN) - this.wide) * near;
  }
  draw(plan: Plan): void {
    const { now, place, wide, tall, fine } = plan;
    const { img, canvas, frame } = this;
    if (!this.base || !painter) return;
    if (place !== this.place) {
      const [left, y, cw, ch, transform, transformOrigin, across, down] = place.split('|');
      Object.assign(canvas.style, { left, top: y, bottom: 'auto', width: cw, height: ch, transform, transformOrigin });
      // An entrance goes by the size of the picture, not of the canvas, which may reach beyond it.
      canvas.style.setProperty('--cast-w', across); canvas.style.setProperty('--cast-h', down);
      this.place = place;
      this.moved = now;
    }
    // While all make room for another one, a new canvas in every frame would hold them up: one by one, once they stand.
    const live = !!img.dataset.live, has = canvas.width;
    let size = fine;
    if (live && fine !== has && fine < has * 1.3 && (now - this.moved < 200 || fitted === now)) size = has;
    else if (live && fine !== has) fitted = now;

    const t = now / 1000, { blink } = this.motion, { whole } = this.painted;
    const shut = !this.closed || blink === false ? 0 : held.blink ?? this.rhythm.blink(t);
    const talks = !!this.lips[1] && (isSpeaking(this.key) || this.talking);
    if (live && size === has && this.drawn && !shut && !talks && !this.drawn.endsWith('!') && now - this.last < 32) return;
    const since = (now - this.last) / 1000, strong = this.strengths(since), motion = { ...this.motion, ...strong };
    this.last = now;
    const shape = this.shape(), grown = smooth(0, 800, now - this.born); // a new one starts at rest
    const air = whole ? 0 : (held.breath ?? this.rhythm.breath(t)) * grown * strong.breath, lift = air * liftFor(tall), swell = air * swellFor(wide), grow = Math.min(CHEST_SWELL_MOST, air * strong.chest * CHEST_SWELL);
    this.speak(since, air);
    // Held at one moment, they look straight ahead.
    const eye = !this.eyeRim ? null : held.eyeShift ? { x: held.eyeShift[0], y: held.eyeShift[1], by: 1 } : held.breath !== null || !strong.eye ? null : { ...gazeOf(this.key, t), by: EYE_PX * strong.eye };
    const eyeShift = [eye ? (eye.x * eye.by) / EYE_OF : 0, eye ? (eye.y * eye.by) / EYE_OF : 0] as const;
    const pose = whole ? REST : held.pose ? { ...REST, ...held.pose } : held.breath !== null ? REST
      : poiseOf(this.key).at(t, { motion, breath: air, seen: this.seen(plan), chestAt: shape.chest.y, hipAt: shape.hip.y, ...(shape.chest2 ? { chest2At: shape.chest2.y } : {}) });
    const time = held.time ?? t;
    const h = Math.max(1, Math.round(((size * frame.height) / frame.width) * (1 + HEADROOM)));
    const state = `${this.ready}|${size}x${h}|${lift.toFixed(5)},${swell.toFixed(5)},${grow.toFixed(5)},${eyeShift.map((v) => v.toFixed(6))}|${shut.toFixed(3)}|${this.shaped?.by}|${Object.values(pose).map((v) => v.toFixed(5))}|${pose.wind ? time.toFixed(2) : ''}|${!!this.half}${!!this.closed}${this.mouth.map((v) => v.toFixed(3))}${this.wide.toFixed(2)}${shut ? '!' : ''}`;
    if (state === this.drawn && live) return;
    if (canvas.width !== size || canvas.height !== h) { canvas.width = size; canvas.height = h; }
    painter.paint(canvas, { base: this.base, mask: this.mask, half: this.half, closed: this.closed, lips: this.lips, mouth: this.mouth, wide: this.wide, rest: this.rest, shape, pose, time, lift, swell, grow, eyes: this.eyeRim, eyeShift, blink: shut });
    this.drawn = state;
    img.dataset.live = this.ready;
  }
}
type Plan = { now: number; place: string; /** On the screen: the middle of the face, and what is painted around it. */ face: { x: number; y: number; left: number; right: number; top: number; bottom: number }; /** All of the picture, there. */ box: { x: number; y: number; w: number; h: number }; /** Seen in a mirror. */ flip: boolean; wide: number; tall: number; fine: number };
/** The frame in which a canvas has been given its new size. */
let fitted = 0;

/**
 * Pictures taken apart ahead, away from the main thread: a large one takes several frames, and would be
 * needed just when its character enters. The ones used last at the end.
 */
type Decoded = { picture: ImageBitmap; painted: ReturnType<typeof paintedOf> };
const decoded = new Map<string, { task: Promise<void>; done?: Decoded | null }>();
/** So many of them are kept, and so many figures have theirs with the painter before the unseen ones have to wait. */
const KEPT = 10, MANY = 16;
export function warm(url: string): Promise<void> {
  let entry = decoded.get(url);
  if (!entry) {
    const made: { task: Promise<void>; done?: Decoded | null } = { task: Promise.resolve() };
    made.task = fetch(url).then((r) => r.blob()).then(flat).then((picture) => {
      made.done = { picture, painted: paintedOf(picture) };
    }).catch(() => { made.done = null; }).then(() => {
      // Only what is ready makes room, oldest first. Were one given up that is still awaited, it would be asked
      // for again and push out the next, without end.
      decoded.delete(url); decoded.set(url, made);
      const ready = [...decoded].filter(([, d]) => d.done !== undefined);
      for (const [old, { done }] of ready.slice(0, Math.max(0, ready.length - KEPT))) { decoded.delete(old); done?.picture.close(); }
    });
    entry = made;
  }
  decoded.delete(url);
  decoded.set(url, entry);
  return entry.task;
}
/** As WebGL takes it without another conversion. */
const flat = (source: Blob): Promise<ImageBitmap> => createImageBitmap(source, { premultiplyAlpha: 'premultiply' });

/** Where the eyes are, by the picture of them shut; looked for once for both pictures. */
const eyeRims = new WeakMap<Patch, { url: string; eyes: Eyes | null }>();
function eyesFor(img: HTMLImageElement, patch: Patch): Eyes | null {
  const url = img.src, known = eyeRims.get(patch);
  if (known?.url === url) return known.eyes;
  let eyes: Eyes | null = null;
  try {
    // Only what is beneath that picture can differ, and no finer than needed.
    const { box: [x0, y0, x1, y1], picture } = patch, scale = 416 / img.naturalWidth, w = Math.max(1, Math.round((x1 - x0) * img.naturalWidth * scale)), h = Math.max(1, Math.round((y1 - y0) * img.naturalHeight * scale)), c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true })!, from = decoded.get(url)?.done?.picture ?? img;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(from, x0 * img.naturalWidth, y0 * img.naturalHeight, (x1 - x0) * img.naturalWidth, (y1 - y0) * img.naturalHeight, 0, 0, w, h);
    const open = ctx.getImageData(0, 0, w, h).data;
    ctx.drawImage(picture, 0, 0, w, h);
    const shut = ctx.getImageData(0, 0, w, h).data, diff = new Float32Array(w * h);
    for (let i = 0; i < diff.length; i++) diff[i] = (Math.abs(open[4 * i] - shut[4 * i]) + Math.abs(open[4 * i + 1] - shut[4 * i + 1]) + Math.abs(open[4 * i + 2] - shut[4 * i + 2])) / 3;
    const told = eyesOf(diff, w, h), there = (p: Part): Part => ({ x: x0 + p.x * (x1 - x0), y: y0 + p.y * (y1 - y0), rx: p.rx * (x1 - x0), ry: p.ry * (y1 - y0) });
    eyes = told && { L: there(told.L), R: told.R && there(told.R) };
  } catch { /* Then they do not stir. */ }
  eyeRims.set(patch, { url, eyes });
  return eyes;
}

/** What the outline of a picture tells about it. */
function paintedOf(img: HTMLImageElement | ImageBitmap): Body {
  const w = 96, [across, down] = 'naturalWidth' in img ? [img.naturalWidth, img.naturalHeight] : [img.width, img.height], h = Math.max(1, Math.round((w * down) / across)), c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, w, h);
  return bodyOf(ctx.getImageData(0, 0, w, h).data, w, h);
}

/**
 * Whether the eyes made for one picture can be laid on the other: the same pose with another hand, say.
 * `box` is where the eyes are. In doubt they are not: a figure that does not blink is better than one with
 * four eyes.
 */
export async function sameFace(a: Blob, b: Blob, box: Patch['box']): Promise<boolean> {
  const pictures = await Promise.all([createImageBitmap(a), createImageBitmap(b)]);
  try {
    const [p, q] = pictures;
    if (Math.abs(Math.log((p.width * q.height) / (p.height * q.width))) > 0.02) return false;
    const [x0, y0, x1, y1] = [Math.max(0, box[0]), Math.max(0, box[1]), Math.min(1, box[2]), Math.min(1, box[3])];
    if (!(x1 > x0 && y1 > y0)) return false;
    const w = 96, h = Math.max(1, Math.round((w * (y1 - y0) * p.height) / ((x1 - x0) * p.width)));
    const seen = (of: ImageBitmap) => {
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d', { willReadFrequently: true })!;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(of, x0 * of.width, y0 * of.height, (x1 - x0) * of.width, (y1 - y0) * of.height, 0, 0, w, h);
      return ctx.getImageData(0, 0, w, h).data;
    };
    return alike(seen(p), seen(q), w);
  } finally { for (const p of pictures) p.close(); }
}

/** Of two cut-outs of the same size: the same but for a little more or less light. */
export function alike(p: Uint8ClampedArray, q: Uint8ClampedArray, width: number): boolean {
  let mine = 0, theirs = 0, painted = 0;
  for (let i = 0; i < p.length; i += 4) {
    if (p[i + 3] > 8 || q[i + 3] > 8) painted++;
    if (p[i + 3] < 200 || q[i + 3] < 200) continue;
    mine += p[i] + p[i + 1] + p[i + 2]; theirs += q[i] + q[i + 1] + q[i + 2];
  }
  if (!painted) return false;
  // More than this is another picture.
  const light = mine && theirs ? clamp(mine / theirs, 0.88, 1.14) : 1, SIDE = 8;
  const blocks = new Uint16Array(Math.ceil(width / SIDE) * Math.ceil(p.length / 4 / width / SIDE));
  let off = 0;
  for (let i = 0, n = 0; i < p.length; i += 4, n++) {
    const pa = p[i + 3], qa = q[i + 3];
    let most = Math.abs(pa - qa); off += most;
    for (let c = 0; c < 3; c++) { const d = Math.abs(p[i + c] * pa - Math.min(255, q[i + c] * light) * qa) / 255; off += d; most = Math.max(most, d); }
    // An eye that has moved is a small part of the whole, but changes all of its own place.
    if (most > 40 && ++blocks[Math.floor(n / width / SIDE) * Math.ceil(width / SIDE) + Math.floor((n % width) / SIDE)] > 14) return false;
  }
  return off / (painted * 4) < 6;
}

/** The painted part of a picture, with a clear edge around it. */
/** Looks for the mouth in a piece of a picture, `width` by `height`. `open`: where it is when open, for one that may be shut. */
function rimOf(paint: (ctx: CanvasRenderingContext2D, w: number, h: number) => void, { width, height }: ImageBitmap, [left, top, right, bottom]: Patch['box'], open?: Rim): Rim | null {
  // No finer than needed: a large picture would take a while.
  const scale = Math.min(1, 112 / Math.max(width, height)), w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale)), c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.imageSmoothingQuality = 'high';
  paint(ctx, w, h);
  const kx = (right - left) / w, ky = (bottom - top) / h, { data } = ctx.getImageData(0, 0, w, h);
  const rim = open ? restIn(data, w, h, { x: (open.x - left) / kx, y: (open.y - top) / ky, rx: open.rx / ky, ry: open.ry / ky, turn: open.turn }) : mouthIn(data, w, h);
  return rim && { x: left + rim.x * kx, y: top + rim.y * ky, rx: rim.rx * ky, ry: rim.ry * ky, turn: rim.turn };
}
/** To be stretched it needs its colours apart from how much of it is seen: multiplied, as all others are, they would be lost where it is clear. */
function spread(picture: ImageBitmap): Pixels {
  const { width, height } = picture, c = document.createElement('canvas');
  c.width = width; c.height = height;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(picture, 0, 0);
  return { width, height, data: edgeless(ctx.getImageData(0, 0, width, height).data, width, height) };
}
/** The mouth of a figure as it stands, where `lip` goes. `face`: laid over the figure. */
export async function restOf(blob: Blob, { picture, box, rim }: Patch, face?: Blob): Promise<Rim | null> {
  if (!rim) return null;
  const [x0, y0, x1, y1] = box, made = await Promise.allSettled([blob, ...(face ? [face] : [])].map((b) => createImageBitmap(b)));
  const layers = made.flatMap((m) => (m.status === 'fulfilled' ? [m.value] : []));
  try {
    if (layers.length < made.length) return null;
    return rimOf((ctx, w, h) => {
      for (const l of layers) ctx.drawImage(l, x0 * l.width, y0 * l.height, (x1 - x0) * l.width, (y1 - y0) * l.height, 0, 0, w, h);
      ctx.globalCompositeOperation = 'destination-in'; ctx.drawImage(picture, 0, 0, w, h);
    }, picture, box, rim);
  } finally { for (const l of layers) l.close(); }
}
/** By way of a canvas: Firefox (162) hands a bitmap cut from a bitmap to WebGL uncut, and the whole picture was squeezed into the place of the eyes. */
async function cutOut(picture: ImageBitmap, x: number, y: number, width: number, height: number): Promise<ImageBitmap | null> {
  const c = document.createElement('canvas');
  c.width = width; c.height = height;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(picture, -x, -y);
  return createImageBitmap(c, { premultiplyAlpha: 'premultiply' });
}
/** Of the width of the figure's picture; those made for a mouth take up an eighth. */
const MOUTH_MOST = 0.3;
/** `mouth`: also where the mouth in it is. */
export async function patchOf(blob: Blob, mouth = false): Promise<Patch | null> {
  const picture = await flat(blob);
  try {
    // Where it is painted is looked up in a small copy; reading all of it would take several frames.
    const { width, height } = picture, w = Math.ceil(width / 8), h = Math.ceil(height / 8), c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(picture, 0, 0, width / 8, height / 8);
    const { data } = ctx.getImageData(0, 0, w, h);
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0, i = 3; y < h; y++) for (let x = 0; x < w; x++, i += 4) if (data[i] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; y1 = y; }
    if (x1 < 0) return null;
    // As wide as a head, with hair and all: what stands out from it is not the mouth, and nothing of it may be stretched.
    const head = ((x1 + 1 - x0) * 8) / width > MOUTH_MOST;
    // One step more on every side: also the clear edge around it.
    x0 = (x0 - 1) * 8; y0 = (y0 - 1) * 8; x1 = (x1 + 2) * 8; y1 = (y1 + 2) * 8;
    const box: Patch['box'] = [x0 / width, y0 / height, x1 / width, y1 / height], cut = await cutOut(picture, x0, y0, x1 - x0, y1 - y0);
    if (!cut) return null;
    const rim = mouth && !head ? rimOf((g, w2, h2) => { g.drawImage(cut, 0, 0, w2, h2); }, cut, box) : null;
    return { picture: cut, box, ...(mouth ? { rim } : {}), ...(rim ? { lips: spread(cut) } : {}) };
  } finally {
    picture.close();
  }
}
