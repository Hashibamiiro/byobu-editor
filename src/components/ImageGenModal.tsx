import { imageGenSetting } from '../core/studioSettings';
import { SETTING_CHANGED, SettingNote, useSharedSetting } from './useSharedSetting';
import {WhiteGap} from './WhiteGap';
import { ArtBrief, initialArt, useArtSize, type ArtEdit } from './ArtBrief';
import { t, useLanguage } from '../i18n/runtime';
import { conflictingBackground, isNaiAlphaModel, naiArtPrompt } from '../core/artOptions';
import { expressionBrief, buildExternalSingleImagePrompt } from '../core/externalArt';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { db } from '../db/database';
import { useViewerStore } from '../store/useViewerStore';
import { asItIs, changeKept, putKept, useKept } from '../store/studioDraft';
import type { ScenePicture } from './SceneGenModal';
import {
  imageGenSecretId,
  isValidHttpUrl,
  isValidImageGenEndpoint,
  sanitizeImageGenConfig,
  type ImageGenConfig,
  type ImageGenPreset,
  type ImageGenProviderKind,
} from '../core/imageGenConfig';
import {
  buildExpressionPrompt,
  buildImagePrompt,
  convertImageBlob,
  EXPRESSION_PRESETS,
  generateImage,
  NAI_URL,
  removeOuterBackground,
  type ImageGenPurpose,
} from '../core/imageGenClient';
import {
  deleteSecret,
  getSecret,
  hasEncryptedVault,
  isVaultUnlocked,
  setSessionSecret, normalizeOrigin } from '../core/secretVault';
import { guessExpressionFromFileName } from '../core/castManager';
import { sendChatCompletion } from '../core/llmClient';
import {
  buildLlmSceneSummaryMessages,
  buildOfflineScenePrompt,
  extractSurroundingContext,
  joinThreePartPrompt,
  parseLlmScenePromptReply,
} from '../core/scenePrompt';
import { isNaiEconomy, naiSizeFor } from '../core/naiImages';
import { coverageOf, facePartName, isFacePart, layFace, tellFacePart } from '../core/faceParts';
import { OUTFIT_KEYS } from '../core/appearance';
import { FACE_TUNE, tunePatch, type Tune } from '../core/patchTune';
import { NOTHING, alphaOf, areaOf, cutAlready, cutOvals, cutTold, losesMuch, type Cut } from '../core/ovalCut';
import { CopyButton, type Copied } from './CopyButton';
import { AS_IT_IS, AS_WHOLE, BLANK, CutDesk, FACE, FACE_ONLY, useHanded, copyPicture, faceUse, nearTo, useCuts, type Side } from './CutDesk';
import { BlinkBatch, TuneChoice, savePictures } from './BlinkBatch';
import { FloatingPane } from './FloatingPane';
import { RangeInput } from './RangeInput';
import {
  createInitialNaiStudioState,
  NaiStudioPanel,
  toNaiCharacterInputs,
  type NaiStudioState,
} from './NaiStudioPanel';
import './llmSettings.css';
import { COMFY_URL } from '../core/comfy';
import { ComfyHelp } from './ComfyHelp';

type StudioTab = 'single' | 'expressions' | 'providers';

type BatchExprResult = {
  actorId: string;
  key: string;
  labelJa: string;
  rawBlob: Blob;
  processedBlob: Blob;
  /** As it looks on the picture. */
  previewBlob?: Blob;
  previewUrl: string;
  /** The oval it was cut out with, to see when that has changed; empty when it is laid on as it came. */
  cut?: string;
  /** How its light was fitted, for the same reason. */
  tuned?: string;
  /** It has been cut out already, and is laid on as it is. */
  ready?: boolean;
  /** Nothing of it lies within the oval. */
  empty?: boolean;
  /** A small picture of which much is cut away: it may have been finished already. */
  less?: boolean;
  /** A whole figure, or one with a background, that a face can be taken from. */
  figure?: boolean;
  /** Its file did not tell which expression it is. */
  unnamed?: boolean;
  removeBg: boolean;
  selected: boolean;
  /** A face alone, and the picture it goes on. */
  partOf?: string;
  /** The picture it could be laid on, being in the same frame. */
  fits?: string;
  /** Given to the character already: gone when the window is opened again. */
  done?: boolean;
};

type GenHistoryItem = {
  id: string;
  blob: Blob;
  previewUrl: string;
  label: string;
};

/** Whether faces for this picture belong to an outfit, not to the usual expressions. */
const wornAsOutfit = (actor: any, name: string): boolean =>
  actor?.expressions?.normal !== name && OUTFIT_KEYS.some((k) => Object.values(actor?.[k] ?? {}).includes(name));

function sanitizeSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'asset';
}

function extFromMime(mime: string | undefined, fallback = 'png'): string {
  const m = (mime ?? '').toLowerCase();
  if (m === 'image/webp') return 'webp';
  if (m === 'image/jpeg' || m === 'image/jpg') return 'jpg';
  if (m === 'image/avif') return 'avif';
  if (m === 'image/png') return 'png';
  return fallback;
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** Their pictures are let go when the window is closed. */
/** Another number for every picture, whichever expression it is taken for. */
const numbers = new WeakMap<Blob, number>();
let lastNumber = 0;
const numberOf = (blob: Blob): number => { let n = numbers.get(blob); if (!n) numbers.set(blob, n = lastNumber += 1); return n; };
const REMADE = { wake: <T extends { previewUrl: string; previewBlob?: Blob; processedBlob?: Blob; blob?: Blob; done?: boolean }>(list: T[]): T[] => list.filter((one) => !one.done).map((one) => ({ ...one, previewUrl: URL.createObjectURL((one.previewBlob ?? one.processedBlob ?? one.blob)!) })) };

export const ImageGenModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const fieldInputId = React.useId();
  const activeCartridge = useViewerStore((s) => s.activeCartridge);
  const activeSession = useViewerStore((s) => s.activeSession);
  const stagePosition = useViewerStore((s) => s.stagePosition);
  const chatMode = useViewerStore((s) => s.chatMode);
  const llmConfig = useViewerStore((s) => s.llmConfig);
  const addImageAsset = useViewerStore((s) => s.addImageAsset);
  const setStageBackground = useViewerStore((s) => s.setStageBackground);
  const saveCastActor = useViewerStore((s) => s.saveCastActor);
  const setImageGenOpen = useViewerStore((s) => s.setImageGenOpen);
  const setSceneGenOpen = useViewerStore((s) => s.setSceneGenOpen);
  const setSfxGenOpen = useViewerStore((s) => s.setSfxGenOpen);

  const workKey = activeCartridge?.id ?? '';
  const [tab, setTab] = useKept<StudioTab>(workKey, 'tab', 'single', asItIs);
  const { value: config, update: updateConfig, note: settingNote, settle } = useSharedSetting<ImageGenConfig>(imageGenSetting, sanitizeImageGenConfig, (next, mine) => {
    // Only the fields another tab has changed: the others may be half typed.
    const p = next.presets.find((x) => x.id === next.activePresetId) ?? next.presets[0], was = mine.presets.find((x) => x.id === p.id);
    if (!was || mine.activePresetId !== next.activePresetId) return;
    if (p.baseUrl !== was.baseUrl) setBaseUrlDraft(p.baseUrl);
    if (p.name !== was.name) setNameDraft(p.name);
    if (p.model !== was.model) setModelDraft(p.model);
    if (p.defaultStylePrompt !== was.defaultStylePrompt) setStylePromptDraft(p.defaultStylePrompt ?? '');
  });
  const activePreset: ImageGenPreset =
    config.presets.find((p) => p.id === config.activePresetId) ?? config.presets[0];

  // Single generation state
  const [purpose, setPurpose] = useKept<ImageGenPurpose>(workKey, 'purpose', 'standing', asItIs);
  const [subject, setSubject] = useKept(workKey, 'subject', '', asItIs);
  const [prompt, setPrompt] = useKept(workKey, 'prompt', '', asItIs);
  const [negativePrompt, setNegativePrompt] = useKept(workKey, 'negativePrompt', activePreset.defaultNegativePrompt ?? '', { ...asItIs, under: activePreset.id });
  const [size, setSize] = useKept(workKey, 'size', activePreset.defaultSize ?? '3:4', { ...asItIs, under: activePreset.id });
  const [transparentHint, setTransparentHint] = useKept(workKey, 'transparentHint', true, asItIs);
  const [naiState, setNaiState] = useKept<NaiStudioState>(workKey, 'naiState', () => createInitialNaiStudioState(), { plain: (s) => ({ ...s, source: null, references: [] }) });
  const [refAssetName, setRefAssetName] = useKept(workKey, 'refAssetName', '', asItIs);
  const [gapFile,setGapFile]=useState<Blob|null>(null);
  const [refFile, setRefFile] = useKept<File | null>(workKey, 'refFile', null);
  const [generating, setGenerating] = useState(false);
  const [rawBlob, setRawBlob] = useKept<Blob | null>(workKey, 'rawBlob', null);
  const [resultBlob, setResultBlob] = useState<Blob | null>(null);
  const [resultUrl, setResultUrl] = useState('');
  const [genHistory, setGenHistory] = useKept<GenHistoryItem[]>(workKey, 'genHistory', [], REMADE);
  const [historyOpen, setHistoryOpen] = useState(() => window.innerWidth >= 600);
  const [naiSubTick, setNaiSubTick] = useState(0);
  const [sceneSummarizing, setSceneSummarizing] = useState(false);
  const [affixOpen, setAffixOpen] = useState(false);
  const [scenePickerOpen, setScenePickerOpen] = useState(false);
  const [sceneSourceMode, setSceneSourceMode] = useState<'script' | 'chat'>(() =>
    chatMode && (activeSession?.messages?.length ?? 0) > 0 ? 'chat' : 'script',
  );
  const [sceneFocusLine, setSceneFocusLine] = useState<number>(() =>
    stagePosition?.owner === activeCartridge ? stagePosition.index : 0,
  );
  const sceneAbortRef = useRef<AbortController | null>(null);
  const genHistoryRef = useRef<GenHistoryItem[]>([]);
  const historySeqRef = useRef(Date.now());
  const [removeBg, setRemoveBg] = useKept(workKey, 'removeBg', false, asItIs);
  const [bgTol, setBgTol] = useKept(workKey, 'bgTol', 32, asItIs);
  const [saveFormat, setSaveFormat] = useState<'webp' | 'png'>('png');
  const [saveTarget, setSaveTarget] = useKept<'asset' | 'background' | 'actor'>(workKey, 'saveTarget', 'asset', asItIs);
  const [saveFileName, setSaveFileName] = useKept(workKey, 'saveFileName', 'generated_art', asItIs);
  const [saveActorId, setSaveActorId] = useKept(workKey, 'saveActorId', '', asItIs);
  const [saveExprKey, setSaveExprKey] = useKept(workKey, 'saveExprKey', 'normal', asItIs);

  // Batch expression state
  const [batchActorId, setBatchActorId] = useKept(workKey, 'batchActorId', '', asItIs);
  const [batchBaseAsset, setBatchBaseAsset] = useKept(workKey, 'batchBaseAsset', '', asItIs);
  const [batchExtraNotes, setBatchExtraNotes] = useKept(workKey, 'batchExtraNotes', '', asItIs);
  const [batchStrength, setBatchStrength] = useState(0.45);
  const [selectedExprKeys, setSelectedExprKeys] = useKept<string[]>(workKey, 'selectedExprKeys', ['happy', 'angry', 'sad', 'surprised', 'blush'], asItIs);
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchProgress, setBatchProgress] = useState('');
  const [batchResults, setBatchResults] = useKept<BatchExprResult[]>(workKey, 'batchResults', [], REMADE);
  const [batchRemoveBg, setBatchRemoveBg] = useKept(workKey, 'batchRemoveBg', false, asItIs);
  const [batchKind, setBatchKind] = useKept<'expressions' | 'blink' | 'lips'>(workKey, 'batchKind', 'expressions', asItIs);
  const [faceTune, setFaceTune] = useKept<Tune>(workKey, 'expr.tune', FACE_TUNE, asItIs);
  const [retuning, setRetuning] = useState(false);
  // Files being taken in, and those chosen meanwhile.
  const [takingBatch, setTakingBatch] = useState(false), [laterBatch, setLaterBatch] = useState<File[]>([]);
  // Eyes or a mouth being taken in or registered by their own window.
  const [eyesHeld, setEyesHeld] = useState(false);
  const takeNow = useRef<((files: File[]) => Promise<void>) | null>(null);
  // A face that has been cut out before it was given away is used within the same oval, until another one is set.
  const givenFaces = useCuts(workKey, 'face.cuts', batchActorId), usedFaces = useCuts(workKey, 'expr.cuts', batchActorId), handed = useHanded(workKey, batchActorId);
  const [faceGive, setFaceGive] = useKept<'face' | 'whole'>(workKey, 'expr.give', 'face', asItIs);
  const [faceCut, setFaceCut] = useKept<boolean | null>(workKey, 'expr.cutting', null, asItIs);
  // For which picture the box was ticked by hand: others that have not been handed over stay whole.
  const [faceCutFor, setFaceCutFor] = useKept<string>(workKey, 'expr.cutting.for', '', asItIs);
  const [faceSide, setFaceSide] = useState<Side>('give'), [faceShown, setFaceShown] = useState('');

  const uiLanguage=useLanguage();
  const [art, setArt] = useKept(workKey, 'art', initialArt, asItIs);
  const [singleEdit, setSingleEdit] = useKept<ArtEdit|null>(workKey, 'singleEdit', null, asItIs);
  const [batchEdit, setBatchEdit] = useKept<ArtEdit|null>(workKey, 'batchEdit', null, asItIs);
  const [alpha, setAlpha] = useKept(workKey, 'alpha', false, asItIs);
  const external=activePreset.provider==='external';
  const v5=activePreset.provider==='novelai' && isNaiAlphaModel(activePreset.model);
  const useAlpha=v5 && alpha;
  const language=art.language==='auto'?uiLanguage:art.language;
  const dims=useArtSize(external && tab==='expressions'?activeCartridge?.id:undefined,batchBaseAsset);
  const shared={language,stylePrompt:activePreset.defaultStylePrompt,promptPrefix:activePreset.promptPrefix,promptSuffix:activePreset.promptSuffix};
  const standing=purpose==='standing';
  const singleBrief=external && tab==='single'?buildExternalSingleImagePrompt({...shared,purpose,subject,prompt,negativePrompt,size,
    background:standing&&art.background!=='none'?art.background:'original',noCrop:standing&&art.padding,
    referenceName:refFile?.name||refAssetName,referenceAttached:!!(refFile||refAssetName),format:'png'}):'';
  // Provider drafts (keep raw input while typing so spaces / incomplete URLs aren't stripped)
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  // A key typed but not registered belongs to the settings shown at the time of entry.
  useEffect(() => { setApiKeyDraft(''); }, [activePreset.id, activePreset.provider, normalizeOrigin(activePreset.baseUrl)]);
  const [baseUrlDraft, setBaseUrlDraft] = useState(() => activePreset.baseUrl);
  const [nameDraft, setNameDraft] = useState(() => activePreset.name);
  const [modelDraft, setModelDraft] = useState(() => activePreset.model);
  const [stylePromptDraft, setStylePromptDraft] = useState(() => activePreset.defaultStylePrompt ?? '');
  const [secretTick, setSecretTick] = useState(0);

  // Work image list & status
  const [workImages, setWorkImages] = useState<string[]>([]);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [savingSingle, setSavingSingle] = useState(false);
  const [savingBatch, setSavingBatch] = useState(false);
  const [singleSaveNote, setSingleSaveNote] = useState('');
  const [singleJustSaved, setSingleJustSaved] = useState(false);
  const saveFlashTimerRef = useRef<number | null>(null);

  const singleAbortRef = useRef<AbortController | null>(null);
  const batchAbortRef = useRef<AbortController | null>(null);
  const extDropInputRef = useRef<HTMLInputElement>(null);
  const batchDropInputRef = useRef<HTMLInputElement>(null);
  const refFileInputRef = useRef<HTMLInputElement>(null);

  const castList = useMemo(() => {
    const cast = activeCartridge?.card.data.extensions?.byobu?.cast;
    if (!cast || typeof cast !== 'object') return [];
    return Object.entries<any>(cast)
      .filter(([id, a]) => id !== 'narrator' && a && typeof a === 'object')
      .map(([id, a]) => {
        const exprs: Record<string, string> = { ...(a.sprites ?? {}), ...(a.expressions ?? {}) };
        const defaultAsset = exprs.normal || Object.values(exprs)[0] || '';
        return {
          id,
          name: typeof a.name === 'string' && a.name.trim() ? a.name.trim() : id,
          actor: a,
          defaultAsset,
        };
      });
  }, [activeCartridge]);

  useEffect(() => {
    // One chosen before may have been deleted since.
    if (!castList.some((c) => c.id === saveActorId) && castList[0]) setSaveActorId(castList[0].id);
    if (!castList.some((c) => c.id === batchActorId) && castList[0]) {
      setBatchActorId(castList[0].id);
      setBatchBaseAsset(castList[0].defaultAsset);
    }
  }, [castList, saveActorId, batchActorId]);

  useEffect(() => {
    if (!activeCartridge) return;
    let alive = true;
    void db.assets
      .where('cartridgeId')
      .equals(activeCartridge.id)
      .toArray()
      .then((rows) => {
        if (!alive) return;
        const names = rows.filter((r) => r.mime.startsWith('image/')).map((r) => r.name).sort();
        setWorkImages(names);
        setRefAssetName((name) => (names.includes(name) ? name : ''));
        setBatchBaseAsset((name) => (!name || names.includes(name) ? name : ''));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [activeCartridge?.id]);

  // Cleanup preview object URLs
  useEffect(() => {
    if (!resultBlob) {
      setResultUrl('');
      return;
    }
    const url = URL.createObjectURL(resultBlob);
    setResultUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [resultBlob]);

  const batchResultsRef = useRef<BatchExprResult[]>([]);
  const mountedRef = useRef(true);
  useEffect(() => {
    batchResultsRef.current = batchResults;
  }, [batchResults]);

  useEffect(() => {
    genHistoryRef.current = genHistory;
  }, [genHistory]);

  const letGo = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    if (letGo.current) {
      // Taken up again as it was, but without the pictures' addresses.
      letGo.current = false;
      setGenHistory(REMADE.wake);
      setBatchResults(REMADE.wake);
    }
    return () => {
      mountedRef.current = false;
      letGo.current = true;
      singleAbortRef.current?.abort();
      batchAbortRef.current?.abort();
      sceneAbortRef.current?.abort();
      if (saveFlashTimerRef.current !== null) window.clearTimeout(saveFlashTimerRef.current);
      for (const r of batchResultsRef.current) URL.revokeObjectURL(r.previewUrl);
      for (const h of genHistoryRef.current) URL.revokeObjectURL(h.previewUrl);
    };
  }, []);

  const pushGenHistory = (blob: Blob, label: string) => {
    const id = `hist_${historySeqRef.current++}`;
    const previewUrl = URL.createObjectURL(blob);
    const prev = genHistoryRef.current;
    const evicted = prev.slice(23);
    const next = [{ id, blob, previewUrl, label }, ...prev.slice(0, 23)];
    genHistoryRef.current = next;
    setGenHistory(next);
    for (const old of evicted) URL.revokeObjectURL(old.previewUrl);
  };

  const resolveHistoryDrag = (historyId: string): { blob: Blob; label: string } | null => {
    const found = genHistoryRef.current.find((h) => h.id === historyId);
    return found ? { blob: found.blob, label: found.label } : null;
  };

  useEffect(() => {
    setSingleSaveNote('');
    setSingleJustSaved(false);
  }, [rawBlob, removeBg, saveTarget, saveFormat, saveFileName, saveActorId, saveExprKey]);

  // Re-apply chroma-key preview when toggled or tolerance changes
  useEffect(() => {
    if (!rawBlob) {
      setResultBlob(null);
      return;
    }
    if (!removeBg) {
      setResultBlob(rawBlob);
      return;
    }
    let alive = true;
    void removeOuterBackground(rawBlob, bgTol)
      .then((out) => {
        if (alive) setResultBlob(out);
      })
      .catch((e) => {
        if (alive) setErrorMsg(e instanceof Error ? e.message : '背景透過処理に失敗しました。');
      });
    return () => {
      alive = false;
    };
  }, [rawBlob, removeBg, bgTol]);

  const presetShown = useRef(activePreset.id);
  useEffect(() => {
    // Not on opening: what was written before is still there.
    if (presetShown.current === activePreset.id) return;
    presetShown.current = activePreset.id;
    setSize(activePreset.defaultSize ?? '3:4');
    setNegativePrompt(activePreset.defaultNegativePrompt ?? '');
    setApiKeyDraft('');
    setBaseUrlDraft(activePreset.baseUrl);
    setNameDraft(activePreset.name);
    setModelDraft(activePreset.model);
    setStylePromptDraft(activePreset.defaultStylePrompt ?? '');
  }, [activePreset.id]);

  const faceGiven = (picture: string): Cut => givenFaces.of(picture) ?? FACE;
  /** Only the area around the face is asked for, with a standing picture that a face can be laid on. */
  const facing = external && art.facePart && !!batchBaseAsset && !isFacePart(batchBaseAsset);
  const cutsFace = (picture: string) => faceCut ?? (facing && faceGive === 'face' || !!usedFaces.own(picture));
  const faceUsed = (picture: string): Cut => usedFaces.own(picture) ?? faceUse(faceGiven(picture));
  const faceKey = (picture: string | undefined, ready = false) => (picture && !ready && cutsFace(picture) ? JSON.stringify(faceUsed(picture)) : '');
  // The oval has been changed after pictures were taken in: they are cut anew, once the hand rests.
  const faceStale = batchResults.filter((r) => r.actorId === batchActorId && r.partOf && ((r.cut ?? '') !== faceKey(r.partOf, r.ready) || r.tuned !== JSON.stringify(faceTune))), faceTried = useRef('');
  const refitNow = useRef<((change: (r: BatchExprResult) => string | undefined | null) => Promise<void>) | null>(null);
  const faceWanted = faceStale.length ? JSON.stringify([faceTune, ...faceStale.map((r) => [r.previewUrl, faceKey(r.partOf, r.ready)])]) : '';
  useEffect(() => {
    if (!faceWanted || retuning || savingBatch || takingBatch || faceTried.current === faceWanted) return;
    const timer = window.setTimeout(() => { faceTried.current = faceWanted; const stale = new Set(faceStale.map((r) => r.previewUrl)); void refitNow.current?.((r) => (stale.has(r.previewUrl) ? r.partOf : null)); }, faceStale.every((r) => r.tuned === JSON.stringify(faceTune) && !!r.cut && !!faceKey(r.partOf, r.ready)) ? 350 : 0);
    return () => window.clearTimeout(timer);
  }, [faceWanted, retuning, savingBatch, takingBatch]);
  useEffect(() => { if (!laterBatch.length || retuning || savingBatch || takingBatch) return; setLaterBatch([]); void takeNow.current?.(laterBatch); }, [laterBatch, retuning, savingBatch, takingBatch]);

  if (!activeCartridge) return null;

  const patchActivePreset = (patch: Partial<ImageGenPreset>) => {
    updateConfig({
      ...config,
      presets: config.presets.map((p) => (p.id === activePreset.id ? { ...p, ...patch } : p)),
    });
  };

  const resolveReferenceBlob = async (assetName: string, file: File | null): Promise<Blob | null> => {
    if (file) return file;
    if (!assetName) return null;
    const rec = await db.assets.get([activeCartridge.id, assetName]);
    return rec?.blob ?? null;
  };

  /** Whose eyes or mouth are asked for, instead of expressions. */
  const blinking = external && tab === 'expressions' && batchKind !== 'expressions' ? castList.find((c) => c.id === batchActorId) : undefined;
  const batchBrief=external && tab==='expressions'?expressionBrief(language,selectedExprKeys,art.keepAlpha,art.keepSize,batchExtraNotes,art.facePart):'';
  const assembledPrompt = () =>
    prompt.trim() ||
    buildImagePrompt({
      purpose,
      subject,
      stylePrompt: activePreset.defaultStylePrompt,
      transparentBgHint: purpose === 'standing' && !useAlpha && transparentHint,
    });

  const handleComposePrompt = () => {
    setPrompt(
      buildImagePrompt({
        purpose,
        subject,
        stylePrompt: activePreset.defaultStylePrompt,
        transparentBgHint: purpose === 'standing' && !useAlpha && transparentHint,
      }),
    );
  };

  const handleSingleGenerate = async () => {
    const settled = await settle();
    if (settled !== 'same') { if (settled === 'changed') setErrorMsg(SETTING_CHANGED); return; }
    setErrorMsg('');
    setStatusMsg('');
    if (baseUrlInvalid) {
      setErrorMsg(`接続先 URL「${baseUrlDraft}」の形式が無効です。接続先タブで正しい URL を設定してください。`);
      return;
    }
    const isNai = activePreset.provider === 'novelai';
    const rawMiddle = isNai ? prompt.trim() : assembledPrompt();
    const finalPrompt = naiArtPrompt(joinThreePartPrompt(activePreset.promptPrefix, rawMiddle, activePreset.promptSuffix),activePreset.model,useAlpha);
    if (!finalPrompt) {
      setErrorMsg(isNai ? 'ベースプロンプトを入力してください。' : 'プロンプトまたは被写体メモを入力してください。');
      return;
    }
    if (!isNai && rawMiddle) setPrompt(rawMiddle);
    const key = getSecret(imageGenSecretId(activePreset.id), activePreset.baseUrl) ?? '';
    singleAbortRef.current?.abort();
    const ac = new AbortController();
    singleAbortRef.current = ac;
    setGenerating(true);
    try {
      const refBlob = isNai ? naiState.source?.blob ?? null : await resolveReferenceBlob(refAssetName, refFile);
      const parsedSeed = isNai && naiState.seedText.trim() ? Number(naiState.seedText.trim()) : undefined;
      const res = await generateImage(
        activePreset,
        key,
        {
          prompt: finalPrompt,
          negativePrompt,
          size,
          referenceBlob: refBlob,
          ...(isNai
            ? {
                seed: Number.isFinite(parsedSeed) ? parsedSeed : undefined,
                naiCharacters: toNaiCharacterInputs(naiState.characters),
                naiUseCoords: naiState.useCoords,
                naiSteps: naiState.steps,
                naiScale: naiState.scale,
                naiCfgRescale: naiState.cfgRescale,
                naiSampler: naiState.sampler,
                naiEconomy: !!activePreset.naiEconomy || isNaiEconomy(activePreset.model),
                naiTransparent: useAlpha,
                naiReferences: naiState.references,
                ...(naiState.source ? { denoisingStrength: naiState.source.strength, naiNoise: naiState.source.noise } : {}),
              }
            : {}),
        },
        ac.signal,
      );
      if (ac.signal.aborted || !mountedRef.current) return;
      setRawBlob(res.blob);
      pushGenHistory(res.blob, `${activePreset.name}_${new Date().toLocaleTimeString('ja-JP', { hour12: false })}`);
      if (isNai) setNaiSubTick((t) => t + 1);
      setStatusMsg(`生成完了（${(res.elapsedMs / 1000).toFixed(1)}秒）。確認して保存できます。`);
    } catch (e) {
      if (!ac.signal.aborted) {
        setErrorMsg(e instanceof Error ? e.message : '画像生成に失敗しました。');
      }
    } finally {
      setGenerating(false);
      if (singleAbortRef.current === ac) singleAbortRef.current = null;
    }
  };

  const applyDetectedActorPrompts = (
    slots: ReadonlyArray<{ actorId: string; name: string; prompt: string; negativePrompt: string }>,
  ) => {
    if (activePreset.provider !== 'novelai') return;
    if (slots.length === 0) {
      // Clear previously auto-populated scene character slots while preserving any manual slots
      setNaiState((prev) => ({
        ...prev,
        characters: prev.characters.filter((c) => !c.uid.startsWith('scene_char_')),
      }));
      return;
    }
    setNaiState((prev) => {
      // Preserve edited manual slots, but reuse untouched empty placeholder slots
      const manualChars = prev.characters.filter(
        (c) => !c.uid.startsWith('scene_char_') && (c.caption.trim() !== '' || c.negative.trim() !== ''),
      );
      const remaining = Math.max(0, 6 - manualChars.length);
      const autoChars = slots.slice(0, remaining).map((s) => ({
        uid: `scene_char_${s.actorId}`,
        caption: s.prompt,
        negative: s.negativePrompt,
        center: { x: 0.5, y: 0.5 },
        activeTab: 'pos' as const,
        cursor: 0,
      }));
      return {
        ...prev,
        characters: [...manualChars, ...autoChars],
      };
    });
  };

  const buildSelectedSurroundingContext = (overrideLine?: number, overrideMode?: 'script' | 'chat') => {
    const script = activeCartridge.card.data.extensions?.byobu;
    const mode = overrideMode ?? sceneSourceMode;
    const lineIdx = overrideLine ?? sceneFocusLine;
    if (mode === 'chat' && (activeSession?.messages?.length ?? 0) > 0) {
      const msgs = activeSession!.messages;
      const end = Math.max(1, Math.min(msgs.length, lineIdx + 1));
      const slice = msgs.slice(Math.max(0, end - 5), end);
      return extractSurroundingContext({
        cast: script?.cast,
        scriptLines: script?.lines,
        focusLineIndex: 0,
        chatMessages: slice,
        preferChat: true,
      });
    }
    return extractSurroundingContext({
      cast: script?.cast,
      scriptLines: script?.lines,
      focusLineIndex: lineIdx,
      chatMessages: activeSession?.messages,
      preferChat: false,
    });
  };

  const handleSummarizeSurroundingWithLlm = async (overrideLine?: number, overrideMode?: 'script' | 'chat') => {
    setErrorMsg('');
    setStatusMsg('');
    const llmPreset =
      llmConfig.presets.find((p) => p.id === llmConfig.activePresetId) ?? llmConfig.presets[0];
    if (!llmPreset || !llmPreset.baseUrl) {
      setErrorMsg('LLM 接続先が未設定です。LLM 設定から接続先を登録してください。');
      return;
    }
    if (hasEncryptedVault() && !isVaultUnlocked()) {
      setErrorMsg('API キー保管庫がロックされています。LLM 設定から解除してください。');
      return;
    }
    const ctx = buildSelectedSurroundingContext(overrideLine, overrideMode);
    if (!ctx.excerpt) {
      setErrorMsg('要約する周囲の本文・チャット履歴が見つかりませんでした。');
      return;
    }
    setScenePickerOpen(false);

    const isNai = activePreset.provider === 'novelai';
    const built = buildOfflineScenePrompt(ctx);
    const llmKey = getSecret(llmPreset.id, llmPreset.baseUrl) ?? '';
    sceneAbortRef.current?.abort();
    const ac = new AbortController();
    sceneAbortRef.current = ac;
    setSceneSummarizing(true);
    try {
      const res = await sendChatCompletion({
        preset: llmPreset,
        apiKey: llmKey,
        messages: buildLlmSceneSummaryMessages({
          excerpt: ctx.excerpt,
          detectedActors: ctx.detectedActors,
          forNovelAi: isNai,
        }),
        signal: ac.signal,
      });
      if (ac.signal.aborted || !mountedRef.current) return;
      const summary = parseLlmScenePromptReply(res.text);
      if (!summary) {
        setErrorMsg('LLM から有効な場面プロンプトを取得できませんでした。');
        return;
      }
      const nextMiddle = isNai
        ? summary
        : [built.inlineCharactersSummary, summary].filter(Boolean).join(', ');
      setPrompt(nextMiddle);
      if (!isNai) setPurpose('cg');
      applyDetectedActorPrompts(built.characterSlots);
      const actorNote =
        built.characterSlots.length > 0
          ? `（登場人物 ${built.characterSlots.map((c) => c.name).join('・')} のキャラプロンプトを反映）`
          : '';
      setStatusMsg(`LLM で場面プロンプト（中央パート）を要約生成しました${actorNote}。`);
    } catch (e) {
      if (!ac.signal.aborted && mountedRef.current) {
        setErrorMsg(e instanceof Error ? e.message : 'LLM での場面要約に失敗しました。');
      }
    } finally {
      if (mountedRef.current) setSceneSummarizing(false);
      if (sceneAbortRef.current === ac) sceneAbortRef.current = null;
    }
  };

  const handleImportExternalSingle = (file: File | null) => {
    if (!file) return;
    setErrorMsg('');
    setRawBlob(file);
    pushGenHistory(file, file.name);
    setSaveFileName(sanitizeSlug(file.name.replace(/\.[^.]+$/, '')));
    setStatusMsg(`外部生成画像「${file.name}」をプレビューへ読み込みました。`);
  };

  const handleSaveSingleResult = async () => {
    if (!resultBlob || savingSingle) return;
    const expectedWorkId = activeCartridge.id;
    setErrorMsg('');
    setStatusMsg('');
    setSingleSaveNote('');
    setSavingSingle(true);
    try {
      const targetFmt = removeBg ? 'png' : saveFormat;
      const encoded = await convertImageBlob(resultBlob, targetFmt);
      if (useViewerStore.getState().activeCartridge?.id !== expectedWorkId) {
        throw Error('保存中に作品が切り替わったため保存を中止しました。');
      }
      const ext = extFromMime(encoded.type, targetFmt === 'webp' ? 'webp' : 'png');
      const baseSlug = sanitizeSlug(saveFileName || 'generated');
      let doneMsg = '';

      if (saveTarget === 'background') {
        const name = `${baseSlug}.${ext}`;
        await setStageBackground({ name, blob: encoded, mime: encoded.type, expectedWork: activeCartridge });
        setWorkImages((prev) => (prev.includes(name) ? prev : [...prev, name].sort()));
        doneMsg = `舞台背景「${name}」として設定しました。`;
      } else if (saveTarget === 'actor' && saveActorId) {
        const entry = castList.find((c) => c.id === saveActorId);
        if (!entry) throw Error('対象人物が見つかりません。');
        const exprKey = sanitizeSlug(saveExprKey || 'normal');
        const assetName = `${sanitizeSlug(entry.id)}_standing_${exprKey}.${ext}`;
        const existingExprs: Record<string, string> = {
          ...(entry.actor.sprites ?? {}),
          ...(entry.actor.expressions ?? {}),
          [exprKey]: assetName,
        };
        await saveCastActor(
          entry.id,
          {
            name: entry.name,
            slot: typeof entry.actor.slot === 'number' ? entry.actor.slot : 1,
            voice: typeof entry.actor.voice === 'string' ? entry.actor.voice : '',
            expressions: existingExprs,
          },
          [{ name: assetName, blob: encoded, mime: encoded.type }],
          activeCartridge,
        );
        setWorkImages((prev) => (prev.includes(assetName) ? prev : [...prev, assetName].sort()));
        doneMsg = `${entry.name} の表情「${exprKey}」（${assetName}）として登録しました。`;
      } else {
        const file = new File([encoded], `${baseSlug}.${ext}`, { type: encoded.type });
        const savedName = await addImageAsset(file, expectedWorkId);
        setWorkImages((prev) => (prev.includes(savedName) ? prev : [...prev, savedName].sort()));
        doneMsg = `作品素材「${savedName}」として追加しました。`;
      }
      setStatusMsg(doneMsg);
      setSingleSaveNote(doneMsg);
      setSingleJustSaved(true);
      if (saveFlashTimerRef.current !== null) window.clearTimeout(saveFlashTimerRef.current);
      saveFlashTimerRef.current = window.setTimeout(() => {
        setSingleJustSaved(false);
        saveFlashTimerRef.current = null;
      }, 2400);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : '保存に失敗しました。');
    } finally {
      setSavingSingle(false);
    }
  };

  const handleDownloadSingleResult = async () => {
    if (!resultBlob) return;
    setErrorMsg('');
    try {
      const targetFmt = removeBg ? 'png' : saveFormat;
      const encoded = await convertImageBlob(resultBlob, targetFmt);
      const ext = extFromMime(encoded.type, targetFmt === 'webp' ? 'webp' : 'png');
      const baseSlug =
        saveTarget === 'actor' && saveActorId
          ? `${sanitizeSlug(saveActorId)}_standing_${sanitizeSlug(saveExprKey || 'normal')}`
          : sanitizeSlug(saveFileName || 'generated');
      triggerBlobDownload(encoded, `${baseSlug}.${ext}`);
      setStatusMsg(`画像「${baseSlug}.${ext}」をダウンロード保存しました。`);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'ダウンロード保存に失敗しました。');
    }
  };

  const handleBatchGenerate = async () => {
    const settled = await settle();
    if (settled !== 'same') { if (settled === 'changed') setErrorMsg(SETTING_CHANGED); return; }
    if (baseUrlInvalid) {
      setErrorMsg(`接続先 URL「${baseUrlDraft}」の形式が無効です。接続先タブで正しい URL を設定してください。`);
      return;
    }
    const targetActorId = batchActorId;
    const actorEntry = castList.find((c) => c.id === targetActorId);
    if (!actorEntry) {
      setErrorMsg('対象人物を選択してください。');
      return;
    }
    const targets = EXPRESSION_PRESETS.filter((e) => selectedExprKeys.includes(e.key));
    if (targets.length === 0) {
      setErrorMsg('生成する表情を 1 つ以上選択してください。');
      return;
    }
    const key = getSecret(imageGenSecretId(activePreset.id), activePreset.baseUrl) ?? '';
    batchAbortRef.current?.abort();
    const ac = new AbortController();
    batchAbortRef.current = ac;
    const baseBlob = await resolveReferenceBlob(batchBaseAsset, null).catch(() => null);
    if (ac.signal.aborted) return;
    if (!baseBlob) {
      batchAbortRef.current = null;
      setErrorMsg('参照するベース立ち絵を選択してください。');
      return;
    }
    setBatchRunning(true);
    setErrorMsg('');
    setStatusMsg('');
    const nextResults: BatchExprResult[] = [];
    const actorPrompt = typeof actorEntry.actor.imagePrompt === 'string' ? actorEntry.actor.imagePrompt.trim() : '';

    try {
      const frame = await coverageOf(baseBlob);
      const naiSize = naiSizeFor(frame.width, frame.height);
      for (let i = 0; i < targets.length; i++) {
        if (ac.signal.aborted) break;
        const expr = targets[i];
        setBatchProgress(`${i + 1} / ${targets.length}：${expr.labelJa}（${expr.key}）を生成中…`);
        const exprPrompt = buildExpressionPrompt({
          characterName: actorEntry.name,
          expressionLabelJa: expr.labelJa,
          expressionHint: expr.promptHint,
          stylePrompt: activePreset.defaultStylePrompt,
          extraNotes: batchExtraNotes,
        });
        const res = await generateImage(
          activePreset,
          key,
          activePreset.provider === 'novelai'
            ? {
                // Words for the picture, not a request: NovelAI reads tags. The scene written for a single picture has no place here.
                prompt: naiArtPrompt(joinThreePartPrompt(activePreset.promptPrefix, [actorPrompt, expr.promptHint, batchExtraNotes.trim()].filter(Boolean).join(', '), activePreset.promptSuffix), activePreset.model, useAlpha),
                negativePrompt: [negativePrompt.trim(), typeof actorEntry.actor.imageNegativePrompt === 'string' ? actorEntry.actor.imageNegativePrompt.trim() : ''].filter(Boolean).join(', '),
                size: naiSize, referenceBlob: baseBlob, denoisingStrength: batchStrength, naiNoise: 0,
                naiSteps: naiState.steps, naiScale: naiState.scale, naiCfgRescale: naiState.cfgRescale, naiSampler: naiState.sampler,
                naiEconomy: !!activePreset.naiEconomy || isNaiEconomy(activePreset.model), naiTransparent: useAlpha,
              }
            : { prompt: exprPrompt, negativePrompt, size, referenceBlob: baseBlob, denoisingStrength: 0.38 },
          ac.signal,
        );
        const processed = batchRemoveBg ? await removeOuterBackground(res.blob, bgTol) : res.blob;
        if (ac.signal.aborted) break;
        const url = URL.createObjectURL(processed);
        const item: BatchExprResult = {
          actorId: targetActorId,
          key: expr.key,
          labelJa: expr.labelJa,
          rawBlob: res.blob,
          processedBlob: processed,
          previewUrl: url,
          removeBg: batchRemoveBg,
          selected: true,
        };
        nextResults.push(item);
        const stale = batchResultsRef.current.filter((x) => x.actorId === targetActorId && x.key === expr.key);
        setBatchResults((prev) => [...prev.filter((x) => !(x.actorId === targetActorId && x.key === expr.key)), item]);
        for (const old of stale) URL.revokeObjectURL(old.previewUrl);
      }
      if (!ac.signal.aborted) {
        setStatusMsg(`${nextResults.length} 件の表情差分を生成しました。採用するものを選んで一括登録できます。`);
      }
    } catch (e) {
      if (!ac.signal.aborted) {
        setErrorMsg(e instanceof Error ? e.message : '表情差分の生成中にエラーが発生しました。');
      }
    } finally {
      setBatchRunning(false);
      setBatchProgress('');
      if (batchAbortRef.current === ac) batchAbortRef.current = null;
    }
  };

  /** How a picture from elsewhere is to be saved, and what it looks like then. */
  const fitBatchImage = async (raw: Blob, on: string | undefined, ready = false) => {
    const base = on ? await resolveReferenceBlob(on, null) : null;
    if (on && !base) throw Error(t('素材「{0}」が見つかりません。', [on]));
    const cut = faceKey(on, ready), tuned = base ? await tunePatch(raw, base, cut ? { ...faceTune, soft: false } : faceTune) : raw;
    const held = base && cut ? await cutTold(tuned, JSON.parse(cut)) : null;
    const made = held ? held.blob : base ? tuned : batchRemoveBg ? await removeOuterBackground(raw, bgTol) : raw;
    const seen = base ? await layFace(base, made) : made;
    return { processedBlob: made, previewBlob: seen, removeBg: !base && batchRemoveBg, partOf: on, cut, tuned: JSON.stringify(faceTune), ready, empty: !!held && held.filled < NOTHING, less: !!held && losesMuch(held.lost, held.painted), previewUrl: URL.createObjectURL(seen) };
  };
  /** Makes some of them anew, and tells what has become of each, by the address it had. All or none. */
  const renewBatch = async (change: (r: BatchExprResult) => string | undefined | null) => {
    // null: this one stays as it is.
    const before = batchResultsRef.current.flatMap((r) => { const on = change(r); return on === null ? [] : [[r, on] as const]; });
    // What has been registered is not offered again for an oval that has moved.
    const tried = await Promise.allSettled(before.map(async ([r, on]) => [r.previewUrl, { ...(await fitBatchImage(r.rawBlob, on, r.ready)), done: r.done && on === r.partOf }] as const));
    const failed = tried.find((r) => r.status === 'rejected'), made = tried.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    if (failed || !mountedRef.current) { for (const [, m] of made) URL.revokeObjectURL(m.previewUrl); if (failed) throw failed.reason; return null; }
    const next = new Map(made), there = new Set(batchResultsRef.current.map((r) => r.previewUrl));
    const renewed = (all: BatchExprResult[]) => all.map((r) => ({ ...r, ...next.get(r.previewUrl) }));
    batchResultsRef.current = renewed(batchResultsRef.current);
    setBatchResults(renewed);
    // One that is gone meanwhile has no use for its new picture.
    for (const [url, m] of made) URL.revokeObjectURL(there.has(url) ? url : m.previewUrl);
    return next;
  };
  const refitBatch = async (change: (r: BatchExprResult) => string | undefined | null) => {
    setRetuning(true);
    setErrorMsg('');
    try {
      await renewBatch(change);
    } catch (e) {
      if (mountedRef.current) setErrorMsg(e instanceof Error ? e.message : '画像を準備できませんでした。');
    } finally {
      if (mountedRef.current) setRetuning(false);
    }
  };

  refitNow.current = refitBatch;
  const shownFace = async (picture: string): Promise<Blob> => { const blob = await resolveReferenceBlob(picture, null); if (!blob) throw Error(t('素材「{0}」が見つかりません。', [picture])); return blob; };
  /** The oval is remembered with it: what comes back is cut the same way. */
  const faceToGive = async (picture: string): Promise<Blob> => { const cut = faceGiven(picture); givenFaces.set(picture, cut); return cutOvals(await shownFace(picture), cut); };
  const copyFace = async (): Promise<Copied> => {
    setErrorMsg(''); setStatusMsg('');
    try { await copyPicture(() => (faceGive === 'face' ? faceToGive(batchBaseAsset) : shownFace(batchBaseAsset))); handed.add(batchBaseAsset); setStatusMsg('渡す画像をコピーしました。'); }
    catch { const failed = '画像をコピーできませんでした。「参照画像を保存」で保存した画像を添付してください。'; setErrorMsg(failed); return { failed }; }
  };

  const laid = batchResults.filter((r) => r.actorId === batchActorId && r.partOf), faceBack = laid.find((r) => r.key === faceShown) ?? laid.find((r) => !r.ready) ?? laid[0];
  const facePicture = faceBack?.partOf ?? batchBaseAsset, givesFace = facing && faceGive === 'face', cutsNow = cutsFace(facePicture);
  const faceAt: Side = givesFace && (faceSide === 'give' || !cutsNow) ? 'give' : 'use', deskPicture = faceAt === 'give' ? batchBaseAsset : facePicture;
  const faceDesk = facing || (external && laid.length) ? (
    <div data-face-desk style={{ display: 'flex', flexDirection: 'column', gap: 8, width: '100%' }}>
      {facing ? (
        <label className="llm-settings-field">
          <span>渡す画像（サイズは立ち絵のまま）</span>
          <select className="llm-settings-select" data-cut-give disabled={savingBatch || takingBatch} value={faceGive} onChange={(e) => { setFaceGive(e.target.value as 'face' | 'whole'); setFaceSide('give'); }}>
            <option value="face">顔全体を切り抜く（色が変わりにくい）</option>
            <option value="whole">立ち絵全体</option>
          </select>
        </label>
      ) : null}
      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
        <input type="checkbox" data-cut-first disabled={savingBatch || takingBatch} checked={cutsNow} onChange={(e) => { setFaceCut(e.target.checked); setFaceCutFor(e.target.checked ? `${batchActorId}\n${batchBaseAsset}` : ''); }} />
        <span>戻ってきた絵から、顔だけを切り抜いて使う</span>
      </label>
      {deskPicture && (faceAt === 'give' || cutsNow) ? (
        <CutDesk picture={deskPicture} shown={() => shownFace(deskPicture)} back={faceAt === 'use' && faceBack ? { id: String(numberOf(faceBack.rawBlob)), blob: faceBack.rawBlob } : undefined}
          side={faceAt} both={givesFace && cutsNow} onSide={setFaceSide} disabled={savingBatch || takingBatch} onError={setErrorMsg}
          cut={faceAt === 'give' ? faceGiven(deskPicture) : faceUsed(deskPicture)} onCut={(next) => { (faceAt === 'give' ? givenFaces : usedFaces).set(deskPicture, next); handed.add(deskPicture); }}
          told={faceAt === 'use' ? (faceBack?.ready ? 'この絵は切り抜き済みなので、そのまま使います。切り抜くときは、下の「切り抜き済み」を外してください。' : faceBack ? '表情が変わる場所（眉・目・頬・口）が欠けないように合わせてください。すべての表情に同じ範囲を使います。' : '最初は、渡す範囲と同じ場所を使います。') : null}
          tools={faceAt === 'use' && laid.length > 1 ? (
            <select className="llm-settings-select" aria-label="表示する表情" data-cut-picture value={faceBack.key} onChange={(e) => setFaceShown(e.target.value)}>
              {laid.map((r) => <option key={r.key} value={r.key}>{r.labelJa}</option>)}
            </select>
          ) : null}>
          {faceAt === 'use' && usedFaces.own(deskPicture) ? <button type="button" className="llm-settings-btn" data-cut-same disabled={savingBatch || takingBatch} onClick={() => usedFaces.set(deskPicture, null)}>渡す範囲と同じ場所に戻す</button> : null}
        </CutDesk>
      ) : null}
      {facing ? <div className="llm-settings-row"><CopyButton key={batchBaseAsset} data-cut-copy disabled={savingBatch || takingBatch} copy={copyFace}>渡す画像をコピー</CopyButton></div> : null}
    </div>
  ) : null;

  /** Another character or picture now would get what is meant for this one. */
  const held = takingBatch || savingBatch || eyesHeld || laterBatch.length > 0;
  const handleBatchExternalDrop = async (files: File[]) => {
    if (!files.length) return;
    if (takingBatch || retuning || savingBatch) { setLaterBatch((all) => [...all, ...files]); return; }
    const targetActorId = batchActorId, expectedWorkId = activeCartridge.id;
    setTakingBatch(true);
    setErrorMsg('');
    const createdUrls: string[] = [];
    try {
      const targets = selectedExprKeys.map(key=>({key}));
      const list = Array.from(files);
      const baseBlob = await resolveReferenceBlob(batchBaseAsset, null);
      const baseCoverage = baseBlob && !isFacePart(batchBaseAsset) ? await coverageOf(baseBlob).catch(() => null) : null;
      const misfits: string[] = [], broken: string[] = [], blank: string[] = [];
      const added: BatchExprResult[] = [];
      const before = batchResultsRef.current.filter((r) => r.actorId === targetActorId), usedKeys = new Set(before.map((r) => r.key)), again = new Set<string>();
      // An expression that one of the files is named after is not given to another.
      const named = new Set(list.map((f) => guessExpressionFromFileName(f.name, targetActorId)));
      for (let i = 0; i < list.length; i++) {
        const f = list[i];
        // A face alone is told by what is painted, whatever the file is called.
        const seen = await coverageOf(f).catch(() => null);
        if (!seen) { broken.push(f.name); continue; }
        if (!seen.share && !(await alphaOf(f)).alpha.some((a) => a > 8)) { blank.push(f.name); continue; }
        const kind = baseCoverage ? tellFacePart(seen, baseCoverage) : 'whole';
        const fits = baseCoverage && Math.abs(Math.log((seen.width / seen.height) / (baseCoverage.width / baseCoverage.height))) < 0.02 ? batchBaseAsset : undefined;
        if (kind === 'shape') { misfits.push(f.name); continue; }
        const guessed = guessExpressionFromFileName(f.name, targetActorId);
        // One that has been registered makes room for a new picture that is named after it.
        if (guessed !== 'normal' && usedKeys.has(guessed) && !again.has(guessed) && before.every((r) => r.key !== guessed || r.done) && !added.some((r) => r.key === guessed)) { again.add(guessed); usedKeys.delete(guessed); }
        let exprKey =
          guessed && guessed !== 'normal' && !usedKeys.has(guessed)
            ? guessed
            : ((targets.find((t) => !usedKeys.has(t.key) && !named.has(t.key)) ?? targets.find((t) => !usedKeys.has(t.key)))?.key ?? `expr_${usedKeys.size + 1}`);
        while (usedKeys.has(exprKey)) exprKey = `${exprKey}_${usedKeys.size + 1}`;
        usedKeys.add(exprKey);
        const labelJa = EXPRESSION_PRESETS.find((e) => e.key === exprKey)?.labelJa ?? exprKey;
        // Of a whole figure, or one with a background, the face is used once one has been handed over, or the box ticked by hand.
        // Before that it was made elsewhere, and is a picture of its own.
        const back = handed.has(batchBaseAsset), part = kind === 'part' || (!!fits && facing && cutsFace(batchBaseAsset) && (back || (faceCut === true && faceCutFor === `${batchActorId}\n${batchBaseAsset}`)));
        // A large face with all its hair ends far above the feet: after the picture has been handed over, its shape tells like that of a small one.
        const head = part && kind === 'whole' && seen.bottom <= baseCoverage!.bottom - 0.1;
        let ready = false;
        if (kind === 'part' || head) {
          // Also while nothing is cut: that may be turned on afterwards. 
          const { alpha, w, h } = await alphaOf(f), given = faceGiven(batchBaseAsset);
          ready = cutAlready(alpha, w, h, { given, use: faceUsed(batchBaseAsset), most: head ? 0.75 : Math.max(0.1, areaOf(given) * 1.5), least: 0, asked: back });
        }
        const fitted = await fitBatchImage(f, part ? batchBaseAsset : undefined, ready);
        createdUrls.push(fitted.previewUrl);
        if (useViewerStore.getState().activeCartridge?.id !== expectedWorkId) {
          for (const u of createdUrls) URL.revokeObjectURL(u);
          return;
        }
        added.push({
          actorId: targetActorId,
          key: exprKey,
          labelJa,
          rawBlob: f,
          ...fitted,
          selected: true,
          fits,
          figure: kind === 'whole' && !!fits && !head,
          unnamed: !guessed || guessed === 'normal',
        });
      }
      // The window has been closed meanwhile: they are there when it is opened again.
      if (!mountedRef.current) { changeKept<BatchExprResult[]>(expectedWorkId, 'batchResults', (all) => [...all, ...added.filter((a) => !all.some((r) => r.actorId === a.actorId && r.key === a.key))]); return; }
      const over = new Set(before.filter((r) => again.has(r.key) && added.some((a) => a.key === r.key)).map((r) => r.previewUrl));
      setBatchResults((prev) => [...prev.filter((r) => !over.has(r.previewUrl)), ...added]);
      for (const url of over) URL.revokeObjectURL(url);
      if (added.some((r) => r.cut)) setFaceSide('use');
      const parts = added.filter((r) => r.partOf).length;
      const asIs = added.filter((r) => r.ready && r.partOf && cutsFace(r.partOf)).length;
      const figures = facing ? added.filter((r) => r.figure) : [], faceOnly = figures.filter((r) => r.cut).length, asWhole = figures.filter((r) => !r.partOf).length;
      if (added.length) setStatusMsg([parts ? [t('外部生成画像 {0} 件を読み込みました。うち {1} 件は、立ち絵に重ねる顔の差分です。', [added.length, parts]), asIs ? t(AS_IT_IS, [asIs]) : ''].filter(Boolean).join(' ') : t('外部生成画像 {0} 件を表情差分候補として読み込みました。', [added.length]), faceOnly ? t(FACE_ONLY, [faceOnly]) : '', asWhole ? t(AS_WHOLE, [asWhole]) : ''].filter(Boolean).join(' '));
      const said = [blank.length ? t(BLANK, [blank.join('、')]) : '', broken.length ? t('画像として読み込めませんでした：{0}', [broken.join('、')]) : '', misfits.length ? t('立ち絵と縦横比が違うため、重ねる位置が分かりません：{0}', [misfits.join('、')]) : ''].filter(Boolean);
      if (said.length) setErrorMsg(said.join(' '));
    } catch (e) {
      for (const u of createdUrls) URL.revokeObjectURL(u);
      if (mountedRef.current) setErrorMsg(e instanceof Error ? e.message : '外部生成画像の読み込みに失敗しました。');
    } finally {
      if (mountedRef.current) setTakingBatch(false);
    }
  };
  takeNow.current = handleBatchExternalDrop;

  const handleBatchAdoptAll = async () => {
    if (savingBatch || retuning || takingBatch) return;
    const targetActorId = batchActorId;
    const actorEntry = castList.find((c) => c.id === targetActorId);
    if (!actorEntry) return;
    let chosen = batchResults.filter((r) => r.actorId === targetActorId && r.selected);
    if (chosen.length === 0) {
      setErrorMsg('登録する表情差分を 1 つ以上チェックしてください。');
      return;
    }
    const expectedWorkId = activeCartridge.id;
    setErrorMsg('');
    setStatusMsg('');
    setSavingBatch(true);
    try {
      // What is given to the character is what is set now, however quickly the button was pressed.
      const late = new Set(faceStale.filter((r) => r.selected).map((r) => r.previewUrl));
      if (late.size) {
        const next = await renewBatch((r) => (late.has(r.previewUrl) ? r.partOf : null));
        if (!next) return;
        chosen = chosen.map((r) => ({ ...r, ...next.get(r.previewUrl) }));
      }
      if (chosen.some((r) => r.empty)) throw Error(t('切り抜く範囲に絵がない差分があるため、登録していません。楕円を動かすか、「切り抜き済み」を選んでください。', []));
      const existingExprs: Record<string, string> = {
        ...(actorEntry.actor.sprites ?? {}),
        ...(actorEntry.actor.expressions ?? {}),
      };
      const pendingAssets: Array<{ name: string; blob: Blob; mime: string }> = [];
      const faces: string[] = [];
      for (const item of chosen) {
        const fmt = item.removeBg ? 'png' : saveFormat;
        // AVIF is smaller than anything that could be made of it here.
        const encoded = item.partOf && /^image\/(avif|webp)$/.test(item.processedBlob.type) ? item.processedBlob : await convertImageBlob(item.processedBlob, fmt);
        const ext = extFromMime(encoded.type, fmt === 'webp' ? 'webp' : 'png');
        const assetName = item.partOf ? facePartName(item.partOf, item.key, ext) : `${sanitizeSlug(actorEntry.id)}_standing_${sanitizeSlug(item.key)}.${ext}`;
        if (item.partOf && wornAsOutfit(actorEntry.actor, item.partOf)) faces.push(item.partOf, assetName);
        else existingExprs[item.key] = assetName;
        if (item.partOf) faces.push(item.partOf);
        pendingAssets.push({ name: assetName, blob: encoded, mime: encoded.type });
      }
      if (useViewerStore.getState().activeCartridge?.id !== expectedWorkId) {
        throw Error('保存中に作品が切り替わったため一括登録を中止しました。');
      }
      await saveCastActor(
        actorEntry.id,
        {
          name: actorEntry.name,
          slot: typeof actorEntry.actor.slot === 'number' ? actorEntry.actor.slot : 1,
          voice: typeof actorEntry.actor.voice === 'string' ? actorEntry.actor.voice : '',
          expressions: existingExprs,
          ...(faces.length ? { faces: [...new Set(faces)] } : {}),
        },
        pendingAssets,
        activeCartridge,
      );
      setWorkImages((prev) => {
        const set = new Set(prev);
        for (const a of pendingAssets) set.add(a.name);
        return Array.from(set).sort();
      });
      // Also when the window has been closed meanwhile: they would be offered again.
      changeKept<BatchExprResult[]>(expectedWorkId, 'batchResults', (prev) => prev.map((r) => (chosen.some((c) => c.rawBlob === r.rawBlob && c.actorId === r.actorId && c.key === r.key) ? { ...r, done: true } : r)));
      setStatusMsg(`${actorEntry.name} に ${chosen.length} 件の表情差分を一括登録しました！`);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : '表情差分の一括登録に失敗しました。');
    } finally {
      setSavingBatch(false);
    }
  };

  const copyToClipboard = async (text: string, label: string): Promise<Copied> => {
    try {
      await navigator.clipboard.writeText(text);
      setStatusMsg(`${label}をクリップボードへコピーしました。`);
    } catch {
      const failed = 'クリップボードへのコピーに失敗しました。テキストを手動で選択してコピーしてください。';
      setErrorMsg(failed);
      return { failed };
    }
  };

  const downloadRefAsset = async (assetName: string, batch=false) => {
    const blob = await resolveReferenceBlob(assetName, batch?null:refFile);
    if (!blob) { setErrorMsg(t('素材「{0}」が見つかりません。', [assetName])); return false; }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = assetName || refFile?.name || 'reference.png';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  };

  const trimmedBaseDraft = baseUrlDraft.trim().replace(/\/+$/, '');
  const baseUrlInvalid =
    activePreset.provider !== 'external' &&
    trimmedBaseDraft !== '' &&
    !(activePreset.provider === 'comfyui' || activePreset.provider === 'novelai'
      ? isValidImageGenEndpoint(trimmedBaseDraft)
      : isValidHttpUrl(trimmedBaseDraft));
  const vaultLocked = secretTick >= 0 && hasEncryptedVault() && !isVaultUnlocked();
  const hasSavedKey = secretTick >= 0 && Boolean(getSecret(imageGenSecretId(activePreset.id), activePreset.baseUrl));

  return (
    <FloatingPane
      title={`生成スタジオ：画像（${activeCartridge.name}）`}
      ariaLabel="画像生成スタジオ"
      defaultSide="center"
      onClose={onClose}
      onEscape={onClose}
      escapeOnlyOpen
    >
      <div data-image-gen-modal style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
        <div className="llm-settings-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
          <div style={{ display: 'inline-flex', gap: 4 }}>
            <button
              type="button"
              className="llm-settings-btn llm-settings-btn--primary"
              aria-pressed="true"
              style={{ fontSize: 12, padding: '4px 10px' }}
            >
              🎨 画像
            </button>
            <button
              type="button"
              className="llm-settings-btn"
              data-switch-to-sfx
              disabled={held}
              aria-pressed="false"
              style={{ fontSize: 12, padding: '4px 10px' }}
              onClick={() => {
                setImageGenOpen(false);
                setSfxGenOpen(true);
              }}
            >
              🔊 効果音
            </button>
            <button
              type="button"
              className="llm-settings-btn"
              data-switch-to-scene
              disabled={held}
              aria-pressed="false"
              style={{ fontSize: 12, padding: '4px 10px' }}
              onClick={() => {
                setImageGenOpen(false);
                setSceneGenOpen(true);
              }}
            >
              📖 場面
            </button>
          </div>
          <select
            className="llm-settings-select"
            aria-label="画像生成プリセット"
            data-imggen-preset-select
            style={{ width: 'auto', maxWidth: 260 }}
            value={activePreset.id}
            disabled={held}
            onChange={(e) => updateConfig({ ...config, activePresetId: e.target.value })}
          >
            {config.presets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>

        <div className="llm-settings-tabs" role="tablist" style={{ padding: 0, borderBottom: 'none' }}>
          <button type="button" role="tab" className="llm-settings-tab" aria-selected={tab === 'single'} disabled={held} onClick={() => setTab('single')}>
            🎨 単発生成
          </button>
          <button type="button" role="tab" className="llm-settings-tab" aria-selected={tab === 'expressions'} onClick={() => setTab('expressions')}>
            😊 表情差分バッチ
          </button>
          <button type="button" role="tab" className="llm-settings-tab" aria-selected={tab === 'providers'} disabled={held} onClick={() => setTab('providers')}>
            ⚙ 接続先・APIキー
          </button>
        </div>

        <SettingNote note={settingNote} />
        {errorMsg ? <div className="llm-settings-error">{errorMsg}</div> : null}
        {statusMsg ? <div className="llm-settings-status">{statusMsg}</div> : null}

        {tab === 'single' ? (
          <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start', minWidth: 0 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, flex: 1, minWidth: 0 }}>
            {/* Phase 6.0: 場面絵アシスト（LLMなし／LLM要約）＆ 3パート固定プロンプト（プリセット単位） */}
            <div className="llm-settings-card" data-imggen-scene-assist style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="llm-settings-row" style={{ flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                <button
                  type="button"
                  className="llm-settings-btn"
                  data-imggen-scene-llm
                  disabled={generating || sceneSummarizing}
                  onClick={() => void handleSummarizeSurroundingWithLlm()}
                >
                  {sceneSummarizing ? '⏳ 要約中…' : '✨ LLMで場面タグへ要約'}
                </button>
                <button
                  type="button"
                  className="llm-settings-btn"
                  data-imggen-scene-picker-toggle
                  aria-expanded={scenePickerOpen}
                  disabled={generating || sceneSummarizing}
                  onClick={() => {
                    if (!scenePickerOpen) {
                      const hasChat = (activeSession?.messages?.length ?? 0) > 0;
                      const defaultMode: 'script' | 'chat' =
                        chatMode && hasChat ? 'chat' : 'script';
                      setSceneSourceMode(defaultMode);
                      setSceneFocusLine(
                        defaultMode === 'chat'
                          ? Math.max(0, (activeSession?.messages?.length ?? 1) - 1)
                          : stagePosition?.owner === activeCartridge
                            ? stagePosition.index
                            : 0,
                      );
                    }
                    setScenePickerOpen((v) => !v);
                  }}
                >
                  📍 行を選んで要約
                </button>
                <button
                  type="button"
                  className="llm-settings-btn"
                  data-imggen-toggle-affix
                  aria-expanded={affixOpen}
                  onClick={() => setAffixOpen((v) => !v)}
                >
                  🧩 3パート固定（前後）{activePreset.promptPrefix || activePreset.promptSuffix ? ' ●' : ''}
                </button>
              </div>
              {scenePickerOpen ? (() => {
                const script = activeCartridge.card.data.extensions?.byobu;
                const scriptLines: any[] = Array.isArray(script?.lines) ? script.lines : [];
                const castMap: Record<string, any> = script?.cast && typeof script.cast === 'object' ? script.cast : {};
                const chatMsgs = activeSession?.messages ?? [];
                const items =
                  sceneSourceMode === 'chat'
                    ? chatMsgs.map((m, idx) => ({
                        idx,
                        label: `${idx + 1}. ${m.role === 'user' ? 'ユーザー' : '応答'}`,
                        text: (m.data || '').replace(/\s+/g, ' ').slice(0, 64),
                      }))
                    : scriptLines.map((l, idx) => {
                        const sp = l?.speaker && castMap[l.speaker]?.name ? castMap[l.speaker].name : l?.speaker === 'narrator' ? '地の文' : (l?.speaker || '');
                        return {
                          idx,
                          label: `${idx + 1}行目${sp ? `・${sp}` : ''}`,
                          text: (typeof l?.text === 'string' ? l.text : '').replace(/\s+/g, ' ').slice(0, 64),
                        };
                      });
                const clampedFocus = Math.max(0, Math.min(sceneFocusLine, Math.max(0, items.length - 1)));
                return (
                  <div
                    data-imggen-scene-picker
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                      padding: '8px 10px',
                      borderRadius: 8,
                      border: '1px solid var(--fuf-border)',
                      background: 'var(--fuf-surface2)',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
                      <span style={{ fontSize: 11, fontWeight: 700 }}>
                        {sceneSourceMode === 'chat'
                          ? '要約の基準メッセージを選択（選択位置までの直前最大5件を要約します）'
                          : '取り込む中心行を選択（選択行の前後2〜3行と登場人物を要約します）'}
                      </span>
                      <div style={{ display: 'inline-flex', gap: 4 }}>
                        <button
                          type="button"
                          className={`llm-settings-btn${sceneSourceMode === 'script' ? ' llm-settings-btn--primary' : ''}`}
                          style={{ fontSize: 11, padding: '2px 8px' }}
                          onClick={() => {
                            setSceneSourceMode('script');
                            setSceneFocusLine(stagePosition?.owner === activeCartridge ? stagePosition.index : 0);
                          }}
                        >
                          台本 ({scriptLines.length}行)
                        </button>
                        {chatMsgs.length > 0 ? (
                          <button
                            type="button"
                            className={`llm-settings-btn${sceneSourceMode === 'chat' ? ' llm-settings-btn--primary' : ''}`}
                            style={{ fontSize: 11, padding: '2px 8px' }}
                            onClick={() => {
                              setSceneSourceMode('chat');
                              setSceneFocusLine(Math.max(0, chatMsgs.length - 1));
                            }}
                          >
                            チャット ({chatMsgs.length}件)
                          </button>
                        ) : null}
                      </div>
                    </div>
                    {items.length === 0 ? (
                      <div style={{ fontSize: 11, color: 'var(--fuf-prose)' }}>取り込める行がありません。</div>
                    ) : (
                      <div
                        role="listbox"
                        aria-label="取り込む行一覧"
                        style={{
                          maxHeight: 168,
                          overflowY: 'auto',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 3,
                          paddingRight: 2,
                        }}
                      >
                        {items.map((it) => {
                          const selected = it.idx === clampedFocus;
                          return (
                            <button
                              key={it.idx}
                              type="button"
                              role="option"
                              aria-selected={selected}
                              onClick={() => setSceneFocusLine(it.idx)}
                              style={{
                                textAlign: 'left',
                                padding: '4px 8px',
                                borderRadius: 6,
                                border: `1px solid ${selected ? 'var(--fuf-accent)' : 'var(--fuf-border)'}`,
                                background: selected
                                  ? 'color-mix(in srgb, var(--fuf-accent) 18%, transparent)'
                                  : 'var(--fuf-surface)',
                                color: 'var(--fuf-text)',
                                cursor: 'pointer',
                                fontSize: 11,
                                display: 'flex',
                                gap: 8,
                                alignItems: 'baseline',
                              }}
                            >
                              <strong style={{ flexShrink: 0, color: selected ? 'var(--fuf-accent)' : 'var(--fuf-text)' }}>
                                {it.label}
                              </strong>
                              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', opacity: 0.88 }}>
                                {it.text || '（空行）'}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                    <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="llm-settings-btn"
                        style={{ fontSize: 11, padding: '3px 9px' }}
                        onClick={() => setScenePickerOpen(false)}
                      >
                        閉じる
                      </button>
                      <button
                        type="button"
                        className="llm-settings-btn llm-settings-btn--primary"
                        data-imggen-scene-picker-apply
                        disabled={items.length === 0 || generating || sceneSummarizing}
                        style={{ fontSize: 11, padding: '3px 10px' }}
                        onClick={() => void handleSummarizeSurroundingWithLlm(clampedFocus, sceneSourceMode)}
                      >
                        ✨ 選択行の周囲を LLM 要約
                      </button>
                    </div>
                  </div>
                );
              })() : null}
              {affixOpen ? (
                <div data-imggen-three-part style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <label className="llm-settings-field">
                    <span>先頭固定プロンプト（プリセット保存・品質タグ等を前に置く場合）</span>
                    <textarea
                      className="llm-settings-textarea"
                      data-imggen-prefix
                      rows={2}
                      placeholder="例：masterpiece, best quality, very aesthetic, absurdres"
                      value={activePreset.promptPrefix ?? ''}
                      onChange={(e) => patchActivePreset({ promptPrefix: e.target.value })}
                    />
                  </label>
                  <label className="llm-settings-field">
                    <span>末尾固定プロンプト（プリセット保存・品質・照明タグ等を後ろに置く場合）</span>
                    <textarea
                      className="llm-settings-textarea"
                      data-imggen-suffix
                      rows={2}
                      placeholder="例：cinematic lighting, detailed background, high quality"
                      value={activePreset.promptSuffix ?? ''}
                      onChange={(e) => patchActivePreset({ promptSuffix: e.target.value })}
                    />
                  </label>
                  <span className="llm-settings-help" style={{ margin: 0 }}>
                    送信時に「先頭固定, 中央（場面・ベース）, 末尾固定」の順で <code>, </code> 結合されます。
                  </span>
                </div>
              ) : null}
              {!external && (useAlpha || activePreset.promptPrefix || activePreset.promptSuffix) ? (
                <div
                  data-imggen-three-part-preview
                  style={{
                    fontSize: 11.5,
                    color: 'var(--fuf-prose)',
                    padding: '4px 8px',
                    borderRadius: 6,
                    background: 'var(--fuf-surface2)',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                  title={naiArtPrompt(joinThreePartPrompt(activePreset.promptPrefix, prompt, activePreset.promptSuffix),activePreset.model,useAlpha)}
                >
                  結合プレビュー：{naiArtPrompt(joinThreePartPrompt(activePreset.promptPrefix, prompt, activePreset.promptSuffix),activePreset.model,useAlpha)}
                </div>
              ) : null}
            </div>

            {activePreset.provider === 'novelai' ? (
              <>
              {v5&&<div className="art-brief">
                <label><input data-nai-alpha type="checkbox" checked={alpha} onChange={e=>setAlpha(e.target.checked)}/> 透明背景タグを追加 <code data-i18n-ignore>transparent background</code></label>
                <small>V5専用。元のプロンプトは変更せず、送信時にタグを加えます。</small>
                {useAlpha&&conflictingBackground([activePreset.promptPrefix,prompt,activePreset.promptSuffix].join(','),'transparent')&&<div className="art-brief-warn">背景の指定が重複しています。生成前に確認してください。</div>}
              </div>}
                <NaiStudioPanel
                  cartridgeId={activeCartridge.id}
                  baseUrl={baseUrlInvalid ? '' : activePreset.baseUrl}
                  apiKey={secretTick >= 0 ? (getSecret(imageGenSecretId(activePreset.id), activePreset.baseUrl) ?? '') : ''}
                  model={activePreset.model}
                  economy={!!activePreset.naiEconomy || isNaiEconomy(activePreset.model)}
                  setEconomy={(on) => { patchActivePreset({ naiEconomy: on, ...(isNaiEconomy(activePreset.model) ? { model: 'nai-diffusion-5-full' } : {}) }); if (isNaiEconomy(activePreset.model)) setModelDraft('nai-diffusion-5-full'); }}
                  refreshTick={naiSubTick + secretTick}
                  workImages={workImages}
                  prompt={prompt}
                  setPrompt={setPrompt}
                  negativePrompt={negativePrompt}
                  setNegativePrompt={setNegativePrompt}
                  size={size}
                  setSize={setSize}
                  state={naiState}
                  setState={setNaiState}
                  resolveHistoryDrag={resolveHistoryDrag}
                  onError={setErrorMsg}
                  onStatus={setStatusMsg}
                />
                <div className="llm-settings-row">
                  <button
                    type="button"
                    className="llm-settings-btn llm-settings-btn--primary"
                    data-imggen-run
                    disabled={generating || batchRunning || baseUrlInvalid}
                    onClick={() => void handleSingleGenerate()}
                  >
                    {generating ? '生成中…' : '✨ 1枚のみ生成'}
                  </button>
                  {generating ? (
                    <button type="button" className="llm-settings-btn llm-settings-btn--danger" onClick={() => singleAbortRef.current?.abort()}>
                      中止
                    </button>
                  ) : null}
                </div>
                {baseUrlInvalid ? (
                  <p className="llm-settings-error" style={{ margin: 0 }}>
                    接続先 URL「{baseUrlDraft}」の形式が無効です（http://・https:// または /nai・/comfy を入力してください）。
                  </p>
                ) : null}
              </>
            ) : (
            <div className="llm-settings-card">
              <div className="llm-settings-grid">
                <label className="llm-settings-field">
                  <span>用途</span>
                  <select className="llm-settings-select" value={purpose} onChange={(e) => setPurpose(e.target.value as ImageGenPurpose)}>
                    <option value="standing">立ち絵（キャラクター）</option>
                    <option value="background">舞台背景</option>
                    <option value="cg">イベント CG / 一枚絵</option>
                    <option value="board">マップ / カード素材</option>
                  </select>
                </label>
                <label className="llm-settings-field">
                  <span>サイズ / 比率</span>
                  <select className="llm-settings-select" value={size} onChange={(e) => setSize(e.target.value)}>
                    <option value="3:4">縦長 3:4（立ち絵向け）</option>
                    <option value="16:9">横長 16:9（背景・CG向け）</option>
                    <option value="1:1">正方形 1:1（アイコン・カード）</option>
                    <option value="832x1216">832×1216（SDXL縦）</option>
                    <option value="1024x1536">1024×1536（GPT縦）</option>
                    <option value="1536x1024">1536×1024（GPT横）</option>
                  </select>
                </label>
              </div>

              <div className="llm-settings-field">
                <span><label htmlFor={fieldInputId}>{external?'被写体・シーンメモ（指示に含める）':'被写体・シーンメモ（プロンプト自動補完用）'}</label></span>
                <div className="llm-settings-row">
                  <input id={fieldInputId}
                    type="text"
                    className="llm-settings-input"
                    placeholder="例：銀髪のメイド少女、紺色のエプロンドレス、穏やかな微笑み"
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                  />
                  <button type="button" className="llm-settings-btn" onClick={handleComposePrompt} hidden={external} style={external?{display:'none'}:undefined}>
                    プロンプト組立
                  </button>
                </div>
              </div>

              <label className="llm-settings-field">
                <span>生成プロンプト</span>
                <textarea
                  className="llm-settings-textarea"
                  rows={3}
                  data-imggen-prompt
                  placeholder="生成したい内容を入力（または上の「プロンプト組立」で自動生成）"
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                />
              </label>


              {!external && !useAlpha && purpose === 'standing' ? (
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
                  <input type="checkbox" checked={transparentHint} onChange={(e) => setTransparentHint(e.target.checked)} />
                  <span>透過しやすい単色白背景ヒントをプロンプトへ含める</span>
                </label>
              ) : null}

              <div className="llm-settings-field">
                <span>参照画像（任意・差分生成や img2img 用）</span>
                <div className="llm-settings-row">
                  <select
                    className="llm-settings-select"
                    style={{ flex: 1 }}
                    data-ref-picker value={refFile?'file':refAssetName?'asset:'+refAssetName:''}
                    onChange={(e) => {
                      setRefAssetName(e.target.value.slice(6));
                      setRefFile(null);
                    }}
                  >
                    <option value="">（なし）</option>
                    {refFile&&<option value="file" data-i18n-ignore>📁 {refFile.name}</option>}
                    {workImages.map((n) => (
                      <option key={n} data-i18n-ignore value={'asset:'+n}>
                        {n}
                      </option>
                    ))}
                  </select>
                  <button type="button" className="llm-settings-btn" onClick={() => refFileInputRef.current?.click()}>
                    ファイル選択
                  </button>
                  <input
                    ref={refFileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/avif"
                    hidden
                    onChange={(e) => {
                      if(!e.target.files?.[0])return;
                      setRefFile(e.target.files[0]);
                      setRefAssetName('');
                      e.target.value = '';
                    }}
                  />
                </div>
              </div>

              {activePreset.provider === 'external' ? (
                <div className="llm-slot-card" data-imggen-external-lane>
                  <strong style={{ fontSize: 12.5 }}>外部生成アシスタント（Muse / Web版 ChatGPT・Gemini 向け）</strong>
                  <p className="llm-settings-help" style={{ margin: '4px 0 8px' }}>
                    プロンプトをコピーして Muse 等の Web 画面で生成し、保存した画像を下から読み込むとそのまま背景透過＆作品登録できます。
                  </p>
                  <div className="art-brief-actions">
                    <label className="llm-settings-btn" style={{cursor:'pointer'}}>白背景を除去する画像を開く<input hidden type="file" data-gap-input accept="image/png,image/jpeg,image/webp,image/avif" onChange={e=>{const file=e.target.files?.[0];if(file)setGapFile(file);e.target.value=''}}/></label>
                    {(refFile||refAssetName)&&<button type="button" className="llm-settings-btn" data-gap-ref onClick={async()=>{const blob=await resolveReferenceBlob(refAssetName,refFile);if(blob)setGapFile(blob)}}>参照画像の白背景を除去</button>}
                    {gapFile&&<button type="button" className="llm-settings-btn" onClick={()=>setGapFile(null)}>閉じる</button>}
                  </div>
                  {gapFile&&<WhiteGap file={gapFile} apply={file=>{setRemoveBg(false);setSaveFormat('png');handleImportExternalSingle(file);setGapFile(null)}}/>}
                  <ArtBrief settings={art} setSettings={setArt} standing={standing} source={singleBrief}
                    edit={singleEdit} setEdit={setSingleEdit} hasReference={!!(refAssetName||refFile)}
                    conflict={standing&&conflictingBackground([shared.promptPrefix,prompt||subject,shared.promptSuffix,shared.stylePrompt].join(','),art.background)}
                    copy={text=>copyToClipboard(text,'生成プロンプト')} download={()=>void downloadRefAsset(refAssetName)}/>
                  <div className="llm-settings-row" style={{ flexWrap: 'wrap' }}>
                    <button type="button" className="llm-settings-btn" onClick={() => extDropInputRef.current?.click()}>
                      📂 生成した画像を取り込む
                    </button>
                    <input
                      ref={extDropInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/avif"
                      hidden
                      onChange={(e) => {
                        handleImportExternalSingle(e.target.files?.[0] ?? null);
                        e.target.value = '';
                      }}
                    />
                  </div>
                </div>
              ) : (
                <>
                  <div className="llm-settings-row">
                    <button
                      type="button"
                      className="llm-settings-btn llm-settings-btn--primary"
                      data-imggen-run
                      disabled={generating || batchRunning || baseUrlInvalid}
                      onClick={() => void handleSingleGenerate()}
                    >
                      {generating ? '生成中…' : '✨ 画像を生成'}
                    </button>
                    {generating ? (
                      <button type="button" className="llm-settings-btn llm-settings-btn--danger" onClick={() => singleAbortRef.current?.abort()}>
                        中止
                      </button>
                    ) : null}
                  </div>
                  {activePreset.provider === 'openai' ? (
                    <p className="llm-settings-help" style={{ margin: '4px 0 0' }}>
                      ※ OpenAI 互換の通常生成は参照画像の送信に対応していません（プロンプトのみで生成されます）。
                    </p>
                  ) : null}
                  {baseUrlInvalid ? (
                    <p className="llm-settings-error" style={{ margin: '4px 0 0' }}>
                      接続先 URL「{baseUrlDraft}」の形式が無効です（http://・https:// または /comfy・/nai を入力してください）。
                    </p>
                  ) : null}
                </>
              )}
            </div>
            )}

            {resultUrl ? (
              <div className="llm-settings-card" data-imggen-result>
                <div className="llm-settings-section-title">
                  <span>生成プレビュー＆採用</span>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
                    <input type="checkbox" checked={removeBg} onChange={(e) => setRemoveBg(e.target.checked)} />
                    <span>外周の単色背景を透過する</span>
                  </label>
                </div>
                {removeBg ? (
                  <label className="llm-settings-field">
                    <span>透過しきい値（{bgTol}）</span>
                    <RangeInput min={8} max={90} value={bgTol} onChange={(e) => setBgTol(Number(e.target.value))} />
                  </label>
                ) : null}
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'center',
                    padding: 8,
                    borderRadius: 8,
                    background:
                      'repeating-conic-gradient(rgba(128,128,128,0.18) 0% 25%, transparent 0% 50%) 50% / 16px 16px',
                  }}
                >
                  <img src={resultUrl} alt="生成結果プレビュー" style={{ maxWidth: '100%', maxHeight: 300, objectFit: 'contain' }} />
                </div>

                <div className="llm-settings-grid">
                  <label className="llm-settings-field">
                    <span>保存先</span>
                    <select className="llm-settings-select" value={saveTarget} onChange={(e) => setSaveTarget(e.target.value as any)}>
                      <option value="asset">作品素材へ追加（マップ・CG等）</option>
                      <option value="background">舞台背景として設定</option>
                      {castList.length > 0 ? <option value="actor">人物の立ち絵・表情へ登録</option> : null}
                    </select>
                  </label>
                  <label className="llm-settings-field">
                    <span>保存形式</span>
                    <select
                      className="llm-settings-select"
                      value={removeBg ? 'png' : saveFormat}
                      disabled={removeBg}
                      onChange={(e) => setSaveFormat(e.target.value as 'webp' | 'png')}
                    >
                      <option value="webp">WebP（軽量）</option>
                      <option value="png">PNG（無劣化・透過）</option>
                    </select>
                  </label>
                </div>

                {saveTarget === 'actor' ? (
                  <div className="llm-settings-grid">
                    <label className="llm-settings-field">
                      <span>対象人物</span>
                      <select className="llm-settings-select" value={saveActorId} onChange={(e) => setSaveActorId(e.target.value)}>
                        {castList.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="llm-settings-field">
                      <span>表情キー（例: normal / happy / blush）</span>
                      <input type="text" className="llm-settings-input" value={saveExprKey} onChange={(e) => setSaveExprKey(e.target.value)} />
                    </label>
                  </div>
                ) : (
                  <label className="llm-settings-field">
                    <span>保存ファイル名（拡張子自動付与）</span>
                    <input type="text" className="llm-settings-input" value={saveFileName} onChange={(e) => setSaveFileName(e.target.value)} />
                  </label>
                )}

                <div className="llm-settings-row" style={{ flexWrap: 'wrap', alignItems: 'center' }}>
                  <button
                    type="button"
                    className="llm-settings-btn llm-settings-btn--primary"
                    disabled={savingSingle}
                    data-imggen-save-single
                    onClick={() => void handleSaveSingleResult()}
                  >
                    {savingSingle ? '⏳ 保存中…' : singleJustSaved ? '✔ 保存しました！' : '✔ 作品へ採用して保存'}
                  </button>
                  <button
                    type="button"
                    className="llm-settings-btn"
                    data-imggen-download-single
                    onClick={() => void handleDownloadSingleResult()}
                  >
                    ⬇ 画像をダウンロード保存
                  </button>
                  <button
                    type="button"
                    className="llm-settings-btn"
                    data-imggen-to-scene
                    disabled={!resultBlob}
                    onClick={() => {
                      if (!resultBlob) return;
                      putKept<ScenePicture | null>(activeCartridge.id, 'scene.picture', { blob: resultBlob, label: saveFileName || t('生成した画像') });
                      setImageGenOpen(false);
                      setSceneGenOpen(true);
                    }}
                  >
                    📖 この画像から場面を作る
                  </button>
                </div>
                {singleSaveNote ? (
                  <div
                    role="status"
                    aria-live="polite"
                    style={{
                      padding: '6px 10px',
                      borderRadius: 8,
                      fontSize: 12,
                      background: 'color-mix(in srgb, var(--fuf-accent) 16%, var(--fuf-surface2))',
                      border: '1px solid color-mix(in srgb, var(--fuf-accent) 55%, var(--fuf-border))',
                      color: 'var(--fuf-text)',
                    }}
                  >
                    ✔ {singleSaveNote}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* 右側：生成履歴レール（クリックでプレビュー切替、NAI入力欄へドラッグでメタデータ読込） */}
          <aside
            data-imggen-history-rail
            style={{
              width: historyOpen ? 98 : 30,
              flexShrink: 0,
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
              border: '1px solid var(--fuf-border)',
              borderRadius: 8,
              padding: 4,
              background: 'var(--fuf-surface2)',
              maxHeight: 540,
              overflowY: 'auto',
            }}
          >
            <button
              type="button"
              className="llm-settings-btn"
              aria-expanded={historyOpen}
              title={historyOpen ? '生成履歴を折りたたむ' : '生成履歴を開く'}
              style={{ fontSize: 11, padding: '2px 4px', width: '100%' }}
              onClick={() => setHistoryOpen((v) => !v)}
            >
              {historyOpen ? `履歴 (${genHistory.length}) ▶` : '◀'}
            </button>
            {historyOpen ? (
              genHistory.length === 0 ? (
                <p style={{ margin: '4px 2px', fontSize: 10, color: 'var(--fuf-muted)', textAlign: 'center' }}>
                  生成するとここに並びます（ドラッグで読込可）
                </p>
              ) : (
                genHistory.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    draggable
                    data-imggen-history-item={item.id}
                    title={`${item.label}（クリックで表示 / ドラッグでNAI読込・外見差し込み）`}
                    onDragStart={(e) => {
                      e.dataTransfer.setData('application/x-byobu-gen-history', item.id);
                      e.dataTransfer.effectAllowed = 'copy';
                    }}
                    onClick={() => {
                      setRawBlob(item.blob);
                      setStatusMsg(`履歴「${item.label}」をプレビューへ表示しました。`);
                    }}
                    style={{
                      padding: 2,
                      borderRadius: 6,
                      border: `1px solid ${rawBlob === item.blob ? 'var(--fuf-accent)' : 'var(--fuf-border)'}`,
                      background: 'var(--fuf-surface)',
                      cursor: 'grab',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: 2,
                    }}
                  >
                    <img
                      src={item.previewUrl}
                      alt={item.label}
                      draggable={false}
                      style={{ width: '100%', height: 84, objectFit: 'cover', borderRadius: 4 }}
                    />
                  </button>
                ))
              )
            ) : null}
          </aside>
          </div>
        ) : null}

        {tab === 'expressions' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="llm-settings-card">
              <div className="llm-settings-grid">
                <label className="llm-settings-field">
                  <span>対象人物</span>
                  <select
                    className="llm-settings-select"
                    data-batch-actor
                    disabled={held}
                    value={batchActorId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setBatchActorId(nextId);
                      const found = castList.find((c) => c.id === nextId);
                      if (found?.defaultAsset) setBatchBaseAsset(found.defaultAsset);
                    }}
                  >
                    {castList.length === 0 ? <option value="">（人物がいません）</option> : null}
                    {castList.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
                {blinking ? null : <label className="llm-settings-field">
                  <span>ベース立ち絵（参照画像）</span>
                  <select className="llm-settings-select" disabled={held} value={batchBaseAsset} onChange={(e) => setBatchBaseAsset(e.target.value)}>
                    <option value="">（選択してください）</option>
                    {workImages.map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>}
              </div>

              {external ? (
                <label className="llm-settings-field">
                  <span>作るもの</span>
                  <select className="llm-settings-select" data-batch-kind disabled={held} value={batchKind} onChange={(e) => setBatchKind(e.target.value as 'expressions' | 'blink' | 'lips')}>
                    <option value="expressions">表情差分</option>
                    <option value="blink">まばたき差分（目を閉じた絵・半分閉じた絵）</option>
                    <option value="lips">口パク差分（少し開いた口・開いた口・すぼめた口）</option>
                  </select>
                </label>
              ) : null}

              {blinking ? null : <div className="llm-settings-field">
                <span>生成する表情（複数選択可）</span>
                <div className="llm-settings-row" style={{ flexWrap: 'wrap', gap: 8 }}>
                  {EXPRESSION_PRESETS.map((expr) => (
                    <label key={expr.key} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={selectedExprKeys.includes(expr.key)}
                        onChange={() =>
                          setSelectedExprKeys((prev) =>
                            prev.includes(expr.key) ? prev.filter((k) => k !== expr.key) : [...prev, expr.key],
                          )
                        }
                      />
                      <span>{expr.labelJa}（{expr.key}）</span>
                    </label>
                  ))}
                </div>
              </div>}

              <label className="llm-settings-field">
                <span>追加指示（任意）</span>
                <input
                  type="text"
                  className="llm-settings-input"
                  placeholder="例：少し大人びた雰囲気で、目のハイライトを維持"
                  value={batchExtraNotes}
                  onChange={(e) => setBatchExtraNotes(e.target.value)}
                />
              </label>

              {blinking ? null : <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
                <input type="checkbox" checked={batchRemoveBg} onChange={(e) => setBatchRemoveBg(e.target.checked)} />
                <span>生成後に外周の単色背景を自動透過する</span>
              </label>}

              {blinking ? (
                <BlinkBatch key={`${batchKind}:${activeCartridge.id}:${blinking.id}`} kind={batchKind === 'lips' ? 'lips' : 'blink'} workId={activeCartridge.id} actor={blinking} settings={art} setSettings={setArt} notes={batchExtraNotes} saveFormat={saveFormat}
                  copy={(text) => copyToClipboard(text, batchKind === 'lips' ? '口パク差分の指示' : 'まばたき差分の指示')} onStatus={setStatusMsg} onError={setErrorMsg}
                  onSaved={(names) => setWorkImages((prev) => [...new Set([...prev, ...names])].sort())} onHeld={setEyesHeld} />
              ) : activePreset.provider === 'external' ? (
                <div className="llm-settings-row" style={{ flexWrap: 'wrap' }}>
                  {faceDesk}
                  <ArtBrief batch settings={art} setSettings={setArt} source={batchBrief} edit={batchEdit} setEdit={setBatchEdit}
                    disabled={!selectedExprKeys.length} held={savingBatch || takingBatch} dimensions={dims?`${dims.width} × ${dims.height} px`:undefined}
                    hasReference={!!batchBaseAsset} download={()=>void (givesFace?savePictures([{asset:batchBaseAsset,label:''}],setErrorMsg,()=>faceToGive(batchBaseAsset),handed.add):downloadRefAsset(batchBaseAsset,true).then((begun)=>{if(begun&&facing)handed.add(batchBaseAsset);}))}
                    copy={text=>copyToClipboard(text,'表情差分プロンプト一式')}/>
                  <button type="button" className="llm-settings-btn" disabled={takingBatch || retuning || savingBatch} onClick={() => batchDropInputRef.current?.click()}>
                    📂 外部生成画像を一括取り込み
                  </button>
                  <input
                    ref={batchDropInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/avif"
                    multiple
                    hidden
                    onChange={(e) => {
                      const files = [...(e.target.files ?? [])];
                      e.target.value = '';
                      void handleBatchExternalDrop(files);
                    }}
                  />
                </div>
              ) : (
                <>
                  <div className="llm-settings-row">
                    <button
                      type="button"
                      className="llm-settings-btn llm-settings-btn--primary"
                      data-imggen-batch-run
                      disabled={batchRunning || generating || baseUrlInvalid || !batchActorId || !batchBaseAsset || activePreset.provider === 'openai'}
                      onClick={() => void handleBatchGenerate()}
                    >
                      {batchRunning ? batchProgress || '生成中…' : `✨ ${selectedExprKeys.length} 件の表情差分を順番に生成`}
                    </button>
                    {batchRunning ? (
                      <button type="button" className="llm-settings-btn llm-settings-btn--danger" onClick={() => batchAbortRef.current?.abort()}>
                        中止
                      </button>
                    ) : null}
                  </div>
                  {baseUrlInvalid ? (
                    <p className="llm-settings-error" style={{ margin: '4px 0 0' }}>
                      接続先 URL「{baseUrlDraft}」の形式が無効です（接続先タブで正しい URL を設定してください）。
                    </p>
                  ) : null}
                  {activePreset.provider === 'novelai' ? (
                    <div data-nai-batch style={{ marginTop: 6 }}>
                      <label className="llm-settings-field">
                        <span>変化の強さ <b data-i18n-ignore>{batchStrength.toFixed(2)}</b></span>
                        <RangeInput aria-label="変化の強さ" data-nai-batch-strength min={0.2} max={0.8} step={0.01} value={batchStrength} onChange={(e) => setBatchStrength(Number(e.target.value))} />
                      </label>
                      <p className="llm-settings-help" style={{ margin: '4px 0 0' }}>ベース立ち絵を下絵にして、表情ごとに描き直します（i2i）。人物の「画像生成プロンプト」も使います。顔が変わりすぎるときは、強さを下げてください。</p>
                    </div>
                  ) : null}
                  {activePreset.provider === 'openai' ? (
                    <p className="llm-settings-help" style={{ margin: '4px 0 0' }}>
                      ※ {'OpenAI 互換'} は参照画像送信に非対応のため、表情差分バッチには Gemini Native / SDWebUI / ComfyUI / 外部アシスタントをご利用ください。
                    </p>
                  ) : null}
                </>
              )}
            </div>

            {(() => {
              const actorBatchResults = batchResults.filter((r) => r.actorId === batchActorId);
              if (blinking || actorBatchResults.length === 0) return null;
              return (
                <div className="llm-settings-card">
                  <div className="llm-settings-section-title">
                    <span>生成された表情差分（{actorBatchResults.filter((r) => r.selected).length} 件選択中）</span>
                    <button
                      type="button"
                      className="llm-settings-btn llm-settings-btn--primary"
                      disabled={savingBatch || retuning || takingBatch}
                      onClick={() => void handleBatchAdoptAll()}
                    >
                      {savingBatch ? '⏳ 一括登録中…' : '✔ 選択した差分を人物へ一括登録'}
                    </button>
                  </div>
                  {actorBatchResults.some((r) => r.partOf) ? <TuneChoice value={faceTune} without={actorBatchResults.some((r) => r.cut) && !actorBatchResults.some((r) => r.ready) ? 'soft' : undefined} disabled={retuning || savingBatch || takingBatch} onChange={setFaceTune} /> : null}
                  {actorBatchResults.some((r) => r.unnamed && !r.done) ? <p className="llm-settings-help" data-batch-unnamed style={{ margin: 0 }}>ファイル名から表情が分からない絵は、選んだ表情の順に割り当てました。絵と合っているか確かめ、違うときは選び直してください（入れ替わります）。</p> : null}
                  <div className="byobu-card-grid">
                    {actorBatchResults.map((item) => (
                      <div key={`${item.actorId}:${item.key}`} className="byobu-board-card" style={{ padding: 8, gap: 6 }}>
                        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>
                          <input
                            type="checkbox"
                            data-batch-pick
                            disabled={savingBatch || takingBatch}
                            checked={item.selected}
                            onChange={(e) =>
                              setBatchResults((prev) =>
                                prev.map((x) =>
                                  x.actorId === item.actorId && x.key === item.key ? { ...x, selected: e.target.checked } : x,
                                ),
                              )
                            }
                          />
                          <span>{item.labelJa}（{item.key}）</span>
                        </label>
                        {item.cut ? <div data-batch-cut style={{ height: 190, overflow: 'clip', position: 'relative' }}><img src={item.previewUrl} alt={item.labelJa} style={nearTo(item.cut)} /></div>
                          : <img src={item.previewUrl} alt={item.labelJa} style={{ width: '100%', height: 150, objectFit: 'contain' }} />}
                        <select className="llm-settings-select" aria-label="この画像の表情" data-batch-key={item.key} disabled={savingBatch || takingBatch} value={item.key} onChange={(e) => {
                          const key = e.target.value, name = (k: string) => EXPRESSION_PRESETS.find((x) => x.key === k)?.labelJa ?? k;
                          // The one that had it takes the other in exchange.
                          setBatchResults((prev) => prev.map((x) => x.actorId !== item.actorId ? x : x.key === item.key ? { ...x, key, labelJa: name(key) } : x.key === key ? { ...x, key: item.key, labelJa: name(item.key) } : x));
                        }}>
                          {EXPRESSION_PRESETS.some((x) => x.key === item.key) ? null : <option value={item.key} data-i18n-ignore>{item.key}</option>}
                          {EXPRESSION_PRESETS.map((x) => <option key={x.key} value={x.key}>{x.labelJa}</option>)}
                        </select>
                        {item.partOf ? <small data-batch-part title={item.partOf}>立ち絵に重ねる顔の差分</small> : null}
                        {item.partOf && cutsFace(item.partOf) ? <label style={{ fontSize: 12 }}><input type="checkbox" data-batch-ready disabled={retuning || savingBatch || takingBatch} checked={!!item.ready} onChange={(e) => { const ready = e.target.checked; setBatchResults((prev) => prev.map((x) => (x.previewUrl === item.previewUrl ? { ...x, ready } : x))); }} /> <span>切り抜き済み（そのまま使う）</span></label> : null}
                        {item.less && !item.empty ? <small data-batch-less>小さな絵の3割以上が、切り抜きで消えます。仕上げ済みの絵なら「切り抜き済み」を選んでください。</small> : null}
                        {item.empty ? <small className="llm-settings-error" data-batch-empty>切り抜く範囲に絵がありません。</small> : null}
                        {item.fits ? <label style={{ fontSize: 12 }}><input type="checkbox" data-batch-lay disabled={retuning || savingBatch || takingBatch} checked={!!item.partOf} onChange={(e) => { const on = e.target.checked ? item.fits : undefined; void refitBatch((r) => (r.previewUrl === item.previewUrl ? on : null)); }} /> 立ち絵に重ねる</label> : null}
                        <button
                          type="button"
                          className="llm-settings-btn"
                          style={{ marginTop: 4, width: '100%', fontSize: 11, padding: '3px 6px' }}
                          disabled={retuning || savingBatch || takingBatch}
                          onClick={async () => {
                            let blob = item.processedBlob, empty = item.empty;
                            if (faceStale.includes(item)) try { const made = await fitBatchImage(item.rawBlob, item.partOf, item.ready); URL.revokeObjectURL(made.previewUrl); blob = made.processedBlob; empty = made.empty; } catch (e) { setErrorMsg(e instanceof Error ? e.message : '画像を準備できませんでした。'); return; }
                            if (empty) { setErrorMsg('切り抜く範囲に絵がありません。'); return; }
                            const ext = extFromMime(blob.type, 'png');
                            const slug = item.partOf ? facePartName(item.partOf, item.key, ext) : `${sanitizeSlug(item.actorId || 'actor')}_standing_${sanitizeSlug(item.key)}.${ext}`;
                            triggerBlobDownload(blob, slug);
                          }}
                        >
                          ⬇ 保存
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })()}
          </div>
        ) : null}

        {tab === 'providers' ? (
          <div className="llm-settings-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="llm-settings-grid">
              <label className="llm-settings-field">
                <span>プリセット名</span>
                <input
                  type="text"
                  className="llm-settings-input"
                  value={nameDraft}
                  onChange={(e) => {
                    const v = e.target.value;
                    setNameDraft(v);
                    if (v.trim()) patchActivePreset({ name: v });
                  }}
                  onBlur={() => {
                    const trimmed = nameDraft.trim() || activePreset.id;
                    setNameDraft(trimmed);
                    patchActivePreset({ name: trimmed });
                  }}
                />
              </label>
              <label className="llm-settings-field">
                <span>プロバイダ種別</span>
                <select
                  className="llm-settings-select"
                  value={activePreset.provider}
                  onChange={(e) => {
                    const nextProvider = e.target.value as ImageGenProviderKind;
                    if (
                      nextProvider === 'comfyui' &&
                      (!baseUrlDraft.trim() || baseUrlDraft.trim() === 'http://127.0.0.1:7860')
                    ) {
                      setBaseUrlDraft(COMFY_URL);
                      patchActivePreset({ provider: nextProvider, baseUrl: COMFY_URL });
                    } else if (nextProvider === 'novelai' && !baseUrlDraft.trim()) {
                      setBaseUrlDraft(NAI_URL);
                      setModelDraft(modelDraft.trim() || 'nai-diffusion-4-5-full');
                      patchActivePreset({
                        provider: nextProvider,
                        baseUrl: NAI_URL,
                        model: modelDraft.trim() || 'nai-diffusion-4-5-full',
                      });
                    } else {
                      patchActivePreset({ provider: nextProvider });
                    }
                  }}
                >
                  <option value="gemini">Gemini Native (Nano Banana 3 / Gemini Image)</option>
                  <option value="openai">OpenAI 互換 (/images/generations)</option>
                  <option value="novelai">{'NovelAI Diffusion'}</option>
                  <option value="sdwebui">ローカル Forge / A1111 WebUI</option>
                  <option value="comfyui">ローカル ComfyUI (/prompt API)</option>
                  <option value="external">外部生成アシスタント (Nano Banana 3 / Muse Web版)</option>
                </select>
              </label>
            </div>

            {activePreset.provider !== 'external' ? (
              <>
                <div className="llm-settings-grid">
                  <label className="llm-settings-field">
                    <span>エンドポイント URL</span>
                    <input
                      type="text"
                      className="llm-settings-input"
                      data-imggen-base-url
                      placeholder={
                        activePreset.provider === 'comfyui'
                          ? COMFY_URL
                          : activePreset.provider === 'novelai'
                            ? NAI_URL
                            : 'https://generativelanguage.googleapis.com/v1beta'
                      }
                      value={baseUrlDraft}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setBaseUrlDraft(raw);
                        const trimmed = raw.trim().replace(/\/+$/, '');
                        const ok =
                          !trimmed ||
                          (activePreset.provider === 'comfyui' || activePreset.provider === 'novelai'
                            ? isValidImageGenEndpoint(trimmed)
                            : isValidHttpUrl(trimmed));
                        if (ok) patchActivePreset({ baseUrl: trimmed });
                      }}
                      onBlur={() => {
                        const trimmed = baseUrlDraft.trim().replace(/\/+$/, '');
                        const ok =
                          !trimmed ||
                          (activePreset.provider === 'comfyui' || activePreset.provider === 'novelai'
                            ? isValidImageGenEndpoint(trimmed)
                            : isValidHttpUrl(trimmed));
                        if (ok) {
                          patchActivePreset({ baseUrl: trimmed });
                          setBaseUrlDraft(trimmed);
                        }
                      }}
                    />
                    {baseUrlInvalid ? (
                      <span className="llm-settings-error" style={{ marginTop: 4 }}>
                        URL「{baseUrlDraft}」の形式が無効です（{activePreset.provider === 'comfyui' ? '/comfy または ' : activePreset.provider === 'novelai' ? '/nai または ' : ''}http://・https:// から入力してください）。
                      </span>
                    ) : null}
                  </label>
                  <label className="llm-settings-field">
                    <span>モデル名</span>
                    <input
                      type="text"
                      className="llm-settings-input"
                      placeholder={
                        activePreset.provider === 'sdwebui'
                          ? '空欄でWebUI選択中モデル（klein含む場合は steps:4 / cfg:1）'
                          : activePreset.provider === 'comfyui'
                            ? 'ワークフローJSON内で指定（任意メモ）'
                            : activePreset.provider === 'novelai'
                              ? 'nai-diffusion-5-full / nai-diffusion-4-5-full / nai-diffusion-4-full / nai-diffusion-3'
                              : 'gemini-2.5-flash-image-preview / gpt-image-1'
                      }
                      value={modelDraft}
                      onChange={(e) => {
                        const v = e.target.value;
                        setModelDraft(v);
                        patchActivePreset({ model: v });
                      }}
                      onBlur={() => {
                        const trimmed = modelDraft.trim();
                        setModelDraft(trimmed);
                        patchActivePreset({ model: trimmed });
                      }}
                    />
                  </label>
                </div>

                {activePreset.provider === 'comfyui' ? (
                  <><label className="llm-settings-field">
                    <span>ComfyUI API形式ワークフロー (JSON)</span>
                    <textarea
                      className="llm-settings-textarea"
                      data-imggen-comfy-workflow
                      rows={8}
                      placeholder='{"3": {"class_type": "KSampler", "inputs": {"seed": {{seed}}, ...}}, "6": {"class_type": "CLIPTextEncode", "inputs": {"text": "{{prompt}}"}}}'
                      value={activePreset.workflowJson ?? ''}
                      onChange={(e) => patchActivePreset({ workflowJson: e.target.value })}
                      style={{ fontFamily: 'monospace', fontSize: 12 }}
                    />
                    <span className="llm-settings-help">
                      送信時に <code>{'{{prompt}}'}</code> <code>{'{{negative}}'}</code> <code>{'{{width}}'}</code>{' '}
                      <code>{'{{height}}'}</code> <code>{'{{seed}}'}</code>（img2img 時は <code>{'{{image}}'}</code>）を自動置換します。
                    </span>
                  </label>
                  <ComfyHelp /></>
                ) : null}

                <div className="llm-settings-field">
                  <span>
                    API キー（暗号化保管庫に安全保存・{vaultLocked ? '保管庫ロック中' : hasSavedKey ? '登録済み' : '未登録'}）
                  </span>
                  {vaultLocked ? (
                    <p className="llm-settings-help" style={{ margin: '2px 0 4px' }}>
                      🔒 暗号化保管庫がロック中です。LLM 設定からロック解除すると、保存済みの画像生成 API キーも復元されます。
                    </p>
                  ) : null}
                  <div className="llm-settings-row">
                    <input
                      type="password"
                      className="llm-settings-input"
                      data-imggen-api-key
                      disabled={vaultLocked}
                      placeholder={
                        vaultLocked
                          ? '先に LLM 設定でロックを解除してください'
                          : hasSavedKey
                            ? '変更する場合のみ新しいキーを入力'
                            : 'API キーを入力'
                      }
                      value={apiKeyDraft}
                      onChange={(e) => setApiKeyDraft(e.target.value)}
                    />
                    <button
                      type="button"
                      className="llm-settings-btn llm-settings-btn--primary"
                      disabled={vaultLocked || baseUrlInvalid}
                      onClick={() => {
                        if (vaultLocked || baseUrlInvalid || !apiKeyDraft.trim()) return;
                        setSessionSecret(imageGenSecretId(activePreset.id), apiKeyDraft.trim(), activePreset.baseUrl);
                        setApiKeyDraft('');
                        setSecretTick((t) => t + 1);
                        setStatusMsg('API キーを保管庫へ登録しました（永続暗号化は LLM設定の保管庫設定と共通です）。');
                      }}
                    >
                      キー登録
                    </button>
                    {hasSavedKey ? (
                      <button
                        type="button"
                        className="llm-settings-btn llm-settings-btn--danger"
                        disabled={vaultLocked}
                        onClick={() => {
                          if (vaultLocked) return;
                          deleteSecret(imageGenSecretId(activePreset.id));
                          setSecretTick((t) => t + 1);
                          setStatusMsg('API キーを削除しました。');
                        }}
                      >
                        削除
                      </button>
                    ) : null}
                  </div>
                </div>
              </>
            ) : (
              <p className="llm-settings-help">
                外部生成アシスタントモードでは API キーは不要です。プロンプトをコピーして Muse / Web 版 ChatGPT・Gemini 等で生成し、画像をそのまま取り込めます。
              </p>
            )}

            <label className="llm-settings-field">
              <span>既定の画風プロンプト</span>
              <input
                type="text"
                className="llm-settings-input"
                value={stylePromptDraft}
                onChange={(e) => {
                  const v = e.target.value;
                  setStylePromptDraft(v);
                  patchActivePreset({ defaultStylePrompt: v });
                }}
                onBlur={() => {
                  const trimmed = stylePromptDraft.trim();
                  setStylePromptDraft(trimmed);
                  patchActivePreset({ defaultStylePrompt: trimmed });
                }}
              />
            </label>
          </div>
        ) : null}
      </div>
    </FloatingPane>
  );
};

export default ImageGenModal;
