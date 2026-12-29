import {useEffect,useMemo,useRef,useState} from 'react';
import {getWorkTerms} from '../../core/workTerms';
import {WorkTerms} from './WorkTerms';
import {LoreTranslateWindow} from './LoreTranslateWindow';
import {relevantTerms,translationNotes} from '../../core/termSelection';
import {PlamoPanel} from './PlamoPanel';
import {translationPrompt,parseTranslation,validTranslation} from '../../core/translation';
import {LANGUAGES,LANGUAGE_LABELS,useLanguage,t,type Language} from '../../i18n/runtime';
import {useViewerStore} from '../../store/useViewerStore';
import {TranslationApi} from './TranslationApi';
import {mergeTranslationRetry} from './translationDraftModel';
import type {DraftGuard,DraftProceedResult} from './draftGuard';
import {installDraftConfirmTrap} from './modalFocusTrap';
import './translationPanel.css';
import './draftConfirm.css';

type Props={card:any;workId:string;lines:{speaker:string;text:string;infoOnly?:boolean}[];cast:Record<string,{name:string}>;index:number;disabled:boolean;registerDraftGuard?:(guard:DraftGuard|null)=>void};

type ExitConfirm={reason:string;proceed:()=>DraftProceedResult;cancel?:()=>void};

// These reasons run the parent's apply step first and only drop the drafts
// when it succeeded. A failed save/toggle/parse therefore keeps every draft.
const DEFERRED_DISCARD_REASONS=new Set(['info-only','structure','reply']);

export function TranslationPanel(p:Props){
 const [open,toggle]=useState(false);
 const guardRef=useRef<DraftGuard|null>(null);
 function registerGuard(guard: DraftGuard|null){
  guardRef.current=guard;
  p.registerDraftGuard?.(guard);
 }
 function fold(){
  if(!open){toggle(true);return}
  const guard=guardRef.current;
  if(guard?.hasPending()){
   guard.requestDiscard('fold',()=>{toggle(false)});
   return;
  }
  toggle(false);
 }
 return <section className="drama-assist translation-work">
  <button type="button" data-translation-open aria-expanded={open} disabled={p.disabled&&!open} onClick={fold}>本文翻訳アシスタント</button>
  {open&&<TranslationForm {...p} registerDraftGuard={registerGuard}/>}
 </section>;
}
function TranslationForm({card,workId,lines,cast,index,disabled,registerDraftGuard}:Props){
 const lang=useLanguage();
 const [loreOpen,setLoreOpen]=useState(false);
 const loreGuardRef=useRef<DraftGuard|null>(null);
 const [target,setTarget]=useState<Language>(lang);
 const [start,setStart]=useState(String(index+1));
 const [end,setEnd]=useState(String(index+1));
 const [include,setInclude]=useState(true);
 const [method,setMethod]=useState('external');
 const api=method==='api',local=method==='plamo';
 const [running,setRunning]=useState(false);
 const [notes,setNotes]=useState('');
 const [reply,setReply]=useState('');
 const [draft,setDraft]=useState<string[]>([]);
 const [skip,setSkip]=useState<boolean[]>([]);
 const [error,setError]=useState('');
 const [copied,setCopied]=useState(false);
 const [busy,setBusy]=useState(false);
 const [done,setDone]=useState(false);
 const [pendingExit,setPendingExit]=useState<ExitConfirm|null>(null);
 const [applying,setApplying]=useState(false);
 const [keptLines,setKeptLines]=useState<string[]>([]);
 const baselineRef=useRef<string[]>([]);
 const draftRef=useRef<string[]>([]);
 const skipRef=useRef<boolean[]>([]);
 const draftSourceRef=useRef('');
 const inspectConfirmedRef=useRef(false);
 const returnFocusRef=useRef<HTMLElement|null>(null);
 draftRef.current=draft;
 skipRef.current=skip;
 const rows=useMemo(()=>{
  const a=Number(start),b=Number(end);
  if(!Number.isInteger(a)||!Number.isInteger(b)||a<1||b>lines.length||b<a)return [];
  return lines.slice(a-1,b).flatMap((l,i)=>!l.text.trim()||(!include&&l.infoOnly)?[]:[{index:a-1+i,text:l.text,speaker:l.infoOnly?'info':l.speaker==='narrator'?'narrator':cast[l.speaker]?.name||l.speaker}]);
 },[start,end,lines,cast,include]);
 const rowKey=useMemo(()=>rows.map(r=>`${r.index}\u0000${r.speaker}\u0000${r.text}`).join('\u0001'),[rows]);
 const draftStale=draft.length>0&&draftSourceRef.current!==''&&draftSourceRef.current!==rowKey;
 const staleRef=useRef(false);
 staleRef.current=draftStale;
 const [useTerms,setUseTerms]=useState(true);
 const matches=useMemo(()=>relevantTerms(getWorkTerms(card,target),rows),[card,target,rows]);
 const selected=useTerms?matches:[];
 const combined=translationNotes(notes,selected);
 const prompt=useMemo(()=>{if(!rows.length||rows.length>30||rows.reduce((n,r)=>n+r.text.length,0)>12000)return '';try{return translationPrompt(rows,target,lang,combined)}catch{return ''}},[rows,target,lang,combined]);
 function reset(raw=''){
  setReply(raw);setDraft([]);draftRef.current=[];setSkip([]);skipRef.current=[];baselineRef.current=[];setError('');setCopied(false);setDone(false);setKeptLines([]);draftSourceRef.current='';
 }
 function captureFocus(target?:HTMLElement|null){
  if(typeof document==='undefined')return;
  returnFocusRef.current=target??(document.activeElement instanceof HTMLElement?document.activeElement:null);
 }
 function hasPendingPreviewBody(){
  return draft.length>0||running||reply.trim().length>0;
 }
 function hasBodyUnsaved(){
  return hasPendingPreviewBody()||notes.trim().length>0;
 }
 function hasAnyPending(){
  return hasPendingPreviewBody()||!!loreGuardRef.current?.hasPending();
 }
 function discardAll(reason:string){
  reset();
  if(['fold','script-close','leave','unmount','close','target','method-target'].includes(reason))setNotes('');
  if(['fold','target','method-target','script-close','leave','unmount','close'].includes(reason))loreGuardRef.current?.discard();
 }
 function openExit(reason:string,proceed:()=>DraftProceedResult,cancel?:()=>void,source?:HTMLElement|null){
  captureFocus(source);
  setPendingExit({reason,proceed,cancel});
 }
 async function confirmPendingExit(){
  const pending=pendingExit;
  if(!pending)return;
  setPendingExit(null);
  if(DEFERRED_DISCARD_REASONS.has(pending.reason)){
   setApplying(true);
   let result:DraftProceedResult;
   try{result=await pending.proceed();}catch{return;}finally{setApplying(false);}
   if(result===false)return;
   discardAll(pending.reason);
   return;
  }
  discardAll(pending.reason);
  try{await pending.proceed();}catch{/* the parent already reports its own failure */}
 }
 function cancelPendingExit(){
  const pending=pendingExit;
  if(!pending)return;
  setPendingExit(null);
  pending.cancel?.();
 }
 function requestChange(reason:string,apply:()=>void,source?:HTMLElement|null){
  if(hasPendingPreviewBody()){openExit(reason,apply,undefined,source);return}
  apply();
 }
 function requestTargetChange(next:Language,source?:HTMLElement|null){
  if(next===target)return;
  if(hasAnyPending()){openExit('target',()=>setTarget(next),undefined,source);return}
  reset();
  setTarget(next);
 }
 function requestDraftDiscard(reason:string,proceed:()=>DraftProceedResult,cancel?:()=>void){
  openExit(reason,proceed,cancel);
 }
 // A manual re-check always asks; an API retry only when it would erase the
 // user's own work (edited text or unticked rows).
 function needsReplaceConfirm(manual:boolean){
  const current=draftRef.current;
  if(manual)return current.length>0||running;
  return current.some((text,i)=>skipRef.current[i]===true||text!==baselineRef.current[i]);
 }
 function inspect(raw:string,manual=true){
  // Re-checking the reply with existing drafts asks first, but only when the
  // new reply can actually replace them; an invalid reply just reports its
  // error and keeps the previous drafts (and their source association).
  if(!inspectConfirmedRef.current&&needsReplaceConfirm(manual)){
   let replaceable=false;
   try{if(rows.length){parseTranslation(raw,rows);replaceable=true}}catch{}
   if(replaceable){
    captureFocus();
    openExit('reply',()=>{inspectConfirmedRef.current=true;try{inspect(raw)}finally{inspectConfirmedRef.current=false}return false},()=>setReply(raw));
    return;
   }
  }
  setReply(raw);setCopied(false);setError('');setDone(false);
  if(!rows.length){setError('翻訳結果の行番号・形式・変数を確認してください。');return}
  try{
   const parsed=parseTranslation(raw,rows);
   setDraft(parsed);draftRef.current=parsed;baselineRef.current=parsed.slice();setSkip([]);skipRef.current=[];draftSourceRef.current=rowKey;setKeptLines([]);
  }catch{setError('翻訳結果の行番号・形式・変数を確認してください。')}
 }
 const result=lines.map(l=>l.text);
 let changed=0,invalid=false;
 draft.forEach((v,i)=>{if(skip[i])return;const r=rows[i];if(!r||!validTranslation(r.text,v)){invalid=true;return}if(v!==r.text){changed++;result[r.index]=v}});
 async function save(){
  if(disabled||busy||invalid||!changed||draftStale||applying)return;
  setBusy(true);setError('');
  try{await useViewerStore.getState().createTranslationCopy({workId,source:lines.map(l=>l.text),translated:result,language:target});setDone(true)}catch(e){setError(e instanceof Error?e.message:String(e))}finally{setBusy(false)}
 }
 useEffect(()=>{
  if(!registerDraftGuard)return;
  const guard:DraftGuard={
   hasPending:()=>hasBodyUnsaved()||!!loreGuardRef.current?.hasPending(),
   hasBodyDrafts:()=>hasPendingPreviewBody(),
   requestDiscard:(reason,proceed,cancel)=>requestDraftDiscard(reason,proceed,cancel),
   discard:()=>discardAll('close'),
  };
  registerDraftGuard(guard);
  return ()=>registerDraftGuard(null);
 });
 useEffect(()=>{
  if(!pendingExit||typeof document==='undefined')return;
  const dialog=document.querySelector<HTMLElement>('[data-translation-confirm-dialog]');
  if(!dialog)return;
  return installDraftConfirmTrap(dialog,{returnFocus:returnFocusRef.current,onEscape:()=>void cancelPendingExit()});
 },[pendingExit]);
 useEffect(()=>{if(running)setKeptLines([])},[running]);
 useEffect(()=>{
  if(typeof window==='undefined')return;
  const guard=(e:BeforeUnloadEvent)=>{
   if(!hasBodyUnsaved()&&!loreGuardRef.current?.hasPending())return;
   e.preventDefault();e.returnValue='';
  };
  window.addEventListener('beforeunload',guard);
  return ()=>window.removeEventListener('beforeunload',guard);
 });
 function methodChange(value:string,source?:HTMLElement|null){
  const next=value==='api'||value==='plamo'?value:'external';
  if(next===method)return;
  // PLaMo forces the target language to Japanese; that remounts the lore
  // window, so treat it like a target change and include lore drafts.
  if(next==='plamo'&&target!=='ja'){
   if(hasAnyPending()){openExit('method-target',()=>{setMethod(next);setTarget('ja')},undefined,source);return}
   reset();setMethod(next);setTarget('ja');
   return;
  }
  requestChange('method',()=>{setMethod(next);if(next==='plamo')setTarget('ja')},source);
 }
 function exitMessage(reason:string){
  if(reason==='method')return '翻訳方法を変更すると、未保存の対訳は破棄されます。';
  if(reason==='notes')return '訳語・口調の指定を変更すると、未保存の対訳は破棄されます。';
  if(reason==='target')return '翻訳先を変更すると、未保存の翻訳下書き（本文・ロア）は破棄されます。';
  if(reason==='method-target')return '翻訳方法をPLaMoに変更すると翻訳先が日本語になり、未保存の翻訳下書き（本文・ロア）は破棄されます。';
  if(reason==='range')return '翻訳範囲を変更すると、未保存の対訳は破棄されます。';
  if(reason==='fold')return '翻訳パネルを折り畳むと、未保存の下書き（本文・ロア）は破棄されます。';
  if(reason==='info-only')return '情報のみを切り替えると、未保存の本文翻訳の下書きは破棄されます。';
  if(reason==='structure')return '台本の行を変更すると、未保存の本文翻訳の下書きは破棄されます。';
  if(reason==='reply')return '対訳を確認し直すと、未保存の対訳は破棄されます。';
  return '台本編集を閉じると、未保存の翻訳下書き（本文・ロア）は破棄されます。';
 }
 return <>
 <fieldset disabled={disabled||busy}>
  <small>原作を残して別作品を作成します。範囲外の本文・人物名・ロアは原語のままです。</small>
  <fieldset disabled={running} style={{padding:0,border:0,margin:0}}>
  <label>翻訳方法<select data-translation-method value={method} onChange={e=>methodChange(e.target.value,e.currentTarget)}><option value="external">外部AI（コピー＆貼り付け）</option><option value="api">LLM APIで翻訳</option><option value="plamo">PLaMo（ローカル翻訳サーバー）</option></select></label>
  <label>翻訳先<select data-translation-target disabled={local} value={target} onChange={e=>requestTargetChange(e.target.value as Language,e.currentTarget)}>{LANGUAGES.map(k=><option key={k} data-i18n-ignore value={k}>{LANGUAGE_LABELS[k]}</option>)}</select></label>
  <WorkTerms key={'terms:'+target} workId={workId} card={card} language={target} uiLanguage={lang}/>
  <button type="button" data-lore-open data-lore-launch aria-haspopup="dialog" aria-expanded={loreOpen} aria-label={t('ロア翻訳を開く',undefined,lang)} title={t('ロア翻訳を開く',undefined,lang)} onClick={()=>setLoreOpen(true)}>{t('ロア翻訳',undefined,lang)}</button>
  {loreOpen&&<LoreTranslateWindow key={'lore:'+target} workId={workId} card={card} language={target} uiLanguage={lang} registerGuard={g=>{loreGuardRef.current=g}} onClose={()=>setLoreOpen(false)}/>}
  <strong>本文の翻訳範囲</strong>
  <div className="drama-range">
   <label>開始行<input type="number" min={1} max={lines.length} value={start} onChange={e=>{const value=e.target.value;requestChange('range',()=>setStart(value),e.currentTarget)}}/></label>
   <label>終了行<input type="number" min={1} max={lines.length} value={end} onChange={e=>{const value=e.target.value;requestChange('range',()=>setEnd(value),e.currentTarget)}}/></label>
   <button type="button" data-translation-all onClick={e=>requestChange('range',()=>{setInclude(true);setStart('1');setEnd(String(lines.length))},e.currentTarget)}>全行を選択</button>
  </div>
  <label><input type="checkbox" checked={include} onChange={e=>{const checked=e.target.checked;requestChange('range',()=>setInclude(checked),e.currentTarget)}}/>情報のみの行も翻訳</label>
  {matches.length>0&&<>
   <label><input type="checkbox" data-use-work-terms checked={useTerms} onChange={e=>setUseTerms(e.target.checked)}/><span>本文・話者に一致する用語を使う</span> ({matches.length})</label>
   <details><summary>今回の用語を確認</summary>{matches.map((t,i)=><div key={i} data-i18n-ignore>{t.source} → {t.target}</div>)}</details>
   {!local&&combined.length>4000&&<small role="alert">用語と追加指定が長すぎます。範囲を狭めるか用語を外してください。</small>}
  </>}
  {!local&&<label>訳語・口調の指定（任意）<textarea data-translation-notes rows={2} data-i18n-ignore value={notes} maxLength={1500} onChange={e=>{const value=e.target.value;requestChange('notes',()=>setNotes(value),e.currentTarget)}}/></label>}
  </fieldset>
  {local&&rows.length?<PlamoPanel saved={selected} rows={rows} running={running} uiLanguage={lang} begin={()=>{setRunning(true);setError('');setDone(false)}} finish={(texts,meta)=>{setRunning(false);if(!texts||texts.length!==rows.length)return;if(staleRef.current){setError(t('原文が変更されたため、この翻訳下書きは保存できません。原文を確認して下書きを破棄してください。',undefined,lang));return}const failed=new Set([...(meta?.failed??[]),...(meta?.skipped??[])]);const merged=mergeTranslationRetry({previous:draftRef.current,baseline:baselineRef.current,skipped:skipRef.current,next:texts,failed});setDraft(merged.draft);draftRef.current=merged.draft;baselineRef.current=merged.baseline;setSkip(merged.skip);skipRef.current=merged.skip;draftSourceRef.current=rowKey;setKeptLines(merged.userKept.map(i=>String((rows[i]?.index??i)+1)));setDone(false);setError('')}}/>:!prompt?<small role="alert">対象を確認してください（最大30行・12,000文字）。</small>:<>

   <label>AIへの指示と送信内容<textarea data-translation-prompt data-i18n-ignore rows={5} readOnly value={prompt}/></label>
   {api?<TranslationApi prompt={prompt} disabled={disabled||busy} onReply={raw=>inspect(raw,false)}/>:<button type="button" onClick={async()=>{try{await navigator.clipboard.writeText(prompt);setCopied(true)}catch{setError('上の指示文を選択してコピーしてください。')}}}>{copied?'指示文をコピーしました。':'外部AI用にコピー'}</button>}
   <label>AIの回答（JSON）<textarea data-translation-reply data-i18n-ignore rows={3} value={reply} onChange={e=>{setReply(e.target.value);setCopied(false);setError('');setDone(false)}}/></label>
   <button type="button" disabled={!reply.trim()} data-translation-check onClick={()=>inspect(reply)}>対訳を確認</button>
  </>}
   {draft.length>0&&<>
    {rows.map((row,i)=><div key={row.index} className="drama-piece">
     <label><input type="checkbox" checked={!skip[i]} onChange={e=>{const next=skip.slice();next[i]=!e.target.checked;setSkip(next);skipRef.current=next;setDone(false)}}/>#{row.index+1} <span data-i18n-ignore>{row.speaker}</span></label>
     <p data-i18n-ignore>{row.text}</p>
     <textarea data-translation-edit aria-label={`#${row.index+1} · ${target}`} lang={target} data-i18n-ignore rows={3} disabled={skip[i]} value={draft[i]} onChange={e=>{const next=draft.slice();next[i]=e.target.value;setDraft(next);draftRef.current=next;setDone(false)}}/>
    </div>)}
    {keptLines.length>0&&<small role="status" data-kept-rows>{t('手修正または「採用しない」のため更新しなかった行: {0}',[keptLines.join(', ')],lang)}</small>}
    {draftStale&&<small role="alert" data-translation-stale>{t('原文が変更されたため、この翻訳下書きは保存できません。原文を確認して下書きを破棄してください。',undefined,lang)} <button type="button" data-translation-stale-discard onClick={()=>reset()}>{t('下書きを破棄',undefined,lang)}</button></small>}
    {invalid&&<small role="alert">翻訳結果の行番号・形式・変数を確認してください。</small>}
    <small>変更した行の音声は引き継ぎません。範囲や翻訳先を変えると対訳はリセットされます。</small>
    <button type="button" className="primary" data-translation-save disabled={done||invalid||!changed||draftStale||applying} onClick={save}><span>翻訳版を作品棚に追加</span> ({changed})</button>
    {done&&<div role="status" data-translation-done>翻訳版を作品棚に追加しました。原作は変更していません。</div>}
   </>}
  {error&&<div role="alert">{error}</div>}
 </fieldset>
 {pendingExit&&<div className="draft-confirm translation-confirm" role="alertdialog" aria-modal="true" aria-label={t('未保存の翻訳があります',undefined,lang)} data-translation-confirm-dialog data-draft-confirm-dialog data-confirm-reason={pendingExit.reason}>
  <div>
   <strong>{t('未保存の翻訳があります',undefined,lang)}</strong>
   <p>{t(exitMessage(pendingExit.reason),undefined,lang)}</p>
   <p>{t('キャンセルすると下書きを残したまま戻ります。',undefined,lang)}</p>
   <div className="draft-confirm-actions">
    <button type="button" className="primary" data-translation-confirm-discard onClick={()=>void confirmPendingExit()}>{t('破棄して続行',undefined,lang)}</button>
    <button type="button" data-translation-confirm-cancel data-draft-confirm-cancel autoFocus onClick={cancelPendingExit}>{t('キャンセル',undefined,lang)}</button>
   </div>
  </div>
 </div>}
 </>;
}
