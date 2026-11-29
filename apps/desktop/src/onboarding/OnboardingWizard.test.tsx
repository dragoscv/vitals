/**
 * The first-run wizard's behaviour.
 *
 * The guarantees under test are the ones that make it honest rather than
 * decorative. It must mention an application the moment the catalogue gains one
 * — with nothing here changed — because that is the whole claim of building it
 * over the catalogue. It must say it could not check this computer when there
 * is no host, instead of showing the empty list a naive reading of the state
 * would produce, which would tell a user nothing is missing when in fact
 * nothing was measured. And each missing entry must offer exactly one action,
 * never an Install button where the catalogue publishes no package for it.
 */

import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { initI18n } from '@vitals/i18n';

import { resetSettingsForTests, useSettings } from '../settings/store';
import type { Prerequisite } from '../settings/apps/catalogue';
import type { PrereqHost } from '../settings/apps/usePrerequisites';
import { registerShellStrings } from '../shell/strings';
import { OnboardingWizard } from './OnboardingWizard';
import { registerOnboardingStrings } from './strings';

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

function harness(installed: readonly string[] = []) {
  const install = vi.fn((_appId: string, _packageId: string) => Promise.resolve());
  const host: PrereqHost = {
    installed: () => Promise.resolve(installed.map(app)),
    paths: (paths) => Promise.resolve(paths.map((path) => ({ path, exists: false }))),
    ports: (ports) => Promise.resolve(ports.map((port) => ({ port, reachable: false }))),
    install,
    launch: () => Promise.resolve(),
    onProgress: () => Promise.resolve(() => undefined),
  };
  return { host, install };
}

/**
 * An application the catalogue does not carry today. It has no entry in the
 * shell strings either, which is deliberate: the wizard must fall back to the
 * id rather than render nothing, so “adding an entry is the only step” holds
 * even before anyone writes its wording.
 */
const NOVEL: Prerequisite = {
  id: 'ripgrep',
  group: 'tooling',
  detection: { names: ['ripgrep'] },
  install: { kind: 'winget', packageId: 'BurntSushi.ripgrep.MSVC' },
};

/** One entry the catalogue can install, and one it cannot. */
const GIT: Prerequisite = {
  id: 'git',
  group: 'tooling',
  detection: { names: ['Git'] },
  install: { kind: 'winget', packageId: 'Git.Git' },
};
const AGENTQ: Prerequisite = {
  id: 'agentq',
  group: 'tooling',
  detection: { paths: ['~/.copilot/bin/agentq.ps1'] },
  install: { kind: 'notPublished' },
};

beforeEach(async () => {
  await initI18n('en');
  registerShellStrings();
  registerOnboardingStrings();
  resetSettingsForTests();
});

describe('OnboardingWizard', () => {
  it('mentions an application the catalogue gained, with nothing here changed', async () => {
    const h = harness();
    render(<OnboardingWizard host={h.host} entries={[NOVEL]} />);

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    // The id, because no wording was written for it — but it is there.
    expect(await screen.findByText('ripgrep')).toBeTruthy();
  });

  it('says it could not check this computer rather than showing an empty list', async () => {
    // No host: nothing can be measured, so every entry is `unknown`.
    render(<OnboardingWizard entries={[NOVEL]} />);

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(await screen.findByText('This window cannot check your computer')).toBeTruthy();
    // The catalogue is still shown, badged as unmeasured — not an empty list
    // where a measurement was expected.
    expect(screen.getByText('ripgrep')).toBeTruthy();
    expect(screen.getByText('Unknown')).toBeTruthy();
  });

  it('offers one action per missing entry, and never an install with no package', async () => {
    const h = harness();
    render(<OnboardingWizard host={h.host} entries={[GIT, AGENTQ]} />);

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    const rows = await screen.findAllByRole('listitem');

    const git = rows.find((row) => within(row).queryByText('Git') !== null);
    const agentq = rows.find((row) => within(row).queryByText('AgentQ') !== null);
    expect(git).toBeDefined();
    expect(agentq).toBeDefined();

    expect(within(git!).getByRole('button', { name: 'Install' })).toBeTruthy();
    // agentq publishes no package, so the only honest action is to show it in
    // the Prerequisites tab — never a button that would install nothing.
    expect(within(agentq!).getByRole('button', { name: 'Show in Settings' })).toBeTruthy();
    expect(within(agentq!).queryByRole('button', { name: 'Install' })).toBeNull();
  });

  it('closes on Escape and records that it has been seen', async () => {
    const h = harness();
    render(<OnboardingWizard host={h.host} entries={[NOVEL]} />);

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });

    expect(useSettings.getState().settings.onboardingSeen).toBe(true);
  });
});
