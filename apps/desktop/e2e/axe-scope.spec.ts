/**
 * The scoped-scan diagnostic has to be worth more than the failure it replaces,
 * and the flake it was written for has to be given a chance to happen.
 *
 * `expectNoBlockingViolations(page, { include })` failed once in thirteen runs
 * with axe's bare `No elements found for include in page Context`: the dialog
 * was gone when axe resolved its context, and nothing said why. The scan now
 * checks the scope itself and reports what a page-side recorder saw, so the
 * first test here asserts that a genuinely missing scope produces those facts —
 * a diagnostic that only appears in a one-in-thirteen run is a diagnostic
 * nobody has ever seen work.
 *
 * The second test buys more chances for the flake than thirteen separate runs
 * would, for one run's cost: twenty-four fresh navigations, each opening the
 * dialog and scanning it, instead of twenty-four job submissions. It is also a
 * real guard — if something starts dismissing the dialog before a scan, this
 * goes red on every run rather than once in thirteen.
 */
import { expect, test } from '@playwright/test';

import {
  expectNoBlockingViolations,
  readDismissalTrace,
  watchDismissalsHere,
  watchDismissalsOnEachPage,
} from './axe';
import { DIAGNOSIS } from './diagnosis-fixture';
import { installFakeHost } from './fakeHost';
import { openRoute, visibleRoute } from './support';

test('a dismissed dialog makes the scoped scan report the scope and why it went', async ({
  page,
}) => {
  await installFakeHost(page, { locale: 'en', diagnosis: DIAGNOSIS });
  await openRoute(page, 'dashboard');

  const ask = visibleRoute(page).getByRole('button', { name: 'Why is my PC slow?' });
  await expect(ask).toBeEnabled();
  await watchDismissalsHere(page);
  await ask.click();

  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();

  // The dismissal a user performs. Radix then unmounts the content, which is
  // the state the flake was found in.
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  // The scan cannot succeed — its scope is gone. What matters is that it says
  // so, names the scope, and reports the events that removed it.
  const failure = await expectNoBlockingViolations(page, { include: '[role="dialog"]' }).then(
    () => 'the scan passed, so the scope was not really missing',
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  );

  expect(failure).toContain('the scan scope [role="dialog"] is not in the document');
  expect(failure).toContain('matched 0 element(s) when the scan ran');
  expect(failure).toContain('dialog removals seen: 1');
  expect(failure).toContain('key=Escape');
});

test('every fresh opening of the diagnosis dialog is still open when it is scanned', async ({
  page,
}) => {
  // Twenty-four navigations, each with a fresh Vite document and a fresh
  // dialog. The suite's 60 s per-test budget is for one interaction; this is
  // two dozen, so the budget is raised here rather than in the config.
  test.setTimeout(300_000);

  // Installed for every document, because each iteration navigates and a
  // recorder installed once would go quiet after the first.
  await watchDismissalsOnEachPage(page);
  await installFakeHost(page, { locale: 'en', diagnosis: DIAGNOSIS });

  for (let attempt = 1; attempt <= 24; attempt += 1) {
    await openRoute(page, 'dashboard');

    const ask = visibleRoute(page).getByRole('button', { name: 'Why is my PC slow?' });
    await expect(ask).toBeEnabled();
    await ask.click();

    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('chrome.exe')).toBeVisible();

    // Named so a failure says which of the twenty-four openings went wrong;
    // the scan's own message then reports what the recorder saw.
    await test.step(`attempt ${String(attempt)}`, async () => {
      await expectNoBlockingViolations(page, { include: '[role="dialog"]' });

      // The scan only notices a dialog that has already gone. This notices the
      // dismissal itself, which is the event worth naming, and it is read
      // before the Escape below so the close this loop performs is not counted.
      const trace = await readDismissalTrace(page);
      expect(trace, 'the dismissal recorder must be installed before this scan').not.toBeNull();
      // `?? undefined` deliberately: a recorder that was never installed must
      // fail here rather than read as "no dismissals happened".
      expect(
        trace?.removals,
        `nothing may have dismissed the dialog: ${JSON.stringify(trace)}`,
      ).toBe(0);
    });

    // The next iteration navigates anyway, but closing the dialog as a user
    // does keeps each attempt starting from the same state as the first.
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  }
});
