/**
 * The first-run wizard's gate: the always-mounted part that decides whether
 * the tour is on screen.
 *
 * Split from the wizard itself for two reasons. It keeps the wizard's chunk —
 * and with it `usePrerequisites`, the catalogue and the manifest reader — out
 * of the first paint, since it is fetched only on the run that opens the tour.
 * And it keeps the decision (a durable flag) away from the measurement (three
 * probes), so the machinery that only matters while the tour is open never
 * mounts on the launches after the first.
 *
 * There is no separate “open” state: the tour is open exactly when the settings
 * are hydrated and the seen flag is unset. One source of truth means reopening
 * it from Settings is the same act as not having seen it yet — clear the flag —
 * rather than a second path that could disagree with the first.
 */

import { useEffect, useState, type ComponentType } from 'react';
import { createPortal } from 'react-dom';

import { reportToLog } from '../lib/logToFile';
import { useSettings } from '../settings/store';
import type { OnboardingWizardProps } from './OnboardingWizard';

/**
 * The wizard's chunk, loaded and its strings registered exactly once, however
 * many times this is called.
 *
 * Hand-rolled rather than `lazy`: the panel is a portal, and a `Suspense`
 * boundary inside one did not recover from its first suspension — the fallback
 * stayed up and the tour never appeared. An effect that awaits the module and
 * then stores the component has no such subtlety, and it keeps the ordering
 * that matters explicit — the strings are in place before the first render, so
 * not one frame shows a raw key path.
 *
 * A failed load is not cached; the next attempt retries.
 */
let wizardChunk: Promise<ComponentType<OnboardingWizardProps>> | null = null;
function loadWizard(): Promise<ComponentType<OnboardingWizardProps>> {
  wizardChunk ??= (async () => {
    const strings = await import('./strings');
    strings.registerOnboardingStrings();
    const module = await import('./OnboardingWizard');
    return module.OnboardingWizard;
  })().catch((error: unknown) => {
    wizardChunk = null;
    throw error;
  });
  return wizardChunk;
}

export function FirstRunWizardGate(): React.JSX.Element | null {
  const hydrated = useSettings((state) => state.hydrated);
  const seen = useSettings((state) => state.settings.onboardingSeen);
  // Nothing until hydration: showing the tour and then removing it for someone
  // who saw it long ago would be a flash on every launch.
  const due = hydrated && !seen;
  const [Wizard, setWizard] = useState<ComponentType<OnboardingWizardProps> | null>(null);

  useEffect(() => {
    if (!due || Wizard !== null) return undefined;
    let live = true;
    void loadWizard()
      .then((component) => {
        if (live) setWizard(() => component);
      })
      .catch((error: unknown) => {
        // A chunk that fails to load leaves the tour unshown, which costs the
        // user nothing — the window is unaffected and the next launch retries.
        // Logged rather than swallowed, because a chunk that never loads is a
        // broken build worth seeing.
        reportToLog('error', error, 'onboarding');
      });
    return () => {
      live = false;
    };
  }, [due, Wizard]);

  if (!due || Wizard === null) return null;

  // Portalled to the body so the panel's `position: fixed` is never at the
  // mercy of a transformed ancestor — the route fade animates with a
  // `transform`, and a fixed element inside one would move with it.
  return createPortal(<Wizard />, document.body);
}
