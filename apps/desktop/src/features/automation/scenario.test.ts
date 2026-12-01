/**
 * The scenario engine's refusals, in order, and the one property that makes it
 * safe: it cannot write a number that skipped a floor.
 */

import { describe, expect, it } from 'vitest';

import { setFanKind, type FanLabelMap } from '../performance/fanLabels';
import {
  MIN_PERCENT,
  PUMP_FLOOR_PERCENT,
  createProfile,
  type FanProfile,
} from '../performance/fanProfile';
import {
  evaluateAll,
  evaluateScenario,
  minuteOfDay,
  pumpHeaderCount,
  scenarioWrites,
  validateScenario,
  withinSchedule,
  type Scenario,
  type ScenarioContext,
} from './scenario';

const scenario = (over: Partial<Scenario> = {}): Scenario => ({
  id: 's1',
  name: 'Quiet when the room is cool',
  enabled: true,
  trigger: { sensorId: 'room', comparison: 'above', celsius: 26 },
  profileId: 'p1',
  guard: { hysteresisCelsius: 1, maxAgeMs: null, schedule: null },
  ...over,
});

const context = (over: Partial<ScenarioContext> = {}): ScenarioContext => ({
  now: 1_000_000,
  nowMinuteOfDay: 12 * 60,
  reading: 27,
  stale: false,
  active: false,
  profileExists: true,
  profileAccepted: true,
  ...over,
});

const decision = (s: Scenario, c: ScenarioContext = context()) => evaluateScenario(s, c);

/** A profile whose only header answers to a curve that asks for nothing. */
const profile = (over: Partial<FanProfile> = {}): FanProfile => ({
  ...createProfile('p1', 'Quiet', { 'CPU Fan': { points: [{ celsius: 20, percent: 0 }] } }, 1),
  ...over,
});

describe('the order of the refusals', () => {
  it('refuses everything when the scenario is switched off', () => {
    expect(decision(scenario({ enabled: false })).reason.code).toBe('disabled');
  });

  it('refuses a profile that no longer exists, which is the loaded gun', () => {
    expect(decision(scenario(), context({ profileExists: false })).reason.code).toBe(
      'profile-not-found',
    );
  });

  it('refuses a profile nobody has accepted, so a scenario is not a second door', () => {
    // The consent belongs to a set of numbers. An automation applying a profile
    // the person has not looked at would be consent by the back door.
    expect(decision(scenario(), context({ profileAccepted: false })).reason.code).toBe(
      'profile-not-accepted',
    );
  });

  it('refuses to fire outside its own schedule, whatever the thermometer says', () => {
    const quietAtNight = scenario({
      guard: {
        hysteresisCelsius: 1,
        maxAgeMs: null,
        schedule: { fromMinute: 22 * 60, toMinute: 7 * 60 },
      },
    });

    expect(decision(quietAtNight, context({ nowMinuteOfDay: 12 * 60 })).reason.code).toBe(
      'outside-schedule',
    );
    expect(decision(quietAtNight, context({ nowMinuteOfDay: 23 * 60 })).kind).toBe('fire');
  });

  it('refuses a reading that is absent, and says which kind of absent it is', () => {
    expect(decision(scenario(), context({ reading: null })).reason.code).toBe('reading-missing');
    expect(decision(scenario(), context({ reading: null, stale: true })).reason.code).toBe(
      'reading-stale',
    );
  });
});

describe('crossing the threshold', () => {
  it('fires when the reading reaches it, and names the numbers it used', () => {
    const fired = decision(scenario(), context({ reading: 26 }));

    expect(fired.kind).toBe('fire');
    expect(fired.reason.code).toBe('would-fire');
    expect(fired.reason.values).toEqual({ reading: 26, threshold: 26 });
  });

  it('does not fire on the wrong side of it, and says which side it is on', () => {
    expect(decision(scenario(), context({ reading: 25.9 })).reason.code).toBe('below-threshold');

    const below = scenario({ trigger: { sensorId: 'room', comparison: 'below', celsius: 18 } });
    expect(decision(below, context({ reading: 19 })).reason.code).toBe('above-threshold');
    expect(decision(below, context({ reading: 17 })).kind).toBe('fire');
  });
});

describe('hysteresis, which is the answer to "stop changing the speed all evening"', () => {
  it('holds while the reading has not come back past the margin', () => {
    const held = decision(scenario(), context({ reading: 25.5, active: true }));

    expect(held.kind).toBe('hold');
    expect(held.reason.code).toBe('waiting-for-hysteresis');
    expect(held.reason.values?.['threshold']).toBe(26);
  });

  it('re-arms once the reading has come back past the margin, and says so', () => {
    const rearmed = decision(scenario(), context({ reading: 24.9, active: true }));

    expect(rearmed.kind).toBe('skip');
    expect(rearmed.reason.code).toBe('below-threshold');
  });

  it('does not re-arm on the line itself, because landing on it proves nothing', () => {
    // Exactly at threshold minus margin is the boundary: the condition has not
    // been shown to clear, so it keeps holding — the first half of a chatter.
    expect(decision(scenario(), context({ reading: 25, active: true })).kind).toBe('hold');
  });

  it('stops holding the instant the margin is reached', () => {
    expect(decision(scenario(), context({ reading: 25.01, active: true })).kind).toBe('hold');
    expect(decision(scenario(), context({ reading: 24.99, active: true })).kind).toBe('skip');
  });

  it('treats a negative margin as no margin rather than as chatter', () => {
    // A negative hysteresis would re-arm before the condition cleared, which is
    // oscillation by construction: with none, the reading at the line holds.
    const broken = scenario({ guard: { hysteresisCelsius: -5, maxAgeMs: null, schedule: null } });

    expect(decision(broken, context({ reading: 26, active: true })).kind).toBe('hold');
  });

  it('inverts the margin for a below-threshold scenario', () => {
    const below = scenario({
      trigger: { sensorId: 'room', comparison: 'below', celsius: 18 },
      guard: { hysteresisCelsius: 2, maxAgeMs: null, schedule: null },
    });

    // Active, and only back to 19.5 — not yet 20, so it keeps holding.
    expect(decision(below, context({ reading: 19.5, active: true })).kind).toBe('hold');
    expect(decision(below, context({ reading: 20.1, active: true })).kind).toBe('skip');
  });
});

describe('withinSchedule', () => {
  it('treats a window that wraps midnight as one window, not two scenarios', () => {
    const night = { fromMinute: 22 * 60, toMinute: 7 * 60 };

    expect(withinSchedule(23 * 60, night)).toBe(true);
    expect(withinSchedule(2 * 60, night)).toBe(true);
    expect(withinSchedule(7 * 60, night)).toBe(true);
    expect(withinSchedule(12 * 60, night)).toBe(false);
  });

  it('treats the same time typed twice as the whole day', () => {
    expect(withinSchedule(3 * 60, { fromMinute: 600, toMinute: 600 })).toBe(true);
    expect(withinSchedule(23 * 60, { fromMinute: 600, toMinute: 600 })).toBe(true);
  });

  it('is always inside no window at all', () => {
    expect(withinSchedule(0, null)).toBe(true);
  });
});

describe('minuteOfDay', () => {
  it('reads the local clock, so a schedule means what the person set', () => {
    const at = new Date(2026, 11, 1, 23, 30, 0).getTime();

    expect(minuteOfDay(at)).toBe(23 * 60 + 30);
  });
});

describe('evaluateAll', () => {
  it('answers for every scenario, in the order it was given them', () => {
    const runs = evaluateAll([scenario({ id: 'a' }), scenario({ id: 'b', enabled: false })], () =>
      context(),
    );

    expect(runs.map((run) => run.scenarioId)).toEqual(['a', 'b']);
    expect(runs[0]?.decision.kind).toBe('fire');
    expect(runs[1]?.decision.reason.code).toBe('disabled');
  });
});

describe('scenarioWrites goes through the floors', () => {
  const labelsWithPump = (header: string): FanLabelMap =>
    setFanKind({ [header]: { name: '', sensor: 'cpu' } }, header, 'pump');

  const profile = (over: Partial<FanProfile> = {}): FanProfile => ({
    ...createProfile('p1', 'Quiet', { 'CPU Fan': { points: [{ celsius: 20, percent: 0 }] } }, 1),
    ...over,
  });

  it('holds every header at its floor even when the curve asks for nothing', () => {
    const writes = scenarioWrites(profile(), {}, 95);

    expect(writes['CPU Fan']).toBe(MIN_PERCENT);
  });

  it('holds a pump at the pump floor, through the same path a hand-apply takes', () => {
    const writes = scenarioWrites(profile(), labelsWithPump('CPU Fan'), 95);

    expect(writes['CPU Fan']).toBe(PUMP_FLOOR_PERCENT);
  });

  it('writes nothing at all when the temperature is unknown', () => {
    // An empty object is a refusal, not a no-op: the caller must treat it as
    // "did not act" rather than "acted with nothing".
    expect(scenarioWrites(profile(), {}, null)).toEqual({});
  });

  it('reads a delta curve against the room when the profile says so', () => {
    const delta = profile({
      basis: 'delta-above-ambient',
      ambientId: 'room',
      curves: {
        'CPU Fan': {
          points: [
            { celsius: 20, percent: 40 },
            { celsius: 40, percent: 100 },
          ],
        },
      },
    });

    // 62 °C in a 22 °C room is a delta of 40 → the top of the curve.
    expect(scenarioWrites(delta, {}, 62, 22)['CPU Fan']).toBe(100);
    // The same 62 °C in a 12 °C room is a delta of 50 → clamped, still 100.
    expect(scenarioWrites(delta, {}, 62, 12)['CPU Fan']).toBe(100);
    // 40 °C in a 22 °C room is a delta of 18 → the floor, not the top.
    expect(scenarioWrites(delta, {}, 40, 22)['CPU Fan']).toBe(40);
  });

  it('writes nothing for a delta curve when the room is unknown', () => {
    const delta = profile({ basis: 'delta-above-ambient', ambientId: 'room' });

    expect(scenarioWrites(delta, {}, 62, null)).toEqual({});
  });
});

describe('pumpHeaderCount', () => {
  it('counts the headers a profile would command that drive a pump', () => {
    const labels = setFanKind(
      {
        'System 4 Pump': { name: '', sensor: 'cpu' },
        'CPU Fan': { name: '', sensor: 'cpu' },
      },
      'System 4 Pump',
      'pump',
    );
    const quiet = profile({
      curves: {
        'System 4 Pump': { points: [{ celsius: 20, percent: 50 }] },
        'CPU Fan': { points: [{ celsius: 20, percent: 50 }] },
      },
    });

    expect(pumpHeaderCount(quiet, labels)).toBe(1);
  });
});

describe('validateScenario', () => {
  it('names what is wrong rather than returning a boolean', () => {
    expect(validateScenario(scenario({ name: '  ' }))).toEqual([{ code: 'empty-name' }]);
    expect(
      validateScenario(scenario({ trigger: { sensorId: '', comparison: 'above', celsius: 26 } })),
    ).toEqual([{ code: 'no-sensor' }]);
    expect(
      validateScenario(
        scenario({ trigger: { sensorId: 'room', comparison: 'above', celsius: 900 } }),
      ),
    ).toEqual([{ code: 'threshold-out-of-range' }]);
    expect(
      validateScenario(
        scenario({ guard: { hysteresisCelsius: -1, maxAgeMs: null, schedule: null } }),
      ),
    ).toEqual([{ code: 'negative-hysteresis' }]);
    expect(
      validateScenario(
        scenario({
          guard: {
            hysteresisCelsius: 1,
            maxAgeMs: null,
            schedule: { fromMinute: -5, toMinute: 99_999 },
          },
        }),
      ),
    ).toEqual([{ code: 'schedule-out-of-range' }]);
  });

  it('finds nothing wrong with a usable scenario', () => {
    expect(validateScenario(scenario())).toEqual([]);
  });
});
