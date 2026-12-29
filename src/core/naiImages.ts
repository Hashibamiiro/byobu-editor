/**
 * Pictures that go to NovelAI with a prompt: one to be drawn over (img2img) and those to be
 * followed (Precise Reference). They are prepared the way the web client of NovelAI does it.
 */
export type NaiReferenceKind = 'character&style' | 'character' | 'style' | 'costume';
export type NaiReference = {
  blob: Blob;
  kind: NaiReferenceKind;
  /** V5 only: whether what the character wears is followed, too. */
  sameOutfit: boolean;
  strength: number;
  /** V4.5 only. */
  fidelity: number;
};
export type NaiPrepared = { base64: string; kind: NaiReferenceKind; sameOutfit: boolean; strength: number; fidelity: number };

export const MAX_NAI_REFERENCES = 4;
/** For every reference and every picture made, also with Opus. */
export const NAI_REFERENCE_ANLAS = 5;
export const NAI_ECONOMY_STEPS = 14;

const MEDIUM = 'nai-diffusion-5-full-medium', FULL = 'nai-diffusion-5-full';
const id = (model: string) => model.trim().toLowerCase();

/** Only V5 Full has a lighter model beside it. */
export const hasNaiEconomy = (model: string): boolean => id(model) === FULL || id(model) === MEDIUM;
/** 'v5' and 'v4.5' take references in different ways, and all others none. */
export function naiReferenceSupport(model: string): 'v5' | 'v4.5' | null {
  if (hasNaiEconomy(model) || id(model) === 'nai-diffusion-5-curated') return 'v5';
  return /^nai-diffusion-4-5-(full|curated)$/.test(id(model)) ? 'v4.5' : null;
}
/** The lighter model takes no references, so with them the full one is used. */
export function naiRequestModel(model: string, economy: boolean, references: number): string {
  if (!hasNaiEconomy(model)) return model.trim();
  return economy && !references ? MEDIUM : FULL;
}
export const isNaiEconomy = (model: string): boolean => id(model) === MEDIUM;

/** What the size of a picture made from this one should be: its shape, about one megapixel at most. */
export function naiSizeFor(width: number, height: number): string {
  if (!(width > 0) || !(height > 0)) return '832x1216';
  let best = { w: 832, h: 1216, off: Infinity };
  for (let w = 512; w <= 1600; w += 64) for (let h = 512; h <= 1600; h += 64) {
    if (w * h > 1024 * 1024) continue;
    // The shape first; of two alike the larger, unless the picture itself is smaller.
    const shape = Math.abs(Math.log((w / h) / (width / height)));
    const want = Math.min(1024 * 1024, width * height);
    const off = shape * 8 + Math.abs(Math.log((w * h) / want));
    if (off < best.off) best = { w, h, off };
  }
  return `${best.w}x${best.h}`;
}

const DIRECTOR_SIZES = [[1024, 1536], [1536, 1024], [1472, 1472]] as const;
/** For every height from 4096 to 1024 the widest within a megapixel, and the same lying down. */
const BUCKETS: ReadonlyArray<readonly [number, number]> = (() => {
  const tall: Array<[number, number]> = [];
  for (let h = 4096; h >= 1024; h -= 64) tall.push([Math.floor(1048576 / (h * 64)) * 64, h]);
  return [...tall, ...tall.slice(0, -1).reverse().map(([w, h]): [number, number] => [h, w])];
})();

export type Placed = { width: number; height: number; x: number; y: number; w: number; h: number };
/** V4.5: the whole picture on black. V5: cut to the nearest shape. */
export function naiReferencePlace(width: number, height: number, support: 'v5' | 'v4.5'): Placed {
  const aspect = width / height;
  const near = (list: ReadonlyArray<readonly [number, number]>, off: (a: number) => number) =>
    list.reduce((a, b) => (off(b[0] / b[1]) < off(a[0] / a[1]) ? b : a));
  const [W, H] = support === 'v5'
    ? near(BUCKETS, (a) => Math.abs(Math.log(aspect) - Math.log(a)))
    : near(DIRECTOR_SIZES, (a) => Math.abs(a - aspect));
  return place(width, height, W, H, support === 'v5');
}
function place(width: number, height: number, W: number, H: number, cover: boolean): Placed {
  const k = (cover ? Math.max : Math.min)(W / width, H / height);
  const w = Math.max(1, Math.round(width * k)), h = Math.max(1, Math.round(height * k));
  return { width: W, height: H, x: Math.round((W - w) / 2), y: Math.round((H - h) / 2), w, h };
}

async function draw(blob: Blob, at: (width: number, height: number) => Placed, ground: string | null): Promise<string> {
  const picture = await createImageBitmap(blob);
  try {
    const p = at(picture.width, picture.height), canvas = document.createElement('canvas');
    canvas.width = p.width; canvas.height = p.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw Error('画像を準備できませんでした。');
    if (ground) { ctx.fillStyle = ground; ctx.fillRect(0, 0, p.width, p.height); }
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(picture, p.x, p.y, p.w, p.h);
    const url = canvas.toDataURL('image/png');
    return url.slice(url.indexOf(',') + 1);
  } finally {
    picture.close();
  }
}
/** The picture to be drawn over, cut to the size asked for. What is transparent turns white unless it is to stay so. */
export const naiSourceBase64 = (blob: Blob, width: number, height: number, transparent: boolean): Promise<string> =>
  draw(blob, (w, h) => place(w, h, width, height, true), transparent ? null : '#fff');

export async function prepareNaiReferences(list: ReadonlyArray<NaiReference>, model: string): Promise<NaiPrepared[]> {
  const support = naiReferenceSupport(model);
  if (!list.length) return [];
  if (!support) throw Error('このモデルでは精密画像参照を使えません。V4.5またはV5のモデルを選んでください。');
  const out: NaiPrepared[] = [];
  for (const r of list.slice(0, MAX_NAI_REFERENCES)) {
    out.push({ ...r, base64: await draw(r.blob, (w, h) => naiReferencePlace(w, h, support), support === 'v5' ? null : '#000') });
  }
  return out;
}

const round = (n: number, min: number, max: number) => Math.round(Math.max(min, Math.min(max, n)) * 100) / 100;
/** The five lists of a request, all of one length. */
export function naiReferenceFields(list: ReadonlyArray<NaiPrepared>, model: string): Record<string, unknown> {
  const support = naiReferenceSupport(model);
  // V4.5 knows no reference for an outfit.
  const used = support ? list.filter((r) => support === 'v5' || r.kind !== 'costume') : [];
  if (!used.length) return {};
  const name = (r: NaiPrepared) => (support !== 'v5' ? r.kind
    : r.kind === 'character' && r.sameOutfit ? 'character_mainoutfit'
      : r.kind === 'character&style' && !r.sameOutfit ? 'character&style_anyoutfit' : r.kind);
  return {
    director_reference_images: used.map((r) => r.base64),
    director_reference_descriptions: used.map((r) => ({ caption: { base_caption: name(r), char_captions: [] }, legacy_uc: false })),
    director_reference_information_extracted: used.map(() => 1),
    director_reference_strength_values: used.map((r) => round(r.strength, 0, support === 'v5' ? 5 : 1)),
    director_reference_secondary_strength_values: used.map((r) => (support === 'v5' ? 0 : round(1 - r.fidelity, 0, 1))),
  };
}
