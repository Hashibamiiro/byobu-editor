import type { CharxCardJson, RisuChatMessage } from './charx';
import type { ByobuScenesManifest } from './scenes';
import type { ChatStageSnapshot } from '../core/chatStageParser';
import type { SessionMemoryState } from '../core/longTermMemory';
import type { WorldManualEvent } from '../core/interactiveBoard';
import type { SessionBackdrop, SessionBackdropEvent } from '../core/backdrop';
import type { ChatScriptContext, ScriptSent } from '../core/scriptContext';
import type { Episode } from '../core/episodes';

export interface ChatMessage extends RisuChatMessage {
  id?: string;
  swipes?: string[];
  activeSwipe?: number;
  stageSnapshots?: Array<ChatStageSnapshot | undefined>;
  /** Which variants ended at the length limit. */
  cuts?: boolean[];
  /** By variant: how much of the script it was written from, when that was not all of it. */
  scriptSent?: Array<ScriptSent | null>;
  /** By variant: the first message the AI was given with it, when not all of them were. */
  sentFrom?: Array<string | null>;
  elapsedMs?: number;
  presetName?: string;
  /** Stage backdrop confirmed by the board action this message was sent for. */
  backdrop?: SessionBackdrop;
  /** Pin this message moves to when its backdrop could not be used. */
  locationId?: string;
}

export interface CartridgeRecord {
  /** Another one whenever a backup has put this work here: it may have the id of one that was here before. Of this browser only, never written into a file. */
  workFileInstance?: string;
  id: string;
  name: string;
  fileName: string;
  importedAt: number;
  card: CharxCardJson;
  assetCount: number;
  sceneManifest?: ByobuScenesManifest;
}

export interface AssetRecord {
  /** Local write revision; old rows may not have one. Never use as a public asset identifier. */
  annotationRevision?: string;
  cartridgeId: string;
  name: string;
  mime: string;
  blob: Blob;
}

export interface SessionRecord {
  id: string;
  cartridgeId: string;
  /** 'memory': no chat, but an episode the reader has kept from one. It is never in the list of chats. */
  kind?: 'chat' | 'risu' | 'memory';
  episode?: Episode;
  title: string;
  updatedAt: number;
  fmIndex: number;
  messages: ChatMessage[];
  scriptstate: Record<string, string>;
  memory?: SessionMemoryState;
  worldManualEvents?: WorldManualEvent[];
  /** Board backdrops confirmed without sending a message. */
  backdropEvents?: SessionBackdropEvent[];
  worldVars?: Record<string, unknown>;
  engineOptionIds?: Record<string, string[]>;
  /** The script as it was when this chat began. */
  scriptContext?: ChatScriptContext;
  /** The author took the script out of this chat before it began. */
  scriptContextOff?: boolean;
}

export type ChatSession = SessionRecord;

export interface PrefRecord {
  key: string;
  value: unknown;
}
