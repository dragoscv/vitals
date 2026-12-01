#!/usr/bin/env node
// release-doctor.test — proves the CI-state check (#9b) decides what it claims
// to decide. A row that always passes is worse than no row: it would turn "the
// tag commit has not already failed its gates" into a green tick nobody earned.
// So the decision is driven against fixtures — red, green, unfinished, no run,
// another workflow, the wrong branch, a tie, a race — each one a case the row
// exists for, and the two arms that need no network (--offline, and no gh on
// PATH) are driven against the real script.
//
// release-doctor.mjs is a script, not a library: importing it RUNS it. It is
// therefore imported through its own focused, offline mode — set argv to that
// mode first, then import — which makes the import a no-op that touches no
// network and prints nothing.
//
// Run: node scripts/release-doctor.test.mjs   (exits non-zero if any check fails)

import { execFileSync } from 'node:child_process';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = dirname(here);
const script = join(here, 'release-doctor.mjs');

let passed = 0;
let failed = 0;
function check(name, ok) {
  if (ok) {
    passed += 1;
    process.stdout.write(`ok   ${name}\n`);
  } else {
    failed += 1;
    process.stdout.write(`FAIL ${name}\n`);
  }
}

// Import the decision without running the doctor: its focused, offline mode
// prints one SKIP row and returns before any network or git call. Silence that
// row so the fixtures below own the output.
const realWrite = process.stdout.write.bind(process.stdout);
process.stdout.write = () => true;
process.argv = [process.execPath, script, '--tag-ci', '--offline'];
const { decideTagCi } = await import(pathToFileURL(script).href);
process.stdout.write = realWrite;

const GATE = 'CI';
const MAIN = 'main';
const run = (over) => ({
  workflowName: GATE,
  status: 'completed',
  conclusion: 'success',
  headBranch: MAIN,
  createdAt: '2026-11-30T23:00:00Z',
  databaseId: 1,
  ...over,
});

check(
  'a failed gate run on main is STALE',
  decideTagCi([run({ conclusion: 'failure' })], GATE, MAIN).status === 'STALE',
);
check('a green gate run on main is OK', decideTagCi([run({})], GATE, MAIN).status === 'OK');
check(
  'an unfinished gate run is UNKNOWN',
  decideTagCi([run({ status: 'in_progress', conclusion: null })], GATE, MAIN).status === 'UNKNOWN',
);
check(
  'a cancelled gate run is UNKNOWN, not a verdict of green',
  decideTagCi([run({ conclusion: 'cancelled' })], GATE, MAIN).status === 'UNKNOWN',
);
check(
  'a timed-out gate run is UNKNOWN',
  decideTagCi([run({ conclusion: 'timed_out' })], GATE, MAIN).status === 'UNKNOWN',
);
check(
  'a skipped gate run is UNKNOWN',
  decideTagCi([run({ conclusion: 'skipped' })], GATE, MAIN).status === 'UNKNOWN',
);
check(
  'a cancelled run does not hide an older failure',
  decideTagCi(
    [
      run({ conclusion: 'failure', createdAt: '2026-11-30T23:00:00Z', databaseId: 1 }),
      run({ conclusion: 'cancelled', createdAt: '2026-11-30T23:05:00Z', databaseId: 2 }),
    ],
    GATE,
    MAIN,
  ).status === 'UNKNOWN',
);
check(
  'a workflow that is not the gates is not judged',
  decideTagCi([run({ workflowName: 'Pages' })], GATE, MAIN).status === 'UNKNOWN',
);
check('no run for the commit is UNKNOWN', decideTagCi([], GATE, MAIN).status === 'UNKNOWN');
check(
  'a gate run off the default branch is not judged',
  decideTagCi([run({ headBranch: 'feature' })], GATE, MAIN).status === 'UNKNOWN',
);
check(
  'the newest gate run decides (an older green cannot hide a newer red)',
  decideTagCi(
    [
      run({ conclusion: 'success', createdAt: '2026-11-30T23:00:00Z', databaseId: 1 }),
      run({ conclusion: 'failure', createdAt: '2026-11-30T23:05:00Z', databaseId: 2 }),
    ],
    GATE,
    MAIN,
  ).status === 'STALE',
);
check(
  'equal timestamps break on the run id (newest first)',
  decideTagCi(
    [
      run({ conclusion: 'success', databaseId: 10 }),
      run({ conclusion: 'failure', databaseId: 11 }),
    ],
    GATE,
    MAIN,
  ).status === 'STALE',
);
check(
  'a newer unfinished run is UNKNOWN even beside an older failure',
  decideTagCi(
    [
      run({ conclusion: 'failure', createdAt: '2026-11-30T23:00:00Z', databaseId: 1 }),
      run({ status: 'queued', conclusion: null, createdAt: '2026-11-30T23:05:00Z', databaseId: 2 }),
    ],
    GATE,
    MAIN,
  ).status === 'UNKNOWN',
);

// The two arms that need no network, driven against the real script.
const LABEL = 'tag CI (the tag commit has no failed gate run)';
const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();

function runDoctor(args, env) {
  try {
    const out = execFileSync(process.execPath, [script, ...args], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env,
    });
    return { code: 0, out };
  } catch (error) {
    return { code: error.status ?? 1, out: `${error.stdout ?? ''}${error.stderr ?? ''}` };
  }
}
function rowStatus(out, label) {
  const line = out.split(/\r?\n/).find((l) => l.includes(label));
  return line ? line.trimEnd().split(/\s+/).pop() : null;
}

const offline = runDoctor(['--tag-ci', '--commit', sha, '--offline'], process.env);
check('--offline reports SKIP, not a verdict', rowStatus(offline.out, LABEL) === 'SKIP');
check('--offline exits 0 (a skipped check is not a failure)', offline.code === 0);

const noGhPath = (process.env.PATH ?? '')
  .split(delimiter)
  .filter((p) => !/GitHub CLI/i.test(p))
  .join(delimiter);
const noGh = runDoctor(['--tag-ci', '--commit', sha], { ...process.env, PATH: noGhPath });
check(
  'with no gh on PATH the check is UNKNOWN, not a verdict',
  rowStatus(noGh.out, LABEL) === 'UNKNOWN',
);
check('the no-gh UNKNOWN is not a failure exit (100 = partial)', noGh.code === 100);

process.stdout.write(`\nrelease-doctor.test: ${passed} passed, ${failed} failed\n`);
process.exitCode = failed === 0 ? 0 : 1;
