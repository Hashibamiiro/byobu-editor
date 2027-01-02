import {uuid,overLimit,reason} from './stable';
import {db} from '../db/database';
import {WorkMoved} from './settingsImportText.ts';
import type {
  RequestInitWithLna,
  TtsConfig,
  TtsLineStatus,
  TtsPlaybackCallbacks,
} from '../types/tts';
import { inferTargetAddressSpace } from './lnaPermission';
import { normalizeTTS } from './ttsText';
import { buildTtsSpeechPayload } from './ttsCaption.ts';
import { reach, unanswered } from './reach.ts';
import { speaks } from './mouth.ts';
import { lineNumber } from './episodes.ts';
import { forgetListener, listenAhead, readyToListen } from './mouthAhead.ts';
import { concatWavBuffers, wrapPcm16LeAsWav } from './ttsWav.ts';
import {
  TTS_PROVIDER_STORAGE_KEY,
  TTS_VOICE_SUGGESTIONS,
  assertTtsKeyTransport,
  buildTtsProviderRequest,
  defaultIrodoriEndpointUrl,
  defaultTtsTestVoice,
  elevenLabsApiBase,
  getTtsCapabilities,
  loadTtsProvidersConfig,
  normalizeTtsTextForProvider,
  planTtsAudio,
  providerRuntimeDefaults,
  runtimePatchFromTtsConfig,
  sanitizeTtsErrorText,
  ttsChunkCacheKey,
  validateTtsEndpointUrl,
  type TtsProviderId,
  type TtsRuntimeOptions,
} from './ttsProviders.ts';
import { getTtsSessionKey } from './ttsSecrets.ts';
import { stalePlaybackLines } from './scriptPersist.ts';
import {
  snapshotDuplicateAudio,
  restoreDuplicateAudio,
  applyDuplicateAudioUpdate,
  type DuplicateLineAudioSnapshot as DuplicateAudioSnapshot,
  type DuplicateLineAudioUpdate as DuplicateAudioUpdate,
} from './duplicateAudio.ts';
import {
  applyStructureAudioChange,
  validateStructureAudioRows,
  type StructureChange,
  type StructureAudioRow,
} from './structureAudio.ts';

export type Take={id:string;line:number;voice:string;text:string;seed:number;seconds:number;createdAt?:number};
const takeKey=(t:Take)=>'take:'+JSON.stringify(t);
const choiceKey=(line:number)=>'choice:'+line;
const takeIdFromKey=(key:string):string|undefined=>{
  if(!key.startsWith('take:'))return undefined;
  try{
    const parsed=JSON.parse(key.slice(5)) as {id?:unknown};
    return typeof parsed?.id==='string'&&parsed.id?parsed.id:undefined;
  }catch{return undefined;}
};
const verifyTakeNotes=(keys:Array<[string,string]>,saved:Set<string>,data:Array<{key:string}>,conflictMsg:string)=>{
  const dbTakeKeys=new Set(keys.map(([,k])=>k).filter(k=>k.startsWith('take:')));
  const savedTakeKeys=new Set(Array.from(saved).filter(k=>k.startsWith('take:')));
  if(dbTakeKeys.size!==savedTakeKeys.size||!Array.from(dbTakeKeys).every(k=>savedTakeKeys.has(k))) throw Error(conflictMsg);
  const validTakeIds=new Set<string>();
  for(const k of dbTakeKeys){const id=takeIdFromKey(k);if(id)validTakeIds.add(id);}
  for(const row of data){const id=takeIdFromKey(row.key);if(id)validTakeIds.add(id);}
  for(const row of data) if(row.key.startsWith('note:')&&!validTakeIds.has(row.key.slice(5))) throw Error(conflictMsg);
};

export type LineAudioSnapshot = {
  choices: Array<[number, string | undefined]>;
  detached: Array<[number, string | undefined]>;
  saved: Set<string>;
  persistedChoices?: Array<[number, string | undefined]>;
  persistedNotes?: Array<[string, string | undefined]>;
};

export type DuplicateLineAudioSnapshot = DuplicateAudioSnapshot;
export type DuplicateLineAudioUpdate = DuplicateAudioUpdate;

interface TtsJob {
  /** Its parts as they are made. A play that comes to one later than the cache holds it still finds it here. */
  made: Map<string, ArrayBuffer>;
  /** Why no more of it is made. */
  failed?: string;
  /** Asked for with others in one go: these are all made with the settings they were begun with. */
  bulk?: boolean;
  text: string;
  hk: string;
  quoteIndex: number;
  voice: string;
  chunks: string[];
  seed: number | null;
  periodMode: TtsConfig['periodMode'];
  autoplay: boolean;
  cancelled: boolean;
}

export function defaultEndpointUrl(): string {
  return defaultIrodoriEndpointUrl();
}

function hashKey(s: string): string {
  let h = 0;
  for (let i = 0; i < s.length; i++) {
    h = (h * 31 + s.charCodeAt(i)) | 0;
  }
  return String(h >>> 0);
}

function extractVoiceList(payload: unknown): string[] {
  let items: unknown = payload;
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    const obj = payload as Record<string, unknown>;
    if (Array.isArray(obj.voices)) items = obj.voices;
    else if (Array.isArray(obj.data)) items = obj.data;
    else return [];
  }
  if (!Array.isArray(items)) return [];
  const set = new Set<string>();
  for (const entry of items) {
    if (typeof entry === 'string') {
      const v = entry.trim();
      if (v) set.add(v);
    } else if (entry && typeof entry === 'object') {
      const obj = entry as Record<string, unknown>;
      const candidate =
        typeof obj.voice_id === 'string' && obj.voice_id.trim()
          ? obj.voice_id.trim()
          : typeof obj.id === 'string' && obj.id.trim()
            ? obj.id.trim()
            : typeof obj.name === 'string' && obj.name.trim()
              ? obj.name.trim()
              : '';
      if (candidate) set.add(candidate);
    }
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

function startsWithRiff(buf: ArrayBuffer): boolean {
  if (buf.byteLength < 4) return false;
  const b = new Uint8Array(buf, 0, 4);
  return b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46;
}

export type TtsClientConfig = TtsConfig & {
  provider: TtsProviderId;
  defaultVoice: string;
  instructions: string;
  speed: number | null;
  stability: number | null;
  similarity: number | null;
  style: number | null;
  speakerBoost: boolean | null;
  outputFormat: string;
};

const DEFAULT_CONFIG: TtsClientConfig = {
  endpointUrl: defaultEndpointUrl(),
  model: 'Irodori-TTS-v5-Small',
  seed: null,
  periodMode: 'comma',
  splitMode: 'none',
  queueMode: 'A',
  timeoutMs: 45000,
  provider: 'irodori',
  defaultVoice: 'yantar',
  instructions: '',
  speed: null,
  stability: null,
  similarity: null,
  style: null,
  speakerBoost: null,
  outputFormat: '',
};

export function makeLineHashKey(voice: string, text: string): string {
  return hashKey(`${voice}\u0000${normalizeTTS(text)}`);
}

export class IrodoriTtsClient {
  private config: TtsClientConfig;

  constructor() {
    if (typeof window !== 'undefined') window.addEventListener('storage', (event) => { if (event.key === null || event.key === TTS_PROVIDER_STORAGE_KEY) this.follow(); });
    const saved = loadTtsProvidersConfig();
    const patch = runtimePatchFromTtsConfig(saved) as Partial<TtsClientConfig>;
    this.config = { ...DEFAULT_CONFIG, ...patch };
  }

  private cache = new Map<string, ArrayBuffer>();
  private cacheMax = 200;

  private jobsByHk = new Map<string, TtsJob>();
  private genQueue: TtsJob[] = [];
  private genRunning: TtsJob | null = null;
  private activeFetchAbort: AbortController | null = null;
  private waiters = new Map<string, Array<{ job: TtsJob; done: (buf: ArrayBuffer | null) => void }>>();

  get cameraClock(){return (this.audioCtx?.currentTime??0)*1000}
  private audioCtx: AudioContext | null = null;
  private currentSource: AudioBufferSourceNode | null = null;
  private playSeq = 0;
  private playingHk: string | null = null;
  private playingLine: number | undefined = undefined;
  private errorHks = new Map<string,string>();
  failure(voice:string,text:string){return this.errorHks.get(makeLineHashKey(voice,text));}
  get generating(){return !!this.genRunning||this.jobsByHk.size>0||this.batching;}
  needsStorage(lines:Array<{voice:string;text:string}>){
    const keys=lines.flatMap(l=>{
      const plan=this.standardPlan(l.voice,l.text);
      if(plan.legacyKey&&this.legacyReady(plan.legacyKey))return [plan.legacyKey];
      return plan.keys;
    });
    return !this.saveEnabled && overLimit(keys,this.saved,this.cacheMax);
  }
  private callbackSubscribers = new Set<TtsPlaybackCallbacks>();

  private configured(partial: Partial<TtsClientConfig>): TtsClientConfig {
    let base: TtsClientConfig = this.config;
    if (partial.provider && partial.provider !== this.config.provider) {
      base = { ...this.config, ...providerRuntimeDefaults(partial.provider), provider: partial.provider };
    }
    return { ...base, ...partial };
  }

  configure(partial: Partial<TtsClientConfig>): void {
    const next = this.configured(partial);
    if (JSON.stringify(next) !== JSON.stringify(this.config)) this.cancelTurn();
    this.config = next;
  }

  private following: ReturnType<typeof setTimeout> | undefined;
  /** Another tab has stored other settings: taken over as soon as nothing is being read or made with the ones before. */
  follow(): void {
    clearTimeout(this.following);
    if (this.generating || this.editingTake || this.playingHk || this.currentSource || this.starting || this.releaseTurn) { this.following = setTimeout(() => this.follow(), 300); return; }
    this.following = undefined;
    this.configure(runtimePatchFromTtsConfig(loadTtsProvidersConfig()) as Partial<TtsClientConfig>);
  }

  /** One line has ended, and in a play the next begins at once: taken over between the two. The play goes on; what was made ahead with the ones before is made again. */
  private followBetween(): void {
    const ahead = [...this.jobsByHk.values()];
    if (this.following === undefined || this.batch || this.editingTake || this.playingHk || this.currentSource || this.starting || ahead.some((job) => job.autoplay || job.bulk)) return;
    clearTimeout(this.following);
    this.following = undefined;
    const next = this.configured(runtimePatchFromTtsConfig(loadTtsProvidersConfig()) as Partial<TtsClientConfig>);
    if (JSON.stringify(next) === JSON.stringify(this.config)) return;
    // What makes no difference to these lines is no reason to have them made, and paid for, twice.
    const sound = () => JSON.stringify(ahead.map((job) => this.standardPlan(job.voice, job.text).keys)), before = sound();
    this.config = next;
    if (sound() === before) return;
    for (const job of ahead) this.cancelJob(job.hk);
    this.prefetchBatch(ahead);
  }
  /** Something has just ended, and nothing follows it: whatever the reader starts next is read with the new ones. */
  private followSoon(): void {
    if (this.following === undefined) return;
    clearTimeout(this.following);
    this.following = setTimeout(() => this.follow(), 0);
  }
  /** Sounds that are being unpacked and not heard yet. */
  private starting = 0;

  getConfig(): TtsConfig {
    return { ...this.config };
  }

  private runtimeOptions(): TtsRuntimeOptions {
    const c = this.config;
    return {
      provider: c.provider,
      endpointUrl: c.endpointUrl,
      model: c.model,
      seed: c.seed,
      periodMode: c.periodMode,
      splitMode: c.splitMode,
      defaultVoice: c.defaultVoice,
      instructions: c.instructions,
      speed: c.speed,
      stability: c.stability,
      similarity: c.similarity,
      style: c.style,
      speakerBoost: c.speakerBoost,
      outputFormat: c.outputFormat,
    };
  }

  private releaseTurn?: () => void;
  private boundTurn = 0;
  private turnSpeaker?: string;
  private hushMouth?: () => void;
  /** Changes even if a newer foreground clip has already finished. */
  get playbackTurn(): number { return this.boundTurn; }

  // One foreground turn, independent of persistent observers.
  private prepareMix?: (ctx: AudioContext) => Promise<(duration:number,last:boolean) => {at:number;until:number}>;
  bindTurn(callbacks: TtsPlaybackCallbacks, prepareMix?: (ctx: AudioContext) => Promise<(duration:number,last:boolean) => {at:number;until:number}>): () => void {
    this.releaseTurn?.();
    this.boundTurn += 1;
    this.prepareMix = prepareMix;
    this.turnSpeaker = callbacks.speaker;
    if (this.turnSpeaker) readyToListen();
    const remove = this.setCallbacks(callbacks);
    const release = () => {
      remove();
      if (this.releaseTurn !== release) return;
      this.releaseTurn = undefined; this.prepareMix = undefined; this.turnSpeaker = undefined;
      callbacks.onRelease?.();
      this.followSoon();
    };
    this.releaseTurn = release;
    return release;
  }

  cancelTurn(keepPrepared = false): void {
    this.releaseTurn?.();
    if (keepPrepared) {
      this.haltPlayback();
      for (const job of this.jobsByHk.values()) if (job.autoplay) this.cancelJob(job.hk);
      return;
    }
    this.stopAll();
  }

  setCallbacks(callbacks: TtsPlaybackCallbacks): () => void {
    this.callbackSubscribers.add(callbacks);
    return () => this.callbackSubscribers.delete(callbacks);
  }

  private emit<K extends Exclude<keyof TtsPlaybackCallbacks, 'speaker'>>(key: K, ...args: Parameters<NonNullable<TtsPlaybackCallbacks[K]>>): void {
    if (key === 'onLineEnd') this.followBetween();
    for (const callbacks of [...this.callbackSubscribers]) {
      const fn = callbacks[key] as ((...a: unknown[]) => void) | undefined;
      fn?.(...args);
    }
    if (key === 'onLineEnd') this.followSoon();
  }

  private chunkKey(voice: string, chunk: string, seed: number | null, pm: string): string {
    const opts = { ...this.runtimeOptions(), seed, periodMode: pm as TtsConfig['periodMode'] };
    return ttsChunkCacheKey(opts, voice, chunk, seed, pm as TtsConfig['periodMode']);
  }

  private standardPlan(voice:string,text:string){
    return planTtsAudio(this.runtimeOptions(), voice, text);
  }

  private hasAudioKey(key:string): boolean {
    return this.cache.has(key)||this.saved.has(key);
  }

  private legacyReady(legacyKey:string|null): boolean {
    return !!legacyKey&&this.hasAudioKey(legacyKey);
  }

  private owner='';
  exportGuard(id:string){
    const epoch=this.epoch;
    const check=()=>{if(!id||this.owner!==id||this.epoch!==epoch)throw Error('音声と作品が一致しないため、書き出しを中止しました。作品を開き直してください。')};
    check();return check;
  }
  private saved=new Set<string>();
  private epoch=0;
  private batch?:Iterator<{voice:string; text:string; quoteIndex:number}>;
  private filling=false;
  saveEnabled=false;
  storageWarning='';
  loadingAudio=false;

  takes:Take[]=[];
  choices=new Map<number,string>();
  private temporary=new Map<string,ArrayBuffer>();
  private staleLines=new Set<number>();
  private detachedChoices=new Map<number,string>();
  private persistedChoices=new Map<number,string>();
  private persistedNotes=new Map<string,string>();
  editingTake=false;
  notes=new Map<string,string>();

  ownerId(){return this.owner;}
  // The saved choice is distinct from a deliberate temporary choice with storage off.
  getPersistedChoiceId(line:number){return this.persistedChoices.get(line);}
  getChoiceId(line:number){return this.choices.get(line);}
  getDetachedChoice(line:number){return this.detachedChoices.get(line);}
  /** Public detached-choice accessor for the re-adoption flow. */
  detachedChoiceId(index:number):string|undefined{return this.detachedChoices.get(index);}
  /** Set or clear a detached adopted-take candidate for explicit re-adoption. */
  setDetachedChoiceId(index:number,id:string|undefined){
    if(!Number.isInteger(index)||index<0)return;
    const next=id===undefined||id===''?undefined:id;
    if(next===undefined){
      if(!this.detachedChoices.delete(index))return;
    }else{
      if(this.detachedChoices.get(index)===next)return;
      this.detachedChoices.set(index,next);
    }
    this.emit('onStatusChange');
  }
  findTake(id:string){return this.takes.find(t=>t.id===id);}
  canPersistTake(take:Take){return this.saved.has(takeKey(take));}
  isStaleLine(line:number){return this.staleLines.has(line);}
  /** Block stale old-audio playback without deleting the take or its data. */
  setStaleLines(owner:string,lines:Iterable<number>){
    if(owner!==this.owner)return;
    const next=new Set(lines);
    if(next.size===this.staleLines.size&&[...next].every(line=>this.staleLines.has(line)))return;
    this.staleLines=next;
    this.emit('onStatusChange');
  }
  snapshotLineAudio(lines:number[]):LineAudioSnapshot{
    return {
      choices:lines.map(line=>[line,this.choices.get(line)]),
      detached:lines.map(line=>[line,this.detachedChoices.get(line)]),
      saved:new Set(this.saved),
      persistedChoices:[...this.persistedChoices.entries()],
      persistedNotes:[...this.persistedNotes.entries()],
    };
  }
  restoreLineAudio(snapshot:LineAudioSnapshot){
    for(const [line,id] of snapshot.choices){if(id===undefined)this.choices.delete(line);else this.choices.set(line,id);}
    for(const [line,id] of snapshot.detached){if(id===undefined)this.detachedChoices.delete(line);else this.detachedChoices.set(line,id);}
    if(snapshot.persistedChoices){
      this.persistedChoices=new Map();
      for(const [line,id] of snapshot.persistedChoices)if(id!==undefined)this.persistedChoices.set(line,id);
    }
    if(snapshot.persistedNotes){
      this.persistedNotes=new Map();
      for(const [id,text] of snapshot.persistedNotes)if(text!==undefined)this.persistedNotes.set(id,text);
    }
    this.saved=snapshot.saved;
    this.emit('onStatusChange');
  }
  /** Full live-audio snapshot used to roll back a script line duplication. */
  snapshotLineState():DuplicateLineAudioSnapshot{
    const snapshot=snapshotDuplicateAudio(this as unknown as Parameters<typeof snapshotDuplicateAudio>[0]) as DuplicateLineAudioSnapshot;
    return Object.assign(snapshot,{
      persistedChoices:new Map(this.persistedChoices),
      persistedNotes:new Map(this.persistedNotes),
    });
  }
  restoreLineState(snapshot:DuplicateLineAudioSnapshot){
    restoreDuplicateAudio(this as unknown as Parameters<typeof restoreDuplicateAudio>[0],snapshot);
    const extra=snapshot as DuplicateLineAudioSnapshot & {
      persistedChoices?:Map<number,string>;persistedNotes?:Map<string,string>;
    };
    if(extra.persistedChoices)this.persistedChoices=new Map(extra.persistedChoices);
    if(extra.persistedNotes)this.persistedNotes=new Map(extra.persistedNotes);
    this.emit('onStatusChange');
  }
  /**
   * Apply live take/choice/memo/stale shifts after a line has been duplicated
   * and the DB transaction committed. Persisted keys are remapped via keyMap;
   * memos never move or get copied to a cloned take.
   */
  applyDuplicatedLine(owner:string,update:DuplicateLineAudioUpdate){
    if(owner!==this.owner)return;
    applyDuplicateAudioUpdate(this as unknown as Parameters<typeof applyDuplicateAudioUpdate>[0],update);
    const shift=(line:number)=>(line>update.index?line+1:line);
    const nextPersisted=new Map<number,string>();
    for(const [line,id] of this.persistedChoices)nextPersisted.set(shift(line),id);
    if(update.newTake&&update.voice&&update.newChoicePersisted)nextPersisted.set(update.position,update.newTake.id);
    this.persistedChoices=nextPersisted;
    this.emit('onStatusChange');
  }
  /** Apply live take/choice/memo/stale shifts after a structural insert/delete committed. */
  applyStructureChange(owner:string,change:StructureChange){
    if(owner!==this.owner)return;
    applyStructureAudioChange(this as unknown as Parameters<typeof applyStructureAudioChange>[0],change);
    this.emit('onStatusChange');
  }
  /**
   * Synchronise live audio after a deleted line has been restored from the
   * durable line trash. `rows` is the authoritative post-restore owner audio
   * table (persisted rows only); `insertIndex` is the zero-based insertion slot
   * used to shift live-only (ephemeral) records. Ephemeral takes, temporary
   * buffers, detached choices, memos and stale markers stay in memory and are
   * never written to storage here.
   */
  reloadRestoredLineAudio(owner:string,insertIndex:number,lineCount:number,rows:StructureAudioRow[]){
    if(owner!==this.owner)return;
    if(!Number.isInteger(insertIndex)||insertIndex<0)throw Error('挿入位置が不正です。');
    const oldSaved=new Set(this.saved);
    const parsed=validateStructureAudioRows(rows,lineCount);
    const persistedTakes=Array.from(parsed.takes.values()).sort((a,b)=>(a.createdAt??0)-(b.createdAt??0));
    const nextSaved=new Set<string>();
    for(const row of rows)nextSaved.add(row.key);
    const enabled=nextSaved.delete('enabled');
    const shift=(line:number)=>(line>=insertIndex?line+1:line);

    const ephemeralTakes:Take[]=[];
    const ephemeralIds=new Set<string>();
    for(const take of this.takes){
      if(oldSaved.has(takeKey(take)))continue;
      const moved=take.line>=insertIndex?{...take,line:take.line+1}:{...take};
      ephemeralTakes.push(moved);
      ephemeralIds.add(moved.id);
    }
    const nextTemporary=new Map<string,ArrayBuffer>();
    for(const [id,data] of this.temporary)if(ephemeralIds.has(id))nextTemporary.set(id,data);
    const nextTakes:Take[]=[...persistedTakes,...ephemeralTakes];

    const nextChoices=new Map<number,string>();
    for(const [line,id] of parsed.choices)nextChoices.set(line,id);
    for(const [line,id] of this.choices){
      if(oldSaved.has(choiceKey(line)))continue;
      const moved=shift(line);
      if(!nextChoices.has(moved))nextChoices.set(moved,id);
    }
    const nextDetached=new Map<number,string>();
    for(const [line,id] of this.detachedChoices)nextDetached.set(shift(line),id);
    const nextStale=new Set<number>();
    for(const line of this.staleLines)nextStale.add(shift(line));

    const nextNotes=new Map<string,string>(parsed.notes);
    for(const [id,text] of this.notes){
      if(nextNotes.has(id))continue;
      if(ephemeralIds.has(id)||!oldSaved.has('note:'+id))nextNotes.set(id,text);
    }

    this.takes=nextTakes;
    this.choices=nextChoices;
    this.detachedChoices=nextDetached;
    this.staleLines=nextStale;
    this.notes=nextNotes;
    this.saved=nextSaved;
    this.persistedChoices=new Map(parsed.choices);
    this.persistedNotes=new Map(parsed.notes);
    this.saveEnabled=enabled;
    this.temporary=nextTemporary;
    this.emit('onStatusChange');
  }
  /**
   * Apply live choice changes after the DB transaction has committed. Take
   * records, temporary buffers and memos are never touched here.
   */
  applySavedLineAudio(owner:string,update:{
    detach:Array<{line:number;choiceId?:string}>;
    restore:Array<{line:number;choiceId?:string;persisted?:boolean}>;
  }){
    if(owner!==this.owner)return;
    let changed=false;
    for(const {line,choiceId} of update.detach){
      const existing=this.choices.get(line);
      if(choiceId)this.detachedChoices.set(line,choiceId);
      else if(existing)this.detachedChoices.set(line,existing);
      if(this.choices.delete(line))changed=true;
      if(this.persistedChoices.delete(line))changed=true;
      if(this.saved.delete(choiceKey(line)))changed=true;
    }
    for(const {line,choiceId,persisted} of update.restore){
      if(this.detachedChoices.delete(line))changed=true;
      if(choiceId){
        if(this.choices.get(line)!==choiceId){this.choices.set(line,choiceId);changed=true;}
        if(persisted){
          if(this.persistedChoices.get(line)!==choiceId){this.persistedChoices.set(line,choiceId);changed=true;}
          if(!this.saved.has(choiceKey(line))){this.saved.add(choiceKey(line));changed=true;}
        }
      }
    }
    if(changed)this.emit('onStatusChange');
  }
  async memo(id:string,text:string){
    if(!this.takes.some(t=>t.id===id)||this.loadingAudio)return;
    const owner=this.owner,key='note:'+id,epoch=this.epoch;
    if(this.saveEnabled){
      try{
        await db.audio.put({owner,key,data:new TextEncoder().encode(text).buffer});
        if(epoch!==this.epoch)return;
        this.notes.set(id,text);
        this.saved.add(key);
        this.persistedNotes.set(id,text);
      }catch(e){
        if(owner===this.owner){
          this.notes.set(id,text);
          this.storageWarning=e instanceof WorkMoved?e.message:'メモを保存できませんでした。';this.emit('onStatusChange');
        }
      }
    }else{
      // Off-mode memo stays temporary and never touches the persisted baseline.
      this.notes.set(id,text);
    }
  }
  /** Zero-based script index. Read existing audio only; never enqueue synthesis. */
  async knownSeconds(ctx:BaseAudioContext,index:number,parts:string[]|undefined,voice:string,text:string) {
    try {
      const take = this.chosen(index);
      if (take) return take.seconds;
      const data = await this.original(parts,voice,text,index);
      if (!data.length) return undefined;
      const lengths = await Promise.all(data.map(async b=>(await ctx.decodeAudioData(b.slice(0))).duration));
      return lengths.reduce((sum,n)=>sum+n,0);
    } catch { return undefined; }
  }
  async original(parts:string[]|undefined,voice:string,text:string,line?:number){
    if(line!==undefined && this.staleLines.has(line)) throw Error(`${lineNumber(line)}行目は音声確認待ちのため再生できません。台本から音声を確認してください。`);
    if(!parts?.length)return this.standardAudio(this.owner,voice,text,line);
    const rows=await db.assets.bulkGet(parts.map(k=>[this.owner,k] as [string,string]));
    return Promise.all(rows.map(a=>{if(!a)throw Error('音声なし');return a.blob.arrayBuffer()}));
  }
  private resetTakes(){this.notes.clear();this.takes=[];this.choices.clear();this.temporary.clear();this.persistedChoices.clear();this.persistedNotes.clear();}
  private selections(){
    return Array.from(this.choices,([i,id])=>({owner:this.owner,key:choiceKey(i),data:new TextEncoder().encode(id).buffer}));
  }
  async takeData(t:Take){
    const data=this.temporary.get(t.id)??(await db.audio.get([this.owner,takeKey(t)]))?.data;
    if(!data) throw Error('テイクを読み込めません。');
    return data;
  }
  temporaryTakeData(id:string){return this.temporary.get(id);}
  async createTake(line:number,voice:string,text:string,seed:number,signal:AbortSignal){
    const owner=this.owner,epoch=this.epoch;
    if(!owner || this.loadingAudio || this.genRunning || this.jobsByHk.size) throw Error('一括生成を停止するか、完了を待ってください。');
    if(!voice.trim()||!text.trim()) throw Error('音声IDと読み上げ文を入力してください。');
    this.editingTake=true;this.emit('onStatusChange');
    try {
    const trimmed=text.trim();
    const chunks=this.standardPlan(voice.trim(),trimmed).chunks;
    const parts=chunks.length>1?chunks:[trimmed];
    const buffers:ArrayBuffer[]=[];
    for(const part of parts){
      if(signal.aborted) return;
      buffers.push(await this.fetchSpeech(voice.trim(),part,seed,signal));
    }
    const data=buffers.length===1?buffers[0]:concatWavBuffers(buffers);
    const ctx=new AudioContext();
    let seconds:number;
    try { seconds=(await ctx.decodeAudioData(data.slice(0))).duration; } finally {void ctx.close();}
    if(epoch!==this.epoch || signal.aborted) return;
    const t={id:uuid(),createdAt:Date.now(),line,voice:voice.trim(),text,seed,seconds};
    if(this.saveEnabled){
      await db.audio.put({owner,key:takeKey(t),data});
      if(epoch!==this.epoch) return;
      this.saved.add(takeKey(t));
    } else this.temporary.set(t.id,data);
    this.takes=[...this.takes,t];
    } finally {if(epoch===this.epoch){this.editingTake=false;this.emit('onStatusChange');}}
  }
  async choose(line:number,id:string){
    const epoch=this.epoch;
    if(this.saveEnabled){
      if(id) await db.audio.put({owner:this.owner,key:choiceKey(line),data:new TextEncoder().encode(id).buffer});
      else await db.audio.delete([this.owner,choiceKey(line)]);
    }
    if(epoch!==this.epoch) return;
    if(this.saveEnabled){
      if(id){this.saved.add(choiceKey(line));this.persistedChoices.set(line,id);}
      else{this.saved.delete(choiceKey(line));this.persistedChoices.delete(line);}
    }
    if(id) this.choices.set(line,id);else this.choices.delete(line);
    this.emit('onStatusChange');
  }
  async removeTake(t:Take){
    const epoch=this.epoch;
    if(this.choices.get(t.line)===t.id) throw Error('先に別のテイクか標準音声を選んでください。');
    const owner=this.owner;
    let removedChoiceLine:number|undefined;
    await db.transaction('rw',db.audio,async()=>{
      const choice=await db.audio.get([owner,choiceKey(t.line)]);
      if(choice && new TextDecoder().decode(choice.data)===t.id){await db.audio.delete([owner,choice.key]);removedChoiceLine=t.line;}
      await db.audio.delete([owner,takeKey(t)]);
      await db.audio.delete([owner,'note:'+t.id]);
    });
    if(epoch!==this.epoch) return;
    this.notes.delete(t.id);this.persistedNotes.delete(t.id);this.saved.delete('note:'+t.id);this.saved.delete(takeKey(t));this.temporary.delete(t.id);this.takes=this.takes.filter(x=>x.id!==t.id);
    if(removedChoiceLine!==undefined)this.persistedChoices.delete(removedChoiceLine);
    this.emit('onStatusChange');
  }
  chosen(line:number){const id=this.choices.get(line);return id?this.takes.find(t=>t.id===id&&t.line===line):undefined;}
  async standardAudio(owner:string,voice:string,text:string,line?:number){
    if(owner!==this.owner) throw Error('作品が切り替わりました。');
    if(line!==undefined && this.staleLines.has(line)) throw Error(`${lineNumber(line)}行目は音声確認待ちのため再生できません。台本から音声を確認してください。`);
    const plan=this.standardPlan(voice,text);
    const loaded=await Promise.all(plan.keys.map(async key=>{
      const data=this.cache.get(key)??(await db.audio.get([owner,key]))?.data;
      return data;
    }));
    if(loaded.every((data):data is ArrayBuffer=>!!data))return loaded;
    if(plan.legacyKey){
      const legacy=this.cache.get(plan.legacyKey)??(await db.audio.get([owner,plan.legacyKey]))?.data;
      if(legacy)return [legacy];
    }
    throw Error('未生成の音声があります。一括事前生成してください。');
  }
  async playPacked(line:number,keys:string[]){
    if(this.staleLines.has(line)){
      this.emit('onError',`${lineNumber(line)}行目の同梱音声は本文変更後の音声確認が済んでいないため再生できません。`);
      return;
    }
    this.haltPlayback();const seq=++this.playSeq,owner=this.owner;
    this.emit('onLineStart',line);
    try{
      for(const [part,key] of keys.entries()){
        const asset=await db.assets.get([owner,key]);
        if(seq!==this.playSeq)return;
        if(!asset || !asset.mime.startsWith('audio/'))throw Error();
        const result=await this.playAudioBuffer(await asset.blob.arrayBuffer(),seq,part===keys.length-1);
        if(seq!==this.playSeq)return;
        if(result!=='ended')throw Error();
      }
      this.emit('onLineEnd',line);
    }catch{if(seq===this.playSeq)this.emit('onError',`${lineNumber(line)}行目の同梱音声を再生できません。`);}
  }
  /** Nobody speaks for so long; what plays under the line is heard. */
  async playQuiet(line:number,ms:number){
    this.haltPlayback();const seq=++this.playSeq,rate=8000;
    this.emit('onLineStart',line);
    const result=await this.playAudioBuffer(wrapPcm16LeAsWav(new ArrayBuffer(Math.round(ms*rate/1000)*2),rate),seq);
    if(seq!==this.playSeq)return;
    if(result==='ended')this.emit('onLineEnd',line);else this.emit('onError','音響を再生できません。');
  }
  /** One material, or part of it. Says how it went; nothing is reported to the reader. */
  async playAsset(owner:string,name:string,range:{startMs?:number;endMs?:number}={}):Promise<'ended'|'stopped'|'error'>{
    this.haltPlayback();const seq=++this.playSeq;
    try{
      const asset=await db.assets.get([owner,name]);
      if(seq!==this.playSeq)return 'stopped';
      return asset?await this.playAudioBuffer(await asset.blob.arrayBuffer(),seq,true,range):'error';
    }catch{return seq===this.playSeq?'error':'stopped';}
  }
  async playTake(t:Take){
    if(this.staleLines.has(t.line)){
      this.emit('onError',`${t.line+1}行目は本文変更後の音声確認が済んでいないため、古い音声を再生できません。`);
      return;
    }
    this.haltPlayback();const seq=++this.playSeq;
    this.emit('onLineStart',t.line);
    try {
      const result=await this.playAudioBuffer(await this.takeData(t),seq);
      if(seq!==this.playSeq) return;
      if(result==='ended') this.emit('onLineEnd',t.line);
      else if(result==='error') throw Error();
    } catch {if(seq===this.playSeq) this.emit('onError','テイクを再生できませんでした。');}
  }

  async openAudio(owner:string) {
    this.resetTakes(); this.editingTake=false;
    this.staleLines.clear(); this.detachedChoices.clear();
    const epoch=++this.epoch;
    this.cancelTurn(); this.owner=owner; this.saved.clear(); this.cache.clear();
    this.errorHks.clear(); this.saveEnabled=false; this.storageWarning='';
    this.loadingAudio=!!owner; this.emit('onStatusChange');
    if(!owner) return;
    try {
      const keys=await db.audio.where('owner').equals(owner).primaryKeys();
      if(epoch!==this.epoch) return;
      this.saved=new Set(keys.map(k=>k[1]));
      this.saveEnabled=this.saved.delete('enabled');
      this.takes=Array.from(this.saved).filter(k=>k.startsWith('take:')).map(k=>JSON.parse(k.slice(5)) as Take).sort((a,b)=>(a.createdAt??0)-(b.createdAt??0));
      const choices=await db.audio.bulkGet(keys.filter(([,key])=>key.startsWith('choice:')||key.startsWith('note:')));
      if(epoch!==this.epoch) return;
      for(const row of choices) if(row){
        const text=new TextDecoder().decode(row.data);
        if(row.key.startsWith('note:'))this.notes.set(row.key.slice(5),text);
        else this.choices.set(Number(row.key.slice(7)),text);
      }
      this.persistedChoices=new Map(this.choices);
      this.persistedNotes=new Map(this.notes);
      const cart=await db.cartridges.get(owner);
      if(epoch!==this.epoch) return;
      this.staleLines=new Set(stalePlaybackLines(cart?.card.data.extensions?.byobu,line=>this.choices.has(line)));
    } catch { if(epoch===this.epoch) this.storageWarning='保存音声を確認できません。'; }
    finally { if(epoch===this.epoch){this.loadingAudio=false; this.emit('onStatusChange');} }
  }

  async setSaving(on:boolean,erase=false) {
    const owner=this.owner,epoch=this.epoch;
    if(!owner || this.loadingAudio) return;
    this.loadingAudio=true;this.storageWarning='';this.emit('onStatusChange');
    const conflictMsg='ほかの画面で音声の採用やメモが更新されています。再読み込みしてからやり直してください。';
    try {
      if(erase) await db.audio.where('owner').equals(owner).delete();
      else if(on) {
        const persistedChoices=new Map(this.choices),persistedNotes=new Map(this.notes);
        const data=[{owner,key:'enabled',data:new ArrayBuffer(0)},...Array.from(this.cache,([key,data])=>({owner,key,data})),...this.selections(),...Array.from(this.notes,([id,text])=>({owner,key:'note:'+id,data:new TextEncoder().encode(text).buffer}))];
        for(const t of this.takes){const buf=this.temporary.get(t.id);if(buf)data.push({owner,key:takeKey(t),data:buf});}
        await db.transaction('rw',db.audio,async()=>{
          const keys=await db.audio.where('owner').equals(owner).primaryKeys();
          verifyTakeNotes(keys,this.saved,data,conflictMsg);
          const existingRows=await db.audio.bulkGet(keys.filter(([,k])=>k.startsWith('choice:')||k.startsWith('note:')));
          const decoder=new TextDecoder(),dbChoices=new Map<number,string>(),dbNotes=new Map<string,string>();
          for(const row of existingRows){
            if(!row)continue;
            const text=decoder.decode(row.data);
            if(row.key.startsWith('note:'))dbNotes.set(row.key.slice(5),text);
            else dbChoices.set(Number(row.key.slice(7)),text);
          }
          const sameMap=<K>(a:Map<K,string>,b:Map<K,string>)=>a.size===b.size&&Array.from(a.entries()).every(([k,v])=>b.get(k)===v);
          if(!sameMap(dbChoices,this.persistedChoices)||!sameMap(dbNotes,this.persistedNotes)) throw Error(conflictMsg);
          await db.audio.bulkDelete(Array.from(this.saved).filter(k=>k.startsWith('choice:')).map(k=>[owner,k] as [string,string]));
          await db.audio.bulkPut(data);
        });
        if(epoch!==this.epoch) return;
        for(const key of this.saved)if(key.startsWith('choice:'))this.saved.delete(key);
        for(const row of data) if(row.key!=='enabled') this.saved.add(row.key);
        this.temporary.clear();
        this.persistedChoices=persistedChoices;
        this.persistedNotes=persistedNotes;
      } else await db.audio.delete([owner,'enabled']);
      if(epoch!==this.epoch) return;
      this.saveEnabled=on;
      if(erase){this.resetTakes();this.saved.clear();this.cache.clear();}
      else if(on) for(const key of this.cache.keys()) this.saved.add(key);
    } catch (e) { if(epoch===this.epoch) this.storageWarning=e instanceof WorkMoved||(e instanceof Error&&e.message===conflictMsg)?(e as Error).message:'保存設定を変更できません。空き容量を確認してください。'; }
    finally { if(epoch===this.epoch){ this.loadingAudio=false; this.emit('onStatusChange'); } }
  }

  get hasSaved(){return this.saved.size>0;}
  get batching(){return !!this.batch;}
  prepare(lines: Array<{voice:string; text:string; quoteIndex:number}>): void {
    this.batch=lines.values(); this.fillBatch();
  }

  private fillBatch() {
    if(this.filling) return;
    this.filling=true;
    try {
      while(this.batch && this.jobsByHk.size<24) {
        const next=this.batch.next();
        if(next.done){ this.batch=undefined; break; }
        const {voice,text,quoteIndex}=next.value;
        if(!voice || this.isFullyCached(voice,text)) continue;
        const job=this.createJob(voice,text,quoteIndex,false);
        if(!job.chunks.length) continue;
        const queued=this.jobsByHk.get(job.hk);
        if(queued) { queued.bulk=true; continue; }
        job.bulk=true;
        this.errorHks.delete(job.hk);
        this.enqueueJob(job,false);
      }
    } finally {this.filling=false;void this.pumpQueue();this.emit('onStatusChange');}
  }

  /**
   * Enqueue non-empty uncached (voice, text) pairs into the background
   * generation queue without interrupting any currently playing audio.
   */
  prefetchBatch(jobs: ReadonlyArray<{ voice: string; text: string }>): void {
    if (!jobs?.length) return;
    let added = false;
    const prevFilling = this.filling;
    this.filling = true;
    try {
      for (const item of jobs) {
        const voice = typeof item?.voice === 'string' ? item.voice.trim() : '';
        const text = typeof item?.text === 'string' ? item.text.trim() : '';
        if (!voice || !text) continue;
        if (this.isFullyCached(voice, text)) continue;
        const job = this.createJob(voice, text, -1, false);
        if (!job.chunks.length || this.jobsByHk.has(job.hk)) continue;
        this.errorHks.delete(job.hk);
        this.enqueueJob(job, false);
        added = true;
      }
    } finally {
      this.filling = prevFilling;
      if (added && !this.filling) {
        void this.pumpQueue();
        this.emit('onStatusChange');
      }
    }
  }

  getLineStatus(voice: string, text: string): TtsLineStatus {
    const hk = makeLineHashKey(voice, text);
    if (this.errorHks.has(hk)) return 'error';
    if (this.playingHk === hk) return 'playing';
    if (this.jobsByHk.has(hk)) return 'queued';
    if (this.isFullyCached(voice, text)) return 'cached';
    return 'idle';
  }

  // Readiness is independent of transient playing/queued UI status.
  measurementKey(owner:string,line:number,parts:string[]|undefined,voice:string,text:string){
    if(this.loadingAudio || owner!==this.owner)return undefined;
    const take=this.chosen(line);
    if(take)return JSON.stringify([this.epoch,'take',take.id]);
    if(parts?.length)return JSON.stringify([this.epoch,'embedded',parts]);
    if(!this.isFullyCached(voice,text))return null;
    const plan=this.standardPlan(voice,text);
    if(plan.keys.length&&plan.keys.every(key=>this.hasAudioKey(key)))return JSON.stringify([this.epoch,'standard',plan.keys]);
    if(this.legacyReady(plan.legacyKey))return JSON.stringify([this.epoch,'standard',[plan.legacyKey]]);
    return null;
  }

  isFullyCached(voice: string, text: string): boolean {
    const plan=this.standardPlan(voice,text);
    if(plan.keys.length&&plan.keys.every(key=>this.hasAudioKey(key)))return true;
    return this.legacyReady(plan.legacyKey);
  }

  /**
   * ユーザー操作起点で AudioContext を確実に resume し、LNA ヘッダ付きで 1チャンク生成する
   */
  async fetchSpeech(voice: string, speech: string, seed: number | null, signal?:AbortSignal): Promise<ArrayBuffer> {
    const ac = new AbortController();
    const abort=()=>ac.abort();
    signal?.addEventListener('abort',abort,{once:true});
    if(!signal) this.activeFetchAbort = ac;
    const timer = setTimeout(() => ac.abort(), this.config.timeoutMs);

    let apiKey = '';
    try {
      const opts = this.runtimeOptions();
      const caps = getTtsCapabilities(opts.provider, opts.model);
      const effectiveSeed = caps.seed ? seed : null;
      apiKey = getTtsSessionKey(opts.provider, opts.endpointUrl);

      let request: {
        url: string;
        headers: Record<string, string>;
        body: Record<string, unknown>;
        responseKind: 'wav' | 'pcm';
        pcmSampleRate?: number;
      };
      if (opts.provider === 'irodori') {
        const endpoint = validateTtsEndpointUrl(opts.endpointUrl);
        if (!endpoint.ok) throw Error(endpoint.error);
        // Irodori keeps the exact legacy payload builder and URL.
        const payload = buildTtsSpeechPayload(opts.model, voice, speech, effectiveSeed);
        request = {
          url: endpoint.url,
          headers: { 'Content-Type': 'application/json' },
          body: payload,
          responseKind: 'wav',
        };
      } else {
        request = buildTtsProviderRequest(opts, voice, speech, effectiveSeed, apiKey);
      }

      const space = inferTargetAddressSpace(opts.endpointUrl);
      const init: RequestInitWithLna = {
        method: 'POST',
        mode: 'cors',
        credentials: 'omit',
        headers: request.headers,
        body: JSON.stringify(request.body),
        signal: ac.signal,
      };
      if (space) {
        init.targetAddressSpace = space;
      }

      const res = await reach(request.url, init);
      if (!res.ok) {
        const bodyText = await res.text().catch(() => '');
        const safeBody = sanitizeTtsErrorText(bodyText, apiKey);
        throw new Error(sanitizeTtsErrorText(reason(res.status, safeBody), apiKey));
      }
      let buf = await res.arrayBuffer();
      if (!buf || buf.byteLength === 0) {
        throw new Error('empty audio');
      }
      if (request.responseKind === 'pcm' && !startsWithRiff(buf)) {
        buf = wrapPcm16LeAsWav(buf, request.pcmSampleRate ?? 44100, 1);
      }
      if(!signal){
        try{const decoded=await new OfflineAudioContext(1,1,48000).decodeAudioData(buf.slice(0));if(!decoded.length)throw Error()}
        catch{throw Error('生成結果を音声として読み取れません。再試行してください。')}
      }
      return buf;
    } catch (error) {
      if (apiKey && error instanceof Error) {
        const safe = sanitizeTtsErrorText(error.message, apiKey);
        if (safe !== error.message) throw new Error(safe);
      }
      throw error;
    } finally {
      signal?.removeEventListener('abort',abort);
      clearTimeout(timer);
      if (this.activeFetchAbort === ac) {
        this.activeFetchAbort = null;
      }
    }
  }

  /**
   * 接続テスト（権限プロンプトをユーザー操作起点で発火させる用途にも使える）
   */
  async testConnection(): Promise<{ ok: boolean; error?: string }> {
    try {
      if(this.generating||this.editingTake)return {ok:false,error:'音声生成が終わってから接続テストしてください。'};
      const opts = this.runtimeOptions();
      const caps = getTtsCapabilities(opts.provider, opts.model);
      const voice = defaultTtsTestVoice(opts);
      await this.fetchSpeech(voice, 'テスト', caps.seed ? opts.seed : null, new AbortController().signal);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  private async listElevenLabsVoices(endpointUrl: string): Promise<string[]> {
    const endpoint = validateTtsEndpointUrl(endpointUrl);
    if (!endpoint.ok) return [];
    const key = getTtsSessionKey('elevenlabs', endpointUrl);
    if (!key) return [];
    try {
      assertTtsKeyTransport(endpoint.url, key);
    } catch {
      return [];
    }
    const url = `${elevenLabsApiBase(endpoint.url)}/v1/voices?page_size=100`;
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 4000);
    try {
      const space = inferTargetAddressSpace(endpoint.url);
      const init: RequestInitWithLna = {
        method: 'GET',
        mode: 'cors',
        credentials: 'omit',
        headers: { 'xi-api-key': key },
        signal: ac.signal,
      };
      if (space) init.targetAddressSpace = space;
      const res = await fetch(url, init);
      if (!res.ok) return [];
      const json: unknown = await res.json();
      return extractVoiceList(json);
    } catch {
      return [];
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * TTS サーバーから利用可能な音声ID一覧を取得する（失敗しても決して例外を投げず [] を返す）
   */
  async listVoices(): Promise<string[]> {
    const raw = typeof this.config.endpointUrl === 'string' ? this.config.endpointUrl.trim() : '';
    if (!raw) return [];
    if (this.config.provider === 'openai') {
      return [...TTS_VOICE_SUGGESTIONS.openai];
    }
    if (this.config.provider === 'drama3') {
      return [...TTS_VOICE_SUGGESTIONS.drama3];
    }
    if (this.config.provider === 'elevenlabs') {
      return this.listElevenLabsVoices(raw);
    }
    let base: string;
    try {
      const parsed = new URL(raw);
      const basePath = parsed.pathname
        .replace(/\/v1\/audio\/speech\/?$/i, '')
        .replace(/\/audio\/speech\/?$/i, '')
        .replace(/\/+$/, '');
      base = `${parsed.origin}${basePath}`;
    } catch {
      return [];
    }

    const fetchCandidate = async (url: string): Promise<{ status: number; voices: string[] } | null> => {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 2500);
      try {
        const space = inferTargetAddressSpace(url);
        const init: RequestInitWithLna = {
          method: 'GET',
          mode: 'cors',
          credentials: 'omit',
          signal: ac.signal,
        };
        if (space) init.targetAddressSpace = space;
        const res = await fetch(url, init);
        if (!res.ok) return { status: res.status, voices: [] };
        const json: unknown = await res.json();
        return { status: res.status, voices: extractVoiceList(json) };
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }
    };

    try {
      const first = await fetchCandidate(`${base}/v1/voices`);
      if (!first) return [];
      if (first.status === 404) {
        const fallback = await fetchCandidate(`${base}/voices`);
        return fallback?.voices ?? [];
      }
      return first.voices;
    } catch {
      return [];
    }
  }

  /**
   * ブラウザ Web Audio API で ArrayBuffer（または Blob URL 等）を再生する
   */
  async playAudioBuffer(buf: ArrayBuffer, mySeq: number, last=true, range?: {startMs?:number;endMs?:number}): Promise<'ended' | 'stopped' | 'error'> {
    if (mySeq !== this.playSeq) return 'stopped';
    let waiting = true; this.starting += 1;
    const started = () => { if (waiting) { waiting = false; this.starting -= 1; } };
    try {
      if (!this.audioCtx) {
        this.audioCtx = new AudioContext();
      }
      if (this.audioPaused) {
        await this.audioCtx.suspend();
      } else if (this.audioCtx.state === 'suspended') {
        await this.audioCtx.resume();
      }
      const [decoded, startMix] = await Promise.all([
        this.audioCtx.decodeAudioData(buf.slice(0)), this.prepareMix?.(this.audioCtx)
      ]);
      if (mySeq !== this.playSeq) return 'stopped';
      const from = Math.max(0, Math.min(decoded.duration, (range?.startMs ?? 0) / 1000));
      const length = Math.min(decoded.duration, (range?.endMs ?? Infinity) / 1000) - from;
      if (range && !(length > 0)) return 'error';

      return await new Promise<'ended' | 'stopped'>((resolve) => {
        if (!this.audioCtx) {
          resolve('stopped');
          return;
        }
        const source = this.audioCtx.createBufferSource();
        source.buffer = decoded;
        source.connect(this.audioCtx.destination);
        this.currentSource = source; started();

        const ctx = this.audioCtx;
        const plan = startMix?.(length,last);
        const at = plan?.at ?? ctx.currentTime;
        // One silent frame marks an audio-clock boundary. Suspension freezes
        // both the markers and the scheduled sources without wall timers.
        const marker = (when:number) => {
          const node = ctx.createBufferSource();
          node.buffer = ctx.createBuffer(1,1,ctx.sampleRate);
          node.connect(ctx.destination);
          this.mixMarkers.add(node);
          node.start(when);
          return node;
        };
        const finish = plan && plan.until>at+length ? marker(plan.until) : source;
        finish.onended = () => {
          this.mixMarkers.delete(finish);
          if (this.currentSource === source) this.currentSource = null;
          resolve(mySeq === this.playSeq ? 'ended' : 'stopped');
        };
        if (range) source.start(at, from, length); else source.start(at);
        if (this.turnSpeaker) {
          // Heard only once it has gone through the device, which takes long over the air.
          const own = {}, stopShowing = speaks({ who: `${this.owner}:${this.turnSpeaker}`, speech: () => listenAhead(decoded, from, length, own), at: () => (ctx.state === 'running' ? ctx.currentTime - at - (ctx.outputLatency || 0) : null) });
          const hush = this.hushMouth = () => { forgetListener(own); stopShowing(); };
          source.addEventListener('ended', hush);
        }
        if (at>ctx.currentTime) {
          const onset = marker(at);
          onset.onended = () => {
            this.mixMarkers.delete(onset);
            if (mySeq===this.playSeq) this.emit('onPlaybackStart');
          };
        } else this.emit('onPlaybackStart');
      });
    } catch {
      return 'error';
    } finally { started(); }
  }

  /**
   * カートリッジ内の録音済み音声があればそれを優先再生し、無ければ TTS にフォールバックする
   */
  async playPreRecordedOrTts(
    assetUrl: string | null,
    voice: string | null,
    ttsText: string,
    quoteIndex: number,
  ): Promise<void> {
    if (assetUrl && this.staleLines.has(quoteIndex)) {
      this.emit('onError',`${lineNumber(quoteIndex)}行目の音声は本文変更後の音声確認が済んでいないため再生できません。`);
      return;
    }
    if (assetUrl) {
      this.haltPlayback();
      const mySeq = ++this.playSeq;
      this.emit('onLineStart', quoteIndex);
      try {
        const res = await fetch(assetUrl);
        const buf = await res.arrayBuffer();
        const st = await this.playAudioBuffer(buf, mySeq);
        if (mySeq !== this.playSeq) return;
        if (st === 'error') this.emit('onError', '音声を再生できませんでした');
        if (st === 'ended') {
          this.emit('onLineEnd', quoteIndex);
        }
      } catch {
        if (mySeq === this.playSeq) this.emit('onError', '音声に接続できませんでした');
        this.emit('onStatusChange');
      }
      return;
    }

    if (voice && ttsText) {
      await this.speak(voice, ttsText, quoteIndex);
    }
  }

  private mixMarkers = new Set<AudioBufferSourceNode>();
  private audioPaused=false;
  async pauseAudio(paused:boolean) {
    const seq=this.playSeq;
    this.audioPaused=paused;
    try {
      if(this.audioCtx)await (paused?this.audioCtx.suspend():this.audioCtx.resume());
      return this.audioPaused;
    } catch(error){
      if(seq===this.playSeq && this.audioPaused===paused)this.audioPaused=!paused;
      throw error;
    }
  }

  /** For callers outside: whoever was playing is told that it is over. */
  stopPlaybackOnly(): void { this.releaseTurn?.(); this.haltPlayback(); }
  private haltPlayback(): void {
    this.playingHk = null;
    this.playingLine = undefined;
    if(this.audioCtx && (this.audioPaused||this.audioCtx.state==='suspended')) void this.audioCtx.resume().catch(()=>{});
    this.audioPaused=false;
    this.playSeq++;
    for (const node of this.mixMarkers) node.stop();
    this.mixMarkers.clear();
    this.hushMouth?.(); this.hushMouth = undefined;
    if (this.currentSource) {
      try {
        this.currentSource.stop();
      } catch {
        // ignore
      }
      this.currentSource = null;
    }
    this.emit('onStatusChange');
  }

  stopAll(): void {
    this.batch=undefined;
    this.haltPlayback();
    for (const job of this.jobsByHk.values()) {
      job.cancelled = true;
      this.releaseWaiters(job);
    }
    this.jobsByHk.clear();
    this.genQueue.length = 0;
    if (this.activeFetchAbort) {
      this.activeFetchAbort.abort();
      this.activeFetchAbort = null;
    }
    this.emit('onStatusChange');
  }

  async speak(
    voice: string,
    text: string,
    quoteIndex = -1,
    siblings?: Array<{ voice: string; text: string; quoteIndex: number }>,
  ): Promise<void> {
    if (quoteIndex >= 0 && this.staleLines.has(quoteIndex)) {
      this.emit('onError', `${lineNumber(quoteIndex)}行目は本文または話者の変更後に音声を確認していないため再生できません。`);
      return;
    }
    const hk = makeLineHashKey(voice, text);
    this.errorHks.delete(hk);

    if (this.playingHk === hk) {
      const sameLine = this.playingLine === quoteIndex;
      this.haltPlayback();
      if (sameLine) return;
    }

    const existing = this.jobsByHk.get(hk);
    if (existing) {
      if (!existing.autoplay) {
        this.haltPlayback();
        existing.quoteIndex=quoteIndex;
        existing.autoplay = true;
        const qi = this.genQueue.indexOf(existing);
        if (qi > 0) {
          this.genQueue.splice(qi, 1);
          this.genQueue.unshift(existing);
        }
        void this.playJob(existing);
        return;
      }
      if (existing.quoteIndex === quoteIndex) {
        this.cancelJob(hk);
        return;
      }
      this.haltPlayback();
      existing.quoteIndex = quoteIndex;
      void this.playJob(existing);
      return;
    }

    const mode = this.config.queueMode;
    if (mode === 'single') {
      this.haltPlayback();
      const job = this.enqueueJob(this.createJob(voice, text, quoteIndex, true), true);
      void this.playJob(job);
      return;
    }

    if (mode === 'batch') {
      this.purgeBackground();
      const job = this.enqueueJob(this.createJob(voice, text, quoteIndex, true), true);
      void this.playJob(job);
      if (siblings) {
        for (const sib of siblings) {
          const sh = makeLineHashKey(sib.voice, sib.text);
          if (sh === hk || this.jobsByHk.has(sh) || this.isFullyCached(sib.voice, sib.text)) continue;
          this.enqueueJob(this.createJob(sib.voice, sib.text, sib.quoteIndex, false), false);
        }
      }
      return;
    }

    // A案: 再生中でなければ即再生、再生中なら裏で生成
    const idle = this.playingHk === null;
    if (!idle && this.isFullyCached(voice, text)) {
      this.haltPlayback();
      const jc = this.enqueueJob(this.createJob(voice, text, quoteIndex, true), true);
      void this.playJob(jc);
      return;
    }
    const ja = this.enqueueJob(this.createJob(voice, text, quoteIndex, idle), idle);
    if (ja.autoplay) {
      void this.playJob(ja);
    }
  }

  private createJob(voice: string, text: string, quoteIndex: number, autoplay: boolean): TtsJob {
    const plan=this.standardPlan(voice,text);
    const newReady=plan.keys.length>0&&plan.keys.every(key=>this.hasAudioKey(key));
    const useLegacy=!newReady&&this.legacyReady(plan.legacyKey);
    return {
      hk: makeLineHashKey(voice, text),
      quoteIndex,
      voice,
      text,
      chunks: useLegacy?[normalizeTtsTextForProvider(this.config.provider,text,this.config.periodMode)].filter(Boolean):plan.chunks,
      seed: this.config.seed,
      periodMode: this.config.periodMode,
      autoplay,
      cancelled: false,
      made: new Map(),
    };
  }

  private enqueueJob(job: TtsJob, front: boolean): TtsJob {
    const old = this.jobsByHk.get(job.hk);
    if (old && old !== job) old.cancelled = true;
    this.jobsByHk.set(job.hk, job);
    if (front) this.genQueue.unshift(job);
    else this.genQueue.push(job);
    if(!this.filling){void this.pumpQueue();this.emit('onStatusChange');}
    return job;
  }

  private cancelJob(hk: string): void {
    const job = this.jobsByHk.get(hk);
    if (!job) return;
    job.cancelled = true;
    this.releaseWaiters(job);
    this.jobsByHk.delete(hk);
    const qi = this.genQueue.indexOf(job);
    if (qi >= 0) this.genQueue.splice(qi, 1);
    if (this.genRunning === job && this.activeFetchAbort) {
      this.activeFetchAbort.abort();
    }
    this.emit('onStatusChange');
  }

  private purgeBackground(): void {
    const keep: TtsJob[] = [];
    for (const j of this.genQueue) {
      if (j.autoplay) keep.push(j);
      else {
        j.cancelled = true;
        this.jobsByHk.delete(j.hk);
      }
    }
    this.genQueue = keep;
  }

  private remember(key: string, buf: ArrayBuffer): void {
    if (this.cache.size >= this.cacheMax) {
      const first = this.cache.keys().next().value;
      if (first) this.cache.delete(first);
    }
    this.cache.set(key, buf);
    this.resolveWaiters(key, buf);
  }

  private waitForChunk(key: string, job: TtsJob): Promise<ArrayBuffer | null> {
    const hit = this.cache.get(key);
    if (hit) {this.cache.delete(key);this.cache.set(key,hit);return Promise.resolve(hit);}
    // Made, but gone from the cache since: nobody would tell of it a second time.
    const made = job.made.get(key);
    if (made) return Promise.resolve(made);
    // Over already: what it has not made by now does not come any more.
    if (this.jobsByHk.get(job.hk) !== job) return Promise.resolve(null);
    return new Promise((resolve) => {
      const list = this.waiters.get(key) ?? [];
      list.push({ job, done: resolve });
      this.waiters.set(key, list);
    });
  }

  private resolveWaiters(key: string, buf: ArrayBuffer | null): void {
    const list = this.waiters.get(key);
    if (!list) return;
    this.waiters.delete(key);
    for (const one of list) one.done(buf);
  }

  /** Nothing more comes of this job. One that has taken its place, for the same line and maybe another server, goes on being waited for. */
  private releaseWaiters(job: TtsJob): void {
    for (const [key, list] of [...this.waiters]) {
      const rest = list.filter((one) => one.job !== job);
      if (rest.length === list.length) continue;
      if (rest.length) this.waiters.set(key, rest); else this.waiters.delete(key);
      for (const one of list) if (one.job === job) one.done(null);
    }
  }

  private async pumpQueue(): Promise<void> {
    if (this.genRunning) return;
    const job = this.genQueue.shift();
    if (!job) return;
    this.genRunning = job;

    try {
      for (const chunk of job.chunks) {
        if (job.cancelled) break;
        const key = this.chunkKey(job.voice, chunk, job.seed, job.periodMode);
        if (this.cache.has(key)) {
          job.made.set(key, this.cache.get(key)!);
          this.resolveWaiters(key, this.cache.get(key)!);
          continue;
        }
        const owner=this.owner;
        if(owner && this.saved.has(key)) {
          const record=await db.audio.get([owner,key]);
          if(job.cancelled) break;
          if(record){job.made.set(key,record.data);this.remember(key,record.data);continue;}
          this.saved.delete(key);
        }
        const buf = await this.fetchSpeech(job.voice, chunk, job.seed);
        if(!job.cancelled && owner && this.saveEnabled){
          try {
            await db.audio.put({owner,key,data:buf});
            if(owner===this.owner) this.saved.add(key);
          } catch (e) {
            if(owner===this.owner){this.saveEnabled=false;this.batch=undefined;this.storageWarning=e instanceof WorkMoved?e.message:'音声保存に失敗しました。空き容量を確認してください。';}
          }
        }
        if (job.cancelled) break;
        job.made.set(key, buf);
        this.remember(key, buf);
      }
    } catch (error) {
      if (!job.cancelled) {
        const detail=error instanceof Error?error.message:'接続に失敗しました';
        const message=error instanceof Error&&error.cause&&unanswered(error.cause)?detail:`${job.voice}：${detail.includes('no voice named')?'音声IDが未登録です。 ':''}${detail}`;
        this.errorHks.set(job.hk,message);
        // Told by the play when it comes to what is missing: the parts before it may still be heard.
        job.failed=message;
      }
    } finally {
      if (this.jobsByHk.get(job.hk) === job) this.jobsByHk.delete(job.hk);
      this.releaseWaiters(job);
      this.genRunning = null;
      if(this.batch) this.fillBatch();
      this.emit('onStatusChange');
      void this.pumpQueue();
    }
  }

  private async playJob(job: TtsJob): Promise<void> {
    const mySeq = ++this.playSeq;
    this.playingHk = job.hk;
    this.playingLine = job.quoteIndex;
    this.emit('onLineStart', job.quoteIndex);
    this.emit('onStatusChange');

    let completed = true, missing = false;
    for (const [part,chunk] of job.chunks.entries()) {
      if (mySeq !== this.playSeq) {
        completed = false;
        break;
      }
      const key = this.chunkKey(job.voice, chunk, job.seed, job.periodMode);
      const buf = await this.waitForChunk(key, job);
      if (!buf || mySeq !== this.playSeq) {
        completed = false;
        missing = !buf;
        break;
      }
      const st = await this.playAudioBuffer(buf, mySeq, part===job.chunks.length-1);
      if (st !== 'ended') {
        completed = false;
        if (st === 'error') { this.cache.delete(key);this.saved.delete(key);this.errorHks.set(job.hk,'再生失敗'); this.emit('onError', '音声を再生できませんでした'); }
        break;
      }
    }

    if (mySeq === this.playSeq) {
      this.playingHk = null;
      this.playingLine = undefined;
      if (completed) {
        this.emit('onLineEnd', job.quoteIndex);
      } else if (missing && job.failed) {
        this.emit('onError', job.failed);
      }
      this.emit('onStatusChange');
    }
  }
}

export const ttsClient = new IrodoriTtsClient();