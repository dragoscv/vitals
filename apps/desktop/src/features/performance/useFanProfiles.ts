/**
 * The saved profiles, the consents given to them, and the journal of both.
 *
 * Three keys of the shared settings file rather than one, because they have
 * three different lifetimes: a profile is a document, a consent is about one
 * exact version of it and is discarded when the numbers change, and the journal
 * outlives both. Folding them into one blob would mean a write to any of them
 * rewrites the others, and the journal is the one that must never be silently
 * rewritten.
 *
 * Same shape as `useFanLabels` — load once, hydrate, write back on a debounce,
 * report a failed write to the log rather than raise it — because a profile
 * that did not save is worth a line, not a broken page.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import { reportToLog } from '@/lib/logToFile';
import { createKeyedBackend, type KeyedBackend } from '@/settings/persistence';

import { appendEntry, parseJournal, type FanJournal, type FanJournalEntry } from './fanJournal';
import { profileDigest, type Acceptance, type FanProfile, type FanProfiles } from './fanProfile';
import { profileDocument, readProfileDocument } from './fanProfileFile';

/** One key of the shared settings file, alongside `widgets` and `fan-labels`. */
export const FAN_PROFILES_KEY = 'fan-profiles';
export const FAN_ACCEPTANCE_KEY = 'fan-acceptance';
export const FAN_JOURNAL_KEY = 'fan-journal';

/** The same interval the widget registry and the names use for their writes. */
const WRITE_DEBOUNCE_MS = 250;

/** One consent per profile: accepting a profile again replaces the old one. */
export type FanAcceptances = Readonly<Record<string, Acceptance>>;

export interface FanProfileController {
  readonly profiles: FanProfiles;
  readonly acceptances: FanAcceptances;
  readonly journal: FanJournal;
  /** False until everything stored has been read. */
  readonly hydrated: boolean;
  /** Inserts or replaces a profile, keyed by its id. */
  readonly save: (profile: FanProfile) => void;
  /** Drops a profile and any consent given to it. */
  readonly remove: (id: string) => void;
  /** Records that a person accepted this exact profile, and journals it. */
  readonly accept: (profile: FanProfile, by: string) => void;
  /** Appends to the journal. */
  readonly record: (entry: FanJournalEntry) => void;
}

export interface FanProfileOptions {
  readonly profilesBackend?: KeyedBackend;
  readonly acceptanceBackend?: KeyedBackend;
  readonly journalBackend?: KeyedBackend;
}

/** Defensive, like every reader of this file. */
export function parseAcceptances(value: unknown): FanAcceptances {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};

  const out: Record<string, Acceptance> = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue;
    const record = raw as Record<string, unknown>;
    const digest = record['digest'];
    const at = record['at'];
    const by = record['by'];
    if (typeof digest !== 'string' || typeof at !== 'number' || !Number.isFinite(at)) continue;
    out[key] = {
      profileId: typeof record['profileId'] === 'string' ? record['profileId'] : key,
      digest,
      at,
      by: typeof by === 'string' ? by : '',
    };
  }
  return out;
}

/** Reads the stored document, falling back to an empty list rather than throwing. */
function readStoredProfiles(value: unknown): FanProfiles {
  const result = readProfileDocument(value);
  return result.ok ? result.profiles : [];
}

export function useFanProfiles(options: FanProfileOptions = {}): FanProfileController {
  const profilesBackend = options.profilesBackend ?? createKeyedBackend(FAN_PROFILES_KEY);
  const acceptanceBackend = options.acceptanceBackend ?? createKeyedBackend(FAN_ACCEPTANCE_KEY);
  const journalBackend = options.journalBackend ?? createKeyedBackend(FAN_JOURNAL_KEY);

  const [profiles, setProfiles] = useState<FanProfiles>([]);
  const [acceptances, setAcceptances] = useState<FanAcceptances>({});
  const [journal, setJournal] = useState<FanJournal>([]);
  const [hydrated, setHydrated] = useState(false);

  // A caller may pass fresh objects on every render, so none of the backends
  // can be a dependency; the ref is stable and each effect reads it when it
  // needs it, exactly as `useFanLabels` does.
  const backends = useRef({ profilesBackend, acceptanceBackend, journalBackend });
  useEffect(() => {
    backends.current = { profilesBackend, acceptanceBackend, journalBackend };
  });

  useEffect(() => {
    let cancelled = false;
    const current = backends.current;

    void Promise.all([current.profilesBackend.load(), current.acceptanceBackend.load()])
      .then(([storedProfiles, storedAcceptances]) => {
        if (cancelled) return;
        setProfiles(readStoredProfiles(storedProfiles));
        setAcceptances(parseAcceptances(storedAcceptances));
      })
      .catch((error: unknown) => {
        reportToLog('warn', error, 'performance');
      });

    void current.journalBackend
      .load()
      .then((stored) => {
        if (!cancelled) setJournal(parseJournal(stored));
      })
      .catch((error: unknown) => {
        reportToLog('warn', error, 'performance');
      })
      .finally(() => {
        if (!cancelled) setHydrated(true);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // Before the first read lands this state is empty, and saving it would erase
  // the file it is about to be filled from.
  useEffect(() => {
    if (!hydrated) return;
    const current = backends.current;
    const timer = setTimeout(() => {
      void current.profilesBackend
        .save(profileDocument(profiles))
        .catch((error: unknown) => reportToLog('warn', error, 'performance'));
    }, WRITE_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [profiles, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    const current = backends.current;
    const timer = setTimeout(() => {
      void current.acceptanceBackend
        .save(acceptances)
        .catch((error: unknown) => reportToLog('warn', error, 'performance'));
    }, WRITE_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [acceptances, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    const current = backends.current;
    const timer = setTimeout(() => {
      void current.journalBackend
        .save(journal)
        .catch((error: unknown) => reportToLog('warn', error, 'performance'));
    }, WRITE_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [journal, hydrated]);

  const save = useCallback((profile: FanProfile) => {
    setProfiles((current) => {
      const index = current.findIndex((candidate) => candidate.id === profile.id);
      if (index === -1) return [...current, profile];
      const next = [...current];
      next[index] = profile;
      return next;
    });
  }, []);

  const remove = useCallback((id: string) => {
    setProfiles((current) => current.filter((candidate) => candidate.id !== id));
    setAcceptances((current) => {
      const next = { ...current };
      delete next[id];
      return next;
    });
  }, []);

  const record = useCallback((entry: FanJournalEntry) => {
    setJournal((current) => appendEntry(current, entry));
  }, []);

  const accept = useCallback((profile: FanProfile, by: string) => {
    setAcceptances((current) => ({
      ...current,
      [profile.id]: {
        profileId: profile.id,
        digest: profileDigest(profile),
        at: Date.now(),
        by,
      },
    }));
    setJournal((current) =>
      appendEntry(current, {
        at: Date.now(),
        kind: 'accepted',
        profileId: profile.id,
        profileName: profile.name,
        digest: profileDigest(profile),
        detail: by,
      }),
    );
  }, []);

  return { profiles, acceptances, journal, hydrated, save, remove, accept, record };
}
