/**
 * The prerequisites catalogue's contract.
 *
 * These are the assertions that decide whether the panel tells the truth: an
 * entry that claims an application is installed when it is not sends the user
 * to install something twice, and one that claims it is missing when it is
 * there sends them looking for a fault that does not exist. Both are worse
 * than saying nothing, which is what `unknown` is for.
 */

import { describe, expect, it } from 'vitest';

import type { InstalledApp } from '../../features/apps/model';
import {
  canInstall,
  catalogue,
  cataloguePaths,
  cataloguePorts,
  findInstalled,
  prerequisite,
  stateOf,
  type Prerequisite,
} from './catalogue';

function app(
  name: string,
  publisher: string | null = null,
  version: string | null = null,
): InstalledApp {
  return {
    keyName: name,
    name,
    publisher,
    version,
    installDate: null,
    installLocation: null,
    estimatedSize: null,
    uninstallString: null,
    quietUninstallString: null,
    isMsi: false,
    perUser: false,
    source: 'machineNative',
  };
}

function entry(over: Partial<Prerequisite> = {}): Prerequisite {
  return {
    id: 'probe',
    group: 'tooling',
    detection: {},
    install: { kind: 'notPublished' },
    ...over,
  };
}

describe('the catalogue', () => {
  it('has unique ids, because the id is the translation key and the React key', () => {
    const ids = catalogue.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThan(0);
  });

  it('resolves a known id and refuses an unknown one rather than guessing', () => {
    expect(prerequisite('agentq')?.id).toBe('agentq');
    expect(prerequisite('nope')).toBeUndefined();
  });

  it('claims no version of an application that publishes no package id', () => {
    // `notPublished` is an honest answer; a made-up id turns Install into a
    // failure message, which is worse than not offering the button.
    for (const p of catalogue) {
      if (p.install.kind === 'winget') {
        expect(p.install.packageId, `${p.id} has an empty package id`).not.toBe('');
        expect(p.install.packageId, `${p.id} package id has whitespace`).not.toMatch(/\s/);
      }
      expect(canInstall(p)).toBe(p.install.kind === 'winget');
    }
  });

  it('deduplicates the probes, so the panel asks the machine one question per path and port', () => {
    const paths = cataloguePaths();
    const ports = cataloguePorts();
    expect(new Set(paths).size).toBe(paths.length);
    expect(new Set(ports).size).toBe(ports.length);
  });
});

describe('matching against the registry', () => {
  it('matches an installer-decorated display name, not just the catalogue wording', () => {
    // "Git version 2.56.1" is what the registry actually holds.
    const found = findInstalled(entry({ detection: { names: ['Git'] } }), [
      app('Git version 2.56.1', 'The Git Development Community', '2.56.1'),
    ]);
    expect(found.installed).toBe(true);
    expect(found.version).toBe('2.56.1');
  });

  it('does not call an entry installed because some other product shares its publisher', () => {
    // The mistake this pins: falling back to the publisher while a name is
    // declared would mark Codwen installed on a machine that only has one of
    // its siblings.
    const found = findInstalled(
      entry({ detection: { names: ['Codwen'], publishers: ['Dezux'] } }),
      [app('Some Other Tool', 'Dezux', '1.0')],
    );
    expect(found.installed).toBe(false);
    expect(found.name).toBeNull();
  });

  it('uses the publisher only when the entry declares no name at all', () => {
    expect(
      findInstalled(entry({ detection: { publishers: ['Dezux'] } }), [app('X', 'Dezux')]).installed,
    ).toBe(true);
    expect(findInstalled(entry({ detection: {} }), [app('X', 'Dezux')]).installed).toBe(false);
  });

  it('is case-insensitive in both directions', () => {
    const found = findInstalled(entry({ detection: { names: ['7-zip'] } }), [app('7-Zip 26.06')]);
    expect(found.installed).toBe(true);
  });
});

describe('the state the panel shows', () => {
  const found = { installed: true, name: 'X', version: '1' };
  const missing = { installed: false, name: null, version: null };

  it('says unknown with no host, because nothing was measured', () => {
    // The browser build and the site have no way to look; "missing" there would
    // tell someone to install what they may already have.
    expect(stateOf(found, null, false)).toBe('unknown');
    expect(stateOf(missing, null, false)).toBe('unknown');
  });

  it('separates installed from running, which is the difference between readable and linkable', () => {
    expect(stateOf(found, true, true)).toBe('running');
    // Asked and nothing answered: still installed, and still not linkable.
    expect(stateOf(found, false, true)).toBe('installed');
  });

  it('treats a port question an entry never asked as no port question', () => {
    expect(stateOf(found, null, true)).toBe('installed');
  });

  it('is missing only when the registry was read and did not list it', () => {
    expect(stateOf(missing, false, true)).toBe('missing');
  });
});
