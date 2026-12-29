import {holdCamera} from '../../core/playback';
import {useLayoutEffect,useRef,type CSSProperties,type ReactNode} from 'react';
import {camera,viewTransform,travel,type Camera} from '../../core/curtain';
import {ttsClient} from '../../core/ttsClient';
type Turn={paused?:boolean;index:number;cameraStart?:number;leaving?:boolean};
export function CameraFrame({value,mode,children,lengths,turn,start=0}:{value?:Camera;mode:'from'|'to'|'play';children:ReactNode;lengths?:number[];turn?:Turn;start?:number}){
 const node=useRef<HTMLDivElement>(null);
 const c=camera(value),t=travel(c,lengths,(turn?.index??start)-start);
 const sync=!!(turn&&c.sync&&lengths?.length);
 useLayoutEffect(()=>{
  if(!sync||!turn||turn.paused||!node.current)return;
  let id=0,cancelled=false,tries=0;
  function startTick(){
   if(cancelled)return;
   const found=node.current?.getAnimations()[0];
   if(!found){
    if(tries++<3)id=requestAnimationFrame(startTick);
    return;
   }
   const a=found;
   function tick(){
    if(cancelled)return;
    const elapsed=turn!.cameraStart===undefined?0:Math.max(0,ttsClient.cameraClock-turn!.cameraStart);
    a.currentTime=turn!.leaving?t.total:t.offset+Math.min(lengths![turn!.index-start],elapsed);
    if(!turn!.leaving)id=requestAnimationFrame(tick);
   }
   tick();
  }
  startTick();
  return ()=>{cancelled=true;cancelAnimationFrame(id)};
 },[sync,turn,turn?.paused,turn?.cameraStart,turn?.leaving,lengths,start,t.total,t.offset]);
 if(!value)return <>{children}</>;
 const style={'--cg-from':viewTransform(c.from),'--cg-to':viewTransform(c.to),animationDelay:t.delay+'ms',animationDuration:t.duration+'ms',animationTimingFunction:c.ease,animationPlayState:sync||turn?.paused||holdCamera(!!c.sync,lengths)?'paused':undefined,transform:viewTransform(mode==='to'?c.to:c.from)} as CSSProperties;
 return <div ref={node} className="cg-camera" data-motion={mode} style={style}>{children}</div>;
}
