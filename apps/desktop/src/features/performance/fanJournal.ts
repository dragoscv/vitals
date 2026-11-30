/**
 * What was done to the fans, in order, for good.
 *
 * # Why a journal for a feature that mostly reads
 *
 * Writing a duty is the first irreversible thing this app can do to a person's
 * hardware, and the failure that matters most is not "the value was wrong" but
 * "nobody can say what was written, when, or against which consent". The
 * acceptance gate answers *may this be applied*; this file answers *what
 * happened*, which is the question asked afterwards — after a fan went quiet,
 * after a machine restarted, after a profile was edited by someone else.
 *
 * Entries are appended, never rewritten, and carry the digest they were applied
 * against: a profile edited after the fact cannot make the history disagree
 * with itself. The list is capped rather than unbounded, because it lives in a
 * settings file and a file that grows forever is a file nobody opens.
 */

/** A page-sized number of entries: months of use, small enough to read. */
export const JOURNAL_CAP = 200;

export type JournalKind =
  /** A person agreed to one exact set of numbers. */
  | 'accepted'
  /** Profiles arrived from a file someone was given. */
  | 'imported'
  /** The numbers reached the hardware. */
  | 'applied'
  /** An apply was refused before it reached the hardware. */
  | 'blocked'
  /** Previously written values were put back. */
  | 'reverted';

export interface FanJournalEntry {
  readonly at: number;
  readonly kind: JournalKind;
  readonly profileId: string;
  readonly profileName: string;
  /** The digest the action was taken against, so the entry can be checked. */
  readonly digest: string;
  /**
   * A stable code the page translates, never a sentence.
   *
   * Storing prose here would freeze one language into the file; a code lets the
   * same history read correctly in Romanian and in English.
   */
  readonly detail: string;
}

export type FanJournal = readonly FanJournalEntry[];

/** Appends an entry, keeping only the newest [`JOURNAL_CAP`]. */
export function appendEntry(journal: FanJournal, entry: FanJournalEntry): FanJournal {
  const next = [...journal, entry];
  return next.length > JOURNAL_CAP ? next.slice(next.length - JOURNAL_CAP) : next;
}

const KINDS: readonly JournalKind[] = ['accepted', 'imported', 'applied', 'blocked', 'reverted'];

const isEntry = (value: unknown): value is FanJournalEntry => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record['at'] === 'number' &&
    Number.isFinite(record['at']) &&
    typeof record['kind'] === 'string' &&
    KINDS.includes(record['kind'] as JournalKind) &&
    typeof record['profileId'] === 'string' &&
    typeof record['profileName'] === 'string' &&
    typeof record['digest'] === 'string' &&
    typeof record['detail'] === 'string'
  );
};

/**
 * Defensive, like every reader of this file.
 *
 * A journal written by a previous version, or edited by hand, must not be able
 * to stop the page from opening — and a half-read entry is dropped rather than
 * repaired, because a repaired history is a wrong history.
 */
export function parseJournal(value: unknown): FanJournal {
  if (!Array.isArray(value)) return [];
  const entries: FanJournalEntry[] = [];
  for (const raw of value) {
    if (isEntry(raw)) {
      entries.push({
        at: raw.at,
        kind: raw.kind,
        profileId: raw.profileId,
        profileName: raw.profileName,
        digest: raw.digest,
        detail: raw.detail,
      });
    }
  }
  return entries;
}

/** The most recent entry about a profile, for the page to show beside it. */
export function latestFor(journal: FanJournal, profileId: string): FanJournalEntry | undefined {
  for (let i = journal.length - 1; i >= 0; i -= 1) {
    const entry = journal[i];
    if (entry?.profileId === profileId) return entry;
  }
  return undefined;
}

/** Newest first, for display. */
export function newestFirst(journal: FanJournal): FanJournalEntry[] {
  return [...journal].reverse();
}
