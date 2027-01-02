export type Art={savedCamera?:Camera;camera?:Camera;asset:string;enter?:string;exit?:string;ms?:number;exitMs?:number;endLine?:number};
type Line={art?:Art};
// endLine is inclusive, one-based like the script UI. Legacy cues last one line.
export function cueAt(lines:readonly Line[],index:number){
 if(index<0||index>=lines.length)return null;
 for(let start=index;start>=0;start--){
  const art=lines[start].art;if(!art?.asset)continue;
  const end=Number.isSafeInteger(art.endLine)?Math.min(lines.length-1,Math.max(start,art.endLine!-1)):start;
  return index<=end?{start,end,art}:null;
 }
 return null;
}
export function editCue<T extends Line>(lines:T[],start:number,end:number,art:Art|null):T[]{
 if(!Number.isInteger(start)||!Number.isInteger(end)||start<0||end<start||end>=lines.length)throw Error('CGの表示範囲を確認してください。');
 if(art){
  if(!art.asset.trim())throw Error('画像を選択してください。');
  const previous=cueAt(lines,start-1);
  if((previous&&previous.end>=start)||lines.slice(start+1,end+1).some(l=>l.art?.asset))throw Error('別のCGと重なるため保存できません。先に表示範囲を短くしてください。');
 }
 const next=lines.slice();const row={...lines[start]};
 if(art){row.art={...art,endLine:end+1};if(end===start)delete row.art.endLine}else delete row.art;
 next[start]=row;return next;
}
export function imageName(file:string,names:string[]){
 let base=file.replace(/\.[^.]+$/,'').replace(/[^\p{L}\p{N}_-]/gu,'_').slice(0,80)||'cg';
 if(base in Object.prototype||base==='prototype')base='cg_'+base;
 const taken=new Set(names);let name=base;
 for(let i=2;taken.has(name);i++)name=`${base}_${i}`;
 return name;
}
export type View={zoom:number;x:number;y:number};
export type Camera={sync?:boolean;before?:number;after?:number;from:View;to:View;ms:number;ease:'linear'|'ease-in-out'};
const bounded=(n:number|undefined,min:number,max:number,fallback:number)=>Number.isFinite(n)?Math.max(min,Math.min(max,n!)):fallback;
export function camera(input?:Partial<Camera>):Camera{
 const point=(v:View|undefined,zoom:number)=>({zoom:bounded(v?.zoom,100,300,zoom),x:bounded(v?.x,0,100,50),y:bounded(v?.y,0,100,50)});
 return {sync:input?.sync===true,before:bounded(input?.before,0,120000,0),after:bounded(input?.after,0,120000,0),from:point(input?.from,150),to:point(input?.to,100),ms:bounded(input?.ms,100,120000,6000),ease:input?.ease==='linear'?'linear':'ease-in-out'};
}
export function viewTransform({zoom,x,y}:View){
 return `translate(${(100-zoom)*x/100}%, ${(100-zoom)*y/100}%) scale(${zoom/100})`;
}
// Pointer and displacement are viewport percentages. Preserve the image point under the fingers.
export function reframe(v:View,z:number,x:number,y:number,dx:number,dy:number):View{
 const zoom=bounded(z,100,300,v.zoom);
 if(zoom===100)return {zoom,x:50,y:50};
 const axis=(a:number,p:number,d:number)=>bounded(((p*100+(v.zoom-100)*a)*zoom/v.zoom-(p+d)*100)/(zoom-100),0,100,a);
 return {zoom,x:axis(v.x,x,dx),y:axis(v.y,y,dy)};
}
export function travel(c:Camera,lengths:number[]=[],index=0){
 const useAudio=c.sync&&lengths.some(v=>v>0)&&lengths.every(v=>Number.isFinite(v)&&v>=0);
 const total=useAudio?lengths.reduce((n,v)=>n+v,0):c.ms;
 const offset=useAudio?lengths.slice(0,index).reduce((n,v)=>n+v,0):0;
 const before=c.before??0,after=c.after??0;
 const factor=Math.min(1,Math.max(0,total-1)/Math.max(1,before+after));
 return {total,offset,delay:before*factor,duration:Math.max(1,total-(before+after)*factor)};
}
export function toggleCamera(art:Art,enabled:boolean):Art{
 const {camera:active,savedCamera,...rest}=art;
 return enabled?{...rest,camera:camera(active??savedCamera)}:{...rest,savedCamera:active??savedCamera};
}
