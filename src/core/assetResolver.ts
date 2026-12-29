import { db } from '../db/database';
import { nonEmpty } from './varParser';
import { facePartBases, isFacePart, layFace, lipState } from './faceParts';
import { patchOf, restOf, sameFace, type Patch } from './liveSprite';

const VARIANT_SUFFIXES = ['_01', '_02', '_03', '_04', '_05', '_06'];

function hashStr(s: string): string {
  let h = 2166136261;
  const str = String(s || '');
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}


export interface ResolvedAsset {
  url: string;
  exact: boolean;
  missingName: string;
}

export class AssetResolver {
  revision = 0;
  private listeners = new Set<() => void>();
  private epoch = 0;
  private generation = new Map<string, number>();
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  private changed(): void {
    this.bases.clear();
    this.fits.clear();
    this.rests = new WeakMap();
    this.revision++;
    for (const listener of [...this.listeners]) listener();
  }
  private bump(name: string): void {
    this.generation.set(name, (this.generation.get(name) ?? 0) + 1);
  }
  /** Eyes, cut out and ready to be drawn; the ones used last at the end. */
  private patches = new Map<string, Promise<Patch | null>>();
  loadPatch(name: string): Promise<Patch | null> {
    const cid = this.cartridgeId;
    const made: Promise<Patch | null> = this.patches.get(name) ?? db.assets.get([cid, name]).then((rec) => {
      if (rec) return patchOf(rec.blob, !!lipState(name));
      // It may come back.
      if (this.patches.get(name) === made) this.patches.delete(name);
      return null;
    });
    this.patches.delete(name);
    this.patches.set(name, made);
    made.catch(() => { if (this.patches.get(name) === made) this.patches.delete(name); });
    if (this.patches.size > 48) this.patches.delete(this.patches.keys().next().value!);
    return made;
  }
  /** A picture as it is shown: a face together with what is below it. */
  async pictureOf(name: string): Promise<Blob | null> {
    const cid = this.cartridgeId, base = this.baseOf(name);
    const [rec, under] = await Promise.all([db.assets.get([cid, name]), base ? db.assets.get([cid, base]) : undefined]);
    return !rec ? null : under ? layFace(under.blob, rec.blob) : rec.blob;
  }
  /** Whether the eyes made for one of these fit the other, by where the face is. */
  sameFace(name: string, other: string, box: Patch['box']): Promise<boolean> {
    const key = [this.cartridgeId, name, other, ...box].join('\n');
    let fit = this.fits.get(key);
    if (!fit) {
      fit = Promise.all([this.pictureOf(name), this.pictureOf(other)]).then(([a, b]) => !!a && !!b && sameFace(a, b, box));
      this.fits.set(key, fit);
      fit.catch(() => { this.fits.delete(key); });
    }
    return fit;
  }
  private fits = new Map<string, Promise<boolean>>();
  /** Where the mouth of a picture is as it stands; `lip`: that of an open one that goes there. */
  mouthAtRest(name: string, lip: Patch | null | undefined): Promise<Patch['rim']> {
    if (!lip?.rim) return Promise.resolve(null);
    // By the mouth itself: another one may be cut out at the very same place.
    let known = this.rests.get(lip);
    if (!known) this.rests.set(lip, known = new Map());
    let rest = known.get(name);
    if (!rest) {
      // A face is not laid on the whole figure for this: only the place of the mouth is looked at.
      const cid = this.cartridgeId, base = this.baseOf(name);
      rest = Promise.all([db.assets.get([cid, name]), base ? db.assets.get([cid, base]) : undefined])
        .then(([rec, under]) => { if (!rec) throw Error(name); return under ? restOf(under.blob, lip, rec.blob) : restOf(rec.blob, lip); })
        // It may come back.
        .catch(() => { known.delete(name); return null; });
      known.set(name, rest);
    }
    return rest;
  }
  private rests = new WeakMap<Patch, Map<string, Promise<Patch['rim']>>>();
  /** What a picture is laid over just now; empty for one that is whole. */
  under(name: string): string { return this.baseOf(name); }
  private revokeUrl(name: string): void {
    this.patches.delete(name);
    const url = this.urlCache.get(name);
    if (url) {
      try { URL.revokeObjectURL(url); } catch { /* already revoked */ }
      this.urlCache.delete(name);
    }
    this.bump(name);
    this.laid.delete(name);
    // A face is shown together with the picture under it, also one that is just being made.
    for (const [face, base] of [...this.laid]) if (base === name) { this.revokeUrl(face); this.loading.delete(face); }
  }
  /** Faces shown or being made, and the picture each goes on. */
  private laid = new Map<string, string>();
  private bases = new Map<string, string[]>();
  /** Set by the store: whether a character of the open work wears this picture. One only kept for its faces is not worn. */
  worn: (name: string) => boolean = () => false;
  private baseOf(name: string): string {
    if (!isFacePart(name)) return '';
    let found = this.bases.get(name);
    if (!found) this.bases.set(name, found = facePartBases(name, this.availableNames));
    return (found.length > 1 ? found.find((n) => this.worn(n)) : undefined) ?? found[0] ?? '';
  }
  registerImage(id:string,name:string){
    if(this.cartridgeId!==id) return;
    const added = !this.availableNames.has(name);
    this.availableNames.add(name);
    if(added) this.changed();
  }
  unregisterImage(id:string,name:string){
    if(this.cartridgeId!==id || !this.availableNames.delete(name)) return;
    this.revokeUrl(name);
    this.loading.delete(name);
    this.changed();
  }
  /** Drop cached blob URLs so the next load reads the current asset blob. */
  invalidate(name?: string): void {
    if (name === undefined) {
      this.epoch++;
      for (const url of this.urlCache.values()) {
        try { URL.revokeObjectURL(url); } catch { /* already revoked */ }
      }
      this.urlCache.clear();
      this.laid.clear();
      this.patches.clear();
      this.loading.clear();
    } else {
      this.revokeUrl(name);
      this.loading.delete(name);
    }
    this.changed();
  }
  /** Re-read which asset names exist for the active work (add/delete/restore). */
  async refresh(cartridgeId: string): Promise<void> {
    if (this.cartridgeId !== cartridgeId) return;
    const keys = await db.assets.where('cartridgeId').equals(cartridgeId).primaryKeys();
    if (this.cartridgeId !== cartridgeId) return;
    const names = new Set(keys.map(([, name]) => name));
    let diff = false;
    for (const name of [...this.urlCache.keys()]) {
      if (names.has(name) || !this.urlCache.has(name)) continue;
      this.revokeUrl(name);
      diff = true;
    }
    for (const name of [...this.patches.keys()]) if (!names.has(name)) { this.patches.delete(name); diff = true; }
    for (const name of [...this.availableNames]) if (!names.has(name)) { this.availableNames.delete(name); diff = true; }
    for (const name of names) if (!this.availableNames.has(name)) { this.availableNames.add(name); diff = true; }
    if (diff) this.changed();
  }
  /** What this tab knows the open work to have. */
  known(cartridgeId: string): string[] { return this.cartridgeId === cartridgeId ? [...this.availableNames] : []; }
  hasExact(name:string){return this.availableNames.has(name)}
  private cartridgeId = '';
  get workId(): string { return this.cartridgeId; }
  private availableNames = new Set<string>();
  private urlCache = new Map<string, string>();
  private loading = new Map<string, Promise<string>>();

  private fallback:(name:string)=>string[]=()=>[];
  async init(cartridgeId: string,fallback:(name:string)=>string[]=()=>[]): Promise<void> {
    if (this.cartridgeId === cartridgeId) return;
    this.dispose();
    this.cartridgeId = cartridgeId;this.fallback=fallback;
    const keys = await db.assets.where('cartridgeId').equals(cartridgeId).primaryKeys();
    if (this.cartridgeId !== cartridgeId) return;
    for (const [, name] of keys) {
      this.availableNames.add(name);
    }
    this.changed();
  }

  dispose(): void {
    for (const url of this.urlCache.values()) {
      try { URL.revokeObjectURL(url); } catch { /* already revoked */ }
    }
    this.urlCache.clear();
    this.laid.clear();
    this.patches.clear();
    this.availableNames.clear();
    this.loading.clear();
    this.cartridgeId = '';
    this.epoch++;
    this.generation.clear();
    this.changed();
  }

  private getVariantsForBase(baseName: string): string[] {
    const out: string[] = [];
    if (this.availableNames.has(baseName)) out.push(baseName);
    for (const sfx of VARIANT_SUFFIXES) {
      const candidate = `${baseName}${sfx}`;
      if (this.availableNames.has(candidate)) out.push(candidate);
    }
    return out;
  }

  pickActualAssetName(baseName: string, seedStr = ''): { actual: string; exact: boolean } {
    if (!nonEmpty(baseName)) return { actual: '', exact: true };
    const direct = this.getVariantsForBase(baseName);
    if (direct.length > 0) {
      const idx =
        direct.length === 1
          ? 0
          : parseInt(hashStr(`${baseName}|${seedStr}`), 36) % direct.length;
      return { actual: direct[idx], exact: true };
    }
    for (const fb of this.fallback(baseName)) {
      const fbVars = this.getVariantsForBase(fb);
      if (fbVars.length > 0) {
        const idx =
          fbVars.length === 1
            ? 0
            : parseInt(hashStr(`${fb}|${seedStr}`), 36) % fbVars.length;
        return { actual: fbVars[idx], exact: false };
      }
    }
    return { actual: '', exact: false };
  }

  getCachedUrl(actualName: string): string {
    // Laid over another picture than the one it belongs to by now: to be made again.
    if (isFacePart(actualName) && (this.laid.get(actualName) ?? '') !== this.baseOf(actualName)) return '';
    return this.urlCache.get(actualName) ?? '';
  }

  async loadUrl(actualName: string): Promise<string> {
    if (!actualName || !this.cartridgeId) return '';
    const cached = this.getCachedUrl(actualName);
    if (cached) return cached;
    const base = this.baseOf(actualName);

    const inflight = this.loading.get(actualName);
    if (inflight && (this.laid.get(actualName) ?? '') === base) return inflight;
    if (inflight) this.bump(actualName);
    if (base) this.laid.set(actualName, base); else this.laid.delete(actualName);
    // Made over another picture. Were it left here, it would pass for the new one until that is ready, and stay.
    const outdated = this.urlCache.get(actualName);
    if (outdated) { URL.revokeObjectURL(outdated); this.urlCache.delete(actualName); }

    const cid = this.cartridgeId;
    const epoch = this.epoch;
    const generation = this.generation.get(actualName) ?? 0;
    let p: Promise<string>;
    p = db.assets
      .get([cid, actualName])
      .then(async (rec) => {
        if (!rec) return '';
        const under = base ? await db.assets.get([cid, base]) : undefined;
        // One that cannot be read is shown as it is, and reports it.
        const shown = under ? await layFace(under.blob, rec.blob).catch(() => rec.blob) : rec.blob;
        if (this.cartridgeId !== cid || this.epoch !== epoch) return '';
        if ((this.generation.get(actualName) ?? 0) !== generation || this.baseOf(actualName) !== base) {
          // One of the two was replaced meanwhile, or the face now belongs to another picture.
          if (this.loading.get(actualName) === p) this.loading.delete(actualName);
          return this.availableNames.has(actualName) ? this.loadUrl(actualName) : '';
        }
        const old = this.urlCache.get(actualName);
        if (old) URL.revokeObjectURL(old);
        const url = URL.createObjectURL(shown);
        this.urlCache.set(actualName, url);
        return url;
      })
      .finally(() => {
        if (this.loading.get(actualName) === p) this.loading.delete(actualName);
      });

    this.loading.set(actualName, p);
    return p;
  }
}

export const assetResolver = new AssetResolver();