import React, { useEffect, useRef, useState } from 'react';
import { t, useLanguage } from '../i18n/runtime';

/** What became of it. `failed`: why not, and what to do instead. `note`: what else there is to know. */
export type Copied = { failed?: string; note?: string } | void;

/**
 * Tells on itself that something has been copied: the line at the top of the window is out of sight to who has scrolled down to
 * the button. It keeps its width meanwhile.
 */
export const CopyButton: React.FC<{ copy: () => Promise<Copied>; children: string } & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'onCopy'> & Record<`data-${string}`, unknown>> = ({ copy, children, className = 'llm-settings-btn llm-settings-btn--primary', ...rest }) => {
  const lang = useLanguage(), [told, setTold] = useState<{ n: number; failed?: string; note?: string } | null>(null), [shown, setShown] = useState(false);
  const asked = useRef(0), timer = useRef(0);
  useEffect(() => () => { asked.current = -1; window.clearTimeout(timer.current); }, []);
  const press = async () => {
    const n = ++asked.current;
    let had: Copied;
    try { had = await copy(); } catch { had = { failed: 'クリップボードへのコピーに失敗しました。手動で選択してコピーしてください。' }; }
    // Pressed again meanwhile, or the window is closed.
    if (asked.current !== n) return;
    window.clearTimeout(timer.current);
    setTold({ n, ...had }); setShown(true);
    timer.current = window.setTimeout(() => setShown(false), had?.failed ? 4000 : 2000);
  };
  const label = t(children, [], lang), done = told?.failed ? t('✕ コピー失敗', [], lang) : t('✓ コピーしました', [], lang);
  return (
    <span className="copy-button">
      <button {...rest} type="button" className={className} data-copied={shown ? (told?.failed ? 'failed' : 'done') : undefined} data-hold={shown ? label : done} onClick={() => void press()}>
        <span key={shown ? told?.n : 'label'}>{shown ? done : label}</span>
      </button>
      <span role="status" className="copy-told">{shown ? done : ''}</span>
      {told?.failed ? <small className="llm-settings-error" data-copy-failed>{t(told.failed, [], lang)}</small> : told?.note ? <small data-copy-note>{told.note}</small> : null}
    </span>
  );
};
