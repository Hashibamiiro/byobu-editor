export type FufVars = Record<string, string>;

export interface PortraitStageItem {
  label: string;
  asset: string;
  isBonus: boolean;
}

export interface ActStageItem {
  label: string;
  asset: string;
}

export type ViewMode = 'multi' | 'char_portrait' | 'char_act';
export type MobileDrawerMode = '' | 'panel' | 'sw' | 'act';
export type OverlayMode = '' | 'settings';

export type ThemeName =
  | 'Byobu'
  | 'Tankin'
  | 'nEverforest'
  | 'Zenbones'
  | 'Vesper'
  | 'Miasma'
  | 'Bearded Ruby'
  | 'Duskfox'
  | 'Light Owl'
  | 'Lackluster'
  | 'Default';

export interface UiPrefs {
  theme: ThemeName;
  themeVersion?: 2;
  nameMode?: 'auto'|'horizontal'|'vertical'|'off';
  bundleActTabs: boolean;
  cropX: Record<string, number>;
  ttsEndpoint: string;
  ttsModel: string;
}


export interface SceneSelection {
  slot: number;
  charId: string;
  position: string;
  progress: string;
  asset: string;
  text?: string;
  audio?: string;
  ttsText?: string;
  autoNext?: boolean;
  autoNextDelayMs?: number;
  sceneId?: string;
  stageIndex?: number;
}
