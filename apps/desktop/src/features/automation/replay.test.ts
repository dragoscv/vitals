/**
 * The replay, held to the one property that matters: it must not lie about a
 * gap in the record, and it must decide with the live engine's own rules.
 */

import { describe, expect, it } from 'vitest';

import type { FanLabelMap } from '../performance/fanLabels';
import {
  MIN_PERCENT,
  createProfile,
  profileDigest,
  type Acceptance,
  type FanProfile,
} from '../performance/fanProfile';
import type { ExternalReading } from './externalSensors';
import {
  replay,
  resolveReading,
  SELF_SENSOR_ID,
  type ReplayInput,
  type ReplaySample,
} from './replay';
import type { Scenario } from './scenario';

const noLabels: FanLabelMap = {};

const scenario = (over: Partial<Scenario> = {}): Scenario => ({
  id: 's1',
  name: 'Cool when the room is warm',
  enabled: true,
  trigger: { sensorId: 'room', comparison: 'above', celsius: 26 },
  profileId: 'p1',
  guard: { hysteresisCelsius: 2, maxAgeMs: null, schedule: null },
  ...over,
});

/** A curve that reaches 35 % at 27 °C and bottoms out on the floor at 23 °C. */
const profile = (over: Partial<FanProfile> = {}): FanProfile => ({
  ...createProfile(
    'p1',
    'Quiet',
    {
      'CPU Fan': {
        points: [
          { celsius: 20, percent: 0 },
          { celsius: 40, percent: 100 },
        ],
      },
    },
    1,
  ),
  ...over,
});

const accepted = (p: FanProfile): Acceptance => ({
  profileId: p.id,
  digest: profileDigest(p),
  at: 1,
  by: 'test',
});

/** A fresh LAN reading; `lan`'s bound is ten seconds, so `at` must be close. */
const fresh = (at: number, value = 27): ExternalReading => ({
  id: 'room',
  name: 'Room',
  unit: 'celsius',
  value,
  at,
  source: 'lan',
});

const sample = (
  at: number,
  room: ExternalReading | null,
  cpu: number | null = null,
): ReplaySample => ({
  at,
  registry: room === null ? { readings: {} } : { readings: { room } },
  cpuCelsius: cpu,
});

const input = (over: Partial<ReplayInput> = {}): ReplayInput => ({
  samples: [],
  scenarios: [scenario()],
  profiles: [profile()],
  acceptances: { p1: accepted(profile()) },
  labels: noLabels,
  ...over,
});

describe('an empty record says so', () => {
  it('reports nothing recorded rather than dressing zeroes up as a result', () => {
    const { summary, decisions } = replay(input({ samples: [] }));

    expect(summary.empty).toBe(true);
    expect(summary.samples).toBe(0);
    expect(summary.from).toBeNull();
    expect(summary.to).toBeNull();
    expect(summary.windowMs).toBeNull();
    expect(summary.scenarios).toEqual([]);
    expect(decisions).toEqual([]);
  });
});

describe('a night replayed through the live rules', () => {
  // Warm, warm, cool enough to re-arm, warm, warm, cool, warm. The reading must
  // fall below 24 °C (threshold 26 minus the margin of 2) before it can fire
  // again, so this is three separate firings, not one long one.
  const night: ReplaySample[] = [
    sample(0, fresh(0, 27)),
    sample(60_000, fresh(60_000, 27)),
    sample(120_000, fresh(120_000, 23)),
    sample(180_000, fresh(180_000, 27)),
    sample(240_000, fresh(240_000, 27)),
    sample(300_000, fresh(300_000, 23)),
    sample(360_000, fresh(360_000, 27)),
  ];

  it('counts three fires, and the total time at each duty', () => {
    const { summary } = replay(input({ samples: night }));
    const replayed = summary.scenarios[0];

    expect(replayed?.fires).toBe(3);
    expect(summary.windowMs).toBe(360_000);
    expect(replayed?.knownMs).toBe(360_000);
    // 27 °C → 35 %; 23 °C sits on the floor. Four gaps at 35 %, two at the floor.
    expect(replayed?.duties['CPU Fan']).toEqual([
      { percent: MIN_PERCENT, ms: 120_000 },
      { percent: 35, ms: 240_000 },
    ]);
  });

  it('counts the speed changes the owner would have heard', () => {
    const { summary, decisions } = replay(input({ samples: night }));
    const replayed = summary.scenarios[0];

    // 35→35, 35→20, 20→35, 35→35, 35→20, 20→35: four changes.
    expect(replayed?.changes['CPU Fan']).toBe(4);
    expect(replayed?.totalChanges).toBe(4);

    // Only the firings and the holds are worth showing; the three fires and the
    // two holds between them.
    expect(decisions.map((decision) => decision.kind)).toEqual([
      'fire',
      'hold',
      'fire',
      'hold',
      'fire',
    ]);
    expect(decisions.filter((decision) => decision.kind === 'fire').length).toBe(3);
    expect(
      decisions.every((decision) => decision.kind !== 'fire' || decision.code === 'would-fire'),
    ).toBe(true);
  });
});

describe('a gap in the record is never dressed up', () => {
  it('reports a reading that was absent as unknown time, not as held still', () => {
    // The reading is fresh for the first two gaps and absent for the last two,
    // so half of the recorded window has nothing to judge the rule on.
    const half: ReplaySample[] = [
      sample(0, fresh(0, 27)),
      sample(60_000, fresh(60_000, 27)),
      sample(120_000, null),
      sample(180_000, null),
      sample(240_000, null),
    ];

    const { summary, decisions } = replay(input({ samples: half }));
    const replayed = summary.scenarios[0];

    expect(replayed?.knownMs).toBe(120_000);
    expect(replayed?.missingMs).toBe(120_000);
    expect(replayed?.staleMs).toBe(0);
    expect(replayed?.missingMs).toBe((summary.windowMs ?? 0) / 2);

    // The only decisions are the fire and the hold from the two samples that had
    // a reading: the gap produced no hold, because a rule that cannot see is not
    // a rule holding still.
    expect(replayed?.fires).toBe(1);
    expect(decisions.map((decision) => decision.kind)).toEqual(['fire', 'hold']);
  });

  it('counts a value that was too old as old time, and does not act on it', () => {
    // The second reading was measured fifty-nine seconds before its sample, far
    // beyond the ten seconds a LAN reading is allowed.
    const old: ReplaySample[] = [
      sample(0, fresh(0, 27)),
      sample(60_000, fresh(1_000, 27)),
      sample(120_000, null),
    ];

    const { summary } = replay(input({ samples: old }));
    const replayed = summary.scenarios[0];

    expect(replayed?.knownMs).toBe(60_000);
    expect(replayed?.staleMs).toBe(60_000);
    expect(replayed?.missingMs).toBe(0);
    expect(replayed?.fires).toBe(1);
  });

  it('treats a value that is too old as absent, and says it was old', () => {
    expect(resolveReading(sample(60_000, fresh(0, 27)), 'room')).toEqual({
      value: null,
      stale: true,
    });
    expect(resolveReading(sample(0, fresh(0, 27)), 'room')).toEqual({ value: 27, stale: false });
    expect(resolveReading(sample(0, null), 'room')).toEqual({ value: null, stale: false });
    // This machine's own package is sampled in the same frame, so it is current.
    expect(resolveReading(sample(0, null, 58), SELF_SENSOR_ID)).toEqual({
      value: 58,
      stale: false,
    });
  });
});

describe('the hysteresis carries across samples', () => {
  it('does not fire a second time while the reading has not come back past the margin', () => {
    // Three warm samples in a row. Live, only the first fires; the rest hold.
    // Without the latch carried sample to sample this would fire three times.
    const steady: ReplaySample[] = [
      sample(0, fresh(0, 27)),
      sample(60_000, fresh(60_000, 27)),
      sample(120_000, fresh(120_000, 27)),
    ];

    const { summary, decisions } = replay(input({ samples: steady }));

    expect(summary.scenarios[0]?.fires).toBe(1);
    expect(decisions.map((decision) => decision.kind)).toEqual(['fire', 'hold', 'hold']);
  });
});

describe('consent is the live path’s consent', () => {
  it('writes nothing and fires nothing for a profile nobody accepted', () => {
    const { summary, decisions } = replay(
      input({ samples: [sample(0, fresh(0, 27))], acceptances: {} }),
    );
    const replayed = summary.scenarios[0];

    expect(replayed?.fires).toBe(0);
    expect(replayed?.duties).toEqual({});
    expect(replayed?.changes).toEqual({});
    expect(replayed?.totalChanges).toBe(0);
    expect(decisions).toEqual([]);
  });
});

describe('the same record gives the same answer', () => {
  it('replays to a byte-identical result', () => {
    const runs = input({
      samples: [
        sample(0, fresh(0, 27)),
        sample(60_000, fresh(60_000, 23)),
        sample(120_000, fresh(120_000, 27)),
      ],
    });

    const first = replay(runs);
    const second = replay(runs);

    expect(first).toEqual(second);
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
  });
});
