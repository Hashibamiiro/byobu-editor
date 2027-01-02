import React, { useMemo, useState } from 'react';
import { coverOf, peopleIn, type ShelfItem } from '../../core/episodes';
import { closeBoard, openEpisode, shelfOf, useEpisodes } from '../../store/episodes';
import { useViewerStore } from '../../store/useViewerStore';
import { t, useLanguage } from '../../i18n/runtime';
import { AssetImg } from '../AssetImg';
import { dayOf } from '../episodeDay';

/** All that is remembered, side by side as pictures. */
export const MemoryBoard: React.FC = () => {
  const work = useViewerStore((s) => s.activeCartridge), memories = useViewerStore((s) => s.memories), saveEpisode = useViewerStore((s) => s.saveEpisode);
  const lang = useLanguage();
  const [person, setPerson] = useState(''), [busy, setBusy] = useState('');
  const shelf = useMemo(() => shelfOf(work, memories).sort((a, b) => b.episode.createdAt - a.episode.createdAt), [work, memories]);
  const cast = work?.card.data.extensions?.byobu?.cast as Record<string, any> | undefined;
  const people = useMemo(() => [...new Set(shelf.flatMap((s) => peopleIn(s.episode)))].filter((id) => cast && Object.hasOwn(cast, id)), [shelf, cast]);
  if (!work) return null;
  const chosen = people.includes(person) ? person : '', shown = chosen ? shelf.filter((s) => peopleIn(s.episode).includes(chosen)) : shelf;
  const change = async (item: ShelfItem, ask: string, run: () => Promise<void>) => {
    if (busy || !window.confirm(ask)) return;
    setBusy(item.episode.id);
    try { await run(); } catch (e) { useViewerStore.setState({ notice: e instanceof Error ? e.message : '保存できませんでした。' }); } finally { setBusy(''); }
  };
  return (
    <div className="byobu-board-view memory-board" data-memory-board role="region" aria-label="回想">
      <div className="byobu-board-header">
        <div className="byobu-board-tabs">
          <strong className="memory-board-name">回想</strong>
          {people.length > 1 ? (
            <>
              <button type="button" className="byobu-world-pill" aria-pressed={!chosen} onClick={() => setPerson('')}>{t('すべて（{0}）', [shelf.length], lang)}</button>
              {people.map((id) => (
                <button key={id} type="button" className="byobu-world-pill" data-memory-person={id} data-i18n-ignore aria-pressed={chosen === id} onClick={() => setPerson(chosen === id ? '' : id)}>{cast![id].name || id}</button>
              ))}
            </>
          ) : null}
        </div>
        <button type="button" className="byobu-world-pill" data-memory-board-close onClick={closeBoard}>✕ 舞台へ戻る</button>
      </div>
      {shown.length ? (
        <div className="byobu-card-grid">
          {shown.map((item) => {
            const { place, episode } = item, cover = coverOf(episode, cast), key = { 'data-memory': episode.id };
            return (
              <article key={`${place}:${episode.id}`} className="byobu-board-card memory-card" {...key} data-memory-place={place}>
                <button type="button" className="byobu-board-card-thumb" data-memory-play title="この思い出を再生" onClick={() => openEpisode(item, true)}>
                  {cover ? <AssetImg name={cover} /> : <span className="memory-blank" aria-hidden="true">❖</span>}
                  {episode.group ? <span className="byobu-board-card-badge" data-i18n-ignore>{episode.group}</span> : null}
                </button>
                <div className="byobu-board-card-body">
                  <div className="byobu-board-card-head"><strong data-i18n-ignore>{episode.title}</strong></div>
                  <div className="byobu-board-card-sub"><span data-i18n-ignore>{dayOf(episode, lang)}</span> ・ <span>{place === 'own' ? '自分の思い出' : '作品の思い出'}</span></div>
                  <div className="byobu-board-card-foot">
                    <button type="button" className="byobu-world-pill" data-memory-edit disabled={!!busy} onClick={() => useEpisodes.setState({ keep: { edit: episode.id, place } })}>編集</button>
                    {place === 'own' ? (
                      <button type="button" className="byobu-world-pill" data-memory-give disabled={!!busy} title="作品と一緒に保存し、書き出したファイルにも入れます"
                        onClick={() => void change(item, t('「{0}」を作品に入れますか？\nこれから書き出す作品には、あなたの発言も含めてこの会話が入ります。', [episode.title], lang), () => saveEpisode('work', episode.id, (e) => e, { from: 'own', work, seen: episode }))}>作品に入れる</button>
                    ) : null}
                    <button type="button" className="byobu-world-pill" data-memory-delete disabled={!!busy}
                      onClick={() => void change(item, t('「{0}」を削除しますか？ 元に戻せません。台本やチャットはそのまま残ります。', [episode.title], lang), () => saveEpisode(place, episode.id, () => null, { work, seen: episode }))}>削除</button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <p className="memory-none">思い出はまだありません。チャットの発言の「⋯」か、台本編集の「思い出に残す」から残せます。</p>
      )}
    </div>
  );
};
