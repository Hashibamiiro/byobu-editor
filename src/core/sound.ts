export type SoundTrack={id:string;kind:'bgm'|'ambient'|'se';asset:string;start:number;end:number;volume:number;loop:boolean;enabled:boolean;
 timing?:'before'|'start'|'after';offsetMs?:number;overlap?:boolean;tail?:'cut'|'wait';
 trimStartMs?:number;trimEndMs?:number;reach?:'previous'|'timeline';fadeInMs?:number;fadeOutMs?:number;duck?:number;
 /** Blend the end of a loop into its start. Unset: on for ambient/se, off for bgm. */
 smoothLoop?:boolean};
export function validSounds(value:unknown,n:number):value is SoundTrack[]{
 const ids=new Set<string>();
 return Array.isArray(value)&&value.every(t=>{
  if(!t||typeof t.id!=='string'||!t.id.trim()||ids.has(t.id))return false;
  ids.add(t.id);
  if(t.reach!==undefined&&!['previous','timeline'].includes(t.reach))return false;
  if([t.trimStartMs,t.trimEndMs].some(v=>v!==undefined&&(!Number.isSafeInteger(v)||v<0)))return false;
  if(t.trimEndMs!==undefined&&t.trimEndMs<=(t.trimStartMs??0))return false;
  if([t.offsetMs,t.fadeInMs,t.fadeOutMs].some(v=>v!==undefined&&(!Number.isInteger(v)||v<0||v>30000)))return false;
  if(t.timing!==undefined&&!['before','start','after'].includes(t.timing))return false;
  if(t.tail!==undefined&&!['cut','wait'].includes(t.tail))return false;
  if(t.overlap!==undefined&&typeof t.overlap!=='boolean')return false;
  if(t.smoothLoop!==undefined&&typeof t.smoothLoop!=='boolean')return false;
  if(t.duck!==undefined&&(!Number.isFinite(t.duck)||t.duck<0||t.duck>100))return false;
  return ['bgm','ambient','se'].includes(t.kind)&&typeof t.asset==='string'&&!!t.asset.trim()&&Number.isInteger(t.start)&&Number.isInteger(t.end)&&t.start>=1&&t.end>=t.start&&t.end<=n&&Number.isFinite(t.volume)&&t.volume>=0&&t.volume<=100&&typeof t.loop==='boolean'&&typeof t.enabled==='boolean';
 });
}
export function waveShift(anchor:SoundTrack['timing'],ms:number,delta:number):Pick<SoundTrack,'timing'|'offsetMs'>{
 const signed=Math.round((anchor==='before'?-ms:ms)+delta);
 return anchor==='after'?{timing:'after',offsetMs:Math.max(0,Math.min(30000,signed))}:
 {timing:signed<0?'before':'start',offsetMs:Math.min(30000,Math.abs(signed))};
}
// Isolated audition, in ms. With no previous line, insert the full lead-in.
export function audition(track:SoundTrack,previous:number,duration:number,clip:number){
 const ms=track.offsetMs??0,early=track.timing==='before';
 const speech=previous+(early?track.overlap&&previous>0?0:ms:0);
 const effect=early?Math.max(0,speech-ms):speech+(track.timing==='after'?duration:0)+ms;
 const end=Math.max(speech+duration,track.tail==='wait'||track.end>track.start?effect+clip:0);
 return {speech,effect,end};
}
export function clipRange(t:SoundTrack,durationMs:number){
 const end=Math.min(durationMs,t.trimEndMs??durationMs);
 return {start:Math.min(end,t.trimStartMs??0),end};
}
