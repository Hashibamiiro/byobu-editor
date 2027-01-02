import {WorkMoved,type CheckFileOwner} from '../../core/settingsImportText';
import {ASSET_META_LIMITS, assetMeta, saveAssetMeta} from '../../core/assetMeta';
import {useEffect, useMemo, useRef, useState} from 'react';
import {useViewerStore} from '../../store/useViewerStore';
import {db, forTheSameWork, type AssetTrashRecord, type LineTrashRecord} from '../../db/database';
import type {AssetRecord, CartridgeRecord, SessionRecord} from '../../types/storage';
import type {SoundTrack} from '../../core/sound';
import {IconButton} from '../IconControls';
import {assetResolver} from '../../core/assetResolver';
import {collectCastArchiveImageRefs, readCastArchive} from '../../core/castArchive';
import {t} from '../../i18n/runtime';
import {
  assetReferenceSummary,
  canDeleteAsset,
  tracksForAsset,
} from '../../core/assetTrashModel';
import {
  deleteUnusedAsset,
  replaceAsset,
} from '../../core/assetTrash';
import {buildReplacementBlob, type PreparedReplacement, type ReplacementTrim} from '../../core/assetReplace';
import {AssetReplace} from './AssetReplace';
import {AssetTrash} from './AssetTrash';
import {BatchReplace} from './BatchReplace';
import {BlobPreview} from './BlobPreview';

type Props = {work: CartridgeRecord; rows: SoundTrack[]; imports: AssetRecord[]; standalone?: boolean; onClose?: () => void};
const bytes = (n:number) => `${n.toLocaleString('ja-JP')} バイト`;

/** `stored`: the material as it is shown; not given for one that is not stored yet. */
function Annotation({work,name,stored,done}:{work:CartridgeRecord;name:string;stored?:AssetRecord;done:(saved:boolean)=>void}) {
  // The list may be read again meanwhile. What is typed here is about the material that was there when it was opened.
  const [opened] = useState(()=>({work,name,stored,meta:assetMeta(work.id,name)}));
  const [draft,setDraft] = useState(()=>({...opened.meta}));
  const [failed,setFailed] = useState('');
  const [saving,setSaving] = useState(false);
  const doneRef = useRef(done);
  doneRef.current = saved=>{ if(saved||!saving) done(saved); };
  // Capture Escape at the window so a focused element outside this editor
  // (search box, another row button, lost focus) still cancels only the annotation.
  useEffect(()=>{
    const onKey = (e:KeyboardEvent)=>{
      if(e.key!=='Escape'||e.isComposing)return;
      e.preventDefault();
      e.stopImmediatePropagation();
      doneRef.current(false);
    };
    window.addEventListener('keydown',onKey,true);
    return ()=>window.removeEventListener('keydown',onKey,true);
  },[]);
  return <div className="sound-annotation">
    <label><span>表示名</span><input readOnly={saving} maxLength={ASSET_META_LIMITS.alias} placeholder={name} value={draft.alias} onChange={e=>{setFailed('');setDraft({...draft,alias:e.target.value});}}/></label>
    <label><span>メモ</span><textarea readOnly={saving} maxLength={ASSET_META_LIMITS.memo} rows={3} value={draft.memo} onChange={e=>{setFailed('');setDraft({...draft,memo:e.target.value});}}/></label>
    {failed && <small role="alert">{failed}</small>}
    <div><button type="button" disabled={saving} onClick={async()=>{
      setSaving(true);
      try { await forTheSameWork(opened.work,()=>{
        const latest = assetMeta(opened.work.id,opened.name);
        if (latest.alias !== opened.meta.alias || latest.memo !== opened.meta.memo)
          throw new WorkMoved('ほかの画面で、この素材の表示名・メモが変わりました。ここの入力は保存していません。必要なら控えてから、素材管理を開き直してください。');
        saveAssetMeta(opened.work.id,opened.name,{alias:draft.alias.trim(),memo:draft.memo.trim()});
      },opened.stored); }
      catch(e) {
        setSaving(false);
        setFailed(e instanceof WorkMoved || (e instanceof Error && e.name === 'AssetMetaValidationError')
          ? e.message
          : '保存できませんでした。ブラウザの空き容量と保存設定を確認してください。');
        return;
      }
      done(true);
    }}>保存</button> <button type="button" disabled={saving} onClick={()=>done(false)}>キャンセル</button></div>
  </div>;
}

function Inventory({work, rows, imports, standalone}:Props) {
  const [editing,setEditing] = useState<string>();
  const [replacing,setReplacing] = useState<string>();
  const [batchOpen,setBatchOpen] = useState(false);
  const [revision,setRevision] = useState(0);
  const [saved,setSaved] = useState<AssetRecord[] | null>(null);
  const [trash,setTrash] = useState<AssetTrashRecord[]>([]);
  const [sessions,setSessions] = useState<SessionRecord[]>([]);
  // Metadata only: archived audio bytes live in lineTrashAudio and are never loaded here.
  const [archivedLines,setArchivedLines] = useState<LineTrashRecord[]>([]);
  const [error,setError] = useState(false);
  const [actionError,setActionError] = useState('');
  const [actionNotice,setActionNotice] = useState('');
  const [deleting,setDeleting] = useState('');
  const [query,setQuery] = useState('');
  const [kind,setKind] = useState('');
  const [active,setActive] = useState<AssetRecord>();
  const addImageInputRef = useRef<HTMLInputElement>(null);
  const addImageAsset = useViewerStore(s=>s.addImageAsset);
  const close = useMemo(()=>()=>setActive(undefined),[]);
  useEffect(()=>{
    let live = true;
    Promise.all([
      db.assets.where('cartridgeId').equals(work.id).toArray(),
      db.assetTrash.where('owner').equals(work.id).toArray(),
      db.sessions.where('cartridgeId').equals(work.id).toArray(),
      db.lineTrash.where('owner').equals(work.id).toArray(),
    ]).then(([items, trashed, logs, archived])=>{
      if(!live) return;
      setSaved(items);
      setTrash([...trashed].sort((a,b)=>b.created-a.created));
      setSessions(logs);
      setArchivedLines(archived);
    }).catch(()=>{ if(live) setError(true); });
    return ()=>{ live = false; };
  },[work.id,revision]);
  const items = useMemo(()=>{
    const available = new Set((saved ?? []).map(a=>a.name));
    return [...imports,...(saved ?? [])].filter(a=>a.cartridgeId===work.id && /^(image|audio)\//.test(a.mime)).map(asset=>{
      const audio = asset.mime.startsWith('audio/');
      const context = {scenes: work.sceneManifest, rows, sessions, archivedLines, available};
      const refs = assetReferenceSummary(work.card, asset.name, context);
      const usages = refs.live;
      const deletable = canDeleteAsset(work.card, asset.name, context);
      const usage = usages.join(' ／ ') || (audio?'音響・台詞の指定なし':'本文の直接指定なし');
      const type = (audio?'音声':'画像') + (imports.includes(asset)?'・未保存':'');
      return {asset, audio, type, usage, usages, refs, deletable, ...assetMeta(work.id,asset.name)};
    });
  },[work.id,work.card,work.sceneManifest,saved,imports,rows,sessions,archivedLines,revision]);

  async function refreshResolver(name: string, removed: boolean) {
    window.dispatchEvent(new Event('byobu-preview-stop'));
    if (removed) {
      assetResolver.unregisterImage(work.id, name);
    } else {
      assetResolver.registerImage(work.id, name);
      assetResolver.invalidate(name);
    }
    await assetResolver.refresh(work.id);
  }

  async function replaceOne(asset: AssetRecord, prepared: PreparedReplacement, trim?: ReplacementTrim, checkOwner?: CheckFileOwner) {
    setActionError(''); setActionNotice('');
    window.dispatchEvent(new Event('byobu-preview-stop'));
    const built = await buildReplacementBlob(prepared, trim, tracksForAsset(work.card, rows, asset.name, sessions));
    await replaceAsset(work.id, asset.name, built, checkOwner);
    setActive(undefined);
    setReplacing(undefined);
    await refreshResolver(asset.name, false);
    setRevision(r=>r+1);
    const {alias} = assetMeta(work.id, asset.name);
    setActionNotice(`「${alias || asset.name}」を置き換えました。元の素材はごみ箱にあります。`);
  }

  async function deleteOne(asset: AssetRecord, check: {ok:boolean; usages:string[]; reason?:string}) {
    if (!check.ok || deleting) return;
    const {alias} = assetMeta(work.id, asset.name);
    // A character taken out of the cast can come back; without this picture, then.
    const owners = readCastArchive(work.card).filter(e => collectCastArchiveImageRefs([e]).has(asset.name)).map(e => String(e.actor?.name || e.actorId));
    const warned = owners.length ? '\n\n' + t('人物管理から外した「{0}」が使う画像です。人物を戻しても、この画像は出なくなります。', [owners.join('、')]) : '';
    if (!window.confirm(`「${alias || asset.name}」を削除してごみ箱へ移動しますか？\n参照のない素材だけ削除できます。あとから元に戻せます。${warned}`)) return;
    setActionError(''); setActionNotice('');
    setDeleting(asset.name);
    window.dispatchEvent(new Event('byobu-preview-stop'));
    try {
      const result = await deleteUnusedAsset(work.id, asset.name, rows);
      work.assetCount = result.assetCount;
      setActive(undefined);
      setReplacing(undefined);
      await refreshResolver(asset.name, true);
      setRevision(r=>r+1);
      setActionNotice(`「${alias || asset.name}」をごみ箱へ移動しました。`);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : '削除できませんでした。');
    } finally {
      setDeleting('');
    }
  }

  async function restored(names: string[]) {
    const latest = await db.cartridges.get(work.id);
    if (latest) work.assetCount = latest.assetCount;
    window.dispatchEvent(new Event('byobu-preview-stop'));
    for (const name of names) {
      assetResolver.registerImage(work.id, name);
      assetResolver.invalidate(name);
    }
    await assetResolver.refresh(work.id);
    setRevision(r=>r+1);
  }

  async function batchDone(names: string[]) {
    window.dispatchEvent(new Event('byobu-preview-stop'));
    for (const name of names) {
      assetResolver.registerImage(work.id, name);
      assetResolver.invalidate(name);
    }
    await assetResolver.refresh(work.id);
    setBatchOpen(false);
    setRevision(r=>r+1);
    setActionNotice(`${names.length}件を一括で置き換えました。元の素材はごみ箱にまとめてあります。`);
  }

  const batchAssets = useMemo(
    () => (saved ?? []).filter(a => a.cartridgeId===work.id && /^(image|audio)\//.test(a.mime)),
    [saved, work.id],
  );

  if(error) return <p role="alert">素材を読み込めませんでした。</p>;
  if(!saved) return <p>素材を読み込み中…</p>;
  const needle = query.trim().toLowerCase();
  const shown = items.filter(({asset,type,usage,alias})=>type.startsWith(kind) && `${alias} ${asset.name} ${type} ${usage}`.toLowerCase().includes(needle));
  return <div style={{display:'grid',gap:6,minWidth:0}}>
    <div style={{display:'flex',gap:6,flexWrap:'wrap',alignItems:'center'}}>
      <input type="search" aria-label="素材検索" placeholder="表示名・素材名・用途・話者を検索" value={query} onChange={e=>{close();setQuery(e.target.value);}} style={{minWidth:0,flex:'3 1 12em',background:'var(--fuf-surface)',color:'var(--fuf-text)',border:'1px solid var(--fuf-border)',borderRadius:5,padding:6,font:'inherit'}}/>
      <select aria-label="素材の種類" value={kind} onChange={e=>{close();setKind(e.target.value);}}><option value="">すべて</option><option value="音声">音声</option><option value="画像">画像</option></select>
      <button type="button" data-asset-add-image title="PNG / JPEG / WebP / AVIF 画像を作品素材へ追加" onClick={()=>addImageInputRef.current?.click()}>＋ 画像を追加</button>
      <input
        ref={addImageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/avif"
        multiple
        hidden
        onChange={async e=>{
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if(!files.length) return;
          setActionError(''); setActionNotice('');
          try {
            const added: string[] = [];
            for(const f of files) added.push(await addImageAsset(f, work.id));
            setRevision(r=>r+1);
            setActionNotice(`画像素材 ${added.length}件を追加しました（${added.join('、')}）。`);
          } catch(err) {
            setActionError(err instanceof Error ? err.message : '画像素材の追加に失敗しました。');
          }
        }}
      />
      <button type="button" aria-label={batchOpen?'一括差し替えを閉じる':'一括差し替えを開く'} title="複数の素材をまとめて置き換える" onClick={()=>{
        close(); setEditing(undefined); setReplacing(undefined);
        setActionError(''); setActionNotice('');
        setBatchOpen(open=>!open);
      }}>{batchOpen?'一括差し替えを閉じる':'一括差し替え'}</button>
    </div>
    <small>制作保存では素材の表示名（初期設定はオン）とメモ（初期設定はオフ）を選んで含められます。作品棚の制作バックアップでも表示名とメモを保存できます。鑑賞版の書き出しで［表示名を継承］を選ぶと、切り出した音声のクリップ名に表示名が使われますが、メモは含まれません。</small>
    <small role="status">{shown.length} / {items.length} 件・表示分 {bytes(shown.reduce((n,x)=>n+x.asset.blob.size,0))}</small>
    {actionError && <small role="alert">{actionError}</small>}
    {actionNotice && <small role="status">{actionNotice}</small>}
    {batchOpen && <BatchReplace
      work={work}
      assets={batchAssets}
      rows={rows}
      archivedLines={archivedLines}
      sessions={sessions}
      onDone={batchDone}
      onClose={()=>setBatchOpen(false)}
    />}
    {!batchOpen && <div className="sound-asset-list" style={{maxHeight:standalone?'60dvh':'32dvh',overflow:'auto',overscrollBehavior:'contain',overflowWrap:'anywhere'}}>
      {!shown.length && '該当する素材がありません。'}
      {shown.map(({asset,audio,type,usage,alias,memo,deletable,refs})=>{
        const selected = active===asset;
        const action = selected ? (audio?'停止':'閉じる') : (audio?'試聴':'表示');
        const isReplacing = replacing===asset.name;
        const deleteTitle = deletable.ok ? '削除（ごみ箱へ移動）' : (deletable.reason || '使用中のため削除できません');
        return <div
          key={asset.name}
          data-asset-name={asset.name}
          data-live-refs={refs.liveCount}
          data-live-lines={refs.liveLineCount}
          data-deleted-refs={refs.deletedCount}
          data-shared-refs={refs.shared ? 'true' : 'false'}
          style={{borderTop:'1px solid var(--fuf-border)',padding:'7px 0',display:'flow-root'}}
        >
          <button type="button" style={{float:'right',marginLeft:6}} aria-label={`${action}：${asset.name}`} onClick={()=>{
            if(selected) return close();
            if(audio) window.dispatchEvent(new Event('byobu-preview-stop'));
            setActive(asset);
          }}>{action}</button>
          {editing!==asset.name && <button type="button" style={{float:'right',marginLeft:6}} aria-label={`表示名・メモを編集：${asset.name}`} onClick={()=>setEditing(asset.name)}>編集</button>}
          {!isReplacing && <button type="button" style={{float:'right',marginLeft:6}} aria-label={`置き換え：${asset.name}`} title="素材を置き換える（元の素材はごみ箱へ）" disabled={deleting===asset.name} onClick={()=>{
            close(); setEditing(undefined); setActionError(''); setActionNotice('');
            setReplacing(isReplacing?undefined:asset.name);
          }}>置き換え</button>}
          <button type="button" style={{float:'right',marginLeft:6}} aria-label={`削除：${asset.name}`} title={deleteTitle} disabled={!deletable.ok || deleting===asset.name} onClick={()=>void deleteOne(asset, deletable)}>削除</button>
          <strong data-i18n-ignore="">{alias || asset.name}</strong>{alias && <small data-i18n-ignore=""><br/>{asset.name}</small>}<br/><small>{type}・{bytes(asset.blob.size)}<br/>{usage}<br/><span className="asset-ref-counts" data-ref-counts>使用中 {refs.liveCount}件（台本 {refs.liveLineCount}行）・削除した行 {refs.deletedCount}件{refs.deletedCount>0?`（${refs.deletedKinds.join('・')}）`:''}{refs.shared?'・共有参照':''}</span></small>
          {editing===asset.name ? <Annotation work={work} name={asset.name} stored={imports.includes(asset)?undefined:asset} done={changed=>{
            setEditing(undefined);
            if(changed) { close(); setRevision(r=>r+1); }
          }}/> : memo && <div data-i18n-ignore="" style={{whiteSpace:'pre-wrap',marginTop:4}}>{memo}</div>}
          {selected && <BlobPreview name={asset.name} mime={asset.mime} blob={asset.blob} close={close}/>}
          {isReplacing && <AssetReplace
            asset={asset}
            tracks={tracksForAsset(work.card, rows, asset.name, sessions)}
            references={refs}
            work={work}
            onConfirm={(prepared, trim, checkOwner)=>replaceOne(asset, prepared, trim, checkOwner)}
            onCancel={()=>setReplacing(undefined)}
          />}
        </div>;
      })}
    </div>}
    <AssetTrash work={work} trash={trash} rows={rows} onRestored={restored} onPurged={()=>setRevision(r=>r+1)}/>
  </div>;
}

export function SoundAssets(props:Props) {
  const [open,setOpen] = useState(false);
  if(props.standalone) return <>
    <header className="material-head">
      <strong>素材管理</strong>
      {props.onClose && <IconButton icon="close" label="閉じる" title="閉じる" onClick={props.onClose}/>}
    </header>
    <Inventory key={props.work.id} {...props}/>
  </>;
  return <details open={open} onToggle={e=>setOpen(e.currentTarget.open)} style={{padding:'8px 12px'}}>
    <summary style={{cursor:'pointer',marginBottom:6}}>素材管理</summary>
    {open && <Inventory key={props.work.id} {...props}/>}
  </details>;
}
export default SoundAssets;