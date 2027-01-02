import {assetFallbacks} from '../adapters/fuf/assets';
import { successorName } from '../core/faceParts';
import {hasLegacyFufState, isLegacyFufCompat} from '../adapters/fuf/compat';
import {summary} from '../core/protect';
import { forgetUnsaved, loreOwner, memoryOwner, regexOwner, saveItem, savePromptEdits, trackPromptWrite, type ItemChange } from '../core/promptEdits';
import {addMissingAliases} from '../core/aliasMaterials';
import {uuid} from '../core/stable';
import {nativeIssue,nativeVars} from '../core/native';
import { create } from 'zustand';
import Dexie from 'dexie';
import { sameBytes } from '../core/sameBytes';
import { db, forTheSameWork } from '../db/database';
import { assetResolver } from '../core/assetResolver';
import { parseChatLogFile } from '../core/logImporter';
import {clearAssetMeta, pruneAssetMeta} from '../core/assetMeta';
import {startMaterials, withMeta} from '../core/assetTrash';
import { canDeleteAsset, imageMimeFromBytes } from '../core/assetTrashModel';
import { audioMimeFromBytes, videoContainerFromBytes } from '../core/audioMime';
import type {
  BackupExportResult,
  BackupKind,
  ExportOptions,
  OpenedBackup,
  RestoreOptions,
  RestoreResult,
} from '../core/backup';
import {loadBackupModule, loadCharxParserModule, loadProjectModule} from '../components/lazyFeatures';
import { formatLazyError } from '../core/lazyLoad';
import { normalizePrefs } from '../core/projectFormat';
import { loadTtsProvidersConfigForPrefs, runtimePatchFromTtsConfig } from '../core/ttsProviders';
import { ttsClient, defaultEndpointUrl, type Take, type DuplicateLineAudioUpdate } from '../core/ttsClient';
import {
  planLineDuplicate,
  normalizeDuplicateOptions,
  shiftLineIndex,
  type DuplicateOptions,
  type DuplicateScriptPlan,
} from '../core/duplicateLine';
import { planStructure, offstageSpeakerWarnings, type StructureOp } from '../core/structurePlan';
import {
  STRUCTURE_HISTORY_LIMIT,
  pickStructureRows,
  planReplaceStructureRows,
  planStructureAudioRows,
  remapStructureCursor,
  sameStructureAudioSnapshot,
  snapshotStructureAudio,
  structureRowsEqual,
  validateLiveAudioAgainstRows,
  validateStructureAudioRows,
  type StructureAudioRow,
  type StructureChange,
} from '../core/structureAudio';
import {
  StructureHistory,
  inferStructureChange,
  type StructureCursorState,
} from '../core/structureHistory';
import { archiveDeletedLine, claimBackdropCue, restoreDeletedLine } from '../core/lineTrash';
import { EPISODE_VOICE, episodeVoices, sameEpisode, withEpisode, workEpisodes, type Episode, type EpisodePlace } from '../core/episodes';
import {
  planScriptTextSave,
  sameValue,
  stalePlaybackLines,
  type ScriptTextSavePlan,
} from '../core/scriptPersist.ts';
import {
  applySpeakerChange,
  type SpeakerDecision,
} from '../core/speakerEdit.ts';
import { CHANGED_ELSEWHERE, chosenOf, inTurn, LEFT_UNSTORED, NOT_STORED, canTellOfWipe, leaveRoom, noteSharedSettingsWipe, onLeaving, settingsKept, sharedSetting, takeLeft, unstored } from '../core/browserLocalStorage.ts';
import { stillTheWork, workFileGuard, WorkMoved } from '../core/settingsImportText.ts';
import { showsWorks } from '../db/sameWork.ts';
import { asrSetting, imageGenSetting, sfxGenSetting } from '../core/studioSettings.ts';
import { axesOnly, describeWorn, renameWorn, wornIn, wornMappingsMatch,
  applyLook,
  type Look,
  type LookScope,
  OUTFIT_KEYS,
} from '../core/appearance.ts';
import { planCastCue, validateChronology, type CastCue, type CastTiming } from '../core/castCue.ts';
import { outfitRenames, planAddActor, planUpdateActor, assertSceneOutfits, renameOutfitsInScenes, renameOutfitsOn, planSetBackground, planUpdateNarratorVoice, STAGE_SLOTS, type CastActorInput } from '../core/castManager';
import {
  CAST_ARCHIVE_EXTENSION_KEY,
  collectReservedCastActorIds,
  planArchiveDeletedActor,
  planRestoreCastArchiveEntry,
} from '../core/castArchive';
import { planWorldSave } from '../core/worldSave';
import { buildNewWorkCard, type NewWorkInput } from '../core/newWork';
import { planTranslationCopy, translationCopyFileName, translationCopyTitle } from '../core/translationCopy';
import { ensureLineIds, scriptEditIssue, setDetachedTakeId, setLineInfoOnly } from '../core/scriptEdit.ts';
import {
  clearAllTakeDraftConsent,
  planTakeDraftDelete,
  planTakeDraftSave,
  pruneTakeDraftConsent,
  setTakeDraftConsent,
  takeDraftError,
  type TakeDraft,
  type TakeDraftSavePlan,
  type TakeDraftSnapshot,
} from '../core/takeDraft';
import { useScriptNav } from './scriptNav';
import { useSoundNav } from './soundNav';
import { useDirectionNav } from './directionNav';
import { applyThemeToDocument } from '../core/themes';
import {
  clampCropX,
  getEffectiveCropX,
  mergeVars,
  nonEmpty,
  normalizeCropKey,
} from '../core/varParser';
import type {
  FufVars,
  MobileDrawerMode,
  OverlayMode,
  SceneSelection,
  ThemeName,
  UiPrefs,
  ViewMode,
} from '../types/fuf';
import type { CartridgeRecord, ChatMessage, SessionRecord } from '../types/storage';
import type { StCardImportOptions, StOpeningMode, StCardImportPreview } from '../core/stCards';
import type { SyncVisualState } from '../types/scenes';
import {
  destroyEncryptedVault,
  getSecret,
  hasEncryptedVault,
  initVaultState,
  isVaultUnlocked,
  normalizeOrigin,
} from '../core/secretVault';
import {
  applyTypographyCss,
  clearLlmConfig,
  clearTypographyPrefs,
  DEFAULT_TYPOGRAPHY,
  defaultLlmConfig, holdLlmConfig, readLlmConfigBy, LLM_CONFIG_STORAGE_KEY, parseLlmConfig, TYPOGRAPHY_STORAGE_KEY,
  loadLlmConfig,
  loadTypography,
  saveLlmConfig,
  saveTypography,
  type LlmConfig,
  type TypographyPrefs,
} from '../core/llmConfig';
import { checkedChatEndpoint, sendChatCompletion } from '../core/llmClient';
import {
  parseChatReply,
  stripOuterDialogueBrackets,
  type ChatParsedLine,
  type ChatStageSnapshot,
} from '../core/chatStageParser';
import {
  clearPersonaState,
  defaultPersonaState, holdPersonas, PERSONA_STORAGE_KEY, parsePersonas,
  loadPersonaState,
  resolveUserIdentity,
  savePersonaState,
  type PersonaState,
} from '../core/persona';
import {
  applyRegexRules,
  clearGlobalRegexRules,
  extractWorkRegexRules,
  findInputRegexLengthError,
  loadGlobalRegexRules,
  saveGlobalRegexRules, REGEX_STORAGE_KEY,
  type RegexRule,
} from '../core/regexEngine';
import {
  clearGlobalLorebook,
  extractWorkLorebook,
  loadGlobalLorebook,
  saveGlobalLorebook, LOREBOOK_STORAGE_KEY,
  serializeWorkLorebookEntries,
  type LorebookEntry,
} from '../core/lorebook';
import { getWorkLore } from '../core/loreTransfer';
import { loreSignature } from '../core/workTerms';
import { buildPromptPipeline, cardPromptOf } from '../core/promptPipeline';
import { activeVariant, addVariant, carrySnapshot, joinContinuation, keptReply, removeMessage, rewindSession, rewriteMessage, sameConversation, withMessageIds } from '../core/chatEdit';
import { captureScriptContext, chatScript, type ChatScriptContext } from '../core/scriptContext';
import { sessionUpTo } from '../core/sessionReplay';
import { sceneIsSilent, useSceneVoice } from './sceneVoice';
import { chatVoiceKey, playChatLines, stopChatVoice, useChatVoice, voicedLines } from './chatVoice';
import { buildChatLog, chatLogFileName, uniqueChatTitle } from '../core/chatLog';
import { forgetStudio } from './studioDraft';
import {
  clearAllBoardAutoSendConsent,
  getBoardAutoSendConsent,
  pruneBoardAutoSendConsent,
  replayWorldStateWithManual,
  sanitizeByobuEngineManifest,
  sanitizeWorldManifest,
  setBoardAutoSendConsent,
  validateWorldSnapshotUpdates,
  type ByobuEngineManifest,
  type ByobuWorldManifest,
  type WorldManualEvent,
  extractWorldManifest,
  describeWorldState,
} from '../core/interactiveBoard';
import {
  trimBackdropEvents,
  findBoardBackdrop,
  planBackdropCue,
  resolveSessionBackdrop,
  carriedBackdropCue,
  backdropAt,
  type BackdropCue,
  type BackdropTiming,
  type SessionBackdrop,
  type SessionBackdropEvent,
} from '../core/backdrop';
import {
  mergeEngineManifests,
  type WorldMergeConflict,
} from '../core/worldManifestMerge';
import {
  applyJsonMergePatch,
  clearAllEngineExecConsent,
  deterministicRngSeed,
  getEngineConsentState,
  getEngineExecConsent,
  hashLuaSource,
  pruneEngineExecConsent,
  setEngineExecConsent,
  stripFufDisplayMarkers,
  type EngineCallResult,
  type EngineHookName,
  type EngineImageDecision,
  type EngineUiOverride,
  type FufHookName,
} from '../core/byobuEngineProtocol';
import { byobuEngineClient } from '../core/byobuEngineClient';
import { describeMotionNow, motionNowByActor, readMotionNow, type MotionNow } from '../core/motionNow';
import { clearImageGenConfig, IMAGE_GEN_CONFIG_STORAGE_KEY } from '../core/imageGenConfig';
import { clearSfxGenConfig, SFX_GEN_CONFIG_STORAGE_KEY } from '../core/sfxGenConfig';
import { t, translateString } from '../i18n/runtime';
import { ASR_CONFIG_STORAGE_KEY, clearAsrConfig } from '../core/asrConfig';
import {
  buildSummaryPromptMessages,
  clearMemoryConfig,
  DEFAULT_MEMORY_CONFIG,
  formatMemoryPromptBlock,
  getNextSummarySlice,
  loadMemoryConfig,
  normalizeSessionMemory,
  parseSummaryResponse,
  retrieveMemoryChunks,
  saveMemoryConfig, MEMORY_CONFIG_STORAGE_KEY,
  type MemoryChunk,
  type MemoryConfig,
  type SessionMemoryState,
} from '../core/longTermMemory';

initVaultState();
const raw = (text: string | null) => ({ getItem: () => text, setItem() {}, removeItem() {} });
/** Rules run by their number. One added here was meant to be the last, also behind those another tab has added meanwhile. */
const lastStaysLast = (rules: RegexRule[], theirs: RegexRule[], before: RegexRule[]): RegexRule[] => {
  const top = (list: RegexRule[]) => Math.max(0, ...list.map((r) => r.order)), was = top(before), there = new Set(theirs.map((r) => r.id));
  let last = top(theirs);
  return last <= was ? rules : rules.map((r) => (!there.has(r.id) && r.order > was ? { ...r, order: (last += 10) } : r));
};
const shared = {
  llm: sharedSetting(LLM_CONFIG_STORAGE_KEY, parseLlmConfig, (v, basis) => saveLlmConfig(v, undefined, basis), { tidy: chosenOf<LlmConfig>('presets', 'activePresetId', defaultLlmConfig), hold: holdLlmConfig }),
  persona: sharedSetting(PERSONA_STORAGE_KEY, parsePersonas, (v, basis) => savePersonaState(v, undefined, basis), { tidy: chosenOf<PersonaState>('personas', 'activePersonaId', defaultPersonaState), hold: holdPersonas }),
  lore: sharedSetting<LorebookEntry[]>(LOREBOOK_STORAGE_KEY, (text) => loadGlobalLorebook(raw(text)), (v) => saveGlobalLorebook(v)),
  regex: sharedSetting<RegexRule[]>(REGEX_STORAGE_KEY, (text) => loadGlobalRegexRules(raw(text)), (v) => saveGlobalRegexRules(v), { tidy: lastStaysLast }),
  memory: sharedSetting(MEMORY_CONFIG_STORAGE_KEY, (text) => loadMemoryConfig(raw(text)), (v) => saveMemoryConfig(v)),
  typography: sharedSetting<TypographyPrefs>(TYPOGRAPHY_STORAGE_KEY, (text) => loadTypography(raw(text)), (v) => saveTypography(v)),
};
const SETTING_KEYS = [TYPOGRAPHY_STORAGE_KEY, MEMORY_CONFIG_STORAGE_KEY, ASR_CONFIG_STORAGE_KEY, SFX_GEN_CONFIG_STORAGE_KEY, IMAGE_GEN_CONFIG_STORAGE_KEY, PERSONA_STORAGE_KEY, REGEX_STORAGE_KEY, LOREBOOK_STORAGE_KEY, LLM_CONFIG_STORAGE_KEY];
/** Everything is being deleted, and the page is left before that is through: then nothing is, neither the works nor the settings. */
let stopWipe: (() => void) | null = null;
let deletingAll = false;
/** False if the other tabs could not be told. */
function clearSettings(again = false): boolean {
  clearLlmConfig();
  clearTypographyPrefs();
  clearPersonaState();
  clearGlobalLorebook();
  clearGlobalRegexRules();
  clearMemoryConfig();
  try{clearImageGenConfig()}catch{}
  try{clearSfxGenConfig()}catch{}
  try{clearAsrConfig()}catch{}
  const told = noteSharedSettingsWipe(again); unstored.clear(); for (const one of [...Object.values(shared), imageGenSetting, sfxGenSetting, asrSetting]) one.accepted();
  return told;
}
onLeaving(() => { stopWipe?.(); });
// Deleted in another tab: what is being typed in the windows for the settings goes with them.
if (typeof window !== 'undefined') {
  window.addEventListener('byobu-settings-wiped', () => { useViewerStore.setState({ llmSettings: 0, imageGenOpen: false, sfxGenOpen: false, sceneGenOpen: false }); });
  window.addEventListener('byobu-settings-left', () => { useViewerStore.setState({ error: LEFT_UNSTORED }); });
}
/** What came of an edit once it was its turn. */
function settled<T>(setting: { listen: (f: (r: { value: T; mine: T; saved: boolean; merged: boolean }) => void) => void }, field: 'llmConfig' | 'personaState' | 'globalLorebook' | 'globalRegex' | 'memoryConfig' | 'typography'): void {
  setting.listen(({ value, mine, saved, merged }) => {
    if (field === 'typography' && value !== mine) applyTypographyCss(value as unknown as TypographyPrefs);
    if (field === 'llmConfig' && useViewerStore.getState().llmConfig.autoSpeak && !(value as unknown as LlmConfig).autoSpeak) stopAutoSpeakSequence();
    useViewerStore.setState((state) => ({ settingsWritten: state.settingsWritten + 1, ...(value !== mine ? { [field]: value } : {}),
      ...(!saved ? { error: NOT_STORED } : merged ? { error: CHANGED_ELSEWHERE } : {}), ...(merged ? { settingsMerged: { field, from: mine, to: value } } : {}) }));
    if (field === 'llmConfig' && typeof window !== 'undefined') window.dispatchEvent(new Event('byobu-llm-config'));
  });
}
const initialLlmConfig = loadLlmConfig();
const initialTypography = loadTypography();
const initialPersonaState = loadPersonaState();
const initialGlobalLorebook = loadGlobalLorebook();
const initialGlobalRegex = loadGlobalRegexRules();
const initialMemoryConfig = loadMemoryConfig();
applyTypographyCss(initialTypography);

let workMetaSaveQueue: Promise<void> = Promise.resolve();
/** The work as it is stored, within the transaction that changes it: not one that a backup has put there since this tab opened it. */
async function freshWork(workId: string): Promise<CartridgeRecord | undefined> {
  const fresh = await db.cartridges.get(workId), shown = useViewerStore.getState().activeCartridge;
  if (shown?.id === workId) stillTheWork(shown, fresh);
  return fresh;
}
function enqueueWorkMetaSave(task: () => Promise<void>): Promise<void> {
  const next = workMetaSaveQueue.then(task, task);
  workMetaSaveQueue = next.catch(() => {});
  return next;
}

type LoreTranslationUpdate = { index: number; content: string; keys: string[] };

type RawLoreAccess = {
  length: number;
  get: (index: number) => any;
  set: (index: number, value: any) => void;
};

const RAW_LORE_DANGEROUS_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

function rawLoreKeys(container: Record<string, any>): string[] {
  return Object.keys(container).filter((key) => !RAW_LORE_DANGEROUS_KEYS.has(key));
}

function buildRawLoreAccess(list: any[], assign: (listIndex: number, value: any) => void): RawLoreAccess {
  const indices: number[] = [];
  const values: any[] = [];
  list.forEach((value, listIndex) => {
    if (value && typeof value === 'object') {
      indices.push(listIndex);
      values.push(value);
    }
  });
  return {
    length: values.length,
    get: (index) => values[index],
    set: (index, value) => {
      values[index] = value;
      assign(indices[index], value);
    },
  };
}

function embeddedRawLoreList(card: any): any[] | null {
  const candidates = [
    card?.data?.character_book,
    card?.data?.characterBook,
    card?.character_book,
    card?.characterBook,
  ];
  for (const book of candidates) {
    if (book == null) continue;
    if (Array.isArray(book)) return book;
    if (typeof book !== 'object') continue;
    if (Object.hasOwn(book, 'entries')) {
      const entries = book.entries;
      if (Array.isArray(entries)) return entries;
      if (entries && typeof entries === 'object') {
        return rawLoreKeys(entries).map((key) => entries[key]);
      }
    } else if (
      Object.hasOwn(book, 'content')
      || Object.hasOwn(book, 'keys')
      || Object.hasOwn(book, 'key')
      || Object.hasOwn(book, 'uid')
    ) {
      return [book];
    }
  }
  return null;
}

function rawLoreAccessForCard(card: any): { access: RawLoreAccess | null; usedEmbeddedList: any[] | null } {
  const isolated = card?.data?.extensions?.byobuLore;
  if (isolated !== undefined) {
    let rawList: any = null;
    let assign: ((listIndex: number, value: any) => void) | null = null;
    if (Array.isArray(isolated)) {
      rawList = isolated;
      assign = (listIndex, value) => { isolated[listIndex] = value; };
    } else if (isolated && typeof isolated === 'object') {
      const container = Object.hasOwn(isolated, 'entries') && !Object.hasOwn(isolated, 'content')
        ? isolated.entries
        : isolated;
      if (Array.isArray(container)) {
        rawList = container;
        assign = (listIndex, value) => { container[listIndex] = value; };
      } else if (container && typeof container === 'object' && !Array.isArray(container)) {
        const keys = rawLoreKeys(container);
        rawList = keys.map((key) => container[key]);
        assign = (listIndex, value) => { container[keys[listIndex]] = value; };
      }
    }
    if (Array.isArray(rawList) && assign) {
      return { access: buildRawLoreAccess(rawList, assign), usedEmbeddedList: null };
    }
    return { access: null, usedEmbeddedList: null };
  }
  const embedded = embeddedRawLoreList(card);
  if (!embedded) return { access: null, usedEmbeddedList: null };
  return {
    access: buildRawLoreAccess(embedded, (listIndex, value) => { embedded[listIndex] = value; }),
    usedEmbeddedList: embedded,
  };
}

function addLoreKeysToEntry(entry: any, keys: ReadonlyArray<string>): any {
  const next = structuredClone(entry);
  const additions: string[] = [];
  const seenAdditions = new Set<string>();
  for (const rawKey of keys) {
    const key = rawKey.trim();
    if (!key || seenAdditions.has(key)) continue;
    seenAdditions.add(key);
    additions.push(key);
  }
  const arrayField = ['keys', 'key', 'keywords'].find((field) => Array.isArray(next[field]));
  if (arrayField) {
    const original = next[arrayField] as any[];
    const seen = new Set(
      original
        .filter((value) => typeof value === 'string')
        .map((value) => (value as string).trim())
        .filter(Boolean),
    );
    const merged = [...original];
    for (const key of additions) {
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(key);
    }
    next[arrayField] = merged;
    return next;
  }
  const merged: string[] = typeof next.key === 'string'
    ? (next.key as string).split(/[,、\n]/).map((key: string) => key.trim()).filter(Boolean)
    : [];
  const seen = new Set<string>(merged);
  for (const key of additions) {
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(key);
  }
  next.keys = merged;
  return next;
}

function applyLoreTranslationUpdates(card: any, updates: ReadonlyArray<LoreTranslationUpdate>): any {
  const nextCard = structuredClone(card);
  if (!nextCard.data || typeof nextCard.data !== 'object') nextCard.data = {};
  if (!nextCard.data.extensions || typeof nextCard.data.extensions !== 'object' || Array.isArray(nextCard.data.extensions)) {
    nextCard.data.extensions = {};
  }
  const extensions = nextCard.data.extensions;
  const { access, usedEmbeddedList } = rawLoreAccessForCard(nextCard);
  if (!access) {
    if (updates.length === 0) return nextCard;
    throw Error('ロアの行番号が不正です。');
  }
  for (const update of updates) {
    const current = access.get(update.index);
    if (!current || typeof current !== 'object') throw Error('ロアの行番号が不正です。');
    const updated = addLoreKeysToEntry(current, update.keys);
    updated.content = update.content;
    access.set(update.index, updated);
  }
  if (usedEmbeddedList) extensions.byobuLore = usedEmbeddedList;
  return nextCard;
}

let activeChatAbort: AbortController | null = null;
let activeChatTimer: ReturnType<typeof setInterval> | null = null;
let activeChatSeq = 0;

/** Counts every time an open chat was left: closed, or another chat or work opened. */
let chatLeaves = 0;
/** Counts board items drafted; the last one decides which backdrop is announced. */
let boardDrafts = 0;
/** Counts every time the chat view was closed or the work left; what was typed before stays behind. */
let chatCloses = 0;
// A button result belongs to the selected candidate at the time it was pressed,
// including a switch away and back before the worker answers.
let motionTargetEpoch = 0;
/** Counts every time another chat was asked for; a message that then fails stays behind. */
let chatSwitches = 0;
const chatSwitchListeners = new Set<() => void>();
/** Told when another chat is asked for, but not when the open one gets its id with the first message. */
export function onChatSwitch(listener: () => void): void {
  chatSwitchListeners.add(listener);
}
/**
 * Taken once the chat has been left for something that is still to be written. True from the moment
 * the reader has gone to another chat, or asked for a reply in the one on screen: then only the list
 * of chats is brought up to date, and what is on screen stays.
 */
const goneOn = (): (() => boolean) => {
  const seq = activeChatSeq, switches = chatSwitches;
  return () => seq !== activeChatSeq || switches !== chatSwitches;
};
/** What the reader has kept from the chats of the work that was read last. */
let readMemories: { workId: string; rows: SessionRecord[] } = { workId: '', rows: [] };
/**
 * The chats of a work, newest first. Read again when the list has been changed meanwhile: one that
 * comes late must not take a chat away that has been made since, or bring one back.
 */
async function readChats(workId: string): Promise<SessionRecord[]> {
  for (;;) {
    const before = useViewerStore.getState().sessions;
    const all = await db.sessions.where('cartridgeId').equals(workId).reverse().sortBy('updatedAt');
    const rows = all.filter((s) => s.kind !== 'memory');
    const { sessions, activeCartridge } = useViewerStore.getState();
    readMemories = { workId, rows: all.filter((s) => s.kind === 'memory') };
    if (activeCartridge?.id !== workId) return rows;
    // Shown at once: until whoever asked can do it, another reading might come to an end in between.
    if (sessions === before) { useViewerStore.setState({ sessions: rows, memories: readMemories.rows }); return rows; }
  }
}
function switchChat(): void {
  chatSwitches++;
  for (const listener of chatSwitchListeners) listener();
}
/**
 * The write of a message on its way. Whatever continues the same chat waits for it:
 * until then the chat may have no id, and what is on screen is not what is stored.
 */
let messageSaving: Promise<void> = Promise.resolve();
/** By chat: what is still at work in one that was left does not hold up another, but does if the reader comes back. */
const chatLocks = new Map<string, Promise<void>>();
const openChatKey = (): string => {
  const { activeSession, activeCartridge } = useViewerStore.getState();
  return activeSession?.id ?? `new:${activeCartridge?.id ?? ''}`;
};
/**
 * Whatever changes a chat holds it from reading it until the change is on screen, a script
 * that works on a reply included. One after another, none works from what another has just
 * replaced. Returns the release; nothing that itself waits for the chat may run inside.
 */
async function holdChat(key = openChatKey()): Promise<() => void> {
  const before = chatLocks.get(key);
  let open = () => {};
  const mine = new Promise<void>((resolve) => { open = resolve; });
  chatLocks.set(key, mine);
  await before;
  return () => {
    if (chatLocks.get(key) === mine) chatLocks.delete(key);
    open();
  };
}
async function withChat<T>(task: () => Promise<T>, key = openChatKey()): Promise<T> {
  const release = await holdChat(key);
  try { return await task(); } finally { release(); }
}
/**
 * Changes the reader has asked for and that are not done yet. What is sent afterwards waits for
 * them: it must not go out with a message that was already deleted on screen, nor cancel that.
 */
const chatChanges = new Map<Promise<unknown>, string>();
/** A change comes to null when it could not be made. */
function changing<T>(change: Promise<T>, key = openChatKey()): Promise<T> {
  chatChanges.set(change, key);
  const done = () => { chatChanges.delete(change); };
  change.then(done, done);
  return change;
}
/** False when one of them could not be made: the chat is not what the reader takes it for. */
const changesDone = async (key = openChatKey()): Promise<boolean> =>
  (await Promise.allSettled([...chatChanges].filter(([, k]) => k === key).map(([change]) => change))).every((r) => r.status === 'fulfilled' && r.value !== null);

function stopActiveChatGeneration(leaving = true): void {
  if (leaving) chatLeaves++;
  activeChatSeq++;
  if (activeChatTimer) {
    clearInterval(activeChatTimer);
    activeChatTimer = null;
  }
  if (activeChatAbort) {
    activeChatAbort.abort();
    activeChatAbort = null;
  }
  // Whoever leaves may still fail to get anywhere else; nothing is being written here any more.
  if (leaving && useViewerStore.getState().chatGenerating) useViewerStore.setState({ chatGenerating: false, chatStreamingText: '' });
}

export type ChatTurn = { seq: number; ac: AbortController; done: () => void };
/**
 * The turn to ask the AI. It is taken before anything is waited for: meanwhile nothing else can
 * be asked or changed, and the reader can stop it.
 */
function takeChatTurn(more: { chatMode?: true } = {}): ChatTurn {
  stopActiveChatGeneration(false);
  const seq = ++activeChatSeq, ac = new AbortController(), startedAt = Date.now();
  activeChatAbort = ac;
  activeChatTimer = setInterval(() => {
    if (seq === activeChatSeq) useViewerStore.setState({ chatElapsedMs: Date.now() - startedAt });
  }, 100);
  useViewerStore.setState({ ...more, chatGenerating: true, chatStreamingText: '', chatElapsedMs: 0, error: null });
  return { seq, ac, done: () => {
    if (seq !== activeChatSeq) return;
    if (activeChatTimer) clearInterval(activeChatTimer);
    activeChatTimer = null;
    if (activeChatAbort === ac) activeChatAbort = null;
    useViewerStore.setState({ chatGenerating: false, chatStreamingText: '' });
  } };
}

let activeMemoryAbort: AbortController | null = null;
let activeMemorySeq = 0;

function stopActiveMemorySummarization(resetFlag = true): void {
  activeMemorySeq++;
  if (activeMemoryAbort) {
    activeMemoryAbort.abort();
    activeMemoryAbort = null;
  }
  if (resetFlag) {
    try {
      if (useViewerStore.getState().memorySummarizing) {
        useViewerStore.setState({ memorySummarizing: false });
      }
    } catch {
      // ignore during store initialization
    }
  }
}

function extractEngineOptionIds(ui: EngineUiOverride | null | undefined): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (!ui?.axes?.length) return out;
  for (const ax of ui.axes) {
    if (!ax || typeof ax.id !== 'string' || !ax.id || ax.visible === false) continue;
    if (!Array.isArray(ax.options) || ax.options.length === 0) continue;
    const ids = ax.options
      .map((o) => (o && typeof o.id === 'string' ? o.id : ''))
      .filter((id) => !!id);
    if (ids.length > 0) out[ax.id] = ids;
  }
  return out;
}

function mergeEngineOptionIds(
  prev: Record<string, string[]> | undefined,
  next: Record<string, string[]>,
): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [k, list] of Object.entries(prev ?? {})) {
    if (Array.isArray(list) && list.length > 0) out[k] = Array.from(new Set(list)).slice(0, 64);
  }
  for (const [k, list] of Object.entries(next)) {
    if (!Array.isArray(list) || list.length === 0) continue;
    out[k] = Array.from(new Set([...(out[k] ?? []), ...list])).slice(0, 64);
  }
  const keys = Object.keys(out);
  if (keys.length > 32) {
    const trimmed: Record<string, string[]> = {};
    for (const k of keys.slice(-32)) trimmed[k] = out[k];
    return trimmed;
  }
  return out;
}

function persistSessionEngineOptionIds(
  sessionId: string,
  cartridgeId: string,
  engineOptionIds: Record<string, string[]>,
) {
  void db
    .transaction('rw', db.sessions, async () => {
      const fresh = await db.sessions.get(sessionId);
      if (!fresh || fresh.cartridgeId !== cartridgeId) return;
      const merged = mergeEngineOptionIds(fresh.engineOptionIds, engineOptionIds);
      await db.sessions.put({ ...fresh, engineOptionIds: merged, updatedAt: Date.now() });
    })
    .catch(() => {
      // Best-effort persistence
    });
}

export type PendingBackdrop = {
  workId: string;
  sessionId: string | null;
  boardId: string;
  itemId: string;
  label: string;
  /** Pin to move to; like the picture, it changes only when the message is sent. */
  locationId?: string;
  /** The pin has no picture of its own: only the place changes. */
  placeOnly?: boolean;
};

/** The pending change, only while the work and chat it was made for are open. */
export function currentPendingBackdrop(state: {
  pendingBackdrop: PendingBackdrop | null;
  activeCartridge: CartridgeRecord | null;
  activeSession: SessionRecord | null;
}): PendingBackdrop | null {
  const p = state.pendingBackdrop;
  return p && p.workId === state.activeCartridge?.id && p.sessionId === (state.activeSession?.id ?? null) ? p : null;
}

/** Re-read a board rule from the saved work, and refuse an image that is not there. */
async function confirmedBackdrop(
  workId: string,
  item: { boardId: string; itemId: string },
): Promise<SessionBackdrop> {
  const work = await db.cartridges.get(workId);
  if (!work) throw Error('作品が見つかりません。');
  const rule = findBoardBackdrop(extractWorldManifest(work.card), item.boardId, item.itemId);
  if (!rule) throw Error('この項目の舞台背景は変更または解除されています。');
  if (rule.cue.op === 'show') {
    const asset = await db.assets.get([workId, rule.cue.asset]);
    if (!asset?.mime.startsWith('image/')) throw Error(t('背景の画像「{0}」が見つかりません。', [rule.cue.asset]));
  }
  return {
    cue: rule.cue,
    boardId: item.boardId,
    itemId: item.itemId,
    ...(rule.isPin ? { locationId: item.itemId } : {}),
  };
}

function replaySessionWorld(rawWorld: unknown, session: SessionRecord | null | undefined) {
  return replayWorldStateWithManual(
    rawWorld,
    session?.messages ?? [],
    session?.worldManualEvents,
    {
      ...(session?.engineOptionIds ? { extraOptions: session.engineOptionIds } : {}),
      backdropEvents: session?.backdropEvents,
    },
  );
}

/** What of it is not as it was. */
const onlyHere = <T,>(now: Record<string, T>, was: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(now).filter(([k, v]) => was[k] !== v));

function appendWorldManualEvent(
  events: ReadonlyArray<WorldManualEvent> | undefined,
  atMessageId: string | null,
  axesPatch: Record<string, string>,
): WorldManualEvent[] {
  const entries = Object.entries(axesPatch).filter(([k, v]) => !!k && !!v);
  const base = Array.isArray(events) ? events.slice() : [];
  if (entries.length === 0) return base;
  const now = Date.now();
  const patchObj = Object.fromEntries(entries);
  const last = base[base.length - 1];
  if (last && (last.atMessageId ?? null) === atMessageId) {
    base[base.length - 1] = {
      atMessageId,
      axes: { ...last.axes, ...patchObj },
      createdAt: now,
    };
  } else {
    base.push({ atMessageId, axes: patchObj, createdAt: now });
  }
  // This is editable history anchored to messages, not a cache. Older entries still
  // affect replay and branches. File limits belong at the import/export boundary.
  return base;
}

/** Clothes put on in a chat, under their new names; the same list if there are none. */
function eventsRenamed(events: WorldManualEvent[] | undefined, actorId: string, renames: ReadonlyMap<string, string>): WorldManualEvent[] | undefined {
  const next = events?.map((e) => { const axes = renameWorn(e.axes, actorId, renames); return axes === e.axes ? e : { ...e, axes }; });
  return next?.some((e, i) => e !== events![i]) ? next : events;
}

/** `before`: the chat as it was, to be shown again if the choice could not be kept. */
function persistSessionManualAxes(
  before: SessionRecord,
  sessionId: string,
  cartridgeId: string,
  atMessageId: string | null,
  axesPatch: Record<string, string>,
) {
  const worn = Object.entries(wornIn(axesPatch)).filter(([, outfit]) => outfit), shown = useViewerStore.getState().activeCartridge?.card.data.extensions?.byobu;
  let changed = CHAT_CHANGED;
  void db
    .transaction('rw', db.sessions, db.cartridges, async () => {
      if (worn.length) {
        // Under this name there may be other clothes by now, changed in another tab.
        const stored = (await db.cartridges.get(cartridgeId))?.card.data.extensions?.byobu;
        if (!wornMappingsMatch(shown, stored, axesPatch)) { changed = '衣装がほかの画面で変更されたため、着替えを保存しませんでした。作品を開き直してから、もう一度選んでください。'; return true; }
      }
      const fresh = await db.sessions.get(sessionId);
      if (!fresh || fresh.cartridgeId !== cartridgeId) return false;
      // Rewound in another tab: it would hang on a message that is no more, and so hold for the whole chat.
      if (atMessageId !== null && !fresh.messages.some((m) => m.id === atMessageId)) return true;
      const nextEvents = appendWorldManualEvent(fresh.worldManualEvents, atMessageId, axesPatch);
      await db.sessions.put({ ...fresh, worldManualEvents: nextEvents, updatedAt: Date.now() });
      return false;
    })
    .then((lost) => {
      const state = useViewerStore.getState(), now = state.activeSession;
      if (!lost || now?.id !== sessionId || state.activeCartridge?.id !== cartridgeId || (now.messages.at(-1)?.id ?? null) !== atMessageId) return;
      const world = replaySessionWorld(state.activeCartridge.card.data.extensions?.byobuWorld, before);
      const kept = Object.fromEntries(Object.entries(state.worldManualAxes).filter(([k]) => !Object.hasOwn(axesPatch, k)));
      useViewerStore.setState({ activeSession: { ...now, worldManualEvents: before.worldManualEvents }, worldAxesState: world.axes, worldManualAxes: kept, error: changed });
    })
    .catch(() => {
      // Best-effort persistence; state already updated optimistically
    });
}

function latestStageSnapshot(session: SessionRecord | null | undefined): ChatStageSnapshot | null {
  if (!session?.messages?.length) return null;
  for (let i = session.messages.length - 1; i >= 0; i--) {
    const m = session.messages[i];
    if (m.role !== 'char') continue;
    const idx = typeof m.activeSwipe === 'number' ? m.activeSwipe : 0;
    const snap = m.stageSnapshots?.[idx];
    if (snap) return snap;
  }
  return null;
}

function isLegacyFufSession(session: SessionRecord | null | undefined): boolean {
  // A Risu log is only a container; legacy FUF mode requires explicit FUF state.
  return hasLegacyFufState(session);
}

function stopAutoSpeakSequence(): void {
  ttsClient.cancelTurn();
}

function autoSpeakParsedLines(
  lines: ReadonlyArray<ChatParsedLine>,
  autoSpeak: boolean,
  owner: { cartridgeId: string; session: SessionRecord; index: number; mayRead?: () => boolean },
): void {
  if (!autoSpeak) return;
  const may = () => {
    const st = useViewerStore.getState();
    return (owner.mayRead?.() ?? true) && st.llmConfig.autoSpeak && st.chatMode && !st.castTurn
      && st.activeCartridge?.id === owner.cartridgeId && st.activeSession?.id === owner.session.id;
  };
  const voiced = voicedLines(lines);
  const key = chatVoiceKey(owner.session.messages[owner.index], owner.index);
  const read = () => { if (voiced.length && may()) playChatLines(key, voiced, { may }); };
  if (!useSceneVoice.getState().now) { read(); return; }
  // The voices of a scene come first. If the reader has gone on meanwhile, this one is late.
  // Made ready until then, so that it follows without a pause.
  if (may()) ttsClient.prefetchBatch(voiced);
  void sceneIsSilent().then((silent) => {
    const now = useViewerStore.getState().activeSession?.messages[owner.index];
    if (silent && !useSceneVoice.getState().now && now && chatVoiceKey(now, owner.index) === key) read();
  });
}

const PROMPT_UNSAVED = 'LLM設定の変更を保存できなかったため、送信していません。もう一度送信すると、保存し直してから送ります。取り消すときは、LLM設定の「変更を取り消す」を押してください。';
const MEMORY_CHANGED = 'ほかの画面で長期記憶が変わっていたため、消去していません。一覧を新しくしました。内容を確かめてから、もう一度消去してください。';
const sameMemos = (a: ReadonlyArray<MemoryChunk>, b: ReadonlyArray<MemoryChunk>): boolean =>
  a.length === b.length && a.every((c, i) => c.id === b[i].id && c.summary === b[i].summary && c.pinned === b[i].pinned && c.importance === b[i].importance && c.keywords.join('\n') === b[i].keywords.join('\n'));
const SUMMARY_CHANGE_FAILED = '直前の変更を保存できなかったため、要約していません。';
const SUMMARY_UNSAVED = 'LLM設定の変更を保存できなかったため、要約していません。もう一度実行すると、保存し直します。';
const MEMO_UNSAVED = '書きかけの記憶メモを保存できなかったため、チャットは変更していません。もう一度操作すると、保存し直します。';
const VARIANT_CHANGED = '表示中の応答が切り替わりました。内容を確かめてから、もう一度操作してください。';
const TEXT_CHANGED = '編集を始めたあとで、この発言が変わっています。書いた文を控えてから、編集し直してください。';
const SCRIPT_CHANGED = 'AIに渡す台本がほかの画面で変わったため、送信していません。表示を更新したので、確かめてからもう一度送信してください。';
const WORK_CHANGED = '台本がほかの画面で変わったため、送信していません。作品を開き直し、台本を確かめてからもう一度送信してください。';
type ItemOp<T> = { createItem?: T; patchItem?: { id: string; patch: Partial<Omit<T, 'id'>> }; deleteItemId?: string };
function oneItem<T extends { id: string }>(op: ItemOp<T>): { id: string; change: ItemChange<T> } | null {
  if (op.deleteItemId) return { id: op.deleteItemId, change: { remove: true } };
  if (op.createItem) return { id: op.createItem.id, change: { create: op.createItem } };
  return op.patchItem ? { id: op.patchItem.id, change: { patch: op.patchItem.patch as Partial<T> } } : null;
}
const itemOp = <T extends { id: string }>(id: string, change: ItemChange<T>): ItemOp<T> =>
  ('remove' in change ? { deleteItemId: id } : 'create' in change ? { createItem: change.create } : { patchItem: { id, patch: change.patch } });
/** Saves what is typed beside the chat and goes into what the AI is asked. */
const savePromptSettings = (): Promise<boolean> => {
  const { activeCartridge, activeSession } = useViewerStore.getState();
  return savePromptEdits([
    ...(activeCartridge ? [loreOwner(activeCartridge.id), regexOwner(activeCartridge.id)] : []),
    ...(activeSession ? [memoryOwner(activeSession.id)] : []),
    // The settings of all works as well: what another tab has switched off is known once they are stored.
  ]).then(async (saved) => { await settingsKept(); return saved; });
};
/** Script text that would go to the AI although this screen shows another one, or none. Less than shown is no matter. */
const unseenScript = (shown: ChatScriptContext | null | undefined, stored: ChatScriptContext | null | undefined): boolean =>
  !!stored && stored.text !== shown?.text;
/** What another tab has decided about the script of the open chat is shown here, too. */
function showStoredScript(session: SessionRecord): void {
  useViewerStore.setState((state) => {
    if (state.activeSession?.id !== session.id) return {};
    const { scriptContext: _text, scriptContextOff: _off, ...rest } = state.activeSession;
    return { activeSession: { ...rest, ...(session.scriptContext ? { scriptContext: session.scriptContext } : {}), ...(session.scriptContextOff ? { scriptContextOff: true } : {}) } };
  });
}
const CHAT_CHANGED = 'ほかの画面でこのチャットが更新されています。チャットを開き直してください。';
const REPLY_ORPHANED = '返事を待つ間に、ほかの画面でこのチャットが変更されました。返事は追加していません。チャットを開き直してください。';
const CHAT_GONE = 'このチャットはほかの画面で削除されています。別のチャットを選ぶか、新しいチャットを作ってください。';
/** What was asked for just before did not work out; its own error is on screen by now. */
const changeFailed = (): Error => {
  const reason = useViewerStore.getState().error ?? '';
  return Error(t('直前の変更を保存できなかったため、送信していません。{0}', [translateString(reason) ?? reason]));
};

/** Why nothing can be sent to the AI as things are, or null. */
function whyNotSend(texts: string[], rules: Parameters<typeof findInputRegexLengthError>[1]): string | null {
  if (!useViewerStore.getState().llmConfig.presets.length) return 'LLMプリセットが設定されていません。';
  if (hasEncryptedVault() && !isVaultUnlocked()) return 'APIキー保管庫がロックされています。LLM設定からロックを解除してください。';
  const { presets, activePresetId } = useViewerStore.getState().llmConfig;
  const preset = presets.find((p) => p.id === activePresetId) ?? presets[0];
  try {
    checkedChatEndpoint(preset, getSecret(preset.id, normalizeOrigin(preset.baseUrl)));
  } catch (e) {
    return e instanceof Error ? e.message : 'LLM設定を確認してください。';
  }
  return findInputRegexLengthError(texts, rules);
}

/** Taken before something slow: tells afterwards whether the reader has stayed in the same chat, and (`idle`) has asked for nothing else. */
function stayingInChat(idle = true): () => boolean {
  const { activeCartridge, activeSession, chatMode } = useViewerStore.getState();
  const before = [chatSwitches, chatCloses, activeChatSeq];
  return () => {
    const now = useViewerStore.getState();
    return now.chatMode === chatMode && now.activeCartridge?.id === activeCartridge?.id && now.activeSession?.id === activeSession?.id
      && [chatSwitches, chatCloses, ...(idle ? [activeChatSeq] : [])].every((n, i) => n === before[i]);
  };
}

const HISTORY_CUT = '会話が長くなったため、最初の{0}件はAIに送られなくなりました。LLM設定の「最大コンテキスト長」を増やすか、「長期記憶」をONにすると、続けて参照できます。';
/** Said once in a chat. */
const historyWasCut = (session: SessionRecord): boolean => session.messages.some((m) => m.sentFrom?.some(Boolean));
const CARD_CUT = 'カードの設定文が長いため、一部だけをAIに渡しました。LLM設定で「最大コンテキスト長」を増やすと、すべて渡せます。';

const PREFS_KEY = 'fuf_ui_prefs_v1';
let autoNextTimer: ReturnType<typeof setTimeout> | null = null;
let autoNextToken = 0;

export type PendingImageAsset = { name: string; blob: Blob; mime?: string; expectedWorkId?: string; expectedWork?: CartridgeRecord };

const MAX_PENDING_IMAGE_BYTES = 128 * 1024 * 1024;

function validatePendingImageAsset(asset: PendingImageAsset | null | undefined): { name: string; blob: Blob; mime: string } {
  const name = typeof asset?.name === 'string' ? asset.name.trim() : '';
  if (!name) throw Error('素材名が指定されていません。');
  if (!asset?.blob || asset.blob.size <= 0) throw Error('空の素材は保存できません。');
  if (asset.blob.size > MAX_PENDING_IMAGE_BYTES) throw Error('画像サイズは128MB以下にしてください。');
  return {
    name,
    blob: asset.blob,
    mime: asset.mime || asset.blob.type || 'image/png',
  };
}

function uniqueAssetName(rawName: string, existingNames: Set<string>): string {
  if (!existingNames.has(rawName)) return rawName;
  const dot = rawName.lastIndexOf('.');
  const stem = dot > 0 ? rawName.slice(0, dot) : rawName;
  const ext = dot > 0 ? rawName.slice(dot) : '';
  let n = 1;
  while (existingNames.has(`${stem}_${n}${ext}`)) n++;
  return `${stem}_${n}${ext}`;
}

function remapActorInputAssets(input: CastActorInput, renameMap: Map<string, string>): CastActorInput {
  if (renameMap.size === 0) return input;
  const remapMap = (m?: Record<string, string>) => {
    if (!m) return m;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(m)) {
      const trimmed = typeof v === 'string' ? v.trim() : '';
      out[k] = renameMap.get(trimmed) ?? v;
    }
    return out;
  };
  let nextOutfits: any = input.outfits;
  if (input.outfits && typeof input.outfits === 'object' && !Array.isArray(input.outfits)) {
    const out: Record<string, any> = {};
    for (const [oName, oVal] of Object.entries(input.outfits as Record<string, any>)) {
      if (typeof oVal === 'string') {
        const trimmed = oVal.trim();
        out[oName] = renameMap.get(trimmed) ?? oVal;
      } else if (oVal && typeof oVal === 'object' && !Array.isArray(oVal)) {
        out[oName] = remapMap(oVal as Record<string, string>) ?? {};
      }
    }
    nextOutfits = out;
  }
  return {
    ...input,
    expressions: remapMap(input.expressions),
    outfits: nextOutfits,
    ...(input.faces ? { faces: input.faces.map((n) => renameMap.get(n) ?? n) } : {}),
  };
}

function collectActorReferencedAssets(input: {
  expressions?: Record<string, string>;
  outfits?: Record<string, unknown>;
  faces?: string[];
}): string[] {
  const refs: string[] = Array.isArray(input.faces) ? [...input.faces] : [];
  if (input.expressions && typeof input.expressions === 'object' && !Array.isArray(input.expressions)) {
    for (const v of Object.values(input.expressions)) {
      const trimmed = typeof v === 'string' ? v.trim() : '';
      if (trimmed) refs.push(trimmed);
    }
  }
  if (input.outfits && typeof input.outfits === 'object' && !Array.isArray(input.outfits)) {
    for (const oVal of Object.values(input.outfits)) {
      if (typeof oVal === 'string') {
        const trimmed = oVal.trim();
        if (trimmed) refs.push(trimmed);
      } else if (oVal && typeof oVal === 'object' && !Array.isArray(oVal)) {
        for (const v of Object.values(oVal as Record<string, unknown>)) {
          const trimmed = typeof v === 'string' ? v.trim() : '';
          if (trimmed) refs.push(trimmed);
        }
      }
    }
  }
  return refs;
}

export type StImportPreviewState = StCardImportPreview & { openingMode: StOpeningMode };

type PendingStImport = { token: number; file: File; options: StCardImportOptions };
let pendingStImport: PendingStImport | null = null;
let stImportSeq = 0;

export type WorldManifestSaveOptions = {
  base?: ByobuWorldManifest;
  engineBase?: ByobuEngineManifest | null;
  engineDraft?: ByobuEngineManifest | null;
};

export type WorldManifestSaveResult =
  | {
      ok: true;
      manifest: ByobuWorldManifest;
      mergedLatest: boolean;
      engine?: ByobuEngineManifest | null;
      engineMergedLatest?: boolean;
    }
  | { ok: false; conflicts: WorldMergeConflict[] };

export type EngineManifestSaveResult =
  | { ok: true; engine: ByobuEngineManifest | null; mergedLatest: boolean }
  | { ok: false; conflicts: WorldMergeConflict[] };

interface ViewerState {
  ready: boolean;
  loading: boolean;
  error: string | null;
  notice: string | null;

  cartridges: CartridgeRecord[];
  activeCartridge: CartridgeRecord | null;
  sessions: SessionRecord[];
  /** Episodes the reader has kept, each in a row of its own among the sessions. */
  memories: SessionRecord[];
  activeSession: SessionRecord | null;
  nativeStage: Record<string,string> | null;

  // グリーティング・ログ表示位置
  fmIndex: number;
  viewMessageLimit: number | null; // null = 全件表示

  // 状態変数 (defaultVariables + session.scriptstate + ローカルUI操作オーバーライド)
  localVarOverrides: Record<string, string>;

  // UI 状態
  viewMode: ViewMode;
  activeCharSlot: number;
  openMenu: string;
  portraitSel: Record<string, string>;
  actSel: Record<string, string>;
  clothingConfirmed: Record<string, string>;
  clothingPreview: { charId: string; code: string } | null;
  stagePosition?: {owner:object | null | undefined;index:number};
  castTurn?: {run:number;paused:boolean;timer?:ReturnType<typeof import('../core/playback').countdown>;cameraStart?:number; index: number; slot: number; image?: string; playing: boolean; leaving?:boolean; previousIndex?:number };
  scenePreview: SceneSelection | null;
  sceneConfirmed: SceneSelection | null;
  syncOverrideImage: string;
  overlayMode: OverlayMode;
  mobDrawer: MobileDrawerMode;
  mobExpandSlot: number;
  mobCompact: boolean;

  prefs: UiPrefs;

  // Phase 3.0 LLM Chat & Typography
  chatMode: boolean;
  chatGenerating: boolean;
  chatStreamingText: string;
  chatElapsedMs: number;
  chatStageSnapshot: ChatStageSnapshot | null;
  llmConfig: LlmConfig;
  typography: TypographyPrefs;

  // Phase 3.1a Persona, Lorebook & Non-Destructive Regex
  personaState: PersonaState;
  roleplayActorId: string | null;
  globalLorebook: LorebookEntry[];
  globalRegex: RegexRule[];

  // Phase 3.1b Long-Term Memory
  memoryConfig: MemoryConfig;
  memorySummarizing: boolean;
  // Phase 4.0a: Interactive Stage & Board state
  leftViewMode: 'story' | 'roster';
  rosterSelectedId: string | null;
  activeBoardId: string | null;
  worldAxesState: Record<string, string>;
  worldManualAxes: Record<string, string>;
  worldAxesPreview: Record<string, string>;
  worldLocationId: string | null;
  worldFlags: Record<string, boolean>;
  worldStatusOverrides: Record<string, string>;
  /** How much more or less characters move just now; see motionNow.ts. */
  worldMotions: MotionNow;
  worldVars: Record<string, unknown>;
  engineConsentStatus: 'none' | 'prompt' | 'granted' | 'denied';
  engineUi: EngineUiOverride | null;
  engineImage: EngineImageDecision | null;
  currentVisualSurface: 'stage' | 'cutin' | 'solo' | `board:${string}`;
  engineLogs: string[];
  engineError: string | null;
  composerText: string;
  pendingComposerDraft: { text: string; seq: number } | null;
  /** Backdrop that will change once the message in the composer is really sent. */
  pendingBackdrop: PendingBackdrop | null;
  /** Confirmations made before this work has any chat session. */
  localBackdropEvents: { workId: string; events: SessionBackdropEvent[] } | null;
  boardEditorOpen: boolean;
  boardEditorDirty: boolean;
  imageGenOpen: boolean;
  /** 0 while the LLM settings are closed; counts up each time they are asked for. */
  llmSettings: number;
  /** The last edit that has taken in what another tab had stored: lists that are open go on from there. */
  settingsMerged: { field: string; from: unknown; to: unknown } | null;
  /** How often settings were stored, or could not be. */
  settingsWritten: number;
  sfxGenOpen: boolean;
  /** The window in which a scene is written from a picture. */
  sceneGenOpen: boolean;

  // Actions
  bootstrap: () => Promise<void>;
  /** Speaker mode used when importing SillyTavern card opening text from the shelf. */
  stOpeningMode: StOpeningMode;
  setStOpeningMode: (mode: StOpeningMode) => void;
  /** New-import preview (first_mes / alternate_greetings) awaiting confirmation. */
  stImportPreview: StImportPreviewState | null;
  previewImportCharx: (file: File, options?: StCardImportOptions) => Promise<void>;
  previewStCardImport: (file: File, options?: StCardImportOptions) => Promise<void>;
  setStImportIntroduction: (index: number) => void;
  selectStImportIntroduction: (index: number) => void;
  confirmStImportPreview: (options?: StCardImportOptions) => Promise<void>;
  cancelStImportPreview: () => void;
  importCharx: (file: File, options?: StCardImportOptions) => Promise<void>;
  selectCartridge: (id: string) => Promise<void>;
  deleteCartridge: (id: string) => Promise<void>;
  exportAllData: (kind?: 'light' | 'full') => Promise<void>;
  createBackup: (
    kind: BackupKind,
    options?: ExportOptions,
  ) => Promise<BackupExportResult | null>;
  previewBackup: (file: File) => Promise<OpenedBackup | null>;
  restoreBackup: (opened: OpenedBackup, options?: RestoreOptions) => Promise<RestoreResult | null>;
  importAllData: (file: File, options?: RestoreOptions) => Promise<void>;
  deleteAll: () => Promise<void>;
  closeCartridge: () => void;
  importChatLog: (file: File) => Promise<void>;
  /** Save one chat as a file that importChatLog reads back. */
  exportChatLog: (sessionId: string) => Promise<void>;
  /** Give the open chat the script as it is now, or none at all. */
  setChatScript: (use: boolean) => Promise<void>;
  clearNotice: () => void;
  selectSession: (id: string) => Promise<void>;
  saveScriptText: (script: any) => Promise<void>;
  /** Explicit reading-text draft save/delete for one native line. Never touches audio, adoption or line text. */
  updateTakeDraft: (
    index: number,
    next: TakeDraftSnapshot | null,
    options?: { lineId?: string; expectedSavedAt?: number | null },
  ) => Promise<{ line: number; lineId: string; draft: TakeDraft | null }>;
  changeScriptSpeaker: (index: number, speaker: string, decision: SpeakerDecision, includeOffstage?: boolean) => Promise<void>;
  saveLook: (index: number, id: string, look: Look | null, scope: LookScope | 'wear', baseScript: any) => Promise<void>;
  saveCastCue: (index: number, timing: CastTiming, cue: CastCue, baseScript: any, allowOffstage: boolean) => Promise<void>;
  saveCastCuesBatch: (steps: ReadonlyArray<{ index: number; timing: CastTiming; cue: CastCue }>, baseScript: any, allowOffstage: boolean) => Promise<void>;
  /** Persist one line's manual information-only marker without touching audio/takes. */
  setLineInfoOnly: (index: number, infoOnly: boolean) => Promise<void>;
  createTranslationCopy: (input: { workId: string; source: string[]; translated: string[]; language: string }) => Promise<void>;
  saveWorkTerms: (workId: string, language: string, terms: {source: string; target: string; reading?: string}[]) => Promise<void>;
  createLoreTranslationCopy: (input: {workId: string; language: string; sourceSignature: string; updates: {index: number; content: string; keys: string[]}[]}) => Promise<void>;
  duplicateScriptLine: (index: number, options: DuplicateOptions) => Promise<void>;
  /** `materials`: new ones that a scene brings along; stored together with it, under a free name. */
  changeScriptStructure: (index: number, op: StructureOp, materials?: ReadonlyArray<{ name: string; blob: Blob; mime: string }>, previewCg?: { name: string; blob: Blob }) => Promise<void>;
  undoScriptStructure: () => Promise<void>;
  redoScriptStructure: () => Promise<void>;
  invalidateStructureHistoryFor: (workId: string) => void;
  restoreScriptTrash: (id: string, index: number) => Promise<void>;
  saveCastActor: (actorId: string | null, input: CastActorInput, newAssets?: ReadonlyArray<PendingImageAsset>, expected?: string | CartridgeRecord) => Promise<string>;
  deleteCastActor: (actorId: string) => Promise<void>;
  restoreCastArchiveEntry: (actorId: string) => Promise<void>;
  setStageBackground: (asset: PendingImageAsset | null) => Promise<void>;
  updateNarratorVoice: (voice: string) => Promise<void>;
  createNewWork: (input: NewWorkInput, assets?: ReadonlyArray<PendingImageAsset>) => Promise<string>;
  canUndoStructure: boolean;
  canRedoStructure: boolean;

  setFmIndex: (idx: number) => void;
  stepGreeting: (delta: number) => void;

  setViewMode: (mode: ViewMode, slot?: number, keepPrepared?: boolean) => void;
  setOpenMenu: (menu: string) => void;
  pickPortraitStage: (slot: number, charId: string, asset: string) => void;
  pickActStage: (slot: number, charId: string, asset: string) => void;
  setOverlayMode: (mode: OverlayMode) => void;
  /** Open the LLM settings, or bring them to the front. */
  openLlmSettings: () => void;
  closeLlmSettings: () => void;
  setChatMode: (on: boolean) => void;
  updateLlmConfig: (next: LlmConfig) => void;
  updateTypography: (next: TypographyPrefs) => void;
  updatePersonaState: (next: PersonaState) => void;
  setRoleplayActorId: (actorId: string | null) => void;
  updateGlobalLorebook: (entries: LorebookEntry[]) => void;
  updateGlobalRegex: (rules: RegexRule[]) => void;
  saveWorkLorebook: (
    entriesOrOp:
      | LorebookEntry[]
      | {
          createItem?: LorebookEntry;
          patchItem?: { id: string; patch: Partial<Omit<LorebookEntry, 'id'>> };
          upsertItem?: LorebookEntry;
          deleteItemId?: string;
          appendItems?: LorebookEntry[];
          replaceAll?: LorebookEntry[];
        },
    targetWorkId?: string,
    checkOwner?: (fresh?: CartridgeRecord | null) => void,
  ) => Promise<void>;
  saveWorkRegex: (
    rulesOrOp:
      | RegexRule[]
      | {
          createItem?: RegexRule;
          patchItem?: { id: string; patch: Partial<Omit<RegexRule, 'id'>> };
          upsertItem?: RegexRule;
          deleteItemId?: string;
          appendItems?: RegexRule[];
          replaceAll?: RegexRule[];
        },
    targetWorkId?: string,
    checkOwner?: (fresh?: CartridgeRecord | null) => void,
  ) => Promise<void>;
  updateMemoryConfig: (next: MemoryConfig) => void;
  updateSessionMemory: (op: {
    sessionId?: string;
    cartridgeId?: string;
    createChunk?: MemoryChunk;
    patchChunk?: {
      id: string;
      patch: Partial<Pick<MemoryChunk, 'summary' | 'keywords' | 'importance' | 'pinned'>>;
    };
    deleteChunkId?: string;
    clearAll?: boolean;
  }) => Promise<void>;
  summarizeSessionMemory: (force?: boolean) => Promise<{ ok: boolean; error?: string }>;
  createChatSession: (title?: string) => Promise<string>;
  deleteChatSession: (sessionId: string) => Promise<void>;
  /** `action` is what this text itself changes; omit it to send the composer's draft. */
  /**
   * Without `action` this sends the composer's draft: its text and announced
   * backdrop leave the composer at once, and return if the message is not saved.
   */
  /** True once the message is part of the chat, answered or not; `onSaved` is told its id. */
  sendChatMessage: (userText: string, action?: PendingBackdrop | null, onSaved?: (messageId: string) => void, mayRead?: () => boolean) => Promise<boolean>;
  abortChatGeneration: () => void;
  /**
   * Another variant of a reply. `continue` lets the last reply go on, in a variant of
   * its own; `answer` asks for the reply that the last message of the reader is missing.
   */
  regenerateChatMessage: (msgIndex: number, how?: 'variant' | 'continue' | 'answer', turn?: ChatTurn) => Promise<void>;
  swipeChatMessage: (msgIndex: number, delta: number) => Promise<void>;
  /** Another text for one message. `resend` drops what came after it and asks for a new reply. */
  /** `origin`: the message as it was when its text was opened; `onSaved` is told once the text is in. */
  editChatMessage: (msgIndex: number, text: string, resend?: boolean, opened?: { origin?: ChatMessage; onSaved?: () => void }) => Promise<boolean>;
  /** One message less, or with `rest` everything from it on. */
  deleteChatMessage: (msgIndex: number, rest?: boolean) => Promise<boolean>;
  /** Another chat that goes on after this message; the open one stays as it is. */
  branchChat: (msgIndex: number) => Promise<string>;
  importChatReplyToScript: (
    linesOrRaw: ReadonlyArray<ChatParsedLine> | string,
    options?: { speakerOverride?: string; messageId?: string },
  ) => Promise<void>;
  addImageAsset: (file: File, targetWorkId?: string) => Promise<string>;
  addAudioAsset: (file: File, targetWorkId?: string) => Promise<string>;
  setLeftViewMode: (mode: 'story' | 'roster') => void;
  selectRosterActor: (actorId: string | null) => void;
  setActiveBoardId: (boardId: string | null) => void;
  selectWorldAxisOption: (axisId: string, optionId: string, applyMode: 'immediate' | 'confirm') => void;
  confirmWorldAxis: (axisId: string) => void;
  confirmAllWorldAxes: (axisIds: string[]) => void;
  cancelWorldAxisPreview: (axisId?: string) => void;
  setWorldLocationId: (pinId: string | null) => void;
  setBoardEditorOpen: (open: boolean) => void;
  setBoardEditorDirty: (dirty: boolean) => void;
  setImageGenOpen: (open: boolean) => void;
  setSceneGenOpen: (open: boolean) => void;
  setSfxGenOpen: (open: boolean) => void;
  consumeComposerDraft: (seq: number) => void;
  dispatchBoardAction: (
    actionText: string,
    workId?: string,
    options?: { allowAutoSend?: boolean; item?: { boardId: string; itemId: string } },
  ) => Promise<void>;
  saveBackdropCue: (index: number, timing: BackdropTiming, cue: BackdropCue | null, baseScript: any) => Promise<void>;
  /** Confirm a board backdrop without sending anything; null returns to the script's backdrop. */
  commitBoardBackdrop: (item: { boardId: string; itemId: string } | null) => Promise<void>;
  cancelPendingBackdrop: () => void;
  saveWorldManifest: (
    manifest: ByobuWorldManifest,
    targetWorkId?: string,
    opts?: WorldManifestSaveOptions,
  ) => Promise<WorldManifestSaveResult>;
  /** Puts an episode on the shelf, or takes it off. `make` is given the one that is stored there; what it returns is stored. */
  saveEpisode: (place: EpisodePlace, id: string, make: (now: Episode | null) => Episode | null, opts?: { voices?: Array<{ name: string; data: ArrayBuffer }>; from?: EpisodePlace; work?: CartridgeRecord; /** What the reader was asked about: nothing is done to another one. */ seen?: Episode; /** It is one that is there already. */ edit?: boolean }) => Promise<void>;
  saveEngineManifest: (
    manifest: ByobuEngineManifest | null,
    targetWorkId?: string,
    baseEngine?: ByobuEngineManifest | null,
  ) => Promise<EngineManifestSaveResult>;
  setEngineConsent: (workId: string, allowed: boolean) => Promise<void>;
  setCurrentVisualSurface: (surface: 'stage' | 'cutin' | 'solo' | `board:${string}`) => void;
  refreshEngineUi: (surface?: 'stage' | 'cutin' | 'solo' | `board:${string}`) => Promise<void>;
  setComposerText: (text: string) => void;
  runEngineHook: (
    hook: EngineHookName,
    extra?: {
      text?: string;
      surface?: string;
      arg1?: unknown;
      arg2?: unknown;
      targetMsgIndex?: number;
      event?: string;
      pending?: Record<string, string>;
      /** What the reply already said before `text`; the hook answers for `text` alone. */
      before?: string;
    },
  ) => Promise<EngineCallResult | null>;
  runFufEngineHook: (
    hook: FufHookName,
    buttonCode?: string,
    draft?: string,
  ) => Promise<EngineCallResult | null>;
  setMobDrawer: (drawer: MobileDrawerMode) => void;
  setMobExpandSlot: (slot: number) => void;
  toggleMobCompact: () => void;

  setLocalVar: (key: string, val: string) => void;
  previewClothing: (code: string) => void;
  confirmClothing: () => void;
  previewScene: (scene: SceneSelection) => void;
  confirmScene: (scene?: SceneSelection) => void;
  clearScene: (keepPrepared?: boolean) => void;
  applySyncVisual: (state: SyncVisualState) => void;
  toggleSubTab: (tab: 'map' | 'look' | 'app' | 'inv') => void;
  togglePanelFold: () => void;
  toggleSlotLock: (slot: number) => void;

  setTheme: (theme: ThemeName) => Promise<void>;
  setTtsConfig: (endpoint: string, model: string) => Promise<void>;
  setNameMode: (mode:UiPrefs['nameMode'])=>Promise<void>;
  setBundleActTabs: (val: boolean) => Promise<void>;
  setCropX: (slot: number, val: number) => Promise<void>;
  resetCropX: (slot: number) => Promise<void>;
  resetAllCropX: () => Promise<void>;

  getMergedVars: () => FufVars;
}

const DEFAULT_PREFS: UiPrefs = {
  theme: 'Byobu',
  bundleActTabs: true,
  cropX: {},
  ttsEndpoint: defaultEndpointUrl(),
  ttsModel: 'Irodori-TTS-v5-Small',
};

async function persistPrefs(prefs: UiPrefs): Promise<void> {
  await db.prefs.put({ key: PREFS_KEY, value: prefs });
}

function scriptSaveError(e: unknown): Error {
  if (e instanceof Error) {
    if (e.name === 'QuotaExceededError' || /quota/i.test(e.message)) {
      return new Error('端末の保存容量が不足しているため、台本を保存できませんでした。', { cause: e });
    }
    // Our validation messages are Japanese; hide raw driver/English errors.
    if (e.message && /[\u3040-\u30ff\u4e00-\u9fff]/.test(e.message)) return e;
  }
  return new Error('台本を保存できませんでした。');
}

const structureHistory = new StructureHistory(STRUCTURE_HISTORY_LIMIT);

function refreshStructureHistoryFlags(): void {
  const canUndoStructure = structureHistory.canUndo;
  const canRedoStructure = structureHistory.canRedo;
  const state = useViewerStore.getState();
  if (state.canUndoStructure !== canUndoStructure || state.canRedoStructure !== canRedoStructure) {
    useViewerStore.setState({ canUndoStructure, canRedoStructure });
  }
}

function invalidateStructureHistory(): void {
  structureHistory.reset();
  refreshStructureHistoryFlags();
}

/** Clear undo/redo only when the conflicting operation belongs to the active work. */
function invalidateStructureHistoryFor(workId: string): void {
  if (useViewerStore.getState().activeCartridge?.id === workId) invalidateStructureHistory();
}

/** Structural edits depend on current script/audio; any conflicting edit clears history. */
function isStructureConflictError(e: unknown): boolean {
  const message = e instanceof Error ? e.message : String(e ?? '');
  return /更新|切り替わ|読み込み直/.test(message);
}

function structureDroppedNotice(): void {
  useViewerStore.setState({
    notice: `構造の取り消し履歴は最大${STRUCTURE_HISTORY_LIMIT}件までです。古い履歴から破棄されました。`,
  });
}

export { STRUCTURE_HISTORY_LIMIT, invalidateStructureHistoryFor };

export const useViewerStore = create<ViewerState>((set, get) => ({
  ready: false,
  loading: false,
  error: null,
  notice: null,

  cartridges: [],
  activeCartridge: null,
  sessions: [],
  memories: [],
  activeSession: null, nativeStage: null, stagePosition: undefined,

  fmIndex: -1,
  viewMessageLimit: null,
  localVarOverrides: {},

  viewMode: 'multi',
  activeCharSlot: 1,
  openMenu: '',
  portraitSel: {},
  actSel: {},
  clothingConfirmed: {},
  clothingPreview: null,
  scenePreview: null,
  sceneConfirmed: null,
  syncOverrideImage: '',
  overlayMode: '',
  llmSettings: 0,
  settingsMerged: null,
  settingsWritten: 0,
  mobDrawer: '',
  mobExpandSlot: 0,
  mobCompact: false,

  prefs: DEFAULT_PREFS,
  canUndoStructure: false,
  canRedoStructure: false,
  chatMode: false,
  chatGenerating: false,
  chatStreamingText: '',
  chatElapsedMs: 0,
  chatStageSnapshot: null,
  llmConfig: initialLlmConfig,
  typography: initialTypography,
  personaState: initialPersonaState,
  roleplayActorId: null,
  globalLorebook: initialGlobalLorebook,
  globalRegex: initialGlobalRegex,
  memoryConfig: initialMemoryConfig,
  memorySummarizing: false,
  leftViewMode: 'story',
  rosterSelectedId: null,
  activeBoardId: null,
  worldAxesState: {},
  worldManualAxes: {},
  worldAxesPreview: {},
  worldLocationId: null,
  worldFlags: {},
  worldStatusOverrides: {},
  worldMotions: {},
  worldVars: {},
  engineConsentStatus: 'none',
  engineUi: null,
  engineImage: null,
  currentVisualSurface: 'stage',
  engineLogs: [],
  engineError: null,
  composerText: '',
  pendingComposerDraft: null,
  pendingBackdrop: null,
  localBackdropEvents: null,
  boardEditorOpen: false,
  boardEditorDirty: false,
  imageGenOpen: false,
  sfxGenOpen: false,
  sceneGenOpen: false,

  stOpeningMode: 'scenario',
  setStOpeningMode: (mode) => set((state) => {
    const next = mode === 'character' ? 'character' : 'scenario';
    return {
      stOpeningMode: next,
      ...(state.stImportPreview
        ? { stImportPreview: { ...state.stImportPreview, openingMode: next } }
        : {}),
    };
  }),
  stImportPreview: null,

  bootstrap: async () => {
    try {
      const prefRec = await db.prefs.get(PREFS_KEY);
      const prefs: UiPrefs = normalizePrefs(prefRec?.value, DEFAULT_PREFS);
      applyThemeToDocument(prefs.theme);
      if(get().castTurn) get().clearScene();
      // The same settings as the screen shows, not only what the preferences once kept of them.
      ttsClient.configure(runtimePatchFromTtsConfig(loadTtsProvidersConfigForPrefs(prefs.ttsEndpoint, prefs.ttsModel)));

      const cartridges = await db.cartridges.orderBy('importedAt').reverse().toArray();
      if (navigator.storage?.persist) void navigator.storage.persist().catch(() => false);
      set({ ready: true, cartridges, prefs });
    } catch (e) {
      set({
        ready: true,
        error: e instanceof Error ? e.message : '初期化に失敗しました',
      });
    }
  },

  previewImportCharx: async (file: File, options?: StCardImportOptions) => {
    const baseOptions: StCardImportOptions = { openingMode: get().stOpeningMode, ...(options ?? {}) };
    const projectFile = /\.byobu(?:\s*\(\d+\))?(?:\.zip)?$/i.test(file.name);
    if (projectFile) {
      stImportSeq += 1;
      pendingStImport = null;
      set({ stImportPreview: null });
      await get().importCharx(file, baseOptions);
      return;
    }
    const token = ++stImportSeq;
    pendingStImport = null;
    set({ loading: true, error: null, notice: null, stImportPreview: null });
    try {
      const parser = await loadCharxParserModule.load();
      const preview = await parser.previewCardImport(file, baseOptions);
      if (token !== stImportSeq) return;
      if (!preview || !preview.canChooseIntroduction || preview.introductions.length < 2) {
        set({ loading: false });
        await get().importCharx(file, baseOptions);
        return;
      }
      const selected = preview.introductions.some((entry) => entry.index === preview.selectedIntroduction)
        ? preview.selectedIntroduction
        : preview.introductions[0].index;
      pendingStImport = { token, file, options: baseOptions };
      set({
        loading: false,
        stImportPreview: {
          ...preview,
          selectedIntroduction: selected,
          openingMode: baseOptions.openingMode ?? get().stOpeningMode,
        },
      });
    } catch (e) {
      if (token === stImportSeq) {
        pendingStImport = null;
        set({
          loading: false,
          stImportPreview: null,
          error: formatLazyError(e, 'キャラクターカード読み込み機能'),
        });
      }
    }
  },

  previewStCardImport: async (file: File, options?: StCardImportOptions) => {
    await get().previewImportCharx(file, options);
  },

  setStImportIntroduction: (index) => {
    const current = get().stImportPreview;
    if (!current) return;
    if (!current.introductions.some((entry) => entry.index === index)) return;
    if (current.selectedIntroduction === index) return;
    set({ stImportPreview: { ...current, selectedIntroduction: index } });
  },

  selectStImportIntroduction: (index) => {
    get().setStImportIntroduction(index);
  },

  confirmStImportPreview: async (options?: StCardImportOptions) => {
    const current = get().stImportPreview;
    const pending = pendingStImport;
    if (!current || !pending || pending.token !== stImportSeq || get().loading) return;
    const introductionIndex = options?.introductionIndex ?? current.selectedIntroduction;
    const openingMode = options?.openingMode ?? current.openingMode ?? get().stOpeningMode;
    const importOptions: StCardImportOptions = {
      ...pending.options,
      ...(options ?? {}),
      openingMode,
      introductionIndex,
    };
    const token = pending.token;
    const kind = current.kind;
    set({ loading: true, error: null, notice: null });
    try {
      const parser = await loadCharxParserModule.load();
      const result = kind === 'charx'
        ? await parser.parseAndStoreCharx(pending.file, importOptions)
        : await parser.parseAndStoreStCard(pending.file, importOptions);
      if (token !== stImportSeq) return;
      pendingStImport = null;
      const cartridges = await db.cartridges.orderBy('importedAt').reverse().toArray();
      set({ stImportPreview: null, cartridges });
      await get().selectCartridge(result.id);
      if (result.warning) set({ notice: result.warning });
    } catch (e) {
      if (token === stImportSeq) {
        set({
          error: formatLazyError(e, kind === 'charx' ? '作品読み込み機能' : 'キャラクターカード読み込み機能'),
          loading: false,
        });
      }
    } finally {
      if (token === stImportSeq && get().loading) set({ loading: false });
    }
  },

  cancelStImportPreview: () => {
    if (get().loading) return;
    stImportSeq += 1;
    pendingStImport = null;
    set({ stImportPreview: null });
  },

  importCharx: async (file: File, options?: StCardImportOptions) => {
    set({ loading: true, error: null });
    // A mobile download manager may append .zip and a duplicate counter.
    const projectFile = /\.byobu(?:\s*\(\d+\))?(?:\.zip)?$/i.test(file.name);
    const stCardFile = !projectFile && (
      /\.(?:json|png)(?:\s*\(\d+\))?$/i.test(file.name) ||
      file.type === 'image/png' ||
      file.type === 'application/json'
    );
    const stCardOptions: StCardImportOptions = { openingMode: get().stOpeningMode, ...(options ?? {}) };
    try {
      const { id, warning } = projectFile
        ? await (await loadProjectModule.load()).openProject(file)
        : stCardFile
          ? await (await loadCharxParserModule.load()).parseAndStoreStCard(file, stCardOptions)
          : await (await loadCharxParserModule.load()).parseAndStoreCharx(file, stCardOptions);
      const cartridges = await db.cartridges.orderBy('importedAt').reverse().toArray();
      set({ cartridges });
      await get().selectCartridge(id);
      if (warning) set({ notice: warning });
    } catch (e) {
      set({ error: formatLazyError(e, projectFile ? '制作ファイル読み込み機能' : stCardFile ? 'キャラクターカード読み込み機能' : '作品読み込み機能') });
    } finally {
      set({ loading: false });
    }
  },

  selectCartridge: async (id: string) => {
    invalidateStructureHistory();
    set({ loading: true, error: null });
    try {
      let cardRec = await db.cartridges.get(id);
      if (!cardRec) { void readShelf(); throw new Error('カートリッジが見つかりません'); }
      // Without room for them the work still opens, as it did before.
      const filled = await addMissingAliases(cardRec).catch(() => cardRec!), more = filled !== cardRec;
      cardRec = filled;

      assetResolver.worn = (name) => {
        const { activeCartridge: open } = get();
        return open?.id === id && Object.values<any>(open.card.data.extensions?.byobu?.cast ?? {}).some((a) => [a?.expressions, a?.sprites, ...OUTFIT_KEYS.map((k) => a?.[k])].some((m) => m && typeof m === 'object' && Object.values(m).includes(name)));
      };
      await assetResolver.init(id,nativeVars(cardRec.card.data.extensions?.byobu)?undefined:assetFallbacks);
      if (more) await assetResolver.refresh(id);
      const sessions = await readChats(id);

      const activeSession = sessions[0] ?? null;
      stopActiveChatGeneration();
      stopActiveMemorySummarization();
      stopAutoSpeakSequence();
      get().clearScene();
      void ttsClient.openAudio(id);
      const script=cardRec.card.data.extensions?.byobu;
      const legacySession = isLegacyFufSession(activeSession);
      const issue=legacySession?null:nativeIssue(script);
      const replayedWorld = replaySessionWorld(
        cardRec.card.data.extensions?.byobuWorld,
        activeSession,
      );
      byobuEngineClient.dispose();
      const engineManifest = sanitizeByobuEngineManifest(cardRec.card.data.extensions?.byobuEngine);
      const engineConsentStatus: 'none' | 'prompt' | 'granted' | 'denied' = engineManifest
        ? getEngineConsentState(id, hashLuaSource(engineManifest.lua))
        : 'none';
      set({
        cartridges: get().cartridges.map((c) => (c.id === id && (more || c.workFileInstance !== filled.workFileInstance) ? filled : c)),
        activeCartridge: cardRec,
        notice:issue ? `台本の設定：${issue}` : null,
        nativeStage: legacySession || issue ? null : nativeVars(script),
        stagePosition: undefined, syncOverrideImage: '',
        sessions,
        activeSession,
        chatMode: false,
        chatGenerating: false,
        chatStreamingText: '',
        chatElapsedMs: 0,
        chatStageSnapshot: latestStageSnapshot(activeSession),
        roleplayActorId: null,
        memorySummarizing: false,
        leftViewMode: 'story',
        rosterSelectedId: null,
        activeBoardId: null,
        worldAxesState: replayedWorld.axes,
        worldManualAxes: {},
        worldAxesPreview: {},
        worldLocationId: replayedWorld.location,
        worldFlags: replayedWorld.flags,
        worldStatusOverrides: replayedWorld.stats,
        worldMotions: replayedWorld.motions,
        worldVars: activeSession?.worldVars ? { ...activeSession.worldVars } : {},
        engineConsentStatus,
        engineUi: null,
        engineImage: null,
        currentVisualSurface: 'stage',
        engineLogs: [],
        engineError: null,
        composerText: '',
        pendingComposerDraft: null,
        boardEditorOpen: false,
        boardEditorDirty: false,
        imageGenOpen: false,
        sfxGenOpen: false,
        sceneGenOpen: false,
        fmIndex: activeSession?.fmIndex ?? -1,
        viewMessageLimit: null,
        localVarOverrides: {},
        viewMode: 'multi',
        activeCharSlot: 1,
        openMenu: '',
        portraitSel: {},
        actSel: {},
        clothingConfirmed: {},
        clothingPreview: null,
        scenePreview: null,
        sceneConfirmed: null,
        overlayMode: '',
        llmSettings: 0,
        mobDrawer: '',
        mobExpandSlot: 0,
      });
      if (engineConsentStatus === 'granted') {
        void get().refreshEngineUi();
      }
    } catch (e) {
      set({ error: e instanceof Error ? e.message : '読み込みエラー' });
    } finally {
      set({ loading: false });
    }
  },

  deleteCartridge: async (id: string) => {
    const work=get().cartridges.find(c=>c.id===id);
    if(!work||get().loading)return;
    // Asked about by the name it has now: a backup may have put another one here.
    const stored=await db.cartridges.get(id);
    if(stored?.workFileInstance!==work.workFileInstance||!stored){set({error:stored?SHELF_MOVED:SHELF_GONE});await readShelf();return;}
    const keys=await db.audio.where('owner').equals(id).primaryKeys();
    const [takes,choices,notes,chunks]=summary(keys.map(k=>k[1]));
    if(!window.confirm(`「${work.name}」を端末から削除しますか？\n${work.fileName}\n保存テイク ${takes}件・採用 ${choices}件・メモ ${notes}件・生成音声 ${chunks}件\n関連ログ・素材・素材のごみ箱・削除した行も完全に消えます。削除した行は制作バックアップで［削除した台詞を含める］を選んだ場合のみ保存できます。\n残す場合はキャンセルし、作品棚の制作バックアップで［削除した台詞を含める］を選んで保存してください。`))return;
    if(keys.length&& !window.confirm('保存済みの制作データも削除します。取り消せません。よろしいですか？'))return;
    if (get().activeCartridge?.id === id) {
      invalidateStructureHistory();
      stopActiveChatGeneration();
      stopActiveMemorySummarization();
      stopAutoSpeakSequence();
      void ttsClient.openAudio('');
    }
    try {
      await db.transaction('rw', [db.cartridges, db.assets, db.sessions, db.audio, db.assetTrash, db.lineTrash, db.lineTrashAudio], async () => {
        // The very one that was asked about.
        stillTheWork(work, await db.cartridges.get(id));
        await db.lineTrashAudio.where('owner').equals(id).delete();
        await db.lineTrash.where('owner').equals(id).delete();
        await db.assetTrash.where('owner').equals(id).delete();
        await db.audio.where('owner').equals(id).delete();
        await db.cartridges.delete(id);
        await db.assets.where('cartridgeId').equals(id).delete();
        await db.sessions.where('cartridgeId').equals(id).delete();
      });
    } catch (e) {
      const there = await db.cartridges.get(id).catch(() => undefined);
      set({ error: !there ? SHELF_GONE : e instanceof WorkMoved ? SHELF_MOVED : '作品を削除できませんでした。もう一度操作してください。' });
      await readShelf();
      return;
    }
    try{clearAssetMeta(id)}catch{set({notice:'素材の表示名・メモの消去に失敗しました。'})}
    // Off the shelf at once: what is written late would be told of another screen.
    set((state) => ({ cartridges: state.cartridges.filter((c) => c.id !== id) }));
    try{setTakeDraftConsent(id, false)}catch{}
    forgetStudio(id);
    try{setBoardAutoSendConsent(id, false)}catch{}
    if (get().activeCartridge?.id === id) {
      // Something may have been sent while it was being deleted.
      stopActiveChatGeneration();
      stopActiveMemorySummarization();
      stopAutoSpeakSequence();
      byobuEngineClient.dispose();
      assetResolver.dispose();
      set({
        activeCartridge: null,
        activeSession: null,
        nativeStage: null,
        stagePosition: undefined,
        sessions: [],
        chatMode: false,
        chatGenerating: false,
        chatStreamingText: '',
        chatElapsedMs: 0,
        chatStageSnapshot: null,
        roleplayActorId: null,
        memorySummarizing: false,
        leftViewMode: 'story',
        rosterSelectedId: null,
        activeBoardId: null,
        worldAxesState: {},
        worldManualAxes: {},
        worldAxesPreview: {},
        worldLocationId: null,
        worldFlags: {},
        worldStatusOverrides: {},
        worldMotions: {},
        worldVars: {},
        engineConsentStatus: 'none',
        engineUi: null,
        engineImage: null,
        engineLogs: [],
        engineError: null,
        composerText: '',
        pendingComposerDraft: null,
        boardEditorOpen: false,
        boardEditorDirty: false,
        imageGenOpen: false,
        sfxGenOpen: false,
        sceneGenOpen: false,
      });
    }
    const cartridges = await db.cartridges.orderBy('importedAt').reverse().toArray();
    try{pruneEngineExecConsent(cartridges.map((c) => c.id))}catch{}
    set({ cartridges });
  },

  exportAllData: async (kind = 'full') => {
    try {
      const { exportLightBackup, exportFullBackup } = await loadBackupModule.load();
      const blob = kind === 'light' ? await exportLightBackup() : await exportFullBackup();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `byobu-backup-${kind}-${new Date().toISOString().slice(0, 10)}.${kind === 'light' ? 'json' : 'zip'}`;
      a.click();
      setTimeout(()=>URL.revokeObjectURL(url),60000);
      set({ notice: 'ダウンロードを開始しました。保存を確認してください。', error: null });
    } catch (e) {
      set({ error: formatLazyError(e, 'バックアップ機能') });
    }
  },

  createBackup: async (kind, options = {}) => {
    set({ loading: true, error: null, notice: null });
    let isAbort: ((error: unknown) => boolean) | null = null;
    try {
      const backup = await loadBackupModule.load();
      isAbort = backup.isAbortError;
      const result = await backup.exportBackup(kind, options);
      const files = result.parts.length === 1 ? '1ファイル' : `${result.parts.length}ファイルに分割`;
      set({
        notice:
          result.mode === 'single'
            ? `バックアップを作成しました（${files}${result.complete ? '・全作品と設定' : '・選択した作品のみ'}）。`
            : `バックアップを${files}作成しました。下の一覧から個別に保存してください（${result.parts.length}件）。`,
        error: null,
      });
      return result;
    } catch (e) {
      const message = formatLazyError(e, 'バックアップ機能');
      if (isAbort?.(e)) set({ notice: message, error: null });
      else set({ error: message });
      return null;
    } finally {
      set({ loading: false });
    }
  },

  previewBackup: async (file) => {
    set({ loading: true, error: null, notice: null });
    try {
      const { openBackup } = await loadBackupModule.load();
      const opened = await openBackup(file);
      return opened;
    } catch (e) {
      set({ error: formatLazyError(e, 'バックアップ機能') });
      return null;
    } finally {
      set({ loading: false });
    }
  },

  restoreBackup: async (opened, options = {}) => {
    invalidateStructureHistory();
    stopActiveChatGeneration();
    stopActiveMemorySummarization();
    stopAutoSpeakSequence();
    set({
      loading: true,
      error: null,
      notice: null,
      chatMode: false,
      chatGenerating: false,
      chatStreamingText: '',
      chatElapsedMs: 0,
      chatStageSnapshot: null,
      roleplayActorId: null,
      memorySummarizing: false,
      leftViewMode: 'story',
      rosterSelectedId: null,
      activeBoardId: null,
      worldAxesState: {},
      worldManualAxes: {},
      worldAxesPreview: {},
      worldLocationId: null,
      worldFlags: {},
      worldStatusOverrides: {},
      worldMotions: {},
      worldVars: {},
      engineConsentStatus: 'none',
      engineUi: null,
      engineImage: null,
      engineLogs: [],
      engineError: null,
      composerText: '',
      pendingComposerDraft: null,
      boardEditorOpen: false,
      boardEditorDirty: false,
      imageGenOpen: false,
      sfxGenOpen: false,
      sceneGenOpen: false,
    });
    byobuEngineClient.dispose();
    let isAbort: ((error: unknown) => boolean) | null = null;
    try {
      get().clearScene();
      const backup = await loadBackupModule.load();
      isAbort = backup.isAbortError;
      const result = await backup.restoreOpenedBackup(opened, options);
      assetResolver.dispose();
      let metaWarning = false;
      if (result.mode === 'replace') {
        // What was written for a work before belongs to the one that has been replaced.
        forgetStudio();
        // A tab that still showed a work after it was deleted may have left something under its id: not for the one that comes back.
        const stayed = new Set(result.stayed), withMeta = opened.manifest.kind === 'full' && opened.manifest.includeMeta === true;
        try {
          pruneAssetMeta(withMeta ? result.ids : stayed);
        } catch {
          metaWarning = true;
        }
        for (const prune of [pruneTakeDraftConsent, pruneBoardAutoSendConsent, pruneEngineExecConsent]) {
          try { prune(stayed); } catch { /* Best effort consent cleanup */ }
        }
      }
      await get().bootstrap();
      set({
        activeCartridge: null,
        activeSession: null, nativeStage: null, stagePosition: undefined,
        sessions: [],
        localVarOverrides: {},
        clothingConfirmed: {},
        clothingPreview: null,
        scenePreview: null,
        sceneConfirmed: null,
        overlayMode: '',
        llmSettings: 0,
        notice:
          (result.mode === 'replace'
            ? `バックアップで置き換えました（カートリッジ${result.cartridges}件、アセット${result.assets}件、ログ${result.sessions}件${result.meta ? `、素材注記${result.meta}件` : ''}${result.trash ? `、ごみ箱${result.trash}件` : ''}${result.lineTrash ? `、削除した行${result.lineTrash}件` : ''}）。`
            : `選択した作品を新しいIDで追加しました（カートリッジ${result.cartridges}件、アセット${result.assets}件、ログ${result.sessions}件、音声・制作記録${result.audio}件${result.meta ? `、素材注記${result.meta}件` : ''}${result.trash ? `、ごみ箱${result.trash}件` : ''}${result.lineTrash ? `、削除した行${result.lineTrash}件` : ''}）。設定は変更していません。`) +
          (metaWarning ? '不要な素材注記の消去に失敗しました。' : ''),
        error: null,
      });
      return result;
    } catch (e) {
      const message = formatLazyError(e, 'バックアップ機能');
      if (isAbort?.(e)) set({ notice: message, error: null });
      else set({ error: message });
      return null;
    } finally {
      set({ loading: false });
    }
  },

  importAllData: async (file, options = {}) => {
    set({ loading: true, error: null, notice: null });
    let isAbort: ((error: unknown) => boolean) | null = null;
    try {
      const backup = await loadBackupModule.load();
      isAbort = backup.isAbortError;
      const opened = await backup.openBackup(file, { signal: options.signal });
      await get().restoreBackup(opened, options);
    } catch (e) {
      const message = formatLazyError(e, 'バックアップ機能');
      if (isAbort?.(e)) set({ notice: message, error: null });
      else set({ error: message });
    } finally {
      set({ loading: false });
    }
  },

  deleteAll: async () => {
    if (deletingAll) return;
    deletingAll = true;
    try {
    // The windows for settings close first, with what is typed in them: it must not be stored after all this.
    set({ llmSettings: 0, imageGenOpen: false, sfxGenOpen: false, sceneGenOpen: false });
    await new Promise((r) => setTimeout(r, 0));
    let told: boolean | undefined;
    // All that is kept outside the database, in one go: the page may be left at any moment.
    const forget = () => {
      if (told !== undefined) return;
      told = clearSettings();
      try{clearAssetMeta()}catch{/* storage may not be there at all */}
      try{clearAllTakeDraftConsent()}catch{}
      try{clearAllBoardAutoSendConsent()}catch{}
      try{clearAllEngineExecConsent()}catch{}
      forgetStudio();
      try{for(const key of ['byobu.customColors','byobu.split','byobu.layout'])localStorage.removeItem(key)}catch{}
    };
    // First what may not be there: until the works are gone, nothing else is.
    const load = await loadBackupModule.load().catch((e: unknown) => { set({ error: formatLazyError(e, 'データ削除機能') }); return null; });
    if (!load) return;
    if (!canTellOfWipe(SETTING_KEYS)) {
      set({ notice: null, error: 'ブラウザの空き容量が足りないため、削除を始められませんでした。作品は消していません。ほかのサイトデータを減らしてから、もう一度操作してください。' });
      return;
    }
    // Should the page be left before the deletion has even begun.
    stopWipe = leaveRoom;
    try {
      await load.deleteAllData((stop) => { stopWipe = () => { if (stop()) leaveRoom(); else forget(); }; }, () => { stopWipe = null; forget(); });
    } catch {
      set({ error: 'データを削除できませんでした。作品と設定は残っています。もう一度操作してください。' });
      return;
    } finally { stopWipe = null; leaveRoom(); }
    invalidateStructureHistory();
    stopActiveChatGeneration();
    stopActiveMemorySummarization();
    stopAutoSpeakSequence();
    destroyEncryptedVault();
    // At once, should this tab be closed right away; and in turn: an edit in another tab goes either before all this, or on what is left.
    forget();
    await inTurn(() => clearSettings(true));
    get().clearScene();
    void ttsClient.openAudio('');
    byobuEngineClient.dispose();
    assetResolver.dispose();
    applyThemeToDocument(DEFAULT_PREFS.theme);
    const resetLlmConfig = defaultLlmConfig();
    const resetTypography = { ...DEFAULT_TYPOGRAPHY };
    const resetPersona = defaultPersonaState();
    set({
      cartridges: [],
      activeCartridge: null,
      sessions: [],
      activeSession: null, nativeStage: null, stagePosition: undefined,
      fmIndex: -1,
      viewMessageLimit: null,
      localVarOverrides: {},
      viewMode: 'multi',
      activeCharSlot: 1,
      openMenu: '',
      portraitSel: {},
      actSel: {},
      clothingConfirmed: {},
      clothingPreview: null,
      scenePreview: null,
      sceneConfirmed: null,
      overlayMode: '',
      llmSettings: 0,
      mobDrawer: '',
      mobExpandSlot: 0,
      chatMode: false,
      chatGenerating: false,
      chatStreamingText: '',
      chatElapsedMs: 0,
      chatStageSnapshot: null,
      llmConfig: resetLlmConfig,
      typography: resetTypography,
      personaState: resetPersona,
      roleplayActorId: null,
      globalLorebook: [],
      globalRegex: [],
      memoryConfig: { ...DEFAULT_MEMORY_CONFIG },
      memorySummarizing: false,
      leftViewMode: 'story',
      rosterSelectedId: null,
      activeBoardId: null,
      worldAxesState: {},
      worldManualAxes: {},
      worldAxesPreview: {},
      worldLocationId: null,
      worldFlags: {},
      worldStatusOverrides: {},
      worldMotions: {},
      worldVars: {},
      engineConsentStatus: 'none',
      engineUi: null,
      engineImage: null,
      engineLogs: [],
      engineError: null,
      composerText: '',
      pendingComposerDraft: null,
      boardEditorOpen: false,
      boardEditorDirty: false,
      imageGenOpen: false,
      sfxGenOpen: false,
      sceneGenOpen: false,
      prefs: DEFAULT_PREFS,
      error: told ? null : '作品と設定は削除しましたが、ほかのタブへ知らせられませんでした。屏風を開いているほかのタブがあれば、閉じてください。',
      notice: told ? 'すべてのデータを削除しました。' : null,
    });
    } finally { deletingAll = false; }
  },

  closeCartridge: () => {
    invalidateStructureHistory();
    stopActiveChatGeneration();
    stopActiveMemorySummarization();
    stopAutoSpeakSequence();
    get().clearScene();
    void ttsClient.openAudio('');
    byobuEngineClient.dispose();
    assetResolver.dispose();
    set({
      activeCartridge: null,
      activeSession: null, nativeStage: null, stagePosition: undefined,
      sessions: [],
      localVarOverrides: {},
      overlayMode: '',
      llmSettings: 0,
      chatMode: false,
      chatGenerating: false,
      chatStreamingText: '',
      chatElapsedMs: 0,
      chatStageSnapshot: null,
      roleplayActorId: null,
      memorySummarizing: false,
      leftViewMode: 'story',
      rosterSelectedId: null,
      activeBoardId: null,
      worldAxesState: {},
      worldManualAxes: {},
      worldAxesPreview: {},
      worldLocationId: null,
      worldFlags: {},
      worldStatusOverrides: {},
      worldMotions: {},
      worldVars: {},
      engineConsentStatus: 'none',
      engineUi: null,
      engineImage: null,
      engineLogs: [],
      engineError: null,
      composerText: '',
      pendingComposerDraft: null,
      boardEditorOpen: false,
      boardEditorDirty: false,
      imageGenOpen: false,
      sfxGenOpen: false,
      sceneGenOpen: false,
    });
  },

  clearNotice: () => set({ error: null, notice: null }),

  importChatLog: async (file: File) => {
    const cart = get().activeCartridge;
    if (!cart) return;
    set({ error: null, notice: null });
    try {
    // Reading a file takes time, too: whoever goes to another chat meanwhile, or sends something, stays there.
    const elsewhere = goneOn(), guard = workFileGuard(cart.id, undefined, cart);
    const read = await parseChatLogFile(file);
    guard();
    const own = 'own' in read ? read.own : null;
    const parsed = 'own' in read ? read.own : read.risu;
    const script = own?.scriptContext ? ' ' + t('AIに渡す台本（{0}行）も入っています。チャットのメニューで中身を確かめ、外せます。', [own.scriptContext.lines]) : '';
    let gone = elsewhere;
    if (get().activeCartridge?.id === cart.id && !elsewhere()) {
      switchChat();
      stopActiveChatGeneration();
      stopActiveMemorySummarization();
      stopAutoSpeakSequence();
      gone = goneOn();
    }
    const { work: savedIn, ...saved } = own ?? { work: '' };
    const session: SessionRecord = {
      kind: 'risu',
      title: parsed.title,
      fmIndex: parsed.fmIndex,
      scriptstate: parsed.scriptstate,
      ...saved,
      messages: withMessageIds(parsed.messages),
      // Always another chat; the one it was saved from may still be here.
      id: uuid(),
      cartridgeId: cart.id,
      updatedAt: Date.now(),
    };
    let stored = false;
    await db.transaction('rw', [db.cartridges, db.sessions], async () => {
      const owner = await db.cartridges.get(cart.id);
      guard(owner ?? null);
      if (!owner) return;
      if (own) session.title = uniqueChatTitle(session.title, (await db.sessions.where('cartridgeId').equals(cart.id).toArray()).map((s) => s.title));
      await db.sessions.put(session);
      stored = true;
    });
    if (!stored || get().activeCartridge?.id !== cart.id) return;
    const sessions = await readChats(cart.id);
    if (get().activeCartridge?.id !== cart.id) return;
    if (gone()) {
      set({ sessions, notice: t('チャット「{0}」を読み込みました（{1}件）。', [session.title, parsed.messages.length]) + script });
      return;
    }
    const replayedWorld = replaySessionWorld(
      cart.card.data.extensions?.byobuWorld,
      session,
    );
    set({
      sessions,
      activeSession: session,
      nativeStage: isLegacyFufSession(session) ? null : (nativeVars(cart.card.data.extensions?.byobu) ?? null),
      stagePosition: undefined,
      chatGenerating: false,
      chatStreamingText: '',
      chatStageSnapshot: latestStageSnapshot(session),
      worldAxesState: replayedWorld.axes,
      worldManualAxes: {},
      worldAxesPreview: {},
      worldLocationId: replayedWorld.location,
      worldFlags: replayedWorld.flags,
      worldStatusOverrides: replayedWorld.stats,
      worldMotions: replayedWorld.motions,
      worldVars: session.worldVars ? { ...session.worldVars } : {},
      engineUi: null,
      engineImage: null,
      memorySummarizing: false,
      fmIndex: session.fmIndex,
      localVarOverrides: {},
      clothingConfirmed: {},
      clothingPreview: null,
      scenePreview: null,
      sceneConfirmed: null,
      viewMode: 'multi',
      ...(own?.kind === 'chat' ? { chatMode: true, leftViewMode: 'story' as const, activeBoardId: null } : {}),
      notice: own && savedIn && savedIn !== cart.name
        ? t('別の作品「{0}」のチャットを読み込みました（{1}件）。この作品にない画像や場所は反映されません。', [savedIn, parsed.messages.length]) + script
        : own
          ? t('チャット「{0}」を読み込みました（{1}件）。', [session.title, parsed.messages.length]) + script
          : parsed.messages.length === 0
            ? 'ログを読み込みましたが、メッセージは0件でした。導入表示のままになります。'
            : 'partial' in read && read.partial
              ? t('屏風の情報を読み取れなかったため、発言だけを読み込みました（{0}件）。', [parsed.messages.length])
              : `ログを読み込みました（${parsed.messages.length}件）。`,
    });
    if (own) void get().refreshEngineUi();
    } catch (e) {
      if (get().activeCartridge?.id === cart.id) {
        set({ error: e instanceof Error ? e.message : 'ログJSONの読み込みに失敗しました' });
      }
    }
  },

  exportChatLog: async (sessionId: string) => {
    const cart = get().activeCartridge;
    if (!cart) return;
    try {
      await messageSaving;
      const session = await db.sessions.get(sessionId);
      if (!session || session.cartridgeId !== cart.id) throw Error('チャットが見つかりません。');
      const url = URL.createObjectURL(new Blob([buildChatLog(session, cart.name)], { type: 'application/json' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = chatLogFileName(cart.name, session.title);
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      set({ notice: t('チャット「{0}」を保存しました。ツール列の［読込］で読み込めます。', [session.title]), error: null });
    } catch (e) {
      set({ error: e instanceof Error ? e.message : 'チャットを保存できませんでした。' });
    }
  },

  setChatScript: async (use: boolean) => {
    const cart = get().activeCartridge;
    const sessionId = get().activeSession?.id;
    if (!cart || !sessionId || get().chatGenerating) return;
    const here = () => get().activeSession?.id === sessionId;
    await changing(withChat(async () => {
    try {
      let updated: SessionRecord | undefined;
      await db.transaction('rw', [db.cartridges, db.sessions], async () => {
        const [work, fresh] = [await db.cartridges.get(cart.id), await db.sessions.get(sessionId)];
        if (!work || !fresh || fresh.cartridgeId !== cart.id) throw Error('チャットが見つかりません。');
        const { scriptContext: _old, scriptContextOff: _off, ...rest } = fresh;
        // Where the AI began to read was said of the text there was.
        const messages = fresh.messages.map(({ scriptSent: _sent, ...m }) => m);
        const scriptContext = use ? captureScriptContext(work.card.data.extensions?.byobu) : null;
        if (use && !scriptContext) throw Error('台本に渡せる本文がありません。');
        updated = { ...rest, messages, ...(scriptContext ? { scriptContext } : { scriptContextOff: true }) };
        await db.sessions.put(updated);
      });
      const saved = updated as SessionRecord;
      set((state) => ({
        sessions: state.sessions.map((s) => (s.id === saved.id ? saved : s)),
        ...(state.activeSession?.id === saved.id ? {
          activeSession: saved,
          notice: saved.scriptContext
            ? t('このチャットに、今の台本（{0}行）を渡します。', [saved.scriptContext.lines])
            : 'このチャットに台本を渡さないようにしました。',
        } : {}),
      }));
      return true;
    } catch (e) {
      if (here()) set({ error: e instanceof Error ? e.message : 'チャットを更新できませんでした。' });
      return null;
    }
    }));
  },

  selectSession: async (id: string) => {
    const work=get().activeCartridge;
    if(!work)return;
    // Reading waits for a message being written; if that fails, its text stays behind.
    if((id||undefined)!==get().activeSession?.id)switchChat();
    const chosen=chatSwitches;
    const script=work.card.data.extensions?.byobu;
    const session=id?await db.sessions.get(id):null;
    // Another one may have been chosen, or made, while this one was being read.
    if(chosen!==chatSwitches||get().activeCartridge!==work||(id&&session?.cartridgeId!==work.id)||(!id&&!nativeVars(script)))return;
    get().clearScene();
    stopActiveChatGeneration();
    stopActiveMemorySummarization();
    stopAutoSpeakSequence();
    set({mobExpandSlot:0,openMenu:'',notice:null,chatGenerating:false,chatStreamingText:'',memorySummarizing:false});
    if(!session){set({activeSession:null,nativeStage:nativeVars(script),stagePosition:undefined,chatStageSnapshot:null,worldAxesState:{},worldManualAxes:{},worldAxesPreview:{},worldLocationId:null,worldFlags:{},worldStatusOverrides:{},worldMotions:{},worldVars:{},engineUi:null,engineImage:null,fmIndex:0,localVarOverrides:{},clothingConfirmed:{},clothingPreview:null,scenePreview:null,sceneConfirmed:null,viewMode:'multi'});void get().refreshEngineUi();return;}
    const legacySession = isLegacyFufSession(session);
    const issue = legacySession ? null : nativeIssue(script);
    const replayedWorld = replaySessionWorld(
      work.card.data.extensions?.byobuWorld,
      session,
    );
    set({
      activeSession: session, nativeStage: legacySession || issue ? null : nativeVars(script), stagePosition: undefined,
      chatStageSnapshot: latestStageSnapshot(session),
      worldAxesState: replayedWorld.axes,
      worldManualAxes: {},
      worldAxesPreview: {},
      worldLocationId: replayedWorld.location,
      worldFlags: replayedWorld.flags,
      worldStatusOverrides: replayedWorld.stats,
      worldMotions: replayedWorld.motions,
      worldVars: session.worldVars ? { ...session.worldVars } : {},
      engineUi: null,
      engineImage: null,
      fmIndex: session.fmIndex,
      localVarOverrides: {},
      clothingConfirmed: {},
      clothingPreview: null,
      scenePreview: null,
      sceneConfirmed: null,
      viewMode: 'multi',
    });
    void get().refreshEngineUi();
  },

  saveScriptText: async (script: any) => {
    const work = get().activeCartridge;
    if (!work) throw Error('作品が開かれていません。');
    const workId = work.id;
    const baseSnapshot = structuredClone(work.card);
    let plan: ScriptTextSavePlan | undefined;
    let updatedRecord: CartridgeRecord | undefined;
    let detachUpdate: Array<{ line: number; choiceId?: string }> = [];
    let restoreUpdate: Array<{ line: number; choiceId?: string; persisted?: boolean }> = [];
    try {
      await db.transaction('rw', db.cartridges, db.audio, async () => {
        const fresh = await freshWork(workId);
        if (!fresh) throw Error('作品が見つかりません。');
        const current = get().activeCartridge;
        if (!current || current.id !== workId) throw Error('作品が切り替わったため保存を中止しました。');
        if (!sameValue(fresh.card, baseSnapshot) || !sameValue(current.card, baseSnapshot)) {
          throw Error('ほかの保存で作品が更新されています。台本を読み込み直してください。');
        }
        const storedScript = fresh.card.data.extensions?.byobu;
        if (!storedScript) throw Error('台本がありません。');

        const ownerMatch = ttsClient.ownerId() === workId;
        const keys = await db.audio.where('owner').equals(workId).primaryKeys();
        const choiceKeys = keys.filter(([, key]) => key.startsWith('choice:'));
        const choiceRows = await db.audio.bulkGet(choiceKeys);
        const decoder = new TextDecoder();
        const dbChoices = new Map<number, string>();
        for (const row of choiceRows) {
          if (row) dbChoices.set(Number(row.key.slice(7)), decoder.decode(row.data));
        }

        plan = planScriptTextSave(
          storedScript,
          script,
          line => (ownerMatch && ttsClient.getChoiceId(line) !== undefined) || dbChoices.has(line),
        );
        // planScriptTextSave marks embedded-audio restores; also treat an
        // explicit keep on a take-only detached line as a re-adoption when a
        // detached choice or stored choice exists for it.
        const extraReattach: number[] = [];
        for (let i = 0; i < (plan.nextScript.lines?.length ?? 0); i += 1) {
          if (plan.reattachLines.includes(i)) continue;
          const storedReview = storedScript.lines?.[i]?.voiceReview;
          const nextReview = plan.nextScript.lines[i]?.voiceReview;
          if (storedReview?.status === 'detach' && nextReview?.status === 'keep') {
            const detachedId = ownerMatch ? ttsClient.getDetachedChoice(i) : undefined;
            if (detachedId || dbChoices.has(i)) extraReattach.push(i);
          }
        }
        if (extraReattach.length) {
          plan = { ...plan, reattachLines: [...plan.reattachLines, ...extraReattach] };
        }

        // Production-only review metadata for a detached saved take: identify
        // the former take across reloads without touching take/memo records.
        let nextScript = plan.nextScript;

        // Detach: remove live adopted choices, but keep take records and memos.
        detachUpdate = [];
        for (const line of plan.detachLines) {
          const memoryId = ownerMatch ? ttsClient.getChoiceId(line) : undefined;
          const dbId = dbChoices.get(line);
          const choiceId = memoryId ?? dbId;
          detachUpdate.push({ line, choiceId });
          if (dbId !== undefined) await db.audio.delete([workId, 'choice:' + line]);
          const take = choiceId && ownerMatch ? ttsClient.findTake(choiceId) : undefined;
          const persistedTake = !!(choiceId && take && take.line === line && ttsClient.canPersistTake(take));
          if (persistedTake) {
            nextScript = setDetachedTakeId(nextScript, line, choiceId);
          } else {
            const wasDetached = storedScript.lines?.[line]?.voiceReview?.status === 'detach';
            // Ephemeral takes are never written as former-take metadata.
            if (!wasDetached) nextScript = setDetachedTakeId(nextScript, line, undefined);
          }
        }

        // Re-adopt: only restore an adopted choice when detached audioParts returned.
        restoreUpdate = [];
        for (const line of plan.reattachLines) {
          nextScript = setDetachedTakeId(nextScript, line, undefined);
          const choiceId = ownerMatch ? ttsClient.getDetachedChoice(line) : undefined;
          const take = choiceId ? ttsClient.findTake(choiceId) : undefined;
          if (!choiceId || !take || take.line !== line) {
            restoreUpdate.push({ line });
            continue;
          }
          const persisted = ownerMatch && ttsClient.canPersistTake(take);
          if (persisted) {
            await db.audio.put({
              owner: workId,
              key: 'choice:' + line,
              data: new TextEncoder().encode(choiceId).buffer,
            });
          }
          restoreUpdate.push({ line, choiceId, persisted });
        }
        plan = { ...plan, nextScript };

        const nextCard = {
          ...fresh.card,
          data: {
            ...fresh.card.data,
            extensions: {
              ...(fresh.card.data.extensions ?? {}),
              byobu: plan.nextScript,
            },
          },
        };
        const nextRecord: CartridgeRecord = { ...fresh, card: nextCard };
        const stillCurrent = get().activeCartridge;
        if (!stillCurrent || stillCurrent.id !== workId || !sameValue(stillCurrent.card, baseSnapshot)) {
          throw Error('作品が切り替わったか、ほかの保存で更新されたため保存を中止しました。');
        }
        await db.cartridges.put(nextRecord);
        updatedRecord = nextRecord;
      });
    } catch (e) {
      if (isStructureConflictError(e)) invalidateStructureHistory();
      throw scriptSaveError(e);
    }

    if (!plan || !updatedRecord) throw Error('台本を保存できませんでした。');
    invalidateStructureHistory();
    const finalPlan = plan;
    const finalRecord = updatedRecord;
    const touched = [...new Set([...finalPlan.detachLines, ...finalPlan.reattachLines])];
    const memorySnapshot = ttsClient.snapshotLineAudio(touched);
    try {
      ttsClient.applySavedLineAudio(workId, { detach: detachUpdate, restore: restoreUpdate });
      ttsClient.setStaleLines(workId, finalPlan.blockedLines);
      // Saving edited text must never leave old audio silently playing.
      if (get().castTurn) get().clearScene();
      else ttsClient.stopPlaybackOnly();
      set(state => {
        if (state.activeCartridge?.id !== workId) return {};
        return {
          activeCartridge: finalRecord,
          cartridges: state.cartridges.map(c => (c.id === workId ? finalRecord : c)),
          nativeStage: isLegacyFufSession(state.activeSession) ? null : (nativeVars(finalPlan.nextScript) ?? state.nativeStage),
        };
      });
    } catch (e) {
      ttsClient.restoreLineAudio(memorySnapshot);
      throw scriptSaveError(e);
    }
  },

  updateTakeDraft: async (index, next, options) => {
    const work = get().activeCartridge;
    if (!work) throw Error('作品が開かれていません。');
    const workId = work.id;
    const deleting = next === null;
    if (!Number.isInteger(index) || index < 0) throw Error('行番号が不正です。');
    if (options?.expectedSavedAt !== undefined && options.expectedSavedAt !== null
      && (!Number.isSafeInteger(options.expectedSavedAt) || options.expectedSavedAt < 0)) {
      throw Error('下書きの更新情報が不正です。');
    }
    const baseSnapshot = structuredClone(work.card);
    let updatedRecord: CartridgeRecord | undefined;
    let result: { line: number; lineId: string; draft: TakeDraft | null } | undefined;
    try {
      await db.transaction('rw', db.cartridges, async () => {
        const fresh = await freshWork(workId);
        if (!fresh) throw Error('作品が見つかりません。');
        const current = get().activeCartridge;
        if (!current || current.id !== workId) throw Error('作品が切り替わったため下書きの操作を中止しました。');
        if (!sameValue(fresh.card, baseSnapshot) || !sameValue(current.card, baseSnapshot)) {
          throw Error('ほかの保存で作品が更新されています。台本を読み込み直してください。');
        }
        const storedScript = fresh.card.data.extensions?.byobu;
        if (!storedScript || !Array.isArray(storedScript.lines)) throw Error('台本がありません。');
        const plan = deleting
          ? planTakeDraftDelete(storedScript, index, options)
          : planTakeDraftSave(storedScript, index, next, options);
        const issue = scriptEditIssue(plan.script);
        if (issue) throw Error(issue);
        const nextCard = {
          ...fresh.card,
          data: {
            ...fresh.card.data,
            extensions: {
              ...(fresh.card.data.extensions ?? {}),
              byobu: plan.script,
            },
          },
        };
        const nextRecord: CartridgeRecord = { ...fresh, card: nextCard };
        const stillCurrent = get().activeCartridge;
        if (!stillCurrent || stillCurrent.id !== workId || !sameValue(stillCurrent.card, baseSnapshot)) {
          throw Error('作品が切り替わったか、ほかの保存で更新されたため下書きの操作を中止しました。');
        }
        await db.cartridges.put(nextRecord);
        updatedRecord = nextRecord;
        result = {
          line: plan.lineIndex,
          lineId: plan.lineId,
          draft: deleting ? null : (plan as TakeDraftSavePlan).draft,
        };
      });
    } catch (e) {
      throw takeDraftError(e, deleting ? 'delete' : 'save');
    }
    if (!updatedRecord || !result) throw Error('下書きを保存できませんでした。');
    invalidateStructureHistoryFor(workId);
    const record = updatedRecord;
    const value = result;
    set(state => {
      if (state.activeCartridge?.id !== workId) return {};
      return {
        activeCartridge: record,
        cartridges: state.cartridges.map(c => (c.id === workId ? record : c)),
      };
    });
    return value;
  },

  changeScriptSpeaker: async (index: number, speaker: string, decision: SpeakerDecision, includeOffstage?: boolean) => {
    const work = get().activeCartridge;
    if (!work) throw Error('作品が開かれていません。');
    const workId = work.id;
    if (typeof speaker !== 'string' || !speaker) throw Error('変更後の話者が指定されていません。');
    if (decision !== 'detach' && decision !== 'keep' && decision !== 'pending') {
      throw Error('音声の扱いが不正です。');
    }
    if (includeOffstage !== undefined && typeof includeOffstage !== 'boolean') {
      throw Error('舞台外話者の指定が不正です。');
    }
    if (!Number.isInteger(index) || index < 0) throw Error('行番号が不正です。');
    assertStructureReady('話者を変更');
    const baseSnapshot = structuredClone(work.card);
    const ownerMatch = ttsClient.ownerId() === workId;
    let updatedRecord: CartridgeRecord | undefined;
    let nextScript: any;
    let blockedLines: number[] = [];
    let detachChoiceId: string | undefined;
    let restoreUpdate: Array<{ line: number; choiceId?: string; persisted?: boolean }> = [];
    try {
      await db.transaction('rw', db.cartridges, db.audio, async () => {
        const fresh = await freshWork(workId);
        if (!fresh) throw Error('作品が見つかりません。');
        const current = get().activeCartridge;
        if (!current || current.id !== workId) throw Error('作品が切り替わったため話者の変更を中止しました。');
        if (!sameValue(fresh.card, baseSnapshot) || !sameValue(current.card, baseSnapshot)) {
          throw Error('ほかの保存で作品が更新されています。台本を読み込み直してください。');
        }
        const storedScript = fresh.card.data.extensions?.byobu;
        if (!storedScript || !Array.isArray(storedScript.lines)) throw Error('台本がありません。');
        if (index >= storedScript.lines.length) throw Error('行番号が不正です。');
        const prior = decision === 'detach' && ownerMatch ? ttsClient.chosen(index) : undefined;
        const planned = applySpeakerChange(storedScript, index, speaker, decision, {
          detachedTakeId: prior && prior.line === index && ttsClient.canPersistTake(prior) ? prior.id : undefined,
          includeOffstage: includeOffstage === true,
        });
        const issue = scriptEditIssue(planned);
        if (issue) throw Error(issue);

        const rows = await db.audio.where('owner').equals(workId).toArray();
        if (ownerMatch) {
          validateLiveAudioAgainstRows(
            ttsClient as unknown as Parameters<typeof validateLiveAudioAgainstRows>[0],
            rows,
            storedScript.lines.length,
          );
        }
        const decoder = new TextDecoder();
        const dbChoices = new Map<number, string>();
        for (const row of rows) {
          if (!row.key.startsWith('choice:')) continue;
          const line = Number(row.key.slice(7));
          if (Number.isInteger(line)) dbChoices.set(line, decoder.decode(row.data));
        }
        const memoryChoiceId = ownerMatch ? ttsClient.getChoiceId(index) : undefined;
        const dbChoiceId = dbChoices.get(index);
        if (decision === 'detach') {
          detachChoiceId = memoryChoiceId ?? dbChoiceId;
          if (dbChoiceId !== undefined) {
            await db.audio.delete([workId, 'choice:' + index]);
            dbChoices.delete(index);
          }
        } else if (decision === 'keep') {
          const detachedChoice = ownerMatch ? ttsClient.getDetachedChoice(index) : undefined;
          const take = detachedChoice ? ttsClient.findTake(detachedChoice) : undefined;
          if (detachedChoice && take && take.line === index) {
            const persisted = ownerMatch && ttsClient.canPersistTake(take);
            if (persisted && !dbChoices.has(index)) {
              await db.audio.put({
                owner: workId,
                key: 'choice:' + index,
                data: new TextEncoder().encode(detachedChoice).buffer,
              });
              dbChoices.set(index, detachedChoice);
            }
            restoreUpdate = [{ line: index, choiceId: detachedChoice, persisted }];
          }
        }

        const hasChoice = (line: number) => {
          if (line === index && decision === 'detach') return false;
          return (ownerMatch && ttsClient.getChoiceId(line) !== undefined) || dbChoices.has(line);
        };
        blockedLines = stalePlaybackLines(planned, hasChoice);

        const nextCard = {
          ...fresh.card,
          data: {
            ...fresh.card.data,
            extensions: {
              ...(fresh.card.data.extensions ?? {}),
              byobu: planned,
            },
          },
        };
        const nextRecord: CartridgeRecord = { ...fresh, card: nextCard };
        const stillCurrent = get().activeCartridge;
        if (!stillCurrent || stillCurrent.id !== workId || !sameValue(stillCurrent.card, baseSnapshot)) {
          throw Error('作品が切り替わったか、ほかの保存で更新されたため変更を中止しました。');
        }
        await db.cartridges.put(nextRecord);
        updatedRecord = nextRecord;
        nextScript = planned;
      });
    } catch (e) {
      if (isStructureConflictError(e)) invalidateStructureHistoryFor(workId);
      throw scriptSaveError(e);
    }
    if (!updatedRecord || !nextScript) throw Error('話者を変更できませんでした。');
    invalidateStructureHistoryFor(workId);
    const finalRecord = updatedRecord;
    const finalScript = nextScript;
    const finalBlocked = blockedLines;
    // The DB commit is the operation boundary. Apply live state best-effort and
    // never write a compensating rollback that could overwrite another connection (D1).
    const liveOwned = ttsClient.ownerId() === workId;
    const ttsBefore = liveOwned ? ttsClient.snapshotLineState() : undefined;
    try {
      ttsClient.applySavedLineAudio(workId, {
        detach: decision === 'detach' ? [{ line: index, choiceId: detachChoiceId }] : [],
        restore: restoreUpdate,
      });
      ttsClient.setStaleLines(workId, finalBlocked);
    } catch {
      if (ttsBefore && ttsClient.ownerId() === workId) {
        try { ttsClient.restoreLineState(ttsBefore); } catch { /* memory only */ }
      }
    }
    if (ttsClient.ownerId() === workId) {
      if (get().activeCartridge?.id === workId && get().castTurn) get().clearScene();
      else ttsClient.stopPlaybackOnly();
    }
    const notice = decision === 'keep'
      ? '話者を変更し、変更前の音声を残しました。'
      : decision === 'pending'
        ? '話者を変更し、音声を確認待ちにしました。'
        : '話者を変更し、変更前の音声を解除しました。';
    set(state => {
      const cartridges = state.cartridges.map(c => (c.id === workId ? finalRecord : c));
      if (state.activeCartridge?.id !== workId) return { cartridges };
      return {
        cartridges,
        activeCartridge: finalRecord,
        nativeStage: isLegacyFufSession(state.activeSession) ? null : (nativeVars(finalScript) ?? state.nativeStage),
        notice,
      };
    });
  },

  saveLook: async (index: number, id: string, look: Look | null, scope: LookScope | 'wear', baseScript: any) => {
    const work = get().activeCartridge;
    if (!work) throw Error('作品が開かれていません。');
    const workId = work.id;
    if (!Number.isInteger(index) || index < 0) throw Error('行番号が不正です。');
    if (typeof id !== 'string' || !id) throw Error('指定した人物が配役にありません。');
    if (scope !== 'line' && scope !== 'forward' && scope !== 'wear') throw Error('見た目の保存範囲が不正です。');
    if (!baseScript || typeof baseScript !== 'object' || Array.isArray(baseScript)) {
      throw Error('台本がありません。');
    }
    const baseSnapshot = structuredClone(work.card);
    const baseExpected = structuredClone(baseScript);
    let updatedRecord: CartridgeRecord | undefined;
    let nextScript: any;
    try {
      // Only the cartridge row is written: appearance edits never touch audio rows.
      await db.transaction('rw', db.cartridges, async () => {
        const fresh = await freshWork(workId);
        if (!fresh) throw Error('作品が見つかりません。');
        const current = get().activeCartridge;
        if (!current || current.id !== workId) throw Error('作品が切り替わったため見た目の保存を中止しました。');
        if (!sameValue(fresh.card, baseSnapshot) || !sameValue(current.card, baseSnapshot)) {
          throw Error('ほかの保存で作品が更新されています。台本を読み込み直してください。');
        }
        const storedScript = fresh.card.data.extensions?.byobu;
        if (!storedScript || !Array.isArray(storedScript.lines)) throw Error('台本がありません。');
        if (!sameValue(baseExpected, storedScript)) {
          throw Error('ほかの保存で作品が更新されています。台本を読み込み直してください。');
        }
        const planned = applyLook(storedScript, index, id, look, scope);
        const issue = scriptEditIssue(planned);
        if (issue) throw Error(issue);
        const nextCard = {
          ...fresh.card,
          data: {
            ...fresh.card.data,
            extensions: {
              ...(fresh.card.data.extensions ?? {}),
              byobu: planned,
            },
          },
        };
        const nextRecord: CartridgeRecord = { ...fresh, card: nextCard };
        const stillCurrent = get().activeCartridge;
        if (!stillCurrent || stillCurrent.id !== workId || !sameValue(stillCurrent.card, baseSnapshot)) {
          throw Error('作品が切り替わったか、ほかの保存で更新されたため保存を中止しました。');
        }
        await db.cartridges.put(nextRecord);
        updatedRecord = nextRecord;
        nextScript = planned;
      });
    } catch (e) {
      if (isStructureConflictError(e)) invalidateStructureHistoryFor(workId);
      throw scriptSaveError(e);
    }
    if (!updatedRecord || !nextScript) throw Error('見た目を保存できませんでした。');
    // Structural undo entries carry full script snapshots; appearance edits
    // invalidate them so an undo can never overwrite the saved look.
    invalidateStructureHistoryFor(workId);
    const finalRecord = updatedRecord;
    const finalScript = nextScript;
    const notice = look === null
      ? '見た目の指定を解除しました。'
      : scope !== 'line'
        ? '見た目をこの行から保存しました。'
        : '見た目をこの行だけ保存しました。';
    set(state => {
      const cartridges = state.cartridges.map(c => (c.id === workId ? finalRecord : c));
      if (state.activeCartridge?.id !== workId) {
        return { cartridges };
      }
      return {
        cartridges,
        activeCartridge: finalRecord,
        // The line that is shown is still the same one.
        ...(state.stagePosition && state.stagePosition.owner === state.activeCartridge ? { stagePosition: { ...state.stagePosition, owner: finalRecord } } : {}),
        nativeStage: isLegacyFufSession(state.activeSession) ? null : (nativeVars(finalScript) ?? state.nativeStage),
        notice,
      };
    });
  },

  saveCastCue: async (index: number, timing: CastTiming, cue: CastCue, baseScript: any, allowOffstage: boolean) => {
    const work = get().activeCartridge;
    if (!work) throw Error('作品が開かれていません。');
    const workId = work.id;
    if (!Number.isInteger(index) || index < 0) throw Error('行番号が不正です。');
    if (timing !== 'start' && timing !== 'end') throw Error('演出のタイミングが不正です。');
    if (!cue || typeof cue !== 'object' || Array.isArray(cue)) {
      throw Error('登場・退場・交代の指定が不正です。');
    }
    if (typeof allowOffstage !== 'boolean') throw Error('舞台外話者の指定が不正です。');
    if (!baseScript || typeof baseScript !== 'object' || Array.isArray(baseScript)) {
      throw Error('台本がありません。');
    }
    const baseSnapshot = structuredClone(work.card);
    const baseExpected = structuredClone(baseScript);
    let updatedRecord: CartridgeRecord | undefined;
    let nextScript: any;
    try {
      // Only the cartridge row is written: cast cue edits never touch audio rows.
      await db.transaction('rw', db.cartridges, async () => {
        const fresh = await freshWork(workId);
        if (!fresh) throw Error('作品が見つかりません。');
        const current = get().activeCartridge;
        if (!current || current.id !== workId) throw Error('作品が切り替わったため演出の保存を中止しました。');
        if (!sameValue(fresh.card, baseSnapshot) || !sameValue(current.card, baseSnapshot)) {
          throw Error('ほかの保存で作品が更新されています。台本を読み込み直してください。');
        }
        const storedScript = fresh.card.data.extensions?.byobu;
        if (!storedScript || !Array.isArray(storedScript.lines)) throw Error('台本がありません。');
        if (!sameValue(baseExpected, storedScript)) {
          throw Error('ほかの保存で作品が更新されています。台本を読み込み直してください。');
        }
        const planned = planCastCue(storedScript, index, timing, cue);
        const warnings = offstageSpeakerWarnings(storedScript, planned);
        if (warnings.length && allowOffstage !== true) {
          const labels = warnings.slice(0, 3).map((warning) =>
            `${warning.afterLine}行目 ${warning.speakerName}`).join('、');
          throw Error(
            `舞台にいない話者（${labels}${warnings.length > 3 ? ' ほか' : ''}）がいます。`
            + '舞台外発話を許可してから保存してください。',
          );
        }
        const issue = scriptEditIssue(planned);
        if (issue) throw Error(issue);
        const nextCard = {
          ...fresh.card,
          data: {
            ...fresh.card.data,
            extensions: {
              ...(fresh.card.data.extensions ?? {}),
              byobu: planned,
            },
          },
        };
        const nextRecord: CartridgeRecord = { ...fresh, card: nextCard };
        const stillCurrent = get().activeCartridge;
        if (!stillCurrent || stillCurrent.id !== workId || !sameValue(stillCurrent.card, baseSnapshot)) {
          throw Error('作品が切り替わったか、ほかの保存で更新されたため保存を中止しました。');
        }
        await db.cartridges.put(nextRecord);
        updatedRecord = nextRecord;
        nextScript = planned;
      });
    } catch (e) {
      if (isStructureConflictError(e)) invalidateStructureHistoryFor(workId);
      throw scriptSaveError(e);
    }
    if (!updatedRecord || !nextScript) throw Error('演出を保存できませんでした。');
    // Structural undo entries carry full script snapshots; cue edits invalidate
    // them so an undo can never overwrite the saved cast event.
    invalidateStructureHistoryFor(workId);
    const finalRecord = updatedRecord;
    const finalScript = nextScript;
    const cleared = timing === 'start'
      ? finalScript.lines[index].enter === undefined
        && finalScript.lines[index].exit === undefined
        && finalScript.lines[index].replace === undefined
      : finalScript.lines[index].afterCast === undefined;
    const notice = cleared
      ? (timing === 'start' ? '登場・退場・交代の演出を解除しました。' : '終了時の登場・退場・交代を解除しました。')
      : (timing === 'start' ? '登場・退場・交代の演出を保存しました。' : '終了時の登場・退場・交代を保存しました。');
    set(state => {
      const cartridges = state.cartridges.map(c => (c.id === workId ? finalRecord : c));
      if (state.activeCartridge?.id !== workId) {
        return { cartridges };
      }
      return {
        cartridges,
        activeCartridge: finalRecord,
        nativeStage: isLegacyFufSession(state.activeSession) ? null : (nativeVars(finalScript) ?? state.nativeStage),
        notice,
      };
    });
  },

  saveBackdropCue: async (index, timing, cue, baseScript) => {
    const work = get().activeCartridge;
    if (!work) throw Error('作品が開かれていません。');
    const workId = work.id;
    const baseSnapshot = structuredClone(work.card);
    const baseExpected = structuredClone(baseScript);
    const stale = () => Error('ほかの保存で作品が更新されています。台本を読み込み直してください。');
    let updatedRecord: CartridgeRecord | undefined;
    try {
      await db.transaction('rw', [db.cartridges, db.assets, db.lineTrash], async () => {
        const fresh = await freshWork(workId);
        if (!fresh) throw Error('作品が見つかりません。');
        const storedScript = fresh.card.data.extensions?.byobu;
        if (!sameValue(fresh.card, baseSnapshot) || !sameValue(baseExpected, storedScript)) throw stale();
        const planned = planBackdropCue(storedScript, index, timing, cue);
        const issue = scriptEditIssue(planned);
        if (issue) throw Error(issue);
        if (cue?.op === 'show') {
          const asset = await db.assets.get([workId, cue.asset]);
          if (!asset?.mime.startsWith('image/')) throw Error(`背景の画像「${cue.asset}」が見つかりません。`);
        }
        const current = get().activeCartridge;
        if (!current || current.id !== workId) throw Error('作品が切り替わったため演出の保存を中止しました。');
        if (!sameValue(current.card, baseSnapshot)) throw stale();
        updatedRecord = {
          ...fresh,
          card: {
            ...fresh.card,
            data: { ...fresh.card.data, extensions: { ...(fresh.card.data.extensions ?? {}), byobu: planned } },
          },
        };
        const edited = storedScript?.lines[index];
        if (edited?.lineId && !sameValue(edited.backdrop?.start, planned.lines[index].backdrop?.start)) {
          await claimBackdropCue(workId, edited.lineId);
        }
        await db.cartridges.put(updatedRecord);
      });
    } catch (e) {
      if (isStructureConflictError(e)) invalidateStructureHistoryFor(workId);
      throw scriptSaveError(e);
    }
    const finalRecord = updatedRecord as CartridgeRecord;
    // Structural undo restores whole scripts and would drop this cue.
    invalidateStructureHistoryFor(workId);
    set((state) => ({
      cartridges: state.cartridges.map((c) => (c.id === workId ? finalRecord : c)),
      ...(state.activeCartridge?.id === workId ? { activeCartridge: finalRecord } : {}),
      notice: cue ? '背景の切り替えを保存しました。' : '背景の切り替えを解除しました。',
    }));
  },

  setLineInfoOnly: async (index: number, infoOnly: boolean) => {
    const work = get().activeCartridge;
    if (!work) throw Error('作品が開かれていません。');
    const workId = work.id;
    if (!Number.isInteger(index) || index < 0) throw Error('行番号が不正です。');
    if (typeof infoOnly !== 'boolean') throw Error('情報のみの指定は真偽値で指定してください。');
    assertStructureReady(infoOnly ? '情報のみに切り替え' : '情報のみを解除');
    const baseSnapshot = structuredClone(work.card);
    let updatedRecord: CartridgeRecord | undefined;
    let nextScript: any;
    try {
      // Only the cartridge row is written: info-only edits preserve audio rows,
      // takes, memos and adopted choices exactly as they are.
      await db.transaction('rw', db.cartridges, async () => {
        const fresh = await freshWork(workId);
        if (!fresh) throw Error('作品が見つかりません。');
        const current = get().activeCartridge;
        if (!current || current.id !== workId) throw Error('作品が切り替わったため情報のみの切り替えを中止しました。');
        if (!sameValue(fresh.card, baseSnapshot) || !sameValue(current.card, baseSnapshot)) {
          throw Error('ほかの保存で作品が更新されています。台本を読み込み直してください。');
        }
        const storedScript = fresh.card.data.extensions?.byobu;
        if (!storedScript || !Array.isArray(storedScript.lines)) throw Error('台本がありません。');
        if (index >= storedScript.lines.length) throw Error('行番号が不正です。');
        const planned = setLineInfoOnly(storedScript, index, infoOnly);
        const issue = scriptEditIssue(planned);
        if (issue) throw Error(issue);
        const nextCard = {
          ...fresh.card,
          data: {
            ...fresh.card.data,
            extensions: {
              ...(fresh.card.data.extensions ?? {}),
              byobu: planned,
            },
          },
        };
        const nextRecord: CartridgeRecord = { ...fresh, card: nextCard };
        const stillCurrent = get().activeCartridge;
        if (!stillCurrent || stillCurrent.id !== workId || !sameValue(stillCurrent.card, baseSnapshot)) {
          throw Error('作品が切り替わったか、ほかの保存で更新されたため保存を中止しました。');
        }
        await db.cartridges.put(nextRecord);
        updatedRecord = nextRecord;
        nextScript = planned;
      });
    } catch (e) {
      if (isStructureConflictError(e)) invalidateStructureHistoryFor(workId);
      throw scriptSaveError(e);
    }
    if (!updatedRecord || !nextScript) throw Error('情報のみの設定を保存できませんでした。');
    // Structural undo entries carry full script snapshots; this edit invalidates
    // them so an older undo cannot overwrite the manual marker.
    invalidateStructureHistoryFor(workId);
    const finalRecord = updatedRecord;
    const finalScript = nextScript;
    const notice = infoOnly
      ? 'この行を情報のみにしました。音声は生成・再生されず、既存の音声・テイクは保持されます。'
      : '情報のみを解除しました。';
    set(state => {
      const cartridges = state.cartridges.map(c => (c.id === workId ? finalRecord : c));
      if (state.activeCartridge?.id !== workId) {
        return { cartridges };
      }
      return {
        cartridges,
        activeCartridge: finalRecord,
        nativeStage: isLegacyFufSession(state.activeSession) ? null : (nativeVars(finalScript) ?? state.nativeStage),
        notice,
      };
    });
  },

  saveWorkTerms: async (workId, language, terms) => {
    const id = typeof workId === 'string' ? workId.trim() : '';
    if (!id) throw Error('用語を保存する作品が指定されていません。');
    const lang = typeof language === 'string' ? language.trim() : '';
    if (!lang) throw Error('用語の言語が指定されていません。');
    if (!Array.isArray(terms)) throw Error('用語の指定が不正です。');
    const normalized: Array<{source: string; target: string; reading?: string}> = [];
    for (const raw of terms) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error('用語の指定が不正です。');
      const source = typeof raw.source === 'string' ? raw.source.trim() : '';
      const target = typeof raw.target === 'string' ? raw.target.trim() : '';
      if (!source || !target) throw Error('用語の指定が不正です。');
      if (raw.reading !== undefined && typeof raw.reading !== 'string') throw Error('用語の指定が不正です。');
      const term: {source: string; target: string; reading?: string} = {source, target};
      const reading = typeof raw.reading === 'string' ? raw.reading.trim() : '';
      if (reading) term.reading = reading;
      normalized.push(term);
    }
    await enqueueWorkMetaSave(async () => {
      let updatedRecord: CartridgeRecord | undefined;
      await db.transaction('rw', db.cartridges, async () => {
        const fresh = await db.cartridges.get(id);
        if (!fresh || !fresh.card || !fresh.card.data) throw Error('用語を保存する作品が見つかりません。');
        const currentExtensions = (fresh.card.data.extensions ?? {}) as Record<string, any>;
        const currentTerms = currentExtensions.byobuTerms;
        const byLanguage: Record<string, any> = currentTerms && typeof currentTerms === 'object' && !Array.isArray(currentTerms)
          ? structuredClone(currentTerms)
          : {};
        Object.defineProperty(byLanguage, lang, {
          value: normalized.map((term) => ({...term})),
          enumerable: true,
          writable: true,
          configurable: true,
        });
        const nextCard = {
          ...fresh.card,
          data: {
            ...fresh.card.data,
            extensions: {
              ...currentExtensions,
              byobuTerms: byLanguage,
            },
          },
        };
        const nextRecord: CartridgeRecord = { ...fresh, card: nextCard as any };
        await db.cartridges.put(nextRecord);
        updatedRecord = nextRecord;
      });
      if (!updatedRecord) return;
      const finalRecord = updatedRecord;
      set((state) => ({
        cartridges: state.cartridges.map((c) => (c.id === id ? finalRecord : c)),
        ...(state.activeCartridge?.id === id ? { activeCartridge: finalRecord } : {}),
      }));
    });
  },

  createTranslationCopy: async (input) => {
    const raw = input as { workId?: unknown; source?: unknown; translated?: unknown; language?: unknown } | null;
    const workId = raw && typeof raw.workId === 'string' ? raw.workId.trim() : '';
    if (!workId) throw Error('作品が指定されていません。');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)
      || !Array.isArray(raw.source) || !Array.isArray(raw.translated)) {
      throw Error('翻訳版の指定が不正です。');
    }
    let created: CartridgeRecord | undefined;
    try {
      await db.transaction('rw', [db.cartridges, db.assets], async () => {
        const fresh = await freshWork(workId);
        if (!fresh) throw Error('作品が見つかりません。');
        const storedScript = fresh.card?.data?.extensions?.byobu;
        if (!storedScript) throw Error('台本がありません。');
        // The source array must match both the stored script and the active
        // screen snapshot (when this work is open), otherwise the translation
        // was prepared against stale text.
        const plan = planTranslationCopy(storedScript, input);
        const current = get().activeCartridge;
        if (current && current.id === workId) {
          const activeScript = current.card?.data?.extensions?.byobu;
          const activeLines = Array.isArray(activeScript?.lines) ? activeScript.lines : null;
          if (activeLines && (
            activeLines.length !== input.source.length
            || activeLines.some((line: any, index: number) => !line || line.text !== input.source[index])
          )) {
            throw Error('翻訳元の本文が現在の台本と一致しません。台本を読み込み直してください。');
          }
        }

        const assets = await db.assets.where('cartridgeId').equals(workId).toArray();
        const existingNames = (await db.cartridges.toArray()).map((cart) => cart.name);
        const title = translationCopyTitle(fresh.name, plan.language, existingNames);

        let newId = '';
        for (let attempt = 0; attempt < 10; attempt += 1) {
          const candidate = uuid();
          if (!candidate || candidate === workId) continue;
          if (await db.cartridges.get(candidate)) continue;
          if (await db.assets.where('cartridgeId').equals(candidate).count()) continue;
          newId = candidate;
          break;
        }
        if (!newId) throw Error('翻訳版のIDを作成できませんでした。');

        const nextCard = structuredClone(fresh.card);
        nextCard.data = {
          ...nextCard.data,
          name: title,
          extensions: {
            ...(nextCard.data.extensions ?? {}),
            byobu: plan.script,
          },
        };
        const record: CartridgeRecord = {
          id: newId,
          name: title,
          fileName: translationCopyFileName(title),
          importedAt: Date.now(),
          card: nextCard,
          assetCount: assets.length,
          ...(fresh.sceneManifest !== undefined
            ? { sceneManifest: structuredClone(fresh.sceneManifest) }
            : {}),
        };
        // The fresh ID must stay unheard of; never overwrite an existing work.
        if (await db.cartridges.get(newId)) throw Error('翻訳版の保存先が重複しています。');
        await db.cartridges.add(record);
        if (assets.length > 0) {
          const copiedAssets = assets.map((asset) => ({
            cartridgeId: newId,
            name: asset.name,
            mime: asset.mime,
            blob: typeof asset.blob?.slice === 'function'
              ? asset.blob.slice(0, asset.blob.size, asset.mime)
              : asset.blob,
          }));
          await db.assets.bulkAdd(copiedAssets);
        }
        created = record;
      });
    } catch (e) {
      const reason = scriptSaveError(e);
      throw reason.message === '台本を保存できませんでした。' ? new Error('翻訳版を作成できませんでした。', {cause:e}) : reason;
    }
    if (!created) throw Error('翻訳版を作成できませんでした。');
    const finalRecord = created;
    // Add only to the shelf. The original work stays active and unchanged;
    // chat sessions, audio/take rows, preferences/keys, trash and asset notes
    // are deliberately not copied.
    const cartridges = await db.cartridges.orderBy('importedAt').reverse().toArray();
    set({
      cartridges,
      notice: `翻訳版「${finalRecord.name}」を作品棚に追加しました。原作は変更していません。`,
      error: null,
    });
  },

  createLoreTranslationCopy: async (input) => {
    const raw = input as {workId?: unknown; language?: unknown; sourceSignature?: unknown; updates?: unknown} | null;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw Error('ロア翻訳版の指定が不正です。');
    }
    const workId = typeof raw.workId === 'string' ? raw.workId.trim() : '';
    if (!workId) throw Error('ロア翻訳版の元作品が指定されていません。');
    const language = typeof raw.language === 'string' ? raw.language.trim() : '';
    if (!language) throw Error('ロア翻訳版の翻訳先の言語が指定されていません。');
    if (typeof raw.sourceSignature !== 'string' || !raw.sourceSignature.trim()) {
      throw Error('ロア翻訳版の指定が不正です。');
    }
    const sourceSignature = raw.sourceSignature;
    if (!Array.isArray(raw.updates)) throw Error('ロア翻訳版の指定が不正です。');
    const updates: LoreTranslationUpdate[] = [];
    for (const rawUpdate of raw.updates) {
      if (!rawUpdate || typeof rawUpdate !== 'object' || Array.isArray(rawUpdate)) {
        throw Error('ロア翻訳版の指定が不正です。');
      }
      const index = (rawUpdate as any).index;
      if (!Number.isInteger(index) || index < 0) throw Error('ロアの行番号が不正です。');
      const content = (rawUpdate as any).content;
      if (typeof content !== 'string' || !content.trim()) {
        throw Error('翻訳後のロア本文が空の行があります。');
      }
      const rawKeys = (rawUpdate as any).keys;
      if (!Array.isArray(rawKeys) || rawKeys.some((key: unknown) => typeof key !== 'string')) {
        throw Error('ロアのキーは文字列の配列で指定してください。');
      }
      const keys = rawKeys.map((key: string) => key.trim()).filter(Boolean);
      updates.push({index, content, keys});
    }

    let created: CartridgeRecord | undefined;
    try {
      await db.transaction('rw', [db.cartridges, db.assets], async () => {
        const fresh = await freshWork(workId);
        if (!fresh) throw Error('ロア翻訳版の元作品が見つかりません。');
        const storedLore = getWorkLore(fresh.card);
        if (loreSignature(fresh.card) !== sourceSignature) {
          throw Error('ロアの内容が現在の作品と一致しません。作品を読み込み直してください。');
        }
        const current = get().activeCartridge;
        if (current && current.id === workId && loreSignature(current.card) !== sourceSignature) {
          throw Error('ロアの内容が現在の作品と一致しません。作品を読み込み直してください。');
        }
        for (const update of updates) {
          if (update.index >= storedLore.length) throw Error('ロアの行番号が不正です。');
        }

        const nextCard = applyLoreTranslationUpdates(fresh.card, updates);
        const assets = await db.assets.where('cartridgeId').equals(workId).toArray();
        const existingNames = (await db.cartridges.toArray()).map((cart) => cart.name);
        const title = translationCopyTitle(fresh.name, language, existingNames);

        let newId = '';
        for (let attempt = 0; attempt < 10; attempt += 1) {
          const candidate = uuid();
          if (!candidate || candidate === workId) continue;
          if (await db.cartridges.get(candidate)) continue;
          if (await db.assets.where('cartridgeId').equals(candidate).count()) continue;
          newId = candidate;
          break;
        }
        if (!newId) throw Error('ロア翻訳版のIDを作成できませんでした。');

        nextCard.data = {
          ...(nextCard.data ?? {}),
          name: title,
        };
        const record: CartridgeRecord = {
          id: newId,
          name: title,
          fileName: translationCopyFileName(title),
          importedAt: Date.now(),
          card: nextCard,
          assetCount: assets.length,
          ...(fresh.sceneManifest !== undefined
            ? { sceneManifest: structuredClone(fresh.sceneManifest) }
            : {}),
        };
        if (await db.cartridges.get(newId)) throw Error('ロア翻訳版の保存先が重複しています。');
        await db.cartridges.add(record);
        if (assets.length > 0) {
          const copiedAssets = assets.map((asset) => ({
            cartridgeId: newId,
            name: asset.name,
            mime: asset.mime,
            blob: typeof asset.blob?.slice === 'function'
              ? asset.blob.slice(0, asset.blob.size, asset.mime)
              : asset.blob,
          }));
          await db.assets.bulkAdd(copiedAssets);
        }
        created = record;
      });
    } catch (e) {
      const reason = scriptSaveError(e);
      throw reason.message === '台本を保存できませんでした。' ? new Error('ロア翻訳版を作成できませんでした。', {cause:e}) : reason;
    }
    if (!created) throw Error('ロア翻訳版を作成できませんでした。');
    const finalRecord = created;
    const cartridges = await db.cartridges.orderBy('importedAt').reverse().toArray();
    set({
      cartridges,
      notice: `ロア翻訳版「${finalRecord.name}」を作品棚に追加しました。原作は変更していません。`,
      error: null,
    });
  },

  saveCastCuesBatch: async (
    steps: ReadonlyArray<{ index: number; timing: CastTiming; cue: CastCue }>,
    baseScript: any,
    allowOffstage: boolean,
  ) => {
    const work = get().activeCartridge;
    if (!work) throw Error('作品が開かれていません。');
    const workId = work.id;
    if (!Array.isArray(steps) || steps.length === 0) {
      throw Error('登場・退場・交代の指定が不正です。');
    }
    for (const step of steps) {
      if (!step || typeof step !== 'object' || Array.isArray(step)) {
        throw Error('登場・退場・交代の指定が不正です。');
      }
      if (!Number.isInteger(step.index) || step.index < 0) throw Error('行番号が不正です。');
      if (step.timing !== 'start' && step.timing !== 'end') throw Error('演出のタイミングが不正です。');
      if (!step.cue || typeof step.cue !== 'object' || Array.isArray(step.cue)) {
        throw Error('登場・退場・交代の指定が不正です。');
      }
    }
    if (typeof allowOffstage !== 'boolean') throw Error('舞台外話者の指定が不正です。');
    if (!baseScript || typeof baseScript !== 'object' || Array.isArray(baseScript)) {
      throw Error('台本がありません。');
    }
    const baseSnapshot = structuredClone(work.card);
    const baseExpected = structuredClone(baseScript);
    let updatedRecord: CartridgeRecord | undefined;
    let nextScript: any;
    try {
      // Only the cartridge row is written: cast cue edits never touch audio rows.
      await db.transaction('rw', db.cartridges, async () => {
        const fresh = await freshWork(workId);
        if (!fresh) throw Error('作品が見つかりません。');
        const current = get().activeCartridge;
        if (!current || current.id !== workId) throw Error('作品が切り替わったため演出の保存を中止しました。');
        if (!sameValue(fresh.card, baseSnapshot) || !sameValue(current.card, baseSnapshot)) {
          throw Error('ほかの保存で作品が更新されています。台本を読み込み直してください。');
        }
        const storedScript = fresh.card.data.extensions?.byobu;
        if (!storedScript || !Array.isArray(storedScript.lines)) throw Error('台本がありません。');
        if (!sameValue(baseExpected, storedScript)) {
          throw Error('ほかの保存で作品が更新されています。台本を読み込み直してください。');
        }
        let cur = storedScript;
        for (const step of steps) {
          cur = planCastCue(cur, step.index, step.timing, step.cue);
        }
        validateChronology(cur);
        const warnings = offstageSpeakerWarnings(storedScript, cur);
        if (warnings.length && allowOffstage !== true) {
          const labels = warnings.slice(0, 3).map((warning) =>
            `${warning.afterLine}行目 ${warning.speakerName}`).join('、');
          throw Error(
            `舞台にいない話者（${labels}${warnings.length > 3 ? ' ほか' : ''}）がいます。`
            + '舞台外発話を許可してから保存してください。',
          );
        }
        const issue = scriptEditIssue(cur);
        if (issue) throw Error(issue);
        const nextCard = {
          ...fresh.card,
          data: {
            ...fresh.card.data,
            extensions: {
              ...(fresh.card.data.extensions ?? {}),
              byobu: cur,
            },
          },
        };
        const nextRecord: CartridgeRecord = { ...fresh, card: nextCard };
        const stillCurrent = get().activeCartridge;
        if (!stillCurrent || stillCurrent.id !== workId || !sameValue(stillCurrent.card, baseSnapshot)) {
          throw Error('作品が切り替わったか、ほかの保存で更新されたため保存を中止しました。');
        }
        await db.cartridges.put(nextRecord);
        updatedRecord = nextRecord;
        nextScript = cur;
      });
    } catch (e) {
      if (isStructureConflictError(e)) invalidateStructureHistoryFor(workId);
      throw scriptSaveError(e);
    }
    if (!updatedRecord || !nextScript) throw Error('演出を保存できませんでした。');
    // Structural undo entries carry full script snapshots; cue edits invalidate
    // them so an undo can never overwrite the saved cast event.
    invalidateStructureHistoryFor(workId);
    const finalRecord = updatedRecord;
    const finalScript = nextScript;
    const allCleared = steps.every((step) => step.timing === 'start'
      ? finalScript.lines[step.index].enter === undefined
        && finalScript.lines[step.index].exit === undefined
        && finalScript.lines[step.index].replace === undefined
      : finalScript.lines[step.index].afterCast === undefined);
    const notice = steps.length === 1
      ? (allCleared
        ? (steps[0].timing === 'start' ? '登場・退場・交代の演出を解除しました。' : '終了時の登場・退場・交代を解除しました。')
        : (steps[0].timing === 'start' ? '登場・退場・交代の演出を保存しました。' : '終了時の登場・退場・交代を保存しました。'))
      : (allCleared ? '登場・退場・交代の演出を解除しました。' : '登場・退場・交代の演出を保存しました。');
    set(state => {
      const cartridges = state.cartridges.map(c => (c.id === workId ? finalRecord : c));
      if (state.activeCartridge?.id !== workId) {
        return { cartridges };
      }
      return {
        cartridges,
        activeCartridge: finalRecord,
        nativeStage: isLegacyFufSession(state.activeSession) ? null : (nativeVars(finalScript) ?? state.nativeStage),
        notice,
      };
    });
  },

  duplicateScriptLine: async (index: number, options: DuplicateOptions) => {
    const opts = normalizeDuplicateOptions(options);
    const work = get().activeCartridge;
    if (!work) throw Error('作品が開かれていません。');
    const workId = work.id;
    if (useScriptNav.getState().dirty) {
      throw Error('未保存の本文があるため行を複製できません。先に保存するか変更を破棄してください。');
    }
    if (useDirectionNav.getState().nav) {
      throw Error('演出編集を閉じてから行を複製してください。');
    }
    if (get().castTurn) {
      throw Error('再生中は行を複製できません。停止してから操作してください。');
    }
    if (ttsClient.loadingAudio || ttsClient.generating || ttsClient.editingTake) {
      throw Error('音声の準備中は行を複製できません。完了を待ってから操作してください。');
    }
    const baseSnapshot = structuredClone(work.card);
    const ownerMatch = ttsClient.ownerId() === workId;
    let plan: DuplicateScriptPlan | undefined;
    let updatedRecord: CartridgeRecord | undefined;
    let audioUpdate: DuplicateLineAudioUpdate | undefined;
    let historyBeforeScript: any;
    let historyAfterScript: any;
    let historyBeforeRows: StructureAudioRow[] | undefined;
    let historyAfterRows: StructureAudioRow[] | undefined;
    try {
      await db.transaction('rw', db.cartridges, db.audio, async () => {
        const fresh = await freshWork(workId);
        if (!fresh) throw Error('作品が見つかりません。');
        const current = get().activeCartridge;
        if (!current || current.id !== workId) throw Error('作品が切り替わったため複製を中止しました。');
        if (!sameValue(fresh.card, baseSnapshot) || !sameValue(current.card, baseSnapshot)) {
          throw Error('ほかの保存で作品が更新されています。台本を読み込み直してください。');
        }
        const storedScript = fresh.card.data.extensions?.byobu;
        if (!storedScript) throw Error('台本がありません。');
        const lineCount = Array.isArray(storedScript.lines) ? storedScript.lines.length : 0;
        const scriptPlan = planLineDuplicate(storedScript, index, opts);
        const position = scriptPlan.position;

        const rows = await db.audio.where('owner').equals(workId).toArray();
        if (ownerMatch) {
          validateLiveAudioAgainstRows(
            ttsClient as unknown as Parameters<typeof validateLiveAudioAgainstRows>[0],
            rows,
            lineCount,
          );
        }
        const structuralBefore = pickStructureRows(rows);
        const takeRows = new Map<string, { row: typeof rows[number]; take: Take }>();
        const choiceRows = new Map<number, { row: typeof rows[number]; takeId: string }>();
        for (const row of rows) {
          if (!row.key.startsWith('take:')) continue;
          let take: any;
          try { take = JSON.parse(row.key.slice(5)); } catch { throw Error('保存済みのテイク情報が不正です。'); }
          if (!take || typeof take !== 'object' || typeof take.id !== 'string' || !take.id
            || !Number.isInteger(take.line) || take.line < 0 || take.line >= lineCount
            || typeof take.voice !== 'string' || typeof take.text !== 'string'
            || !Number.isFinite(take.seconds) || take.seconds <= 0
            || (take.seed !== undefined && (!Number.isSafeInteger(take.seed) || take.seed < 0))
            || takeRows.has(take.id)) {
            throw Error('保存済みのテイク情報が不正です。');
          }
          takeRows.set(take.id, { row, take: take as Take });
        }
        const decoder = new TextDecoder();
        for (const row of rows) {
          if (!row.key.startsWith('choice:')) continue;
          const match = /^choice:(0|[1-9]\d*)$/.exec(row.key);
          if (!match) throw Error('保存済みの採用情報が不正です。');
          const line = Number(match[1]);
          if (line >= lineCount) throw Error('保存済みの採用情報が不正です。');
          let takeId = '';
          try { takeId = decoder.decode(row.data); } catch { /* empty */ }
          const entry = takeRows.get(takeId);
          if (!entry || entry.take.line !== line) throw Error('保存済みの採用情報が不正です。');
          choiceRows.set(line, { row, takeId });
        }
        for (const row of rows) {
          if (!row.key.startsWith('note:')) continue;
          if (!takeRows.has(row.key.slice(5))) throw Error('保存済みのテイクメモが不正です。');
        }

        // Resolve the selected line's adopted audio from live state or stored rows.
        let sourceTake: Take | undefined;
        let sourceChoiceId: string | undefined;
        let sourcePersisted = false;
        const liveChoiceId = ownerMatch ? ttsClient.getChoiceId(index) : undefined;
        const dbChoiceId = choiceRows.get(index)?.takeId;
        if (liveChoiceId !== undefined) {
          const liveTake = ttsClient.findTake(liveChoiceId);
          if (!liveTake || liveTake.line !== index) throw Error('採用テイクの状態が不正です。');
          sourceTake = structuredClone(liveTake);
          sourceChoiceId = liveChoiceId;
          const persistedEntry = takeRows.get(liveChoiceId);
          if (persistedEntry) {
            if (dbChoiceId !== undefined && dbChoiceId !== liveChoiceId) {
              throw Error('採用状態がほかの画面で更新されています。台本を読み込み直してください。');
            }
            if (persistedEntry.take.line !== liveTake.line
              || persistedEntry.take.voice !== liveTake.voice
              || persistedEntry.take.text !== liveTake.text
              || persistedEntry.take.seed !== liveTake.seed
              || persistedEntry.take.seconds !== liveTake.seconds) {
              throw Error('採用テイクがほかの画面で更新されています。台本を読み込み直してください。');
            }
            sourceTake = structuredClone(persistedEntry.take);
            sourcePersisted = true;
          } else {
            if (ttsClient.canPersistTake(liveTake)) {
              throw Error('保存済みテイクが見つかりません。台本を読み込み直してください。');
            }
            if (ttsClient.temporaryTakeData(liveTake.id) === undefined) {
              throw Error('一時テイクの音声を読み込めません。');
            }
          }
        } else if (dbChoiceId !== undefined) {
          const entry = takeRows.get(dbChoiceId);
          if (!entry) throw Error('保存済みの採用情報が不正です。');
          sourceTake = structuredClone(entry.take);
          sourceChoiceId = dbChoiceId;
          sourcePersisted = true;
        }

        const deletes: string[] = [];
        const puts: Array<{ owner: string; key: string; data: ArrayBuffer }> = [];
        const keyMap = new Map<string, string>();
        for (const { row, take } of takeRows.values()) {
          if (take.line <= index) continue;
          const shifted: Take = { ...take, line: take.line + 1 };
          const newKey = 'take:' + JSON.stringify(shifted);
          keyMap.set(row.key, newKey);
          deletes.push(row.key);
          puts.push({ owner: workId, key: newKey, data: row.data.slice(0) });
        }
        for (const [line, { row, takeId }] of choiceRows) {
          void takeId;
          if (line <= index) continue;
          const newKey = 'choice:' + (line + 1);
          keyMap.set(row.key, newKey);
          deletes.push(row.key);
          puts.push({ owner: workId, key: newKey, data: row.data.slice(0) });
        }

        const addedSavedKeys: string[] = [];
        let newTake: Take | undefined;
        let newTakePersisted = false;
        let newChoicePersisted = false;
        let tempData: ArrayBuffer | undefined;
        if (opts.voice && sourceTake) {
          const usedTakeIds = new Set<string>([
            ...takeRows.keys(),
            ...ttsClient.takes.map((t) => t.id),
          ]);
          let id: string;
          do { id = uuid(); } while (usedTakeIds.has(id));
          newTake = { ...sourceTake, id, line: position };
          if (sourcePersisted) {
            const sourceRow = takeRows.get(sourceTake.id);
            if (!sourceRow) throw Error('保存済みテイクが見つかりません。');
            newTakePersisted = true;
            const newKey = 'take:' + JSON.stringify(newTake);
            puts.push({ owner: workId, key: newKey, data: sourceRow.row.data.slice(0) });
            addedSavedKeys.push(newKey);
            newChoicePersisted = dbChoiceId === sourceTake.id || (ownerMatch && ttsClient.saveEnabled);
            if (newChoicePersisted) {
              const choiceKey = 'choice:' + position;
              puts.push({
                owner: workId,
                key: choiceKey,
                data: new TextEncoder().encode(newTake.id).buffer,
              });
              addedSavedKeys.push(choiceKey);
            }
          } else {
            const sourceTemp = ttsClient.temporaryTakeData(sourceTake.id);
            if (!sourceTemp) throw Error('一時テイクの音声を読み込めません。');
            tempData = sourceTemp.slice(0);
          }
        }

        const occupied = new Set(rows.map((row) => row.key));
        for (const key of deletes) occupied.delete(key);
        for (const put of puts) {
          if (occupied.has(put.key)) throw Error('保存先の音声情報が重複しています。');
          occupied.add(put.key);
        }
        if (deletes.length) {
          await db.audio.bulkDelete(deletes.map((key): [string, string] => [workId, key]));
        }
        if (puts.length) await db.audio.bulkPut(puts);
        const structuralAfter = pickStructureRows(await db.audio.where('owner').equals(workId).toArray());

        const nextCard = {
          ...fresh.card,
          data: {
            ...fresh.card.data,
            extensions: {
              ...(fresh.card.data.extensions ?? {}),
              byobu: scriptPlan.nextScript,
            },
          },
        };
        const nextRecord: CartridgeRecord = { ...fresh, card: nextCard };
        const stillCurrent = get().activeCartridge;
        if (!stillCurrent || stillCurrent.id !== workId || !sameValue(stillCurrent.card, baseSnapshot)) {
          throw Error('作品が切り替わったか、ほかの保存で更新されたため複製を中止しました。');
        }
        await db.cartridges.put(nextRecord);
        plan = scriptPlan;
        updatedRecord = nextRecord;
        historyBeforeScript = structuredClone(storedScript);
        historyAfterScript = structuredClone(scriptPlan.nextScript);
        historyBeforeRows = structuralBefore;
        historyAfterRows = structuralAfter;
        audioUpdate = {
          index,
          position,
          voice: opts.voice,
          keyMap,
          sourceChoiceId,
          newTake,
          newTakePersisted,
          newChoicePersisted,
          tempData,
          addedSavedKeys,
        };
      });
    } catch (e) {
      if (isStructureConflictError(e)) invalidateStructureHistoryFor(workId);
      throw scriptSaveError(e);
    }
    if (!plan || !updatedRecord || !audioUpdate) throw Error('台本の行を複製できませんでした。');
    const finalPlan = plan;
    const finalRecord = updatedRecord;
    const finalAudio = audioUpdate;
    const liveOwned = ttsClient.ownerId() === workId;
    const ttsBefore = liveOwned ? ttsClient.snapshotLineState() : undefined;
    const cursorBefore = captureStructureCursorState();
    // DB commit is the operation boundary; apply live state best-effort without
    // compensating the committed rows/card (D1).
    try {
      ttsClient.applyDuplicatedLine(workId, finalAudio);
    } catch {
      if (ttsBefore && ttsClient.ownerId() === workId) {
        try { ttsClient.restoreLineState(ttsBefore); } catch { /* memory only */ }
      }
    }
    set((state) => {
      const cartridges = state.cartridges.map((c) => (c.id === workId ? finalRecord : c));
      if (state.activeCartridge?.id !== workId) return { cartridges };
      let stagePosition = state.stagePosition;
      if (stagePosition && (stagePosition.owner === work || (stagePosition.owner as any)?.id === workId)) {
        stagePosition = {
          ...stagePosition,
          owner: finalRecord,
          index: shiftLineIndex(stagePosition.index, index),
        };
      }
      return {
        cartridges,
        activeCartridge: finalRecord,
        nativeStage: isLegacyFufSession(state.activeSession) ? null : (nativeVars(finalPlan.nextScript) ?? state.nativeStage),
        stagePosition,
      };
    });
    if (get().activeCartridge?.id !== workId) return;
    useScriptNav.setState((state) => ({
      index: shiftLineIndex(state.index, index),
      takeLine: state.takeLine === null ? null : shiftLineIndex(state.takeLine, index),
    }));
    const soundState = useSoundNav.getState();
    useSoundNav.setState({
      line: soundState.line === null ? null : shiftLineIndex(soundState.line, index),
      preview: soundState.preview
        ? { ...soundState.preview, line: shiftLineIndex(soundState.preview.line, index) }
        : null,
    });
    if (historyBeforeScript !== undefined && historyAfterScript !== undefined
      && historyBeforeRows && historyAfterRows) {
      const cursorAfter = captureStructureCursorState();
      const ttsAfter = ttsClient.snapshotLineState();
      const pushed = structureHistory.push({
        workId,
        beforeScript: historyBeforeScript,
        afterScript: historyAfterScript,
        beforeRows: historyBeforeRows,
        afterRows: historyAfterRows,
        beforeLive: ttsBefore ?? ttsAfter,
        afterLive: ttsAfter,
        beforeCursor: cursorBefore,
        afterCursor: cursorAfter,
      });
      refreshStructureHistoryFlags();
      if (pushed.dropped) structureDroppedNotice();
    }
  },

  changeScriptStructure: async (index: number, asked: StructureOp, materials = [], previewCg) => {
    let op = asked;
    const work = get().activeCartridge;
    if (!work) throw Error('作品が開かれていません。');
    const workId = work.id;
    if (!op || typeof op !== 'object' || Array.isArray(op)) throw Error('構造変更の指定が不正です。');
    if (op.kind === 'insert') {
      if (typeof op.before !== 'boolean') throw Error('挿入位置の指定が不正です。');
    } else if (op.kind === 'scene') {
      if (typeof op.before !== 'boolean') throw Error('挿入位置の指定が不正です。');
    } else if (op.kind === 'move') {
      if (!Number.isInteger(op.to) || op.to < 0) throw Error('移動先の行番号が不正です。');
    } else if (op.kind === 'dramatize') {
      if (typeof op.source !== 'string') throw Error('分割元の本文が指定されていません。');
      if (!Array.isArray(op.parts)) throw Error('分割後の行が指定されていません。');
      if (op.parts.length < 2) throw Error('行を分割するには2つ以上の本文が必要です。');
    } else if (op.kind === 'dramaBatch') {
      if (!Array.isArray(op.rows) || op.rows.length === 0) {
        throw Error('一括分割する行が指定されていません。');
      }
    } else if (op.kind !== 'delete') {
      throw Error('構造変更の指定が不正です。');
    }
    if (!Number.isInteger(index) || index < 0) throw Error('行番号が不正です。');
    if (op.kind === 'move' && op.to === index) {
      throw Error('現在と同じ位置のため移動できません。別の移動先を選んでください。');
    }
    assertStructureReady(op.kind === 'dramatize' ? '行の分割' : op.kind === 'dramaBatch' ? '行の一括分割' : '行の追加・削除・移動');
    if (materials.length && op.kind !== 'scene') throw Error('構造変更の指定が不正です。');
    const baseSnapshot = structuredClone(work.card);
    const ownerMatch = ttsClient.ownerId() === workId;
    let updatedRecord: CartridgeRecord | undefined;
    let change: StructureChange | undefined;
    let oldScript: any;
    let nextScript: any;
    let beforeRows: StructureAudioRow[] | undefined;
    let afterRows: StructureAudioRow[] | undefined;
    let newLineCount = 0;
    let createdTrashId: string | null = null;
    let deletedIndex: number | undefined;
    let sceneAssets: string[] = [];
    try {
      await withMeta((moved) => db.transaction('rw', [db.assetTrash, db.cartridges, db.audio, db.lineTrash, db.lineTrashAudio, db.assets], async () => {
        const fresh = await freshWork(workId);
        if (!fresh) throw Error('作品が見つかりません。');
        const current = get().activeCartridge;
        if (!current || current.id !== workId) throw Error('作品が切り替わったため変更を中止しました。');
        if (!sameValue(fresh.card, baseSnapshot) || !sameValue(current.card, baseSnapshot)) {
          throw Error('ほかの保存で作品が更新されています。台本を読み込み直してください。');
        }
        const rawScript = fresh.card.data.extensions?.byobu;
        if (!rawScript || !Array.isArray(rawScript.lines)) throw Error('台本がありません。');
        // Normalize line IDs once so plan, archive and stored history share the
        // exact same snapshot (D2).
        const storedScript = ensureLineIds(rawScript);
        const storedCount = storedScript.lines.length;
        let assetCount = fresh.assetCount;
        if (op.kind === 'scene') {
          // Existing CG is a reference to the author's preview, not merely a filename.
          if (previewCg) {
            const row = await db.assets.get([workId, previewCg.name]);
            if (!row || row.name !== op.cg || !row.mime.startsWith('image/') || !await Dexie.waitFor(sameBytes(row.blob, previewCg.blob))) {
              throw Error('選んだ画像が変更または削除されました。画像を選び直し、案を確認してください。');
            }
          }
          // Lines, sounds and picture are stored together or not at all.
          const keys = (await db.assets.where('cartridgeId').equals(workId).primaryKeys()) as Array<[string, string]>;
          const taken = new Set(keys.map(([, name]) => name)), names = new Map<string, string>(), insertedNames: string[] = [];
          if (keys.length + materials.length > 3000) throw Error('この作品の素材数が上限（3000件）に達しています。');
          for (const { name, blob, mime } of materials) {
            const free = uniqueAssetName(name, taken);
            taken.add(free);
            names.set(name, free);
            insertedNames.push(free);
            await db.assets.put({ cartridgeId: workId, name: free, blob, mime });
          }
          await startMaterials(workId, insertedNames, moved);
          const real = (name: string) => names.get(name) ?? name;
          op = { ...op, ...(op.cg ? { cg: real(op.cg) } : {}), rows: op.rows.map((r) => ({ ...r, ...(r.sounds ? { sounds: r.sounds.map((s) => ({ ...s, asset: real(s.asset) })) } : {}) })) };
          sceneAssets = [...new Set([...(op.cg ? [op.cg] : []), ...op.rows.flatMap((r) => (r.sounds ?? []).map((s) => s.asset))])];
          const gone = sceneAssets.find((name) => !taken.has(name));
          if (gone) throw Error(`参照されている素材「${gone}」が見つかりません。`);
          assetCount = taken.size;
        }
        const plannedScript = planStructure(storedScript, index, op);
        if (op.kind === 'move' && plannedScript?.cast && typeof plannedScript.cast === 'object'
          && Object.entries(plannedScript.cast).some(([id, actor]: [string, any]) =>
            id !== 'narrator' && actor && typeof actor === 'object' && Number.isInteger(actor.slot) && actor.slot > 0)) {
          validateChronology(plannedScript);
        }
        const inferred = inferStructureChange(storedScript, plannedScript, index, op);
        const issue = scriptEditIssue(plannedScript);
        if (issue) throw Error(issue);
        const rows = await db.audio.where('owner').equals(workId).toArray();
        if (ownerMatch) {
          validateLiveAudioAgainstRows(
            ttsClient as unknown as Parameters<typeof validateLiveAudioAgainstRows>[0],
            rows,
            storedCount,
          );
          if (inferred.kind === 'dramatize') {
            const liveIssue = liveDramatizeTargetAudioIssue(inferred.index);
            if (liveIssue) throw Error(liveIssue);
          } else if (inferred.kind === 'dramaBatch') {
            for (const row of inferred.rows) {
              const liveIssue = liveDramatizeTargetAudioIssue(row.index);
              if (liveIssue) throw Error(liveIssue);
            }
          }
        }
        const rowPlan = planStructureAudioRows(rows, storedCount, inferred, workId);
        const structuralBefore = pickStructureRows(rows);
        const structuralAfter = pickStructureRows(rowPlan.afterRows);
        if (inferred.kind === 'delete' && op.kind === 'delete') {
          createdTrashId = await archiveDeletedLine(workId, storedScript, inferred.index, rows, op);
          deletedIndex = inferred.index;
        }
        if (rowPlan.deletes.length) {
          await db.audio.bulkDelete(rowPlan.deletes.map((key): [string, string] => [workId, key]));
        }
        if (rowPlan.puts.length) {
          await db.audio.bulkPut(rowPlan.puts.map((row) => ({ owner: workId, key: row.key, data: row.data })));
        }
        const nextCard = {
          ...fresh.card,
          data: {
            ...fresh.card.data,
            extensions: {
              ...(fresh.card.data.extensions ?? {}),
              byobu: plannedScript,
            },
          },
        };
        const nextRecord: CartridgeRecord = { ...fresh, card: nextCard, assetCount };
        const stillCurrent = get().activeCartridge;
        if (!stillCurrent || stillCurrent.id !== workId || !sameValue(stillCurrent.card, baseSnapshot)) {
          throw Error('作品が切り替わったか、ほかの保存で更新されたため変更を中止しました。');
        }
        await db.cartridges.put(nextRecord);
        updatedRecord = nextRecord;
        change = inferred;
        oldScript = structuredClone(storedScript);
        nextScript = structuredClone(plannedScript);
        beforeRows = structuralBefore;
        afterRows = structuralAfter;
        newLineCount = plannedScript.lines.length;
      }));
    } catch (e) {
      if (isStructureConflictError(e)) invalidateStructureHistoryFor(workId);
      throw scriptSaveError(e);
    }
    if (!updatedRecord || !change || !beforeRows || !afterRows || oldScript === undefined || nextScript === undefined) {
      throw Error('台本の構造を変更できませんでした。');
    }
    const finalRecord = updatedRecord;
    const finalChange = change;
    const finalBeforeRows = beforeRows;
    const finalAfterRows = afterRows;
    const finalOldScript = oldScript;
    const finalNextScript = nextScript;
    const finalLineCount = newLineCount;
    const finalTrashId = createdTrashId;
    const finalDeletedIndex = deletedIndex;
    const finalTrashOp = op.kind === 'delete' ? structuredClone(op) : undefined;
    const liveOwned = ttsClient.ownerId() === workId;
    const ttsBefore = ttsClient.snapshotLineState();
    const cursorBefore = captureStructureCursorState();
    // DB commit is the operation boundary. Apply live/TTS/store updates
    // best-effort; never compensate the committed script, audio or trash (D1).
    if (materials.length) await assetResolver.refresh(workId).catch(() => {});
    try {
      ttsClient.applyStructureChange(workId, finalChange);
    } catch {
      if (liveOwned && ttsClient.ownerId() === workId) {
        try { ttsClient.restoreLineState(ttsBefore); } catch { /* memory only */ }
      }
    }
    if (ttsClient.ownerId() === workId) ttsClient.stopPlaybackOnly();
    set((state) => {
      const cartridges = state.cartridges.map((c) => (c.id === workId ? finalRecord : c));
      if (state.activeCartridge?.id !== workId) return { cartridges };
      let stagePosition = state.stagePosition;
      if (stagePosition && (stagePosition.owner === work || (stagePosition.owner as any)?.id === workId)) {
        stagePosition = {
          ...stagePosition,
          owner: finalRecord,
          index: remapStructureCursor(stagePosition.index, finalChange, finalLineCount),
        };
      }
      return {
        cartridges,
        activeCartridge: finalRecord,
        nativeStage: isLegacyFufSession(state.activeSession) ? null : (nativeVars(finalNextScript) ?? state.nativeStage),
        stagePosition,
      };
    });
    if (get().activeCartridge?.id !== workId) return;
    useScriptNav.setState((state) => ({
      index: remapStructureCursor(state.index, finalChange, finalLineCount),
      takeLine: state.takeLine === null ? null : remapStructureCursor(state.takeLine, finalChange, finalLineCount),
    }));
    const soundState = useSoundNav.getState();
    useSoundNav.setState({
      line: soundState.line === null ? null : remapStructureCursor(soundState.line, finalChange, finalLineCount),
      preview: soundState.preview
        ? { ...soundState.preview, line: remapStructureCursor(soundState.preview.line, finalChange, finalLineCount) }
        : null,
    });
    const cursorAfter = captureStructureCursorState();
    const ttsAfter = ttsClient.snapshotLineState();
    const pushed = structureHistory.push({
      workId,
      beforeScript: finalOldScript,
      afterScript: finalNextScript,
      beforeRows: finalBeforeRows,
      afterRows: finalAfterRows,
      beforeLive: ttsBefore,
      afterLive: ttsAfter,
      beforeCursor: cursorBefore,
      afterCursor: cursorAfter,
      trashId: finalTrashId,
      trashIndex: finalDeletedIndex,
      trashOp: finalTrashOp,
      ...(sceneAssets.length ? { sceneAssets } : {}),
    });
    refreshStructureHistoryFlags();
    if (pushed.dropped) structureDroppedNotice();
  },

  undoScriptStructure: async () => {
    await applyStructureHistoryStep('undo');
  },

  redoScriptStructure: async () => {
    await applyStructureHistoryStep('redo');
  },

  invalidateStructureHistoryFor: (workId: string) => {
    invalidateStructureHistoryFor(workId);
  },

  restoreScriptTrash: async (id: string, index: number) => {
    const work = get().activeCartridge;
    if (!work) throw Error('作品が開かれていません。');
    if (typeof id !== 'string' || !id) throw Error('削除した行の指定が不正です。');
    if (!Number.isInteger(index) || index < 0) throw Error('復元する挿入位置が不正です。');
    assertStructureReady('削除した行の復元');
    const workId = work.id;
    const baseSnapshot = structuredClone(work.card);
    const ownerMatch = ttsClient.ownerId() === workId;
    let updatedRecord: CartridgeRecord | undefined;
    let nextScript: any;
    let finalRows: StructureAudioRow[] | undefined;
    try {
      // db.assets is required by restoreDeletedLine (archived references are
      // checked against the work's real assets inside this same transaction).
      await db.transaction('rw', [db.cartridges, db.audio, db.lineTrash, db.lineTrashAudio, db.assets, db.assetTrash], async () => {
        const fresh = await freshWork(workId);
        if (!fresh) throw Error('作品が見つかりません。');
        const current = get().activeCartridge;
        if (!current || current.id !== workId) throw Error('作品が切り替わったため復元を中止しました。');
        if (!sameValue(fresh.card, baseSnapshot) || !sameValue(current.card, baseSnapshot)) {
          throw Error('ほかの保存で作品が更新されています。台本を読み込み直してください。');
        }
        const storedScript = fresh.card.data.extensions?.byobu;
        if (!storedScript || !Array.isArray(storedScript.lines)) throw Error('台本がありません。');
        const lineCount = storedScript.lines.length;
        if (index > lineCount) throw Error('復元する挿入位置が範囲外です。');
        const trashRecord = await db.lineTrash.get(id);
        if (!trashRecord || trashRecord.owner !== workId) {
          throw Error('削除した行がごみ箱に見つかりません。');
        }
        const rows = await db.audio.where('owner').equals(workId).toArray();
        validateStructureAudioRows(rows, lineCount);
        if (ownerMatch) {
          validateLiveAudioAgainstRows(
            ttsClient as unknown as Parameters<typeof validateLiveAudioAgainstRows>[0],
            rows,
            lineCount,
          );
        }
        const restored = await restoreDeletedLine(workId, id, storedScript, index, rows);
        if (!restored?.script || !Array.isArray(restored.script.lines) || !Array.isArray(restored.audioRows)) {
          throw Error('削除した行を復元できませんでした。');
        }
        const restoredScript = restored.script;
        const issue = scriptEditIssue(restoredScript);
        if (issue) throw Error(issue);
        const targetStructural = pickStructureRows(restored.audioRows as StructureAudioRow[]);
        validateStructureAudioRows(restored.audioRows as StructureAudioRow[], restoredScript.lines.length);
        const replacePlan = planReplaceStructureRows(rows, targetStructural, workId);
        if (replacePlan.deletes.length) {
          await db.audio.bulkDelete(replacePlan.deletes.map((key): [string, string] => [workId, key]));
        }
        if (replacePlan.puts.length) await db.audio.bulkPut(replacePlan.puts);
        const nextCard = {
          ...fresh.card,
          data: {
            ...fresh.card.data,
            extensions: {
              ...(fresh.card.data.extensions ?? {}),
              byobu: restoredScript,
            },
          },
        };
        const nextRecord: CartridgeRecord = { ...fresh, card: nextCard };
        const stillCurrent = get().activeCartridge;
        if (!stillCurrent || stillCurrent.id !== workId || !sameValue(stillCurrent.card, baseSnapshot)) {
          throw Error('作品が切り替わったか、ほかの保存で更新されたため復元を中止しました。');
        }
        await db.cartridges.put(nextRecord);
        updatedRecord = nextRecord;
        nextScript = structuredClone(restoredScript);
        finalRows = await db.audio.where('owner').equals(workId).toArray();
      });
    } catch (e) {
      if (isStructureConflictError(e)) invalidateStructureHistoryFor(workId);
      throw scriptSaveError(e);
    }
    if (!updatedRecord || !nextScript || !finalRows) throw Error('削除した行を復元できませんでした。');
    const finalRecord = updatedRecord;
    const finalScript = nextScript;
    const finalAllRows = finalRows;
    const finalLineCount = Array.isArray(finalScript.lines) ? finalScript.lines.length : 0;
    const liveOwned = ttsClient.ownerId() === workId;
    const ttsBefore = liveOwned
      ? snapshotStructureAudio(ttsClient as unknown as Parameters<typeof snapshotStructureAudio>[0])
      : undefined;
    const insertChange: StructureChange = { kind: 'insert', position: index };
    // DB commit is the operation boundary. Apply live audio/store state
    // best-effort and never restore the pre-restore rows/card or trash (D1).
    try {
      if (liveOwned) {
        ttsClient.reloadRestoredLineAudio(workId, index, finalLineCount, finalAllRows.map((row) => ({ owner: row.owner, key: row.key, data: row.data })));
      }
    } catch {
      if (liveOwned && ttsBefore && ttsClient.ownerId() === workId) {
        try { ttsClient.restoreLineState(ttsBefore as unknown as Parameters<typeof ttsClient.restoreLineState>[0]); } catch { /* memory only */ }
      }
    }
    if (ttsClient.ownerId() === workId) {
      // Restored audio may carry pending/detached review markers: recompute the
      // blocked-playback lines from the restored script and live choices.
      const choiceLines = new Set<number>();
      for (const row of finalAllRows) {
        if (!row.key.startsWith('choice:')) continue;
        const line = Number(row.key.slice(7));
        if (Number.isInteger(line)) choiceLines.add(line);
      }
      try {
        ttsClient.setStaleLines(workId, stalePlaybackLines(finalScript, (line) =>
          ttsClient.getChoiceId(line) !== undefined || choiceLines.has(line)));
      } catch { /* memory only */ }
      ttsClient.stopPlaybackOnly();
    }
    set((state) => {
      const cartridges = state.cartridges.map((c) => (c.id === workId ? finalRecord : c));
      if (state.activeCartridge?.id !== workId) return { cartridges };
      let stagePosition = state.stagePosition;
      if (stagePosition && (stagePosition.owner === work || (stagePosition.owner as any)?.id === workId)) {
        stagePosition = {
          ...stagePosition,
          owner: finalRecord,
          index: remapStructureCursor(stagePosition.index, insertChange, finalLineCount),
        };
      }
      return {
        cartridges,
        activeCartridge: finalRecord,
        nativeStage: isLegacyFufSession(state.activeSession) ? null : (nativeVars(finalScript) ?? state.nativeStage),
        stagePosition,
      };
    });
    if (get().activeCartridge?.id !== workId) return;
    useScriptNav.setState((state) => ({
      index: Math.max(0, Math.min(index, Math.max(0, finalLineCount - 1))),
      takeLine: state.takeLine === null ? null : remapStructureCursor(state.takeLine, insertChange, finalLineCount),
    }));
    const soundState = useSoundNav.getState();
    useSoundNav.setState({
      line: soundState.line === null ? null : remapStructureCursor(soundState.line, insertChange, finalLineCount),
      preview: soundState.preview
        ? { ...soundState.preview, line: remapStructureCursor(soundState.preview.line, insertChange, finalLineCount) }
        : null,
    });
    invalidateStructureHistory();
    set({ notice: `削除した行を${index + 1}行目に復元しました。`, error: null });
  },

  setFmIndex: (idx: number) => set({ fmIndex: idx }),

  stepGreeting: (delta: number) => {
    const cart = get().activeCartridge;
    if (!cart) return;
    const alts = cart.card.data.alternate_greetings ?? [];
    // -1 (first_mes) .. alts.length - 1
    const min = -1;
    const max = alts.length - 1;
    let next = get().fmIndex + delta;
    if (next < min) next = max;
    if (next > max) next = min;
    set({ fmIndex: next });
  },

  setViewMode: (mode, slot, keepPrepared) => {
    if (mode === 'multi') {
      get().clearScene(keepPrepared);
      set(st => ({ viewMode: mode, openMenu: '', activeCharSlot: 0, mobExpandSlot: 0, clothingPreview:null,
        syncOverrideImage: '', localVarOverrides: { ...st.localVarOverrides, fuf_tab: '', fuf_slocked: '',
          ...Object.fromEntries(STAGE_SLOTS.map((slot) => [`fuf_slk${slot}`, ''])) } }));
      return;
    }
    set(st => ({viewMode: mode, activeCharSlot: slot ?? st.activeCharSlot, openMenu: ''}));
  },

  setOpenMenu: (menu) => set({ openMenu: menu }),

  pickPortraitStage: (slot, charId, asset) =>
    set((st) => ({
      viewMode: 'char_portrait',
      activeCharSlot: slot,
      openMenu: '',
      portraitSel: { ...st.portraitSel, [charId]: asset },
    })),

  pickActStage: (slot, charId, asset) =>
    set((st) => ({
      viewMode: 'char_act',
      activeCharSlot: slot,
      openMenu: '',
      actSel: { ...st.actSel, [charId]: asset },
    })),

  setOverlayMode: (mode) => set({ overlayMode: mode }),
  openLlmSettings: () => set((s) => ({ llmSettings: s.llmSettings + 1, overlayMode: '' })),
  closeLlmSettings: () => set({ llmSettings: 0 }),
  setMobDrawer: (drawer) => {
    if (!isLegacyFufCompat(get().activeCartridge?.card, get().activeSession)) return;
    set((st) => ({ mobDrawer: st.mobDrawer === drawer ? '' : drawer }));
  },
  setMobExpandSlot: (slot) =>
    set((st) => {
      const next = st.mobExpandSlot === slot ? 0 : slot;
      if (!next) return { mobExpandSlot: 0, clothingPreview:null };
      const vars = get().getMergedVars();
      const sn = vars[`fuf_sn${slot}`];
      const snm = vars[`fuf_snm${slot}`];
      return {
        mobExpandSlot: next,
        clothingPreview: null,
        scenePreview: null,
        sceneConfirmed: null,
        localVarOverrides: {
          ...st.localVarOverrides,
          ...(nonEmpty(sn) ? { fuf_swho: sn, fuf_swtn: snm || sn } : {}),
        },
      };
    }),
  toggleMobCompact: () => set((st) => ({ mobCompact: !st.mobCompact })),

  setLocalVar: (key, val) =>
    set((st) => ({
      localVarOverrides: { ...st.localVarOverrides, [key]: val },
    })),

  applySyncVisual: (sync) => {
    const overrides: Record<string, string> = { ...get().localVarOverrides, fuf_tab: sync.tab };
    for (const i of STAGE_SLOTS) overrides[`fuf_slk${i}`] = sync.focusSlot === i ? 'lock' : '';
    overrides.fuf_slocked = sync.focusSlot > 0 ? 'locked' : '';
    set({
      viewMode: sync.viewMode,
      activeCharSlot: sync.activeCharSlot,
      portraitSel: { ...get().portraitSel, ...sync.portraitSel },
      actSel: { ...get().actSel, ...sync.actSel },
      syncOverrideImage: sync.overrideImage,
      mobExpandSlot: sync.focusSlot,
      localVarOverrides: overrides,
    });
  },

  toggleSubTab: (tab) => {
    if (!isLegacyFufCompat(get().activeCartridge?.card, get().activeSession)) return;
    const vars = get().getMergedVars();
    const cur = vars.fuf_tab || '';
    const next = cur === tab ? '' : tab;
    set((st) => ({
      localVarOverrides: { ...st.localVarOverrides, fuf_tab: next },
      mobDrawer: '',
    }));
  },

  togglePanelFold: () => {
    if (!isLegacyFufCompat(get().activeCartridge?.card, get().activeSession)) return;
    const vars = get().getMergedVars();
    const cur = vars.fuf_fold || 'closed';
    const next = cur === 'open' ? 'closed' : 'open';
    set((st) => ({
      localVarOverrides: { ...st.localVarOverrides, fuf_fold: next },
    }));
  },

  toggleSlotLock: (slot) => {
    const vars = get().getMergedVars();
    const curLock = vars[`fuf_slk${slot}`] === 'lock';
    const nextOverrides: Record<string, string> = { ...get().localVarOverrides };
    for (const i of STAGE_SLOTS) {
      nextOverrides[`fuf_slk${i}`] = !curLock && i === slot ? 'lock' : '';
    }
    nextOverrides.fuf_slocked = !curLock ? 'locked' : '';
    const sn = vars[`fuf_sn${slot}`];
    const snm = vars[`fuf_snm${slot}`];
    if (!curLock && nonEmpty(sn)) {
      nextOverrides.fuf_swho = sn;
      nextOverrides.fuf_swtn = snm || sn;
    }
    set({ localVarOverrides: nextOverrides, clothingPreview: null });
  },

  previewClothing: (code) => {
    const vars = get().getMergedVars();
    const charId = vars.fuf_swho || '';
    if (!nonEmpty(charId)) return;
    set({ clothingPreview: { charId, code } });
  },

  confirmClothing: () => {
    const preview = get().clothingPreview;
    if (!preview) return;
    const clothingConfirmed = { ...get().clothingConfirmed };
    if (preview.code === 'auto') delete clothingConfirmed[preview.charId];
    else clothingConfirmed[preview.charId] = preview.code;
    // Future voice hook: play the confirmed character/outfit reaction here,
    // rather than on every preview-button press.
    set({ clothingConfirmed, clothingPreview: null });
  },

  previewScene: (scene) => set({ scenePreview: scene }),

  confirmScene: (scene) => {
    const next = scene ?? get().scenePreview;
    if (!next) return;
    get().clearScene();
    set({
      sceneConfirmed: next,
      castTurn: undefined,
      scenePreview: null,
      viewMode: 'char_act',
      activeCharSlot: next.slot,
      openMenu: '',
    });
    if (autoNextTimer) clearTimeout(autoNextTimer);
    const token = ++autoNextToken;
    const advance = () => {
      if (token !== autoNextToken || !next.autoNext || !next.sceneId || next.stageIndex === undefined) return;
      const manifestScene = get().activeCartridge?.sceneManifest?.scenes.find((x) => x.id === next.sceneId);
      const nextStage = manifestScene?.stages.find((x) => x.index > (next.stageIndex ?? -1));
      if (!manifestScene || !nextStage) return;
      get().confirmScene({
        ...next,
        progress: nextStage.label,
        asset: nextStage.image,
        text: nextStage.text,
        audio: nextStage.audio,
        ttsText: nextStage.ttsText,
        autoNext: nextStage.autoNext,
        autoNextDelayMs: nextStage.autoNextDelayMs,
        stageIndex: nextStage.index,
      });
    };
    // Held from the start, also while the sound is still being loaded.
    let over = false;
    const unsubscribe = ttsClient.bindTurn({
      speaker: next.charId,
      // Something else speaks now: the scene stays, and must not move on over it later.
      onRelease: () => {
        if (over || token !== autoNextToken) return;
        ++autoNextToken;
        if (autoNextTimer) clearTimeout(autoNextTimer);
        autoNextTimer = null;
        if (get().notice === '音声を準備しています…') set({ notice: null });
      },
      onPlaybackStart: () => {
        if (token !== autoNextToken) return;
        if (autoNextTimer) clearTimeout(autoNextTimer);
        autoNextTimer = null;
        if (get().notice === '音声を準備しています…') set({ notice: null });
      },
      onError: (message) => {
        if (token !== autoNextToken) return;
        if (autoNextTimer) clearTimeout(autoNextTimer);
        autoNextTimer = null;
        set({ notice: message });
        over = true;
        unsubscribe();
        advance();
      },
      onLineEnd: () => {
        if (token !== autoNextToken) return;
        if (autoNextTimer) clearTimeout(autoNextTimer);
        over = true;
        unsubscribe();
        advance();
      },
    });
    if (next.autoNext) {
      // Fallback only until actual playback starts. Once audio is playing,
      // its end event owns advancement, so long lines are never cut off.
      // If generation is too slow, cancel it so stale audio cannot play
      // over the next scene.
      set({ notice: '音声を準備しています…' });
      autoNextTimer = setTimeout(() => {
        over = true;
        ttsClient.cancelTurn();
        set({ notice: '音声の準備が間に合わなかったため、次の場面へ進みます。' });
        advance();
      }, next.autoNextDelayMs ?? Math.min(45000, 12000 + (next.ttsText?.length ?? next.text?.length ?? 0) * 50));
    }
    void (async () => {
      const picked = next.audio ? assetResolver.pickActualAssetName(next.audio) : { actual: '' };
      const assetUrl = picked.actual ? await assetResolver.loadUrl(picked.actual) : null;
      if (token !== autoNextToken) return;
      if (!assetUrl && !next.ttsText) {
        if (autoNextTimer) clearTimeout(autoNextTimer);
        over = true;
        unsubscribe();
        advance();
        return;
      }
      const voice = get().activeCartridge?.card.data.extensions?.byobu?.cast?.[next.charId]?.voice ?? next.charId;
      // The number of a stage is not that of a script line, whose sound may still await a check.
      await ttsClient.playPreRecordedOrTts(assetUrl, voice, next.ttsText ?? '', -1);
    })();
  },

  clearScene: (keepPrepared) => {
    ++autoNextToken;
    if (autoNextTimer) clearTimeout(autoNextTimer);
    autoNextTimer = null;
    get().castTurn?.timer?.cancel();
    ttsClient.cancelTurn(keepPrepared);
    set({scenePreview: null, sceneConfirmed: null, castTurn: undefined, notice: null});
  },

  setTheme: async (theme) => {
    applyThemeToDocument(theme);
    const prefs: UiPrefs = { ...get().prefs, theme, themeVersion: 2 };
    set({ prefs });
    await persistPrefs(prefs);
  },

  setTtsConfig: async (endpoint, model) => {
    const prefs = { ...get().prefs, ttsEndpoint: endpoint.trim(), ttsModel: model.trim() };
    if(get().castTurn) get().clearScene();
    ttsClient.configure({ endpointUrl: prefs.ttsEndpoint, model: prefs.ttsModel });
    set({ prefs });
    await persistPrefs(prefs);
  },

  setNameMode: async (nameMode) => {
    const prefs={...get().prefs,nameMode}; set({prefs}); await persistPrefs(prefs);
  },
  setBundleActTabs: async (val) => {
    const prefs = { ...get().prefs, bundleActTabs: val };
    set({ prefs });
    await persistPrefs(prefs);
  },

  setCropX: async (slot, val) => {
    const vars = get().getMergedVars();
    const assetName = vars[`fuf_s${slot}`] ?? '';
    const ckey = normalizeCropKey(assetName);
    if (!ckey) return;
    const clamped = clampCropX(val);
    const prefs: UiPrefs = {
      ...get().prefs,
      cropX: { ...get().prefs.cropX, [ckey]: clamped },
    };
    set({ prefs });
    await persistPrefs(prefs);
  },

  resetCropX: async (slot) => {
    const vars = get().getMergedVars();
    const assetName = vars[`fuf_s${slot}`] ?? '';
    const ckey = normalizeCropKey(assetName);
    if (!ckey) return;
    const nextCrop = { ...get().prefs.cropX };
    delete nextCrop[ckey];
    const prefs: UiPrefs = { ...get().prefs, cropX: nextCrop };
    set({ prefs });
    await persistPrefs(prefs);
  },

  resetAllCropX: async () => {
    const prefs: UiPrefs = { ...get().prefs, cropX: {} };
    set({ prefs });
    await persistPrefs(prefs);
  },

  getMergedVars: () => {
    const st = get();
    const defVars = st.activeCartridge?.card.data.extensions?.risuai?.defaultVariables;
    const ss = st.activeSession?.scriptstate;
    const base = st.nativeStage && st.stagePosition?.owner===st.activeCartridge && st.stagePosition
      ? nativeVars(st.activeCartridge?.card.data.extensions?.byobu,st.stagePosition.index) ?? st.nativeStage
      : st.nativeStage ?? mergeVars(defVars, ss);
    const engineVars: Record<string, string> = {};
    for (const [k, v] of Object.entries(st.worldVars ?? {})) {
      if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
        engineVars[k] = String(v);
      }
    }
    return { ...base, ...engineVars, ...st.localVarOverrides };
  },

  saveCastActor: async (actorId, input, newAssets = [], expected) => {
    const work = get().activeCartridge;
    if (!work) throw Error('作品が開かれていません。');
    if (expected && work.id !== (typeof expected === 'string' ? expected : expected.id)) {
      throw Error('作品が切り替わったため保存を中止しました。');
    }
    // The same work, but saved or opened anew while this was being made ready: what is there now is newer.
    if (typeof expected === 'object' && work !== expected) throw Error(t('保存の準備中に作品が更新されたため、保存を中止しました。内容を確かめて、もう一度保存してください。'));
    const workId = work.id;
    if (!work.card.data.extensions?.byobu) throw Error('台本がありません。');

    const validatedAssets: Array<{ name: string; blob: Blob; mime: string }> = [];
    const batchNames = new Set<string>();
    for (const asset of newAssets ?? []) {
      const valid = validatePendingImageAsset(asset);
      if (batchNames.has(valid.name)) {
        throw Error(`同じ名前の素材「${valid.name}」が重複しています。`);
      }
      batchNames.add(valid.name);
      validatedAssets.push(valid);
    }

    const baseSnapshot = structuredClone(work.card);
    let savedActorId = '';
    let updatedRecord: CartridgeRecord | undefined;
    let finalScript: any;
    const savedAssetNames: string[] = [];
    let remembered: SessionRecord[] | undefined;
    const actorDisplayName = typeof input?.name === 'string' ? input.name.trim() : '';
    const renames = outfitRenames(input);

    try {
      await withMeta((moved) => db.transaction('rw', [db.assetTrash, db.cartridges, db.assets, db.lineTrash, db.sessions], async () => {
        const fresh = await freshWork(workId);
        if (!fresh) throw Error('作品が見つかりません。');
        const current = get().activeCartridge;
        if (!current || current.id !== workId) throw Error('作品が切り替わったため保存を中止しました。');
        if (!sameValue(fresh.card, baseSnapshot) || !sameValue(current.card, baseSnapshot)) {
          throw Error('ほかの画面で作品が更新されています。台本を読み込み直してください。');
        }
        const freshScript = fresh.card.data.extensions?.byobu;
        if (!freshScript) throw Error('台本がありません。');

        const existingKeys = await db.assets.where('cartridgeId').equals(workId).primaryKeys();
        const existingNames = new Set(existingKeys.map(([, name]) => name));
        const renameMap = new Map<string, string>();
        const before = actorId === null ? undefined : freshScript.cast?.[actorId], usual = input.expressions?.normal;

        for (const asset of validatedAssets) {
          const heir = before && asset.name === usual ? successorName(before, before.expressions?.normal ?? before.sprites?.normal, asset.name, asset.name.match(/\.([a-z0-9]{2,5})$/i)?.[1] ?? 'png') : '';
          const finalName = uniqueAssetName(heir || asset.name, existingNames);
          existingNames.add(finalName);
          if (finalName !== asset.name) renameMap.set(asset.name, finalName);
          await db.assets.put({
            cartridgeId: workId,
            name: finalName,
            blob: asset.blob,
            mime: asset.mime,
          });
          savedAssetNames.push(finalName);
        }

        await startMaterials(workId, savedAssetNames, moved);
        const effectiveInput = remapActorInputAssets(input, renameMap);
        for (const ref of collectActorReferencedAssets(effectiveInput)) {
          if (!existingNames.has(ref)) {
            throw Error(`参照されている素材「${ref}」が見つかりません。`);
          }
        }
        if (actorId === null) {
          const reservedActorIds = collectReservedCastActorIds(fresh.card);
          const planned = planAddActor(freshScript, effectiveInput, { reservedActorIds });
          savedActorId = planned.actorId;
          finalScript = planned.script;
        } else {
          const planned = planUpdateActor(freshScript, actorId, effectiveInput);
          savedActorId = actorId;
          finalScript = planned.script;
        }

        // Whatever names an outfit goes along with its new name: the scenes, deleted lines, and who wears it in a chat.
        let byobuWorld = fresh.card.data.extensions?.byobuWorld, episodesCard: CartridgeRecord['card'] = fresh.card;
        if (actorId !== null && input.outfits !== undefined) assertSceneOutfits(byobuWorld, actorId, freshScript.cast?.[actorId], finalScript.cast?.[actorId], input);
        if (actorId !== null && input.outfits !== undefined && renames.size) {
          const world = structuredClone(byobuWorld);
          if (renameOutfitsInScenes(world, actorId, renames)) byobuWorld = world;
          for (const row of await db.lineTrash.where('owner').equals(workId).toArray()) if (renameOutfitsOn(row.line, actorId, renames)) await db.lineTrash.put(row);
          const renamed = (lines: any[]) => lines.map((line) => { const copy = structuredClone(line); return renameOutfitsOn(copy, actorId, renames) ? copy : line; });
          for (const e of workEpisodes(fresh.card)) episodesCard = withEpisode(episodesCard, e.id, { ...e, script: { ...e.script, lines: renamed(e.script.lines) } });
          for (const row of await db.sessions.where('cartridgeId').equals(workId).toArray()) {
            if (row.episode) { await db.sessions.put({ ...row, episode: { ...row.episode, script: { ...row.episode.script, lines: renamed(row.episode.script.lines) } } }); continue; }
            const events = eventsRenamed(row.worldManualEvents, actorId, renames);
            if (events !== row.worldManualEvents) await db.sessions.put({ ...row, worldManualEvents: events });
          }
          remembered = (await db.sessions.where('cartridgeId').equals(workId).toArray()).filter((s) => s.kind === 'memory');
        }

        const nextCard = {
          ...fresh.card,
          data: {
            ...fresh.card.data,
            extensions: {
              ...(episodesCard.data.extensions ?? {}),
              ...(byobuWorld !== undefined ? { byobuWorld } : {}),
              byobu: finalScript,
            },
          },
        };
        const nextRecord: CartridgeRecord = {
          ...fresh,
          card: nextCard,
          assetCount: existingNames.size,
        };
        const stillCurrent = get().activeCartridge;
        if (!stillCurrent || stillCurrent.id !== workId) {
          throw Error('作品が切り替わったため保存を中止しました。');
        }
        if (!sameValue(stillCurrent.card, baseSnapshot)) {
          throw Error('ほかの画面で作品が更新されています。台本を読み込み直してください。');
        }
        await db.cartridges.put(nextRecord);
        updatedRecord = nextRecord;
      }));
    } catch (e) {
      throw scriptSaveError(e);
    }

    if (!updatedRecord || !savedActorId) throw Error('人物を保存できませんでした。');
    const finalRecord = updatedRecord;

    if (savedAssetNames.length > 0) await assetResolver.refresh(workId);

    const labelName = actorDisplayName || savedActorId;
    const noticeMsg = actorId === null
      ? `人物「${labelName}」を追加しました。`
      : `人物「${labelName}」を更新しました。`;

    set((state) => {
      const cartridges = state.cartridges.map((c) => (c.id === workId ? finalRecord : c));
      if (state.activeCartridge?.id !== workId) return { cartridges };
      let stagePosition = state.stagePosition;
      if (stagePosition && (stagePosition.owner === work || (stagePosition.owner as any)?.id === workId)) {
        stagePosition = { ...stagePosition, owner: finalRecord };
      }
      return {
        cartridges,
        activeCartridge: finalRecord,
        nativeStage: isLegacyFufSession(state.activeSession) ? null : (nativeVars(finalScript) ?? state.nativeStage),
        stagePosition,
        ...(actorId !== null && renames.size ? {
          activeSession: state.activeSession && { ...state.activeSession, worldManualEvents: eventsRenamed(state.activeSession.worldManualEvents, actorId, renames) },
          sessions: state.sessions.map((s) => ({ ...s, worldManualEvents: eventsRenamed(s.worldManualEvents, actorId, renames) })),
          ...(remembered ? { memories: remembered } : {}),
          worldAxesState: renameWorn(state.worldAxesState, actorId, renames),
          worldManualAxes: renameWorn(state.worldManualAxes, actorId, renames),
          clothingConfirmed: renames.has(state.clothingConfirmed[actorId]) ? { ...state.clothingConfirmed, [actorId]: renames.get(state.clothingConfirmed[actorId])! } : state.clothingConfirmed,
        } : {}),
        notice: noticeMsg,
        error: null,
      };
    });
    // Only now is it known which picture is worn, and so what a face lies on.
    if (assetResolver.workId === workId) for (const name of savedAssetNames) assetResolver.invalidate(name);
    ttsClient.stopPlaybackOnly();
    invalidateStructureHistoryFor(workId);
    return savedActorId;
  },

  deleteCastActor: async (actorId) => {
    const work = get().activeCartridge;
    if (!work) throw Error('作品が開かれていません。');
    const workId = work.id;
    if (!work.card.data.extensions?.byobu) throw Error('台本がありません。');

    const baseSnapshot = structuredClone(work.card);
    let updatedRecord: CartridgeRecord | undefined;
    let finalScript: any;
    let deletedName = actorId;

    try {
      await db.transaction('rw', [db.cartridges, db.lineTrash], async () => {
        const fresh = await freshWork(workId);
        if (!fresh) throw Error('作品が見つかりません。');
        const current = get().activeCartridge;
        if (!current || current.id !== workId) throw Error('作品が切り替わったため削除を中止しました。');
        if (!sameValue(fresh.card, baseSnapshot) || !sameValue(current.card, baseSnapshot)) {
          throw Error('ほかの画面で作品が更新されています。台本を読み込み直してください。');
        }
        const freshScript = fresh.card.data.extensions?.byobu;
        if (!freshScript) throw Error('台本がありません。');

        const existingActor = freshScript.cast?.[actorId];
        if (existingActor && typeof existingActor.name === 'string' && existingActor.name.trim()) {
          deletedName = existingActor.name.trim();
        }
        const archivedLines = await db.lineTrash.where('owner').equals(workId).toArray();
        // Archive the actor and its roster note in the same transaction as the delete.
        const planned = planArchiveDeletedActor(fresh.card, actorId, archivedLines);
        finalScript = planned.script;

        const nextRecord: CartridgeRecord = { ...fresh, card: planned.card };
        const stillCurrent = get().activeCartridge;
        if (!stillCurrent || stillCurrent.id !== workId) {
          throw Error('作品が切り替わったため削除を中止しました。');
        }
        if (!sameValue(stillCurrent.card, baseSnapshot)) {
          throw Error('ほかの画面で作品が更新されています。台本を読み込み直してください。');
        }
        await db.cartridges.put(nextRecord);
        updatedRecord = nextRecord;
      });
    } catch (e) {
      throw scriptSaveError(e);
    }

    if (!updatedRecord) throw Error('人物を削除できませんでした。');
    const finalRecord = updatedRecord;

    set((state) => {
      const cartridges = state.cartridges.map((c) => (c.id === workId ? finalRecord : c));
      if (state.activeCartridge?.id !== workId) return { cartridges };
      let stagePosition = state.stagePosition;
      if (stagePosition && (stagePosition.owner === work || (stagePosition.owner as any)?.id === workId)) {
        stagePosition = { ...stagePosition, owner: finalRecord };
      }
      return {
        cartridges,
        activeCartridge: finalRecord,
        nativeStage: isLegacyFufSession(state.activeSession) ? null : (nativeVars(finalScript) ?? state.nativeStage),
        stagePosition,
        notice: `人物「${deletedName}」を削除し、人物と名簿メモを退避しました（人物管理の「退避した人物・名簿メモ」から復元できます）。`,
        error: null,
      };
    });
    invalidateStructureHistoryFor(workId);
  },

  restoreCastArchiveEntry: async (actorId) => {
    const work = get().activeCartridge;
    if (!work) throw Error('作品が開かれていません。');
    const workId = work.id;
    if (!work.card.data.extensions?.byobu) throw Error('台本がありません。');

    const baseSnapshot = structuredClone(work.card);
    let updatedRecord: CartridgeRecord | undefined;
    let result: ReturnType<typeof planRestoreCastArchiveEntry> | undefined;

    try {
      await db.transaction('rw', db.cartridges, async () => {
        const fresh = await freshWork(workId);
        if (!fresh) throw Error('作品が見つかりません。');
        const current = get().activeCartridge;
        if (!current || current.id !== workId) throw Error('作品が切り替わったため復元を中止しました。');
        if (!sameValue(fresh.card, baseSnapshot) || !sameValue(current.card, baseSnapshot)) {
          throw Error('ほかの画面で作品が更新されています。台本を読み込み直してください。');
        }
        const freshScript = fresh.card.data.extensions?.byobu;
        if (!freshScript) throw Error('台本がありません。');

        const planned = planRestoreCastArchiveEntry(fresh.card, actorId);
        result = planned;

        const nextRecord: CartridgeRecord = { ...fresh, card: planned.card };
        const stillCurrent = get().activeCartridge;
        if (!stillCurrent || stillCurrent.id !== workId) {
          throw Error('作品が切り替わったため復元を中止しました。');
        }
        if (!sameValue(stillCurrent.card, baseSnapshot)) {
          throw Error('ほかの画面で作品が更新されています。台本を読み込み直してください。');
        }
        await db.cartridges.put(nextRecord);
        updatedRecord = nextRecord;
      });
    } catch (e) {
      throw scriptSaveError(e);
    }

    if (!updatedRecord || !result) throw Error('退避データを復元できませんでした。');
    const finalRecord = updatedRecord;
    const restored = result;
    const restoredActor = restored.script?.cast?.[restored.actorId];
    const name =
      restoredActor && typeof restoredActor.name === 'string' && restoredActor.name.trim()
        ? restoredActor.name.trim()
        : restored.actorId;
    const noticeMsg = restored.createdMinimalActor
      ? `退避した名簿メモを人物「${name}」（舞台外）として復元しました。名前や設定は人物管理から編集できます。`
      : restored.actorRestored
        ? `人物「${name}」${restored.noteRestored ? 'と名簿メモ' : ''}を復元しました。`
        : `名簿メモを人物「${name}」に復元しました。`;

    set((state) => {
      const cartridges = state.cartridges.map((c) => (c.id === workId ? finalRecord : c));
      if (state.activeCartridge?.id !== workId) return { cartridges };
      let stagePosition = state.stagePosition;
      if (stagePosition && (stagePosition.owner === work || (stagePosition.owner as any)?.id === workId)) {
        stagePosition = { ...stagePosition, owner: finalRecord };
      }
      return {
        cartridges,
        activeCartridge: finalRecord,
        nativeStage: isLegacyFufSession(state.activeSession) ? null : (nativeVars(restored.script) ?? state.nativeStage),
        stagePosition,
        notice: noticeMsg,
        error: null,
      };
    });
    invalidateStructureHistoryFor(workId);
  },

  setStageBackground: async (asset) => {
    const work = get().activeCartridge;
    if (!work) throw Error('作品が開かれていません。');
    if (asset?.expectedWorkId && work.id !== asset.expectedWorkId) {
      throw Error('作品が切り替わったため保存を中止しました。');
    }
    // The same work, but opened again or changed since: what is there now is newer.
    if (asset?.expectedWork && work !== asset.expectedWork) {
      throw Error('保存の準備中に作品が更新されたため、保存を中止しました。内容を確かめて、もう一度保存してください。');
    }
    const workId = work.id;
    if (!work.card.data.extensions?.byobu) throw Error('台本がありません。');

    const validatedBg = asset ? validatePendingImageAsset(asset) : null;
    const baseSnapshot = structuredClone(work.card);
    let updatedRecord: CartridgeRecord | undefined;
    let finalScript: any;
    let savedAssetName: string | null = null;

    try {
      await withMeta((moved) => db.transaction('rw', [db.assetTrash, db.cartridges, db.assets], async () => {
        const fresh = await freshWork(workId);
        if (!fresh) throw Error('作品が見つかりません。');
        const current = get().activeCartridge;
        if (!current || current.id !== workId) throw Error('作品が切り替わったため保存を中止しました。');
        if (!sameValue(fresh.card, baseSnapshot) || !sameValue(current.card, baseSnapshot)) {
          throw Error('ほかの画面で作品が更新されています。台本を読み込み直してください。');
        }
        const freshScript = fresh.card.data.extensions?.byobu;
        if (!freshScript) throw Error('台本がありません。');

        const existingKeys = await db.assets.where('cartridgeId').equals(workId).primaryKeys();
        const existingNames = new Set(existingKeys.map(([, name]) => name));

        let nextBg: string | null = null;
        if (validatedBg) {
          const finalName = uniqueAssetName(validatedBg.name, existingNames);
          existingNames.add(finalName);
          await startMaterials(workId, [finalName], moved);
          await db.assets.put({
            cartridgeId: workId,
            name: finalName,
            blob: validatedBg.blob,
            mime: validatedBg.mime,
          });
          savedAssetName = finalName;
          nextBg = finalName;
        }

        const planned = planSetBackground(freshScript, nextBg);
        finalScript = planned.script;

        const nextCard = {
          ...fresh.card,
          data: {
            ...fresh.card.data,
            extensions: {
              ...(fresh.card.data.extensions ?? {}),
              byobu: finalScript,
            },
          },
        };
        const nextRecord: CartridgeRecord = {
          ...fresh,
          card: nextCard,
          assetCount: existingNames.size,
        };
        const stillCurrent = get().activeCartridge;
        if (!stillCurrent || stillCurrent.id !== workId) {
          throw Error('作品が切り替わったため保存を中止しました。');
        }
        if (!sameValue(stillCurrent.card, baseSnapshot)) {
          throw Error('ほかの画面で作品が更新されています。台本を読み込み直してください。');
        }
        await db.cartridges.put(nextRecord);
        updatedRecord = nextRecord;
      }));
    } catch (e) {
      throw scriptSaveError(e);
    }

    if (!updatedRecord) throw Error('背景を保存できませんでした。');
    const finalRecord = updatedRecord;

    if (savedAssetName) {
      await assetResolver.refresh(workId);
      assetResolver.invalidate(savedAssetName);
    }

    const noticeMsg = savedAssetName
      ? '舞台の背景画像を設定しました。'
      : '舞台の背景画像を解除しました。';

    set((state) => {
      const cartridges = state.cartridges.map((c) => (c.id === workId ? finalRecord : c));
      if (state.activeCartridge?.id !== workId) return { cartridges };
      let stagePosition = state.stagePosition;
      if (stagePosition && (stagePosition.owner === work || (stagePosition.owner as any)?.id === workId)) {
        stagePosition = { ...stagePosition, owner: finalRecord };
      }
      return {
        cartridges,
        activeCartridge: finalRecord,
        nativeStage: isLegacyFufSession(state.activeSession) ? null : (nativeVars(finalScript) ?? state.nativeStage),
        stagePosition,
        notice: noticeMsg,
        error: null,
      };
    });
    invalidateStructureHistoryFor(workId);
  },

  updateNarratorVoice: async (voice) => {
    const work = get().activeCartridge;
    if (!work) throw Error('作品が開かれていません。');
    const workId = work.id;
    if (!work.card.data.extensions?.byobu) throw Error('台本がありません。');

    const baseSnapshot = structuredClone(work.card);
    let updatedRecord: CartridgeRecord | undefined;
    let finalScript: any;
    const trimmed = typeof voice === 'string' ? voice.trim() : '';

    try {
      await db.transaction('rw', [db.cartridges], async () => {
        const fresh = await freshWork(workId);
        if (!fresh) throw Error('作品が見つかりません。');
        const current = get().activeCartridge;
        if (!current || current.id !== workId) throw Error('作品が切り替わったため保存を中止しました。');
        if (!sameValue(fresh.card, baseSnapshot) || !sameValue(current.card, baseSnapshot)) {
          throw Error('ほかの画面で作品が更新されています。台本を読み込み直してください。');
        }
        const freshScript = fresh.card.data.extensions?.byobu;
        if (!freshScript) throw Error('台本がありません。');

        const planned = planUpdateNarratorVoice(freshScript, trimmed);
        finalScript = planned.script;

        const nextCard = {
          ...fresh.card,
          data: {
            ...fresh.card.data,
            extensions: {
              ...(fresh.card.data.extensions ?? {}),
              byobu: finalScript,
            },
          },
        };
        const nextRecord: CartridgeRecord = { ...fresh, card: nextCard };
        const stillCurrent = get().activeCartridge;
        if (!stillCurrent || stillCurrent.id !== workId) {
          throw Error('作品が切り替わったため保存を中止しました。');
        }
        if (!sameValue(stillCurrent.card, baseSnapshot)) {
          throw Error('ほかの画面で作品が更新されています。台本を読み込み直してください。');
        }
        await db.cartridges.put(nextRecord);
        updatedRecord = nextRecord;
      });
    } catch (e) {
      throw scriptSaveError(e);
    }

    if (!updatedRecord) throw Error('地の文の声を保存できませんでした。');
    const finalRecord = updatedRecord;

    const noticeMsg = trimmed
      ? `地の文の声を「${trimmed}」に設定しました。`
      : '地の文の声を未設定にしました。';

    set((state) => {
      const cartridges = state.cartridges.map((c) => (c.id === workId ? finalRecord : c));
      if (state.activeCartridge?.id !== workId) return { cartridges };
      let stagePosition = state.stagePosition;
      if (stagePosition && (stagePosition.owner === work || (stagePosition.owner as any)?.id === workId)) {
        stagePosition = { ...stagePosition, owner: finalRecord };
      }
      return {
        cartridges,
        activeCartridge: finalRecord,
        nativeStage: isLegacyFufSession(state.activeSession) ? null : (nativeVars(finalScript) ?? state.nativeStage),
        stagePosition,
        notice: noticeMsg,
        error: null,
      };
    });
    invalidateStructureHistoryFor(workId);
  },

  createNewWork: async (input, assets = []) => {
    const { card } = buildNewWorkCard(input);
    const id = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : uuid();

    const validAssets: Array<{ name: string; blob: Blob; mime: string }> = [];
    const seen = new Set<string>();
    for (const a of assets ?? []) {
      const valid = validatePendingImageAsset(a);
      if (seen.has(valid.name)) {
        throw Error(`同じ名前の素材「${valid.name}」が重複しています。`);
      }
      seen.add(valid.name);
      validAssets.push(valid);
    }

    const byobu = card.data.extensions?.byobu;
    if (byobu) {
      if (typeof byobu.background === 'string' && byobu.background.trim() && !seen.has(byobu.background.trim())) {
        throw Error(`参照されている素材「${byobu.background.trim()}」が見つかりません。`);
      }
      for (const actor of Object.values(byobu.cast ?? {})) {
        if (!actor || typeof actor !== 'object') continue;
        for (const ref of collectActorReferencedAssets(actor as { expressions?: Record<string, string>; outfits?: Record<string, unknown>; faces?: string[] })) {
          if (!seen.has(ref)) {
            throw Error(`参照されている素材「${ref}」が見つかりません。`);
          }
        }
      }
    }

    try {
      await db.transaction('rw', [db.cartridges, db.assets], async () => {
        for (const a of validAssets) {
          await db.assets.add({
            cartridgeId: id,
            name: a.name,
            blob: a.blob,
            mime: a.mime,
          });
        }
        const record: CartridgeRecord = {
          id,
          name: card.data.name,
          fileName: `${card.data.name}.byobu`,
          card,
          assetCount: validAssets.length,
          importedAt: Date.now(),
        };
        await db.cartridges.add(record);
      });
    } catch (e) {
      throw scriptSaveError(e);
    }

    const cartridges = await db.cartridges.orderBy('importedAt').reverse().toArray();
    set({ cartridges });
    await get().selectCartridge(id);
    const createdMsg = `新しい作品「${card.data.name}」を作成しました。`;
    const afterSelect = get();
    if (afterSelect.error) {
      set({ notice: createdMsg });
    } else if (afterSelect.notice) {
      set({ notice: `${createdMsg}（${afterSelect.notice}）` });
    } else {
      set({ notice: createdMsg, error: null });
    }
    return id;
  },

  setChatMode: (on: boolean) => {
    if (!on) {
      stopActiveChatGeneration();
      stopAutoSpeakSequence();
      set({ chatMode: false, chatGenerating: false, chatStreamingText: '', composerText: '' });
      return;
    }
    const { activeCartridge, activeSession, sessions } = get();
    if (activeCartridge && !activeSession && sessions.length > 0) {
      // Axes chosen beside the script come along into the chat.
      const chosen = get().worldManualAxes;
      const last = sessions[0].messages.at(-1)?.id ?? null;
      const carries = Object.keys(chosen).length > 0;
      const latest = carries
        ? { ...sessions[0], worldManualEvents: appendWorldManualEvent(sessions[0].worldManualEvents, last, chosen) }
        : sessions[0];
      if (carries) persistSessionManualAxes(sessions[0], latest.id, activeCartridge.id, last, chosen);
      const world = replaySessionWorld(activeCartridge.card.data.extensions?.byobuWorld, latest);
      set({
        chatMode: true,
        activeSession: latest,
        chatStageSnapshot: latestStageSnapshot(latest),
        worldAxesState: world.axes,
        worldManualAxes: {},
        worldLocationId: world.location,
        engineUi: null,
        engineImage: null,
        worldFlags: world.flags,
        worldStatusOverrides: world.stats,
        worldMotions: world.motions,
        worldVars: latest.worldVars ? { ...latest.worldVars } : {},
      });
      void get().refreshEngineUi();
      return;
    }
    set({
      chatMode: true,
      chatStageSnapshot: activeSession ? latestStageSnapshot(activeSession) : get().chatStageSnapshot,
    });
  },

  updateLlmConfig: (next: LlmConfig) => {
    if (get().llmConfig.autoSpeak && !next.autoSpeak) stopAutoSpeakSequence();
    set({ llmConfig: next });
    shared.llm.edit(next);
    window.dispatchEvent(new Event('byobu-llm-config'));
  },

  updateTypography: (next: TypographyPrefs) => {
    applyTypographyCss(next);
    set({ typography: next });
    shared.typography.edit(next);
  },

  updatePersonaState: (next: PersonaState) => {
    set({ personaState: next });
    shared.persona.edit(next);
  },

  setRoleplayActorId: (actorId: string | null) => {
    set({ roleplayActorId: actorId && actorId !== 'narrator' ? actorId : null });
  },

  updateGlobalLorebook: (entries: LorebookEntry[]) => {
    set({ globalLorebook: entries });
    shared.lore.edit(entries);
  },

  updateGlobalRegex: (rules: RegexRule[]) => {
    set({ globalRegex: rules });
    shared.regex.edit(rules);
  },

  saveWorkLorebook: async (entriesOrOp, targetWorkId?: string, checkOwner?: (fresh?: CartridgeRecord | null) => void) => {
    const workId = targetWorkId ?? get().activeCartridge?.id;
    if (!workId) throw Error('作品が開かれていません。');
    const write = async (entriesOrOp: Parameters<ViewerState['saveWorkLorebook']>[0]): Promise<void> => {
      let updatedRecord: CartridgeRecord | undefined;
      await db.transaction('rw', db.cartridges, async () => {
        const fresh = await db.cartridges.get(workId);
        checkOwner?.(fresh ?? null);
        // Whoever edits is told; it is not stored without a word.
        if (!fresh) return stillTheWork({ id: workId }, fresh);
        let nextEntries: LorebookEntry[];
        if (Array.isArray(entriesOrOp)) {
          nextEntries = entriesOrOp;
        } else if (entriesOrOp.replaceAll) {
          nextEntries = entriesOrOp.replaceAll;
        } else {
          const base = extractWorkLorebook(fresh.card);
          if (entriesOrOp.deleteItemId) {
            nextEntries = base.filter((e) => e.id !== entriesOrOp.deleteItemId);
          } else if (entriesOrOp.createItem) {
            const item = entriesOrOp.createItem;
            if (base.some((e) => e.id === item.id)) return;
            nextEntries = [...base, item];
          } else if (entriesOrOp.patchItem) {
            const { id: targetId, patch } = entriesOrOp.patchItem;
            const idx = base.findIndex((e) => e.id === targetId);
            // Never resurrect a deleted item; merge only changed fields into existing item
            if (idx < 0) return;
            nextEntries = base.map((e, i) => (i === idx ? { ...e, ...patch } : e));
          } else if (entriesOrOp.upsertItem) {
            const item = entriesOrOp.upsertItem;
            const idx = base.findIndex((e) => e.id === item.id);
            nextEntries = idx >= 0
              ? base.map((e, i) => (i === idx ? item : e))
              : [...base, item];
          } else if (entriesOrOp.appendItems) {
            nextEntries = [...base, ...entriesOrOp.appendItems];
          } else {
            return;
          }
        }
        // Store in isolated extensions.byobuLore so non-Byobu RisuAI cards' original character_book is never overwritten
        const serialized = serializeWorkLorebookEntries(nextEntries);
        const nextCard = {
          ...fresh.card,
          data: {
            ...fresh.card.data,
            extensions: {
              ...(fresh.card.data.extensions ?? {}),
              byobuLore: serialized as any,
            } as any,
          },
        };
        const nextRecord: CartridgeRecord = { ...fresh, card: nextCard };
        await db.cartridges.put(nextRecord);
        updatedRecord = nextRecord;
      });
      if (!updatedRecord) return;
      const finalRecord = updatedRecord;
      set((state) => ({
        cartridges: state.cartridges.map((c) => (c.id === workId ? finalRecord : c)),
        ...(state.activeCartridge?.id === workId ? { activeCartridge: finalRecord } : {}),
      }));
    };
    const op: { replaceAll?: unknown } & ItemOp<LorebookEntry> = Array.isArray(entriesOrOp) ? { replaceAll: entriesOrOp } : entriesOrOp, owner = loreOwner(workId);
    const one = oneItem<LorebookEntry>(op);
    await (one ? saveItem(owner, one.id, one.change, (c) => write(itemOp(one.id, c)), enqueueWorkMetaSave) : trackPromptWrite(enqueueWorkMetaSave(async () => {
      await write(entriesOrOp);
      // Nothing is left of the items that were waiting to be saved.
      if (op.replaceAll) forgetUnsaved(owner);
    }), owner));
  },

  saveWorkRegex: async (rulesOrOp, targetWorkId?: string, checkOwner?: (fresh?: CartridgeRecord | null) => void) => {
    const workId = targetWorkId ?? get().activeCartridge?.id;
    if (!workId) throw Error('作品が開かれていません。');
    const write = async (rulesOrOp: Parameters<ViewerState['saveWorkRegex']>[0]): Promise<void> => {
      let updatedRecord: CartridgeRecord | undefined;
      await db.transaction('rw', db.cartridges, async () => {
        const fresh = await db.cartridges.get(workId);
        checkOwner?.(fresh ?? null);
        // Whoever edits is told; it is not stored without a word.
        if (!fresh) return stillTheWork({ id: workId }, fresh);
        let nextRules: RegexRule[];
        if (Array.isArray(rulesOrOp)) {
          nextRules = rulesOrOp;
        } else if (rulesOrOp.replaceAll) {
          nextRules = rulesOrOp.replaceAll;
        } else {
          const base = extractWorkRegexRules(fresh.card);
          if (rulesOrOp.deleteItemId) {
            nextRules = base.filter((r) => r.id !== rulesOrOp.deleteItemId);
          } else if (rulesOrOp.createItem) {
            const item = rulesOrOp.createItem;
            if (base.some((r) => r.id === item.id)) return;
            nextRules = [...base, item];
          } else if (rulesOrOp.patchItem) {
            const { id: targetId, patch } = rulesOrOp.patchItem;
            const idx = base.findIndex((r) => r.id === targetId);
            // Never resurrect a deleted rule; merge only changed fields into existing rule
            if (idx < 0) return;
            nextRules = base.map((r, i) => (i === idx ? { ...r, ...patch } : r));
          } else if (rulesOrOp.upsertItem) {
            const item = rulesOrOp.upsertItem;
            const idx = base.findIndex((r) => r.id === item.id);
            nextRules = idx >= 0
              ? base.map((r, i) => (i === idx ? item : r))
              : [...base, item];
          } else if (rulesOrOp.appendItems) {
            nextRules = [...base, ...rulesOrOp.appendItems];
          } else {
            return;
          }
        }
        // Store in isolated extensions.byobuRegex so non-Byobu RisuAI cards never get a broken extensions.byobu object
        const nextExtensions: Record<string, any> = {
          ...(fresh.card.data.extensions ?? {}),
          byobuRegex: nextRules,
        };
        if (nextExtensions.byobu && typeof nextExtensions.byobu === 'object' && 'regexRules' in nextExtensions.byobu) {
          const copyByobu = { ...nextExtensions.byobu };
          delete copyByobu.regexRules;
          nextExtensions.byobu = copyByobu;
        }
        const nextCard = {
          ...fresh.card,
          data: {
            ...fresh.card.data,
            extensions: nextExtensions as any,
          },
        };
        const nextRecord: CartridgeRecord = { ...fresh, card: nextCard };
        await db.cartridges.put(nextRecord);
        updatedRecord = nextRecord;
      });
      if (!updatedRecord) return;
      const finalRecord = updatedRecord;
      set((state) => ({
        cartridges: state.cartridges.map((c) => (c.id === workId ? finalRecord : c)),
        ...(state.activeCartridge?.id === workId ? { activeCartridge: finalRecord } : {}),
      }));
    };
    const op: { replaceAll?: unknown } & ItemOp<RegexRule> = Array.isArray(rulesOrOp) ? { replaceAll: rulesOrOp } : rulesOrOp, owner = regexOwner(workId);
    const one = oneItem<RegexRule>(op);
    await (one ? saveItem(owner, one.id, one.change, (c) => write(itemOp(one.id, c)), enqueueWorkMetaSave) : trackPromptWrite(enqueueWorkMetaSave(async () => {
      await write(rulesOrOp);
      // Nothing is left of the items that were waiting to be saved.
      if (op.replaceAll) forgetUnsaved(owner);
    }), owner));
  },

  updateMemoryConfig: (next: MemoryConfig) => {
    set({ memoryConfig: next });
    shared.memory.edit(next);
  },

  updateSessionMemory: async (op) => {
    const cartId = op.cartridgeId ?? get().activeCartridge?.id;
    const targetSessionId = op.sessionId ?? get().activeSession?.id;
    if (!cartId || !targetSessionId) return;
    if (op.clearAll) {
      stopActiveMemorySummarization();
      set({ memorySummarizing: false });
    }
    const write = (op: Pick<Parameters<ViewerState['updateSessionMemory']>[0], 'clearAll' | 'createChunk' | 'patchChunk' | 'deleteChunkId'>) => withChat(async () => {
      let committed: SessionRecord | null = null;
      await db.transaction('rw', [db.cartridges, db.sessions], async () => {
        const freshCart = await db.cartridges.get(cartId);
        if (!freshCart) return;
        const freshSession = await db.sessions.get(targetSessionId);
        if (!freshSession || freshSession.cartridgeId !== cartId) return;
        const freshMem = normalizeSessionMemory(freshSession.memory, true);
        let nextMem: SessionMemoryState;
        if (op.clearAll) {
          // What another tab has added or changed was not on screen when this was asked for.
          const open = get().activeSession;
          if (open?.id === targetSessionId && !sameMemos(normalizeSessionMemory(open.memory, true).chunks, freshMem.chunks)) {
            set({ activeSession: { ...open, memory: freshSession.memory } });
            throw Error(MEMORY_CHANGED);
          }
          nextMem = {
            revision: (freshMem.revision ?? 0) + 1,
            clearRevision: (freshMem.clearRevision ?? 0) + 1,
            summarizedUpTo: 0,
            chunks: [],
          };
        } else if (op.deleteChunkId) {
          nextMem = {
            revision: (freshMem.revision ?? 0) + 1,
            clearRevision: freshMem.clearRevision ?? 0,
            summarizedUpTo: freshMem.summarizedUpTo,
            chunks: freshMem.chunks.filter((c) => c.id !== op.deleteChunkId),
          };
        } else if (op.createChunk) {
          if (freshMem.chunks.some((c) => c.id === op.createChunk!.id)) return;
          nextMem = {
            revision: (freshMem.revision ?? 0) + 1,
            clearRevision: freshMem.clearRevision ?? 0,
            summarizedUpTo: freshMem.summarizedUpTo,
            chunks: [...freshMem.chunks, op.createChunk],
          };
        } else if (op.patchChunk) {
          // Never resurrect a cleared or deleted chunk; one that is still there takes the edit
          const idx = freshMem.chunks.findIndex((c) => c.id === op.patchChunk!.id);
          if (idx < 0) return;
          const nextChunks = freshMem.chunks.map((c, i) =>
            i === idx ? { ...c, ...op.patchChunk!.patch } : c,
          );
          nextMem = {
            revision: (freshMem.revision ?? 0) + 1,
            clearRevision: freshMem.clearRevision ?? 0,
            summarizedUpTo: freshMem.summarizedUpTo,
            chunks: nextChunks,
          };
        } else {
          return;
        }
        const updated: SessionRecord = {
          ...freshSession,
          memory: nextMem,
        };
        await db.sessions.put(updated);
        committed = updated;
      });
      if (!committed) return;
      if (get().activeCartridge?.id !== cartId) return;
      const sessions = await readChats(cartId);
      if (get().activeCartridge?.id !== cartId) return;
      set((state) => ({
        sessions,
        ...(state.activeSession?.id === targetSessionId ? { activeSession: { ...state.activeSession, memory: committed!.memory } } : {}),
      }));
    }, targetSessionId);
    const owner = memoryOwner(targetSessionId);
    const one = op.clearAll ? null : oneItem<MemoryChunk>({ createItem: op.createChunk, patchItem: op.patchChunk, deleteItemId: op.deleteChunkId });
    if (one) {
      await saveItem(owner, one.id, one.change, (c) => write('remove' in c ? { deleteChunkId: one.id } : 'create' in c ? { createChunk: c.create } : { patchChunk: { id: one.id, patch: c.patch } }), enqueueWorkMetaSave);
    } else {
      await trackPromptWrite(enqueueWorkMetaSave(async () => {
        await write(op);
        if (op.clearAll) forgetUnsaved(owner);
      }), owner);
    }
  },

  summarizeSessionMemory: async (force = false): Promise<{ ok: boolean; error?: string }> => {
    if (get().memorySummarizing) return { ok: false, error: 'すでに要約を実行中です。' };
    // The conversation goes to the AI here as well: with the rules on screen, and without what was just deleted.
    const stillHere = stayingInChat(false), chat = openChatKey();
    let changesKept = changesDone(chat);
    if (!(await savePromptSettings())) return { ok: false, error: SUMMARY_UNSAVED };
    for (;;) {
      if (!(await changesKept)) return { ok: false, error: SUMMARY_CHANGE_FAILED };
      if (![...chatChanges.values()].includes(chat)) break;
      changesKept = changesDone(chat);
    }
    const openId = get().activeSession?.id;
    const stored = openId ? await db.sessions.get(openId).catch(() => undefined) : undefined;
    if (!stillHere()) return { ok: false, error: '要約が中断されました。' };
    if (get().memorySummarizing) return { ok: false, error: 'すでに要約を実行中です。' };
    const cart = get().activeCartridge;
    const session = get().activeSession;
    if (!cart || !session) return { ok: false, error: '対象のチャットが開かれていません。' };
    const { memoryConfig, llmConfig } = get();
    if (!force && (!memoryConfig.enabled || !memoryConfig.autoSummarize)) return { ok: false };

    const normMem = normalizeSessionMemory(session.memory);
    const startClearRevision = normMem.clearRevision ?? 0;
    let slice = getNextSummarySlice(session.messages.length, normMem, memoryConfig);
    if (!slice && force) {
      const start = Math.min(normMem.summarizedUpTo, session.messages.length);
      const end = Math.max(start, session.messages.length - Math.min(2, memoryConfig.recentKeep));
      if (end - start >= 2) {
        slice = { fromIndex: start, toIndex: end - 1 };
      }
    }
    if (!slice) {
      return { ok: false, error: '要約対象となる未要約の会話がまだ不足しています。' };
    }

    const preset =
      (memoryConfig.summarizerPresetId
        ? llmConfig.presets.find((p) => p.id === memoryConfig.summarizerPresetId)
        : undefined) ??
      llmConfig.presets.find((p) => p.id === llmConfig.activePresetId) ??
      llmConfig.presets[0];
    if (!preset) return { ok: false, error: '要約用のLLMプリセットが見つかりません。' };
    if (hasEncryptedVault() && !isVaultUnlocked()) {
      const errMsg = 'APIキー保管庫がロックされています。ロック解除後に要約を実行してください。';
      if (force) set({ error: errMsg });
      return { ok: false, error: errMsg };
    }
    const apiKey = getSecret(preset.id, normalizeOrigin(preset.baseUrl));
    const activeScript = cart.card.data.extensions?.byobu;
    const identity = resolveUserIdentity(get().personaState, activeScript, get().roleplayActorId);
    const combinedRegex = [...get().globalRegex, ...extractWorkRegexRules(cart.card)];
    const rawSlice = session.messages.slice(slice.fromIndex, slice.toIndex + 1);
    // Another tab may have deleted or changed them; what follows does not matter.
    if (!stored || stored.id !== session.id) return { ok: false, error: CHAT_GONE };
    if (!sameConversation(rawSlice, stored.messages.slice(slice.fromIndex, slice.toIndex + 1))) return { ok: false, error: CHAT_CHANGED };
    const inputLenErr = findInputRegexLengthError(rawSlice.map((m) => m.data), combinedRegex);
    if (inputLenErr) {
      if (force) set({ error: inputLenErr });
      return { ok: false, error: inputLenErr };
    }
    // Apply identical 'input' Regex rules to summary transcript as usual chat sends
    const sliceMsgs = rawSlice.map((m) => ({
      role: (m.role === 'user' ? 'user' : 'assistant') as 'user' | 'assistant',
      content: applyRegexRules(m.data, combinedRegex, 'input'),
    }));
    const promptMessages = buildSummaryPromptMessages(sliceMsgs, identity.userName);

    stopActiveMemorySummarization(false);
    const memSeq = ++activeMemorySeq;
    const ac = new AbortController();
    activeMemoryAbort = ac;
    set({ memorySummarizing: true });
    try {
      const res = await sendChatCompletion({
        preset: { ...preset, stream: false, maxTokens: Math.min(512, preset.maxTokens) },
        apiKey,
        messages: promptMessages,
        signal: ac.signal,
      });
      if (ac.signal.aborted || memSeq !== activeMemorySeq) {
        return { ok: false, error: '要約が中断されました。' };
      }
      const parsed = parseSummaryResponse(res.text);
      if (!parsed.summary) {
        return { ok: false, error: '要約モデルから有効な要約テキストを取得できませんでした。' };
      }
      const newChunk: MemoryChunk = {
        id: uuid(),
        summary: parsed.summary,
        keywords: parsed.keywords,
        importance: 3,
        pinned: false,
        fromIndex: slice.fromIndex,
        toIndex: slice.toIndex,
        createdAt: Date.now(),
      };
      const targetSessionId = session.id;
      let committed: SessionRecord | null = null;
      let skippedDuplicateOrCleared = false;
      await enqueueWorkMetaSave(() => withChat(async () => {
        if (ac.signal.aborted || memSeq !== activeMemorySeq) return;
        await db.transaction('rw', [db.cartridges, db.sessions], async () => {
          const freshCart = await db.cartridges.get(cart.id);
          if (!freshCart) return;
          const freshSession = await db.sessions.get(targetSessionId);
          if (!freshSession || freshSession.cartridgeId !== cart.id) return;
          const freshMem = normalizeSessionMemory(freshSession.memory, true);
          // Guard against clearAll (clearRevision advanced) or 2-tab duplicate summary of same range,
          // while allowing concurrent pin/edit of unrelated existing chunks without discarding the summary.
          if (
            // The messages it tells of may have been changed in another tab; what follows them does not matter.
            !sameConversation(rawSlice, freshSession.messages.slice(slice!.fromIndex, slice!.toIndex + 1)) ||
            (freshMem.clearRevision ?? 0) !== startClearRevision ||
            freshMem.summarizedUpTo > slice!.fromIndex ||
            freshMem.chunks.some((c) => c.fromIndex === slice!.fromIndex && c.toIndex === slice!.toIndex)
          ) {
            skippedDuplicateOrCleared = true;
            return;
          }
          const nextMem: SessionMemoryState = {
            revision: (freshMem.revision ?? 0) + 1,
            clearRevision: freshMem.clearRevision ?? 0,
            summarizedUpTo: Math.max(freshMem.summarizedUpTo, slice!.toIndex + 1),
            chunks: [...freshMem.chunks, newChunk],
          };
          const updated: SessionRecord = {
            ...freshSession,
            memory: nextMem,
          };
          await db.sessions.put(updated);
          committed = updated;
        });
        if (!committed) return;
        if (get().activeCartridge?.id === cart.id) {
          const sessions = await readChats(cart.id);
          if (get().activeCartridge?.id === cart.id) {
            set((state) => ({
              sessions,
              ...(state.activeSession?.id === targetSessionId ? { activeSession: { ...state.activeSession, memory: committed!.memory } } : {}),
            }));
          }
        }
      }, targetSessionId));
      if (ac.signal.aborted || memSeq !== activeMemorySeq) {
        return { ok: false, error: '要約が中断されました。' };
      }
      if (skippedDuplicateOrCleared || !committed) {
        return { ok: false, error: '要約中に元の発言または記憶が変更されたため、保存をスキップしました。' };
      }
      return { ok: true };
    } catch (e) {
      if (ac.signal.aborted || memSeq !== activeMemorySeq) {
        return { ok: false, error: '要約が中断されました。' };
      }
      const errMsg = e instanceof Error ? e.message : '長期記憶の要約に失敗しました。';
      if (force) set({ error: errMsg });
      return { ok: false, error: errMsg };
    } finally {
      if (memSeq === activeMemorySeq) {
        if (activeMemoryAbort === ac) activeMemoryAbort = null;
        set({ memorySummarizing: false });
      }
    }
  },

  createChatSession: async (title?: string) => {
    const cart = get().activeCartridge;
    if (!cart) {
      set({ error: '作品が開かれていません。' });
      return '';
    }
    switchChat();
    stopActiveChatGeneration();
    stopActiveMemorySummarization();
    stopAutoSpeakSequence();
    const elsewhere = goneOn();
    const session: SessionRecord = {
      id: uuid(),
      cartridgeId: cart.id,
      kind: 'chat',
      title: title?.trim() || '',
      updatedAt: Date.now(),
      fmIndex: 0,
      messages: [],
      scriptstate: {},
    };
    try {
      await db.transaction('rw', db.sessions, async () => {
        if (!session.title) {
          // Pressed twice, both would get the same number.
          const taken = new Set((await db.sessions.where('cartridgeId').equals(cart.id).toArray()).map((s) => s.title));
          let number = taken.size + 1;
          while (taken.has(`チャット ${number}`)) number++;
          session.title = `チャット ${number}`;
        }
        await db.sessions.put(session);
      });
    } catch (e) {
      if (get().activeCartridge?.id === cart.id) set({ error: t('新しいチャットを作れませんでした。{0}', [e instanceof Error ? e.message : '']) });
      return '';
    }
    if (get().activeCartridge?.id !== cart.id) return session.id;
    // It is there by now, whether or not the list can be read again.
    const sessions = await readChats(cart.id)
      .catch(() => [session, ...get().sessions.filter((s) => s.id !== session.id)]);
    if (get().activeCartridge?.id !== cart.id) return session.id;
    if (elsewhere()) { set({ sessions }); return session.id; }
    set({
      sessions,
      activeSession: session,
      chatMode: true,
      chatGenerating: false,
      chatStreamingText: '',
      chatStageSnapshot: null,
      worldAxesState: {},
      worldManualAxes: {},
      worldAxesPreview: {},
      worldLocationId: null,
      worldFlags: {},
      worldStatusOverrides: {},
      worldMotions: {},
      worldVars: {},
      engineUi: null,
      engineImage: null,
      memorySummarizing: false,
      error: null,
    });
    const eng = sanitizeByobuEngineManifest(cart.card.data.extensions?.byobuEngine);
    if (eng && getEngineExecConsent(cart.id, undefined, hashLuaSource(eng.lua))) {
      const initSeq = activeChatSeq;
      void get()
        .runEngineHook('init')
        .then((res) => {
          if (initSeq !== activeChatSeq || get().activeCartridge?.id !== cart.id ||
              get().activeSession?.id !== session.id || !get().chatMode) return null;
          return res && res.ok && !res.handled ? get().runFufEngineHook('onStart') : null;
        })
        .then(() => get().refreshEngineUi());
    }
    return session.id;
  },

  deleteChatSession: async (sessionId: string) => {
    if (!sessionId) return;
    const wasActive = get().activeSession?.id === sessionId;
    if (wasActive) {
      switchChat();
      stopActiveChatGeneration();
      stopActiveMemorySummarization();
      stopAutoSpeakSequence();
    }
    try {
      await db.sessions.delete(sessionId);
    } catch (e) {
      set({ error: t('チャットを削除できませんでした。{0}', [e instanceof Error ? e.message : '']) });
      return;
    }
    const cart = get().activeCartridge;
    if (!cart) {
      set({
        activeSession: null,
        sessions: [],
        chatStageSnapshot: null,
        worldAxesState: {},
        worldManualAxes: {},
        worldAxesPreview: {},
        worldLocationId: null,
        worldFlags: {},
        worldStatusOverrides: {},
        worldMotions: {},
        worldVars: {},
        engineUi: null,
        engineImage: null,
        chatGenerating: false,
        chatStreamingText: '',
        memorySummarizing: false,
      });
      return;
    }
    const sessions = await readChats(cart.id).catch(() => get().sessions.filter((s) => s.id !== sessionId));
    if (get().activeCartridge?.id !== cart.id) return;
    // The reader may have gone to another chat; or sent something to the one that is no more.
    const onScreen = wasActive && get().activeSession?.id === sessionId;
    if (onScreen) {
      stopActiveChatGeneration();
      stopActiveMemorySummarization();
      stopAutoSpeakSequence();
    }
    const nextActive = onScreen ? (sessions[0] ?? null) : get().activeSession;
    const replayedWorld = onScreen
      ? replaySessionWorld(
          cart.card.data.extensions?.byobuWorld,
          nextActive,
        )
      : null;
    set({
      sessions,
      activeSession: nextActive,
      ...(onScreen ? { chatStageSnapshot: latestStageSnapshot(nextActive) } : {}),
      ...(onScreen && replayedWorld
        ? {
            worldAxesState: replayedWorld.axes,
            worldManualAxes: {},
            worldAxesPreview: {},
            worldLocationId: replayedWorld.location,
            worldFlags: replayedWorld.flags,
            worldStatusOverrides: replayedWorld.stats,
            worldMotions: replayedWorld.motions,
            worldVars: nextActive?.worldVars ? { ...nextActive.worldVars } : {},
            engineUi: null,
            engineImage: null,
            chatGenerating: false,
            chatStreamingText: '',
            memorySummarizing: false,
          }
        : {}),
    });
    if (onScreen) void get().refreshEngineUi();
  },

  abortChatGeneration: () => {
    stopActiveChatGeneration(false);
    stopAutoSpeakSequence();
    set({ chatGenerating: false, chatStreamingText: '' });
  },

  sendChatMessage: async (userText: string, action?: PendingBackdrop | null, onSaved?: (messageId: string) => void, mayRead?: () => boolean): Promise<boolean> => {
    const trimmed = userText.trim();
    if (!trimmed || get().chatGenerating) return false;
    const cart = get().activeCartridge;
    if (!cart) {
      set({ error: '作品が開かれていません。' });
      return false;
    }
    const editsSaved = savePromptSettings();
    const changed = changesDone();
    const reason = whyNotSend([], []);
    if (reason) {
      set({ error: reason });
      return false;
    }
    // Settled once nothing is waited for any more: what is typed beside the chat may have changed it.
    let { llmConfig } = get();
    let preset = llmConfig.presets[0], apiKey = '';
    const settleSettings = () => {
      const issue = whyNotSend(
        [...(get().activeSession?.messages ?? []).map((m) => m.data), trimmed],
        [...get().globalRegex, ...extractWorkRegexRules(get().activeCartridge?.card ?? cart.card)],
      );
      if (issue) throw Error(issue);
      ({ llmConfig } = get());
      preset = llmConfig.presets.find((p) => p.id === llmConfig.activePresetId) ?? llmConfig.presets[0];
      apiKey = getSecret(preset.id, normalizeOrigin(preset.baseUrl));
    };

    const { seq, ac, done } = takeChatTurn({ chatMode: true });

    // What this message changes is settled now; a board action chosen while Lua or
    // the database is still working belongs to the next one.
    const fromComposer = action === undefined;
    const pendingBackdrop = fromComposer ? currentPendingBackdrop(get()) : action;
    const sentDraft = fromComposer && get().composerText.trim() === trimmed ? get().composerText : '';
    if (fromComposer) set({ pendingBackdrop: null, ...(sentDraft ? { composerText: '' } : {}) });
    const draftsBefore = boardDrafts;
    const closesBefore = chatCloses;
    const switchesBefore = chatSwitches;
    const saving = { started: false };
    let returned = !fromComposer;
    const returnDraft = () => {
      if (returned) return;
      returned = true;
      set((state) => (state.chatMode && state.activeCartridge?.id === cart.id && chatCloses === closesBefore && (!saving.started || chatSwitches === switchesBefore)
        ? {
            composerText: [sentDraft, state.composerText].filter((s) => s.trim()).join('\n'),
            ...(pendingBackdrop && boardDrafts === draftsBefore ? { pendingBackdrop } : {}),
          }
        : {}));
    };
    // Stopping gives the draft back right away, unless the message is already being written.
    ac.signal.addEventListener('abort', () => { if (!saving.started) returnDraft(); });
    let userPersisted = false;
    let shown = () => {};
    let release = () => {};
    try {
      await messageSaving;
      const editsKept = await editsSaved;
      // So does what the reader has changed before, and a script still at work on the last reply.
      const changesKept = await changed;
      if (ac.signal.aborted || seq !== activeChatSeq) return false;
      (await holdChat())();
      if (ac.signal.aborted || seq !== activeChatSeq || get().activeCartridge?.id !== cart.id) return false;
      if (!editsKept) throw Error(PROMPT_UNSAVED);
      if (!changesKept) throw changeFailed();
      settleSettings();
      // Optional sandboxed Lua engine on_input hook BEFORE saving user message
      let effectiveUserText = trimmed;
      const preEng = sanitizeByobuEngineManifest(cart.card.data.extensions?.byobuEngine);
      if (preEng && getEngineExecConsent(cart.id, undefined, hashLuaSource(preEng.lua))) {
        const inRes = await get().runEngineHook('on_input', { text: trimmed });
        // Stopped or left while Lua was busy: nothing more runs for this message.
        if (ac.signal.aborted || seq !== activeChatSeq || get().activeCartridge?.id !== cart.id) return false;
        if (inRes && inRes.ok && inRes.handled && typeof inRes.text === 'string' && inRes.text.trim()) {
          effectiveUserText = inRes.text.trim();
        } else if (inRes && inRes.ok && !inRes.handled) {
          await get().runFufEngineHook('onInput');
        }
        if (ac.signal.aborted || seq !== activeChatSeq || get().activeCartridge?.id !== cart.id) {
          return false;
        }
      }

      messageSaving = new Promise<void>((resolve) => { shown = resolve; });
      release = await holdChat();
      if (ac.signal.aborted || seq !== activeChatSeq || get().activeCartridge?.id !== cart.id) return false;
      settleSettings();
      const existingSession = get().activeSession;
      const scriptOnScreen = get().activeCartridge?.card.data.extensions?.byobu;
      // Stopped before anything was written: nobody has to wait for it.
      ac.signal.addEventListener('abort', () => { if (!saving.started) { shown(); release(); } });
      const isExisting = !!existingSession && existingSession.cartridgeId === cart.id;
      const targetSessionId = isExisting ? existingSession.id : uuid();
      // A board action changes the stage only now that its message is being sent.
      let confirmed: SessionBackdrop | null = null;
      if (pendingBackdrop && !pendingBackdrop.placeOnly) {
        try {
          confirmed = await confirmedBackdrop(cart.id, pendingBackdrop);
        } catch (e) {
          const reason = e instanceof Error ? e.message : '';
          set({ notice: t('背景は変更せずに送信します。{0}', [translateString(reason) ?? reason]) });
        }
        if (ac.signal.aborted || seq !== activeChatSeq || get().activeCartridge?.id !== cart.id) return false;
      }
      const userMsg: ChatMessage = {
        id: uuid(),
        role: 'user',
        data: effectiveUserText,
        time: Date.now(),
        ...(confirmed ? { backdrop: confirmed } : {}),
      };

      let withUser: SessionRecord | null = null;
      let priorHistory: Array<{ role: 'user' | 'assistant'; content: string }> = [];
      let freshCard = cart.card;
      let postDbInputErr: string | null = null;
      const manualBefore = get().worldManualAxes;

      await db.transaction('rw', [db.cartridges, db.sessions], async () => {
        const freshCart = await db.cartridges.get(cart.id);
        if (!freshCart) throw Error('作品が見つかりません。');
        freshCard = freshCart.card;
        // The message still says where to go when its picture could not be used.
        const place = confirmed ? undefined : pendingBackdrop?.locationId;
        if (place && extractWorldManifest(freshCard).boards.some((b) => b.id === pendingBackdrop?.boardId && b.pins.some((p) => p.id === place))) {
          userMsg.locationId = place;
        }
        const freshSession = isExisting ? await db.sessions.get(targetSessionId) : undefined;
        // It goes on from the conversation on this screen, and from no other.
        if (isExisting) {
          if (!freshSession || freshSession.cartridgeId !== cart.id) throw Error(CHAT_GONE);
          if (!sameConversation(existingSession.messages, freshSession.messages)) throw Error(CHAT_CHANGED);
        }
        const initialManual = manualBefore;
        if (!freshSession && !wornMappingsMatch(scriptOnScreen, freshCard.data.extensions?.byobu, initialManual)) {
          throw Error('衣装がほかの画面で変更されたため、送信していません。作品を開き直してから、もう一度選んでください。');
        }
        const initialManualEvents =
          !freshSession && Object.keys(initialManual).length > 0
            ? appendWorldManualEvent(undefined, null, initialManual)
            : undefined;
        const localEvents = get().localBackdropEvents;
        const initialVars = get().worldVars;
        const hasInitialVars = !freshSession && Object.keys(initialVars).length > 0;
        const baseSession: SessionRecord = freshSession && freshSession.cartridgeId === cart.id
          ? freshSession
          : {
              id: targetSessionId,
              cartridgeId: cart.id,
              kind: 'chat',
              title: get().sessions.length === 0 ? 'チャット 1' : `チャット ${get().sessions.length + 1}`,
              updatedAt: Date.now(),
              fmIndex: 0,
              messages: [],
              scriptstate: {},
              ...(initialManualEvents ? { worldManualEvents: initialManualEvents } : {}),
              ...(hasInitialVars ? { worldVars: { ...initialVars } } : {}),
              // Only a chat that starts here inherits what was confirmed before it.
              ...(!isExisting && localEvents?.workId === cart.id ? { backdropEvents: localEvents.events } : {}),
            };
        const earlier = withMessageIds(baseSession.messages);
        priorHistory = earlier.map((m) => ({
          role: (m.role === 'user' ? 'user' : 'assistant') as 'user' | 'assistant',
          content: m.data,
        }));
        const txRegex = [...get().globalRegex, ...extractWorkRegexRules(freshCard)];
        postDbInputErr = findInputRegexLengthError(
          [...priorHistory.map((m) => m.content), effectiveUserText],
          txRegex,
        );
        if (postDbInputErr) {
          return;
        }
        withUser = {
          ...baseSession,
          kind: baseSession.kind ?? 'chat',
          updatedAt: Date.now(),
          messages: [...earlier, userMsg],
        };
        // The chat goes on from the script as it is now, at its first message; nothing is sent of it
        // that this screen does not show.
        const wanted = llmConfig.scriptContext !== false;
        const script = chatScript(freshCard.data.extensions?.byobu, baseSession, wanted);
        if (unseenScript(chatScript(scriptOnScreen, isExisting ? existingSession : null, wanted), script)) {
          if (!baseSession.messages.length) throw Error(WORK_CHANGED);
          showStoredScript(baseSession);
          throw Error(SCRIPT_CHANGED);
        }
        if (!baseSession.messages.length) {
          delete withUser.scriptContext;
          if (script) withUser.scriptContext = script;
        }
        if (ac.signal.aborted) return;
        saving.started = true;
        await db.sessions.put(withUser);
      });

      if (postDbInputErr) {
        if (seq === activeChatSeq && get().activeCartridge?.id === cart.id) {
          set({ error: `${postDbInputErr}（過去の会話履歴が上限を超えている場合は新しいチャットを開始してください）` });
        }
        return false;
      }

      if (!saving.started) return false;

      userPersisted = true;
      onSaved?.(userMsg.id!);
      const place = confirmed?.locationId ?? userMsg.locationId;
      const saved = withUser as unknown as SessionRecord;
      const from = existingSession?.id ?? null;
      // Saved means shown, even if Stop came while it was being written. Another chat
      // opened meanwhile is left alone; a first message shows up once the chat is open.
      const inPlace = get().activeCartridge?.id === cart.id && (get().activeSession?.id ?? null) === from
        && (from !== null || get().chatMode);
      set((state) => ({
        ...(!isExisting && state.localBackdropEvents?.workId === cart.id ? { localBackdropEvents: null } : {}),
        ...(inPlace ? { activeSession: saved, ...(place ? { worldLocationId: place } : {}) } : {}),
        // The chat got its id only now; a board draft made meanwhile belongs to it.
        ...(inPlace && state.pendingBackdrop?.workId === cart.id && state.pendingBackdrop.sessionId === from && from !== saved.id
          ? { pendingBackdrop: { ...state.pendingBackdrop, sessionId: saved.id } }
          : {}),
      }));
      // Axes chosen while a new chat was being written are part of it, too.
      const lateAxes = Object.fromEntries(Object.entries(get().worldManualAxes).filter(([id, v]) => manualBefore[id] !== v));
      if (inPlace && !isExisting && Object.keys(lateAxes).length) {
        set({ activeSession: { ...saved, worldManualEvents: appendWorldManualEvent(saved.worldManualEvents, userMsg.id ?? null, lateAxes) } });
        persistSessionManualAxes(saved, saved.id, cart.id, userMsg.id ?? null, lateAxes);
      }
      shown();
      release();
      if (inPlace && place) void get().refreshEngineUi();

      const sessionsAfterUser = await readChats(cart.id);
      if (get().activeCartridge?.id === cart.id) set({ sessions: sessionsAfterUser });
      if (seq !== activeChatSeq || ac.signal.aborted || get().activeCartridge?.id !== cart.id) return true;

      const activeScript = freshCard.data.extensions?.byobu;
      const combinedLore = [...get().globalLorebook, ...extractWorkLorebook(freshCard)];
      const combinedRegex = [...get().globalRegex, ...extractWorkRegexRules(freshCard)];
      const identity = resolveUserIdentity(get().personaState, activeScript, get().roleplayActorId);
      const memCfg = get().memoryConfig;
      const memoryBlock = memCfg.enabled
        ? formatMemoryPromptBlock(
            retrieveMemoryChunks({
              memory: saved.memory,
              recentTexts: [...priorHistory.slice(-3).map((m) => m.content), effectiveUserText],
              maxChunks: memCfg.maxInjectChunks,
              tokenBudget: memCfg.tokenBudget,
            }),
          )
        : '';
      const mergedVarsRaw = get().getMergedVars();
      const promptVars: Record<string, string> = {};
      for (const [k, v] of Object.entries(mergedVarsRaw)) {
        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
          promptVars[k] = String(v);
        }
      }
      // As it is stored, which another tab may have changed; what holds here only, such as a word of the script engine, comes on top.
      const world = freshCard.data.extensions?.byobuWorld, was = replaySessionWorld(world, existingSession), stored = replaySessionWorld(world, saved);
      const shownAt = get().worldLocationId, told = {
        location: shownAt !== was.location ? shownAt : stored.location,
        axes: { ...stored.axes, ...onlyHere(get().worldAxesState, was.axes) },
        motions: { ...stored.motions, ...onlyHere(get().worldMotions, was.motions) },
      };
      const { messages, fixedTokensExceededBy, scriptLines, scriptTotal, scriptSent, historyStart, cardCut } = buildPromptPipeline({
        preset,
        workName: cart.name,
        script: activeScript,
        stageTagGuide: llmConfig.stageTagGuide,
        scenes: extractWorldManifest(freshCard).scenes,
        history: priorHistory,
        scriptText: saved.scriptContext?.text,
        worldState: llmConfig.stageTagGuide
          ? [describeWorldState(extractWorldManifest(freshCard), told.location, told.axes), describeWorn(told.axes, activeScript?.cast), describeMotionNow(told.motions, activeScript?.cast)].filter(Boolean).join('\n')
          : '',
        userInput: effectiveUserText,
        identity,
        lorebookEntries: combinedLore,
        regexRules: combinedRegex,
        memoryBlock,
        cardPrompt: cardPromptOf(freshCard?.data ?? cart.card?.data),
        vars: promptVars,
      });
      // Said once, when the chat starts.
      if (!priorHistory.length && fixedTokensExceededBy === 0 && scriptLines < scriptTotal) {
        set({ notice: scriptLines
          ? t('台本が長いため、{0}行のうち後ろの{1}行だけをAIに渡しました。LLM設定でコンテキスト上限を増やすと、より多く渡せます。', [scriptTotal, scriptLines])
          : '空きがないため、台本をAIに渡せませんでした。LLM設定でコンテキスト上限を増やしてください。' });
      }
      if (!priorHistory.length && cardCut) set({ notice: CARD_CUT });
      const sentFrom = historyStart > 0 ? saved.messages[historyStart]?.id : undefined;
      if (sentFrom && !historyWasCut(saved)) set({ notice: t(HISTORY_CUT, [historyStart]) });
      if (fixedTokensExceededBy > 0) {
        set({
          notice: `プロンプト（固定設定・カード説明・直前メッセージ等）がコンテキスト上限を約 ${fixedTokensExceededBy} トークン超過しています。LLM設定で上限を増やすか「カードの説明・PHIを含める」をOFFにするなど調整してください。`,
        });
      }

      const result = await sendChatCompletion({
        preset,
        apiKey,
        messages,
        signal: ac.signal,
        onToken: (acc) => {
          if (
            seq === activeChatSeq &&
            get().activeCartridge?.id === cart.id &&
            get().activeSession?.id === targetSessionId
          ) {
            set({ chatStreamingText: acc });
          }
        },
      });

      if (ac.signal.aborted || seq !== activeChatSeq) return true;

      const replyText = keptReply(result.raw, !!result.truncated);
      const displayReply = applyRegexRules(replyText, combinedRegex, 'display');
      const parsed = parseChatReply(displayReply, activeScript);
      // Before the first reply there was nothing it could be written down with.
      const early = saved.messages.some((m) => m.role === 'char') ? {} : onlyHere(told.motions, stored.motions);
      if (Object.keys(early).length) parsed.stageSnapshot.motions = { ...early, ...parsed.stageSnapshot.motions };
      const assistantMsg: ChatMessage = {
        id: uuid(),
        role: 'char',
        data: replyText,
        time: Date.now(),
        swipes: [replyText],
        activeSwipe: 0,
        stageSnapshots: [parsed.stageSnapshot],
        elapsedMs: result.elapsedMs,
        presetName: preset.name,
        ...(result.truncated ? { cuts: [true] } : {}),
        ...(scriptSent ? { scriptSent: [scriptSent] } : {}),
        ...(sentFrom ? { sentFrom: [sentFrom] } : {}),
      };

      release = await holdChat();
      if (ac.signal.aborted || seq !== activeChatSeq) return true;
      let committedSession: SessionRecord | null = null;
      await db.transaction('rw', [db.cartridges, db.sessions], async () => {
        const freshCart = await db.cartridges.get(cart.id);
        if (!freshCart) return;
        const freshSession = await db.sessions.get(targetSessionId);
        // Never resurrect a session that was deleted while generating
        if (!freshSession || freshSession.cartridgeId !== cart.id) return;
        // The answer belongs to the conversation that produced the request, not a later revision.
        if (!sameConversation(saved.messages, freshSession.messages)) throw Error(REPLY_ORPHANED);
        const updated: SessionRecord = {
          ...freshSession,
          kind: freshSession.kind ?? 'chat',
          updatedAt: Date.now(),
          messages: [...freshSession.messages, assistantMsg],
        };
        await db.sessions.put(updated);
        committedSession = updated;
      });

      if (!committedSession) return true;
      if (get().activeCartridge?.id !== cart.id) return true;

      const sessionsAfterReply = await readChats(cart.id);
      if (get().activeCartridge?.id !== cart.id) return true;

      const stillViewingSession = get().activeSession?.id === targetSessionId;
      const replayedWorld = replaySessionWorld(
        freshCard.data.extensions?.byobuWorld,
        committedSession,
      );
      const validatedReplyAxes = validateWorldSnapshotUpdates(
        freshCard.data.extensions?.byobuWorld,
        parsed.stageSnapshot,
        (committedSession as SessionRecord).engineOptionIds
          ? { extraOptions: (committedSession as SessionRecord).engineOptionIds }
          : undefined,
      ).axes;
      const nextManualAxes: Record<string, string> = {};
      for (const [k, v] of Object.entries(get().worldManualAxes)) {
        if (!Object.hasOwn(validatedReplyAxes, k)) nextManualAxes[k] = v;
      }
      set(
        stillViewingSession
          ? {
              sessions: sessionsAfterReply,
              activeSession: committedSession,
              chatStageSnapshot: parsed.stageSnapshot,
              chatElapsedMs: result.elapsedMs,
              worldAxesState: { ...nextManualAxes, ...replayedWorld.axes },
              worldManualAxes: nextManualAxes,
              worldAxesPreview: {},
              worldLocationId: replayedWorld.location,
              worldFlags: replayedWorld.flags,
              worldStatusOverrides: replayedWorld.stats,
              worldMotions: replayedWorld.motions,
            }
          : {
              sessions: sessionsAfterReply,
            },
      );
      release();

      if (stillViewingSession && seq === activeChatSeq) {
        // Optional sandboxed Lua engine hook (runs ONLY when work has byobuEngine & user granted consent)
        const replyEng = sanitizeByobuEngineManifest(freshCard.data.extensions?.byobuEngine);
        if (replyEng && getEngineExecConsent(cart.id, undefined, hashLuaSource(replyEng.lua))) {
          const replyMsgIdx = (committedSession as SessionRecord).messages.length - 1;
          // Nothing else touches the chat until the script is through with the reply.
          void withChat(async () => {
            const res = await get().runEngineHook('on_reply', { text: replyText, targetMsgIndex: replyMsgIdx });
            // The native reply hook may finish after navigation; the next message waits for it.
            if (get().activeCartridge?.id !== cart.id ||
                get().activeSession?.id !== targetSessionId) return;
            if (res && res.ok && !res.handled) await get().runFufEngineHook('onOutput');
          }).then(() => get().refreshEngineUi()).catch(() => {});
        }
        // Apply 'tts' Regex independently on the reply as it is kept (never chained after 'display')
        const ttsParsed = parseChatReply(applyRegexRules(replyText, combinedRegex, 'tts'), activeScript);
        autoSpeakParsedLines(ttsParsed.lines, get().llmConfig.autoSpeak, {
          cartridgeId: cart.id,
          session: committedSession,
          index: (committedSession as SessionRecord).messages.length - 1, mayRead,
        });
        if (get().memoryConfig.enabled && get().memoryConfig.autoSummarize) {
          void get().summarizeSessionMemory(false);
        }
      }
      return true;
    } catch (e) {
      if (!ac.signal.aborted && seq === activeChatSeq && get().activeCartridge?.id === cart.id) {
        set({ error: e instanceof Error ? e.message : 'LLM応答の取得に失敗しました。' });
      }
      return userPersisted;
    } finally {
      shown();
      release();
      if (!userPersisted) returnDraft();
      done();
    }
  },

  regenerateChatMessage: async (msgIndex: number, how = 'variant', turn) => {
    if (!turn && get().chatGenerating) return;
    const role = how === 'answer' ? 'user' : 'char';
    const asked = get().activeSession;
    const selected = Number.isInteger(msgIndex) ? asked?.messages[msgIndex] : undefined;
    if (!asked || !selected || selected.role !== role) return;
    const changed = changesDone();
    const { seq, ac, done } = turn ?? takeChatTurn();
    // Not once it was stopped, the chat was closed, or left, even if the reader is back by now.
    const stillHere = stayingInChat();
    let release = () => {};
    try {
      // What was just changed on this screen, and what a script makes of it, comes first.
      const editsKept = await savePromptSettings();
      await messageSaving;
      const changesKept = await changed;
      if (!stillHere()) return;
      (await holdChat())();
      const cart = get().activeCartridge;
      const displayed = get().activeSession;
      if (!stillHere() || !cart || !displayed) return;
      if (!changesKept) throw changeFailed();
      if (selected.id) msgIndex = displayed.messages.findIndex((m) => m.id === selected.id);
      if (displayed.messages[msgIndex]?.role !== role || (how !== 'variant' && msgIndex !== displayed.messages.length - 1)) return;
      if (how === 'continue' && activeVariant(displayed.messages[msgIndex]) !== activeVariant(selected)) {
        set({ error: VARIANT_CHANGED });
        return;
      }
      if (!editsKept) {
        set({ error: PROMPT_UNSAVED });
        return;
      }
      // The author's context choice belongs to the saved chat, not to a particular tab.
      let session: SessionRecord | undefined;
      try {
        session = await db.sessions.get(displayed.id);
      } catch {
        if (get().activeSession?.id === displayed.id) set({ error: 'チャットを読み直せませんでした。' });
        return;
      }
      if (!stillHere()) return;
      if (!session || session.cartridgeId !== cart.id) throw Error(CHAT_GONE);
      if (unseenScript(displayed.scriptContext, session.scriptContext)) {
        showStoredScript(session);
        set({ error: SCRIPT_CHANGED });
        return;
      }
      // It is asked for what is on screen; what another tab has added after a reply does not matter to a new variant.
      const same = how === 'variant'
        ? sameConversation(displayed.messages.slice(0, msgIndex), session.messages.slice(0, msgIndex))
        : sameConversation(displayed.messages, session.messages);
      if (!same) throw Error(CHAT_CHANGED);
      if (selected.id) msgIndex = session.messages.findIndex((m) => m.id === selected.id);
      const target = session.messages[msgIndex];
      if (!target || target.role !== role || (how !== 'variant' && msgIndex !== session.messages.length - 1) || (!selected.id && (target.time !== selected.time || target.data !== selected.data))) return;

      const count = how === 'variant' ? msgIndex : msgIndex + 1;
      const history = session.messages.slice(0, count).map((m) => ({
        role: (m.role === 'user' ? 'user' : 'assistant') as 'user' | 'assistant',
        content: m.data,
      }));
      const combinedRegex = [...get().globalRegex, ...extractWorkRegexRules(cart.card)];
      const reason = whyNotSend(history.map((m) => m.content), combinedRegex);
      if (reason) {
        set({ error: reason });
        return;
      }
      const { llmConfig } = get();
      const preset = llmConfig.presets.find((p) => p.id === llmConfig.activePresetId) ?? llmConfig.presets[0];
      const apiKey = getSecret(preset.id, normalizeOrigin(preset.baseUrl));

      const targetSessionId = session.id;
      const targetMsgId = target.id;
      const activeScript = cart.card.data.extensions?.byobu;
      const combinedLore = [...get().globalLorebook, ...extractWorkLorebook(cart.card)];
      const identity = resolveUserIdentity(get().personaState, activeScript, get().roleplayActorId);
      const memCfg = get().memoryConfig;
      const memoryBlock = memCfg.enabled
        ? formatMemoryPromptBlock(
            retrieveMemoryChunks({
              memory: session.memory,
              recentTexts: history.slice(-4).map((m) => m.content),
              maxChunks: memCfg.maxInjectChunks,
              tokenBudget: memCfg.tokenBudget,
              before: count,
            }),
          )
        : '';
      const mergedVarsRaw = get().getMergedVars();
      const promptVars: Record<string, string> = {};
      for (const [k, v] of Object.entries(mergedVarsRaw)) {
        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
          promptVars[k] = String(v);
        }
      }
      // Place and axes as they were when this reply was asked for.
      const before = replaySessionWorld(cart.card.data.extensions?.byobuWorld, sessionUpTo(session, count));
      const { messages, fixedTokensExceededBy, historyStart, scriptSent } = buildPromptPipeline({
        preset,
        workName: cart.name,
        script: activeScript,
        stageTagGuide: llmConfig.stageTagGuide,
        scenes: extractWorldManifest(cart.card).scenes,
        history,
        scriptText: session.scriptContext?.text,
        worldState: llmConfig.stageTagGuide
          ? [describeWorldState(extractWorldManifest(cart.card), before.location, before.axes), describeWorn(before.axes, activeScript?.cast), describeMotionNow(before.motions, activeScript?.cast)].filter(Boolean).join('\n')
          : '',
        identity,
        lorebookEntries: combinedLore,
        regexRules: combinedRegex,
        memoryBlock,
        cardPrompt: cardPromptOf(cart.card?.data),
        vars: promptVars,
        continueReply: how === 'continue',
      });
      const firstSent = historyStart > 0 ? session.messages[historyStart] : undefined;
      if (firstSent && !historyWasCut(session)) set({ notice: t(HISTORY_CUT, [historyStart]) });
      if (fixedTokensExceededBy > 0) {
        set({
          notice: `プロンプト（固定設定・カード説明・直前メッセージ等）がコンテキスト上限を約 ${fixedTokensExceededBy} トークン超過しています。LLM設定で上限を増やすか「カードの説明・PHIを含める」をOFFにするなど調整してください。`,
        });
      }

      const result = await sendChatCompletion({
        preset,
        apiKey,
        messages,
        signal: ac.signal,
        onToken: (acc) => {
          if (
            seq === activeChatSeq &&
            get().activeCartridge?.id === cart.id &&
            get().activeSession?.id === targetSessionId
          ) {
            set({ chatStreamingText: acc });
          }
        },
      });
      if (ac.signal.aborted || seq !== activeChatSeq) return;

      const names = Object.values(activeScript?.cast ?? {}).map((actor) => String(actor?.name ?? '').trim());
      const replyText = keptReply(how === 'continue' ? joinContinuation(target.data, result.raw, names) : result.raw, !!result.truncated);
      const begun = target.data.trim();
      if (how === 'continue' && replyText.trimEnd() === begun) {
        set({ notice: '続きはありませんでした。' });
        return;
      }
      const stageOf = (s: string) => parseChatReply(applyRegexRules(s, combinedRegex, 'display'), activeScript).stageSnapshot;
      // What a script engine had made of the beginning still holds.
      const snapshot = how === 'continue'
        ? carrySnapshot(target.stageSnapshots?.[activeVariant(target)], stageOf(target.data), stageOf(replyText))
        : stageOf(replyText);
      release = await holdChat();
      if (ac.signal.aborted || seq !== activeChatSeq) return;
      let committedSession: SessionRecord | null = null;
      let committedIdx = msgIndex;
      await db.transaction('rw', [db.cartridges, db.sessions], async () => {
        const freshCart = await db.cartridges.get(cart.id);
        if (!freshCart) return;
        const freshSession = await db.sessions.get(targetSessionId);
        if (!freshSession || freshSession.cartridgeId !== cart.id) return;
        const freshIdx = targetMsgId
          ? freshSession.messages.findIndex((m) => m.id === targetMsgId)
          : msgIndex;
        if (freshIdx < 0 || freshIdx >= freshSession.messages.length) return;
        const freshTarget = freshSession.messages[freshIdx];
        if (!freshTarget || freshTarget.role !== role) return;
        // Written on, or changed, in another tab meanwhile: this reply no longer belongs there.
        const sameInput = how === 'variant'
          ? sameConversation(session!.messages.slice(0, msgIndex), freshSession.messages.slice(0, freshIdx))
          : sameConversation(session!.messages, freshSession.messages);
        if (!sameInput) throw Error(REPLY_ORPHANED);
        committedIdx = how === 'answer' ? freshIdx + 1 : freshIdx;

        const made = { time: Date.now(), elapsedMs: result.elapsedMs, presetName: preset.name };
        const updatedMsg: ChatMessage = how === 'answer'
          ? {
              id: uuid(), role: 'char', data: replyText, swipes: [replyText], activeSwipe: 0,
              stageSnapshots: [snapshot], ...(result.truncated ? { cuts: [true] } : {}), ...(scriptSent ? { scriptSent: [scriptSent] } : {}), ...(firstSent?.id ? { sentFrom: [firstSent.id] } : {}), ...made,
            }
          : { ...addVariant(freshTarget, replyText, snapshot, !!result.truncated, scriptSent, firstSent?.id), id: freshTarget.id ?? uuid(), ...made };
        const nextMessages = how === 'answer'
          ? [...freshSession.messages, updatedMsg]
          : freshSession.messages.map((m, i) => (i === freshIdx ? updatedMsg : m));
        const updatedSession: SessionRecord = {
          ...freshSession,
          kind: freshSession.kind ?? 'chat',
          updatedAt: Date.now(),
          messages: nextMessages,
        };
        await db.sessions.put(updatedSession);
        committedSession = updatedSession;
      });

      if (!committedSession) return;
      if (get().activeCartridge?.id !== cart.id) return;

      const sessions = await readChats(cart.id);
      if (get().activeCartridge?.id !== cart.id) return;

      const stillViewingSession = get().activeSession?.id === targetSessionId;
      const replayedWorld = replaySessionWorld(
        get().activeCartridge?.card.data.extensions?.byobuWorld ?? cart.card.data.extensions?.byobuWorld,
        committedSession,
      );
      const validatedRegenAxes = validateWorldSnapshotUpdates(
        get().activeCartridge?.card.data.extensions?.byobuWorld ?? cart.card.data.extensions?.byobuWorld,
        snapshot,
        (committedSession as SessionRecord).engineOptionIds
          ? { extraOptions: (committedSession as SessionRecord).engineOptionIds }
          : undefined,
      ).axes;
      const nextManualAxes: Record<string, string> = {};
      for (const [k, v] of Object.entries(get().worldManualAxes)) {
        if (!Object.hasOwn(validatedRegenAxes, k)) nextManualAxes[k] = v;
      }
      set(
        stillViewingSession
          ? {
              sessions,
              activeSession: committedSession,
              chatStageSnapshot: snapshot,
              chatElapsedMs: result.elapsedMs,
              worldAxesState: { ...nextManualAxes, ...replayedWorld.axes },
              worldManualAxes: nextManualAxes,
              worldAxesPreview: {},
              worldLocationId: replayedWorld.location,
              worldFlags: replayedWorld.flags,
              worldStatusOverrides: replayedWorld.stats,
              worldMotions: replayedWorld.motions,
            }
          : { sessions },
      );
      release();
      if (stillViewingSession && seq === activeChatSeq) {
        const regenCard = get().activeCartridge?.card ?? cart.card;
        const regenEng = sanitizeByobuEngineManifest(regenCard.data.extensions?.byobuEngine);
        if (regenEng && getEngineExecConsent(cart.id, undefined, hashLuaSource(regenEng.lua))) {
          // Nothing else touches the chat until the script is through with the reply.
          void withChat(async () => {
            // The beginning has already counted; an engine that adds up must not see it twice.
            const res = await get().runEngineHook('on_reply', how === 'continue'
              ? { text: replyText.slice(begun.length), before: begun, targetMsgIndex: committedIdx }
              : { text: replyText, targetMsgIndex: committedIdx });
            // The native reply hook may finish after navigation; the next message waits for it.
            if (get().activeCartridge?.id !== cart.id ||
                get().activeSession?.id !== targetSessionId) return;
            if (res && res.ok && !res.handled) await get().runFufEngineHook('onOutput');
          }).then(() => get().refreshEngineUi()).catch(() => {});
        }
        const spoken = (text: string) => parseChatReply(applyRegexRules(text, combinedRegex, 'tts'), activeScript).lines;
        const ttsLines = spoken(replyText);
        // Of a reply that went on, only what is new is read.
        const heard = how === 'continue' ? spoken(target.data) : [];
        let from = 0;
        while (from < heard.length && ttsLines[from]?.text === heard[from].text) from += 1;
        autoSpeakParsedLines(ttsLines.map((l, i) => (i < from ? { ...l, voice: '' } : l)), get().llmConfig.autoSpeak, {
          cartridgeId: cart.id,
          session: committedSession,
          index: committedIdx,
        });
        if (get().memoryConfig.enabled && get().memoryConfig.autoSummarize) {
          void get().summarizeSessionMemory(false);
        }
      }
    } catch (e) {
      if (!ac.signal.aborted && seq === activeChatSeq && get().activeCartridge?.id === asked.cartridgeId) {
        set({ error: e instanceof Error ? e.message : 'LLM応答の再生成に失敗しました。' });
      }
    } finally {
      release();
      done();
    }
  },

  editChatMessage: async (msgIndex, text, resend = false, opened = {}) => {
    const trimmed = text.trim();
    const cart = get().activeCartridge;
    // The text belongs to the variant that was on screen when it was opened.
    const origin = opened.origin ?? get().activeSession?.messages[msgIndex];
    if (!trimmed || !cart || !origin || get().chatGenerating) return false;
    const here = stayingInChat(false);
    let turn: ChatTurn | null = null;
    const change = changeOpenChat(msgIndex, (session, at) => {
      const old = session.messages[at];
      if (old.data !== origin.data || activeVariant(old) !== activeVariant(origin)) throw Error(TEXT_CHANGED);
      const now = get().activeCartridge;
      const { card } = now?.id === cart.id ? now : cart;
      const rules = [...get().globalRegex, ...extractWorkRegexRules(card)];
      const stage = (s: string) => parseChatReply(applyRegexRules(s, rules, 'display'), card.data.extensions?.byobu).stageSnapshot;
      if (resend) {
        // Nothing is thrown away for an answer that cannot be asked for, or that nobody waits for.
        if (!here() || turn?.ac.signal.aborted) return null;
        const issue = whyNotSend([...session.messages.slice(0, at).map((m) => m.data), trimmed], rules);
        if (issue) throw Error(issue);
      }
      const next = old.role === 'user'
        ? rewriteMessage(old, trimmed)
        : rewriteMessage(old, trimmed, carrySnapshot(old.stageSnapshots?.[activeVariant(old)], stage(old.data), stage(trimmed)));
      const edited = { ...session, messages: session.messages.map((m, i) => (i === at ? next : m)) };
      return resend && old.role === 'user' ? rewindSession(edited, at + 1) : edited;
    }, resend);
    // With `resend` the answer belongs to it from the start: nothing is sent in between.
    if (resend) turn = takeChatTurn();
    const staying = stayingInChat();
    try {
      const done = await change;
      if (done) opened.onSaved?.();
      const last = (get().activeSession?.messages.length ?? 0) - 1;
      if (done && turn && staying() && get().activeSession?.messages[last]?.role === 'user') await get().regenerateChatMessage(last, 'answer', turn);
      return done;
    } finally {
      turn?.done();
    }
  },

  deleteChatMessage: (msgIndex, rest = false) =>
    changeOpenChat(msgIndex, (session, at) => (rest ? rewindSession(session, at) : removeMessage(session, at))),

  branchChat: async (msgIndex) => {
    const staying = stayingInChat();
    let made: SessionRecord | undefined;
    const done = await changeOpenChat(msgIndex, (session, at, titles) => {
      made = { ...rewindSession(session, at + 1), id: uuid(), title: uniqueChatTitle(session.title, titles) };
      return made;
    });
    if (!done || !made) return '';
    if (!staying()) return made.id;
    await get().selectSession(made.id);
    if (get().activeSession?.id === made.id) set({ notice: t('「{0}」に分岐しました。元のチャットは残っています。', [made.title]) });
    return made.id;
  },

  swipeChatMessage: async (msgIndex: number, delta: number) => {
    if (get().chatGenerating) return;
    const cart = get().activeCartridge;
    const session = get().activeSession;
    const msg = Number.isInteger(msgIndex) ? session?.messages[msgIndex] : undefined;
    if (!cart || !session || !msg) return;
    const targetSessionId = session.id;
    const targetMsgId = msg.id;
    const swipe = async () => {
      if (get().activeSession?.id !== targetSessionId) return;

      let committedSession: SessionRecord | null = null;
      let nextSnap: ChatStageSnapshot | null = null;

      await db.transaction('rw', [db.cartridges, db.sessions], async () => {
        const freshCart = await db.cartridges.get(cart.id);
        if (!freshCart) return;
        const freshSession = await db.sessions.get(targetSessionId);
        if (!freshSession || freshSession.cartridgeId !== cart.id) return;
        const freshIdx = targetMsgId
          ? freshSession.messages.findIndex((m) => m.id === targetMsgId)
          : msgIndex;
        if (freshIdx < 0 || freshIdx >= freshSession.messages.length) return;
        const freshMsg = freshSession.messages[freshIdx];
        if (!freshMsg) return;
        const swipes = Array.isArray(freshMsg.swipes) && freshMsg.swipes.length ? freshMsg.swipes : [freshMsg.data];
        if (swipes.length <= 1) return;
        const current = typeof freshMsg.activeSwipe === 'number' ? freshMsg.activeSwipe : 0;
        const nextSwipe = (((current + delta) % swipes.length) + swipes.length) % swipes.length;
        const nextData = swipes[nextSwipe];
        nextSnap = freshMsg.stageSnapshots?.[nextSwipe] ?? null;

        const updatedMsg: ChatMessage = {
          ...freshMsg,
          data: nextData,
          activeSwipe: nextSwipe,
        };
        const updatedSession: SessionRecord = {
          ...freshSession,
          updatedAt: Date.now(),
          messages: freshSession.messages.map((m, i) => (i === freshIdx ? updatedMsg : m)),
        };
        await db.sessions.put(updatedSession);
        committedSession = updatedSession;
      });

      if (!committedSession) return;
      if (get().activeCartridge?.id !== cart.id) return;

      const sessions = await readChats(cart.id);
      if (get().activeCartridge?.id !== cart.id || get().activeSession?.id !== targetSessionId) return;
      const resolvedSnap = nextSnap as ChatStageSnapshot | null;
      const replayedWorld = replaySessionWorld(
        get().activeCartridge?.card.data.extensions?.byobuWorld ?? cart.card.data.extensions?.byobuWorld,
        committedSession,
      );
      const validatedSnapAxes = validateWorldSnapshotUpdates(
        get().activeCartridge?.card.data.extensions?.byobuWorld ?? cart.card.data.extensions?.byobuWorld,
        resolvedSnap ?? undefined,
        (committedSession as SessionRecord).engineOptionIds
          ? { extraOptions: (committedSession as SessionRecord).engineOptionIds }
          : undefined,
      ).axes;
      const nextManualAxes: Record<string, string> = {};
      for (const [k, v] of Object.entries(get().worldManualAxes)) {
        if (!Object.hasOwn(validatedSnapAxes, k)) nextManualAxes[k] = v;
      }
      set({
        sessions,
        activeSession: committedSession,
        chatStageSnapshot: resolvedSnap,
        worldAxesState: { ...nextManualAxes, ...replayedWorld.axes },
        worldManualAxes: nextManualAxes,
        worldAxesPreview: {},
        worldLocationId: replayedWorld.location,
        worldFlags: replayedWorld.flags,
        worldStatusOverrides: replayedWorld.stats,
        worldMotions: replayedWorld.motions,
      });
      // Viewing an existing swipe must NOT re-run side-effecting on_reply/onOutput hooks;
      // only refresh declarative/engine UI state for the selected swipe snapshot.
      void get().refreshEngineUi();
    };
    await changing(withChat(swipe).catch((e) => {
      if (get().activeSession?.id === targetSessionId) set({ error: e instanceof Error ? e.message : 'チャットを更新できませんでした。' });
      return null;
    }));
  },

  importChatReplyToScript: async (
    linesOrRaw: ReadonlyArray<ChatParsedLine> | string,
    options?: { speakerOverride?: string; messageId?: string },
  ) => {
    const work = get().activeCartridge;
    if (!work) throw Error('作品が開かれていません。');
    if (typeof linesOrRaw === 'string' ? !linesOrRaw.trim() : !linesOrRaw.length) return;
    assertStructureReady('本編台本へ取り込み');
    const workId = work.id;
    const chat = get().activeSession;
    let withBackdrop = false;
    // What the script itself shows at the line being read, under the chat.
    const reading = get().stagePosition?.owner === work ? get().stagePosition!.index : -1;
    const beneath = backdropAt(work.card.data.extensions?.byobu, reading, 'start');
    const baseSnapshot = structuredClone(work.card);
    let updatedRecord: CartridgeRecord | undefined;
    let addedCount = 0;
    try {
      await db.transaction('rw', [db.cartridges, db.assets], async () => {
        const fresh = await freshWork(workId);
        if (!fresh) throw Error('作品が見つかりません。');
        const current = get().activeCartridge;
        if (!current || current.id !== workId) throw Error('作品が切り替わったため取り込みを中止しました。');
        if (!sameValue(fresh.card, baseSnapshot) || !sameValue(current.card, baseSnapshot)) {
          throw Error('ほかの保存で作品が更新されています。台本を読み込み直してください。');
        }
        const storedScript = fresh.card.data.extensions?.byobu;
        if (!storedScript) throw Error('台本がありません。');

        const nextScript = structuredClone(storedScript);
        if (!nextScript.cast || typeof nextScript.cast !== 'object') {
          nextScript.cast = {};
        }
        if (!Array.isArray(nextScript.lines)) nextScript.lines = [];
        const combinedRegex = [...get().globalRegex, ...extractWorkRegexRules(fresh.card)];
        const speakerOverride = options?.speakerOverride?.trim();
        // When raw reply text is provided, apply ONLY 'import' Regex independently of 'display'
        const resolvedLines: ReadonlyArray<ChatParsedLine> =
          typeof linesOrRaw === 'string'
            ? speakerOverride
              ? applyRegexRules(linesOrRaw, combinedRegex, 'import')
                  .split(/\r?\n/)
                  .map((s) => s.trim())
                  .filter(Boolean)
                  .map((text) => ({
                    speaker: speakerOverride,
                    speakerName:
                      speakerOverride === 'narrator'
                        ? '地の文'
                        : nextScript.cast[speakerOverride]?.name || speakerOverride,
                    text,
                    voice: nextScript.cast[speakerOverride]?.voice || '',
                  }))
              : parseChatReply(applyRegexRules(linesOrRaw, combinedRegex, 'import'), nextScript).lines
            : linesOrRaw;

        const stagedEntries: Array<NonNullable<typeof nextScript.lines>[number]> = [];
        let needsNarrator = false;
        for (const item of resolvedLines) {
          const speaker = item.speaker || 'narrator';
          if (speaker === 'narrator') {
            if (!Object.prototype.hasOwnProperty.call(nextScript.cast, 'narrator')) {
              needsNarrator = true;
            }
          } else if (!Object.prototype.hasOwnProperty.call(nextScript.cast, speaker)) {
            throw Error(`未登録の話者「${item.speakerName || speaker}」が含まれているため取り込めません。`);
          }
          const rxText = typeof linesOrRaw === 'string'
            ? String(item.text ?? '')
            : applyRegexRules(String(item.text ?? ''), combinedRegex, 'import');
          const cleanText = speaker === 'narrator'
            ? rxText.trim()
            : stripOuterDialogueBrackets(rxText);
          if (!cleanText) continue;
          const entry: NonNullable<typeof nextScript.lines>[number] = {
            lineId: uuid(),
            speaker,
            text: cleanText,
          };
          if (item.emotion && speaker !== 'narrator') {
            const actor = nextScript.cast[speaker];
            const hasExpr =
              (actor?.expressions && Object.prototype.hasOwnProperty.call(actor.expressions, item.emotion)) ||
              (actor?.sprites && Object.prototype.hasOwnProperty.call(actor.sprites, item.emotion));
            if (hasExpr) {
              entry.expression = item.emotion;
            }
          }
          stagedEntries.push(entry);
        }
        if (stagedEntries.length === 0) {
          throw Error('取り込める台詞がありませんでした。');
        }
        if (needsNarrator) {
          nextScript.cast.narrator = { name: '地の文', slot: 0, voice: '' };
        }
        // What the board changed during the chat comes along, unless the script already shows it.
        const at = options?.messageId ? (chat?.messages ?? []).findIndex((m) => m.id === options.messageId) : -1;
        const cue = at < 0 ? null : carriedBackdropCue(storedScript, chat!.messages, chat!.backdropEvents, at, beneath);
        if (cue && (cue.op !== 'show' || (await db.assets.get([workId, cue.asset]))?.mime.startsWith('image/'))) {
          stagedEntries[0].backdrop = { start: cue };
          withBackdrop = true;
        }
        nextScript.lines.push(...stagedEntries);
        addedCount = stagedEntries.length;

        const normalizedScript = ensureLineIds(nextScript);
        const editIssue = scriptEditIssue(normalizedScript);
        if (editIssue) throw Error(editIssue);
        const natIssue = nativeIssue(normalizedScript);
        if (natIssue) throw Error(natIssue);

        const nextCard = {
          ...fresh.card,
          data: {
            ...fresh.card.data,
            extensions: {
              ...(fresh.card.data.extensions ?? {}),
              byobu: normalizedScript,
            },
          },
        };
        const nextRecord: CartridgeRecord = { ...fresh, card: nextCard };
        const stillCurrent = get().activeCartridge;
        if (!stillCurrent || stillCurrent.id !== workId || !sameValue(stillCurrent.card, baseSnapshot)) {
          throw Error('作品が切り替わったか、ほかの保存で更新されたため取り込みを中止しました。');
        }
        await db.cartridges.put(nextRecord);
        updatedRecord = nextRecord;
      });
    } catch (e) {
      throw scriptSaveError(e);
    }
    if (!updatedRecord || addedCount === 0) throw Error('本編台本へ取り込めませんでした。');
    const finalRecord = updatedRecord;
    invalidateStructureHistoryFor(workId);
    set((state) => {
      const cartridges = state.cartridges.map((c) => (c.id === workId ? finalRecord : c));
      if (state.activeCartridge?.id !== workId) return { cartridges };
      return {
        cartridges,
        activeCartridge: finalRecord,
        nativeStage: isLegacyFufSession(state.activeSession) ? state.nativeStage : (nativeVars(finalRecord.card.data.extensions?.byobu) ?? state.nativeStage),
        notice: withBackdrop ? t('{0}行を、チャットで変えた背景と一緒に本編台本へ取り込みました。', [addedCount]) : `${addedCount}行を本編台本へ取り込みました。`,
        error: null,
      };
    });
  },

  addImageAsset: async (file: File, targetWorkId?: string): Promise<string> => {
    const workId = targetWorkId ?? get().activeCartridge?.id;
    if (!workId) throw Error('作品が開かれていません。');
    if (!file || file.size <= 0) throw Error('空の画像ファイルは追加できません。');
    if (file.size > 128 * 1024 * 1024) throw Error('画像ファイルが大きすぎます（上限 128MB）。');

    // Verify binary magic bytes (PNG / JPEG / WebP / AVIF) instead of trusting file.type alone
    const head = new Uint8Array(await file.slice(0, 64).arrayBuffer());
    const detectedMime = imageMimeFromBytes(head);
    if (!detectedMime) {
      throw Error('PNG / JPEG / WebP / AVIF 形式の有効な画像ファイルを選択してください。');
    }

    const typedBlob = file.slice(0, file.size, detectedMime);

    // Decode check & pixel limit (48M px) when createImageBitmap is available
    if (typeof createImageBitmap === 'function') {
      let bmp: ImageBitmap | null = null;
      try {
        bmp = await createImageBitmap(typedBlob);
        if (!bmp.width || !bmp.height || bmp.width * bmp.height > 48_000_000) {
          throw Error('画像の解像度が上限（4800万画素）を超えているか、読み込めません。');
        }
      } catch (e) {
        if (e instanceof Error && e.message.includes('解像度')) throw e;
        throw Error('画像ファイルが破損しているかデコードできませんでした。');
      } finally {
        bmp?.close();
      }
    }

    // Sanitize filename
    const rawBase = (file.name || 'image').replace(/^.*[/\\]/, '').replace(/[\x00-\x1f<>:"|?*]/g, '_').trim();
    const safeBase = rawBase === '.' || rawBase === '..' || rawBase === '__proto__' ? '' : rawBase;
    const ext =
      detectedMime === 'image/png' ? '.png'
      : detectedMime === 'image/jpeg' ? '.jpg'
      : detectedMime === 'image/avif' ? '.avif'
      : '.webp';
    const cleanName = (safeBase || `image${ext}`).slice(0, 120);
    const valid = validatePendingImageAsset({ name: cleanName, blob: typedBlob, mime: detectedMime });

    let savedName = '';
    let updatedRecord: CartridgeRecord | undefined;
    await enqueueWorkMetaSave(async () => {
      await withMeta((moved) => db.transaction('rw', [db.assetTrash, db.cartridges, db.assets], async () => {
        const fresh = await freshWork(workId);
        if (!fresh) throw Error('作品が見つかりません。');
        const keys = (await db.assets.where('cartridgeId').equals(workId).primaryKeys()) as Array<[string, string]>;
        if (keys.length >= 3000) {
          throw Error('この作品の素材数が上限（3000件）に達しています。');
        }
        const existingNames = new Set(keys.map((k) => k[1]));
        savedName = uniqueAssetName(valid.name, existingNames);
        await startMaterials(workId, [savedName], moved);
        await db.assets.put({
          cartridgeId: workId,
          name: savedName,
          mime: detectedMime,
          blob: valid.blob,
        });
        const nextRecord: CartridgeRecord = {
          ...fresh,
          assetCount: keys.length + 1,
        };
        await db.cartridges.put(nextRecord);
        updatedRecord = nextRecord;
      }));
      await assetResolver.refresh(workId);
      if (!updatedRecord) return;
      const finalRecord = updatedRecord;
      set((state) => ({
        cartridges: state.cartridges.map((c) => (c.id === workId ? finalRecord : c)),
        ...(state.activeCartridge?.id === workId ? { activeCartridge: finalRecord } : {}),
      }));
    });
    return savedName;
  },

  addAudioAsset: async (file: File, targetWorkId?: string): Promise<string> => {
    const workId = targetWorkId ?? get().activeCartridge?.id;
    if (!workId) throw Error('作品が開かれていません。');
    if (targetWorkId && get().activeCartridge?.id !== targetWorkId) {
      throw Error('作品が切り替わったため保存を中止しました。');
    }
    if (!file || file.size <= 0) throw Error('空の音声ファイルは追加できません。');
    if (file.size > 128 * 1024 * 1024) throw Error('音声ファイルが大きすぎます（上限 128MB）。');

    const head = new Uint8Array(await file.slice(0, 512).arrayBuffer());
    if (videoContainerFromBytes(head)) {
      throw Error('動画ファイルではなく、音声ファイル（MP3 / WAV / OGG / M4A / FLAC / AAC）を選択してください。');
    }
    const detectedMime = audioMimeFromBytes(head);
    if (!detectedMime) {
      throw Error('MP3 / WAV / OGG / M4A / FLAC / AAC 形式の有効な音声ファイルを選択してください。');
    }
    const typedBlob = file.slice(0, file.size, detectedMime);

    const rawBase = (file.name || 'se').replace(/^.*[/\\]/, '').replace(/[\x00-\x1f<>:"|?*]/g, '_').trim();
    const safeBase = rawBase === '.' || rawBase === '..' || rawBase === '__proto__' ? '' : rawBase;
    const ext =
      detectedMime === 'audio/wav' ? '.wav'
      : detectedMime === 'audio/ogg' ? '.ogg'
      : detectedMime === 'audio/mp4' ? '.m4a'
      : detectedMime === 'audio/flac' ? '.flac'
      : detectedMime === 'audio/aac' ? '.aac'
      : '.mp3';
    const stem = (safeBase ? safeBase.replace(/\.[^.]+$/, '') : 'se') || 'se';
    const cleanName = `${stem.slice(0, 110)}${ext}`;

    let savedName = '';
    let updatedRecord: CartridgeRecord | undefined;
    await enqueueWorkMetaSave(async () => {
      await withMeta((moved) => db.transaction('rw', [db.assetTrash, db.cartridges, db.assets], async () => {
        if (targetWorkId && get().activeCartridge?.id !== targetWorkId) {
          throw Error('作品が切り替わったため保存を中止しました。');
        }
        const fresh = await freshWork(workId);
        if (!fresh) throw Error('作品が見つかりません。');
        const keys = (await db.assets.where('cartridgeId').equals(workId).primaryKeys()) as Array<[string, string]>;
        if (keys.length >= 3000) {
          throw Error('この作品の素材数が上限（3000件）に達しています。');
        }
        const existingNames = new Set(keys.map((k) => k[1]));
        savedName = uniqueAssetName(cleanName, existingNames);
        await startMaterials(workId, [savedName], moved);
        await db.assets.put({
          cartridgeId: workId,
          name: savedName,
          mime: detectedMime,
          blob: typedBlob,
        });
        const nextRecord: CartridgeRecord = {
          ...fresh,
          assetCount: existingNames.size + 1,
        };
        await db.cartridges.put(nextRecord);
        updatedRecord = nextRecord;
      }));
      if (!updatedRecord) return;
      const finalRecord = updatedRecord;
      set((state) => ({
        cartridges: state.cartridges.map((c) => (c.id === workId ? finalRecord : c)),
        ...(state.activeCartridge?.id === workId ? { activeCartridge: finalRecord } : {}),
      }));
    });
    return savedName;
  },

  setLeftViewMode: (mode) => set({ leftViewMode: mode }),

  selectRosterActor: (actorId) => set({ rosterSelectedId: actorId }),

  setActiveBoardId: (boardId) => set({ activeBoardId: boardId }),

  selectWorldAxisOption: (axisId, optionId, applyMode) => {
    if (!axisId) return;
    if (applyMode === 'confirm') {
      set((state) => ({
        worldAxesPreview: { ...state.worldAxesPreview, [axisId]: optionId },
      }));
      void get().refreshEngineUi();
    } else {
      const sess = get().activeSession;
      const lastMsgId = sess?.messages?.length ? (sess.messages[sess.messages.length - 1].id ?? null) : null;
      const patch = { [axisId]: optionId };
      set((state) => {
        const nextPreview = { ...state.worldAxesPreview };
        delete nextPreview[axisId];
        const nextSession = state.activeSession
          ? {
              ...state.activeSession,
              worldManualEvents: appendWorldManualEvent(state.activeSession.worldManualEvents, lastMsgId, patch),
            }
          : state.activeSession;
        return {
          activeSession: nextSession,
          worldAxesState: { ...state.worldAxesState, [axisId]: optionId },
          worldManualAxes: { ...state.worldManualAxes, [axisId]: optionId },
          worldAxesPreview: nextPreview,
        };
      });
      if (sess) persistSessionManualAxes(sess, sess.id, sess.cartridgeId, lastMsgId, patch);
      void get().refreshEngineUi();
    }
  },

  confirmWorldAxis: (axisId) => {
    get().confirmAllWorldAxes([axisId]);
  },

  confirmAllWorldAxes: (axisIds) => {
    const preview = get().worldAxesPreview;
    const patch: Record<string, string> = {};
    for (const axisId of axisIds) {
      const val = preview[axisId];
      if (axisId && val) patch[axisId] = val;
    }
    const keys = Object.keys(patch);
    if (keys.length === 0) return;
    const sess = get().activeSession;
    const lastMsgId = sess?.messages?.length ? (sess.messages[sess.messages.length - 1].id ?? null) : null;
    set((state) => {
      const nextPreview = { ...state.worldAxesPreview };
      for (const k of keys) delete nextPreview[k];
      const nextSession = state.activeSession
        ? {
            ...state.activeSession,
            worldManualEvents: appendWorldManualEvent(state.activeSession.worldManualEvents, lastMsgId, patch),
          }
        : state.activeSession;
      return {
        activeSession: nextSession,
        worldAxesState: { ...state.worldAxesState, ...patch },
        worldManualAxes: { ...state.worldManualAxes, ...patch },
        worldAxesPreview: nextPreview,
      };
    });
    if (sess) persistSessionManualAxes(sess, sess.id, sess.cartridgeId, lastMsgId, patch);
    void get().refreshEngineUi();
  },

  cancelWorldAxisPreview: (axisId) => {
    if (!axisId) {
      set({ worldAxesPreview: {} });
      void get().refreshEngineUi();
      return;
    }
    set((state) => {
      const nextPreview = { ...state.worldAxesPreview };
      delete nextPreview[axisId];
      return { worldAxesPreview: nextPreview };
    });
    void get().refreshEngineUi();
  },

  setWorldLocationId: (pinId) => {
    set({ worldLocationId: pinId });
    void get().refreshEngineUi();
  },

  setComposerText: (text) => set({ composerText: text }),

  setBoardEditorOpen: (open) => set(open ? { boardEditorOpen: true } : { boardEditorOpen: false, boardEditorDirty: false }),

  setBoardEditorDirty: (dirty) => set({ boardEditorDirty: dirty }),

  setImageGenOpen: (open) => set({ imageGenOpen: open }),

  setSfxGenOpen: (open) => set({ sfxGenOpen: open }),

  setSceneGenOpen: (open) => set({ sceneGenOpen: open }),

  setEngineConsent: async (workId, allowed) => {
    const work = get().activeCartridge;
    const eng = work && work.id === workId ? sanitizeByobuEngineManifest(work.card.data.extensions?.byobuEngine) : null;
    const luaHash = eng ? hashLuaSource(eng.lua) : undefined;
    // Never write a hashless 'granted' consent before a Lua engine is actually saved
    if (allowed && !luaHash) {
      return;
    }
    if (!work || work.id !== workId) return;
    try { await forTheSameWork(work, () => setEngineExecConsent(workId, allowed, undefined, luaHash)); }
    catch (e) { set({ error: e instanceof Error ? e.message : String(e) }); return; }
    if (get().activeCartridge?.id !== workId) return;
    if (!allowed) {
      byobuEngineClient.dispose();
      set({ engineConsentStatus: eng ? 'denied' : 'none', engineUi: null, engineImage: null, engineError: null });
      return;
    }
    set({ engineConsentStatus: 'granted', engineError: null });
    const initSeq = activeChatSeq;
    const sessionId = get().activeSession?.id ?? null;
    const res = await get().runEngineHook('init');
    if (initSeq !== activeChatSeq || get().activeCartridge?.id !== workId ||
        (get().activeSession?.id ?? null) !== sessionId) return;
    if (res && res.ok && !res.handled) {
      await get().runFufEngineHook('onStart');
    }
    await get().refreshEngineUi();
  },

  setCurrentVisualSurface: (surface) => {
    if (get().currentVisualSurface === surface) return;
    set({ currentVisualSurface: surface });
    void get().refreshEngineUi(surface);
  },

  refreshEngineUi: async (surface) => {
    const work = get().activeCartridge;
    if (!work) return;
    const eng = sanitizeByobuEngineManifest(work.card.data.extensions?.byobuEngine);
    if (!eng || !getEngineExecConsent(work.id, undefined, hashLuaSource(eng.lua))) {
      if (get().engineUi !== null || get().engineImage !== null) {
        set({ engineUi: null, engineImage: null });
      }
      return;
    }
    const targetSurface = surface ?? get().currentVisualSurface;
    const expectedWorkId = work.id;
    const expectedSessionId = get().activeSession?.id ?? null;

    const uiRes = await get().runEngineHook('ui', { surface: targetSurface });
    if (get().activeCartridge?.id !== expectedWorkId || (get().activeSession?.id ?? null) !== expectedSessionId) {
      return;
    }
    const nextUi = uiRes && uiRes.ok && uiRes.handled && uiRes.ui ? uiRes.ui : null;

    const imgRes = await get().runEngineHook('image', { surface: targetSurface });
    if (get().activeCartridge?.id !== expectedWorkId || (get().activeSession?.id ?? null) !== expectedSessionId) {
      return;
    }
    const nextImg = imgRes && imgRes.ok && imgRes.handled && imgRes.image ? imgRes.image : null;
    const curSess = get().activeSession;
    const nextOptionIds = mergeEngineOptionIds(curSess?.engineOptionIds, extractEngineOptionIds(nextUi));
    const prevOptionJson = JSON.stringify(curSess?.engineOptionIds ?? {});
    const nextOptionJson = JSON.stringify(nextOptionIds);
    const shouldPersistOpts = !!curSess && nextUi !== null && prevOptionJson !== nextOptionJson;
    set({
      engineUi: nextUi,
      engineImage: nextImg,
      ...(shouldPersistOpts && curSess
        ? { activeSession: { ...curSess, engineOptionIds: nextOptionIds } }
        : {}),
    });
    if (shouldPersistOpts && curSess) {
      persistSessionEngineOptionIds(curSess.id, expectedWorkId, nextOptionIds);
    }
  },

  runEngineHook: async (hook, extra) => {
    const work = get().activeCartridge;
    if (!work) return null;
    const eng = sanitizeByobuEngineManifest(work.card.data.extensions?.byobuEngine);
    if (!eng || !getEngineExecConsent(work.id, undefined, hashLuaSource(eng.lua))) return null;

    const expectedWorkId = work.id;
    const expectedSessionId = get().activeSession?.id ?? null;
    // A reply is worked on as it was when the hook was called; the script may take its time.
    const askedAt = extra?.targetMsgIndex ?? (get().activeSession?.messages.length ?? 0) - 1;
    const motionEpochAtPress = motionTargetEpoch;
    const pressed = hook === 'on_button' ? get().activeSession?.messages.at(-1) : undefined;
    let ownsButtonMotion = false;
    let origin = hook === 'on_reply' ? get().activeSession?.messages[askedAt] : undefined;
    const originAt = (messages: ChatMessage[]): number => {
      const id = origin?.id; const at = id ? messages.findIndex((m) => m.id === id) : askedAt;
      const m = messages[at];
      if (ownsButtonMotion && (motionEpochAtPress !== motionTargetEpoch || at !== messages.length - 1)) return -1;
      if (ownsButtonMotion && m && origin && JSON.stringify(m.stageSnapshots?.[activeVariant(m)]?.motions ?? {}) !==
        JSON.stringify(origin.stageSnapshots?.[activeVariant(origin)]?.motions ?? {})) return -1;
      return m && origin && m.data === origin.data && activeVariant(m) === activeVariant(origin) ? at : -1;
    };
    const stale = (): null => {
      set({ notice: 'ほかの画面で会話が変わったため、スクリプトの結果は反映していません。' });
      return null;
    };
    const assets = await db.assets.where('cartridgeId').equals(work.id).toArray();
    const assetNames = assets.map((a) => a.name);
    const loaded = await byobuEngineClient.ensureLoaded(work.id, eng.lua, assetNames);
    if (!loaded.ok) {
      if (get().activeCartridge?.id === expectedWorkId) set({ engineError: loaded.error });
      return { ok: false, error: loaded.error, logs: [], elapsedMs: 0 };
    }
    // Another chat was opened while the script loaded; it must not be handed that one.
    if (get().activeCartridge?.id !== expectedWorkId || (get().activeSession?.id ?? null) !== expectedSessionId) return null;

    const st = get();
    const msgCount = st.activeSession?.messages?.length ?? 0;
    const seedMsgIdx =
      typeof extra?.targetMsgIndex === 'number' && extra.targetMsgIndex >= 0 && extra.targetMsgIndex < msgCount
        ? extra.targetMsgIndex
        : msgCount - 1;
    const activeSwipe = st.activeSession?.messages?.[seedMsgIdx]?.activeSwipe ?? 0;
    const ctx = {
      api: 1 as const,
      surface: extra?.surface ?? st.currentVisualSurface,
      state: {
        axes: axesOnly(st.worldAxesState),
        location: st.worldLocationId,
        flags: { ...st.worldFlags },
        stats: { ...st.worldStatusOverrides },
        vars: { ...st.worldVars },
        motion: motionNowByActor(st.worldMotions),
      },
      pending: extra?.pending ? { ...extra.pending } : { ...st.worldAxesPreview },
      ...(extra?.text !== undefined ? { text: extra.text } : {}),
      event: extra?.event ?? hook,
      seed: deterministicRngSeed(seedMsgIdx + 1, activeSwipe, 0),
    };

    const res = await byobuEngineClient.callHook(hook, ctx, extra?.arg1, extra?.arg2);
    if (get().activeCartridge?.id !== expectedWorkId || (get().activeSession?.id ?? null) !== expectedSessionId) {
      return res;
    }

    if (hook === 'on_button' && res.ok && res.statePatch?.motion) {
      ownsButtonMotion = true;
      if (motionEpochAtPress !== motionTargetEpoch) return stale();
      origin = pressed;
    }
    if (origin && originAt(get().activeSession?.messages ?? []) < 0) return stale();

    if (!res.ok) {
      set((s) => ({
        engineError: res.error,
        engineLogs: [...s.engineLogs, ...res.logs].slice(-120),
      }));
      return res;
    }

    const patch = res.statePatch;
    let nextVars = get().worldVars;
    let nextAxes = get().worldAxesState;
    let nextLocation = get().worldLocationId;
    let nextFlags = get().worldFlags;
    let nextStats = get().worldStatusOverrides;
    let nextMotions = get().worldMotions;
    let validatedSnapPatch: ReturnType<typeof validateWorldSnapshotUpdates> | null = null;
    if (patch) {
      if (patch.vars && typeof patch.vars === 'object') {
        const merged = applyJsonMergePatch(nextVars, patch.vars);
        if (merged && typeof merged === 'object' && !Array.isArray(merged)) {
          nextVars = merged as Record<string, unknown>;
        }
      }
      const extraOptions = {
        ...(get().activeSession?.engineOptionIds ?? {}),
        ...extractEngineOptionIds(res.ui ?? get().engineUi),
      };
      validatedSnapPatch = { ...validateWorldSnapshotUpdates(
        work.card.data.extensions?.byobuWorld,
        {
          axes: patch.axes as Record<string, string> | undefined,
          location: typeof patch.location === 'string' ? patch.location : undefined,
          flags: patch.flags as Record<string, boolean> | undefined,
          stats: patch.stats as Record<string, string> | undefined,
        },
        Object.keys(extraOptions).length > 0 ? { extraOptions } : undefined,
      ), motions: readMotionNow(patch.motion, work.card.data.extensions?.byobu?.cast) };
      nextAxes = { ...nextAxes, ...validatedSnapPatch.axes };
      if (validatedSnapPatch.location) nextLocation = validatedSnapPatch.location;
      nextFlags = { ...nextFlags, ...validatedSnapPatch.flags };
      nextStats = { ...nextStats, ...validatedSnapPatch.stats };
      nextMotions = { ...nextMotions, ...validatedSnapPatch.motions };
    }

    const nextPreview = res.clearPending
      ? {}
      : res.pendingPatch
        ? { ...get().worldAxesPreview, ...res.pendingPatch }
        : get().worldAxesPreview;

    // Persist on_reply text replacement & statePatch into active message snapshot so replay restores them.
    // Track exact target message ID + swipe index so DB write applies a surgical delta (multi-tab safe).
    let updatedSession = get().activeSession;
    let nextStageSnap = get().chatStageSnapshot;
    let msgDelta: {
      msgId?: string;
      fallbackIdx: number;
      swIdx: number;
      replaceText?: string;
      mergedSnap: ChatStageSnapshot;
      snapPatch: ReturnType<typeof validateWorldSnapshotUpdates> | null;
    } | null = null;
    const shouldUpdateMsg =
      updatedSession &&
      updatedSession.messages.length > 0 &&
      ((hook === 'on_reply' && typeof res.text === 'string') ||
        (validatedSnapPatch &&
          (Object.keys(validatedSnapPatch.axes).length > 0 ||
            !!validatedSnapPatch.location ||
            Object.keys(validatedSnapPatch.flags).length > 0 ||
            Object.keys(validatedSnapPatch.stats).length > 0 ||
            Object.keys(validatedSnapPatch.motions).length > 0)));

    if (shouldUpdateMsg && updatedSession) {
      const targetIdx = origin ? originAt(updatedSession.messages) :
        typeof extra?.targetMsgIndex === 'number' &&
        extra.targetMsgIndex >= 0 &&
        extra.targetMsgIndex < updatedSession.messages.length
          ? extra.targetMsgIndex
          : updatedSession.messages.length - 1;
      const targetMsg = updatedSession.messages[targetIdx];
      if (targetMsg) {
        const swIdx = typeof targetMsg.activeSwipe === 'number' ? targetMsg.activeSwipe : 0;
        const swipes = Array.isArray(targetMsg.swipes) && targetMsg.swipes.length
          ? targetMsg.swipes.slice()
          : [targetMsg.data];
        const snaps = Array.isArray(targetMsg.stageSnapshots)
          ? targetMsg.stageSnapshots.slice()
          : [];
        let newData = targetMsg.data;
        let baseSnap: ChatStageSnapshot = snaps[swIdx] ?? { emotions: {} };
        const replaceText = hook === 'on_reply' && typeof res.text === 'string' ? (extra?.before ?? '') + res.text : undefined;
        if (replaceText !== undefined) {
          newData = replaceText;
          swipes[swIdx] = replaceText;
          const activeScript = work.card.data.extensions?.byobu;
          const replaced = parseChatReply(replaceText, activeScript).stageSnapshot;
          baseSnap = extra?.before === undefined ? replaced
            : carrySnapshot(baseSnap, parseChatReply(targetMsg.data, activeScript).stageSnapshot, replaced);
        }
        const mergedSnap: ChatStageSnapshot = {
          ...baseSnap,
          ...(validatedSnapPatch && Object.keys(validatedSnapPatch.axes).length > 0
            ? { axes: { ...(baseSnap.axes ?? {}), ...validatedSnapPatch.axes } }
            : {}),
          ...(validatedSnapPatch?.location ? { location: validatedSnapPatch.location } : {}),
          ...(validatedSnapPatch && Object.keys(validatedSnapPatch.flags).length > 0
            ? { flags: { ...(baseSnap.flags ?? {}), ...validatedSnapPatch.flags } }
            : {}),
          ...(validatedSnapPatch && Object.keys(validatedSnapPatch.stats).length > 0
            ? { stats: { ...(baseSnap.stats ?? {}), ...validatedSnapPatch.stats } }
            : {}),
          ...(validatedSnapPatch && Object.keys(validatedSnapPatch.motions).length > 0
            ? { motions: { ...(baseSnap.motions ?? {}), ...validatedSnapPatch.motions } }
            : {}),
        };
        snaps[swIdx] = mergedSnap;
        const nextMsg: ChatMessage = {
          ...targetMsg,
          data: newData,
          swipes,
          activeSwipe: swIdx,
          stageSnapshots: snaps,
        };
        msgDelta = {
          msgId: targetMsg.id,
          fallbackIdx: targetIdx,
          swIdx,
          replaceText,
          mergedSnap,
          snapPatch: validatedSnapPatch,
        };
        updatedSession = {
          ...updatedSession,
          messages: updatedSession.messages.map((m, i) => (i === targetIdx ? nextMsg : m)),
          worldVars: nextVars,
          updatedAt: Date.now(),
        };
        nextStageSnap = mergedSnap;
      }
    } else if (updatedSession && patch?.vars) {
      updatedSession = { ...updatedSession, worldVars: nextVars, updatedAt: Date.now() };
    }

    if (res.ui && updatedSession) {
      const nextOptIds = mergeEngineOptionIds(updatedSession.engineOptionIds, extractEngineOptionIds(res.ui));
      updatedSession = { ...updatedSession, engineOptionIds: nextOptIds };
      persistSessionEngineOptionIds(updatedSession.id, work.id, nextOptIds);
    }

    const publish = () => set((s) => ({
      worldAxesState: nextAxes,
      worldLocationId: nextLocation,
      worldFlags: nextFlags,
      worldStatusOverrides: nextStats,
      worldMotions: nextMotions,
      worldVars: nextVars,
      worldAxesPreview: nextPreview,
      ...(res.ui ? { engineUi: res.ui } : {}),
      ...(res.image ? { engineImage: res.image } : {}),
      ...(updatedSession
        ? {
            activeSession: s.activeSession?.id === updatedSession.id
              ? { ...s.activeSession, messages: updatedSession.messages, worldVars: updatedSession.worldVars, engineOptionIds: updatedSession.engineOptionIds, updatedAt: updatedSession.updatedAt }
              : updatedSession,
            chatStageSnapshot: nextStageSnap,
            sessions: s.sessions.map((x) => (x.id === updatedSession!.id ? updatedSession! : x)),
          }
        : {}),
      engineError: null,
      engineLogs: [...s.engineLogs, ...res.logs].slice(-120),
    }));

    if (!origin) publish();

    if (updatedSession && (msgDelta || patch?.vars)) {
      const sessId = updatedSession.id;
      const varsPatch = patch?.vars;
      const delta = msgDelta;
      const write = () => db
        .transaction('rw', db.sessions, async () => {
          const fresh = await db.sessions.get(sessId);
          if (!fresh || fresh.cartridgeId !== work.id) return false;
          if (origin && originAt(fresh.messages) < 0) return false;
          let freshMsgs = fresh.messages;
          if (delta) {
            const idx = delta.msgId
              ? fresh.messages.findIndex((m) => m.id === delta.msgId)
              : delta.fallbackIdx;
            if (idx >= 0 && idx < fresh.messages.length) {
              const fm = fresh.messages[idx];
              const fSwIdx = typeof fm.activeSwipe === 'number' ? fm.activeSwipe : 0;
              if (fSwIdx === delta.swIdx) {
                const fSwipes = Array.isArray(fm.swipes) && fm.swipes.length ? fm.swipes.slice() : [fm.data];
                const fSnaps = Array.isArray(fm.stageSnapshots) ? fm.stageSnapshots.slice() : [];
                const prevSnap: ChatStageSnapshot = fSnaps[fSwIdx] ?? { emotions: {} };
                if (delta.replaceText !== undefined) {
                  fSnaps[fSwIdx] = delta.mergedSnap;
                  fSwipes[fSwIdx] = delta.replaceText;
                } else if (delta.snapPatch) {
                  // Surgical merge: only overlay keys explicitly changed by this hook
                  const sp = delta.snapPatch;
                  fSnaps[fSwIdx] = {
                    ...prevSnap,
                    ...(Object.keys(sp.axes).length > 0 ? { axes: { ...(prevSnap.axes ?? {}), ...sp.axes } } : {}),
                    ...(sp.location ? { location: sp.location } : {}),
                    ...(Object.keys(sp.flags).length > 0 ? { flags: { ...(prevSnap.flags ?? {}), ...sp.flags } } : {}),
                    ...(Object.keys(sp.stats).length > 0 ? { stats: { ...(prevSnap.stats ?? {}), ...sp.stats } } : {}),
                    ...(Object.keys(sp.motions).length > 0 ? { motions: { ...(prevSnap.motions ?? {}), ...sp.motions } } : {}),
                  };
                }
                const patchedMsg: ChatMessage = {
                  ...fm,
                  ...(delta.replaceText !== undefined ? { data: delta.replaceText } : {}),
                  swipes: fSwipes,
                  stageSnapshots: fSnaps,
                };
                freshMsgs = fresh.messages.map((m, i) => (i === idx ? patchedMsg : m));
              }
            }
          }
          let mergedFreshVars = fresh.worldVars ?? {};
          if (varsPatch && typeof varsPatch === 'object') {
            const applied = applyJsonMergePatch(mergedFreshVars, varsPatch);
            if (applied && typeof applied === 'object' && !Array.isArray(applied)) {
              mergedFreshVars = applied as Record<string, unknown>;
            }
          }
          await db.sessions.put({
            ...fresh,
            messages: freshMsgs,
            worldVars: mergedFreshVars,
            updatedAt: Date.now(),
          });
          return true;
        });
      if (origin) {
        // The caller holds the chat; it is shown only once it is stored.
        try {
          if (!(await (ownsButtonMotion ? withChat(write) : write()))) return stale();
        } catch {
          set({ engineError: 'スクリプトの結果を保存できませんでした。' });
          return null;
        }
        if (get().activeCartridge?.id !== expectedWorkId || get().activeSession?.id !== expectedSessionId) return res;
      } else void withChat(write).catch(() => {});
    }
    if (origin && ownsButtonMotion && originAt(get().activeSession?.messages ?? []) < 0) return stale();
    if (origin) publish();

    const outboundText = res.send || (hook === 'on_button' ? res.text : undefined);
    if (outboundText && hook !== 'ui' && hook !== 'image') {
      // Only explicit user-triggered hooks may auto-send; automatic hooks (init/on_input/on_reply)
      // are strictly forced to draft insertion to prevent infinite LLM send/billing loops.
      const isUserActionHook = hook === 'on_button' || hook === 'confirm' || hook === 'on_select';
      void get().dispatchBoardAction(outboundText, work.id, {
        allowAutoSend: isUserActionHook && getBoardAutoSendConsent(work.id),
      });
    }

    return res;
  },

  runFufEngineHook: async (hook, buttonCode, draft) => {
    const work = get().activeCartridge;
    if (!work) return null;
    const eng = sanitizeByobuEngineManifest(work.card.data.extensions?.byobuEngine);
    if (!eng || !getEngineExecConsent(work.id, undefined, hashLuaSource(eng.lua))) return null;

    const expectedWorkId = work.id;
    const expectedSessionId = get().activeSession?.id ?? null;
    const assets = await db.assets.where('cartridgeId').equals(work.id).toArray();
    const loaded = await byobuEngineClient.ensureLoaded(
      work.id,
      eng.lua,
      assets.map((a) => a.name),
    );
    if (!loaded.ok) {
      if (get().activeCartridge?.id === expectedWorkId) set({ engineError: loaded.error });
      return { ok: false, error: loaded.error, logs: [], elapsedMs: 0 };
    }
    // Another chat was opened while the script loaded; it must not be handed that one.
    if (get().activeCartridge?.id !== expectedWorkId || (get().activeSession?.id ?? null) !== expectedSessionId) return null;

    const st = get();
    const activeSess = st.activeSession;
    const stringVars: Record<string, string> = {};
    for (const [k, v] of Object.entries(st.worldVars)) {
      if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
        stringVars[k] = String(v);
      }
    }
    const messages = (activeSess?.messages ?? []).map((m) => ({
      role: (m.role === 'user' ? 'user' : 'char') as 'user' | 'char',
      data: m.data,
    }));
    const res = await byobuEngineClient.callFufHook(hook, {
      vars: stringVars,
      messages,
      buttonCode,
      draft: draft ?? st.composerText,
      seed: deterministicRngSeed(messages.length, 0, 0),
    });
    // After a reply the caller holds the chat already.
    return (hook === 'onOutput' ? (task: () => Promise<typeof res | null>) => task() : withChat<typeof res | null>)(async () => {
      if (get().activeCartridge?.id !== expectedWorkId || (get().activeSession?.id ?? null) !== expectedSessionId) {
        return res;
      }

      // The script speaks of messages by their number in the chat it was given.
      const given = activeSess?.messages ?? [];
      const sameStart = (messages: ChatMessage[]) => sameConversation(given, messages.slice(0, given.length));
      const stale = (): null => {
        set({ notice: 'ほかの画面で会話が変わったため、スクリプトの結果は反映していません。' });
        return null;
      };

      if (!res.ok) {
        set((s) => ({
          engineError: res.error,
          engineLogs: [...s.engineLogs, ...res.logs].slice(-120),
        }));
        return res;
      }

      const fufVarDelta: Record<string, string> = {};
      if (res.fufVars) {
        for (const [k, v] of Object.entries(res.fufVars)) {
          if (stringVars[k] !== v) fufVarDelta[k] = v;
        }
      }
      const nextVars =
        Object.keys(fufVarDelta).length > 0 ? { ...get().worldVars, ...fufVarDelta } : get().worldVars;
      let updatedSession = get().activeSession;
      let messagesChanged = false;
      let pendingUserToSend: string | null = null;
      let requestedSend = false;
      const activeScript = work.card.data.extensions?.byobu;
      const fufSetDeltas: Array<{ msgId?: string; fallbackIdx: number; swIdx: number; data: string; snap: ChatStageSnapshot }> = [];
      const fufAddedCharMsgs: ChatMessage[] = [];
      const addedIdSet = new Set<string>();

      if (res.fufEvents?.length) {
        let nextMsgs = updatedSession ? updatedSession.messages.slice() : [];
        const origLen = nextMsgs.length;
        for (const ev of res.fufEvents) {
          if (ev.type === 'setChat' && typeof ev.index === 'number' && typeof ev.data === 'string') {
            if (ev.index >= 0 && ev.index < nextMsgs.length) {
              const cleanedData = stripFufDisplayMarkers(ev.data);
              const target = nextMsgs[ev.index];
              const swIdx = typeof target.activeSwipe === 'number' ? target.activeSwipe : 0;
              const swipes = Array.isArray(target.swipes) && target.swipes.length
                ? target.swipes.slice()
                : [target.data];
              const snaps = Array.isArray(target.stageSnapshots) ? target.stageSnapshots.slice() : [];
              const nextMsgSnap = parseChatReply(cleanedData, activeScript).stageSnapshot;
              swipes[swIdx] = cleanedData;
              snaps[swIdx] = nextMsgSnap;
              const updatedMsg: ChatMessage = {
                ...target,
                data: cleanedData,
                swipes,
                activeSwipe: swIdx,
                stageSnapshots: snaps,
              };
              nextMsgs[ev.index] = updatedMsg;
              if (target.id && addedIdSet.has(target.id)) {
                const addedIdx = fufAddedCharMsgs.findIndex((m) => m.id === target.id);
                if (addedIdx >= 0) fufAddedCharMsgs[addedIdx] = updatedMsg;
              } else if (ev.index < origLen) {
                fufSetDeltas.push({
                  msgId: target.id,
                  fallbackIdx: ev.index,
                  swIdx,
                  data: cleanedData,
                  snap: nextMsgSnap,
                });
              }
              messagesChanged = true;
            }
          } else if (ev.type === 'addChat' && typeof ev.data === 'string') {
            if (ev.role === 'user') {
              pendingUserToSend = pendingUserToSend ? `${pendingUserToSend}\n${ev.data}` : ev.data;
            } else if (updatedSession) {
              const snap = parseChatReply(ev.data, activeScript).stageSnapshot;
              const addedMsg: ChatMessage = {
                id: uuid(),
                role: 'char',
                data: ev.data,
                time: Date.now(),
                swipes: [ev.data],
                activeSwipe: 0,
                stageSnapshots: [snap],
              };
              nextMsgs.push(addedMsg);
              fufAddedCharMsgs.push(addedMsg);
              if (addedMsg.id) addedIdSet.add(addedMsg.id);
              messagesChanged = true;
            }
          } else if (ev.type === 'sendChat') {
            requestedSend = true;
            if (typeof ev.data === 'string' && ev.data.length > 0) {
              if (!pendingUserToSend) {
                pendingUserToSend = ev.data;
              } else if (pendingUserToSend !== ev.data && !pendingUserToSend.endsWith(`\n${ev.data}`)) {
                pendingUserToSend = `${pendingUserToSend}\n${ev.data}`;
              }
            }
          }
        }
        if (updatedSession && messagesChanged) {
          updatedSession = {
            ...updatedSession,
            messages: nextMsgs,
            worldVars: nextVars,
            updatedAt: Date.now(),
          };
        }
      }

      if (updatedSession && !messagesChanged && res.fufVars) {
        updatedSession = { ...updatedSession, worldVars: nextVars, updatedAt: Date.now() };
      }

      if (messagesChanged && !sameStart(get().activeSession?.messages ?? [])) return stale();
      const nextSnap = updatedSession ? latestStageSnapshot(updatedSession) : get().chatStageSnapshot;
      const publish = () => set((s) => ({
        worldVars: nextVars,
        engineError: null,
        engineLogs: [...s.engineLogs, ...res.logs].slice(-120),
        ...(updatedSession
          ? {
              activeSession: s.activeSession?.id === updatedSession.id
                ? { ...s.activeSession, messages: updatedSession.messages, worldVars: updatedSession.worldVars, updatedAt: updatedSession.updatedAt }
                : updatedSession,
              chatStageSnapshot: nextSnap,
              sessions: s.sessions.map((x) => (x.id === updatedSession!.id ? updatedSession! : x)),
            }
          : {}),
      }));

      if (updatedSession && (messagesChanged || Object.keys(fufVarDelta).length > 0)) {
        const sessId = updatedSession.id;
        const write = db
          .transaction('rw', db.sessions, async () => {
            const fresh = await db.sessions.get(sessId);
            if (!fresh || fresh.cartridgeId !== work.id) return false;
            if (messagesChanged && !sameStart(fresh.messages)) return false;
            let freshMsgs = fresh.messages.slice();
            for (const d of fufSetDeltas) {
              const idx = d.msgId ? freshMsgs.findIndex((m) => m.id === d.msgId) : d.fallbackIdx;
              if (idx >= 0 && idx < freshMsgs.length) {
                const fm = freshMsgs[idx];
                const fSwIdx = typeof fm.activeSwipe === 'number' ? fm.activeSwipe : 0;
                if (fSwIdx === d.swIdx) {
                  const fSwipes = Array.isArray(fm.swipes) && fm.swipes.length ? fm.swipes.slice() : [fm.data];
                  const fSnaps = Array.isArray(fm.stageSnapshots) ? fm.stageSnapshots.slice() : [];
                  fSwipes[fSwIdx] = d.data;
                  fSnaps[fSwIdx] = d.snap;
                  freshMsgs[idx] = { ...fm, data: d.data, swipes: fSwipes, stageSnapshots: fSnaps };
                }
              }
            }
            if (fufAddedCharMsgs.length > 0) freshMsgs = [...freshMsgs, ...fufAddedCharMsgs];
            const mergedFreshVars =
              Object.keys(fufVarDelta).length > 0
                ? { ...(fresh.worldVars ?? {}), ...fufVarDelta }
                : (fresh.worldVars ?? {});
            await db.sessions.put({
              ...fresh,
              messages: freshMsgs,
              worldVars: mergedFreshVars,
              updatedAt: Date.now(),
            });
            return true;
          });
        try {
          if (!(await write)) return stale();
        } catch {
          set({ engineError: 'スクリプトの結果を保存できませんでした。' });
          return null;
        }
        if (get().activeCartridge?.id !== expectedWorkId || (get().activeSession?.id ?? null) !== expectedSessionId) return res;
      }
      publish();

      if (pendingUserToSend) {
        const isUserFufHook = hook === 'onButtonClick';
        void get().dispatchBoardAction(pendingUserToSend, work.id, {
          allowAutoSend: isUserFufHook && requestedSend && getBoardAutoSendConsent(work.id),
        });
      }

      return res;
    });
  },

  consumeComposerDraft: (seq) => {
    // Taken and added in one step, so a second call cannot add it twice.
    set((state) => (state.pendingComposerDraft?.seq === seq
      ? {
          pendingComposerDraft: null,
          composerText: state.composerText.trim() ? `${state.composerText}\n${state.pendingComposerDraft.text}` : state.pendingComposerDraft.text,
        }
      : {}));
  },

  dispatchBoardAction: async (actionText, workId, options) => {
    const clean = actionText.trim();
    if (!clean) return;
    const cart = get().activeCartridge;
    if (!cart || (workId && cart.id !== workId)) return;
    const targetWorkId = workId ?? cart.id;
    // Fail-closed: never escalate to direct send unless caller UI explicitly confirmed ON
    const uiAllowsAutoSend = options?.allowAutoSend === true;
    const allowAutoSend = uiAllowsAutoSend && !!targetWorkId && getBoardAutoSendConsent(targetWorkId);
    const item = options?.item;
    const rule = item
      ? findBoardBackdrop(extractWorldManifest(cart.card), item.boardId, item.itemId)
      : null;
    const plainPin = item && !rule
      ? extractWorldManifest(cart.card).boards.find((b) => b.id === item.boardId)?.pins.find((p) => p.id === item.itemId)
      : undefined;
    const announcement = (): PendingBackdrop | null => (item && rule
      ? {
          workId: cart.id,
          sessionId: get().activeSession?.id ?? null,
          boardId: item.boardId,
          itemId: item.itemId,
          label: rule.label,
          ...(rule.isPin ? { locationId: item.itemId } : {}),
        }
      : item && plainPin
        ? { workId: cart.id, sessionId: get().activeSession?.id ?? null, boardId: item.boardId, itemId: item.itemId, label: plainPin.label, locationId: item.itemId, placeOnly: true }
        : null);
    set({ chatMode: true, leftViewMode: 'story', activeBoardId: null });
    // Announced in the composer; the stage changes only when the message is sent.
    // The last item drafted decides, so one without a rule withdraws the earlier one.
    const fallbackDraft = (notice: string) => {
      if (item) boardDrafts++;
      set((state) => ({
        ...(item ? { pendingBackdrop: announcement() } : {}),
        pendingComposerDraft: {
          text: clean,
          seq: (state.pendingComposerDraft?.seq ?? 0) + 1,
        },
        notice,
      }));
    };
    if (allowAutoSend) {
      if (get().chatGenerating) {
        fallbackDraft('応答生成中のため、行動文を入力欄へ下書き退避しました。');
        return;
      }
      // Sent past the composer: a draft waiting there keeps its own announcement.
      const leaves = chatLeaves;
      const ok = await get().sendChatMessage(clean, announcement());
      // Cut off by leaving the chat: it must not turn up elsewhere, nor after coming back.
      if (!ok && chatLeaves === leaves) {
        fallbackDraft('直接送信できなかったため、行動文を入力欄へ下書き退避しました。');
      }
    } else {
      fallbackDraft('行動文を入力欄へ下書き挿入しました。内容を確認して送信してください。');
    }
  },

  cancelPendingBackdrop: () => set({ pendingBackdrop: null }),

  commitBoardBackdrop: async (item) => {
    const cart = get().activeCartridge;
    if (!cart) throw Error('作品が開かれていません。');
    const workId = cart.id;
    const leaves = chatLeaves;
    await messageSaving;
    if (chatLeaves !== leaves) throw Error('作品またはチャットが切り替わったため、背景を変更しませんでした。');
    const sessionId = get().activeSession?.id ?? null;
    const record: SessionBackdrop = item ? await confirmedBackdrop(workId, item) : { cue: { op: 'reset' } };
    const sameTarget = () => get().activeCartridge?.id === workId && (get().activeSession?.id ?? null) === sessionId;
    if (!sameTarget()) throw Error('作品またはチャットが切り替わったため、背景を変更しませんでした。');
    // Confirming what is already in force (double click) records nothing.
    const append = (events: SessionBackdropEvent[] | undefined, messages: ChatMessage[]) => {
      const now = resolveSessionBackdrop(messages, events);
      if (now ? sameValue({ ...now, key: '', messageIndex: 0 }, { ...record, key: '', messageIndex: 0 }) : !item) return null;
      const last = messages.length ? (messages[messages.length - 1].id ?? null) : null;
      return trimBackdropEvents([...(events ?? []), { ...record, id: uuid(), atMessageId: last, createdAt: Date.now() }]);
    };
    if (sessionId) {
      await withChat(async () => {
        let updated: SessionRecord | undefined;
        await db.transaction('rw', db.sessions, async () => {
          const fresh = await db.sessions.get(sessionId);
          if (!fresh || fresh.cartridgeId !== workId) throw Error('チャットが見つからないため、背景を変更しませんでした。');
          const events = append(fresh.backdropEvents, fresh.messages);
          updated = events ? { ...fresh, backdropEvents: events, updatedAt: Date.now() } : fresh;
          if (events) await db.sessions.put(updated);
        });
        const saved = updated as SessionRecord;
        set((state) => ({
          sessions: state.sessions.map((s) => (s.id === saved.id ? saved : s)),
          ...(state.activeSession?.id === saved.id ? { activeSession: saved } : {}),
        }));
      });
    } else {
      set((state) => {
        const current = state.localBackdropEvents?.workId === workId ? state.localBackdropEvents.events : undefined;
        const events = append(current, []);
        return events ? { localBackdropEvents: { workId, events } } : {};
      });
    }
    if (!sameTarget()) return;
    set({
      chatMode: true,
      leftViewMode: 'story',
      activeBoardId: null,
      pendingBackdrop: null,
      ...(record.locationId ? { worldLocationId: record.locationId } : {}),
      notice: item ? '舞台の背景に反映しました（メッセージは送信していません）。' : '台本の背景に戻しました。',
    });
    void get().refreshEngineUi();
  },

  saveWorldManifest: async (manifest, targetWorkId, opts) => {
    const workId = targetWorkId ?? get().activeCartridge?.id;
    if (!workId) throw Error('作品が開かれていません。');
    const engineIncluded = !!opts && Object.hasOwn(opts, 'engineDraft');
    if (engineIncluded && opts?.engineDraft && !sanitizeByobuEngineManifest(opts.engineDraft)) {
      throw Error('Lua スクリプトが空か、上限（512KB）を超えているため保存できませんでした。');
    }
    let mergeConflicts: WorldMergeConflict[] = [];
    let finalWorld: ByobuWorldManifest = sanitizeWorldManifest(null);
    let worldMergedLatest = false;
    let finalEngine: ByobuEngineManifest | null = null;
    let engineMergedLatest = false;
    let engineTouched = false;
    await enqueueWorkMetaSave(async () => {
      mergeConflicts = [];
      let updatedRecord: CartridgeRecord | undefined;
      await db.transaction('rw', db.cartridges, async () => {
        const fresh = await freshWork(workId);
        if (!fresh) throw Error('保存対象の作品が見つかりません（削除された可能性があります）。');
        const freshExt = fresh.card.data.extensions ?? {};
        const cast = freshExt.byobu?.cast;
        const rawFreshArchive = (freshExt as any)[CAST_ARCHIVE_EXTENSION_KEY];

        // Archive orphan memos, then merge by id against everything stored. The
        // 64-memo limit applies to the result, so a legacy work with more memos
        // can be repaired by emptying the excess in the editor.
        const plan = planWorldSave({
          storedWorld: freshExt.byobuWorld,
          rawArchive: rawFreshArchive,
          cast,
          draft: manifest,
          ...(opts?.base !== undefined ? { base: opts.base } : {}),
        });
        if (!plan.ok) {
          mergeConflicts = plan.conflicts;
          return;
        }
        finalWorld = plan.world;
        worldMergedLatest = plan.mergedLatest;
        const finalArchive = plan.archive;
        const nextExt: Record<string, unknown> = {
          ...freshExt,
          byobuWorld: finalWorld as any,
        };
        if (finalArchive.length > 0 || rawFreshArchive !== undefined) {
          nextExt[CAST_ARCHIVE_EXTENSION_KEY] = finalArchive;
        }
        if (engineIncluded) {
          const latestEngine = sanitizeByobuEngineManifest(nextExt.byobuEngine);
          const mergedEngine = mergeEngineManifests(
            opts?.engineBase ?? null,
            latestEngine,
            opts?.engineDraft ?? null,
          );
          if (!mergedEngine.ok) {
            mergeConflicts = mergedEngine.conflicts;
            return;
          }
          finalEngine = mergedEngine.engine;
          engineMergedLatest = mergedEngine.mergedLatest;
          engineTouched = JSON.stringify(latestEngine) !== JSON.stringify(mergedEngine.engine);
          if (mergedEngine.engine) nextExt.byobuEngine = mergedEngine.engine;
          else delete nextExt.byobuEngine;
        }
        const nextCard = {
          ...fresh.card,
          data: {
            ...fresh.card.data,
            extensions: nextExt as any,
          },
        };
        const nextRecord: CartridgeRecord = { ...fresh, card: nextCard };
        await db.cartridges.put(nextRecord);
        updatedRecord = nextRecord;
      });
      if (mergeConflicts.length > 0) return;
      if (!updatedRecord) throw Error('世界設定の保存を完了できませんでした。');
      const finalRecord = updatedRecord;
      if (engineIncluded && engineTouched) {
        byobuEngineClient.dispose();
        const nextConsentStatus: 'none' | 'prompt' | 'granted' | 'denied' = finalEngine
          ? getEngineConsentState(workId, hashLuaSource(finalEngine.lua))
          : 'none';
        set((state) => ({
          cartridges: state.cartridges.map((c) => (c.id === workId ? finalRecord : c)),
          ...(state.activeCartridge?.id === workId
            ? {
                activeCartridge: finalRecord,
                engineConsentStatus: nextConsentStatus,
                engineUi: null,
                engineImage: null,
                engineError: null,
              }
            : {}),
        }));
        if (get().activeCartridge?.id === workId && nextConsentStatus === 'granted') {
          void get().refreshEngineUi();
        }
      } else {
        set((state) => ({
          cartridges: state.cartridges.map((c) => (c.id === workId ? finalRecord : c)),
          ...(state.activeCartridge?.id === workId ? { activeCartridge: finalRecord } : {}),
        }));
      }
    });
    if (mergeConflicts.length > 0) return { ok: false, conflicts: mergeConflicts };
    return {
      ok: true,
      manifest: finalWorld,
      mergedLatest: worldMergedLatest,
      ...(engineIncluded ? { engine: finalEngine, engineMergedLatest } : {}),
    };
  },

  saveEpisode: async (place, id, make, opts = {}) => {
    const work = opts.work ?? get().activeCartridge;
    if (!work) throw Error('作品が開かれていません。');
    const workId = work.id, { voices = [], from = place } = opts;
    const files = voices.map(({ name, data }) => {
      const mime = audioMimeFromBytes(new Uint8Array(data.slice(0, 512)));
      if (!mime) throw Error('採用した音声を読み取れないため、保存できませんでした。');
      return { cartridgeId: workId, name, mime, blob: new Blob([data], { type: mime }) };
    });
    await enqueueWorkMetaSave(async () => {
      let record: CartridgeRecord | undefined, memories: SessionRecord[] = [], sounds = false, elsewhere = '';
      try {
        await withMeta((moved) => db.transaction('rw', [db.cartridges, db.assets, db.assetTrash, db.sessions, db.lineTrash], async () => {
          const fresh = await freshWork(workId);
          if (!fresh || get().activeCartridge?.id !== workId) throw Error('作品が切り替わったため保存を中止しました。');
          const row = (await db.sessions.where('cartridgeId').equals(workId).toArray()).find((s) => s.kind === 'memory' && s.episode?.id === id);
          const before = (from === 'work' ? workEpisodes(fresh.card).find((e) => e.id === id) : row?.episode) ?? null;
          // Another tab may have moved it, deleted it, or written something else in it. Then nothing is done, and only the list is read anew.
          const moving = place !== from, beside = moving ? place : place === 'work' ? 'own' : 'work';
          const there = beside === 'work' ? workEpisodes(fresh.card).some((e) => e.id === id) : !!row;
          const missing = !before && (moving || !!opts.seen || !!opts.edit), other = !!before && !!opts.seen && !sameEpisode(before, opts.seen);
          if (other || missing || (moving && there)) {
            elsewhere = other ? '確認している間に、ほかの画面でこの思い出が変更されました。新しい内容を確かめて、もう一度操作してください。' : before ? '同じ思い出がすでに移した先にあります。' : there ? 'この思い出は、ほかの画面ですでに移されています。' : 'この思い出は、ほかの画面で削除されています。';
            memories = (await db.sessions.where('cartridgeId').equals(workId).toArray()).filter((s) => s.kind === 'memory');
            record = fresh;
            return;
          }
          const next = make(before ? structuredClone(before) : null);
          let card = from === 'work' || place === 'work' ? withEpisode(fresh.card, id, place === 'work' ? next : null) : fresh.card;
          if (place === 'own' && next) {
            await db.sessions.put({ ...row, id: row?.id ?? uuid(), cartridgeId: workId, kind: 'memory', title: next.title, updatedAt: row?.updatedAt ?? next.createdAt, fmIndex: 0, messages: row?.messages ?? [], scriptstate: row?.scriptstate ?? {}, episode: next });
          } else if (row && (from === 'own' || place === 'own')) await db.sessions.delete(row.id);
          let assetCount = fresh.assetCount;
          if (files.length) {
            if (assetCount + files.length > 3000) throw Error('この作品の素材数が上限（3000件）に達しています。');
            await startMaterials(workId, files.map((f) => f.name), moved);
            await db.assets.bulkAdd(files);
            assetCount += files.length;
            sounds = true;
          }
          const sessions = await db.sessions.where('cartridgeId').equals(workId).toArray();
          memories = sessions.filter((s) => s.kind === 'memory');
          // The sounds that were made for it go with it, unless something else has come to use them.
          const gone = before ? episodeVoices(before).filter((name) => name.startsWith(EPISODE_VOICE)) : [];
          if (gone.length) {
            const archivedLines = await db.lineTrash.where('owner').equals(workId).toArray();
            for (const name of gone) if (canDeleteAsset(card, name, { scenes: fresh.sceneManifest, sessions, archivedLines }).ok && await db.assets.get([workId, name])) { await db.assets.delete([workId, name]); assetCount -= 1; sounds = true; }
          }
          if (card !== fresh.card || assetCount !== fresh.assetCount) await db.cartridges.put(record = { ...fresh, card, assetCount });
        }));
      } catch (e) { throw scriptSaveError(e); }
      if (sounds || elsewhere) await assetResolver.refresh(workId);
      const saved = record;
      set((state) => ({
        ...(state.activeCartridge?.id === workId ? { memories } : {}),
        ...(saved ? {
          cartridges: state.cartridges.map((c) => (c.id === workId ? saved : c)),
          // Another object in its place: whoever reads the script stays on the same line.
          ...(state.activeCartridge?.id === workId ? { activeCartridge: saved, ...(state.stagePosition?.owner === state.activeCartridge ? { stagePosition: { owner: saved, index: state.stagePosition.index } } : {}) } : {}),
        } : {}),
      }));
      if (elsewhere) throw Error(elsewhere);
    });
  },

  saveEngineManifest: async (manifest, targetWorkId, baseEngine) => {
    const workId = targetWorkId ?? get().activeCartridge?.id;
    if (!workId) throw Error('作品が開かれていません。');
    const clean = manifest ? sanitizeByobuEngineManifest(manifest) : null;
    if (manifest && !clean) {
      throw Error('Lua スクリプトが空か、上限（512KB）を超えています。');
    }
    let mergeConflicts: WorldMergeConflict[] = [];
    let finalEngine: ByobuEngineManifest | null = clean;
    let engineMergedLatest = false;
    await enqueueWorkMetaSave(async () => {
      mergeConflicts = [];
      let updatedRecord: CartridgeRecord | undefined;
      await db.transaction('rw', db.cartridges, async () => {
        const fresh = await freshWork(workId);
        if (!fresh) throw Error('保存対象の作品が見つかりません（削除された可能性があります）。');
        let engineToWrite = clean;
        if (baseEngine !== undefined) {
          const latestEngine = sanitizeByobuEngineManifest(fresh.card.data.extensions?.byobuEngine);
          const merged = mergeEngineManifests(baseEngine, latestEngine, clean);
          if (!merged.ok) {
            mergeConflicts = merged.conflicts;
            return;
          }
          engineToWrite = merged.engine;
          engineMergedLatest = merged.mergedLatest;
        }
        finalEngine = engineToWrite;
        const nextExt: Record<string, unknown> = { ...(fresh.card.data.extensions ?? {}) };
        if (engineToWrite) nextExt.byobuEngine = engineToWrite;
        else delete nextExt.byobuEngine;
        const nextCard = {
          ...fresh.card,
          data: {
            ...fresh.card.data,
            extensions: nextExt as any,
          },
        };
        const nextRecord: CartridgeRecord = { ...fresh, card: nextCard };
        await db.cartridges.put(nextRecord);
        updatedRecord = nextRecord;
      });
      if (mergeConflicts.length > 0) return;
      if (!updatedRecord) throw Error('エンジン設定の保存を完了できませんでした。');
      const finalRecord = updatedRecord;
      byobuEngineClient.dispose();
      const nextConsentStatus: 'none' | 'prompt' | 'granted' | 'denied' = finalEngine
        ? getEngineConsentState(workId, hashLuaSource(finalEngine.lua))
        : 'none';
      set((state) => ({
        cartridges: state.cartridges.map((c) => (c.id === workId ? finalRecord : c)),
        ...(state.activeCartridge?.id === workId
          ? {
              activeCartridge: finalRecord,
              engineConsentStatus: nextConsentStatus,
              engineUi: null,
              engineImage: null,
              engineError: null,
            }
          : {}),
      }));
      if (get().activeCartridge?.id === workId && nextConsentStatus === 'granted') {
        void get().refreshEngineUi();
      }
    });
    if (mergeConflicts.length > 0) return { ok: false, conflicts: mergeConflicts };
    return { ok: true, engine: finalEngine, mergedLatest: engineMergedLatest };
  },
}));

export { getEffectiveCropX };

// The announced change belongs to the draft of one open chat. Leaving that chat,
// closing the chat view or switching works withdraws it, whichever way it happens.
useViewerStore.subscribe((state, before) => {
  const was = before.activeSession?.messages.at(-1), now = state.activeSession?.messages.at(-1);
  if (before.activeCartridge?.id !== state.activeCartridge?.id || before.activeSession?.id !== state.activeSession?.id ||
      (before.chatMode && !state.chatMode) || was?.id !== now?.id || was?.data !== now?.data || was?.activeSwipe !== now?.activeSwipe) motionTargetEpoch++;
  if ((before.chatMode && !state.chatMode) || before.activeCartridge?.id !== state.activeCartridge?.id) chatCloses++;
  if (state.pendingBackdrop && (!state.chatMode || !currentPendingBackdrop(state))) {
    useViewerStore.setState({ pendingBackdrop: null });
  }
});

/**
 * Change the open chat from what is stored, not from what is on screen: another tab
 * may have gone on with it. A plan that returns a chat with another id adds that one.
 */
function changeOpenChat(
  msgIndex: number,
  /** Null when it is not to be changed after all. */
  plan: (session: SessionRecord, index: number, titles: string[]) => SessionRecord | null,
  /** The AI is asked right afterwards. */
  asking = false,
): Promise<boolean> {
  const { activeCartridge, activeSession, chatGenerating } = useViewerStore.getState();
  const picked = activeSession?.messages[msgIndex];
  if (!activeCartridge || !activeSession || !picked || chatGenerating) return Promise.resolve(false);
  // Taken before this change counts among them.
  const before = asking ? changesDone() : null;
  return changing(changeChat(activeCartridge, activeSession, picked, msgIndex, plan, asking, before)).then((made) => !!made);
}

async function changeChat(
  cart: CartridgeRecord,
  asked: SessionRecord,
  picked: ChatMessage,
  msgIndex: number,
  plan: Parameters<typeof changeOpenChat>[1],
  asking: boolean,
  before: Promise<boolean> | null,
): Promise<boolean | null> {
  const { getState: get, setState: set } = useViewerStore;
  // A summary being written speaks of messages that may be gone in a moment.
  stopActiveMemorySummarization();
  // A memo still being typed is kept, even if its chat gets shorter.
  if (!(await (asking ? savePromptSettings() : savePromptEdits([memoryOwner(asked.id)])))) {
    if (get().activeSession?.id === asked.id) set({ error: asking ? PROMPT_UNSAVED : MEMO_UNSAVED });
    return null;
  }
  // Nothing is thrown away for an answer to a chat that is not what the reader takes it for.
  if (before && !(await before)) {
    if (get().activeSession?.id === asked.id) set({ error: changeFailed().message });
    return null;
  }
  await messageSaving;
  // Once asked for it is done, even if a message is sent meanwhile: that one waits.
  return withChat(async () => {
    // What this tab itself has just changed is on screen by now.
    const open = get().activeSession;
    const shown = open?.id === asked.id ? open : asked;
    const place = picked.id ? shown.messages.findIndex((m) => m.id === picked.id) : msgIndex;
    if (place < 0 || (!picked.id && shown.messages[place]?.data !== picked.data)) return false;
    let next: SessionRecord | undefined;
    try {
      await db.transaction('rw', [db.cartridges, db.sessions], async () => {
        if (!(await db.cartridges.get(cart.id))) throw Error('作品が見つかりません。');
        const all = await db.sessions.where('cartridgeId').equals(cart.id).toArray();
        const stored = all.find((s) => s.id === shown.id);
        if (!stored) throw Error(CHAT_GONE);
        if (!sameConversation(shown.messages, stored.messages)) throw Error(CHAT_CHANGED);
        // Before anything is thrown away for an answer: it would be written from another script than the one on screen.
        if (asking && unseenScript(shown.scriptContext, stored.scriptContext)) {
          showStoredScript(stored);
          throw Error(SCRIPT_CHANGED);
        }
        const session = { ...stored, messages: withMessageIds(stored.messages) };
        const wanted = plan(session, place, all.map((s) => s.title));
        if (!wanted) return;
        const planned: SessionRecord = { ...wanted, updatedAt: Date.now() };
        await db.sessions.put(planned);
        next = planned;
      });
    } catch (e) {
      if (get().activeSession?.id === shown.id) set({ error: e instanceof Error ? e.message : 'チャットを更新できませんでした。' });
      return null;
    }
    if (!next) return false;
    const saved = next;
    const sessions = await readChats(cart.id);
    if (get().activeCartridge?.id !== cart.id) return true;
    set({ sessions });
    if (get().activeSession?.id !== saved.id) return true;
    const world = replaySessionWorld(get().activeCartridge?.card.data.extensions?.byobuWorld, saved);
    set({
      activeSession: saved,
      chatStageSnapshot: latestStageSnapshot(saved),
      worldAxesState: world.axes,
      worldManualAxes: {},
      worldAxesPreview: {},
      worldLocationId: world.location,
      worldFlags: world.flags,
      worldStatusOverrides: world.stats,
      worldMotions: world.motions,
      error: null,
    });
    void get().refreshEngineUi();
    return true;
  }, asked.id);
}

function assertStructureReady(label: string): void {
  if (useScriptNav.getState().dirty) {
    throw Error(`未保存の本文があるため${label}できません。先に保存するか変更を破棄してください。`);
  }
  if (useDirectionNav.getState().nav) {
    throw Error(`演出編集を閉じてから${label}してください。`);
  }
  if (useViewerStore.getState().castTurn) {
    throw Error(`再生中は${label}できません。停止してから操作してください。`);
  }
  if (ttsClient.loadingAudio || ttsClient.generating || ttsClient.editingTake) {
    throw Error(`音声の準備中は${label}できません。完了を待ってから操作してください。`);
  }
}

/** Live-only audio state on the line being split cannot be remapped; refuse it before any DB write. */
function liveDramatizeTargetAudioIssue(index: number): string | null {
  const unsafe = '音声テイクが残っている行は分割できません。先に音声を解除してください。';
  if (ttsClient.takes.some((take) => take.line === index)) return unsafe;
  if (ttsClient.getChoiceId(index) !== undefined) return unsafe;
  if (ttsClient.getDetachedChoice(index) !== undefined) return unsafe;
  if (ttsClient.isStaleLine(index)) return unsafe;
  return null;
}

function captureStructureCursorState(): StructureCursorState {
  const st = useViewerStore.getState();
  const sn = useScriptNav.getState();
  const snd = useSoundNav.getState();
  return {
    stageIndex: st.stagePosition ? st.stagePosition.index : null,
    scriptIndex: sn.index,
    takeLine: sn.takeLine,
    soundLine: snd.line,
    soundPreview: snd.preview ? { ...snd.preview } : null,
  };
}

function applyStructureCursorSnapshot(cursor: StructureCursorState, record: CartridgeRecord, lineCount: number): void {
  const max = Math.max(0, lineCount - 1);
  const clamp = (value: number) => Math.max(0, Math.min(Math.floor(value), max));
  useViewerStore.setState((state) => {
    if (!state.stagePosition || cursor.stageIndex === null) return {};
    return {
      stagePosition: {
        ...state.stagePosition,
        owner: record,
        index: clamp(cursor.stageIndex),
      },
    };
  });
  useScriptNav.setState(() => ({
    index: clamp(cursor.scriptIndex),
    takeLine: cursor.takeLine === null ? null : clamp(cursor.takeLine),
  }));
  useSoundNav.setState({
    line: cursor.soundLine === null ? null : clamp(cursor.soundLine),
    preview: cursor.soundPreview ? { ...cursor.soundPreview, line: clamp(cursor.soundPreview.line) } : null,
  });
}

async function applyStructureHistoryStep(direction: 'undo' | 'redo'): Promise<void> {
  const label = direction === 'undo' ? '取り消し' : 'やり直し';
  const work = useViewerStore.getState().activeCartridge;
  if (!work) throw Error('作品が開かれていません。');
  const workId = work.id;
  assertStructureReady(label);
  const entry = direction === 'undo' ? structureHistory.peekUndo() : structureHistory.peekRedo();
  if (!entry || entry.workId !== workId) {
    invalidateStructureHistory();
    throw Error(direction === 'undo' ? '取り消せる構造変更がありません。' : 'やり直せる構造変更がありません。');
  }
  const fromScript = direction === 'undo' ? entry.afterScript : entry.beforeScript;
  const targetScript = direction === 'undo' ? entry.beforeScript : entry.afterScript;
  const fromRows = direction === 'undo' ? entry.afterRows : entry.beforeRows;
  const targetRows = direction === 'undo' ? entry.beforeRows : entry.afterRows;
  const fromLive = direction === 'undo' ? entry.afterLive : entry.beforeLive;
  const targetLive = direction === 'undo' ? entry.beforeLive : entry.afterLive;
  const targetCursor = direction === 'undo' ? entry.beforeCursor : entry.afterCursor;
  const ownerMatch = ttsClient.ownerId() === workId;
  const lineCount = Array.isArray(fromScript?.lines) ? fromScript.lines.length : 0;
  const targetLineCount = Array.isArray(targetScript?.lines) ? targetScript.lines.length : 0;
  const isDeleteEntry = entry.trashIndex !== undefined && entry.trashIndex !== null && Number.isInteger(entry.trashIndex);
  const deleteIndex = isDeleteEntry ? entry.trashIndex as number : -1;

  const liveSnapshot = () => snapshotStructureAudio(
    ttsClient as unknown as Parameters<typeof snapshotStructureAudio>[0],
  );

  if (!sameValue(work.card.data.extensions?.byobu, fromScript)) {
    invalidateStructureHistory();
    throw Error(`ほかの操作で台本が変更されたため${label}できません。台本を読み込み直してください。`);
  }
  if (ownerMatch && !sameStructureAudioSnapshot(liveSnapshot(), fromLive)) {
    invalidateStructureHistory();
    throw Error(`ほかの操作で音声が変更されたため${label}できません。台本を読み込み直してください。`);
  }

  const baseSnapshot = structuredClone(work.card);
  let updatedRecord: CartridgeRecord | undefined;
  let newTrashId: string | null | undefined;
  try {
    // db.assets/db.assetTrash are needed when undo restores an archived line
    // whose references are resolved inside restoreDeletedLine.
    await db.transaction('rw', [db.cartridges, db.audio, db.lineTrash, db.lineTrashAudio, db.assets, db.assetTrash], async () => {
      const fresh = await freshWork(workId);
      if (!fresh) throw Error('作品が見つかりません。');
      const current = useViewerStore.getState().activeCartridge;
      if (!current || current.id !== workId) throw Error(`作品が切り替わったため${label}を中止しました。`);
      if (!sameValue(fresh.card, baseSnapshot) || !sameValue(current.card, baseSnapshot)) {
        throw Error('ほかの保存で作品が更新されています。台本を読み込み直してください。');
      }
      if (!sameValue(fresh.card.data.extensions?.byobu, fromScript)) {
        throw Error(`ほかの操作で台本が変更されています。台本を読み込み直してください。`);
      }
      const rows = await db.audio.where('owner').equals(workId).toArray();
      validateStructureAudioRows(rows, lineCount);
      const structuralNow = pickStructureRows(rows);
      if (!structureRowsEqual(structuralNow, fromRows)) {
        throw Error('音声情報がほかの画面で更新されています。台本を読み込み直してください。');
      }
      // Taken back, the picture and the sounds stayed among the materials, from where they may have been deleted.
      if (direction === 'redo') for (const name of entry.sceneAssets ?? []) if (!(await db.assets.get([workId, name]))) throw Error(t('素材「{0}」が削除されているため、やり直せません。', [name]));
      let createdTrashId: string | undefined;

      if (direction === 'undo' && isDeleteEntry && entry.trashId) {
        const trashRecord = await db.lineTrash.get(entry.trashId);
        if (!trashRecord || trashRecord.owner !== workId) {
          throw Error('削除した行のごみ箱が見つからないため取り消せません。台本を読み込み直してください。');
        }
        // Consume and validate the durable archive inside the same transaction;
        // the exact pre-delete script/rows below come from the history snapshot.
        const restored = await restoreDeletedLine(workId, entry.trashId, fromScript, deleteIndex, rows, 'undo');
        if (!restored?.script || !Array.isArray(restored.script.lines) || !Array.isArray(restored.audioRows)) {
          throw Error('削除した行のごみ箱を復元できませんでした。');
        }
        const issue = scriptEditIssue(restored.script);
        if (issue) throw Error(issue);
        validateStructureAudioRows(restored.audioRows as StructureAudioRow[], restored.script.lines.length);
        newTrashId = null;
      } else if (direction === 'redo' && isDeleteEntry) {
        createdTrashId = await archiveDeletedLine(workId, fromScript, deleteIndex, rows, entry.trashOp);
        newTrashId = createdTrashId;
      }

      const replacePlan = planReplaceStructureRows(rows, targetRows, workId);
      if (replacePlan.deletes.length) {
        await db.audio.bulkDelete(replacePlan.deletes.map((key): [string, string] => [workId, key]));
      }
      if (replacePlan.puts.length) await db.audio.bulkPut(replacePlan.puts);
      const nextCard = {
        ...fresh.card,
        data: {
          ...fresh.card.data,
          extensions: {
            ...(fresh.card.data.extensions ?? {}),
            byobu: structuredClone(targetScript),
          },
        },
      };
      const nextRecord: CartridgeRecord = { ...fresh, card: nextCard };
      const stillCurrent = useViewerStore.getState().activeCartridge;
      if (!stillCurrent || stillCurrent.id !== workId || !sameValue(stillCurrent.card, baseSnapshot)) {
        throw Error(`作品が切り替わったか、ほかの保存で更新されたため${label}を中止しました。`);
      }
      await db.cartridges.put(nextRecord);
      updatedRecord = nextRecord;
    });
  } catch (e) {
    if (isStructureConflictError(e)) invalidateStructureHistoryFor(workId);
    throw scriptSaveError(e);
  }
  if (!updatedRecord) throw Error(`構造の${label}を保存できませんでした。`);
  const finalRecord = updatedRecord;
  // DB commit is the operation boundary. Apply live audio/cursor/history
  // best-effort; never write a compensating rollback to the database (D1).
  if (ttsClient.ownerId() === workId) {
    try {
      ttsClient.restoreLineState(targetLive as unknown as Parameters<typeof ttsClient.restoreLineState>[0]);
      ttsClient.stopPlaybackOnly();
    } catch { /* memory only; committed DB stays authoritative */ }
  }
  useViewerStore.setState((state) => {
    const cartridges = state.cartridges.map((c) => (c.id === workId ? finalRecord : c));
    if (state.activeCartridge?.id !== workId) return { cartridges };
    let stagePosition = state.stagePosition;
    if (stagePosition && (stagePosition.owner === work || (stagePosition.owner as any)?.id === workId)) {
      stagePosition = { ...stagePosition, owner: finalRecord };
    }
    return {
      cartridges,
      activeCartridge: finalRecord,
      nativeStage: isLegacyFufSession(state.activeSession) ? null : (nativeVars(targetScript) ?? state.nativeStage),
      stagePosition,
    };
  });
  if (useViewerStore.getState().activeCartridge?.id !== workId) return;
  applyStructureCursorSnapshot(targetCursor, finalRecord, targetLineCount);
  if (direction === 'undo') structureHistory.commitUndo();
  else structureHistory.commitRedo();
  if (isDeleteEntry) {
    if (direction === 'undo') entry.trashId = null;
    else if (typeof newTrashId === 'string') entry.trashId = newTrashId;
  }
  refreshStructureHistoryFlags();
}

// A visible variant owns both an in-flight voice and subsequent lines in its sequence.
// Only retire the foreground read when its *own* reply/variant leaves the current view.
useViewerStore.subscribe((state, prev) => {
  const next = state.activeSession, old = prev.activeSession;
  if (old === next && state.activeCartridge?.id === prev.activeCartridge?.id) return;
  const key = useChatVoice.getState().now?.key;
  if (!key) return;
  if (!old || !next || old.id !== next.id || state.activeCartridge?.id !== prev.activeCartridge?.id) {
    stopChatVoice();
    return;
  }
  const owns = (m: ChatMessage, i: number) => m.role === 'char' && chatVoiceKey(m, i) === key;
  const before = old.messages.find(owns);
  const after = next.messages.find(owns);
  if (!after || (before && before.data !== after.data)) stopChatVoice();
});

let structureHistoryWorkId: string | null = null;
useViewerStore.subscribe((state) => {
  const id = state.activeCartridge?.id ?? null;
  if (id !== structureHistoryWorkId) {
    structureHistoryWorkId = id;
    invalidateStructureHistory();
    useViewerStore.setState({ memories: readMemories.workId === id ? readMemories.rows : [] });
  }
});
structureHistoryWorkId = useViewerStore.getState().activeCartridge?.id ?? null;

/**
 * Chats made or deleted in another tab. Only the list follows; the chat on screen stays as it is, and
 * is compared with what is stored before anything is sent. The names are enough to see a difference.
 */
let chatsLooked: ReturnType<typeof setTimeout> | undefined;
/** The memories of the work as they are stored now. Nothing else of it is read. */
async function readWorkMemories(workId: string): Promise<void> {
  // In its turn: what this tab is saving just now is not taken back by what was read before.
  await enqueueWorkMetaSave(async () => {
    const stored = await db.cartridges.get(workId), open = useViewerStore.getState().activeCartridge;
    if (!stored || open?.id !== workId || stored.workFileInstance !== open.workFileInstance) return;
    const { byobuEpisodes: theirs } = stored.card.data.extensions ?? {}, { byobuEpisodes: ours, ...rest } = open.card.data.extensions ?? {};
    if (JSON.stringify(theirs) === JSON.stringify(ours)) return;
    const next = { ...open, card: { ...open.card, data: { ...open.card.data, extensions: { ...rest, ...(theirs === undefined ? {} : { byobuEpisodes: theirs }) } } } } as CartridgeRecord;
    useViewerStore.setState((state) => ({
      activeCartridge: next, cartridges: state.cartridges.map((c) => (c.id === workId ? next : c)),
      ...(state.stagePosition?.owner === open ? { stagePosition: { owner: next, index: state.stagePosition.index } } : {}),
    }));
  });
}
let workLooked = false, looksLater = false;
function lookForChats(): void {
  clearTimeout(chatsLooked);
  chatsLooked = setTimeout(async () => {
    const { activeCartridge, loading, chatGenerating, castTurn } = useViewerStore.getState();
    if (!activeCartridge || loading || document.hidden) return;
    // A work that becomes another object stops what is being played.
    if (chatGenerating || castTurn) { looksLater = true; return; }
    try {
      const ids = await db.sessions.where('cartridgeId').equals(activeCartridge.id).primaryKeys();
      const { sessions, memories, activeCartridge: still } = useViewerStore.getState(), known = new Set([...sessions, ...memories].map((s) => s.id));
      if (still?.id === activeCartridge.id && (ids.length !== known.size || ids.some((id) => !known.has(id)))) {
        // First where it has gone, and then that it is no longer here: a form that is open for it would close in between.
        if (memories.some((m) => !ids.includes(m.id))) { workLooked = false; await readWorkMemories(activeCartridge.id); }
        await readChats(activeCartridge.id);
      } else if (memories.length) {
        const stored = await db.sessions.bulkGet(memories.map((m) => m.id)), now = new Map(stored.flatMap((s) => (s ? [[s.id, s] as const] : [])));
        if (memories.some((m) => now.has(m.id) && !sameEpisode(now.get(m.id)!.episode, m.episode)) && useViewerStore.getState().memories === memories) {
          useViewerStore.setState({ memories: memories.map((m) => now.get(m.id) ?? m) });
        }
      }
      if (workLooked) { workLooked = false; await readWorkMemories(activeCartridge.id); }
    } catch { /* the next change is another chance */ }
  }, 400);
}
if (typeof document !== 'undefined') {
  Dexie.on('storagemutated', (parts) => {
    const of = (table: string) => Object.keys(parts).some((k) => k.startsWith(`idb://${db.name}/${table}/`));
    if (of('cartridges')) workLooked = true;
    if (workLooked || of('sessions')) lookForChats();
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) lookForChats(); });
  useViewerStore.subscribe((now) => { if (looksLater && !now.chatGenerating && !now.castTurn) { looksLater = false; lookForChats(); } });
}

settled(shared.llm, 'llmConfig'); settled(shared.persona, 'personaState'); settled(shared.lore, 'globalLorebook'); settled(shared.regex, 'globalRegex'); settled(shared.memory, 'memoryConfig'); settled(shared.typography, 'typography');
readLlmConfigBy(() => shared.llm.current());
// What a tab could not store before it was closed.
takeLeft(true);

if (typeof window !== 'undefined') {
  window.addEventListener('byobu-settings-delayed', () => useViewerStore.setState({
    notice: 'ほかのタブの設定の保存を待っています。長く続くときは、ほかの屏風のタブを閉じてください。',
  }));
}

const SHELF_GONE = 'この作品は、ほかの画面ですでに削除されています。作品棚を新しくしました。';
const SHELF_MOVED = 'この作品はほかの画面で復元されたため、削除しませんでした。作品棚を新しくしたので、確かめてからもう一度操作してください。';
async function readShelf(): Promise<void> {
  try { useViewerStore.setState({ cartridges: await db.cartridges.orderBy('importedAt').reverse().toArray() }); } catch { /* as it was */ }
}
// The one that is open, whatever the shelf says; and what was not written is always told, also where nobody waits for it.
showsWorks((id) => { const { activeCartridge: open, cartridges } = useViewerStore.getState(); return open?.id === id ? open : cartridges.find((c) => c.id === id); },
  (error) => { setTimeout(() => useViewerStore.setState({ error: error.message }), 0); });
