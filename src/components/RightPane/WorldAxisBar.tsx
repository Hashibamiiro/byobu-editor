import React, { useEffect, useMemo, useState } from 'react';
import { useViewerStore } from '../../store/useViewerStore';
import {
  axisVisibleOnSurface,
  BOARD_AUTOSEND_STORAGE_KEY,
  buttonVisibleOnSurface,
  evalWorldCondition,
  extractWorldManifest,
  formatWorldActionText,
  getBoardAutoSendConsent,
  isOptionLocked,
  type WorldAxis,
  type WorldAxisDock,
  type WorldAxisOption,
  type WorldButton,
} from '../../core/interactiveBoard';

import type { WorldScene } from '../../core/worldScene';
import type { shelfGroups, ShelfItem } from '../../core/episodes';
import { MemoryMenu } from './MemoryMenu';

export type AxisRenderSurface = 'stage' | 'cutin' | 'solo' | `board:${string}`;

export const WorldAxisBar: React.FC<{
  surface?: AxisRenderSurface;
  targetActorId?: string | null;
  onSelectActorImage?: (assetName: string) => void;
  selectedActorImage?: string;
  /** Scenes of the character in the picture; their buttons stand first at the left. */
  scenes?: ReadonlyArray<WorldScene>;
  onEnterScene?: (scene: WorldScene) => void;
  /** What there is to remember with that character, under its headings. */
  memories?: ReturnType<typeof shelfGroups>;
  onRemember?: (item: ShelfItem) => void;
}> = ({ surface = 'stage', targetActorId, onSelectActorImage, selectedActorImage, scenes = [], onEnterScene, memories = [], onRemember }) => {
  const activeCartridge = useViewerStore((s) => s.activeCartridge);
  const leftViewMode = useViewerStore((s) => s.leftViewMode);
  const worldAxesState = useViewerStore((s) => s.worldAxesState);
  const worldAxesPreview = useViewerStore((s) => s.worldAxesPreview);
  const worldLocationId = useViewerStore((s) => s.worldLocationId);
  const worldFlags = useViewerStore((s) => s.worldFlags);
  const worldStatusOverrides = useViewerStore((s) => s.worldStatusOverrides);
  const selectWorldAxisOption = useViewerStore((s) => s.selectWorldAxisOption);
  const confirmAllWorldAxes = useViewerStore((s) => s.confirmAllWorldAxes);
  const cancelWorldAxisPreview = useViewerStore((s) => s.cancelWorldAxisPreview);
  const dispatchBoardAction = useViewerStore((s) => s.dispatchBoardAction);
  const engineUi = useViewerStore((s) => s.engineUi);
  const engineConsentStatus = useViewerStore((s) => s.engineConsentStatus);
  const runEngineHook = useViewerStore((s) => s.runEngineHook);
  const runFufEngineHook = useViewerStore((s) => s.runFufEngineHook);
  const refreshEngineUi = useViewerStore((s) => s.refreshEngineUi);

  const world = useMemo(
    () => (activeCartridge ? extractWorldManifest(activeCartridge.card) : null),
    [activeCartridge],
  );

  const script = activeCartridge?.card.data.extensions?.byobu;
  const actor = targetActorId ? script?.cast?.[targetActorId] : undefined;

  const actorImages = useMemo(() => {
    if (!actor || typeof actor !== 'object') return [];
    const items: Array<{ key: string; label: string; asset: string }> = [];
    const seen = new Set<string>();
    const addMap = (map: any, prefix = '') => {
      if (!map || typeof map !== 'object') return;
      for (const [k, v] of Object.entries<any>(map)) {
        if (typeof v === 'string' && v && !seen.has(v)) {
          seen.add(v);
          items.push({ key: `${prefix}${k}`, label: k, asset: v });
        }
      }
    };
    addMap(actor.outfits, 'outfit:');
    addMap(actor.expressions ?? actor.sprites, 'expr:');
    return items;
  }, [actor]);

  const [autoSend, setAutoSend] = useState<boolean>(() =>
    activeCartridge ? getBoardAutoSendConsent(activeCartridge.id) : false,
  );
  useEffect(() => {
    const sync = () => setAutoSend(activeCartridge ? getBoardAutoSendConsent(activeCartridge.id) : false);
    sync();
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key === BOARD_AUTOSEND_STORAGE_KEY) sync();
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener('byobu-board-autosend-changed', sync);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('byobu-board-autosend-changed', sync);
    };
  }, [activeCartridge?.id]);

  const engineActiveByAxis = useMemo(() => {
    const map = new Map<string, string>();
    const overrides = engineUi?.axes;
    if (!overrides?.length) return map;
    for (const ov of overrides) {
      if (ov && typeof ov.id === 'string' && ov.id && typeof ov.active === 'string' && ov.active) {
        map.set(ov.id, ov.active);
      }
    }
    return map;
  }, [engineUi]);

  const evalState = useMemo(() => {
    const statusValues: Record<string, string> = {};
    for (const s of world?.statusItems ?? []) {
      statusValues[s.id] = worldStatusOverrides[s.id] ?? s.value;
    }
    const axesForEval: Record<string, string> = { ...worldAxesState };
    for (const [k, v] of engineActiveByAxis) {
      axesForEval[k] = v;
    }
    return { axes: axesForEval, location: worldLocationId, flags: worldFlags, statusValues };
  }, [world, worldAxesState, engineActiveByAxis, worldLocationId, worldFlags, worldStatusOverrides]);

  const locationLabel = useMemo(() => {
    if (!worldLocationId || !world) return undefined;
    for (const b of world.boards) {
      const pin = b.pins.find((p) => p.id === worldLocationId);
      if (pin) return pin.label;
    }
    return undefined;
  }, [world, worldLocationId]);

  const manifestAxisIds = useMemo(() => {
    const set = new Set<string>();
    for (const a of world?.axes ?? []) {
      if (a?.id) set.add(a.id);
    }
    return set;
  }, [world]);

  const engineAxisIds = useMemo(() => {
    const set = new Set<string>();
    for (const ov of engineUi?.axes ?? []) {
      if (ov && typeof ov.id === 'string' && ov.id && ov.visible !== false) set.add(ov.id);
    }
    return set;
  }, [engineUi]);

  const mergedAxes = useMemo(() => {
    const base: WorldAxis[] = (world?.axes ?? []).map((a) => ({ ...a, options: a.options.slice() }));
    const overrides = engineUi?.axes;
    if (!overrides?.length) return base;
    const byId = new Map<string, number>();
    base.forEach((a, idx) => byId.set(a.id, idx));
    const hiddenIds = new Set<string>();
    for (const ov of overrides) {
      if (!ov || typeof ov.id !== 'string' || !ov.id) continue;
      if (ov.visible === false) {
        hiddenIds.add(ov.id);
        continue;
      }
      const existingIdx = byId.get(ov.id);
      if (existingIdx !== undefined) {
        const prev = base[existingIdx];
        base[existingIdx] = {
          ...prev,
          ...(ov.label !== undefined ? { label: ov.label } : {}),
          ...(ov.target !== undefined ? { target: ov.target } : {}),
          ...(ov.dock !== undefined ? { dock: ov.dock } : {}),
          ...(ov.reveal !== undefined ? { reveal: ov.reveal } : {}),
          ...(ov.applyMode !== undefined ? { applyMode: ov.applyMode } : {}),
          ...(ov.surfaces !== undefined ? { surfaces: ov.surfaces } : {}),
          ...(ov.visibleWhen !== undefined ? { visibleWhen: ov.visibleWhen } : {}),
          ...(Array.isArray(ov.options) ? { options: ov.options } : {}),
        };
      } else if (Array.isArray(ov.options) && ov.options.length > 0) {
        byId.set(ov.id, base.length);
        base.push({
          id: ov.id,
          label: ov.label || ov.id,
          target: ov.target ?? 'stage',
          applyMode: ov.applyMode ?? 'confirm',
          ...(ov.dock ? { dock: ov.dock } : {}),
          ...(ov.reveal ? { reveal: ov.reveal } : {}),
          ...(ov.surfaces ? { surfaces: ov.surfaces } : {}),
          ...(ov.visibleWhen ? { visibleWhen: ov.visibleWhen } : {}),
          options: ov.options,
        });
      }
    }
    return hiddenIds.size > 0 ? base.filter((a) => !hiddenIds.has(a.id)) : base;
  }, [world, engineUi]);

  const buildFormatCtx = (axesMap: Record<string, string>) => {
    const axisLabels: Record<string, string> = {};
    for (const a of mergedAxes) {
      const chosen = axesMap[a.id];
      if (!chosen) continue;
      const opt = a.options.find((o) => o.id === chosen);
      if (opt) axisLabels[a.id] = opt.label;
    }
    return {
      axes: axesMap,
      axisLabels,
      location: worldLocationId,
      locationLabel,
      stats: evalState.statusValues,
    };
  };

  const mergedButtons = useMemo(() => {
    const base: WorldButton[] = (world?.buttons ?? []).slice();
    const overrides = engineUi?.buttons;
    if (!overrides?.length) return base;
    const byId = new Map<string, number>();
    base.forEach((b, idx) => byId.set(b.id, idx));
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

  const visibleAxes = useMemo(
    () =>
      mergedAxes.filter(
        (a) => axisVisibleOnSurface(a, surface) && evalWorldCondition(a.visibleWhen, evalState),
      ),
    [mergedAxes, surface, evalState],
  );

  const visibleButtons = useMemo(
    () =>
      mergedButtons.filter(
        (b) => buttonVisibleOnSurface(b, surface) && evalWorldCondition(b.visibleWhen, evalState),
      ),
    [mergedButtons, surface, evalState],
  );

  const showRosterImages = leftViewMode === 'roster' && surface === 'solo' && actorImages.length > 0;

  if (!showRosterImages && visibleAxes.length === 0 && visibleButtons.length === 0 && scenes.length === 0 && memories.length === 0) return null;

  const groupedAxes: Record<WorldAxisDock, Array<{ axis: WorldAxis; opts: WorldAxisOption[] }>> = {
    bottom: [],
    left: [],
    right: [],
  };
  const visibleOptByAxis = new Map<string, { axis: WorldAxis; opts: WorldAxisOption[]; dock: WorldAxisDock }>();
  for (const axis of visibleAxes) {
    const opts = axis.options.filter((opt) => evalWorldCondition(opt.visibleWhen, evalState));
    if (opts.length === 0) continue;
    const d: WorldAxisDock = axis.dock === 'left' || axis.dock === 'right' ? axis.dock : 'bottom';
    groupedAxes[d].push({ axis, opts });
    visibleOptByAxis.set(axis.id, { axis, opts, dock: d });
  }

  const groupedButtons: Record<WorldAxisDock, WorldButton[]> = {
    bottom: [],
    left: [],
    right: [],
  };
  for (const btn of visibleButtons) {
    const d: WorldAxisDock = btn.dock === 'left' || btn.dock === 'right' ? btn.dock : 'bottom';
    groupedButtons[d].push(btn);
  }

  // Cross-dock unified pending preview list (only options currently visible)
  const allPendingAxes = Object.keys(worldAxesPreview).filter((id) => {
    const entry = visibleOptByAxis.get(id);
    return !!entry && entry.opts.some((o) => o.id === worldAxesPreview[id]);
  });

  // Render the unified confirm bar once (prefer bottom dock if it has content or pending axes, else first dock with pending)
  let confirmHostDock: WorldAxisDock | null = null;
  if (allPendingAxes.length > 0) {
    const bottomHasContent =
      showRosterImages || groupedAxes.bottom.length > 0 || groupedButtons.bottom.length > 0;
    const pendingDocks = new Set(
      allPendingAxes.map((id) => visibleOptByAxis.get(id)?.dock ?? 'bottom'),
    );
    if (pendingDocks.has('bottom') || bottomHasContent) {
      confirmHostDock = 'bottom';
    } else if (pendingDocks.has('left')) {
      confirmHostDock = 'left';
    } else if (pendingDocks.has('right')) {
      confirmHostDock = 'right';
    } else {
      confirmHostDock = 'bottom';
    }
  }

  const renderDock = (dock: WorldAxisDock) => {
    const dockAxes = groupedAxes[dock];
    const dockButtons = groupedButtons[dock];
    const includeRoster = dock === 'bottom' && showRosterImages;
    const showConfirmHere = confirmHostDock === dock && allPendingAxes.length > 0;
    const dockScenes = dock === 'left' ? scenes : [], remember = dock === 'left' && memories.length > 0;
    if (!includeRoster && dockAxes.length === 0 && dockButtons.length === 0 && dockScenes.length === 0 && !remember && !showConfirmHere) {
      return null;
    }

    const isHoverOnly =
      !includeRoster &&
      !showConfirmHere &&
      dockButtons.length === 0 &&
      dockScenes.length === 0 &&
      !remember &&
      dockAxes.length > 0 &&
      dockAxes.every(({ axis }) => axis.reveal === 'hover');

    return (
      <div
        key={dock}
        className={`byobu-axis-bar byobu-axis-bar--${dock}${isHoverOnly ? ' byobu-axis-bar--hover' : ''}`}
        data-world-axis-bar={dock}
        data-axis-reveal={isHoverOnly ? 'hover' : 'always'}
        role="region"
        aria-label={`軸・切替バー（${dock === 'left' ? '左' : dock === 'right' ? '右' : '下'}）`}
      >
        {dockScenes.map((s) => (
          <button key={s.id} type="button" className="byobu-axis-btn byobu-scene-enter" data-scene-enter={s.id} data-i18n-ignore onClick={() => onEnterScene?.(s)}>
            {s.label}
          </button>
        ))}
        {remember ? <MemoryMenu groups={memories} onPlay={(item) => onRemember?.(item)} /> : null}
        {includeRoster ? (
          <div className="byobu-axis-row">
            <span className="byobu-axis-label">差分</span>
            {actorImages.map((img) => {
              const active = selectedActorImage === img.asset;
              return (
                <button
                  key={img.key}
                  type="button"
                  className={`byobu-axis-btn${active ? ' byobu-axis-btn--active' : ''}`}
                  onClick={() => onSelectActorImage?.(img.asset)}
                >
                  {img.label}
                </button>
              );
            })}
          </div>
        ) : null}

        {dockAxes.map(({ axis, opts }) => {
          const isEngineManaged = engineAxisIds.has(axis.id);
          const isEngineOnly = isEngineManaged && !manifestAxisIds.has(axis.id);
          const skipLocalSelect = isEngineOnly && axis.applyMode === 'immediate';
          const confirmedId = engineActiveByAxis.has(axis.id)
            ? engineActiveByAxis.get(axis.id)
            : skipLocalSelect
              ? undefined
              : worldAxesState[axis.id];
          const previewId = skipLocalSelect ? undefined : worldAxesPreview[axis.id];
          return (
            <div key={axis.id} className="byobu-axis-row" data-world-axis={axis.id}>
              <span className="byobu-axis-label">{axis.label}</span>
              {opts.map((opt) => {
                const locked = isOptionLocked(opt, evalState);
                const isPreview = previewId === opt.id;
                const isConfirmed = !previewId && confirmedId === opt.id;
                const cls = [
                  'byobu-axis-btn',
                  isConfirmed ? 'byobu-axis-btn--active' : '',
                  isPreview ? 'byobu-axis-btn--preview' : '',
                  locked ? 'byobu-axis-btn--locked' : '',
                ]
                  .filter(Boolean)
                  .join(' ');
                return (
                  <button
                    key={opt.id}
                    type="button"
                    className={cls}
                    title={locked ? opt.lockReason || '条件未達成（プレビューのみ）' : opt.label}
                    onClick={() => {
                      if (locked) {
                        if (!skipLocalSelect) selectWorldAxisOption(axis.id, opt.id, 'confirm');
                        return;
                      }
                      if (!skipLocalSelect) {
                        selectWorldAxisOption(axis.id, opt.id, axis.applyMode);
                      }
                      if (engineConsentStatus === 'granted') {
                        void runEngineHook('on_select', { surface, arg1: axis.id, arg2: opt.id }).then(() =>
                          refreshEngineUi(surface),
                        );
                      }
                      if (!skipLocalSelect && axis.applyMode === 'immediate' && opt.actionText) {
                        const expanded = formatWorldActionText(
                          opt.actionText,
                          buildFormatCtx({ ...evalState.axes, [axis.id]: opt.id }),
                        );
                        if (expanded) {
                          void dispatchBoardAction(expanded, activeCartridge?.id, { allowAutoSend: autoSend });
                        }
                      }
                    }}
                  >
                    {locked ? `🔒 ${opt.label}` : opt.label}
                  </button>
                );
              })}
            </div>
          );
        })}

        {dockButtons.length > 0 ? (
          <div className="byobu-axis-row" data-world-button-row={dock}>
            {dockButtons.map((btn) => {
              const isDisabled =
                !!btn.disabled || (btn.disabledWhen ? evalWorldCondition(btn.disabledWhen, evalState) : false);
              return (
                <button
                  key={btn.id}
                  type="button"
                  className={`byobu-axis-btn${isDisabled ? ' byobu-axis-btn--locked' : ''}`}
                  data-world-button={btn.id}
                  disabled={isDisabled}
                  title={isDisabled ? btn.disabledReason || btn.title || btn.label : btn.title || btn.label}
                  onClick={() => {
                    if (isDisabled) return;
                    if (engineConsentStatus === 'granted') {
                      void runEngineHook('on_button', { surface, arg1: btn.id }).then(async (res) => {
                        if (res && res.ok && res.handled) {
                          void refreshEngineUi(surface);
                          return;
                        }
                        const composerDraft = useViewerStore.getState().composerText;
                        const fufRes = await runFufEngineHook('onButtonClick', btn.id, composerDraft);
                        if (!fufRes || !fufRes.ok || !fufRes.handled) {
                          if (btn.clearPending) cancelWorldAxisPreview();
                          if (btn.actionText) {
                            const expanded = formatWorldActionText(btn.actionText, buildFormatCtx(evalState.axes));
                            if (expanded) {
                              void dispatchBoardAction(expanded, activeCartridge?.id, { allowAutoSend: autoSend });
                            }
                          }
                        }
                        void refreshEngineUi(surface);
                      });
                      return;
                    }
                    if (btn.clearPending) cancelWorldAxisPreview();
                    if (btn.actionText) {
                      const expanded = formatWorldActionText(btn.actionText, buildFormatCtx(evalState.axes));
                      if (expanded) {
                        void dispatchBoardAction(expanded, activeCartridge?.id, { allowAutoSend: autoSend });
                      }
                    }
                  }}
                >
                  {btn.label}
                </button>
              );
            })}
          </div>
        ) : null}

        {showConfirmHere ? (
          <div className="byobu-axis-confirm-row" data-world-axis-confirm>
            <span style={{ color: 'var(--fuf-prose)' }}>
              未確定の変更:
              {allPendingAxes
                .map((aid) => {
                  const entry = visibleOptByAxis.get(aid);
                  const o = entry?.opts.find((x) => x.id === worldAxesPreview[aid]);
                  if (!entry || !o) return '';
                  const locked = isOptionLocked(o, evalState);
                  return ` ${entry.axis.label}→${o.label}${locked ? '(ロック中)' : ''}`;
                })
                .join(' /')}
            </span>
            <button
              type="button"
              className="byobu-world-pill byobu-world-pill--active"
              disabled={allPendingAxes.some((aid) => {
                const entry = visibleOptByAxis.get(aid);
                const o = entry?.opts.find((x) => x.id === worldAxesPreview[aid]);
                return !o || isOptionLocked(o, evalState) || !evalWorldCondition(o.visibleWhen, evalState);
              })}
              onClick={() => {
                const confirmIds: string[] = [];
                const nextAxes: Record<string, string> = { ...evalState.axes };
                const pendingOptions: WorldAxisOption[] = [];
                for (const aid of allPendingAxes) {
                  const entry = visibleOptByAxis.get(aid);
                  const o = entry?.opts.find((x) => x.id === worldAxesPreview[aid]);
                  if (!o || isOptionLocked(o, evalState) || !evalWorldCondition(o.visibleWhen, evalState)) continue;
                  confirmIds.push(aid);
                  nextAxes[aid] = o.id;
                  pendingOptions.push(o);
                }
                if (confirmIds.length === 0) return;
                const pendingPayload: Record<string, string> = {};
                for (const aid of confirmIds) pendingPayload[aid] = worldAxesPreview[aid];
                confirmAllWorldAxes(confirmIds);
                const runFallbackActions = () => {
                  const ctx = buildFormatCtx(nextAxes);
                  const actions: string[] = [];
                  for (const o of pendingOptions) {
                    if (!o.actionText) continue;
                    const expanded = formatWorldActionText(o.actionText, ctx);
                    if (expanded) actions.push(expanded);
                  }
                  if (actions.length > 0) {
                    void dispatchBoardAction(actions.join('\n'), activeCartridge?.id, { allowAutoSend: autoSend });
                  }
                };
                if (engineConsentStatus === 'granted') {
                  void runEngineHook('confirm', { surface, arg1: pendingPayload, pending: pendingPayload }).then((res) => {
                    if (res && res.ok && res.handled) {
                      if (res.text && !res.send) {
                        void dispatchBoardAction(res.text, activeCartridge?.id, { allowAutoSend: autoSend });
                      }
                    } else {
                      runFallbackActions();
                    }
                    void refreshEngineUi(surface);
                  });
                } else {
                  runFallbackActions();
                }
              }}
            >
              {autoSend ? '✔ 確定（直接送信）' : '✔ 確定'}
            </button>
            <button
              type="button"
              className="byobu-world-pill"
              onClick={() => {
                for (const aid of allPendingAxes) cancelWorldAxisPreview(aid);
              }}
            >
              ✕ 取消
            </button>
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <>
      {renderDock('left')}
      {renderDock('right')}
      {renderDock('bottom')}
    </>
  );
};
