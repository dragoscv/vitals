/**
 * The safety rules of a fan profile, each pinned by a test that fails when the
 * rule is removed.
 *
 * The naming is deliberate: every `it` states the guarantee, so a reader can
 * see what is protected rather than what is implemented. A rule whose test
 * passes with the rule deleted is not a rule, so each of the floors, the
 * ceiling, the monotonic pass and the no-reading case is written to be
 * individually breakable.
 */

import { describe, expect, it } from 'vitest';

import { pumpHeaders, setFanKind, type FanLabelMap } from './fanLabels';
import {
  MAX_PERCENT,
  MIN_PERCENT,
  PUMP_FLOOR_PERCENT,
  acceptanceCovers,
  basisOf,
  clampPercent,
  createProfile,
  dutyFor,
  floorFor,
  normalisePoints,
  plannedDuty,
  plannedDutyOnBasis,
  profileDigest,
  validateProfile,
  type Acceptance,
  type FanProfile,
} from './fanProfile';

const profile = (
  curves: Record<string, { celsius: number; percent: number }[]>,
  name = 'Quiet',
): FanProfile =>
  createProfile(
    'p1',
    name,
    Object.fromEntries(Object.entries(curves).map(([header, points]) => [header, { points }])),
    1_700_000_000_000,
  );

const labelsWithPump = (header: string): FanLabelMap =>
  setFanKind({ [header]: { name: 'CPU pump', sensor: 'cpu' } }, header, 'pump');

describe('normalisePoints', () => {
  it('sorts by temperature and keeps the higher duty when two share a temperature', () => {
    const points = normalisePoints([
      { celsius: 70, percent: 60 },
      { celsius: 40, percent: 30 },
      { celsius: 70, percent: 45 },
    ]);

    expect(points).toEqual([
      { celsius: 40, percent: 30 },
      { celsius: 70, percent: 60 },
    ]);
  });

  it('never lets a curve fall as the part gets hotter', () => {
    const points = normalisePoints([
      { celsius: 40, percent: 80 },
      { celsius: 60, percent: 30 },
      { celsius: 80, percent: 50 },
    ]);

    expect(points.map((point) => point.percent)).toEqual([80, 80, 80]);
  });

  it('discards a point that is not a real reading', () => {
    const points = normalisePoints([
      { celsius: Number.NaN, percent: 50 },
      { celsius: 50, percent: Number.POSITIVE_INFINITY },
      { celsius: -200, percent: 50 },
      { celsius: 50, percent: 50 },
    ]);

    expect(points).toEqual([{ celsius: 50, percent: 50 }]);
  });
});

describe('clampPercent', () => {
  it('never returns a duty below its floor or above 100', () => {
    expect(clampPercent(5, 20)).toBe(20);
    expect(clampPercent(250, 20)).toBe(MAX_PERCENT);
    expect(clampPercent(Number.NaN, 20)).toBe(20);
  });
});

describe('dutyFor keeps a fan inside its safe range', () => {
  it('never commands a header below the floor its curve was given', () => {
    const curve = { points: [{ celsius: 20, percent: 0 }] };

    expect(dutyFor(curve, 90, MIN_PERCENT)).toBe(MIN_PERCENT);
  });

  it('never commands a header above 100', () => {
    const curve = { points: [{ celsius: 20, percent: 400 }] };

    expect(dutyFor(curve, 90, MIN_PERCENT)).toBe(MAX_PERCENT);
  });

  it('interpolates between two points rather than stepping at them', () => {
    const curve = {
      points: [
        { celsius: 40, percent: 40 },
        { celsius: 60, percent: 80 },
      ],
    };

    expect(dutyFor(curve, 50, MIN_PERCENT)).toBe(60);
  });

  it('holds the end values beyond the ends of the curve', () => {
    const curve = {
      points: [
        { celsius: 40, percent: 40 },
        { celsius: 60, percent: 80 },
      ],
    };

    expect(dutyFor(curve, 10, MIN_PERCENT)).toBe(40);
    expect(dutyFor(curve, 90, MIN_PERCENT)).toBe(80);
  });

  it('decides nothing when the temperature is unknown', () => {
    const curve = { points: [{ celsius: 40, percent: 80 }] };

    // Null, not the floor and not the maximum: no reading means no write.
    expect(dutyFor(curve, null, MIN_PERCENT)).toBeNull();
  });
});

describe('the pump floor is enforced from the mark, not from the curve', () => {
  it('holds a marked pump at its floor even when the curve asks for nothing', () => {
    const labels = labelsWithPump('System 4 Pump');
    const quiet = profile({ 'System 4 Pump': [{ celsius: 20, percent: 0 }] });

    expect(plannedDuty(quiet, 'System 4 Pump', 95, labels)).toBe(PUMP_FLOOR_PERCENT);
    expect(floorFor(labels, 'System 4 Pump')).toBe(PUMP_FLOOR_PERCENT);
  });

  it('leaves an unmarked header at the ordinary floor', () => {
    const labels = labelsWithPump('System 4 Pump');
    const quiet = profile({ 'CPU Fan': [{ celsius: 20, percent: 0 }] });

    expect(plannedDuty(quiet, 'CPU Fan', 95, labels)).toBe(MIN_PERCENT);
    expect(floorFor(labels, 'CPU Fan')).toBe(MIN_PERCENT);
  });

  it('writes nothing for a header the profile has no curve for', () => {
    const labels = labelsWithPump('System 4 Pump');
    const quiet = profile({ 'CPU Fan': [{ celsius: 20, percent: 50 }] });

    expect(plannedDuty(quiet, 'System 4 Pump', 95, labels)).toBeNull();
  });

  it('reports the pump in the labels as a pump, and only that one', () => {
    const labels = setFanKind(
      { 'System 4 Pump': { name: '', sensor: 'cpu' }, 'Fan 1': { name: '', sensor: null } },
      'System 4 Pump',
      'pump',
    );

    expect([...pumpHeaders(labels)]).toEqual(['System 4 Pump']);
  });
});

describe('acceptance is bound to the numbers, not to the name', () => {
  const accepted = (target: FanProfile): Acceptance => ({
    profileId: target.id,
    digest: profileDigest(target),
    at: 1,
    by: 'owner',
  });

  it('covers a profile that has not changed since it was accepted', () => {
    const quiet = profile({ 'CPU Fan': [{ celsius: 40, percent: 30 }] });

    expect(acceptanceCovers(accepted(quiet), quiet)).toBe(true);
  });

  it('stops covering a profile once a duty in it is changed', () => {
    const before = profile({ 'CPU Fan': [{ celsius: 40, percent: 30 }] });
    const consent = accepted(before);
    const edited = profile({ 'CPU Fan': [{ celsius: 40, percent: 70 }] });

    expect(acceptanceCovers(consent, { ...edited, id: before.id })).toBe(false);
  });

  it('does not follow a rename, because a name is never written to the hardware', () => {
    const before = profile({ 'CPU Fan': [{ celsius: 40, percent: 30 }] }, 'Quiet');
    const consent = accepted(before);
    const renamed = { ...before, name: 'Gaming' };

    expect(acceptanceCovers(consent, renamed)).toBe(true);
  });

  it('covers nothing at all when there was no acceptance', () => {
    expect(acceptanceCovers(null, profile({ 'CPU Fan': [{ celsius: 40, percent: 30 }] }))).toBe(
      false,
    );
  });
});

describe('validateProfile names what is wrong', () => {
  it('refuses a profile with no name', () => {
    expect(
      validateProfile(profile({ 'Fan 1': [{ celsius: 40, percent: 30 }] }, '   '), {}),
    ).toEqual([{ code: 'empty-name' }]);
  });

  it('refuses a profile with no curves', () => {
    expect(validateProfile(profile({}), {})).toEqual([{ code: 'no-curves' }]);
  });

  it('reports a curve with no points', () => {
    expect(validateProfile(profile({ 'Fan 1': [] }), {})).toEqual([
      { code: 'empty-curve', header: 'Fan 1' },
    ]);
  });

  it('warns that a pump curve asks for less than the floor will allow', () => {
    const labels = labelsWithPump('System 4 Pump');
    const quiet = profile({ 'System 4 Pump': [{ celsius: 20, percent: 0 }] });

    expect(validateProfile(quiet, labels)).toEqual([
      { code: 'pump-beneath-floor', header: 'System 4 Pump' },
    ]);
  });
});

describe('a curve measured against the room instead of against zero', () => {
  it('reads an absolute profile exactly as it always did', () => {
    const absolute = profile({ 'CPU Fan': [{ celsius: 40, percent: 60 }] });

    expect(basisOf(absolute)).toBe('absolute');
    // The room is irrelevant to an absolute curve, and passing one changes
    // nothing — which is what makes the two bases able to share a code path.
    expect(plannedDutyOnBasis(absolute, 'CPU Fan', 40, 22, {})).toBe(60);
    expect(plannedDutyOnBasis(absolute, 'CPU Fan', 40, 5, {})).toBe(60);
  });

  it('subtracts the room for a delta profile, so a cooler room runs the fan slower', () => {
    const delta: FanProfile = {
      ...profile({
        'CPU Fan': [
          { celsius: 20, percent: 40 },
          { celsius: 40, percent: 100 },
        ],
      }),
      basis: 'delta-above-ambient',
      ambientId: 'room',
    };

    // 62 °C at 22 °C room = delta 40 → full; the same part in a 42 °C room is
    // the identical absolute reading and does not happen, because the curve
    // reads the difference.
    expect(plannedDutyOnBasis(delta, 'CPU Fan', 62, 22, {})).toBe(100);
    // 62 °C in a 52 °C room is a delta of 10 → the floor.
    expect(plannedDutyOnBasis(delta, 'CPU Fan', 62, 52, {})).toBe(40);
  });

  it('writes nothing for a delta profile when either number is missing', () => {
    const delta: FanProfile = {
      ...profile({ 'CPU Fan': [{ celsius: 20, percent: 50 }] }),
      basis: 'delta-above-ambient',
      ambientId: 'room',
    };

    expect(plannedDutyOnBasis(delta, 'CPU Fan', 62, null, {})).toBeNull();
    expect(plannedDutyOnBasis(delta, 'CPU Fan', null, 22, {})).toBeNull();
  });

  it('keeps the pump floor under a delta curve, like every other path', () => {
    const labels = labelsWithPump('System 4 Pump');
    const delta: FanProfile = {
      ...profile({ 'System 4 Pump': [{ celsius: 5, percent: 0 }] }),
      basis: 'delta-above-ambient',
      ambientId: 'room',
    };

    expect(plannedDutyOnBasis(delta, 'System 4 Pump', 10, 9, labels)).toBe(PUMP_FLOOR_PERCENT);
  });

  it('leaves an unchanged profile’s fingerprint alone, so a given consent survives', () => {
    // This is the rule that makes the upgrade safe: every profile that existed
    // before the basis did is `absolute` with no ambient, and folding those
    // defaults into the digest would invalidate consent nobody re-gave.
    const before = profile({ 'CPU Fan': [{ celsius: 40, percent: 30 }] });
    const spelledOut: FanProfile = { ...before, basis: 'absolute', ambientId: null };

    expect(profileDigest(spelledOut)).toBe(profileDigest(before));
  });

  it('changes the fingerprint once the basis or the room is actually set', () => {
    const before = profile({ 'CPU Fan': [{ celsius: 40, percent: 30 }] });

    expect(profileDigest({ ...before, basis: 'delta-above-ambient' })).not.toBe(
      profileDigest(before),
    );
    expect(profileDigest({ ...before, ambientId: 'room' })).not.toBe(profileDigest(before));
  });

  it('refuses a delta profile that names no room, because it could never be evaluated', () => {
    const orphan: FanProfile = {
      ...profile({ 'CPU Fan': [{ celsius: 20, percent: 50 }] }),
      basis: 'delta-above-ambient',
    };

    expect(validateProfile(orphan, {})).toEqual([{ code: 'delta-without-ambient' }]);
  });
});
