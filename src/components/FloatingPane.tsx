import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { IconButton } from './IconControls';
import {
  activateFloatingWindow,
  handleFloatingEscape,
  isTopFloatingEscape,
  registerFloatingEscape,
  registerFloatingWindow,
} from './floatingStack';

type Props = {
  title: string;
  ariaLabel: string;
  defaultSide?: 'right' | 'center';
  className?: string;
  headerActions?: React.ReactNode;
  onClose: () => void;
  /** Optional topmost Escape handler; when set, Escape belongs to this window. */
  onEscape?: () => void;
  /** While an in-window confirmation is open, show the body even if minimized. */
  modalOpen?: boolean;
  /**
   * For windows whose content changes in height: the title bar stays where it is, and
   * the window reaches down from there as far as there is room.
   */
  anchored?: boolean;
  /** Escape leaves the window alone while only its title bar is left. */
  escapeOnlyOpen?: boolean;
  /** A new value brings the window to the front, and back from its title bar. */
  raise?: number;
  children: React.ReactNode;
};

/** What an anchored window keeps of itself below its title bar, wherever it is moved. */
const ANCHORED_ROOM = 240;

/**
 * Draggable, minimizable floating tool window with reset-position button.
 * Keeps children mounted when minimized so unsaved form edits are preserved,
 * and re-clamps position on restore and window resize so controls stay on screen.
 */
export const FloatingPane: React.FC<Props> = ({
  title,
  ariaLabel,
  defaultSide = 'right',
  className = '',
  headerActions,
  onClose,
  onEscape,
  modalOpen = false,
  anchored = false,
  escapeOnlyOpen = false,
  raise,
  children,
}) => {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [minimized, setMinimized] = useState(false);
  const displayMinimized = minimized && !modalOpen;
  const paneRef = useRef<HTMLElement>(null);
  const dragRef = useRef<{ pointerId: number; startX: number; startY: number; origX: number; origY: number } | null>(null);

  const clampPos = useCallback((p: { x: number; y: number }): { x: number; y: number } => {
    const el = paneRef.current;
    const rect = el?.getBoundingClientRect();
    const w = rect?.width ? Math.min(rect.width, window.innerWidth - 16) : 360;
    const h = anchored && !displayMinimized ? ANCHORED_ROOM : rect?.height ?? 0;
    const tools = parseFloat(document.documentElement.style.getPropertyValue('--byobu-tools-bottom')) || 44;
    // Same limit as --byobu-pane-top.
    const belowTools = document.documentElement.dataset.split === 'stack' || window.innerHeight <= 500;
    const minY = belowTools ? Math.max(58, Math.min(tools + 6, window.innerHeight - 180)) : 8;
    const maxX = Math.max(8, window.innerWidth - w - 8);
    // Keep the whole window (especially its controls) inside the viewport.
    // Using the live rect height also re-clamps after expanding a minimized
    // pane and after the viewport shrinks.
    const maxY = Math.max(minY, window.innerHeight - h - 8);
    return {
      x: Math.round(Math.max(8, Math.min(maxX, p.x))),
      y: Math.round(Math.max(minY, Math.min(maxY, p.y))),
    };
  }, [anchored, displayMinimized]);

  // Register on open so a newly opened window comes to the front, and keep
  // restored windows in the same active stacking order.
  useLayoutEffect(() => registerFloatingWindow(paneRef.current), []);
  useLayoutEffect(() => {
    if (!minimized || modalOpen) activateFloatingWindow(paneRef.current);
  }, [minimized, modalOpen]);

  useLayoutEffect(() => {
    if (raise === undefined) return;
    setMinimized(false);
    activateFloatingWindow(paneRef.current);
  }, [raise]);

  // Re-clamp after expanding from minimized or when viewport shrinks
  useLayoutEffect(() => {
    if (!pos) return;
    const clamped = clampPos(pos);
    if (clamped.x !== pos.x || clamped.y !== pos.y) {
      setPos(clamped);
    }
  }, [minimized, modalOpen, clampPos]);

  useEffect(() => {
    if (!pos) return;
    const reclamp = () => {
      setPos((prev) => {
        if (!prev) return prev;
        const next = clampPos(prev);
        return next.x === prev.x && next.y === prev.y ? prev : next;
      });
    };
    const onResize = () => reclamp();
    window.addEventListener('resize', onResize);
    window.addEventListener('byobu-tools-moved', onResize);
    // Set after the resize event when a phone is turned.
    const split = new MutationObserver(reclamp);
    split.observe(document.documentElement, { attributes: true, attributeFilter: ['data-split'] });
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && paneRef.current) {
      observer = new ResizeObserver(reclamp);
      observer.observe(paneRef.current);
    }
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('byobu-tools-moved', onResize);
      split.disconnect();
      observer?.disconnect();
    };
  }, [pos !== null, clampPos]);

  // Register Escape ownership so child windows consume Escape before the
  // script editor can close the parent. Also works without a script editor.
  const takesEscape = !!onEscape && !(escapeOnlyOpen && displayMinimized);
  useEffect(() => {
    if (!onEscape || !takesEscape) return;
    return registerFloatingEscape(paneRef.current, onEscape);
  }, [onEscape, takesEscape]);

  useEffect(() => {
    if (!onEscape) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented) return;
      if (!isTopFloatingEscape(paneRef.current)) return;
      if (!handleFloatingEscape(null)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onEscape]);

  const onHeaderPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button,input,select,a')) return;
    const el = paneRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origX: rect.left,
      origY: rect.top,
    };
  };

  const onHeaderPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (!dragRef.current || dragRef.current.pointerId !== e.pointerId || !paneRef.current) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    setPos(clampPos({ x: dragRef.current.origX + dx, y: dragRef.current.origY + dy }));
  };

  const onHeaderPointerUp = (e: React.PointerEvent<HTMLElement>) => {
    if (dragRef.current && dragRef.current.pointerId === e.pointerId) {
      dragRef.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    }
  };

  const style: React.CSSProperties | undefined = pos
    ? { left: pos.x, top: pos.y, right: 'auto', bottom: 'auto', transform: 'none',
        ...(anchored && !displayMinimized ? { maxHeight: `calc(100dvh - ${pos.y + 8}px)` } : {}) }
    : undefined;

  return (
    <aside
      ref={paneRef}
      className={`byobu-floating-pane byobu-floating-pane--${defaultSide}${displayMinimized ? ' byobu-floating-pane--min' : ''}${modalOpen ? ' byobu-floating-pane--confirm' : ''} ${className}`}
      aria-label={ariaLabel}
      style={style}
      data-floating-pane
    >
      <header
        className="byobu-floating-head"
        onPointerDown={onHeaderPointerDown}
        onPointerMove={onHeaderPointerMove}
        onPointerUp={onHeaderPointerUp}
        onPointerCancel={onHeaderPointerUp}
        title="ドラッグでウィンドウを移動"
      >
        <strong className="byobu-floating-title">{title}</strong>
        <div className="byobu-floating-actions">
          {headerActions}
          {pos ? (
            <button
              type="button"
              className="byobu-world-pill"
              title="ウィンドウの位置を元に戻す"
              aria-label="位置を戻す"
              onClick={() => setPos(null)}
            >
              ↺
            </button>
          ) : null}
          <button
            type="button"
            className="byobu-world-pill"
            title={minimized ? 'ウィンドウを展開' : 'タイトルバーのみに最小化'}
            aria-label={minimized ? '展開' : '最小化'}
            aria-pressed={minimized}
            onClick={() => setMinimized((m) => !m)}
          >
            {minimized ? '▢' : '—'}
          </button>
          <IconButton icon="close" label="閉じる" title="閉じる" onClick={onClose} />
        </div>
      </header>
      <div className="byobu-floating-body" hidden={displayMinimized}>
        {children}
      </div>
    </aside>
  );
};
