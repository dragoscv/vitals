import { expect, test } from '@playwright/test';

import { expectNoBlockingViolations, watchDismissalsHere } from './axe';
import { DIAGNOSIS } from './diagnosis-fixture';
import { installFakeHost } from './fakeHost';
import { openRoute, routes, visibleRoute } from './support';

for (const route of routes) {
  test(`${route.id} has no serious or critical WCAG 2.2 AA violations`, async ({ page }) => {
    await openRoute(page, route.id);

    // The whole document, not only the screen: the sidebar and title bar are
    // on every screen, and a contrast failure there is a failure everywhere.
    await expectNoBlockingViolations(page);
  });
}

test('the diagnosis dialog has no serious or critical WCAG 2.2 AA violations', async ({ page }) => {
  await installFakeHost(page, { locale: 'en', diagnosis: DIAGNOSIS });
  await openRoute(page, 'dashboard');

  // The question is asked from the dashboard's front door, which stays closed
  // until the first frame arrives — the fake host sends one, so it opens.
  const ask = visibleRoute(page).getByRole('button', { name: 'Why is my PC slow?' });
  await expect(ask).toBeEnabled();
  // Installed while the dialog is still shut, so a dismissal is recorded from
  // the first moment the dialog exists.
  await watchDismissalsHere(page);
  await ask.click();

  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  // The verdict, not the "Looking…" spinner: the dialog is only worth scanning
  // once the answer it exists to show has rendered.
  await expect(dialog.getByText('chrome.exe')).toBeVisible();

  await expectNoBlockingViolations(page, { include: '[role="dialog"]' });
});

test('the HUD overlay has no serious or critical WCAG 2.2 AA violations', async ({ page }) => {
  // The overlay subscribes to the same `vitals://frame` event the desktop does,
  // so the fake host gives it real readings rather than three em dashes.
  await installFakeHost(page, { locale: 'en' });
  await page.goto('/hud.html');
  // Three numbers and a toolbar that is hidden until hover — present, focusable
  // and readable to a screen reader even while the mouse is elsewhere.
  await expect(page.getByRole('button', { name: 'Hide the overlay' })).toBeVisible();

  // Both the overlay and its page are transparent on purpose (it floats over
  // the desktop), so axe has nothing to composite the 82 %-opaque panel against
  // and assumes white — a canvas the overlay never sits on. Paint a
  // representative dark desktop (the product's own base colour) so the contrast
  // rule measures the panel as it is actually seen.
  await page.addStyleTag({ content: 'html,body{background:#1c1c1f !important}' });

  await expectNoBlockingViolations(page);
});

test('the phone page with a paired PC has no serious or critical WCAG 2.2 AA violations', async ({
  page,
}) => {
  // The phone reads its pairings from localStorage rather than the Tauri host,
  // so the fixture installer seeds them: a pairing makes the page render a
  // machine card instead of its empty state. The PC itself is never reached —
  // the card shows its connection state, which is all the scan needs.
  await installFakeHost(page, {
    locale: 'en',
    pairings: [
      {
        id: 'http://127.0.0.1:9',
        baseUrl: 'http://127.0.0.1:9',
        token: 'a-pairing-token-for-the-accessibility-scan',
        name: 'DESK-01',
        addedAt: 0,
        readOnly: true,
      },
    ],
  });
  await page.goto('/mobile.html');
  await expect(page.getByRole('heading', { name: 'Machines' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'DESK-01' })).toBeVisible();

  // Nothing is allowed here on purpose. The active tab draws its label with
  // `--color-accent-text` rather than the fill accent, because the fill accent
  // measured 4.08:1 on `bg-subtle` in the light theme (`#22864a` on `#f0f2f4`) —
  // below AA's 4.5:1 at 11 px. Switching it back must fail this test, not be
  // absorbed by an allowance.
  await expectNoBlockingViolations(page);
});
