import {create} from 'zustand';
import {castIds} from '../core/castCue.ts';
import type {CastTiming} from '../core/castCue.ts';
import {nativeVars} from '../core/native.ts';
import {STAGE_SLOTS, isStageSlot} from '../core/castSlots.ts';

export type {CastTiming};

export type CastPreview = {owner:string;index:number;script:any;timing:CastTiming};

/** Ephemeral stage preview for a cast cue (start or end timing) before saving. */
export const useCastPreview = create<{preview:CastPreview|null}>(()=>({preview:null}));

export function setCastPreview(value:CastPreview|null):void {
  useCastPreview.setState({preview:value ?? null});
}

/** Last line whose end cue (line.afterCast) was applied by real playback. */
export type CastEnd = {owner:string;index:number};
export const useCastEnd = create<{end:CastEnd|null}>(()=>({end:null}));

export function markCastEnded(owner:string,index:number):void {
  if(!owner || !Number.isFinite(index)) return;
  const next = Math.max(0, Math.floor(index));
  const prev = useCastEnd.getState().end;
  if(prev && prev.owner === owner && prev.index === next) return;
  useCastEnd.setState({end:{owner,index:next}});
}

export function clearCastEnded():void {
  if(useCastEnd.getState().end !== null) useCastEnd.setState({end:null});
}

export type CastPreviewInfo = {
  script:any;
  index:number|null;
  timing:CastTiming;
  active:boolean;
};

/**
 * Pick the preview script only when it belongs to the active work and still
 * looks like a native stage script. Otherwise the persisted script is used.
 */
export function castPreviewFor(
  preview:CastPreview|null|undefined,
  owner:string|undefined,
  persistedScript:any,
): CastPreviewInfo {
  if(!preview || !owner || preview.owner !== owner) {
    return {script:persistedScript,index:null,timing:'start',active:false};
  }
  const script = preview.script;
  const lines = script?.lines;
  if(!script || !script.cast || typeof script.cast !== 'object' || Array.isArray(script.cast)
    || !Array.isArray(lines) || !lines.length) {
    return {script:persistedScript,index:null,timing:'start',active:false};
  }
  const raw = Number(preview.index);
  const index = Number.isFinite(raw) ? Math.max(0, Math.min(Math.floor(raw), lines.length - 1)) : 0;
  const timing:CastTiming = preview.timing === 'end' ? 'end' : 'start';
  return {script,index,timing,active:true};
}

/**
 * Pure virtual script whose start membership at `index` equals the requested
 * timing (start or end) of the original script. Existing start-cue helpers
 * (castIds, nativeVars, stageAt, appearanceAt) can then render end cues
 * without mutating the persisted script.
 */
export function castStageScript(script:any,index:number,timing:CastTiming):any {
  if(!script || !script.cast || typeof script.cast !== 'object' || !Array.isArray(script.lines) || !script.lines.length) {
    return script;
  }
  const raw = Number(index);
  if(!Number.isFinite(raw)) return script;
  const i = Math.max(0, Math.min(Math.floor(raw), script.lines.length - 1));
  const phase = timing === 'end' ? 'end' : 'start';
  let desired:string[];
  let start:string[];
  try {
    desired = castIds(script, i, phase);
    start = castIds(script, i, 'start');
  } catch {
    return script;
  }
  // Start timing (and an end cue with no net stage change) needs no clone.
  if(desired.length === start.length && desired.every((id,k)=>id === start[k])) return script;

  const cast = script.cast;
  const desiredSet = new Set(desired);
  const mergeFromCue = (source:any) => {
    const keptEnter = Array.isArray(source.enter)
      ? source.enter.filter((id:any)=>typeof id === 'string' && desiredSet.has(id) && Object.hasOwn(cast,id))
      : [];
    const keptExit = Array.isArray(source.exit)
      ? source.exit.filter((id:any)=>typeof id === 'string' && !desiredSet.has(id))
      : [];
    const keptReplace:Record<string,string> = {};
    if(source.replace && typeof source.replace === 'object' && !Array.isArray(source.replace)) {
      for(const [from,to] of Object.entries(source.replace)) {
        if(typeof to === 'string' && !desiredSet.has(from) && desiredSet.has(to) && Object.hasOwn(cast,to)) keptReplace[from] = to;
      }
    }
    return {enter:keptEnter, exit:keptExit, replace:keptReplace};
  };
  const mergeInto = (next:any, source:any) => {
    const extra = mergeFromCue(source);
    if(extra.enter.length) next.enter = [...new Set([...(Array.isArray(next.enter)?next.enter:[]), ...extra.enter])];
    if(extra.exit.length) next.exit = [...new Set([...(Array.isArray(next.exit)?next.exit:[]), ...extra.exit])];
    if(Object.keys(extra.replace).length) next.replace = {...(next.replace && typeof next.replace === 'object' ? next.replace : {}), ...extra.replace};
  };
  const neutralize = (source:any, next:any) => {
    const kept = mergeFromCue(source);
    if(kept.enter.length) next.enter = kept.enter; else delete next.enter;
    if(kept.exit.length) next.exit = kept.exit; else delete next.exit;
    if(Object.keys(kept.replace).length) next.replace = kept.replace; else delete next.replace;
  };
  const lines = script.lines.map((line:any, j:number)=>{
    if(j > i || !line || typeof line !== 'object') return line;
    const next:any = {...line};
    neutralize(line, next);
    if(j < i) {
      // afterCast of earlier lines is applied by castIds when resolving the
      // start of line i, so keep it membership-neutral while preserving resets.
      if(line.afterCast && typeof line.afterCast === 'object') {
        const after:any = {...line.afterCast};
        neutralize(line.afterCast, after);
        if(after.enter || after.exit || after.replace) next.afterCast = after;
        else delete next.afterCast;
      }
    } else if(line.afterCast && typeof line.afterCast === 'object') {
      // Line i's own afterCast stays intact for castIds/appearance carry; fold
      // its membership-neutral reset shape into the start cue so appearanceAt
      // resets looks for actors replaced/exited at the end of this line.
      mergeInto(next, line.afterCast);
    }
    return next;
  });
  const initialCast = Object.keys(cast).filter(id=>desiredSet.has(id));
  return {...script, cast, initialCast, lines};
}

const labels:Record<string,string> = {
  normal:'平常', happy:'微笑', angry:'怒り', annoyed:'呆れ', blush:'照れ', surprised:'驚き', sad:'悲しみ',
};
const SLOT_FIELDS = ['fuf_sn','fuf_snm','fuf_sgv','fuf_s','fuf_cp'] as const;

function fallbackVars(script:any,index:number,timing:CastTiming):Record<string,string>|null {
  let ids:string[];
  try {
    ids = castIds(script, index, timing === 'end' ? 'end' : 'start');
  } catch {
    return null;
  }
  const cast = script.cast;
  const vars:Record<string,string> = {fuf_markat:'0'};
  const occupants = new Map<number,string>();
  for(const id of ids) {
    const actor = cast[id];
    if(!actor || !isStageSlot(actor.slot)) continue;
    if(occupants.has(actor.slot)) continue;
    occupants.set(actor.slot, id);
  }
  let maxOccupied = 0;
  for(const [slot,id] of [...occupants.entries()].sort((a,b)=>a[0]-b[0])) {
    if(slot > maxOccupied) maxOccupied = slot;
    const actor = cast[id];
    const expressions = actor.expressions && typeof actor.expressions === 'object' ? actor.expressions : {};
    const normal = typeof expressions.normal === 'string' ? expressions.normal : '';
    vars[`fuf_sn${slot}`] = id;
    vars[`fuf_snm${slot}`] = vars[`fuf_sgv${slot}`] = typeof actor.name === 'string' ? actor.name : id;
    vars[`fuf_s${slot}`] = normal;
    vars[`fuf_cp${slot}`] = ['normal', ...Object.keys(expressions).filter(k=>k !== 'normal')]
      .filter(k=>typeof expressions[k] === 'string' && !/[|=]/.test(k + expressions[k]))
      .map(k=>`${Object.hasOwn(labels,k) ? labels[k] : k}=${expressions[k]}`).join('|');
  }
  vars.fuf_scnt = Object.keys(occupants).length ? String(maxOccupied) : '0';
  return vars;
}

/**
 * Complete stage-variable patch for a line/timing. Empty strings explicitly
 * clear slots that are no longer on stage so merging over another vars object
 * cannot leave a stale performer behind.
 */
export function castStageVars(script:any,index:number,timing:CastTiming):Record<string,string>|null {
  if(!script || !script.cast || !Array.isArray(script.lines) || !script.lines.length) return null;
  const raw = Number(index);
  if(!Number.isFinite(raw)) return null;
  const i = Math.max(0, Math.min(Math.floor(raw), script.lines.length - 1));
  const phase:CastTiming = timing === 'end' ? 'end' : 'start';
  const virtual = castStageScript(script, i, phase);
  let vars:Record<string,string>|null = null;
  try {
    vars = nativeVars(virtual, i);
  } catch {
    vars = null;
  }
  if(!vars) vars = fallbackVars(script, i, phase);
  if(!vars) return null;
  const patch:Record<string,string> = {fuf_markat:vars.fuf_markat ?? '0'};
  for(const field of SLOT_FIELDS) {
    for(const slot of STAGE_SLOTS) {
      patch[`${field}${slot}`] = vars[`${field}${slot}`] ?? '';
    }
  }
  patch.fuf_scnt = vars.fuf_scnt ?? '0';
  return patch;
}
