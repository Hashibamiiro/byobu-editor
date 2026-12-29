import { RangeInput } from './RangeInput';
import {useState,useRef,useEffect} from 'react';
import {erase} from '../core/whiteGap';
export function WhiteGap({file,apply}:{file:Blob;apply:(file:File)=>void}){
 const canvas=useRef<HTMLCanvasElement>(null),original=useRef<ImageData|null>(null);
 const [points,setPoints]=useState<number[]>([]),[tol,setTol]=useState(10),[zoom,setZoom]=useState(1),[status,setStatus]=useState('loading');
 useEffect(()=>{let active=true;original.current=null;setPoints([]);setStatus('loading');
 void createImageBitmap(file).then(im=>{try{if(!active)return;const c=canvas.current!;if(im.width*im.height>16000000)throw Error();c.width=im.width;c.height=im.height;const ctx=c.getContext('2d')!;ctx.drawImage(im,0,0);original.current=ctx.getImageData(0,0,c.width,c.height);setStatus('ready')}finally{im.close()}}).catch(()=>{if(active)setStatus('error')});return()=>{active=false}},[file]);
 useEffect(()=>{const c=canvas.current,src=original.current;if(!src||!c||status!=='ready')return;
 const frame=new ImageData(src.data.slice(),src.width,src.height);erase(frame.data,c.width,c.height,tol);for(const p of points)erase(frame.data,c.width,c.height,tol,p);c.getContext('2d')!.putImageData(frame,0,0)},[points,tol,status]);
 return <div className="art-brief" data-white-gap>
 <strong>白背景の仕上げ</strong><small>外側の白を自動除去します。髪の隙間に残った白だけを拡大してタップしてください。</small>
 <label>白の許容幅 <RangeInput min={0} max={40} value={tol} onChange={e=>setTol(+e.target.value)}/> {tol}</label>
 <div className="art-brief-actions">{[1,2,4,8].map(z=><button type="button" className="llm-settings-btn" key={z} aria-pressed={zoom===z} disabled={zoom===z} onClick={()=>setZoom(z)}>{z}×</button>)}
 <button className="llm-settings-btn" type="button" disabled={!points.length} onClick={()=>setPoints(points.slice(0,-1))}>ひとつ戻す</button>
 <button className="llm-settings-btn" type="button" onClick={()=>{setPoints([]);setTol(10)}}>外周のみに戻す</button></div>
 {status==='error'&&<span role="alert">画像を読み込めません。1600万画素以下の画像を選んでください。</span>}
 <div style={{overflow:'auto',maxHeight:'55vh',background:'repeating-conic-gradient(#333 0% 25%, #555 0% 50%) 0 0/18px 18px'}}>
 <canvas hidden={status!=='ready'} ref={canvas} style={{width:`${zoom*100}%`,maxWidth:'none',height:'auto',cursor:'crosshair',verticalAlign:'top'}} onClick={e=>{const c=e.currentTarget,r=c.getBoundingClientRect(),x=Math.floor((e.clientX-r.left)*c.width/r.width),y=Math.floor((e.clientY-r.top)*c.height/r.height);const a=c.getContext('2d')!.getImageData(x,y,1,1).data;if(a[3]&&Math.min(a[0],a[1],a[2])>=255-tol)setPoints(p=>[...p,y*c.width+x])}}/></div>
 <button type="button" className="llm-settings-btn llm-settings-btn--primary" disabled={status!=='ready'} onClick={()=>{const c=canvas.current!;const src=original.current;c.toBlob(b=>{if(c!==canvas.current||src!==original.current)return;if(b)apply(new File([b],'cutout.png',{type:'image/png'}));else setStatus('error')})}}>透過PNGをプレビューに反映</button>
 </div>
}