import {SoundPlayback} from '../../core/soundPlayback';
import {validSounds,type SoundTrack} from '../../core/sound';
import {isInfoOnlyLine,lineAudioText} from '../../core/playback';
import {ttsClient} from '../../core/ttsClient';
import {db} from '../../db/database';
import type {AssetRecord,CartridgeRecord} from '../../types/storage';

export type PreviewProps={work:CartridgeRecord;rows:SoundTrack[];line:number;imports:AssetRecord[];muted?:ReadonlySet<string>};

export type PreviewState={line:number;continuous:boolean;active:boolean;paused:boolean};

/** One disposable audio graph per audition. No transport or generation calls. */
export class MixPreview {
 private ctx=new AudioContext();
 private mixer=new SoundPlayback();
 private closed=false;
 private paused=false;
 private frame=0;
 private at?:number;
 private line:number;
 private continuous:boolean;
 private notify:(state:PreviewState)=>void;
 private tracks:SoundTrack[]=[];
 private assets=new Map<string,Promise<AudioBuffer>>();
 private voiceNodes=new Set<AudioBufferSourceNode>();
 constructor(line:number,continuous:boolean,notify:(state:PreviewState)=>void){
  this.line=line;this.continuous=continuous;this.notify=notify;
 }
 private publish(){
  const detail={line:this.line,continuous:this.continuous,active:!this.closed,paused:this.paused};
  this.notify(detail);
  window.dispatchEvent(new CustomEvent('byobu-preview-state',{detail}));
 }
 private startTick(){
  if(this.closed||this.paused||this.frame)return;
  this.frame=requestAnimationFrame(this.tick);
 }
 private tick=()=>{
  this.frame=0;
  if(this.closed||this.paused)return;
  this.frame=requestAnimationFrame(this.tick);
  if(this.at===undefined)return;
  const detail={line:this.line,ms:(this.ctx.currentTime-this.at)*1000,trackMs:this.mixer.elapsedMs()};
  window.dispatchEvent(new CustomEvent('byobu-preview-clock',{detail}));
 };
 toggle(){
  if(this.closed)return;
  this.paused=!this.paused;
  if(this.paused){
   cancelAnimationFrame(this.frame);this.frame=0;
  }else this.startTick();
  const change=this.paused?this.ctx.suspend():this.ctx.resume();
  this.publish();
  void change.catch(()=>{if(!this.closed)this.stop()});
 }
 private wake?:()=>void;
 stop(){
  if(this.closed)return;
  this.closed=true;
  this.paused=false;
  cancelAnimationFrame(this.frame);this.frame=0;
  this.at=undefined;
  this.publish();
  const wake=this.wake;this.wake=undefined;wake?.();
  this.stopVoice();
  this.mixer.stop();
  this.assets.clear();
  try{
   const closing=this.ctx.close();
   if(closing&&typeof closing.catch==='function')void closing.catch(()=>{});
  }catch{/* already closed */}
 }
 private stopVoice(){
  for(const source of [...this.voiceNodes]){
   this.voiceNodes.delete(source);
   try{source.onended=null}catch{}
   try{source.stop()}catch{}
   try{source.disconnect()}catch{}
   try{source.buffer=null}catch{}
  }
 }
 private releaseVoice(source:AudioBufferSourceNode){
  if(!this.voiceNodes.delete(source))return;
  try{source.onended=null}catch{}
  try{source.stop()}catch{}
  try{source.disconnect()}catch{}
  try{source.buffer=null}catch{}
 }
 private waitUntil(end:number){
  const ctx=this.ctx;
  return new Promise<void>(resolve=>{
   let timer=0,settled=false;
   let onState=()=>{};
   let wake=()=>{};
   const clean=()=>{
    clearTimeout(timer);
    ctx.removeEventListener?.('statechange',onState);
    if(this.wake===wake)this.wake=undefined;
   };
   const finish=()=>{if(settled)return;settled=true;clean();resolve()};
   const arm=()=>{
    if(settled)return;
    clearTimeout(timer);
    if(this.closed)return finish();
    if(ctx.state==='suspended'||ctx.state==='closed')return;
    const left=end-ctx.currentTime;
    if(left<=0)return finish();
    timer=window.setTimeout(check,Math.max(1,left*1000));
   };
   const check=()=>{
    if(settled)return;
    if(this.closed)return finish();
    arm();
   };
   onState=()=>{
    if(settled)return;
    if(this.closed)return finish();
    if(ctx.state==='suspended'||ctx.state==='closed'){clearTimeout(timer);return}
    if(end-ctx.currentTime<=0)finish();else arm();
   };
   wake=()=>{if(settled)return;settled=true;clean();resolve()};
   this.wake=wake;
   ctx.addEventListener?.('statechange',onState);
   arm();
  });
 }
 update(rows:SoundTrack[]){
  if(this.closed)return;
  const byId=new Map(rows.map(t=>[t.id,t]));
  let changed=false;
  for(const t of this.tracks){
   const next=byId.get(t.id);
   if(!next)continue;
   if(next.volume!==t.volume){t.volume=next.volume;changed=true}
   if(next.duck!==t.duck){t.duck=next.duck;changed=true}
  }
  if(changed)this.mixer.update(this.tracks);
 }
 setMuted(id:string,muted:boolean){
  if(this.closed)return;
  this.mixer.setMuted(id,muted);
 }
 async play({work,rows,line,imports,muted}:PreviewProps,report:(msg:string)=>void){
  if(this.closed)return;
  const ctx=this.ctx,script=work.card.data.extensions!.byobu!;
  if(!this.continuous&&isInfoOnlyLine(script.lines[this.line])){
   report('情報のみの行は音声を再生しません。');
   return;
  }
  const tracks=rows.filter(t=>t.asset&&t.enabled&&(this.continuous||t.start<=line+1)).map(t=>({...t}));
  this.tracks=tracks;
  if(!validSounds(tracks,script.lines.length))throw Error('音響の設定を確認してください。');
  for(const id of muted??[])this.mixer.setMuted(id,true);
  const first=this.line,last=this.continuous?script.lines.length-1:line;
  this.publish();
  this.startTick();
  try{await ctx.resume()}catch{if(this.closed)return;throw Error('試聴を開始できません。')}
  if(this.closed)return;
  const assets=this.assets;
  async function voice(i:number){
   const l=script.lines[i];
   if(isInfoOnlyLine(l))return [];
   if(ttsClient.isStaleLine(i))throw Error(`${i+1}行目の音声は確認待ちのため試聴できません。`);
   const take=ttsClient.chosen(i);
   try{
    const data=take?[await ttsClient.takeData(take)]:await ttsClient.original(l.audioParts,script.cast[l.speaker].voice,lineAudioText(l),i);
    if(!data?.length)throw Error();
    return await Promise.all(data.map(b=>ctx.decodeAudioData(b.slice(0))));
   }catch{throw Error(`${i+1}行目の音声を読み込めません。台詞を準備してください。`)}
  }
  async function decode(name:string){
   const rec=imports.find(a=>a.name===name)??await db.assets.get([work.id,name]);
   if(!rec)throw Error();
   return ctx.decodeAudioData(await rec.blob.arrayBuffer());
  }
  // Keep only one future line of speech decoded, even for long scripts.
  const needed=(i:number)=>tracks.filter(t=>t.end>=i+1 &&
   (t.start<=i+1 || (i<last && t.start===i+2 && t.overlap && t.timing==='before')) &&
   !(t.kind==='se'&&!t.loop&&t.start<first+1));
  async function preload(i:number){
   const sounds=needed(i).map(t=>{
    if(!assets.has(t.asset))assets.set(t.asset,decode(t.asset).catch(()=>{throw Error(`音響素材を読み込めません：${t.asset}`)}));
    return assets.get(t.asset)!;
   });
   return Promise.all([voice(i),...sounds]).then(([parts])=>parts).catch((e:unknown)=>e instanceof Error?e:Error('試聴できません。'));
  }
  let pending=preload(first);
  for(let i=first;i<=last;i++){
   const parts=await pending;
   if(this.closed)return;
   if(parts instanceof Error)throw parts;
   await this.mixer.prepare(tracks,i+1,name=>{
    if(!assets.has(name))assets.set(name,decode(name));
    return assets.get(name)!;
   },i<last,n=>{
    const l=script.lines[n-1];
    if(isInfoOnlyLine(l))return 0;
    return ttsClient.knownSeconds(ctx,n-1,l.audioParts,script.cast[l.speaker].voice,lineAudioText(l));
   });
   if(this.closed)return;
   const duration=parts.reduce((s,b)=>s+b.duration,0);
   const {at,until}=this.mixer.start(ctx,duration);
   this.at=at;
   this.startTick();
   if(this.line!==i){this.line=i;this.publish()}
   let when=at;
   const voiceNodes:AudioBufferSourceNode[]=[];
   for(const buffer of parts){
    const source=ctx.createBufferSource();
    source.buffer=buffer;source.connect(ctx.destination);source.start(when);when+=buffer.duration;
    this.voiceNodes.add(source);voiceNodes.push(source);
    source.onended=()=>{
     if(!this.voiceNodes.delete(source))return;
     try{source.disconnect()}catch{}
     try{source.buffer=null}catch{}
    };
   }
   if(i<last){
    pending=preload(i+1);
    // Drop decoded sound buffers the next line will not need.
    const keep=new Set(needed(i+1).map(t=>t.asset));
    for(const name of [...assets.keys()])if(!keep.has(name))assets.delete(name);
    const available=Math.round((until-at)*1000);
    const clamped=tracks.filter(t=>t.start===i+2&&t.timing==='before'&&t.overlap&&(t.reach!=='timeline'||first===i)&&(t.offsetMs??0)>available);
    if(clamped.length)report(clamped.map(t=>`先行 ${t.offsetMs}ms → 前の行に合わせて ${available}ms`).join(' ／ '));
   }else assets.clear();
   await this.waitUntil(until);
   if(this.closed)return;
   for(const source of voiceNodes)this.releaseVoice(source);
  }
 }
}
