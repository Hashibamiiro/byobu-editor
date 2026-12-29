/**
 * Shared types for unsaved translation drafts that live inside a child panel
 * (translation panel / lore translation window). The script editor asks the
 * registered guard before closing, navigating away or saving-and-closing so
 * drafts are only dropped after an explicit keep/discard decision.
 */
export type DraftProceedResult = void | boolean | Promise<void | boolean>;

export type DraftGuard = {
  /** True while any unsaved draft, reply, note, or running request exists. */
  hasPending: () => boolean;
  /** True while the body translation panel holds a draft, reply or request. */
  hasBodyDrafts?: () => boolean;
  /**
   * Ask the owner to confirm discarding its drafts. `proceed` runs only after
   * an explicit discard; returning `false` (or rejecting) keeps the drafts so
   * a failed save/toggle/parse never drops them. `cancel` runs when the user
   * keeps the drafts.
   */
  requestDiscard: (reason: string, proceed: () => DraftProceedResult, cancel?: () => void) => void;
  /** Explicit discard used after the owner's confirmation has been accepted. */
  discard: () => void;
};
