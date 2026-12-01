/**
 * A fan profile: a named curve per header, and the rules that make one safe to
 * hold — and, one day, to apply.
 *
 * # Why the rules live here rather than in the page
 *
 * A curve is the first thing in this app that can be *written back* to the
 * hardware, and on the machine this was written for one of the headers drives
 * the processor's pump: a wrong value there is not a noisy fan, it is a machine
 * that throttles or stops, and no test can undo it. So the arithmetic that
 * turns a temperature into a duty is one function, in one file, with the floors
 * applied at the point of *use* rather than only when a curve is saved. A file
 * edited by hand, or a profile imported from somewhere else, therefore cannot
 * bypass a floor by writing a forbidden number into it.
 *
 * # The five rules, and why each exists
 *
 * 1. **A floor.** No header is ever commanded below [`MIN_PERCENT`], and a
 *    header the owner marked as a pump (see `fanLabels`) never below
 *    [`PUMP_FLOOR_PERCENT`]. The pump floor is checked here, from the mark,
 *    rather than trusted to the curve: the curve is data and the mark is a
 *    decision.
 * 2. **A ceiling.** Nothing is commanded above 100 %.
 * 3. **Monotonic.** A curve that asks for *less* cooling as the part gets
 *    hotter is a mistake, and normalising it (running maximum) is kinder than
 *    refusing it: the person meant "at most this much".
 * 4. **No reading, no decision.** A header whose temperature is unknown is not
 *    a header at 0 °C. [`dutyFor`] returns null, and null means "write
 *    nothing" — the only answer that cannot make a fan do the wrong thing.
 * 5. **Accepted before applied.** Applying needs an [`Acceptance`] whose digest
 *    matches the profile *as it is now* ([`acceptanceCovers`]), so editing a
 *    profile after accepting it invalidates the acceptance and the user has to
 *    look again. That is the whole point of the gate: consent is to a specific
 *    set of numbers, not to a name.
 *
 * Nothing here writes to hardware. This module decides *what would be written*;
 * the write itself is a privileged operation with its own guard.
 */

import { fanKindFor, type FanLabelMap, type HeaderKind } from './fanLabels';

/** No curve may command any header below this, whatever its points say. */
export const MIN_PERCENT = 20;

/**
 * A header marked as a pump is held at or above this even when its own curve
 * asks for less.
 *
 * An AIO pump that stops is a processor that thermally throttles within
 * seconds, so this floor is deliberately well above the point at which a pump
 * is audible and well below the point at which it is strained.
 */
export const PUMP_FLOOR_PERCENT = 40;

/** The most any header can be asked for. */
export const MAX_PERCENT = 100;

/** Long enough for "Quiet at night", short enough for a chip. */
const MAX_PROFILE_NAME = 40;

/** Past this a curve is a series again; the point of one is a few wide steps. */
const MAX_POINTS = 12;

const MIN_CELSIUS = -40;
const MAX_CELSIUS = 150;

/** A duty is a whole percentage; more precision than that is noise. */
const round1 = (value: number): number => Math.round(value * 10) / 10;

/**
 * What a curve's x-axis means.
 *
 * `absolute` is the part's own temperature and is what every curve written
 * before this existed means, so it is the default and stays the default.
 *
 * `delta-above-ambient` is how far the part is above the room. It exists
 * because of how a liquid cooler actually works: a radiator moves heat into the
 * air in proportion to the difference between the two, so the same 60 °C means
 * very different things in a 30 °C room and a 18 °C one — and a curve drawn
 * against the absolute number cannot tell them apart. A curve on this basis
 * reaches every step at the same *rise over the room*, so a cooler room cools
 * the fan down with it, which is what a person lowering the speed by hand was
 * doing anyway.
 */
export type CurveBasis = 'absolute' | 'delta-above-ambient';

const isFinite = (value: number): boolean => Number.isFinite(value);

/** One point of a curve: at this temperature, at least this much. */
export interface CurvePoint {
  readonly celsius: number;
  readonly percent: number;
}

export interface FanCurve {
  readonly points: readonly CurvePoint[];
}

export interface FanProfile {
  readonly id: string;
  /** What the person called it; never part of what is written. */
  readonly name: string;
  /** Keyed by the header as the board reports it, the same key the labels use. */
  readonly curves: Readonly<Record<string, FanCurve>>;
  readonly createdAt: number;
  /** Absent means `absolute`, so a profile written before this is unchanged. */
  readonly basis?: CurveBasis;
  /** The ambient reading a `delta-above-ambient` profile is measured against. */
  readonly ambientId?: string | null;
}

export type FanProfiles = readonly FanProfile[];

/** A consent to one exact set of numbers, for one profile. */
export interface Acceptance {
  readonly profileId: string;
  readonly digest: string;
  readonly at: number;
  /** Free text: where the consent came from, for the journal. */
  readonly by: string;
}

/** What makes a profile unfit to offer, in a shape the page can translate. */
export type ProfileProblem =
  | { readonly code: 'empty-name' }
  | { readonly code: 'no-curves' }
  | { readonly code: 'empty-curve'; readonly header: string }
  | { readonly code: 'pump-beneath-floor'; readonly header: string }
  | { readonly code: 'delta-without-ambient' };

/** The floor for a header of this kind. */
export function floorForKind(kind: HeaderKind): number {
  return kind === 'pump' ? PUMP_FLOOR_PERCENT : MIN_PERCENT;
}

/** The basis a profile uses, with the default made explicit. */
export function basisOf(profile: FanProfile): CurveBasis {
  return profile.basis ?? 'absolute';
}

/** The ambient reading a profile is measured against, or null. */
export function ambientOf(profile: FanProfile): string | null {
  const id = profile.ambientId ?? null;
  return id === null || id.trim() === '' ? null : id;
}

/** The floor for one header, from the mark alone. */
export function floorFor(labels: FanLabelMap, header: string): number {
  return floorForKind(fanKindFor(labels, header));
}

/**
 * A duty inside its floor and ceiling, as a whole percentage.
 *
 * Clamping rather than throwing: every caller is between a person and a fan,
 * and the safe value is always available.
 */
export function clampPercent(value: number, floor: number): number {
  const safeFloor = Math.min(MAX_PERCENT, Math.max(0, floor));
  if (!isFinite(value)) return Math.round(safeFloor);
  return Math.round(Math.max(safeFloor, Math.min(MAX_PERCENT, value)));
}

/** Evenly thins a rising curve, keeping its first and last points. */
function thin(points: readonly CurvePoint[]): CurvePoint[] {
  if (points.length <= MAX_POINTS) return [...points];

  const out: CurvePoint[] = [];
  const step = (points.length - 1) / (MAX_POINTS - 1);
  for (let i = 0; i < MAX_POINTS; i += 1) {
    const point = points[Math.round(i * step)];
    const last = out[out.length - 1];
    if (point === undefined) continue;
    if (last !== undefined && point.celsius <= last.celsius) continue;
    out.push(point);
  }
  return out;
}

/**
 * Puts points into the only shape the rest of this file trusts: sorted, one per
 * temperature, clamped to the percentage range, and never falling as the
 * temperature rises.
 */
export function normalisePoints(points: readonly CurvePoint[]): CurvePoint[] {
  const kept: CurvePoint[] = [];
  for (const point of points) {
    if (!isFinite(point.celsius) || !isFinite(point.percent)) continue;
    if (point.celsius < MIN_CELSIUS || point.celsius > MAX_CELSIUS) continue;
    kept.push({ celsius: round1(point.celsius), percent: clampPercent(point.percent, 0) });
  }
  kept.sort((a, b) => a.celsius - b.celsius);

  // One point per temperature, the higher of them: a curve with two duties at
  // the same degree is ambiguous, and the higher reading is the safer one.
  const deduped: CurvePoint[] = [];
  for (const point of kept) {
    const last = deduped[deduped.length - 1];
    if (last !== undefined && last.celsius === point.celsius) {
      deduped[deduped.length - 1] = {
        celsius: point.celsius,
        percent: Math.max(last.percent, point.percent),
      };
    } else {
      deduped.push(point);
    }
  }

  // A curve that asks for less cooling as the part gets hotter is a mistake,
  // and a running maximum is the reading the person meant.
  let running = 0;
  const rising = deduped.map((point) => {
    running = Math.max(running, point.percent);
    return { celsius: point.celsius, percent: running };
  });

  return thin(rising);
}

export function normaliseCurve(curve: FanCurve): FanCurve {
  return { points: normalisePoints(curve.points) };
}

/** The lowest duty a curve asks for, for the pump check. */
export function minimumPercent(curve: FanCurve): number {
  let lowest = MAX_PERCENT;
  for (const point of curve.points) lowest = Math.min(lowest, point.percent);
  return lowest;
}

/**
 * What to command a header at, or null to write nothing.
 *
 * The floor is applied *after* the interpolation, so it holds regardless of the
 * numbers in the curve — the last line of defence and the one a hand-edited
 * file meets.
 */
export function dutyFor(curve: FanCurve, celsius: number | null, floor: number): number | null {
  // No reading is not a reading of zero: a curve fed a zero would drive the fan
  // to its maximum, and one fed a guess would drive it somewhere nobody chose.
  if (celsius === null || !isFinite(celsius)) return null;

  const points = curve.points;
  const first = points[0];
  const last = points[points.length - 1];
  if (first === undefined || last === undefined) return clampPercent(floor, floor);

  if (celsius <= first.celsius) return clampPercent(first.percent, floor);
  if (celsius >= last.celsius) return clampPercent(last.percent, floor);

  let previous = first;
  for (let i = 1; i < points.length; i += 1) {
    const point = points[i];
    if (point === undefined) continue;
    if (celsius <= point.celsius) {
      const span = point.celsius - previous.celsius;
      const t = span <= 0 ? 0 : (celsius - previous.celsius) / span;
      return clampPercent(previous.percent + (point.percent - previous.percent) * t, floor);
    }
    previous = point;
  }
  return clampPercent(last.percent, floor);
}

/**
 * The duty a name and a profile would produce right now, floor applied.
 *
 * The single entry point a writer should call, so the floors and the
 * no-reading rule cannot be skipped by reimplementing the lookup.
 */
export function plannedDuty(
  profile: FanProfile,
  header: string,
  celsius: number | null,
  labels: FanLabelMap,
): number | null {
  const curve = profile.curves[header];
  if (curve === undefined) return null;
  return dutyFor(curve, celsius, floorFor(labels, header));
}

/**
 * What a profile would command right now, in the basis it was written in.
 *
 * This is the entry point a writer or an automation should call: it resolves
 * `delta-above-ambient` against the ambient reading the profile names, so the
 * caller does not have to know which basis a profile uses.
 *
 * A basis of `delta-above-ambient` needs BOTH numbers, and a missing either one
 * is `null` — writing nothing rather than treating a missing room as 0 °C, which
 * would make every delta enormous and drive the fans to maximum exactly when the
 * room sensor had failed.
 */
export function plannedDutyOnBasis(
  profile: FanProfile,
  header: string,
  partCelsius: number | null,
  ambientCelsius: number | null,
  labels: FanLabelMap,
): number | null {
  if (basisOf(profile) === 'absolute') return plannedDuty(profile, header, partCelsius, labels);
  if (partCelsius === null || ambientCelsius === null) return null;
  if (!isFinite(partCelsius) || !isFinite(ambientCelsius)) return null;
  return plannedDuty(profile, header, partCelsius - ambientCelsius, labels);
}

/**
 * A stable fingerprint of *what would be written*, for binding a consent.
 *
 * The name is deliberately not part of it: a name is not sent to the hardware,
 * so renaming a profile should not demand a second look. Everything that is
 * written is.
 */
export function profileDigest(profile: FanProfile): string {
  const curves = Object.keys(profile.curves)
    .sort()
    .map((header) => {
      const curve = profile.curves[header];
      const points = (curve?.points ?? [])
        .map((point) => `${point.celsius.toFixed(1)}@${String(point.percent)}`)
        .join(',');
      return `${header}=${points}`;
    })
    .join('|');

  // The basis and the ambient are part of what is written, so they belong in the
  // fingerprint — but only when they differ from the default. An `absolute`
  // profile with no ambient is exactly what every profile written before this
  // existed is, and folding a constant into its digest would invalidate the
  // consent its owner had already given it.
  const basis = basisOf(profile);
  const ambient = ambientOf(profile);
  const text =
    basis === 'absolute' && ambient === null
      ? curves
      : `basis=${basis};ambient=${ambient ?? ''}|${curves}`;

  // FNV-1a, chosen because it is eight lines with no dependency and a collision
  // here costs a re-read of a dialog, not a wrong fan speed. It is a guard
  // against staleness, not a security boundary: the write is gated by privilege
  // and by the mark, not by this.
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/** Whether a consent covers this profile *as it is now*. */
export function acceptanceCovers(acceptance: Acceptance | null, profile: FanProfile): boolean {
  return (
    acceptance !== null &&
    acceptance.profileId === profile.id &&
    acceptance.digest === profileDigest(profile)
  );
}

/**
 * Everything wrong with a profile, in one pass.
 *
 * An empty list means "offerable". The page renders each code in the user's
 * language; the codes are stable so a test can assert a specific one.
 */
export function validateProfile(profile: FanProfile, labels: FanLabelMap): ProfileProblem[] {
  const problems: ProfileProblem[] = [];

  if (profile.name.trim() === '') problems.push({ code: 'empty-name' });

  // A delta curve with no ambient named can never be evaluated, so it is not a
  // profile a scenario may point at: it would hold every fan wherever it was.
  if (basisOf(profile) === 'delta-above-ambient' && ambientOf(profile) === null) {
    problems.push({ code: 'delta-without-ambient' });
  }

  const headers = Object.keys(profile.curves).sort();
  if (headers.length === 0) problems.push({ code: 'no-curves' });

  for (const header of headers) {
    const curve = profile.curves[header];
    if (curve === undefined || curve.points.length === 0) {
      problems.push({ code: 'empty-curve', header });
      continue;
    }
    // A warning rather than an error: the floor is applied at use, so this
    // profile is safe either way — the person just needs to know the curve says
    // something that will not happen.
    if (fanKindFor(labels, header) === 'pump' && minimumPercent(curve) < PUMP_FLOOR_PERCENT) {
      problems.push({ code: 'pump-beneath-floor', header });
    }
  }

  return problems;
}

/** Builds a profile with its curves normalised, so what is stored is what runs. */
export function createProfile(
  id: string,
  name: string,
  curves: Readonly<Record<string, FanCurve>>,
  createdAt: number,
): FanProfile {
  const normalised: Record<string, FanCurve> = {};
  for (const [header, curve] of Object.entries(curves)) {
    normalised[header] = normaliseCurve(curve);
  }
  return { id, name: name.trim().slice(0, MAX_PROFILE_NAME), curves: normalised, createdAt };
}

/** Replaces one header's curve, normalised. */
export function withCurve(profile: FanProfile, header: string, curve: FanCurve): FanProfile {
  return { ...profile, curves: { ...profile.curves, [header]: normaliseCurve(curve) } };
}

/** Drops one header's curve. */
export function withoutCurve(profile: FanProfile, header: string): FanProfile {
  const next: Record<string, FanCurve> = { ...profile.curves };
  delete next[header];
  return { ...profile, curves: next };
}
