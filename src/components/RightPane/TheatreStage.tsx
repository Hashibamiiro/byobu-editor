import {stillTheWork,WorkMoved} from '../../core/settingsImportText';
import {startMaterials,withMeta} from '../../core/assetTrash';
import {useSoundNav} from '../../store/soundNav';
import {useLookPreview,lookPreviewFor,appearanceAsset,voiceOnlySpeaker} from '../../store/lookPreview';
import {useCastPreview,useCastEnd,castPreviewFor,castStageScript} from '../../store/castPreview';
import type {CastTiming} from '../../store/castPreview';
import {useCueLengths} from './useCueLengths';
import {CameraHandle} from './CameraHandle';
import {CameraFrame} from './CameraFrame';
import {assetResolver} from '../../core/assetResolver';
import {CHARX_LIMITS} from '../../core/charxParser';
import {imageMimeFromBytes} from '../../core/assetTrashModel';
import {toggleCamera,travel,camera,imageName,cueAt,editCue,type Art} from '../../core/curtain';
import {sameValue} from '../../core/scriptPersist';
import {releaseField,record,refresh,initialScope} from '../../core/placement';
import {useDirectionNav} from '../../store/directionNav';
import {useLanguage, translateText as ui, t} from '../../i18n/runtime';
import {track} from '../../core/placement';
import React,{useState,useRef} from 'react';
import {AssetImg} from '../AssetImg';
import {BackdropLayer} from './BackdropLayer';
import type {BackdropCue} from '../../core/backdrop';
import {RangeInput} from '../RangeInput';
import {sprite} from '../../core/theatre';
import {type Direction,type Pose,place,arrange,limit,at,History,type Book} from '../../core/placement';
import type {CartridgeRecord} from '../../types/storage';
import {db} from '../../db/database';
import {invalidateStructureHistoryFor,useViewerStore} from '../../store/useViewerStore';
function Numeric({label,value,min,max,apply,scope}:{label:string;value:number;min:number;max:number;apply:(v:number)=>void;scope:string}){
 const [raw,setRaw]=useState<string|null>(null);
 React.useEffect(()=>{setRaw(null)},[scope]);
 return <input type="number" aria-label={ui(label)+' '+ui('数値')} min={min} max={max} step={1} value={raw??Math.round(value)}
  data-typing={raw===null?'no':'yes'}
  onChange={e=>setRaw(e.target.value)} onKeyDown={e=>{if(e.nativeEvent.isComposing)return;if(e.key==='Escape'&&raw!==null){e.stopPropagation();e.preventDefault();setRaw(null)}else if(e.key==='Enter')e.currentTarget.blur()}}
  onBlur={()=>{if(raw!==null&&raw!==''&&Number.isFinite(+raw)&&Math.round(+raw)!==Math.round(value))apply(limit(Math.round(Number(raw)),min,max,value));setRaw(null)}}/>;
}
function actorSprites(actor:{expressions?:Record<string,string>;sprites?:Record<string,string>}|undefined){
 if(!actor)return undefined;
 if(!actor.expressions&&!actor.sprites)return undefined;
 return {...(actor.expressions??{}),...(actor.sprites??{})};
}
function stageSaveError(e:unknown,fallback:string){
 if(e instanceof WorkMoved)return e.message;
 const name=typeof e==='object'&&e!==null&&'name' in e?e.name:'';
 if(name==='QuotaExceededError'||name==='NS_ERROR_DOM_QUOTA_REACHED')return '端末の保存容量が不足しているため保存できませんでした。';
 const message=e instanceof Error?e.message:'';
 return /更新|切り替わ|読み込み直|選び直し|見つかりません|読み取れ|保存設定|保存容量/.test(message)?message:fallback;
}
export function TheatreStage({work,players,index,kind,bg,lock,playing,select,onClose,guard,underCurtain,backdropSession=null}:{work:CartridgeRecord;players:string[];index:number;kind:string;bg:string;lock:number;playing:boolean;select:(i:number)=>void;onClose:()=>void;guard:React.MutableRefObject<(()=>boolean)|null>;underCurtain:boolean;backdropSession?:{key:string;cue:BackdropCue}|null}){
 const script=work.card.data.extensions!.byobu!;
 // Look/cast preview renders the cloned script at its selected line without
 // touching the persisted script, draft direction or pending CG edits.
 const lookPreview=useLookPreview(s=>s.preview);
 const look=lookPreviewFor(lookPreview,work.id,script);
 const castPreview=useCastPreview(s=>s.preview);
 const cast=castPreviewFor(castPreview,work.id,script);
 const lookActive=look.active&&!playing;
 const castActive=!lookActive&&cast.active&&!playing;
 const baseScript=lookActive?look.script:castActive?cast.script:script;
 // Snapshot of the stored card this panel is editing; saves compare-and-swap
 // against it so another connection's newer work is never overwritten.
 const baseCard=useRef(structuredClone(work.card));
 const previewing=useSoundNav(s=>!!s.preview);
 const line=Math.max(0,index);
 const book:Book=script.book??{base:script.direction??{},lines:{},scenes:{}};
 const renderBook:Book=baseScript.book??{base:baseScript.direction??{},lines:{},scenes:{}};
 const castEnd=useCastEnd(s=>s.end);
 const stageIndex=lookActive?look.index!:castActive?cast.index!:line;
 const endedHere=!lookActive&&!castActive&&!!castEnd&&castEnd.owner===work.id&&castEnd.index===stageIndex&&!playing;
 const castTiming:CastTiming=lookActive?'start':castActive?cast.timing:(endedHere?'end':'start');
 const renderScript=castStageScript(baseScript,stageIndex,castTiming);
 const startScript=castStageScript(baseScript,stageIndex,'start');
 const stageLine=baseScript.lines[stageIndex];
 const [draft,setDraft]=useState<Direction|null>(()=>structuredClone(at(book,line)));
 const origin=useRef({id:work.id,line});
 const [fixed,setFixed]=useState(false);
 const [scope,scopeTo]=useState<'base'|'lines'|'scenes'>(()=>initialScope(line,!!script.lines[line]?.art?.asset));
 const [presets,list]=useState<NonNullable<Book['presets']>>(()=>structuredClone(book.presets??[]));
 const [selected,choose]=useState(-1);
 const history=useRef<History<Direction>>(null as unknown as History<Direction>);
 if(!history.current)history.current=new History<Direction>(structuredClone(draft!));
 const gesture=useRef(0);
 function edit(next:React.SetStateAction<Direction|null>){
  const value=typeof next==='function'?next(draft):next;
  if(value){history.current.push(value,gesture.current===2);if(gesture.current)gesture.current=2}
  setDraft(value);
 }
 const [folded,fold]=useState(false);
 const [pending,jump]=useState<number|null>(null);

 const [cg,showCG]=useState(false);
 const [cgStart,setCgStart]=useState<number|null>(null);
 const [pendingCG,changeCG]=useState<typeof script.lines|null>(null);
 const fileInput=useRef<HTMLInputElement>(null);
 const [upload,stageFile]=useState<{name:string;blob:Blob;url:string}|null>(null);
 React.useEffect(()=>()=>{if(upload)URL.revokeObjectURL(upload.url)},[upload]);
 async function addImage(file:File){
  busy(true);report('');
  try{
   if(!file.size||file.size>CHARX_LIMITS.singleEntryBytes)throw Error('画像は128MB以内で選択してください。');
   const header=new Uint8Array(await file.slice(0,64).arrayBuffer());
   const mime=imageMimeFromBytes(header);
   if(!mime)throw Error('PNG・JPEG・WebP・AVIF画像を選択してください。');
   const blob=file.slice(0,file.size,mime);
   const bitmap=await createImageBitmap(blob).catch(()=>{throw Error('画像を読み取れません。')});
   const pixels=bitmap.width*bitmap.height;bitmap.close();if(pixels>48000000)throw Error('画像を4800万画素以下に縮小してください。');
   const assets=await db.assets.where('cartridgeId').equals(work.id).toArray();
   if(assets.length!==work.assetCount)throw Error('元作品の素材が不足しています。');
   if(assets.length>=CHARX_LIMITS.assets||assets.reduce((n,a)=>n+a.blob.size,file.size)>CHARX_LIMITS.fileBytes)throw Error('作品の素材数または合計容量が上限を超えます。');
   const name=imageName(file.name,assets.map(a=>a.name));
   stageFile({name,blob,url:URL.createObjectURL(blob)});updateCG({...art,asset:name});
  }catch(e){report((e as Error).message)}finally{busy(false)}
 }
 const [images,setImages]=useState<string[]>([]);
 const frame=cueAt(pendingCG??script.lines,line);
 const start=cg&&cgStart!==null?cgStart:frame?.start??line;
 const activeFrame=cg&&cgStart!==null?cueAt(pendingCG??script.lines,cgStart):frame;
 const art=activeFrame?.art;
 const cam=camera(art?.camera);
 const lengths=useCueLengths(work,start,activeFrame?.end??line,cg&&!!cam.sync);
 const timing=travel(cam,lengths);
 const [point,choosePoint]=useState<'from'|'to'>('from');
 const [previewId,preview]=useState(0);
 const [moving,playPreview]=useState(false);
 function focusPoint(which:'from'|'to'){choosePoint(which);playPreview(false)}
 function changeView(k:'x'|'y'|'zoom',v:number){
  if(art)updateCG({...art,camera:{...cam,[point]:{...cam[point],[k]:v}}});
 }
 const cgDirty=!!pendingCG&&JSON.stringify(pendingCG)!==JSON.stringify(script.lines);
 React.useEffect(()=>{
  if(!cg)return;let valid=true;
  void db.assets.where('cartridgeId').equals(work.id).toArray().then(items=>{
   if(valid)setImages(items.filter(a=>a.mime.startsWith('image/')).map(a=>a.name));
  }).catch(()=>report('画像一覧を読み込めません。'));
  return ()=>{valid=false};
 },[cg,work.id]);
 function updateCG(value:Art|null,end=activeFrame?.end??line){
  playPreview(false);try{changeCG(editCue(pendingCG??script.lines,start,end,value));report('')}
  catch(e){report((e as Error).message)}
 }
 const dirty=cgDirty||!!draft&&(JSON.stringify(draft)!==JSON.stringify(at(book,line))||JSON.stringify(presets)!==JSON.stringify(book.presets??[]));
 function closePanel(){
  if(saving||pending!==null)return false;
 
  if(!dirty||confirm('未保存のCG・配置・プリセット変更を破棄して閉じますか？')){playPreview(false);stageFile(null);changeCG(null);jump(null);setCgStart(null);edit(null);onClose();return true}
  return false;
 }
 React.useLayoutEffect(()=>{
  if(!guard)return;
  guard.current=closePanel;
  return ()=>{if(guard.current===closePanel)guard.current=null};
 });

 function addPreset(value:Direction){
  const name=prompt('構図の名前（表情と背景調整を含む）',`${line+1}行目の構図 ${presets.length+1}`)?.trim();
  if(!name)return;
  if(presets.some(p=>p.name===name)){report('同じ名前があります。別の名前を指定してください。');return}
  list([...presets,{name,value:structuredClone(value)}]);choose(presets.length);report('');
 }
 const [who,pick]=useState('');const [error,report]=useState('');const [saving,busy]=useState(false);
 React.useEffect(()=>{
   if(!draft)return;
   const block=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=''};
   const escape=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!e.isComposing&&!saving){if(pending===null&&e.target instanceof HTMLInputElement&&e.target.dataset.typing==='yes')return;
    e.preventDefault();e.stopImmediatePropagation();
    if(pending!==null){jump(null);return}
    closePanel()}};
   if(dirty||saving)window.addEventListener('beforeunload',block);window.addEventListener('keydown',escape,true);
   return ()=>{window.removeEventListener('beforeunload',block);window.removeEventListener('keydown',escape,true)};
 },[draft,saving,presets,line,dirty,pending]);
 const data=draft??at(book,line);
 const renderData=lookActive||castActive?at(renderBook,stageIndex):data;
 const target=who||players[0]||'@bg';
 const absent=target!=='@bg'&&!players.includes(target);
 const [lane,focusLane]=useState('');

 const fields:Record<string,string>=target==='@bg'?{light:'明るさ',zoom:'倍率',pan:'左右',tilt:'上下',contain:'表示方式'}:{x:'横位置%',y:'沈み%',scale:'大きさ',z:'前後',auto:'自動配置',flip:'左右反転',emotion:'表情'};
 const field=cg?'cg':lane==='cg'||fields[lane]?lane:'';
 const single=!!field&&field!=='cg';
 const released=single&&draft?releaseField(book,scope,line,draft,target,field):null;
 const blocked=scope!=='lines'&&!!book.lines[line]||scope==='base'&&Object.keys(book.scenes).some(k=>+k<=line);
 const nextScene=Object.keys(book.scenes).map(Number).filter(i=>i>line).sort((a,b)=>a-b)[0]??script.lines.length;
 const uiLanguage=useLanguage();
 const range=scope==='base'?'全編の基本':scope==='lines'?`${line+1}行のみ`:`${line+1}〜${nextScene}行`;
 function move(i:number){
  if(saving||i===line)return;
  if(dirty){
   jump(i);return;
  }
  navigate(i);
 }
 function navigate(i:number){
  playPreview(false);stageFile(null);changeCG(null);jump(null);setCgStart(null);gesture.current=0;origin.current={id:work.id,line:i};setFixed(false);
  baseCard.current=structuredClone(work.card);
  useViewerStore.setState({stagePosition:{owner:work,index:i}});
  const value=structuredClone(at(book,i));history.current=new History(value);setDraft(value);
  scopeTo(initialScope(i,!!script.lines[i]?.art?.asset));
  list(book.presets??[]);choose(-1);report('');
 }
 React.useLayoutEffect(()=>{
  if(!draft)return;
  const preview={...book};const proposed=record(book,scope,line,draft,fixed);
  if(scope==='base')preview.base=proposed;else preview[scope]={...book[scope],[line]:proposed};
  const rows=track(preview,target,script.lines.length,field);
  if(field==='cg'){
   const cues=pendingCG??script.lines;let active:ReturnType<typeof cueAt>=null;
   rows.forEach((r,i)=>{
    if(cues[i].art)active=cueAt(cues,i);
    const reset=!!active&&active.end===i-1&&active.start!==active.end;
    if(active&&active.end<i)active=null;
    const dot=active?.start===active?.end&&!!active;
    Object.assign(r,{start:active&&!dot?active.start:-1,end:active?.end??i,dot,reset,boundary:false});
   });
  }
  const here=rows[line];
  const activeRange=here?.start>=0?`継続 ${here.start+1}〜${here.end+1}行`:'基本';
  const actorLabel=target==='@bg'?ui('背景'):(script.cast[target]?.name??target);
  const name=field==='cg'?ui('イベントCG'):actorLabel+(fields[field]?'・'+ui(fields[field]):'');
  const summary=field==='cg' ? ui(activeFrame?`${start+1}〜${activeFrame.end+1}行`:'この行はCGなし')
    : `${ui(range)} ｜ ${ui(activeRange)}${here?.dot?' '+ui('＋ 1行指定'):''}`;
  useDirectionNav.setState({nav:{rows,name,range:summary,move}});
  return ()=>{useDirectionNav.setState({nav:null})}
 },[draft,target,scope,line,presets,saving,field,fixed,pendingCG,cg,cgStart,uiLanguage]);
 const positions=arrange(players.map(id=>renderData.actors?.[id]));
 const pos=place(data.actors?.[target],players.indexOf(target),players.length);
 const drag=useRef<{x:number;y:number;pose:Pose;id:string}|null>(null);
 function adjust(p:Partial<Pose>,id=target){
  focusLane(Object.keys(p).length===1?Object.keys(p)[0]:'');
  edit(old=>{
   if(!old)return old;
   const actor={...old.actors?.[id],...p};
   if(p.emotion==='')delete actor.emotion;
   if(Object.keys(actor).length===0){const actors={...old.actors};delete actors[id];const next:Direction={...old,actors};if(Object.keys(actors).length===0)delete next.actors;return next;}
   return {...old,actors:{...old.actors,[id]:actor}};
  });
 }
 async function save(remove=false,destination?:number){
  if(!draft||saving)return;
  if(origin.current.id!==work.id||origin.current.line!==line){report('編集中の作品または行が変わったため保存を停止しました。');return}
  if(cg){
   if(!pendingCG)return;
   const base=structuredClone(baseCard.current);
   busy(true);
   try{
    const added=upload&&pendingCG.some(l=>l.art?.asset===upload.name)?upload:null;
    await withMeta(moved=>db.transaction('rw',db.assets,db.assetTrash,db.cartridges,db.lineTrash,async()=>{
     const fresh=await db.cartridges.get(work.id);
     stillTheWork(work,fresh);
     if(!fresh)throw Error('作品が見つかりません。');
     if(!sameValue(fresh.card,base))throw Error('ほかの画面で作品が更新されています。台本を読み込み直してください。');
     if(useViewerStore.getState().activeCartridge?.id!==work.id)throw Error('作品が切り替わったため保存を中止しました。');
     const before=fresh.card.data.extensions!.byobu!;
     const nextScript={...before,lines:pendingCG,...(added?{addedImages:[...(before.addedImages??[]),added.name]}:{})};
     // A newly authored CG must not inherit an endpoint claim from the removed CG.
     // This panel changes art in place; line identities and order are stable here.
     const changedCg = new Set<string>();
     before.lines.forEach((row, i) => {
      if(row.lineId && !sameValue(row.art, pendingCG[i]?.art)) changedCg.add(row.lineId);
     });
     if(changedCg.size){
      // Also the claims on a picture that was handed on to one of these lines.
      const rows=await db.lineTrash.where('owner').equals(work.id).toArray();
      for(let n=-1;n!==changedCg.size;){n=changedCg.size;for(const row of rows)if(row.transferredCg&&row.lineId&&changedCg.has(row.nextLineId??''))changedCg.add(row.lineId)}
     }
     if(changedCg.size) await db.lineTrash.where('owner').equals(work.id)
      .filter(row=>!!row.closedCg && changedCg.has(row.closedCg.lineId))
      .modify(row=>{delete row.closedCg});
     if(added && await db.assets.get([work.id,added.name]))
       throw Error('同じ名前の素材が、ほかの画面で追加されました。CGの画像を選び直してください。');
     if(added)await db.assets.add({cartridgeId:work.id,name:added.name,blob:added.blob,mime:added.blob.type});
     await db.cartridges.put({...fresh,assetCount:fresh.assetCount+(added?1:0),card:{...fresh.card,data:{...fresh.card.data,extensions:{...(fresh.card.data.extensions??{}),byobu:nextScript}}}});
     if(added)await startMaterials(work.id,[added.name],moved);
    }));
    if(added){script.addedImages=[...(script.addedImages??[]),added.name];work.assetCount++;assetResolver.registerImage(work.id,added.name);setImages(prev=>[...prev,added.name])}
    const keepStart=cgStart??start;
    script.lines=pendingCG;navigate(destination??line);
    if(destination===undefined)setCgStart(keepStart);
    invalidateStructureHistoryFor(work.id);
    useViewerStore.setState({notice:'イベントCGを作品に保存しました。'});
   }catch(e){report(stageSaveError(e,'イベントCGを保存できませんでした。'))}finally{busy(false)}
   return;
  }
  if(!remove&&scope==='scenes' &&book.lines[line]&&!confirm('この行では行指定が優先されます。行指定を残して場面を保存しますか？'))return;
  if(!remove&&scope==='base'&&(Object.keys(book.scenes).length||Object.keys(book.lines).length)&&!confirm('全編の基本配置を変更します。既存の行・場面指定や固定構図は優先されます。続けますか？'))return;
  const next:Book={...book,lines:{...book.lines},scenes:{...book.scenes},presets};
  const value=record(book,scope,line,draft,fixed);
  const onlyPresets=JSON.stringify(presets)!==JSON.stringify(book.presets??[])&&JSON.stringify(draft)===JSON.stringify(at(book,line))&&!fixed;
  if(remove&&scope!=='base')delete next[scope][line];
  else if(!onlyPresets){if(scope==='base')next.base=value;else next[scope][line]=value}
  refresh(next);
  const base=structuredClone(baseCard.current);
  busy(true);
  try{
   await db.transaction('rw',db.cartridges,async()=>{
    const fresh=await db.cartridges.get(work.id);
    stillTheWork(work,fresh);
    if(!fresh)throw Error('作品が見つかりません。');
    if(!sameValue(fresh.card,base))throw Error('ほかの画面で作品が更新されています。台本を読み込み直してください。');
    if(useViewerStore.getState().activeCartridge?.id!==work.id)throw Error('作品が切り替わったため保存を中止しました。');
    await db.cartridges.put({...fresh,card:{...fresh.card,data:{...fresh.card.data,extensions:{...(fresh.card.data.extensions??{}),byobu:{...fresh.card.data.extensions!.byobu!,book:next,direction:next.base}}}}});
   });
   script.book=next;script.direction=next.base;
   invalidateStructureHistoryFor(work.id);
   Object.assign(book,next);navigate(destination??line);if(destination===undefined&&!remove){scopeTo(scope);setFixed(fixed)}useViewerStore.setState({notice:'配置とプリセットを作品に保存しました。'});
  }catch(e){report(stageSaveError(e,'保存できませんでした。空き容量を確認してください。'))}finally{busy(false)}
 }
 function slider(label:string,value:number,min:number,max:number,change:(n:number)=>void,track=true){return <label onFocus={()=>focusLane(Object.keys(fields).find(k=>fields[k]===label)??'')} key={`${start}:${line}:${target}:${point}:${label}`}>{label}{track&&<RangeInput type="range" aria-label={label} onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);gesture.current=1}} onPointerCancel={()=>gesture.current=0} onLostPointerCapture={()=>gesture.current=0} onPointerUp={()=>gesture.current=0} min={min} max={max} value={Math.round(value)} onChange={e=>change(+e.target.value)}/>}<Numeric label={label} scope={`${start}:${line}:${target}:${point}:${label}`} min={min} max={max} value={value} apply={change}/></label>}
 return <>
  <BackdropLayer owner={work.id} script={baseScript} asset={kind.startsWith('art')?script.lines[Number(kind.slice(3))]?.art?.asset??bg:bg} line={stageIndex} timing={castTiming} playing={playing} session={backdropSession} look={kind.startsWith('art')?undefined:{objectFit:data.contain?'contain':'cover',transform:`translate(${limit(data.pan,-50,50,0)}%,${limit(data.tilt,-50,50,0)}%) scale(${limit(data.zoom,100,220,100)/100})`,filter:`brightness(${limit(data.light,25,130,100)}%)`}}
   emptyLook={{backgroundImage:'radial-gradient(ellipse at 50% 35%, color-mix(in srgb, var(--fuf-surface2, #252230) 85%, transparent), var(--fuf-bg, #131118) 85%)',filter:`brightness(${limit(data.light,25,130,100)}%)`}}/>
  {kind==='stage'&&players.map((id,i)=>{
    const actor=renderScript.cast[id];const speaking=stageLine?.speaker===id;
    const voiceOnly=voiceOnlySpeaker(startScript,stageIndex,stageLine?.speaker);
    const placement=renderData.actors?.[id]?.emotion;
    const name=appearanceAsset(renderScript,stageIndex,id,{placementEmotion:placement})??sprite(actorSprites(actor),placement||(speaking?stageLine?.expression:stageLine?.reaction?.[id]));if(!name)return null;
    const p=positions[i];const focus=voiceOnly?false:!draft&&(playing||previewing||!lock?speaking:lock===actor.slot);
    return <button key={id} data-i18n-ignore="" data-sprite={name} data-stage-slot={actor.slot} aria-label={actor.name} data-focus={focus} data-selected={!!draft&&id===target} disabled={cg||pending!==null} onClick={()=>draft?pick(id):select(actor.slot)}
      onPointerDown={e=>{if(cg||pending!==null||!draft||saving||e.button!==0)return;e.currentTarget.setPointerCapture(e.pointerId);pick(id);gesture.current=1;drag.current={id,x:e.clientX,y:e.clientY,pose:p}}}
      onLostPointerCapture={()=>{drag.current=null;gesture.current=0}}
      onPointerMove={e=>{const d=drag.current;if(!draft||d?.id!==id||!e.currentTarget.hasPointerCapture(e.pointerId))return;const r=e.currentTarget.parentElement!.getBoundingClientRect();adjust({x:limit(d.pose.x+100*(e.clientX-d.x)/r.width,0,100,50),y:limit(d.pose.y+100*(e.clientY-d.y)/r.height,100,120,100)},id)}}
      style={{left:`${p.x}%`,bottom:`${100-p.y}%`,width:`${100/players.length}%`,zIndex:focus?12:p.z}}><AssetImg name={name} alt={actor.name} style={{transform:`translateX(-50%) scale(${(p.flip?-1:1)*p.scale/100},${p.scale/100})`,transformOrigin:'bottom center'}}/></button>
  })}

  {draft&&cg&&art&&<div className="stage-art" key={art.asset} data-effect={art.enter} style={{animationDuration:`${art.ms??600}ms`}}><CameraFrame key={previewId} lengths={lengths} value={art.camera} mode={moving?'play':point}>{upload?.name===art.asset?<img src={upload.url} alt="追加画像のプレビュー"/>:<AssetImg name={art.asset} alt="CGプレビュー"/>}</CameraFrame></div>}
  {draft&&cg&&art?.camera&&!moving&&!saving&&pending===null&&<CameraHandle key={point+line} view={cam[point]} change={v=>updateCG({...art,camera:{...cam,[point]:v}})}/>}
  {draft&&<fieldset disabled={saving} data-folded={cg&&folded&&pending===null} className="direction-panel" onKeyDown={e=>e.stopPropagation()}>
    {pending!==null&&<div className="direction-jump">{pending+1}行目へ移動しますか？<button onClick={()=>void save(false,pending)}>保存して移動</button><button onClick={()=>navigate(pending)}>破棄して移動</button><button onClick={()=>jump(null)}>移動しない</button></div>}
    {pending===null&&(cg?<>
     <b>{(activeFrame ? start : line) + 1}行目 · イベントCG</b>
     <button onClick={()=>{if(!cgDirty||confirm('CGの変更を破棄して舞台に戻りますか？')){playPreview(false);stageFile(null);changeCG(null);showCG(false);setCgStart(null);report('')}}}>幕の裏へ</button>
     <input hidden ref={fileInput} aria-label="追加画像ファイル" type="file" accept="image/png,image/jpeg,image/webp,image/avif" onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void addImage(file)}}/>
     <button onClick={()=>fileInput.current?.click()}>＋画像を追加</button>
     <label>画像<select data-cg-image aria-label="CG画像" value={art?.asset??''} onChange={e=>updateCG({...art,asset:e.target.value})}>
      <option value="" disabled>作品から選択</option>{upload&&<option value={upload.name} data-i18n-ignore>{upload.name}{ui('（未保存）')}</option>}{images.map(k=><option key={k} value={k} data-i18n-ignore="">{k}</option>)}
     </select></label>
     {art&&<><label>{start+1}行目から<select aria-label="CG終了行" value={activeFrame!.end} onChange={e=>updateCG(art,+e.target.value)}>
      {script.lines.slice(start).map((_,n)=><option key={n} value={start+n}>{n?`${start+n+1}行目まで`:'この行だけ'}</option>)}
     </select></label>
     {(['enter','exit'] as const).map(k=>{const label=k==='enter'?'登場':'退場';const ms=k==='enter'?'ms':'exitMs';return <label key={k}>{label}<select aria-label={`CG${label}`} value={art[k]??'fade'} onChange={e=>updateCG({...art,[k]:e.target.value})}>
      {Object.entries({fade:'フェード',left:'左',right:'右',up:'上',down:'下'}).map(([v,t])=><option key={v} value={v}>{t}</option>)}
     </select><Numeric label={`CG${label}ms`} scope={`${start}:${line}:${label}`} min={0} max={5000} value={art[ms]??art.ms??600} apply={v=>updateCG({...art,exitMs:art.exitMs??art.ms??600,[ms]:v})}/>ms</label>})}
     <label><input type="checkbox" aria-label="カメラ移動" checked={!!art.camera} onChange={e=>{focusPoint('from');updateCG(toggleCamera(art,e.target.checked))}}/>カメラ移動</label>
     {art.camera&&<div className="cg-views">
      <button aria-pressed={!moving&&point==='from'} onClick={()=>focusPoint('from')}>開始</button>
      <button aria-pressed={!moving&&point==='to'} onClick={()=>focusPoint('to')}>終了</button>
      <button onClick={()=>updateCG({...art,camera:{...cam,from:cam.to,to:cam.from}})}>始終を交換</button>
      {slider('拡大%',cam[point].zoom,100,300,v=>changeView('zoom',v))}
      {slider('横%',cam[point].x,0,100,v=>changeView('x',v))}
      {slider('縦%',cam[point].y,0,100,v=>changeView('y',v))}
      <label><input type="checkbox" aria-label="音声に同期" checked={!!cam.sync} onChange={e=>updateCG({...art,camera:{...cam,sync:e.target.checked}})}/>音声に同期</label>
      {cam.sync&&<small>{!lengths?'音声を確認中…':lengths.length?`全${timing.total}ms`:'音声不足：指定時間で再生'}</small>}
      {(!cam.sync||!lengths?.length)&&<label>全体<Numeric label="移動ms" scope={`${start}:${line}:${point}:移動ms`} min={100} max={120000} value={cam.ms} apply={ms=>updateCG({...art,camera:{...cam,ms}})}/>ms</label>}
      <label>前の間<Numeric label="前の間" scope={`${start}:${line}:前の間`} min={0} max={120000} value={cam.before??0} apply={before=>updateCG({...art,camera:{...cam,before}})}/>ms</label>
      <label>後の間<Numeric label="後の間" scope={`${start}:${line}:後の間`} min={0} max={120000} value={cam.after??0} apply={after=>updateCG({...art,camera:{...cam,after}})}/>ms</label>
      <small>移動 {Math.round(timing.duration)}ms{timing.duration<=1?'（間が長すぎます）':''}</small>
      <select aria-label="カメラ速度" value={cam.ease} onChange={e=>updateCG({...art,camera:{...cam,ease:e.target.value==='linear'?'linear':'ease-in-out'}})}><option value="ease-in-out">ゆっくり加速・減速</option><option value="linear">一定速度</option></select>
      <button onClick={()=>{preview(n=>n+1);playPreview(!moving)}}>{moving?'■ 確認を停止':'▶ 動きを確認'}</button><small>{moving?'開始／終了で構図の調整へ':'ドラッグ・ピンチ／ホイール・ダブルタップで全景'}</small>
     </div>}
     <button onClick={()=>{if(confirm(`${start+1}〜${activeFrame!.end+1}行のCG指定を外しますか？画像素材は残ります。`)){updateCG(null);setCgStart(line)}}}>CGを外す</button></>}
     <button onClick={()=>void save()}>CGを保存</button>
     {cgDirty&&<button onClick={()=>{playPreview(false);stageFile(null);changeCG(null);setCgStart(cueAt(script.lines,line)?.start??line);report('')}}>変更を戻す</button>}{error}
    </>:<>
    <button onClick={()=>{if(dirty){report('先に配置を保存してください。');return}baseCard.current=structuredClone(work.card);setCgStart(cueAt(script.lines,line)?.start??line);showCG(true);report('')}}>CG編集</button>
    <b>{line+1}行目{underCurtain?' · CGの裏の舞台':''}</b><select aria-label="保存範囲" value={scope} onChange={e=>scopeTo(e.target.value as typeof scope)}>
    <option value="base">全編の基本配置</option><option value="lines">この行だけ</option><option value="scenes">ここから次の場面まで</option></select>
    <select aria-label="保存方式" value={fixed?'fixed':'patch'} onChange={e=>setFixed(e.target.value==='fixed')}><option value="patch">変更した項目のみ</option><option value="fixed">構図全体を固定</option></select>
    {scope==='scenes'&&book.lines[line]&&<small>この行の●が場面より優先されます</small>}
    {scope!=='base'&&book[scope][line]&&!('changes' in book[scope][line])&&!fixed&&<small>固定構図です。項目保存で親と同じ値は継承に変わります。</small>}
    {scope!=='base'&&book[scope][line]&&<button onClick={()=>{if(confirm('この指定を解除して保存しますか？編集中の配置は破棄されます。'))void save(true)}}>この指定を解除</button>}
    <button className="dir-history" aria-label="元に戻す" title="元に戻す" disabled={!history.current.cursor} onClick={()=>setDraft(history.current.move(-1))}>↺</button>
    <button className="dir-history" aria-label="やり直す" title="やり直す" disabled={history.current.cursor===history.current.values.length-1} onClick={()=>setDraft(history.current.move(1))}>↻</button>
    <select aria-label="構図" value={selected} onChange={e=>choose(+e.target.value)}><option value={-1}>プリセット</option>{presets.map((p,i)=><option key={i} value={i} data-i18n-ignore="">{p.name}</option>)}</select>
    <button onClick={()=>addPreset(draft)}>＋構図を登録</button>
    {presets[selected]&&<><button onClick={()=>edit(structuredClone(presets[selected].value))}>適用</button><button onClick={()=>addPreset(presets[selected].value)}>複製</button><button onClick={()=>{if(confirm('選択したプリセットを削除しますか？')){list(presets.filter((_,i)=>i!==selected));choose(-1)}}}>削除</button></>}
    <button onClick={()=>edit(structuredClone(book.base))}>基本配置を呼出</button><select aria-label="配置対象" value={target} onChange={e=>{pick(e.target.value);focusLane('')}}>{absent&&<option value={who} data-i18n-ignore>{script.cast[who]?.name}{ui('（現在は非表示）')}</option>}{players.map(id=><option key={id} value={id} data-i18n-ignore="">{script.cast[id]?.name}</option>)}<option value="@bg">背景</option></select>
    <label>本文の印<select aria-label="本文の印" value={field} onChange={e=>focusLane(e.target.value)}><option value="">対象全体</option>{Object.entries(fields).map(([k,v])=><option key={k} value={k}>{v}</option>)}<option value="cg">イベントCG</option></select></label>
    {absent?<small>この人物が登場する行で調整できます。</small>:target==='@bg'?<>{slider('倍率',data.zoom??100,100,220,zoom=>edit({...data,zoom}))}{slider('明るさ',data.light??100,25,130,light=>edit({...data,light}))}{slider('左右',data.pan??0,-50,50,pan=>edit({...data,pan}))}{slider('上下',data.tilt??0,-50,50,tilt=>edit({...data,tilt}))}<button onClick={()=>{focusLane('contain');edit({...data,contain:!data.contain})}}>{data.contain?'領域を埋める':'全体表示'}</button></>:<><select aria-label="表情" value={data.actors?.[target]?.emotion??''} onChange={e=>adjust({emotion:e.target.value})}><option value="">台本の表情</option>{Object.keys(actorSprites(script.cast[target])??{}).map(k=><option key={k} value={k}>{({normal:'平常',happy:'微笑',angry:'怒り',annoyed:'呆れ',sad:'悲しみ',blush:'照れ',surprised:'驚き'} as Record<string,string>)[k]??k}</option>)}</select><label title="他の人物の中心と近いときだけ左右に調整"><input type="checkbox" checked={pos.auto} onChange={e=>adjust(e.target.checked?{auto:true}:{auto:false,x:positions[players.indexOf(target)]?.x??pos.x})}/>自動配置</label>
    {slider('横位置%',pos.x,0,100,x=>adjust({x}),false)}{pos.auto&&Math.round(positions[players.indexOf(target)]?.x)!==Math.round(pos.x)&&<small>自動調整後 {Math.round(positions[players.indexOf(target)]?.x)}%</small>}{slider('沈み%',pos.y-100,0,20,n=>adjust({y:n+100}),false)}
    {slider('大きさ',pos.scale,35,160,scale=>adjust({scale}))}{slider('前後',pos.z,0,9,z=>adjust({z}))}<button onClick={()=>adjust({flip:!pos.flip})}>左右反転</button><button onClick={()=>{const actors={...draft.actors};delete actors[target];edit({...draft,actors})}}>この人物を初期化</button></>}
    {single&&released?<button className="release-one" title={blocked?'優先される行・場面指定を選択してください':fixed?'項目の継承には「変更した項目のみ」を選んでください':'保存するまでは元に戻せます'} disabled={blocked||fixed||absent||JSON.stringify(released)===JSON.stringify(draft)} onClick={()=>edit(released)}>{t(scope==='base'?'↩ {0}を既定に':scope==='lines'&&Object.keys(book.scenes).some(k=>+k<=line)?'↩ {0}を場面に':'↩ {0}を基本に',[ui(fields[field])])}</button>:field!=='cg'&&<button onClick={()=>{if(confirm('背景と全員の配置を既定値に戻しますか？ 保存前なら↺で戻せます。'))edit({})}}>舞台全体を初期化</button>}<button onClick={()=>void save()}>配置を保存</button><small>構図の登録・削除も保存時に確定します。行指定 ＞ 場面 ＞ 基本</small>{error}
    </>)}
  </fieldset>}
 {draft&&cg&&pending===null&&<button type="button" className="direction-close cg-fold" disabled={saving} aria-expanded={!folded} aria-label={folded?'編集パネルを表示':'編集パネルを隠す'} title={folded?'編集パネルを表示':'編集パネルを隠す'} onClick={()=>fold(!folded)}>{folded?'▴':'▾'}</button>}
 {draft&&<button className="direction-close" type="button" disabled={saving||pending!==null} aria-label="演出編集を閉じる" onClick={closePanel}>×</button>}
 </>;
}