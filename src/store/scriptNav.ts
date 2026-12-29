import {create} from 'zustand';

/** Returns true when the editor closed itself and the caller may continue. */
export type ScriptLeaveGuard = (proceed?: () => void) => boolean;

type ScriptNavState = {
  open: boolean;
  index: number;
  minimized: boolean;
  dirty: boolean;
  /** Set by the script editor to hand a manual take-editing request to the transcript. */
  takeLine: number | null;
  /** Registered by the mounted script editor so other editors can ask before navigating away. */
  leave: ScriptLeaveGuard | null;
};

export const useScriptNav = create<ScriptNavState>(() => ({
  open: false,
  index: 0,
  minimized: false,
  dirty: false,
  takeLine: null,
  leave: null,
}));

const safeIndex = (index: number) => (Number.isFinite(index) ? Math.max(0, Math.floor(index)) : 0);

export function openScript(index = 0) {
  useScriptNav.setState({open: true, index: safeIndex(index), minimized: false});
}

export function closeScript() {
  useScriptNav.setState({open: false, minimized: false, dirty: false, leave: null});
}

/** Selection from the transcript: only moves the editor cursor, never playback. */
export function selectScriptLine(index: number) {
  if (!useScriptNav.getState().open) return;
  const next = safeIndex(index);
  if (useScriptNav.getState().index !== next) useScriptNav.setState({index: next});
}

export function setScriptDirty(dirty: boolean) {
  if (useScriptNav.getState().dirty !== dirty) useScriptNav.setState({dirty});
}

export function requestTakeEditor(line: number) {
  useScriptNav.setState({takeLine: safeIndex(line)});
}
