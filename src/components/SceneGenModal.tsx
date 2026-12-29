import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { db } from '../db/database';
import { useViewerStore } from '../store/useViewerStore';
import { asItIs, useKept } from '../store/studioDraft';
import { openScript, useScriptNav } from '../store/scriptNav';
import { getSecret, hasEncryptedVault, isVaultUnlocked } from '../core/secretVault';
import { sendChatCompletion } from '../core/llmClient';
import { sfxGenSetting } from '../core/studioSettings';
import { sfxGenSecretId } from '../core/sfxGenConfig';
import { bytesToValidatedAudioBlob, generateSfx } from '../core/sfxGenClient';
import { scenePersonaState, PERSONA_STORAGE_KEY, resolveUserIdentity, type PersonaState } from '../core/persona';
import { sanitizePreset, sceneLlmConfig, LLM_CONFIG_STORAGE_KEY } from '../core/llmConfig';
import { sameValue } from '../core/scriptPersist';
import { clampChars, clampSeconds, hasOwnSlots, hasOwnSystem, linesBefore, MAX_SCENE_ROWS, ownPrompt, parseSceneDraft, quotesApart, SCENE_CHARS, sceneMessages, sceneTokens, soundSlug, type SceneLength, type SceneRow, type SceneSound } from '../core/sceneFromImage';
import { inTurn, readRawSetting, settingsKept, settleLeft, settingsWipeGeneration } from '../core/browserLocalStorage';
import { SETTING_CHANGED } from './useSharedSetting';
import { pictureForModel } from '../core/pictureForModel';
import { cueAt } from '../core/curtain';
import { imageMimeFromBytes } from '../core/assetTrashModel';
import { availableSpeakerGroups } from '../core/structurePlan';
import { uuid } from '../core/stable';
import { t, useLanguage } from '../i18n/runtime';
import { FloatingPane } from './FloatingPane';
import { AssetChooser } from './RightPane/AssetChooser';
import './llmSettings.css';
import './sceneGen.css';

/** `name`: when it is one of the work's own materials. */
export type ScenePicture = { blob: Blob; name?: string; label: string };
const PRESET = 'byobu:scene-image-preset', OWN = 'byobu:scene-own-prompt', SLOTS = 'byobu:scene-own-slots';
// A pagehide can hand unfinished actions to another tab in any storage-key order.
// One intent per option and connection: do not hand over intermediate grants.
const queuedChoices = new Map<string, { current: boolean }>();
const EXT: Record<string, string> = { 'audio/wav': 'wav', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/flac': 'flac', 'audio/aac': 'aac', 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif', 'image/jpeg': 'jpg' };
const LANGUAGES: Record<string, string> = { ja: '日本語', en: '英語', 'zh-CN': '簡体字中国語', 'zh-TW': '繁体字中国語', ko: '韓国語' };
const readFault = '保存した共有設定を読み込めないため、送信していません。保存領域が使える状態で設定を読み直してください。';
const remembered = (key: string): string | null => { try { return localStorage.getItem(key) ?? ''; } catch { return null; } };
/** What was chosen for each connection. Before 6.6.8 there was one choice for all; it was made for the one used last. */
const choicesOf = (key: string, last: string): Record<string, string> | null => {
  const raw = remembered(key);
  if (raw === null) return null;
  if (raw === '0' || raw === '1') return last ? { [last]: raw } : null;
  try { const all = JSON.parse(raw); return all && typeof all === 'object' && !Array.isArray(all) ? all : {}; } catch { return {}; }
};
const remember = (key: string, value: string): boolean => { try { localStorage.setItem(key, value); return true; } catch { return false; } };

// Legacy flags belong to the connection used when they were saved. Freeze both
// before changing PRESET; if a write fails, keep its owner rather than migrating
// the remaining opt-in to another connection next time the panel opens.
const pinLegacyChoices = (owner: string): boolean => {
  if (!owner) return false;
  try {
    for (const key of [OWN, SLOTS]) {
      const raw = localStorage.getItem(key);
      if (raw === '0' || raw === '1') localStorage.setItem(key, JSON.stringify({ [owner]: raw }));
    }
    return true;
  } catch { return false; }
};

const useUrl = (blob: Blob | null | undefined): string => {
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!blob) { setUrl(''); return; }
    const made = URL.createObjectURL(blob);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [blob]);
  return url;
};

const Player: React.FC<{ blob: Blob }> = ({ blob }) => {
  const url = useUrl(blob);
  return url ? <audio controls src={url} data-scene-sound-play /> : null;
};

/** Writes a scene from a picture, with sounds, and puts it into the script. */
export const SceneGenModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const lang = useLanguage();
  const work = useViewerStore((s) => s.activeCartridge), llmConfig = useViewerStore((s) => s.llmConfig), stagePosition = useViewerStore((s) => s.stagePosition);
  const { setImageGenOpen, setSfxGenOpen, setSceneGenOpen } = useViewerStore.getState();
  const id = work?.id ?? '', script = work?.card.data.extensions?.byobu;
  const lines = Array.isArray(script?.lines) ? script!.lines : [];

  const [picture, setPicture] = useKept<ScenePicture | null>(id, 'scene.picture', null);
  const pictureTicket = useRef(0);
  const [pictureRead, setPictureRead] = useState<'ready' | 'pending'>('ready');
  const [actors, setActors] = useKept<string[]>(id, 'scene.actors', [], asItIs);
  const [length, setLength] = useKept<SceneLength>(id, 'scene.length', 'usual', asItIs);
  const [chars, setChars] = useKept(id, 'scene.chars', SCENE_CHARS.first, asItIs);
  const [dialogue, setDialogue] = useKept(id, 'scene.dialogue', true, asItIs);
  const [withSounds, setWithSounds] = useKept(id, 'scene.sounds', true, asItIs);
  const [withBefore, setWithBefore] = useKept(id, 'scene.before', true, asItIs);
  const [wish, setWish] = useKept(id, 'scene.wish', '', asItIs);
  const [rows, setRows] = useKept<SceneRow[]>(id, 'scene.rows', [], asItIs);
  const committedRows = useRef(rows);
  useLayoutEffect(() => { committedRows.current = rows; }, [rows]);
  const [previous, setPrevious] = useKept<SceneRow[]>(id, 'scene.previous', []);
  const [made, setMade] = useKept<Record<string, Blob>>(id, 'scene.made', {});
  const [asCg, setAsCg] = useKept(id, 'scene.cg', true, asItIs);
  const [place, setPlace] = useState<{ index: number; lineId?: string }>(() => {
    const at = stagePosition && stagePosition.owner === work ? Math.max(0, stagePosition.index) : lines.length - 1, index = Math.min(at, lines.length - 1);
    return { index, lineId: lines[index]?.lineId };
  });
  const [presetId, setPresetId] = useState(() => remembered(PRESET) ?? '');
  // One that has been deleted since was not the one in use.
  const last = () => {
    const saved = remembered(PRESET);
    if (saved === null) return ''; // Legacy scalar flags cannot be assigned to an unknown owner.
    return [saved, llmConfig.activePresetId].find((id) => llmConfig.presets.some((p) => p.id === id)) ?? llmConfig.presets[0]?.id ?? '';
  };
  const [ownOf, setOwnOf] = useState(() => choicesOf(OWN, last()));
  const [slotsOf, setSlotsOf] = useState(() => choicesOf(SLOTS, last()));
  // Written down at once, for the one they are shown with; the active one may be another tomorrow.
  useLayoutEffect(() => { pinLegacyChoices(last()); }, []);
  // Failed saves do not revoke the persisted choice in other tabs. Never display success.
  const [choiceFaults, setChoiceFaults] = useState<Record<string, boolean>>({});
  // While they cannot be read: to go on with none of the author's prompts, which gives nothing away.
  const [without, setWithout] = useState(false);
  const [configReadFault, setConfigReadFault] = useState(false);
  const canCheckSettings = () => remembered(LLM_CONFIG_STORAGE_KEY) !== null && remembered(PERSONA_STORAGE_KEY) !== null;
  const [written, setWritten] = useState(0);
  const [names, setNames] = useState<string[]>([]);
  const [choosing, setChoosing] = useState(false);
  const [writing, setWriting] = useState(false);
  const [savingChoices, setSavingChoices] = useState(0);
  const savingChoice = savingChoices > 0;
  const [sounding, setSounding] = useState<string[]>([]);
  const [inserting, setInserting] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  const alive = useRef(true), asking = useRef<AbortController | null>(null), making = useRef(new Map<string, AbortController>());
  const url = useUrl(picture?.blob), box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    alive.current = true;
    const all = making.current;
    return () => { alive.current = false; ++pictureTicket.current; asking.current?.abort(); for (const c of all.values()) c.abort(); };
  }, []);
  useEffect(() => {
    let current = true;
    void db.assets.where('cartridgeId').equals(id).toArray().then((all) => { if (current) setNames(all.filter((a) => a.mime.startsWith('image/')).map((a) => a.name).sort()); }).catch(() => {});
    return () => { current = false; };
  }, [id, work?.assetCount]);

  // The line it goes behind, also when others have been added or moved before it.
  const found = place.lineId ? lines.findIndex((l) => l.lineId === place.lineId) : place.index;
  const after = found >= 0 && found < lines.length ? found : -1;
  const offstage = useMemo(() => { try { return new Set(availableSpeakerGroups(script, Math.max(0, after), false).offstage); } catch { return new Set<string>(); } }, [script, after]);

  if (!work) return null;
  const cast = Object.entries(script?.cast ?? {}).filter(([k, a]) => k !== 'narrator' && a && typeof a.name === 'string' && a.name.trim());
  const preset = llmConfig.presets.find((p) => p.id === presetId) ?? llmConfig.presets.find((p) => p.id === llmConfig.activePresetId) ?? llmConfig.presets[0];
  const ownThere = !!preset?.systemPrompt.trim(), slotsThere = hasOwnSlots(preset);
  const own = ownOf?.[preset?.id ?? ''], ownSlots = slotsOf?.[preset?.id ?? ''] === '1';
  const unreadable = configReadFault || ownOf === null || slotsOf === null;
  const retryRead = () => { setWithout(false); setConfigReadFault(!canCheckSettings()); const owner = last(); setOwnOf(choicesOf(OWN, owner)); setSlotsOf(choicesOf(SLOTS, owner)); setError(''); };
  const hasChoiceFault = (unreadable && !without) || [OWN, SLOTS].some((key) => choiceFaults[JSON.stringify([preset?.id, key])]);
  // In turn with the other tabs: written at once, one of two choices made together would be lost.
  const choose = (key: string, set: typeof setOwnOf, on: boolean) => {
    const generation = settingsWipeGeneration(), stored = choicesOf(key, last()), next = stored && { ...stored, [preset.id]: on ? '1' : '0' };
    // Made from what is on screen, which may be on its way still: taken for no change, a permission taken back would stay.
    const seen = (key === OWN ? ownOf : slotsOf)?.[preset.id], shown = stored && (seen === undefined ? stored : { ...stored, [preset.id]: seen });
    // Shown at once; nothing is sent before it is stored.
    if (next) set((all) => ({ ...(all ?? next), [preset.id]: next[preset.id] }));
    const field = JSON.stringify([key, preset.id]), prior = queuedChoices.get(field), ticket = { current: true };
    if (prior) prior.current = false;
    queuedChoices.set(field, ticket);
    setSavingChoices((n) => n + 1);
    void inTurn(() => {
      if (!ticket.current) return;
      // A consent decision made before a full wipe cannot authorize a new setup.
      if (generation === undefined || settingsWipeGeneration() !== generation) {
        set(choicesOf(key, last())); return;
      }
      const current = choicesOf(key, last());
      if (!current) { set(null); return; }
      const all = { ...current, [preset.id]: on ? '1' : '0' }, was = readRawSetting(key);
      const ok = remember(key, JSON.stringify(all)), faultKey = JSON.stringify([preset.id, key]);
      if (ok) settleLeft(key, was);
      set(ok ? all : current);
      setChoiceFaults((faults) => { const next = { ...faults }; if (ok) delete next[faultKey]; else next[faultKey] = true; return next; });
    }, {
      leaving: () => ticket.current && next ? { key, before: JSON.stringify(shown), next: JSON.stringify(next), wipe: generation } : null,
      done: () => { if (queuedChoices.get(field) === ticket) queuedChoices.delete(field); },
      returned: () => { if (ticket.current) set(choicesOf(key, last())); },
    }).finally(() => { if (alive.current) setSavingChoices((n) => n - 1); });
  };
  // Without a choice: only one the author has written, not the one a connection comes with.
  const useSystem = !without && ownOf !== null && ownThere && (own ? own === '1' : hasOwnSystem(preset)), useSlots = !without && slotsThere && ownSlots;
  const ownNow = (persistedPersona: PersonaState | null = null, connection = preset, flags = { system: useSystem, slots: useSlots }, record = work) => {
    const s = useViewerStore.getState();
    const source = record.card.data.extensions?.byobu;
    const names = Object.entries(source?.cast ?? {}).filter(([k, a]) => k !== 'narrator' && a && typeof a.name === 'string' && a.name.trim()).map(([, a]) => a.name);
    return ownPrompt(connection, {
      charName: record.name || names[0] || '', castNames: names.map((name) => name.trim()),
      ...(({ userName, description }) => ({ userName, personaDescription: description }))(resolveUserIdentity(persistedPersona ?? s.personaState, source, s.roleplayActorId)),
      vars: Object.fromEntries(Object.entries(s.getMergedVars()).filter(([, v]) => ['string', 'number', 'boolean'].includes(typeof v)).map(([k, v]) => [k, String(v)])),
    }, flags);
  };
  // Use exactly the macro expansion rendered in the preview, not a later conversation's variables.
  const displayedOwn = ownNow();
  const sfx = sfxGenSetting.current(), sfxPreset = sfx.presets.find((p) => p.id === sfx.activePresetId) ?? sfx.presets[0], outside = sfxPreset.provider === 'external';
  const covered = after >= 0 && after + 1 < lines.length && (cueAt(lines, after)?.end ?? -1) > after;
  const sounds = rows.flatMap((r) => r.sounds), unmade = sounds.filter((s) => !made[s.id]).length, busy = writing || inserting;
  const fail = (e: unknown, words: string) => { if (alive.current) setError(e instanceof Error ? e.message : words); };

  // File decoding and material lookup may finish out of order. Only the latest
  // selection can change the preview or make the image available for sending.
  const readPicture = async (load: () => Promise<ScenePicture>, fromAssets = false) => {
    const ticket = ++pictureTicket.current;
    setPictureRead('pending'); setError('');
    try {
      const selected = await load();
      if (!alive.current || pictureTicket.current !== ticket) return;
      setPicture(selected); setPictureRead('ready');
      if (fromAssets) setChoosing(false);
    } catch {
      if (!alive.current || pictureTicket.current !== ticket) return;
      // The one before is still there, and still shown.
      setPictureRead('ready');
      setError('画像を読み込めませんでした。PNG / JPEG / WebP / AVIF の画像を選んでください。');
    }
  };
  const take = async (file: File | null | undefined) => {
    if (file) await readPicture(async () => { (await createImageBitmap(file)).close(); return { blob: file, label: file.name }; });
  };
  const pick = async (name: string) => {
    await readPicture(async () => {
      const row = await db.assets.get([id, name]);
      if (!row) throw Error('missing');
      (await createImageBitmap(row.blob)).close(); // Confirm that the work material actually decodes before replacing the working selection.
      return { blob: row.blob, name, label: name };
    }, true);
  };

  const write = async () => {
    setError(''); setStatus('');
    if (hasChoiceFault || pictureRead !== 'ready') return;
    if (!picture) { setError('先に画像を選んでください。'); return; }
    if (!preset?.baseUrl) { setError('LLM 接続先が未設定です。LLM 設定から接続先を登録してください。'); return; }
    if (hasEncryptedVault() && !isVaultUnlocked()) { setError('API キー保管庫がロックされています。LLM 設定から解除してください。'); return; }
    asking.current?.abort();
    const going = new AbortController();
    asking.current = going;
    setWriting(true); setWritten(0);
    const maxTokens = sceneTokens(preset.maxTokens, length, chars);
    let shown = 0;
    try {
      const image = await pictureForModel(picture.blob);
      if (going.signal.aborted) return;
      // A peer may revoke sharing or edit/remove its preset while this pane or the decoder is open.
      // Compare only data relevant to this request. Never silently send newer, unreviewed text.
      await settingsKept();
      const fresh = await db.cartridges.get(id);
      if (going.signal.aborted || !alive.current) return;
      const beforeOf = (source: typeof script) => withBefore ? linesBefore(source, after + 1) : '';
      const freshScript = fresh?.card.data.extensions?.byobu;
      // Not one can be read, and the author goes on knowing that: to the connection shown.
      const freshConfig = sceneLlmConfig(), freshPersona = scenePersonaState();
      if (!without && (!freshConfig || !freshPersona)) { setConfigReadFault(true); return; }
      const storedPreset = without && !freshConfig ? preset : freshConfig?.presets.find(p => p.id === preset.id);
      const owner = last(), savedOwn = choicesOf(OWN, owner), savedSlots = choicesOf(SLOTS, owner);
      if (!without && (!savedOwn || !savedSlots)) { setOwnOf(savedOwn); setSlotsOf(savedSlots); return; }
      const ownChoice = savedOwn?.[preset.id];
      const storedUse = without ? { system: false, slots: false } : {
        system: !!storedPreset?.systemPrompt.trim() && (ownChoice ? ownChoice === '1' : hasOwnSystem(storedPreset)),
        slots: hasOwnSlots(storedPreset) && savedSlots?.[preset.id] === '1',
      };
      // Only compare fields that will be passed to the transport, not e.g. a slot label.
      // As it would be stored: a space behind the name of the model is no change.
      const asked = sanitizePreset(preset) ?? preset;
      const transport = (p: typeof preset) => [p.id, p.baseUrl, p.model, p.temperature, p.stream, sceneTokens(p.maxTokens, length, chars)];
      // Reuse the same serialization as the request; unrelated TTS/portrait metadata
      // must not invalidate a scene. The image is identical and need not be duplicated.
      const forScene = (source: typeof script) => sceneMessages({ script: source, actors, length, chars, dialogue, sounds: withSounds, wish, before: beforeOf(source), language: LANGUAGES[lang] ?? LANGUAGES.ja, image: '' });
      if (!fresh || useViewerStore.getState().activeCartridge !== work
        || !sameValue(forScene(freshScript), forScene(script))
        || !storedPreset || !sameValue(transport(storedPreset), transport(asked))
        || storedUse.system !== useSystem || storedUse.slots !== useSlots
        || !sameValue(displayedOwn, ownNow(freshPersona, storedPreset, storedUse, fresh))) {
        throw Error('作品、プロンプト、または共有設定が変更されました。画面を再読込して、送る内容を確認してください。案の文章は残りますが、画像と作った効果音は選び直しになります。');
      }
      const answer = await sendChatCompletion({
        // A scene is longer than many a preset for short replies allows.
        preset: { ...asked, maxTokens }, apiKey: getSecret(preset.id, preset.baseUrl) ?? '', signal: going.signal,
        onToken: (all) => { if (alive.current && asking.current === going && Date.now() - shown > 250) { shown = Date.now(); setWritten([...all.replace(/<think(?:ing)?>[\s\S]*?(?:<\/think(?:ing)?>|$)/gi, '')].length); } },
        messages: sceneMessages({ script, actors, length, chars, own: displayedOwn, dialogue, sounds: withSounds, wish, before: withBefore ? linesBefore(script, after + 1) : '', language: LANGUAGES[lang] ?? LANGUAGES.ja, image }),
      });
      if (going.signal.aborted || !alive.current) return;
      const next = parseSceneDraft(answer.text, script, dialogue ? actors : []).map((r) => (withSounds ? r : { ...r, sounds: [] }));
      if (!next.length) { setError(answer.truncated ? '文章を書き始める前に、応答の上限に達しました。LLM 設定の最大トークン数を増やすか、短めにしてください。' : '返事から文章を取り出せませんでした。もう一度試すか、別のモデルを選んでください。'); return; }
      // Edits and removals remain enabled while the next proposal is generated.
      if (committedRows.current.length) setPrevious(committedRows.current);
      setRows(next);
      const warnings = [
        answer.truncated ? '文章が途中で切れています。LLM 設定の最大トークン数を増やすか、短めにしてください。'
          : answer.streamEndUnconfirmed ? '接続先から完了通知がありませんでした。受信した分は案に残しています。末尾が欠けていないか確認してください。' : '',
        next.length >= MAX_SCENE_ROWS ? t('とても長いため、最初の{0}行だけを案にしました。', [next.length], lang) : '',
      ].filter(Boolean);
      setStatus(warnings.length ? warnings.join(' ') : t('{0}行、{1}文字の案ができました。直してから台本に入れられます。', [next.length, next.reduce((n, r) => n + [...r.text].length, 0)], lang));
      requestAnimationFrame(() => box.current?.querySelector('[data-scene-draft]')?.scrollIntoView({ block: 'nearest' }));
    } catch (e) {
      if (going.signal.aborted) return;
      fail(e, '場面を書けませんでした。');
      if (e instanceof Error && /HTTP (400|404|415|422|500)|テキスト応答を取得/.test(e.message)) setStatus(maxTokens > Math.max(preset.maxTokens || 0, 2048) ? 'モデルが画像に対応していないか、プロンプトや頼んだ長さがモデルの上限を超えているのかもしれません。画像を読めるモデルを選ぶか、短くしてください。' : 'モデルが画像に対応していないのかもしれません。画像を読めるモデルの接続先を選んでください。');
    } finally {
      if (asking.current === going) { asking.current = null; if (alive.current) setWriting(false); }
    }
  };

  const changeRow = (row: string, change: Partial<SceneRow>) => setRows((all) => all.map((r) => (r.id === row ? { ...r, ...change } : r)));
  const changeSound = (sound: SceneSound, change: Partial<SceneSound>) => {
    setRows((all) => all.map((r) => ({ ...r, sounds: r.sounds.map((s) => (s.id === sound.id ? { ...s, ...change } : s)) })));
  };
  const forget = (gone: ReadonlyArray<string>) => {
    for (const s of gone) making.current.get(s)?.abort();
    setMade((all) => Object.fromEntries(Object.entries(all).filter(([k]) => !gone.includes(k))));
  };
  const keep = async (sound: string, blob: Blob, owner: AbortController) => {
    const good = bytesToValidatedAudioBlob(new Uint8Array(await blob.arrayBuffer()));
    if (alive.current && !owner.signal.aborted && making.current.get(sound) === owner) setMade((all) => ({ ...all, [sound]: good.blob }));
  };
  /** One at a time for each sound; until it is there nothing can be put in with the one before. */
  const prepare = async (sound: string, failed: string, work: (going: AbortController) => Promise<Blob>) => {
    const going = new AbortController();
    making.current.get(sound)?.abort();
    making.current.set(sound, going);
    setSounding((all) => [...all.filter((s) => s !== sound), sound]);
    try {
      const got = await work(going);
      if (!going.signal.aborted) await keep(sound, got, going);
    } catch (e) { if (!going.signal.aborted) fail(e, failed); } finally {
      if (making.current.get(sound) === going) { making.current.delete(sound); if (alive.current) setSounding((all) => all.filter((s) => s !== sound)); }
    }
  };
  const settling = useRef(false);
  const makeSound = async (sound: SceneSound) => {
    if (settling.current) return;
    setError(''); setStatus('');
    settling.current = true;
    try { await settingsKept(); } finally { settling.current = false; }
    if (!alive.current) return;
    const latest = sfxGenSetting.current();
    const selected = latest.presets.find((p) => p.id === latest.activePresetId) ?? latest.presets[0];
    if (JSON.stringify(selected) !== JSON.stringify(sfxPreset)) {
      setError(SETTING_CHANGED);
      return;
    }
    if (outside) {
      try { await navigator.clipboard.writeText(sound.prompt); setStatus('効果音プロンプトをクリップボードへコピーしました。'); } catch { setError('クリップボードへのコピーに失敗しました。手動で選択してコピーしてください。'); }
      return;
    }
    if (hasEncryptedVault() && !isVaultUnlocked()) { setError('API キー保管庫がロックされています。LLM 設定から解除してください。'); return; }
    await prepare(sound.id, '効果音生成に失敗しました。', async (going) => (await generateSfx(sfxPreset, getSecret(sfxGenSecretId(sfxPreset.id), sfxPreset.baseUrl) ?? '', { prompt: sound.prompt.trim(), durationSec: clampSeconds(sound.seconds), promptInfluence: sfxPreset.defaultPromptInfluence ?? 0.3 }, going.signal)).blob);
  };

  const insert = async () => {
    setError(''); setStatus('');
    const now = useViewerStore.getState();
    if (!alive.current || now.activeCartridge !== work || (asCg && pictureRead !== 'ready')) return;
    if (after < 0) { setError('入れる位置の行が見つかりません。位置を選び直してください。'); return; }
    const full = rows.filter((r) => r.text.trim());
    if (!full.length) { setError('台本に入れる行がありません。'); return; }
    setInserting(true);
    try {
      const materials: { name: string; blob: Blob; mime: string }[] = [], used = new Set<string>();
      const add = (stem: string, blob: Blob) => {
        const ext = EXT[blob.type] ?? (blob.type.startsWith('audio/') ? 'mp3' : 'png');
        let name = `${stem}.${ext}`;
        for (let i = 2; used.has(name); i += 1) name = `${stem}_${i}.${ext}`;
        used.add(name); materials.push({ name, blob, mime: blob.type });
        return name;
      };
      let cg: string | undefined;
      if (asCg && picture && !covered) {
        if (picture.name && names.includes(picture.name)) cg = picture.name;
        else {
          // By what it is, not by what the file is called.
          const mime = imageMimeFromBytes(new Uint8Array(await picture.blob.slice(0, 64).arrayBuffer()));
          if (!mime) throw Error('PNG / JPEG / WebP / AVIF 形式の有効な画像ファイルを選択してください。');
          const stem = picture.label.replace(/\.[^.]+$/, '').normalize('NFC').replace(/[^\p{L}\p{N}_-]+/gu, '_').replace(/^_+|_+$/g, '').slice(0, 60);
          cg = add(`scene_${stem || 'picture'}`, picture.blob.slice(0, picture.blob.size, mime));
        }
      }
      const put = full.map((r) => ({
        speaker: r.speaker, text: r.text.trim(), ...(r.expression ? { expression: r.expression } : {}),
        sounds: r.sounds.filter((s) => made[s.id]).map((s) => ({ asset: add(soundSlug(s.prompt), made[s.id]), ...(s.ambient ? { ambient: true } : {}) })),
      }));
      // An image header may have been read asynchronously. Do not let a stale
      // form insert into the newly opened work, or use a replaced line index.
      const latest = useViewerStore.getState();
      if (!alive.current) return;
      if (latest.activeCartridge !== work) throw Error('作品または台本が変更されました。入れる位置と画像を確認してからやり直してください。');
      await latest.changeScriptStructure(after, { kind: 'scene', before: false, rows: put, ...(cg ? { cg } : {}) }, materials, picture && cg && picture.name === cg ? { name: cg, blob: picture.blob } : undefined);
      const { activeCartridge } = useViewerStore.getState();
      if (activeCartridge?.id !== id) return;
      // Put in once; doing so again would be a second scene.
      setRows([]); setPrevious([]); setMade({});
      const said = t('{0}行を、台本の{1}行目から入れました。取り消すときは、台本編集の「構造を元に戻す」を使ってください。', [put.length, after + 2], lang);
      useViewerStore.setState({ notice: said, stagePosition: { owner: activeCartridge, index: after + 1 } });
      if (useScriptNav.getState().open) openScript(after + 1);
      if (alive.current) {
        setPlace({ index: after + put.length, lineId: activeCartridge.card.data.extensions?.byobu?.lines[after + put.length]?.lineId });
        setStatus(`${said} ${t('読み上げの音声は、「一括事前生成」で作れます。', [], lang)}`);
      }
    } catch (e) { fail(e, '台本に入れられませんでした。'); } finally { if (alive.current) setInserting(false); }
  };

  return (
    <FloatingPane title={t('生成スタジオ：場面（{0}）', [work.name], lang)} ariaLabel="画像から場面を作る" defaultSide="center" onClose={onClose} onEscape={onClose} escapeOnlyOpen>
      <div ref={box} data-scene-gen className="scene-gen">
        <div className="scene-gen-row">
          <button type="button" className="llm-settings-btn" data-scene-to-image onClick={() => { setSceneGenOpen(false); setImageGenOpen(true); }}>🎨 画像</button>
          <button type="button" className="llm-settings-btn" data-scene-to-sfx onClick={() => { setSceneGenOpen(false); setSfxGenOpen(true); }}>🔊 効果音</button>
          <button type="button" className="llm-settings-btn llm-settings-btn--primary" aria-pressed="true">📖 場面</button>
        </div>
        <p className="scene-gen-hint">画像をAIに見せて、地の文と台詞、効果音の案を書いてもらいます。直してから台本に入れられます。</p>
        {!lines.length ? <p role="alert" className="scene-gen-error">この作品には台本がまだありません。先に台本を1行作ってください。</p> : null}

        <section onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (!busy) void take([...e.dataTransfer.files].find((f) => f.type.startsWith('image/'))); }}>
          <h3>1. 画像</h3>
          {url ? <figure className="scene-gen-picture"><img src={url} alt="" data-scene-picture /><figcaption data-i18n-ignore>{picture!.label}</figcaption></figure> : <p className="scene-gen-drop">画像をここへドロップするか、下から選んでください。</p>}
          <div className="scene-gen-row">
            <label className="llm-settings-btn scene-gen-file">手持ちの画像を選ぶ<input type="file" accept="image/png,image/jpeg,image/webp,image/avif" disabled={busy} data-scene-file onChange={(e) => { void take(e.target.files?.[0]); e.target.value = ''; }} /></label>
            <button type="button" className="llm-settings-btn" disabled={busy} data-scene-assets aria-expanded={choosing} onClick={() => setChoosing((v) => !v)}>作品内の画像から選ぶ</button>
          </div>
          {choosing ? <AssetChooser names={names} disabled={busy} hint="場面にする画像を選んでください" used={(n) => n === picture?.name} onPick={(n) => void pick(n)} onClose={() => setChoosing(false)} /> : null}
        </section>

        <section>
          <h3>2. 書き方</h3>
          {cast.length ? (
            <fieldset className="scene-gen-cast"><legend>写っている人物</legend>
              {cast.map(([k, a]) => <label key={k}><input type="checkbox" data-scene-actor={k} disabled={busy} checked={actors.includes(k)} onChange={(e) => setActors((all) => (e.target.checked ? [...all.filter((x) => x !== k), k] : all.filter((x) => x !== k)))} /><span data-i18n-ignore>{a.name}</span></label>)}
            </fieldset>
          ) : null}
          {dialogue && cast.length > 0 && !actors.some((a) => cast.some(([k]) => k === a)) ? <p className="scene-gen-hint">人物を選ぶと、その人の台詞も入ります。選ばなければ地の文だけになります。</p> : null}
          <div className="scene-gen-row">
            <label>文章<select data-scene-dialogue disabled={busy} value={dialogue ? 'both' : 'prose'} onChange={(e) => setDialogue(e.target.value === 'both')}><option value="both">地の文＋台詞</option><option value="prose">地の文だけ</option></select></label>
            <label>長さ<select data-scene-length disabled={busy} value={length} onChange={(e) => setLength(e.target.value as SceneLength)}><option value="short">短め（4行くらい）</option><option value="usual">ふつう（8行くらい）</option><option value="long">長め（14行くらい）</option><option value="longer">とても長め（30行くらい）</option><option value="chars">文字数で決める</option></select></label>
            {length === 'chars' ? <label>文字数<input type="number" className="scene-gen-chars" data-scene-chars min={SCENE_CHARS.min} max={SCENE_CHARS.max} step={100} disabled={busy} value={chars || ''} onChange={(e) => setChars(Number(e.target.value))} onBlur={() => setChars(clampChars(chars))} /></label> : null}
          </div>
          {length === 'chars' ? <p className="scene-gen-hint">{t('{0}〜{1}文字で指定できます。目安なので、モデルによっては短くなります。', [SCENE_CHARS.min, SCENE_CHARS.max], lang)} {t('応答の上限は{0}トークンで頼みます。', [sceneTokens(preset?.maxTokens ?? 0, length, chars)], lang)}</p> : null}
          <label className="scene-gen-field">雰囲気や入れたいこと（なくてもよい）<textarea data-scene-wish rows={2} disabled={busy} value={wish} onChange={(e) => setWish(e.target.value)} placeholder="例: 静かに。二人はまだ打ち解けていない。" /></label>
          <label className="scene-gen-check"><input type="checkbox" disabled={busy} data-scene-with-sounds checked={withSounds} onChange={(e) => setWithSounds(e.target.checked)} />効果音の案も出す</label>
          <label className="scene-gen-check"><input type="checkbox" disabled={busy} data-scene-with-before checked={withBefore} onChange={(e) => setWithBefore(e.target.checked)} />入れる位置の直前の本文も渡して、続きとして書く</label>
          <label className="scene-gen-field">画像を読むモデル（LLM接続先）
            <select data-scene-preset data-i18n-ignore disabled={busy} value={preset?.id ?? ''} onChange={(e) => { const next = e.target.value; const saved = pinLegacyChoices(last()) && remember(PRESET, next); setPresetId(next); setError(saved ? '' : '接続先の選択を保存できませんでした。この画面では使えますが、次に開くと前の接続先に戻ります。'); }}>
              {llmConfig.presets.map((p) => <option key={p.id} value={p.id}>{p.name}（{p.model}）</option>)}
            </select>
          </label>
          <label className="scene-gen-check"><input type="checkbox" data-scene-own disabled={busy || unreadable || !ownThere} ref={(el) => { if (el) el.indeterminate = ownOf === null; }} checked={useSystem} onChange={(e) => choose(OWN, setOwnOf, e.target.checked)} />この接続先のシステムプロンプトも使う</label>
          <label className="scene-gen-check"><input type="checkbox" data-scene-own-slots disabled={busy || unreadable || !slotsThere} ref={(el) => { if (el) el.indeterminate = slotsOf === null; }} checked={useSlots} onChange={(e) => choose(SLOTS, setSlotsOf, e.target.checked)} />追加のプロンプト枠とPHIも使う</label>
          {unreadable && without ? <p className="scene-gen-hint">共有設定を読み込めないため、今回はシステムプロンプトも追加の枠も使わずに書きます。</p> : null}
          {unreadable && !without && <p role="alert" className="scene-gen-error">{t(readFault, [], lang)} <button type="button" className="llm-settings-btn" data-scene-retry-choice onClick={retryRead}>共有設定を読み直す</button> <button type="button" className="llm-settings-btn" data-scene-without onClick={() => setWithout(true)}>今回はどちらも使わずに書く</button></p>}
          {!unreadable && hasChoiceFault && <p role="alert" className="scene-gen-error">設定変更を保存できませんでした。ほかの画面には反映されていません。保存できる状態にして、もう一度切り替えてください。{' '}<button type="button" className="llm-settings-btn" data-scene-keep-choice onClick={() => setChoiceFaults((faults) => { const next = { ...faults }; for (const key of [OWN, SLOTS]) delete next[JSON.stringify([preset.id, key])]; return next; })}>保存済みの設定のまま続ける</button></p>}
          {useSystem || useSlots ? <details className="scene-gen-own" data-scene-own-text><summary>使うプロンプトを見る</summary><pre data-i18n-ignore>{(({ system, slots, phi }) => [system, ...slots.map((s) => s.content), phi].filter(Boolean).join('\n\n'))(displayedOwn)}</pre></details> : null}
          <p className="scene-gen-hint">プロンプトは「LLM設定」で書き換えられます。文体や内容の方針として渡し、行の形と長さは、この画面の指定に合わせます。</p>
          <p className="scene-gen-hint">画像を読めるモデルを選んでください。画像は縮小して、選んだ人物の名前と表情名、希望、直前の本文と一緒にこの接続先へ送られます。人物設定は「会話AIに人物設定を送信する」がオンの人だけ送られます。</p>
          <div className="scene-gen-row">
            {writing ? <button type="button" className="llm-settings-btn" data-scene-stop onClick={() => { asking.current?.abort(); asking.current = null; setWriting(false); }}>中止</button>
              : <button type="button" className="llm-settings-btn llm-settings-btn--primary" data-scene-write disabled={savingChoice || pictureRead !== 'ready' || hasChoiceFault || !picture || busy || !lines.length} onClick={() => void write()}>{rows.length ? '案を作り直す' : 'この画像で場面を書く'}</button>}
            {previous.length && !writing ? <button type="button" className="llm-settings-btn" data-scene-previous disabled={busy} onClick={() => { setRows(previous); setPrevious(rows); }}>前の案と入れ替える</button> : null}
            {writing ? <span role="status" data-scene-writing>{written ? t('書いています…（{0}文字）', [written], lang) : '書いています…'}</span> : null}
          </div>
        </section>

        {error ? <p role="alert" className="scene-gen-error">{error}</p> : null}
        {status ? <p role="status" className="scene-gen-status">{status}</p> : null}

        {rows.length ? (
          <section data-scene-draft>
            <div className="scene-gen-row"><h3>3. 案を直す</h3><span className="scene-gen-gap" />{rows.length > 12 ? <button type="button" className="llm-settings-btn" data-scene-to-end onClick={() => box.current?.querySelector('[data-scene-insert]')?.scrollIntoView({ block: 'end' })}>↓ 台本に入れる</button> : null}</div>
            <ol className="scene-gen-draft">
              {rows.map((row) => (
                <li key={row.id} data-scene-row>
                  {row.sounds.map((s) => (
                    <div key={s.id} className="scene-gen-sound" data-scene-sound data-made={!!made[s.id]}>
                      <span>{s.ambient ? '環境音' : '効果音'}</span>
                      <input type="text" aria-label="効果音のプロンプト" data-i18n-ignore disabled={inserting} value={s.prompt} onChange={(e) => changeSound(s, { prompt: e.target.value })} />
                      <div className="scene-gen-row">
                        <label>秒<input type="number" min={0.5} max={22} step={0.5} disabled={inserting} value={s.seconds} onChange={(e) => changeSound(s, { seconds: Number(e.target.value) })} onBlur={() => changeSound(s, { seconds: clampSeconds(s.seconds) })} /></label>
                        <label><input type="checkbox" disabled={inserting} checked={!!s.ambient} onChange={(e) => changeSound(s, { ambient: e.target.checked })} />場面の終わりまで流す</label>
                        <button type="button" className="llm-settings-btn" data-scene-make disabled={inserting || !s.prompt.trim() || sounding.includes(s.id)} onClick={() => void makeSound(s)}>{sounding.includes(s.id) ? '生成中…' : outside ? 'プロンプトをコピー' : made[s.id] ? '作り直す' : 'この音を作る'}</button>
                        <label className="llm-settings-btn scene-gen-file">音声ファイル<input type="file" accept="audio/*" disabled={inserting} data-scene-sound-file onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) { setError(''); void prepare(s.id, '音声ファイルの読み込みに失敗しました。', async () => f); } }} /></label>
                        <button type="button" className="llm-settings-btn" disabled={inserting} aria-label="この効果音を外す" title="この効果音を外す" onClick={() => { changeRow(row.id, { sounds: row.sounds.filter((x) => x.id !== s.id) }); forget([s.id]); }}>×</button>
                      </div>
                      {made[s.id] ? <Player blob={made[s.id]} /> : null}
                    </div>
                  ))}
                  <div className="scene-gen-row">
                    <select aria-label="話者" data-i18n-ignore disabled={inserting} value={row.speaker} onChange={(e) => changeRow(row.id, { speaker: e.target.value, expression: undefined })}>
                      <option value="narrator">{script?.cast?.narrator?.name || t('地の文', [], lang)}</option>
                      {cast.map(([k, a]) => <option key={k} value={k}>{a.name}</option>)}
                    </select>
                    {row.expression ? <small data-i18n-ignore>{row.expression}</small> : null}
                    {offstage.has(row.speaker) ? <small>舞台にいないので声だけになります</small> : null}
                    <span className="scene-gen-gap" />
                    {row.speaker === 'narrator' && cast.length && quotesApart(row, 'narrator') ? <button type="button" className="llm-settings-btn" data-scene-apart disabled={inserting} title="地の文に残った「」を、台詞の行にします。話者は、そのあと選べます。" onClick={() => setRows((all) => {
                      const at = all.findIndex((r) => r.id === row.id), before = all.slice(0, at).reverse().find((r) => r.speaker !== 'narrator');
                      const apart = at < 0 ? null : quotesApart(all[at], before?.speaker ?? cast[0][0]);
                      return apart ? [...all.slice(0, at), ...apart, ...all.slice(at + 1)] : all;
                    })}>「」を台詞に分ける</button> : null}
                    <button type="button" className="llm-settings-btn" data-scene-add-sound disabled={inserting} onClick={() => changeRow(row.id, { sounds: [...row.sounds, { id: uuid(), prompt: '', seconds: 3 }] })}>＋効果音</button>
                    <button type="button" className="llm-settings-btn" data-scene-drop disabled={inserting} aria-label="この行を外す" title="この行を外す" onClick={() => { setRows((all) => all.filter((r) => r.id !== row.id)); forget(row.sounds.map((s) => s.id)); }}>×</button>
                  </div>
                  <textarea aria-label="本文" data-i18n-ignore disabled={inserting} rows={Math.min(6, Math.max(2, Math.ceil(row.text.length / 32)))} value={row.text} onChange={(e) => changeRow(row.id, { text: e.target.value })} />
                </li>
              ))}
            </ol>

            <h3>4. 台本に入れる</h3>
            <div className="scene-gen-row">
              <label>入れる位置（この行のあと）<input type="number" min={1} max={lines.length} data-scene-place disabled={inserting} value={after >= 0 ? after + 1 : ''} onChange={(e) => { const i = Math.min(lines.length, Math.max(1, Math.round(Number(e.target.value)) || 1)) - 1; setPlace({ index: i, lineId: lines[i]?.lineId }); }} /></label>
              <button type="button" className="llm-settings-btn" data-scene-last disabled={inserting} onClick={() => setPlace({ index: lines.length - 1, lineId: lines.at(-1)?.lineId })}>台本の最後</button>
            </div>
            {after >= 0 ? <p className="scene-gen-hint" data-i18n-ignore>{after + 1}: {lines[after].text.slice(0, 60)}</p> : <p role="alert" className="scene-gen-error">入れる位置の行が見つかりません。位置を選び直してください。</p>}
            <label className="scene-gen-check"><input type="checkbox" data-scene-cg disabled={inserting || covered || !picture} checked={asCg && !covered && !!picture} onChange={(e) => setAsCg(e.target.checked)} />この画像を、入れた行のあいだCGとして表示する</label>
            {covered ? <p className="scene-gen-hint">この位置には別のCGが続いているので、画像はCGとして付けられません。</p> : null}
            {unmade ? <p className="scene-gen-hint" data-scene-unmade>{t('音がまだない効果音{0}件は入りません。', [unmade], lang)}</p> : null}
            <button type="button" className="llm-settings-btn llm-settings-btn--primary" data-scene-insert disabled={busy || (asCg && pictureRead !== 'ready') || sounding.length > 0 || after < 0} onClick={() => void insert()}>{inserting ? '入れています…' : '台本に入れる'}</button>
          </section>
        ) : null}
      </div>
    </FloatingPane>
  );
};
