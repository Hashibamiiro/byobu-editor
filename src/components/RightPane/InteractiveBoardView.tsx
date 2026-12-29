import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useViewerStore } from '../../store/useViewerStore';
import { forTheSameWork } from '../../db/database';
import {
  BOARD_AUTOSEND_STORAGE_KEY,
  evalWorldCondition,
  extractWorldManifest,
  formatCardBoardActionText,
  formatPinBoardActionText,
  getBoardAutoSendConsent,
  setBoardAutoSendConsent,
  type WorldBoardCard,
  type WorldPinBoard,
} from '../../core/interactiveBoard';
import { useSessionBackdrop } from '../../store/sessionBackdrop';
import { AssetImg } from '../AssetImg';
import { sanitizeBackdropCue } from '../../core/backdrop';
import { sameValue } from '../../core/scriptPersist';
import { t, useLanguage } from '../../i18n/runtime';

export const InteractiveBoardView: React.FC = () => {
  const activeCartridge = useViewerStore((s) => s.activeCartridge);
  const activeBoardId = useViewerStore((s) => s.activeBoardId);
  const setActiveBoardId = useViewerStore((s) => s.setActiveBoardId);
  const worldLocationId = useViewerStore((s) => s.worldLocationId);
  const worldAxesState = useViewerStore((s) => s.worldAxesState);
  const worldFlags = useViewerStore((s) => s.worldFlags);
  const worldStatusOverrides = useViewerStore((s) => s.worldStatusOverrides);
  const dispatchBoardAction = useViewerStore((s) => s.dispatchBoardAction);
  const commitBoardBackdrop = useViewerStore((s) => s.commitBoardBackdrop);
  const sessionBackdrop = useSessionBackdrop();
  const committing = useRef(false);
  const lang = useLanguage();
  // With the script open instead of a chat, a board can set the backdrop of the line on stage.
  const editsScript = useViewerStore((s) => !s.chatMode && !!s.nativeStage && !s.castTurn);
  const stagePosition = useViewerStore((s) => s.stagePosition);
  const saveBackdropCue = useViewerStore((s) => s.saveBackdropCue);

  const world = useMemo(
    () => (activeCartridge ? extractWorldManifest(activeCartridge.card) : null),
    [activeCartridge],
  );
  const boards = world?.boards ?? [];
  const board: WorldPinBoard | null =
    boards.find((b) => b.id === activeBoardId) ?? null;

  const [selectedPinId, setSelectedPinId] = useState<string>('');
  const [selectedTime, setSelectedTime] = useState<string>('');
  const [selectedAction, setSelectedAction] = useState<string>('');
  const [selectedTarget, setSelectedTarget] = useState<string>('');
  const [selectedCardTag, setSelectedCardTag] = useState<string>('');
  const [cardLayout, setCardLayout] = useState<'grid' | 'list'>('grid');
  const [mapZoom, setMapZoom] = useState<number>(1);
  const mapStageRef = useRef<HTMLDivElement>(null);
  const [autoSend, setAutoSend] = useState<boolean>(() =>
    activeCartridge ? getBoardAutoSendConsent(activeCartridge.id) : false,
  );

  useEffect(() => {
    const sync = () => {
      setAutoSend(activeCartridge ? getBoardAutoSendConsent(activeCartridge.id) : false);
    };
    sync();
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key === BOARD_AUTOSEND_STORAGE_KEY) sync();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [activeCartridge?.id]);

  const evalState = useMemo(() => {
    const statusValues: Record<string, string> = {};
    for (const s of world?.statusItems ?? []) {
      statusValues[s.id] = worldStatusOverrides[s.id] ?? s.value;
    }
    return { axes: worldAxesState, location: worldLocationId, flags: worldFlags, statusValues };
  }, [world, worldAxesState, worldLocationId, worldFlags, worldStatusOverrides]);

  useEffect(() => {
    setSelectedCardTag('');
    setMapZoom(board?.mapZoom ?? 1);
    setCardLayout(board?.defaultLayout === 'list' ? 'list' : 'grid');
  }, [board?.id, board?.defaultLayout, board?.mapZoom]);

  useEffect(() => {
    const el = mapStageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      setMapZoom((z) => Math.max(0.5, Math.min(2.5, Math.round((z + (e.deltaY < 0 ? 0.2 : -0.2)) * 10) / 10)));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [board?.id, board?.kind]);

  const castTargets = useMemo(() => {
    const cast = activeCartridge?.card.data.extensions?.byobu?.cast;
    if (!cast || typeof cast !== 'object') return [];
    return Object.entries<any>(cast)
      .filter(([id, a]) => id !== 'narrator' && a && typeof a === 'object')
      .map(([id, a]) => (typeof a.name === 'string' && a.name.trim() ? a.name.trim() : id));
  }, [activeCartridge]);

  useEffect(() => {
    if (!board) return;
    setSelectedPinId((prev) =>
      board.pins.some((p) => p.id === prev)
        ? prev
        : (board.pins.find((p) => p.id === worldLocationId) ?? board.pins[0])?.id ?? '',
    );
    const times = board.timeOptions ?? [];
    setSelectedTime((prev) => (times.includes(prev) ? prev : times[0] ?? ''));
    const actions = board.actionOptions ?? [];
    setSelectedAction((prev) => (actions.includes(prev) ? prev : actions[0] ?? ''));
    const targetsList = board.targetOptions?.length ? board.targetOptions : castTargets;
    setSelectedTarget((prev) => (prev === '' || targetsList.includes(prev) ? prev : targetsList[0] ?? ''));
  }, [activeCartridge?.id, board, worldLocationId, castTargets]);

  if (!activeCartridge || !board) return null;

  const isCardBoard = board.kind === 'cards';
  const visiblePins = board.pins.filter((p) => evalWorldCondition(p.visibleWhen, evalState));
  const visibleCards = (board.cards ?? []).filter((c) => evalWorldCondition(c.visibleWhen, evalState));
  const cardTags = Array.from(new Set(visibleCards.flatMap((c) => c.tags ?? [])));
  // Auto-reset tag filter if selected tag disappears due to visibleWhen changes
  const activeCardTag = selectedCardTag && cardTags.includes(selectedCardTag) ? selectedCardTag : '';
  const filteredCards = activeCardTag
    ? visibleCards.filter((c) => c.tags?.includes(activeCardTag))
    : visibleCards;

  const selectedPin =
    visiblePins.find((p) => p.id === selectedPinId) ?? visiblePins[0] ?? null;
  const targets = board.targetOptions?.length ? board.targetOptions : castTargets;
  const previewAsset = selectedPin?.previewImage || board.backgroundImage;

  const handleConfirm = () => {
    if (!selectedPin) return;
    const actionText = formatPinBoardActionText({
      board,
      pin: selectedPin,
      time: selectedTime,
      action: selectedAction,
      target: selectedTarget,
    });
    // Pass the exact UI consent state displayed on the button so cross-tab changes never silently escalate
    void dispatchBoardAction(actionText, activeCartridge.id, {
      allowAutoSend: autoSend,
      item: { boardId: board.id, itemId: selectedPin.id },
    });
  };

  /** Changes the stage right away and sends nothing. */
  const commitBackdrop = async (itemId: string | null) => {
    if (committing.current) return;
    committing.current = true;
    try {
      await commitBoardBackdrop(itemId === null ? null : { boardId: board.id, itemId });
    } catch (e) {
      useViewerStore.setState({ notice: e instanceof Error ? e.message : '背景を変更できませんでした。' });
    } finally {
      committing.current = false;
    }
  };

  const script = activeCartridge.card.data.extensions?.byobu;
  const lineIndex = Math.max(0, stagePosition?.owner === activeCartridge ? stagePosition.index : 0);
  const line = editsScript ? script?.lines?.[lineIndex] : undefined;
  const setLineBackdrop = async (raw: unknown) => {
    const cue = sanitizeBackdropCue(raw);
    if (!cue || !line || committing.current) return;
    if (line.backdrop?.start && !sameValue(line.backdrop.start, cue)
      && !window.confirm(t('{0}行目の開始には、すでに背景の指定があります。置き換えますか？', [lineIndex + 1], lang))) return;
    committing.current = true;
    try {
      await saveBackdropCue(lineIndex, 'start', cue, script);
      // Saving replaces the work object; stay on the same line.
      useViewerStore.setState((s) => (s.activeCartridge?.id === activeCartridge.id ? {
        activeBoardId: null,
        stagePosition: { owner: s.activeCartridge, index: lineIndex },
        notice: t('{0}行目の開始に背景を設定しました。', [lineIndex + 1], lang),
      } : {}));
    } catch (e) {
      useViewerStore.setState({ notice: e instanceof Error ? e.message : '背景を変更できませんでした。' });
    } finally {
      committing.current = false;
    }
  };
  const lineBackdropButton = (id: string, cue: unknown, disabled = false) => (line ? (
    <button
      type="button"
      className="byobu-world-pill"
      data-board-line-backdrop={id}
      disabled={disabled}
      title="いま舞台に出ている行が始まるときの背景にします（チャットには送りません）"
      onClick={() => void setLineBackdrop(cue)}
    >
      {t('台本の{0}行目の背景にする', [lineIndex + 1], lang)}
    </button>
  ) : null);

  const handleCardAction = (card: WorldBoardCard) => {
    if (card.locked) return;
    const actionText = formatCardBoardActionText(board, card);
    void dispatchBoardAction(actionText, activeCartridge.id, {
      allowAutoSend: autoSend,
      item: { boardId: board.id, itemId: card.id },
    });
  };

  const consentBox = (
    <div className="byobu-board-consent" data-board-autosend-consent>
      <label>
        <input
          type="checkbox"
          checked={autoSend}
          data-board-autosend-checkbox
          onChange={(e) => {
            const next = e.target.checked, id = activeCartridge.id;
            setAutoSend(next);
            void forTheSameWork(activeCartridge, () => setBoardAutoSendConsent(id, next))
              .catch((error: unknown) => { setAutoSend(!next); useViewerStore.setState({ error: error instanceof Error ? error.message : String(error) }); })
              .finally(() => window.dispatchEvent(new Event('byobu-board-autosend-changed')));
          }}
        />
        <span>この作品では【確定】時に確認なしでチャットへ直接送信する（既定OFF）</span>
      </label>
      <span>
        ※ 外部から入手した .charx には意図しない行動文やプロンプトが含まれる可能性があります。信頼できる配布元か、AIモデル等で中身を点検した上で、自己責任で有効化してください。
      </span>
    </div>
  );

  return (
    <div className="byobu-board-view" data-interactive-board={board.id} data-board-kind={isCardBoard ? 'cards' : 'pin'} role="region" aria-label={board.label}>
      <div className="byobu-board-header">
        <div className="byobu-board-tabs">
          {boards.map((b) => (
            <button
              key={b.id}
              type="button"
              className="byobu-world-pill"
              aria-pressed={b.id === board.id}
              onClick={() => setActiveBoardId(b.id)}
            >
              {b.label}
            </button>
          ))}
        </div>
        {sessionBackdrop && sessionBackdrop.cue.op !== 'reset' ? (
          <button
            type="button"
            className="byobu-world-pill"
            data-board-backdrop-reset
            title="ボードで変えた背景をやめ、台本の背景を表示します"
            onClick={() => void commitBackdrop(null)}
          >
            台本の背景へ戻す
          </button>
        ) : null}
        <button
          type="button"
          className="byobu-world-pill"
          data-board-back-btn
          onClick={() => setActiveBoardId(null)}
        >
          ✕ 舞台へ戻る
        </button>
      </div>

      {isCardBoard ? (
        <div className="byobu-card-board" data-card-board-view data-card-layout={cardLayout}>
          <div className="byobu-board-toolbar">
            <div className="byobu-board-tabs" role="group" aria-label="カテゴリ絞り込み">
              {cardTags.length > 0 ? (
                <>
                  <button
                    type="button"
                    className="byobu-world-pill"
                    aria-pressed={activeCardTag === ''}
                    onClick={() => setSelectedCardTag('')}
                  >
                    すべて（{visibleCards.length}）
                  </button>
                  {cardTags.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      className="byobu-world-pill"
                      aria-pressed={activeCardTag === tag}
                      onClick={() => setSelectedCardTag(activeCardTag === tag ? '' : tag)}
                    >
                      {tag}
                    </button>
                  ))}
                </>
              ) : null}
            </div>
            <div className="byobu-board-layout-toggle" role="group" aria-label="表示形式">
              <button
                type="button"
                className="byobu-world-pill"
                data-card-layout-btn="grid"
                aria-pressed={cardLayout === 'grid'}
                title="カード表示"
                onClick={() => setCardLayout('grid')}
              >
                ▦ カード
              </button>
              <button
                type="button"
                className="byobu-world-pill"
                data-card-layout-btn="list"
                aria-pressed={cardLayout === 'list'}
                title="リスト表示"
                onClick={() => setCardLayout('list')}
              >
                ☰ リスト
              </button>
            </div>
          </div>

          {filteredCards.length === 0 ? (
            <div className="byobu-board-action-box" style={{ textAlign: 'center', color: 'var(--fuf-prose)', padding: 20 }}>
              表示できるカードがありません（「世界編集」からカードを追加できます）。
            </div>
          ) : (
            <div className={cardLayout === 'list' ? 'byobu-card-list' : 'byobu-card-grid'}>
              {filteredCards.map((card) => (
                <article
                  key={card.id}
                  className={`byobu-board-card${card.locked ? ' byobu-board-card--locked' : ''}`}
                  data-board-card={card.id}
                >
                  {card.image ? (
                    <div className="byobu-board-card-thumb">
                      <AssetImg name={card.image} />
                      {card.badge ? <span className="byobu-board-card-badge">{card.badge}</span> : null}
                    </div>
                  ) : null}
                  <div className="byobu-board-card-body">
                    <div className="byobu-board-card-head">
                      <strong>{card.locked ? `🔒 ${card.title}` : card.title}</strong>
                      {!card.image && card.badge ? <span className="byobu-board-card-badge-inline">{card.badge}</span> : null}
                    </div>
                    {card.subtitle ? <div className="byobu-board-card-sub">{card.subtitle}</div> : null}
                    {card.description ? <p className="byobu-board-card-desc">{card.description}</p> : null}
                    {card.locked && card.lockReason ? (
                      <div className="byobu-board-card-lock">{card.lockReason}</div>
                    ) : null}
                    <div className="byobu-board-card-foot">
                      <button
                        type="button"
                        className="byobu-world-pill byobu-world-pill--active"
                        data-board-card-action={card.id}
                        disabled={card.locked}
                        onClick={() => handleCardAction(card)}
                      >
                        {card.actionLabel || '実行'}{autoSend ? '（直接送信）' : '（下書きへ）'}
                      </button>
                      {card.stageBackdrop ? (
                        <button
                          type="button"
                          className="byobu-world-pill"
                          data-board-backdrop-commit={card.id}
                          disabled={card.locked}
                          title="メッセージを送らずに、舞台の背景だけを変えます"
                          onClick={() => void commitBackdrop(card.id)}
                        >
                          送信せず背景に反映
                        </button>
                      ) : null}
                      {card.stageBackdrop ? lineBackdropButton(card.id, card.stageBackdrop, card.locked) : null}
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}

          <div className="byobu-board-action-box">{consentBox}</div>
        </div>
      ) : (
        <div className="map-sheet">
          {board.backgroundImage && <div className="map-underlay" aria-hidden="true"><AssetImg name={board.backgroundImage}/></div>}
          {selectedPin ? (
            <div className="byobu-board-preview">
              {previewAsset ? <AssetImg name={previewAsset} /> : null}
              <span className="byobu-board-preview-badge">
                {worldLocationId === selectedPin.id ? '現在地' : '選択中'}
              </span>
              <div className="byobu-board-preview-caption">
                <strong>{selectedPin.label}</strong>
                {selectedPin.subtitle ? (
                  <span style={{ fontSize: 11, opacity: 0.85 }}>{selectedPin.subtitle}</span>
                ) : null}
              </div>
            </div>
          ) : null}

          <div className="byobu-board-map-wrap">
            <div className="byobu-map-zoom-controls" data-map-zoom-controls>
              <button
                type="button"
                className="byobu-world-pill"
                aria-label="マップを縮小"
                title="縮小"
                disabled={mapZoom <= 0.5}
                onClick={() => setMapZoom((z) => Math.max(0.5, Math.round((z - 0.25) * 100) / 100))}
              >
                －
              </button>
              <button
                type="button"
                className="byobu-world-pill"
                aria-label="マップ倍率を標準に戻す"
                title="標準倍率に戻す"
                onClick={() => setMapZoom(board.mapZoom ?? 1)}
              >
                {Math.round(mapZoom * 100)}%
              </button>
              <button
                type="button"
                className="byobu-world-pill"
                aria-label="マップを拡大"
                title="拡大"
                disabled={mapZoom >= 2.5}
                onClick={() => setMapZoom((z) => Math.min(2.5, Math.round((z + 0.25) * 100) / 100))}
              >
                ＋
              </button>
            </div>
            <div
              ref={mapStageRef}
              className="byobu-board-map-stage"
              data-board-map-stage
              data-map-zoom={Math.round(mapZoom * 100)}
            >
              <div
                className={`byobu-board-map-canvas${board.backgroundImage ? '' : ' byobu-board-map-canvas--empty'}`}
                style={{ '--byobu-map-zoom': String(mapZoom) } as React.CSSProperties}
              >
                {board.backgroundImage ? (
                  <AssetImg name={board.backgroundImage} />
                ) : (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: '100%', height: '100%', color: 'var(--fuf-prose)', fontSize: 12 }}>
                    背景画像が未設定です（「世界編集」から設定できます）
                  </div>
                )}
                {visiblePins.map((pin) => {
                  const isSelected = selectedPin?.id === pin.id;
                  const isCurrent = worldLocationId === pin.id;
                  return (
                    <button
                      key={pin.id}
                      type="button"
                      className={`byobu-board-pin${isSelected ? ' byobu-board-pin--selected' : ''}${isCurrent ? ' byobu-board-pin--current' : ''}`}
                      style={{ left: `${pin.x}%`, top: `${pin.y}%` }}
                      data-board-pin={pin.id}
                      onClick={() => setSelectedPinId(pin.id)}
                    >
                      {pin.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {selectedPin ? (
            <div className="byobu-board-action-box">
              <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
                <strong style={{ fontSize: 13 }}>{selectedPin.label}</strong>
                {selectedPin.subtitle ? (
                  <span style={{ fontSize: 11, color: 'var(--fuf-prose)' }}>{selectedPin.subtitle}</span>
                ) : null}
              </div>
              {selectedPin.description ? (
                <p style={{ margin: 0, fontSize: 12, color: 'var(--fuf-prose)', lineHeight: 1.5 }}>
                  {selectedPin.description}
                </p>
              ) : null}

              <div className="byobu-board-controls">
                {board.timeOptions?.length ? (
                  <select
                    className="byobu-board-select"
                    aria-label="時刻"
                    value={selectedTime}
                    onChange={(e) => setSelectedTime(e.target.value)}
                  >
                    {board.timeOptions.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                ) : null}

                {board.actionOptions?.length ? (
                  <select
                    className="byobu-board-select"
                    aria-label="行動"
                    value={selectedAction}
                    onChange={(e) => setSelectedAction(e.target.value)}
                  >
                    {board.actionOptions.map((a) => (
                      <option key={a} value={a}>
                        {a}
                      </option>
                    ))}
                  </select>
                ) : null}

                {targets.length > 0 ? (
                  <select
                    className="byobu-board-select"
                    aria-label="対象"
                    value={selectedTarget}
                    onChange={(e) => setSelectedTarget(e.target.value)}
                  >
                    <option value="">（指定なし）</option>
                    {targets.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                ) : null}

                <button
                  type="button"
                  className="byobu-world-pill byobu-world-pill--active"
                  data-board-confirm-btn
                  onClick={handleConfirm}
                >
                  {autoSend ? '確定（直接送信）' : '確定（下書きへ）'}
                </button>
                {selectedPin.stageBackdrop ? (
                  <button
                    type="button"
                    className="byobu-world-pill"
                    data-board-backdrop-commit={selectedPin.id}
                    title="メッセージを送らずに、現在地と舞台の背景を変えます"
                    onClick={() => void commitBackdrop(selectedPin.id)}
                  >
                    送信せず背景に反映
                  </button>
                ) : null}
                {selectedPin.stageBackdrop ? lineBackdropButton(selectedPin.id, selectedPin.stageBackdrop) : null}
              </div>

              {selectedPin.schedule && selectedPin.schedule.length > 0 ? (
                <div className="byobu-board-schedule">
                  {selectedPin.schedule.map((slot, i) => (
                    <div key={i} className="byobu-board-sched-card">
                      <strong>{slot.period}</strong>
                      <span>{slot.text}</span>
                    </div>
                  ))}
                </div>
              ) : null}

              {consentBox}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
};
import '../../styles/mapSheet.css';
