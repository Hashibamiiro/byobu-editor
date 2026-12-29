import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useViewerStore } from '../store/useViewerStore';
import {
  assignBoardHotkey,
  countRosterNotes,
  extractWorldManifest,
  filterRosterNotesForCast,
  filterWorldRosterNotesForCast,
  isRosterNoteEmpty,
  MAX_WORLD_ROSTER_NOTES,
  sanitizeByobuEngineManifest,
  sanitizeWorldManifest,
  type ByobuEngineManifest,
  type ByobuWorldManifest,
  type WorldAxis,
  type WorldAxisOption,
  type WorldAxisDock,
  type WorldAxisReveal,
  type WorldAxisSurface,
  type WorldBoardCard,
  type WorldBoardCardLayout,
  type WorldBoardKind,
  type WorldButton,
  type WorldMapPin,
  type WorldPinBoard,
  type WorldRosterNote,
  type WorldStatusItem,
} from '../core/interactiveBoard';
import {
  listWorldMergeConflictMessages,
  WORLD_MERGE_APPLIED_NOTICE,
  WORLD_MERGE_CONFLICT_NOTICE,
  type WorldMergeConflict,
} from '../core/worldManifestMerge';
import { listLocalizedWorldMergeConflictMessages } from '../core/worldMergeMessages';
import { t, useLanguage } from '../i18n/runtime';
import { db } from '../db/database';
import { AssetImg } from './AssetImg';
import { BackdropCueFields } from './BackdropCueFields';
import { FloatingPane } from './FloatingPane';
import { WorldEngineEditorTab } from './WorldEngineEditorTab';
import { WorldSceneEditorTab } from './WorldSceneEditorTab';
import './llmSettings.css';

function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function rosterCastIdsForCard(card: any): string[] {
  const cast = card?.data?.extensions?.byobu?.cast;
  if (!cast || typeof cast !== 'object' || Array.isArray(cast)) return [];
  return Object.entries<any>(cast)
    .filter(([id, actor]) => id !== 'narrator' && actor && typeof actor === 'object' && !Array.isArray(actor))
    .map(([id]) => id);
}

type EditorTab = 'boards' | 'axes' | 'scenes' | 'status' | 'roster' | 'engine';

export const WorldBoardEditorModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const activeCartridge = useViewerStore((s) => s.activeCartridge);
  const saveWorldManifest = useViewerStore((s) => s.saveWorldManifest);
  const saveEngineManifest = useViewerStore((s) => s.saveEngineManifest);
  const addImageAsset = useViewerStore((s) => s.addImageAsset);
  const addAudioAsset = useViewerStore((s) => s.addAudioAsset);
  const setBoardEditorDirty = useViewerStore((s) => s.setBoardEditorDirty);
  const lang = useLanguage();

  const castActors = useMemo(() => {
    const cast = activeCartridge?.card.data.extensions?.byobu?.cast;
    if (!cast || typeof cast !== 'object') return [];
    return Object.entries<any>(cast)
      .filter(([id, a]) => id !== 'narrator' && a && typeof a === 'object')
      .map(([id, a]) => ({
        id,
        name: typeof a.name === 'string' && a.name.trim() ? a.name.trim() : id,
      }));
  }, [activeCartridge]);
  const castIds = useMemo(() => castActors.map((actor) => actor.id), [castActors]);

  const [tab, setTab] = useState<EditorTab>('boards');
  const [draft, setDraftState] = useState<ByobuWorldManifest>(() => {
    if (!activeCartridge) {
      return { version: 2, axes: [], boards: [], statusItems: [], rosterNotes: {} };
    }
    const extracted = filterWorldRosterNotesForCast(extractWorldManifest(activeCartridge.card), castIds);
    // Keep every non-empty cast memo (including over-cap rows) so the editor
    // can show the real count and ask the user to empty the excess explicitly.
    const rawNotes = (activeCartridge.card as any)?.data?.extensions?.byobuWorld?.rosterNotes;
    const rosterNotes = rawNotes && typeof rawNotes === 'object' && !Array.isArray(rawNotes)
      ? filterRosterNotesForCast(rawNotes, castIds)
      : (extracted.rosterNotes ?? {});
    return { ...extracted, rosterNotes };
  });
  const [engineDraft, setEngineDraftState] = useState<ByobuEngineManifest | null>(() =>
    activeCartridge
      ? sanitizeByobuEngineManifest(activeCartridge.card.data.extensions?.byobuEngine)
      : null,
  );
  const [imageAssets, setImageAssets] = useState<string[]>([]);
  const [audioAssets, setAudioAssets] = useState<string[]>([]);
  const [allAssets, setAllAssets] = useState<string[]>([]);
  const [assetTick, setAssetTick] = useState(0);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [conflictDetails, setConflictDetails] = useState<string[]>([]);
  const [conflictItems, setConflictItems] = useState<WorldMergeConflict[]>([]);

  const [selectedBoardId, setSelectedBoardId] = useState<string>(() => draft.boards[0]?.id ?? '');
  const [selectedPinId, setSelectedPinId] = useState<string>('');
  const [rawListTexts, setRawListTexts] = useState<Record<string, string>>({});
  const savingRef = useRef(false);
  // An upload assigns its image when it finishes, so it must not overlap a save or a close.
  const uploadingRef = useRef(false);
  const savedSnapRef = useRef<string>(JSON.stringify({ draft, engineDraft }));
  const baseRef = useRef<{ draft: ByobuWorldManifest; engineDraft: ByobuEngineManifest | null }>({
    draft: JSON.parse(JSON.stringify(draft)),
    engineDraft: engineDraft ? JSON.parse(JSON.stringify(engineDraft)) : null,
  });
  const stageRef = useRef<HTMLDivElement>(null);
  const bgUploadRef = useRef<HTMLInputElement>(null);
  const pinUploadRef = useRef<HTMLInputElement>(null);
  const draggingPinRef = useRef<{ boardId: string; pinId: string; pointerId: number; moved: boolean } | null>(null);
  const suppressNextClickRef = useRef(false);

  // Editing is frozen while a save is pending; programmatic events from the
  // disabled fieldset are ignored too so a pending snapshot cannot go stale.
  const setDraft = (updater: React.SetStateAction<ByobuWorldManifest>) => {
    if (savingRef.current) return;
    setDraftState(updater);
  };
  const setEngineDraft = (updater: React.SetStateAction<ByobuEngineManifest | null>) => {
    if (savingRef.current) return;
    setEngineDraftState(updater);
  };

  useEffect(() => {
    if (!activeCartridge) return;
    let alive = true;
    void db.assets
      .where('cartridgeId')
      .equals(activeCartridge.id)
      .toArray()
      .then((rows) => {
        if (!alive) return;
        const imgs = rows
          .filter((r) => r.mime.startsWith('image/'))
          .map((r) => r.name)
          .sort();
        setImageAssets(imgs);
        setAudioAssets(rows.filter((r) => r.mime.startsWith('audio/')).map((r) => r.name).sort());
        setAllAssets(rows.map((r) => r.name).sort());
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [activeCartridge?.id, assetTick]);

  const isDirtyNow = JSON.stringify({ draft, engineDraft }) !== savedSnapRef.current;
  useEffect(() => {
    setBoardEditorDirty(isDirtyNow);
    return () => setBoardEditorDirty(false);
  }, [isDirtyNow, setBoardEditorDirty]);

  const requestClose = () => {
    if (savingRef.current || uploadingRef.current) return;
    const isDirty = JSON.stringify({ draft, engineDraft }) !== savedSnapRef.current;
    if (isDirty && !window.confirm(t('未保存の変更があります。破棄して閉じますか？', undefined, lang))) {
      return;
    }
    setBoardEditorDirty(false);
    onClose();
  };
  const requestCloseRef = useRef(requestClose);
  requestCloseRef.current = requestClose;

  const [escape] = useState(() => () => requestCloseRef.current());

  const rosterCount = useMemo(
    () => countRosterNotes(filterRosterNotesForCast(draft.rosterNotes, castIds)),
    [draft.rosterNotes, castIds],
  );
  const localizedConflictLines = useMemo(
    () => (conflictItems.length > 0
      ? listLocalizedWorldMergeConflictMessages(conflictItems, lang)
      : conflictDetails),
    [conflictItems, conflictDetails, lang],
  );

  if (!activeCartridge) return null;

  const activeBoard: WorldPinBoard | null =
    draft.boards.find((b) => b.id === selectedBoardId) ?? draft.boards[0] ?? null;
  const activePin: WorldMapPin | null =
    activeBoard?.pins.find((p) => p.id === selectedPinId) ?? activeBoard?.pins[0] ?? null;

  const patchBoard = (boardId: string, patch: Partial<WorldPinBoard>) => {
    setDraft((prev) => ({
      ...prev,
      boards: prev.boards.map((b) => (b.id === boardId ? { ...b, ...patch } : b)),
    }));
  };

  const setBoardHotkey = (boardId: string, key: string) => {
    setDraft((prev) => assignBoardHotkey(prev, boardId, key));
  };

  const patchPin = (boardId: string, pinId: string, patch: Partial<WorldMapPin>) => {
    setDraft((prev) => ({
      ...prev,
      boards: prev.boards.map((b) =>
        b.id === boardId
          ? { ...b, pins: b.pins.map((p) => (p.id === pinId ? { ...p, ...patch } : p)) }
          : b,
      ),
    }));
  };

  const handleUploadImage = async (file: File | null, target: 'boardBg' | 'pinPreview') => {
    if (!file || !activeBoard || savingRef.current || uploadingRef.current) return;
    uploadingRef.current = true;
    setUploading(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const savedName = await addImageAsset(file, activeCartridge.id);
      setAssetTick((t) => t + 1);
      if (target === 'boardBg') {
        patchBoard(activeBoard.id, { backgroundImage: savedName });
        setStatusMsg(`背景画像「${savedName}」を素材へ追加し設定しました。`);
      } else if (activePin) {
        patchPin(activeBoard.id, activePin.id, { previewImage: savedName });
        setStatusMsg(`プレビュー画像「${savedName}」を素材へ追加し設定しました。`);
      }
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : '画像の読み込みに失敗しました。');
    } finally {
      uploadingRef.current = false;
      setUploading(false);
      if (bgUploadRef.current) bgUploadRef.current.value = '';
      if (pinUploadRef.current) pinUploadRef.current.value = '';
    }
  };

  const handleAddAudio = async (file: File): Promise<string | null> => {
    if (savingRef.current || uploadingRef.current) return null;
    uploadingRef.current = true;
    setUploading(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const savedName = await addAudioAsset(file, activeCartridge.id);
      setAudioAssets((all) => [...new Set([...all, savedName])].sort());
      setAssetTick((n) => n + 1);
      return savedName;
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : '音声を追加できませんでした。');
      return null;
    } finally {
      uploadingRef.current = false;
      setUploading(false);
    }
  };

  const handleAddBoard = () => {
    if (draft.boards.length >= 12) {
      setErrorMsg('ボードは最大 12 件まで作成できます。');
      return;
    }
    setErrorMsg('');
    const created: WorldPinBoard = {
      id: uid('board'),
      label: draft.boards.length === 0 ? '地図' : `ボード ${draft.boards.length + 1}`,
      backgroundImage: imageAssets[0] ?? '',
      pins: [],
      timeOptions: ['朝', '昼', '夕方', '夜'],
      actionOptions: ['移動する', '会いに行く', '調べる'],
    };
    setDraft((prev) => ({ ...prev, boards: [...prev.boards, created] }));
    setSelectedBoardId(created.id);
    setSelectedPinId('');
  };

  const clientToPercent = (clientX: number, clientY: number): { x: number; y: number } | null => {
    const el = stageRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return {
      x: Math.max(0, Math.min(100, Math.round(((clientX - rect.left) / rect.width) * 1000) / 10)),
      y: Math.max(0, Math.min(100, Math.round(((clientY - rect.top) / rect.height) * 1000) / 10)),
    };
  };

  const handleStageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!activeBoard) return;
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      return;
    }
    if (activeBoard.pins.length >= 64) {
      setErrorMsg('ピンは 1 ボードあたり最大 64 件まで配置できます。');
      return;
    }
    const pt = clientToPercent(e.clientX, e.clientY);
    if (!pt) return;
    const createdPin: WorldMapPin = {
      id: uid('pin'),
      label: `場所 ${activeBoard.pins.length + 1}`,
      x: pt.x,
      y: pt.y,
    };
    patchBoard(activeBoard.id, { pins: [...activeBoard.pins, createdPin] });
    setSelectedPinId(createdPin.id);
  };

  const handlePinPointerDown = (e: React.PointerEvent<HTMLButtonElement>, pinId: string) => {
    if (e.button !== 0 || !activeBoard) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setSelectedPinId(pinId);
    draggingPinRef.current = { boardId: activeBoard.id, pinId, pointerId: e.pointerId, moved: false };
  };

  const handlePinPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = draggingPinRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    const pt = clientToPercent(e.clientX, e.clientY);
    if (!pt) return;
    drag.moved = true;
    patchPin(drag.boardId, drag.pinId, { x: pt.x, y: pt.y });
  };

  const handlePinPointerUp = (e: React.PointerEvent<HTMLButtonElement>, isCancel = false) => {
    const drag = draggingPinRef.current;
    if (drag && drag.pointerId === e.pointerId) {
      e.stopPropagation();
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      if (drag.moved && !isCancel) {
        suppressNextClickRef.current = true;
        window.setTimeout(() => {
          suppressNextClickRef.current = false;
        }, 0);
      }
      draggingPinRef.current = null;
    }
  };

  const handleAddAxis = () => {
    if (draft.axes.length >= 24) {
      setErrorMsg('カスタム軸は最大 24 件まで作成できます。');
      return;
    }
    setErrorMsg('');
    const created: WorldAxis = {
      id: uid('axis'),
      label: `軸 ${draft.axes.length + 1}`,
      target: 'stage',
      applyMode: 'confirm',
      options: [
        { id: uid('opt'), label: '選択肢 1' },
        { id: uid('opt'), label: '選択肢 2' },
      ],
    };
    setDraft((prev) => ({ ...prev, axes: [...prev.axes, created] }));
  };

  const handleAddStatus = () => {
    if (draft.statusItems.length >= 16) {
      setErrorMsg('ステータス項目は最大 16 件まで作成できます。');
      return;
    }
    setErrorMsg('');
    const created: WorldStatusItem = {
      id: uid('st'),
      label: '日時',
      value: '1日目 10:00',
      kind: 'text',
    };
    setDraft((prev) => ({ ...prev, statusItems: [...prev.statusItems, created] }));
  };

  const showMergeConflict = (conflicts: WorldMergeConflict[]) => {
    setErrorMsg(WORLD_MERGE_CONFLICT_NOTICE);
    setConflictDetails(listWorldMergeConflictMessages(conflicts));
    setConflictItems(conflicts);
  };

  const updateRosterNote = (actorId: string, patch: Partial<WorldRosterNote>) => {
    if (savingRef.current) return;
    const prevNotes = draft.rosterNotes ?? {};
    const prevNote = prevNotes[actorId] ?? {};
    const nextNote = { ...prevNote, ...patch };
    if (isRosterNoteEmpty(prevNote) && !isRosterNoteEmpty(nextNote)) {
      const activeCount = countRosterNotes(filterRosterNotesForCast(prevNotes, castIds));
      if (activeCount >= MAX_WORLD_ROSTER_NOTES) {
        setErrorMsg('人物名簿のメモは最大 64 人分までです。超過分を空にしてから保存してください。');
        return;
      }
    }
    if (errorMsg === '人物名簿のメモは最大 64 人分までです。超過分を空にしてから保存してください。') {
      setErrorMsg('');
    }
    setDraft((prev) => {
      const notes = { ...(prev.rosterNotes ?? {}) };
      const merged = { ...(notes[actorId] ?? {}), ...patch };
      if (isRosterNoteEmpty(merged)) delete notes[actorId];
      else notes[actorId] = merged;
      return { ...prev, rosterNotes: notes };
    });
  };

  const handleSave = async () => {
    if (savingRef.current || uploadingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setErrorMsg('');
    setStatusMsg('');
    setConflictDetails([]);
    setConflictItems([]);
    try {
      const preparedDraft = filterWorldRosterNotesForCast(draft, castIds);
      // Older works may hold more memos. They block a world save, not one of Lua alone.
      const normalized = sanitizeWorldManifest(preparedDraft, { rosterLimit: Number.POSITIVE_INFINITY, preserveRosterText: true });
      const normalizedEngine = engineDraft ? sanitizeByobuEngineManifest(engineDraft) : null;
      if (engineDraft && !normalizedEngine) {
        throw Error('Lua スクリプトが空か上限（512KB）を超えているため保存できませんでした。');
      }
      const baseSnap = baseRef.current;
      const worldUnchanged = JSON.stringify(normalized) === JSON.stringify(baseSnap.draft);
      const engineChanged = JSON.stringify(normalizedEngine) !== JSON.stringify(baseSnap.engineDraft);
      if (!(worldUnchanged && engineChanged) && countRosterNotes(normalized.rosterNotes) > MAX_WORLD_ROSTER_NOTES) {
        throw Error('人物名簿のメモは最大 64 人分までです。超過分を空にしてから保存してください。');
      }
      let nextDraft = normalized;
      let nextEngine = normalizedEngine;
      let mergedFromOtherTab = false;
      if (worldUnchanged && engineChanged) {
        // Only Lua changed: merge engine against the latest record in one transaction.
        const engineResult = await saveEngineManifest(normalizedEngine, activeCartridge.id, baseSnap.engineDraft);
        if (!engineResult.ok) {
          showMergeConflict(engineResult.conflicts);
          return;
        }
        nextEngine = engineResult.engine;
        mergedFromOtherTab = engineResult.mergedLatest;
        // Another tab may have added/changed boards while only Lua was edited here.
        // Adopt the stored latest world so the open editor never keeps a stale board list.
        const latestCartridge = useViewerStore.getState().activeCartridge;
        if (latestCartridge && latestCartridge.id === activeCartridge.id) {
          const latestWorld = extractWorldManifest(latestCartridge.card);
          // extractWorldManifest builds a new, display-bounded object. Restore the raw
          // roster on that local copy before using it as the next editable baseline.
          const rawWorld = latestCartridge.card.data.extensions?.byobuWorld as ByobuWorldManifest | undefined;
          latestWorld.rosterNotes = rawWorld?.rosterNotes ?? latestWorld.rosterNotes;
          const latestWorldPruned = filterWorldRosterNotesForCast(
            latestWorld,
            rosterCastIdsForCard(latestCartridge.card),
          );
          if (JSON.stringify(latestWorldPruned) !== JSON.stringify(normalized)) {
            nextDraft = latestWorldPruned;
            mergedFromOtherTab = true;
          }
        }
      } else {
        // Three-way merge world + engine against the latest record inside the write transaction.
        const result = await saveWorldManifest(normalized, activeCartridge.id, {
          base: baseSnap.draft,
          engineBase: baseSnap.engineDraft,
          engineDraft: normalizedEngine,
        });
        if (!result.ok) {
          showMergeConflict(result.conflicts);
          return;
        }
        nextDraft = result.manifest;
        if (result.engine !== undefined) nextEngine = result.engine;
        mergedFromOtherTab = result.mergedLatest || !!result.engineMergedLatest;
      }
      const latestCartridge = useViewerStore.getState().activeCartridge;
      const latestCastIds =
        latestCartridge && latestCartridge.id === activeCartridge.id
          ? rosterCastIdsForCard(latestCartridge.card)
          : castIds;
      nextDraft = sanitizeWorldManifest(filterWorldRosterNotesForCast(nextDraft, latestCastIds), {
        rosterLimit: Number.POSITIVE_INFINITY, preserveRosterText: true,
      });
      setDraftState(nextDraft);
      setEngineDraftState(nextEngine);
      baseRef.current = {
        draft: JSON.parse(JSON.stringify(nextDraft)),
        engineDraft: nextEngine ? JSON.parse(JSON.stringify(nextEngine)) : null,
      };
      savedSnapRef.current = JSON.stringify({ draft: nextDraft, engineDraft: nextEngine });
      setRawListTexts({});
      setStatusMsg(
        mergedFromOtherTab
          ? WORLD_MERGE_APPLIED_NOTICE
          : '世界設定（ボード・軸・ステータス・名簿・エンジン）を保存しました。',
      );
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : '保存に失敗しました。');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <FloatingPane
      title={`世界・ボード編集（${activeCartridge.name}）`}
      ariaLabel="世界・ボード編集"
      defaultSide="right"
      onEscape={escape}
      escapeOnlyOpen
      headerActions={
        <button
          type="button"
          className="byobu-world-pill byobu-world-pill--active"
          data-world-editor-save
          disabled={saving || uploading}
          aria-busy={saving || uploading}
          onClick={() => void handleSave()}
        >
          {saving ? t('保存中…', undefined, lang) : t('保存', undefined, lang)}
        </button>
      }
      onClose={requestClose}
    >
      {saving ? (
        <span role="status" data-world-editor-saving aria-live="polite" className="llm-settings-status">
          {t('保存中…', undefined, lang)}
        </span>
      ) : null}
      <fieldset
        disabled={saving || uploading}
        aria-busy={saving || uploading}
        ref={(node) => { if (node) node.inert = saving || uploading; }}
        data-world-editor-modal
        data-world-editor-saving-state={saving ? '1' : '0'}
        data-world-count-boards={draft.boards.length}
        data-world-count-axes={draft.axes.length}
        data-world-count-status={draft.statusItems.length}
        data-world-count-buttons={(draft.buttons ?? []).length}
        data-world-count-pins={draft.boards.reduce((count, board) => count + board.pins.length, 0)}
        data-world-count-roster={rosterCount}
        data-world-roster-limit={MAX_WORLD_ROSTER_NOTES}
        data-world-roster-note-ids={Object.keys(draft.rosterNotes ?? {}).join(',')}
        data-world-board-ids={draft.boards.map((board) => board.id).join(',')}
        style={{ display: 'flex', flexDirection: 'column', gap: 10, margin: 0, minWidth: 0, padding: 0, border: 0 }}
      >
        <div className="llm-settings-tabs" role="tablist" style={{ padding: 0, borderBottom: '1px solid var(--fuf-border)' }}>
          <button type="button" role="tab" data-world-tab="boards" className="llm-settings-tab" aria-selected={tab === 'boards'} onClick={() => setTab('boards')}>
            マップ・ボード（{draft.boards.length}）
          </button>
          <button type="button" role="tab" data-world-tab="axes" className="llm-settings-tab" aria-selected={tab === 'axes'} onClick={() => setTab('axes')}>
            軸・切替バー（{draft.axes.length}）
          </button>
          <button type="button" role="tab" data-world-tab="status" className="llm-settings-tab" aria-selected={tab === 'status'} onClick={() => setTab('status')}>
            ステータスバー（{draft.statusItems.length}）
          </button>
          <button type="button" role="tab" data-world-tab="scenes" className="llm-settings-tab" aria-selected={tab === 'scenes'} onClick={() => setTab('scenes')}>
            {t('場面（{0}）', [(draft.scenes ?? []).length], lang)}
          </button>
          <button type="button" role="tab" data-world-tab="roster" className="llm-settings-tab" aria-selected={tab === 'roster'} onClick={() => setTab('roster')}>
            {t('名簿プロフィール（{0} / {1}）', [rosterCount, MAX_WORLD_ROSTER_NOTES], lang)}
          </button>
          <button type="button" role="tab" data-world-tab="engine" className="llm-settings-tab" data-world-tab-engine aria-selected={tab === 'engine'} onClick={() => setTab('engine')}>
            エンジン（Lua）{engineDraft ? ' ●' : ''}
          </button>
        </div>

        {errorMsg ? (
          <div className="llm-settings-error" data-world-editor-error>
            {t(errorMsg, undefined, lang)}
            {conflictDetails.length > 0 ? (
              <div data-world-editor-conflict-details style={{ marginTop: 4 }}>
                {conflictDetails.map((line, i) => (
                  <div key={`${i}:${line}`}>{localizedConflictLines[i] ?? line}</div>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
        {statusMsg ? <div className="llm-settings-status">{t(statusMsg, undefined, lang)}</div> : null}

        {tab === 'boards' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="llm-settings-card">
              <div className="llm-settings-section-title">
                <span>インタラクティブ・ボード一覧</span>
                <button type="button" className="llm-settings-btn llm-settings-btn--primary" data-world-add-board onClick={handleAddBoard}>
                  ＋ ボードを追加
                </button>
              </div>
              {draft.boards.length === 0 ? (
                <p className="llm-settings-help">
                  地図・見取り図・スポット一覧などのボードを追加できます。追加後、画像上をクリックでピン配置、ピンのドラッグで位置調整できます。
                </p>
              ) : (
                <div className="llm-settings-row">
                  {draft.boards.map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      className="llm-settings-btn"
                      data-world-board-select={b.id}
                      aria-pressed={activeBoard?.id === b.id}
                      onClick={() => {
                        setSelectedBoardId(b.id);
                        setSelectedPinId(b.pins[0]?.id ?? '');
                      }}
                    >
                      {b.label}（{b.kind === 'cards' ? `カード ${(b.cards ?? []).length}` : `ピン ${b.pins.length}`}）
                    </button>
                  ))}
                </div>
              )}
            </div>

            {activeBoard ? (
              <div className="llm-settings-card">
                <div className="llm-settings-section-title">
                  <span>ボード設定：{activeBoard.label}</span>
                  <button
                    type="button"
                    className="llm-settings-btn llm-settings-btn--danger"
                    onClick={() => {
                      setDraft((prev) => ({
                        ...prev,
                        boards: prev.boards.filter((b) => b.id !== activeBoard.id),
                      }));
                      setSelectedBoardId('');
                      setSelectedPinId('');
                    }}
                  >
                    このボードを削除
                  </button>
                </div>

                <div className="llm-settings-grid">
                  <label className="llm-settings-field">
                    <span>ボード名（タブ表示名）</span>
                    <input
                      type="text"
                      className="llm-settings-input"
                      data-world-board-label-input
                      value={activeBoard.label}
                      onChange={(e) => patchBoard(activeBoard.id, { label: e.target.value })}
                    />
                  </label>
                  <label className="llm-settings-field">
                    <span>ボード種別</span>
                    <select
                      className="llm-settings-select"
                      data-world-board-kind
                      value={activeBoard.kind === 'cards' ? 'cards' : 'pin'}
                      onChange={(e) => patchBoard(activeBoard.id, { kind: e.target.value as WorldBoardKind })}
                    >
                      <option value="pin">ピン配置（地図・見取り図）</option>
                      <option value="cards">カード一覧（持ち物・行動・アプリ）</option>
                    </select>
                  </label>
                  <label className="llm-settings-field">
                    <span>キーボード割当（任意）</span>
                    <select
                      className="llm-settings-select"
                      data-world-board-hotkey
                      value={activeBoard.hotkey ?? ''}
                      onChange={(e) => setBoardHotkey(activeBoard.id, e.target.value)}
                    >
                      <option value="">なし（未割当）</option>
                      <option value="I">I キー</option>
                      <option value="M">M キー</option>
                    </select>
                  </label>
                </div>
                <p className="llm-settings-help" style={{ margin: 0 }}>
                  I / M はこの作品の割当ボードだけを開閉します（未割当は何もしません）。入力中・編集中・モーダル表示中は無効です。
                </p>

                {activeBoard.kind === 'cards' ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <label className="llm-settings-field">
                      <span>既定の表示形式</span>
                      <select
                        className="llm-settings-select"
                        data-world-board-default-layout
                        value={activeBoard.defaultLayout === 'list' ? 'list' : 'grid'}
                        onChange={(e) =>
                          patchBoard(activeBoard.id, { defaultLayout: e.target.value as WorldBoardCardLayout })
                        }
                      >
                        <option value="grid">カード表示</option>
                        <option value="list">リスト表示</option>
                      </select>
                    </label>
                    <div className="llm-settings-section-title" style={{ marginTop: 4 }}>
                      <span>カード項目（{(activeBoard.cards ?? []).length} / 64）</span>
                      <button
                        type="button"
                        className="llm-settings-btn llm-settings-btn--primary"
                        data-world-add-card
                        onClick={() => {
                          const cur = activeBoard.cards ?? [];
                          if (cur.length >= 64) {
                            setErrorMsg('カードは 1 ボードあたり最大 64 件まで作成できます。');
                            return;
                          }
                          setErrorMsg('');
                          const createdCard: WorldBoardCard = {
                            id: uid('card'),
                            title: `項目 ${cur.length + 1}`,
                            actionLabel: '実行',
                          };
                          patchBoard(activeBoard.id, { cards: [...cur, createdCard] });
                        }}
                      >
                        ＋ カードを追加
                      </button>
                    </div>
                    {(activeBoard.cards ?? []).length === 0 ? (
                      <p className="llm-settings-help">
                        持ち物・依頼・予約・行動メニューなどをカード形式で並べられます。表示条件（フラグ）を設定すると進行に応じた解放もできます。
                      </p>
                    ) : null}
                    {(activeBoard.cards ?? []).map((card) => {
                      const patchCard = (patch: Partial<WorldBoardCard>) => {
                        patchBoard(activeBoard.id, {
                          cards: (activeBoard.cards ?? []).map((c) => (c.id === card.id ? { ...c, ...patch } : c)),
                        });
                      };
                      return (
                        <div key={card.id} className="llm-slot-card" data-world-editor-card={card.id}>
                          <div className="llm-slot-head">
                            <input
                              type="text"
                              className="llm-settings-input llm-slot-label-input"
                              placeholder="カード名"
                              value={card.title}
                              onChange={(e) => patchCard({ title: e.target.value })}
                            />
                            <input
                              type="text"
                              className="llm-settings-input"
                              style={{ width: 96 }}
                              placeholder="バッジ"
                              value={card.badge ?? ''}
                              onChange={(e) => patchCard({ badge: e.target.value || undefined })}
                            />
                            <button
                              type="button"
                              className="llm-settings-btn llm-settings-btn--danger"
                              onClick={() =>
                                patchBoard(activeBoard.id, {
                                  cards: (activeBoard.cards ?? []).filter((c) => c.id !== card.id),
                                })
                              }
                            >
                              削除
                            </button>
                          </div>
                          <div className="llm-settings-grid">
                            <label className="llm-settings-field">
                              <span>サブタイトル／分類</span>
                              <input
                                type="text"
                                className="llm-settings-input"
                                placeholder="例：消耗品 / 予約枠"
                                value={card.subtitle ?? ''}
                                onChange={(e) => patchCard({ subtitle: e.target.value || undefined })}
                              />
                            </label>
                            <label className="llm-settings-field">
                              <span>画像（作品素材）</span>
                              <select
                                className="llm-settings-select"
                                value={card.image ?? ''}
                                onChange={(e) => patchCard({ image: e.target.value || undefined })}
                              >
                                <option value="">（なし）</option>
                                {imageAssets.map((name) => (
                                  <option key={name} value={name}>
                                    {name}
                                  </option>
                                ))}
                              </select>
                            </label>
                          </div>
                          <label className="llm-settings-field">
                            <span>説明</span>
                            <input
                              type="text"
                              className="llm-settings-input"
                              placeholder="カードの説明文"
                              value={card.description ?? ''}
                              onChange={(e) => patchCard({ description: e.target.value || undefined })}
                            />
                          </label>
                          <div className="llm-settings-field">
                            <span>確定時の舞台背景（送信時、または「送信せず背景に反映」で変わります）</span>
                            <BackdropCueFields
                              cue={card.stageBackdrop ?? null}
                              images={imageAssets}
                              dataKey={`card:${card.id}`}
                              noneLabel="変更しない"
                              resetLabel="台本の背景に戻す"
                              onChange={(cue) => patchCard({ stageBackdrop: cue ?? undefined })}
                            />
                          </div>
                          <div className="llm-settings-grid">
                            <label className="llm-settings-field">
                              <span>行動文（確定時に挿入）</span>
                              <input
                                type="text"
                                className="llm-settings-input"
                                placeholder="例：「{title}」を使う。"
                                value={card.actionText ?? ''}
                                onChange={(e) => patchCard({ actionText: e.target.value || undefined })}
                              />
                            </label>
                            <label className="llm-settings-field">
                              <span>表示条件フラグ（任意・[[byobu:flag=名前:on]]）</span>
                              <input
                                type="text"
                                className="llm-settings-input"
                                placeholder="例：unlocked_vip"
                                value={card.visibleWhen?.flag ?? ''}
                                onChange={(e) => {
                                  const fl = e.target.value.trim();
                                  const nextCond = { ...(card.visibleWhen ?? {}) };
                                  if (fl) nextCond.flag = fl;
                                  else delete nextCond.flag;
                                  patchCard({ visibleWhen: Object.keys(nextCond).length ? nextCond : undefined });
                                }}
                              />
                            </label>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <>
                <div className="llm-settings-field">
                  <span>背景画像（作品素材）</span>
                  <div className="llm-settings-row">
                    <select
                      className="llm-settings-select"
                      style={{ flex: 1 }}
                      value={activeBoard.backgroundImage}
                      onChange={(e) => patchBoard(activeBoard.id, { backgroundImage: e.target.value })}
                    >
                      <option value="">（未選択）</option>
                      {imageAssets.map((name) => (
                        <option key={name} value={name}>
                          {name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="llm-settings-btn"
                      data-world-upload-bg
                      disabled={uploading}
                      onClick={() => bgUploadRef.current?.click()}
                    >
                      ＋ 画像読込
                    </button>
                    <input
                      ref={bgUploadRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/avif"
                      hidden
                      onChange={(e) => void handleUploadImage(e.target.files?.[0] ?? null, 'boardBg')}
                    />
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <p className="llm-settings-help" style={{ margin: 0 }}>
                    画像上をクリックでピン配置・ドラッグで移動できます。拡大して細かい配置も可能です。
                  </p>
                  <div className="llm-settings-row" style={{ gap: 4 }} data-world-editor-zoom>
                    <span style={{ fontSize: 11, color: 'var(--fuf-prose)' }}>表示倍率</span>
                    <button
                      type="button"
                      className="llm-settings-btn"
                      disabled={(activeBoard.mapZoom ?? 1) <= 0.5}
                      onClick={() =>
                        patchBoard(activeBoard.id, {
                          mapZoom: Math.max(0.5, Math.round(((activeBoard.mapZoom ?? 1) - 0.25) * 100) / 100),
                        })
                      }
                    >
                      －
                    </button>
                    <button
                      type="button"
                      className="llm-settings-btn"
                      title="100%（幅フィット）に戻す"
                      onClick={() => patchBoard(activeBoard.id, { mapZoom: 1 })}
                    >
                      {Math.round((activeBoard.mapZoom ?? 1) * 100)}%
                    </button>
                    <button
                      type="button"
                      className="llm-settings-btn"
                      disabled={(activeBoard.mapZoom ?? 1) >= 2.5}
                      onClick={() =>
                        patchBoard(activeBoard.id, {
                          mapZoom: Math.min(2.5, Math.round(((activeBoard.mapZoom ?? 1) + 0.25) * 100) / 100),
                        })
                      }
                    >
                      ＋
                    </button>
                  </div>
                </div>
                <div className="byobu-world-editor-stage" data-world-editor-stage>
                  <div
                    ref={stageRef}
                    className={`byobu-board-map-canvas${activeBoard.backgroundImage ? '' : ' byobu-board-map-canvas--empty'}`}
                    style={{ '--byobu-map-zoom': String(activeBoard.mapZoom ?? 1) } as React.CSSProperties}
                    onClick={handleStageClick}
                  >
                    {activeBoard.backgroundImage ? <AssetImg name={activeBoard.backgroundImage} /> : null}
                    {activeBoard.pins.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        className={`byobu-board-pin${activePin?.id === p.id ? ' byobu-board-pin--selected' : ''}`}
                        style={{ left: `${p.x}%`, top: `${p.y}%` }}
                        data-world-editor-pin={p.id}
                        title="ドラッグで位置を移動"
                        onPointerDown={(e) => handlePinPointerDown(e, p.id)}
                        onPointerMove={handlePinPointerMove}
                        onPointerUp={(e) => handlePinPointerUp(e, false)}
                        onPointerCancel={(e) => handlePinPointerUp(e, true)}
                        onClick={(e) => {
                          e.stopPropagation();
                          suppressNextClickRef.current = false;
                        }}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>

                {activePin ? (
                  <div className="llm-slot-card">
                    <div className="llm-slot-head">
                      <strong style={{ fontSize: 12 }}>ピン編集：{activePin.label}（{activePin.x}%, {activePin.y}%）</strong>
                      <button
                        type="button"
                        className="llm-settings-btn llm-settings-btn--danger"
                        style={{ marginLeft: 'auto' }}
                        onClick={() => {
                          patchBoard(activeBoard.id, {
                            pins: activeBoard.pins.filter((p) => p.id !== activePin.id),
                          });
                          setSelectedPinId('');
                        }}
                      >
                        ピン削除
                      </button>
                    </div>
                    <div className="llm-settings-grid">
                      <label className="llm-settings-field">
                        <span>場所名</span>
                        <input
                          type="text"
                          className="llm-settings-input"
                          value={activePin.label}
                          onChange={(e) => patchPin(activeBoard.id, activePin.id, { label: e.target.value })}
                        />
                      </label>
                      <div className="llm-settings-field">
                        <span>プレビュー画像（任意）</span>
                        <div className="llm-settings-row">
                          <select
                            className="llm-settings-select"
                            style={{ flex: 1 }}
                            value={activePin.previewImage ?? ''}
                            onChange={(e) => patchPin(activeBoard.id, activePin.id, { previewImage: e.target.value || undefined })}
                          >
                            <option value="">（ボード背景を使用）</option>
                            {imageAssets.map((name) => (
                              <option key={name} value={name}>
                                {name}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            className="llm-settings-btn"
                            disabled={uploading}
                            onClick={() => pinUploadRef.current?.click()}
                          >
                            ＋ 追加
                          </button>
                          <input
                            ref={pinUploadRef}
                            type="file"
                            accept="image/png,image/jpeg,image/webp,image/avif"
                            hidden
                            onChange={(e) => void handleUploadImage(e.target.files?.[0] ?? null, 'pinPreview')}
                          />
                        </div>
                      </div>
                    </div>
                    <div className="llm-settings-field">
                      <span>確定時の舞台背景（送信時、または「送信せず背景に反映」で変わります）</span>
                      <BackdropCueFields
                        cue={activePin.stageBackdrop ?? null}
                        images={imageAssets}
                        dataKey={`pin:${activePin.id}`}
                        noneLabel="変更しない"
                        resetLabel="台本の背景に戻す"
                        onChange={(cue) => patchPin(activeBoard.id, activePin.id, { stageBackdrop: cue ?? undefined })}
                      />
                    </div>
                    <label className="llm-settings-field">
                      <span>場所の説明</span>
                      <input
                        type="text"
                        className="llm-settings-input"
                        value={activePin.description ?? ''}
                        placeholder="例：静かに過ごせる場所。"
                        onChange={(e) => patchPin(activeBoard.id, activePin.id, { description: e.target.value })}
                      />
                    </label>
                  </div>
                ) : null}

                <div className="llm-settings-grid">
                  <label className="llm-settings-field">
                    <span>時刻候補（カンマ区切り）</span>
                    <input
                      type="text"
                      className="llm-settings-input"
                      data-board-time-options
                      value={
                        rawListTexts[`${activeBoard.id}:time`] !== undefined
                          ? rawListTexts[`${activeBoard.id}:time`]
                          : (activeBoard.timeOptions ?? []).join(', ')
                      }
                      onChange={(e) => {
                        const raw = e.target.value;
                        setRawListTexts((prev) => ({ ...prev, [`${activeBoard.id}:time`]: raw }));
                        patchBoard(activeBoard.id, {
                          timeOptions: raw.split(/[,、]/).map((s) => s.trim()).filter(Boolean),
                        });
                      }}
                      onBlur={() => {
                        setRawListTexts((prev) => {
                          const next = { ...prev };
                          delete next[`${activeBoard.id}:time`];
                          return next;
                        });
                      }}
                    />
                  </label>
                  <label className="llm-settings-field">
                    <span>行動候補（カンマ区切り）</span>
                    <input
                      type="text"
                      className="llm-settings-input"
                      data-board-action-options
                      value={
                        rawListTexts[`${activeBoard.id}:action`] !== undefined
                          ? rawListTexts[`${activeBoard.id}:action`]
                          : (activeBoard.actionOptions ?? []).join(', ')
                      }
                      onChange={(e) => {
                        const raw = e.target.value;
                        setRawListTexts((prev) => ({ ...prev, [`${activeBoard.id}:action`]: raw }));
                        patchBoard(activeBoard.id, {
                          actionOptions: raw.split(/[,、]/).map((s) => s.trim()).filter(Boolean),
                        });
                      }}
                      onBlur={() => {
                        setRawListTexts((prev) => {
                          const next = { ...prev };
                          delete next[`${activeBoard.id}:action`];
                          return next;
                        });
                      }}
                    />
                  </label>
                </div>
                  </>
                )}
              </div>
            ) : null}
          </div>
        ) : null}

        {tab === 'axes' ? (
          <div className="llm-settings-card">
            <div className="llm-settings-section-title">
              <span>カスタム軸（表示場所・配置・ホバー切替）</span>
              <button type="button" className="llm-settings-btn llm-settings-btn--primary" data-world-add-axis onClick={handleAddAxis}>
                ＋ 軸を追加
              </button>
            </div>
            {draft.axes.map((axis) => {
              const curSurfaces: WorldAxisSurface[] =
                axis.surfaces && axis.surfaces.length > 0 ? axis.surfaces : ['stage', 'solo'];
              const toggleSurface = (surf: WorldAxisSurface) => {
                const exists = curSurfaces.includes(surf);
                const next = exists ? curSurfaces.filter((s) => s !== surf) : [...curSurfaces, surf];
                setDraft((prev) => ({
                  ...prev,
                  axes: prev.axes.map((a) =>
                    a.id === axis.id ? { ...a, surfaces: next.length ? next : ['stage'] } : a,
                  ),
                }));
              };
              return (
              <div key={axis.id} className="llm-slot-card">
                <div className="llm-slot-head">
                  <input
                    type="text"
                    className="llm-settings-input llm-slot-label-input"
                    value={axis.label}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        axes: prev.axes.map((a) => (a.id === axis.id ? { ...a, label: e.target.value } : a)),
                      }))
                    }
                  />
                  <select
                    className="llm-settings-select"
                    style={{ width: 'auto' }}
                    value={axis.applyMode}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        axes: prev.axes.map((a) =>
                          a.id === axis.id ? { ...a, applyMode: e.target.value as 'immediate' | 'confirm' } : a,
                        ),
                      }))
                    }
                  >
                    <option value="confirm">プレビュー→確定</option>
                    <option value="immediate">即時反映</option>
                  </select>
                  <button
                    type="button"
                    className="llm-settings-btn llm-settings-btn--danger"
                    onClick={() =>
                      setDraft((prev) => ({ ...prev, axes: prev.axes.filter((a) => a.id !== axis.id) }))
                    }
                  >
                    削除
                  </button>
                </div>
                <div className="llm-settings-grid">
                  <label className="llm-settings-field">
                    <span>表示位置</span>
                    <select
                      className="llm-settings-select"
                      data-world-axis-dock={axis.id}
                      value={axis.dock ?? 'bottom'}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          axes: prev.axes.map((a) =>
                            a.id === axis.id ? { ...a, dock: e.target.value as WorldAxisDock } : a,
                          ),
                        }))
                      }
                    >
                      <option value="bottom">下部バー</option>
                      <option value="left">左サイド</option>
                      <option value="right">右サイド</option>
                    </select>
                  </label>
                  <label className="llm-settings-field">
                    <span>表示タイミング</span>
                    <select
                      className="llm-settings-select"
                      data-world-axis-reveal={axis.id}
                      value={axis.reveal ?? 'always'}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          axes: prev.axes.map((a) =>
                            a.id === axis.id ? { ...a, reveal: e.target.value as WorldAxisReveal } : a,
                          ),
                        }))
                      }
                    >
                      <option value="always">常時表示</option>
                      <option value="hover">マウスホバー時</option>
                    </select>
                  </label>
                </div>
                <div className="llm-settings-field">
                  <span>表示場所</span>
                  <div className="llm-settings-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                    {(
                      [
                        ['stage', '舞台'],
                        ['cutin', 'カットイン'],
                        ['solo', '個別絵・名簿'],
                        ['boards', '全ボード'],
                        ...draft.boards.map((b) => [`board:${b.id}` as WorldAxisSurface, `ボード:${b.label}`]),
                      ] as Array<[WorldAxisSurface, string]>
                    ).map(([surfKey, surfLabel]) => (
                      <label
                        key={surfKey}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11.5, cursor: 'pointer' }}
                      >
                        <input
                          type="checkbox"
                          checked={curSurfaces.includes(surfKey)}
                          onChange={() => toggleSurface(surfKey)}
                        />
                        <span>{surfLabel}</span>
                      </label>
                    ))}
                  </div>
                </div>
                <small className="llm-settings-help">「表示する絵」を選ぶと、確定したとき舞台や個別絵がその絵に替わります。「チャットへ送る文」はチャットの入力欄に入ります。どちらも空なら画面は変わらず、選んだ名前だけがチャットのAIに伝わります。</small>
                <div className="llm-settings-field">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <span>選択肢（{axis.options.length} / 48）</span>
                    <button
                      type="button"
                      className="llm-settings-btn"
                      data-world-add-axis-opt={axis.id}
                      onClick={() => {
                        if (axis.options.length >= 48) {
                          setErrorMsg('選択肢は 1 軸あたり最大 48 件までです。');
                          return;
                        }
                        setDraft((prev) => ({
                          ...prev,
                          axes: prev.axes.map((a) =>
                            a.id === axis.id
                              ? { ...a, options: [...a.options, { id: uid('opt'), label: `選択肢 ${a.options.length + 1}` }] }
                              : a,
                          ),
                        }));
                      }}
                    >
                      ＋ 選択肢を追加
                    </button>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4 }}>
                    {axis.options.map((opt) => {
                      const patchOpt = (change: Partial<WorldAxisOption>) => setDraft((prev) => ({ ...prev, axes: prev.axes.map((a) => (a.id === axis.id ? { ...a, options: a.options.map((o) => (o.id === opt.id ? { ...o, ...change } : o)) } : a)) }));
                      return (
                      <div key={opt.id} className="llm-slot-card" data-world-axis-opt={opt.id}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <input
                          type="text"
                          className="llm-settings-input"
                          value={opt.label}
                          placeholder="選択肢名"
                          onChange={(e) => {
                            const nextLbl = e.target.value;
                            setDraft((prev) => ({
                              ...prev,
                              axes: prev.axes.map((a) =>
                                a.id === axis.id
                                  ? {
                                      ...a,
                                      options: a.options.map((o) => (o.id === opt.id ? { ...o, label: nextLbl } : o)),
                                    }
                                  : a,
                              ),
                            }));
                          }}
                        />
                        {opt.locked ? (
                          <span style={{ fontSize: 11, color: 'var(--fuf-prose)', whiteSpace: 'nowrap' }} title={opt.lockReason || 'ロック中'}>
                            🔒
                          </span>
                        ) : null}
                        <button
                          type="button"
                          className="llm-settings-btn llm-settings-btn--danger"
                          title="この選択肢を削除"
                          onClick={() =>
                            setDraft((prev) => ({
                              ...prev,
                              axes: prev.axes.map((a) =>
                                a.id === axis.id ? { ...a, options: a.options.filter((o) => o.id !== opt.id) } : a,
                              ),
                            }))
                          }
                        >
                          削除
                        </button>
                      </div>
                      <div className="llm-settings-grid">
                        <label className="llm-settings-field">
                          <span>表示する絵</span>
                          <select className="llm-settings-select" data-axis-opt-image value={opt.image ?? ''} onChange={(e) => patchOpt({ image: e.target.value || undefined })}>
                            <option value="">（変えない）</option>
                            {opt.image && !imageAssets.includes(opt.image) ? <option value={opt.image} data-i18n-ignore>⚠ {opt.image}</option> : null}
                            {imageAssets.map((n) => <option key={n} value={n} data-i18n-ignore>{n}</option>)}
                          </select>
                        </label>
                        <label className="llm-settings-field">
                          <span>チャットへ送る文</span>
                          <input type="text" className="llm-settings-input" data-axis-opt-text maxLength={1000} value={opt.actionText ?? ''} onChange={(e) => patchOpt({ actionText: e.target.value || undefined })} />
                        </label>
                      </div>
                      </div>
                      );
                    })}
                  </div>
                </div>
              </div>
              );
            })}

            <div className="llm-settings-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="llm-settings-section-title">
                <span>汎用アクションボタン（{(draft.buttons ?? []).length}）</span>
                <button
                  type="button"
                  className="llm-settings-btn llm-settings-btn--primary"
                  data-world-add-button
                  onClick={() => {
                    const prevButtons = draft.buttons ?? [];
                    if (prevButtons.length >= 32) {
                      setErrorMsg('汎用ボタンは最大 32 件まで作成できます。');
                      return;
                    }
                    const created: WorldButton = {
                      id: uid('btn'),
                      label: `ボタン ${prevButtons.length + 1}`,
                      dock: 'bottom',
                      actionText: '',
                    };
                    setDraft((prev) => ({ ...prev, buttons: [...(prev.buttons ?? []), created] }));
                  }}
                >
                  ＋ ボタンを追加
                </button>
              </div>
              {(draft.buttons ?? []).length === 0 ? (
                <p className="llm-settings-help" style={{ margin: 0 }}>
                  軸バーに並べて押せる汎用ボタンを追加できます。行動文には <code>{'{axis:id}'}</code>・<code>{'{location}'}</code>・<code>{'{stat:id}'}</code> を使えます。
                </p>
              ) : (
                (draft.buttons ?? []).map((btn) => (
                  <div key={btn.id} className="llm-slot-card" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div className="llm-slot-head" style={{ gap: 6 }}>
                      <input
                        type="text"
                        className="llm-settings-input"
                        style={{ flex: 1 }}
                        placeholder="ボタン名"
                        value={btn.label}
                        onChange={(e) => {
                          const v = e.target.value;
                          setDraft((prev) => ({
                            ...prev,
                            buttons: (prev.buttons ?? []).map((b) => (b.id === btn.id ? { ...b, label: v } : b)),
                          }));
                        }}
                      />
                      <select
                        className="llm-settings-select"
                        style={{ width: 100 }}
                        value={btn.dock ?? 'bottom'}
                        onChange={(e) => {
                          const v = e.target.value as WorldAxisDock;
                          setDraft((prev) => ({
                            ...prev,
                            buttons: (prev.buttons ?? []).map((b) => (b.id === btn.id ? { ...b, dock: v } : b)),
                          }));
                        }}
                      >
                        <option value="bottom">下部</option>
                        <option value="left">左サイド</option>
                        <option value="right">右サイド</option>
                      </select>
                      <button
                        type="button"
                        className="llm-settings-btn llm-settings-btn--danger"
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            buttons: (prev.buttons ?? []).filter((b) => b.id !== btn.id),
                          }))
                        }
                      >
                        削除
                      </button>
                    </div>
                    <input
                      type="text"
                      className="llm-settings-input"
                      placeholder="押下時の行動文（例：{location}で休息する）"
                      value={btn.actionText ?? ''}
                      onChange={(e) => {
                        const v = e.target.value;
                        setDraft((prev) => ({
                          ...prev,
                          buttons: (prev.buttons ?? []).map((b) => (b.id === btn.id ? { ...b, actionText: v } : b)),
                        }));
                      }}
                    />
                  </div>
                ))
              )}
            </div>
          </div>
        ) : null}

        {tab === 'scenes' ? (
          <WorldSceneEditorTab scenes={draft.scenes ?? []} script={activeCartridge.card.data.extensions?.byobu} images={imageAssets}
            workId={activeCartridge.id} audios={audioAssets} busy={saving || uploading} onAddAudio={handleAddAudio}
            onChange={(change) => setDraft((prev) => { const scenes = change(prev.scenes ?? []); const { scenes: _old, ...rest } = prev; return scenes.length ? { ...rest, scenes } : rest; })} />
        ) : null}

        {tab === 'status' ? (
          <div className="llm-settings-card">
            <div className="llm-settings-section-title">
              <span>ミニステータスバー項目</span>
              <button type="button" className="llm-settings-btn llm-settings-btn--primary" data-world-add-status onClick={handleAddStatus}>
                ＋ 項目を追加
              </button>
            </div>
            {draft.statusItems.map((st) => (
              <div key={st.id} className="llm-slot-head">
                <input
                  type="text"
                  className="llm-settings-input"
                  style={{ width: 120 }}
                  placeholder="ラベル"
                  value={st.label}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      statusItems: prev.statusItems.map((x) => (x.id === st.id ? { ...x, label: e.target.value } : x)),
                    }))
                  }
                />
                <input
                  type="text"
                  className="llm-settings-input"
                  style={{ flex: 1 }}
                  placeholder="表示値"
                  value={st.value}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      statusItems: prev.statusItems.map((x) => (x.id === st.id ? { ...x, value: e.target.value } : x)),
                    }))
                  }
                />
                <button
                  type="button"
                  className="llm-settings-btn llm-settings-btn--danger"
                  onClick={() =>
                    setDraft((prev) => ({
                      ...prev,
                      statusItems: prev.statusItems.filter((x) => x.id !== st.id),
                    }))
                  }
                >
                  削除
                </button>
              </div>
            ))}
          </div>
        ) : null}

        {tab === 'roster' ? (
          <div className="llm-settings-card">
            <div className="llm-settings-section-title">
              <span>{t('人物名簿プロフィール（{0} / {1}）', [rosterCount, MAX_WORLD_ROSTER_NOTES], lang)}</span>
            </div>
            {rosterCount > MAX_WORLD_ROSTER_NOTES ? (
              <p className="llm-settings-error" data-world-roster-over-limit>
                {t('人物名簿のメモは最大 64 人分までです。超過分を空にしてから保存してください。', undefined, lang)}
              </p>
            ) : null}
            {castActors.length === 0 ? (
              <p className="llm-settings-help">先に「人物管理」から登場人物を登録してください。</p>
            ) : (
              castActors.map((actor) => {
                const note = draft.rosterNotes?.[actor.id] ?? {};
                return (
                  <div key={actor.id} className="llm-slot-card">
                    <strong data-i18n-ignore="" style={{ fontSize: 13 }}>{actor.name}</strong>
                    <input
                      type="text"
                      className="llm-settings-input"
                      maxLength={160}
                      data-world-roster-role={actor.id}
                      placeholder="肩書き・役割（例：時計塔の番人）"
                      value={note.role ?? ''}
                      onChange={(e) => updateRosterNote(actor.id, { role: e.target.value })}
                    />
                    <textarea
                      className="llm-settings-textarea"
                      style={{ minHeight: 56 }}
                      maxLength={1000}
                      data-world-roster-profile={actor.id}
                      placeholder="プロフィール紹介文"
                      value={note.profile ?? ''}
                      onChange={(e) => updateRosterNote(actor.id, { profile: e.target.value })}
                    />
                    {note.tags?.length ? (
                      <small data-i18n-ignore data-world-roster-tags={actor.id}>{t('タグ：{0}', [note.tags.join('、')], lang)}</small>
                    ) : null}
                    {!isRosterNoteEmpty(note) ? (
                      <button
                        type="button"
                        className="llm-settings-btn"
                        data-world-roster-clear={actor.id}
                        onClick={() => {
                          if (window.confirm(t('「{0}」の名簿メモ（肩書き・プロフィール・タグ）を消しますか？人物は削除されません。', [actor.name], lang))) {
                            updateRosterNote(actor.id, { role: '', profile: '', tags: [] });
                          }
                        }}
                      >
                        メモを消す
                      </button>
                    ) : null}
                  </div>
                );
              })
            )}
          </div>
        ) : null}
        {tab === 'engine' ? (
          <WorldEngineEditorTab
            workId={activeCartridge.id}
            engineDraft={engineDraft}
            setEngineDraft={setEngineDraft}
            allAssets={allAssets}
            onStatus={setStatusMsg}
            onError={setErrorMsg}
          />
        ) : null}
      </fieldset>
    </FloatingPane>
  );
};
