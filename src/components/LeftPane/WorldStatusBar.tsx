import React, { useMemo } from 'react';
import { useViewerStore } from '../../store/useViewerStore';
import { extractWorldManifest } from '../../core/interactiveBoard';
import { closeBoard, closeEpisode, openBoard, shelfOf, useEpisodes } from '../../store/episodes';
import { changeLayout, useIsMobile, useLayout } from '../../hooks/useIsMobile';
import { ImageGenFeature, SceneGenFeature, SfxGenFeature } from '../lazyFeatures';

export const WorldStatusBar: React.FC = () => {
  const activeCartridge = useViewerStore((s) => s.activeCartridge);
  const leftViewMode = useViewerStore((s) => s.leftViewMode);
  const setLeftViewMode = useViewerStore((s) => s.setLeftViewMode);
  const activeBoardId = useViewerStore((s) => s.activeBoardId);
  const setActiveBoardId = useViewerStore((s) => s.setActiveBoardId);
  const worldLocationId = useViewerStore((s) => s.worldLocationId);
  const worldStatusOverrides = useViewerStore((s) => s.worldStatusOverrides);
  const engineUi = useViewerStore((s) => s.engineUi);
  const boardEditorOpen = useViewerStore((s) => s.boardEditorOpen);
  const boardEditorDirty = useViewerStore((s) => s.boardEditorDirty);
  const setBoardEditorOpen = useViewerStore((s) => s.setBoardEditorOpen);
  const imageGenOpen = useViewerStore((s) => s.imageGenOpen);
  const setImageGenOpen = useViewerStore((s) => s.setImageGenOpen);
  const sfxGenOpen = useViewerStore((s) => s.sfxGenOpen);
  const sceneGenOpen = useViewerStore((s) => s.sceneGenOpen);
  const setSceneGenOpen = useViewerStore((s) => s.setSceneGenOpen);
  const studioOpen = imageGenOpen || sfxGenOpen || sceneGenOpen;
  const setSfxGenOpen = useViewerStore((s) => s.setSfxGenOpen);
  const isMobile = useIsMobile();
  const memories = useViewerStore((s) => s.memories), remembering = useEpisodes((s) => s.board || !!s.open), recalling = useEpisodes((s) => !!s.open);
  const hasMemories = useMemo(() => shelfOf(activeCartridge, memories).length > 0, [activeCartridge, memories]);
  const layout = useLayout();

  const world = useMemo(
    () => (activeCartridge ? extractWorldManifest(activeCartridge.card) : null),
    [activeCartridge],
  );

  const currentPin = useMemo(() => {
    if (!world || !worldLocationId) return null;
    for (const b of world.boards) {
      const found = b.pins.find((p) => p.id === worldLocationId);
      if (found) return found;
    }
    return null;
  }, [world, worldLocationId]);

  const mergedStatusItems = useMemo(() => {
    const base = (world?.statusItems ?? []).slice();
    const overrides = engineUi?.status;
    if (!overrides?.length) return base;
    const byId = new Map<string, number>();
    base.forEach((s, idx) => byId.set(s.id, idx));
    for (const ov of overrides) {
      if (!ov || typeof ov.id !== 'string' || !ov.id) continue;
      const existingIdx = byId.get(ov.id);
      if (existingIdx !== undefined) base[existingIdx] = { ...base[existingIdx], ...ov };
      else {
        byId.set(ov.id, base.length);
        base.push(ov);
      }
    }
    return base;
  }, [world, engineUi]);

  if (!activeCartridge || !world) return null;

  const hasCast =
    !!activeCartridge.card.data.extensions?.byobu?.cast &&
    Object.keys(activeCartridge.card.data.extensions.byobu.cast).some((k) => k !== 'narrator');

  const showItems = mergedStatusItems.length > 0 || !!currentPin;

  return (
    <div className="byobu-world-status-bar" data-world-status-bar role="region" aria-label="世界ステータス・操作バー">
      {showItems ? (
        <div className="byobu-world-status-items">
          {currentPin ? (
            <span className="byobu-world-stat" data-world-current-loc>
              <span className="byobu-world-stat-k">現在地</span>
              <span className="byobu-world-stat-v">{currentPin.label}</span>
            </span>
          ) : null}
          {mergedStatusItems.map((item) => {
            const effectiveValue = worldStatusOverrides[item.id] ?? item.value;
            const num = Number(effectiveValue);
            const pct =
              item.kind === 'gauge' && item.max && Number.isFinite(num)
                ? Math.max(0, Math.min(100, (num / item.max) * 100))
                : null;
            return (
              <span key={item.id} className="byobu-world-stat">
                <span className="byobu-world-stat-k">{item.label}</span>
                <span className="byobu-world-stat-v">{effectiveValue}</span>
                {pct !== null ? (
                  <span className="byobu-world-gauge" aria-hidden="true">
                    <i style={{ width: `${pct}%` }} />
                  </span>
                ) : null}
              </span>
            );
          })}
        </div>
      ) : null}

      <div className="byobu-world-status-actions">
        {hasCast ? (
          <button
            type="button"
            className="byobu-world-pill"
            data-world-roster-toggle
            aria-pressed={leftViewMode === 'roster'}
            onClick={() => setLeftViewMode(leftViewMode === 'roster' ? 'story' : 'roster')}
          >
            人物名簿
          </button>
        ) : null}

        {hasMemories || remembering ? (
          <button
            type="button"
            className="byobu-world-pill"
            data-memory-toggle
            aria-pressed={remembering}
            title={recalling ? '元の場所へ戻る' : '残しておいた思い出を並べて見ます'}
            onClick={() => { if (useEpisodes.getState().open) closeEpisode(true); else if (remembering) closeBoard(); else openBoard(); }}
          >
            {recalling ? '✕ 回想' : '回想'}
          </button>
        ) : null}

        {world.boards.map((board) => {
          const isOpen = activeBoardId === board.id;
          return (
            <button
              key={board.id}
              type="button"
              className="byobu-world-pill"
              data-world-board-btn={board.id}
              aria-pressed={isOpen}
              onClick={() => setActiveBoardId(isOpen ? null : board.id)}
            >
              {board.label}
            </button>
          );
        })}

        {!isMobile || layout.seamless ? (
          <button
            type="button"
            className="byobu-world-pill"
            data-world-seamless-toggle
            aria-pressed={!!layout.seamless}
            title="画像ペインと文章ペインの境界をなくす没入レイアウトを切替"
            onClick={() => changeLayout({ seamless: !layout.seamless })}
          >
            {layout.seamless ? '通常表示' : 'シームレス'}
          </button>
        ) : null}

        <button
          type="button"
          className="byobu-world-pill"
          data-world-editor-open
          aria-pressed={boardEditorOpen}
          title={boardEditorOpen ? '世界・ボード編集を閉じる' : 'マップ・ピン・カード・軸・ステータスを編集'}
          onClick={() => {
            if (boardEditorOpen) {
              if (boardEditorDirty && !window.confirm('未保存の変更があります。破棄して閉じますか？')) {
                return;
              }
              setBoardEditorOpen(false);
            } else {
              setBoardEditorOpen(true);
            }
          }}
        >
          世界編集
        </button>

        <button
          type="button"
          className="byobu-world-pill"
          data-gen-studio-open
          data-image-gen-open
          data-sfx-gen-open
          aria-pressed={studioOpen}
          title={studioOpen ? '生成スタジオを閉じる' : '画像・効果音（SE）・場面の生成スタジオを開く'}
          onPointerEnter={() => {
            ImageGenFeature.preload();
            SfxGenFeature.preload();
            SceneGenFeature.preload();
          }}
          onFocus={() => {
            ImageGenFeature.preload();
            SfxGenFeature.preload();
            SceneGenFeature.preload();
          }}
          onClick={() => {
            if (studioOpen) {
              setImageGenOpen(false);
              setSfxGenOpen(false);
              setSceneGenOpen(false);
            } else {
              setImageGenOpen(true);
            }
          }}
        >
          生成
        </button>
      </div>
    </div>
  );
};
