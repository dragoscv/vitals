/**
 * Damping for a fan write: whether a freshly planned duty is worth acting on,
 * and how far towards it to move.
 *
 * # Why this exists
 *
 * A curve recomputed every sample produces a new number every sample, and a fan
 * told to follow it hunts: the owner hears the speed changing all evening, and a
 * room sitting on a threshold sets and resets the fans until someone turns the
 * automation off. The fix is not a better curve — it is refusing to act on most
 * of what the curve says. That refusal is this module, and nothing else.
 *
 * # Why four rules and not one
 *
 * Each rule answers a failure the others cannot:
 *
 * - A **deadband** stops a change too small to matter. It is not enough on its
 *   own: a room drifting slowly *through* a threshold takes the target with it
 *   one whole step at a time, every step bigger than the deadband, and the fan
 *   still moves. The deadband alone also does nothing about a spike.
 * - A **minimum interval** stops acting more than once in a window, which is what
 *   actually stops the all-evening chatter: a target recorded inside the window is
 *   not lost, it waits. On its own it is not enough either, because the first
 *   sample of a genuine spike would still be applied whole.
 * - A **maximum step** stops that spike from being applied whole. It alone would
 *   still act every sample, just smaller, which is a smoother howl but a howl.
 * - **Urgency** is the one exception to the window. Refusing to act is safe when
 *   the machine is cooling and dangerous when it is heating, so a large *rise* is
 *   never deferred — a large *fall* always can be, and quieting one window later
 *   is inaudible.
 *
 * # What it does not do
 *
 * It does not decide a duty. It is handed a duty that has already been through
 * the floors in `fanProfile`, and it decides whether that duty — or the next
 * step towards it — is what gets written. The floors are re-applied here anyway,
 * because the step it computes is a new number the curve never produced, and a
 * number that leaves this module without a floor is a number the pump floor does
 * not cover.
 *
 * The clock is injected. The caller passes `nowMs` and owns the state; nothing
 * here reads a clock or keeps a module-level variable, which is the only reason
 * a test can prove the deferral at 03:00 without waiting until 03:00.
 */

import { MIN_PERCENT, clampPercent } from './fanProfile';

/** What the last write actually applied, and when. The caller owns this. */
export interface FanRampState {
  readonly dutyPercent: number;
  readonly atMs: number;
}

/** The damping the writer is configured with, per header. */
export interface FanRampConfig {
  /** The most a single write may move, up or down. */
  readonly maxStepPercent: number;
  /** The shortest gap between two writes, unless one is urgent. */
  readonly minIntervalMs: number;
  /** A difference smaller than this is not a change at all. */
  readonly deadbandPercent: number;
  /** The header's floor — `MIN_PERCENT`, or the pump floor for a pump. */
  readonly floorPercent: number;
  /** A rise of at least this much is urgent and ignores the window. */
  readonly urgentRisePercent: number;
}

export type FanRampReasonCode =
  'applied' | 'limited-by-step' | 'deferred-by-window' | 'within-deadband' | 'unknown-reading';

export interface FanRampReason {
  readonly code: FanRampReasonCode;
  /** Numbers the page prints with the reason; absent when there are none. */
  readonly values?: Readonly<Record<string, number>>;
}

export type FanRampDecision =
  | { readonly kind: 'apply'; readonly dutyPercent: number; readonly reason: FanRampReason }
  | { readonly kind: 'hold'; readonly reason: FanRampReason };

/**
 * The damping a new writer starts with.
 *
 * The step is a tenth of the range: large enough that any target is reached
 * within a handful of samples, small enough that no single write is a step
 * change anyone hears. The window is fifteen seconds — long enough that a person
 * does not hear two changes in the same breath, short enough that a warm-up still
 * tracks its curve. The deadband is three percent, wider than tachometer jitter
 * and narrower than any change worth a person's attention. The urgent rise is a
 * fifth of the range, which is a real load change rather than drift; it is
 * deliberately well above the deadband, so "urgent" can never mean "jitter".
 */
export const DEFAULT_RAMP: FanRampConfig = {
  maxStepPercent: 10,
  minIntervalMs: 15_000,
  deadbandPercent: 3,
  floorPercent: MIN_PERCENT,
  urgentRisePercent: 20,
};

/** A reading that could not be taken: never a number, never a zero, never hot. */
function isUnknown(value: number | null): value is null {
  return value === null || !Number.isFinite(value);
}

/**
 * Whether a newly planned duty should be applied now, and how far towards it to
 * move. Pure: the same inputs always give the same decision.
 *
 * The order of the checks is the design. An unknown reading is answered first,
 * because every later rule would otherwise be reasoning about a number nobody
 * read. The first application is answered next, because there is no step to
 * limit and no window to respect. Only then do the deadband, the window and the
 * step apply, in that order: what is not a change cannot be a deferred change,
 * what is deferred is not yet stepped, and only a change that is due is moved
 * towards its target.
 */
export function decideFanRamp(
  planned: number | null,
  state: FanRampState | null,
  config: FanRampConfig,
  nowMs: number,
): FanRampDecision {
  // Null is not zero. A missing temperature must never be turned into the floor
  // (which would slow a fan on no evidence) or a stop; the only safe answer is
  // to keep doing what the last write did.
  if (isUnknown(planned)) {
    return { kind: 'hold', reason: { code: 'unknown-reading' } };
  }

  // Clamped here as well as upstream: the step below is a number the curve never
  // produced, so this is where the pump floor covers it too.
  const target = clampPercent(planned, config.floorPercent);

  // Nothing applied yet: no step to limit, no window to respect, so the target
  // is written as it stands. Waiting here would only delay the first useful act.
  if (state === null) {
    return { kind: 'apply', dutyPercent: target, reason: { code: 'applied', values: { target } } };
  }

  const difference = target - state.dutyPercent;

  // Smaller than the deadband is not a change: tachometer jitter and a room
  // drifting by a tenth of a degree must never move a fan. Exactly the deadband
  // is past the line and does count.
  if (Math.abs(difference) < config.deadbandPercent) {
    return {
      kind: 'hold',
      reason: {
        code: 'within-deadband',
        values: { difference: Math.abs(difference), deadband: config.deadbandPercent },
      },
    };
  }

  // Urgent means a large *rise*: more cooling cannot wait, because refusing to
  // act is safe while a machine cools and dangerous while it heats. A fall is
  // never urgent — quieting one window later cannot be overheard — and neither
  // is a small rise, which is the chatter this module exists to silence.
  const urgent = difference >= config.urgentRisePercent;

  const elapsedMs = nowMs - state.atMs;
  if (!urgent && elapsedMs < config.minIntervalMs) {
    return {
      kind: 'hold',
      reason: {
        code: 'deferred-by-window',
        values: { elapsedMs, minIntervalMs: config.minIntervalMs },
      },
    };
  }

  // Due, so move towards the target — but by at most one step, so a sudden load
  // spike ramps rather than howls. Reached over several calls, never skipped.
  if (Math.abs(difference) > config.maxStepPercent) {
    const stepped = clampPercent(
      state.dutyPercent + Math.sign(difference) * config.maxStepPercent,
      config.floorPercent,
    );
    return {
      kind: 'apply',
      dutyPercent: stepped,
      reason: {
        code: 'limited-by-step',
        values: { target, step: config.maxStepPercent },
      },
    };
  }

  return { kind: 'apply', dutyPercent: target, reason: { code: 'applied', values: { target } } };
}

/**
 * The state after a decision, for a caller that does not want to think about it.
 *
 * A hold leaves the state untouched — including `atMs`. Renewing the window on a
 * refusal would mean a stream of near-misses kept pushing the next real change
 * further away, which is a fan that never moves.
 */
export function nextState(
  current: FanRampState | null,
  decision: FanRampDecision,
  nowMs: number,
): FanRampState | null {
  if (decision.kind === 'hold') return current;
  return { dutyPercent: decision.dutyPercent, atMs: nowMs };
}
