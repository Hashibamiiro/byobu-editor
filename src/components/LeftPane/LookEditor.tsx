/**
 * 台本「表情・衣装」compact preview editor.
 *
 * Opened from ScriptEditor for one line. Selecting a thumbnail immediately
 * previews a cloned script on the real stage through setLookPreview; nothing is
 * persisted until 適用／指定を解除. The panel is non-modal, has no opaque
 * backdrop, can be dragged on PC and minimized everywhere so the stage stays
 * visible. Cancel / Escape / unmount always clear the preview.
 */
import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react';
import {createPortal} from 'react-dom';
import {AssetImg} from '../AssetImg';
import {registerFloatingWindow} from '../floatingStack';
import {IconButton} from '../IconControls';
import {assetResolver} from '../../core/assetResolver';
import {applyLook, appearanceAt, lookOptions} from '../../core/appearance';
import type {Look, LookOption, LookScope} from '../../core/appearance';
import {setLookPreview} from '../../store/lookPreview';
import {useViewerStore} from '../../store/useViewerStore';
import type {CartridgeRecord} from '../../types/storage';
import {
  LOOK_VIEWS,
  actorNameOf,
  analyzeLookPixels,
  defaultLookActor,
  expressionLabel,
  faceCropTransform,
  formatApplyNotice,
  formatLook,
  lookScopeLabel,
  lookScopeNote,
  lookViewLabel,
  nextGridIndex,
  normalizeLook,
  onstageActorIds,
  outfitAbsenceNote,
  splitOutfitOptions,
} from './lookEditorModel';
import type {LookFaceCrop, LookView} from './lookEditorModel';
import '../lookEditor.css';

export type LookEditorResult = 'cancel' | 'applied' | 'removed';

type Props = {
  work: CartridgeRecord;
  script: any;
  index: number;
  lineCount: number;
  busy?: boolean;
  /** Lets ScriptEditor's Escape/close guards call the panel's own cancel. */
  cancelRef?: React.MutableRefObject<(() => void) | null>;
  /** True while saveLook is in flight, so the parent never unmounts mid-save. */
  savingRef?: React.MutableRefObject<boolean>;
  onClose: (result: LookEditorResult) => void;
};

type Pending = {kind: 'look'; look: Look};

const PREVIEW_EMPTY: Pending | null = null;
const LOOK_SAMPLE_WIDTH = 96;

/**
 * Local-only 顔 crop measurement: downsample the loaded thumbnail into a canvas
 * and read its alpha/pixel layout. No network, worker or dependency is used;
 * failures simply fall back to the centered CSS defaults.
 */
function measureLookCrop(img: HTMLImageElement): LookFaceCrop | null {
  try {
    const naturalWidth = img.naturalWidth;
    const naturalHeight = img.naturalHeight;
    if (!naturalWidth || !naturalHeight) return null;
    const width = LOOK_SAMPLE_WIDTH;
    const height = Math.max(2, Math.round(width * naturalHeight / naturalWidth));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', {willReadFrequently: true});
    if (!ctx) return null;
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    const pixels = ctx.getImageData(0, 0, width, height).data;
    return faceCropTransform(analyzeLookPixels(pixels, width, height), naturalWidth, naturalHeight);
  } catch {
    return null;
  }
}

function optionLook(option: LookOption): Look {
  const look: Look = {expression: option.expression};
  if (typeof option.outfit === 'string' && option.outfit) look.outfit = option.outfit;
  return look;
}

function sameScript(a: any, b: any): boolean {
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

function errorText(e: unknown, fallback: string): string {
  return e instanceof Error && e.message ? e.message : fallback;
}

export function LookEditor({work, script, index, lineCount, busy, cancelRef, savingRef, onClose}: Props) {
  const cast: Record<string, any> = script?.cast ?? {};
  const actors = useMemo(() => onstageActorIds(script, index), [script, index]);
  const preferredActor = useMemo(() => defaultLookActor(script, index), [script, index]);
  const [actorId, setActorId] = useState(preferredActor);
  const activeActor = actors.includes(actorId)
    ? actorId
    : (actors.includes(preferredActor) ? preferredActor : (actors[0] ?? ''));
  const actor = activeActor ? cast[activeActor] : undefined;
  const actorName = activeActor ? actorNameOf(cast, activeActor) : '';
  const line = Array.isArray(script?.lines) ? script.lines[index] : undefined;
  const speaker = typeof line?.speaker === 'string' ? line.speaker : '';
  const speakerName = speaker ? actorNameOf(cast, speaker) : '';

  const [pending, setPending] = useState<Pending | null>(PREVIEW_EMPTY);
  const [scope, setScope] = useState<LookScope>('line');
  const [view, setView] = useState<LookView>('upper');
  const [minimized, setMinimized] = useState(false);
  const [saving, setSaving] = useState<'apply' | 'remove' | null>(null);
  const [error, setError] = useState('');

  const dialogRef = useRef<HTMLDialogElement>(null);
  const drag = useRef<{id: number; x: number; y: number} | null>(null);
  const moved = useRef(false);
  const savingRefLocal = useRef(false);
  savingRefLocal.current = saving !== null;
  const busyLocal = busy || saving !== null;

  // Asset availability follows the active cartridge (re-renders on add/remove/replace).
  const revision = useSyncExternalStore(assetResolver.subscribe, () => assetResolver.revision, () => 0);
  const allOptions = useMemo<LookOption[]>(() => {
    if (!activeActor) return [];
    try {
      const value = lookOptions(script, activeActor);
      return Array.isArray(value) ? value : [];
    } catch {
      return [];
    }
  }, [script, activeActor]);
  const resolverReady = useMemo(() => {
    void revision;
    return allOptions.some(option => {
      if (!option?.asset) return false;
      try { return !!assetResolver.pickActualAssetName(option.asset).actual; } catch { return false; }
    });
  }, [allOptions, revision]);
  const assetOk = useCallback((asset: string) => {
    if (!resolverReady) return true;
    try { return !!assetResolver.pickActualAssetName(asset).actual; } catch { return true; }
  }, [resolverReady]);
  const expressionTiles = useMemo(
    () => allOptions.filter(option => !normalizeLook({outfit: option.outfit}) && assetOk(option.asset)),
    [allOptions, assetOk],
  );
  const outfitSplit = useMemo(() => splitOutfitOptions(allOptions, assetOk), [allOptions, assetOk]);
  // One card for an outfit, whichever faces there are for it.
  const outfitTiles = useMemo(() => outfitSplit.usable.filter((o, i, all) => all.findIndex(x => x.outfit === o.outfit) === i), [outfitSplit]);
  const missingOutfits = outfitSplit.missing;
  const outfitNote = outfitTiles.length === 0 ? outfitAbsenceNote(actor, []) : '';

  const currentLook: Look = useMemo(() => {
    if (!activeActor) return {};
    try {
      const value = appearanceAt(script, index, activeActor);
      return value && typeof value === 'object' ? value : {};
    } catch {
      return {};
    }
  }, [script, index, activeActor]);

  const layers = useMemo(() => {
    const differs = (which: LookScope) => {
      if (!activeActor) return false;
      try {
        return !sameScript(applyLook(script, index, activeActor, null, which), script);
      } catch {
        return false;
      }
    };
    return {line: differs('line'), forward: differs('forward')};
  }, [script, index, activeActor]);

  const effectiveLook: Look = pending?.look ?? currentLook;
  const effectiveOutfit = normalizeLook({outfit: effectiveLook.outfit})?.outfit;
  const effectiveExpression = normalizeLook({expression: effectiveLook.expression})?.expression;

  function fallbackExpression(): string {
    if (effectiveExpression && expressionTiles.some(option => option.expression === effectiveExpression)) return effectiveExpression;
    if (expressionTiles.some(option => option.expression === 'normal')) return 'normal';
    return expressionTiles[0]?.expression ?? 'normal';
  }

  function selectActor(id: string) {
    if (id === activeActor || busyLocal) return;
    setLookPreview(null);
    setPending(PREVIEW_EMPTY);
    setError('');
    setActorId(id);
  }

  /** The same expression in the outfit worn now, if there is a face for it. */
  function dressed(option: LookOption): LookOption {
    return (effectiveOutfit ? outfitSplit.usable.find(o => o.outfit === effectiveOutfit && o.expression === option.expression) : undefined) ?? option;
  }

  function chooseExpression(option: LookOption) {
    if (busyLocal) return;
    setPending({kind: 'look', look: {outfit: '', ...optionLook(option)}});
    setError('');
  }

  function chooseOutfit(option: LookOption) {
    if (busyLocal) return;
    const expression = expressionTiles.length > 0 ? fallbackExpression() : option.expression;
    setPending({kind: 'look', look: {expression, outfit: option.outfit ?? ''}});
    setError('');
  }

  function chooseStandardOutfit() {
    if (busyLocal) return;
    setPending({kind: 'look', look: {expression: fallbackExpression(), outfit: ''}});
    setError('');
  }

  function changeScope(next: LookScope) {
    if (busyLocal || next === scope) return;
    setScope(next);
    setError('');
  }

  /* ---------- live preview: never writes to the store's cartridge ---------- */
  useEffect(() => {
    if (!pending || !activeActor || !actors.includes(activeActor)) {
      setLookPreview(null);
      return;
    }
    try {
      const previewScript = applyLook(script, index, activeActor, pending.look, scope);
      setLookPreview({owner: work.id, index, script: previewScript});
    } catch (e) {
      setLookPreview(null);
      setError(errorText(e, 'プレビューを表示できませんでした。'));
    }
  }, [pending, scope, script, index, activeActor, actors, work.id]);

  // Unmount (close, line switch, cartridge switch, ScriptEditor close) always clears the preview.
  useEffect(() => () => { setLookPreview(null); }, []);

  // If the actor list changes (script update while open), keep a valid selection and drop stale preview state.
  useEffect(() => {
    if (activeActor !== actorId) {
      setActorId(activeActor);
      setPending(PREVIEW_EMPTY);
      setError('');
    }
  }, [activeActor, actorId]);

  // 顔 crop alignment: measure each loaded thumbnail locally (canvas) and set its CSS vars.
  // Keyed by the rendered image src, so a recycled <img> never inherits the previous actor's crop.
  useEffect(() => {
    const el = dialogRef.current;
    if (!el || minimized) return;
    let stopped = false;
    const scan = () => {
      if (stopped) return;
      el.querySelectorAll<HTMLImageElement>('img.look-thumb').forEach(img => {
        const src = img.currentSrc || img.getAttribute('src') || '';
        if (!src || img.dataset.lookCropFor === src) return;
        if (!img.complete || !img.naturalWidth || !img.naturalHeight) {
          if (img.dataset.lookCropFor) {
            delete img.dataset.lookCropFor;
            img.style.removeProperty('--look-face-tx');
            img.style.removeProperty('--look-face-ty');
            img.style.removeProperty('--look-face-k');
          }
          return;
        }
        const crop = measureLookCrop(img);
        if (!crop) return;
        img.dataset.lookCropFor = src;
        img.style.setProperty('--look-face-tx', `${crop.tx}%`);
        img.style.setProperty('--look-face-ty', `${crop.ty}%`);
        img.style.setProperty('--look-face-k', String(crop.zoom));
      });
    };
    scan();
    el.addEventListener('load', scan, true);
    const observer = new MutationObserver(scan);
    observer.observe(el, {childList: true, subtree: true, attributes: true, attributeFilter: ['src']});
    return () => {
      stopped = true;
      el.removeEventListener('load', scan, true);
      observer.disconnect();
    };
  }, [minimized, activeActor, revision, expressionTiles, outfitTiles]);

  const removeScope: LookScope | null = layers[scope] ? scope : (layers[scope === 'line' ? 'forward' : 'line'] ? (scope === 'line' ? 'forward' : 'line') : null);
  const hasExistingLayer = removeScope !== null;

  /* ---------- dialog placement / drag / minimize ---------- */
  function place(x: number, y: number) {
    const el = dialogRef.current;
    if (!el) return;
    const minX = 8;
    const maxX = Math.max(minX, innerWidth - el.offsetWidth - 8);
    const minY = 0;
    const maxY = Math.max(minY, innerHeight - el.offsetHeight - 8);
    el.style.left = `${Math.max(minX, Math.min(x, maxX))}px`;
    el.style.top = `${Math.max(minY, Math.min(y, maxY))}px`;
  }
  function defaultPlace(el: HTMLDialogElement) {
    const pane = document.querySelector('.byobu-right')?.getBoundingClientRect();
    const area = pane && pane.width > 0 && pane.height > 0
      ? {right: pane.right, bottom: pane.bottom}
      : {right: innerWidth, bottom: innerHeight};
    const w = el.offsetWidth || 360;
    const h = el.offsetHeight || 420;
    place(area.right - w - 12, area.bottom - h - 12);
  }
  function resetPlacement() {
    const el = dialogRef.current;
    if (!el) return;
    moved.current = false;
    defaultPlace(el);
  }
  useLayoutEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (!el.open) {
      try { el.show(); } catch { /* already open */ }
    }
    function fit() {
      const node = dialogRef.current;
      if (!node) return;
      if (innerWidth < 700) {
        moved.current = false;
        drag.current = null;
        node.style.removeProperty('left');
        node.style.removeProperty('top');
        return;
      }
      if (moved.current) place(node.offsetLeft, node.offsetTop);
      else defaultPlace(node);
    }
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    window.addEventListener('resize', fit);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', fit);
      try { el.close(); } catch { /* already closed */ }
    };
  }, []);
  useLayoutEffect(() => registerFloatingWindow(dialogRef.current), []);

  /* ---------- focus / keyboard ---------- */
  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    const target = el.querySelector<HTMLElement>('.look-card[aria-pressed="true"]:not([disabled])')
      ?? el.querySelector<HTMLElement>('[data-look-actor][aria-pressed="true"]:not([disabled])')
      ?? el.querySelector<HTMLElement>('button:not([disabled]), input:not([disabled])');
    if (!target) return;
    try { target.focus({preventScroll: true}); } catch { target.focus(); }
  }, []);

  function cancelPanel() {
    if (savingRefLocal.current || busy) return;
    setLookPreview(null);
    onClose('cancel');
  }
  const cancelLatest = useRef(cancelPanel);
  cancelLatest.current = cancelPanel;
  useEffect(() => {
    if (!cancelRef) return;
    const fn = () => cancelLatest.current();
    cancelRef.current = fn;
    return () => { if (cancelRef.current === fn) cancelRef.current = null; };
  }, [cancelRef]);
  useEffect(() => {
    if (!savingRef) return;
    savingRef.current = saving !== null;
    return () => { savingRef.current = false; };
  }, [savingRef, saving]);

  function panelKeyDown(e: React.KeyboardEvent<HTMLDialogElement>) {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cancelPanel();
      return;
    }
    if (e.key === 'Tab') {
      const el = dialogRef.current;
      if (!el) return;
      const items = Array.from(el.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
      )).filter(node => node.getClientRects().length > 0);
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !el.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !el.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    }
  }

  function gridKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.nativeEvent.isComposing) return;
    const cards = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('.look-card:not([disabled])'));
    const at = cards.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    const columns = Math.max(1, getComputedStyle(e.currentTarget).gridTemplateColumns.split(' ').filter(Boolean).length || 1);
    const next = nextGridIndex(at, cards.length, e.key, columns);
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation();
    cards[next]?.focus();
  }

  /* ---------- explicit save actions ---------- */
  async function persist(look: Look | null, mode: 'apply' | 'remove'): Promise<void> {
    if (savingRefLocal.current || busy) return;
    const store = useViewerStore.getState() as any;
    if (typeof store.saveLook !== 'function') {
      setError('表情・衣装の保存機能を利用できません。画面を読み込み直してください。');
      return;
    }
    const fresh = store.activeCartridge as CartridgeRecord | null;
    if (!fresh || fresh.id !== work.id) {
      setError('作品が切り替わったため保存を中止しました。');
      return;
    }
    const baseScript = fresh.card?.data?.extensions?.byobu;
    if (!baseScript) {
      setError('台本がありません。');
      return;
    }
    if (!activeActor || !actors.includes(activeActor)) {
      setError('指定した人物はこの行で舞台にいません。');
      return;
    }
    if (mode === 'remove' && !removeScope) return;
    const saveScope: LookScope = mode === 'remove' ? removeScope! : scope;
    setSaving(mode);
    setError('');
    try {
      await store.saveLook(index, activeActor, look, saveScope, structuredClone(baseScript));
      const notice = formatApplyNotice(actorName, index, mode === 'remove' ? null : look);
      useViewerStore.setState({notice});
      setLookPreview(null);
      onClose(mode === 'remove' ? 'removed' : 'applied');
    } catch (e) {
      setSaving(null);
      setError(errorText(e, mode === 'remove' ? '指定を解除できませんでした。' : '表情・衣装を適用できませんでした。'));
    }
  }
  function applyPending() {
    if (!pending || savingRefLocal.current) return;
    void persist(pending.look, 'apply');
  }
  function removeLayer() {
    if (!removeScope || savingRefLocal.current) return;
    void persist(null, 'remove');
  }

  /* ---------- render ---------- */
  const currentSummary = formatLook(currentLook);
  const layerSummary = layers.line && layers.forward
    ? 'この行だけの指定と、ここからの指定があります'
    : layers.line
      ? 'この行だけの指定があります'
      : layers.forward
        ? 'ここからの指定があります'
        : 'この行の指定はありません（前の指定または台本の表情）';
  const standardAsset = expressionTiles.find(option => option.expression === fallbackExpression())?.asset ?? '';
  const pendingSummary = pending ? formatLook(pending.look) : '';
  const scopeIdBase = `look-scope-${work.id}-${index}`.replace(/[^a-zA-Z0-9_-]/g, '_');

  const panel = (
    <dialog
      ref={dialogRef}
      className={`look-editor${minimized ? ' minimized' : ''}`}
      aria-label="表情・衣装"
      data-look-editor
      data-line={index}
      data-actor={activeActor}
      data-scope={scope}
      data-view={view}
      data-preview={pending ? 'true' : 'false'}
      data-saving={saving ?? 'false'}
      onCancel={e => {
        if (e.target !== e.currentTarget) return; // a file picker inside was cancelled
        e.preventDefault();
        cancelPanel();
      }}
      onKeyDown={panelKeyDown}
    >
      <header
        className="look-head"
        onPointerDown={e => {
          if (e.button !== 0 || !e.isPrimary || innerWidth < 700) return;
          if ((e.target as HTMLElement).closest('button')) return;
          const el = dialogRef.current;
          if (!el) return;
          const r = el.getBoundingClientRect();
          drag.current = {id: e.pointerId, x: e.clientX - r.left, y: e.clientY - r.top};
          try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* synthetic pointers */ }
        }}
        onPointerMove={e => {
          const d = drag.current;
          if (!d || d.id !== e.pointerId || innerWidth < 700) return;
          moved.current = true;
          place(e.clientX - d.x, e.clientY - d.y);
        }}
        onPointerUp={() => { drag.current = null; }}
        onPointerCancel={() => { drag.current = null; }}
        onLostPointerCapture={() => { drag.current = null; }}
      >
        <div className="look-title">
          <strong>表情・衣装</strong>{' '}
          <small data-look-line>{index + 1} / {Math.max(1, lineCount)} 行 ・ {actorName || '舞台上の人物なし'}</small>
        </div>
        <IconButton className="look-reset" icon="reset" label="位置を戻す" title="位置を戻す" onClick={resetPlacement} />
        <IconButton
          icon={minimized ? 'restore' : 'minimize'}
          label={minimized ? '元に戻す' : '最小化'}
          title={minimized ? '元に戻す' : '最小化'}
          aria-expanded={!minimized}
          onClick={() => setMinimized(v => !v)}
        />
        <IconButton
          icon="close"
          label="表情・衣装を閉じる"
          title="閉じる"
          disabled={saving !== null}
          onClick={cancelPanel}
        />
      </header>

      {!minimized && (
        <>
          <div className="look-body" data-look-body>
            <p className="look-current" data-look-current>
              <span>現在：<b data-look-current-value>{currentSummary}</b></span>
              <small data-look-layer={layers.line ? (layers.forward ? 'both' : 'line') : layers.forward ? 'forward' : 'none'}>{layerSummary}</small>
            </p>

            <section className="look-section" aria-label="人物">
              <span className="look-label">人物（この行の舞台上）</span>
              {actors.length > 0 ? (
                <div className="look-actors" role="group" aria-label="表情・衣装を変える人物">
                  {actors.map(id => (
                    <button
                      key={id}
                      type="button"
                      data-look-actor={id}
                      aria-pressed={id === activeActor}
                      disabled={busyLocal}
                      onClick={() => selectActor(id)}
                    >
                      {actorNameOf(cast, id)}
                      {id === speaker ? <small>話者</small> : null}
                    </button>
                  ))}
                </div>
              ) : (
                <p className="look-note" data-look-no-actors>この行で舞台にいる人物がいません。人物が登場する行で編集してください。</p>
              )}
            </section>

            {activeActor && (
              <>
                <div className="look-view-row">
                  <div className="look-view-toggle" role="group" aria-label="サムネイルの表示">
                    {LOOK_VIEWS.map(mode => (
                      <button
                        key={mode}
                        type="button"
                        data-look-view={mode}
                        aria-pressed={view === mode}
                        onClick={() => setView(mode)}
                      >
                        {lookViewLabel(mode)}
                      </button>
                    ))}
                  </div>
                  {speaker && speaker !== activeActor && speakerName ? (
                    <small className="look-note" data-look-speaker-note>話者：{speakerName}</small>
                  ) : null}
                </div>

                <section className="look-section" aria-label="表情">
                  <span className="look-label">表情</span>
                  {expressionTiles.length > 0 ? (
                    <div className="look-grid" role="group" aria-label="表情の候補" onKeyDown={gridKeyDown}>
                      {expressionTiles.map(dressed).map(option => {
                        const selected = (option.outfit ?? undefined) === effectiveOutfit && effectiveExpression === option.expression;
                        const label = expressionLabel(option.expression);
                        return (
                          <button
                            key={`${activeActor}:expression:${option.expression}`}
                            type="button"
                            className="look-card"
                            data-look-kind="expression"
                            data-look-option={option.expression}
                            data-asset={option.asset}
                            aria-pressed={selected}
                            disabled={saving !== null}
                            onClick={() => chooseExpression(option)}
                            title={`${actorName}・${label}（${option.asset}）`}
                          >
                            <span className="look-card-thumb">
                              <AssetImg name={option.asset} alt={`${actorName} ${label}`} className="look-thumb" showMissingBadge={false} />
                            </span>
                            <span className="look-card-label">{label}</span>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="look-note" data-look-no-expressions>選べる表情の差分がありません。</p>
                  )}
                </section>

                <section className="look-section" aria-label="衣装">
                  <span className="look-label">衣装</span>
                  {outfitTiles.length > 0 ? (
                    <>
                      <div className="look-grid look-grid-outfit" role="group" aria-label="衣装の候補" onKeyDown={gridKeyDown}>
                        <button
                          type="button"
                          className="look-card look-card-standard"
                          data-look-kind="standard"
                          data-look-outfit=""
                          data-asset={standardAsset}
                          aria-pressed={!effectiveOutfit}
                          disabled={saving !== null}
                          onClick={chooseStandardOutfit}
                          title={`${actorName}・標準（衣装なし）`}
                        >
                          <span className="look-card-thumb">
                            {standardAsset ? (
                              <AssetImg key={activeActor} name={standardAsset} alt={`${actorName} 標準`} className="look-thumb" showMissingBadge={false} />
                            ) : null}
                          </span>
                          <span className="look-card-label">標準</span>
                        </button>
                        {outfitTiles.map(option => {
                          const outfit = option.outfit ?? '';
                          const selected = effectiveOutfit === outfit;
                          return (
                            <button
                              key={`${activeActor}:outfit:${outfit}`}
                              type="button"
                              className="look-card look-card-outfit"
                              data-look-kind="outfit"
                              data-look-outfit={outfit}
                              data-asset={option.asset}
                              aria-pressed={selected}
                              disabled={saving !== null}
                              onClick={() => chooseOutfit(option)}
                              title={`${actorName}・衣装：${outfit}（${option.asset}）`}
                            >
                              <span className="look-card-thumb">
                                <AssetImg name={option.asset} alt={`${actorName} 衣装 ${outfit}`} className="look-thumb" showMissingBadge={false} />
                              </span>
                              <span className="look-card-label">{outfit}</span>
                            </button>
                          );
                        })}
                      </div>
                      {missingOutfits.length > 0 && (
                        <small className="look-note" data-look-outfit-missing>
                          使えない衣装：{missingOutfits.map(option => option.outfit).join('、')}（素材が見つかりません）
                        </small>
                      )}
                      <small className="look-note" data-look-outfit-note>衣装を選ぶと衣装の立ち絵が優先されます。表情を選ぶと、その衣装用の差分があれば衣装のまま、なければ衣装なしの表情に戻ります。</small>
                    </>
                  ) : (
                    <>
                      <p className="look-note" data-look-outfit-absent>{outfitNote}</p>
                      {missingOutfits.length > 0 && (
                        <small className="look-note" data-look-outfit-missing>
                          使えない衣装：{missingOutfits.map(option => option.outfit).join('、')}（素材が見つかりません）
                        </small>
                      )}
                    </>
                  )}
                </section>

                <section className="look-section" aria-label="適用範囲">
                  <span className="look-label">適用範囲</span>
                  <div className="look-scopes" role="radiogroup" aria-label="適用範囲">
                    {(['line', 'forward'] as const).map(mode => (
                      <label key={mode}>
                        <input
                          type="radio"
                          name={scopeIdBase}
                          value={mode}
                          checked={scope === mode}
                          disabled={busyLocal}
                          data-look-scope={mode}
                          onChange={() => changeScope(mode)}
                        />
                        <span>{lookScopeLabel(mode)}</span>
                      </label>
                    ))}
                  </div>
                  <small className="look-note" data-look-scope-note>{lookScopeNote(scope)}</small>
                </section>

              </>
            )}
          </div>

          <footer className="look-actions">
            {pending && (
              <p className="look-pending" data-look-pending role="status">
                <span>プレビュー中：<b data-look-pending-value>{pendingSummary}</b></span>
                <small>まだ保存されていません。適用するまで台本には反映されません。</small>
              </p>
            )}
            {error && <div role="alert" className="look-error" data-look-error>{error}</div>}
            <div className="look-action-row">
              <button
                type="button"
                className="primary"
                data-look-apply
                disabled={!pending || busyLocal || !actors.includes(activeActor)}
                onClick={applyPending}
              >
                {saving === 'apply' ? '適用中…' : '適用'}
              </button>
              {hasExistingLayer && (
                <button
                  type="button"
                  data-look-remove
                  data-look-remove-scope={removeScope ?? ''}
                  disabled={busyLocal || !activeActor}
                  title={removeScope === 'forward'
                    ? 'この行の「ここから次の指定まで」の指定を解除します'
                    : 'この行の「この行だけ」の指定を解除します'}
                  onClick={removeLayer}
                >
                  {saving === 'remove' ? '解除中…' : '指定を解除'}
                </button>
              )}
              <button type="button" data-look-cancel disabled={saving !== null} onClick={cancelPanel}>キャンセル</button>
            </div>
          </footer>
        </>
      )}
    </dialog>
  );

  return typeof document === 'undefined' ? panel : createPortal(panel, document.body);
}
