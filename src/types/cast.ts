/**
 * Cast slot limits shared by the editor core, store and UI.
 *
 * The stage supports seven simultaneous actors (slots 1..7) plus the offstage
 * voice-only slot 0. Legacy FUF synchronization keeps its historical 1..5
 * limit independent from the native 7-actor stage; callers that need that
 * legacy limit must use LEGACY_FUF_MAX_ACTORS instead of MAX_STAGE_ACTORS.
 */
export const MAX_STAGE_ACTORS = 7;
export const STAGE_SLOT_MIN = 1;
export const STAGE_SLOT_MAX = MAX_STAGE_ACTORS;
export const MAX_STAGE_SLOT = STAGE_SLOT_MAX;
export const OFFSTAGE_SLOT = 0;

export const STAGE_SLOTS = [1, 2, 3, 4, 5, 6, 7] as const;

/** Legacy FUF readers/synchronizers remain capped at the original five slots. */
export const LEGACY_FUF_MAX_ACTORS = 5;
export const LEGACY_FUF_SLOTS = [1, 2, 3, 4, 5] as const;

export type StageSlot = (typeof STAGE_SLOTS)[number];
export type ActorSlot = 0 | StageSlot;

/** True for an on-stage slot number 1..7. */
export function isStageSlot(value: unknown): value is StageSlot {
  return typeof value === 'number' && Number.isInteger(value)
    && value >= STAGE_SLOT_MIN && value <= STAGE_SLOT_MAX;
}

/** True for an actor slot number: 0 (offstage) or 1..7 (stage). */
export function isActorSlot(value: unknown): value is ActorSlot {
  return value === OFFSTAGE_SLOT || isStageSlot(value);
}

/** True for a legacy FUF on-stage slot 1..5. */
export function isLegacyFufSlot(value: unknown): value is (typeof LEGACY_FUF_SLOTS)[number] {
  return typeof value === 'number' && Number.isInteger(value)
    && value >= 1 && value <= LEGACY_FUF_MAX_ACTORS;
}
