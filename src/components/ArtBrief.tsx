import { CopyButton, type Copied } from './CopyButton';
import {useEffect,useState} from 'react';
import {LANGUAGES, LANGUAGE_LABELS, type Language} from '../i18n/runtime';
import {db} from '../db/database';
import type {StandingBg} from '../core/artOptions';
import './artBrief.css';

export type ArtSettings = {
  language: Language | 'auto'; background: StandingBg; padding: boolean;
  keepSize: boolean; keepAlpha: boolean;
  /** Only the area around the face, to be laid over the standing picture. */
  facePart: boolean;
};
export const initialArt:ArtSettings={language:'auto',background:'white',padding:true,keepSize:true,keepAlpha:true,facePart:false};

// A size belongs to the exact reference, never to the previous selection.
export function useArtSize(owner:string|undefined, asset:string) {
  const [size,setSize]=useState<{owner:string;asset:string;width:number;height:number}|null>(null);
  useEffect(()=>{
    if (!owner || !asset) return;
    let active=true;
    void (async()=>{
      const row=await db.assets.get([owner,asset]);
      if(!active || !row?.blob) return;
      const image=await createImageBitmap(row.blob);
      try { if(active) setSize({owner,asset,width:image.width,height:image.height}); }
      finally {image.close()}
    })().catch(()=>{ if(active)setSize(null) });
    return ()=>{active=false};
  },[owner,asset]);
  return size?.owner===owner && size?.asset===asset ? size : null;
}

export type ArtEdit={source:string;text:string};
export function ArtBrief({settings,setSettings,batch,blink,lips,standing,source,edit,setEdit,conflict,hasReference,copy,disabled,held,dimensions,download}: {
  settings:ArtSettings;setSettings:(s:ArtSettings)=>void;batch?:boolean;blink?:boolean;lips?:boolean;standing?:boolean;
  source:string;edit:ArtEdit|null;setEdit:(e:ArtEdit|null)=>void;conflict?:boolean;hasReference:boolean;
  copy:(text:string)=>Promise<Copied>;disabled?:boolean;dimensions?:string;download?:()=>void;
  /** While pictures are taken in or registered, none is handed over. */
  held?:boolean;
}) {
  const change=(update:Partial<ArtSettings>)=>setSettings({...settings,...update});
  const stale=!!edit && edit.source!==source;
  const output=edit?.text??source;
  return <div className="art-brief" data-art-brief={lips?'lips':blink?'blink':batch?'batch':'single'}>
    <div className="art-brief-grid">
      <label><span>指示の言語</span>
        <select className="llm-settings-select" data-brief-language value={settings.language} onChange={e=>change({language:e.target.value as ArtSettings['language']})}>
          <option value="auto">画面と同じ</option>
          {LANGUAGES.map(lang=><option data-i18n-ignore lang={lang} value={lang} key={lang}>{LANGUAGE_LABELS[lang]}</option>)}
        </select>
      </label>
      {standing&&<label><span>立ち絵の背景</span><select className="llm-settings-select" data-brief-bg value={settings.background} onChange={e=>change({background:e.target.value as StandingBg})}>
        <option value="none">背景を指定しない</option><option value="white">切り抜き用の白一色</option><option value="transparent">透明背景のPNG</option><option value="cutout">白背景で生成してから透過PNGに加工</option>
      </select></label>}
    </div>
    {standing&&<label><input type="checkbox" data-brief-padding checked={settings.padding} onChange={e=>change({padding:e.target.checked})}/> 頭上・左右に余白を残し、髪や体の見切れを防ぐ</label>}
    {batch&&<>
      <label><input type="checkbox" data-brief-face checked={settings.facePart} onChange={e=>change({facePart:e.target.checked})}/> 顔の周りだけの差分にする（Nano Banana 3向け）</label>
      {settings.facePart&&<small data-brief-face-note>立ち絵に重ねて表示します。Museは透過画像を出力できないため、この形式には向きません。</small>}
      <label><input type="checkbox" data-brief-size disabled={settings.facePart} checked={settings.keepSize||settings.facePart} onChange={e=>change({keepSize:e.target.checked})}/> 元の画像サイズを維持する {dimensions&&<b data-i18n-ignore>{dimensions}</b>}</label>
      <label><input type="checkbox" data-brief-alpha disabled={settings.facePart} checked={settings.keepAlpha||settings.facePart} onChange={e=>change({keepAlpha:e.target.checked})}/> 透明背景と輪郭の透過を維持する</label>
    </>}
    {conflict&&<div role="status" className="art-brief-warn">背景の指定が重複しています。コピー前に指示を確認してください。</div>}
    <label className="art-output"><span>コピーする指示（編集可）</span>
      <textarea data-brief-output className="llm-settings-textarea" rows={batch||lips?8:6} value={output} readOnly={disabled} onChange={e=>setEdit(e.target.value===source?null:{source:edit?.source??source,text:e.target.value})}/>
    </label>
    {stale&&<div role="status" className="art-brief-warn">条件が変わりました。編集内容を残すか、新しい条件で組み直してください。</div>}
    <div className="art-brief-actions">
      <CopyButton data-copy-brief disabled={disabled||!output.trim()||stale} copy={()=>copy(output)}>{lips?'口パク差分の指示をコピー':blink?'まばたき差分の指示をコピー':batch?'選択した表情の指示をコピー':'プロンプトをコピー'}</CopyButton>
      {edit&&<button type="button" className="llm-settings-btn" onClick={()=>setEdit(null)}>編集を破棄して再構成</button>}
      {stale&&<button type="button" className="llm-settings-btn" onClick={()=>setEdit({source,text:output})}>編集した指示を使う</button>}
      {hasReference&&download&&<button type="button" className="llm-settings-btn" data-brief-save disabled={held} onClick={download}>参照画像を保存</button>}
    </div>
    {disabled?<small>{lips?'口パクを付ける絵を1つ以上選択してください。':blink?'まばたきを付ける絵を1つ以上選択してください。':'表情を1つ以上選択してください。'}</small>:hasReference?<small>指示を貼り付け、参照画像も外部サービスに添付してください。</small>:batch?<small>元画像を外部サービスに添付してください。未選択のため寸法は記載しません。</small>:null}
    {(blink||lips||(batch?settings.keepAlpha||settings.facePart:standing&&settings.background==='transparent'))&&<small>透過の可否は生成先によります。取り込み後に輪郭と背景を確認してください。</small>}
  </div>;
}
