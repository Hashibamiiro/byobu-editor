export type TtsPeriodMode = 'comma' | 'ellipsis' | 'keep';
export type TtsSplitMode = 'none' | '120';
export type TtsQueueMode = 'A' | 'batch' | 'single';
export type LnaPermissionState = 'granted' | 'prompt' | 'denied' | 'unsupported';
export type TargetAddressSpace = 'loopback' | 'local' | 'public';

export interface TtsConfig {
  endpointUrl: string;
  model: string;
  seed: number | null;
  periodMode: TtsPeriodMode;
  splitMode: TtsSplitMode;
  queueMode: TtsQueueMode;
  timeoutMs: number;
}

export interface RequestInitWithLna extends RequestInit {
  targetAddressSpace?: TargetAddressSpace;
}

export type TtsLineStatus = 'idle' | 'queued' | 'cached' | 'playing' | 'error';

export interface TtsPlaybackCallbacks {
  /** Whose voice it is, by the id in the cast: a mouth goes with it. */
  speaker?: string;
  onLineStart?: (quoteIndex: number) => void;
  onPlaybackStart?: () => void;
  onError?: (message: string) => void;
  onLineEnd?: (quoteIndex: number) => void;
  onStatusChange?: () => void;
  /** Another turn, or a stop, took over from the one these belong to. */
  onRelease?: () => void;
}
