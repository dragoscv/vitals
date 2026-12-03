#!/usr/bin/env node
// Submit an App Store Connect version for review — but only a complete one.
//
// WHY. App Store Connect answers a premature submit with a state error that
// names one missing attribute at a time, so a version missing both text and
// screenshots takes several round trips to discover, and every one of them is a
// request to Apple. On 2026-12-02 the macOS version was complete except for
// screenshots and nothing said so until `ios-store.mjs --check` was read by
// hand. This runs that same check first and refuses on its verdict, so the guard
// and the report cannot disagree.
//
//   node scripts/apple-submit.mjs --platform ios              plan only (no write)
//   node scripts/apple-submit.mjs --platform ios --yes        create the submission and submit
//
// The plan path is the default on purpose: submitting is the point of no return
// for a version, and an operator should see the verdict before it is sent.
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { asc as raw } from './lib/asc.mjs';

const argv = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i === -1 ? fallback : argv[i + 1];
};
const APP = '6827931747';
const PLATFORMS = { ios: 'IOS', macos: 'MAC_OS', tvos: 'TV_OS' };
const which = String(flag('platform', 'ios')).toLowerCase();
const platform = PLATFORMS[which];
if (!platform) throw new Error(`--platform must be one of ${Object.keys(PLATFORMS).join(', ')}`);
const yes = argv.includes('--yes');
const here = dirname(fileURLToPath(import.meta.url));

const asc = async (method, path, body) => {
  const r = await raw(method, path, body);
  if (r.status >= 300) {
    const detail = (r.json.errors ?? []).map((e) => `${e.code}: ${e.detail}`).join('; ');
    throw new Error(`${method} ${path} -> ${r.status} ${detail}`);
  }
  return r.json;
};

// 1. The completeness verdict, from the same check the operator reads.
let verdict;
try {
  const out = execFileSync(
    process.execPath,
    [join(here, 'ios-store.mjs'), '--check', '--platform', which, '--json'],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );
  verdict = JSON.parse(out);
} catch (error) {
  // The check exits non-zero when the record is incomplete; its JSON is still on
  // stdout, and that report is exactly what should be printed.
  const out = (error.stdout ?? '').toString().trim();
  try {
    verdict = JSON.parse(out);
  } catch {
    throw new Error(`the completeness check did not produce a report:\n${out || error.message}`);
  }
}
if (!verdict.complete) {
  // The report is `{ records: [{ checks, drift, missing }], complete }`; a row
  // that is false is the reason, and `missing` carries the summary the human
  // report prints.
  const rows = (verdict.records ?? []).flatMap((r) => [...(r.checks ?? []), ...(r.drift ?? [])]);
  const bad = rows.filter((r) => r.ok === false);
  const lines = [
    ...bad.map((r) => `  - ${r.name}: ${r.value}`),
    ...(verdict.records ?? []).flatMap((r) => (r.missing ?? []).map((m) => `  - missing: ${m}`)),
  ];
  throw new Error(
    `refusing to submit: the ${platform} record is not complete\n${lines.join('\n') || JSON.stringify(verdict, null, 2)}`,
  );
}
console.log(`${platform}: the record is complete`);

// 2. The version to submit: exactly one editable one.
const EDITABLE = ['PREPARE_FOR_SUBMISSION', 'DEVELOPER_REJECTED', 'REJECTED', 'METADATA_REJECTED'];
const versions = (
  await asc('GET', `/v1/apps/${APP}/appStoreVersions?filter[platform]=${platform}&limit=50`)
).data;
const editable = versions.filter((v) => EDITABLE.includes(v.attributes.appStoreState));
const version = flag('version')
  ? versions.find((v) => v.attributes.versionString === flag('version'))
  : editable.length === 1
    ? editable[0]
    : undefined;
if (!version) {
  throw new Error(
    flag('version')
      ? `${platform} has no version ${flag('version')}`
      : `${platform} has ${editable.length} editable versions; pass --version`,
  );
}
console.log(`version ${version.attributes.versionString} (${version.attributes.appStoreState})`);

if (!yes) {
  console.log(
    `PLAN ONLY — run again with --yes to create a review submission for ${platform} ${version.attributes.versionString} and submit it`,
  );
  process.exit(0);
}

// 3. A fresh submission holding this version, then submit it. The version must
// not already belong to an open submission: App Store Connect answers that with
// STATE_ERROR.ITEM_PART_OF_ANOTHER_SUBMISSION, and the fix is to cancel the
// stale one (the console's "Remove this version from review"), which is an
// operator action, so it is reported rather than guessed at.
// An earlier run that failed halfway leaves an EMPTY submission behind, and
// App Store Connect has no DELETE for one (its allowed operations are CREATE,
// GET_COLLECTION, GET_INSTANCE and UPDATE). So an empty open submission is
// reused rather than accumulated: a second run should not litter the record
// with orphans nobody can remove.
const open = (
  await asc('GET', `/v1/apps/${APP}/reviewSubmissions?filter[platform]=${platform}&limit=50`)
).data.filter((s) => s.attributes.state === 'READY_FOR_REVIEW');
let submission;
for (const candidate of open) {
  const items = (await asc('GET', `/v1/reviewSubmissions/${candidate.id}/items?limit=50`)).data;
  if (items.length === 0) {
    submission = candidate;
    console.log(`reusing the empty submission ${submission.id}`);
    break;
  }
}
if (!submission) {
  submission = (
    await asc('POST', '/v1/reviewSubmissions', {
      data: {
        type: 'reviewSubmissions',
        attributes: { platform },
        relationships: { app: { data: { type: 'apps', id: APP } } },
      },
    })
  ).data;
  console.log(`submission ${submission.id} created`);
}
await asc('POST', '/v1/reviewSubmissionItems', {
  data: {
    type: 'reviewSubmissionItems',
    relationships: {
      reviewSubmission: { data: { type: 'reviewSubmissions', id: submission.id } },
      appStoreVersion: { data: { type: 'appStoreVersions', id: version.id } },
    },
  },
});
const submitted = (
  await asc('PATCH', `/v1/reviewSubmissions/${submission.id}`, {
    data: { type: 'reviewSubmissions', id: submission.id, attributes: { submitted: true } },
  })
).data;
console.log(`submitted: ${submitted.attributes.state ?? 'state not reported'} (${submission.id})`);
