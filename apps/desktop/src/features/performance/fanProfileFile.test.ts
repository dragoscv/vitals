/**
 * A profile file is the least trusted thing this feature reads, so every
 * guarantee here is about what a hostile or hand-edited file cannot do.
 */

import { describe, expect, it } from 'vitest';

import { createProfile, type FanProfile } from './fanProfile';
import { PROFILE_FILE_KIND, exportProfilesText, parseProfilesText } from './fanProfileFile';

const profile = (): FanProfile =>
  createProfile(
    'p1',
    'Quiet',
    {
      'CPU Fan': {
        points: [
          { celsius: 40, percent: 30 },
          { celsius: 70, percent: 80 },
        ],
      },
    },
    1_700_000_000_000,
  );

const asFile = (profiles: unknown): string =>
  JSON.stringify({ kind: PROFILE_FILE_KIND, version: 1, profiles });

describe('a round trip', () => {
  it('returns the same curve it wrote', () => {
    const result = parseProfilesText(exportProfilesText([profile()]));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.profiles).toEqual([profile()]);
  });
});

describe('what an import refuses', () => {
  it('rejects text that is not JSON', () => {
    expect(parseProfilesText('{ nope')).toEqual({ ok: false, reason: 'not-json' });
  });

  it('rejects a document that is not a profile file', () => {
    expect(parseProfilesText(JSON.stringify({ kind: 'something.else', profiles: [] }))).toEqual({
      ok: false,
      reason: 'wrong-kind',
    });
  });

  it('rejects a file with no profiles rather than importing an empty list', () => {
    expect(parseProfilesText(asFile([]))).toEqual({ ok: false, reason: 'no-profiles' });
  });

  it('drops a profile with no identifier and counts it', () => {
    const result = parseProfilesText(
      asFile([{ name: 'No id', curves: { 'Fan 1': { points: [{ celsius: 40, percent: 50 }] } } }]),
    );

    expect(result).toEqual({ ok: false, reason: 'no-profiles' });
  });
});

describe('what an import cannot smuggle in', () => {
  it('clamps a duty above 100 and a negative one to the allowed range', () => {
    const result = parseProfilesText(
      asFile([
        {
          id: 'p2',
          name: 'Forged',
          createdAt: 0,
          curves: {
            'Fan 1': {
              points: [
                { celsius: 40, percent: -50 },
                { celsius: 70, percent: 900 },
              ],
            },
          },
        },
      ]),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.profiles[0]?.curves['Fan 1']?.points).toEqual([
      { celsius: 40, percent: 0 },
      { celsius: 70, percent: 100 },
    ]);
  });

  it('straightens a curve that falls as the part heats up', () => {
    const result = parseProfilesText(
      asFile([
        {
          id: 'p2',
          name: 'Falling',
          createdAt: 0,
          curves: {
            'Fan 1': {
              points: [
                { celsius: 40, percent: 80 },
                { celsius: 70, percent: 20 },
              ],
            },
          },
        },
      ]),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const percents = result.profiles[0]?.curves['Fan 1']?.points.map((point) => point.percent);
    expect(percents).toEqual([80, 80]);
  });

  it('keeps the first profile when two share an identifier', () => {
    const one = { ...profile(), name: 'First' };
    const result = parseProfilesText(asFile([one, { ...profile(), name: 'Second' }]));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.profiles).toHaveLength(1);
    expect(result.profiles[0]?.name).toBe('First');
    expect(result.dropped).toBe(1);
  });
});
