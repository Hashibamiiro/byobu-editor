import {useMemo,useState} from 'react';
import {dramaPrompt,parseDramaReply} from '../../core/dramaAi';
import {reviewChanges,reviewInputs,type ReviewLine,type ReviewRow} from '../../core/dramaReview';
import {LANGUAGES,LANGUAGE_LABELS,useLanguage,type Language} from '../../i18n/runtime';
import {DramaApi} from './DramaApi';

type Props={lines:ReviewLine[];index:number;cast:Record<string,{name:string}>;busy:boolean;applyBatch:(rows:ReviewRow[])=>Promise<void>;api:boolean};
export function DramaReviewPanel(props:Props){
 const {lines,index,cast}=props;
 const [start,setStart]=useState(String(index+1));
 const [end,setEnd]=useState(String(index+1));
 const lang=useLanguage();
 const [language,setLanguage]=useState<Language>(lang);
 const inputs=useMemo(()=>reviewInputs(lines,Number(start)-1,Number(end)-1),[lines,start,end]);
 const length=inputs.reduce((n,r)=>n+r.source.length,0);
 const allowed=inputs.length>0&&inputs.length<=50&&length<=16000;
 return <fieldset disabled={props.busy} className="drama-review">
  <small>情報のみの行は除外します。本文と人物名を送る前に内容を確認してください。</small>
  <div className="drama-range">
   <label>開始行<input type="number" min={1} max={lines.length} data-drama-start value={start} onChange={e=>setStart(e.target.value)}/></label>
   <label>終了行<input type="number" min={1} max={lines.length} data-drama-end value={end} onChange={e=>setEnd(e.target.value)}/></label>
   <button type="button" data-drama-all onClick={()=>{setStart('1');setEnd(String(lines.length))}}>全行を選択</button>
  </div>
  <label>指示文の言語<select value={language} onChange={e=>setLanguage(e.target.value as Language)}>{LANGUAGES.map(l=><option key={l} data-i18n-ignore value={l}>{LANGUAGE_LABELS[l]}</option>)}</select></label>
  <small>対象行数：<b>{inputs.length}</b>　/　<span>文字数：</span><b>{length}</b></small>
  {!allowed?<small role="alert">本文のある範囲を指定してください（最大50行・16,000文字）。</small>:
   <Proposal key={JSON.stringify([language,start,end,inputs,inputs.map(r=>lines[r.index].speaker),Object.entries(cast).map(([k,v])=>[k,v.name])])} {...props} inputs={inputs} language={language}/>}
 </fieldset>;
}
function Proposal({lines,cast,inputs,language,api,busy,applyBatch}:Props & {inputs:ReturnType<typeof reviewInputs>;language:Language}){
 const [initial]=useState(()=>{try{return dramaPrompt(inputs,cast,language)}catch{return ''}});
 const [prompt,setPrompt]=useState(initial);
 const [raw,setRaw]=useState('');
 const [feedback,setFeedback]=useState('');
 const [rows,setRows]=useState<ReviewRow[]>([]);
 const [skip,setSkip]=useState<Record<number,boolean>>({});
 const [strip,setStrip]=useState(true);
 const [error,setError]=useState('');
 function receive(text:string){setRaw(text);setRows([]);setSkip({});setError('');setFeedback('')}
 function inspect(text:string){
  receive(text);
  try{setRows(parseDramaReply(text,inputs,cast))}catch{setError('結果を照合できません。原文・行順・JSON形式を確認してください。')}
 }
 const changes=useMemo(()=>reviewChanges(rows,lines,skip,strip),[rows,lines,skip,strip]);
 const unresolved=changes.some(r=>r.parts.some(p=>!p.speaker||!Object.hasOwn(cast,p.speaker)));
 if(!initial)return <small role="alert">行の長さや人物数・名前を確認してください。</small>;
 return <>
  <label>AIへの指示と送信内容<textarea data-drama-prompt data-i18n-ignore rows={7} value={prompt} onChange={e=>{setPrompt(e.target.value);receive('')}}/></label>
  {api?<DramaApi prompt={prompt} disabled={busy||!prompt.trim()} onReply={inspect}/>:<>
   <button type="button" data-drama-copy disabled={!prompt.trim()} onClick={async()=>{try{await navigator.clipboard.writeText(prompt);setFeedback('指示文をコピーしました。')}catch{setFeedback('上の指示文を選択してコピーしてください。')}}}>外部AI用にコピー</button>
   {feedback&&<small role="status">{feedback}</small>}
  </>}
  <label>AIの回答（JSON）<textarea data-i18n-ignore data-drama-reply rows={4} value={raw} onChange={e=>receive(e.target.value)}/></label>
  <button type="button" data-drama-inspect disabled={!raw.trim()} onClick={()=>inspect(raw)}>原文と照合してプレビュー</button>
  {rows.length>0&&<>
   <small>話者を修正できます。変更のない行とチェックを外した行は反映しません。</small>
   <label><input type="checkbox" checked={strip} onChange={e=>setStrip(e.target.checked)}/>読み上げだけ囲み記号を外す</label>
   {rows.map((row,i)=><div key={row.index} className="drama-piece" data-drama-row={row.index}>
    <label><input type="checkbox" checked={!skip[row.index]} onChange={e=>setSkip({...skip,[row.index]:!e.target.checked})}/><b>#{row.index+1}</b><span data-i18n-ignore>{cast[lines[row.index].speaker]?.name}</span></label>
    {row.parts.map((p,j)=><div key={j}>
     <select aria-label={`#${row.index+1} · ${j+1}`} disabled={skip[row.index]} data-drama-pick value={p.speaker} onChange={e=>setRows(rows.map((r,k)=>k!==i?r:{...r,parts:r.parts.map((v,n)=>n!==j?v:{...v,speaker:e.target.value})}))}>
      <option value="">話者を選択</option><option value="narrator">地の文</option>{Object.entries(cast).filter(([id])=>id!=='narrator').map(([id,a])=><option key={id} data-i18n-ignore value={id}>{a.name||id}</option>)}
     </select><div data-drama-text data-i18n-ignore>{p.text}</div>
    </div>)}
   </div>)}
   {unresolved&&<small>すべての話者を選択してください。</small>}
   <button type="button" className="primary" data-drama-batch disabled={busy||!changes.length||unresolved} onClick={async()=>{setError('');try{await applyBatch(changes);receive('')}catch(e){setError(e instanceof Error?e.message:String(e))}}}><span>変更を台本に反映</span> ({changes.length})</button>
  </>}
  {error&&<div role="alert">{error}</div>}
 </>;
}
