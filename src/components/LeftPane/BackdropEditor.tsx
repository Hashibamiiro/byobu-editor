/**
 * 台本「背景」: change, remove or restore the stage backdrop at the start or
 * end of one line. Every choice previews on the real stage; nothing is saved
 * until 適用.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FloatingPane } from '../FloatingPane';
import { BackdropCueFields } from '../BackdropCueFields';
import { db } from '../../db/database';
import { backdropAt, planBackdropCue, type BackdropCue, type BackdropTiming } from '../../core/backdrop';
import { sameValue } from '../../core/scriptPersist';
import { setCastPreview } from '../../store/castPreview';
import { useViewerStore } from '../../store/useViewerStore';
import { t, translateText, useLanguage } from '../../i18n/runtime';
import type { CartridgeRecord } from '../../types/storage';
import '../backdropEditor.css';

type Props = {
  work: CartridgeRecord;
  script: any;
  index: number;
  busy?: boolean;
  cancelRef?: React.MutableRefObject<(() => void) | null>;
  savingRef?: React.MutableRefObject<boolean>;
  onClose: (result: 'cancel' | 'applied') => void;
};

const savedCue = (script: any, index: number, timing: BackdropTiming): BackdropCue | null =>
  script?.lines?.[index]?.backdrop?.[timing] ?? null;

export function BackdropEditor({ work, script, index, busy = false, cancelRef, savingRef, onClose }: Props) {
  const lang = useLanguage();
  const [timing, setTiming] = useState<BackdropTiming>(() =>
    savedCue(script, index, 'start') || !savedCue(script, index, 'end') ? 'start' : 'end');
  const [cue, setCue] = useState<BackdropCue | null>(() => savedCue(script, index, timing));
  const [images, setImages] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const alive = useRef(true);
  const lock = useRef(false);
  const saved = savedCue(script, index, timing);
  const dirty = !sameValue(cue, saved);
  const disabled = busy || saving;

  const loadImages = async () => {
    const rows = await db.assets.where('cartridgeId').equals(work.id).toArray();
    if (alive.current) setImages(rows.filter((a) => a.mime.startsWith('image/')).map((a) => a.name));
  };
  useEffect(() => {
    alive.current = true;
    void loadImages().catch(() => { if (alive.current) setError('画像一覧を読み込めません。'); });
    return () => { alive.current = false; };
  }, [work.id]);

  const planned = useMemo(() => {
    try { return planBackdropCue(script, index, timing, cue); } catch { return null; }
  }, [script, index, timing, cue]);
  useEffect(() => {
    setCastPreview(planned ? { owner: work.id, index, script: planned, timing } : null);
  }, [planned, timing, index, work.id]);
  useEffect(() => () => { setCastPreview(null); }, []);

  const cancel = () => { if (!lock.current) onClose('cancel'); };
  const latestCancel = useRef(cancel);
  latestCancel.current = cancel;
  const [escape] = useState(() => () => latestCancel.current());
  useEffect(() => {
    if (!cancelRef) return;
    cancelRef.current = escape;
    return () => { if (cancelRef.current === escape) cancelRef.current = null; };
  }, [cancelRef, escape]);

  const run = async (action: () => Promise<void>, fallback: string) => {
    if (lock.current || busy) return;
    lock.current = true;
    if (savingRef) savingRef.current = true;
    setSaving(true);
    setError('');
    try {
      await action();
    } catch (e) {
      if (alive.current) setError(e instanceof Error && e.message ? e.message : fallback);
    } finally {
      lock.current = false;
      if (savingRef) savingRef.current = false;
      if (alive.current) setSaving(false);
    }
  };
  const apply = () => run(async () => {
    const store = useViewerStore.getState();
    const fresh = store.activeCartridge;
    if (!fresh || fresh.id !== work.id) throw Error('作品が切り替わったため保存を中止しました。');
    await store.saveBackdropCue(index, timing, cue, fresh.card.data.extensions?.byobu);
    lock.current = false;
    onClose('applied');
  }, '背景の切り替えを保存できませんでした。');
  const upload = (file: File | undefined) => file && run(async () => {
    const name = await useViewerStore.getState().addImageAsset(file, work.id);
    await loadImages();
    if (alive.current) setCue((prev) => ({ fx: 'fade', ms: 600, ...(prev ?? {}), op: 'show', asset: name }));
  }, '画像の読み込みに失敗しました。');

  const nameOf = (asset: string) => (asset ? `「${asset}」` : t('背景なし', undefined, lang));
  const before = timing === 'start'
    ? (index > 0 ? backdropAt(script, index - 1, 'end') : backdropAt({ background: script?.background }, 0, 'start'))
    : backdropAt(script, index, 'start');
  const other: BackdropTiming = timing === 'start' ? 'end' : 'start';

  return createPortal(
    <FloatingPane title={t('背景（{0}行目）', [index + 1], lang)} ariaLabel={t('背景（{0}行目）', [index + 1], lang)} className="backdrop-pane" onClose={cancel} onEscape={escape}>
      <div className="backdrop-editor" data-backdrop-editor data-line={index} data-timing={timing} data-dirty={dirty}>
        <div className="backdrop-timings" role="group" aria-label="背景を切り替えるタイミング">
          {(['start', 'end'] as const).map((value) => (
            <button key={value} type="button" data-backdrop-timing={value} aria-pressed={timing === value}
              disabled={disabled || (dirty && timing !== value)}
              onClick={() => { setTiming(value); setCue(savedCue(script, index, value)); setError(''); }}>
              {value === 'start' ? '開始時（この行の前）' : '終了時（この行の後）'}
            </button>
          ))}
        </div>
        <p data-i18n-ignore data-backdrop-before>{t('直前の背景：{0}', [nameOf(before)], lang)}</p>
        <BackdropCueFields cue={cue} images={images} disabled={disabled} dataKey="line"
          noneLabel="変更なし（直前の背景のまま）" resetLabel="作品の基本背景に戻す"
          onChange={(next) => { setCue(next); setError(''); }} />
        <div className="backdrop-actions">
          <input ref={fileRef} type="file" hidden data-backdrop-file accept="image/png,image/jpeg,image/webp,image/avif"
            onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; void upload(file); }} />
          <button type="button" disabled={disabled} onClick={() => fileRef.current?.click()}>＋ 画像を追加</button>
        </div>
        <small>
          切り替えた背景は、次に変更する行まで続きます。舞台で確認できますが、適用するまで保存されません。
        </small>
        {savedCue(script, index, other) && (
          <small>{other === 'end' ? 'この行の終了時にも背景の指定があります。' : 'この行の開始時にも背景の指定があります。'}</small>
        )}
        {error && <p role="alert" data-backdrop-error data-i18n-ignore>{translateText(error, lang)}</p>}
        <div className="backdrop-actions">
          <button type="button" className="primary" data-backdrop-apply disabled={disabled || !dirty || !planned} onClick={() => void apply()}>
            {saving ? '保存中…' : '適用'}
          </button>
          <button type="button" data-backdrop-cancel disabled={saving} onClick={cancel}>キャンセル</button>
        </div>
      </div>
    </FloatingPane>,
    document.body,
  );
}
