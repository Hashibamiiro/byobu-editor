import { useEffect } from 'react';
import { useViewerStore } from '../store/useViewerStore';
import { nonEmpty, parseActStages } from '../core/varParser';
import { extractWorldManifest, findBoardForHotkey } from '../core/interactiveBoard';

export function useShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const layer=useViewerStore.getState();
      if(e.defaultPrevented||e.isComposing)return;
      if(layer.overlayMode){
        if(e.key==='Escape'&&!e.repeat){
          e.preventDefault();
          e.stopImmediatePropagation();
          layer.setOverlayMode('');
        }
        return;
      }
      if(document.querySelector('dialog:modal,[aria-modal="true"],[role="alertdialog"],.take-editor,.direction-panel,.sound-editor,.material-pane,.script-editor,.byobu-floating-pane:not(.byobu-floating-pane--min),[data-asr-modal]:not([data-asr-minimized="true"]),.settings-shade'))return;
      const target = e.target as HTMLElement | null;
      const active = document.activeElement as HTMLElement | null;
      const editableSelector =
        '[role=separator], input, textarea, select, [contenteditable]:not([contenteditable="false"])';
      for (const node of [target, active]) {
        if (!node || node === document.body) continue;
        if (
          node.closest?.(editableSelector) ||
          node.isContentEditable ||
          node.tagName === 'INPUT' ||
          node.tagName === 'TEXTAREA' ||
          node.tagName === 'SELECT'
        ) {
          return;
        }
      }
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;

      const st = useViewerStore.getState();
      if (!st.activeCartridge) return;

      const vars = st.getMergedVars();
      const scnt = parseInt(vars.fuf_scnt || '0', 10) || 0;

      if (e.key === 'Escape' || e.key === '0') {
        if (st.overlayMode) {
          st.setOverlayMode('');
        } else if (st.openMenu) {
          st.setOpenMenu('');
        } else {
          st.setViewMode('multi');
        }
        return;
      }

      if (e.key >= '1' && e.key <= '5') {
        const slot = parseInt(e.key, 10);
        if (slot <= scnt && nonEmpty(vars[`fuf_sn${slot}`])) {
          if (st.viewMode === 'char_portrait' && st.activeCharSlot === slot) {
            st.setOpenMenu(st.openMenu === `portrait:${slot}` ? '' : `portrait:${slot}`);
          } else {
            st.setViewMode('char_portrait', slot);
          }
        }
        return;
      }

      const lower = e.key.toLowerCase();

      if (lower === 'q') {
        const slot = st.activeCharSlot || 1;
        const hasAct = parseActStages(vars, slot).items.length > 0;
        if (st.viewMode === 'char_act') {
          st.setViewMode('char_portrait', slot);
        } else if (hasAct) {
          st.setViewMode('char_act', slot);
        }
        return;
      }

      if (lower === 'w') {
        const slot = st.activeCharSlot || 1;
        const hasAct = parseActStages(vars, slot).items.length > 0;
        if (hasAct) {
          if (st.viewMode === 'char_act') {
            st.setOpenMenu(st.openMenu === `act:${slot}` ? '' : `act:${slot}`);
          } else {
            st.setViewMode('char_act', slot);
          }
        }
        return;
      }

      if (lower === 'm' || lower === 'i') {
        if (e.repeat) return;
        const board = findBoardForHotkey(extractWorldManifest(st.activeCartridge.card), lower);
        if (!board) return;
        e.preventDefault();
        st.setActiveBoardId(st.activeBoardId === board.id ? null : board.id);
        return;
      }
      if (lower === 's') {
        st.togglePanelFold();
        return;
      }
      if (e.key === 'ArrowLeft') {
        if (!st.nativeStage && (st.activeSession?.messages.length ?? 0) === 0) {
          st.stepGreeting(-1);
        }
        return;
      }
      if (e.key === 'ArrowRight') {
        if (!st.nativeStage && (st.activeSession?.messages.length ?? 0) === 0) {
          st.stepGreeting(1);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown,true);
    return () => window.removeEventListener('keydown', onKeyDown,true);
  }, []);
}