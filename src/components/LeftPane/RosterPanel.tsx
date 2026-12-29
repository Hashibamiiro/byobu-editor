import React, { useEffect, useMemo } from 'react';
import { useViewerStore } from '../../store/useViewerStore';
import { extractWorldManifest } from '../../core/interactiveBoard';

export const RosterPanel: React.FC = () => {
  const activeCartridge = useViewerStore((s) => s.activeCartridge);
  const rosterSelectedId = useViewerStore((s) => s.rosterSelectedId);
  const selectRosterActor = useViewerStore((s) => s.selectRosterActor);
  const setLeftViewMode = useViewerStore((s) => s.setLeftViewMode);
  const setActiveBoardId = useViewerStore((s) => s.setActiveBoardId);

  const script = activeCartridge?.card.data.extensions?.byobu;
  const world = useMemo(
    () => (activeCartridge ? extractWorldManifest(activeCartridge.card) : null),
    [activeCartridge],
  );

  const actors = useMemo(() => {
    const cast = script?.cast;
    if (!cast || typeof cast !== 'object') return [];
    return Object.entries<any>(cast)
      .filter(([id, a]) => id !== 'narrator' && a && typeof a === 'object')
      .map(([id, a]) => {
        const note = world?.rosterNotes?.[id];
        const exprKeys = Object.keys(a.expressions ?? a.sprites ?? {});
        const outfitKeys = Object.keys(a.outfits ?? {});
        return {
          id,
          name: typeof a.name === 'string' && a.name.trim() ? a.name.trim() : id,
          voice: typeof a.voice === 'string' ? a.voice : '',
          slot: typeof a.slot === 'number' ? a.slot : 0,
          exprCount: exprKeys.length,
          outfitCount: outfitKeys.length,
          role: note?.role || (a.slot > 0 ? `舞台 枠${a.slot}` : '舞台外'),
          profile: note?.profile || '',
          tags: note?.tags ?? [],
        };
      });
  }, [script, world]);

  const selected = actors.find((a) => a.id === rosterSelectedId) ?? actors[0] ?? null;

  useEffect(() => {
    if (selected && selected.id !== rosterSelectedId) {
      selectRosterActor(selected.id);
    }
  }, [selected?.id, rosterSelectedId, selectRosterActor]);

  if (!activeCartridge) return null;

  return (
    <div className="byobu-roster-panel" data-roster-panel>
      <div className="byobu-roster-head">
        <h2 className="byobu-roster-title">人物名簿（全 {actors.length} 名）</h2>
        <button
          type="button"
          className="byobu-world-pill"
          onClick={() => setLeftViewMode('story')}
        >
          物語へ戻る
        </button>
      </div>

      {actors.length === 0 ? (
        <p style={{ color: 'var(--fuf-prose)', fontSize: 13 }}>
          まだ登場人物が登録されていません。「人物管理」から人物を追加すると、ここに名簿が自動表示され、右ペインで立ち絵や衣装・表情を切り替えられます。
        </p>
      ) : (
        <>
          <div className="byobu-roster-grid" role="listbox" aria-label="登場人物一覧">
            {actors.map((actor) => {
              const isSelected = selected?.id === actor.id;
              return (
                <button
                  key={actor.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className="byobu-roster-chip"
                  data-roster-actor={actor.id}
                  onClick={() => {
                    selectRosterActor(actor.id);
                    setActiveBoardId(null);
                  }}
                >
                  <span className="byobu-roster-dot" />
                  <span className="byobu-roster-chip-name" data-i18n-ignore="">{actor.name}</span>
                  <span className="byobu-roster-chip-role">{actor.role}</span>
                </button>
              );
            })}
          </div>

          {selected ? (
            <div className="byobu-roster-detail" data-roster-detail>
              <div className="byobu-roster-detail-name">{selected.name}</div>
              <div className="byobu-roster-detail-sub">
                {selected.role}
                {selected.voice ? ` ／ 声: ${selected.voice}` : ''}
                {` ／ 表情 ${selected.exprCount} 種`}
                {selected.outfitCount > 0 ? ` ／ 衣装 ${selected.outfitCount} 種` : ''}
              </div>
              {selected.profile ? (
                <p className="byobu-roster-detail-body">{selected.profile}</p>
              ) : (
                <p className="byobu-roster-detail-sub" style={{ margin: 0 }}>
                  右ペイン下部のバーから表情・衣装・作品軸をプレビューできます。プロフィールは「世界編集」から追記できます。
                </p>
              )}
              {selected.tags.length > 0 ? (
                <div className="byobu-roster-tags">
                  {selected.tags.map((t) => (
                    <span key={t} className="byobu-roster-tag">
                      {t}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
};
