/**
 * The Prerequisites tab's behaviour.
 *
 * The guarantee under test is the one the tab exists for: pressing Install must
 * not install anything until it has been confirmed, and while it runs the row
 * must say so — a disabled button and a live progress bar — rather than looking
 * like a button somebody forgot to press. The last case pins the morph at the
 * end, because an install that finishes silently reads as an install that did
 * nothing.
 */

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { initI18n } from '@vitals/i18n';

import { registerShellStrings } from '../../shell/strings';
import { PrerequisitesPanel } from './PrerequisitesPanel';
import type { InstallProgress, PrereqHost } from './usePrerequisites';

type Payload = InstallProgress & { appId: string };

interface Harness {
  readonly host: PrereqHost;
  readonly install: ReturnType<typeof vi.fn>;
  /** Pushes one progress payload as the Rust side would. */
  emit(payload: Payload): Promise<void>;
}

function harness(installed: readonly string[] = []): Harness {
  let handler: ((payload: Payload) => void) | null = null;
  const install = vi.fn(() => Promise.resolve());
  const host: PrereqHost = {
    installed: () =>
      Promise.resolve(
        installed.map((name) => ({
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
        })),
      ),
    paths: (paths) => Promise.resolve(paths.map((path) => ({ path, exists: false }))),
    ports: (ports) => Promise.resolve(ports.map((port) => ({ port, reachable: false }))),
    install,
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
    async emit(payload) {
      await act(async () => {
        handler?.(payload);
      });
    },
  };
}

beforeEach(async () => {
  await initI18n('en');
  registerShellStrings();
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
});
