/**
 * Large floating lore translation window.
 *
 * Mounts the two-pane LoreTranslate content inside the shared FloatingPane
 * chrome (drag, reset position, minimize, close) and renders it through a
 * portal on document.body so it floats above the script editor and the
 * translation panel. The window body stays mounted while minimized, so the
 * selection, prompt, reply, PLaMo progress and editable drafts are preserved.
 */

import {useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {FloatingPane} from '../FloatingPane';
import {t, useLanguage, type Language} from '../../i18n/runtime';
import {LoreTranslate} from './LoreTranslate';
import type {DraftGuard} from './draftGuard';
import './loreTranslate.css';

export function LoreTranslateWindow({
  workId,
  card,
  language,
  uiLanguage,
  onClose,
  registerGuard,
}: {
  workId: string;
  card: any;
  language: Language;
  uiLanguage?: Language;
  onClose: () => void;
  registerGuard?: (guard: DraftGuard | null) => void;
}) {
  const displayLanguage = useLanguage();
  const uiLang = uiLanguage ?? displayLanguage;
  const closeRef = useRef<(() => void) | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const requestClose = () => {
    if (closeRef.current) closeRef.current();
    else onClose();
  };
  const title = t('ロア翻訳', undefined, uiLang);
  const windowNode = (
    <FloatingPane
      title={title}
      ariaLabel={title}
      defaultSide="center"
      className="lore-translate-window"
      onClose={requestClose}
      onEscape={requestClose}
      modalOpen={confirmOpen}
    >
      <div className="lore-translate-window-body" data-lore-window data-lore-translate-window>
        <LoreTranslate
          workId={workId}
          card={card}
          language={language}
          uiLanguage={uiLang}
          onClose={onClose}
          closeRef={closeRef}
          registerGuard={registerGuard}
          onConfirmOpenChange={setConfirmOpen}
        />
      </div>
    </FloatingPane>
  );
  return typeof document === 'undefined' ? windowNode : createPortal(windowNode, document.body);
}

export default LoreTranslateWindow;
