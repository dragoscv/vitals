/**
 * The Prerequisites tab's behaviour.
 *
 * The guarantee under test is the one the tab exists for: pressing Install must
 * not install anything until it has been confirmed, and while it runs the row
 * must say so — a disabled button and a live progress bar — rather than looking
 * like a button somebody forgot to press. The last case pins the morph at the
 * end, because an install that finishes silently reads as an install that did
 * nothing.
 *
 * Two runs of the newer behaviour are pinned too. "Install everything missing"
 * must go one at a time and in catalogue order — a second `winget` starting
 * before the first ends fights over the same lock — and stopping must let the
 * item in flight finish without starting the next. "Start" must be offered only
 * where the catalogue names an executable, and must give up on a program that
 * never answers its port rather than spinning for ever.
 */

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { i18n, initI18n } from '@vitals/i18n';

import { registerShellStrings, SHELL_NS } from '../../shell/strings';
import type { Prerequisite } from './catalogue';
import { PrerequisitesPanel } from './PrerequisitesPanel';
import {
  START_POLL_ATTEMPTS,
  START_POLL_INTERVAL_MS,
  type InstallProgress,
  type PrereqHost,
} from './usePrerequisites';

type Payload = InstallProgress & { appId: string };

interface Harness {
  readonly host: PrereqHost;
  readonly install: ReturnType<typeof vi.fn>;
  readonly launch: ReturnType<typeof vi.fn>;
  /** Makes these ports answer from now on. */
  reachable(...ports: number[]): void;
  /** Pushes one progress payload as the Rust side would. */
  emit(payload: Payload): Promise<void>;
}

function app(name: string) {
  return {
    keyName: name,
    name,
    publisher: null,
    version: '1.0',
    installDate: null,
    installLocation: null,
    estimatedSize: null,
    uninstallString: null,
    quietUninstallString: null,
    isMsi: false,
    perUser: false,
    source: 'machineNative' as const,
  };
}

function harness(installed: readonly string[] = []): Harness {
  let handler: ((payload: Payload) => void) | null = null;
  const answering = new Set<number>();
  const install = vi.fn((_appId: string, _packageId: string) => Promise.resolve());
  const launch = vi.fn((_appId: string, _executable: string) => Promise.resolve());
  const host: PrereqHost = {
    installed: () => Promise.resolve(installed.map(app)),
    paths: (paths) => Promise.resolve(paths.map((path) => ({ path, exists: false }))),
    ports: (ports) =>
      Promise.resolve(ports.map((port) => ({ port, reachable: answering.has(port) }))),
    install,
    launch,
    onProgress: (h) => {
      handler = h;
      return Promise.resolve(() => {
        handler = null;
      });
    },
  };
  return {
    host,
    install,
    launch,
    reachable(...ports) {
      for (const port of ports) answering.add(port);
    },
    async emit(payload) {
      await act(async () => {
        handler?.(payload);
      });
    },
  };
}

/**
 * A catalogue entry with the executable field the real one does not declare
 * yet. Typed as the intersection so the literal is legal here while the hook
 * still reads the field defensively.
 */
type TestEntry = Prerequisite & { readonly executable?: string };

const GIT: TestEntry = {
  id: 'git',
  group: 'tooling',
  detection: { names: ['Git'] },
  install: { kind: 'winget', packageId: 'Git.Git' },
};

const UV: TestEntry = {
  id: 'uv',
  group: 'tooling',
  detection: { names: ['uv'] },
  install: { kind: 'winget', packageId: 'astral-sh.uv' },
};

/** git and uv are missing and installable; agentq publishes no package; node is
 *  already present. The batch must install exactly git and uv. */
const SKIP_CATALOGUE: readonly TestEntry[] = [
  GIT,
  {
    id: 'agentq',
    group: 'tooling',
    detection: { paths: ['~/.copilot/bin/agentq.ps1'] },
    install: { kind: 'notPublished' },
  },
  {
    id: 'node',
    group: 'tooling',
    detection: { names: ['Node.js'] },
    install: { kind: 'winget', packageId: 'OpenJS.NodeJS.LTS' },
  },
  UV,
];

/** Two installable misses, in this order, for the ordering and stop tests. */
const ORDER_CATALOGUE: readonly TestEntry[] = [GIT, UV];

/** An installed program that asks a port question and names an executable, so
 *  its Start action can be exercised. */
const START_CATALOGUE: readonly TestEntry[] = [
  {
    id: 'vatra',
    group: 'account',
    detection: { names: ['Vatra'], ports: [7331] },
    install: { kind: 'notPublished' },
    executable: 'C:\\Vatra\\vatra.exe',
  },
];

/** The same program with no executable declared: no Start action at all. */
const NO_EXECUTABLE_CATALOGUE: readonly TestEntry[] = [
  {
    id: 'vatra',
    group: 'account',
    detection: { names: ['Vatra'], ports: [7331] },
    install: { kind: 'notPublished' },
  },
];

// The strings this feature adds belong in `shell/strings.ts`, which this change
// is not allowed to edit — the parent adds them. Registering the exact values
// handed over keeps the behaviour testable now, and the identical values win
// once they land in the real bundle.
const PENDING_STRINGS = {
  installAll: 'Install everything missing',
  installAllConfirm_one: 'Install {{count}} program?',
  installAllConfirm_other: 'Install {{count}} programs?',
  installAllStart: 'Install them',
  installAllRunning: 'Installing {{name}} ({{position}} of {{total}})',
  installAllStop: 'Stop',
  start: 'Start',
  starting: 'Starting {{name}}…',
  startFailed: 'It did not start.',
} as const;

beforeEach(async () => {
  await initI18n('en');
  registerShellStrings();
  i18n.addResourceBundle('en', SHELL_NS, { settings: { prereq: PENDING_STRINGS } }, true, true);
});

afterEach(() => {
  // The give-up test switches to fake timers; every later test must not inherit
  // them.
  vi.useRealTimers();
});

/** The row for one catalogue entry. Every assertion is scoped to it: five of
 *  the entries offer an Install button, so an unscoped query proves nothing. */
async function row(label: string): Promise<HTMLElement> {
  const rows = await screen.findAllByRole('listitem');
  const found = rows.find((li) => within(li).queryByText(new RegExp(`^${label}$`)) !== null);
  if (found === undefined) throw new Error(`no row for ${label}`);
  return found;
}

describe('PrerequisitesPanel', () => {
  it('asks before installing, and installs nothing when the question is declined', async () => {
    const h = harness();
    render(<PrerequisitesPanel host={h.host} />);

    const git = await row('Git');
    fireEvent.click(within(git).getByRole('button', { name: 'Install' }));

    expect(within(git).getByText('Install Git?')).toBeTruthy();
    expect(
      h.install,
      'a confirmation was skipped and something is being installed',
    ).not.toHaveBeenCalled();

    fireEvent.click(within(git).getByRole('button', { name: 'Cancel' }));
    expect(within(git).queryByText('Install Git?')).toBeNull();
    expect(h.install).not.toHaveBeenCalled();
  });

  it('installs the catalogue package id once confirmed, and refuses a second press while it runs', async () => {
    const h = harness();
    render(<PrerequisitesPanel host={h.host} />);

    const git = await row('Git');
    fireEvent.click(within(git).getByRole('button', { name: 'Install' }));
    fireEvent.click(within(git).getByRole('button', { name: 'Install now' }));

    await act(async () => {});
    expect(h.install).toHaveBeenCalledWith('git', 'Git.Git');

    // Still running: the progress stands in for the button, so there is nothing
    // left to press twice.
    expect(within(git).queryByRole('button', { name: 'Install' })).toBeNull();
    expect(within(git).getByRole('progressbar')).toBeTruthy();
  });

  it('reports progress in place and morphs to a finished state', async () => {
    const h = harness();
    render(<PrerequisitesPanel host={h.host} />);

    const git = await row('Git');
    fireEvent.click(within(git).getByRole('button', { name: 'Install' }));
    fireEvent.click(within(git).getByRole('button', { name: 'Install now' }));
    await act(async () => {});

    await h.emit({
      appId: 'git',
      line: 'Downloading',
      percent: 42,
      done: false,
      ok: null,
      error: null,
    });
    // The installer's own line, because a bar with no label cannot say what is
    // taking the time.
    expect(within(git).getByText('Downloading')).toBeTruthy();
    expect(within(git).getByRole('progressbar').getAttribute('aria-valuenow')).toBe('42');

    await h.emit({ appId: 'git', line: null, percent: null, done: true, ok: true, error: null });
    expect(within(git).getByText('Installed')).toBeTruthy();
    expect(within(git).queryByRole('progressbar')).toBeNull();
  });

  it('offers a retry with the installer’s reason when the install fails', async () => {
    const h = harness();
    render(<PrerequisitesPanel host={h.host} />);

    const git = await row('Git');
    fireEvent.click(within(git).getByRole('button', { name: 'Install' }));
    fireEvent.click(within(git).getByRole('button', { name: 'Install now' }));
    await act(async () => {});

    await h.emit({
      appId: 'git',
      line: null,
      percent: null,
      done: true,
      ok: false,
      error: 'winget exited with exit status: 1',
    });

    expect(within(git).getByRole('alert').textContent).toContain(
      'winget exited with exit status: 1',
    );
    fireEvent.click(within(git).getByRole('button', { name: 'Retry' }));
    await act(async () => {});
    // A retry goes straight back out: the user already confirmed this install.
    expect(h.install).toHaveBeenCalledTimes(2);
  });

  it('marks an application the registry already lists as installed', async () => {
    const h = harness(['Git version 2.56.1']);
    render(<PrerequisitesPanel host={h.host} />);

    const git = await row('Git');
    expect(within(git).getByText('Installed')).toBeTruthy();
    // The registry's own wording is shown, so a match is never a mystery.
    expect(within(git).getByText(/Git version 2\.56\.1/)).toBeTruthy();
  });

  it('says a package does not exist rather than offering a button that cannot work', async () => {
    const h = harness();
    render(<PrerequisitesPanel host={h.host} />);

    // Three entries publish no package id yet, so at most five buttons exist —
    // none of them on those entries.
    const buttons = await screen.findAllByRole('button');
    const installs = buttons.filter((b) => b.textContent === 'Install');
    expect(installs).toHaveLength(5);
    expect(screen.getAllByText('No package for your system yet')).toHaveLength(3);
  });

  it('installs every missing program in one confirmed run, skipping a package that does not exist and one already present', async () => {
    const h = harness(['Node.js']);
    render(<PrerequisitesPanel host={h.host} entries={SKIP_CATALOGUE} />);

    // The registry already lists Node.js, so it must not be reinstalled; agentq
    // publishes no package, so there is nothing honest to install.
    await row('Git');

    fireEvent.click(screen.getByRole('button', { name: 'Install everything missing' }));
    expect(screen.getByText('Install 2 programs?')).toBeTruthy();
    expect(
      h.install,
      'the batch started without the single confirmation it must always ask for',
    ).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Install them' }));
    await act(async () => {});
    expect(h.install).toHaveBeenCalledTimes(1);
    expect(h.install).toHaveBeenCalledWith('git', 'Git.Git');

    await h.emit({ appId: 'git', line: null, percent: null, done: true, ok: true, error: null });
    await act(async () => {});

    expect(h.install).toHaveBeenCalledTimes(2);
    expect(h.install).toHaveBeenCalledWith('uv', 'astral-sh.uv');
    const asked = h.install.mock.calls.map((call) => call[0]);
    expect(asked).not.toContain('node');
    expect(asked).not.toContain('agentq');
  });

  it('installs the missing programs one at a time, in catalogue order', async () => {
    const h = harness();
    render(<PrerequisitesPanel host={h.host} entries={ORDER_CATALOGUE} />);
    await row('Git');

    fireEvent.click(screen.getByRole('button', { name: 'Install everything missing' }));
    fireEvent.click(screen.getByRole('button', { name: 'Install them' }));
    await act(async () => {});

    // Only the first is running: a second winget now would fight over the same
    // lock and one of the two would fail.
    expect(h.install).toHaveBeenCalledTimes(1);
    expect(h.install).toHaveBeenCalledWith('git', 'Git.Git');
    expect(screen.getByText('Installing Git (1 of 2)')).toBeTruthy();

    await h.emit({ appId: 'git', line: null, percent: null, done: true, ok: true, error: null });
    await act(async () => {});

    expect(h.install).toHaveBeenCalledTimes(2);
    expect(h.install.mock.calls.map((call) => call[0])).toEqual(['git', 'uv']);
  });

  it('stops after the program in flight when asked, and never starts the next', async () => {
    const h = harness();
    render(<PrerequisitesPanel host={h.host} entries={ORDER_CATALOGUE} />);
    await row('Git');

    fireEvent.click(screen.getByRole('button', { name: 'Install everything missing' }));
    fireEvent.click(screen.getByRole('button', { name: 'Install them' }));
    await act(async () => {});
    expect(h.install).toHaveBeenCalledTimes(1);

    // Stopping must not kill the install already running; it only stops the one
    // that has not started.
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    await h.emit({ appId: 'git', line: null, percent: null, done: true, ok: true, error: null });
    await act(async () => {});

    expect(h.install).toHaveBeenCalledTimes(1);
    expect(h.install).toHaveBeenCalledWith('git', 'Git.Git');
  });

  it('offers no Start action while the catalogue names no executable', async () => {
    const h = harness(['Vatra']);
    render(<PrerequisitesPanel host={h.host} entries={NO_EXECUTABLE_CATALOGUE} />);
    const vatra = await row('Vatra');

    // Installed, not running, and asks a port — everything but an executable, so
    // the action must not be offered rather than offered and then broken.
    expect(within(vatra).getByText('Installed')).toBeTruthy();
    expect(within(vatra).queryByRole('button', { name: 'Start' })).toBeNull();
  });

  it('flips a started program to running once its port answers', async () => {
    const h = harness(['Vatra']);
    render(<PrerequisitesPanel host={h.host} entries={START_CATALOGUE} />);
    const vatra = await row('Vatra');

    vi.useFakeTimers();
    try {
      fireEvent.click(within(vatra).getByRole('button', { name: 'Start' }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(START_POLL_INTERVAL_MS);
      });
      h.reachable(7331);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(START_POLL_INTERVAL_MS * 2);
      });
    } finally {
      vi.useRealTimers();
    }

    expect(h.launch).toHaveBeenCalledWith('vatra', 'C:\\Vatra\\vatra.exe');
    expect(within(vatra).getByText('Running')).toBeTruthy();
    expect(within(vatra).queryByRole('button', { name: 'Start' })).toBeNull();
  });

  it('gives up on a program that never answers and says so', async () => {
    const h = harness(['Vatra']);
    render(<PrerequisitesPanel host={h.host} entries={START_CATALOGUE} />);
    const vatra = await row('Vatra');

    vi.useFakeTimers();
    try {
      fireEvent.click(within(vatra).getByRole('button', { name: 'Start' }));
      // One second past the whole window, so the poll has had every attempt.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(START_POLL_INTERVAL_MS * (START_POLL_ATTEMPTS + 1));
      });
    } finally {
      vi.useRealTimers();
    }

    expect(h.launch).toHaveBeenCalledWith('vatra', 'C:\\Vatra\\vatra.exe');
    expect(within(vatra).getByRole('alert').textContent).toContain('It did not start.');
  });
});
