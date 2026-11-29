/**
 * Fixtures for the prerequisite-manifest tests.
 *
 * Two builders for the same document — one typed, one raw — so the distinction
 * the reader exists to protect is explicit: `validManifest` is what a
 * *successful parse* produces, `rawManifest` is what arrives from an untrusted
 * file and is deliberately `unknown`-shaped. One test parses the raw form and
 * compares it with the typed form, which is what keeps the two from drifting.
 */

import type { Manifest, ManifestResult } from '../manifest';

/** A document that satisfies every rule, for a test to spoil one field of. */
export function validManifest(over: Partial<Manifest> = {}): Manifest {
  return {
    schema: 'vitals.prerequisite/1',
    id: 'vatra',
    name: 'Vatra',
    publisher: 'Dezux',
    version: '1.4.2',
    detection: [{ kind: 'registryName', value: 'Vatra' }],
    install: { kind: 'notPublished' },
    ...over,
  };
}

/** The same document as it would arrive from `JSON.parse` of an untrusted file. */
export function rawManifest(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schema: 'vitals.prerequisite/1',
    id: 'vatra',
    name: 'Vatra',
    publisher: 'Dezux',
    version: '1.4.2',
    detection: [{ kind: 'registryName', value: 'Vatra' }],
    install: { kind: 'notPublished' },
    ...over,
  };
}

/** The manifest from a result, or a thrown error naming what was wrong. */
export function manifestOf(result: ManifestResult): Manifest {
  if (!result.ok) {
    throw new Error(
      `expected a manifest, but the document was refused: ${result.errors.join('; ')}`,
    );
  }
  return result.manifest;
}

/** The errors from a result, or a thrown error if the document was accepted. */
export function errorsOf(result: ManifestResult): readonly string[] {
  if (result.ok) {
    throw new Error(
      `expected the document to be refused, but it parsed as '${result.manifest.id}'`,
    );
  }
  return result.errors;
}

/**
 * Freeze an object graph in place.
 *
 * A merge that mutates its input then throws here, in a module (strict mode),
 * rather than passing quietly because the mutation happened to be invisible.
 */
export function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) {
      deepFreeze(Reflect.get(value, key));
    }
    Object.freeze(value);
  }
  return value;
}
