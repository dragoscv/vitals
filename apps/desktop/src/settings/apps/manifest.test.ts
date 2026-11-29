/**
 * The prerequisite manifesto's contract.
 *
 * These are the assertions that decide whether an untrusted document is read
 * safely: a field it must not trust, a version it must not read across, an
 * install it must not claim. Each test names the mutation that would break it,
 * so a future change to the reader has to argue with the reason, not just the
 * code.
 */

import { describe, expect, it } from 'vitest';

import type { Prerequisite } from './catalogue';
import {
  deepFreeze,
  errorsOf,
  manifestOf,
  rawManifest,
  validManifest,
} from './fixtures/manifest.test-utils';
import { applyManifest, manifestUrl, parseManifest } from './manifest';

/** A catalogue entry shaped like the real one, for the merge tests. */
function prereq(over: Partial<Prerequisite> = {}): Prerequisite {
  return {
    id: 'vatra',
    group: 'account',
    detection: { names: ['Vatra'] },
    install: { kind: 'notPublished' },
    ...over,
  };
}

describe('reading a document', () => {
  it('parses the reference document into exactly the typed shape', () => {
    // This is the test that ties the two fixtures together: a change to either
    // builder without the other fails here.
    expect(manifestOf(parseManifest(rawManifest()))).toEqual(validManifest());
  });

  it('omits an optional field it was not given, rather than carrying undefined', () => {
    // Mutation: always assigning `brand` (e.g. `brand: undefined`) would put the
    // key on the object; `exactOptionalPropertyTypes` mirrors that at the type
    // level, and `in` catches it at run time.
    expect('brand' in manifestOf(parseManifest(rawManifest()))).toBe(false);
  });

  it('refuses a document that omits a required field, and names the field', () => {
    // Mutation: dropping the `readString(raw, 'publisher', …)` line would leave
    // the document accepted with no publisher, and this assertion would fail.
    const document = rawManifest();
    delete document['publisher'];
    const result = parseManifest(document);
    expect(result.ok).toBe(false);
    expect(errorsOf(result).join('\n')).toContain('publisher');
  });

  it('ignores a field it does not know, rather than failing', () => {
    // Mutation: rejecting any key outside a fixed list would make this document
    // fail instead of parse.
    const result = parseManifest(rawManifest({ telemetry: { enabled: true }, flavour: 'x' }));
    expect(manifestOf(result).id).toBe('vatra');
  });

  it('drops a detection entry of an unknown kind, and keeps the known ones', () => {
    // Mutation: mapping an unknown kind onto the nearest known one (e.g. reading
    // every entry as a registry name) would leave a stray name in the list.
    const result = parseManifest(
      rawManifest({
        detection: [
          { kind: 'registryName', value: 'Vatra' },
          { kind: 'wifiBssid', value: 'aa:bb:cc' },
        ],
      }),
    );
    expect(manifestOf(result).detection).toEqual([{ kind: 'registryName', value: 'Vatra' }]);
  });

  it('refuses a known detection kind whose body is malformed', () => {
    // Mutation: dropping the port range check would let `port: 0` — which is not
    // a port — through.
    const result = parseManifest(rawManifest({ detection: [{ kind: 'port', port: 0 }] }));
    expect(errorsOf(result).join('\n')).toMatch(/detection\[0\]: port/);
  });

  it('refuses a document from a different contract version', () => {
    // Mutation: ignoring `schema` entirely would parse a future document as if
    // its fields still meant what this reader assumes.
    const result = parseManifest(rawManifest({ schema: 'vitals.prerequisite/2' }));
    expect(errorsOf(result).join('\n')).toContain('schema');
  });

  it('refuses an install kind it cannot perform, rather than calling the program unpublished', () => {
    // The asymmetry, pinned. Mutation: mapping an unknown install kind onto
    // `notPublished` would accept this document and tell the user something
    // untrue.
    const result = parseManifest(rawManifest({ install: { kind: 'msstore', id: 'x' } }));
    expect(errorsOf(result).join('\n')).toContain('install');
  });

  it('accepts a download over https and refuses one over http', () => {
    // Mutation: accepting any URL string for a download would let an http page —
    // rewritable in transit — become an install vector.
    const good = rawManifest({
      install: { kind: 'download', url: 'https://vatra.example/download' },
    });
    expect(manifestOf(parseManifest(good)).install).toEqual({
      kind: 'download',
      url: 'https://vatra.example/download',
    });
    const bad = rawManifest({
      install: { kind: 'download', url: 'http://vatra.example/download' },
    });
    expect(errorsOf(parseManifest(bad)).join('\n')).toContain('https');
  });

  it('ignores a connection kind it does not know', () => {
    // Mutation: treating any `link.kind` string as valid would surface a
    // connection the reader cannot perform.
    const manifest = manifestOf(parseManifest(rawManifest({ link: { kind: 'telepathy' } })));
    expect(manifest.link).toBeUndefined();
  });

  it('never throws, whatever it is handed', () => {
    // Mutation: replacing any check with a direct property access on the raw
    // value would throw on one of these and fail the test.
    const inputs: unknown[] = [
      null,
      42,
      'text',
      [],
      {},
      { detection: 'no' },
      { install: 7 },
      { link: [] },
    ];
    for (const raw of inputs) {
      expect(() => parseManifest(raw)).not.toThrow();
    }
  });
});

describe('manifestUrl', () => {
  it('builds the well-known URL from an https address, whatever path the user typed', () => {
    // Mutation: appending to the typed path instead of replacing it would move
    // the request off the origins well-known path.
    expect(manifestUrl('https://vatra.example')).toBe(
      'https://vatra.example/.well-known/prerequisite.json',
    );
    expect(manifestUrl('https://vatra.example:8443/')).toBe(
      'https://vatra.example:8443/.well-known/prerequisite.json',
    );
    expect(manifestUrl('https://vatra.example/some/page?x=1')).toBe(
      'https://vatra.example/.well-known/prerequisite.json',
    );
  });

  it('returns nothing for an http address, because anything on the path could rewrite the document', () => {
    // Mutation: accepting any scheme, or "upgrading" http to https, would return
    // a URL here.
    expect(manifestUrl('http://vatra.example')).toBeNull();
    expect(manifestUrl('http://vatra.example:7331')).toBeNull();
  });

  it('returns nothing for an address that is not a URL, or carries no scheme', () => {
    // Mutation: a prefix test instead of `new URL` would accept a bare host, and
    // the scheme a user did not type cannot be assumed.
    expect(manifestUrl('vatra.example')).toBeNull();
    expect(manifestUrl('')).toBeNull();
    expect(manifestUrl('ftp://vatra.example')).toBeNull();
  });
});

describe('merging a manifest into the catalogue', () => {
  it('updates the matching entry and leaves the input array untouched', () => {
    // Mutation: assigning into the input (`catalogue[index] = updated`) instead
    // of into a copy would throw on the frozen input, because ES modules are
    // strict.
    const input = deepFreeze([
      prereq(),
      prereq({ id: 'git', group: 'tooling', detection: { names: ['Git'] } }),
    ]);
    const before = structuredClone(input);

    const next = applyManifest(
      input,
      validManifest({ detection: [{ kind: 'path', path: '~/AppData/Local/Vatra/vatra.exe' }] }),
    );

    expect(next).not.toBe(input);
    expect(Object.isFrozen(input)).toBe(true);
    expect(input).toEqual(before);
    expect(next.find((entry) => entry.id === 'vatra')?.detection).toEqual({
      paths: ['~/AppData/Local/Vatra/vatra.exe'],
    });
    // The entry that did not match is carried over unchanged.
    expect(next.find((entry) => entry.id === 'git')).toEqual(
      input.find((entry) => entry.id === 'git'),
    );
  });

  it('returns the input unchanged for an id the catalogue does not know', () => {
    // Mutation: appending an unknown entry, or rebuilding the array, would make
    // this a different value; the contract is that nothing matches, nothing
    // changes.
    const input: readonly Prerequisite[] = [prereq()];
    const next = applyManifest(input, validManifest({ id: 'never-installed' }));
    expect(next).toBe(input);
  });

  it('adopts a package id the manifest supplies', () => {
    // Mutation: ignoring `manifest.install` and always keeping the catalogue's
    // vector would leave this entry unpublished.
    const next = applyManifest(
      [prereq({ install: { kind: 'notPublished' } })],
      validManifest({ install: { kind: 'winget', packageId: 'Dezux.Vatra' } }),
    );
    expect(next.find((entry) => entry.id === 'vatra')?.install).toEqual({
      kind: 'winget',
      packageId: 'Dezux.Vatra',
    });
  });

  it('never replaces a working one-click install with a lesser vector', () => {
    // Mutation: removing the guard in `installPreferring` would let the download
    // page below overwrite the winget id, and this assertion would fail.
    const input = [prereq({ id: 'git', install: { kind: 'winget', packageId: 'Git.Git' } })];
    const next = applyManifest(
      input,
      validManifest({
        id: 'git',
        install: { kind: 'download', url: 'https://git-scm.com/download' },
      }),
    );
    expect(next.find((entry) => entry.id === 'git')?.install).toEqual({
      kind: 'winget',
      packageId: 'Git.Git',
    });
  });

  it('keeps the group, because where an entry is filed is the catalogue\u2019s decision', () => {
    // Mutation: taking `group` from the manifest would move an entry out of the
    // tab the panel files it under.
    const next = applyManifest([prereq({ group: 'tooling' })], validManifest());
    expect(next.find((entry) => entry.id === 'vatra')?.group).toBe('tooling');
  });

  it('adopts a connection the manifest declares, and keeps the catalogue one otherwise', () => {
    // Mutation: always overwriting `link` (even when the manifest declares none)
    // would drop the catalogue's connection; always keeping it would ignore the
    // manifest's.
    const adopted = applyManifest(
      [prereq({ link: 'codwenDeviceFlow' })],
      validManifest({ link: { kind: 'vatraPair', approvalUrl: 'https://vatra.example/pair' } }),
    );
    expect(adopted.find((entry) => entry.id === 'vatra')?.link).toBe('vatraPair');

    const kept = applyManifest([prereq({ link: 'codwenDeviceFlow' })], validManifest());
    expect(kept.find((entry) => entry.id === 'vatra')?.link).toBe('codwenDeviceFlow');
  });
});
