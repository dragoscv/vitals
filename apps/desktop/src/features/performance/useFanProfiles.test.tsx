/**
 * The store's guarantees: it reads before it writes, a consent survives an
 * unrelated edit and does not survive a change to the numbers, and removing a
 * profile removes the consent given to it.
 */

import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { KeyedBackend } from '@/settings/persistence';

import { acceptanceCovers, createProfile, withCurve, type FanProfile } from './fanProfile';
import { profileDocument } from './fanProfileFile';
import { useFanProfiles } from './useFanProfiles';

/** A backend that answers with `stored` and records every write. */
function memoryBackend(stored: unknown) {
  const saved: unknown[] = [];
  const backend: KeyedBackend = {
    load: () => Promise.resolve(stored),
    save: (value) => {
      saved.push(value);
      return Promise.resolve();
    },
  };
  return { backend, saved };
}

const sample = (): FanProfile =>
  createProfile('p1', 'Quiet', { 'CPU Fan': { points: [{ celsius: 40, percent: 30 }] } }, 1);

function render(profiles: FanProfile[] = []) {
  const store = memoryBackend(profileDocument(profiles));
  const acceptance = memoryBackend(undefined);
  const journal = memoryBackend(undefined);
  const hook = renderHook(() =>
    useFanProfiles({
      profilesBackend: store.backend,
      acceptanceBackend: acceptance.backend,
      journalBackend: journal.backend,
    }),
  );
  return { ...hook, store, acceptance, journal };
}

describe('reading before writing', () => {
  it('loads the stored profiles and reports itself hydrated', async () => {
    const { result } = render([sample()]);

    expect(result.current.profiles).toEqual([]);
    await waitFor(() => {
      expect(result.current.hydrated).toBe(true);
    });
    expect(result.current.profiles).toEqual([sample()]);
  });
});

describe('consent is stored against the numbers', () => {
  it('records a consent whose digest matches the profile it was given for', async () => {
    const { result } = render();
    await waitFor(() => {
      expect(result.current.hydrated).toBe(true);
    });

    act(() => {
      result.current.accept(sample(), 'owner');
    });

    const consent = result.current.acceptances['p1'];
    expect(consent).toBeDefined();
    expect(acceptanceCovers(consent ?? null, sample())).toBe(true);
    expect(result.current.journal.map((entry) => entry.kind)).toEqual(['accepted']);
  });

  it('stops covering the profile once a duty in it changes, without forgetting the person agreed', async () => {
    const { result } = render();
    await waitFor(() => {
      expect(result.current.hydrated).toBe(true);
    });
    act(() => {
      result.current.accept(sample(), 'owner');
    });

    const edited = withCurve(sample(), 'CPU Fan', { points: [{ celsius: 40, percent: 90 }] });
    expect(acceptanceCovers(result.current.acceptances['p1'] ?? null, edited)).toBe(false);
    expect(result.current.acceptances['p1']?.by).toBe('owner');
  });
});

describe('saving and removing', () => {
  it('replaces a profile with the same identifier rather than adding a second', async () => {
    const { result } = render();
    await waitFor(() => {
      expect(result.current.hydrated).toBe(true);
    });

    act(() => {
      result.current.save(sample());
      result.current.save({ ...sample(), name: 'Updated' });
    });

    expect(result.current.profiles).toHaveLength(1);
    expect(result.current.profiles[0]?.name).toBe('Updated');
  });

  it('takes the consent away with the profile it belonged to', async () => {
    const { result } = render([sample()]);
    await waitFor(() => {
      expect(result.current.hydrated).toBe(true);
    });
    act(() => {
      result.current.accept(sample(), 'owner');
    });
    expect(result.current.acceptances['p1']).toBeDefined();

    act(() => {
      result.current.remove('p1');
    });

    expect(result.current.profiles).toEqual([]);
    expect(result.current.acceptances['p1']).toBeUndefined();
  });

  it('writes the stored document once hydrated', async () => {
    const { result, store } = render([sample()]);
    await waitFor(() => {
      expect(result.current.hydrated).toBe(true);
    });

    act(() => {
      result.current.save(sample());
    });

    await waitFor(() => {
      expect(store.saved.length).toBeGreaterThan(0);
    });
  });
});
