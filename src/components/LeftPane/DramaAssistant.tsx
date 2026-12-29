import {useMemo,useState} from 'react';
import {splitDialogue} from '../../core/dramatize';
import './dramaAssistant.css';
import {DramaReviewPanel} from './DramaReviewPanel';
import type {ReviewLine,ReviewRow} from '../../core/dramaReview';
export type DramaPart={text:string;speaker:string;reading?:string};
type Props={source:string;cast:Record<string,{name:string}>;dirty:boolean;busy:boolean;apply:(parts:DramaPart[])=>Promise<void>};
export function DramaAssistant(props:Props & {index:number;lines:ReviewLine[];applyBatch:(rows:ReviewRow[])=>Promise<void>}){
 const [method,setMethod]=useState('manual');
 const [open,setOpen]=useState(false);
 return <section className="drama-assist">
  <button type="button" data-drama-open aria-expanded={open} disabled={props.busy} onClick={()=>setOpen(!open)}>台本化アシスタント</button>
  {open&&(props.dirty?<p>先に編集中の本文を保存してください。</p>:<>
   <label>台本化の方法<select data-drama-method disabled={props.busy} value={method} onChange={e=>setMethod(e.target.value)}>
    <option value="manual">手動・ルールベース</option><option value="external">外部AI（コピー＆貼り付け）</option><option value="api">LLM APIで解析</option>
   </select></label>
   {method==='manual'?<Preview {...props}/>:<DramaReviewPanel key={method} {...props} api={method==='api'}/>}
  </>)}
 </section>;
}
function Preview({source,cast,busy,apply}:Props){
 const [mode,setMode]=useState<'quotes'|'stars'>('quotes');
 const [speaker,setSpeaker]=useState('');
 const [manual,setManual]=useState<Record<number,string>>({});
 const [strip,setStrip]=useState(true);
 const [error,setError]=useState('');
 const segments=useMemo(()=>splitDialogue(source,mode),[source,mode]);
 const options=<><option value="">話者を選択</option><option value="narrator">地の文</option>{Object.entries(cast).filter(([id])=>id!=='narrator').map(([id,a])=><option data-i18n-ignore key={id} value={id}>{a.name||id}</option>)}</>;
 const parts=segments.map((s,i)=>({text:s.text,speaker:manual[i]??(s.dialogue?speaker:'narrator'),...(strip&&s.reading&&s.reading!==s.text?{reading:s.reading}:{})}));
 const valid=parts.length>1&&parts.every(p=>p.speaker&&Object.hasOwn(cast,p.speaker))&&parts.map(p=>p.text).join('')===source;
 return <fieldset disabled={busy}>
  <small>現在の行だけを端末内で解析します。原文は変更しません。</small>
  <label>区切り方<select data-drama-mode value={mode} onChange={e=>{setMode(e.target.value as typeof mode);setManual({});setError('')}}>
   <option value="quotes">引用符の中が台詞</option><option value="stars">* の中が地の文</option>
  </select></label>
  <label>台詞の標準話者<select data-drama-default value={speaker} onChange={e=>setSpeaker(e.target.value)}>{options}</select></label>
  <label><input type="checkbox" checked={strip} onChange={e=>setStrip(e.target.checked)}/> 読み上げだけ囲み記号を外す</label>
  {parts.length<2?<small>この行に分割できる区切りがありません。</small>:<>
   <small>引用や看板は地の文に変更できます。個別指定が優先されます。</small>
   {parts.map((part,i)=><div key={mode+i} className="drama-piece">
    <label><span>{segments[i].dialogue?'台詞候補':'地の文'} {i+1}</span><select data-drama-speaker value={part.speaker} onChange={e=>setManual({...manual,[i]:e.target.value})}>{options}</select></label>
    <div data-drama-text data-i18n-ignore>{part.text}</div>
    {part.reading&&<small>読み上げ：<span data-i18n-ignore>{part.reading}</span></small>}
   </div>)}
   {!valid&&<small>すべての話者を選択してください。</small>}
   <button type="button" className="primary" data-drama-apply disabled={!valid||busy} onClick={()=>{setError('');void apply(parts).catch(e=>setError(String(e.message||e)))}}>分割して台本に反映</button>
   {error&&<div role="alert">{error}</div>}
  </>}
 </fieldset>;
}
