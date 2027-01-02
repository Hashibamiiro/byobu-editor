import { create } from 'zustand';
import { episodeWork, readEpisode, workEpisodes, type Episode, type EpisodePlace, type ShelfItem, type StageWork } from '../core/episodes';
import type { CartridgeRecord, SessionRecord } from '../types/storage';
import { clearCastEnded, markCastEnded, setCastPreview, useCastEnd } from './castPreview';
import { setLookPreview } from './lookPreview';
import { useDirectionNav } from './directionNav';
import { useScriptNav } from './scriptNav';
import { useSoundNav } from './soundNav';
import { useViewerStore } from './useViewerStore';
import { closeScene } from './worldScene';

type Viewer = ReturnType<typeof useViewerStore.getState>;
type Back = Pick<Viewer, 'stagePosition' | 'viewMode' | 'activeCharSlot' | 'chatMode' | 'leftViewMode' | 'activeBoardId' | 'mobExpandSlot'> & { chat?: string; board: boolean; lineId?: string; /** The line was over: whoever goes off at its end has gone. */ ended: boolean; slots: Record<string, unknown> };
/** What is to be kept, or changed: a range of the script, one of the chat that is open, or what is on the shelf already. */
export type KeepRequest = { from: 'script'; index: number } | { from: 'chat'; messageId: string } | { edit: string; place: EpisodePlace };

type State = {
  /** The one that is played now, in the place of the script or the chat. */
  open: { item: ShelfItem; work: StageWork; back: Back } | null;
  board: boolean;
  keep: KeepRequest | null;
};
export const useEpisodes = create<State>(() => ({ open: null, board: false, keep: null }));

/** All there are for a work, those of the work first. */
export function shelfOf(work: CartridgeRecord | null | undefined, memories: readonly SessionRecord[]): ShelfItem[] {
  if (!work) return [];
  const own = memories.filter((m) => m.cartridgeId === work.id).map((m) => readEpisode(m.episode)).filter((e): e is Episode => !!e);
  return [...workEpisodes(work.card).map((episode) => ({ place: 'work' as const, episode })), ...own.map((episode) => ({ place: 'own' as const, episode }))];
}

export const openBoard = (): void => { closeScene(); useViewerStore.setState({ activeBoardId: null }); useEpisodes.setState({ board: true }); };
export const closeBoard = (): void => useEpisodes.setState({ board: false });

/** Which figure is held, and whose clothes are shown: an episode begins without, and leaves it as it was. */
const HELD = /^fuf_(slk\d+|slocked|swho|swtn|tab)$/;
const pickKeys = (all: Record<string, any>, held: boolean): Record<string, any> => Object.fromEntries(Object.entries(all).filter(([key]) => HELD.test(key) === held));
const linesOf = (work: CartridgeRecord): any[] => work.card.data.extensions?.byobu?.lines ?? [];

const quiet = (): void => { setLookPreview(null); setCastPreview(null); clearCastEnded(); };

/** Plays it. When it is over the reader is back where it was called from. */
export function openEpisode(item: ShelfItem, board: boolean): void {
  const now = useViewerStore.getState(), work = now.activeCartridge;
  if (!work) return;
  if (useScriptNav.getState().open || useSoundNav.getState().line !== null || useDirectionNav.getState().nav || useDirectionNav.getState().opening) {
    useViewerStore.setState({ notice: '台本・演出・音響の編集を閉じてから再生してください。' });
    return;
  }
  if (useEpisodes.getState().open) closeEpisode(false);
  const { stagePosition, viewMode, activeCharSlot, chatMode, leftViewMode, activeBoardId, activeSession, mobExpandSlot, localVarOverrides } = useViewerStore.getState();
  const end = useCastEnd.getState().end, ended = stagePosition?.owner === work && end?.owner === work.id && end.index === stagePosition.index;
  closeScene();
  window.dispatchEvent(new Event('byobu-preview-stop'));
  now.clearScene();
  quiet();
  useEpisodes.setState({ board: false, open: { item, work: episodeWork(work, item.episode), back: { stagePosition, viewMode, activeCharSlot, chatMode, leftViewMode, activeBoardId, mobExpandSlot, chat: activeSession?.id, board, lineId: stagePosition?.owner === work ? linesOf(work)[stagePosition.index]?.lineId : undefined, ended, slots: pickKeys(localVarOverrides, true) } } });
  useViewerStore.setState({ viewMode: 'multi', activeCharSlot: 0, mobExpandSlot: 0, openMenu: '', stagePosition: undefined, localVarOverrides: pickKeys(localVarOverrides, false) });
}

/** `again`: open the board once more if it was played from there. */
export function closeEpisode(again = true): void {
  const { open } = useEpisodes.getState();
  if (!open) return;
  useEpisodes.setState({ open: null, board: again && open.back.board });
  const now = useViewerStore.getState();
  if (now.activeCartridge?.id !== open.work.id) return;
  now.clearScene(true);
  quiet();
  const { stagePosition, viewMode, activeCharSlot, mobExpandSlot, lineId, slots } = open.back, lines = linesOf(now.activeCartridge), same = lineId ? lines.findIndex((l) => l?.lineId === lineId) : -1;
  useViewerStore.setState({
    viewMode, activeCharSlot, mobExpandSlot,
    localVarOverrides: { ...pickKeys(useViewerStore.getState().localVarOverrides, false), ...slots },
    // The work may have been saved meanwhile, and be another object by now, with that line in another place.
    stagePosition: stagePosition && { owner: now.activeCartridge, index: same >= 0 ? same : Math.max(0, Math.min(stagePosition.index, lines.length - 1)) },
  });
  if (open.back.ended && stagePosition && (same >= 0 || (!lineId && stagePosition.index < lines.length))) markCastEnded(now.activeCartridge.id, same >= 0 ? same : stagePosition.index);
}

// Whoever goes somewhere else has left it.
useViewerStore.subscribe((now, before) => {
  const { open, board } = useEpisodes.getState();
  if (now.activeCartridge?.id !== before.activeCartridge?.id) { if (open) quiet(); useEpisodes.setState({ open: null, board: false, keep: null }); return; }
  if (board && now.activeBoardId) closeBoard();
  if (open && (now.chatMode !== open.back.chatMode || now.leftViewMode !== open.back.leftViewMode || now.activeBoardId !== open.back.activeBoardId || now.activeSession?.id !== open.back.chat)) closeEpisode(false);
});
