#!/usr/bin/env node
// Gate: no script may address a retired App Store Connect app id.
//
// WHY THIS EXISTS. On 2026-12-02 the Mac stopped being its own App Store
// Connect record: it became a platform of the iOS app `6827931747`
// (universal purchase, S30-01 / ADR 0057). The old Mac record `6827932703`
// was taken off sale, yet FOUR scripts still addressed it — `ios-store.mjs`,
// `ios-screenshots-upload.mjs`, `check-store-listing.mjs` and
// `check-apple-hold.mjs` — and one of them would have applied the Mac listing
// to a record Apple no longer serves. Nothing failed: the scripts were only
// wrong the moment they ran, which is the worst time to find out.
//
// WHAT IS CHECKED, OFFLINE. Every script under `scripts/` is scanned for a
// ten-digit App Store Connect id and each one must be the app this repository
// ships. A retired id in CODE fails; the same id in a COMMENT passes, because
// the history belongs in the prose that explains why the record changed (the
// runbook, the ADR, the tracker). An id nobody has declared fails too, so a
// new record has to be added here on purpose.
//
// Comment handling is deliberately conservative: a `//` is a comment only when
// it does not follow `:` (so `https://` is not one), and a `#` only at the
// start of a line or after whitespace. That errs towards reading MORE as code,
// which makes the gate stricter rather than blind.
//
//   node scripts/check-apple-app-ids.mjs          human output, exit 1 on a finding
//   node scripts/check-apple-app-ids.mjs --json   the same verdict, machine-readable
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

// The one App Store Connect app Vitals ships: the iOS record that also carries
// macOS and tvOS (ADR 0057). Adding another means adding it here, on purpose.
export const CURRENT = ['6827931747'];
// Records that used to be ours and must not appear in code again.
export const RETIRED = ['6827932703'];

// A ten-digit number is only an App Store Connect id when it sits where an id
// goes. Without this the gate fires on every OKLCH matrix coefficient in
// check-drift.ps1 (0.3963377774) and on every Unix timestamp (ios-sample.mjs
// builds its fixtures at 1700000000): a gate that cries wolf gets widened
// until it means nothing.
const ID = /\b\d{10}\b/g;
const ADDRESS_CONTEXT =
  /(app-?id|apple-?id|apps?\/|app\/id|\?id=|\bid["']?\s*[:=]|\bapp["']?\s*[:=]|APPLE_ID\s*=|APP_ID\s*=|--apple-id)/i;
const EXTENSIONS = /\.(mjs|cjs|js|ps1|psm1|sh)$/;

/** Strip comments so history in prose is not read as an address. */
export function codeOnly(text, extension) {
  if (extension === '.ps1' || extension === '.psm1' || extension === '.sh') {
    return text
      .replace(/<#[\s\S]*?#>/g, '')
      .split(/\r?\n/)
      .map((line) => {
        const at = line.search(/(^|\s)#/);
        return at === -1 ? line : line.slice(0, at);
      })
      .join('\n');
  }
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split(/\r?\n/)
    .map((line) => {
      const at = line.search(/(^|[^:])\/\//);
      return at === -1 ? line : line.slice(0, at + 1);
    })
    .join('\n');
}

/** Every id used as an address in the code of `file`. */
export function idsIn(text, extension) {
  const code = codeOnly(text, extension);
  const found = [];
  code.split(/\r?\n/).forEach((line, i) => {
    for (const m of line.matchAll(ID)) {
      // The 40 characters before the number decide whether it is an address.
      const before = line.slice(Math.max(0, m.index - 40), m.index);
      if (!ADDRESS_CONTEXT.test(before)) continue;
      found.push({ id: m[0], line: i + 1 });
    }
  });
  return found;
}

function walk(dir, into) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) walk(path, into);
    else if (EXTENSIONS.test(entry)) into.push(path);
  }
  return into;
}

/** The verdict over `scripts/`, as data (so the test can drive it). */
export function scan(start = join(root, 'scripts')) {
  const findings = [];
  for (const path of walk(start, [])) {
    const extension = path.slice(path.lastIndexOf('.'));
    const text = readFileSync(path, 'utf8');
    for (const { id, line } of idsIn(text, extension)) {
      if (CURRENT.includes(id)) continue;
      findings.push({
        // Relative to the repository when the file is inside it, so a run over
        // scripts/ prints `scripts/ios-store.mjs`; a fixture directory outside
        // the repository (a test's temporary directory, on another drive) is
        // named relative to itself. `relative()` between two drives returns
        // the second path unchanged, so containment is what decides here.
        file: (path === root || path.startsWith(root + sep)
          ? relative(root, path)
          : relative(start, path)
        ).replace(/\\/g, '/'),
        line,
        id,
        kind: RETIRED.includes(id) ? 'retired' : 'unknown',
      });
    }
  }
  return findings;
}

const asJson = process.argv.includes('--json');
const invokedDirectly =
  process.argv[1] &&
  import.meta.url === new URL(`file://${process.argv[1].replace(/\\/g, '/')}`).href;
if (invokedDirectly) {
  const findings = scan();
  const ok = findings.length === 0;
  if (asJson) {
    console.log(JSON.stringify({ ok, current: CURRENT, retired: RETIRED, findings }, null, 2));
  } else {
    for (const f of findings) {
      console.log(
        `FAIL ${f.file}:${f.line} — ${f.kind} app id ${f.id}` +
          (f.kind === 'retired'
            ? ` (retired; this repository ships ${CURRENT.join(', ')})`
            : ' (undeclared; add it to CURRENT if it is really ours)'),
      );
    }
    console.log(
      ok
        ? `apple app ids: OK — every id in scripts/ is ${CURRENT.join(', ')}`
        : `apple app ids: FAILED — ${findings.length} id(s) in code are not this app`,
    );
  }
  process.exit(ok ? 0 : 1);
}
