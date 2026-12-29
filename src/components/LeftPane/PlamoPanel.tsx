import {useEffect,useRef,useState} from 'react';
import {localEndpoint,translateLocal} from '../../core/plamo';
import {mergeLocalTerms,relevantTerms,type TermPair} from '../../core/termSelection';
import {t,useLanguage,type Language} from '../../i18n/runtime';
const pref='byobu.plamo.url';
const REASON_LABELS:Record<string,string>={
 http:'通信エラー',limit:'上限超過',timeout:'タイムアウト',
 stopped:'応答の停止',format:'応答形式エラー',truncated:'途中で切れた可能性',
};
function initial(){
 try{const url=localStorage.getItem(pref);if(url)return localEndpoint(url)}catch{}
 const host=['localhost','127.0.0.1','[::1]'].includes(location.hostname)?location.hostname:'127.0.0.1';
 return `http://${host}:8093/v1/chat/completions`;
}
type SavedTerm=TermPair & {reading?:unknown};
type RunMeta={failed:number[];skipped:number[]};
function cleanSaved(saved:ReadonlyArray<SavedTerm>|null|undefined):TermPair[]{
 const out:TermPair[]=[];
 for(const term of Array.isArray(saved)?saved:[]){
  if(!term||typeof term!=='object')continue;
  const source=typeof term.source==='string'?term.source.trim():'';
  const target=typeof term.target==='string'?term.target.trim():'';
  if(source&&target)out.push({source,target});
 }
 return out;
}
export function PlamoPanel({rows,begin,finish,running,saved=[],lore=false,uiLanguage}:{lore?:boolean;saved?:ReadonlyArray<SavedTerm>;uiLanguage?:Language;rows:{index:number;text:string;speaker?:string}[];begin:()=>void;finish:(texts?:string[],meta?:RunMeta)=>void;running:boolean}){
 const current=useLanguage();
 const lang=uiLanguage??current;
 const tr=(key:string)=>t(key,undefined,lang);
 const [url,setUrl]=useState(initial),[terms,setTerms]=useState(''),[serial,setSerial]=useState(false),[polite,setPolite]=useState(false);
 const [n,progress]=useState(0),[error,setError]=useState(''),[failed,fail]=useState<number[]>([]),[skipped,skip]=useState<number[]>([]);
 const [reasons,setReasons]=useState<Record<number,string>>({}),[review,setReview]=useState<number[]>([]);
 const ctrl=useRef<AbortController|null>(null);
 const savedClean=cleanSaved(saved);
 const runKey=JSON.stringify([lore,url,serial,polite,terms,savedClean,rows.map(r=>[r.index,r.text,r.speaker??''])]);
 useEffect(()=>()=>{const prev=ctrl.current;ctrl.current=null;prev?.abort()},[runKey,lore]);
 async function run(){
  if(ctrl.current)return;
  setError('');fail([]);skip([]);setReasons({});setReview([]);progress(0);
  try{localEndpoint(url)}catch{setError(tr('同じ端末の翻訳サーバーのURLを確認してください。'));return}
  const glossary=terms.split('\n').filter(s=>s.trim()).map(s=>s.split('=>').map(t=>t.trim()));
  if(glossary.some(g=>g.length!==2||!g[0]||!g[1])){setError(tr('用語は1行ずつ「原語 => 訳語」で指定してください。'));return}
  const manual=relevantTerms(glossary.map(([source,target])=>({source,target})),rows.map(r=>({text:r.text,speaker:r.speaker??''})));
  try{localStorage.setItem(pref,url)}catch{}
  const c=new AbortController();ctrl.current=c;begin();
  try{
   const result=await translateLocal(rows.map(r=>r.text),{url,lore,serial,progress,signal:c.signal,form:polite?'polite':'plain',glossary:mergeLocalTerms(savedClean,manual)});
   if(c.signal.aborted||ctrl.current!==c)return;
   fail(result.failed.map(i=>rows[i].index+1));skip(result.skipped.map(i=>rows[i].index+1));
   const nextReasons:Record<number,string>={};
   for(const [raw,reason] of Object.entries(result.reasons??{})){const row=rows[Number(raw)];if(row)nextReasons[row.index+1]=reason}
   setReasons(nextReasons);setReview((result.review??[]).map(i=>rows[i].index+1));
   finish(result.texts,{failed:result.failed,skipped:result.skipped});
  }catch{if(ctrl.current===c)finish()}finally{if(ctrl.current===c)ctrl.current=null}
 }
 const reasonLabel=(code:string)=>tr(REASON_LABELS[code]??'応答形式エラー');
 return <>
  <label>{tr('翻訳サーバーのURL')}<input style={{width:'100%',minWidth:0}} type="url" data-plamo-url value={url} disabled={running} onChange={e=>setUrl(e.target.value)}/></label>
  <small>{tr('日本語訳専用。本文と用語のみを端末内で処理します。かなを含む行はスキップします。')}</small>
  <label><input disabled={running} type="checkbox" checked={polite} onChange={e=>setPolite(e.target.checked)}/>{tr('敬体（です・ます）')}</label>
  <label><input disabled={running} type="checkbox" checked={serial} onChange={e=>setSerial(e.target.checked)}/>{tr('文脈優先（1行ずつ）')}</label>
  <label>{tr('用語集（原語 => 訳語）')}<textarea data-i18n-ignore data-plamo-terms disabled={running} value={terms} maxLength={1500} rows={2} onChange={e=>setTerms(e.target.value)}/></label>
  {saved.length>0&&<small>{tr('同じ原語は今回の入力を優先します。')}</small>}
  {running?<button type="button" data-plamo-abort onClick={()=>ctrl.current?.abort()}><span>{tr('中止')}</span> {n}/{rows.length}</button>:<button type="button" data-plamo-run onClick={run}><span>{tr('PLaMoで翻訳')}</span> ({rows.length})</button>}
  {error&&<small role="alert">{error}</small>}
  {!!failed.length&&<small role="alert"><span>{tr('翻訳失敗（原文を保持）：')}</span>{failed.join(', ')}</small>}
  {!!failed.length&&<small role="alert" data-plamo-reasons><span>{tr('翻訳失敗の理由：')}</span>{failed.map((row,idx)=>{const code=reasons[row];return <span key={row}>{idx?', ':''}{row}{code?` ${reasonLabel(code)}(${code})`:''}</span>})}</small>}
  {!!review.length&&<small role="alert" data-plamo-review><span>{tr('途中で切れた可能性がある訳文は採用せず、原文を保持しました。手動で訳文を確認してください：')}</span>{review.join(', ')}</small>}
  {!!skipped.length&&<small><span>{tr('スキップした行：')}</span>{skipped.join(', ')}</small>}
 </>;
}
