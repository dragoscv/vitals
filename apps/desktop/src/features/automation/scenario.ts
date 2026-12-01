/**
 * Scenarios: "when the room is this warm, use this profile".
 *
 * # The order of the refusals is the design
 *
 * An automation is the first thing in this app that could change the machine
 * while nobody is looking, so every reason to refuse is checked before the
 * reason to act, and each refusal is a *named* reason rather than a silent
 * return. That is not decoration: the page shows it, so "why did nothing
 * happen" has an answer that does not require reading code at midnight.
 *
 * The refusals, in order:
 *
 * 1. **The scenario is off.** Obviously.
 * 2. **The profile it names does not exist.** A scenario pointing at a deleted
 *    profile is a loaded gun with the safety off.
 * 3. **The profile has not been accepted.** This is the rule from the profile
 *    work, extended: automation may only apply a set of numbers a person has
 *    looked at. Accepting a profile is consent for *those numbers*; a scenario
 *    is not allowed to be a second chance to slip different ones through.
 * 4. **Outside its schedule.** A scenario that says "quiet at night" must not
 *    fire at noon, whatever the thermometer says.
 * 5. **No reading, or one too old to be a reading.** The rule from the sensor
 *    layer, applied where it matters. A stale thermometer is not a cool room.
 * 6. **The condition is not crossed** — and once fired, the condition has to
 *    come back past the threshold *by the hysteresis margin* before it can fire
 *    again. Without that, a room hovering on the line sets and resets the fans
 *    all evening, which is precisely the noise the owner asked to stop hearing.
 *
 * # What a scenario may not do
 *
 * It may not write a duty directly. Its only action is to apply a profile, and
 * that path already applies the floors — including the pump floor — at the
 * point of use. So a scenario cannot reach the hardware by a route that skips
 * them, and every number it would write can be shown before it is written.
 *
 * Nothing here writes to hardware. This module decides *whether* a scenario
 * would fire and *what it would write*; the write is the privileged slice.
 */

import { fanKindFor, type FanLabelMap } from '../performance/fanLabels';
import { plannedDutyOnBasis, type FanProfile } from '../performance/fanProfile';

export type Comparison = 'above' | 'below';

export interface ScenarioTrigger {
  /** An external registry id, or `cpu` for this machine's own package. */
  readonly sensorId: string;
  readonly comparison: Comparison;
  readonly celsius: number;
}

/**
 * A window of the day, in local minutes past midnight.
 *
 * `from > to` wraps midnight, so 22:00–07:00 is one window rather than two
 * scenarios. `from === to` is the whole day, which is what a person means when
 * they type the same time twice and what a silently-empty window would not be.
 */
export interface ScheduleWindow {
  readonly fromMinute: number;
  readonly toMinute: number;
}

export interface ScenarioGuard {
  /** How far back past the threshold the reading must come to re-arm. */
  readonly hysteresisCelsius: number;
  /** A tighter freshness bound than the source's default, or null for it. */
  readonly maxAgeMs: number | null;
  readonly schedule: ScheduleWindow | null;
}

export interface Scenario {
  readonly id: string;
  readonly name: string;
  readonly enabled: boolean;
  readonly trigger: ScenarioTrigger;
  /** The action: apply this saved profile. */
  readonly profileId: string;
  readonly guard: ScenarioGuard;
}

export type ScenarioReasonCode =
  | 'disabled'
  | 'profile-not-found'
  | 'profile-not-accepted'
  | 'outside-schedule'
  | 'reading-missing'
  | 'reading-stale'
  | 'below-threshold'
  | 'above-threshold'
  | 'waiting-for-hysteresis'
  | 'would-fire';

export interface ScenarioReason {
  readonly code: ScenarioReasonCode;
  /** Numbers the page prints with the reason; absent when there are none. */
  readonly values?: Readonly<Record<string, number>>;
}

export type ScenarioDecision =
  | { readonly kind: 'fire'; readonly reason: ScenarioReason }
  | { readonly kind: 'hold'; readonly reason: ScenarioReason }
  | { readonly kind: 'skip'; readonly reason: ScenarioReason };

export interface ScenarioContext {
  readonly now: number;
  /** Local minutes past midnight. Injected, so the engine owns no clock. */
  readonly nowMinuteOfDay: number;
  /** The trigger's value, or null when the source has none. */
  readonly reading: number | null;
  /** True when a value existed but was too old, so the reason can say which. */
  readonly stale: boolean;
  /** True once this scenario has fired and has not re-armed. */
  readonly active: boolean;
  readonly profileExists: boolean;
  readonly profileAccepted: boolean;
}

/** Whether a minute of the day is inside a window, wrapping midnight. */
export function withinSchedule(minuteOfDay: number, window: ScheduleWindow | null): boolean {
  if (window === null) return true;
  const { fromMinute: from, toMinute: to } = window;
  if (from === to) return true;
  if (!Number.isFinite(minuteOfDay)) return false;
  return from < to
    ? minuteOfDay >= from && minuteOfDay <= to
    : minuteOfDay >= from || minuteOfDay <= to;
}

/** Local minutes past midnight for an instant, from the browser's own clock. */
export function minuteOfDay(at: number): number {
  const date = new Date(at);
  return date.getHours() * 60 + date.getMinutes();
}

/**
 * Whether the threshold has been crossed, in the direction asked for.
 *
 * `>=` rather than `>`: a room that settles exactly on the line the person
 * typed should do what the person typed, and floating-point equality is not the
 * hazard here because the values come from a sensor's own resolution.
 */
function crossed(reading: number, trigger: ScenarioTrigger): boolean {
  return trigger.comparison === 'above' ? reading >= trigger.celsius : reading <= trigger.celsius;
}

/**
 * Whether the reading has come back far enough to arm the scenario again.
 *
 * Strictly past the margin rather than exactly on it: a reading that lands on
 * the line has not demonstrated that the condition cleared, and re-arming there
 * is the first half of a chatter. The margin is clamped at zero, so a negative
 * one behaves as no hysteresis instead of as oscillation by construction.
 */
function rearmed(reading: number, trigger: ScenarioTrigger, guard: ScenarioGuard): boolean {
  const margin = Math.max(0, guard.hysteresisCelsius);
  return trigger.comparison === 'above'
    ? reading < trigger.celsius - margin
    : reading > trigger.celsius + margin;
}

/** The reason to give when the condition simply is not crossed. */
function notCrossedReason(trigger: ScenarioTrigger): ScenarioReason {
  return {
    code: trigger.comparison === 'above' ? 'below-threshold' : 'above-threshold',
    values: { threshold: trigger.celsius },
  };
}

export function evaluateScenario(scenario: Scenario, context: ScenarioContext): ScenarioDecision {
  const { trigger, guard } = scenario;

  if (!scenario.enabled) return { kind: 'skip', reason: { code: 'disabled' } };
  if (!context.profileExists) return { kind: 'skip', reason: { code: 'profile-not-found' } };
  if (!context.profileAccepted) return { kind: 'skip', reason: { code: 'profile-not-accepted' } };
  if (!withinSchedule(context.nowMinuteOfDay, guard.schedule)) {
    return { kind: 'skip', reason: { code: 'outside-schedule' } };
  }

  const reading = context.reading;
  if (reading === null) {
    return { kind: 'skip', reason: { code: context.stale ? 'reading-stale' : 'reading-missing' } };
  }

  if (context.active) {
    return rearmed(reading, trigger, guard)
      ? { kind: 'skip', reason: notCrossedReason(trigger) }
      : {
          kind: 'hold',
          reason: {
            code: 'waiting-for-hysteresis',
            values: {
              reading,
              threshold: trigger.celsius,
              hysteresis: Math.max(0, guard.hysteresisCelsius),
            },
          },
        };
  }

  return crossed(reading, trigger)
    ? {
        kind: 'fire',
        reason: { code: 'would-fire', values: { reading, threshold: trigger.celsius } },
      }
    : { kind: 'skip', reason: notCrossedReason(trigger) };
}

/** One scenario's decision, kept together for the page and the journal. */
export interface ScenarioRun {
  readonly scenarioId: string;
  readonly decision: ScenarioDecision;
}

/**
 * Every scenario's decision, in a stable order.
 *
 * The context is supplied per scenario by the caller because the reading and the
 * profile differ per scenario, and because a pure engine with an injected clock
 * is the only kind that can be tested at 03:00 without waiting until 03:00.
 */
export function evaluateAll(
  scenarios: readonly Scenario[],
  contextFor: (scenario: Scenario) => ScenarioContext,
): ScenarioRun[] {
  return scenarios.map((scenario) => ({
    scenarioId: scenario.id,
    decision: evaluateScenario(scenario, contextFor(scenario)),
  }));
}

/**
 * What a scenario would write, per header, through the safe path.
 *
 * The reading is the *part* temperature the profile's curves are drawn against
 * — the processor package, or a ΔT above the room when the curve is
 * ambient-relative. Every value goes through `plannedDuty`, so the floors,
 * including the pump floor, hold here exactly as they do for a hand-applied
 * profile.
 *
 * An empty object means "writes nothing", which is what an unknown temperature
 * produces and what the caller must treat as a refusal rather than a no-op.
 */
export function scenarioWrites(
  profile: FanProfile,
  labels: FanLabelMap,
  partCelsius: number | null,
  ambientCelsius: number | null = null,
): Readonly<Record<string, number>> {
  if (partCelsius === null || !Number.isFinite(partCelsius)) return {};

  const writes: Record<string, number> = {};
  for (const header of Object.keys(profile.curves)) {
    // The basis decides which number the curve is read against, so an
    // ambient-relative profile gets the room and an absolute one ignores it.
    const duty = plannedDutyOnBasis(profile, header, partCelsius, ambientCelsius, labels);
    if (duty !== null) writes[header] = duty;
  }
  return writes;
}

/** How many of a profile's headers are pumps, for the page's warning line. */
export function pumpHeaderCount(profile: FanProfile, labels: FanLabelMap): number {
  return Object.keys(profile.curves).filter((header) => fanKindFor(labels, header) === 'pump')
    .length;
}

/** What is wrong with a scenario, named so the page can translate each code. */
export type ScenarioProblem =
  | { readonly code: 'empty-name' }
  | { readonly code: 'threshold-out-of-range' }
  | { readonly code: 'negative-hysteresis' }
  | { readonly code: 'schedule-out-of-range' }
  | { readonly code: 'no-sensor' };

export function validateScenario(scenario: Scenario): ScenarioProblem[] {
  const problems: ScenarioProblem[] = [];

  if (scenario.name.trim() === '') problems.push({ code: 'empty-name' });
  if (scenario.trigger.sensorId.trim() === '') problems.push({ code: 'no-sensor' });

  const { celsius } = scenario.trigger;
  // The range a room or a processor can plausibly report; outside it is a typo,
  // and a typo in a threshold is an automation that never fires or always does.
  if (!Number.isFinite(celsius) || celsius < -50 || celsius > 150) {
    problems.push({ code: 'threshold-out-of-range' });
  }
  if (!(scenario.guard.hysteresisCelsius >= 0)) problems.push({ code: 'negative-hysteresis' });

  const window = scenario.guard.schedule;
  if (window !== null) {
    const valid = (value: number): boolean =>
      Number.isFinite(value) && value >= 0 && value < 24 * 60;
    if (!valid(window.fromMinute) || !valid(window.toMinute)) {
      problems.push({ code: 'schedule-out-of-range' });
    }
  }

  return problems;
}

/** The default guard a new scenario starts with, before anyone tunes it. */
export const DEFAULT_GUARD: ScenarioGuard = {
  // Two degrees is enough to stop a room hovering on the line from setting and
  // resetting the fans all evening, which is the complaint this exists for.
  hysteresisCelsius: 2,
  maxAgeMs: null,
  schedule: null,
};

/**
 * A scenario built from the one template the owner asked for.
 *
 * Disabled on purpose: a scenario that arrives switched on would act the first
 * time the condition held, on a profile nobody had accepted yet and while the
 * person was still reading the page.
 */
export function templateScenario(id: string, sensorId: string, profileId: string): Scenario {
  return {
    id,
    name: '',
    enabled: false,
    trigger: { sensorId, comparison: 'above', celsius: 26 },
    profileId,
    guard: { ...DEFAULT_GUARD },
  };
}

const COMPARISONS: readonly Comparison[] = ['above', 'below'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readWindow(value: unknown): ScheduleWindow | null {
  if (!isRecord(value)) return null;
  const from = value['fromMinute'];
  const to = value['toMinute'];
  if (typeof from !== 'number' || typeof to !== 'number') return null;
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
  return { fromMinute: from, toMinute: to };
}

/**
 * Defensive, like every reader of a stored file.
 *
 * A scenario that cannot be read is dropped rather than repaired: a half-read
 * automation is one that could act on a threshold or a schedule nobody set.
 */
export function parseScenarios(value: unknown): Scenario[] {
  if (!Array.isArray(value)) return [];

  const scenarios: Scenario[] = [];
  const seen = new Set<string>();

  for (const raw of value) {
    if (!isRecord(raw)) continue;
    const trigger = raw['trigger'];
    if (!isRecord(trigger)) continue;

    const id = typeof raw['id'] === 'string' ? raw['id'].trim() : '';
    const sensorId = typeof trigger['sensorId'] === 'string' ? trigger['sensorId'] : '';
    const comparison = trigger['comparison'];
    const celsius = trigger['celsius'];
    const profileId = typeof raw['profileId'] === 'string' ? raw['profileId'] : '';

    if (id === '' || seen.has(id) || profileId === '') continue;
    if (!COMPARISONS.includes(comparison as Comparison)) continue;
    if (typeof celsius !== 'number' || !Number.isFinite(celsius)) continue;

    const guard = isRecord(raw['guard']) ? raw['guard'] : {};
    const hysteresis = guard['hysteresisCelsius'];
    const maxAge = guard['maxAgeMs'];

    seen.add(id);
    scenarios.push({
      id,
      name: typeof raw['name'] === 'string' ? raw['name'] : '',
      enabled: raw['enabled'] === true,
      trigger: { sensorId, comparison: comparison as Comparison, celsius },
      profileId,
      guard: {
        hysteresisCelsius:
          typeof hysteresis === 'number' && Number.isFinite(hysteresis)
            ? hysteresis
            : DEFAULT_GUARD.hysteresisCelsius,
        maxAgeMs: typeof maxAge === 'number' && Number.isFinite(maxAge) ? maxAge : null,
        schedule: readWindow(guard['schedule']),
      },
    });
  }

  return scenarios;
}
