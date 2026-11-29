/**
 * A mount budget for the settings dialog.
 *
 * The dialog is the screen the owner asked to keep fast, and "it feels fast"
 * is not a measurement. Nothing else in the suite times it: the behaviour
 * tests assert that the tabs and panels render, and would stay green if the
 * dialog started doing an order of magnitude more work on open. This file puts
 * a number on that work, so a regression is caught by the suite rather than by
 * a person noticing a pause.
 *
 * What is measured is the **open-then-close cycle** of the real component —
 * `SettingsDialog` mounted open inside the same `ThemeProvider` the shell uses,
 * then unmounted, the way `AppShell` itself mounts and dismisses it. That
 * synchronous render+commit is the reproducible part of opening the dialog; it
 * is deliberately not a DOM-to-pixels paint (see
 * `docs/performance/settings-2026-11-29.md` for what this cannot see).
 *
 * The headline number is the **median** of the measured cycles. A mean is
 * dragged around by one cycle that collided with another agent's build on this
 * shared machine; the median ignores that outlier while still rising when every
 * cycle gets slower, which is what a real regression does.
 *
 * This is a `.ts`, not a `.tsx`, and the toolchain only parses JSX in a `.tsx`,
 * so the harness is built with `createElement`. Renaming the file would break
 * the command the budget is documented to run under.
 */

import { render } from '@testing-library/react';
import { createElement, useState } from 'react';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { initI18n, i18n } from '@vitals/i18n';

import { registerShellStrings } from '../shell/strings';
import { ThemeProvider } from '../theme/ThemeProvider';
import type { SettingsBackend } from './persistence';
import { SettingsDialog } from './SettingsDialog';
import { resetSettingsForTests, setSettingsBackend, useSettings } from './store';

/**
 * Cycles discarded before measurement.
 *
 * More than one, because the first cycle also pays for the first translation
 * lookup and the first portal mount, and a cold cycle is faster in some runs
 * and slower in others — neither belongs in the steady-state figure.
 */
const WARMUP_CYCLES = 5;

/**
 * Measured cycles, after the warm-up.
 *
 * Thirty rather than the fifteen the budget asks for: the synchronous render
 * of a whole dialog is noisy on a machine shared with other agents' builds, and
 * a larger sample is what makes the median stable enough to assert on. Each
 * cycle is a fraction of a second, so thirty costs nothing that shows up in the
 * suite's wall time.
 */
const MEASURED_CYCLES = 30;

/**
 * The ceiling, in milliseconds, for the median cycle.
 *
 * Set from a real measurement, never guessed — see
 * `docs/performance/settings-2026-11-29.md` for the run that produced this
 * number and the headroom it leaves. The heavy half of a cycle is the mount
 * (the unmount is a couple of milliseconds), so a regression that makes the
 * dialog open materially slower raises this figure. The measured median on the
 * development machine is 74-116 ms depending on how many other agents are
 * building at the time, so this is roughly 2-3x. It is deliberately generous:
 * a budget tight enough to catch a 2x regression would sit inside that load
 * spread and flake, and a budget that flakes gets muted, which is worse than
 * none. It guards the order-of-magnitude regression — the accidental O(n^2)
 * or the panel quietly mounted ten times — which is the failure a person would
 * actually see.
 */
const SETTINGS_OPEN_BUDGET_MS = 250;

/** An in-memory backend, so the dialog hydrates without a Tauri host. */
function memoryBackend(): SettingsBackend {
  return {
    load: () => Promise.resolve(undefined),
    save: () => Promise.resolve(),
  };
}

/**
 * Mirrors how the shell mounts it: the theme change must reach the provider.
 *
 * `createElement` rather than JSX because this test is a `.ts` — see the file
 * header.
 */
function Harness(): ReturnType<typeof createElement> {
  const settings = useSettings((state) => state.settings);
  const setTheme = useSettings((state) => state.setTheme);
  const [open, setOpen] = useState(true);

  // `children` inside the props object rather than as a third argument:
  // `ThemeProvider` declares it as a required member, so the two-argument
  // overload is the one that type-checks here.
  return createElement(ThemeProvider, {
    initial: settings.theme,
    onChange: setTheme,
    children: createElement(SettingsDialog, { open, onOpenChange: setOpen, version: '1.2.3' }),
  });
}

/** One open-then-close cycle, timed end to end. */
function timeOpenClose(): { mount: number; unmount: number; total: number } {
  const started = performance.now();
  const view = render(createElement(Harness));
  const mounted = performance.now();
  view.unmount();
  const unmounted = performance.now();
  return { mount: mounted - started, unmount: unmounted - mounted, total: unmounted - started };
}

/**
 * Middle value of a set of timings.
 *
 * Guards the empty and even-length cases explicitly rather than indexing the
 * array with a `!`: `noUncheckedIndexedAccess` is on, and a budget that
 * silently read `NaN` would fail every run for the wrong reason.
 */
function medianOf(values: readonly number[]): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const lower = sorted[middle] ?? Number.NaN;
  if (sorted.length % 2 === 1) return lower;
  const upper = sorted[middle - 1] ?? Number.NaN;
  return (lower + upper) / 2;
}

/**
 * Prints a measurement line unconditionally.
 *
 * Vitest's default reporter swallows `console.log` from a **passing** test,
 * and a budget whose number is only visible when it fails cannot be tuned or
 * trusted. `process.stdout.write` is not intercepted, so the median, the
 * range and the threshold reach a CI log on every green run too.
 */
function report(line: string): void {
  process.stdout.write(`${line}\n`);
}

beforeAll(async () => {
  await initI18n();
  registerShellStrings();
});

beforeEach(async () => {
  await i18n.changeLanguage('en');
  resetSettingsForTests();
  setSettingsBackend(memoryBackend());
});

describe('settings dialog open budget', () => {
  it('opens and closes well inside the mount budget, and prints the median', () => {
    // Discarded: a cold cycle pays for module-level laziness the steady state
    // does not, and a budget that included it would flake on a cold run.
    for (let warmup = 0; warmup < WARMUP_CYCLES; warmup += 1) {
      render(createElement(Harness)).unmount();
    }

    const totals: number[] = [];
    const mounts: number[] = [];
    for (let cycle = 0; cycle < MEASURED_CYCLES; cycle += 1) {
      const sample = timeOpenClose();
      totals.push(sample.total);
      mounts.push(sample.mount);
    }

    const median = medianOf(totals);
    const fastest = Math.min(...totals);
    const slowest = Math.max(...totals);

    report(
      `[settings-open-budget] median ${median.toFixed(2)} ms ` +
        `(min ${fastest.toFixed(2)}, max ${slowest.toFixed(2)}, ${MEASURED_CYCLES} cycles) ` +
        `- budget ${SETTINGS_OPEN_BUDGET_MS.toFixed(2)} ms`,
    );
    // Where the time goes, so a future change in the ratio is visible: the
    // mount dominates, the unmount is a couple of milliseconds.
    report(`[settings-open-budget] mount median ${medianOf(mounts).toFixed(2)} ms`);

    expect(median).toBeLessThan(SETTINGS_OPEN_BUDGET_MS);
  });
});
