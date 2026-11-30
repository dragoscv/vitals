/**
 * The proposal engine's guarantees: it argues from the measurement, it respects
 * every floor, and it never offers a curve for a header it has not seen.
 */

import { describe, expect, it } from 'vitest';

import type { FanSummary } from './fanHistory';
import { profileDigest, validateProfile } from './fanProfile';
import { proposeCurve, proposeProfile, stepsForFlapRate, type ProposalInput } from './fanProposal';

const summary = (over: Partial<FanSummary> = {}): FanSummary => ({
  samples: 600,
  hours: 0.5,
  rpmMin: 800,
  rpmMax: 1900,
  rpmAvg: 1200,
  celsiusMin: 32,
  celsiusMax: 74,
  celsiusAvg: 50,
  changesPerHour: 12,
  ...over,
});

const input = (over: Partial<ProposalInput> = {}): ProposalInput => ({
  header: 'CPU Fan',
  displayName: 'CPU Fan',
  kind: 'fan',
  summary: summary(),
  ...over,
});

describe('stepsForFlapRate', () => {
  it('gives a noisier header fewer steps, never more', () => {
    expect(stepsForFlapRate(5)).toBe(4);
    expect(stepsForFlapRate(30)).toBe(3);
    expect(stepsForFlapRate(120)).toBe(2);
    // An unknown rate is the middle of the road, not the quietest: it is a
    // header measured too briefly to say anything, and the answer must not
    // pretend that means "calm".
    expect(stepsForFlapRate(null)).toBe(3);

    const rates = [0, 10, 11, 40, 41, 200];
    const counts = rates.map((rate) => stepsForFlapRate(rate));
    for (let i = 1; i < counts.length; i += 1) {
      expect(counts[i]!).toBeLessThanOrEqual(counts[i - 1]!);
    }
  });
});

describe('proposeCurve keeps every safety rule', () => {
  it('starts a pump at the pump floor and never below it', () => {
    const proposed = proposeCurve(
      input({ header: 'System 4 Pump', kind: 'pump', summary: summary({ celsiusMin: 40 }) }),
    );

    expect(proposed).not.toBeNull();
    const lowest = Math.min(...proposed!.curve.points.map((point) => point.percent));
    expect(lowest).toBe(40);
  });

  it('starts an ordinary fan at the ordinary floor', () => {
    const proposed = proposeCurve(input({ summary: summary({ celsiusMin: 40 }) }));

    const lowest = Math.min(...proposed!.curve.points.map((point) => point.percent));
    expect(lowest).toBe(20);
  });

  it('ends above the hottest temperature seen, so the ceiling is not a cliff edge', () => {
    const proposed = proposeCurve(input({ summary: summary({ celsiusMax: 74 }) }));

    const hottest = Math.max(...proposed!.curve.points.map((point) => point.celsius));
    expect(hottest).toBe(84);
    const highest = Math.max(...proposed!.curve.points.map((point) => point.percent));
    expect(highest).toBe(100);
  });

  it('rises monotonically, so no hotter part is ever asked for less cooling', () => {
    const proposed = proposeCurve(input());

    const percents = proposed!.curve.points.map((point) => point.percent);
    for (let i = 1; i < percents.length; i += 1) {
      expect(percents[i]!).toBeGreaterThanOrEqual(percents[i - 1]!);
    }
  });

  it('offers nothing for a header whose temperature was never measured', () => {
    expect(proposeCurve(input({ summary: summary({ celsiusMin: null }) }))).toBeNull();
  });

  it('offers nothing for a header measured in a handful of frames', () => {
    expect(proposeCurve(input({ summary: summary({ samples: 3 }) }))).toBeNull();
  });
});

describe('proposeProfile', () => {
  it('builds a curve per measured header and reports why the rest were left out', () => {
    const proposal = proposeProfile(
      'Quiet',
      [
        input({ header: 'CPU Fan' }),
        input({ header: 'System 4 Pump', kind: 'pump', summary: summary({ celsiusMin: 40 }) }),
        input({ header: 'CPU OPT', summary: summary({ celsiusMin: null, celsiusMax: null }) }),
        input({ header: 'Fan 5', summary: summary({ samples: 2 }) }),
      ],
      1_700_000_000_000,
      'prop-1',
    );

    expect(proposal).not.toBeNull();
    expect(Object.keys(proposal!.profile.curves).sort()).toEqual(['CPU Fan', 'System 4 Pump']);
    expect(proposal!.skipped['CPU OPT']).toEqual({ code: 'no-temperature' });
    expect(proposal!.skipped['Fan 5']).toEqual({ code: 'too-few-samples', samples: 2 });
    expect(proposal!.rationale['CPU Fan']?.[0]?.code).toBe('band');
    expect(validateProfile(proposal!.profile, {})).toEqual([]);
  });

  it('is deterministic, so accepting a proposal and rebuilding it names the same numbers', () => {
    const build = (): string =>
      profileDigest(proposeProfile('Quiet', [input()], 1_700_000_000_000, 'prop-1')!.profile);

    expect(build()).toBe(build());
  });

  it('refuses to offer an empty proposal rather than an empty profile', () => {
    const proposal = proposeProfile(
      'Quiet',
      [input({ summary: summary({ celsiusMin: null, celsiusMax: null }) })],
      1,
      'prop-1',
    );

    expect(proposal).toBeNull();
  });
});
