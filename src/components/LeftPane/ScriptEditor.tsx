import React, {useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState} from 'react';
import type {CartridgeRecord} from '../../types/storage';
import {ensureLineIds, editText, needsReview, resolveVoice} from '../../core/scriptEdit';
import {ttsClient} from '../../core/ttsClient';
import {normalizeTTS} from '../../core/ttsText';
import {useViewerStore} from '../../store/useViewerStore';
import {closeScript, requestTakeEditor, selectScriptLine, setScriptDirty, useScriptNav} from '../../store/scriptNav';
import type {ScriptLeaveGuard} from '../../store/scriptNav';
import {IconButton} from '../IconControls';
import {StructureDialog} from './StructureDialog';
import {useEpisodes} from '../../store/episodes';
import {DramaAssistant,type DramaPart} from './DramaAssistant';
import {TranslationPanel} from './TranslationPanel';
import {MoveDialog} from './MoveDialog';
import {LineTrashDialog} from './LineTrashDialog';
import {SpeakerDialog} from './SpeakerDialog';
import {LookEditor} from './LookEditor';
import type {LookEditorResult} from './LookEditor';
import {CastEditor} from './CastEditor';
import {BackdropEditor} from './BackdropEditor';
import type {CastEditorResult} from './CastEditor';
import {setLookPreview} from '../../store/lookPreview';
import {setCastPreview} from '../../store/castPreview';
import {speakerName} from './speakerModel';
import type {SpeakerDecision} from '../../core/speakerEdit';
import type {DeleteOp, InsertOp} from './structureModel';
import type {MoveOp} from './moveModel';
import type {DeletedLineItem} from './lineTrashModel';
import {structureTargetIndex} from './structureModel';
import {listDeletedLines, purgeDeletedLine} from '../../core/lineTrash';
import {dismissTopScriptModal, installScriptModalLifecycle, registerScriptModalDismiss} from './scriptModalLifecycle';
import {dismissOpenDraftConfirm} from './modalFocusTrap';
import type {DraftGuard, DraftProceedResult} from './draftGuard';
import {t, useLanguage} from '../../i18n/runtime';
import {AsrTranscribeModal} from '../AsrTranscribeModal';
import {activateFloatingWindow, handleFloatingEscape, registerFloatingWindow} from '../floatingStack';
import '../scriptEditor.css';

type Decision = 'keep' | 'detach';
type Histories = Record<number, {past: string[]; future: string[]}>;
type ConfirmState = {target: (() => void) | null};
type DupStage = 'save-needed' | 'options';
type DupState = {index: number; stage: DupStage};
type DupOptions = {appearance: boolean; voice: boolean; direction: boolean; se: boolean};
const DEFAULT_DUP_OPTIONS: DupOptions = {appearance: true, voice: false, direction: false, se: false};
type StructureMode = 'insert' | 'delete' | 'undo' | 'redo';
type StructureState = {id: number; mode: StructureMode; index: number};
type ReadoptState = {index: number; selection: string};

/**
 * 台本編集（案C）: pick a line in the transcript, edit only its text in this
 * independent panel. Drafts stay local until 保存; nothing here generates audio.
 */
export function ScriptEditor({work}: {work: CartridgeRecord}) {
  const script = (work.card.data.extensions?.byobu ?? {cast: {}, lines: []}) as any;
  const scriptIndex = useScriptNav(s => s.index);
  const minimized = useScriptNav(s => s.minimized);
  const uiLang = useLanguage();
  const [edits, setEdits] = useState<Record<number, string>>({});
  const [decisions, setDecisions] = useState<Record<number, Decision>>({});
  const [busy, setBusy] = useState(false);
  const [infoOnlyBusy, setInfoOnlyBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [dup, setDup] = useState<DupState | null>(null);
  const [dupOptions, setDupOptions] = useState<DupOptions>(DEFAULT_DUP_OPTIONS);
  const [dupError, setDupError] = useState('');
  const [dupBusy, setDupBusy] = useState(false);
  const [structure, setStructure] = useState<StructureState | null>(null);
  const [move, setMove] = useState<{id: number; index: number} | null>(null);
  const [trash, setTrash] = useState<{id: number} | null>(null);
  const [speakerChange, setSpeakerChange] = useState<{id: number; index: number} | null>(null);
  const [readopt, setReadopt] = useState<ReadoptState | null>(null);
  const [readoptError, setReadoptError] = useState('');
  const [readoptSelections, setReadoptSelections] = useState<Record<number, string>>({});
  const [readoptPlaying, setReadoptPlaying] = useState<string | null>(null);
  const [lookOpen, setLookOpen] = useState(false);
  const lookOpenRef = useRef(lookOpen);
  lookOpenRef.current = lookOpen;
  const lookCancelRef = useRef<(() => void) | null>(null);
  const lookBusyRef = useRef(false);
  const lookMinByUs = useRef(false);
  const lookBtnRef = useRef<HTMLButtonElement>(null);
  const [castOpen, setCastOpen] = useState(false);
  /** 登退場 and 背景 share one slot: same guards, preview channel and focus return. */
  const [cuePanel, setCuePanel] = useState<'cast' | 'backdrop'>('cast');
  const fieldInputId = React.useId();
  const [asrOpen, setAsrOpen] = useState(false);
  const castOpenRef = useRef(castOpen);
  castOpenRef.current = castOpen;
  const castCancelRef = useRef<(() => void) | null>(null);
  const castBusyRef = useRef(false);
  const castMinByUs = useRef(false);
  const castBtnRef = useRef<HTMLButtonElement>(null);
  const backdropBtnRef = useRef<HTMLButtonElement>(null);
  const speakerBtnRef = useRef<HTMLButtonElement>(null);
  const readoptBtnRef = useRef<HTMLButtonElement>(null);
  const readoptRef = useRef<ReadoptState | null>(null);
  const readoptSelectionsRef = useRef<Record<number, string>>({});
  const readoptPlayingRef = useRef<string | null>(null);
  const readoptPlaySeq = useRef(0);
  const structureSeq = useRef(0);
  const canUndoStructure = useViewerStore((s: any) => !!s.canUndoStructure);
  const canRedoStructure = useViewerStore((s: any) => !!s.canRedoStructure);
  const childDraftGuardRef = useRef<DraftGuard | null>(null);
  const restoreMinOnCancelRef = useRef(false);
  const historyRef = useRef<Histories>({});
  const [, force] = useReducer((n: number) => n + 1, 0);

  const base = useMemo(() => ensureLineIds(script), [script]);
  const lines: any[] = Array.isArray(base.lines) ? base.lines : [];
  const cast: Record<string, any> = base.cast ?? {};
  const safeIndex = Math.max(0, Math.min(scriptIndex, Math.max(0, lines.length - 1)));

  // Recomputed working script: base + text drafts (with adopted-take flag) + voice decisions.
  const workScript = useMemo(() => {
    let next = base;
    for (const key of Object.keys(edits).map(Number).sort((a, b) => a - b)) {
      const i = key;
      if (!lines[i] || edits[i] === lines[i].text) continue;
      next = editText(next, i, edits[i], !!ttsClient.chosen(i));
    }
    for (const key of Object.keys(decisions).map(Number).sort((a, b) => a - b)) {
      const i = key;
      const line = next.lines[i];
      if (!line) continue;
      // Legacy detached lines can lack voiceReview; re-adopting them still needs resolveVoice('keep').
      const canResolve = !!line.voiceReview || (Array.isArray(line.detachedAudioParts) && line.detachedAudioParts.length > 0);
      if (canResolve) next = resolveVoice(next, i, decisions[i]);
    }
    return next;
  }, [base, edits, decisions, lines]);

  const currentLine = workScript.lines?.[safeIndex] ?? {};
  const baseLine = lines[safeIndex] ?? {};
  const draft: string = typeof currentLine.text === 'string' ? currentLine.text : '';
  const originalText: string | undefined = currentLine.voiceReview?.originalText;
  const storedOriginalText: string | undefined = baseLine.voiceReview?.originalText;
  const reviewStatus: string | undefined = currentLine.voiceReview?.status;
  const reviewPending = needsReview(currentLine);
  const detached: string[] = Array.isArray(currentLine.detachedAudioParts) ? currentLine.detachedAudioParts : [];
  const readoptDialogOpen = !!readopt;
  readoptRef.current = readopt;
  readoptSelectionsRef.current = readoptSelections;
  // Editing further removes the review; the detached audio can only return when its original reading is back.
  const readoptBlocked = detached.length > 0 && !currentLine.voiceReview && !!storedOriginalText && draft !== storedOriginalText;
  const detachedOriginal = originalText ?? storedOriginalText;
  const reviewOriginalSpeaker = typeof currentLine.voiceReview?.originalSpeaker === 'string'
    ? currentLine.voiceReview.originalSpeaker
    : undefined;
  const speakerReview = !!reviewOriginalSpeaker && reviewOriginalSpeaker !== currentLine.speaker;
  const reviewOriginalName = speakerReview ? speakerName(cast, reviewOriginalSpeaker) : '';
  const isEdited = draft !== baseLine.text;
  const lineInfoOnly = currentLine.infoOnly === true;
  const dirty = JSON.stringify(workScript) !== JSON.stringify(base);
  const pendingCount = (workScript.lines ?? []).filter((l: any) => needsReview(l)).length;

  // Duplicate options follow the data that actually exists on a line in this build:
  // speaker/text always; appearance (expression/image); adopted audio (audioParts/take);
  // line-only direction (book.lines[index]); SE tracks starting on this line.
  // Reading and acting are stored only inside takes, so they are never offered here.
  const dupIndex = dup?.index ?? safeIndex;
  const dupBaseLine: any = base.lines?.[dupIndex] ?? {};
  const dupHasVoice = (Array.isArray(dupBaseLine.audioParts) && dupBaseLine.audioParts.length > 0) || !!ttsClient.chosen(dupIndex);
  const dupHasDirection = !!base.book && !!base.book.lines && Object.prototype.hasOwnProperty.call(base.book.lines, dupIndex);
  const dupSeCount = Array.isArray(base.sounds)
    ? base.sounds.filter((s: any) => s && s.kind === 'se' && s.start === dupIndex + 1).length
    : 0;
  const dupActor = cast[dupBaseLine.speaker];
  const dupActorName: string = dupActor?.name ?? dupBaseLine.speaker ?? '';

  const actor = cast[baseLine.speaker];
  const actorName: string = actor?.name ?? baseLine.speaker ?? '';
  const previewLine = actor?.slot ? `${actorName}「${draft}」` : draft;
  // Saved reading text wins only while the text is unchanged; an edited draft
  // must be previewed/saved with the new text so a stale reading is never used.
  const readingSource = isEdited
    ? draft
    : (typeof currentLine.reading === 'string' && currentLine.reading.trim() ? currentLine.reading : draft);
  let reading = '';
  try { reading = normalizeTTS(readingSource, ttsClient.getConfig().periodMode); } catch { reading = readingSource; }

  const history = historyRef.current[safeIndex];
  const canUndo = !!history?.past.length;
  const canRedo = !!history?.future.length;

  /* ---------- placement / drag / minimize ---------- */
  const dialog = useRef<HTMLDialogElement>(null);
  const drag = useRef<{id: number; x: number; y: number} | undefined>(undefined);
  const moved = useRef(false);
  const restoring = useRef(false);
  const savedScroll = useRef(0);
  const minimizedRef = useRef(minimized);
  minimizedRef.current = minimized;
  const wasMobile = useRef(innerWidth < 700);

  function bounds() {
    return {left: 0, top: 0, right: innerWidth, bottom: innerHeight};
  }
  /** Safe-area insets resolved by CSS (--float-safe-*: env(safe-area-inset-*)). */
  function safeInset(el: HTMLElement, side: 'top' | 'right' | 'bottom' | 'left') {
    const value = parseFloat(getComputedStyle(el).getPropertyValue(`--float-safe-${side}`));
    return Number.isFinite(value) && value > 0 ? value : 0;
  }
  function place(x: number, y: number) {
    const el = dialog.current;
    if (!el) return;
    const b = bounds();
    const minX = b.left + safeInset(el, 'left');
    const maxX = Math.max(minX, b.right - safeInset(el, 'right') - el.offsetWidth);
    const minY = b.top + safeInset(el, 'top');
    const maxY = Math.max(minY, b.bottom - safeInset(el, 'bottom') - el.offsetHeight);
    el.style.left = `${Math.max(minX, Math.min(x, maxX))}px`;
    el.style.top = `${Math.max(minY, Math.min(y, maxY))}px`;
  }
  function resetPosition() {
    const el = dialog.current;
    if (!el) return;
    moved.current = false;
    const pane = document.querySelector('.byobu-right')?.getBoundingClientRect();
    const area = pane && pane.width > 0 && pane.height > 0
      ? {left: pane.left, top: pane.top, width: pane.width, height: pane.height}
      : {left: 0, top: 0, width: innerWidth, height: innerHeight};
    place(area.left + (area.width - el.offsetWidth) / 2, area.top + (area.height - el.offsetHeight) / 2);
  }
  function toggleMinimize() {
    const el = dialog.current;
    if (!el) return;
    if (minimized) {
      if (lookOpenRef.current) {
        if (lookBusyRef.current) return;
        lookMinByUs.current = false;
        closeLookPanel('closing');
      }
      if (castOpenRef.current) {
        if (castBusyRef.current) return;
        castMinByUs.current = false;
        closeCastPanel('closing');
      }
      restoring.current = true;
      useScriptNav.setState({minimized: false});
    } else {
      savedScroll.current = el.scrollTop;
      useScriptNav.setState({minimized: true});
    }
  }
  /**
   * 表情・衣装 panel: minimize the script editor while it is open (stage stays
   * visible on PC and mobile) and restore it when the panel closes.
   */
  function openLookPanel() {
    if (busyRef.current || dupBusyRef.current || readoptRef.current || lookOpenRef.current || castOpenRef.current) return;
    if (!base.lines?.[safeIndex]) return;
    if (confirm || dup || structure || move || trash || speakerChange || readoptDialogOpen) return;
    setError('');
    const el = dialog.current;
    if (!minimizedRef.current) {
      lookMinByUs.current = true;
      savedScroll.current = el ? el.scrollTop : 0;
      useScriptNav.setState({minimized: true});
    } else {
      lookMinByUs.current = false;
    }
    setLookOpen(true);
  }
  function closeLookPanel(result: LookEditorResult | 'closing' = 'cancel') {
    setLookOpen(false);
    lookCancelRef.current = null;
    setLookPreview(null);
    const restore = lookMinByUs.current;
    lookMinByUs.current = false;
    if (result !== 'closing') {
      if (restore) {
        restoring.current = true;
        useScriptNav.setState({minimized: false});
      }
      requestAnimationFrame(() => {
        if (lookBtnRef.current?.isConnected) lookBtnRef.current.focus();
      });
    }
  }
  /**
   * 登退場 panel: minimize the script editor while it is open (stage stays
   * visible on PC and mobile) and restore it when the panel closes.
   */
  function openCastPanel(panel: 'cast' | 'backdrop' = 'cast') {
    if (busyRef.current || dupBusyRef.current || readoptRef.current || castOpenRef.current || lookOpenRef.current) return;
    if (!base.lines?.[safeIndex]) return;
    if (confirm || dup || structure || move || trash || speakerChange || readoptDialogOpen) return;
    setError('');
    const el = dialog.current;
    if (!minimizedRef.current) {
      castMinByUs.current = true;
      savedScroll.current = el ? el.scrollTop : 0;
      useScriptNav.setState({minimized: true});
    } else {
      castMinByUs.current = false;
    }
    setCuePanel(panel);
    setCastOpen(true);
  }
  function closeCastPanel(result: CastEditorResult | 'closing' = 'cancel') {
    setCastOpen(false);
    castCancelRef.current = null;
    setCastPreview(null);
    const restore = castMinByUs.current;
    castMinByUs.current = false;
    if (result !== 'closing') {
      if (restore) {
        restoring.current = true;
        useScriptNav.setState({minimized: false});
      }
      requestAnimationFrame(() => {
        const opener = (cuePanel === 'backdrop' ? backdropBtnRef : castBtnRef).current;
        if (opener?.isConnected) opener.focus();
      });
    }
  }
  useLayoutEffect(() => {
    const el = dialog.current;
    if (!el || !minimized || !restoring.current) return;
    restoring.current = false;
    el.scrollTop = savedScroll.current;
    place(el.offsetLeft, el.offsetTop);
  }, [minimized]);
  useLayoutEffect(() => {
    const el = dialog.current;
    if (!el) return;
    function fit() {
      if (!el) return;
      if (!el.open) el.show();
      if (innerWidth < 700) {
        wasMobile.current = true;
        moved.current = false;
        drag.current = undefined;
        el.style.removeProperty('left');
        el.style.removeProperty('top');
        return;
      }
      const fromMobile = wasMobile.current;
      wasMobile.current = false;
      const pane = document.querySelector('.byobu-right')?.getBoundingClientRect();
      if (pane && pane.width > 0) {
        el.style.setProperty('--script-pane-width', `${Math.max(320, pane.width - 16)}px`);
        el.style.setProperty('--script-pane-height', `${Math.max(320, pane.height - 16)}px`);
      }
      if (fromMobile) {
        moved.current = false;
        resetPosition();
      } else if (minimizedRef.current || moved.current) place(el.offsetLeft, el.offsetTop);
      else resetPosition();
    }
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    const pane = document.querySelector('.byobu-right');
    if (pane) observer.observe(pane);
    window.addEventListener('resize', fit);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', fit);
      try { el.close(); } catch { /* already closed */ }
    };
  }, []);
  const editorHasLines = lines.length > 0;
  // Registering the dialog participates in the shared floating-window stacking
  // order (open brings it to front, minimized header stays clickable/focusable).
  useLayoutEffect(() => registerFloatingWindow(dialog.current), []);
  useLayoutEffect(() => {
    if (!minimized) activateFloatingWindow(dialog.current);
  }, [minimized, scriptIndex]);
  useEffect(() => {
    const el = dialog.current;
    if (!editorHasLines || !el) return;
    return installScriptModalLifecycle(el);
  }, [editorHasLines]);

  /* ---------- text editing / undo / redo ---------- */
  function pushHistory(previous: string) {
    const h = historyRef.current[safeIndex] ?? (historyRef.current[safeIndex] = {past: [], future: []});
    h.past.push(previous);
    if (h.past.length > 200) h.past.shift();
    h.future = [];
    return h;
  }
  function applyDraft(value: string) {
    setEdits(prev => {
      const next = {...prev};
      if (value === baseLine.text) delete next[safeIndex];
      else next[safeIndex] = value;
      return next;
    });
    setDecisions(prev => {
      if (!(safeIndex in prev)) return prev;
      const next = {...prev};
      delete next[safeIndex];
      return next;
    });
    setReadoptSelections(prev => {
      if (!(safeIndex in prev)) return prev;
      const next = {...prev};
      delete next[safeIndex];
      return next;
    });
    setError('');
    force();
  }
  function changeText(value: string) {
    if (value === draft) return;
    pushHistory(draft);
    applyDraft(value);
  }
  function undo() {
    const h = historyRef.current[safeIndex];
    if (!h?.past.length) return;
    const value = h.past.pop()!;
    h.future.push(draft);
    applyDraft(value);
  }
  function redo() {
    const h = historyRef.current[safeIndex];
    if (!h?.future.length) return;
    const value = h.future.pop()!;
    h.past.push(draft);
    applyDraft(value);
  }
  function areaKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.nativeEvent.isComposing) return;
    if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
    const key = e.key.toLowerCase();
    if (key === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo(); else undo();
    } else if (key === 'y') {
      e.preventDefault();
      redo();
    }
  }

  /* ---------- review / voice decisions ---------- */
  function decide(decision: Decision) {
    if (readoptRef.current) return;
    setDecisions(prev => {
      const next = {...prev};
      if (prev[safeIndex] === decision) delete next[safeIndex];
      else next[safeIndex] = decision;
      return next;
    });
    setReadoptSelections(prev => {
      if (!(safeIndex in prev)) return prev;
      const next = {...prev};
      delete next[safeIndex];
      return next;
    });
    setError('');
    force();
  }
  function readoptTakeToken(takeId: string) {
    return 'take:' + takeId;
  }
  function readoptTakeIdFromToken(token: string | undefined) {
    return token && token.startsWith('take:') ? token.slice(5) : undefined;
  }
  function stopReadoptPreview() {
    readoptPlaySeq.current += 1;
    readoptPlayingRef.current = null;
    setReadoptPlaying(null);
    ttsClient.stopPlaybackOnly();
  }
  function openReadopt() {
    if (busyRef.current || dupBusyRef.current || readoptRef.current) return;
    if (confirm || dup || structure || move || trash || speakerChange) return;
    const line = workScript.lines?.[safeIndex];
    if (!line || readoptBlocked) return;
    const hasDetached = Array.isArray(line.detachedAudioParts) && line.detachedAudioParts.length > 0;
    const hasFormer = typeof line.voiceReview?.detachedTakeId === 'string' && !!line.voiceReview.detachedTakeId.trim();
    if (!hasDetached && !hasFormer) return;
    readoptPlaySeq.current += 1;
    readoptPlayingRef.current = null;
    setReadoptPlaying(null);
    setError('');
    setReadoptError('');
    setReadopt({index: safeIndex, selection: ''});
  }
  function closeReadopt() {
    if (busyRef.current) return;
    stopReadoptPreview();
    setReadopt(null);
    setReadoptError('');
    force();
    requestAnimationFrame(() => {
      if (readoptBtnRef.current?.isConnected) readoptBtnRef.current.focus();
    });
  }
  function selectReadoptSource(value: string) {
    setReadopt(prev => (prev ? {...prev, selection: value} : prev));
    setReadoptError('');
  }
  async function previewReadopt(kind: 'embedded' | 'take', takeId?: string) {
    const state = readoptRef.current;
    if (!state) return;
    const token = kind === 'embedded' ? 'embedded' : readoptTakeToken(takeId ?? '');
    if (readoptPlayingRef.current === token) {
      stopReadoptPreview();
      setReadoptError('');
      return;
    }
    if (kind === 'embedded') {
      const line = base.lines?.[state.index] ?? {};
      const parts = Array.isArray(line.detachedAudioParts) ? line.detachedAudioParts : [];
      if (!parts.length) {
        setReadoptError('試聴できる同梱音声がありません。');
        return;
      }
    } else {
      const take = takeId ? ttsClient.takes.find(t => t.id === takeId && t.line === state.index) : undefined;
      if (!take) {
        setReadoptError('試聴するテイクが見つかりません。');
        return;
      }
    }
    setReadoptError('');
    ttsClient.stopPlaybackOnly();
    const mySeq = ++readoptPlaySeq.current;
    readoptPlayingRef.current = token;
    setReadoptPlaying(token);
    try {
      if (kind === 'embedded') {
        const line = base.lines?.[state.index] ?? {};
        const parts = Array.isArray(line.detachedAudioParts) ? line.detachedAudioParts : [];
        await ttsClient.playPacked(state.index, parts);
      } else {
        const take = takeId ? ttsClient.takes.find(t => t.id === takeId && t.line === state.index) : undefined;
        if (!take) throw Error('試聴するテイクが見つかりません。');
        await ttsClient.playTake(take);
      }
    } catch (e) {
      if (readoptPlaySeq.current === mySeq) {
        setReadoptError(e instanceof Error && e.message ? e.message : '試聴できませんでした。');
      }
    } finally {
      if (readoptPlaySeq.current === mySeq) {
        readoptPlayingRef.current = null;
        setReadoptPlaying(null);
      }
    }
  }
  function confirmReadopt() {
    const state = readoptRef.current;
    if (!state || !state.selection) return;
    stopReadoptPreview();
    setReadoptSelections(prev => ({...prev, [state.index]: state.selection}));
    setDecisions(prev => ({...prev, [state.index]: 'keep'}));
    setReadopt(null);
    setReadoptError('');
    setError('');
    force();
    requestAnimationFrame(() => {
      if (readoptBtnRef.current?.isConnected) readoptBtnRef.current.focus();
    });
  }

  /* ---------- save / close / guard ---------- */
  const workRef = useRef(workScript);
  workRef.current = workScript;
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const infoOnlyBusyRef = useRef(infoOnlyBusy);
  infoOnlyBusyRef.current = infoOnlyBusy;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const dupRef = useRef(dup);
  dupRef.current = dup;
  const dupBusyRef = useRef(dupBusy);
  dupBusyRef.current = dupBusy;
  const structureRef = useRef(structure);
  structureRef.current = structure;
  const moveRef = useRef(move);
  moveRef.current = move;
  const trashRef = useRef(trash);
  trashRef.current = trash;
  const speakerRef = useRef(speakerChange);
  speakerRef.current = speakerChange;

  /* ---------- manual information-only toggle ---------- */
  async function toggleInfoOnly(childGuardSatisfied = false): Promise<boolean> {
    if (busyRef.current || dupBusyRef.current || infoOnlyBusyRef.current || readoptRef.current) return false;
    if (dirtyRef.current || useScriptNav.getState().dirty) {
      setError('未保存の本文があるため情報のみに切り替えできません。先に保存するか変更を破棄してください。');
      return false;
    }
    if (confirm || dup || structure || move || trash || speakerChange || readoptDialogOpen || lookOpenRef.current || castOpenRef.current) return false;
    const store = useViewerStore.getState() as any;
    const run = store.setLineInfoOnly;
    if (typeof run !== 'function') {
      setError('情報のみの切り替え機能を利用できません。画面を読み込み直してください。');
      return false;
    }
    const next = !lineInfoOnly;
    if (!childGuardSatisfied && bodyDraftsPending()) {
      // Ask before changing the line; the drafts are dropped only when the
      // store update actually succeeds, so a failed toggle keeps them.
      expandForDraftConfirm();
      requestChildDiscard('info-only', () => toggleInfoOnly(true));
      return false;
    }
    setError('');
    infoOnlyBusyRef.current = true;
    setInfoOnlyBusy(true);
    try {
      await run.call(store, safeIndex, next);
      force();
      return true;
    } catch (e) {
      const message = e instanceof Error && e.message ? e.message : '情報のみを保存できませんでした。';
      setError(message);
      return false;
    } finally {
      infoOnlyBusyRef.current = false;
      setInfoOnlyBusy(false);
    }
  }

  async function save(): Promise<boolean> {
    if (busyRef.current || readoptRef.current) return false;
    setBusy(true);
    setError('');
    try {
      await persistScript(workRef.current);
      if (childDraftGuardRef.current?.hasPending()) {
        resetDraftState();
        requestChildDiscard('script-close', () => {
          useViewerStore.setState({notice: '台本の本文を保存しました。'});
          closeScript();
        });
        return true;
      }
      closeScript();
      useViewerStore.setState({notice: '台本の本文を保存しました。'});
      return true;
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : '台本を保存できませんでした。');
      return false;
    } finally {
      setBusy(false);
    }
  }
  function resetDraftState() {
    setEdits({});
    setDecisions({});
    setReadoptSelections({});
    setReadopt(null);
    setReadoptError('');
    readoptPlaySeq.current += 1;
    readoptPlayingRef.current = null;
    setReadoptPlaying(null);
    historyRef.current = {};
    setError('');
    setScriptDirty(false);
    force();
  }
  /**
   * Apply the dialog's explicit source selection to live detached choices just
   * before saving, so the store restores exactly that source. A failed save
   * rolls the live choice state back to its pre-save snapshot.
   */
  async function persistScript(script: any): Promise<void> {
    const selections = readoptSelectionsRef.current;
    const selectedLines = Object.keys(selections).map(Number).filter(n => Number.isInteger(n) && n >= 0);
    const snapshot = selectedLines.length ? ttsClient.snapshotLineAudio(selectedLines) : null;
    if (snapshot) {
      for (const line of selectedLines) {
        ttsClient.setDetachedChoiceId(line, readoptTakeIdFromToken(selections[line]));
      }
    }
    try {
      await useViewerStore.getState().saveScriptText(script);
    } catch (e) {
      if (snapshot) ttsClient.restoreLineAudio(snapshot);
      throw e;
    }
  }
  // Save while keeping the editor open (used before duplicating/restructuring a dirty line).
  async function persistDraftCore(): Promise<void> {
    if (busyRef.current) throw Error('保存中です。完了を待ってください。');
    setBusy(true);
    setError('');
    try {
      await persistScript(workRef.current);
      resetDraftState();
    } catch (e) {
      const message = e instanceof Error && e.message ? e.message : '台本を保存できませんでした。';
      setError(message);
      throw Error(message);
    } finally {
      setBusy(false);
    }
  }
  async function persistDraft(): Promise<boolean> {
    try {
      await persistDraftCore();
      return true;
    } catch {
      return false;
    }
  }
  function openDuplicate() {
    if (busyRef.current || dupBusyRef.current || readoptRef.current) return;
    if (!base.lines?.[safeIndex]) return;
    setConfirm(null);
    setMove(null);
    setTrash(null);
    setSpeakerChange(null);
    setDupOptions({...DEFAULT_DUP_OPTIONS});
    setDupError('');
    setError('');
    setDup({index: safeIndex, stage: dirtyRef.current ? 'save-needed' : 'options'});
  }
  function closeDup() {
    if (busyRef.current || dupBusyRef.current) return;
    setDup(null);
    setDupError('');
    force();
  }
  async function saveThenOptions() {
    const current = dupRef.current;
    if (busyRef.current || dupBusyRef.current || !current || current.stage !== 'save-needed') return;
    setDupError('');
    const ok = await persistDraft();
    if (!ok) return;
    setDup(prev => (prev ? {...prev, stage: 'options'} : prev));
    force();
  }
  async function confirmDuplicate(childGuardSatisfied = false) {
    const current = dupRef.current;
    if (!current || current.stage !== 'options' || busyRef.current || dupBusyRef.current) return;
    const store = useViewerStore.getState() as any;
    const run = store.duplicateScriptLine;
    if (typeof run !== 'function') {
      setDupError('行の複製機能を利用できません。画面を読み込み直してください。');
      return;
    }
    const index = current.index;
    if (!childGuardSatisfied && guardStructureChange('structure', () => confirmDuplicate(true))) return;
    const line = base.lines?.[index] ?? {};
    const hasVoice = (Array.isArray(line.audioParts) && line.audioParts.length > 0) || !!ttsClient.chosen(index);
    const hasDirection = !!base.book && !!base.book.lines && Object.prototype.hasOwnProperty.call(base.book.lines, index);
    const seCount = Array.isArray(base.sounds)
      ? base.sounds.filter((s: any) => s && s.kind === 'se' && s.start === index + 1).length
      : 0;
    const options = {
      appearance: dupOptions.appearance,
      reading: false,
      voice: hasVoice && dupOptions.voice,
      direction: hasDirection && dupOptions.direction,
      se: seCount > 0 && dupOptions.se,
    };
    dupBusyRef.current = true;
    setDupBusy(true);
    setDupError('');
    setError('');
    try {
      await run.call(store, index, options);
      resetDraftState();
      setDup(null);
      setDupError('');
      selectScriptLine(index + 1);
      useViewerStore.setState({notice: '行を複製しました。'});
      force();
    } catch (e) {
      const message = e instanceof Error && e.message ? e.message : '行を複製できませんでした。';
      setDupError(message);
    } finally {
      dupBusyRef.current = false;
      setDupBusy(false);
    }
  }
  /* ---------- structural insert / delete / undo / redo ---------- */
  async function applyBatch(rows:import('../../core/dramaReview').ReviewRow[], childGuardSatisfied = false){
    const store=useViewerStore.getState();
    if(!rows.length||busyRef.current||dirtyRef.current||useScriptNav.getState().dirty||store.activeCartridge?.id!==work.id)throw Error('先に編集中の本文を保存してください。');
    if (!childGuardSatisfied && guardStructureChange('structure', () => applyBatch(rows, true))) return;
    setBusy(true);setError('');
    try{
      await store.changeScriptStructure(rows[0].index,{kind:'dramaBatch',rows});
      resetDraftState();selectScriptLine(rows[0].index);force();
    }finally{setBusy(false)}
  }
  async function applyDrama(parts:DramaPart[], childGuardSatisfied = false){
    if (currentLine.infoOnly === true) throw Error('情報のみの行は分割できません。先に情報のみを解除してください。');
    const store=useViewerStore.getState();
    if(busyRef.current||dirtyRef.current||useScriptNav.getState().dirty||store.activeCartridge?.id!==work.id)throw Error('先に編集中の本文を保存してください。');
    if (!childGuardSatisfied && guardStructureChange('structure', () => applyDrama(parts, true))) return;
    setBusy(true);setError('');
    try{
      await store.changeScriptStructure(safeIndex,{kind:'dramatize',source:currentLine.text,parts});
      resetDraftState();selectScriptLine(safeIndex);force();
    }finally{setBusy(false)}
  }
  function openStructure(mode: 'insert' | 'delete') {
    if (busyRef.current || dupBusyRef.current || readoptRef.current) return;
    if (!base.lines?.[safeIndex]) return;
    setConfirm(null);
    setDup(null);
    setDupError('');
    setMove(null);
    setTrash(null);
    setSpeakerChange(null);
    setError('');
    structureSeq.current += 1;
    setStructure({id: structureSeq.current, mode, index: safeIndex});
  }
  function closeStructure() {
    if (busyRef.current) return;
    setStructure(null);
    setError('');
    force();
  }
  async function applyInsert(index: number, op: InsertOp, target: number, childGuardSatisfied = false): Promise<void> {
    if (busyRef.current) throw Error('保存中です。完了を待ってください。');
    const store = useViewerStore.getState() as any;
    const run = store.changeScriptStructure;
    if (typeof run !== 'function') {
      throw Error('行の追加・削除機能を利用できません。画面を読み込み直してください。');
    }
    if (useScriptNav.getState().dirty) {
      throw Error('未保存の本文があるため行を追加できません。先に保存するか変更を破棄してください。');
    }
    if (!childGuardSatisfied && guardStructureChange('structure', () => applyInsert(index, op, target, true))) return;
    setBusy(true);
    setError('');
    try {
      await run.call(store, index, op);
      resetDraftState();
      const nextLines = useViewerStore.getState().activeCartridge?.card.data.extensions?.byobu?.lines ?? [];
      selectScriptLine(Math.max(0, Math.min(target, Math.max(0, nextLines.length - 1))));
      useViewerStore.setState({notice: '行を追加しました。'});
      setStructure(null);
      force();
    } catch (e) {
      const message = e instanceof Error && e.message ? e.message : '行を追加できませんでした。';
      setError(message);
      throw Error(message);
    } finally {
      setBusy(false);
    }
  }
  async function applyDelete(index: number, op: DeleteOp, target: number, childGuardSatisfied = false): Promise<void> {
    if (busyRef.current) throw Error('保存中です。完了を待ってください。');
    const store = useViewerStore.getState() as any;
    const run = store.changeScriptStructure;
    if (typeof run !== 'function') {
      throw Error('行の追加・削除機能を利用できません。画面を読み込み直してください。');
    }
    if (useScriptNav.getState().dirty) {
      throw Error('未保存の本文があるため行を削除できません。先に保存するか変更を破棄してください。');
    }
    if (!childGuardSatisfied && guardStructureChange('structure', () => applyDelete(index, op, target, true))) return;
    setBusy(true);
    setError('');
    try {
      await run.call(store, index, op);
      resetDraftState();
      const nextLines = useViewerStore.getState().activeCartridge?.card.data.extensions?.byobu?.lines ?? [];
      selectScriptLine(Math.max(0, Math.min(target, Math.max(0, nextLines.length - 1))));
      useViewerStore.setState({notice: '行を削除しました。削除した行と保存済みのテイク・メモは「削除した行」から復元できます（このセッションの取り消し履歴は画面を閉じると消えます）。'});
      setStructure(null);
      if (!nextLines.length) closeScript();
      force();
    } catch (e) {
      const message = e instanceof Error && e.message ? e.message : '行を削除できませんでした。';
      setError(message);
      throw Error(message);
    } finally {
      setBusy(false);
    }
  }
  function requestStructureHistory(action: 'undo' | 'redo') {
    if (busyRef.current || dupBusyRef.current || readoptRef.current) return;
    const store = useViewerStore.getState() as any;
    const fn = store[action === 'undo' ? 'undoScriptStructure' : 'redoScriptStructure'];
    if (typeof fn !== 'function') {
      setError('行の追加・削除の履歴を利用できません。画面を読み込み直してください。');
      return;
    }
    if (!(action === 'undo' ? store.canUndoStructure : store.canRedoStructure)) return;
    setError('');
    if (dirtyRef.current) {
      structureSeq.current += 1;
      setConfirm(null);
      setDup(null);
      setStructure({id: structureSeq.current, mode: action, index: safeIndex});
      return;
    }
    void runStructureHistory(action).catch(() => {});
  }
  async function runStructureHistory(action: 'undo' | 'redo', childGuardSatisfied = false): Promise<void> {
    if (busyRef.current) throw Error('処理中です。完了を待ってください。');
    const store = useViewerStore.getState() as any;
    const fn = store[action === 'undo' ? 'undoScriptStructure' : 'redoScriptStructure'];
    if (typeof fn !== 'function') {
      throw Error('行の追加・削除の履歴を利用できません。画面を読み込み直してください。');
    }
    if (!childGuardSatisfied && guardStructureChange('structure', () => runStructureHistory(action, true))) return;
    setBusy(true);
    setError('');
    try {
      const beforeLines = structuredClone(
        useViewerStore.getState().activeCartridge?.card.data.extensions?.byobu?.lines ?? [],
      );
      await fn.call(store);
      resetDraftState();
      const nextLines = useViewerStore.getState().activeCartridge?.card.data.extensions?.byobu?.lines ?? [];
      const currentIndex = useScriptNav.getState().index;
      selectScriptLine(structureTargetIndex(beforeLines, nextLines, currentIndex));
      useViewerStore.setState({notice: action === 'undo' ? '行の追加・削除を元に戻しました。' : '行の追加・削除をやり直しました。'});
      setStructure(null);
      if (!nextLines.length) closeScript();
      force();
    } catch (e) {
      const message = e instanceof Error && e.message ? e.message : '行の追加・削除の履歴を適用できませんでした。';
      setError(message);
      throw Error(message);
    } finally {
      setBusy(false);
    }
  }

  /* ---------- structural move ---------- */
  function openMove() {
    if (busyRef.current || dupBusyRef.current || readoptRef.current) return;
    if (!base.lines?.[safeIndex]) return;
    setConfirm(null);
    setDup(null);
    setDupError('');
    setStructure(null);
    setTrash(null);
    setSpeakerChange(null);
    setError('');
    structureSeq.current += 1;
    setMove({id: structureSeq.current, index: safeIndex});
  }
  function closeMove() {
    if (busyRef.current) return;
    setMove(null);
    setError('');
    force();
  }
  async function applyMove(index: number, op: MoveOp, to: number, childGuardSatisfied = false): Promise<void> {
    if (busyRef.current) throw Error('保存中です。完了を待ってください。');
    const store = useViewerStore.getState() as any;
    const run = store.changeScriptStructure;
    if (typeof run !== 'function') {
      throw Error('行の移動機能を利用できません。画面を読み込み直してください。');
    }
    if (useScriptNav.getState().dirty) {
      throw Error('未保存の本文があるため行を移動できません。先に保存するか変更を破棄してください。');
    }
    if (!childGuardSatisfied && guardStructureChange('structure', () => applyMove(index, op, to, true))) return;
    setBusy(true);
    setError('');
    try {
      await run.call(store, index, op);
      resetDraftState();
      const nextLines = useViewerStore.getState().activeCartridge?.card.data.extensions?.byobu?.lines ?? [];
      selectScriptLine(Math.max(0, Math.min(to, Math.max(0, nextLines.length - 1))));
      useViewerStore.setState({notice: '行を移動しました。'});
      setMove(null);
      force();
    } catch (e) {
      const message = e instanceof Error && e.message ? e.message : '行を移動できませんでした。';
      setError(message);
      throw Error(message);
    } finally {
      setBusy(false);
    }
  }

  /* ---------- existing-line speaker change ---------- */
  function openSpeakerChange() {
    if (busyRef.current || dupBusyRef.current || readoptRef.current) return;
    if (!base.lines?.[safeIndex]) return;
    setConfirm(null);
    setDup(null);
    setDupError('');
    setStructure(null);
    setMove(null);
    setTrash(null);
    setError('');
    structureSeq.current += 1;
    setSpeakerChange({id: structureSeq.current, index: safeIndex});
  }
  function closeSpeakerChange() {
    if (busyRef.current) return;
    setSpeakerChange(null);
    setError('');
    force();
    requestAnimationFrame(() => {
      if (speakerBtnRef.current?.isConnected) speakerBtnRef.current.focus();
    });
  }
  async function applySpeakerChange(index: number, speaker: string, decision: SpeakerDecision, includeOffstage = false, childGuardSatisfied = false): Promise<void> {
    if (busyRef.current) throw Error('処理中です。完了を待ってください。');
    const store = useViewerStore.getState() as any;
    const run = store.changeScriptSpeaker;
    if (typeof run !== 'function') {
      throw Error('話者変更機能を利用できません。画面を読み込み直してください。');
    }
    if (useScriptNav.getState().dirty) {
      throw Error('未保存の本文があるため話者を変更できません。先に保存するか変更を破棄してください。');
    }
    if (!childGuardSatisfied && guardStructureChange('structure', () => applySpeakerChange(index, speaker, decision, includeOffstage, true))) return;
    setBusy(true);
    setError('');
    try {
      await run.call(store, index, speaker, decision, includeOffstage);
      resetDraftState();
      selectScriptLine(index);
      const notice = decision === 'detach'
        ? '話者を変更し、変更前の音声を解除しました。保存済みのテイクとメモは残っています。'
        : decision === 'keep'
          ? '話者を変更し、変更前の音声を残しました。'
          : '話者を変更し、音声を確認待ちにしました。本文が変わっていなくても、音声を残すか解除するかを選んで保存してください。';
      useViewerStore.setState({notice});
      setSpeakerChange(null);
      force();
      requestAnimationFrame(() => {
        if (speakerBtnRef.current?.isConnected) speakerBtnRef.current.focus();
      });
    } catch (e) {
      const message = e instanceof Error && e.message ? e.message : '話者を変更できませんでした。';
      setError(message);
      throw Error(message);
    } finally {
      setBusy(false);
    }
  }

  /* ---------- deleted lines (device trash) ---------- */
  function openTrash() {
    if (busyRef.current || dupBusyRef.current || readoptRef.current) return;
    setConfirm(null);
    setDup(null);
    setDupError('');
    setStructure(null);
    setMove(null);
    setSpeakerChange(null);
    setError('');
    structureSeq.current += 1;
    setTrash({id: structureSeq.current});
  }
  function closeTrash() {
    if (busyRef.current) return;
    setTrash(null);
    setError('');
    force();
  }
  async function loadDeletedLines(current: any): Promise<DeletedLineItem[]> {
    return listDeletedLines(work.id, current);
  }
  async function restoreDeletedLine(id: string, slot: number, childGuardSatisfied = false): Promise<void> {
    if (busyRef.current) throw Error('保存中です。完了を待ってください。');
    const store = useViewerStore.getState() as any;
    const run = store.restoreScriptTrash;
    if (typeof run !== 'function') {
      throw Error('削除した行の復元機能を利用できません。画面を読み込み直してください。');
    }
    if (useScriptNav.getState().dirty) {
      throw Error('未保存の本文があるため削除した行を復元できません。先に保存するか変更を破棄してください。');
    }
    if (!childGuardSatisfied && guardStructureChange('structure', () => restoreDeletedLine(id, slot, true))) return;
    setBusy(true);
    setError('');
    try {
      await run.call(store, id, slot);
      resetDraftState();
      const nextLines = useViewerStore.getState().activeCartridge?.card.data.extensions?.byobu?.lines ?? [];
      selectScriptLine(Math.max(0, Math.min(slot, Math.max(0, nextLines.length - 1))));
      useViewerStore.setState({notice: '削除した行を復元しました。'});
      setTrash(null);
      force();
    } catch (e) {
      const message = e instanceof Error && e.message ? e.message : '削除した行を復元できませんでした。';
      setError(message);
      throw Error(message);
    } finally {
      setBusy(false);
    }
  }
  async function purgeDeletedLineById(id: string): Promise<void> {
    if (busyRef.current) throw Error('保存中です。完了を待ってください。');
    setBusy(true);
    setError('');
    try {
      await purgeDeletedLine(work.id, id);
      useViewerStore.setState({notice: '削除した行を完全に削除しました。'});
      force();
    } catch (e) {
      const message = e instanceof Error && e.message ? e.message : '削除した行を完全に削除できませんでした。';
      setError(message);
      throw Error(message);
    } finally {
      setBusy(false);
    }
  }

  function closeNow() {
    if (lookOpenRef.current) closeLookPanel('closing');
    if (castOpenRef.current) closeCastPanel('closing');
    setLookPreview(null);
    setCastPreview(null);
    closeScript();
  }
  function childDraftsPending(): boolean {
    return !!childDraftGuardRef.current?.hasPending();
  }
  function bodyDraftsPending(): boolean {
    const guard = childDraftGuardRef.current;
    if (!guard) return false;
    return guard.hasBodyDrafts ? guard.hasBodyDrafts() : guard.hasPending();
  }
  function guardStructureChange(reason: string, run: () => Promise<void>): boolean {
    if (!bodyDraftsPending()) return false;
    expandForDraftConfirm();
    requestChildDiscard(reason, async () => {
      try {
        await run();
        return true;
      } catch (e) {
        setError(e instanceof Error && e.message ? e.message : '台本の変更を適用できませんでした。');
        return false;
      }
    });
    return true;
  }
  function expandForDraftConfirm() {
    if (minimizedRef.current && !restoreMinOnCancelRef.current) {
      restoreMinOnCancelRef.current = true;
      useScriptNav.setState({minimized: false});
    }
  }
  function restoreMinimizedAfterCancel() {
    if (!restoreMinOnCancelRef.current) return;
    restoreMinOnCancelRef.current = false;
    useScriptNav.setState({minimized: true});
  }
  function requestChildDiscard(reason: string, proceed: () => DraftProceedResult, onCancel?: () => void) {
    const guard = childDraftGuardRef.current;
    if (!guard || !guard.hasPending()) {
      void proceed();
      return;
    }
    expandForDraftConfirm();
    guard.requestDiscard(reason, () => {
      restoreMinOnCancelRef.current = false;
      return proceed();
    }, () => {
      restoreMinimizedAfterCancel();
      onCancel?.();
    });
  }
  function requestClose() {
    if (busyRef.current || readoptRef.current || lookBusyRef.current || castBusyRef.current) return;
    if (lookOpenRef.current) closeLookPanel('cancel');
    if (castOpenRef.current) closeCastPanel('cancel');
    if (!dirtyRef.current) {
      if (childDraftsPending()) {
        requestChildDiscard('script-close', () => closeNow());
        return;
      }
      closeNow();
      return;
    }
    expandForDraftConfirm();
    setConfirm({target: null});
  }
  function openTake() {
    if (readoptRef.current || lookBusyRef.current || castBusyRef.current) return;
    if (lookOpenRef.current) closeLookPanel('cancel');
    if (castOpenRef.current) closeCastPanel('cancel');
    const target = () => requestTakeEditor(safeIndex);
    if (!dirtyRef.current) {
      if (childDraftsPending()) {
        requestChildDiscard('leave', () => { closeNow(); target(); });
        return;
      }
      closeNow();
      target();
      return;
    }
    expandForDraftConfirm();
    setConfirm({target});
  }
  async function confirmSave() {
    const target = confirm?.target ?? null;
    if (childDraftsPending()) {
      const ok = await persistDraft();
      if (!ok) return;
      setConfirm(null);
      requestChildDiscard('script-close', () => {
        useViewerStore.setState({notice: '台本の本文を保存しました。'});
        closeScript();
        target?.();
      });
      return;
    }
    const ok = await save();
    if (ok && target) target();
  }
  function confirmDiscard() {
    const target = confirm?.target ?? null;
    if (busyRef.current) return;
    if (lookOpenRef.current) closeLookPanel('closing');
    if (castOpenRef.current) closeCastPanel('closing');
    setConfirm(null);
    if (childDraftsPending()) {
      requestChildDiscard('script-close', () => {
        closeNow();
        target?.();
      }, () => { force(); });
      return;
    }
    restoreMinOnCancelRef.current = false;
    closeNow();
    target?.();
  }

  const actions = useRef({save, closeNow, openTake});
  actions.current = {save, closeNow, openTake};
  useEffect(() => {
    const leave: ScriptLeaveGuard = proceed => {
      if (lookBusyRef.current || castBusyRef.current) return false;
      if (lookOpenRef.current) closeLookPanel('cancel');
      if (castOpenRef.current) closeCastPanel('cancel');
      if (!dirtyRef.current) {
        if (childDraftsPending()) {
          requestChildDiscard('leave', () => {
            actions.current.closeNow();
            proceed?.();
          });
          return false;
        }
        actions.current.closeNow();
        return true;
      }
      expandForDraftConfirm();
      setConfirm({target: proceed ?? null});
      return false;
    };
    useScriptNav.setState({leave});
    return () => {
      if (useScriptNav.getState().leave === leave) useScriptNav.setState({leave: null});
    };
  }, []);
  // Any child confirmation (including the leave guard) drops a pending look /
  // cast preview first and restores the script editor so the confirmation is visible.
  useEffect(() => {
    if (!confirm) return;
    if (lookOpenRef.current && !lookBusyRef.current) closeLookPanel('cancel');
    if (castOpenRef.current && !castBusyRef.current) closeCastPanel('cancel');
  }, [confirm]);
  // Unmount (close, cartridge switch, app teardown) never leaves a preview on stage.
  useEffect(() => () => {
    lookCancelRef.current = null;
    castCancelRef.current = null;
    setLookPreview(null);
    setCastPreview(null);
  }, []);

  useEffect(() => { setScriptDirty(dirty); }, [dirty]);
  const speakerWasOpen = useRef(false);
  useEffect(() => {
    if (speakerChange) { speakerWasOpen.current = true; return; }
    if (!speakerWasOpen.current) return;
    speakerWasOpen.current = false;
    if (speakerBtnRef.current?.isConnected) speakerBtnRef.current.focus();
  }, [speakerChange]);
  useEffect(() => {
    const guard = (e: BeforeUnloadEvent) => {
      if (!dirtyRef.current && !childDraftGuardRef.current?.hasPending()) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, []);

  // Register the readopt dialog with the shared script modal lifecycle so
  // Escape closes only this child dialog and Tab stays inside it.
  useEffect(() => {
    if (!readoptDialogOpen) return;
    const el = dialog.current?.querySelector<HTMLElement>('[data-readopt-dialog]');
    if (!el) return;
    return registerScriptModalDismiss(el, () => { if (!busyRef.current) closeReadopt(); });
  }, [readoptDialogOpen]);
  // Surface preview failures (including existing playback errors) inside the dialog,
  // and stop/reset preview playback whenever the dialog closes or unmounts.
  useEffect(() => {
    if (!readoptDialogOpen) return;
    const unsubscribe = ttsClient.setCallbacks({
      onError: message => {
        if (!readoptRef.current) return;
        readoptPlaySeq.current += 1;
        readoptPlayingRef.current = null;
        setReadoptPlaying(null);
        setReadoptError(message || '試聴できませんでした。');
      },
    });
    return () => {
      unsubscribe();
      ttsClient.stopPlaybackOnly();
      readoptPlaySeq.current += 1;
      readoptPlayingRef.current = null;
      setReadoptPlaying(null);
    };
  }, [readoptDialogOpen]);

  const confirmRef = useRef(confirm);
  confirmRef.current = confirm;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented) return;
      if (document.querySelector('[data-asr-modal]:not([data-asr-minimized="true"])')) return;
      if (dismissOpenDraftConfirm()) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      if (dismissTopScriptModal(dialog.current)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      // A topmost portaled child window (for example the lore translation
      // window) owns Escape while it is in front, so the parent script stays open.
      if (handleFloatingEscape(dialog.current)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      if (lookOpenRef.current) {
        e.preventDefault();
        e.stopImmediatePropagation();
        lookCancelRef.current?.();
        return;
      }
      if (castOpenRef.current) {
        e.preventDefault();
        e.stopImmediatePropagation();
        castCancelRef.current?.();
        return;
      }
      e.preventDefault();
      e.stopImmediatePropagation();
      if (speakerRef.current) { if (!busyRef.current) closeSpeakerChange(); return; }
      if (structureRef.current) { if (!busyRef.current) closeStructure(); return; }
      if (moveRef.current) { if (!busyRef.current) closeMove(); return; }
      if (trashRef.current) { if (!busyRef.current) closeTrash(); return; }
      if (dupRef.current) { if (!dupBusyRef.current && !busyRef.current) closeDup(); return; }
      if (confirmRef.current) {
        if (!busyRef.current) {
          setConfirm(null);
          setError('');
          restoreMinimizedAfterCancel();
        }
        return;
      }
      requestClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  if (!lines.length) return null;
  const actionWord = confirm?.target ? '移動' : '閉じる';
  const readoptIndex = readopt?.index ?? safeIndex;
  const readoptLine = base.lines?.[readoptIndex] ?? {};
  const readoptParts: string[] = Array.isArray(readoptLine.detachedAudioParts) ? readoptLine.detachedAudioParts : [];
  const readoptTakes = ttsClient.takes.filter(t => t.line === readoptIndex);
  const readoptTakeIds = new Set(readoptTakes.map(t => t.id));
  const formerMetaId = typeof readoptLine.voiceReview?.detachedTakeId === 'string'
    ? readoptLine.voiceReview.detachedTakeId
    : undefined;
  const memoryFormerId = ttsClient.detachedChoiceId(readoptIndex);
  let formerTakeId = formerMetaId && readoptTakeIds.has(formerMetaId)
    ? formerMetaId
    : (memoryFormerId && readoptTakeIds.has(memoryFormerId) ? memoryFormerId : undefined);
  let formerSource = formerTakeId && formerTakeId === formerMetaId ? 'metadata'
    : (formerTakeId ? 'memory' : '');
  if (!formerTakeId && !formerMetaId && readoptLine.voiceReview?.status === 'detach') {
    const saved = readoptTakes.filter(t => ttsClient.canPersistTake(t));
    if (saved.length === 1) {
      formerTakeId = saved[0].id;
      formerSource = 'inferred';
    }
  }
  const formerTake = formerTakeId ? readoptTakes.find(t => t.id === formerTakeId) : undefined;
  const formerMissing = !!formerMetaId && !readoptTakeIds.has(formerMetaId);
  const otherReadoptTakes = readoptTakes.filter(t => t.id !== formerTakeId);
  const readoptSpeaker = cast[readoptLine.speaker]?.name ?? readoptLine.speaker ?? '';
  const readoptHasSources = !!formerTake || readoptParts.length > 0 || otherReadoptTakes.length > 0;

  function renderReadoptOptionCard(opts: {
    kind: 'embedded' | 'take';
    token: string;
    takeId?: string;
    former?: boolean;
    title: string;
    reading?: string;
    memo?: string;
    detail?: string;
  }) {
    const playing = readoptPlaying === opts.token;
    const itemLabel = opts.reading !== undefined ? `${opts.title}（読み上げ：${opts.reading}）` : opts.title;
    return (
      <div
        key={opts.token}
        className="script-readopt-option"
        data-readopt-option={opts.kind}
        data-take-id={opts.takeId}
        data-readopt-former={opts.former ? 'true' : 'false'}
        data-readopt-former-source={opts.former ? formerSource : undefined}
      >
        <div className="script-readopt-controls">
          <label className="script-readopt-pick" title="この音声を採用する">
            <input
              type="radio"
              name="readopt-source"
              value={opts.token}
              checked={readopt?.selection === opts.token}
              disabled={busy}
              aria-label={`採用する音声：${itemLabel}`}
              onChange={() => selectReadoptSource(opts.token)}
            />
          </label>
          <button
            type="button"
            className="script-readopt-play"
            data-readopt-preview={opts.kind}
            data-preview-take-id={opts.takeId}
            data-readopt-playing={playing ? 'true' : 'false'}
            aria-label={playing ? `${itemLabel}の再生を停止` : `${itemLabel}を試聴`}
            disabled={busy}
            onClick={() => void previewReadopt(opts.kind, opts.takeId)}
          >
            <span aria-hidden="true">{playing ? '■' : '▶'}</span>
          </button>
        </div>
        <div className="script-readopt-desc">
          <strong>{opts.title}</strong>
          {opts.reading !== undefined ? <small><span>読み上げ：</span><span data-i18n-ignore="">{opts.reading}</span></small> : null}
          {opts.memo ? <small><span>メモ：</span><span data-i18n-ignore="">{opts.memo}</span></small> : null}
          {opts.detail ? <small>{opts.detail}</small> : null}
        </div>
      </div>
    );
  }

  function renderReadoptTakeOption(take: any, former: boolean) {
    const token = readoptTakeToken(take.id);
    const transient = !ttsClient.canPersistTake(take);
    const memo = ttsClient.notes.get(take.id);
    const seconds = Number.isFinite(take.seconds) ? Number(take.seconds).toFixed(2) : '0.00';
    const kindLabel = former
      ? (formerSource === 'inferred' ? '以前の保存テイク（この行）' : '以前採用していた保存テイク')
      : (transient ? '一時テイク（このセッションのみ）' : '保存テイク');
    return renderReadoptOptionCard({
      kind: 'take',
      token,
      takeId: take.id,
      former,
      title: `${kindLabel}・${seconds}秒`,
      reading: take.text || '—',
      memo,
    });
  }

  return (
    <>
    <dialog
      ref={dialog}
      className={`script-editor${minimized ? ' minimized' : ''}`}
      aria-label="台本編集"
      data-line={safeIndex}
      data-lines={lines.length}
      data-dirty={dirty ? 'true' : 'false'}
      data-review-count={pendingCount}
      data-info-only={lineInfoOnly ? 'true' : 'false'}
      onCancel={e => {
        if (e.target !== e.currentTarget) return; // a file picker inside was cancelled
        e.preventDefault();
        if (dismissOpenDraftConfirm()) return;
        if (dismissTopScriptModal(dialog.current)) return;
        if (handleFloatingEscape(dialog.current)) return;
        if (lookOpenRef.current) { lookCancelRef.current?.(); return; }
        if (castOpenRef.current) { castCancelRef.current?.(); return; }
        if (speakerRef.current) closeSpeakerChange();
        else if (structureRef.current) closeStructure();
        else if (moveRef.current) closeMove();
        else if (trashRef.current) closeTrash();
        else if (dupRef.current) closeDup();
        else if (confirmRef.current) { setConfirm(null); restoreMinimizedAfterCancel(); }
        else requestClose();
      }}
      onKeyDown={e => e.stopPropagation()}
    >
      <header className="script-head">
        <div
          className="script-handle"
          onPointerDown={e => {
            if (e.button !== 0 || !e.isPrimary || innerWidth < 700) return;
            const el = dialog.current;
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
          onPointerUp={() => { drag.current = undefined; }}
          onPointerCancel={() => { drag.current = undefined; }}
          onLostPointerCapture={() => { drag.current = undefined; }}
        >
          <strong>台本編集</strong>{' '}
          <small data-line-info>{safeIndex + 1} / {lines.length} 行 ・ <span data-i18n-ignore>{actorName}</span>{pendingCount > 0 ? ` ・ 要確認 ${pendingCount}件` : ''}</small>
        </div>
        <IconButton className="script-reset" icon="reset" label="位置を戻す" title="位置を戻す" onClick={resetPosition} />
        <IconButton
          icon={minimized ? 'restore' : 'minimize'}
          label={minimized ? '元に戻す' : '最小化'}
          title={minimized ? '元に戻す' : '最小化'}
          aria-expanded={!minimized}
          onClick={toggleMinimize}
        />
        <IconButton icon="close" label="台本編集を閉じる" title="閉じる" disabled={busy || readoptDialogOpen} onClick={requestClose} />
      </header>

      <div className="script-body" data-script-body>
        <div className="script-line-head">
          <div className="script-speaker-group">
            <span className="script-speaker" data-speaker data-i18n-ignore>{actorName}</span>
            <button
              ref={speakerBtnRef}
              type="button"
              data-speaker-change-open
              disabled={busy || dupBusy || !!structure || !!move || !!trash || !!speakerChange || readoptDialogOpen}
              onClick={openSpeakerChange}
            >
              話者を変更
            </button>
            <button
              ref={lookBtnRef}
              type="button"
              data-look-open
              aria-expanded={lookOpen}
              disabled={busy || dupBusy || !!structure || !!move || !!trash || !!speakerChange || readoptDialogOpen}
              onClick={openLookPanel}
            >
              表情・衣装
            </button>
            <button
              ref={castBtnRef}
              type="button"
              data-cast-open
              aria-expanded={castOpen && cuePanel === 'cast'}
              disabled={busy || dupBusy || !!structure || !!move || !!trash || !!speakerChange || readoptDialogOpen}
              onClick={() => openCastPanel('cast')}
            >
              登退場
            </button>
            <button
              ref={backdropBtnRef}
              type="button"
              data-backdrop-open
              aria-expanded={castOpen && cuePanel === 'backdrop'}
              disabled={busy || dupBusy || !!structure || !!move || !!trash || !!speakerChange || readoptDialogOpen}
              onClick={() => openCastPanel('backdrop')}
            >
              背景
            </button>
            <button
              type="button"
              className="script-info-only-toggle"
              data-info-only-toggle
              aria-pressed={lineInfoOnly}
              title="情報のみの切り替え（音声なし・既存の音声とテイクは保持）"
              disabled={busy || infoOnlyBusy || dupBusy || dirty || !!structure || !!move || !!trash || !!speakerChange || readoptDialogOpen || !!confirm || !!dup || lookOpen || castOpen}
              onClick={() => void toggleInfoOnly()}
            >
              {infoOnlyBusy ? '保存中…' : '情報のみ'}
            </button>
            <span
              className="script-info-only-status"
              data-info-only-status={lineInfoOnly ? 'active' : 'normal'}
              role="status"
            >
              {lineInfoOnly ? '情報のみ（音声なし）' : '通常の行'}
            </span>
          </div>
          <span className="script-count">{draft.length} 文字</span>
        </div>
        {lineInfoOnly && (
          <small className="script-info-only-note" data-info-only-note>
            音声の生成・再生は行わず、本文と演出だけを表示します。既存の音声・テイクは保持され、解除すると元に戻ります。
          </small>
        )}

        {reviewPending && (
          <section className="script-review" data-review data-status="pending" aria-label="音声の確認">
            <strong>{speakerReview ? '話者の変更により音声の確認が必要です' : '音声の確認が必要です'}</strong>
            <small>
              {speakerReview
                ? `変更前の話者「${reviewOriginalName}」の音声が残っています。本文が変わっていなくても、再生するには音声を残すか解除するかを選んで保存する必要があります。`
                : '保存済みの音声は元の本文のままです。保存時の本文と現在の本文を比べて、音声の扱いを選んでください。'}
            </small>
            {speakerReview && (
              <div className="script-compare" data-review-speakers>
                <div><span>変更前の話者</span><p data-review-original-speaker data-i18n-ignore>{reviewOriginalName}</p></div>
                <div><span>変更後の話者</span><p data-review-current-speaker data-i18n-ignore>{actorName}</p></div>
              </div>
            )}
            <div className="script-compare">
              <div><span>保存時の本文</span><p data-review-original data-i18n-ignore>{originalText ?? ''}</p></div>
              <div><span>現在の本文</span><p data-review-current data-i18n-ignore>{draft}</p></div>
            </div>
            <div className="script-review-actions">
              <button type="button" data-voice-keep aria-pressed={decisions[safeIndex] === 'keep'} onClick={() => decide('keep')}>音声を残す</button>
              <button type="button" data-voice-detach aria-pressed={decisions[safeIndex] === 'detach'} onClick={() => decide('detach')}>音声を解除</button>
            </div>
          </section>
        )}
        {!reviewPending && currentLine.voiceReview && (
          <section className="script-review" data-review data-status={reviewStatus} aria-label="音声の確認">
            <strong>
              {speakerReview
                ? (reviewStatus === 'keep' ? '変更前の音声を残す（保存で確定）' : '音声を解除（保存で確定）')
                : (reviewStatus === 'keep' ? '音声を残す（保存で確定）' : '音声を解除（保存で確定）')}
            </strong>
            <small>
              {speakerReview
                ? `変更前の話者「${reviewOriginalName}」の音声の扱いを選び直せます。`
                : '保存時の本文と現在の本文を比べて選び直せます。'}
            </small>
            {speakerReview && (
              <div className="script-compare" data-review-speakers>
                <div><span>変更前の話者</span><p data-review-original-speaker data-i18n-ignore>{reviewOriginalName}</p></div>
                <div><span>変更後の話者</span><p data-review-current-speaker data-i18n-ignore>{actorName}</p></div>
              </div>
            )}
            <div className="script-compare">
              <div><span>保存時の本文</span><p data-review-original data-i18n-ignore>{originalText ?? ''}</p></div>
              <div><span>現在の本文</span><p data-review-current data-i18n-ignore>{draft}</p></div>
            </div>
            <div className="script-review-actions">
              <button
                type="button"
                data-voice-keep
                aria-pressed={reviewStatus === 'keep'}
                onClick={() => {
                  if (reviewStatus === 'detach' && (detached.length > 0 || typeof baseLine.voiceReview?.detachedTakeId === 'string')) openReadopt();
                  else decide('keep');
                }}
              >音声を残す</button>
              <button type="button" data-voice-detach aria-pressed={reviewStatus === 'detach'} onClick={() => decide('detach')}>音声を解除</button>
            </div>
          </section>
        )}

        {(detached.length > 0 || typeof baseLine.voiceReview?.detachedTakeId === 'string' || baseLine.voiceReview?.status === 'detach') && (
          <section className="script-detached" data-detached aria-label="解除した音声">
            <strong>解除した音声があります（{detached.length > 0 ? `${detached.length}件` : 'テイク'}）</strong>
            {speakerReview && (
              <small>変更前の話者：<span data-detached-speaker data-i18n-ignore>{reviewOriginalName}</span></small>
            )}
            {detachedOriginal
              ? <small>元の本文：<span data-detached-original data-i18n-ignore>{detachedOriginal}</span></small>
              : <small data-detached-unknown>元の本文は不明です。現在の本文と一致するか確認できません。</small>}
            {readoptBlocked && <small data-readopt-blocked>本文が元の本文と異なるため、この音声は再採用できません。本文を元の本文に戻すと再採用できます。</small>}
            <button
              ref={readoptBtnRef}
              type="button"
              data-voice-readopt
              disabled={readoptBlocked || busy || dupBusy || !!confirm || !!dup || !!structure || !!move || !!trash || !!speakerChange || readoptDialogOpen}
              aria-pressed={decisions[safeIndex] === 'keep'}
              onClick={openReadopt}
            >音声を再採用</button>
          </section>
        )}

        <div className="script-field">
                  <span style={{display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8}}>
                    <span><label htmlFor={fieldInputId}>本文（<span data-i18n-ignore>{actorName}</span>）</label></span>
                    <button
                      type="button"
                      data-script-asr-open
                      disabled={busy}
                      onClick={() => setAsrOpen(true)}
                      style={{fontSize: 11, padding: '2px 8px'}}
                    >
                      🎙 音声から文字起こし
                    </button>
                  </span>
                  <textarea id={fieldInputId}
                    aria-label="本文"
                    value={draft}
                    rows={3}
                    spellCheck={false}
                    onChange={e => changeText(e.target.value)}
                    onKeyDown={areaKeyDown}
                  />
                </div>

        <div className="script-tools">
          <div className="script-tool-group" data-history="text" aria-label="本文の履歴">
            <small>本文</small>
            <button type="button" data-undo aria-label="本文を元に戻す" disabled={!canUndo} onClick={undo}>↶ 元に戻す</button>
            <button type="button" data-redo aria-label="本文をやり直す" disabled={!canRedo} onClick={redo}>↷ やり直す</button>
          </div>
          <div className="script-tool-group" data-history="structure" aria-label="行の追加・削除・移動の履歴">
            <small>行の追加・削除・移動</small>
            <button
              type="button"
              data-structure-undo
              aria-label="構造を元に戻す"
              title="行の追加・削除・移動を元に戻す"
              disabled={!canUndoStructure || busy || dupBusy || !!structure || !!move || !!trash || !!speakerChange || readoptDialogOpen}
              onClick={() => requestStructureHistory('undo')}
            >↶ 構造を元に戻す</button>
            <button
              type="button"
              data-structure-redo
              aria-label="構造をやり直す"
              title="行の追加・削除・移動をやり直す"
              disabled={!canRedoStructure || busy || dupBusy || !!structure || !!move || !!trash || !!speakerChange || readoptDialogOpen}
              onClick={() => requestStructureHistory('redo')}
            >↷ 構造をやり直す</button>
          </div>
          <small>{isEdited ? '編集済み（未保存）' : '変更なし'}</small>
        </div>

        <DramaAssistant key={`${work.id}:${safeIndex}:${baseLine.lineId}:${baseLine.text}`} index={safeIndex} lines={script.lines} applyBatch={applyBatch} source={currentLine.text??''} cast={workScript.cast} dirty={dirty} busy={busy||infoOnlyBusy||dupBusy||!!structure||!!move||!!trash||!!speakerChange||readoptDialogOpen||lineInfoOnly} apply={applyDrama}/>
        {lineInfoOnly && (
          <small className="script-info-only-drama-note" data-drama-blocked>
            情報のみの行は台本化アシスタントで分割できません。情報のみを解除してから操作してください。
          </small>
        )}
        <TranslationPanel key={work.id} card={work.card} workId={work.id} lines={lines} cast={cast} index={safeIndex} disabled={dirty||busy||infoOnlyBusy||dupBusy||!!structure||!!move||!!trash||!!speakerChange||readoptDialogOpen} registerDraftGuard={guard=>{childDraftGuardRef.current=guard}}/>
        <section className="script-preview" aria-label="プレビュー" data-preview>
          <strong>プレビュー</strong>
          <p data-preview-line data-i18n-ignore="">{previewLine}</p>
          <small>読み上げプレビュー：<span data-preview-reading data-i18n-ignore="">{reading}</span></small>
        </section>

        {(isEdited || !!currentLine.voiceReview || detached.length > 0) && (
          <section className="script-guide" data-take-guide aria-label="音声編集の案内">
            <small>本文を変更しても音声は自動生成されません。新しい音声が必要な場合は、音声編集から手動でテイクを生成してください。</small>
            <button type="button" data-open-take onClick={openTake}>音声編集を開く（{safeIndex + 1}行目）</button>
          </section>
        )}
      </div>

      <footer>
        {error && <span role="alert" className="script-error">{error}</span>}
        <small className="script-scope" data-scope-note>本文の編集は本文のみに反映されます（行の追加・削除・移動は別の構造履歴です）</small>
        <button type="button" data-insert-open disabled={busy || dupBusy || !!structure || !!move || !!trash || !!speakerChange || readoptDialogOpen} onClick={() => openStructure('insert')}>行を追加</button>
        <button type="button" data-move-open disabled={busy || dupBusy || !!structure || !!move || !!trash || !!speakerChange || readoptDialogOpen} onClick={openMove}>行を移動</button>
        <button type="button" data-delete-open disabled={busy || dupBusy || !!structure || !!move || !!trash || !!speakerChange || readoptDialogOpen} onClick={() => openStructure('delete')}>行を削除</button>
        <button type="button" data-duplicate-open disabled={busy || dupBusy || !!structure || !!move || !!trash || !!speakerChange || readoptDialogOpen} onClick={openDuplicate}>行を複製</button>
        <button type="button" data-line-trash-open disabled={busy || dupBusy || !!structure || !!move || !!trash || !!speakerChange || readoptDialogOpen} onClick={openTrash}>削除した行</button>
        <button type="button" data-script-keep title={dirty ? '先に本文を保存してください' : 'この行からの場面を、あとで見直せる思い出にします'} disabled={dirty || busy || dupBusy || !!structure || !!move || !!trash || !!speakerChange || readoptDialogOpen} onClick={() => useEpisodes.setState({keep: {from: 'script', index: safeIndex}})}>思い出に残す</button>
        <button type="button" data-script-cancel disabled={busy || readoptDialogOpen} onClick={requestClose}>キャンセル</button>
        <button type="button" className="primary" data-script-save disabled={!dirty || busy || readoptDialogOpen} onClick={() => void save()}>{busy ? '保存中…' : '保存'}</button>
      </footer>

      {confirm && (
        <div className="script-confirm" role="alertdialog" aria-modal="true" aria-label="未保存の変更">
          <div>
            <strong>未保存の変更があります</strong>
            <p>本文の変更を保存せずに{actionWord}と、編集内容は失われます。</p>
            {childDraftGuardRef.current?.hasPending() && (
              <p data-confirm-draft-note>{t('翻訳の未保存下書きもあります。破棄の確認後に閉じます。', undefined, uiLang)}</p>
            )}
            {error && <div role="alert" className="script-error">{error}</div>}
            <div className="script-confirm-actions">
              <button type="button" data-confirm-save disabled={busy} onClick={() => void confirmSave()}>{busy ? '保存中…' : `保存して${actionWord}`}</button>
              <button type="button" data-confirm-discard disabled={busy} onClick={confirmDiscard}>{`保存せず${actionWord}`}</button>
              <button type="button" data-confirm-cancel disabled={busy} autoFocus onClick={() => { setConfirm(null); setError(''); restoreMinimizedAfterCancel(); }}>キャンセル</button>
            </div>
          </div>
        </div>
      )}

      {dup && (
        <div className="script-confirm script-dup" role="alertdialog" aria-modal="true" aria-label="行を複製" data-dup-dialog data-stage={dup.stage}>
          <div>
            {dup.stage === 'save-needed' ? (
              <>
                <strong>未保存の変更があります</strong>
                <p>行を複製するには、先に本文の変更を保存してください。保存せずに複製することはできません。</p>
                {error && <div role="alert" className="script-error">{error}</div>}
                <div className="script-confirm-actions">
                  <button type="button" data-dup-save disabled={busy || dupBusy} onClick={() => void saveThenOptions()}>{busy ? '保存中…' : '保存して複製へ'}</button>
                  <button type="button" data-dup-cancel disabled={busy || dupBusy} autoFocus onClick={closeDup}>キャンセル</button>
                </div>
              </>
            ) : (
              <>
                <strong>行を複製</strong>
                <p>{dup.index + 1}行目（{dupActorName}）の直後に、新しい行として複製します。複製した行には新しい行IDが付きます。</p>
                <small className="script-dup-fixed">話者と本文は常に複製されます。</small>
                <div className="script-dup-options">
                  <label>
                    <input
                      type="checkbox"
                      data-dup-appearance
                      checked={dupOptions.appearance}
                      onChange={e => setDupOptions(prev => ({...prev, appearance: e.target.checked}))}
                    />
                    <span>見た目（表情・衣装など）</span>
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      data-dup-voice
                      checked={dupHasVoice && dupOptions.voice}
                      disabled={!dupHasVoice}
                      onChange={e => setDupOptions(prev => ({...prev, voice: e.target.checked}))}
                    />
                    <span>採用中の音声{dupHasVoice ? '' : '（この行にはありません）'}</span>
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      data-dup-direction
                      checked={dupHasDirection && dupOptions.direction}
                      disabled={!dupHasDirection}
                      onChange={e => setDupOptions(prev => ({...prev, direction: e.target.checked}))}
                    />
                    <span>行だけの演出{dupHasDirection ? '' : '（この行にはありません）'}</span>
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      data-dup-se
                      checked={dupSeCount > 0 && dupOptions.se}
                      disabled={dupSeCount === 0}
                      onChange={e => setDupOptions(prev => ({...prev, se: e.target.checked}))}
                    />
                    <span>この行から始まる効果音（{dupSeCount > 0 ? `${dupSeCount}件` : 'なし'}）</span>
                  </label>
                </div>
                <div className="script-dup-notes">
                  <small data-dup-unsupported>読み上げ文と演技はテイク内の設定で、行の項目ではないため複製できません。</small>
                  <small data-dup-excluded>登場・退場・入れ替え、場面、CG、BGM・環境音、素材メモは複製されません。</small>
                  <small data-dup-ranges>BGM・環境音やCGなど複数行にまたがる連続した範囲は複製されず、挿入した行を通る同じ連続範囲として引き継がれます。</small>
                </div>
                {dupError && <div role="alert" className="script-error">{dupError}</div>}
                <div className="script-confirm-actions">
                  <button type="button" className="primary" data-dup-confirm disabled={dupBusy || busy} onClick={() => void confirmDuplicate()}>{dupBusy ? '複製中…' : 'この内容で複製'}</button>
                  <button type="button" data-dup-cancel disabled={dupBusy || busy} autoFocus onClick={closeDup}>キャンセル</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
      {structure && (
        <StructureDialog
          key={`${structure.mode}:${structure.id}`}
          mode={structure.mode}
          script={base}
          index={Math.max(0, Math.min(structure.index, Math.max(0, lines.length - 1)))}
          cast={cast}
          dirty={dirty}
          busy={busy || dupBusy}
          onCancel={closeStructure}
          onSaveFirst={persistDraftCore}
          onInsert={applyInsert}
          onDelete={applyDelete}
          onHistory={runStructureHistory}
        />
      )}
      {move && (
        <MoveDialog
          key={`move:${move.id}`}
          script={base}
          index={Math.max(0, Math.min(move.index, Math.max(0, lines.length - 1)))}
          cast={cast}
          dirty={dirty}
          busy={busy || dupBusy}
          onCancel={closeMove}
          onSaveFirst={persistDraftCore}
          onMove={applyMove}
        />
      )}
      {trash && (
        <LineTrashDialog
          key={`trash:${trash.id}`}
          script={base}
          cast={cast}
          dirty={dirty}
          busy={busy || dupBusy}
          onCancel={closeTrash}
          onSaveFirst={persistDraftCore}
          onList={loadDeletedLines}
          onRestore={restoreDeletedLine}
          onPurge={purgeDeletedLineById}
        />
      )}
      {speakerChange && (
        <SpeakerDialog
          key={`speaker:${speakerChange.id}`}
          script={base}
          index={Math.max(0, Math.min(speakerChange.index, Math.max(0, lines.length - 1)))}
          cast={cast}
          dirty={dirty}
          busy={busy || dupBusy}
          onCancel={closeSpeakerChange}
          onSaveFirst={persistDraftCore}
          onConfirm={applySpeakerChange}
        />
      )}
      {readopt && (
        <div
          className="script-confirm script-speaker script-readopt"
          role="alertdialog"
          aria-modal="true"
          aria-label="音声を再採用"
          data-readopt-dialog
        >
          <div>
            <strong>音声を再採用</strong>
            <p>
              {readopt.index + 1}行目（{readoptSpeaker}）で解除した音声から、採用する音声を1つ選んでください。選んだ音声は「保存」で反映されます。
            </p>
            <small>試聴しても新しい音声は生成されません。保存済みのテイクとメモは削除されません。</small>
            {!detachedOriginal && (
              <small data-readopt-unknown-original>元の本文は不明です。現在の本文と一致するか確認できません。</small>
            )}
            {formerMissing && (
              <small data-readopt-missing>以前の保存テイクは見つかりませんでした。</small>
            )}
            <fieldset className="script-speaker-decisions" data-readopt-options aria-label="採用する音声">
              <legend>採用する音声</legend>
              {formerTake && renderReadoptTakeOption(formerTake, true)}
              {readoptParts.length > 0 && renderReadoptOptionCard({
                kind: 'embedded',
                token: 'embedded',
                title: '同梱音声（元の音声）',
                detail: '保存済みテイクは採用せず、同梱音声だけを戻します。',
              })}
              {otherReadoptTakes.map(take => renderReadoptTakeOption(take, false))}
            </fieldset>
            {!readoptHasSources && (
              <small data-readopt-empty>再採用できる音声がありません。</small>
            )}
            {readoptError && <div role="alert" className="script-error" data-readopt-error>{readoptError}</div>}
            <div className="script-confirm-actions">
              <button
                type="button"
                className="primary"
                data-readopt-confirm
                disabled={!readopt.selection || busy}
                onClick={confirmReadopt}
              >この音声を再採用</button>
              <button
                type="button"
                data-readopt-cancel
                disabled={busy}
                autoFocus
                onClick={closeReadopt}
              >キャンセル</button>
            </div>
          </div>
        </div>
      )}
    </dialog>
    {lookOpen && (
      <LookEditor
        key={`${work.id}:${safeIndex}`}
        work={work}
        script={script}
        index={safeIndex}
        lineCount={lines.length}
        busy={busy || dupBusy}
        cancelRef={lookCancelRef}
        savingRef={lookBusyRef}
        onClose={closeLookPanel}
      />
    )}
    {castOpen && cuePanel === 'backdrop' && (
      <BackdropEditor
        key={`${work.id}:${safeIndex}`}
        work={work}
        script={workScript}
        index={safeIndex}
        busy={busy || dupBusy}
        cancelRef={castCancelRef}
        savingRef={castBusyRef}
        onClose={result => closeCastPanel(result)}
      />
    )}
    {castOpen && cuePanel === 'cast' && (
      <CastEditor
        key={`${work.id}:${safeIndex}`}
        work={work}
        script={workScript}
        index={safeIndex}
        lineCount={lines.length}
        busy={busy || dupBusy}
        cancelRef={castCancelRef}
        savingRef={castBusyRef}
        onClose={closeCastPanel}
      />
    )}
    <AsrTranscribeModal
      open={asrOpen}
      onClose={() => setAsrOpen(false)}
      insertLabel={`${safeIndex + 1}行目の本文へ反映`}
      onInsertText={(text) => {
        const next = draft.trim() ? `${draft.trim()}\n${text}` : text;
        changeText(next);
      }}
    />
    </>
  );
}