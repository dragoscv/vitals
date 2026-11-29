/**
 * The ranking is a claim about what a person means by a query, so the tests are
 * written as that claim — exact match first, word match over mid-word, label
 * over hint, stable ties — rather than as a walk through the scoring internals.
 *
 * Each test names the mutation that would break it, per the repo's rule that a
 * test is not evidence until you know what makes it fail.
 */

import { beforeAll, describe, expect, it } from 'vitest';

import { initI18n, i18n } from '@vitals/i18n';

import { SHELL_NS, registerShellStrings } from '../shell/strings';
import {
  createSettingsSearch,
  searchSettings,
  settingsSearchEntries,
  type SettingsSearchEntry,
} from './search';

/** No result in these fixtures depends on its tab name. */
const noTabLabel = (): string => '';

function textOf(map: Record<string, string>) {
  return (key: string): string => map[key] ?? key;
}

beforeAll(async () => {
  await initI18n('en');
  registerShellStrings();
});

describe('settings search ranking', () => {
  it('puts the exact label match first', () => {
    // Mutation that breaks this: delete the `text === query` branch in
    // `matchText`. Both entries then score as word matches (equal rank and
    // position), the tie falls to declaration order, and the entry declared
    // first wins — so the exact match drops out of first place.
    const entries: SettingsSearchEntry[] = [
      { tab: 'general', labelKey: 'settings.fixture.wordStart' },
      { tab: 'notifications', labelKey: 'settings.fixture.exact' },
    ];
    const search = createSettingsSearch(entries);

    const results = search(
      'cpu',
      textOf({ 'settings.fixture.wordStart': 'Cpu load', 'settings.fixture.exact': 'cpu' }),
      noTabLabel,
    );

    expect(results[0]).toBe(entries[1]);
  });

  it('finds a mid-word match, but ranks a word-start match above it', () => {
    // Mutation that breaks this: make `matchText` return null unless the match
    // begins a word. "fresh" inside "Refreshing" is then lost entirely, so the
    // mid-word entry disappears and the first assertion fails.
    const entries: SettingsSearchEntry[] = [
      { tab: 'general', labelKey: 'settings.fixture.mid' },
      { tab: 'general', labelKey: 'settings.fixture.head' },
    ];
    const search = createSettingsSearch(entries);

    const results = search(
      'fresh',
      textOf({ 'settings.fixture.mid': 'Refreshing', 'settings.fixture.head': 'Fresh start' }),
      noTabLabel,
    );

    expect(results).toContain(entries[0]);
    expect(results[0]).toBe(entries[1]);
  });

  it('matches a label across diacritics, so sanatate finds Sănătate', () => {
    // Mutation that breaks this: drop the NFD + combining-mark strip in
    // `normalize`. The label stays "sănătate", the query stays "sanatate", and
    // nothing matches.
    const entries: SettingsSearchEntry[] = [
      { tab: 'general', labelKey: 'settings.fixture.health' },
    ];
    const search = createSettingsSearch(entries);

    const results = search(
      'sanatate',
      textOf({ 'settings.fixture.health': 'Sănătate' }),
      noTabLabel,
    );

    expect(results).toEqual(entries);
  });

  it('returns the declared order for an empty query, not an empty list', () => {
    // Mutation that breaks this: return `[]` (or run the matcher) when the
    // query is empty. The field would then show nothing until the user typed.
    const results = searchSettings('', (key) => key, noTabLabel);

    expect(results.length).toBeGreaterThan(0);
    expect(results.map((entry) => entry.labelKey)).toEqual(
      settingsSearchEntries.map((entry) => entry.labelKey),
    );
  });

  it('returns nothing for a query that matches nothing, not everything', () => {
    // Mutation that breaks this: return the whole index instead of the scored
    // subset when nothing scored.
    const results = searchSettings('zzzz-nothing-matches', (key) => key, noTabLabel);

    expect(results).toEqual([]);
  });

  it('breaks ties by tab order, so the list is stable between keystrokes', () => {
    // Mutation that breaks this: drop the `tabRank` term in the comparator.
    // The tie then falls to declaration order and the notifications entry,
    // declared first, comes back first.
    const entries: SettingsSearchEntry[] = [
      { tab: 'notifications', labelKey: 'settings.fixture.notifications' },
      { tab: 'general', labelKey: 'settings.fixture.general' },
    ];
    const search = createSettingsSearch(entries);

    const results = search(
      'memory',
      textOf({ 'settings.fixture.notifications': 'Memory', 'settings.fixture.general': 'Memory' }),
      noTabLabel,
    );

    expect(results[0]).toBe(entries[1]);
  });
});

describe('the declared index', () => {
  it('points only at shell strings that exist, so a typo cannot hide a result', () => {
    for (const entry of settingsSearchEntries) {
      expect(i18n.exists(entry.labelKey, { ns: SHELL_NS }), entry.labelKey).toBe(true);
      if (entry.hintKey !== undefined) {
        expect(i18n.exists(entry.hintKey, { ns: SHELL_NS }), entry.hintKey).toBe(true);
      }
    }
  });
});
