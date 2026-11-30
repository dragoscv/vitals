/**
 * A first profile, argued from what the machine was measured doing.
 *
 * # Why this is derived rather than invented
 *
 * The owner's two complaints are about behaviour over time — he does not want
 * to hear the speed changing often, and a higher speed does not necessarily
 * mean a lower temperature — and neither can be answered by a plausible-looking
 * curve typed by a person or guessed by a model. So this module reads the
 * counters S29-04 accumulates (the band of temperatures each header was seen
 * at, and how often it moved) and turns them into a curve whose every number
 * can be traced to a measurement. The rationale is returned beside the curve,
 * in the user's own language, for exactly that reason: a proposal nobody can
 * check is a proposal nobody should accept.
 *
 * # The shape it argues for
 *
 * *Few wide steps, not a line that follows every degree.* A fan whose speed
 * tracks the temperature changes constantly and is heard doing it. The number
 * of steps is therefore chosen from how often the header was measured moving:
 * the noisier the header, the fewer the steps, which is the opposite of what a
 * "responsive curve" would do and the point of the whole exercise. Everything
 * above the hottest temperature seen is one step to the maximum, with headroom
 * so the machine does not sit against the ceiling on a warm day.
 *
 * Nothing here writes to hardware, and nothing here is applied until a person
 * accepts it.
 */

import type { FanSummary } from './fanHistory';
import type { HeaderKind } from './fanLabels';
import {
  MAX_PERCENT,
  createProfile,
  floorForKind,
  normaliseCurve,
  type CurvePoint,
  type FanCurve,
  type FanProfile,
} from './fanProfile';

/** Headroom above the hottest temperature seen, so the ceiling is not at 1 °C. */
const HEADROOM_C = 10;

/** A curve drawn from a handful of frames would be a curve drawn from noise. */
const MIN_SAMPLES_FOR_A_CURVE = 10;

/** A curve needs at least this much of a band to be a curve at all. */
const MIN_BAND_C = 5;

/** One line of the argument for a curve, translated by the page. */
export type RationaleLine =
  | {
      readonly code: 'band';
      readonly samples: number;
      readonly hours: number;
      readonly celsiusMin: number;
      readonly celsiusMax: number;
      readonly rpmMin: number;
      readonly rpmMax: number;
    }
  | { readonly code: 'flap'; readonly changesPerHour: number; readonly steps: number }
  | { readonly code: 'headroom'; readonly celsius: number }
  | { readonly code: 'floor'; readonly percent: number; readonly pump: boolean };

/** Why a header was left out of the proposal. */
export type SkipReason =
  | { readonly code: 'no-temperature' }
  | { readonly code: 'too-few-samples'; readonly samples: number };

export interface ProposalInput {
  readonly header: string;
  readonly displayName: string;
  readonly kind: HeaderKind;
  readonly summary: FanSummary;
}

export interface ProfileProposal {
  readonly profile: FanProfile;
  readonly rationale: Readonly<Record<string, readonly RationaleLine[]>>;
  /** Headers left out and why, so an omission is visible rather than silent. */
  readonly skipped: Readonly<Record<string, SkipReason>>;
}

/**
 * How many steps a curve should have, from how often the header was seen
 * moving.
 *
 * The rule is inverted on purpose: the more a header flaps under the board's
 * own control, the *fewer* steps its proposed curve gets, because a step is
 * something a person hears and a header that already changes forty times an
 * hour does not need help changing more.
 */
export function stepsForFlapRate(changesPerHour: number | null): number {
  if (changesPerHour === null) return 3;
  if (changesPerHour <= 10) return 4;
  if (changesPerHour <= 40) return 3;
  return 2;
}

/** The curve for one header, or null when the measurements cannot argue for one. */
export function proposeCurve(
  input: ProposalInput,
): { curve: FanCurve; rationale: RationaleLine[] } | null {
  const { summary, kind } = input;
  const { celsiusMin, celsiusMax } = summary;

  if (celsiusMin === null || celsiusMax === null) return null;
  if (summary.samples < MIN_SAMPLES_FOR_A_CURVE) return null;

  const floor = floorForKind(kind);
  const low = celsiusMin;
  // The band ends where the machine was seen, plus headroom: without it the
  // curve reaches its maximum at the warmest temperature ever measured, which
  // is the temperature at which it was already working hardest.
  const high = Math.max(celsiusMax + HEADROOM_C, low + MIN_BAND_C);

  const steps = stepsForFlapRate(summary.changesPerHour);
  const points: CurvePoint[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    points.push({
      celsius: low + (high - low) * t,
      percent: floor + (MAX_PERCENT - floor) * t,
    });
  }

  const rationale: RationaleLine[] = [
    {
      code: 'band',
      samples: summary.samples,
      hours: summary.hours,
      celsiusMin,
      celsiusMax,
      rpmMin: summary.rpmMin,
      rpmMax: summary.rpmMax,
    },
    {
      code: 'floor',
      percent: floor,
      pump: kind === 'pump',
    },
  ];
  if (summary.changesPerHour !== null) {
    rationale.push({ code: 'flap', changesPerHour: summary.changesPerHour, steps });
  }
  rationale.push({ code: 'headroom', celsius: high });

  return { curve: normaliseCurve({ points }), rationale };
}

/**
 * Builds a named profile from every header the measurements can argue for.
 *
 * Returns null when not one header can be argued for — a proposal with no
 * curves is not a proposal, and offering an empty one would be worse than
 * saying the machine has not been measured enough yet.
 */
export function proposeProfile(
  name: string,
  inputs: readonly ProposalInput[],
  now: number,
  id: string,
): ProfileProposal | null {
  const curves: Record<string, FanCurve> = {};
  const rationale: Record<string, RationaleLine[]> = {};
  const skipped: Record<string, SkipReason> = {};

  for (const input of inputs) {
    if (input.summary.celsiusMin === null || input.summary.celsiusMax === null) {
      skipped[input.header] = { code: 'no-temperature' };
      continue;
    }
    if (input.summary.samples < MIN_SAMPLES_FOR_A_CURVE) {
      skipped[input.header] = { code: 'too-few-samples', samples: input.summary.samples };
      continue;
    }

    const proposed = proposeCurve(input);
    if (proposed === null) {
      skipped[input.header] = { code: 'no-temperature' };
      continue;
    }
    curves[input.header] = proposed.curve;
    rationale[input.header] = proposed.rationale;
  }

  if (Object.keys(curves).length === 0) return null;

  return {
    profile: createProfile(id, name, curves, now),
    rationale,
    skipped,
  };
}
