/**
 * The proposal, run against the counters this machine has actually accumulated.
 *
 * # Why this reads a file instead of a fixture
 *
 * Every other test here feeds the proposal numbers a person wrote down. Those
 * pin the arithmetic, and they cannot say whether the arithmetic survives what a
 * real machine produces: a header seen twice, a band one degree wide, a
 * temperature that never was paired with a fan, a counter set written by an
 * older version of the recorder. This suite reads the settings file the app
 * itself writes, so it runs on the machine's own history or it does not run at
 * all.
 *
 * # It skips, loudly, when there is nothing to read
 *
 * A machine that has not run the app for a few minutes has no counters, and
 * inventing a set to keep the suite green is exactly the synthesis this app
 * refuses elsewhere. The whole suite is `skipIf`-guarded on the prerequisites
 * being present, the way the integration suites are guarded on a database URL —
 * a skip with a reason, never a passing test that measured nothing.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { parseFanRecords, summariseFan } from './fanHistory';
import { MIN_PERCENT, profileDigest, validateProfile } from './fanProfile';
import { proposeProfile, type ProposalInput } from './fanProposal';

/**
 * Where the app keeps its one settings file.
 *
 * The directory is the Tauri identifier from `tauri.conf.json`, read from
 * `APPDATA` rather than hard-coded to a user, and never written to.
 */
function countersPath(): string {
  const appData = process.env['APPDATA'];
  if (appData === undefined) return '';
  return join(appData, 'app.vitals.desktop', 'settings.json');
}

/** The measured headers, or null when this machine has none to offer. */
function measuredHeaders(): ProposalInput[] | null {
  const path = countersPath();
  if (path === '' || !existsSync(path)) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;

  const records = parseFanRecords((parsed as Record<string, unknown>)['fan-records']);
  const headers = Object.keys(records).sort();
  if (headers.length === 0) return null;

  return headers.map((header) => {
    const record = records[header];
    return {
      header,
      displayName: header,
      kind: 'fan' as const,
      // `summariseFan` takes a record that the parser has already validated.
      summary: summariseFan(
        record ?? {
          firstMs: 0,
          lastMs: 0,
          samples: 0,
          rpmMin: 0,
          rpmMax: 0,
          rpmSum: 0,
          lastRpm: 0,
          changes: 0,
          celsiusSamples: 0,
          celsiusMin: 0,
          celsiusMax: 0,
          celsiusSum: 0,
        },
      ),
    };
  });
}

const live = measuredHeaders();

describe.skipIf(live === null)('the proposal against this machine’s own counters', () => {
  /** The inputs, with the guard resolved for the type checker. */
  function inputs(): ProposalInput[] {
    if (live === null) throw new Error('this suite only runs with counters present');
    return live;
  }

  it('keeps every floor and stays monotonic on the headers that were measured', () => {
    const proposal = proposeProfile('Measured', inputs(), Date.now(), 'live-probe');
    if (proposal === null) throw new Error('a machine with counters produced no proposal');

    const headers = Object.keys(proposal.profile.curves);
    expect(headers.length).toBeGreaterThan(0);

    for (const header of headers) {
      const curve = proposal.profile.curves[header];
      if (curve === undefined) continue;

      expect(curve.points.length).toBeGreaterThanOrEqual(2);
      const percents = curve.points.map((point) => point.percent);
      const celsius = curve.points.map((point) => point.celsius);

      // The two rules that make a curve safe to hold, on the machine’s own
      // numbers rather than on numbers a test chose.
      for (let i = 1; i < percents.length; i += 1) {
        expect(percents[i]).toBeGreaterThanOrEqual(percents[i - 1] ?? 0);
        expect(celsius[i]).toBeGreaterThan(celsius[i - 1] ?? 0);
      }
      expect(Math.min(...percents)).toBeGreaterThanOrEqual(MIN_PERCENT);
      expect(Math.max(...percents)).toBeLessThanOrEqual(100);
    }
  });

  it('offers nothing for a header whose temperature was never paired', () => {
    const withoutTemperature = inputs().filter(
      (input) => input.summary.celsiusMin === null || input.summary.celsiusMax === null,
    );

    for (const input of withoutTemperature) {
      const sole = proposeProfile('One', [input], Date.now(), 'live-one');
      expect(sole).toBeNull();
    }
  });

  it('names the same numbers twice, so a consent given once stays valid', () => {
    const first = proposeProfile('Measured', inputs(), 1, 'live-probe');
    const second = proposeProfile('Measured', inputs(), 2, 'live-probe');
    if (first === null || second === null) {
      throw new Error('a machine with counters produced no proposal');
    }

    expect(profileDigest(first.profile)).toBe(profileDigest(second.profile));
  });

  it('produces a profile the page offers rather than warns about', () => {
    const proposal = proposeProfile('Measured', inputs(), Date.now(), 'live-probe');
    if (proposal === null) {
      throw new Error('a machine with counters produced no proposal');
    }

    expect(validateProfile(proposal.profile, {})).toEqual([]);
  });
});
