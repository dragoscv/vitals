/**
 * The settings search index.
 *
 * Pure by design: no React, no i18next. The text to match arrives through a
 * `translate` function, so the whole ranking — including the diacritic folding
 * a Romanian user needs — is exercised against plain strings in a unit test and
 * behaves identically against the real bundle.
 *
 * The index is a declared array, not a scrape of the rendered DOM. Radix Tabs
 * mounts one panel at a time, so a scrape would make every setting that is not
 * on the active tab unsearchable — exactly the ones a search is for.
 */

/**
 * Every settings tab, in the order the dialog shows them.
 *
 * The dialog reads this too, so the tab strip and the search cannot disagree
 * about which tabs exist or what order they are in.
 */
export const SETTINGS_TABS = [
  'general',
  'appearance',
  'sampling',
  'notifications',
  'watchdog',
  'remote',
  'accounts',
  'prerequisites',
  'privacy',
  'about',
] as const;

export type SettingsTabId = (typeof SETTINGS_TABS)[number];

/** A shell translation key under `settings.`, never the text itself. */
export type SettingsStringKey = `settings.${string}`;

export interface SettingsSearchEntry {
  readonly tab: SettingsTabId;
  readonly labelKey: SettingsStringKey;
  readonly hintKey?: SettingsStringKey;
}

/**
 * One entry per setting a person would search for.
 *
 * Every key is already defined in `shell/strings.ts`; nothing here is invented.
 * Settings whose text still lives in `@vitals/i18n` — Appearance, Privacy,
 * About — are deliberately absent: listing them would mean guessing keys, and
 * those tabs are still reachable by their name through the tab label match.
 */
export const settingsSearchEntries: readonly SettingsSearchEntry[] = [
  {
    tab: 'general',
    labelKey: 'settings.general.startWithWindows',
    hintKey: 'settings.general.startWithWindowsHint',
  },
  { tab: 'general', labelKey: 'settings.general.startMinimised' },
  {
    tab: 'general',
    labelKey: 'settings.general.closeToTray',
    hintKey: 'settings.general.closeToTrayHint',
  },
  {
    tab: 'general',
    labelKey: 'settings.general.trayMetric',
    hintKey: 'settings.general.trayMetricHint',
  },
  {
    tab: 'general',
    labelKey: 'settings.general.taskbarLoad',
    hintKey: 'settings.general.taskbarLoadHint',
  },
  {
    tab: 'general',
    labelKey: 'settings.general.hudVisible',
    hintKey: 'settings.general.hudVisibleHint',
  },
  {
    tab: 'general',
    labelKey: 'settings.general.confirmEndTask',
    hintKey: 'settings.general.confirmEndTaskHint',
  },
  {
    tab: 'general',
    labelKey: 'settings.general.replaceTaskManager',
    hintKey: 'settings.general.replaceTaskManagerHint',
  },
  {
    tab: 'general',
    labelKey: 'settings.general.openTaskManager',
    hintKey: 'settings.general.openTaskManagerHint',
  },
  { tab: 'general', labelKey: 'settings.general.quit', hintKey: 'settings.general.quitHint' },

  { tab: 'sampling', labelKey: 'settings.sampling.rateFast' },
  { tab: 'sampling', labelKey: 'settings.sampling.rateNormal' },
  { tab: 'sampling', labelKey: 'settings.sampling.rateSlow' },

  {
    tab: 'notifications',
    labelKey: 'settings.notifications.enable',
    hintKey: 'settings.notifications.enableHint',
  },
  { tab: 'notifications', labelKey: 'settings.notifications.highCpu' },
  { tab: 'notifications', labelKey: 'settings.notifications.highMemory' },
  { tab: 'notifications', labelKey: 'settings.notifications.thermal' },
  {
    tab: 'notifications',
    labelKey: 'settings.notifications.rules',
    hintKey: 'settings.notifications.rulesHint',
  },
  {
    tab: 'notifications',
    labelKey: 'settings.notifications.channels',
    hintKey: 'settings.notifications.channelsHint',
  },

  {
    tab: 'watchdog',
    labelKey: 'settings.watchdog.enable',
    hintKey: 'settings.watchdog.enableHint',
  },
  { tab: 'watchdog', labelKey: 'settings.watchdog.sensitivity' },
  { tab: 'watchdog', labelKey: 'settings.watchdog.sound', hintKey: 'settings.watchdog.soundHint' },
  { tab: 'watchdog', labelKey: 'settings.watchdog.volume' },

  { tab: 'remote', labelKey: 'settings.remote.enable', hintKey: 'settings.remote.enableHint' },
  {
    tab: 'remote',
    labelKey: 'settings.remote.interface',
    hintKey: 'settings.remote.interfaceHint',
  },
  { tab: 'remote', labelKey: 'settings.remote.deviceName' },
  {
    tab: 'remote',
    labelKey: 'settings.remote.allowControl',
    hintKey: 'settings.remote.allowControlHint',
  },
  { tab: 'remote', labelKey: 'settings.mqtt.enable', hintKey: 'settings.mqtt.enableHint' },
  { tab: 'remote', labelKey: 'settings.mqtt.address', hintKey: 'settings.mqtt.addressHint' },
  { tab: 'remote', labelKey: 'settings.mqtt.username', hintKey: 'settings.mqtt.usernameHint' },
  { tab: 'remote', labelKey: 'settings.mqtt.password', hintKey: 'settings.mqtt.passwordHint' },

  {
    tab: 'accounts',
    labelKey: 'settings.accounts.codwen',
    hintKey: 'settings.accounts.codwenBlurb',
  },
  { tab: 'accounts', labelKey: 'settings.accounts.vatra', hintKey: 'settings.accounts.vatraBlurb' },

  {
    tab: 'prerequisites',
    labelKey: 'settings.prereq.item.agentq.name',
    hintKey: 'settings.prereq.item.agentq.blurb',
  },
  {
    tab: 'prerequisites',
    labelKey: 'settings.prereq.item.codwen.name',
    hintKey: 'settings.prereq.item.codwen.blurb',
  },
  {
    tab: 'prerequisites',
    labelKey: 'settings.prereq.item.vatra.name',
    hintKey: 'settings.prereq.item.vatra.blurb',
  },
  {
    tab: 'prerequisites',
    labelKey: 'settings.prereq.item.git.name',
    hintKey: 'settings.prereq.item.git.blurb',
  },
  {
    tab: 'prerequisites',
    labelKey: 'settings.prereq.item.node.name',
    hintKey: 'settings.prereq.item.node.blurb',
  },
  {
    tab: 'prerequisites',
    labelKey: 'settings.prereq.item.powershell.name',
    hintKey: 'settings.prereq.item.powershell.blurb',
  },
  {
    tab: 'prerequisites',
    labelKey: 'settings.prereq.item.uv.name',
    hintKey: 'settings.prereq.item.uv.blurb',
  },
  {
    tab: 'prerequisites',
    labelKey: 'settings.prereq.item.sevenzip.name',
    hintKey: 'settings.prereq.item.sevenzip.blurb',
  },
];

// The combining marks NFD leaves behind. Stripping them is what turns `ă`/`ș`/
// `ț`/`î`/`â` into `a`/`s`/`t`/`i`/`a`, so a Romanian user can type `sanatate`
// and reach `Sănătate` without a keyboard layout that produces the diaeresis.
const COMBINING_MARKS = /[\u0300-\u036f]/g;

/** Case- and diacritic-insensitive form used for every comparison. */
export function normalize(text: string): string {
  return text.normalize('NFD').replace(COMBINING_MARKS, '').toLowerCase();
}

export type TranslateSetting = (key: string) => string;
export type TranslateTab = (tab: SettingsTabId) => string;

// Match quality, then the field it was found in. Rank is `field * 10 + quality`
// so that ANY label match (≥ 31) outranks ANY hint match (≤ 23): a setting
// whose own label contains the query is what the person meant, whatever the
// prose around it says.
const QUALITY = { exact: 3, word: 2, substring: 1 } as const;
const FIELD = { label: 3, hint: 2, tab: 1 } as const;

interface Match {
  readonly quality: number;
  readonly position: number;
}

interface ScoredEntry {
  readonly entry: SettingsSearchEntry;
  readonly rank: number;
  readonly position: number;
  readonly order: number;
}

function isWordChar(char: string | undefined): boolean {
  return char !== undefined && /[\p{L}\p{N}]/u.test(char);
}

/** The best match for `query` inside `text`, or `null` when there is none. */
function matchText(text: string, query: string): Match | null {
  if (text === query) return { quality: QUALITY.exact, position: 0 };
  const first = text.indexOf(query);
  if (first < 0) return null;
  // Prefer the first occurrence that begins a word ("cpu" in "Cpu load") over
  // one buried inside a word ("cpu" in "Refreshing" is impossible, but "fresh"
  // in "Refreshing" is exactly the mid-word case this keeps a lower rank).
  for (let index = first; index >= 0; index = text.indexOf(query, index + 1)) {
    if (index === 0 || !isWordChar(text[index - 1])) {
      return { quality: QUALITY.word, position: index };
    }
  }
  return { quality: QUALITY.substring, position: first };
}

const tabRank = (tab: SettingsTabId): number => SETTINGS_TABS.indexOf(tab);

function scoreEntry(
  entry: SettingsSearchEntry,
  order: number,
  needle: string,
  translate: TranslateSetting,
  tabLabel: TranslateTab,
): ScoredEntry | null {
  const label = matchText(normalize(translate(entry.labelKey)), needle);
  if (label !== null) {
    return { entry, rank: FIELD.label * 10 + label.quality, position: label.position, order };
  }
  if (entry.hintKey !== undefined) {
    const hint = matchText(normalize(translate(entry.hintKey)), needle);
    if (hint !== null) {
      return { entry, rank: FIELD.hint * 10 + hint.quality, position: hint.position, order };
    }
  }
  const onTab = matchText(normalize(tabLabel(entry.tab)), needle);
  if (onTab !== null) {
    return { entry, rank: FIELD.tab * 10 + onTab.quality, position: onTab.position, order };
  }
  return null;
}

/**
 * Builds a filter-and-rank over a fixed list of entries.
 *
 * The input is the list; the output is a function taking a query and resolving
 * the two things the module cannot know — the translation of a key and the
 * display name of a tab. Keeping it a factory means the module stays pure and
 * the ranking can be tested without a browser or an i18n instance.
 */
export function createSettingsSearch(entries: readonly SettingsSearchEntry[]) {
  return function search(
    query: string,
    translate: TranslateSetting,
    tabLabel: TranslateTab,
  ): readonly SettingsSearchEntry[] {
    const needle = normalize(query.trim());
    // An empty query is not "no matches": it is "everything, untouched". The
    // declared order is the tab order, so opening the field shows a stable list.
    if (needle === '') return [...entries];

    const scored: ScoredEntry[] = [];
    for (const [order, entry] of entries.entries()) {
      const hit = scoreEntry(entry, order, needle, translate, tabLabel);
      if (hit !== null) scored.push(hit);
    }

    scored.sort(
      (a, b) =>
        b.rank - a.rank ||
        a.position - b.position ||
        // Tab order is the human's mental order; without it a tie would fall
        // back to declaration order, which changes the moment an entry moves.
        tabRank(a.entry.tab) - tabRank(b.entry.tab) ||
        a.order - b.order,
    );
    return scored.map((hit) => hit.entry);
  };
}

/** The search over the declared index. */
export const searchSettings = createSettingsSearch(settingsSearchEntries);
