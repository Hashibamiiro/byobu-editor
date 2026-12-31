import type {SoundTrack} from './sound';
import {audioExtForMime} from './audioMime.ts';

type PCM=Pick<AudioBuffer,'sampleRate'|'length'|'numberOfChannels'|'getChannelData'>;
export function wavPcm16Bytes(frames:number,channels:number){
 if(!Number.isSafeInteger(frames)||frames<=0||!Number.isInteger(channels)||channels<=0||channels>32)
  throw Error('使用範囲が不正です。');
 const total=44+frames*channels*2;
 if(!Number.isSafeInteger(total))throw Error('使用範囲が不正です。');
 return total;
}
export function segmentWav(audio:PCM,start:number,end:number|undefined,limit:number){
 const {sampleRate:rate,numberOfChannels:n,length}=audio;
 const first=Math.ceil(start*rate/1000);
 const last=end===undefined?length:Math.min(length,Math.floor(end*rate/1000));
 if(!Number.isSafeInteger(start)||start<0||(end!==undefined&&!Number.isSafeInteger(end))||last<=first)
  throw Error('使用範囲が不正です。');
 const total=wavPcm16Bytes(last-first,n);
 if(total>limit)throw Error('切り出し後のWAVがサイズ上限を超えます。');
 const size=total-44;
 const bytes=new Uint8Array(total),view=new DataView(bytes.buffer);
 const ascii=new TextEncoder();
 bytes.set(ascii.encode('RIFF'));
 bytes.set(ascii.encode('WAVEfmt '),8);
 bytes.set(ascii.encode('data'),36);
 view.setUint32(4,size+36,true);
 view.setUint32(16,16,true);
 view.setUint16(20,1,true);
 view.setUint16(22,n,true);
 view.setUint32(24,rate,true);
 view.setUint32(28,rate*n*2,true);
 view.setUint16(32,n*2,true);
 view.setUint16(34,16,true);
 view.setUint32(40,size,true);
 for(let c=0;c<n;c++){
  const samples=audio.getChannelData(c);
  for(let i=first;i<last;i++){
   const x=Math.max(-1,Math.min(1,samples[i]));
   view.setInt16(44+((i-first)*n+c)*2,Math.round(x*(x<0?32768:32767)),true);
  }
 }
 return bytes;
}

/** Unique non-empty audio asset names referenced by scene stages. */
export function sceneAudioNames(manifest:unknown):string[]{
 const scenes=(manifest as {scenes?:unknown}|null|undefined)?.scenes;
 if(!Array.isArray(scenes))return [];
 const names=new Set<string>();
 for(const scene of scenes){
  const stages=(scene as {stages?:unknown}|null|undefined)?.stages;
  if(!Array.isArray(stages))continue;
  for(const stage of stages){
   const audio=(stage as {audio?:unknown}|null|undefined)?.audio;
   if(typeof audio==='string'&&audio.trim())names.add(audio);
  }
 }
 return [...names];
}

type Cut={name:string;start:number;end?:number};
export function planCuts(input:SoundTrack[],voices:Set<string>,reserved:Set<string>,label?:(key:string)=>string){
 const full=new Set(voices),cuts=new Map<string,Cut[]>();
 const active=new Set(input.filter(t=>t.enabled).map(t=>t.asset));
 const taken=new Set([...reserved].map(n=>n.normalize().toLowerCase()));
 let serial=0;
 // A disabled use must not widen an active selection. Disabled-only assets
 // reach this function only when explicitly included in the dialog.
 const tracks=input.filter(t=>t.enabled||(!active.has(t.asset)&&!voices.has(t.asset))).map(t=>{
  const {asset,trimStartMs:start=0,trimEndMs:end,...rest}=t;
  if(start===0&&end===undefined){full.add(asset);return t}
  const group=cuts.get(asset)??[];
  let cut=group.find(c=>c.start===start&&c.end===end);
  if(!cut){
   let name:string;
   const base=Array.from((label?.(asset)??'').normalize().replace(/\.(wav|mp3|ogg|m4a|opus|aac|flac)$/i,'').replace(/[^\p{L}\p{N}_-]+/gu,'_').replace(/^_+|_+$/g,'')).slice(0,68).join('');
   let i=0;
   do{name=base?`${base}_${++i}.wav`:`byobu_clip_${++serial}.wav`}while(taken.has(name.toLowerCase()));
   taken.add(name.toLowerCase());
   cut={name,start,end};group.push(cut);cuts.set(asset,group);
  }
  return {...rest,asset:cut.name};
 });
 return {tracks,cuts,full};
}

export type AudioSummaryRecord={name:string;mime:string;size:number;ext?:string};
type SummaryTrack=Pick<SoundTrack,'asset'|'enabled'|'trimStartMs'|'trimEndMs'>;
export type AudioSummaryInput={
 records:AudioSummaryRecord[];
 optional:Set<string>;
 selected:Set<string>;
 tracks:SummaryTrack[];
 voices:Set<string>;
 voiceEntries?:number;
 reserved?:Set<string>;
 original:boolean;
 compat:boolean;
 label?:(key:string)=>string;
};
export type AudioFormatSummary={
 total:number;
 formats:Record<string,number>;
 converted:number;
 sourceBytes:number;
 sizeRisk:boolean;
 original:boolean;
 compat:boolean;
};
const FORMAT_ORDER=['wav','mp3','ogg','opus','m4a','mp4','flac','aac'];
const formatRank=(ext:string)=>{const i=FORMAT_ORDER.indexOf(ext);return i<0?FORMAT_ORDER.length:i};
/** Final audio formats and conversion counts for the distribution archive. */
export function audioFormatSummary(input:AudioSummaryInput):AudioFormatSummary{
 const {records,optional,selected,tracks,voices,original,compat}=input;
 const trimmed=tracks.some(t=>(t.trimStartMs??0)!==0||t.trimEndMs!==undefined);
 const plan=!original&&trimmed?planCuts(tracks as SoundTrack[],voices,input.reserved??new Set(records.map(r=>r.name)),input.label):undefined;
 const formats:Record<string,number>={};
 let converted=0,sourceBytes=0;
 const add=(ext:string)=>{formats[ext]=(formats[ext]??0)+1};
 for(const a of records){
  if(!a.mime.startsWith('audio/'))continue;
  if(optional.has(a.name)&&!selected.has(a.name))continue;
  sourceBytes+=a.size;
  const cuts=plan?.cuts.get(a.name);
  if(cuts?.length){
   for(const cut of cuts){add('wav');converted++;void cut}
  }
  const full=!cuts?.length||plan!.full.has(a.name);
  if(full){
   if(compat){add('wav');converted++}
   else add(audioExtForMime(a.mime,a.ext));
  }
 }
 const extra=input.voiceEntries??0;
 if(extra>0){formats.wav=(formats.wav??0)+extra;if(compat)converted+=extra}
 const total=Object.values(formats).reduce((n,v)=>n+v,0);
 return {total,formats,converted,sourceBytes,sizeRisk:converted>0,original,compat};
}
/** One-line summary shown before export; only formats/counts, never names or memos. */
type Say=(key:string,values:readonly (string|number)[])=>string;
const plain:Say=(key,values)=>key.replace(/\{(\d)\}/g,(_,i)=>String(values[Number(i)]));
export function audioSummaryLine(summary:AudioFormatSummary,say:Say=plain){
 if(!summary.total)return say('収録する音声 0件',[]);
 const entries=Object.entries(summary.formats).filter(([,n])=>n>0)
  .sort((a,b)=>formatRank(a[0])-formatRank(b[0])||a[0].localeCompare(b[0]));
 return say('収録する音声 {0}件（最終形式：{1}）',[summary.total,entries.map(([ext,n])=>say('{0} {1}件',[ext.toUpperCase(),n])).join(' ／ ')]);
}