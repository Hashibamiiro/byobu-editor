import { ASR_CONFIG_STORAGE_KEY, defaultAsrConfig, parseAsrConfig, sanitizeAsrConfig, type AsrConfig } from './asrConfig.ts';
import { chosenOf, sharedSetting, storeSetting } from './browserLocalStorage.ts';
import { defaultImageGenConfig, IMAGE_GEN_CONFIG_STORAGE_KEY, parseImageGenConfig, sanitizeImageGenConfig, type ImageGenConfig } from './imageGenConfig.ts';
import { defaultSfxGenConfig, parseSfxGenConfig, sanitizeSfxGenConfig, SFX_GEN_CONFIG_STORAGE_KEY, type SfxGenConfig } from './sfxGenConfig.ts';

/** The settings of the windows for pictures, sounds and transcripts. They, too, may be open in several tabs. */
export const imageGenSetting = sharedSetting<ImageGenConfig>(IMAGE_GEN_CONFIG_STORAGE_KEY, parseImageGenConfig,
  (v) => storeSetting(IMAGE_GEN_CONFIG_STORAGE_KEY, JSON.stringify(sanitizeImageGenConfig(v))), { tidy: chosenOf<ImageGenConfig>('presets', 'activePresetId', defaultImageGenConfig) });
export const sfxGenSetting = sharedSetting<SfxGenConfig>(SFX_GEN_CONFIG_STORAGE_KEY, parseSfxGenConfig,
  (v) => storeSetting(SFX_GEN_CONFIG_STORAGE_KEY, JSON.stringify(sanitizeSfxGenConfig(v))), { tidy: chosenOf<SfxGenConfig>('presets', 'activePresetId', defaultSfxGenConfig) });
export const asrSetting = sharedSetting<AsrConfig>(ASR_CONFIG_STORAGE_KEY, parseAsrConfig,
  (v) => storeSetting(ASR_CONFIG_STORAGE_KEY, JSON.stringify(sanitizeAsrConfig(v))), { tidy: chosenOf<AsrConfig>('presets', 'activePresetId', defaultAsrConfig) });
