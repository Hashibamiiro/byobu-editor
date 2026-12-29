import {useEffect,useRef} from 'react';
import {reframe,type View} from '../../core/curtain';
type Point={x:number;y:number};
export function CameraHandle({view,change}:{view:View;change:(v:View)=>void}){
 const el=useRef<HTMLDivElement>(null),latest=useRef({view,change});latest.current={view,change};
 useEffect(()=>{
  const node=el.current!;const fingers=new Map<number,Point>();
  let lastTap=0,lastPos={x:0,y:0},tap=false,downAt=0,origin=lastPos;
  function send(v:View){latest.current.view=v;latest.current.change(v)}
  function reset(){send({zoom:100,x:50,y:50})}
  function wheel(e:WheelEvent){e.preventDefault();const r=node.getBoundingClientRect(),v=latest.current.view;
   send(reframe(v,v.zoom*Math.exp(-e.deltaY*(e.deltaMode?0.04:0.0015)),100*(e.clientX-r.left)/r.width,100*(e.clientY-r.top)/r.height,0,0))}
  function measure(){const [a,b=a]=[...fingers.values()];return {x:(a.x+b.x)/2,y:(a.y+b.y)/2,d:Math.hypot(a.x-b.x,a.y-b.y)}}
  function down(e:PointerEvent){if(e.button!==0||fingers.size>=2)return;
   node.setPointerCapture(e.pointerId);origin={x:e.clientX,y:e.clientY};fingers.set(e.pointerId,origin);tap=fingers.size===1;downAt=e.timeStamp}
  function move(e:PointerEvent){if(!fingers.has(e.pointerId))return;
   const a=measure();fingers.set(e.pointerId,{x:e.clientX,y:e.clientY});const b=measure();
   if(Math.hypot(b.x-origin.x,b.y-origin.y)>5)tap=false;
   const r=node.getBoundingClientRect(),v=latest.current.view;
   if(a.x===b.x&&a.y===b.y&&a.d===b.d)return;
   send(reframe(v,a.d>1?v.zoom*b.d/a.d:v.zoom,100*(a.x-r.left)/r.width,100*(a.y-r.top)/r.height,100*(b.x-a.x)/r.width,100*(b.y-a.y)/r.height));
  }
  function up(e:PointerEvent){if(!fingers.delete(e.pointerId))return;
   if(e.type==='pointerup'&&tap&&e.timeStamp-downAt<350){
    if(lastTap&&e.timeStamp-lastTap<350&&Math.hypot(lastPos.x-e.clientX,lastPos.y-e.clientY)<24){reset();lastTap=0}
    else{lastTap=e.timeStamp;lastPos={x:e.clientX,y:e.clientY}}
   }else lastTap=0;tap=false;
  }
  node.addEventListener('wheel',wheel,{passive:false});node.onpointerdown=down;node.onpointermove=move;node.onpointerup=up;node.onpointercancel=up;node.onlostpointercapture=up;
  return ()=>{node.removeEventListener('wheel',wheel);node.onpointerdown=node.onpointermove=node.onpointerup=node.onpointercancel=node.onlostpointercapture=null};
 },[]);
 return <div className="camera-handle" ref={el} title="ドラッグで移動・ホイール／ピンチで拡大縮小・ダブルタップで全景"/>;
}
