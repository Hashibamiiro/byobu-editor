import {useEffect, useRef, useState} from 'react';
import {workFileGuard, type CheckFileOwner, type FileOwner} from '../../core/settingsImportText';
import type {AssetRecord} from '../../types/storage';
import {
  assetReferenceWarningLines,
  checkReplacementTrim,
  formatDurationMs,
  type AssetReferenceSummary,
  type SoundTrackLike,
} from '../../core/assetTrashModel';
import {
  prepareReplacement,
  type PreparedReplacement,
  type ReplacementTrim,
} from '../../core/assetReplace';

type Props = {
  work: FileOwner;
  asset: AssetRecord;
  tracks: SoundTrackLike[];
  references?: AssetReferenceSummary;
  onConfirm: (prepared: PreparedReplacement, trim?: ReplacementTrim, checkOwner?: CheckFileOwner) => Promise<void>;
  onCancel: () => void;
};

const bytes = (n: number) => `${n.toLocaleString('ja-JP')} バイト`;
const parseMs = (raw: string): number => (raw.trim() === '' ? NaN : Number(raw));

/** Pick, validate and preview a replacement before committing anything to IndexedDB. */
export function AssetReplace({work, asset, tracks, references, onConfirm, onCancel}: Props) {
  const [prepared, setPrepared] = useState<PreparedReplacement>();
  /** The work as it was when the file was chosen. */
  const owner = useRef<CheckFileOwner | undefined>(undefined);
  const [error, setError] = useState('');
  const [probing, setProbing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [trimStart, setTrimStart] = useState('');
  const [trimEnd, setTrimEnd] = useState('');
  const [previewUrl, setPreviewUrl] = useState('');
  const [rangePlaying, setRangePlaying] = useState(false);
  const audioRef = useRef<HTMLAudioElement>(null);
  const mounted = useRef(true);
  const run = useRef(0);
  const audio = asset.mime.startsWith('audio/');
  const accept = audio
    ? '.wav,.mp3,.ogg,.m4a,.flac,.opus,.aac'
    : '.png,.jpg,.jpeg,.webp,.avif';
  const busy = probing || saving;
  const savingRef = useRef(saving);
  const cancelRef = useRef(cancel);
  savingRef.current = saving;
  cancelRef.current = cancel;
  function cancel() {
    run.current++;
    window.dispatchEvent(new Event('byobu-preview-stop'));
    if (mounted.current) setProbing(false);
    onCancel();
  }

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      run.current++;
    };
  }, []);

  // Capture Escape at the window so focus outside this panel still cancels only it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!savingRef.current) cancelRef.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const trim: ReplacementTrim | undefined = prepared?.kind === 'audio'
    ? {startMs: parseMs(trimStart), endMs: parseMs(trimEnd)}
    : undefined;
  const check = prepared?.kind === 'audio' && trim
    ? checkReplacementTrim(prepared.durationMs, trim.startMs, trim.endMs, tracks)
    : undefined;
  const trimError = check && !check.ok ? check.error : '';
  const displayError = error || trimError;
  const canConfirm = !!prepared && !busy && !trimError;

  const requiredRange = (() => {
    let bestEnd = 0;
    let endStart: number | null = null;
    let maxStart = 0;
    for (const t of tracks ?? []) {
      if (!t) continue;
      if (Number.isInteger(t.trimEndMs) && t.trimEndMs! > bestEnd) {
        bestEnd = t.trimEndMs!;
        endStart = Number.isInteger(t.trimStartMs) && t.trimStartMs! >= 0 ? t.trimStartMs! : null;
      }
      if (Number.isInteger(t.trimStartMs)) maxStart = Math.max(maxStart, t.trimStartMs!);
    }
    if (bestEnd > 0) return {start: endStart !== null && endStart < bestEnd ? endStart : null, end: bestEnd};
    if (maxStart > 0) return {start: maxStart, end: null};
    return null;
  })();
  const requiredRangeLabel = requiredRange
    ? requiredRange.end === null
      ? `使用開始 ${requiredRange.start}ms`
      : requiredRange.start === null
        ? `${requiredRange.end}ms`
        : `${requiredRange.start}〜${requiredRange.end}ms`
    : '';

  useEffect(() => {
    setRangePlaying(false);
    if (!prepared) { setPreviewUrl(''); return; }
    const url = URL.createObjectURL(prepared.blob);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [prepared]);

  useEffect(() => {
    const stop = () => {
      const el = audioRef.current;
      if (el && !el.paused) el.pause();
      setRangePlaying(false);
    };
    window.addEventListener('byobu-preview-stop', stop);
    return () => {
      window.removeEventListener('byobu-preview-stop', stop);
      const el = audioRef.current;
      if (el) { el.pause(); el.removeAttribute('src'); el.load(); }
    };
  }, []);

  async function onFile(file: File | undefined) {
    if (!file) return;
    const generation = ++run.current;
    setError('');
    setPrepared(undefined);
    setRangePlaying(false);
    audioRef.current?.pause();
    setProbing(true);
    try {
      owner.current = workFileGuard(work.id, undefined, work);
      const next = await prepareReplacement(asset, file, tracks);
      if (!mounted.current || generation !== run.current) return;
      if (next.kind === 'audio') {
        setTrimStart('0');
        setTrimEnd(String(next.durationMs));
      } else {
        setTrimStart('');
        setTrimEnd('');
      }
      setPrepared(next);
    } catch (e) {
      if (!mounted.current || generation !== run.current) return;
      setError(e instanceof Error ? e.message : '素材を確認できませんでした。');
    } finally {
      if (mounted.current && generation === run.current) setProbing(false);
    }
  }

  function toggleRange() {
    const el = audioRef.current;
    if (!el || !check?.ok) return;
    if (!el.paused) {
      el.pause();
      setRangePlaying(false);
      return;
    }
    window.dispatchEvent(new Event('byobu-preview-stop'));
    el.currentTime = check.start / 1000;
    setRangePlaying(true);
    el.play().catch(() => {
      setRangePlaying(false);
      setError('この音声を試聴できません。');
    });
  }

  function onTimeUpdate() {
    const el = audioRef.current;
    if (!el || !rangePlaying || !check?.ok) return;
    if (el.currentTime * 1000 >= check.end) {
      el.pause();
      el.currentTime = check.start / 1000;
      setRangePlaying(false);
    }
  }

  async function confirm() {
    if (!prepared || busy) return;
    if (prepared.kind === 'audio') {
      if (!trim || !check?.ok) { setError(check && !check.ok ? check.error : '使用範囲を確認してください。'); return; }
    }
    setError('');
    setSaving(true);
    window.dispatchEvent(new Event('byobu-preview-stop'));
    try {
      await onConfirm(prepared, prepared.kind === 'audio' ? trim : undefined, owner.current);
    } catch (e) {
      if (mounted.current) setError(e instanceof Error ? e.message : '置き換えできませんでした。');
    } finally {
      if (mounted.current) setSaving(false);
    }
  }

  const refWarning = references ? assetReferenceWarningLines(references) : [];
  return <div className="sound-replace" style={{border:'1px solid var(--fuf-border)',borderRadius:8,padding:8,marginTop:6,display:'grid',gap:6,minWidth:0}}>
    <strong>素材を置き換える：{asset.name}</strong>
    <small>同じ素材名「{asset.name}」のまま内容だけを差し替えます。台本の参照と配置は変わりません。元の素材はごみ箱へ保存されます。</small>
    {references && references.deletedCount > 0 && <div
      className="asset-ref-warning"
      role="note"
      data-ref-warning="single"
      data-deleted-refs={references.deletedCount}
      data-live-refs={references.liveCount}
      data-shared-refs={references.shared ? 'true' : 'false'}
    >
      <strong>{refWarning[0]}</strong>
      {refWarning.slice(1).map((line, i) => <small key={i}>{line}</small>)}
    </div>}
    {audio && requiredRange && <small>この素材を使う既存の音響の使用範囲：{requiredRangeLabel}。これを満たす長さが必要です。</small>}
    <input
      type="file"
      aria-label={`置き換えファイル：${asset.name}`}
      accept={accept}
      disabled={busy}
      onChange={e => {
        const file = e.target.files?.[0];
        e.target.value = '';
        void onFile(file);
      }}
    />
    {probing && <small role="status">ファイルを確認中…</small>}
    {prepared?.kind === 'image' && <>
      <img
        alt="置き換えプレビュー"
        src={previewUrl}
        style={{display:'block',maxWidth:'100%',maxHeight:'18dvh',margin:'auto'}}
      />
      <small>{prepared.width}×{prepared.height}px・{prepared.mime}・{bytes(prepared.size)}（{prepared.fileName}）</small>
      <small>画像は再圧縮せず、そのまま保存します。</small>
    </>}
    {prepared?.kind === 'audio' && <>
      <audio
        ref={audioRef}
        src={previewUrl}
        controls
        preload="metadata"
        style={{maxWidth:'100%'}}
        onTimeUpdate={onTimeUpdate}
        onEnded={() => setRangePlaying(false)}
        onPause={() => setRangePlaying(false)}
      />
      <small>長さ {formatDurationMs(prepared.durationMs)}・{prepared.mime}・{bytes(prepared.size)}（{prepared.fileName}）</small>
      <div style={{display:'flex',flexWrap:'wrap',alignItems:'center',gap:8}}>
        <button
          type="button"
          aria-label={`置き換え音声を範囲試聴：${asset.name}`}
          disabled={!check?.ok || saving}
          onClick={toggleRange}
        >{rangePlaying ? '試聴停止' : '範囲を試聴'}</button>
        <label>使用開始 <input
          type="number"
          inputMode="numeric"
          aria-label="置き換え音源の使用開始ms"
          min={0}
          max={prepared.durationMs}
          value={trimStart}
          onChange={e => { setRangePlaying(false); audioRef.current?.pause(); setTrimStart(e.target.value); }}
        />ms</label>
        <label>使用終了 <input
          type="number"
          inputMode="numeric"
          aria-label="置き換え音源の使用終了ms"
          min={0}
          max={prepared.durationMs}
          value={trimEnd}
          onChange={e => { setRangePlaying(false); audioRef.current?.pause(); setTrimEnd(e.target.value); }}
        />ms</label>
      </div>
      <small>{check?.ok && check.full
        ? '全範囲のため元の音声形式のまま保存します。'
        : '切り出した範囲はWAV（48kHz・16bit）として保存されます。'}</small>
    </>}
    {displayError && <small role="alert">{displayError}</small>}
    <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
      <button
        type="button"
        className="primary"
        aria-label={`置き換えを実行：${asset.name}`}
        disabled={!canConfirm}
        onClick={() => void confirm()}
      >置き換える</button>
      <button
        type="button"
        aria-label={`置き換えをキャンセル：${asset.name}`}
        disabled={saving}
        onClick={() => cancel()}
      >キャンセル</button>
    </div>
  </div>;
}
