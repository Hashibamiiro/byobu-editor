import { useMemo } from 'react';
import { resolveSessionBackdrop, type ResolvedSessionBackdrop } from '../core/backdrop';
import { useViewerStore } from './useViewerStore';

/**
 * Board backdrop in force right now, or null. Derived from the open chat every
 * time, so switching works or sessions and deleting messages need no cleanup.
 * Normal script playback never reads it.
 */
export function useSessionBackdrop(): ResolvedSessionBackdrop | null {
  const chatMode = useViewerStore((s) => s.chatMode);
  const workId = useViewerStore((s) => s.activeCartridge?.id);
  const session = useViewerStore((s) => s.activeSession);
  const local = useViewerStore((s) => s.localBackdropEvents);
  return useMemo(() => {
    if (!chatMode || !workId) return null;
    if (session) return session.cartridgeId === workId ? resolveSessionBackdrop(session.messages, session.backdropEvents) : null;
    return local?.workId === workId ? resolveSessionBackdrop([], local.events) : null;
  }, [chatMode, workId, session, local]);
}
