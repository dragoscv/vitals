/**
 * The profile file: what leaves and re-enters the app when someone exports.
 *
 * # Why this is text and not a database blob
 *
 * A profile is a small set of numbers a person argued with a machine about, so
 * it should be something they can keep, paste into a message, and read. The
 * shape is JSON with a kind and a version, so a future format change is a
 * version bump and not a guess, and every field is checked on the way in.
 *
 * # Imports are hostile input
 *
 * A file a person received is the least trusted thing this feature reads. It is
 * therefore normalised exactly as a stored profile is — sorted, clamped,
 * monotonic — so a file that contains a duty of 900 % or a curve that falls as
 * the part heats up cannot arrive intact, and a profile with no identifier or
 * no name is dropped rather than half-read.
 */

import {
  createProfile,
  normaliseCurve,
  type FanCurve,
  type FanProfile,
  type FanProfiles,
} from './fanProfile';

export const PROFILE_FILE_KIND = 'vitals.fan-profiles';
export const PROFILE_FILE_VERSION = 1;

export type ImportResult =
  | { readonly ok: true; readonly profiles: FanProfiles; readonly dropped: number }
  | { readonly ok: false; readonly reason: 'not-json' | 'wrong-kind' | 'no-profiles' };

/** The document shape, shared by the exported file and the stored value. */
export function profileDocument(profiles: FanProfiles): {
  kind: string;
  version: number;
  profiles: FanProfiles;
} {
  return { kind: PROFILE_FILE_KIND, version: PROFILE_FILE_VERSION, profiles };
}

/** A pretty-printed file: it is meant to be read as well as loaded. */
export function exportProfilesText(profiles: FanProfiles): string {
  return `${JSON.stringify(profileDocument(profiles), null, 2)}\n`;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** One curve from a file field, normalised, or undefined when unusable. */
function readCurve(raw: unknown): FanCurve | undefined {
  if (!isRecord(raw) || !Array.isArray(raw['points'])) return undefined;

  const points = [];
  for (const point of raw['points']) {
    if (!isRecord(point)) continue;
    const celsius = point['celsius'];
    const percent = point['percent'];
    if (typeof celsius !== 'number' || typeof percent !== 'number') continue;
    points.push({ celsius, percent });
  }
  if (points.length === 0) return undefined;
  return normaliseCurve({ points });
}

/**
 * Reads a document that has already been parsed.
 *
 * Shared by the file and by the stored value, so a hand-edited settings key and
 * a received file are normalised by the same code and cannot diverge.
 */
export function readProfileDocument(parsed: unknown): ImportResult {
  if (!isRecord(parsed) || parsed['kind'] !== PROFILE_FILE_KIND) {
    return { ok: false, reason: 'wrong-kind' };
  }
  if (!Array.isArray(parsed['profiles'])) return { ok: false, reason: 'no-profiles' };

  const profiles: FanProfile[] = [];
  const seen = new Set<string>();
  let dropped = 0;

  for (const raw of parsed['profiles']) {
    if (!isRecord(raw)) {
      dropped += 1;
      continue;
    }
    const id = typeof raw['id'] === 'string' ? raw['id'].trim() : '';
    const name = typeof raw['name'] === 'string' ? raw['name'] : '';
    const createdAt = typeof raw['createdAt'] === 'number' ? raw['createdAt'] : 0;
    const rawCurves = isRecord(raw['curves']) ? raw['curves'] : null;

    if (id === '' || rawCurves === null || seen.has(id)) {
      dropped += 1;
      continue;
    }

    const curves: Record<string, FanCurve> = {};
    for (const [header, value] of Object.entries(rawCurves)) {
      const curve = readCurve(value);
      if (header !== '' && curve !== undefined) curves[header] = curve;
    }
    if (Object.keys(curves).length === 0) {
      dropped += 1;
      continue;
    }

    seen.add(id);
    profiles.push(createProfile(id, name, curves, Number.isFinite(createdAt) ? createdAt : 0));
  }

  if (profiles.length === 0) return { ok: false, reason: 'no-profiles' };
  return { ok: true, profiles, dropped };
}

/** Parses the text of a file a person exported and sent. */
export function parseProfilesText(text: string): ImportResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'not-json' };
  }
  return readProfileDocument(parsed);
}
