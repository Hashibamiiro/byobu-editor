/**
 * NovelAI PNG Metadata Parser & Character Appearance Splicer (Phase 4.2b).
 *
 * Pure, DOM-independent TypeScript port of `nai-inject.user.js` v0.7.0 CORE:
 * - Reads PNG `tEXt` / `iTXt` chunks safely (bounded to 1MB Comment limit, stops at IDAT/IEND).
 * - Parses NovelAI `Comment` JSON (`v4_prompt` / `v4_negative_prompt` / legacy `prompt`).
 * - Splits character prompts into appearance vs. state/pose tags (quote rule, dictionary rule,
 *   or manual `splitAt` boundary adjustment).
 * - Splices extracted appearance either automatically (preserving state tags) or before a
 *   textarea cursor offset (`spliceBeforeCursor`).
 */

export const MAX_NAI_COMMENT_BYTES = 1024 * 1024; // 1MB guard against oversized PNG chunks

export const STATE_TAGS: ReadonlyArray<string> = (
  'standing|sitting|kneeling|lying|on back|on stomach|on side|on top|bent over|squatting|crouching|' +
  'leaning forward|leaning back|walking|running|floating|spread legs|crossed legs|legs up|legs apart|' +
  'arms up|arms behind back|arms at sides|arms crossed|hands on hips|hands on thighs|hands on own hips|' +
  'hand on own chest|hands on own face|holding|hug|hugging|kiss|french kiss|fellatio|oral|sex|missionary|' +
  'doggystyle|cowgirl|paizuri|handjob|masturbation|fingering|penetration|penis|cum|cum on body|cum on face|' +
  'cum on hair|cum drip|cum dump|cum in pussy|after sex|saliva|saliva trail|sweat|sweating|steaming body|' +
  'blush|smile|open mouth|closed eyes|half-closed eyes|looking at viewer|looking at another|looking up|' +
  'looking down|looking back|looking away|tears|crying|angry|surprised|expressionless|exhausted|defeated|' +
  'heavy breathing|breathing heavily|panting|moaning|messy hair|disheveled clothes|clothes aside|lift skirt|' +
  'skirt lift|shirt lift|clothes lift|undressed|nude|naked|topless|bottomless|undressing|clothed sex|' +
  'torogao|ahegao|female orgasm|female ejaculation|orgasm|between boys|multiple boys|pov|from behind|' +
  'from side|from above|from below|front view|side view|back view|dutch angle|solo|solo focus|cowboy shot|' +
  'full body|upper body|lower body|portrait|close-up|grabbing another\'s hips|arm over partner|' +
  'head between legs|holding hands|arm around waist|tongue out|arched back|head tilt|trembling|shivering|' +
  'satisfied|aroused|embarrassed|shy|sleepy'
).split('|');

export function normTag(t: unknown): string {
  let s = String(t ?? '').trim().toLowerCase();
  s = s.replace(/^[-+]?\d+(\.\d+)?::/, '');
  s = s.replace(/::+$/, '');
  return s.trim();
}

const STATE_SET = new Set<string>(STATE_TAGS.map((t) => normTag(t)));

export type NaiCenter = { x: number; y: number };

export type NaiCharPrompt = {
  i: number;
  positive: string;
  negative: string;
  centers: NaiCenter[];
};

export type NaiParsedSettings = {
  width?: number;
  height?: number;
  steps?: number;
  scale?: number;
  cfgRescale?: number;
  sampler?: string;
  seed?: number;
  useCoords?: boolean;
};

export type NaiParseResult =
  | {
      ok: true;
      base: string;
      negativeBase: string;
      chars: NaiCharPrompt[];
      settings: NaiParsedSettings;
      raw: Record<string, unknown>;
    }
  | {
      ok: false;
      error: string;
    };

export type AppearanceSplit = {
  tags: string[] | null;
  appearance: string;
  state: string;
  rule: 'quote' | 'dict' | 'none' | 'manual';
  cutIndex: number;
};

export type SpliceResult =
  | {
      ok: true;
      text: string;
      appearance: string;
      state: string;
      rule: AppearanceSplit['rule'];
    }
  | {
      ok: false;
      error: string;
    };

function toUint8Array(input: ArrayBuffer | Uint8Array): Uint8Array {
  return input instanceof Uint8Array ? input : new Uint8Array(input);
}

/**
 * Read PNG `tEXt` and uncompressed `iTXt` chunks (stops at `IDAT` or `IEND`).
 * Returns `null` if input does not have a valid PNG signature.
 */
export function readPngTextChunks(input: ArrayBuffer | Uint8Array): Record<string, string> | null {
  const bytes = toUint8Array(input);
  if (bytes.byteLength < 8) return null;
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== sig[i]) return null;
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const dec = new TextDecoder('utf-8');
  const lat = new TextDecoder('latin1');
  const out: Record<string, string> = Object.create(null);
  let off = 8;

  while (off + 8 <= dv.byteLength) {
    const len = dv.getUint32(off);
    const type = lat.decode(bytes.subarray(off + 4, off + 8));
    if (type === 'IDAT' || type === 'IEND') break;
    if (off + 12 + len > dv.byteLength) break;

    if (len <= MAX_NAI_COMMENT_BYTES) {
      if (type === 'tEXt') {
        const data = bytes.subarray(off + 8, off + 8 + len);
        let z = data.indexOf(0);
        if (z < 0) z = data.length;
        const key = lat.decode(data.subarray(0, z));
        out[key] = dec.decode(data.subarray(z + 1));
      } else if (type === 'iTXt') {
        const d2 = bytes.subarray(off + 8, off + 8 + len);
        const z2 = d2.indexOf(0);
        if (z2 > 0 && z2 + 3 <= d2.length) {
          const key2 = lat.decode(d2.subarray(0, z2));
          const comp = d2[z2 + 1];
          let rest = d2.subarray(z2 + 3);
          const q = rest.indexOf(0);
          if (q >= 0) rest = rest.subarray(q + 1);
          const q2 = rest.indexOf(0);
          if (q2 >= 0) rest = rest.subarray(q2 + 1);
          if (comp === 0 && out[key2] === undefined) {
            out[key2] = dec.decode(rest);
          }
        }
      }
    }
    off += 12 + len;
  }
  return out;
}

export function parseNaiPng(input: ArrayBuffer | Uint8Array): NaiParseResult {
  const ch = readPngTextChunks(input);
  if (!ch) return { ok: false, error: 'PNGファイルじゃないみたい' };
  if (!ch.Comment) return { ok: false, error: 'Commentチャンクが無い（NovelAI製のPNGじゃない？）' };
  if (ch.Comment.length > MAX_NAI_COMMENT_BYTES) {
    return { ok: false, error: 'Commentチャンクが大きすぎます（上限 1MB）' };
  }
  let j: any;
  try {
    j = JSON.parse(ch.Comment);
  } catch {
    return { ok: false, error: 'CommentがJSONとして読めない' };
  }
  if (!j || typeof j !== 'object' || Array.isArray(j)) {
    return { ok: false, error: 'CommentがJSONオブジェクトではありません' };
  }
  const cap = (j.v4_prompt && j.v4_prompt.caption) || {};
  const ncap = (j.v4_negative_prompt && j.v4_negative_prompt.caption) || {};
  const pos: any[] = Array.isArray(cap.char_captions) ? cap.char_captions : [];
  const neg: any[] = Array.isArray(ncap.char_captions) ? ncap.char_captions : [];
  const chars: NaiCharPrompt[] = pos.map((c, i) => ({
    i,
    positive: typeof c?.char_caption === 'string' ? c.char_caption : '',
    negative: typeof neg[i]?.char_caption === 'string' ? neg[i].char_caption : '',
    centers: Array.isArray(c?.centers)
      ? c.centers
          .filter((pt: any) => pt && typeof pt.x === 'number' && typeof pt.y === 'number')
          .map((pt: any) => ({ x: pt.x, y: pt.y }))
      : [],
  }));
  const base =
    typeof cap.base_caption === 'string'
      ? cap.base_caption
      : typeof j.prompt === 'string'
        ? j.prompt
        : '';
  const negativeBase =
    typeof ncap.base_caption === 'string'
      ? ncap.base_caption
      : typeof j.uc === 'string'
        ? j.uc
        : '';
  const numOrUndef = (v: unknown): number | undefined =>
    typeof v === 'number' && Number.isFinite(v) ? v : undefined;
  const settings: NaiParsedSettings = {
    ...(numOrUndef(j.width) !== undefined ? { width: numOrUndef(j.width) } : {}),
    ...(numOrUndef(j.height) !== undefined ? { height: numOrUndef(j.height) } : {}),
    ...(numOrUndef(j.steps) !== undefined ? { steps: numOrUndef(j.steps) } : {}),
    ...(numOrUndef(j.scale) !== undefined ? { scale: numOrUndef(j.scale) } : {}),
    ...(numOrUndef(j.cfg_rescale) !== undefined ? { cfgRescale: numOrUndef(j.cfg_rescale) } : {}),
    ...(typeof j.sampler === 'string' && j.sampler.trim() ? { sampler: j.sampler.trim() } : {}),
    ...(numOrUndef(j.seed) !== undefined ? { seed: numOrUndef(j.seed) } : {}),
    ...(typeof j.v4_prompt?.use_coords === 'boolean' ? { useCoords: j.v4_prompt.use_coords } : {}),
  };
  return { ok: true, base, negativeBase, chars, settings, raw: j };
}

export function tagList(s: unknown): string[] {
  return String(s ?? '')
    .split(/[,\n]/)
    .map((x) => x.trim())
    .filter(Boolean);
}

export function splitAppearance(text: unknown): AppearanceSplit {
  const t = String(text ?? '').trim();
  const q = t.match(/^"([\s\S]*?)"\s*,?\s*/);
  if (q) {
    return {
      tags: null,
      appearance: q[1].trim().replace(/,\s*$/, ''),
      state: t.slice(q[0].length).trim(),
      rule: 'quote',
      cutIndex: -1,
    };
  }
  const tags = tagList(t);
  let idx = -1;
  for (let i = 0; i < tags.length; i++) {
    if (STATE_SET.has(normTag(tags[i]))) {
      idx = i;
      break;
    }
  }
  if (idx < 0) {
    return { tags, appearance: t, state: '', rule: 'none', cutIndex: tags.length };
  }
  return {
    tags,
    appearance: tags.slice(0, idx).join(', '),
    state: tags.slice(idx).join(', '),
    rule: 'dict',
    cutIndex: idx,
  };
}

export function splitAt(tags: ReadonlyArray<string>, cutIndex: number): AppearanceSplit {
  const arr = Array.from(tags);
  const i = Math.max(0, Math.min(arr.length, cutIndex));
  return {
    tags: arr,
    appearance: arr.slice(0, i).join(', '),
    state: arr.slice(i).join(', '),
    rule: 'manual',
    cutIndex: i,
  };
}

export function appearanceCore(s: unknown): { text: string; hadComma: boolean } {
  const raw = String(s ?? '').trim().replace(/^"+/, '').replace(/"+$/, '').trim();
  const hadComma = /,\s*$/.test(raw);
  return { text: raw.replace(/,\s*$/, '').trim(), hadComma };
}

export function cleanAppearance(s: unknown): string {
  return appearanceCore(s).text;
}

export function composeHead(
  sourceAppearance: string,
  quote: boolean,
): { head: string; hadComma: boolean } | null {
  const c = appearanceCore(sourceAppearance);
  if (!c.text) return null;
  const body = c.text + (c.hadComma ? ',' : '');
  return { head: quote ? `"${body}"` : body, hadComma: c.hadComma };
}

export function headWithSep(head: string, tail: string, hadComma: boolean): string {
  if (!tail || !tail.trim()) return head;
  if (/^\s*,/.test(tail)) return hadComma ? head.replace(/,\s*("?)$/, '$1') : head;
  return head + (hadComma ? ' ' : ',');
}

export function joinHead(head: string, tail: string, hadComma: boolean): string {
  return headWithSep(head, tail, hadComma) + (tail || '');
}

export function buildSpliced(
  targetSplit: AppearanceSplit,
  sourceAppearance: string,
  opts: { quote?: boolean; keepState?: boolean; keepTrailingComma?: boolean } = {},
): SpliceResult {
  const h = composeHead(sourceAppearance, !!opts.quote);
  if (!h) return { ok: false, error: '差し込む外見が空' };
  const state = opts.keepState ? String(targetSplit.state || '').trim() : '';
  let out = h.head + (state ? (h.hadComma ? ' ' : ', ') + state : '');
  if (opts.keepTrailingComma && !/,\s*$/.test(out)) out += ',';
  return {
    ok: true,
    text: out,
    appearance: targetSplit.appearance,
    state: targetSplit.state,
    rule: targetSplit.rule,
  };
}

/**
 * Replace everything BEFORE `cursorOffset` in `targetText` with `sourceAppearance`,
 * preserving the text after the cursor (matches the userscript's cursor-prefix replacement).
 */
export function spliceBeforeCursor(
  targetText: string,
  cursorOffset: number,
  sourceAppearance: string,
  opts: { quote?: boolean } = {},
): { ok: true; text: string; newCursor: number } | { ok: false; error: string } {
  const h = composeHead(sourceAppearance, !!opts.quote);
  if (!h) return { ok: false, error: '差し込む外見が空' };
  const clamped = Math.max(0, Math.min(targetText.length, Math.trunc(cursorOffset)));
  const tail = targetText.slice(clamped);
  const prefix = headWithSep(h.head, tail, h.hadComma);
  return {
    ok: true,
    text: prefix + tail,
    newCursor: prefix.length,
  };
}
