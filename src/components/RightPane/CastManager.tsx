import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { db, type LineTrashRecord } from '../../db/database';
import type { CartridgeRecord } from '../../types/storage';
import { useViewerStore } from '../../store/useViewerStore';
import { ttsClient } from '../../core/ttsClient';
import { OUTFIT_KEYS } from '../../core/appearance';
import { blinksFor, facePartName, facesAmong, facesOn, isFacePart, isOverlay, LIPS, lipsFor, overlayName, successorName, type OverlayState } from '../../core/faceParts';
import { cleanMotion, isStill, type Motion } from '../../core/poise';
import { CastConflict, settleRows, settleValue } from '../../core/castMerge';
import { MotionFields } from '../MotionFields';
import {
  MAX_STAGE_ACTORS,
  STAGE_SLOTS,
  canDeleteActor,
  generateActorId,
  guessOverlay,
  guessExpressionFromFileName,
  guessOutfitFromFileName,
  isActorSlot,
  isStageSlot,
  suggestSlot,
  type CastActorInput,
} from '../../core/castManager';
import {
  collectReservedCastActorIds,
  readCastArchive,
} from '../../core/castArchive';
import StGuests from '../StGuests';
import LoreGuest from '../LoreGuest';
import { AssetImg } from '../AssetImg';
import { AssetChooser } from './AssetChooser';
import { motionIn, partsAmong } from '../../core/outfitMotion';
import { IconButton } from '../IconControls';
import { parseNaiPng } from '../../core/naiAppearance';
import {
  formatCaptionVoice,
  formatVoiceDisplayLabel,
  parseVoiceSpec,
  VOICE_CAPTION_PRESETS,
} from '../../core/ttsCaption';
import { t, translateText, useLanguage, type Language } from '../../i18n/runtime';
import './castManager.css';

function inferImageMimeFromFile(file: File): string | undefined {
  if (file.type && ALLOWED_IMAGE_MIMES.has(file.type)) return file.type;
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.avif')) return 'image/avif';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  return file.type || undefined;
}

const MAX_IMAGE_BYTES = 128 * 1024 * 1024; // 128MB
const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/avif']);
const ALLOWED_IMAGE_EXT = /\.(png|jpe?g|webp|avif)$/i;

type PendingAsset = { name: string; blob: Blob; mime?: string };

type CastManagerStoreApi = {
  saveCastActor?: (
    actorId: string | null,
    input: CastActorInput,
    newAssets?: ReadonlyArray<PendingAsset>,
    expected?: CartridgeRecord,
  ) => Promise<string>;
  deleteCastActor?: (actorId: string) => Promise<void>;
  restoreCastArchiveEntry?: (actorId: string) => Promise<void>;
  setStageBackground?: (asset: PendingAsset | null) => Promise<void>;
  updateNarratorVoice?: (voice: string) => Promise<void>;
};

type ExpressionEntry = {
  uid: string;
  key: string;
  assetName: string;
  file?: File;
  previewUrl?: string;
  /** Whether it is laid over the usual picture; undefined: told from what is painted. */
  lay?: boolean;
};
/** A picture of the eyes that is still to be saved, for the expression of this name. */
type BlinkEntry = { uid: string; key: string; state: OverlayState; file: File };
const OVERLAY_LABELS: Record<OverlayState, string> = { half: '半分閉じた目', closed: '閉じた目', slight: '少し開いた口', open: '開いた口', round: 'すぼめた口' };
const isMouth = (s: OverlayState): boolean => (LIPS as ReadonlyArray<string>).includes(s);

type OutfitEntry = {
  sourceKey?: string;
  uid: string;
  key: string;
  assetName: string;
  file?: File;
  previewUrl?: string;
  /** How the character moves in it, if not as usual. */
  motion?: Motion;
};

type FormMode = 'list' | 'add' | 'edit';
type FullSlotChoice = 'replace' | 'offstage';

let uidSeq = 1;
const nextUid = (prefix: string) => `${prefix}_${uidSeq++}`;

const isObj = (v: unknown): v is Record<string, any> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

function errorText(e: unknown, fallback: string): string {
  return e instanceof Error && e.message ? e.message : fallback;
}

function actorDisplayName(actor: any, id: string): string {
  return typeof actor?.name === 'string' && actor.name.trim() ? actor.name.trim() : id;
}

function actorExpressionsMap(actor: any): Record<string, string> {
  const src = isObj(actor?.expressions)
    ? actor.expressions
    : isObj(actor?.sprites)
      ? actor.sprites
      : {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(src)) {
    if (typeof v === 'string' && v.trim()) out[k] = v.trim();
  }
  return out;
}

function actorOutfitsMap(actor: any): Record<string, string> {
  const out: Record<string, string> = {};
  if (!isObj(actor)) return out;
  for (const field of OUTFIT_KEYS) {
    const raw = actor[field];
    if (!isObj(raw)) continue;
    for (const [outfitName, assetVal] of Object.entries(raw)) {
      if (typeof assetVal === 'string' && assetVal.trim() && !Object.hasOwn(out, outfitName)) {
        out[outfitName] = assetVal.trim();
      }
    }
  }
  return out;
}

function firstPortraitAsset(actor: any): string {
  const exprs = actorExpressionsMap(actor);
  if (exprs.normal) return exprs.normal;
  const first = Object.values(exprs)[0];
  return first || '';
}

function actorInitial(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return '?';
  return Array.from(trimmed)[0] ?? '?';
}

function resolveInitialCastIds(script: any): Set<string> {
  if (Array.isArray(script?.initialCast)) {
    return new Set(script.initialCast.filter((id: unknown): id is string => typeof id === 'string'));
  }
  const set = new Set<string>();
  const cast = script?.cast;
  if (isObj(cast)) {
    for (const [id, actor] of Object.entries(cast)) {
      if (id === 'narrator' || !isObj(actor)) continue;
      if (isStageSlot(actor.slot)) {
        set.add(id);
      }
    }
  }
  return set;
}

function validateImageFile(file: File): string | null {
  const mimeOk = file.type ? ALLOWED_IMAGE_MIMES.has(file.type.toLowerCase()) : false;
  const extOk = ALLOWED_IMAGE_EXT.test(file.name);
  if (!mimeOk && !(file.type === '' && extOk)) {
    return `${file.name}: PNG・JPEG・WebP・AVIF 形式の画像のみ登録できます。`;
  }
  if (file.size <= 0) {
    return `${file.name}: 空のファイルは登録できません。`;
  }
  if (file.size > MAX_IMAGE_BYTES) {
    return `${file.name}: ファイルサイズが上限（128MB）を超えています。`;
  }
  return null;
}

function safeToken(raw: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .replace(/[\\/:*?"<>|\s]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  return cleaned || fallback;
}

function sanitizeAsciiSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 24);
}

function imageExtFromFile(file: File): string {
  const m = file.name.match(/\.(png|jpe?g|webp|avif)$/i);
  if (m) return m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase();
  if (file.type === 'image/jpeg') return 'jpg';
  if (file.type === 'image/webp') return 'webp';
  if (file.type === 'image/avif') return 'avif';
  return 'png';
}

function makeUniqueKey(base: string, used: Set<string>): string {
  const clean = base.trim() || 'normal';
  if (!used.has(clean)) {
    used.add(clean);
    return clean;
  }
  let n = 2;
  while (used.has(`${clean}_${n}`)) n += 1;
  const unique = `${clean}_${n}`;
  used.add(unique);
  return unique;
}

function makeUniqueAssetName(
  actorPrefix: string,
  exprKey: string,
  file: File,
  usedAssets: Set<string>,
  outfitPrefix?: string,
): string {
  const ext = imageExtFromFile(file);
  const parts = [
    safeToken(actorPrefix, 'actor'),
    ...(outfitPrefix ? [safeToken(outfitPrefix, 'outfit')] : []),
    'standing',
    safeToken(exprKey, 'normal'),
  ];
  const base = parts.join('_');
  let candidate = `${base}.${ext}`;
  let n = 2;
  while (usedAssets.has(candidate)) {
    candidate = `${base}_${n}.${ext}`;
    n += 1;
  }
  usedAssets.add(candidate);
  return candidate;
}

async function fetchVoicesSafely(): Promise<string[]> {
  try {
    const client = ttsClient as { listVoices?: () => Promise<string[]> };
    if (typeof client.listVoices !== 'function') return [];
    const list = await client.listVoices();
    return Array.isArray(list)
      ? list.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      : [];
  } catch {
    return [];
  }
}

function ImageDropZone({
  label,
  disabled,
  allowFolder,
  multiple = true,
  dataZone,
  extraActions,
  onFiles,
}: {
  label: string;
  disabled: boolean;
  allowFolder?: boolean;
  multiple?: boolean;
  dataZone: string;
  extraActions?: React.ReactNode;
  onFiles: (files: File[]) => void;
}) {
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  const handleFileList = (list: FileList | null) => {
    if (!list || list.length === 0) return;
    onFiles(Array.from(list));
  };

  return (
    <div
      className="cast-dropzone"
      data-cast-dropzone={dataZone}
      data-drag-active={dragActive ? 'true' : 'false'}
      onDragOver={(e) => {
        e.preventDefault();
        if (!disabled) setDragActive(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        setDragActive(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragActive(false);
        if (disabled) return;
        handleFileList(e.dataTransfer.files);
      }}
    >
      <p className="cast-hint">{label}</p>
      <div className="cast-dropzone-actions">
        <button
          type="button"
          disabled={disabled}
          onClick={() => fileInputRef.current?.click()}
        >
          {multiple ? '画像を選択（複数可）' : '画像を選択'}
        </button>
        {allowFolder && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => folderInputRef.current?.click()}
          >
            フォルダから一括選択
          </button>
        )}
        {extraActions}
      </div>
      <input
        ref={fileInputRef}
        className="cast-file-input-hidden"
        type="file"
        accept="image/png,image/jpeg,image/webp,image/avif"
        multiple={multiple}
        disabled={disabled}
        aria-label={`${label}（ファイル選択）`}
        onChange={(e) => {
          handleFileList(e.target.files);
          e.target.value = '';
        }}
      />
      {allowFolder && (
        <input
          ref={folderInputRef}
          className="cast-file-input-hidden"
          type="file"
          accept="image/png,image/jpeg,image/webp,image/avif"
          multiple
          disabled={disabled}
          aria-label={`${label}（フォルダ選択）`}
          {...({ webkitdirectory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
          onChange={(e) => {
            handleFileList(e.target.files);
            e.target.value = '';
          }}
        />
      )}
    </div>
  );
}

const RESTORE_CONFLICT_PREFIX = '復元すると舞台の構成が矛盾するため復元できません。';

/** Errors that embed another sentence are translated in two parts. */
function localizeListError(message: string, lang: Language): string {
  if (message.startsWith(RESTORE_CONFLICT_PREFIX)) {
    const detail = message.slice(RESTORE_CONFLICT_PREFIX.length);
    return t(`${RESTORE_CONFLICT_PREFIX}{0}`, [translateText(detail, lang)], lang).trim();
  }
  return translateText(message, lang);
}

export const CastManager: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const lang = useLanguage();
  /** Why a character cannot be deleted; its parts are put into words one by one. */
  const kept = ({ reason, usage }: ReturnType<typeof canDeleteActor>): string => (reason && usage.total > 0
    ? t('使用中のため削除できません（{0}）。', [usage.reasons.map((r) => translateText(r, lang)).join(lang === 'ja' ? '・' : ' / ')], lang)
    : translateText(reason ?? '', lang));
  const activeCartridge = useViewerStore((s) => s.activeCartridge);
  const script = activeCartridge?.card?.data?.extensions?.byobu;
  const cast: Record<string, any> = isObj(script?.cast) ? script.cast : {};

  const voiceDatalistId = useId();
  const slotChoiceRadioName = useId();

  // Panel mode & list state
  const [mode, setMode] = useState<FormMode>('list');
  const [editingId, setEditingId] = useState<string | null>(null);
  // Which form is open: what is saved from one must not close or change another.
  const openForm = useRef(0);
  /** Only the last picture given is read for its prompt, and only as long as nobody writes one. */
  const promptRead = useRef(0);
  /** What the form holds has been saved, and not been changed since. */
  const [justSaved, setJustSaved] = useState(false);
  const saveButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { setSaving(false); return () => { openForm.current++; }; }, [activeCartridge?.id, mode, editingId]);
  /** The character as it was when its form was opened. */
  const opened = useRef<{ actor: any; onStage: boolean } | null>(null);
  const [archivedLines, setArchivedLines] = useState<LineTrashRecord[]>([]);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [listError, setListError] = useState('');
  const [listNotice, setListNotice] = useState('');

  // Stage background & narrator voice state
  const [bgSaving, setBgSaving] = useState(false);
  const bgInputRef = useRef<HTMLInputElement>(null);
  const [narratorVoiceInput, setNarratorVoiceInput] = useState('');
  const [narratorVoiceSaving, setNarratorVoiceSaving] = useState(false);

  // TTS voices state
  const [voices, setVoices] = useState<string[]>([]);
  const [voicesLoading, setVoicesLoading] = useState(false);
  const [voicesLoaded, setVoicesLoaded] = useState(false);

  // Form state
  const [profile,setProfile]=useState('');
  const [shareProfile,setShareProfile]=useState(false);
  const [name, setName] = useState('');
  const [actorSlug, setActorSlug] = useState('');
  const [voice, setVoice] = useState('');
  const [imagePrompt, setImagePrompt] = useState('');
  const [imageNegativePrompt, setImageNegativePrompt] = useState('');
  const [promptOpen, setPromptOpen] = useState(false);
  const naiPromptFileRef = useRef<HTMLInputElement>(null);
  const [slot, setSlot] = useState<number>(1);
  const [startOnStage, setStartOnStage] = useState<boolean>(true);
  const [fullSlotChoice, setFullSlotChoice] = useState<FullSlotChoice>('replace');
  const [expressions, setExpressions] = useState<ExpressionEntry[]>([]);
  const [assetPickerOpen, setAssetPickerOpen] = useState(false);
  const [workImageAssets, setWorkImageAssets] = useState<string[]>([]);
  const [outfits, setOutfits] = useState<OutfitEntry[]>([]);
  const [outfitsTouched, setOutfitsTouched] = useState(false);
  const [removedFaces, setRemovedFaces] = useState<string[]>([]);
  const [blinks, setBlinks] = useState<BlinkEntry[]>([]);
  const [motion, setMotion] = useState<Motion>({});
  /** The outfit whose movement is being set; '' for the usual clothes. */
  const [motionOutfit, setMotionOutfit] = useState('');
  /** Where a picture of the work is being picked for: an outfit there is, or a new one. */
  const [outfitPicker, setOutfitPicker] = useState('');
  const [pickedParts, setPickedParts] = useState<string[]>([]);
  const [outfitsOpen, setOutfitsOpen] = useState(false);
  const [formDirty, setFormDirty] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [fileWarning, setFileWarning] = useState('');

  // Object URL lifecycle tracking
  const objectUrlsRef = useRef<Set<string>>(new Set());

  const createPreviewUrl = useCallback((file: File): string => {
    const url = URL.createObjectURL(file);
    objectUrlsRef.current.add(url);
    return url;
  }, []);

  const revokePreviewUrl = useCallback((url?: string) => {
    if (!url) return;
    if (objectUrlsRef.current.has(url)) {
      URL.revokeObjectURL(url);
      objectUrlsRef.current.delete(url);
    }
  }, []);

  const revokeAllPreviewUrls = useCallback(() => {
    for (const url of objectUrlsRef.current) {
      URL.revokeObjectURL(url);
    }
    objectUrlsRef.current.clear();
  }, []);

  useEffect(() => () => revokeAllPreviewUrls(), [revokeAllPreviewUrls]);

  // Load archived lines once on open (for safe delete guard)
  useEffect(() => {
    let live = true;
    const workId = activeCartridge?.id;
    if (!workId) {
      setArchivedLines([]);
      return;
    }
    db.lineTrash
      .where('owner')
      .equals(workId)
      .toArray()
      .then((rows) => {
        if (live) setArchivedLines(rows);
      })
      .catch(() => {
        if (live) setArchivedLines([]);
      });
    return () => {
      live = false;
    };
  }, [activeCartridge?.id]);

  // Fetch TTS voices ONLY on explicit user gesture (respects LNA policy)
  const voiceReqGenRef = useRef(0);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      voiceReqGenRef.current += 1;
    };
  }, []);

  const reloadVoices = useCallback(async () => {
    const reqGen = ++voiceReqGenRef.current;
    setVoicesLoading(true);
    const list = await fetchVoicesSafely();
    if (!mountedRef.current || voiceReqGenRef.current !== reqGen) return;
    setVoices(list);
    setVoicesLoading(false);
    setVoicesLoaded(true);
  }, []);

  // Sync narrator voice input with current script
  const currentNarratorVoice =
    typeof cast?.narrator?.voice === 'string' ? cast.narrator.voice.trim() : '';
  useEffect(() => {
    setNarratorVoiceInput(currentNarratorVoice);
  }, [activeCartridge?.id, currentNarratorVoice]);

  const initialCastSet = useMemo(() => resolveInitialCastIds(script), [script]);
  const slotInfo = useMemo(
    () => suggestSlot(script?.cast, script?.initialCast),
    [script?.cast, script?.initialCast],
  );
  const reservedActorIds = useMemo(
    () => collectReservedCastActorIds(activeCartridge?.card),
    [activeCartridge],
  );
  const archivedCast = useMemo(
    () => readCastArchive(activeCartridge?.card),
    [activeCartridge],
  );

  // Initial-cast occupants per slot, excluding currently edited actor
  const otherInitialBySlot = useMemo(() => {
    const map: Record<number, { id: string; name: string }[]> = Object.fromEntries(
      STAGE_SLOTS.map((s) => [s, []]),
    );
    for (const id of initialCastSet) {
      if (id === editingId) continue;
      const actor = cast[id];
      const s = actor?.slot;
      if (isStageSlot(s)) {
        map[s].push({ id, name: actorDisplayName(actor, id) });
      }
    }
    return map;
  }, [cast, editingId, initialCastSet]);

  const actorRows = useMemo(() => {
    const entries = Object.entries(cast)
      .filter(([id, actor]) => id !== 'narrator' && isObj(actor))
      .map(([id, actor]) => {
        const displayName = actorDisplayName(actor, id);
        const actorSlot = Number.isInteger(actor.slot) ? actor.slot : 0;
        const inInitial = initialCastSet.has(id);
        const exprMap = actorExpressionsMap(actor);
        const outfitMap = actorOutfitsMap(actor);
        const delCheck = canDeleteActor(script, id, archivedLines);
        let slotLabel = '舞台外・声のみ';
        if (isStageSlot(actorSlot)) {
          slotLabel = inInitial ? `枠${actorSlot}` : `枠${actorSlot}（交代）`;
        }
        const rawVoice = typeof actor.voice === 'string' ? actor.voice.trim() : '';
        return {
          id,
          actor,
          displayName,
          voice: rawVoice ? formatVoiceDisplayLabel(rawVoice) : '',
          slot: actorSlot,
          inInitial,
          slotLabel,
          thumbAsset: firstPortraitAsset(actor),
          exprCount: Object.keys(exprMap).length,
          outfitCount: Object.keys(outfitMap).length,
          delCheck,
        };
      });

    return entries.sort((a, b) => {
      const aStage = isStageSlot(a.slot) ? a.slot : 99;
      const bStage = isStageSlot(b.slot) ? b.slot : 99;
      if (aStage !== bStage) return aStage - bStage;
      if (a.inInitial !== b.inInitial) return a.inInitial ? -1 : 1;
      return a.displayName.localeCompare(b.displayName, 'ja');
    });
  }, [cast, initialCastSet, script, archivedLines]);

  // While it was saving, the button could not hold the focus.
  useEffect(() => { if (justSaved && !saving && document.activeElement === document.body) saveButton.current?.focus({ preventScroll: true }); }, [justSaved, saving]);

  const cancelForm = useCallback(() => {
    if (saving) return;
    revokeAllPreviewUrls();
    setAssetPickerOpen(false);
    setMode('list');
    setEditingId(null);
    setFormError('');
    setFileWarning('');
    setFormDirty(false);
    setConfirmDiscard(false);
    setOutfitsTouched(false);
  }, [saving, revokeAllPreviewUrls]);

  // Escape closes when no unsaved form / delete confirm / save-delete in progress
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return;
      if (saving || deletingId) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      if (restoringId) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      if (confirmDeleteId !== null) {
        e.preventDefault();
        e.stopImmediatePropagation();
        setConfirmDeleteId(null);
        return;
      }
      if (mode !== 'list') {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!formDirty) {
          cancelForm();
        } else {
          setConfirmDiscard(true);
        }
        return;
      }
      e.preventDefault();
      e.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [saving, deletingId, restoringId, confirmDeleteId, mode, formDirty, cancelForm, onClose]);

  const openAddForm = () => {
    setJustSaved(false);
    revokeAllPreviewUrls();
    setAssetPickerOpen(false);
    setConfirmDeleteId(null);
    setConfirmDiscard(false);
    setListError('');
    setListNotice('');
    setFormError('');
    setFileWarning('');
    setEditingId(null);
    setProfile('');setShareProfile(false);
    setName('');
    setActorSlug('');
    setVoice('');
    setImagePrompt('');
    setImageNegativePrompt('');
    setPromptOpen(false);
    if (slotInfo.freeSlot !== null) {
      setSlot(slotInfo.freeSlot);
      setStartOnStage(true);
      setFullSlotChoice('replace');
    } else {
      setFullSlotChoice('replace');
      setSlot(MAX_STAGE_ACTORS);
      setStartOnStage(false);
    }
    setExpressions([]);
    setOutfits([]);
    setRemovedFaces([]);
    setBlinks([]);
    setMotion({});
    setMotionOutfit('');
    setOutfitPicker('');
    setPickedParts([]);
    setOutfitsTouched(false);
    setOutfitsOpen(false);
    setFormDirty(false);
    setMode('add');
  };

  const openEditForm = (id: string) => {
    const actor = cast[id];
    if (!isObj(actor)) return;
    setConfirmDeleteId(null);
    setListError('');
    setListNotice('');
    setEditingId(id);
    setJustSaved(false);
    setPromptOpen(!!(actor.imagePrompt || actor.imageNegativePrompt));
    setOutfitsOpen(Object.keys(actorOutfitsMap(actor)).length > 0);
    fillForm(id, actor, initialCastSet.has(id));
    setMotionOutfit('');
    setMode('edit');
  };

  /** Puts a character as it is stored into the form; what is unfolded stays so. */
  const fillForm = (id: string, actor: Record<string, any>, onStage: boolean, setting?: string) => {
    revokeAllPreviewUrls();
    setAssetPickerOpen(false);
    setConfirmDiscard(false);
    setFormError('');
    setFileWarning('');
    opened.current = { actor, onStage };
    setProfile(typeof actor.guestProfile==='string'?actor.guestProfile:'');
    setShareProfile(actor.shareGuestProfile===true);
    setName(actorDisplayName(actor, id));
    setActorSlug(id);
    setVoice(typeof actor.voice === 'string' ? actor.voice.trim() : '');
    const storedPrompt = typeof actor.imagePrompt === 'string' ? actor.imagePrompt : '';
    const storedNeg = typeof actor.imageNegativePrompt === 'string' ? actor.imageNegativePrompt : '';
    setImagePrompt(storedPrompt);
    setImageNegativePrompt(storedNeg);
    const actorSlot = isActorSlot(actor.slot) ? actor.slot : 0;
    setSlot(actorSlot);
    setStartOnStage(isStageSlot(actorSlot) && onStage);

    const exprMap = actorExpressionsMap(actor);
    setExpressions(
      Object.entries(exprMap).map(([key, assetName]) => ({
        uid: nextUid('expr'),
        key,
        assetName,
      })),
    );

    const outfitMap = actorOutfitsMap(actor);
    const outfitEntries: OutfitEntry[] = Object.entries(outfitMap).map(([key, assetName]) => ({
      uid: nextUid('outfit'),
      sourceKey: key,
      key,
      assetName,
      motion: motionIn(actor, key),
    }));
    setOutfits(outfitEntries);
    setMotionOutfit(outfitEntries.find((o) => o.key === setting)?.uid ?? '');
    setRemovedFaces([]);
    setBlinks([]);
    setMotion(cleanMotion(actor.motion) ?? {});
    setOutfitPicker('');
    setPickedParts([]);
    setOutfitsTouched(false);
    setFormDirty(false);
  };

  const collectUsedAssetNames = useCallback(
    (extraEntries: ExpressionEntry[] = []): Set<string> => {
      const used = new Set<string>();
      for (const e of expressions) {
        if (e.assetName) used.add(e.assetName);
      }
      for (const o of outfits) {
        if (o.assetName) used.add(o.assetName);
      }
      for (const e of extraEntries) {
        if (e.assetName) used.add(e.assetName);
      }
      return used;
    },
    [expressions, outfits],
  );

  const actorPrefixForAssets = useCallback((): string => {
    const cleanSlug = sanitizeAsciiSlug(actorSlug);
    if (cleanSlug) return cleanSlug;
    if (editingId) return editingId;
    return generateActorId(script?.cast, name.trim() || 'actor', reservedActorIds);
  }, [actorSlug, editingId, reservedActorIds, script?.cast, name]);

  const handleAddExpressionFiles = (files: File[]) => {
    const warnings: string[] = [];
    const usedKeys = new Set(expressions.map((e) => e.key.trim()).filter(Boolean));
    const hasNormalAlready = usedKeys.has('normal');
    const usedAssets = collectUsedAssetNames();
    const actorPrefix = actorPrefixForAssets();
    const actorHint = sanitizeAsciiSlug(actorSlug) || editingId || name.trim();
    const added: ExpressionEntry[] = [];
    const eyes: BlinkEntry[] = [];

    for (const file of files) {
      const err = validateImageFile(file);
      if (err) {
        warnings.push(err);
        continue;
      }
      const blink = guessOverlay(file.name, actorHint);
      if (blink) {
        eyes.push({ uid: nextUid('blink'), key: blink.expression, state: blink.state, file });
        continue;
      }
      const guessed = guessExpressionFromFileName(file.name, actorHint);
      const uniqueKey = makeUniqueKey(guessed, usedKeys);
      const assetName = makeUniqueAssetName(actorPrefix, uniqueKey, file, usedAssets);
      added.push({
        uid: nextUid('expr'),
        key: uniqueKey,
        assetName,
        file,
        previewUrl: createPreviewUrl(file),
      });
    }

    if (!hasNormalAlready && added.length > 0 && !added.some((e) => e.key === 'normal')) {
      const first = added[0];
      usedAssets.delete(first.assetName);
      first.key = 'normal';
      if (first.file) {
        first.assetName = makeUniqueAssetName(actorPrefix, 'normal', first.file, usedAssets);
      }
    }

    if (eyes.length > 0) {
      setBlinks((prev) => [...prev.filter((b) => !eyes.some((e) => e.key === b.key && e.state === b.state)), ...eyes]);
      setFormDirty(true);
      setFormError('');
    }
    if (added.length > 0) {
      setExpressions((prev) => [...prev, ...added]);
      setFormDirty(true);
      setFormError('');
    }
    setFileWarning(warnings.join(' '));
  };

  useEffect(() => {
    if (!(assetPickerOpen || outfitPicker) || !activeCartridge) return;
    let alive = true;
    void db.assets
      .where('cartridgeId')
      .equals(activeCartridge.id)
      .toArray()
      .then((rows) => {
        if (!alive) return;
        setWorkImageAssets(
          rows
            .filter((r) => r.mime.startsWith('image/'))
            .map((r) => r.name)
            .sort(),
        );
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [assetPickerOpen, outfitPicker, activeCartridge]);

  const handleAddExpressionFromAsset = (assetName: string) => {
    const usedKeys = new Set(expressions.map((e) => e.key.trim()).filter(Boolean));
    const hasNormalAlready = usedKeys.has('normal');
    const actorHint = sanitizeAsciiSlug(actorSlug) || editingId || name.trim();
    const guessed = guessExpressionFromFileName(assetName, actorHint);
    const key = !hasNormalAlready ? 'normal' : makeUniqueKey(guessed, usedKeys);
    setExpressions((prev) => [
      ...prev,
      {
        uid: nextUid('expr'),
        key,
        assetName,
      },
    ]);
    setFormDirty(true);
    setFormError('');
  };

  const handleRemoveExpression = (uid: string) => {
    setExpressions((prev) => {
      const target = prev.find((e) => e.uid === uid);
      if (target?.previewUrl) revokePreviewUrl(target.previewUrl);
      return prev.filter((e) => e.uid !== uid);
    });
    setFormDirty(true);
  };

  const handleAddOutfit = () => {
    const usedNames = new Set(outfits.map((o) => o.key.trim()).filter(Boolean));
    const defaultName = makeUniqueKey('衣装', usedNames);
    setOutfits((prev) => [...prev, { uid: nextUid('outfit'), key: defaultName, assetName: '' }]);
    setOutfitsOpen(true);
    setOutfitsTouched(true);
    setFormDirty(true);
  };

  /** A picture of the work for an outfit there is, or for a new one named after it. */
  const handlePickOutfit = (assetName: string) => {
    const row = outfits.find((o) => o.uid === outfitPicker);
    if (row) {
      if (row.previewUrl) revokePreviewUrl(row.previewUrl);
      setOutfits((prev) => prev.map((o) => (o.uid === row.uid ? { ...o, assetName, file: undefined, previewUrl: undefined } : o)));
      setOutfitPicker('');
    } else {
      const key = makeUniqueKey(guessOutfitFromFileName(assetName, sanitizeAsciiSlug(actorSlug) || editingId || name.trim()) || '衣装', new Set(outfits.map((o) => o.key.trim()).filter(Boolean)));
      setOutfits((prev) => [...prev, { uid: nextUid('outfit'), key, assetName }]);
    }
    // Faces and eyes made for it come along.
    setPickedParts((prev) => [...new Set([...prev, ...partsAmong(workImageAssets, assetName)])]);
    setOutfitsTouched(true);
    setFormDirty(true);
    setFormError('');
  };

  const handleRemoveOutfit = (outfitUid: string) => {
    setOutfits((prev) => {
      const target = prev.find((o) => o.uid === outfitUid);
      if (target?.previewUrl) revokePreviewUrl(target.previewUrl);
      return prev.filter((o) => o.uid !== outfitUid);
    });
    setOutfitsTouched(true);
    setFormDirty(true);
  };

  const handleAddOutfitFiles = (outfitUid: string, files: File[]) => {
    const target = outfits.find((o) => o.uid === outfitUid);
    if (!target || files.length === 0) return;
    const warnings: string[] = [];
    let picked: File | null = null;
    for (const file of files) {
      const err = validateImageFile(file);
      if (err) {
        warnings.push(err);
        continue;
      }
      picked = file;
      break;
    }
    if (picked) {
      const usedAssets = collectUsedAssetNames();
      if (target.assetName) usedAssets.delete(target.assetName);
      const actorPrefix = actorPrefixForAssets();
      const assetName = makeUniqueAssetName(
        actorPrefix,
        target.key.trim() || 'outfit',
        picked,
        usedAssets,
        'outfit',
      );
      const nextPreviewUrl = createPreviewUrl(picked);
      setOutfits((prev) =>
        prev.map((o) => {
          if (o.uid !== outfitUid) return o;
          if (o.previewUrl) revokePreviewUrl(o.previewUrl);
          return {
            ...o,
            assetName,
            file: picked!,
            previewUrl: nextPreviewUrl,
          };
        }),
      );
      setOutfitsTouched(true);
      setFormDirty(true);
      setFormError('');
    }
    setFileWarning(warnings.join(' '));
  };

  /** Faces and eyes come along with their picture. Those named like the character's own come first. */
  const outfitAssets = useMemo(() => {
    const own = (expressions.find((e) => e.key.trim() === 'normal')?.assetName ?? '').split('_')[0].toLowerCase(), mine = (n: string) => !!own && n.toLowerCase().startsWith(`${own}_`);
    const whole = workImageAssets.filter((n) => !isFacePart(n) && !isOverlay(n));
    return [...whole.filter(mine), ...whole.filter((n) => !mine(n))];
  }, [workImageAssets, expressions]);
  const moving = outfits.find((o) => o.uid === motionOutfit);
  const changeOutfitMotion = (uid: string, next: Motion | undefined) => {
    setOutfits((prev) => prev.map((o) => (o.uid === uid ? { ...o, motion: next } : o)));
    setOutfitsTouched(true);
    setFormDirty(true);
  };

  const lostBlinks = blinks.filter((b) => !expressions.some((e) => e.key.trim() === b.key));
  /** The eyes of one expression: those it has, and those that are to be saved. */
  const eyeChips = (key: string, picture: string) => {
    const has: Partial<Record<OverlayState, string>> = editingId && picture ? { ...blinksFor(cast[editingId], picture), ...lipsFor(cast[editingId], picture) } : {}, fresh = blinks.filter((b) => b.key === key);
    const chips = (['half', 'closed', ...LIPS] as const).flatMap((state) => {
      const next = fresh.find((b) => b.state === state), name = has[state];
      return next ? [{ state, name: next.file.name, drop: () => setBlinks((prev) => prev.filter((b) => b.uid !== next.uid)) }]
        : name && !removedFaces.includes(name) ? [{ state, name, drop: () => setRemovedFaces((prev) => [...prev, name]) }] : [];
    });
    const row = (label: string, of: typeof chips) => (of.length ? (
      <div data-cast-blinks={key} style={{ display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center', fontSize: 12 }}>
        <span>{label}</span>
        {of.map((c) => <button key={c.state} type="button" data-blink={c.state} title={c.name} disabled={saving} onClick={() => { c.drop(); setFormDirty(true); }}><span>{OVERLAY_LABELS[c.state]}</span> ×</button>)}
      </div>
    ) : null);
    return <>{row('まばたき', chips.filter((c) => !isMouth(c.state)))}{row('口', chips.filter((c) => isMouth(c.state)))}</>;
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;

    // What other windows have given this character since stays.
    const now = editingId ? cast[editingId] : undefined, before = opened.current;
    let rows = expressions, wardrobe = outfits, fields = { name, voice, slot, startOnStage, profile, shareProfile, motion: cleanMotion(motion) ?? {}, imagePrompt, imageNegativePrompt };
    if (mode === 'edit' && editingId && before && isObj(now) && (now !== before.actor || initialCastSet.has(editingId) !== before.onStage)) {
      const plain = (a: any, onStage: boolean) => ({
        name: actorDisplayName(a, editingId), voice: typeof a.voice === 'string' ? a.voice.trim() : '', slot: isActorSlot(a.slot) ? a.slot : 0,
        startOnStage: isStageSlot(isActorSlot(a.slot) ? a.slot : 0) && onStage, profile: typeof a.guestProfile === 'string' ? a.guestProfile : '', shareProfile: a.shareGuestProfile === true,
        motion: cleanMotion(a.motion) ?? {}, imagePrompt: typeof a.imagePrompt === 'string' ? a.imagePrompt : '', imageNegativePrompt: typeof a.imageNegativePrompt === 'string' ? a.imageNegativePrompt : '',
      });
      const was = plain(before.actor, before.onStage), is = plain(now, initialCastSet.has(editingId));
      try {
        rows = settleRows(expressions, actorExpressionsMap(before.actor), actorExpressionsMap(now), (key, assetName) => ({ uid: nextUid('expr'), key, assetName }));
        wardrobe = settleRows(outfits, actorOutfitsMap(before.actor), actorOutfitsMap(now), (key, assetName) => ({ uid: nextUid('outfit'), key, assetName, sourceKey: key, motion: motionIn(now, key) }));
        wardrobe = wardrobe.map((o) => { const k = o.sourceKey ?? o.key.trim(), put = (m: Motion | undefined) => m && (cleanMotion(m) ?? {}); return { ...o, motion: settleValue(put(o.motion), motionIn(before.actor, k), motionIn(now, k), k) }; });
        fields = Object.fromEntries((Object.keys(was) as (keyof typeof was)[]).map((k) => [k, settleValue<unknown>(fields[k], was[k], is[k], '')])) as typeof fields;
      } catch (err) {
        if (!(err instanceof CastConflict)) throw err;
        setFormError(err.message ? t('「{0}」は、この編集を開いたあとに別の画面でも変更されています。入力は残っています。必要な内容を控えてから、人物を開き直してください。', [err.message])
          : 'この人物は、編集を開いたあとに別の画面でも変更されています。入力は残っています。必要な内容を控えてから、人物を開き直してください。');
        return;
      }
    }

    const trimmedName = fields.name.trim();
    if (!trimmedName) {
      setFormError('人物の名前を入力してください。');
      return;
    }

    const cleanSlug = sanitizeAsciiSlug(actorSlug);
    const finalActorPrefix =
      cleanSlug || editingId || generateActorId(script?.cast, trimmedName || 'actor', reservedActorIds);

    // Collect already-saved asset names so recomputed queued names never collide
    const usedSaveAssets = new Set<string>();
    for (const entry of rows) {
      if (!entry.file && entry.assetName) usedSaveAssets.add(entry.assetName);
    }
    for (const outfit of wardrobe) {
      if (!outfit.file && outfit.assetName) usedSaveAssets.add(outfit.assetName);
    }

    // Build expressions map, recomputing queued asset names from final slug & key
    const exprMap: Record<string, string> = {};
    const pendingAssets: PendingAsset[] = [];

    // Pictures of the face alone are named after the usual picture, which they are laid over.
    const normal = rows.find((e) => e.key.trim() === 'normal');
    const plainName = !normal ? '' : normal.file ? makeUniqueAssetName(finalActorPrefix, 'normal', normal.file, usedSaveAssets) : normal.assetName;
    const worn = editingId ? cast[editingId] : undefined;
    const normalName = (normal?.file && worn && successorName(worn, actorExpressionsMap(worn).normal, plainName, imageExtFromFile(normal.file))) || plainName;
    const added = rows.filter((e) => e !== normal && e.file);
    const work = activeCartridge ?? undefined, form = openForm.current;
    let faceOnly = new Set<ExpressionEntry>();
    if (normal && added.length && activeCartridge) {
      setSaving(true);
      try {
        const usual = normal.file ?? (await db.assets.get([activeCartridge.id, normalName]).catch(() => undefined))?.blob;
        const told = await facesAmong(usual, added);
        if (told.broken.length) throw Error(t('画像として読み込めませんでした：{0}', [told.broken.join('、')]));
        faceOnly = told.faces;
      } catch (err) {
        if (form !== openForm.current) return;
        setFormError(errorText(err, '画像を読み込めませんでした。'));
        return;
      } finally {
        if (form === openForm.current) setSaving(false);
      }
      // Closed while the pictures were looked at: not to be saved any more.
      if (form !== openForm.current) return;
    }

    for (const entry of rows) {
      const k = entry.key.trim();
      if (!k) {
        setFormError('表情名が空の項目があります。表情名を入力するか削除してください。');
        return;
      }
      if (Object.hasOwn(exprMap, k)) {
        setFormError(`通常衣装の表情名「${k}」が重複しています。別の名前にしてください。`);
        return;
      }
      const finalAssetName = entry === normal ? normalName : !entry.file ? entry.assetName
        : faceOnly.has(entry) ? facePartName(normalName, k, imageExtFromFile(entry.file))
        : makeUniqueAssetName(finalActorPrefix, k, entry.file, usedSaveAssets);
      exprMap[k] = finalAssetName;
      if (entry.file) {
        pendingAssets.push({
          name: finalAssetName,
          blob: entry.file,
          mime: inferImageMimeFromFile(entry.file),
        });
      }
    }

    const eyeNames: string[] = [];
    for (const b of blinks) {
      const picture = exprMap[b.key];
      if (!picture) {
        setFormError(t(isMouth(b.state) ? '口の差分「{0}」を重ねる表情「{1}」がありません。表情名を合わせるか、差分を取り消してください。' : 'まばたき差分「{0}」を重ねる表情「{1}」がありません。表情名を合わせるか、差分を取り消してください。', [b.file.name, b.key]));
        return;
      }
      const eyeName = overlayName(picture, b.state, imageExtFromFile(b.file));
      eyeNames.push(eyeName);
      pendingAssets.push({ name: eyeName, blob: b.file, mime: inferImageMimeFromFile(b.file) });
    }

    // Build flat outfits map (outfitName -> assetName)
    const outfitsMap: Record<string, string> = {};
    for (const outfit of wardrobe) {
      const oKey = outfit.key.trim();
      if (!oKey && !outfit.assetName && !outfit.file) continue;
      if (!oKey) {
        setFormError('衣装名が空の項目があります。衣装名を入力してください。');
        return;
      }
      if (Object.hasOwn(outfitsMap, oKey)) {
        setFormError(`衣装名「${oKey}」が重複しています。`);
        return;
      }
      if (!outfit.file && !outfit.assetName) {
        setFormError(`衣装「${oKey}」の画像を選択してください。`);
        return;
      }
      const finalAssetName = outfit.file
        ? makeUniqueAssetName(finalActorPrefix, oKey, outfit.file, usedSaveAssets, 'outfit')
        : outfit.assetName;
      outfitsMap[oKey] = finalAssetName;
      if (outfit.file) {
        pendingAssets.push({
          name: finalAssetName,
          blob: outfit.file,
          mime: inferImageMimeFromFile(outfit.file),
        });
      }
    }

    const effectiveSlot =
      mode === 'add' && slotInfo.freeSlot === null && fullSlotChoice === 'offstage' ? 0 : fields.slot;
    const effectiveStartOnStage =
      isStageSlot(effectiveSlot)
        ? mode === 'add' && slotInfo.freeSlot === null
          ? false
          : fields.startOnStage
        : false;

    // Do not flatten legacy outfit maps (or replace their assets) on a name-only save.
    const shouldIncludeOutfits = outfitsTouched || (mode === 'add' && Object.keys(outfitsMap).length > 0);
    const input: CastActorInput = {
      ...(mode === 'add' && cleanSlug
        ? { id: generateActorId(script?.cast, cleanSlug, reservedActorIds) }
        : {}),
      name: trimmedName,guestProfile:fields.profile,shareGuestProfile:fields.shareProfile,
      voice: parseVoiceSpec(fields.voice).normalized,
      slot: effectiveSlot,
      startOnStage: effectiveStartOnStage,
      expressions: exprMap,
      ...(shouldIncludeOutfits ? { outfits: outfitsMap } : {}),
      ...(eyeNames.length || pickedParts.length ? { faces: [...pickedParts, ...eyeNames] } : {}),
      ...(removedFaces.length ? { removeFaces: removedFaces } : {}),
      motion: cleanMotion(fields.motion) ?? null,
      outfitMotionSources: Object.fromEntries(wardrobe.map((o) => [o.key.trim(), o.sourceKey ?? null])),
      outfitMotions: Object.fromEntries(wardrobe.flatMap((o) => (o.motion && o.key.trim() ? [[o.key.trim(), cleanMotion(o.motion) ?? {}]] : []))),
      imagePrompt: fields.imagePrompt.trim(),
      imageNegativePrompt: fields.imageNegativePrompt.trim(),
    };

    const store = useViewerStore.getState() as CastManagerStoreApi;
    if (typeof store.saveCastActor !== 'function') {
      setFormError('人物の保存機能を利用できません。画面を読み込み直してください。');
      return;
    }

    setSaving(true);
    setFormError('');
    try {
      await store.saveCastActor(editingId, input, pendingAssets, work);
      if (form !== openForm.current) return;
      // One goes on with a character that is there already, as when trying out how it moves.
      const kept = editingId && useViewerStore.getState().activeCartridge?.card.data.extensions?.byobu, actor = kept && kept.cast?.[editingId];
      if (editingId && isObj(actor)) {
        const set = wardrobe.find((o) => o.uid === motionOutfit)?.key.trim();
        fillForm(editingId, actor, resolveInitialCastIds(kept).has(editingId), set);
        setJustSaved(true);
        return;
      }
      revokeAllPreviewUrls();
      setMode('list');
      setEditingId(null);
      setFormDirty(false);
      setConfirmDiscard(false);
      setOutfitsTouched(false);
      setFileWarning('');
      setListNotice(`「${trimmedName}」を追加しました。`);
    } catch (err) {
      if (form === openForm.current) setFormError(errorText(err, '人物を保存できませんでした。'));
    } finally {
      if (form === openForm.current) setSaving(false);
    }
  };

  const handleConfirmDelete = async (id: string, displayName: string) => {
    if (deletingId) return;
    const store = useViewerStore.getState() as CastManagerStoreApi;
    if (typeof store.deleteCastActor !== 'function') {
      setListError('人物の削除機能を利用できません。画面を読み込み直してください。');
      return;
    }
    setDeletingId(id);
    setListError('');
    setListNotice('');
    try {
      await store.deleteCastActor(id);
      setConfirmDeleteId(null);
      setListNotice(`「${displayName}」を削除し、人物と名簿メモを退避しました。下の「退避した人物・名簿メモ」から復元できます。`);
    } catch (err) {
      setListError(errorText(err, '人物を削除できませんでした。'));
    } finally {
      setDeletingId(null);
    }
  };

  const handleRestoreArchive = async (actorId: string, displayName: string, noteOnly: boolean) => {
    if (restoringId || deletingId) return;
    const live = noteOnly && Object.hasOwn(cast, actorId) ? cast[actorId] : null;
    if (live && !window.confirm(t(
      'このメモには人物データがありません。同じ人物ID「{0}」の「{1}」に付けて復元しますか？ 別の人物なら取り消してください。',
      [actorId, actorDisplayName(live, actorId)],
      lang,
    ))) return;
    const store = useViewerStore.getState() as CastManagerStoreApi;
    if (typeof store.restoreCastArchiveEntry !== 'function') {
      setListError('退避データの復元機能を利用できません。画面を読み込み直してください。');
      return;
    }
    setRestoringId(actorId);
    setListError('');
    setListNotice('');
    try {
      await store.restoreCastArchiveEntry(actorId);
      setListNotice(`「${displayName}」を退避データから復元しました。`);
    } catch (err) {
      setListError(errorText(err, '退避データを復元できませんでした。'));
    } finally {
      setRestoringId(null);
    }
  };

  const handleStageBgFile = async (files: FileList | null) => {
    if (!files || files.length === 0 || bgSaving) return;
    const file = files[0];
    const err = validateImageFile(file);
    if (err) {
      setListError(err);
      return;
    }
    const store = useViewerStore.getState() as CastManagerStoreApi;
    if (typeof store.setStageBackground !== 'function') {
      setListError('背景画像の設定機能を利用できません。画面を読み込み直してください。');
      return;
    }
    setBgSaving(true);
    setListError('');
    setListNotice('');
    try {
      const ext = imageExtFromFile(file);
      const stem = safeToken(file.name.replace(/\.[^.]+$/, ''), 'stage');
      const assetName = stem.startsWith('bg_') ? `${stem}.${ext}` : `bg_${stem}.${ext}`;
      await store.setStageBackground({
        name: assetName,
        blob: file,
        mime: inferImageMimeFromFile(file),
      });
      setListNotice('舞台の背景画像を設定しました。');
    } catch (e) {
      setListError(errorText(e, '舞台の背景画像を設定できませんでした。'));
    } finally {
      setBgSaving(false);
    }
  };

  const handleClearStageBg = async () => {
    if (bgSaving) return;
    const store = useViewerStore.getState() as CastManagerStoreApi;
    if (typeof store.setStageBackground !== 'function') {
      setListError('背景画像の設定機能を利用できません。画面を読み込み直してください。');
      return;
    }
    setBgSaving(true);
    setListError('');
    setListNotice('');
    try {
      await store.setStageBackground(null);
      setListNotice('舞台の背景画像を外しました。');
    } catch (e) {
      setListError(errorText(e, '舞台の背景画像を外せませんでした。'));
    } finally {
      setBgSaving(false);
    }
  };

  const handleSaveNarratorVoice = async () => {
    if (narratorVoiceSaving) return;
    const store = useViewerStore.getState() as CastManagerStoreApi;
    if (typeof store.updateNarratorVoice !== 'function') {
      setListError('地の文の声の保存機能を利用できません。画面を読み込み直してください。');
      return;
    }
    setNarratorVoiceSaving(true);
    setListError('');
    setListNotice('');
    try {
      await store.updateNarratorVoice(narratorVoiceInput.trim());
      setListNotice('地の文の声を保存しました。');
    } catch (e) {
      setListError(errorText(e, '地の文の声を保存できませんでした。'));
    } finally {
      setNarratorVoiceSaving(false);
    }
  };

  const selectedSlotInitialOccupants =
    isStageSlot(slot) ? otherInitialBySlot[slot] ?? [] : [];
  const canToggleStartOnStage =
    isStageSlot(slot) && selectedSlotInitialOccupants.length === 0;

  const stageBg =
    typeof script?.background === 'string' && script.background.trim()
      ? script.background.trim()
      : '';

  const narratorVoice =
    typeof cast?.narrator?.voice === 'string' && cast.narrator.voice.trim()
      ? cast.narrator.voice.trim()
      : '未設定';

  const suggestedSlug = editingId || generateActorId(script?.cast, name.trim() || 'actor', reservedActorIds);

  return (
    <aside
      className="cast-manager"
      aria-label="人物管理"
      data-cast-manager
      data-mode={mode}
    >
      <header className="cast-manager-head">
        <div className="cast-manager-title">
          <strong>人物管理</strong>
          <small>
            {mode === 'list'
              ? `${actorRows.length}人`
              : mode === 'add'
                ? '新規人物を追加'
                : `編集中: ${name || editingId || ''}`}
          </small>
        </div>
        <div className="cast-manager-head-actions">
          {mode === 'list' ? (
            <button
              type="button"
              className="primary"
              data-cast-add
              disabled={!script || deletingId !== null || restoringId !== null}
              onClick={openAddForm}
            >
              ＋ 人物を追加
            </button>
          ) : (
            <button type="button" disabled={saving} onClick={cancelForm}>
              一覧へ戻る
            </button>
          )}
          <IconButton
            icon="close"
            data-cast-head-close label="人物管理を閉じる"
            title="閉じる"
            disabled={saving || deletingId !== null || restoringId !== null}
            onClick={onClose}
          />
        </div>
      </header>

      <datalist id={voiceDatalistId}>
        {voices.map((v) => (
          <option key={v} value={v} />
        ))}
      </datalist>

      {!script ? (
        <div className="cast-manager-body">
          <p className="cast-empty" role="status">
            台本が読み込まれていません。
          </p>
        </div>
      ) : mode === 'list' ? (
        <div className="cast-manager-body" data-cast-list-view>
          <LoreGuest key={'lore:'+activeCartridge?.id} add={(label,notes)=>{openAddForm();setName(label);setProfile(notes);setStartOnStage(false);setFormDirty(true)}}/>
          <StGuests key={activeCartridge?.id} add={(label,notes)=>{openAddForm();setName(label);setProfile(notes);setStartOnStage(false);setFormDirty(true)}}/>
          {listError && (
            <p className="cast-manager-alert" role="alert">
              <span data-i18n-ignore>{localizeListError(listError, lang)}</span>
            </p>
          )}
          {listNotice && (
            <p className="cast-manager-notice" role="status">
              {listNotice}
            </p>
          )}

          {/* 舞台の背景画像 */}
          <section className="cast-bg-card" aria-label="舞台の背景画像" data-cast-stage-bg-card>
            <div className="cast-bg-head">
              <span>舞台の背景画像</span>
            </div>
            <div className="cast-bg-row">
              <div className="cast-bg-thumb">
                {stageBg ? (
                  <AssetImg
                    name={stageBg}
                    alt="舞台の背景画像"
                    className="cast-bg-thumb-img"
                    showMissingBadge={false}
                  />
                ) : (
                  <span>未設定</span>
                )}
              </div>
              <div className="cast-bg-info">
                <span className="cast-bg-name" title={stageBg || '未設定'}>
                  {stageBg || '未設定'}
                </span>
                <div className="cast-bg-actions">
                  <button
                    type="button"
                    disabled={bgSaving}
                    data-cast-bg-pick
                    onClick={() => bgInputRef.current?.click()}
                  >
                    {bgSaving ? '更新中…' : '背景画像を設定／変更'}
                  </button>
                  {stageBg && (
                    <button
                      type="button"
                      className="ghost"
                      disabled={bgSaving}
                      data-cast-bg-clear
                      onClick={() => void handleClearStageBg()}
                    >
                      背景を外す
                    </button>
                  )}
                </div>
              </div>
            </div>
            <input
              ref={bgInputRef}
              className="cast-file-input-hidden"
              type="file"
              accept="image/png,image/jpeg,image/webp,image/avif"
              disabled={bgSaving}
              aria-label="舞台の背景画像を選択"
              data-cast-bg-file-input
              onChange={(e) => {
                void handleStageBgFile(e.target.files);
                e.target.value = '';
              }}
            />
          </section>

          {actorRows.length === 0 ? (
            <p className="cast-empty">
              まだ人物が登録されていません。「＋ 人物を追加」から登録してください。
            </p>
          ) : (
            <div className="cast-list" role="list">
              {actorRows.map((row) => {
                const isConfirming = confirmDeleteId === row.id;
                const isDeleting = deletingId === row.id;
                return (
                  <div
                    key={row.id}
                    className="cast-card"
                    role="listitem"
                    data-cast-actor={row.id}
                  >
                    <div className="cast-card-main">
                      <div className="cast-thumb" data-i18n-ignore="">
                        {row.thumbAsset ? (
                          <AssetImg
                            name={row.thumbAsset}
                            alt={row.displayName}
                            className="cast-thumb-img"
                            showMissingBadge={false}
                          />
                        ) : (
                          <span className="cast-thumb-fallback" aria-hidden="true">
                            {actorInitial(row.displayName)}
                          </span>
                        )}
                      </div>

                      <div className="cast-card-info">
                        <div className="cast-card-name-row">
                          <strong data-i18n-ignore="">{row.displayName}</strong>
                          <small className="cast-actor-id" data-i18n-ignore="">{row.id}</small>
                        </div>
                        <div className="cast-badges">
                          <span className="cast-badge cast-badge-slot" data-cast-slot-badge>
                            {row.slotLabel}
                          </span>
                          <span
                            className="cast-badge cast-badge-voice"
                            data-voice-unset={row.voice ? 'false' : 'true'}
                          >
                            声: {row.voice || '未設定'}
                          </span>
                          <span className="cast-badge">表情 {row.exprCount}</span>
                          <span className="cast-badge">衣装 {row.outfitCount}</span>
                        </div>
                      </div>

                      <div className="cast-card-actions">
                        <button
                          type="button"
                          data-cast-edit={row.id}
                          disabled={deletingId !== null || restoringId !== null}
                          onClick={() => openEditForm(row.id)}
                        >
                          編集
                        </button>
                        <button
                          type="button"
                          data-cast-delete={row.id}
                          disabled={!row.delCheck.ok || deletingId !== null || restoringId !== null}
                          title={kept(row.delCheck) || t('{0}を削除', [row.displayName], lang)}
                          onClick={() => {
                            setListError('');
                            setListNotice('');
                            setConfirmDeleteId(isConfirming ? null : row.id);
                          }}
                        >
                          削除
                        </button>
                      </div>
                    </div>

                    {!row.delCheck.ok && row.delCheck.reason && (
                      <p className="cast-delete-reason" data-cast-delete-reason={row.id}>
                        {kept(row.delCheck)}
                      </p>
                    )}

                    {isConfirming && (
                      <div
                        className="cast-delete-confirm"
                        role="group"
                        aria-label={t('{0}の削除確認', [row.displayName], lang)}
                        data-cast-delete-confirm={row.id}
                      >
                        <span data-i18n-ignore="">{t('「{0}」を削除しますか？', [row.displayName], lang)}</span>
                        <div className="cast-delete-confirm-actions">
                          <button
                            type="button"
                            className="danger"
                            disabled={isDeleting}
                            data-cast-delete-confirm-ok={row.id}
                            onClick={() => void handleConfirmDelete(row.id, row.displayName)}
                          >
                            {isDeleting ? '削除中…' : '削除する'}
                          </button>
                          <button
                            type="button"
                            disabled={isDeleting}
                            onClick={() => setConfirmDeleteId(null)}
                          >
                            キャンセル
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {archivedCast.length > 0 && (
            <section
              className="cast-archive"
              aria-label="退避した人物・名簿メモ"
              data-cast-archive
              data-cast-archive-count={archivedCast.length}
            >
              <div className="cast-archive-head">
                <strong data-i18n-ignore>{t('退避した人物・名簿メモ（{0}件）', [archivedCast.length], lang)}</strong>
                <small>制作データ内（extensions.byobuCastArchive）に退避しています。鑑賞版には含まれません。</small>
              </div>
              <div className="cast-archive-list" role="list">
                {archivedCast.map((entry) => {
                  const displayName = entry.actor
                    ? actorDisplayName(entry.actor, entry.actorId)
                    : entry.actorId;
                  const isRestoring = restoringId === entry.actorId;
                  const noteParts: string[] = [];
                  if (entry.note?.role) noteParts.push(t('役職: {0}', [entry.note.role], lang));
                  if (entry.note?.profile) noteParts.push(entry.note.profile);
                  if (entry.note?.tags?.length) noteParts.push(t('タグ: {0}', [entry.note.tags.join('、')], lang));
                  const noteSummary = noteParts.join(' / ');
                  return (
                    <div
                      key={entry.actorId}
                      className="cast-archive-card"
                      role="listitem"
                      data-cast-archive-entry={entry.actorId}
                    >
                      <div className="cast-archive-info">
                        <div className="cast-archive-name-row">
                          <strong data-i18n-ignore>{displayName}</strong>
                          <small className="cast-actor-id" data-i18n-ignore>{entry.actorId}</small>
                        </div>
                        <div className="cast-archive-meta">
                          <span className="cast-badge">{entry.actor ? '人物' : '名簿メモのみ'}</span>
                          {entry.actor && (
                            <span className="cast-badge" data-i18n-ignore>
                              {t('枠 {0}', [typeof entry.actor.slot === 'number' ? entry.actor.slot : 0], lang)}
                            </span>
                          )}
                          {entry.note && (
                            <span className="cast-badge" data-cast-archive-note-badge>
                              名簿メモあり
                            </span>
                          )}
                          {entry.initialCast && (
                            <span className="cast-badge">初期登場</span>
                          )}
                        </div>
                        {noteSummary && (
                          <p className="cast-archive-note" data-cast-archive-note={entry.actorId} data-i18n-ignore>
                            {noteSummary}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        data-cast-archive-restore={entry.actorId}
                        data-i18n-ignore
                        disabled={restoringId !== null || deletingId !== null}
                        title={
                          entry.actor
                            ? t('{0}を退避データから復元', [displayName], lang)
                            : t('{0}の名簿メモを対応する人物へ復元（人物がなければ舞台外の人物として復元）', [displayName], lang)
                        }
                        onClick={() => void handleRestoreArchive(entry.actorId, displayName, !entry.actor)}
                      >
                        {t(isRestoring ? '復元中…' : entry.actor ? '人物を復元' : '名簿メモを復元', undefined, lang)}
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          <div className="cast-narrator-note" data-cast-narrator-note>
            <div className="cast-narrator-head">
              <span>地の文（narrator）— システム固定（削除対象外）</span>
              <span>声: {narratorVoice}</span>
            </div>
            <div className="cast-narrator-voice-controls">
              {voices.length > 0 && (
                <select
                  aria-label="地の文の声候補から選択"
                  data-cast-narrator-voice-select
                  value={voices.includes(narratorVoiceInput) ? narratorVoiceInput : ''}
                  disabled={narratorVoiceSaving}
                  onChange={(e) => {
                    if (e.target.value) setNarratorVoiceInput(e.target.value);
                  }}
                >
                  <option value="">地の文の声を候補から選ぶ…</option>
                  {voices.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              )}
              <div className="cast-narrator-voice-row">
                <input
                  type="text"
                  list={voiceDatalistId}
                  value={narratorVoiceInput}
                  disabled={narratorVoiceSaving}
                  placeholder="地の文の voice ID（例: narrator）"
                  aria-label="地の文の声（TTS voice ID）"
                  data-cast-narrator-voice-input
                  onChange={(e) => setNarratorVoiceInput(e.target.value)}
                />
                <button
                  type="button"
                  className="primary"
                  disabled={narratorVoiceSaving}
                  data-cast-narrator-voice-save
                  onClick={() => void handleSaveNarratorVoice()}
                >
                  {narratorVoiceSaving ? '保存中…' : '保存'}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <form className="cast-form" onSubmit={handleSave} data-cast-form>
          <div className="cast-form-body">
            {formError && (
              <p className="cast-manager-alert" role="alert" data-cast-form-error>
                {formError}
              </p>
            )}
            {fileWarning && (
              <p className="cast-manager-alert" role="alert" data-cast-file-warning>
                {fileWarning}
              </p>
            )}
            {confirmDiscard && (
              <div
                className="cast-delete-confirm"
                role="alertdialog"
                aria-label="未保存の変更の破棄確認"
                data-cast-discard-confirm
              >
                <span>未保存の変更があります。破棄して一覧に戻りますか？</span>
                <div className="cast-delete-confirm-actions">
                  <button
                    type="button"
                    className="danger"
                    disabled={saving}
                    data-cast-discard-confirm-ok
                    onClick={cancelForm}
                  >
                    破棄して戻る
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    data-cast-discard-confirm-cancel
                    onClick={() => setConfirmDiscard(false)}
                  >
                    編集を続ける
                  </button>
                </div>
              </div>
            )}

            {/* 1. 基本情報（名前・声） */}
            <fieldset className="cast-fieldset">
              <legend>基本情報</legend>

              <label className="cast-field">
                <span className="cast-field-label">
                  <span>名前（表示名）</span>
                  <span className="cast-required">必須</span>
                </span>
                <input
                  type="text"
                  required
                  value={name}
                  disabled={saving}
                  placeholder="例: アトラメント"
                  data-cast-input-name
                  onChange={(e) => {
                    setName(e.target.value);
                    setFormDirty(true);
                    setFormError('');
                  }}
                />
              </label>

              <label className="cast-field">
                <span className="cast-field-label">
                  <span>人物設定（作品に保存）</span>
                </span>
                <textarea data-guest-profile disabled={saving} rows={4} value={profile} style={{width:'100%',boxSizing:'border-box',resize:'vertical'}} onChange={e=>{setProfile(e.target.value);setFormDirty(true)}}/>
              </label>
              {profile.trim()&&<div className="cast-field">
                <label><input type="checkbox" disabled={saving} checked={shareProfile} onChange={e=>{setShareProfile(e.target.checked);setFormDirty(true)}}/> 会話AIに人物設定を送信する（舞台ガイド使用時）</label>
                <small>送信前に内容を確認してください。外部カードの指示や個人情報に注意してください。</small>
              </div>}
              <label className="cast-field">
                <span className="cast-field-label">
                  <span>ファイル名用の英字名（任意）</span>
                </span>
                <input
                  type="text"
                  value={actorSlug}
                  disabled={saving}
                  placeholder={`例: yantar, robbia（未入力時: ${suggestedSlug}）`}
                  data-actor-slug
                  onChange={(e) => {
                    setActorSlug(e.target.value);
                    setFormDirty(true);
                  }}
                />
                <small className="cast-hint">
                  立ち絵画像の保存名（例: yantar_standing_normal.png）に使われます。空欄でも自動生成されます。
                </small>
              </label>

              <div className="cast-field">
                <span className="cast-field-label">
                  <span>声（TTS voice ID / キャプション指定）</span>
                  <small className="cast-hint" data-cast-voice-status>
                    {parseVoiceSpec(voice).mode === 'caption'
                      ? '参照音声なし・声質キャプション指定中'
                      : voicesLoading
                        ? '候補を取得中…'
                        : voices.length > 0
                          ? `候補 ${voices.length} 件（選択・手入力可）`
                          : voicesLoaded
                            ? '手入力可（TTS未接続または候補なし）'
                            : '手入力可'}
                  </small>
                </span>
                <div
                  style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 6 }}
                  role="group"
                  aria-label="声の指定方式"
                >
                  {(() => {
                    const isCaptionUi = /^\s*caption\s*[:：]/i.test(voice);
                    return (
                      <>
                        <button
                          type="button"
                          data-cast-voice-mode="id"
                          aria-pressed={!isCaptionUi}
                          disabled={saving}
                          onClick={() => {
                            if (isCaptionUi) {
                              setVoice('');
                              setFormDirty(true);
                            }
                          }}
                          style={{
                            fontSize: 11,
                            padding: '3px 9px',
                            borderRadius: 6,
                            border: `1px solid ${!isCaptionUi ? 'var(--fuf-accent)' : 'var(--fuf-border)'}`,
                            background: !isCaptionUi
                              ? 'color-mix(in srgb, var(--fuf-accent) 18%, transparent)'
                              : 'transparent',
                            color: !isCaptionUi ? 'var(--fuf-accent)' : 'var(--fuf-text)',
                            cursor: 'pointer',
                          }}
                        >
                          声ID（参照音声）
                        </button>
                        <button
                          type="button"
                          data-cast-voice-mode="caption"
                          aria-pressed={isCaptionUi}
                          disabled={saving}
                          onClick={() => {
                            if (!isCaptionUi) {
                              setVoice(formatCaptionVoice(VOICE_CAPTION_PRESETS[0].caption));
                              setFormDirty(true);
                            }
                          }}
                          style={{
                            fontSize: 11,
                            padding: '3px 9px',
                            borderRadius: 6,
                            border: `1px solid ${isCaptionUi ? 'var(--fuf-accent)' : 'var(--fuf-border)'}`,
                            background: isCaptionUi
                              ? 'color-mix(in srgb, var(--fuf-accent) 18%, transparent)'
                              : 'transparent',
                            color: isCaptionUi ? 'var(--fuf-accent)' : 'var(--fuf-text)',
                            cursor: 'pointer',
                          }}
                        >
                          声キャプション（参照音声なし）
                        </button>
                      </>
                    );
                  })()}
                </div>
                {/^\s*caption\s*[:：]/i.test(voice) ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <input
                      type="text"
                      value={voice.replace(/^\s*caption\s*[:：]\s*/i, '')}
                      disabled={saving}
                      placeholder="例: 落ち着いた低い女性の声、ゆっくり丁寧に"
                      aria-label="声キャプション（参照音声なし）"
                      data-cast-input-voice-caption
                      onChange={(e) => {
                        const val = e.target.value;
                        setVoice(`caption:${val}`);
                        setFormDirty(true);
                      }}
                    />
                    <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                      {VOICE_CAPTION_PRESETS.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          disabled={saving}
                          onClick={() => {
                            setVoice(formatCaptionVoice(preset.caption));
                            setFormDirty(true);
                          }}
                          style={{
                            fontSize: 11,
                            padding: '2px 7px',
                            borderRadius: 999,
                            border: '1px solid var(--fuf-border)',
                            background: 'var(--fuf-surface2)',
                            color: 'var(--fuf-text)',
                            cursor: 'pointer',
                          }}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                    <small className="cast-hint">
                      参照音声ファイルがなくても、声質の説明（<code>caption:…</code>）で TTS（OpenAI instructions / Qwen3-TTS / Irodori-TTS 等）へ読み上げ依頼できます。
                    </small>
                  </div>
                ) : (
                  <>
                    <div className="cast-voice-row">
                      <input
                        type="text"
                        list={voiceDatalistId}
                        value={voice}
                        disabled={saving}
                        placeholder="voice ID を入力または候補から選択（caption:〜 も可）"
                        aria-label="声（TTS voice ID）"
                        data-cast-input-voice
                        onChange={(e) => {
                          setVoice(e.target.value);
                          setFormDirty(true);
                        }}
                      />
                      <button
                        type="button"
                        disabled={saving || voicesLoading}
                        data-cast-voice-refresh
                        onClick={() => void reloadVoices()}
                      >
                        {voicesLoading ? '取得中…' : voicesLoaded ? '再取得' : '声一覧を取得'}
                      </button>
                    </div>
                    {voices.length > 0 && (
                      <div className="cast-voice-select-row">
                        <select
                          aria-label="声の候補から選択"
                          data-cast-voice-select
                          value={voices.includes(voice) ? voice : ''}
                          disabled={saving}
                          onChange={(e) => {
                            if (!e.target.value) return;
                            setVoice(e.target.value);
                            setFormDirty(true);
                          }}
                        >
                          <option value="">候補から選ぶ…</option>
                          {voices.map((v) => (
                            <option key={v} value={v}>
                              {v}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </>
                )}
              </div>
            </fieldset>

            {/* 2. 立ち位置（枠） */}
            <fieldset
              className="cast-fieldset"
              data-cast-slot-section
              data-cast-slot-count={MAX_STAGE_ACTORS}
            >
              <legend>立ち位置（枠）</legend>

              {mode === 'add' && slotInfo.freeSlot === null ? (
                <div
                  className="cast-radio-group"
                  role="radiogroup"
                  aria-label="満員時の立ち位置選択"
                  data-cast-slot-full-choices
                >
                  <p className="cast-hint">
                    現在 枠1〜枠{MAX_STAGE_ACTORS} がすべて使用中です。交代要員として登録するか、舞台外（声のみ）として登録するか選んでください。
                  </p>

                  <label
                    className="cast-radio-option"
                    data-selected={fullSlotChoice === 'replace' ? 'true' : 'false'}
                  >
                    <input
                      type="radio"
                      name={slotChoiceRadioName}
                      value="replace"
                      checked={fullSlotChoice === 'replace'}
                      disabled={saving}
                      data-cast-choice-replace
                      onChange={() => {
                        setFullSlotChoice('replace');
                        if (!isStageSlot(slot)) setSlot(MAX_STAGE_ACTORS);
                        setStartOnStage(false);
                        setFormDirty(true);
                      }}
                    />
                    <span>既存の誰かと同じ枠（交代要員）</span>
                  </label>

                  {fullSlotChoice === 'replace' && (
                    <div className="cast-slot-subselect">
                      <select
                        aria-label="交代する枠を選択"
                        data-cast-replace-slot-select
                        value={isStageSlot(slot) ? slot : MAX_STAGE_ACTORS}
                        disabled={saving}
                        onChange={(e) => {
                          setSlot(Number(e.target.value));
                          setStartOnStage(false);
                          setFormDirty(true);
                        }}
                      >
                        {STAGE_SLOTS.map((s) => {
                          const partners = slotInfo.partnersBySlot[s] ?? [];
                          const names = partners.map((p) => p.name).join('・');
                          return (
                            <option key={s} value={s}>
                              {names ? `枠${s}（${names}と交代）` : `枠${s}`}
                            </option>
                          );
                        })}
                      </select>
                    </div>
                  )}

                  <label
                    className="cast-radio-option"
                    data-selected={fullSlotChoice === 'offstage' ? 'true' : 'false'}
                  >
                    <input
                      type="radio"
                      name={slotChoiceRadioName}
                      value="offstage"
                      checked={fullSlotChoice === 'offstage'}
                      disabled={saving}
                      data-cast-choice-offstage
                      onChange={() => {
                        setFullSlotChoice('offstage');
                        setSlot(0);
                        setStartOnStage(false);
                        setFormDirty(true);
                      }}
                    />
                    <span>舞台外（声のみ）</span>
                  </label>
                </div>
              ) : (
                <>
                  <label className="cast-field">
                    <span className="cast-field-label">立ち位置の枠</span>
                    <select
                      aria-label="立ち位置の枠"
                      data-cast-slot-select
                      value={slot}
                      disabled={saving}
                      onChange={(e) => {
                        const nextSlot = Number(e.target.value);
                        setSlot(nextSlot);
                        if (nextSlot === 0) {
                          setStartOnStage(false);
                        } else {
                          const occ = otherInitialBySlot[nextSlot] ?? [];
                          if (occ.length > 0) {
                            setStartOnStage(false);
                          } else if (mode === 'add') {
                            setStartOnStage(true);
                          }
                        }
                        setFormDirty(true);
                      }}
                    >
                      {STAGE_SLOTS.map((s) => {
                        const partners = (slotInfo.partnersBySlot[s] ?? []).filter(
                          (p) => p.id !== editingId,
                        );
                        const names = partners.map((p) => p.name).join('・');
                        const suffix = names ? `（${names}と交代）` : '（空き）';
                        return (
                          <option key={s} value={s}>
                            枠{s}
                            {suffix}
                          </option>
                        );
                      })}
                      <option value={0}>舞台外（声のみ）</option>
                    </select>
                  </label>

                  {isStageSlot(slot) && (
                    <>
                      <label
                        className="cast-check-label"
                        data-disabled={canToggleStartOnStage ? 'false' : 'true'}
                      >
                        <input
                          type="checkbox"
                          checked={canToggleStartOnStage && startOnStage}
                          disabled={saving || !canToggleStartOnStage}
                          data-cast-start-on-stage
                          onChange={(e) => {
                            setStartOnStage(e.target.checked);
                            setFormDirty(true);
                          }}
                        />
                        <span>最初から舞台に立たせる</span>
                      </label>
                      {!canToggleStartOnStage && (
                        <p className="cast-hint">
                          枠{slot}には初期登場の人物（
                          {selectedSlotInitialOccupants.map((p) => p.name).join('・')}
                          ）がいるため、交代要員として待機します。
                        </p>
                      )}
                    </>
                  )}
                </>
              )}
            </fieldset>

            {/* 3. 立ち絵・表情の登録（通常衣装） */}
            <fieldset className="cast-fieldset" data-cast-expressions-section>
              <legend>立ち絵・表情の登録（通常衣装）</legend>

              <ImageDropZone
                label="PNG / JPEG / WebP / AVIF 画像をドラッグ＆ドロップ、または選択（複数可・最大128MB）"
                disabled={saving}
                allowFolder
                dataZone="normal"
                onFiles={handleAddExpressionFiles}
                extraActions={
                  <button
                    type="button"
                    disabled={saving}
                    data-cast-pick-from-assets
                    aria-expanded={assetPickerOpen}
                    onClick={() => setAssetPickerOpen((v) => !v)}
                  >
                    素材管理から読み込む
                  </button>
                }
              />

              {assetPickerOpen ? (
                <AssetChooser names={workImageAssets} disabled={saving} hint="作品内の画像素材から選択（クリックで表情へ追加）" used={(n) => expressions.some((e) => e.assetName === n)} onPick={handleAddExpressionFromAsset} onClose={() => setAssetPickerOpen(false)} />
              ) : null}

              <p className="cast-hint" data-cast-normal-hint>
                「normal」が基本立ち絵になります。画像名に normal がなくても、最初の1枚が自動で normal になります。
              </p>

              <p className="cast-hint">
                ファイル名の終わりが _blink1（半分閉じた目）・_blink2（閉じた目）の画像は、同じ表情のまばたき差分になります。
              </p>
              <p className="cast-hint" data-cast-lip-hint>
                _lip1（少し開いた口）・_lip2（開いた口）・_lip3（すぼめた口）の画像は、話すときの口の差分になります。
              </p>
              {lostBlinks.length ? (
                <div data-cast-lost-blinks style={{ display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center', fontSize: 12 }}>
                  <span>重ねる表情が見つからない目や口の差分</span>
                  {lostBlinks.map((b) => (
                    <button key={b.uid} type="button" disabled={saving} onClick={() => setBlinks((prev) => prev.filter((x) => x.uid !== b.uid))}>
                      <span data-i18n-ignore>{b.file.name}</span> ×
                    </button>
                  ))}
                </div>
              ) : null}

              {expressions.length === 0 ? (
                <p className="cast-hint">
                  まだ表情画像がありません。後から追加することもできます。
                </p>
              ) : (
                <div className="cast-expr-list">
                  {expressions.map((entry) => (
                    <div
                      key={entry.uid}
                      className="cast-expr-row"
                      data-cast-expr-row
                    >
                      <div className="cast-expr-thumb-wrap">
                        {entry.previewUrl ? (
                          <img
                            src={entry.previewUrl}
                            alt={entry.key}
                            className="cast-expr-thumb"
                          />
                        ) : (
                          <AssetImg
                            name={entry.assetName}
                            alt={entry.key}
                            className="cast-expr-thumb"
                            showMissingBadge={false}
                          />
                        )}
                      </div>
                      <div className="cast-expr-fields">
                        <input
                          type="text"
                          value={entry.key}
                          disabled={saving}
                          aria-label="表情名"
                          placeholder="例: normal, happy"
                          onChange={(e) => {
                            const val = e.target.value;
                            setExpressions((prev) =>
                              prev.map((item) =>
                                item.uid === entry.uid ? { ...item, key: val } : item,
                              ),
                            );
                            setFormDirty(true);
                            setFormError('');
                          }}
                        />
                        <small className="cast-expr-asset" title={entry.assetName}>
                          {entry.assetName}
                          {entry.file ? '（未保存）' : ''}
                        </small>
                        {entry.file && entry.key.trim() !== 'normal' ? (
                          <select data-cast-lay aria-label="画像の種類" disabled={saving} value={entry.lay === undefined ? '' : entry.lay ? 'face' : 'whole'} onChange={(e) => {
                            const lay = e.target.value ? e.target.value === 'face' : undefined;
                            setExpressions((prev) => prev.map((item) => (item.uid === entry.uid ? { ...item, lay } : item)));
                            setFormDirty(true);
                          }}>
                            <option value="">自動で見分ける</option>
                            <option value="face">顔だけの差分（立ち絵に重ねる）</option>
                            <option value="whole">1枚の立ち絵</option>
                          </select>
                        ) : !entry.file && isFacePart(entry.assetName) ? <small>立ち絵に重ねる顔の差分</small> : null}
                        {eyeChips(entry.key.trim(), entry.file ? '' : entry.assetName)}
                      </div>
                      <button
                        type="button"
                        disabled={saving}
                        aria-label={`表情「${entry.key || entry.assetName}」を削除`}
                        onClick={() => handleRemoveExpression(entry.uid)}
                      >
                        削除
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </fieldset>

            {/* 4. 衣装（outfits）セクション（折り畳み／追加可能 — 衣装名 -> 画像1枚） */}
            <details
              className="cast-outfits-details"
              open={outfitsOpen}
              data-cast-outfits-section
              onToggle={(e) => setOutfitsOpen(e.currentTarget.open)}
            >
              <summary>
                <span>衣装（差分バリエーション）</span>
                <span>{outfits.length}件</span>
              </summary>

              <div className="cast-outfits-content">
                {outfits.map((outfit) => (
                  <div
                    key={outfit.uid}
                    className="cast-outfit-card"
                    data-cast-outfit-card
                  >
                    <div className="cast-outfit-head">
                      <input
                        type="text"
                        value={outfit.key}
                        disabled={saving}
                        aria-label="衣装名"
                        placeholder="例: 戦闘服、私服"
                        onChange={(e) => {
                          const val = e.target.value;
                          setOutfits((prev) =>
                            prev.map((o) => (o.uid === outfit.uid ? { ...o, key: val } : o)),
                          );
                          setOutfitsTouched(true);
                          setFormDirty(true);
                          setFormError('');
                        }}
                      />
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => handleRemoveOutfit(outfit.uid)}
                      >
                        衣装を削除
                      </button>
                    </div>

                    {(outfit.previewUrl || outfit.assetName) && (
                      <div className="cast-expr-row" data-cast-outfit-preview>
                        <div className="cast-expr-thumb-wrap">
                          {outfit.previewUrl ? (
                            <img
                              src={outfit.previewUrl}
                              alt={outfit.key}
                              className="cast-expr-thumb"
                            />
                          ) : (
                            <AssetImg
                              name={outfit.assetName}
                              alt={outfit.key}
                              className="cast-expr-thumb"
                              showMissingBadge={false}
                            />
                          )}
                        </div>
                        <div className="cast-expr-fields">
                          <small className="cast-expr-asset" title={outfit.assetName}>
                            {outfit.assetName}
                            {outfit.file ? '（未保存）' : ''}
                          </small>
                        </div>
                      </div>
                    )}

                    {(() => {
                      const faces = editingId && !outfit.file ? facesOn(cast?.[editingId], outfit.assetName).filter((f) => !removedFaces.includes(f.name)) : [];
                      return faces.length ? (
                        <div data-cast-outfit-faces style={{ display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center', fontSize: 12 }}>
                          <span>この衣装の表情</span>
                          {faces.map((f) => (
                            <button key={f.name} type="button" data-face={f.key} title={f.name} disabled={saving} onClick={() => { setRemovedFaces((prev) => [...prev, f.name]); setFormDirty(true); }}>
                              <span data-i18n-ignore>{f.key}</span> ×
                            </button>
                          ))}
                        </div>
                      ) : null;
                    })()}

                    <ImageDropZone
                      label={`衣装「${outfit.key || '未命名'}」の立ち絵画像（1枚）をドロップまたは選択`}
                      disabled={saving}
                      multiple={false}
                      dataZone={`outfit-${outfit.uid}`}
                      onFiles={(files) => handleAddOutfitFiles(outfit.uid, files)}
                      extraActions={
                        <button type="button" disabled={saving} data-cast-outfit-pick={outfit.key} aria-expanded={outfitPicker === outfit.uid} onClick={() => setOutfitPicker((v) => (v === outfit.uid ? '' : outfit.uid))}>
                          素材管理から選ぶ
                        </button>
                      }
                    />
                    {outfitPicker === outfit.uid ? <AssetChooser names={outfitAssets} disabled={saving} hint="この衣装の画像を選んでください" used={(n) => outfits.some((o) => o.assetName === n)} onPick={handlePickOutfit} onClose={() => setOutfitPicker('')} /> : null}
                  </div>
                ))}

                <button
                  type="button"
                  disabled={saving}
                  data-cast-add-outfit
                  onClick={handleAddOutfit}
                >
                  ＋ 衣装を追加
                </button>
                <button type="button" disabled={saving} data-cast-pick-outfits aria-expanded={outfitPicker === 'new'} onClick={() => setOutfitPicker((v) => (v === 'new' ? '' : 'new'))}>
                  素材管理から衣装を追加
                </button>
                {outfitPicker === 'new' ? <AssetChooser names={outfitAssets} disabled={saving} hint="作品内の画像素材から選択（クリックで衣装へ追加）" used={(n) => outfits.some((o) => o.assetName === n)} onPick={handlePickOutfit} onClose={() => setOutfitPicker('')} /> : null}
              </div>
            </details>

            <details className="cast-outfits-details" data-cast-motion-section
              onToggle={(e) => { if (e.currentTarget.open) e.currentTarget.scrollIntoView({ block: 'start', behavior: 'instant' }); }}>
              <summary>
                <span>立ち絵の動き（呼吸・まばたき・口・髪や首の揺れ）</span>
                <span>{outfits.some((o) => o.motion) ? '衣装ごとに調整' : isStill(motion) ? '動かさない' : Object.keys(cleanMotion(motion) ?? {}).length ? '調整済み' : '標準'}</span>
              </summary>
              <div className="cast-outfits-content">
                <MotionFields id={editingId ?? 'new'} actor={editingId ? cast[editingId] : undefined} disabled={saving || (!!moving && !moving.motion)} value={moving?.motion ?? motion}
                  picture={moving ? (moving.file ? '' : moving.assetName) : expressions.find((e) => e.key.trim() === 'normal' && !e.file)?.assetName ?? ''}
                  onChange={(next) => { if (moving) changeOutfitMotion(moving.uid, next); else { setMotion(next); setFormDirty(true); } }}>
                  {outfits.length ? (
                    <div className="cast-motion-outfit">
                      <label className="cast-field"><span>どの服のときの動きか</span>
                        <select data-motion-outfit disabled={saving} value={moving?.uid ?? ''} onChange={(e) => setMotionOutfit(e.target.value)}>
                          <option value="">いつもの服</option>
                          {outfits.map((o) => <option key={o.uid} value={o.uid} data-i18n-ignore>{o.key || '—'}{o.motion ? ' ●' : ''}</option>)}
                        </select></label>
                      {moving ? <label><input type="checkbox" data-motion-own-outfit disabled={saving} checked={!!moving.motion} onChange={(e) => changeOutfitMotion(moving.uid, e.target.checked ? { ...motion } : undefined)} /> この衣装だけの動きにする</label> : null}
                      {moving && !moving.motion ? <p className="cast-hint">いまは「いつもの服」と同じ動きです。</p> : null}
                    </div>
                  ) : null}
                </MotionFields>
              </div>
            </details>

            <details
              className="cast-outfits-details"
              open={promptOpen}
              data-cast-prompt-section
              onToggle={(e) => setPromptOpen(e.currentTarget.open)}
            >
              <summary>
                <span>画像生成用キャラプロンプト（NAI / 場面絵）</span>
                <span>{imagePrompt.trim() ? '登録済み' : '未設定'}</span>
              </summary>
              <div className="cast-outfits-content" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  <button
                    type="button"
                    disabled={saving}
                    data-cast-import-nai-png
                    onClick={() => naiPromptFileRef.current?.click()}
                  >
                    🪄 NAI PNG から外見プロンプトを読込
                  </button>
                  <input
                    ref={naiPromptFileRef}
                    type="file"
                    accept="image/png"
                    className="cast-file-input-hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      if (file.size > MAX_IMAGE_BYTES) {
                        setFormError('PNG ファイルが大きすぎます（上限 128MB）。');
                        return;
                      }
                      const form = openForm.current, read = ++promptRead.current, wanted = () => form === openForm.current && read === promptRead.current;
                      void file.arrayBuffer().then((buf) => {
                        if (!wanted()) return;
                        const parsed = parseNaiPng(new Uint8Array(buf));
                        if (!parsed.ok) {
                          setFormError(parsed.error);
                          return;
                        }
                        const firstChar = parsed.chars[0];
                        const nextP = (firstChar?.positive || parsed.base || '').trim();
                        const nextN = (firstChar?.negative || '').trim();
                        if (!nextP) {
                          setFormError('この PNG からキャラクタープロンプトを抽出できませんでした。');
                          return;
                        }
                        setImagePrompt(nextP);
                        if (nextN) setImageNegativePrompt(nextN);
                        setFormDirty(true);
                        setFormError('');
                      }).catch(() => { if (wanted()) setFormError('PNG ファイルを読み込めませんでした。'); });
                    }}
                  />
                  <span className="cast-hint" style={{ margin: 0 }}>
                    場面絵生成時にこの人物の外見として自動反映されます。
                  </span>
                </div>
                <label className="cast-field" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span>キャラクター外見プロンプト</span>
                  <textarea
                    rows={4}
                    disabled={saving}
                    data-cast-image-prompt
                    placeholder="例：girl, silver long hair, blue eyes, maid headdress, black and white maid dress"
                    value={imagePrompt}
                    onChange={(e) => {
                      promptRead.current += 1;
                      setImagePrompt(e.target.value);
                      setFormDirty(true);
                      setFormError('');
                    }}
                    style={{ width: '100%', fontFamily: 'inherit', fontSize: 12.5, padding: 8, borderRadius: 6 }}
                  />
                </label>
                <label className="cast-field" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span>キャラクター除外プロンプト（任意・NAI 向け）</span>
                  <textarea
                    rows={2}
                    disabled={saving}
                    data-cast-image-neg-prompt
                    placeholder="例：hat, glasses"
                    value={imageNegativePrompt}
                    onChange={(e) => {
                      promptRead.current += 1;
                      setImageNegativePrompt(e.target.value);
                      setFormDirty(true);
                      setFormError('');
                    }}
                    style={{ width: '100%', fontFamily: 'inherit', fontSize: 12.5, padding: 8, borderRadius: 6 }}
                  />
                </label>
              </div>
            </details>
          </div>

          <footer className="cast-form-footer">
            {justSaved && !formDirty ? <span role="status" className="cast-form-saved" data-cast-saved>保存しました</span> : null}
            <button type="button" disabled={saving} onClick={cancelForm} data-cast-cancel>
              {justSaved && !formDirty ? '一覧へ戻る' : 'キャンセル'}
            </button>
            <button
              ref={saveButton}
              type="submit"
              className="primary"
              disabled={saving}
              data-cast-save
            >
              {saving ? '保存中…' : '保存'}
            </button>
          </footer>
        </form>
      )}
    </aside>
  );
};

export default CastManager;
