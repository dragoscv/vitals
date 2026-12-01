/**
 * Replay: "what would this have done last night?"
 *
 * # Why a replay rather than a memory
 *
 * The scenarios decide in the present tense. The owner's question is about the
 * past — given the readings that were actually recorded, and the rules as they
 * stand now, what would the rules have done? Nothing here acts, and nothing here
 * reads a clock: the times come from the recorded samples, so the same record
 * gives the same answer every time and a test can replay a whole night in a
 * millisecond.
 *
 * # The one rule this module exists to keep
 *
 * A replay that lied about a gap in the record would be worse than no replay at
 * all. A window where the reading was absent is reported as *unknown*, never as
 * "no fires" and never as a zero, because "the rule held still because the value
 * was unknown" and "the rule held still because the value was fine" are
 * different facts about different nights. So every sample's window is counted
 * into exactly one of three buckets — known, missing, or old — and the
 * decisions come from the live engine, which is the only way the replay can
 * agree with what the panel would have shown.
 *
 * # What is reused, and why that matters
 *
 * The decision is {@link evaluateScenario}, the writes are
 * {@link scenarioWrites} and the consent is {@link acceptanceCovers} — the same
 * three functions the live path calls. A replay that reimplemented any of them
 * would drift from the engine it is supposed to be answering for, and a drift
 * here is a confident lie about the past.
 */

import type { FanLabelMap } from '../performance/fanLabels';
import { acceptanceCovers, type Acceptance, type FanProfile } from '../performance/fanProfile';
import { isFresh, type ExternalRegistry } from './externalSensors';
import {
  evaluateScenario,
  minuteOfDay,
  scenarioWrites,
  type Scenario,
  type ScenarioDecision,
  type ScenarioReasonCode,
} from './scenario';

/**
 * The sensor id this machine measures itself under.
 *
 * The panel draws this one reading from the frame rather than from the external
 * registry, so a replay has to reach it the same way. It matches the panel's own
 * `SELF_CPU` constant; the string is a convention the two sides share.
 */
export const SELF_SENSOR_ID = 'cpu';

/** One recorded instant: the readings available, and this machine's own package. */
export interface ReplaySample {
  readonly at: number;
  /** The external readings as they stood at this instant, values and all. */
  readonly registry: ExternalRegistry;
  /** The processor package temperature at this instant, or `null`. */
  readonly cpuCelsius: number | null;
}

/** A reading reduced to the two facts the engine takes: a value, and its age. */
export interface ResolvedReading {
  readonly value: number | null;
  /** True when a value existed but was too old to be a reading. */
  readonly stale: boolean;
}

/**
 * The value and age of the sensor a scenario watches, at one instant.
 *
 * The self-measured package is always current, so it never reads as stale — it
 * is sampled in the same frame as the instant itself. Every external reading is
 * judged by {@link isFresh}: a value that is present but older than its source's
 * bound is not a reading, and it is returned as `null` with `stale` set, which
 * is exactly the split the engine's reason codes need.
 *
 * The scenario's own `guard.maxAgeMs` is deliberately not applied: the engine
 * does not consult it today, and a replay that honoured a bound the live path
 * ignores would answer a question nobody asked.
 */
export function resolveReading(sample: ReplaySample, sensorId: string): ResolvedReading {
  if (sensorId === SELF_SENSOR_ID) return { value: sample.cpuCelsius, stale: false };

  const reading = sample.registry.readings[sensorId];
  if (reading === undefined || reading.value === null) return { value: null, stale: false };
  if (!isFresh(reading, sample.at)) return { value: null, stale: true };
  return { value: reading.value, stale: false };
}

/** How long a header would have sat at one duty, over the recorded window. */
export interface DutyDuration {
  readonly percent: number;
  readonly ms: number;
}

/** What one scenario would have done across the whole window. */
export interface ReplayScenarioSummary {
  readonly scenarioId: string;
  readonly name: string;
  /** How many samples the rule would have fired on. */
  readonly fires: number;
  /** Time the reading was fresh and usable. */
  readonly knownMs: number;
  /** Time no value existed at all — a hole in the record. */
  readonly missingMs: number;
  /** Time a value existed but was too old to act on. */
  readonly staleMs: number;
  /** Per header: the duty it would have sat at, and for how long. */
  readonly duties: Readonly<Record<string, readonly DutyDuration[]>>;
  /** Per header: how many times its commanded duty would have changed. */
  readonly changes: Readonly<Record<string, number>>;
  /** Every header's changes added up — the churn number the owner hears. */
  readonly totalChanges: number;
}

/**
 * One decision worth putting in front of a person.
 *
 * Only a fire and a hold are kept. A fire is the rule acting; a hold is the
 * hysteresis margin doing its job, which is precisely the thing a person wants
 * to see working. The fills that are simply "the condition is not crossed" are
 * the bulk of the window and say nothing a count does not.
 */
export interface ReplayDecision {
  readonly scenarioId: string;
  readonly at: number;
  readonly kind: 'fire' | 'hold';
  readonly code: ScenarioReasonCode;
}

/** The whole answer, in a shape a panel can render and a test can compare. */
export interface ReplaySummary {
  /** True when nothing was recorded — not the same as a night with no fires. */
  readonly empty: boolean;
  readonly samples: number;
  readonly from: number | null;
  readonly to: number | null;
  /** The recorded span, or `null` when there is nothing to span. */
  readonly windowMs: number | null;
  readonly scenarios: readonly ReplayScenarioSummary[];
}

export interface ReplayResult {
  readonly summary: ReplaySummary;
  readonly decisions: readonly ReplayDecision[];
}

export interface ReplayInput {
  /** The recorded instants, oldest first. */
  readonly samples: readonly ReplaySample[];
  /** The scenarios exactly as they are now, not as they were then. */
  readonly scenarios: readonly Scenario[];
  readonly profiles: readonly FanProfile[];
  /** The consents the page holds, keyed by profile id. */
  readonly acceptances: Readonly<Record<string, Acceptance>>;
  /** Header marks, so a pump floor is applied to whatever would be written. */
  readonly labels: FanLabelMap;
}

/** A skip that means the reading came back past the margin and re-armed. */
function isRearm(decision: ScenarioDecision): boolean {
  return (
    decision.kind === 'skip' &&
    (decision.reason.code === 'below-threshold' || decision.reason.code === 'above-threshold')
  );
}

function addDuty(
  store: Map<string, Map<number, number>>,
  header: string,
  duty: number,
  ms: number,
): void {
  let percents = store.get(header);
  if (percents === undefined) {
    percents = new Map<number, number>();
    store.set(header, percents);
  }
  percents.set(duty, (percents.get(duty) ?? 0) + ms);
}

/** Duties as sorted arrays, so two runs of the same record serialise the same. */
function buildDuties(
  store: Map<string, Map<number, number>>,
): Readonly<Record<string, readonly DutyDuration[]>> {
  const out: Record<string, readonly DutyDuration[]> = {};
  for (const header of [...store.keys()].sort()) {
    const percents = store.get(header);
    if (percents === undefined) continue;
    out[header] = [...percents.entries()]
      .map(([percent, ms]) => ({ percent, ms }))
      .sort((a, b) => a.percent - b.percent);
  }
  return out;
}

interface ScenarioReplay {
  readonly summary: ReplayScenarioSummary;
  readonly decisions: ReplayDecision[];
}

function replayScenario(
  scenario: Scenario,
  samples: readonly ReplaySample[],
  profiles: readonly FanProfile[],
  acceptances: Readonly<Record<string, Acceptance>>,
  labels: FanLabelMap,
): ScenarioReplay {
  const profile = profiles.find((candidate) => candidate.id === scenario.profileId);
  // The consent is checked with the live path's own function, against the
  // profile as it is now, so a replay cannot write a number nobody accepted.
  const profileAccepted =
    profile !== undefined && acceptanceCovers(acceptances[profile.id] ?? null, profile);
  const ambientId = profile?.ambientId ?? null;

  const resolvedBySample: ResolvedReading[] = [];
  const writesBySample: Readonly<Record<string, number>>[] = [];
  const decisions: ReplayDecision[] = [];

  let active = false;
  let fires = 0;

  for (const sample of samples) {
    const resolved = resolveReading(sample, scenario.trigger.sensorId);
    resolvedBySample.push(resolved);

    const decision = evaluateScenario(scenario, {
      now: sample.at,
      nowMinuteOfDay: minuteOfDay(sample.at),
      reading: resolved.value,
      stale: resolved.stale,
      active,
      profileExists: profile !== undefined,
      profileAccepted,
    });

    // The latch, exactly as live: firing arms it, a hold keeps it, and only a
    // reading that came back past the margin clears it. Carried across samples,
    // this is what stops a rule firing twice where the live engine would have
    // waited.
    if (decision.kind === 'fire' || decision.kind === 'hold') active = true;
    else if (isRearm(decision)) active = false;

    if (decision.kind === 'fire') fires += 1;
    if (decision.kind === 'fire' || decision.kind === 'hold') {
      decisions.push({
        scenarioId: scenario.id,
        at: sample.at,
        kind: decision.kind,
        code: decision.reason.code,
      });
    }

    // A missing profile or an unaccepted one writes nothing, so there is no
    // duty to record — an empty object, which every reader below treats as "did
    // not act" rather than "acted with nothing".
    const writes =
      profile !== undefined && profileAccepted
        ? scenarioWrites(
            profile,
            labels,
            resolved.value,
            ambientId === null ? null : resolveReading(sample, ambientId).value,
          )
        : {};
    writesBySample.push(writes);
  }

  // Durations: a sample's state persists until the next sample, so each gap is
  // charged to the sample it follows. The last sample has no follower, so its
  // state has no known duration and adds none.
  const dutyStore = new Map<string, Map<number, number>>();
  let knownMs = 0;
  let missingMs = 0;
  let staleMs = 0;

  for (let i = 0; i < samples.length - 1; i += 1) {
    const sample = samples[i];
    const next = samples[i + 1];
    const resolved = resolvedBySample[i];
    if (sample === undefined || next === undefined || resolved === undefined) continue;

    const gap = Math.max(0, next.at - sample.at);
    if (resolved.value !== null) knownMs += gap;
    else if (resolved.stale) staleMs += gap;
    else missingMs += gap;

    const writes = writesBySample[i];
    if (writes === undefined) continue;
    for (const [header, duty] of Object.entries(writes)) addDuty(dutyStore, header, duty, gap);
  }

  // Changes: a header's commanded duty differing between two consecutive
  // samples is a speed change the owner would have heard. Counted over the whole
  // window, including the step into the final sample, because the fan makes that
  // change even though its duration is unknown.
  const changes = new Map<string, number>();
  for (let i = 1; i < samples.length; i += 1) {
    const previous = writesBySample[i - 1];
    const current = writesBySample[i];
    if (previous === undefined || current === undefined) continue;
    for (const [header, duty] of Object.entries(current)) {
      const before = previous[header];
      if (before !== undefined && before !== duty) {
        changes.set(header, (changes.get(header) ?? 0) + 1);
      }
    }
  }

  let totalChanges = 0;
  for (const count of changes.values()) totalChanges += count;

  const changeRecord: Record<string, number> = {};
  for (const header of [...changes.keys()].sort()) {
    changeRecord[header] = changes.get(header) ?? 0;
  }

  return {
    summary: {
      scenarioId: scenario.id,
      name: scenario.name,
      fires,
      knownMs,
      missingMs,
      staleMs,
      duties: buildDuties(dutyStore),
      changes: changeRecord,
      totalChanges,
    },
    decisions,
  };
}

/**
 * Replays the recorded samples through the scenarios as they are now.
 *
 * Pure and deterministic: the only clock is the samples' own timestamps, there
 * is no randomness, and every ordering is either the input's or a sort. An empty
 * sample list returns a summary that says nothing was recorded, rather than a
 * set of zeroes that would read as a night on which nothing fired.
 */
export function replay(input: ReplayInput): ReplayResult {
  const { samples, scenarios, profiles, acceptances, labels } = input;

  if (samples.length === 0) {
    return {
      summary: { empty: true, samples: 0, from: null, to: null, windowMs: null, scenarios: [] },
      decisions: [],
    };
  }

  const first = samples[0];
  const last = samples[samples.length - 1];
  const from = first?.at ?? null;
  const to = last?.at ?? null;
  const windowMs = from === null || to === null ? null : Math.max(0, to - from);

  const summaries: ReplayScenarioSummary[] = [];
  const decisions: ReplayDecision[] = [];
  for (const scenario of scenarios) {
    const replayed = replayScenario(scenario, samples, profiles, acceptances, labels);
    summaries.push(replayed.summary);
    decisions.push(...replayed.decisions);
  }

  return {
    summary: {
      empty: false,
      samples: samples.length,
      from,
      to,
      windowMs,
      scenarios: summaries,
    },
    decisions,
  };
}
