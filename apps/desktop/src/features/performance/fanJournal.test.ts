/**
 * The journal's guarantees: append-only, capped, and honest about a file that
 * was tampered with.
 */

import { describe, expect, it } from 'vitest';

import {
  JOURNAL_CAP,
  appendEntry,
  latestFor,
  newestFirst,
  parseJournal,
  type FanJournalEntry,
} from './fanJournal';

const entry = (at: number, over: Partial<FanJournalEntry> = {}): FanJournalEntry => ({
  at,
  kind: 'accepted',
  profileId: 'p1',
  profileName: 'Quiet',
  digest: 'abcd1234',
  detail: 'owner',
  ...over,
});

describe('appendEntry', () => {
  it('adds the newest entry to the end', () => {
    const journal = appendEntry([entry(1)], entry(2));

    expect(journal.map((item) => item.at)).toEqual([1, 2]);
  });

  it('drops the oldest rather than growing without a limit', () => {
    let journal = [] as readonly FanJournalEntry[];
    for (let i = 0; i < JOURNAL_CAP + 10; i += 1) journal = appendEntry(journal, entry(i));

    expect(journal).toHaveLength(JOURNAL_CAP);
    expect(journal[0]?.at).toBe(10);
  });
});

describe('parseJournal', () => {
  it('keeps only the entries that are complete', () => {
    const parsed = parseJournal([
      entry(1),
      { at: 2 },
      null,
      'nonsense',
      entry(3, { kind: 'applied' }),
    ]);

    expect(parsed.map((item) => item.at)).toEqual([1, 3]);
  });

  it('answers with an empty history for anything that is not a list', () => {
    for (const value of [null, undefined, 42, 'x', {}]) {
      expect(parseJournal(value)).toEqual([]);
    }
  });

  it('refuses a kind it does not know, rather than displaying a mystery', () => {
    expect(parseJournal([entry(1, { kind: 'sideways' as FanJournalEntry['kind'] })])).toEqual([]);
  });
});

describe('reading the journal', () => {
  it('finds the most recent entry for one profile', () => {
    const journal = [entry(1), entry(2, { profileId: 'p2' }), entry(3)];

    expect(latestFor(journal, 'p1')?.at).toBe(3);
    expect(latestFor(journal, 'p2')?.at).toBe(2);
    expect(latestFor(journal, 'nobody')).toBeUndefined();
  });

  it('reverses the order for display without touching the stored list', () => {
    const journal = [entry(1), entry(2)];

    expect(newestFirst(journal).map((item) => item.at)).toEqual([2, 1]);
    expect(journal.map((item) => item.at)).toEqual([1, 2]);
  });
});
