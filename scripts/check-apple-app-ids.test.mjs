#!/usr/bin/env node
// check-apple-app-ids.test — proves the gate reads code and not prose.
//
// A gate that scans source for an id is only worth having if it can tell an
// ADDRESS from a HISTORY. The finding it was written for (four scripts still
// naming the retired Mac record after S30-01) was a real address in real code,
// while the same id in a comment, a URL inside a comment, an ADR or the tracker
// is exactly where it deserves to stay. So every arm below is a pair: the id in
// code fails, the same id in prose passes.
//
// Run: node scripts/check-apple-app-ids.test.mjs   (exits non-zero if any check fails)
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CURRENT, RETIRED, codeOnly, idsIn, scan } from './check-apple-app-ids.mjs';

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

const RETIRED_ID = RETIRED[0];
const CURRENT_ID = CURRENT[0];
// Assembled, not written out: this test file is itself scanned by the gate, and
// a literal address in it would be reported as a finding of its own.
const UNKNOWN_ID = ['1234', '567890'].join('');
const dir = mkdtempSync(join(tmpdir(), 'apple-ids-'));
const write = (rel, text) => {
  const path = join(dir, rel);
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
};
try {
  // --- the finding this gate exists for -----------------------------------
  write('store.mjs', `const APP = '${RETIRED_ID}';\n`);
  write('nested/deep.ps1', `$appId = "${RETIRED_ID}"\n`);

  // --- the same id where it belongs: prose --------------------------------
  write(
    'comment.mjs',
    `// The Mac used to be ${RETIRED_ID} before S30-01 (ADR 0057).\nconst APP = '${CURRENT_ID}';\n`,
  );
  write('block.mjs', `/* history: record ${RETIRED_ID} was taken off sale */\n`);
  write('comment.ps1', `# was ${RETIRED_ID}, now ${CURRENT_ID}\n<#\n  also ${RETIRED_ID}\n#>\n`);
  write(
    'link.mjs',
    `// https://appstoreconnect.apple.com/apps/${RETIRED_ID}/appstore\nconst APP = '${CURRENT_ID}';\n`,
  );

  // --- an App Store Connect URL is an address, "//" or not ---------------
  write(
    'url-in-code.mjs',
    `const u = 'https://api.appstoreconnect.apple.com/v1/apps/${RETIRED_ID}/appStoreVersions';\n`,
  );

  // --- ...but a ten-digit number that is not an id is not one -------------
  write('math.mjs', `const lc = Math.pow(L + 0.3963377774 * a, 3);\n`);
  write('time.mjs', `const now = 1700000000;\n`);

  // --- an id nobody declared ---------------------------------------------
  write('unknown.mjs', `const APP = '${UNKNOWN_ID}';\n`);

  // --- files that are not scripts are not scanned -------------------------
  write('notes.md', `the old record ${RETIRED_ID}\n`);
  write('data.json', `{"app":"${RETIRED_ID}"}\n`);

  const found = scan(dir);
  const by = (file) => found.filter((f) => f.file === file);
  check('a retired id in code fails', by('store.mjs').length === 1);
  check('the finding names the kind', by('store.mjs')[0]?.kind === 'retired');
  check('the finding names the line', by('store.mjs')[0]?.line === 1);
  check('nested directories are walked', by('nested/deep.ps1').length === 1);
  check('a line comment is prose', by('comment.mjs').length === 0);
  check('a block comment is prose', by('block.mjs').length === 0);
  check('a PowerShell comment is prose', by('comment.ps1').length === 0);
  check('a URL inside a comment is prose', by('link.mjs').length === 0);
  check('an App Store Connect URL in code is an address', by('url-in-code.mjs').length === 1);
  check('an OKLCH coefficient is not an id', by('math.mjs').length === 0);
  check('a Unix timestamp is not an id', by('time.mjs').length === 0);
  check('an undeclared id fails', by('unknown.mjs')[0]?.kind === 'unknown');
  check('markdown and json are not scanned', by('notes.md').length + by('data.json').length === 0);
  check(
    'the current id alone is not a finding',
    found.every((f) => f.id !== CURRENT_ID),
  );

  // --- non-vacuity: the scanner read the fixtures at all -------------------
  check(
    `the scan found exactly the four code addresses (found ${found.length})`,
    found.length === 4,
  );

  // --- the helper itself, on the two shapes that cost the most ------------
  check(
    'https:// is not a comment',
    codeOnly(`x = 'https://a.test/keep';\n`, '.mjs').includes('keep'),
  );
  check('x // y is a comment', idsIn(`x = 1 // ${RETIRED_ID}\n`, '.mjs').length === 0);
  check(
    'a hash inside a string is not treated as a comment',
    codeOnly(`$u = 'http://x#${RETIRED_ID}'\n`, '.ps1').includes(RETIRED_ID),
  );

  // --- and the real tree is clean, which is the state this gate asserts ---
  const real = scan(join(import.meta.dirname, '..', 'scripts'));
  check(`the repository has no stale id in scripts/ (found ${real.length})`, real.length === 0);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

process.stdout.write(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
