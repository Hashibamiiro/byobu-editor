import {stillTheWork} from '../../core/settingsImportText';
import {assetMeta} from '../../core/assetMeta';
import {startMaterials,withMeta} from '../../core/assetTrash';
import {useEditorControl} from '../../store/editorControls';
import {db} from '../../db/database';
import {uuid} from '../../core/stable';
import {SoundWave} from './SoundWave';
import {setSoundLine} from '../../store/soundNav';
import {SoundTimeline} from './SoundTimeline';
import {IconButton} from '../IconControls';
import {RangeInput} from '../RangeInput';
import {CHARX_LIMITS} from '../../core/charxParser';
import {clipRange,validSounds} from '../../core/sound';
import {smoothLoopBuffer,smoothsLoop} from '../../core/soundLoop';
import {assetResolver} from '../../core/assetResolver';
import {ttsClient} from '../../core/ttsClient';
import {AUDIO_EXT_MIMES,resolveAudioCandidate} from '../../core/audioMime.ts';
import type {AssetRecord} from '../../types/storage';
import {useState,useRef,useEffect,useLayoutEffect} from 'react';
import {activateFloatingWindow, registerFloatingWindow} from '../floatingStack';
import type {MutableRefObject} from 'react';
import type {SoundTrack} from '../../core/sound';
import type {CartridgeRecord} from '../../types/storage';
import './soundEditor.css';

const kinds=['bgm','ambient','se'] as const;
const labels={bgm:'BGM',ambient:'環境音',se:'効果音'};
function SoundDetails({t,change}:{t:SoundTrack;change:(patch:Partial<SoundTrack>)=>void}){
 const timing=t.timing??'start';
 const tail=t.tail??'cut';
 function duration(key:'offsetMs'|'fadeInMs'|'fadeOutMs',label:string){
  return <label>{label}<input type="number" inputMode="numeric" min={0} max={30000} placeholder="0" value={t[key]??''}
   onChange={e=>change({[key]:e.target.value===''?undefined:Math.min(30000,Math.max(0,Math.round(+e.target.value)))})}/>ms</label>;
 }
 if(t.kind==='se')return t.loop?<small>ループを解除すると再生タイミングを設定できます。</small>:<details className="sound-details">
  <summary>再生タイミング・終了時の動作</summary>
  <div>
   <label>開始行の音声<select value={timing} onChange={e=>change({timing:e.target.value as SoundTrack['timing'],tail:t.tail??(e.target.value==='after'?'wait':undefined)})}>
    <option value="before">開始より前</option><option value="start">開始から</option><option value="after">終了から</option>
   </select></label>
   {duration('offsetMs',timing==='before'?'先行時間':'遅延時間')}
   {timing==='before'&&<label><input type="checkbox" checked={t.overlap??false} onChange={e=>change({overlap:e.target.checked})}/>前の台詞に重ねる（通し再生時）</label>}
   {timing==='before'&&t.overlap&&<label>先行範囲<select value={t.reach??'previous'} onChange={e=>change({reach:e.target.value as SoundTrack['reach']})}><option value="previous">直前の台詞まで</option><option value="timeline">指定時間まで遡る</option></select></label>}
   <label>終了行で<select value={tail} onChange={e=>change({tail:e.target.value as SoundTrack['tail']})}>
    <option value="cut">効果音を止める</option><option value="wait">鳴り終わるまで待つ</option>
   </select></label>
  </div>
 </details>;
 return <details className="sound-details">
  <summary>フェード・発話中の音量</summary>
  <div>
   {duration('fadeInMs','フェードイン')}{duration('fadeOutMs','フェードアウト')}
   <label><input type="checkbox" checked={t.duck!==undefined} onChange={e=>change({duck:e.target.checked?Math.round(t.volume/2):undefined})}/>発話中だけ音量を変更</label>
   {t.duck!==undefined&&<label>発話中の音量<input type="number" inputMode="numeric" min={0} max={100} value={t.duck} onChange={e=>change({duck:Math.min(100,Math.max(0,Math.round(+e.target.value)))})}/>%</label>}
  </div>
 </details>;
}
export function SoundEditor({work,line,close,guard}:{work:CartridgeRecord;line:number;close:()=>void;guard?:MutableRefObject<(()=>boolean)|null>}){
 const script=work.card.data.extensions!.byobu!;
 const count=script.lines.length;
 function blank(kind:SoundTrack['kind']):SoundTrack{
  const start=kind==='se'?line+1:1;
  return {kind,id:uuid(),asset:'',start,end:kind==='se'?start:count,volume:50,loop:kind!=='se',enabled:true};
 }
 const [rows,setRows]=useState(()=>{
  const saved=[...script.sounds??[]];
  for(const k of kinds)if(!saved.some(t=>t.kind===k))saved.push(blank(k));
  return saved;
 });
 const dialog=useRef<HTMLDialogElement>(null);
 const drag=useRef<{id:number;x:number;y:number}>();
 const moved=useRef(false);
 const [minimized,setMinimized]=useState(false);
 const minRef=useRef(false);
 const savedScroll=useRef(0);
 const restoring=useRef(false);
 const wasMobile=useRef(innerWidth<700);
 function bounds(){
  if(innerWidth<700)return {left:0,top:0,right:innerWidth,bottom:innerHeight};
  const shell=document.querySelector('.byobu-shell');
  if(shell?.getAttribute('data-art')==='false'){
   const read=document.querySelector('.byobu-chat-scroll')?.getBoundingClientRect();
   if(read&&read.width>0&&read.height>0)return {left:read.left,top:read.top,right:read.right,bottom:read.bottom};
  }
  return {left:0,top:0,right:innerWidth,bottom:innerHeight};
 }
 /** Safe-area insets resolved by CSS (--float-safe-*: env(safe-area-inset-*)). */
 function safeInset(el:HTMLElement,side:'top'|'right'|'bottom'|'left'){
  const value=parseFloat(getComputedStyle(el).getPropertyValue(`--float-safe-${side}`));
  return Number.isFinite(value)&&value>0?value:0;
 }
 function place(x:number,y:number){
  const el=dialog.current!;
  const b=bounds();
  const minX=b.left+safeInset(el,'left'),maxX=Math.max(minX,b.right-safeInset(el,'right')-el.offsetWidth);
  const minY=b.top+safeInset(el,'top'),maxY=Math.max(minY,b.bottom-safeInset(el,'bottom')-el.offsetHeight);
  el.style.left=`${Math.max(minX,Math.min(x,maxX))}px`;
  el.style.top=`${Math.max(minY,Math.min(y,maxY))}px`;
 }
 function resetPosition(){
  moved.current=false;
  const el=dialog.current!;
  const pane=document.querySelector('.byobu-right')?.getBoundingClientRect();
  const area=pane&&pane.width>0&&pane.height>0?pane:bounds();
  const w='width' in area?area.width:area.right-area.left;
  const h='height' in area?area.height:area.bottom-area.top;
  place(area.left+(w-el.offsetWidth)/2,area.top+(h-el.offsetHeight)/2);
 }
 function toggleMinimize(){
  const el=dialog.current!;
  if(minimized){
   restoring.current=true;minRef.current=false;setMinimized(false);
  }else{
   savedScroll.current=el.scrollTop;minRef.current=true;setMinimized(true);
  }
 }
 useLayoutEffect(()=>{
  const el=dialog.current;
  if(!el||minimized||!restoring.current)return;
  restoring.current=false;
  el.scrollTop=savedScroll.current;
  place(el.offsetLeft,el.offsetTop);
 },[minimized]);
 useLayoutEffect(()=>{
  const el=dialog.current!;
  function fit(){
   if(!el.open)el.show();
   if(innerWidth<700){
    wasMobile.current=true;
    moved.current=false;drag.current=undefined;
    el.style.removeProperty('left');el.style.removeProperty('top');
    el.style.removeProperty('max-height');
    return;
   }
   const fromMobile=wasMobile.current;
   wasMobile.current=false;
   const pane=document.querySelector('.byobu-right')?.getBoundingClientRect();
   if(pane&&pane.width>0){
    el.style.setProperty('--sound-pane-width',`${pane.width-16}px`);
    el.style.setProperty('--sound-pane-height',`${pane.height-16}px`);
   }
   const shell=document.querySelector('.byobu-shell');
   if(shell?.getAttribute('data-art')==='false'){
    const read=document.querySelector('.byobu-chat-scroll')?.getBoundingClientRect();
    if(read&&read.width>0&&read.height>0)el.style.maxHeight=`${Math.max(120,read.height-16)}px`;
   }else el.style.removeProperty('max-height');
   if(fromMobile){moved.current=false;resetPosition();}
   else if(minRef.current||moved.current)place(el.offsetLeft,el.offsetTop);else resetPosition();
  }
  fit();
  const observer=new ResizeObserver(fit);
  observer.observe(el);
  const pane=document.querySelector('.byobu-right');if(pane)observer.observe(pane);
  window.addEventListener('resize',fit);
  return ()=>{observer.disconnect();window.removeEventListener('resize',fit);el.close()};
 },[]);
 useLayoutEffect(()=>registerFloatingWindow(dialog.current),[]);
 useLayoutEffect(()=>{if(!minimized)activateFloatingWindow(dialog.current)},[minimized]);
 const [library,setLibrary]=useState<AssetRecord[]>([]);
 const [imports,setImports]=useState<AssetRecord[]>([]);
 const [busy,setBusy]=useState(true);
 const [error,report]=useState('');
 const [original]=useState(()=>JSON.stringify(script.sounds??[]));
 const tracks=rows.filter(t=>t.asset);
 const dirty=JSON.stringify(tracks)!==original;
 const player=useRef<HTMLAudioElement>(null);
 const looper=useRef<{ctx:AudioContext;level:GainNode}|null>(null);
 // An audition takes the one voice of the app, and gives it back when it ends.
 const turn=useRef<(()=>void)|null>(null);
 function giveBack(){const release=turn.current;turn.current=null;release?.()}
 function takeTurn(){
  ttsClient.cancelTurn(true);
  const release=ttsClient.bindTurn({onRelease:()=>{if(turn.current===release){turn.current=null;stop()}}});
  turn.current=release;
 }
 const [playing,setPlaying]=useState('');
 const [muted,setMuted]=useState<Record<string,boolean>>({});
 const mutedRef=useRef(muted);
 const [mix,setMix]=useState(-1);
 useEffect(()=>{mutedRef.current=muted},[muted]);
 useEffect(()=>()=>{for(const id of Object.keys(mutedRef.current))window.dispatchEvent(new CustomEvent('byobu-mute',{detail:{id,muted:false}}))},[]);
 useEffect(()=>{
  function state(ev:Event){const d=(ev as CustomEvent).detail;setMix(d.active?d.line:-1)}
  window.addEventListener('byobu-preview-state',state);window.addEventListener('byobu-preview-stop',stop);
  return ()=>{window.removeEventListener('byobu-preview-state',state);window.removeEventListener('byobu-preview-stop',stop)};
 },[]);
 function sortKind(k:SoundTrack['kind']){
  const sorted=rows.filter(t=>t.kind===k).sort((a,b)=>(a.start||Infinity)-(b.start||Infinity));
  let i=0;setRows(rows.map(t=>t.kind===k?sorted[i++]:t));
 }
 const sounds=[...library,...imports];
 function stopLooper(){const running=looper.current;looper.current=null;if(running)void running.ctx.close().catch(()=>{})}
 function stop(){
  giveBack();stopLooper();
  const audio=player.current;
  if(audio?.hasAttribute('src')){audio.pause();URL.revokeObjectURL(audio.src);audio.removeAttribute('src');audio.load()}
  if(audio?.dataset.sample)window.dispatchEvent(new Event('byobu-sample-end'));
  if(audio)delete audio.dataset.sample;
  setPlaying('');
 }
 useEffect(()=>{
  let live=true;
  const audio=player.current!;
  const spoken=new Set(script.lines.flatMap(l=>l.audioParts??[]));
  db.assets.where('cartridgeId').equals(work.id).toArray().then(items=>{
   if(live)setLibrary(items.filter(a=>a.mime.startsWith('audio/')&&!spoken.has(a.name)));
  }).catch(()=>report('素材一覧を取得できません。')).finally(()=>{if(live)setBusy(false)});
  return ()=>{live=false;giveBack();stopLooper();audio.pause();if(audio.src)URL.revokeObjectURL(audio.src)};
 },[work.id,script]);
 useEffect(()=>{
  if(!dirty&&!busy)return;
  function guard(e:BeforeUnloadEvent){e.preventDefault();e.returnValue=''}
  window.addEventListener('beforeunload',guard);
  return ()=>window.removeEventListener('beforeunload',guard);
 },[dirty,busy]);
 function dismiss(){if(!busy&&(!dirty||confirm('未保存の音響変更を破棄しますか？'))){stop();close();return true}return false}
 useEditorControl('sound',guard?null:dismiss);
 useLayoutEffect(()=>{
  if(!guard)return;
  guard.current=dismiss;
  return ()=>{if(guard.current===dismiss)guard.current=null};
 });
 function update(t:SoundTrack,patch:Partial<SoundTrack>){
  if(patch.asset!==undefined&&patch.asset!==t.asset)patch={...patch,trimStartMs:undefined,trimEndMs:undefined};
  if(t.id===playing){
   if(patch.asset!==undefined||patch.enabled===false||patch.loop!==undefined||'smoothLoop' in patch||'trimStartMs' in patch||'trimEndMs' in patch)stop();
   if(patch.volume!==undefined){player.current!.volume=patch.volume/100;if(looper.current)looper.current.level.gain.value=patch.volume/100}
  }
  setRows(rows.map(row=>row===t?{...t,...patch}:row));report('');
 }
 function toggleMute(t:SoundTrack){
  const next=!muted[t.id];
  if(next&&playing===t.id)stop();
  setMuted(m=>{const copy={...m};if(next)copy[t.id]=true;else delete copy[t.id];return copy});
  window.dispatchEvent(new CustomEvent('byobu-mute',{detail:{id:t.id,muted:next}}));
 }
 function preview(t:SoundTrack){
  if(muted[t.id]){if(playing===t.id)stop();report('ミュート中のため素材は試聴しません。');return}
  window.dispatchEvent(new Event('byobu-preview-stop'));stop();report('');if(playing===t.id)return;
  const asset=sounds.find(a=>a.name===t.asset);
  if(!asset){report('素材がありません。');return}
  takeTurn();
  const audio=player.current!;
  if(t.loop){void previewLoop(t,asset.blob);return}
  const url=URL.createObjectURL(asset.blob);
  audio.dataset.sample=t.id;audio.src=url;audio.volume=t.volume/100;audio.loop=false;setPlaying(t.id);
  if(t.kind==='se'&&!t.loop){
   audio.currentTime=(t.trimStartMs??0)/1000;
   function tick(){
    if(audio.src!==url||!audio.isConnected)return;
    const ms=audio.currentTime*1000;
    if(t.trimEndMs!==undefined&&ms>=t.trimEndMs){stop();return}
    window.dispatchEvent(new CustomEvent('byobu-preview-clock',{detail:{line:-1,ms:0,trackMs:{[t.id]:ms-(t.trimStartMs??0)}}}));
    requestAnimationFrame(tick);
   }
   requestAnimationFrame(tick);
  }
  audio.play().catch(()=>{if(audio.src===url){stop();report('この音声を再生できません。')}});
 }
 /** An <audio loop> leaves a gap at every turn, so loops are auditioned like the stage plays them. */
 async function previewLoop(t:SoundTrack,blob:Blob){
  const ctx=new AudioContext(),level=ctx.createGain(),run={ctx,level};
  looper.current=run;player.current!.dataset.sample=t.id;setPlaying(t.id);
  level.gain.value=t.volume/100;level.connect(ctx.destination);
  try{
   const bytes=await blob.arrayBuffer();
   if(looper.current!==run)return;
   const buffer=await ctx.decodeAudioData(bytes);
   if(looper.current!==run)return;
   const range=clipRange(t,buffer.duration*1000),from=range.start/1000,to=range.end/1000;
   // The stage plays nothing for an empty range; a loop of length zero would repeat the whole file.
   if(to<=from){stop();report('使用範囲が音声の長さを超えています。');return}
   const loop=smoothsLoop(t)?smoothLoopBuffer(buffer,from,to,AudioBuffer):{buffer,from,loopStart:from,loopEnd:to};
   const source=ctx.createBufferSource();
   source.buffer=loop.buffer;source.loop=true;source.loopStart=loop.loopStart;source.loopEnd=loop.loopEnd;
   source.connect(level);await ctx.resume();
   if(looper.current===run)source.start(0,loop.from);
  }catch{if(looper.current===run){stop();report('この音声を再生できません。')}}
 }
 async function add(t:SoundTrack,file:File){
  stop();setBusy(true);report('');
  try{
   if(!file.size||file.size>CHARX_LIMITS.singleEntryBytes)throw Error('空のファイルまたは容量超過です。');
   const head=new Uint8Array(await file.slice(0,512).arrayBuffer());
   const candidate=resolveAudioCandidate(file.name,file.type,head);
   if(!candidate.ok)throw Error(candidate.reason==='type'?'音声ファイルを選択してください。':'音声を読み込めません。');
   const {ext,mime}=candidate;
   const blob=file.slice(0,file.size,mime);
   const url=URL.createObjectURL(blob);
   try{
    await new Promise<void>((resolve,reject)=>{
     const probe=document.createElement('video');probe.preload='auto';
     const fail=()=>reject(Error('音声を読み込めません。'));
     const timer=setTimeout(fail,15000);
     probe.onloadeddata=()=>{clearTimeout(timer);if(probe.videoWidth)fail();else resolve()};
     probe.onerror=()=>{clearTimeout(timer);fail()};probe.src=url;
    });
   }finally{URL.revokeObjectURL(url)}
   const base=file.name.replace(/\.[a-z0-9]+$/i,'').replace(/[^a-zA-Z0-9一-龯ぁ-んァ-ヶ_-]/g,'_').slice(0,50)||'sound';
   let name=base+'.'+ext;
   for(let i=2;sounds.some(a=>a.name===name)||await db.assets.get([work.id,name]);i++)name=base+'_'+i+'.'+ext;
   setImports([...imports,{name,blob,mime,cartridgeId:work.id}]);update(t,{asset:name});
  }catch(e){report((e as Error).message)}finally{setBusy(false)}
 }
 async function save(){
  if(busy||!dirty)return;
  if(!validSounds(tracks,count)){report('開始行・終了行と音量を確認してください。');return}
  stop();setBusy(true);report('');
  const added=imports.filter(a=>tracks.some(t=>t.asset===a.name));
  try{
   const saved=await withMeta(moved=>db.transaction('rw',db.assets,db.assetTrash,db.cartridges,async()=>{
    const row=await db.cartridges.get(work.id);
    stillTheWork(work,row);
    const data=row?.card.data.extensions?.byobu;
    if(!row||!data||JSON.stringify(data.sounds??[])!==original||JSON.stringify(data.lines)!==JSON.stringify(script.lines))throw Error('作品が変更されました。開き直してください。');
    const assets=await db.assets.where('cartridgeId').equals(work.id).toArray();
    const all=[...assets,...added];
    if(assets.length!==row.assetCount||tracks.some(t=>!all.some(a=>a.name===t.asset&&a.mime.startsWith('audio/'))||data.lines.some(l=>l.audioParts?.includes(t.asset))))throw Error('音響素材が不足しているか、台詞に使用されています。');
    if(all.length>CHARX_LIMITS.assets||all.reduce((n,a)=>n+a.blob.size,0)>CHARX_LIMITS.fileBytes)throw Error('素材数または容量が上限を超えます。');
    if(added.length)await db.assets.bulkAdd(added);
    data.sounds=tracks;data.addedSounds=[...data.addedSounds??[],...added.map(a=>a.name)];
    row.assetCount=all.length;await db.cartridges.put(row);
    // An uncommitted choice must not discard an older, recoverable annotation.
    // Move annotations only after adding the new names succeeds, with DB rollback.
    if(added.length)await startMaterials(work.id,added.map(a=>a.name),moved);
    return {names:data.addedSounds,total:row.assetCount};
   }));
   work.assetCount=saved.total;script.sounds=tracks;script.addedSounds=saved.names;
   added.forEach(a=>assetResolver.registerImage(work.id,a.name));close();
  }catch(e){report(e instanceof Error&&e.name==='Error'?e.message:'保存できませんでした。空き容量を確認してください。');setBusy(false)}
 }
 useEffect(()=>{
  const escape=(e:KeyboardEvent)=>{
   if(e.key==='Escape'&&!e.isComposing&&!e.defaultPrevented&&!dialog.current?.matches(':modal')){
    e.preventDefault();e.stopPropagation();dismiss();
   }
  };
  window.addEventListener('keydown',escape,true);
  return ()=>window.removeEventListener('keydown',escape,true);
 });
 return <dialog ref={dialog} className={`sound-editor${minimized?' minimized':''}`} aria-label="音響編集" onCancel={e=>{if(e.target!==e.currentTarget)return;/* a file picker inside was cancelled */e.preventDefault();dismiss()}} onKeyDown={e=>e.stopPropagation()}>
  <audio ref={player} onEnded={stop}/>
  <header className="mix-request">
   <div className="sound-handle" onPointerDown={e=>{
    if(e.button!==0||!e.isPrimary||innerWidth<700)return;
    const r=dialog.current!.getBoundingClientRect();
    drag.current={id:e.pointerId,x:e.clientX-r.left,y:e.clientY-r.top};
    try{e.currentTarget.setPointerCapture(e.pointerId)}catch{/* synthetic pointers */}
   }} onPointerMove={e=>{
    const d=drag.current;if(!d||d.id!==e.pointerId||innerWidth<700)return;
    moved.current=true;place(e.clientX-d.x,e.clientY-d.y);
   }} onPointerUp={()=>{drag.current=undefined}} onPointerCancel={()=>{drag.current=undefined}} onLostPointerCapture={()=>{drag.current=undefined}}>
    <strong>音響編集</strong> <small>現在 {line+1} / {count} 行</small>
   </div>
   <IconButton className="sound-reset" icon="reset" label="位置を戻す" title="位置を戻す" onClick={resetPosition} />
   <IconButton className="sound-minimize mix-request" icon={minimized?'restore':'minimize'} label={minimized?'元に戻す':'最小化'} title={minimized?'元に戻す':'最小化'} aria-expanded={!minimized} onClick={toggleMinimize} />
   <IconButton icon="close" label="閉じる" title="閉じる" disabled={busy} onClick={dismiss} /></header>
  <SoundTimeline work={work} rows={rows} line={line} onLine={setSoundLine} imports={imports} stopSample={stop} />
  {kinds.map(k=><section key={k}>
   <header><b style={{marginRight:'auto'}}>{labels[k]}</b><button disabled={busy} onClick={()=>sortKind(k)}>開始行順</button><button disabled={busy} onClick={()=>setRows([...rows,blank(k)])}>＋追加</button></header>
   {rows.filter(t=>t.kind===k).map(t=><fieldset key={t.id} disabled={busy}>
    <select aria-label={labels[k]+' 素材'} value={t.asset} onChange={e=>update(t,{asset:e.target.value})}>
     <option value="">素材なし</option>{sounds.map(a=>{
       const {alias}=assetMeta(work.id,a.name);
       return <option data-i18n-ignore key={a.name} value={a.name}>{alias?`${alias}（${a.name}）`:a.name}</option>;
     })}
     {t.asset&&!sounds.some(a=>a.name===t.asset)&&<option value={t.asset}>未検出：{t.asset}</option>}
    </select>
    <button onClick={e=>e.currentTarget.nextElementSibling instanceof HTMLInputElement&&e.currentTarget.nextElementSibling.click()}>音声を追加</button>
    <input hidden type="file" accept={Object.keys(AUDIO_EXT_MIMES).map(e=>'.'+e).join(',')} onChange={e=>{const f=e.target.files?.[0];if(f)void add(t,f);e.target.value=''}}/>
    <button disabled={!t.asset||!!muted[t.id]} onClick={()=>preview(t)}>{playing===t.id?'停止':'素材試聴'}</button>
    <button onClick={()=>{if(playing===t.id)stop();setRows(rows.filter(row=>row!==t))}}>削除</button>
    <div className="sound-settings">
     <label>音量<RangeInput type="range" min="0" max="100" value={t.volume} onChange={e=>update(t,{volume:+e.target.value})}/>{t.volume}%</label>
     <label title="作品に保存され、鑑賞版・書き出しにも含まれます"><input type="checkbox" checked={t.enabled} aria-describedby={`sound-help-${t.id}`} onChange={e=>update(t,{enabled:e.target.checked})}/><span>作品で有効</span></label>
     <label className="sound-mute mix-request" title="この画面の試聴だけを一時的に消音します（保存されません）"><input type="checkbox" checked={!!muted[t.id]} aria-describedby={`sound-help-${t.id}`} onChange={()=>toggleMute(t)}/><span>試聴ミュート</span></label>
     <small id={`sound-help-${t.id}`} className="sound-check-help">「作品で有効」は保存・書き出しに含まれ、「試聴ミュート」はこの画面の試聴だけに効きます（保存されません）。</small>
     <label><input type="checkbox" checked={t.loop} onChange={e=>update(t,{loop:e.target.checked})}/>ループ</label>
     {t.loop&&<label title="ループの終わりと始まりを重ねて、途切れをなくします。拍に合わせて切った音では外してください。"><input type="checkbox" data-smooth-loop checked={smoothsLoop(t)} onChange={e=>{
      const checked=e.target.checked, baseline=script.sounds?.find(row=>row.id===t.id)?.smoothLoop;
      const defaultValue=smoothsLoop({...t,smoothLoop:undefined});
      update(t,{smoothLoop:checked===defaultValue&&baseline!==defaultValue?undefined:checked});
     }}/>つなぎ目をなめらかに</label>}
     {(['start','end'] as const).map(key=><label key={key}>{key==='start'?'開始行':'終了行'}<input type="number" min={1} max={count} value={t[key]||''} onChange={e=>update(t,{[key]:+e.target.value})}/></label>)}
     <button className="mix-request" disabled={!t.start||t.start>count} onClick={()=>window.dispatchEvent(mix===t.start-1?new Event('byobu-preview-stop'):new CustomEvent('byobu-preview-request',{detail:{line:t.start-1,continuous:false}}))}>{mix===t.start-1?'■ 試聴停止':'該当行を試聴'}</button>
    </div>
    <SoundDetails t={t} change={patch=>update(t,patch)}/>
    {t.asset&&t.kind==='se'&&!t.loop&&<SoundWave key={t.asset} work={work} imports={imports} t={t} change={patch=>update(t,patch)}/>}
   </fieldset>)}
  </section>)}
  <footer>{error?<span role="alert">{error}</span>:<small>素材を選んだ枠のみ保存します。</small>}<button className="primary" disabled={!dirty||busy} onClick={save}>音響を保存</button></footer>
 </dialog>;
}