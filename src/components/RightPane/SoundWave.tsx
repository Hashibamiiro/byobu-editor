import {useEffect,useRef,useState} from 'react';
import {waveShift,type SoundTrack} from '../../core/sound';
import {isInfoOnlyLine,lineAudioText} from '../../core/playback';
import type {CartridgeRecord,AssetRecord} from '../../types/storage';
import {db} from '../../db/database';
import {ttsClient} from '../../core/ttsClient';
import {RangeInput} from '../RangeInput';

type Props={work:CartridgeRecord;imports:AssetRecord[];t:SoundTrack;change:(v:Partial<SoundTrack>)=>void};
export function envelope(parts:AudioBuffer[]){
 const total=parts.reduce((s,b)=>s+b.length,0),bins=new Float32Array(600);
 let base=0;
 for(const part of parts){
  for(let c=0;c<part.numberOfChannels;c++){
   const a=part.getChannelData(c);
   for(let i=0;i<a.length;i++){
    const k=Math.floor((base+i)*600/total);bins[k]=Math.max(bins[k],Math.abs(a[i]));
   }
  }
  base+=part.length;
 }
 const max=Math.max(.001,...bins);
 const points=Array.from(bins,(v,i)=>`${i},${Math.round(47*v/max)}`);
 return {ms:total*1000/parts[0].sampleRate,d:'M0,0L'+points.join(' ')+' '+points.reverse().map(p=>p.replace(',',',-')).join(' ')+'Z'};
}
export type Peaks=ReturnType<typeof envelope>;
const draftCancels=new Map<HTMLInputElement,()=>void>();
if(typeof window!=='undefined'){
 window.addEventListener('keydown',e=>{
  if(e.key!=='Escape'||e.isComposing||e.defaultPrevented)return;
  const target=e.target;
  if(!(target instanceof HTMLInputElement)||target.dataset.typing!=='yes'||!target.closest('.sound-wave'))return;
  const cancel=draftCancels.get(target);
  if(!cancel)return;
  e.preventDefault();e.stopImmediatePropagation();
  cancel();
 },true);
}
type DraftProps={'aria-label':string;className?:string;value:number;min:number;max:number;apply:(v:number)=>void};
export function DraftNumber({value,min,max,apply,...rest}:DraftProps){
 const label=rest['aria-label'];
 const [raw,setRaw]=useState<string|null>(null);
 const ref=useRef<HTMLInputElement>(null);
 useEffect(()=>{
  const el=ref.current;if(!el)return;
  const cancel=()=>setRaw(null);
  draftCancels.set(el,cancel);
  return ()=>{draftCancels.delete(el)};
 },[]);
 useEffect(()=>{setRaw(null)},[label]);
 const commit=()=>{
  if(raw!==null&&raw.trim()!==''&&Number.isFinite(+raw)){
   const next=Math.min(max,Math.max(min,Math.round(Number(raw))));
   if(next!==Math.round(value))apply(next);
  }
  setRaw(null);
 };
 return <input ref={ref} type="number" className={rest.className} aria-label={label} min={min} max={max} step={1} value={raw??Math.round(value)}
  data-typing={raw===null?'no':'yes'}
  onChange={e=>setRaw(e.target.value)}
  onKeyDown={e=>{
   if(e.nativeEvent.isComposing)return;
   if(e.key==='Escape'&&raw!==null){e.preventDefault();e.stopPropagation();setRaw(null)}
   else if(e.key==='Enter'){e.preventDefault();e.currentTarget.blur()}
  }}
  onBlur={commit}/>;
}
export function SoundWave({work,imports,t,change}:Props){
 const [open,show]=useState(false),[data,set]=useState<{voice?:Peaks;fx:Peaks}>(),[error,warn]=useState('');
 const [span,hold]=useState<[number,number]>();
 const drag=useRef<{id:number;x:number;scale:number;original:Partial<SoundTrack>}|null>(null);
 const script=work.card.data.extensions!.byobu!,asset=imports.find(a=>a.name===t.asset);
 useEffect(()=>{
  let stale=false;set(undefined);warn('');if(!open)return;
  async function load(){
   const rec=asset??await db.assets.get([work.id,t.asset]);if(!rec||stale)throw Error();
   const ctx=new OfflineAudioContext(1,1,24000);
   const fx=envelope([await ctx.decodeAudioData(await rec.blob.arrayBuffer())]);
   if(stale)return;
   let voice:Peaks|undefined;
   try{
    const i=t.start-1,l=script.lines[i];
    if(l&&!isInfoOnlyLine(l)&&!ttsClient.isStaleLine(i)){
     const take=ttsClient.chosen(i);
     const parts=take?[await ttsClient.takeData(take)]:await ttsClient.original(l.audioParts,script.cast[l.speaker].voice,lineAudioText(l),i);
     if(parts.length)voice=envelope(await Promise.all(parts.map(p=>ctx.decodeAudioData(p.slice(0)))));
    }
   }catch{/* A missing voice must not trigger generation. */}
   if(!stale)set({voice,fx});
  }
  void load().catch(()=>{if(!stale)warn('音源を読み込めません。')});return ()=>{stale=true};
 },[open,t.asset,t.start,asset,script,work.id]);
 const length=data?.voice?.ms??0,offset=t.offsetMs??0;
 const start=t.timing==='after'?length+offset:t.timing==='before'?-offset:offset;
 const max=Math.max(1,Math.round(data?.fx.ms??1));
 const a=Math.min(max-1,t.trimStartMs??0),b=Math.min(max,t.trimEndMs??max);
 const origin=start-a;
 const [left,right]=span??[Math.min(0,origin)-500,Math.max(length,origin+max)+500];
 const cursor=useRef<SVGLineElement>(null);
 const [running,setRunning]=useState(false);
 useEffect(()=>{
  if(!open||!data)return;
  function hide(){cursor.current?.setAttribute('visibility','hidden')}
  function status(ev:Event){const d=(ev as CustomEvent).detail;setRunning(d.active);if(!d.active)hide()}
  function clock(ev:Event){
   const {line,ms,trackMs}=(ev as CustomEvent).detail,elapsed=trackMs?.[t.id];
   const pos=Number.isFinite(elapsed)&&elapsed>=0&&elapsed<=b-a?start+elapsed:line===t.start-1?ms:NaN;
   if(!Number.isFinite(pos)||pos<left||pos>right){hide();return}
   cursor.current?.setAttribute('transform',`translate(${px(pos)} 0)`);
   cursor.current?.setAttribute('visibility','visible');
  }
  window.addEventListener('byobu-preview-clock',clock);window.addEventListener('byobu-preview-state',status);window.addEventListener('byobu-sample-end',hide);
  return ()=>{window.removeEventListener('byobu-preview-clock',clock);window.removeEventListener('byobu-preview-state',status);window.removeEventListener('byobu-sample-end',hide);hide()};
 },[open,data,left,right,start,t.id,t.start,a,b]);
 const px=(v:number)=>(v-left)*1000/(right-left);
 function adjust(delta:number){change(waveShift(t.timing,offset,delta))}
 function lane(p:Peaks,pos:number,y:number,role:'voice'|'fx'){return <svg className={`wave-lane wave-lane-${role}`} x={px(pos)} y={y} width={1000*p.ms/(right-left)} height={68} viewBox="0 -50 600 100" preserveAspectRatio="none"><rect y={-50} width={600} height={100} opacity=".12"/><path d={p.d}/></svg>}
 return <details onToggle={e=>show(e.currentTarget.open)} className="sound-wave"><summary style={{cursor:'pointer',padding:'8px 0'}}>波形で調整</summary>
 {!data?<small>{error||'波形を準備中…'}</small>:<>
 <div style={{fontSize:13}}>上：台詞 {data.voice?`${(length/1000).toFixed(2)}秒`:'未準備'} ／ 下：効果音（左右にドラッグ）</div>
 <svg className="wave-canvas" aria-label="効果音の位置調整" viewBox="0 0 1000 180" preserveAspectRatio="none"
 onPointerDown={e=>{if(!e.isPrimary||e.button!==0)return;e.currentTarget.setPointerCapture(e.pointerId);hold([left,right]);drag.current={id:e.pointerId,x:e.clientX,scale:(right-left)/e.currentTarget.getBoundingClientRect().width,original:{timing:t.timing,offsetMs:t.offsetMs}}}}
 onPointerMove={e=>{const d=drag.current;if(d?.id===e.pointerId)change(waveShift(d.original.timing,d.original.offsetMs??0,(e.clientX-d.x)*d.scale))}}
 onPointerCancel={e=>{const d=drag.current;if(d?.id===e.pointerId)change(d.original)}} onLostPointerCapture={()=>{drag.current=null;hold(undefined)}}>
 {data.voice&&lane(data.voice,0,5,'voice')}{lane(data.fx,origin,85,'fx')}
 <rect className="wave-trimmed" x={px(origin)} y={85} width={px(start)-px(origin)} height={68}/>
 <rect className="wave-trimmed" x={px(origin+b)} y={85} width={px(origin+max)-px(origin+b)} height={68}/>
 <line className="wave-trim" x1={px(origin+b)} x2={px(origin+b)} y1={80} y2={160} strokeWidth={3}/>
 {[0,length].map((n,i)=><line key={i} className="wave-speech" x1={px(n)} x2={px(n)} y1={0} y2={160} strokeDasharray={i?'6 5':undefined} strokeWidth={2}/>)}
 <line className="wave-trim" x1={px(start)} x2={px(start)} y1={80} y2={160} strokeWidth={4}/>
 <line ref={cursor} className="wave-playhead" visibility="hidden" x1={0} x2={0} y1={0} y2={178} strokeWidth={2} vectorEffect="non-scaling-stroke"/></svg>
 <div style={{display:'flex',alignItems:'center',gap:6,flexWrap:'wrap'}}><button type="button" onClick={()=>adjust(-50)}>−50ms</button><span>{t.timing==='after'?'終了後':t.timing==='before'?'開始前':'開始後'} <DraftNumber aria-label="波形の時間差" min={0} max={30000} value={offset} apply={v=>change({offsetMs:v})}/>ms</span><button type="button" onClick={()=>adjust(50)}>＋50ms</button>
 <button onClick={()=>change({timing:'start',offsetMs:0})}>位置を初期化</button>
 <button className="mix-request" onClick={()=>window.dispatchEvent(running?new Event('byobu-preview-stop'):new CustomEvent('byobu-preview-request',{detail:{line:t.start-1,continuous:false}}))}>{running?'■ 試聴停止':'▶ 波形で試聴'}</button></div>
 <details><summary style={{cursor:'pointer',paddingBlock:9}}>使用範囲（元音源を保持） {a}〜{b}ms</summary>
 {(['開始','終了'] as const).map((name,i)=>{
  const min=i?a+1:0,limit=i?max:b-1;
  const update=(ms:number)=>{const value=Math.min(limit,Math.max(min,Math.round(ms)));change(i?{trimEndMs:value===max?undefined:value}:{trimStartMs:value||undefined})};
  return <label key={name} style={{display:'flex',gap:4,alignItems:'center'}}>{name}<RangeInput type="range" aria-label={`使用${name}`} style={{minWidth:0,width:0,flex:1}} min={min} max={limit} value={i?b:a} onChange={e=>update(+e.target.value)}/><DraftNumber aria-label={`使用${name}ms`} min={min} max={limit} value={i?b:a} apply={update}/>ms</label>
 })}
 <button onClick={()=>change({trimStartMs:undefined,trimEndMs:undefined})}>全範囲に戻す</button>
 <small>暗い部分は再生しません。鑑賞版は既定で使用範囲を切り出します。別の用途でも使う場合や全体収録を選ぶ場合は元音源全体も含まれます。</small></details>
 <small>実線：台詞開始 ／ 点線：終了。波形は音源ごとに拡大表示。{t.reach!=='timeline'&&t.overlap&&t.timing==='before'?'重ね再生では前の台詞の最終パートが上限です。':''}</small>
 </>}
 </details>;
}