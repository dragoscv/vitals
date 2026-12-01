/**
 * The damping rules, each pinned by a test that fails when the rule is removed.
 *
 * The naming is deliberate: every `it` states the guarantee, so a reader can see
 * what the owner is protected from — an audible hunt, a fan slowed on no
 * evidence, a spike applied whole — rather than what is implemented. Every rule
 * here is written to be individually breakable, because a rule whose test passes
 * with the rule deleted is not a rule.
 */

import { describe, expect, it } from 'vitest';

import { MIN_PERCENT, PUMP_FLOOR_PERCENT } from './fanProfile';
import {
  DEFAULT_RAMP,
  decideFanRamp,
  nextState,
  type FanRampConfig,
  type FanRampState,
} from './fanRamp';

const config = (over: Partial<FanRampConfig> = {}): FanRampConfig => ({ ...DEFAULT_RAMP, ...over });

const state = (dutyPercent: number, atMs: number): FanRampState => ({ dutyPercent, atMs });

describe('the first application', () => {
  it('applies the first target immediately, with no step to limit and no window to respect', () => {
    const decision = decideFanRamp(90, null, config(), 1_000);

    expect(decision).toEqual({
      kind: 'apply',
      dutyPercent: 90,
      reason: { code: 'applied', values: { target: 90 } },
    });
  });
});

describe('the maximum step', () => {
  it('ramps a sudden spike towards its target instead of jumping, so the fans do not howl', () => {
    // 30 → 100 is not applied whole; it moves one step, and the caller repeats.
    const decision = decideFanRamp(100, state(30, 0), config(), 60_000);

    expect(decision).toEqual({
      kind: 'apply',
      dutyPercent: 40,
      reason: { code: 'limited-by-step', values: { target: 100, step: 10 } },
    });
  });

  it('reaches the target in several applications rather than never arriving', () => {
    let duty = MIN_PERCENT;
    let at = 0;
    let applications = 0;
    let now = 0;

    while (duty < 100 && applications < 20) {
      const decision = decideFanRamp(100, { dutyPercent: duty, atMs: at }, config(), now);
      if (decision.kind !== 'apply') break;
      duty = decision.dutyPercent;
      at = now;
      applications += 1;
      now += 60_000;
    }

    expect(duty).toBe(100);
    // Several, not one: without the step it would arrive in a single jump.
    expect(applications).toBeGreaterThan(1);
  });

  it('clamps the step and the target by the header’s floor, including the pump floor', () => {
    const pump = config({ floorPercent: PUMP_FLOOR_PERCENT });

    // A target beneath the pump floor is raised to it, never applied as-is.
    expect(decideFanRamp(10, null, pump, 0)).toEqual({
      kind: 'apply',
      dutyPercent: PUMP_FLOOR_PERCENT,
      reason: { code: 'applied', values: { target: PUMP_FLOOR_PERCENT } },
    });
    // Stepping down towards a below-floor target stops at the floor, not below.
    expect(decideFanRamp(0, state(100, 0), pump, 60_000)).toEqual({
      kind: 'apply',
      dutyPercent: 90,
      reason: { code: 'limited-by-step', values: { target: PUMP_FLOOR_PERCENT, step: 10 } },
    });
  });
});

describe('the minimum interval between changes', () => {
  it('defers a new target inside the window', () => {
    const held = decideFanRamp(40, state(30, 1_000), config(), 5_000);

    expect(held).toEqual({
      kind: 'hold',
      reason: {
        code: 'deferred-by-window',
        values: { elapsedMs: 4_000, minIntervalMs: 15_000 },
      },
    });
  });

  it('applies a target raised inside the window once the window passes, so the request is not lost', () => {
    const before = state(30, 1_000);

    expect(decideFanRamp(40, before, config(), 5_000).kind).toBe('hold');
    // The same target and the same state, once fifteen seconds have elapsed.
    expect(decideFanRamp(40, before, config(), 20_000)).toEqual({
      kind: 'apply',
      dutyPercent: 40,
      reason: { code: 'applied', values: { target: 40 } },
    });
  });

  it('applies an urgent rise even inside the window, because cooling cannot wait', () => {
    // A rise of 50 inside the 4-second mark would normally be deferred; it is
    // not, and it is still stepped rather than jumped.
    const urgent = decideFanRamp(80, state(30, 1_000), config(), 2_000);

    expect(urgent).toEqual({
      kind: 'apply',
      dutyPercent: 40,
      reason: { code: 'limited-by-step', values: { target: 80, step: 10 } },
    });
  });

  it('does not treat a fall as urgent, because quieting can wait one window', () => {
    // A fall of 50 — larger than the urgent rise — is not urgent, so it waits.
    const held = decideFanRamp(30, state(80, 1_000), config(), 2_000);

    expect(held.kind).toBe('hold');
    expect(held.reason.code).toBe('deferred-by-window');
  });
});

describe('the deadband', () => {
  it('ignores a change smaller than the deadband, so tachometer jitter never moves a fan', () => {
    const held = decideFanRamp(32, state(30, 0), config(), 60_000);

    expect(held).toEqual({
      kind: 'hold',
      reason: { code: 'within-deadband', values: { difference: 2, deadband: 3 } },
    });
  });

  it('treats a change exactly the size of the deadband as a real change', () => {
    const decision = decideFanRamp(33, state(30, 0), config(), 60_000);

    expect(decision).toEqual({
      kind: 'apply',
      dutyPercent: 33,
      reason: { code: 'applied', values: { target: 33 } },
    });
  });
});

describe('an unreadable temperature', () => {
  it('takes no action, never stopping the fan and never slowing it on no evidence', () => {
    // Null is not zero: applying anything here would act on a reading nobody took.
    expect(decideFanRamp(null, state(60, 0), config(), 60_000)).toEqual({
      kind: 'hold',
      reason: { code: 'unknown-reading' },
    });
    expect(decideFanRamp(null, null, config(), 60_000).kind).toBe('hold');
  });

  it('treats a non-finite planned duty as unreadable rather than as a number', () => {
    expect(decideFanRamp(Number.NaN, state(60, 0), config(), 60_000).reason.code).toBe(
      'unknown-reading',
    );
  });
});

describe('every outcome is named', () => {
  it('reports why, so a refusal is never a bug report waiting to happen', () => {
    expect(decideFanRamp(90, null, config(), 0).reason.code).toBe('applied');
    expect(decideFanRamp(100, state(30, 0), config(), 60_000).reason.code).toBe('limited-by-step');
    expect(decideFanRamp(40, state(30, 0), config(), 1_000).reason.code).toBe('deferred-by-window');
    expect(decideFanRamp(32, state(30, 0), config(), 60_000).reason.code).toBe('within-deadband');
    expect(decideFanRamp(null, state(30, 0), config(), 60_000).reason.code).toBe('unknown-reading');
  });
});

describe('nextState', () => {
  it('advances the state only on an application, so a hold never renews the window', () => {
    const before = state(30, 1_000);

    // A hold returns the same value, timestamp included: renewing the window on
    // a refusal would push the next real change further away, forever.
    expect(nextState(before, decideFanRamp(40, before, config(), 2_000), 2_000)).toBe(before);
    expect(nextState(before, decideFanRamp(40, before, config(), 20_000), 20_000)).toEqual({
      dutyPercent: 40,
      atMs: 20_000,
    });
  });
});
