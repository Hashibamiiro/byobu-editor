import type { FufVars } from '../types/fuf';
import type { ByobuScene, ByobuScenesManifest, ByobuSceneStage } from '../types/scenes';
import { getVar, nonEmpty, parseActStages } from './varParser';
import { LEGACY_FUF_MAX_ACTORS } from '../types/cast.ts';

/**
 * .charx 内の byobu/scenes.json バイナリをパースして正規化する
 */
export function parseScenesManifest(rawBytes: Uint8Array): ByobuScenesManifest {
  const text = new TextDecoder('utf-8').decode(rawBytes);
  const parsed = JSON.parse(text) as Partial<ByobuScenesManifest>;

  if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.scenes)) {
    throw new Error('byobu/scenes.json の形式が不正です（version: 1 と scenes 配列が必要です）。');
  }

  const scenes: ByobuScene[] = [];
  for (const s of parsed.scenes) {
    if (!s || !s.id || !s.charId || !Array.isArray(s.stages)) continue;
    const stages: ByobuSceneStage[] = s.stages
      .filter((st) => st && typeof st.index === 'number' && nonEmpty(st.image))
      .map((st) => ({
        index: st.index,
        label: st.label || `段階 ${st.index + 1}`,
        image: st.image,
        outfit: st.outfit,
        text: st.text ?? '',
        audio: st.audio,
        ttsText: st.ttsText,
        autoNext: Boolean(st.autoNext),
        autoNextDelayMs: typeof st.autoNextDelayMs === 'number' ? st.autoNextDelayMs : undefined,
      }))
      .sort((a, b) => a.index - b.index);

    if (stages.length > 0) {
      scenes.push({
        id: s.id,
        charId: s.charId,
        label: s.label || s.id,
        stages,
      });
    }
  }

  return {
    version: 1,
    scenes,
  };
}

/**
 * 互換アダプタ: byobu/scenes.json が無い既存カートリッジでも
 * fuf_ca{slot} + byobu_scene_text_{charId}_{index} / byobu_scene_audio_{charId}_{index}
 * から同等の ByobuScene[] を構築する
 */
export function buildScenesFromFufVars(vars: FufVars): ByobuScene[] {
  const scnt = parseInt(getVar(vars, 'fuf_scnt', '0'), 10) || 0;
  const scenes: ByobuScene[] = [];

  // Legacy FUF cartridges remain compatible with the original 1..5 slots.
  for (let slot = 1; slot <= scnt && slot <= LEGACY_FUF_MAX_ACTORS; slot++) {
    const charId = getVar(vars, `fuf_sn${slot}`);
    if (!nonEmpty(charId)) continue;

    const actData = parseActStages(vars, slot);
    if (actData.items.length === 0) continue;

    const stages: ByobuSceneStage[] = actData.items.map((item, idx) => {
      const textKey = `byobu_scene_text_${charId}_${idx}`;
      const audioKey = `byobu_scene_audio_${charId}_${idx}`;
      return {
        index: idx,
        label: item.label,
        image: item.asset,
        text: getVar(vars, textKey, ''),
        audio: getVar(vars, audioKey, '') || undefined,
        autoNext: idx + 1 < actData.items.length,
      };
    });

    scenes.push({
      id: `${charId}_act`,
      charId,
      label: actData.actLabel || '場面',
      stages,
    });
  }

  return scenes;
}
