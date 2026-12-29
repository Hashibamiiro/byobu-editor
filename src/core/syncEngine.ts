import type { FufVars } from '../types/fuf';
import type {
  ByobuScene,
  ByobuSceneStage,
  ParsedProseResult,
  SyncAction,
  SyncVisualState,
} from '../types/scenes';
import { getVar } from './varParser';
import { LEGACY_FUF_MAX_ACTORS } from '../types/cast.ts';

/**
 * 単一の SyncAction を SyncVisualState へ畳み込む純粋関数
 */
export function applySyncAction(
  prev: SyncVisualState,
  action: SyncAction,
  slotByCharId: Record<string, number>,
): SyncVisualState {
  switch (action.type) {
    case 'image':
      return { ...prev, overrideImage: action.asset };
    case 'focus':
      return {
        ...prev,
        viewMode: 'multi',
        focusSlot: action.slot,
        overrideImage: '',
      };
    case 'portrait': {
      const slot = slotByCharId[action.charId] ?? prev.activeCharSlot;
      return {
        ...prev,
        viewMode: 'char_portrait',
        activeCharSlot: slot,
        overrideImage: '',
        portraitSel: {
          ...prev.portraitSel,
          [action.charId]: action.stageOrAsset,
        },
      };
    }
    case 'act': {
      const slot = slotByCharId[action.charId] ?? prev.activeCharSlot;
      return {
        ...prev,
        viewMode: 'char_act',
        activeCharSlot: slot,
        overrideImage: '',
        actSel: {
          ...prev.actSel,
          [action.charId]: action.stageOrAsset,
        },
      };
    }
    case 'tab':
      return { ...prev, tab: action.tab };
    case 'outfit':
      return { ...prev, outfit: action.outfit };
    default:
      return prev;
  }
}

/**
 * FufVars からキャラID -> スロット番号 (legacy 1..5) と 名前 -> スロット番号 の逆引き表を作る
 */
export function buildCharSlotMaps(vars: FufVars): {
  slotByCharId: Record<string, number>;
  slotByName: Record<string, number>;
} {
  const slotByCharId: Record<string, number> = {};
  const slotByName: Record<string, number> = {};
  const scnt = parseInt(getVar(vars, 'fuf_scnt', '0'), 10) || 0;

  for (let slot = 1; slot <= scnt && slot <= LEGACY_FUF_MAX_ACTORS; slot++) {
    const cid = getVar(vars, `fuf_sn${slot}`);
    const fullName = getVar(vars, `fuf_snm${slot}`);
    const givenName = getVar(vars, `fuf_sgv${slot}`);
    if (cid) slotByCharId[cid] = slot;
    if (fullName) slotByName[fullName] = slot;
    if (givenName) slotByName[givenName] = slot;
  }
  return { slotByCharId, slotByName };
}

/**
 * 本文 ↔ 画像 ↔ 音声 の双方向タイムライン同期エンジン
 */
export class TimelineSyncEngine {
  private manualOverride = false;
  private initialState: SyncVisualState;

  constructor(initialState?: Partial<SyncVisualState>) {
    this.initialState = {
      viewMode: 'multi',
      activeCharSlot: 1,
      focusSlot: 0,
      overrideImage: '',
      portraitSel: {},
      actSel: {},
      tab: '',
      ...initialState,
    };
  }

  /** 利用者が手動で画像タブを操作した時は自動同期を一時停止する */
  setManualOverride(flag: boolean): void {
    this.manualOverride = flag;
  }

  isManualOverride(): boolean {
    return this.manualOverride;
  }

  /**
   * 決定論的リプレイ:
   * 巻き戻し・シーク・リピート時も破綻しないよう、先頭から targetQuoteIndex の
   * start または end までの状態を畳み込んで返す
   */
  computeStateAt(
    parsed: ParsedProseResult,
    vars: FufVars,
    targetQuoteIndex: number,
    phase: 'start' | 'end',
  ): SyncVisualState {
    const { slotByCharId, slotByName } = buildCharSlotMaps(vars);
    let state: SyncVisualState = { ...this.initialState };

    for (const gm of parsed.globalMarkers) {
      state = applySyncAction(state, gm.action, slotByCharId);
    }

    for (const line of parsed.lines) {
      if (line.quoteIndex > targetQuoteIndex) break;

      // 話者名に基づく暗黙フォーカス（legacy 1〜5人表示中かつ明示マーカー前）
      if (line.speaker && slotByName[line.speaker]) {
        state = { ...state, focusSlot: slotByName[line.speaker] };
      }

      for (const act of line.startMarkers) {
        state = applySyncAction(state, act, slotByCharId);
      }

      if (line.quoteIndex === targetQuoteIndex && phase === 'start') {
        break;
      }

      for (const act of line.endMarkers) {
        state = applySyncAction(state, act, slotByCharId);
      }
    }

    return state;
  }

  /**
   * 方向1: 音声再生の開始/終了イベントに応じた画像状態算出
   * 手動オーバーライド中でも、明示的マーカーがある場合は再同期するオプション付き
   */
  onPlaybackEvent(
    parsed: ParsedProseResult,
    vars: FufVars,
    quoteIndex: number,
    phase: 'start' | 'end',
  ): SyncVisualState | null {
    const line = parsed.lines[quoteIndex];
    const hasExplicit =
      line && (phase === 'start' ? line.startMarkers.length > 0 : line.endMarkers.length > 0);

    if (this.manualOverride) {
      if (!hasExplicit) return null;
      this.manualOverride = false;
    }

    return this.computeStateAt(parsed, vars, quoteIndex, phase);
  }

  /**
   * 方向2: 左サイド場面・右サイド進行度の「確定」時、本文・画像・音声を解決する
   */
  resolveSceneStageSelection(
    scenes: ByobuScene[],
    sceneId: string,
    stageIndex: number,
  ): {
    scene: ByobuScene;
    stage: ByobuSceneStage;
    nextStageIndex: number | null;
  } | null {
    const scene = scenes.find((s) => s.id === sceneId);
    if (!scene) return null;
    const stage = scene.stages.find((st) => st.index === stageIndex) ?? scene.stages[0];
    if (!stage) return null;

    const next = scene.stages.find((st) => st.index > stage.index);
    return {
      scene,
      stage,
      nextStageIndex: stage.autoNext && next ? next.index : null,
    };
  }
}
