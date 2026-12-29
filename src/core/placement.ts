export type Pose={x:number;y:number;scale:number;emotion?:string;auto:boolean;flip:boolean;z:number};
export type Direction={actors?:Record<string,Partial<Pose>>;zoom?:number;light?:number;pan?:number;tilt?:number;contain?:boolean};
export function limit(x:number|undefined,min:number,max:number,def:number){return Number.isFinite(x)?Math.min(max,Math.max(min,x!)):def}
export function place(p:Partial<Pose>|undefined,i:number,count:number):Pose{
 return {x:limit(p?.x,0,100,(i+.5)*100/count),auto:p?.auto!==false,y:limit(p?.y,100,120,100),scale:limit(p?.scale,35,160,100),flip:p?.flip===true,z:limit(p?.z,0,9,1)}
}
// Resolve display coordinates only. Never write collision offsets to the script.
export function arrange(input:(Partial<Pose>|undefined)[],moving=-1){
 const poses=input.map((p,i)=>place(p,i,input.length));
 const occupied=poses.filter(p=>!p.auto).map(p=>p.x);
 const order=poses.map((_,i)=>i).filter(i=>poses[i].auto);
 const rank=(i:number)=>i===moving?-1:input[i]?.x===undefined?1:0;
 order.sort((a,b)=>rank(a)-rank(b));
 const gap=Math.min(20,64/input.length);
 for(const i of order){
  const p=poses[i],distance=(x:number)=>Math.min(...occupied.map(v=>Math.abs(v-x)));
  if(distance(p.x)<gap){
   const points=[...occupied].sort((a,b)=>a-b);
   const choices=[0,100,...points.flatMap(x=>[x-gap,x+gap]),...points.slice(1).map((x,k)=>(x+points[k])/2)].filter(x=>x>=0&&x<=100);
   const score=(x:number)=>1e4*Math.max(0,gap-distance(x))+Math.abs(x-p.x)+2*Math.max(0,gap/2-Math.min(x,100-x));
   p.x=choices.reduce((best,x)=>score(x)<score(best)?x:best);
  }
  occupied.push(p.x);
 }
 return poses;
}
export type Book={base:Direction;scenes:Record<number,Direction>;lines:Record<number,Direction>;presets?:{name:string;value:Direction}[]};
// Plain entries are legacy snapshots. Keep a rendered snapshot beside overrides for old readers.
type Layer=Direction & {changes?:Record<string,unknown>};
function patchTree(source:any,delta:any){
 const out={...source};
 for(const [k,v] of Object.entries(delta)){
  if(['__proto__','constructor','prototype','changes'].includes(k))continue;
  if(v===null)delete out[k];else out[k]=typeof v==='object'?patchTree(out[k],v):v;
 }
 return out;
}
function changes(a:any,b:any):Record<string,unknown>{
 const out:Record<string,unknown>=Object.create(null);
 for(const k of new Set([...Object.keys(a),...Object.keys(b)])){
  if(k==='changes'||a[k]===b[k])continue;
  if(typeof (a[k]??b[k])==='object'){
   const child=changes(a[k]??{},b[k]??{});if(Object.keys(child).length)out[k]=child;
  }else out[k]=b[k]??null;
 }
 return out;
}
function resolve(parent:Direction,d?:Layer):Direction{return !d?parent:d.changes?patchTree(parent,d.changes):d}
function scene(book:Book,index:number){
 const start=Object.keys(book.scenes).reduce((last,k)=>+k<=index?Math.max(last,+k):last,-1);
 return resolve(book.base,book.scenes[start]);
}
export function at(book:Book,index:number):Direction{return resolve(scene(book,index),book.lines[index])}
export function record(book:Book,scope:'base'|'scenes'|'lines',i:number,draft:Direction,fixed:boolean):Layer{
 if(fixed)return structuredClone(draft);
 const visible=at(book,i);
 const dest=scope==='base'?book.base:scope==='scenes'?scene(book,i):visible;
 const value=patchTree(dest,changes(visible,draft));
 if(scope==='base')return value;
 const parent=scope==='scenes'?book.base:scene(book,i);
 return {...value,changes:changes(parent,value)};
}
export function refresh(book:Book){
 for(const group of ['scenes','lines'] as const)for(const k of Object.keys(book[group])){
  const entry:Layer=book[group][+k];if(!entry.changes)continue;
  if(group==='lines'&&!Object.keys(entry.changes).length){delete book.lines[+k];continue;}
  book[group][+k]=Object.assign({},group==='scenes'?scene(book,+k):at(book,+k),{changes:entry.changes});
 }
}
export class History<T>{
 values:T[];cursor=0;
 constructor(initial:T){this.values=[initial]}
 push(value:T,merge=false){
  if(!merge||!this.cursor)this.cursor++;
  this.values.splice(this.cursor,Infinity,value);
  if(this.cursor>80){this.values.shift();this.cursor--}
 }
 move(step:number){this.cursor=Math.min(this.values.length-1,Math.max(0,this.cursor+step));return this.values[this.cursor]}
}
export function track(book:Book,target:string,count:number,field=""){
 const key=(d:Direction)=>{
  const p=d.actors?.[target];
  const values:Record<string,unknown>=target==='@bg'?{light:d.light??100,zoom:d.zoom??100,pan:d.pan??0,tilt:d.tilt??0,contain:!!d.contain}:{x:p?.x??'auto',y:p?.y??100,scale:p?.scale??100,z:p?.z??1,auto:p?.auto!==false,flip:!!p?.flip,emotion:p?.emotion||''};
  return JSON.stringify(field&&field in values?values[field]:values);
 };
 const base=key(book.base);let prev=base,start=-1,end=count-1;
 const rows=Array.from({length:count},(_,i)=>{
  const value=book.scenes[i]?key(resolve(book.base,book.scenes[i])):prev;
  const reset=value!==prev&&value===base;
  if(value!==prev)start=value===base?-1:i;
  prev=value;
  return {start,end,dot:!!book.lines[i]&&key(at(book,i))!==value,reset,boundary:!!book.scenes[i]};
 });
 for(let i=count-1;i>=0;i--){if(rows[i].start!==rows[i+1]?.start)end=i;rows[i].end=end}
 return rows;
}
export function initialScope(index:number,cg:boolean){return index===0?'base':cg?'scenes':'lines'}
// Release the selected property to its parent, without copying the whole parent pose.
export function releaseField(book:Book,scope:'lines'|'scenes'|'base',i:number,draft:Direction,target:string,field:string):Direction{
 const parent:Direction=scope==='lines'?scene(book,i):scope==='scenes'?book.base:{};
 if(target==='@bg'){
  if(!['zoom','light','pan','tilt','contain'].includes(field))return draft;
  return patchTree(draft,{[field]:parent[field as keyof Direction]??null});
 }
 if(!['x','y','z','scale','auto','flip','emotion'].includes(field))return draft;
 const value=parent.actors?.[target]?.[field as keyof Pose];
 if(draft.actors?.[target]?.[field as keyof Pose]===value)return draft;
 return patchTree(draft,{actors:{[target]:{[field]:value??null}}});
}
export function cueSymbol(m:{dot:boolean;boundary:boolean;start:number;reset?:boolean},i:number){
 if(m.dot)return m.boundary?'◈':'●';
 return m.reset?'↩':m.start===i?'◆':m.boundary?'◇':'';
}