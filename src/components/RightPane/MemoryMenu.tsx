import React, { useState } from 'react';
import { shelfGroups, type ShelfItem } from '../../core/episodes';
import { useLanguage } from '../../i18n/runtime';
import { dayOf } from '../episodeDay';

type Group = ReturnType<typeof shelfGroups>[number];

/** The memories of the character in the picture: the heading first, then the day. What is alone under its heading opens at once. */
export const MemoryMenu: React.FC<{ groups: Group[]; onPlay: (item: ShelfItem) => void }> = ({ groups, onPlay }) => {
  const lang = useLanguage();
  const [open, setOpen] = useState(false), [inside, setInside] = useState('');
  const group = groups.find((g) => g.items.length > 1 && g.label === inside);
  return (
    <div className="memory-menu" data-memory-menu>
      <button type="button" className="byobu-axis-btn byobu-scene-enter" data-memory-menu-open aria-expanded={open} onClick={() => { setOpen(!open); setInside(''); }}>
        {open ? '思い出 ▴' : '思い出 ▾'}
      </button>
      {open ? (
        <div className="memory-menu-list" role="group" aria-label="思い出">
          {group ? (
            <>
              <button type="button" className="byobu-axis-btn memory-menu-back" data-memory-menu-back onClick={() => setInside('')}><span className="memory-menu-text" data-i18n-ignore title={group.label}>‹ {group.label}</span></button>
              {group.items.map((item) => (
                <button key={`${item.place}:${item.episode.id}`} type="button" className="byobu-axis-btn" data-memory-menu-item={item.episode.id} data-i18n-ignore onClick={() => onPlay(item)}>
                  {dayOf(item.episode, lang)}<small className="memory-menu-text" title={item.episode.title}>{item.episode.title}</small>
                </button>
              ))}
            </>
          ) : groups.map((g) => (
            <button key={`${g.items[0].place}:${g.items[0].episode.id}`} type="button" className="byobu-axis-btn" data-memory-menu-group data-i18n-ignore onClick={() => (g.items.length > 1 ? setInside(g.label) : onPlay(g.items[0]))}>
              <span className="memory-menu-text" title={g.label}>{g.label}{g.items.length > 1 ? ' ›' : ''}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
};
