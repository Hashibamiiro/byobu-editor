import type { ActStageItem, FufVars, PortraitStageItem } from '../../types/fuf';

export {OPENING_CG,OPENING_META,RANK_ROBE_IMG} from './catalog';
export function nonEmpty(val: unknown): val is string {
  return val !== undefined && val !== null && val !== '' && val !== 'null';
}

export function getVar(vars: FufVars, key: string, fallback = ''): string {
  const val = vars[key];
  if (!nonEmpty(val)) return fallback;
  return String(val);
}

export function parseDefaultVars(raw?: string): FufVars {
  const map: FufVars = {};
  if (!raw) return map;
  // RisuAI exports defaultVariables either newline-separated or as one
  // space-separated line. Values in the latter form do not contain spaces.
  const text = String(raw).trim();
  const entries = text.includes('\n')
    ? text.split(/\r?\n/)
    : text.split(/\s+(?=[A-Za-z0-9_.-]+=)/);
  for (const entry of entries) {
    const eq = entry.indexOf('=');
    if (eq > 0) {
      const k = entry.slice(0, eq).trim();
      const v = entry.slice(eq + 1).trim();
      map[k] = v;
    }
  }
  return map;
}

export function mergeVars(
  defaultVariables?: string,
  scriptstate?: Record<string, string | number | boolean | null>,
): FufVars {
  const vars = parseDefaultVars(defaultVariables);
  if (scriptstate) {
    for (const [k, val] of Object.entries(scriptstate)) {
      const cleanKey = k.startsWith('$') ? k.slice(1) : k;
      vars[cleanKey] = val === null || val === undefined ? '' : String(val);
    }
  }
  return vars;
}

export function clampCropX(n: number | string): number {
  const num = typeof n === 'number' ? n : parseInt(n, 10);
  if (Number.isNaN(num)) return 50;
  return Math.max(0, Math.min(100, num));
}

export function normalizeCropKey(assetName: string): string {
  if (!nonEmpty(assetName)) return '';
  return String(assetName).replace(/_standing$/, '');
}

export function getEffectiveCropX(
  vars: FufVars,
  slot: number,
  customCropX: Record<string, number>,
): string {
  const assetName = getVar(vars, `fuf_s${slot}`);
  const ckey = normalizeCropKey(assetName);
  if (ckey && Object.prototype.hasOwnProperty.call(customCropX, ckey)) {
    return String(clampCropX(customCropX[ckey]));
  }
  return getVar(vars, `fuf_sfx${slot}`, '50');
}

export function formatCropXCss(fx: string): string {
  const s = String(fx || '50').trim();
  return s === '50' ? '50.05%' : `${s}%`;
}

export function useOpeningCg(vars: FufVars): boolean {
  return getVar(vars, 'fuf_markat', '-1') === '-1' && !nonEmpty(getVar(vars, 'fuf_s1'));
}

export function parseGselIndex(gsel: string): number {
  const m = /^g([1-8])$/.exec(String(gsel || ''));
  return m ? parseInt(m[1], 10) : 0;
}

export function parsePortraitStages(
  vars: FufVars,
  slot: number,
): { items: PortraitStageItem[]; defaultAsset: string } {
  const raw = getVar(vars, `fuf_cp${slot}`);
  const items: PortraitStageItem[] = [];
  if (nonEmpty(raw)) {
    for (const part of raw.split('|')) {
      const eq = part.indexOf('=');
      if (eq > 0) {
        const lbl = part.slice(0, eq);
        const ast = part.slice(eq + 1);
        if (nonEmpty(lbl) && nonEmpty(ast)) {
          items.push({ label: lbl, asset: ast, isBonus: lbl.startsWith('事後') });
        }
      }
    }
  }
  if (items.length === 0) {
    const fb = getVar(vars, `fuf_s${slot}`);
    if (nonEmpty(fb)) {
      items.push({ label: '通常立ち絵', asset: fb, isBonus: false });
    }
  }
  let defAsset = '';
  for (const item of items) {
    if (!item.isBonus) defAsset = item.asset;
  }
  if (!defAsset && items.length > 0) defAsset = items[0].asset;
  return { items, defaultAsset: defAsset };
}

export function parseActStages(
  vars: FufVars,
  slot: number,
): { actLabel: string; items: ActStageItem[]; defaultAsset: string } {
  const raw = getVar(vars, `fuf_ca${slot}`);
  if (!nonEmpty(raw)) return { actLabel: '', items: [], defaultAsset: '' };
  const sep = raw.indexOf('::');
  const actLabel = sep >= 0 ? raw.slice(0, sep) : '場面';
  const rest = sep >= 0 ? raw.slice(sep + 2) : raw;
  const items: ActStageItem[] = [];
  for (const part of rest.split('|')) {
    const eq = part.indexOf('=');
    if (eq > 0) {
      const lbl = part.slice(0, eq);
      const ast = part.slice(eq + 1);
      if (nonEmpty(lbl) && nonEmpty(ast)) {
        items.push({ label: lbl, asset: ast });
      }
    }
  }
  const defaultAsset = items.length > 0 ? items[items.length - 1].asset : '';
  return { actLabel, items, defaultAsset };
}