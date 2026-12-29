import type { CharxCardJson } from '../types/charx';
import { scriptEditIssue } from './scriptEdit.ts';
import { castIds, afterCastIssue } from './castCue.ts';
import { MAX_STAGE_ACTORS, isActorSlot } from '../types/cast.ts';
export {
  MAX_STAGE_ACTORS,
  MAX_STAGE_SLOT,
  STAGE_SLOTS,
  isStageSlot,
  isActorSlot,
} from '../types/cast.ts';
type Script = NonNullable<CharxCardJson['data']['extensions']>['byobu'];
const labels:Record<string,string>={normal:'平常',happy:'微笑',angry:'怒り',annoyed:'呆れ',blush:'照れ',surprised:'驚き',sad:'悲しみ'};

// Compatibility boundary: standalone scripts never need a Risu log or saved session.
export function nativeVars(script: Script, position=-1): Record<string,string> | null {
  if (!script?.cast || !Array.isArray(script.lines) || !script.lines.length) return null;
  if(script.initialCast!==undefined && !Array.isArray(script.initialCast)) return null;
  const {cast,lines}=script;
  if (!lines.every(l=>l && typeof l.text==='string' && typeof l.speaker==='string' && Object.hasOwn(cast,l.speaker))) return null;
  for (const [i,line] of lines.entries()) {
    if (line.afterCast !== undefined && afterCastIssue(cast, line.afterCast, `${i+1}行目の`)) return null;
  }
  const vars:Record<string,string>={fuf_markat:'0'};
  for(const line of lines) for(const [from,to] of Object.entries(line.replace??{})) {
    if(typeof to!=='string'||!cast[from]?.slot||cast[from].slot!==cast[to]?.slot||from===to) return null;
  }
  let onstageIds: Set<string>;
  try {
    const last = lines.length - 1;
    const ids = position < 0
      ? castIds(script, 0, 'before')
      : position >= lines.length
        ? castIds(script, last, 'end')
        : castIds(script, position, 'start');
    onstageIds = new Set(ids);
  } catch {
    return null;
  }
  for(const actor of Object.values(cast)) {
    if (!actor || typeof actor.name!=='string' || typeof actor.voice!=='string' || !Number.isInteger(actor.slot)) return null;
  }
  const occupants=new Map<number,string>();
  for(const [id,actor] of Object.entries(cast)) {
    const slot=actor.slot;
    if(!isActorSlot(slot)) return null;
    if(slot===0) continue;
    if(!onstageIds.has(id)) continue;
    if(occupants.has(slot)) return null;
    occupants.set(slot,id);
  }
  let count=0;
  let maxOccupied=0;
  for(const [slot,id] of [...occupants.entries()].sort((a,b)=>a[0]-b[0])) {
    const actor=cast[id] as {name:string; expressions?:Record<string,string>};
    const expressions=actor.expressions && typeof actor.expressions==='object' ? actor.expressions : undefined;
    count++;
    if(slot>maxOccupied) maxOccupied=slot;
    vars[`fuf_sn${slot}`]=id;
    vars[`fuf_snm${slot}`]=vars[`fuf_sgv${slot}`]=actor.name;
    if(typeof expressions?.normal==='string' && expressions.normal) {
      vars[`fuf_s${slot}`]=expressions.normal;
    }
    if(expressions) {
      const cp=['normal',...Object.keys(expressions).filter(k=>k!=='normal')]
        .filter(k=>typeof expressions[k]==='string' && expressions[k] && !/[|=]/.test(k+expressions[k]))
        .map(k=>`${Object.hasOwn(labels,k)?labels[k]:k}=${expressions[k]}`).join('|');
      if(cp) vars[`fuf_cp${slot}`]=cp;
    }
  }
  if(!count || maxOccupied===0) return {fuf_markat:'0',fuf_scnt:'0'};
  vars.fuf_scnt=String(maxOccupied);
  return vars;
}

export function nativeIssue(script:Script):string|null {
  if(!script || (!script.cast && !script.lines)) return null;
  if(script.initialCast!==undefined && !Array.isArray(script.initialCast)) return 'initialCast は登場人物IDの配列で指定してください。';
  if(!script.cast || !Array.isArray(script.lines) || !script.lines.length) return '台本の cast または lines が不足しています。';
  const editIssue=scriptEditIssue(script);
  if(editIssue) return editIssue;
  const {cast,lines}=script;
  for(const id of script.initialCast??[]) if(!Object.hasOwn(cast,id)) return `initialCast に未登録の人物「${id}」がいます。`;
  for(const [id,a] of Object.entries(cast)) {
    if(!a || !isActorSlot(a.slot)) return `${id} の枠番号は0〜${MAX_STAGE_ACTORS}で指定してください。`;
  }
  for(const [i,line] of lines.entries()) {
    if(!line || !Object.hasOwn(cast,line.speaker) || typeof line.text!=='string') return `${i+1}行目の話者または本文を確認してください。`;
    for(const [from,to] of Object.entries(line.replace??{})) if(!cast[from]?.slot || cast[from].slot!==cast[to]?.slot || from===to) return `${i+1}行目の交代指定を確認してください。`;
    const afterIssue=afterCastIssue(cast,line.afterCast,`${i+1}行目の`);
    if(afterIssue) return afterIssue;
  }
  return nativeVars(script) ? null : '立ち絵の枠の重複、初期配置、名前・音声の指定を確認してください。';
}
