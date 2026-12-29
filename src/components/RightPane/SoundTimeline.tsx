import {useEffect,useRef,useState} from 'react';
import {assetMeta} from '../../core/assetMeta';
import {structuralKey} from '../../core/soundPlayback';
import {ttsClient} from '../../core/ttsClient';
import {MixPreview,type PreviewProps,type PreviewState} from './MixPreview';
import './soundTimeline.css';
const names={se:'効果音',ambient:'環境音',bgm:'BGM'};
type Props=PreviewProps & {stopSample:()=>void;onLine?:(zeroBased:number)=>void};
export function SoundTimeline({work,rows,line,imports,stopSample,onLine}:Props){
 const script=work.card.data.extensions!.byobu!;
 const [local,setLocal]=useState(line),[id,pick]=useState(''),[msg,report]=useState(''),[state,setState]=useState<PreviewState>();
 const current=onLine?line:local;
 const run=useRef<MixPreview|null>(null),host=useRef<HTMLDetailsElement>(null),selected=useRef<HTMLButtonElement>(null);
 const alive=useRef(true),muted=useRef<Set<string>>(new Set());
 const built=useRef<{work:Props['work'];imports:Props['imports'];key:string}|null>(null);
 const list=rows.filter(t=>t.asset);
 const solo=list.find(t=>t.id===id);
 const turn=useRef<(()=>void)|null>(null);
 function giveBack(){const release=turn.current;turn.current=null;release?.()}
 function stop(){giveBack();run.current?.stop();run.current=null}
 function reset(){stop();report('')}
 function reveal(){
  const row=selected.current,box=row?.parentElement;
  if(row&&box&&host.current?.open)box.scrollTop+=row.getBoundingClientRect().top-box.getBoundingClientRect().top-(box.clientHeight-row.offsetHeight)/2;
 }
 useEffect(()=>setLocal(line),[line]);
 useEffect(()=>{
  const key=structuralKey(rows);
  const prev=built.current;
  built.current={work,imports,key};
  if(!prev)return;
  if(prev.work!==work||prev.imports!==imports||prev.key!==key){reset();return}
  run.current?.update(solo?[{...solo,enabled:true}]:rows);
 },[work,rows,imports]);
 useEffect(()=>{reveal()},[current,state?.line,state?.active]);
 useEffect(()=>{
  function request(e:Event){
   const detail=(e as CustomEvent).detail;
   if(!Number.isInteger(detail?.line)||!script.lines[detail.line])return;
   pick('');
   void play(detail.line,detail.continuous===true,false,true);
  }
  function pause(){run.current?.toggle()}
  function mute(e:Event){
   const detail=(e as CustomEvent).detail;
   if(typeof detail?.id!=='string'||typeof detail?.muted!=='boolean')return;
   if(detail.muted)muted.current.add(detail.id);else muted.current.delete(detail.id);
   run.current?.setMuted(detail.id,detail.muted);
  }
  window.addEventListener('byobu-preview-request',request);
  window.addEventListener('byobu-preview-pause',pause);
  window.addEventListener('byobu-preview-stop',stop);
  window.addEventListener('byobu-mute',mute);
  return ()=>{
   window.removeEventListener('byobu-preview-request',request);
   window.removeEventListener('byobu-preview-pause',pause);
   window.removeEventListener('byobu-preview-stop',stop);
   window.removeEventListener('byobu-mute',mute);
  };
 });
 useEffect(()=>{
  alive.current=true;
  function hide(){reset()}
  window.addEventListener('pagehide',hide);
  return ()=>{
   alive.current=false;
   window.removeEventListener('pagehide',hide);
   muted.current.clear();
   stop();
  };
 },[]);
 function choose(i:number){reset();stopSample();pick('');if(onLine)onLine(i);else setLocal(i)}
 async function play(start:number,continuous=false,previous=false,mix=false){
  reset();stopSample();
  let preview:MixPreview;
  try{preview=new MixPreview(previous?start-1:start,continuous,state=>{if(alive.current)setState(state)})}catch{report('試聴を開始できません。');return}
  run.current=preview;
  ttsClient.cancelTurn(true);
  const release=ttsClient.bindTurn({onRelease:()=>{if(turn.current===release){turn.current=null;stop()}}});
  turn.current=release;
  try{
   await preview.play({work,rows:!mix&&solo?[{...solo,enabled:true}]:rows,line:start,imports,muted:muted.current},report);
  }catch(e){if(run.current===preview)report(e instanceof Error?e.message:'試聴できません。')}
  finally{if(run.current===preview)stop()}
 }
 const focus=state?.active?state.line:current;
 return <details className="sound-timeline" ref={host} onToggle={e=>{if(e.currentTarget.open)reveal()}}>
  <summary>台本で確認・台詞と試聴（{focus+1}行目）</summary>
  <div className="sound-script" aria-label="試聴する行">{script.lines.map((l,i)=>
   <button type="button" key={i} ref={i===focus?selected:null} aria-pressed={i===current} aria-current={state?.active&&i===focus?'step':undefined} onClick={()=>choose(i)}>
    <b>{i+1}</b><span data-i18n-ignore="">{script.cast[l.speaker].name}：{l.text}</span>
   </button>)}</div>
  <select aria-label="確認する音響" value={solo?.id??''} onChange={e=>{
   const t=list.find(t=>t.id===e.target.value);reset();stopSample();pick(t?.id??'');
   if(t&&script.lines[t.start-1]){if(onLine)onLine(t.start-1);else setLocal(t.start-1)}
  }}>
   <option value="">ミックス：台詞＋有効な音響すべて</option>
   {list.map(t=><option key={t.id} value={t.id}>単独：{names[t.kind]} {t.start}〜{t.end}行 · {assetMeta(work.id,t.asset).alias||t.asset}{t.enabled?'':'（無効）'}</option>)}
  </select>
  <small>保存前の設定で試聴します。音声の生成は行いません。</small>
  <div className="mix-request sound-transport">
   {state?.active?<>
    <button type="button" onClick={()=>run.current?.toggle()}>{state.paused?'▶ 再開':'Ⅱ 一時停止'}</button>
    <button type="button" onClick={stop}>■ 試聴停止</button>
   </>:<>
    <button type="button" onClick={()=>void play(current)}>この行を試聴</button>
    <button type="button" onClick={()=>void play(current,true)}>ここから最後まで試聴</button>
    {current>0&&<button type="button" onClick={()=>void play(current,false,true)}>前の行から試聴</button>}
   </>}
  </div>
  <div role="status">{msg}</div>
 </details>;
}
