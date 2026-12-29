import {useMemo,useState} from 'react';
import {useViewerStore} from '../store/useViewerStore';
import {getWorkLore} from '../core/loreTransfer';
export default function LoreGuest({add}:{add:(name:string,profile:string)=>void}){
 const card=useViewerStore(s=>s.activeCartridge?.card);
 const items=useMemo(()=>card?getWorkLore(card):[],[card]);
 const [entry,select]=useState(-1);
 const item=items[entry];
 if(!items.length)return null;
 return <details data-lore-guest style={{marginBottom:10,border:'1px solid var(--fuf-border)',borderRadius:9,padding:'10px 12px'}}>
  <summary style={{cursor:'pointer',fontWeight:600}}>ロアブックから人物を追加</summary>
  <div style={{display:'grid',gap:8,marginTop:10,minWidth:0}}>
   <select data-lore-guest-choice aria-label="人物にする項目" value={entry} onChange={e=>select(Number(e.target.value))} style={{minWidth:0,width:'100%'}}>
    <option value={-1}>人物にする項目</option>
    {items.map((it,i)=><option key={i} data-i18n-ignore value={i}>{it.name||it.content.slice(0,50)}</option>)}
   </select>
   {item&&<><div data-i18n-ignore style={{maxHeight:150,whiteSpace:'pre-wrap',overflow:'auto',overflowWrap:'anywhere',background:'var(--fuf-bg)',padding:8}}>{item.content}</div>
    <button type="button" data-add-from-lore onClick={()=>add(item.name||'',item.content)}>名前と本文を人物編集にコピー</button></>}
  </div>
 </details>
}
