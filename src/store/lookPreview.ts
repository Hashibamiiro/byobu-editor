import {create} from 'zustand';
import {appearanceAt, lookOptions, OUTFIT_KEYS} from '../core/appearance.ts';
import {faceFor} from '../core/faceParts.ts';
import {isVoiceOnlySpeaker} from '../core/speakerEdit.ts';
import {sprite} from '../core/theatre.ts';

export type LookPreview = {owner:string;index:number;script:any};
export type LookAppearance = {expression?:string;outfit?:string};
export type LookOption = {expression:string;outfit?:string;asset:string};

/**
 * Ephemeral live stage preview used while editing a character look.
 * It never writes to the persisted script; the UI passes a cloned script.
 */
export const useLookPreview = create<{preview:LookPreview|null}>(()=>({preview:null}));

export function setLookPreview(value:LookPreview|null):void {
  useLookPreview.setState({preview:value ?? null});
}

/**
 * Pick the preview script only when it belongs to the active work and still
 * looks like a native stage script. Otherwise the persisted script is used.
 */
export function lookPreviewFor(
  preview:LookPreview|null|undefined,
  owner:string|undefined,
  persistedScript:any,
): {script:any;index:number|null;active:boolean} {
  if(!preview || !owner || preview.owner!==owner) return {script:persistedScript,index:null,active:false};
  const script=preview.script;
  const lines=script?.lines;
  if(!script || !script.cast || typeof script.cast!=='object' || !Array.isArray(lines) || !lines.length) {
    return {script:persistedScript,index:null,active:false};
  }
  const raw=Number(preview.index);
  const index=Number.isFinite(raw)?Math.max(0,Math.min(Math.floor(raw),lines.length-1)):0;
  return {script,index,active:true};
}

function safeAppearanceAt(script:any,index:number,id:string):LookAppearance {
  try {
    const value=appearanceAt(script,index,id);
    return value && typeof value==='object' ? value : {};
  } catch {
    return {};
  }
}

function safeLookOptions(script:any,id:string):LookOption[] {
  try {
    const value=lookOptions(script,id);
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function expressionMap(actor:any,key:string):string|undefined {
  const value=actor?.expressions?.[key] ?? actor?.sprites?.[key];
  return typeof value==='string' && value ? value : undefined;
}

function fallbackNormal(actor:any):string|undefined {
  return expressionMap(actor,'normal');
}

export type AppearanceResolvers = {
  appearanceAt?:(script:any,index:number,id:string)=>LookAppearance;
  lookOptions?:(script:any,id:string)=>LookOption[];
};

/**
 * Resolve the rendered asset for one performer at a line.
 *
 * Precedence:
 * 1. Explicit placement emotion (direction editor) overrides the script look.
 * 2. Core appearanceAt(script,index,id) / lookOptions(script,id).
 * 3. Legacy per-line expression / reaction / line.image fallback.
 * 4. normal expression.
 */
export function appearanceAsset(
  script:any,
  index:number,
  id:string,
  options:AppearanceResolvers & {placementEmotion?:string} = {},
):string|undefined {
  const actor=script?.cast?.[id];
  if(!actor) return undefined;
  const line=Array.isArray(script?.lines)?script.lines[index]:undefined;

  if(options.placementEmotion) {
    const merged=(actor.expressions || actor.sprites)
      ? {...(actor.expressions ?? {}), ...(actor.sprites ?? {})}
      : undefined;
    let worn:LookAppearance={};
    try { worn=(options.appearanceAt ?? safeAppearanceAt)(script,index,id) ?? {}; } catch { /* as without an outfit */ }
    const dressed=worn.outfit ? OUTFIT_KEYS.map(key=>actor[key]?.[worn.outfit!]).find(v=>typeof v==='string' && v) : undefined;
    const placed=faceFor(actor,dressed,options.placementEmotion) ?? sprite(merged,options.placementEmotion);
    if(placed) return placed;
  }

  const resolveAppearance=options.appearanceAt ?? safeAppearanceAt;
  const resolveOptions=options.lookOptions ?? safeLookOptions;
  let look:LookAppearance={};
  try {
    const value=resolveAppearance(script,index,id);
    if(value && typeof value==='object') look=value;
  } catch { /* fall through to legacy fields */ }

  let expression=typeof look.expression==='string' && look.expression ? look.expression : undefined;
  let outfit=typeof look.outfit==='string' && look.outfit ? look.outfit : undefined;

  if(!expression && !outfit) {
    // Legacy scripts without look metadata keep their existing behavior.
    if(line?.speaker===id) {
      if(typeof line.image==='string' && line.image) return line.image;
      if(typeof line.expression==='string' && line.expression) expression=line.expression;
    } else if(typeof line?.reaction?.[id]==='string' && line.reaction[id]) {
      expression=line.reaction[id];
    }
  }

  if(!expression && !outfit) {
    return fallbackNormal(actor);
  }

  let candidates:LookOption[]=[];
  try {
    const value=resolveOptions(script,id);
    if(Array.isArray(value)) candidates=value;
  } catch { /* ignore */ }

  const wantedExpression=expression ?? 'normal';
  const exact=candidates.find(option=>
    option && option.expression===wantedExpression
    && (option.outfit ?? undefined)===(outfit ?? undefined)
    && typeof option.asset==='string' && option.asset
  );
  if(exact?.asset) return exact.asset;

  if(outfit) {
    let outfitAsset:unknown;
    for(const key of OUTFIT_KEYS) {
      const candidate=actor[key]?.[outfit];
      if(typeof candidate==='string' && candidate) { outfitAsset=candidate; break; }
    }
    if(typeof outfitAsset==='string' && outfitAsset) return outfitAsset;
    const byOutfit=candidates.find(option=>option?.outfit===outfit && typeof option.asset==='string' && option.asset);
    if(byOutfit?.asset) return byOutfit.asset;
  }

  if(expression) {
    const direct=expressionMap(actor,expression);
    if(direct) return direct;
    const byExpression=candidates.find(option=>option?.expression===expression && !option.outfit && typeof option.asset==='string' && option.asset);
    if(byExpression?.asset) return byExpression.asset;
  }

  return fallbackNormal(actor);
}

/** Whether an offstage (voice-only) speaker must not take stage focus. */
export function voiceOnlySpeaker(script:any,index:number,id:string|undefined):boolean {
  if(!id) return false;
  try {
    return isVoiceOnlySpeaker(script,index,id);
  } catch {
    return false;
  }
}
