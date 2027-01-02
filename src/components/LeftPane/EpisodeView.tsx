import React from 'react';
import { closeEpisode, useEpisodes } from '../../store/episodes';
import { useLanguage } from '../../i18n/runtime';
import { useIsMobile } from '../../hooks/useIsMobile';
import { dayOf } from '../episodeDay';
import { CastStory } from './ChatStream';

/** An episode in the place of the script or the chat it was called from. */
export const EpisodeView: React.FC = () => {
  const open = useEpisodes((s) => s.open), lang = useLanguage(), stacked = useIsMobile();
  React.useEffect(() => {
    const leave = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || document.querySelector('dialog:modal,[aria-modal="true"],[role="alertdialog"],.byobu-floating-pane:not(.byobu-floating-pane--min),.settings-shade')) return;
      e.preventDefault();
      closeEpisode();
    };
    window.addEventListener('keydown', leave);
    return () => window.removeEventListener('keydown', leave);
  }, []);
  if (!open) return null;
  const { episode } = open.item;
  return (
    <CastStory key={episode.id} work={open.work} ended={closeEpisode} head={stacked ? null : (
      <div className="episode-head" data-episode-view={episode.id}>
        <span className="episode-mark">回想</span>
        <strong data-i18n-ignore title={episode.title}>{episode.title}</strong>
        <span className="episode-day" data-i18n-ignore>{dayOf(episode, lang)}</span>
        <button type="button" className="byobu-world-pill" data-episode-back onClick={() => closeEpisode()}>元の場所へ戻る</button>
      </div>
    )} />
  );
};
