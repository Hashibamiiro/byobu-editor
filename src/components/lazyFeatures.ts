import type {MutableRefObject} from 'react';
import type {AssetRecord, CartridgeRecord} from '../types/storage';
import type {SoundTrack} from '../core/sound';
import {createLazyLoader} from '../core/lazyLoad';
import {createLazyFeature} from './LazyFeature';

export type SoundEditorProps = {
  work: CartridgeRecord;
  line: number;
  close: () => void;
  guard?: MutableRefObject<(() => boolean) | null>;
};

export type SoundAssetsProps = {
  work: CartridgeRecord;
  rows: SoundTrack[];
  imports: AssetRecord[];
  standalone?: boolean;
  onClose?: () => void;
};

export type TheatreEditorProps = {
  work: CartridgeRecord;
  players: string[];
  index: number;
  kind: string;
  bg: string;
  lock: number;
  playing: boolean;
  select: (i: number) => void;
  onClose: () => void;
  guard: MutableRefObject<(() => boolean) | null>;
  underCurtain: boolean;
  backdropSession?: { key: string; cue: import('../core/backdrop').BackdropCue } | null;
};

export type TakeEditorProps = {
  parts?: string[];
  line: number;
  name: string;
  voice: string;
  voices: string[];
  text: string;
  close: () => void;
  guard?: MutableRefObject<(() => boolean) | null>;
};

export type ScriptEditorProps = {
  work: CartridgeRecord;
};

export type CastManagerProps = {
  onClose: () => void;
};

export type NewWorkProps = {
  onClose: () => void;
};

export type LlmSettingsProps = {
  onClose: () => void;
};

export type WorldBoardEditorProps = {
  onClose: () => void;
};

export type ImageGenProps = {
  onClose: () => void;
};

export type SfxGenProps = {
  onClose: () => void;
};

export type SceneGenProps = {
  onClose: () => void;
};

export const SoundEditorFeature = createLazyFeature<SoundEditorProps>(() =>
  import('./RightPane/SoundEditor').then((module) => module.SoundEditor),
);

export const SoundAssetsFeature = createLazyFeature<SoundAssetsProps>(() =>
  import('./RightPane/SoundAssets').then((module) => module.SoundAssets),
);

export const TheatreEditorFeature = createLazyFeature<TheatreEditorProps>(() =>
  import('./RightPane/TheatreStage').then((module) => module.TheatreStage),
);

export const TakeEditorFeature = createLazyFeature<TakeEditorProps>(() =>
  import('./LeftPane/TakeEditor').then((module) => module.TakeEditor),
);

export const ScriptEditorFeature = createLazyFeature<ScriptEditorProps>(() =>
  import('./LeftPane/ScriptEditor').then((module) => module.ScriptEditor),
);

export const CastManagerFeature = createLazyFeature<CastManagerProps>(() =>
  import('./RightPane/CastManager').then((module) => module.CastManager),
);

export const NewWorkFeature = createLazyFeature<NewWorkProps>(() =>
  import('./NewWorkModal').then((module) => module.NewWorkModal),
);

export const LlmSettingsFeature = createLazyFeature<LlmSettingsProps>(() =>
  import('./LlmSettingsModal').then((module) => module.LlmSettingsModal),
);

export const WorldBoardEditorFeature = createLazyFeature<WorldBoardEditorProps>(() =>
  import('./WorldBoardEditorModal').then((module) => module.WorldBoardEditorModal),
);

export const ImageGenFeature = createLazyFeature<ImageGenProps>(() =>
  import('./ImageGenModal').then((module) => module.ImageGenModal),
);

export const SfxGenFeature = createLazyFeature<SfxGenProps>(() =>
  import('./SfxGenModal').then((module) => module.SfxGenModal),
);

export const SceneGenFeature = createLazyFeature<SceneGenProps>(() =>
  import('./SceneGenModal').then((module) => module.SceneGenModal),
);

// Heavy ZIP-related modules are only fetched when an import/export/backup action runs.
export const loadBackupModule = createLazyLoader(() => import('../core/backup'));
export const loadProjectModule = createLazyLoader(() => import('../core/project'));
export const loadCharxParserModule = createLazyLoader(() => import('../core/charxParser'));
export const loadPackAudioModule = createLazyLoader(() => import('../core/packAudio'));
