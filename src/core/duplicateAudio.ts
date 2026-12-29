export interface DuplicateAudioTake {
  id: string;
  line: number;
  voice: string;
  text: string;
  seed: number;
  seconds: number;
  createdAt?: number;
}

export interface DuplicateLineAudioSnapshot {
  takes: DuplicateAudioTake[];
  choices: Map<number, string>;
  detachedChoices: Map<number, string>;
  staleLines: Set<number>;
  notes: Map<string, string>;
  saved: Set<string>;
  temporary: Map<string, ArrayBuffer>;
}

export interface DuplicateLineAudioUpdate {
  index: number;
  position: number;
  voice: boolean;
  /** Persisted take/choice key remapping after line insertion. */
  keyMap: Map<string, string>;
  sourceChoiceId?: string;
  newTake?: DuplicateAudioTake;
  newTakePersisted?: boolean;
  newChoicePersisted?: boolean;
  tempData?: ArrayBuffer;
  addedSavedKeys: string[];
}

export interface DuplicateAudioState {
  takes: DuplicateAudioTake[];
  choices: Map<number, string>;
  detachedChoices: Map<number, string>;
  staleLines: Set<number>;
  notes: Map<string, string>;
  saved: Set<string>;
  temporary: Map<string, ArrayBuffer>;
}

export function snapshotDuplicateAudio(state: DuplicateAudioState): DuplicateLineAudioSnapshot {
  return {
    takes: structuredClone(state.takes),
    choices: new Map(state.choices),
    detachedChoices: new Map(state.detachedChoices),
    staleLines: new Set(state.staleLines),
    notes: new Map(state.notes),
    saved: new Set(state.saved),
    temporary: new Map(state.temporary),
  };
}

export function restoreDuplicateAudio(state: DuplicateAudioState, snapshot: DuplicateLineAudioSnapshot): void {
  state.takes = structuredClone(snapshot.takes);
  state.choices = new Map(snapshot.choices);
  state.detachedChoices = new Map(snapshot.detachedChoices);
  state.staleLines = new Set(snapshot.staleLines);
  state.notes = new Map(snapshot.notes);
  state.saved = new Set(snapshot.saved);
  state.temporary = new Map(snapshot.temporary);
}

/**
 * Shift all live line-indexed audio state after inserting a line at
 * `update.position` after `update.index`. Old takes/choices/memos keep their
 * identities; only line indices move. Memos are never copied to a cloned take.
 */
export function applyDuplicateAudioUpdate(state: DuplicateAudioState, update: DuplicateLineAudioUpdate): void {
  const shift = (line: number) => (line > update.index ? line + 1 : line);
  state.takes = state.takes.map((take) =>
    take.line > update.index ? { ...take, line: take.line + 1 } : take,
  );
  if (update.newTake) state.takes = [...state.takes, { ...update.newTake }];
  const nextChoices = new Map<number, string>();
  for (const [line, id] of state.choices) nextChoices.set(shift(line), id);
  if (update.newTake && update.voice) nextChoices.set(update.position, update.newTake.id);
  state.choices = nextChoices;
  const nextDetached = new Map<number, string>();
  for (const [line, id] of state.detachedChoices) nextDetached.set(shift(line), id);
  state.detachedChoices = nextDetached;
  state.staleLines = new Set([...state.staleLines].map(shift));
  const nextSaved = new Set<string>();
  for (const key of state.saved) nextSaved.add(update.keyMap.get(key) ?? key);
  for (const key of update.addedSavedKeys) nextSaved.add(key);
  state.saved = nextSaved;
  if (update.newTake && !update.newTakePersisted && update.tempData) {
    state.temporary.set(update.newTake.id, update.tempData);
  }
}
