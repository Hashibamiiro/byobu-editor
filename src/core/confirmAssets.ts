import type {planCuts, AudioFormatSummary} from './trimExport';
import {audioSummaryLine} from './trimExport.ts';
import type {AudienceExtras,ExtrasFound} from './audienceExtras.ts';
import {t} from '../i18n/runtime.ts';
// This decision applies only to the cloned distribution archive.
export function confirmAssets(
 records:{name:string;mime:string;blob:Blob}[],
 optional:Set<string>,
 lines:number,
 keep:Set<string>,
 preview?:(selected:Set<string>,mode:string)=>ReturnType<typeof planCuts>,
 summarize?:(selected:Set<string>,opts:{original:boolean;compat:boolean;mode:string})=>AudioFormatSummary,
 withdrawn=0,
 found?:ExtrasFound,
){
 return new Promise<{selected:Set<string>;original:boolean;compat:boolean;mode:string;extras:AudienceExtras}>((resolve,reject)=>{
  const dialog=document.createElement('dialog');dialog.setAttribute('aria-label','鑑賞版の収録確認');
  dialog.style.cssText='width:min(90vw,32rem);max-height:84dvh;border-radius:14px;border:1px solid var(--fuf-border);color:var(--fuf-text);background:var(--fuf-surface);padding:16px;overflow:auto';
  function put<T extends keyof HTMLElementTagNameMap>(tag:T,text:string,parent:HTMLElement=dialog){const el=document.createElement(tag);el.textContent=text;parent.append(el);return el}
  put('strong','鑑賞版の収録確認');
  const summary=put('p','');const selected=new Set(keep);
  let original=false,compat=false,mode='anonymous';
  // What helps a chat along. The lorebook is written for whoever talks with the work; the rest may hold notes of the author.
  const extras:AudienceExtras={};
  const kinds=([['lore','ロアブック',found?.lore.map(e=>e.name)],['profiles','人物設定',found?.profiles],['regex','正規表現',found?.regex.map(r=>r.name)],['prompts','画像生成用のプロンプト',found?.prompts]] as const)
   .flatMap(([key,label,names])=>names?.length?[{key,label,names}]:[]);
  const people=(key:keyof AudienceExtras)=>key==='profiles'||key==='prompts';
  const counted=(all:typeof kinds)=>all.map(k=>t(people(k.key)?'{0} {1}人':'{0} {1}件',[t(k.label),k.names.length])).join(t('、'));
  if(found){
   const box=put('fieldset','');box.dataset.audienceExtras='';box.style.cssText='margin:8px 0;padding:8px 12px;border:1px solid var(--fuf-border);border-radius:10px;min-width:0';
   put('legend',t('会話で使う設定'),box).style.fontWeight='700';
   for(const {key,label,names} of kinds){
    extras[key]=key==='lore';
    const row=put('label','',box);row.style.cssText='display:flex;align-items:center;gap:9px;min-height:44px';
    const tick=put('input','',row);tick.type='checkbox';tick.name=`extra-${key}`;tick.checked=!!extras[key];
    tick.onchange=()=>{extras[key]=tick.checked;update()};
    put('span',t(people(key)?'{0}を含める（{1}人）':'{0}を含める（{1}件）',[t(label),names.length]),row);
    const more=put('details','',box);more.style.cssText='margin:0 0 6px 26px;overflow-wrap:anywhere;font-size:12px';
    put('summary',t('対象を確認'),more);
    const list=put('div',names.join(' ／ '),more);list.dataset.i18nIgnore='';
    const off=key==='lore'?found.lore.filter(e=>!e.enabled).length:key==='regex'?found.regex.filter(r=>!r.enabled).length:0;
    if(off)put('div',t('オフにしている{0}件も、オフのまま入ります。',[off]),more);
   }
   if(found.keptProfiles.length)put('small',t('「会話AIに人物設定を送信する」がオフの{0}人の人物設定は入りません。',[found.keptProfiles.length]),box).style.display='block';
   put('small',t(kinds.length?'受け取った人がLLMをつないで会話するときに使われます。ファイルを開けば誰でも読めるので、見せたくない内容がないか確かめてください。「共通」のロアブックと正規表現は入りません。':'この作品に、鑑賞版へ入れられるロアブック・人物設定・正規表現はありません。「共通」のものは入りません。'),box).style.display='block';
  }
  const naming=document.createElement('div');
  if(preview){
   put('strong','音響の使用範囲');
   for(const [i,text] of ['使用範囲だけを切り出す（推奨）','元ファイル全体を収録し、範囲指定を残す'].entries()){
    const label=put('label','');label.style.cssText='display:block;padding:8px 0';
    const radio=put('input','',label);radio.type='radio';radio.name='trimExport';radio.checked=i===0;
    radio.onchange=()=>{original=i===1;update()};put('span',text,label);
   }
  }
  if(preview){
   dialog.append(naming);
   const label=put('label','切り出し後の素材名 ',naming),menu=put('select','',label);
   for(const [v,name] of [['anonymous','匿名の連番'],['source','元の素材名を継承'],['alias','表示名を継承（未設定は匿名）']])put('option',name,menu).value=v;
   menu.onchange=()=>{mode=menu.value;update()};
  }
  let compatNote:HTMLElement|undefined;
  if(summarize){
   dialog.append(document.createElement('hr'));
   put('strong','音声の互換性');
   const label=put('label','');label.style.cssText='display:flex;align-items:flex-start;gap:8px;padding:8px 0;overflow-wrap:anywhere;min-height:44px';
   const box=put('input','',label);box.type='checkbox';box.name='audioCompat';box.checked=false;
   box.onchange=()=>{compat=box.checked;update()};
   put('span','収録する音声をすべて WAV（PCM16）に変換する（互換性優先）',label);
   compatNote=put('small','');compatNote.style.cssText='display:block;overflow-wrap:anywhere';
   const independent=put('small','使用範囲の切り出しとは独立です。チェックを外した場合、切り出した区間を除き元の形式・元の音声データのまま収録します。');
   independent.style.cssText='display:block;overflow-wrap:anywhere';
  }
  const listing=put('p','');listing.style.overflowWrap='anywhere';
  const warning=put('p','');warning.style.overflowWrap='anywhere';
  // What is told with names in it has been put into words already.
  listing.dataset.i18nIgnore=warning.dataset.i18nIgnore='';
  const audioLine=put('p','');audioLine.style.overflowWrap='anywhere';
  const audioWarning=put('p','');audioWarning.style.overflowWrap='anywhere';
  const chosen=document.createElement('p');chosen.dataset.audienceChosen='';chosen.setAttribute('role','status');chosen.style.overflowWrap='anywhere';
  const update=()=>{
   const inside=kinds.filter(k=>extras[k.key]),outside=kinds.filter(k=>!extras[k.key]);
   chosen.textContent=[inside.length?t('会話の設定で入るもの：{0}',[counted(inside)]):'',outside.length?t('入らないもの：{0}',[counted(outside)]):''].filter(Boolean).join(' ｜ ');
   if(preview){
    const {cuts,full}=preview(selected,mode);
    naming.hidden=original||!cuts.size;
    listing.textContent=naming.hidden?'':t('配布先に見える名前：{0}',[[...cuts.values()].flat().map(c=>c.name).join(t('、'))]);
    const shared=[...cuts.keys()].filter(k=>full.has(k));
    warning.textContent=original?t('⚠ 指定範囲外の音や元ファイルの情報もすべて渡ります。'):
     t('範囲指定した音響は区間ごとにWAV（48 kHz・16 bit）に変換します。容量が増える場合があります。使用中の素材を共有する無効な音響は除外します。制作データは変わりません。')+
     (shared.length?' '+t('⚠ 台詞・場面音声・全範囲の音響でも使用するため、次の元ファイル全体も渡ります：{0}',[shared.join(t('、'))]):'');
   }
   if(summarize){
    const result=summarize(selected,{original,compat,mode});
    audioLine.textContent=audioSummaryLine(result,t);
    audioWarning.textContent=compat
     ?t('⚠ 収録するすべての音声（台詞音声を含む）をWAV（PCM16）に変換します（変換 {0}件 ／ 音声の元サイズ {1} MB）。元の形式より容量が増える場合があります。',[result.converted,(result.sourceBytes/1048576).toFixed(2)])
     :result.converted>0
      ?'切り出した区間はWAV（PCM16）に変換します。容量が増える場合があります。'
      :'音声は元の形式・元の音声データのまま収録します。';
    if(compatNote)compatNote.textContent=compat
     ?'チェック中：すべての音声（台詞音声を含む）をデコードしてWAV PCM16に変換します。デコードできない音声がある場合は書き出しを中止します。'
     :'チェックすると、切り出しの有無にかかわらず収録するすべての音声（台詞音声を含む）をWAV PCM16に変換します。初期状態では元の形式を保持します。';
   }
   const omitted=records.filter(a=>optional.has(a.name)&&!selected.has(a.name));
   const size=omitted.reduce((n,a)=>n+a.blob.size,0);
   summary.textContent=t('台本 {0}行 ｜ 変換前の素材 {1}件 ｜ 除外 {2}件（{3} MB）',[lines,records.length-optional.size+selected.size,omitted.length,(size/1048576).toFixed(2)])};
  update();
  const urls:string[]=[];
  if(optional.size){
   put('p',t('参照の見つからない素材・無効な音響 {0}件。チェックしたものだけ配布します。制作側にはすべて残ります。元カードの画像は互換性のため初期選択しています。',[optional.size]));
   if(withdrawn)put('p','退避した人物だけが使っていた画像は、初期選択から外しています。');
   const clear=put('button','候補をすべて外す');clear.style.minHeight='40px';
   const optionalList=document.createElement('div');dialog.append(optionalList);
   clear.onclick=()=>{selected.clear();optionalList.querySelectorAll<HTMLInputElement>('input[type=checkbox]').forEach(box=>box.checked=false);update()};
   for(const a of records)if(optional.has(a.name)){
    const label=put('label','',optionalList);label.style.cssText='display:flex;align-items:center;gap:9px;overflow-wrap:anywhere;min-height:44px';
    const box=put('input','',label);box.type='checkbox';box.checked=selected.has(a.name);box.onchange=()=>{if(box.checked)selected.add(a.name);else selected.delete(a.name);update()};
    if(/^image\/(jpeg|png|webp|avif)$/.test(a.mime)){const img=put('img','',label);img.loading='lazy';img.width=56;img.height=48;img.style.objectFit='contain';img.src=URL.createObjectURL(a.blob);urls.push(img.src)}
    put('span',`${a.name} · ${(a.blob.size/1048576).toFixed(2)} MB`,label).dataset.i18nIgnore='';
   }
  }
  const details=put('details','');put('summary','使用中の素材を確認',details);
  const used=put('div',records.filter(a=>!optional.has(a.name)).map(a=>a.name).join(' ／ '),details);used.style.overflowWrap='anywhere';used.dataset.i18nIgnore='';
  put('p','配役・場面の差分は保持します。外部拡張で使う素材や画像の位置情報に注意してください。共有前にご確認ください。');
  if(kinds.length)dialog.append(chosen);
  const cancel=put('button','キャンセル'),ok=put('button','鑑賞版を書き出す');
  for(const b of [cancel,ok])b.style.cssText='padding:10px;margin:4px;color:inherit;border:1px solid currentColor;border-radius:8px;background:transparent;cursor:pointer';
  cancel.onclick=()=>dialog.close();ok.onclick=()=>dialog.close('export');
  dialog.onclose=()=>{urls.forEach(url=>URL.revokeObjectURL(url));dialog.remove();if(dialog.returnValue==='export')resolve({selected,original,compat,mode,extras});else reject(Error('書き出しを取り消しました。'))};
  document.body.append(dialog);dialog.showModal();cancel.focus();dialog.scrollTop=0;
 });
}
