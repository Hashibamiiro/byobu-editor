import React,{useState,useRef} from 'react';
import {useEditorControl} from '../../store/editorControls';
import {useSoundNav} from '../../store/soundNav';
import {useDirectionNav} from '../../store/directionNav';
import {useLookPreview,lookPreviewFor,appearanceAsset,voiceOnlySpeaker} from '../../store/lookPreview';
import {useCastPreview,useCastEnd,castPreviewFor,castStageScript} from '../../store/castPreview';
import type {CastTiming} from '../../store/castPreview';
import {resolveCueActorAnim,type ResolvedActorAnim} from '../../core/castAnim';
import {arrange,limit,at,type Book} from '../../core/placement';
import {sprite} from '../../core/theatre';
import {appearanceAt} from '../../core/appearance';
import {AssetImg} from '../AssetImg';
import {readyFigure} from '../LiveCanvas';
import {useLiveSprites} from '../../store/liveMotion';
import {BackdropLayer} from './BackdropLayer';
import type {BackdropCue} from '../../core/backdrop';
import {TheatreEditorFeature} from '../lazyFeatures';
import type {StageWork} from '../../core/episodes';

type ActorSnap = {
  id: string;
  actorName: string;
  sprite: string;
  x: number;
  y: number;
  width: number;
  zIndex: number;
  flip: boolean;
  scale: number;
  focus: boolean;
};

type GhostActor = ActorSnap & {
  anim: ResolvedActorAnim;
  key: string;
};

type EnterAnimEntry = {
  anim: ResolvedActorAnim;
  key: string;
};

export function TheatreViewer({curtain,work,players,index,kind,bg,lock,playing,run,paused=false,backdropSession=null,select}:{curtain:React.ReactNode;work:StageWork;players:string[];index:number;kind:string;bg:string;lock:number;playing:boolean;run?:number;paused?:boolean;backdropSession?:{key:string;cue:BackdropCue}|null;select:(i:number)=>void}){
 const persisted=work.card.data.extensions!.byobu!;
 const preview=useLookPreview(s=>s.preview);
 const castPreview=useCastPreview(s=>s.preview);
 const castEnd=useCastEnd(s=>s.end);
 const look=lookPreviewFor(preview,work.id,persisted);
 const cast=castPreviewFor(castPreview,work.id,persisted);
 const lookActive=look.active&&!playing;
 const previewingLook=lookActive;
 const castActive=!lookActive&&cast.active&&!playing;
 const baseScript=lookActive?look.script:castActive?cast.script:persisted;
 const line=Math.max(0,lookActive?look.index!:castActive?cast.index!:index);
 const endedHere=!lookActive&&!castActive&&!!castEnd&&castEnd.owner===work.id&&castEnd.index===line;
 const timing:CastTiming=lookActive?'start':castActive?cast.timing:(endedHere?'end':'start');
 // Virtual scripts at the requested phase; start shares the source script.
 const script=castStageScript(baseScript,line,timing);
 const startScript=castStageScript(baseScript,line,'start');
 const previewingSound=useSoundNav(s=>!!s.preview);
 const current=baseScript.lines[line];
 const book:Book=baseScript.book??{base:baseScript.direction??{},lines:{},scenes:{}};
 const [editing,setEditing]=useState(false);
 const [ghosts,setGhosts]=useState<GhostActor[]>([]);
 const [enters,setEnters]=useState<Record<string,EnterAnimEntry>>({});
 const epochRef=useRef(0);
 const prevRef=useRef<{
   workId:string;
   line:number;
   timing:CastTiming;
   playing:boolean;
   kind:string;
   editing:boolean;
   actors:Map<string,ActorSnap>;
 }|null>(null);
 const guard=useRef<(()=>boolean)|null>(null);
 const canEdit=kind==='stage'&&!work.episode&&!playing&&!previewingLook&&!castActive;
 useEditorControl('stage',editing
  ?()=>{const active=guard.current;if(active)return active();setEditing(false);return true}
  :canEdit?()=>{setEditing(true);return true}:null);
 React.useLayoutEffect(()=>{
  if(!editing)return;
  useDirectionNav.setState({opening:true});
  return ()=>{useDirectionNav.setState({opening:false})}
 },[editing]);
 const data=at(book,line);
 const positions=arrange(players.map(id=>data.actors?.[id]));
 const stageItems:Array<{id:string;actor:any;snap:ActorSnap}>=[];
 if(kind==='stage'){
  const width=100/Math.max(1,players.length);
  const voiceOnly=voiceOnlySpeaker(startScript,line,current?.speaker);
  players.forEach((id,i)=>{
   const actor=script.cast[id];
   const speaking=current?.speaker===id;
   const placement=data.actors?.[id]?.emotion;
   const name=appearanceAsset(script,line,id,{placementEmotion:placement})
    ?? sprite(actor?.sprites,placement||(speaking?current?.expression:current?.reaction?.[id]));
   if(!name||!actor)return;
   const p=positions[i];
   const focus=voiceOnly?false:(playing||previewingSound||!lock?speaking:lock===actor.slot);
   stageItems.push({
    id,
    actor,
    snap:{
     id,
     actorName:actor.name,
     sprite:name,
     x:p.x,
     y:p.y,
     width,
     zIndex:focus?12:p.z,
     flip:!!p.flip,
     scale:p.scale,
     focus,
    },
   });
  });
 }
 // Whoever comes next is made ready while nobody is moving yet.
 const alive=useLiveSprites();
 React.useEffect(()=>{
  if(kind!=='stage'||editing||previewingLook||castActive)return;
  let current=true;
  const timer=setTimeout(async()=>{
   for(let i=line;i<=line+2&&i<baseScript.lines.length;i++){
    const next=baseScript.lines[i],there=castStageScript(baseScript,i,'start');
    for(const id of new Set<string>([...(Array.isArray(next?.enter)?next.enter:[]),...Object.values<any>(next?.replace??{}),next?.speaker,...players])){
     const actor=Object.hasOwn(there.cast??{},id)?there.cast[id]:undefined;
     const name=actor&&(appearanceAsset(there,i,id)??sprite(actor.sprites,next?.speaker===id?next.expression:next?.reaction?.[id]));
     if(!current)return;
     if(name)await readyFigure(actor,name,alive).catch(()=>{});
    }
   }
  },playing?900:200);
  return ()=>{current=false;clearTimeout(timer)};
 },[work.id,baseScript,line,kind,editing,previewingLook,castActive,playing,alive]);
 const playersKey=stageItems.map(item=>item.id).join('\0');
 React.useLayoutEffect(()=>{
  const actorsMap=new Map<string,ActorSnap>(stageItems.map(item=>[item.id,item.snap]));
  const prev=prevRef.current;
  prevRef.current={workId:work.id,line,timing,playing,kind,editing,actors:actorsMap};
  if(!prev||prev.workId!==work.id||kind!=='stage'||editing||previewingLook||castActive){
   setGhosts(g=>g.length?[]:g);
   setEnters(e=>Object.keys(e).length?{}:e);
   return;
  }
  if(prev.line===line&&prev.timing===timing&&prev.playing===playing&&prev.kind===kind&&prev.editing===editing){
   return;
  }
  const isEndCue=prev.line===line&&prev.timing==='start'&&timing==='end'&&(prev.playing||playing);
  const isSequentialAdvance=playing&&prev.line===line-1&&timing==='start';
  const isPlayStartHere=playing&&!prev.playing&&prev.line===line&&timing==='start';
  if(!isEndCue&&!isSequentialAdvance&&!isPlayStartHere){
   setGhosts(g=>g.length?[]:g);
   setEnters(e=>Object.keys(e).length?{}:e);
   return;
  }
  const cues:unknown[]=isEndCue
   ?[current?.afterCast]
   :isSequentialAdvance
    ?(prev.timing==='start'?[baseScript.lines[line-1]?.afterCast,current]:[current])
    :[current];
  const epoch=++epochRef.current;
  const nextEnters:Record<string,EnterAnimEntry>={};
  for(const [id] of actorsMap){
   if(!isPlayStartHere&&prev.actors.has(id))continue;
   const anim=resolveCueActorAnim(cues,id,'enter');
   if(anim&&anim.kind!=='none'&&anim.ms>0){
    nextEnters[id]={anim,key:`${epoch}:${id}`};
   }
  }
  const nextGhosts:GhostActor[]=[];
  for(const [id,snap] of prev.actors){
   if(actorsMap.has(id))continue;
   const anim=resolveCueActorAnim(cues,id,'exit');
   if(anim&&anim.kind!=='none'&&anim.ms>0){
    nextGhosts.push({...snap,anim,key:`${epoch}:${id}`});
   }
  }
  setEnters(nextEnters);
  setGhosts(nextGhosts);
 },[work.id,line,timing,playing,kind,editing,previewingLook,castActive,playersKey]);

 const ghostTimersRef=useRef<Map<string,ReturnType<typeof setTimeout>>>(new Map());
 React.useEffect(()=>{
  const timers=ghostTimersRef.current;
  const clearAll=()=>{
   for(const timer of timers.values())clearTimeout(timer);
   timers.clear();
  };
  if(paused||!ghosts.length){
   clearAll();
   return clearAll;
  }
  const activeKeys=new Set(ghosts.map(g=>g.key));
  for(const [key,timer] of timers){
   if(!activeKeys.has(key)){
    clearTimeout(timer);
    timers.delete(key);
   }
  }
  for(const ghost of ghosts){
   if(timers.has(ghost.key))continue;
   const delay=Math.max(0,ghost.anim.ms)+120;
   const timer=setTimeout(()=>{
    timers.delete(ghost.key);
    setGhosts(prev=>prev.some(g=>g.key===ghost.key)?prev.filter(g=>g.key!==ghost.key):prev);
   },delay);
   timers.set(ghost.key,timer);
  }
  return undefined;
 },[ghosts,paused]);
 React.useEffect(()=>()=>{
  for(const timer of ghostTimersRef.current.values())clearTimeout(timer);
  ghostTimersRef.current.clear();
 },[]);

 const bgAsset=kind.startsWith('art')?(script.lines[Number(kind.slice(3))]?.art?.asset??bg):bg;
 const viewer=<>
  <BackdropLayer owner={work.id} script={baseScript} asset={bgAsset} line={lookActive||castActive?line:index} timing={timing} playing={playing} run={run} paused={paused} session={backdropSession}
   look={kind.startsWith('art')?undefined:{objectFit:data.contain?'contain':'cover',transform:`translate(${limit(data.pan,-50,50,0)}%,${limit(data.tilt,-50,50,0)}%) scale(${limit(data.zoom,100,220,100)/100})`,filter:`brightness(${limit(data.light,25,130,100)}%)`}}
   emptyLook={{
    backgroundImage:'radial-gradient(ellipse at 50% 35%, color-mix(in srgb, var(--fuf-surface2, #252230) 85%, transparent), var(--fuf-bg, #131118) 85%)',
    filter:`brightness(${limit(data.light,25,130,100)}%)`,
   }}/>
  {kind==='stage'&&ghosts.map(ghost=>(
   <div key={ghost.key} className="cast-ghost" data-cast-ghost="true" data-actor={ghost.id} data-focus={ghost.focus} aria-hidden="true"
    style={{left:`${ghost.x}%`,bottom:`${100-ghost.y}%`,width:`${ghost.width}%`,zIndex:ghost.zIndex}}>
    <span className={`cast-anim-wrap cast-anim-exit cast-anim-${ghost.anim.kind}`} data-cast-anim={ghost.anim.kind}
     style={{'--cast-anim-ms':`${ghost.anim.ms}ms`,animationPlayState:paused?'paused':undefined} as React.CSSProperties}
     onAnimationEnd={()=>setGhosts(prev=>prev.filter(g=>g.key!==ghost.key))}>
     <AssetImg name={ghost.sprite} alt="" style={{transform:`translateX(-50%) scale(${(ghost.flip?-1:1)*ghost.scale/100},${ghost.scale/100})`,transformOrigin:'bottom center'}}/>
    </span>
   </div>
  ))}
  {kind==='stage'&&stageItems.map(({id,actor,snap})=>{
   const enterEntry=enters[id];
   const animClass=enterEntry?`cast-anim-wrap cast-anim-enter cast-anim-${enterEntry.anim.kind}`:'cast-anim-wrap';
   return <button key={id} data-i18n-ignore="" data-sprite={snap.sprite} data-stage-slot={actor.slot} aria-label={actor.name} data-focus={snap.focus} data-selected={false} onClick={()=>select(actor.slot)}
    style={{left:`${snap.x}%`,bottom:`${100-snap.y}%`,width:`${snap.width}%`,zIndex:snap.zIndex}}>
    <span className={animClass} data-cast-anim={enterEntry?enterEntry.anim.kind:undefined}
     style={enterEntry?({'--cast-anim-ms':`${enterEntry.anim.ms}ms`,animationPlayState:paused?'paused':undefined} as React.CSSProperties):undefined}
     onAnimationEnd={enterEntry?()=>setEnters(prev=>{if(prev[id]?.key!==enterEntry.key)return prev;const copy={...prev};delete copy[id];return copy;}):undefined}>
     <AssetImg name={snap.sprite} alt={actor.name} live={{id,actor,slot:actor.slot,outfit:appearanceAt(script,line,id).outfit??''}} style={{transform:`translateX(-50%) scale(${(snap.flip?-1:1)*snap.scale/100},${snap.scale/100})`,transformOrigin:'bottom center'}}/>
    </span>
   </button>;
  })}
  {curtain}
 </>;
 return <div className="theatre" data-kind={kind} data-editing={editing} data-actor-count={players.length} data-paused={paused?'true':undefined} data-look-preview={previewingLook?'true':undefined} data-cast-preview={castActive?cast.timing:undefined} data-cast-ended={endedHere?'true':undefined} style={{'--person':`${100/Math.max(1,players.length)}cqw`} as React.CSSProperties}>
  {editing ? <TheatreEditorFeature.Component
    work={work} players={players} index={index} kind={kind} bg={bg} backdropSession={backdropSession} lock={lock} playing={playing} select={select}
    guard={guard} onClose={()=>setEditing(false)} underCurtain={!!curtain}
    featureName="theatre-editor"
    fallback={<>{viewer}<div className="direction-panel lazy-inline-panel" role="status" aria-live="polite" data-lazy-loading="theatre-editor"><span>演出編集を読み込み中…</span><button type="button" onClick={()=>setEditing(false)}>キャンセル</button></div></>}
    errorClassName="direction-panel"
    errorTitle="演出編集を読み込めませんでした。"
    dismissLabel="キャンセル"
    onDismiss={()=>setEditing(false)}
  /> : viewer}
 </div>;
}

export default TheatreViewer;
