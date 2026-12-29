import type { ViewMode } from './fuf';

export interface ByobuSceneStage {
  index: number;
  label: string;
  image: string;
  outfit?: string;
  text: string;
  audio?: string;
  ttsText?: string;
  autoNext?: boolean;
  autoNextDelayMs?: number;
}

export interface ByobuScene {
  id: string;
  charId: string;
  label: string;
  stages: ByobuSceneStage[];
}

export interface ByobuScenesManifest {
  version: number;
  scenes: ByobuScene[];
}

export type MarkerTiming = 'start' | 'end';

export type SyncAction =
  | { type: 'image'; asset: string }
  | { type: 'portrait'; charId: string; stageOrAsset: string }
  | { type: 'act'; charId: string; stageOrAsset: string }
  | { type: 'focus'; slot: number }
  | { type: 'tab'; tab: '' | 'map' | 'look' | 'app' | 'inv' }
  | { type: 'outfit'; outfit: string };

export interface ParsedMarker {
  raw: string;
  timing: MarkerTiming;
  action: SyncAction;
  /** 紐づく台詞インデックス（-1 = 本文先頭・台詞前） */
  quoteIndex: number;
  /** テキスト内での出現順 */
  order: number;
}

export interface ParsedDialogueLine {
  quoteIndex: number;
  speaker: string | null;
  outfitLabel: string;
  text: string;
  startMarkers: SyncAction[];
  endMarkers: SyncAction[];
}

export interface ParsedProseResult {
  /** [[FUF]] と [[byobu:...]] を除去した表示用本文 */
  cleanText: string;
  lines: ParsedDialogueLine[];
  markers: ParsedMarker[];
  /** 台詞に紐づかない先頭/末尾マーカー */
  globalMarkers: ParsedMarker[];
}

export interface SyncVisualState {
  viewMode: ViewMode;
  activeCharSlot: number;
  focusSlot: number;
  overrideImage: string;
  portraitSel: Record<string, string>;
  actSel: Record<string, string>;
  tab: '' | 'map' | 'look' | 'app' | 'inv';
  outfit?: string;
}
