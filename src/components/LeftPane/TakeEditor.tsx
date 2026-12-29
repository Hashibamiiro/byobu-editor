import {useRef,useState,useEffect,useLayoutEffect} from 'react';
import type {MutableRefObject} from 'react';
import {ttsClient as client,type Take} from '../../core/ttsClient';
import {stripTags,freeTag,cues,readSeed,wrapSelection} from '../../core/editor';
import {normalizeTTS} from '../../core/ttsText';
import {useEditorControl} from '../../store/editorControls';
import {useViewerStore} from '../../store/useViewerStore';
import {forTheSameWork} from '../../db/database';
import {draftSourceChanged,hasTakeDraftConsent,readTakeDraft,sameTakeDraftSnapshot,setTakeDraftConsent} from '../../core/takeDraft';
import {parseVoiceSpec} from '../../core/ttsCaption';
import './TakeEditor.css';

const tags=[['囁き','whisper'],['強調','emphasis'],['柔らかく','soft'],['速く','fast'],['遅く','slow'],['力強く','forceful']];
const randomSeed=()=>crypto.getRandomValues(new Uint32Array(1))[0];
type Props={parts?:string[];line:number;name:string;voice:string;voices:string[];text:string;close:()=>void;guard?:MutableRefObject<(()=>boolean)|null>};
type Snapshot={text:string;voice:string;seed:string};
type Baseline=Snapshot&{takeId?:string;takeSeed?:number;draftSavedAt?:number};
export function TakeEditor(p:Props){
  const current=client.chosen(p.line);
  const [text,setText]=useState(()=>current?.text??normalizeTTS(p.text,client.getConfig().periodMode));
  const [voice,setVoice]=useState(()=>current?.voice??p.voice);
  const [seed,setSeed]=useState('');
  const [baseline,setBaseline]=useState<Baseline>(()=>({text,voice,seed:''}));
  const [free,setFree]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [draftBusy,setDraftBusy]=useState(false);
  const [draftMessage,setDraftMessage]=useState('');
  const [lineId,setLineId]=useState<string|undefined>(undefined);
  const activeWork=useViewerStore(s=>s.activeCartridge);
  const workId=activeWork?.id??'';
  const script:any=activeWork?.card?.data?.extensions?.byobu;
  const scriptLine:any=(lineId&&script?.lines?.find((l:any)=>l?.lineId===lineId))??script?.lines?.[p.line];
  const currentLineId=lineId??(typeof scriptLine?.lineId==='string'?scriptLine.lineId:undefined);
  const storedDraft=scriptLine?readTakeDraft(scriptLine):null;
  const draftStale=!!storedDraft&&!!scriptLine&&draftSourceChanged(storedDraft,scriptLine);
  const [consent,setConsent]=useState(()=>workId?hasTakeDraftConsent(workId):false);
  useEffect(()=>{setConsent(workId?hasTakeDraftConsent(workId):false)},[workId]);
  const [playing,setPlaying]=useState('');
  const [meter,setMeter]=useState({id:'',time:0,ratio:0});
  const frame=useRef(0);
  const clearMeter=()=>{cancelAnimationFrame(frame.current);setMeter({id:'',time:0,ratio:0})};
  const cue=freeTag(free);
  const area=useRef<HTMLTextAreaElement>(null);
  const request=useRef<AbortController|null>(null);
  const sound=useRef<HTMLAudioElement|null>(null);
  const epoch=useRef(0);
  const giveBack=useRef<(()=>void)|null>(null);
  const latest=useRef<Snapshot>({text,voice,seed});
  latest.current={text,voice,seed};
  const stop=()=>{const release=giveBack.current;giveBack.current=null;epoch.current++;release?.();clearMeter();const audio=sound.current;if(audio){audio.pause();URL.revokeObjectURL(audio.src);sound.current=null;}setPlaying('');};
  useEffect(()=>()=>{request.current?.abort();stop()},[]);
  // A clean baseline is a text/voice/seed snapshot. Snapshots backed by a
  // generated or loaded take stop being clean if that take disappears.
  const baselineTake=baseline.takeId?client.takes.find(t=>t.id===baseline.takeId&&t.line===p.line):undefined;
  const baselineTakeValid=!baseline.takeId||(!!baselineTake&&baselineTake.text===baseline.text&&baselineTake.voice===baseline.voice.trim()&&baselineTake.seed===baseline.takeSeed);
  const baselineDraft=baseline.draftSavedAt!==undefined&&scriptLine?readTakeDraft(scriptLine):null;
  const baselineDraftValid=baseline.draftSavedAt===undefined||(!!baselineDraft&&baselineDraft.savedAt===baseline.draftSavedAt&&baselineDraft.text===baseline.text&&baselineDraft.voice===baseline.voice&&baselineDraft.seed===baseline.seed);
  const baselineValid=baselineTakeValid&&baselineDraftValid;
  const dirty=!baselineValid||text!==baseline.text||voice!==baseline.voice||seed!==baseline.seed;
  const close=()=>{
    stop();
    if(dirty&&!confirm('未保存の読み上げ文の変更があります。読み上げ文は単独では保存されません（テイク生成→試聴→採用→閉じる の順で反映）。下書き保存で端末に控えられます。破棄して音声編集を閉じますか？'))return false;
    p.close();
    return true;
  };
  useEditorControl('take',p.guard?null:close);
  useLayoutEffect(()=>{
    if(!p.guard)return;
    p.guard.current=close;
    return ()=>{if(p.guard?.current===close)p.guard.current=null};
  });
  const wrap=(tag:string)=>{
    const el=area.current!;
    const result=tag?wrapSelection(text,el.selectionStart,el.selectionEnd,tag):{text:text.slice(0,el.selectionStart)+'['+cue+']'+text.slice(el.selectionStart),start:el.selectionStart+cue.length+2,end:el.selectionEnd+cue.length+2};
    setText(result.text);el.focus();requestAnimationFrame(()=>area.current?.setSelectionRange(result.start,result.end));
  };
  const act=async(fn:()=>Promise<void>)=>{if(busy)return;setBusy(true);setError('');try{await fn()}catch(e){if(!request.current?.signal.aborted)setError(e instanceof Error?e.message:'操作に失敗しました。')}finally{request.current=null;setBusy(false)}};
  const generate=()=>act(async()=>{
    stop();
    const snapshot:Snapshot={text,voice,seed};
    const n=readSeed(seed)??randomSeed();
    const controller=new AbortController();request.current=controller;
    const known=new Set(client.takes.map(t=>t.id));
    await client.createTake(p.line,voice,text,n,controller.signal);
    if(controller.signal.aborted)return;
    const generated=client.takes.find(t=>t.line===p.line&&!known.has(t.id)&&t.text===snapshot.text&&t.voice===snapshot.voice.trim()&&t.seed===n);
    const now=latest.current;
    // Only a successful take that still matches the editor snapshot clears dirty.
    // Failed/aborted attempts and mid-generation edits keep the warning.
    if(!generated||now.text!==snapshot.text||now.voice!==snapshot.voice||now.seed!==snapshot.seed)return;
    setBaseline({...snapshot,takeId:generated.id,takeSeed:n});
  });
  const loadTake=(t:Take)=>{
    const value=String(t.seed);
    setText(t.text);setSeed(value);setVoice(t.voice);
    setBaseline({text:t.text,voice:t.voice,seed:value,takeId:t.id,takeSeed:t.seed});
  };
  const runDraft=async(fn:()=>Promise<void>)=>{if(draftBusy)return;setDraftBusy(true);setError('');try{await fn()}catch(e){setError(e instanceof Error?e.message:'下書きの操作に失敗しました。')}finally{setDraftBusy(false)}};
  const ensureDraftConsent=async():Promise<boolean>=>{
    if(!activeWork||!workId){setError('作品が開かれていません。');return false}
    if(consent)return true;
    if(!confirm('読み上げ文の下書きをこの端末（ブラウザ）に保存することに同意しますか？\n下書きは本文・採用音声には反映されず、既定では書き出し・バックアップに含まれません（.byobu や棚の制作バックアップ（ZIP）でのみ「読み上げ下書きを含める」を選ぶと収録でき、.charx・軽量版・設定画面バックアップには入りません）。端末保存（音声）の設定とは別です。'))return false;
    try{await forTheSameWork(activeWork,()=>setTakeDraftConsent(workId,true));setConsent(true);return true}
    catch(e){setError(e instanceof Error?e.message:'下書きの同意を保存できませんでした。');return false}
  };
  const toggleDraftConsent=async(checked:boolean)=>{
    if(!activeWork||!workId)return;
    try{
      await forTheSameWork(activeWork,()=>setTakeDraftConsent(workId,checked));setConsent(checked);setError('');
      setDraftMessage(checked?'下書きの端末保存に同意しました。':'下書きの端末保存の同意を解除しました。保存済みの下書きは残っています。');
    }catch(e){setError(e instanceof Error?e.message:'下書きの設定を保存できませんでした。')}
  };
  const saveDraft=()=>runDraft(async()=>{
    if(!activeWork||!workId){setError('作品が開かれていません。');return}
    if(!scriptLine){setError('台本の行が見つかりません。');return}
    if(!await ensureDraftConsent()){setDraftMessage('下書きの端末保存には同意が必要です。');return}
    const snapshot={text,voice,seed};
    const existing=readTakeDraft(scriptLine);
    if(existing&&!sameTakeDraftSnapshot(existing,snapshot)&&!confirm('この行の既存の下書きを上書きしますか？'))return;
    const result=await useViewerStore.getState().updateTakeDraft(p.line,snapshot,{lineId:currentLineId,expectedSavedAt:existing?.savedAt??null});
    setLineId(result.lineId);
    if(result.draft)setBaseline({text:result.draft.text,voice:result.draft.voice,seed:result.draft.seed,draftSavedAt:result.draft.savedAt});
    setDraftMessage('下書きを保存しました。');
    setError('');
  });
  const loadDraft=()=>runDraft(async()=>{
    const freshWork=useViewerStore.getState().activeCartridge;
    const freshScript=freshWork?.card?.data?.extensions?.byobu;
    const freshLine=(currentLineId&&freshScript?.lines?.find((l:any)=>l?.lineId===currentLineId))??freshScript?.lines?.[p.line];
    const draft=readTakeDraft(freshLine);
    if(!draft){setDraftMessage('この行の下書きはありません。');return}
    const stale=draftSourceChanged(draft,freshLine);
    if((!sameTakeDraftSnapshot(draft,{text,voice,seed})||stale)&&!confirm(stale?'本文または話者が下書き保存後に変わっています。それでも保存済みの下書きを読み込みますか？':'編集中の読み上げ文を保存済みの下書きで上書きしますか？'))return;
    setText(draft.text);setVoice(draft.voice);setSeed(draft.seed);
    setBaseline({text:draft.text,voice:draft.voice,seed:draft.seed,draftSavedAt:draft.savedAt});
    setDraftMessage('下書きを読み込みました。');
    setError('');
  });
  const deleteDraft=()=>runDraft(async()=>{
    const freshWork=useViewerStore.getState().activeCartridge;
    const freshScript=freshWork?.card?.data?.extensions?.byobu;
    const freshLine=(currentLineId&&freshScript?.lines?.find((l:any)=>l?.lineId===currentLineId))??freshScript?.lines?.[p.line];
    const existing=readTakeDraft(freshLine);
    if(!existing){setDraftMessage('削除する下書きがありません。');return}
    if(!confirm('この行の下書きを削除しますか？\n下書き保存済みの読み上げ文が失われます。'))return;
    const result=await useViewerStore.getState().updateTakeDraft(p.line,null,{lineId:currentLineId??(typeof freshLine?.lineId==='string'?freshLine.lineId:undefined),expectedSavedAt:existing.savedAt});
    setLineId(result.lineId||currentLineId);
    setBaseline(prev=>prev.draftSavedAt===existing.savedAt?{text:prev.text,voice:prev.voice,seed:prev.seed}:prev);
    setDraftMessage('下書きを削除しました。');
    setError('');
  });
  const takes=client.takes.filter(t=>t.line===p.line);
  const [pair,setPair]=useState(['','']);
  const preview=async(ids:string[])=>{
    const same=playing===ids.join('|');stop();if(same)return;
    client.cancelTurn(true);
    const token=epoch.current;
    giveBack.current=client.bindTurn({onRelease:()=>{if(token===epoch.current)stop()}});
    setPlaying(ids.join('|'));setError('');
    try{
      const buffers:ArrayBuffer[]=[];const sources:string[]=[];
      for(const id of ids){
        const take=takes.find(t=>t.id===id);
        if(take){buffers.push(await client.takeData(take));sources.push(id)}
        else if(id==='original'){const parts=await client.original(p.parts,p.voice,p.text);buffers.push(...parts);sources.push(...parts.map(()=>id))}
        else throw Error();
      }
      if(token!==epoch.current)return;
      const audio=new Audio();sound.current=audio;
      const next=()=>{
        if(token!==epoch.current)return;
        if(audio.src)URL.revokeObjectURL(audio.src);
        const buf=buffers.shift();if(!buf){stop();return;}
        audio.src=URL.createObjectURL(new Blob([buf],{type:'audio/wav'}));
        clearMeter();const id=sources.shift();
        if(id&&id!=='original'){
          const tick=()=>{
            if(token!==epoch.current)return;
            const time=audio.currentTime;
            setMeter({id,time,ratio:audio.duration>0?Math.min(1,time/audio.duration):0});
            frame.current=requestAnimationFrame(tick);
          };tick();
        }
        void audio.play().catch(()=>{if(token===epoch.current){stop();setError('試聴できませんでした。')}});
      };
      audio.onended=next;audio.onerror=()=>{if(token===epoch.current&&audio.error){stop();setError('試聴できませんでした。')}};next();
    }catch{if(token===epoch.current){stop();setError('音声を読み込めませんでした。')}}
  };
  const listen=async(t:Take,download=false)=>{
    if(!download)return preview([t.id]);
    try{
      const url=URL.createObjectURL(new Blob([await client.takeData(t)],{type:'audio/wav'}));
      const a=document.createElement('a');a.href=url;a.download=`${p.name}-${p.line+1}-${t.seed}.wav`;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
    }catch{setError('保存できませんでした。')}
  };
  const available=!!p.parts?.length||client.isFullyCached(p.voice,p.text);
  const valid=pair.every(id=>id==='original'?available:takes.some(t=>t.id===id))&&pair[0]!==pair[1];
  return <section className="take-editor" aria-label="音声編集" onKeyDown={e=>{if(e.key==='Escape'&&!e.nativeEvent.isComposing){e.stopPropagation();close()}}}>
    <header><strong>音声編集　{p.line+1} ｜ <span data-i18n-ignore>{p.name}</span></strong><small>{client.saveEnabled?'端末保存 ON：生成・採用を端末に保存':'端末保存 OFF：一時的（再読込で戻る）'}</small><button onClick={()=>{close()}} aria-label="音声編集を閉じる">✕</button></header>
    <details className="take-guide" data-take-guide>
      <summary className="take-guide-summary" data-take-guide-summary>
        <span>声の反映：生成→試聴→採用→閉じる</span>
        <span className="take-guide-chevron" aria-hidden="true">▾</span>
      </summary>
      <div className="take-guide-body" role="note">
        <p>読み上げ文は単独では保存されません。編集した内容は <b>テイク生成→試聴→採用→閉じる</b> の順で反映します。</p>
        <p data-save={client.saveEnabled?'on':'off'}>{client.saveEnabled?'端末保存 ON：生成したテイクと採用は端末に保存され、再読込後も残ります。':'端末保存 OFF：生成したテイクと採用は一時的で、ページを閉じたり再読込すると消えて前回の保存状態に戻ります（削除は即時）。'}</p>
        <p data-draft-guide>［下書き保存］は読み上げ文（タグ・声・Seed）だけをこの端末に控えます。下書き保存だけでは再生音は変わらず、本文・採用音声には反映されません。既定では書き出し・バックアップから除外されます（.byobu・棚の制作バックアップ（ZIP）でのみ選択して収録でき、.charx・軽量版には入りません）。</p>
      </div>
    </details>
    <div className="take-body">
      <div className="take-tools">{tags.map(([label,key])=><button key={key} onMouseDown={e=>e.preventDefault()} onClick={()=>wrap(key)}>{label}</button>)}
      <input list="cue-list" aria-label="自由タグ" placeholder="自由タグ・英語" value={free} onChange={e=>setFree(e.target.value)}/>
      <button title="自由タグ欄をクリア" aria-label="自由タグ欄をクリア" disabled={!free} onClick={e=>{setFree('');(e.currentTarget.previousElementSibling as HTMLInputElement)?.focus()}}>×</button>
      <datalist id="cue-list">{Object.entries(cues).map(([name,en])=><option key={name} value={name}>{en}</option>)}</datalist>
      <button disabled={!cue} onClick={()=>wrap('')}>挿入</button></div>
      <div className="take-tools" style={{marginTop:5}}>
        <small style={{flex:1}}>{!free.trim()?'自由タグ：候補か短い英語を、効かせたい箇所の直前に挿入':cue?`[${cue}]`:'候補の日本語か短い英語で入力してください'}</small>
        <button disabled={text===stripTags(text)} onClick={()=>setText(stripTags(text))}>タグだけ消す</button>
        <button onClick={()=>{setText(normalizeTTS(p.text,client.getConfig().periodMode));setFree('');setError('')}}>初期の読みに戻す</button>
        <button title="元の台詞から句点を残して読みを作り直します" onClick={()=>{const next=normalizeTTS(p.text,'keep');if(text!==next&&text!==normalizeTTS(p.text,client.getConfig().periodMode)&&!confirm('編集中の読み・タグを元の台詞から作り直しますか？'))return;setText(next);setError('')}}>句点を残す（。）</button>
      </div>
      <textarea ref={area} rows={2} aria-label="読み上げ文" value={text} onChange={e=>setText(e.target.value)}/>
      <div className="take-tools"><label>声 <input list="take-voices" aria-label="音声ID" placeholder="声ID または caption:声質" value={voice} onChange={e=>setVoice(e.target.value)}/></label><datalist id="take-voices">{p.voices.map(v=><option key={v} value={v}/>)}</datalist>
      <label>Seed <input aria-label="Seed" inputMode="numeric" value={seed} placeholder="毎回ランダム" onChange={e=>setSeed(e.target.value)}/></label>
      <button title="Seedをランダムに設定" onClick={()=>setSeed(String(randomSeed()))}>⚄</button>
      <button data-generate disabled={client.generating||client.loadingAudio||(busy&&!request.current)} onClick={()=>busy?request.current?.abort():generate()}>{busy?'中止':'＋ テイク生成'}</button></div>
      {parseVoiceSpec(voice).mode==='caption'&&<small data-take-caption-hint>キャプション指定モード（参照音声なし）：「{parseVoiceSpec(voice).caption}」</small>}
      <div className="take-draft" data-take-draft>
        <div className="take-tools take-draft-actions">
          <button type="button" data-draft-save disabled={draftBusy||busy||!activeWork||!scriptLine} onClick={()=>void saveDraft()}>下書き保存</button>
          <button type="button" data-draft-load disabled={draftBusy||!storedDraft} onClick={()=>void loadDraft()}>下書きを読み込む</button>
          <button type="button" data-draft-delete disabled={draftBusy||!storedDraft} onClick={()=>void deleteDraft()}>下書きを削除</button>
          <label className="take-draft-consent" title="読み上げ文の下書きだけをこの端末（ブラウザ）に保存することに同意します。音声の端末保存設定とは別です。"><input type="checkbox" data-draft-consent checked={consent} disabled={draftBusy||!activeWork} onChange={e=>toggleDraftConsent(e.target.checked)}/>下書きを端末に保存</label>
        </div>
        {(storedDraft||draftStale||draftMessage)&&<div className="take-draft-status" data-draft-status>
          {storedDraft&&<small data-draft-state="saved" role="status">下書き保存済み（本文・採用音声には未反映）</small>}
          {draftStale&&<small data-draft-stale-hint>本文または話者が下書き保存後に変わっています。読み込む内容を確認してください。</small>}
          {draftMessage&&<small data-draft-message role="status">{draftMessage}</small>}
        </div>}
      </div>
      {current&&<small>採用中のテイクを削除するには、先に標準へ戻すか別のテイクを採用してください。</small>}
      {client.generating&&<small>一括生成などの完了後にテイクを生成できます。</small>}
      {error&&<div role="alert">{error}</div>}
      {!!takes.length&&<div className="take-tools compare-row">
        {pair.map((id,i)=><label key={i}>{i?'B':'A'} <select aria-label={i?'比較B':'比較A'} value={id} onChange={e=>{stop();setPair(pair.map((v,j)=>i===j?e.target.value:v))}}>
          <option value="">選択</option>{available&&<option value="original">{p.parts?.length?'同梱':'標準'}</option>}
          {takes.map((t,j)=><option key={t.id} value={t.id}>Take {j+1}</option>)}
        </select></label>)}
        <button data-ab disabled={!valid} onClick={()=>preview(pair)}>{playing.includes('|')?'■ 停止':'▶ A → B'}</button>
        <button disabled={!valid} onClick={()=>{stop();setPair([...pair].reverse())}}>順番交換</button>
      </div>}
      <div className="take-row"><button disabled={!available} title="元音声を試聴" onClick={()=>preview(['original'])}>{playing==='original'?'■':'▶'}</button><span>{p.parts?.length?'同梱音声':'標準音声'} · {p.voice}</span><button disabled={client.loadingAudio||busy||!current} onClick={()=>act(()=>client.choose(p.line,''))}>{current?'標準に戻す':'✓ 採用中'}</button></div>
      {takes.map((t,i)=><div key={t.id} className="take-row" data-chosen={current?.id===t.id}>
        <button title="試聴" onClick={()=>listen(t)}>{playing===t.id?'■':'▶'}</button>
        <button className="take-info" title={'設定を読み込む：'+t.text} onClick={()=>loadTake(t)}>{meter.id===t.id&&<span aria-hidden="true" className="take-meter" style={{width:`${meter.ratio*100}%`}}/>}Take {i+1} ・ {meter.id===t.id?meter.time.toFixed(1)+' / ':''}{t.seconds.toFixed(2)}秒 <small>{t.voice} / {t.seed}</small></button>
        <button data-adopt disabled={client.loadingAudio||busy||current?.id===t.id} onClick={()=>act(()=>client.choose(p.line,t.id))}>{current?.id===t.id?'✓ 採用中':'採用'}</button>
        <button onClick={()=>listen(t,true)}>WAV</button>
        <button title={current?.id===t.id?'標準に戻すか、別テイクを採用してから削除':'テイク削除'} disabled={client.loadingAudio||busy||current?.id===t.id} onClick={()=>{if(confirm('このテイクを削除しますか？')){stop();void act(()=>client.removeTake(t))}}}>×</button>
        <div className="take-note"><small data-i18n-ignore="">{t.text}</small><input maxLength={140} aria-label={`Take ${i+1} メモ`} placeholder="ひと言メモ" defaultValue={client.notes.get(t.id)??''} onChange={e=>void client.memo(t.id,e.target.value)}/></div>
      </div>)}
    </div>
    <footer className="take-footer">
      <small data-take-state={dirty?'dirty':'clean'} role="status">{dirty?'未反映の変更あり（閉じると確認）':baseline.takeId?'生成・読み込み済み（閉じても確認なし）':baseline.draftSavedAt!==undefined?'下書き保存済み（音声には未反映）':'変更なし'}</small>
      <button type="button" className="take-close" title="音声編集を閉じる" onClick={()=>{close()}} data-take-close>{dirty?'閉じる':'完了'}</button>
    </footer>
  </section>;
}