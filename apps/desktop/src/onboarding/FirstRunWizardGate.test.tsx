/**
 * The first-run wizard's gate.
 *
 * The two guarantees that make it a first-run *once* rather than a permanent
 * fixture: it opens when the flag is unset and stays shut when it is set, and
 * closing it records the flag while handing the keyboard back to the window
 * behind it. The second is the one a mutation catches — drop the flag write
 * from the close handler and the tour returns on the next launch, which is why
 * the assertion is on the stored value and not only on the panel disappearing.
 */

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';

import { initI18n } from '@vitals/i18n';

import type { SettingsBackend } from '../settings/persistence';
import { resetSettingsForTests, setSettingsBackend, useSettings } from '../settings/store';
import { registerShellStrings } from '../shell/strings';
import { FirstRunWizardGate } from './FirstRunWizardGate';
import { registerOnboardingStrings } from './strings';

/** An in-memory backend, so the gate hydrates without a Tauri host. */
function memoryBackend(seed: unknown) {
  let stored = seed;
  const backend: SettingsBackend = {
    load: () => Promise.resolve(stored),
    save: (value) => {
      stored = value;
      return Promise.resolve();
    },
  };
  return { backend, read: () => stored };
}

beforeEach(async () => {
  await initI18n('en');
  registerShellStrings();
  // The tour is a `region`, and a region with no accessible name is not
  // exposed as a landmark at all — so without this the panel is on screen and
  // no role lookup can see it.
  registerOnboardingStrings();
  resetSettingsForTests();
});

describe('FirstRunWizardGate', () => {
  it('opens when the flag is unset and stays shut when it is set', async () => {
    setSettingsBackend(memoryBackend({ onboardingSeen: false }).backend);
    await useSettings.getState().hydrate();
    const first = render(<FirstRunWizardGate />);
    // Five seconds, not the one this started with. The gate renders nothing at
    // all until the settings store has hydrated and the i18n bundles are in,
    // and on a machine running other builds that took longer than the default
    // second — the same effect the e2e config documents for a cold transform
    // ("took over 5 s" at 85-100 % CPU). A timeout there reads as "the tour
    // never opened", which is a different and much worse claim.
    expect(await screen.findByRole('region', undefined, { timeout: 5_000 })).toBeTruthy();
    first.unmount();

    setSettingsBackend(memoryBackend({ onboardingSeen: true }).backend);
    await useSettings.getState().hydrate();
    render(<FirstRunWizardGate />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByRole('region')).toBeNull();
  });

  it('records the flag on close and hands focus back to the window', async () => {
    // Start already seen, so the gate is shut and the dashboard button can
    // take focus first — that is the focus the tour must give back.
    setSettingsBackend(memoryBackend({ onboardingSeen: true }).backend);
    await useSettings.getState().hydrate();
    render(
      <>
        <button type="button">Dashboard</button>
        <FirstRunWizardGate />
      </>,
    );
    const anchor = screen.getByRole('button', { name: 'Dashboard' });
    anchor.focus();

    act(() => {
      useSettings.getState().markOnboardingSeen(false);
    });
    const tour = await screen.findByRole('region', undefined, { timeout: 5_000 });

    fireEvent.click(within(tour).getByRole('button', { name: 'Close the welcome tour' }));

    await waitFor(() => {
      expect(screen.queryByRole('region')).toBeNull();
    });
    // The flag moved, which is what keeps it from opening again next launch.
    expect(useSettings.getState().settings.onboardingSeen).toBe(true);
    // And the window keeps the keyboard.
    expect(document.activeElement).toBe(anchor);
  });
});
