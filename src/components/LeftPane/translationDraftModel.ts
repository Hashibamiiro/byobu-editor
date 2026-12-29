/**
 * Pure retry merge for the body translation panel.
 *
 * A local retry only replaces rows the user has not touched. Failed rows,
 * skipped rows, and rows whose text was edited away from the last generated
 * baseline keep their previous draft (and skip flag), so a partial retry can
 * never silently erase unsaved manual corrections.
 */
export type TranslationRetryInput = {
  previous?: ReadonlyArray<string>;
  baseline?: ReadonlyArray<string>;
  skipped?: ReadonlyArray<boolean>;
  next: ReadonlyArray<string>;
  failed: ReadonlySet<number>;
};

export type TranslationRetryResult = {
  draft: string[];
  baseline: string[];
  skip: boolean[];
  kept: number[];
  /** Subset of `kept` the user protected (edited or unticked), excluding plain failures. */
  userKept: number[];
};

export function mergeTranslationRetry(input: TranslationRetryInput): TranslationRetryResult {
  const previous = input.previous ?? [];
  const baseline = input.baseline ?? [];
  const skipped = input.skipped ?? [];
  const draft: string[] = [];
  const nextBaseline: string[] = [];
  const skip: boolean[] = [];
  const kept: number[] = [];
  const userKept: number[] = [];

  input.next.forEach((text, i) => {
    const prev = previous[i];
    const hasPrev = typeof prev === 'string';
    const edited = hasPrev && baseline[i] !== undefined && prev !== baseline[i];
    const isSkipped = skipped[i] === true;
    const keep = hasPrev && (input.failed.has(i) || isSkipped || edited);
    if (keep) {
      draft.push(prev);
      nextBaseline.push(baseline[i] !== undefined ? baseline[i] : prev);
      skip.push(isSkipped);
      kept.push(i);
      if (isSkipped || edited) userKept.push(i);
    } else {
      draft.push(text);
      nextBaseline.push(text);
      skip.push(false);
    }
  });

  return {draft, baseline: nextBaseline, skip, kept, userKept};
}
