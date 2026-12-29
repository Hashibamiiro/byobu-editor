/**
 * 台本「登退場」compact cue editor.
 *
 * Opened from ScriptEditor for one line. Edits entrance / exit / same-slot
 * replacement at the start (existing line.enter/exit/replace) or end
 * (line.afterCast) of the line. Every valid draft previews on the real stage
 * through setCastPreview; nothing is persisted until 適用 or 指定を解除.
 * The panel is non-modal, draggable on PC and minimized everywhere so the
 * stage stays visible. Cancel / Escape / unmount always clear the preview.
 */
import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {IconButton} from '../IconControls';
import {registerFloatingWindow} from '../floatingStack';
import {castIds} from '../../core/castCue';
import type {CastTiming} from '../../core/castCue';
import {
  CAST_ANIM_DEFAULT_MS,
  CAST_ANIM_KINDS,
  CAST_ANIM_LABELS,
  CAST_ANIM_MAX_MS,
  CAST_ANIM_MIN_MS,
  CAST_EXIT_ANIM_LABELS,
} from '../../core/castAnim';
import type {CastAnimKind, CastAnimSpec} from '../../core/castAnim';
import {setCastPreview} from '../../store/castPreview';
import {useViewerStore} from '../../store/useViewerStore';
import type {CartridgeRecord} from '../../types/storage';
import type {OffstageSpeakerWarning} from '../../core/structurePlan';
import {
  offstageWarningHeading,
  offstageWarningItemLabel,
  offstageWarningSummary,
} from './offstageWarningModel';
import {
  DEFAULT_TIMING,
  applyState,
  cleanCue,
  clearState,
  combineMoveExitSuggestions,
  cueFromLine,
  emptyCue,
  enterOptionState,
  exitOptionState,
  formatCastNotice,
  formatCue,
  formatOffstageInlineSummary,
  lineHasOtherTiming,
  otherTiming,
  realCastIds,
  replaceSourceOptions,
  setEnterAnim,
  setExitAnim,
  setReplaceAnim,
  timingLabel,
  timingNote,
} from './castEditorModel';
import type {CastCueSuggestion, EditableCastCue} from './castEditorModel';
import '../castEditor.css';

export type CastEditorResult = 'cancel' | 'applied' | 'cleared';

type Props = {
  work: CartridgeRecord;
  script: any;
  index: number;
  lineCount: number;
  busy?: boolean;
  /** Lets ScriptEditor's Escape/close guards call the panel's own cancel. */
  cancelRef?: React.MutableRefObject<(() => void) | null>;
  /** True while saveCastCue is in flight, so the parent never unmounts mid-save. */
  savingRef?: React.MutableRefObject<boolean>;
  onClose: (result: CastEditorResult) => void;
};

function errorText(e: unknown, fallback: string): string {
  return e instanceof Error && e.message ? e.message : fallback;
}

function actorName(cast: Record<string, any> | undefined, id: string): string {
  const name = cast?.[id]?.name;
  return typeof name === 'string' && name.trim() ? name : id;
}

function CastOffstageList({
  warnings,
  actionLabel,
}: {
  warnings: OffstageSpeakerWarning[];
  actionLabel: string;
}) {
  if (!warnings.length) return null;
  return (
    <section
      className="script-offstage"
      data-offstage-warning
      data-count={warnings.length}
      data-lines={warnings.map(w => w.afterLine).join(',')}
      role="group"
      aria-label="舞台にいない話者の確認"
    >
      <strong data-offstage-heading>{offstageWarningHeading(warnings.length)}</strong>
      <p data-offstage-lead>
        {actionLabel}、次の行は話者が舞台にいない状態になります。台詞と音声（埋込音声・保存テイク・メモ）は削除されません。舞台裏からの発話として意図している場合だけ、下のチェックで許可してください。
      </p>
      <ul className="script-offstage-list">
        {warnings.map(warning => (
          <li
            key={warning.lineId || `${warning.speaker}:${warning.afterLine}`}
            data-offstage-item
            data-line={warning.afterLine}
            data-before-line={warning.beforeLine ?? ''}
            data-line-id={warning.lineId}
            data-speaker={warning.speaker}
            data-voice={warning.hasVoice ? 'true' : 'false'}
          >
            <span data-offstage-item-label>{offstageWarningItemLabel(warning)}</span>
            {warning.hasVoice && (
              <small data-offstage-voice>この行の音声は残ります（再生・書き出しの参照は維持）。</small>
            )}
          </li>
        ))}
      </ul>
      <small data-offstage-summary>{offstageWarningSummary(warnings)}</small>
    </section>
  );
}

function AnimControlRow({
  label,
  mode,
  spec,
  disabled,
  dataKey,
  onChange,
}: {
  label: string;
  mode: 'enter' | 'exit';
  spec: CastAnimSpec | undefined;
  disabled: boolean;
  dataKey: string;
  onChange: (next: CastAnimSpec | undefined) => void;
}) {
  const labels = mode === 'exit' ? CAST_EXIT_ANIM_LABELS : CAST_ANIM_LABELS;
  const kindValue = spec?.kind ?? '';
  const showMs = !!spec && spec.kind !== 'none';
  const msValue = spec?.ms ?? CAST_ANIM_DEFAULT_MS;
  const [draftMs, setDraftMs] = useState<string>(() => String(msValue));

  useEffect(() => {
    setDraftMs(String(msValue));
  }, [msValue, kindValue]);

  const commitMs = (raw: string) => {
    if (!spec || spec.kind === 'none') return;
    const trimmed = raw.trim();
    if (!trimmed) {
      setDraftMs(String(msValue));
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      setDraftMs(String(msValue));
      return;
    }
    const clamped = Math.max(CAST_ANIM_MIN_MS, Math.min(CAST_ANIM_MAX_MS, Math.round(parsed)));
    setDraftMs(String(clamped));
    if (clamped !== msValue) {
      onChange({kind: spec.kind, ms: clamped});
    }
  };

  return (
    <div className="cast-anim-row" data-cast-anim-row={dataKey}>
      <span className="cast-anim-label">{label}</span>
      <select
        className="cast-anim-kind"
        data-cast-anim-kind={dataKey}
        aria-label={label}
        disabled={disabled}
        value={kindValue}
        onChange={e => {
          const v = e.target.value;
          if (!v) {
            onChange(undefined);
          } else if (v === 'none') {
            onChange({kind: 'none'});
          } else {
            const nextKind = v as CastAnimKind;
            onChange(spec?.ms !== undefined ? {kind: nextKind, ms: spec.ms} : {kind: nextKind});
          }
        }}
      >
        <option value="">既定（変更なし）</option>
        {CAST_ANIM_KINDS.map(kind => (
          <option key={kind} value={kind}>{labels[kind]}</option>
        ))}
      </select>
      {showMs && (
        <label className="cast-anim-ms-wrap">
          <input
            type="number"
            className="cast-anim-ms"
            data-cast-anim-ms={dataKey}
            aria-label={`${label}の時間（ミリ秒）`}
            min={CAST_ANIM_MIN_MS}
            max={CAST_ANIM_MAX_MS}
            step={50}
            disabled={disabled}
            value={draftMs}
            onChange={e => {
              const raw = e.target.value;
              setDraftMs(raw);
              if (!spec || spec.kind === 'none') return;
              const trimmed = raw.trim();
              if (!trimmed || !/^\d+$/.test(trimmed)) return;
              const parsed = Number(trimmed);
              if (Number.isInteger(parsed) && parsed >= CAST_ANIM_MIN_MS && parsed <= CAST_ANIM_MAX_MS) {
                onChange({kind: spec.kind, ms: parsed});
              }
            }}
            onBlur={() => commitMs(draftMs)}
            onKeyDown={e => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Enter') {
                e.preventDefault();
                commitMs(draftMs);
              } else if (e.key === 'Escape') {
                if (draftMs !== String(msValue)) {
                  e.preventDefault();
                  e.stopPropagation();
                  setDraftMs(String(msValue));
                }
              }
            }}
          />
          <span>ms</span>
        </label>
      )}
    </div>
  );
}

export function CastEditor({work, script, index, lineCount, busy, cancelRef, savingRef, onClose}: Props) {
  const cast: Record<string, any> = script?.cast ?? {};
  const line = Array.isArray(script?.lines) ? script.lines[index] : undefined;
  const castMembers = useMemo(() => realCastIds(script), [script]);

  const [timing, setTiming] = useState<CastTiming>(DEFAULT_TIMING);
  const [cue, setCue] = useState<EditableCastCue>(() => cueFromLine(Array.isArray(script?.lines) ? script.lines[index] : undefined, DEFAULT_TIMING));
  const [allowOffstage, setAllowOffstage] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [clearAllowOffstage, setClearAllowOffstage] = useState(false);
  const [pendingSuggestion, setPendingSuggestion] = useState<CastCueSuggestion | null>(null);
  const [suggestionAllowOffstage, setSuggestionAllowOffstage] = useState(false);
  const [selectedMoveIds, setSelectedMoveIds] = useState<string[]>([]);
  const [batchAllowOffstage, setBatchAllowOffstage] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [saving, setSaving] = useState<'apply' | 'clear' | 'suggestion' | null>(null);
  const [error, setError] = useState('');

  const dialogRef = useRef<HTMLDialogElement>(null);
  const drag = useRef<{id: number; x: number; y: number} | null>(null);
  const moved = useRef(false);
  const savingRefLocal = useRef(false);
  savingRefLocal.current = saving !== null;
  const busyLocal = !!(busy || saving !== null);

  const apply = useMemo(
    () => applyState({script, index, timing, cue, allowOffstage, saving: saving !== null, busy}),
    [script, index, timing, cue, allowOffstage, saving, busy],
  );
  const clear = useMemo(
    () => clearState({script, index, timing, allowOffstage: clearAllowOffstage, saving: saving !== null, busy}),
    [script, index, timing, clearAllowOffstage, saving, busy],
  );

  const enterOptions = useMemo(
    () => castMembers.map(id => enterOptionState(script, index, timing, cue, id)),
    [castMembers, script, index, timing, cue],
  );
  const exitOptions = useMemo(
    () => castMembers.map(id => exitOptionState(script, index, timing, cue, id)),
    [castMembers, script, index, timing, cue],
  );
  const replaceRows = useMemo(
    () => replaceSourceOptions(script, index, timing, cue),
    [script, index, timing, cue],
  );

  const selectedMoveSuggestions = useMemo(() => {
    if (!selectedMoveIds.length) return [];
    const idSet = new Set(selectedMoveIds);
    const picked: CastCueSuggestion[] = [];
    for (const opt of exitOptions) {
      if (opt.suggestion?.kind === 'move-exit' && idSet.has(opt.suggestion.id)) {
        picked.push(opt.suggestion);
      }
    }
    return picked;
  }, [exitOptions, selectedMoveIds]);

  const batchMovePlan = useMemo(
    () => combineMoveExitSuggestions(script, index, timing, cue, selectedMoveSuggestions),
    [script, index, timing, cue, selectedMoveSuggestions],
  );

  const speaker = typeof line?.speaker === 'string' ? line.speaker : '';
  const speakerName = speaker ? actorName(cast, speaker) : '';
  const savedSummary = formatCue(apply.saved, cast);
  const hasSaved = !emptyCue(clear.saved);
  const canOpenClear = hasSaved && !clear.error && !busyLocal;
  const previewScript = pendingSuggestion
    ? pendingSuggestion.nextScript
    : batchMovePlan?.ok && batchMovePlan.nextScript
      ? batchMovePlan.nextScript
      : apply.next;
  const previewIds = useMemo(() => {
    if (!previewScript) return [];
    try {
      return castIds(previewScript, index, timing === 'end' ? 'end' : 'start');
    } catch {
      return [];
    }
  }, [previewScript, index, timing]);

  /* ---------- live preview: never writes to the persisted script ---------- */
  useEffect(() => {
    if (pendingSuggestion) {
      setCastPreview({
        owner: work.id,
        index: pendingSuggestion.targetIndex,
        script: pendingSuggestion.nextScript,
        timing: pendingSuggestion.targetTiming,
      });
      return;
    }
    if (batchMovePlan?.ok && batchMovePlan.nextScript) {
      setCastPreview({
        owner: work.id,
        index: batchMovePlan.targetIndex,
        script: batchMovePlan.nextScript,
        timing: batchMovePlan.targetTiming,
      });
      return;
    }
    if (!apply.next) {
      setCastPreview(null);
      return;
    }
    setCastPreview({owner: work.id, index, script: apply.next, timing});
  }, [pendingSuggestion, batchMovePlan, apply.next, timing, index, work.id]);

  // Unmount (close, line switch, cartridge switch, ScriptEditor close) always clears the preview.
  useEffect(() => () => { setCastPreview(null); }, []);

  /* ---------- dialog placement / drag / minimize ---------- */
  function place(x: number, y: number) {
    const el = dialogRef.current;
    if (!el) return;
    const minX = 8;
    const maxX = Math.max(minX, innerWidth - el.offsetWidth - 8);
    const minY = 8;
    const maxY = Math.max(minY, innerHeight - el.offsetHeight - 8);
    el.style.left = `${Math.max(minX, Math.min(x, maxX))}px`;
    el.style.top = `${Math.max(minY, Math.min(y, maxY))}px`;
  }
  function defaultPlace(el: HTMLDialogElement) {
    const pane = document.querySelector('.byobu-right')?.getBoundingClientRect();
    const area = pane && pane.width > 0 && pane.height > 0
      ? {right: pane.right, bottom: pane.bottom}
      : {right: innerWidth, bottom: innerHeight};
    const w = el.offsetWidth || 380;
    const h = el.offsetHeight || 460;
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
    const target = el.querySelector<HTMLElement>('input[data-cast-timing]:checked')
      ?? el.querySelector<HTMLElement>('[data-cast-timing]:not([disabled])')
      ?? el.querySelector<HTMLElement>('button:not([disabled]), input:not([disabled])');
    if (!target) return;
    try { target.focus({preventScroll: true}); } catch { target.focus(); }
  }, []);

  function cancelPanel() {
    if (savingRefLocal.current || busy) return;
    setCastPreview(null);
    onClose('cancel');
  }
  function closeClearConfirm() {
    if (saving === 'clear') return;
    setClearing(false);
    setClearAllowOffstage(false);
    setError('');
  }
  function openSuggestionConfirm(suggestion: CastCueSuggestion) {
    if (savingRefLocal.current || busy) return;
    setClearing(false);
    setClearAllowOffstage(false);
    setSelectedMoveIds([]);
    setBatchAllowOffstage(false);
    setPendingSuggestion(suggestion);
    setSuggestionAllowOffstage(false);
    setError('');
  }
  function closeSuggestionConfirm() {
    if (saving === 'suggestion') return;
    setPendingSuggestion(null);
    setSuggestionAllowOffstage(false);
    setError('');
  }
  function toggleMoveExitSuggestion(suggestion: CastCueSuggestion) {
    if (savingRefLocal.current || busy) return;
    setClearing(false);
    setClearAllowOffstage(false);
    setPendingSuggestion(null);
    setSuggestionAllowOffstage(false);
    setBatchAllowOffstage(false);
    setError('');
    setSelectedMoveIds(prev => (
      prev.includes(suggestion.id)
        ? prev.filter(id => id !== suggestion.id)
        : [...prev, suggestion.id]
    ));
  }
  function clearMoveExitSelection() {
    if (saving === 'suggestion') return;
    setSelectedMoveIds([]);
    setBatchAllowOffstage(false);
    setError('');
  }
  // Escape from ScriptEditor's window-level handler: close only the active
  // confirmation first, otherwise cancel the panel and its preview.
  const cancelLatest = useRef(cancelPanel);
  cancelLatest.current = cancelPanel;
  const escapeLatest = useRef<() => void>(() => {});
  escapeLatest.current = () => {
    if (savingRefLocal.current || busy) return;
    if (pendingSuggestion) closeSuggestionConfirm();
    else if (batchMovePlan) clearMoveExitSelection();
    else if (clearing) closeClearConfirm();
    else cancelLatest.current();
  };
  useEffect(() => {
    if (!cancelRef) return;
    const fn = () => escapeLatest.current();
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
      if (savingRefLocal.current) return;
      if (pendingSuggestion) closeSuggestionConfirm();
      else if (batchMovePlan) clearMoveExitSelection();
      else if (clearing) closeClearConfirm();
      else cancelPanel();
      return;
    }
    if (e.key === 'Tab') {
      const el = dialogRef.current;
      if (!el) return;
      const scope = pendingSuggestion
        ? (el.querySelector<HTMLElement>('[data-cast-suggestion-confirm-box]') ?? el)
        : clearing
          ? (el.querySelector<HTMLElement>('[data-cast-clear-confirm-box]') ?? el)
          : el;
      const items = Array.from(scope.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
      )).filter(node => node.getClientRects().length > 0);
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !scope.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !scope.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    }
  }

  /* ---------- draft edits ---------- */
  function changeCue(nextCue: EditableCastCue) {
    setCue(cleanCue(nextCue));
    setAllowOffstage(false);
    setPendingSuggestion(null);
    setSuggestionAllowOffstage(false);
    setSelectedMoveIds([]);
    setBatchAllowOffstage(false);
    setError('');
  }
  function changeTiming(next: CastTiming) {
    if (busyLocal || next === timing) return;
    setTiming(next);
    setCue(cueFromLine(line, next));
    setAllowOffstage(false);
    setClearing(false);
    setClearAllowOffstage(false);
    setPendingSuggestion(null);
    setSuggestionAllowOffstage(false);
    setSelectedMoveIds([]);
    setBatchAllowOffstage(false);
    setError('');
  }
  function toggleEnter(option: ReturnType<typeof enterOptionState>) {
    if (busyLocal || option.disabled) return;
    changeCue(option.nextCue);
  }
  function toggleExit(option: ReturnType<typeof exitOptionState>) {
    if (busyLocal || option.disabled) return;
    changeCue(option.nextCue);
  }
  function chooseReplace(from: string, to: string) {
    if (busyLocal) return;
    const row = replaceRows.find(r => r.from === from);
    const option = row?.targets.find(t => t.to === to);
    if (!option || option.current) return;
    if (option.disabled) return;
    changeCue(option.nextCue);
  }
  function openClearConfirm() {
    if (savingRefLocal.current || busy || !canOpenClear) return;
    setSelectedMoveIds([]);
    setBatchAllowOffstage(false);
    setPendingSuggestion(null);
    setSuggestionAllowOffstage(false);
    setClearing(true);
    setClearAllowOffstage(false);
    setError('');
  }
  function applyDraft() {
    if (apply.disabled || savingRefLocal.current) return;
    void persistCue('apply');
  }
  function confirmClear() {
    if (clear.disabled || savingRefLocal.current) return;
    void persistCue('clear');
  }

  /* ---------- explicit save actions ---------- */
  const persistCue = useCallback(async (mode: 'apply' | 'clear'): Promise<void> => {
    if (savingRefLocal.current || busy) return;
    const store = useViewerStore.getState() as any;
    if (typeof store.saveCastCue !== 'function') {
      setError('登退場の保存機能を利用できません。画面を読み込み直してください。');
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
    const targetCue: EditableCastCue = mode === 'clear' ? {} : cleanCue(cue);
    const allowOff = mode === 'clear' ? clearAllowOffstage : allowOffstage;
    setSaving(mode);
    setError('');
    try {
      await store.saveCastCue(
        index,
        timing,
        targetCue,
        structuredClone(baseScript),
        allowOff,
      );
      useViewerStore.setState({notice: formatCastNotice(index, timing, mode === 'clear')});
      setCastPreview(null);
      onClose(mode === 'clear' ? 'cleared' : 'applied');
    } catch (e) {
      setSaving(null);
      setError(errorText(e, mode === 'clear' ? '登退場の指定を解除できませんでした。' : '登退場の指定を適用できませんでした。'));
    }
  }, [busy, work.id, index, timing, cue, allowOffstage, clearAllowOffstage, onClose]);

  const confirmSuggestion = useCallback(async (): Promise<void> => {
    if (!pendingSuggestion || savingRefLocal.current || busy) return;
    if (pendingSuggestion.warnings.length > 0 && !suggestionAllowOffstage) return;
    const store = useViewerStore.getState() as any;
    if (typeof store.saveCastCuesBatch !== 'function') {
      setError('登退場の保存機能を利用できません。画面を読み込み直してください。');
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
    setSaving('suggestion');
    setError('');
    try {
      await store.saveCastCuesBatch(
        pendingSuggestion.steps,
        structuredClone(baseScript),
        suggestionAllowOffstage,
      );
      useViewerStore.setState({notice: `${pendingSuggestion.label}を適用しました。`});
      setCastPreview(null);
      onClose('applied');
    } catch (e) {
      setSaving(null);
      setError(errorText(e, '提案内容を適用できませんでした。'));
    }
  }, [pendingSuggestion, busy, work.id, suggestionAllowOffstage, onClose]);

  const confirmBatchMove = useCallback(async (): Promise<void> => {
    if (!batchMovePlan || !batchMovePlan.ok || savingRefLocal.current || busy) return;
    if (batchMovePlan.warnings.length > 0 && !batchAllowOffstage) return;
    const store = useViewerStore.getState() as any;
    if (typeof store.saveCastCuesBatch !== 'function') {
      setError('登退場の保存機能を利用できません。画面を読み込み直してください。');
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
    setSaving('suggestion');
    setError('');
    try {
      await store.saveCastCuesBatch(
        batchMovePlan.steps,
        structuredClone(baseScript),
        batchAllowOffstage,
      );
      useViewerStore.setState({notice: `${batchMovePlan.label}を適用しました。`});
      setCastPreview(null);
      onClose('applied');
    } catch (e) {
      setSaving(null);
      setError(errorText(e, '選択した退場の移動を適用できませんでした。'));
    }
  }, [batchMovePlan, busy, work.id, batchAllowOffstage, onClose]);

  /* ---------- render ---------- */
  const other = otherTiming(timing);
  const otherNote = lineHasOtherTiming(line, timing)
    ? `${timingLabel(other)}にも指定があります（このタイミングの編集では変更されません）。`
    : timingNote(timing);
  const previewNames = previewIds.map(id => actorName(cast, id));
  const dirty = apply.changed;
  const draftReason = !clearing && apply.disabled && !error && apply.error === '' && apply.reason
    ? apply.reason
    : '';
  const previewLabel = apply.error
    ? 'この指定はプレビューできません'
    : apply.changed
      ? `プレビュー中（${timingLabel(timing)}）`
      : `保存済みの指定を表示中（${timingLabel(timing)}）`;
  const timingName = `cast-timing-${work.id}-${index}`.replace(/[^a-zA-Z0-9_-]/g, '_');

  const panel = (
    <dialog
      ref={dialogRef}
      className={`cast-editor${minimized ? ' minimized' : ''}`}
      aria-label="登退場"
      data-cast-editor
      data-line={index}
      data-timing={timing}
      data-dirty={dirty ? 'true' : 'false'}
      data-preview={apply.next && !apply.error ? 'true' : 'false'}
      data-saving={saving ?? 'false'}
      data-minimized={minimized ? 'true' : 'false'}
      data-clearing={clearing ? 'true' : 'false'}
      data-suggesting={pendingSuggestion || batchMovePlan ? 'true' : 'false'}
      onCancel={e => {
        if (e.target !== e.currentTarget) return; // a file picker inside was cancelled
        e.preventDefault();
        if (savingRefLocal.current) return;
        if (pendingSuggestion) closeSuggestionConfirm();
        else if (batchMovePlan) clearMoveExitSelection();
        else if (clearing) closeClearConfirm();
        else cancelPanel();
      }}
      onKeyDown={panelKeyDown}
    >
      <header
        className="cast-head"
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
        <div className="cast-title">
          <strong>登退場</strong>{' '}
          <small data-cast-line>{index + 1} / {Math.max(1, lineCount)} 行 ・ {speakerName || '話者なし'}</small>
        </div>
        <IconButton className="cast-reset" icon="reset" label="位置を戻す" title="位置を戻す" onClick={resetPlacement} />
        <IconButton
          icon={minimized ? 'restore' : 'minimize'}
          label={minimized ? '元に戻す' : '最小化'}
          title={minimized ? '元に戻す' : '最小化'}
          aria-expanded={!minimized}
          onClick={() => setMinimized(v => !v)}
        />
        <IconButton
          icon="close"
          label="登退場を閉じる"
          title="閉じる"
          disabled={saving !== null}
          onClick={cancelPanel}
        />
      </header>

      {!minimized && (
        <>
          <div className="cast-body" data-cast-body>
            <p className="cast-current" data-cast-current>
              <span>現在の{timingLabel(timing)}：<b data-cast-current-value>{savedSummary}</b></span>
              <small data-cast-current-note>{otherNote}</small>
            </p>

            <section className="cast-section" aria-label="適用タイミング">
              <span className="cast-label">タイミング</span>
              <div className="cast-timings" role="radiogroup" aria-label="登退場を反映するタイミング">
                {(['start', 'end'] as const).map(mode => (
                  <label key={mode}>
                    <input
                      type="radio"
                      name={timingName}
                      value={mode}
                      checked={timing === mode}
                      disabled={busyLocal}
                      data-cast-timing={mode}
                      onChange={() => changeTiming(mode)}
                    />
                    <span>{mode === 'start' ? '開始時（この行の前）' : '終了時（この行の後）'}</span>
                  </label>
                ))}
              </div>
              <small className="cast-note" data-cast-timing-note>{timingNote(timing)}</small>
            </section>

            <section className="cast-section" aria-label="登場">
              <span className="cast-label">登場</span>
              <div className="cast-chips" role="group" aria-label="登場させる人物">
                {enterOptions.map(option => (
                  <button
                    key={option.id}
                    type="button"
                    data-cast-enter={option.id}
                    data-reason={option.disabled ? option.reason : undefined}
                    aria-pressed={option.selected}
                    disabled={busyLocal || option.disabled}
                    title={option.disabled ? option.reason : `${option.name}を${option.selected ? '登場取り消し' : '登場'}`}
                    onClick={() => toggleEnter(option)}
                  >
                    {option.name}
                  </button>
                ))}
              </div>
              {enterOptions.some(o => o.disabled && o.reason) && (
                <ul className="cast-disabled-reasons" data-cast-enter-reasons>
                  {enterOptions.filter(o => o.disabled && o.reason).map(option => (
                    <li key={option.id} data-cast-disabled-reason={`enter:${option.id}`}>
                      <span><b>{option.name}</b>：{option.reason}</span>
                    </li>
                  ))}
                </ul>
              )}
              {(cue.enter?.length ?? 0) > 0 && (
                <AnimControlRow
                  label="登場の見せ方"
                  mode="enter"
                  spec={cue.enterAnim}
                  disabled={busyLocal}
                  dataKey="enter"
                  onChange={spec => changeCue(setEnterAnim(cue, spec))}
                />
              )}
            </section>

            <section className="cast-section" aria-label="退場">
              <span className="cast-label">退場</span>
              <div className="cast-chips" role="group" aria-label="退場させる人物">
                {exitOptions.map(option => (
                  <button
                    key={option.id}
                    type="button"
                    data-cast-exit={option.id}
                    data-reason={option.disabled ? option.reason : undefined}
                    aria-pressed={option.selected}
                    disabled={busyLocal || option.disabled}
                    title={option.disabled ? option.reason : `${option.name}を${option.selected ? '退場取り消し' : '退場'}`}
                    onClick={() => toggleExit(option)}
                  >
                    {option.name}
                  </button>
                ))}
              </div>
              {exitOptions.some(o => o.disabled && o.reason) && (
                <ul className="cast-disabled-reasons" data-cast-exit-reasons>
                  {exitOptions.filter(o => o.disabled && o.reason).map(option => {
                    const isMoveSelected = !!option.suggestion && selectedMoveIds.includes(option.suggestion.id);
                    return (
                      <li key={option.id} data-cast-disabled-reason={`exit:${option.id}`}>
                        <span><b>{option.name}</b>：{option.reason}</span>
                        {option.suggestion && (
                          <button
                            type="button"
                            className="cast-suggest-btn cast-suggest-toggle"
                            data-cast-suggestion={option.suggestion.id}
                            data-cast-move-toggle={option.id}
                            aria-pressed={isMoveSelected}
                            disabled={busyLocal}
                            onClick={() => toggleMoveExitSuggestion(option.suggestion!)}
                          >
                            {isMoveSelected ? `✓ ${option.suggestion.label}` : option.suggestion.label}
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
              {(cue.exit?.length ?? 0) > 0 && (
                <AnimControlRow
                  label="退場の見せ方"
                  mode="exit"
                  spec={cue.exitAnim}
                  disabled={busyLocal}
                  dataKey="exit"
                  onChange={spec => changeCue(setExitAnim(cue, spec))}
                />
              )}
            </section>

            <section className="cast-section" aria-label="交代">
              <span className="cast-label">交代（同じ枠どうし）</span>
              {replaceRows.length === 0 ? (
                <p className="cast-note" data-cast-replace-none>
                  同じ枠に交代できる人物がいません。交代は同じ枠の登場人物が舞台にいるときだけ指定できます。
                </p>
              ) : (
                <div className="cast-replace-list">
                  {replaceRows.map(row => {
                    const disabledTargets = row.targets.filter(t => !t.current && t.disabled && t.reason);
                    return (
                      <div key={row.from} className="cast-replace-group">
                        <label className="cast-replace-row" data-cast-replace-row={row.from}>
                          <span className="cast-replace-from">{row.name}と交代</span>
                          <select
                            data-cast-replace={row.from}
                            aria-label={`${row.name}の交代先`}
                            disabled={busyLocal}
                            value={row.target}
                            onChange={e => chooseReplace(row.from, e.target.value)}
                          >
                            {row.targets.map(target => (
                              <option
                                key={target.to || 'none'}
                                value={target.to}
                                disabled={!target.current && target.disabled}
                                title={!target.current && target.disabled ? target.reason : undefined}
                              >
                                {target.to === '' ? '交代なし' : target.toName}
                              </option>
                            ))}
                          </select>
                        </label>
                        {disabledTargets.length > 0 && (
                          <ul className="cast-disabled-reasons" data-cast-replace-reasons={row.from}>
                            {disabledTargets.map(target => (
                              <li key={target.to || 'none'} data-cast-disabled-reason={`replace:${row.from}->${target.to}`}>
                                <span><b>{row.name}→{target.toName}</b>：{target.reason}</span>
                                {target.suggestion && (
                                  <button
                                    type="button"
                                    className="cast-suggest-btn"
                                    data-cast-suggestion={target.suggestion.id}
                                    disabled={busyLocal}
                                    onClick={() => openSuggestionConfirm(target.suggestion!)}
                                  >
                                    {target.suggestion.label}
                                  </button>
                                )}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
              <small className="cast-note">交代は同じ枠にいる舞台上の人物を、同じ枠の舞台外の人物へ入れ替えます。</small>
              {cue.replace && Object.keys(cue.replace).length > 0 && (
                <div className="cast-anim-group" data-cast-anim-group="replace">
                  <span className="cast-anim-heading">交代の見せ方</span>
                  <AnimControlRow
                    label="出る人（退場）"
                    mode="exit"
                    spec={cue.replaceAnim?.out}
                    disabled={busyLocal}
                    dataKey="replace-out"
                    onChange={spec => changeCue(setReplaceAnim(cue, 'out', spec))}
                  />
                  <AnimControlRow
                    label="入る人（登場）"
                    mode="enter"
                    spec={cue.replaceAnim?.in}
                    disabled={busyLocal}
                    dataKey="replace-in"
                    onChange={spec => changeCue(setReplaceAnim(cue, 'in', spec))}
                  />
                </div>
              )}
            </section>

            <section
              className="cast-preview-info"
              data-cast-preview-info
              data-valid={apply.error ? 'false' : 'true'}
              aria-label="舞台プレビュー"
            >
              <strong>{previewLabel}</strong>
              {apply.error ? (
                <p role="alert" className="cast-error" data-cast-invalid>{apply.error}</p>
              ) : (
                <>
                  <p data-cast-preview-cast data-ids={previewIds.join(',')}>
                    舞台にいる人物：<b>{previewNames.length ? previewNames.join('、') : 'なし'}</b>
                  </p>
                  <small>まだ保存されていません。適用するまで台本には反映されません。舞台は実際の表示で確認できます。</small>
                </>
              )}
            </section>
          </div>

          <footer className="cast-actions" data-cast-footer>
            {pendingSuggestion ? (
              <section
                className="cast-suggestion-confirm"
                role="alertdialog"
                aria-modal="false"
                aria-label={pendingSuggestion.label}
                data-cast-suggestion-confirm-box
              >
                <strong>{pendingSuggestion.label}</strong>
                <p data-cast-suggestion-summary>{pendingSuggestion.summary}</p>
                <ul className="cast-suggestion-steps" data-cast-suggestion-steps>
                  {pendingSuggestion.steps.map(step => (
                    <li key={`${step.index}:${step.timing}`}>
                      {step.index + 1}行目（{timingLabel(step.timing)}）：<b>{formatCue(step.cue, cast)}</b>
                    </li>
                  ))}
                </ul>
                <CastOffstageList
                  warnings={pendingSuggestion.warnings}
                  actionLabel="変更後"
                />
                {pendingSuggestion.warnings.length > 0 && (
                  <div className="cast-inline-offstage" data-cast-inline-offstage="suggestion" role="group" aria-label="舞台外発話の許可">
                    <p className="cast-inline-offstage-msg">{formatOffstageInlineSummary(pendingSuggestion.warnings)}</p>
                    <label className="cast-inline-offstage-optin">
                      <input
                        type="checkbox"
                        data-cast-inline-offstage-checkbox
                        data-offstage-optin
                        checked={suggestionAllowOffstage}
                        onChange={e => setSuggestionAllowOffstage(e.target.checked)}
                      />
                      <span>舞台外からの発話として許可する</span>
                    </label>
                  </div>
                )}
                {error && <div role="alert" className="cast-error" data-cast-error>{error}</div>}
                <div className="cast-action-row">
                  <button
                    type="button"
                    className="primary"
                    data-cast-suggestion-confirm
                    disabled={saving !== null || (pendingSuggestion.warnings.length > 0 && !suggestionAllowOffstage)}
                    onClick={() => void confirmSuggestion()}
                  >
                    {saving === 'suggestion' ? '適用中…' : 'この内容で適用'}
                  </button>
                  <button
                    type="button"
                    data-cast-suggestion-cancel
                    autoFocus
                    disabled={saving === 'suggestion'}
                    onClick={closeSuggestionConfirm}
                  >
                    キャンセル
                  </button>
                </div>
              </section>
            ) : batchMovePlan ? (
              <section
                className="cast-suggestion-confirm cast-batch-move"
                role="region"
                aria-label={`選択した ${batchMovePlan.count} 件をまとめて確認・適用`}
                data-cast-batch-move-box
                data-count={batchMovePlan.count}
              >
                <strong data-cast-batch-move-heading>選択した {batchMovePlan.count} 件をまとめて確認・適用</strong>
                <p data-cast-batch-move-summary>{batchMovePlan.summary}</p>
                <ul className="cast-suggestion-steps" data-cast-batch-move-steps>
                  {batchMovePlan.steps.map(step => (
                    <li key={`${step.index}:${step.timing}`}>
                      {step.index + 1}行目（{timingLabel(step.timing)}）：<b>{formatCue(step.cue, cast)}</b>
                    </li>
                  ))}
                </ul>
                {batchMovePlan.error && (
                  <div role="alert" className="cast-error" data-cast-batch-move-error>{batchMovePlan.error}</div>
                )}
                {batchMovePlan.ok && (
                  <>
                    <CastOffstageList
                      warnings={batchMovePlan.warnings}
                      actionLabel="変更後"
                    />
                    {batchMovePlan.warnings.length > 0 && (
                      <div className="cast-inline-offstage" data-cast-inline-offstage="batch" role="group" aria-label="舞台外発話の許可">
                        <p className="cast-inline-offstage-msg">{formatOffstageInlineSummary(batchMovePlan.warnings)}</p>
                        <label className="cast-inline-offstage-optin">
                          <input
                            type="checkbox"
                            data-cast-inline-offstage-checkbox
                            data-offstage-optin
                            checked={batchAllowOffstage}
                            onChange={e => setBatchAllowOffstage(e.target.checked)}
                          />
                          <span>舞台外からの発話として許可する</span>
                        </label>
                      </div>
                    )}
                  </>
                )}
                {error && <div role="alert" className="cast-error" data-cast-error>{error}</div>}
                <div className="cast-action-row">
                  <button
                    type="button"
                    className="primary"
                    data-cast-batch-move-confirm
                    disabled={
                      saving !== null
                      || !batchMovePlan.ok
                      || (batchMovePlan.warnings.length > 0 && !batchAllowOffstage)
                    }
                    onClick={() => void confirmBatchMove()}
                  >
                    {saving === 'suggestion' ? '適用中…' : `${batchMovePlan.count}件をまとめて適用`}
                  </button>
                  <button
                    type="button"
                    data-cast-batch-move-clear
                    disabled={saving === 'suggestion'}
                    onClick={clearMoveExitSelection}
                  >
                    選択を解除
                  </button>
                </div>
              </section>
            ) : !clearing ? (
              <>
                {dirty && (
                  <p className="cast-pending" data-cast-pending role="status">
                    <span>未適用の変更：<b data-cast-pending-value>{formatCue(cue, cast)}</b></span>
                    <small>適用または指定を解除するまで、台本には保存されません。</small>
                  </p>
                )}
                <CastOffstageList
                  warnings={apply.warnings}
                  actionLabel="適用後"
                />
                {apply.warnings.length > 0 && (
                  <div className="cast-inline-offstage" data-cast-inline-offstage="apply" role="group" aria-label="舞台外発話の許可">
                    <p className="cast-inline-offstage-msg">{formatOffstageInlineSummary(apply.warnings)}</p>
                    <label className="cast-inline-offstage-optin">
                      <input
                        type="checkbox"
                        data-cast-inline-offstage-checkbox
                        data-offstage-optin
                        checked={allowOffstage}
                        onChange={e => setAllowOffstage(e.target.checked)}
                      />
                      <span>舞台外からの発話として許可する</span>
                    </label>
                  </div>
                )}
                {error && <div role="alert" className="cast-error" data-cast-error>{error}</div>}
                <div className="cast-action-row">
                  <button
                    type="button"
                    className="primary"
                    data-cast-apply
                    disabled={apply.disabled || saving !== null}
                    title={apply.disabled && !error ? apply.reason : undefined}
                    onClick={applyDraft}
                  >
                    {saving === 'apply' ? '適用中…' : '適用'}
                  </button>
                  <button
                    type="button"
                    data-cast-clear
                    disabled={!canOpenClear}
                    title={clear.error || (!hasSaved ? '解除する指定がありません。' : 'このタイミングの指定を解除します')}
                    onClick={openClearConfirm}
                  >
                    指定を解除
                  </button>
                  <button type="button" data-cast-cancel disabled={saving !== null} onClick={cancelPanel}>キャンセル</button>
                </div>
                {draftReason && !apply.error && (
                  <small className="cast-note" data-cast-apply-reason>{draftReason}</small>
                )}
                {hasSaved && clear.error && (
                  <small className="cast-note" data-cast-clear-reason>指定を解除できません：{clear.error}</small>
                )}
              </>
            ) : (
              <section
                className="cast-clear-confirm"
                role="alertdialog"
                aria-modal="false"
                aria-label="登退場の指定を解除"
                data-cast-clear-confirm-box
              >
                <strong>{index + 1}行目の{timingLabel(timing)}の登退場指定を解除しますか？</strong>
                <p>
                  {formatCue(clear.saved, cast)} の指定を解除します。
                  {lineHasOtherTiming(line, timing) ? `${timingLabel(other)}の指定は残ります。` : ''}
                  解除は適用するまで保存されません。
                </p>
                <CastOffstageList
                  warnings={clear.warnings}
                  actionLabel="解除後"
                />
                {clear.warnings.length > 0 && (
                  <div className="cast-inline-offstage" data-cast-inline-offstage="clear" role="group" aria-label="舞台外発話の許可">
                    <p className="cast-inline-offstage-msg">{formatOffstageInlineSummary(clear.warnings)}</p>
                    <label className="cast-inline-offstage-optin">
                      <input
                        type="checkbox"
                        data-cast-inline-offstage-checkbox
                        data-offstage-optin
                        checked={clearAllowOffstage}
                        onChange={e => setClearAllowOffstage(e.target.checked)}
                      />
                      <span>舞台外からの発話として許可する</span>
                    </label>
                  </div>
                )}
                {error && <div role="alert" className="cast-error" data-cast-error>{error}</div>}
                {clear.error && <div role="alert" className="cast-error" data-cast-clear-error>{clear.error}</div>}
                {!clear.error && !clear.warnings.length && clear.reason && saving !== 'clear' && (
                  <small className="cast-note" data-cast-clear-reason>{clear.reason}</small>
                )}
                <div className="cast-action-row">
                  <button
                    type="button"
                    className="danger"
                    data-cast-clear-confirm
                    disabled={clear.disabled || saving !== null}
                    onClick={confirmClear}
                  >
                    {saving === 'clear' ? '解除中…' : '指定を解除'}
                  </button>
                  <button
                    type="button"
                    data-cast-clear-cancel
                    autoFocus
                    disabled={saving === 'clear'}
                    onClick={closeClearConfirm}
                  >
                    キャンセル
                  </button>
                </div>
              </section>
            )}
          </footer>
        </>
      )}
    </dialog>
  );

  return typeof document === 'undefined' ? panel : createPortal(panel, document.body);
}
