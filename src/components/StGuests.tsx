import {useRef,useState} from 'react';
import StHistory from './StHistory';
import {parseStCard} from '../core/stCards';
import {cardAccept,notACard} from '../core/fileAsk';

export default function StGuests({add}:{add:(name:string,profile:string)=>void}){
 const input=useRef<HTMLInputElement>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState(false);
 async function choose(file:File){
  setBusy(true);setError(false);
  try{
   if(notACard(file))throw Error();
   const {card}=await parseStCard(file);
   const data=card.data;
   const name=typeof data.name==='string'?data.name.trim():'';
   if(!name)throw Error();
   // Only author-facing text is copied. No system prompts, tools or scripting.
   const profile=[data.description,data.personality,data.scenario,data.mes_example].filter((v):v is string=>typeof v==='string'&&!!v.trim()).join('\n\n');
   if(input.current)add(name,profile);
  }catch{setError(true)}finally{setBusy(false)}
 }
 return <details style={{padding:'10px 12px',border:'1px solid var(--fuf-border)',borderRadius:9,marginBottom:12,overflowWrap:'anywhere'}} data-st-guests>
  <summary style={{cursor:'pointer',fontWeight:600}}>SillyTavern から取り込む</summary>
  <div style={{display:'grid',gap:9,marginTop:12,minWidth:0}}>
   <button type="button" disabled={busy} onClick={()=>input.current?.click()}>カードから人物を追加（JSON / PNG）</button>
   <input data-st-guest-file hidden ref={input} type="file" accept={cardAccept('.png,.json')} onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void choose(file)}}/>
   <small>名前・説明・性格・シナリオ・会話例を編集画面に読み込みます。立ち絵と声は別途設定してください。</small>
   {error&&<span role="alert">人物カードを読み込めません。形式と名前を確認してください。</span>}
   <StHistory/>
  </div>
 </details>
}
