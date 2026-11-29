/**
 * Reading a program's own prerequisite manifesto.
 *
 * The catalogue in `./catalogue` is Vitals' copy of where a program lives and
 * how to install it. A manifesto is that same description published by the
 * program itself, at `/.well-known/prerequisite.json` over HTTPS and, byte for
 * byte, on disk beside it (docs/integrations/prerequisite-manifest.md). This
 * module turns an untrusted document into either a typed [`Manifest`] or a list
 * of what was wrong with it, and merges one into the catalogue without editing
 * either.
 *
 * # Why the parser is hand-written
 *
 * `raw` is whatever `JSON.parse` returned from a document this process did not
 * write. The point of [`parseManifest`] is that such input cannot become a
 * typed object by assertion: nothing here narrows through `as`, every field it
 * goes on to read is checked for its type and range, and a document it cannot
 * accept is returned as a list of reasons rather than thrown.
 *
 * # Forward compatibility is a rule, not an accident
 *
 * A field this reader does not know is ignored. A detection method of an
 * unknown kind is dropped, never guessed: detection is a union of independent
 * probes, so losing one leaves the others and the entry is still usable. The
 * one deliberate asymmetry is the install vector — it is a single, exclusive
 * choice, so an unrecognised install kind fails the document instead of
 * degrading to `notPublished`, which would tell the user "not published" about
 * a program that plainly is.
 */

import type { Detection, Installer, PrereqLink, Prerequisite } from './catalogue';

/** The contract this reader understands. A document declares it in `schema`. */
export const manifestSchema = 'vitals.prerequisite/1';

/**
 * Where a program publishes its manifesto, relative to the origin. A well-known
 * path is per-origin, so a pasted deep link cannot relocate the document.
 */
const wellKnownPath = '/.well-known/prerequisite.json';

/** One way to recognise a program, as the program itself describes it. */
export type ManifestDetectionEntry =
  | { readonly kind: 'registryName'; readonly value: string }
  | { readonly kind: 'registryPublisher'; readonly value: string }
  | { readonly kind: 'path'; readonly path: string }
  | { readonly kind: 'port'; readonly port: number };

/** How to install the program, as the program itself describes it. */
export type ManifestInstall =
  | { readonly kind: 'winget'; readonly packageId: string }
  | { readonly kind: 'download'; readonly url: string }
  | { readonly kind: 'notPublished' };

/** What the program can be connected as, when it can be connected at all. */
export interface ManifestLink {
  readonly kind: PrereqLink;
  /** An HTTPS page the consumer may open for the user to approve a link. */
  readonly approvalUrl?: string;
}

/** A program's machine-readable description of itself. */
export interface Manifest {
  /** The contract the document was written to; see `manifestSchema`. */
  readonly schema: string;
  /** The stable id the catalogue keys on. */
  readonly id: string;
  readonly name: string;
  /** Present only when the brand a user sees differs from the id. */
  readonly brand?: string;
  readonly publisher: string;
  readonly version: string;
  readonly detection: readonly ManifestDetectionEntry[];
  readonly install: ManifestInstall;
  readonly link?: ManifestLink;
}

/** Either the manifest, or everything that stopped the document becoming one. */
export type ManifestResult =
  | { readonly ok: true; readonly manifest: Manifest }
  | { readonly ok: false; readonly errors: readonly string[] };

/**
 * A JSON object, as opposed to an array or `null` — both of which `typeof`
 * reports as `'object'`. A predicate, not an assertion: the compiler does the
 * narrowing and no value is coerced.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A URL whose scheme is exactly `https`, case-insensitively. */
function isHttpsUrl(text: string): boolean {
  try {
    return new URL(text).protocol === 'https:';
  } catch {
    // Not a URL at all. `new URL` is the only thing that parses one correctly;
    // a prefix check would accept `https://` with nothing after it.
    return false;
  }
}

/** A required string field, pushing a named error when it is missing or blank. */
function readString(
  source: Record<string, unknown>,
  field: string,
  errors: string[],
): string | undefined {
  const value = source[field];
  if (typeof value !== 'string' || value.trim() === '') {
    errors.push(`${field}: required, and must be a non-empty string`);
    return undefined;
  }
  return value;
}

/** An optional string field that is a type error only when present and wrong. */
function readOptionalString(
  source: Record<string, unknown>,
  field: string,
  errors: string[],
): string | undefined {
  const value = source[field];
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.trim() === '') {
    errors.push(`${field}: present, but not a non-empty string`);
    return undefined;
  }
  return value;
}

/** One detection entry: validated by its kind, dropped when the kind is unknown. */
function readDetectionEntry(
  raw: unknown,
  index: number,
  errors: string[],
): ManifestDetectionEntry | undefined {
  if (!isRecord(raw)) {
    errors.push(`detection[${index}]: must be an object`);
    return undefined;
  }
  const fail = (detail: string): undefined => {
    errors.push(`detection[${index}]: ${detail}`);
    return undefined;
  };

  const kind = raw['kind'];
  if (kind === 'registryName' || kind === 'registryPublisher') {
    const value = raw['value'];
    if (typeof value !== 'string' || value === '') {
      return fail(`${kind} needs a non-empty string 'value'`);
    }
    // The kind is pinned to a literal on each branch so the object matches the
    // union member exactly; a computed `{ kind, value }` would widen the type.
    return kind === 'registryName'
      ? { kind: 'registryName', value }
      : { kind: 'registryPublisher', value };
  }
  if (kind === 'path') {
    const path = raw['path'];
    if (typeof path !== 'string' || path === '') {
      return fail("path needs a non-empty string 'path'");
    }
    return { kind: 'path', path };
  }
  if (kind === 'port') {
    const port = raw['port'];
    if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) {
      return fail("port needs an integer 'port' between 1 and 65535");
    }
    return { kind: 'port', port };
  }
  // An unrecognised kind is dropped, not guessed: a later contract may add a
  // probe this reader cannot execute, and not asking the question is honest
  // where mapping it onto the nearest known probe is not.
  return undefined;
}

/** The detection list, or `undefined` when the field is absent or not a list. */
function readDetection(
  value: unknown,
  errors: string[],
): readonly ManifestDetectionEntry[] | undefined {
  if (!Array.isArray(value)) {
    errors.push('detection: required, and must be a list of detection entries');
    return undefined;
  }
  const entries: ManifestDetectionEntry[] = [];
  for (let index = 0; index < value.length; index++) {
    const entry = readDetectionEntry(value[index], index, errors);
    if (entry !== undefined) entries.push(entry);
  }
  return entries;
}

/** The install vector, refused when its kind is one this reader cannot perform. */
function readInstall(value: unknown, errors: string[]): ManifestInstall | undefined {
  if (!isRecord(value)) {
    errors.push('install: required, and must be an object with a kind');
    return undefined;
  }
  const kind = value['kind'];
  if (kind === 'winget') {
    const packageId = value['packageId'];
    // Whitespace in a package id is the shape `winget install` rejects, so it
    // is caught here rather than turning the Install button into an error.
    if (typeof packageId !== 'string' || packageId.trim() === '' || /\s/.test(packageId)) {
      errors.push('install: a winget install needs a non-empty packageId with no whitespace');
      return undefined;
    }
    return { kind: 'winget', packageId };
  }
  if (kind === 'download') {
    const url = value['url'];
    if (typeof url !== 'string' || !isHttpsUrl(url)) {
      errors.push("install: a download install needs an https 'url'");
      return undefined;
    }
    return { kind: 'download', url };
  }
  if (kind === 'notPublished') {
    return { kind: 'notPublished' };
  }
  // A closed set: an install kind the reader does not know is a document error,
  // because silently degrading it would claim the program is unpublished.
  errors.push("install: 'kind' must be one of winget, download, notPublished");
  return undefined;
}

/** The optional connection, ignoring a kind this reader does not know. */
function readLink(value: unknown, errors: string[]): ManifestLink | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) {
    errors.push('link: present, but not an object');
    return undefined;
  }
  const kind = value['kind'];
  if (kind !== 'codwenDeviceFlow' && kind !== 'vatraPair') {
    // An entry with no link says less than one with the wrong link, so an
    // unknown connection kind is ignored rather than guessed.
    return undefined;
  }
  const approvalUrl = value['approvalUrl'];
  if (approvalUrl === undefined) return { kind };
  if (typeof approvalUrl !== 'string' || !isHttpsUrl(approvalUrl)) {
    errors.push('link.approvalUrl: present, but not an https URL');
    return undefined;
  }
  return { kind, approvalUrl };
}

/**
 * Read a manifest from a value of unknown shape.
 *
 * Never throws and never narrows by assertion: an acceptable document becomes a
 * [`Manifest`], anything else a list of what was wrong, each naming its field.
 */
export function parseManifest(raw: unknown): ManifestResult {
  if (!isRecord(raw)) {
    return { ok: false, errors: ['the document must be a JSON object'] };
  }

  const errors: string[] = [];

  const schema = readString(raw, 'schema', errors);
  if (schema !== undefined && schema !== manifestSchema) {
    errors.push(
      `schema: '${schema}' is not '${manifestSchema}'; a document from another contract version is refused, because the meaning of the fields it shares cannot be assumed`,
    );
  }

  const id = readString(raw, 'id', errors);
  const name = readString(raw, 'name', errors);
  const publisher = readString(raw, 'publisher', errors);
  const version = readString(raw, 'version', errors);
  const brand = readOptionalString(raw, 'brand', errors);
  const detection = readDetection(raw['detection'], errors);
  const install = readInstall(raw['install'], errors);
  const link = readLink(raw['link'], errors);

  // The `undefined` checks are narrowing guards, not the real test: each one is
  // already accompanied by an error above. `errors.length` is the real gate, and
  // it also covers the fields that were present but malformed.
  if (
    id === undefined ||
    name === undefined ||
    publisher === undefined ||
    version === undefined ||
    schema === undefined ||
    detection === undefined ||
    install === undefined ||
    errors.length > 0
  ) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    manifest: {
      schema,
      id,
      name,
      publisher,
      version,
      detection,
      install,
      ...(brand !== undefined && { brand }),
      ...(link !== undefined && { link }),
    },
  };
}

/**
 * The well-known URL for an address a user typed, or `null` when the address is
 * not `https`.
 *
 * A plain-`http` address would let anything on the path — a proxy, a captive
 * portal, another machine on the LAN — rewrite the document, so it is refused
 * rather than quietly upgraded. An address with no scheme is refused for the
 * same reason: the scheme a user did not type cannot be assumed.
 */
export function manifestUrl(base: string): string | null {
  let url: URL;
  try {
    url = new URL(base);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  // The well-known path is rooted at the origin, so any path, query or fragment
  // the user typed is discarded rather than carried into the request.
  url.pathname = wellKnownPath;
  url.search = '';
  url.hash = '';
  return url.toString();
}

/** Fold the manifest's tagged detection entries into the catalogue's shape. */
function detectionFrom(entries: readonly ManifestDetectionEntry[]): Detection {
  const names: string[] = [];
  const publishers: string[] = [];
  const paths: string[] = [];
  const ports: number[] = [];
  for (const entry of entries) {
    if (entry.kind === 'registryName') names.push(entry.value);
    else if (entry.kind === 'registryPublisher') publishers.push(entry.value);
    else if (entry.kind === 'path') paths.push(entry.path);
    else ports.push(entry.port);
  }
  // An absent vector is omitted rather than an empty array: the catalogue reads
  // `names.length === 0` to mean "asks no registry question", and an empty array
  // would say the same thing less clearly.
  return {
    ...(names.length > 0 && { names }),
    ...(publishers.length > 0 && { publishers }),
    ...(paths.length > 0 && { paths }),
    ...(ports.length > 0 && { ports }),
  };
}

/** The catalogue's install vector a manifest describes, as far as it can be one. */
function toInstaller(manifest: ManifestInstall): Installer {
  if (manifest.kind === 'winget') {
    return { kind: 'winget', packageId: manifest.packageId };
  }
  // `Installer` has no download vector, and the panel must not offer an install
  // it cannot perform, so a download page becomes `notPublished` at the
  // catalogue level. The URL is not lost — it stays on the `Manifest`, for the
  // parent to surface once it has shown the user the host.
  return { kind: 'notPublished' };
}

/**
 * The install vector to keep, given what the catalogue already had.
 *
 * The manifest may add or improve a one-click install, but it may not replace a
 * catalogue `winget` id with a lesser vector: an out-of-date package id still
 * installs the program, while a downgrade turns a working button into a dead
 * one.
 */
function installPreferring(existing: Installer, manifest: ManifestInstall): Installer {
  const mapped = toInstaller(manifest);
  if (existing.kind === 'winget' && mapped.kind !== 'winget') return existing;
  return mapped;
}

/**
 * Merge one manifest into the catalogue, purely.
 *
 * Returns a new array with the entry whose id matches the manifest replaced by a
 * new object, and the input untouched when no id matches.
 *
 * # Conflict direction, stated
 *
 * The manifest wins for `detection` and `link`: the program knows how it is
 * detected and what it can be connected as better than Vitals' copy does. The
 * manifest also wins for the install vector, with one exception — a curated,
 * working `winget` id is never replaced by a download page or by `notPublished`,
 * because losing a one-click install is the more expensive mistake. `id` and
 * `group` are always the catalogue's: where an entry is filed is Vitals'
 * decision, not the program's.
 */
export function applyManifest(
  catalogue: readonly Prerequisite[],
  manifest: Manifest,
): readonly Prerequisite[] {
  const index = catalogue.findIndex((entry) => entry.id === manifest.id);
  const existing = index === -1 ? undefined : catalogue[index];
  if (existing === undefined) return catalogue;

  const link = manifest.link?.kind ?? existing.link;
  const updated: Prerequisite = {
    // The id and the group are the catalogue's; the manifest matched on the id
    // and does not own where an entry belongs.
    id: existing.id,
    group: existing.group,
    detection: detectionFrom(manifest.detection),
    install: installPreferring(existing.install, manifest.install),
    ...(link !== undefined && { link }),
  };

  // A copy, never the input: the caller's array may be frozen, and a merge is
  // not allowed to change what it was handed.
  const next = catalogue.slice();
  next[index] = updated;
  return next;
}
