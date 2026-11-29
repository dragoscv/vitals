/**
 * Measures what the render budget cannot: the time between the pointer landing
 * on Settings and the frame that shows the dialog, in a real browser engine.
 *
 * The budget test (src/settings/SettingsDialog.budget.test.ts) renders into
 * happy-dom, which does no layout and no paint, so it can catch a render that
 * got heavy and cannot catch a dialog that got slow to appear. This script is
 * the other half.
 *
 * Three things it does that a naive version does not, each learned by getting
 * it wrong (2026-11-29):
 *
 * 1. It retries the click. The dialog is behind a dynamic import, and a click
 *    landing in the first few hundred milliseconds after the sidebar appears is
 *    lost outright — the dialog simply never opens. The e2e suite retries for
 *    the same reason (`e2e/dialogs.spec.ts`).
 * 2. It dismisses the first-run tour, waiting for it first. The tour is on
 *    screen in a browser with no Tauri host behind it, because nothing is
 *    persisted and it therefore opens on every load. Checking for it before it
 *    hydrates finds nothing and leaves it to arrive later, on top of the
 *    measurement.
 * 3. It reads the paint marks only once they exist. They land two animation
 *    frames after the element appears, so reading on the line after
 *    `waitFor('visible')` races them and reports "no timing" for a cycle that
 *    measured perfectly well.
 *
 * What it measures, precisely: from the `pointerdown` that starts the
 * interaction to the second animation frame after the dialog element entered
 * the DOM. That frame is the first one that can have painted it. It is NOT
 * input-to-photon latency, it is not a cold start, and it is the dev server: a
 * packaged build has pre-bundled modules and no transform on the first click.
 * Read the number as a regression guard, not as a figure to quote.
 *
 * Usage: node scripts/measure-settings-open.mjs [--cycles 7] [--json]
 */
import { spawn } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const desktopDir = join(repoRoot, 'apps', 'desktop');
const PORT = Number(process.env['VITALS_PERF_PORT'] ?? '5391');
const BASE_URL = `http://localhost:${String(PORT)}`;

const argv = process.argv.slice(2);
const cycles = Number(argv[argv.indexOf('--cycles') + 1]) || 7;
const asJson = argv.includes('--json');

/** The Settings dialog. Unambiguous now that the tour is a region. */
const SETTINGS_DIALOG = '[role="dialog"]';

/**
 * Chromium, required from inside the desktop workspace.
 *
 * `require`, not `import`: `@playwright/test` is CommonJS and its `chromium`
 * export does not survive ESM interop here, so an `import` yields a namespace
 * without it and fails at launch with "Cannot read properties of undefined".
 */
function loadChromium() {
  const requireFromDesktop = createRequire(join(desktopDir, 'package.json'));
  for (const name of ['@playwright/test', 'playwright-core', 'playwright']) {
    try {
      const loaded = requireFromDesktop(name);
      if (loaded?.chromium !== undefined) return loaded.chromium;
    } catch {
      // Not installed here; try the next name.
    }
  }
  throw new Error(
    `none of @playwright/test, playwright-core or playwright is installed in ${desktopDir} — run "pnpm install"`,
  );
}

async function waitForServer(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(BASE_URL);
      if (response.ok) return;
    } catch {
      // Not listening yet.
    }
    await new Promise((done) => setTimeout(done, 200));
  }
  throw new Error(`the dev server did not answer on ${BASE_URL} within ${String(timeoutMs)} ms`);
}

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
};

const round = (value) => Math.round(value * 10) / 10;

/** Waits for the tour to hydrate, then dismisses it the way a user would. */
async function dismissTour(page) {
  const tour = page.locator('[data-onboarding-step]');
  await tour.waitFor({ state: 'visible', timeout: 10_000 }).catch(() => undefined);
  if ((await tour.count()) === 0) return;
  await page.evaluate(() => document.querySelector('[data-onboarding-step]')?.focus());
  await page.keyboard.press('Escape');
  await tour.waitFor({ state: 'detached', timeout: 5_000 }).catch(() => {
    throw new Error('the first-run tour did not close on Escape, so nothing here is measurable');
  });
}

/** Opens Settings, retrying the click the way the e2e suite does. */
async function openSettings(page) {
  const trigger = page.getByRole('button', { name: /^(Settings|Open settings)$/ });
  const dialog = page.locator(SETTINGS_DIALOG);
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    await trigger.click();
    const visible = await dialog
      .waitFor({ state: 'visible', timeout: 20_000 })
      .then(() => true)
      .catch(() => false);
    if (visible) return dialog;
    await page.waitForSelector('[data-nav-item]');
  }
  const onScreen = await page.evaluate(() =>
    Array.from(document.querySelectorAll('[role="dialog"], [data-onboarding-step]')).map((el) => ({
      role: el.getAttribute('role'),
      step: el.getAttribute('data-onboarding-step'),
      size: `${String(Math.round(el.getBoundingClientRect().width))}x${String(Math.round(el.getBoundingClientRect().height))}`,
    })),
  );
  throw new Error(`the Settings dialog never appeared. On screen: ${JSON.stringify(onScreen)}`);
}

/**
 * Reads a record once its paint mark exists.
 *
 * The marks land two animation frames after the element appears, so reading on
 * the line after the element becomes visible races them.
 */
async function readRecord(page, key) {
  await page.evaluate(async (name) => {
    const deadline = performance.now() + 2_000;
    while (performance.now() < deadline) {
      const record = globalThis.__vitalsPerf[name];
      if (record !== null && record !== undefined && record.paintedAt !== null) return;
      await new Promise((done) => requestAnimationFrame(() => done(undefined)));
    }
  }, key);
  return page.evaluate((name) => globalThis.__vitalsPerf[name], key);
}

/** Runs in the page. Returns nothing: the record is read back separately. */
function installProbes() {
  const target = globalThis;
  const selector = '[role="dialog"]';
  target.__vitalsPerf = { open: null, close: null };

  target.__vitalsPerfOpen = () => {
    const record = { pointerAt: null, insertedAt: null, paintedAt: null, longTaskMs: 0 };
    target.__vitalsPerf.open = record;

    document.addEventListener(
      'pointerdown',
      () => {
        if (record.pointerAt === null) record.pointerAt = performance.now();
      },
      { capture: true, once: true },
    );

    let observer = null;
    try {
      observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) record.longTaskMs += entry.duration;
      });
      observer.observe({ entryTypes: ['longtask'] });
    } catch {
      observer = null; // longtask is Chromium-only; the rest still measures.
    }

    const watcher = new MutationObserver(() => {
      if (document.querySelector(selector) === null || record.insertedAt !== null) return;
      record.insertedAt = performance.now();
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          record.paintedAt = performance.now();
          watcher.disconnect();
          if (observer !== null) observer.disconnect();
        });
      });
    });
    watcher.observe(document.body, { childList: true, subtree: true });
    return true;
  };

  target.__vitalsPerfClose = () => {
    if (document.querySelector(selector) === null) return false;
    const record = { keyAt: performance.now(), removedAt: null, paintedAt: null };
    target.__vitalsPerf.close = record;
    const watcher = new MutationObserver(() => {
      if (document.querySelector(selector) !== null || record.removedAt !== null) return;
      record.removedAt = performance.now();
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          record.paintedAt = performance.now();
          watcher.disconnect();
        });
      });
    });
    watcher.observe(document.body, { childList: true, subtree: true });
    return true;
  };

  return true;
}

const vite = spawn('pnpm', ['exec', 'vite', '--port', String(PORT), '--strictPort'], {
  cwd: desktopDir,
  shell: true,
  stdio: ['ignore', 'pipe', 'pipe'],
});

let browser = null;
try {
  await waitForServer(120_000);
  browser = await loadChromium().launch();
  // Reduced motion, as the e2e suite does: the route fade and the navigation
  // View Transition are skipped, so a measurement never lands on a half-faded
  // frame whose geometry is mid-animation.
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();

  // One discarded cycle: the first click pays for Vite transforming the whole
  // settings tree, which is a property of the dev server and not of the dialog.
  // Excluded here and named in the report rather than averaged into the number.
  const openMs = [];
  const closeMs = [];
  const longTaskMs = [];
  const runs = cycles + 1;

  for (let run = 0; run < runs; run += 1) {
    // Absolute on purpose: `baseURL` comes from the Playwright config the suite
    // runs under, and this script is not a test.
    await page.goto(BASE_URL);
    await page.waitForSelector('[data-nav-item]');
    await dismissTour(page);
    await page.evaluate(installProbes);
    await page.evaluate(() => globalThis.__vitalsPerfOpen());

    const dialog = await openSettings(page);
    const opened = await readRecord(page, 'open');

    await page.evaluate(() => globalThis.__vitalsPerfClose());
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden', timeout: 10_000 });
    const closed = await readRecord(page, 'close');

    if (run === 0) continue;
    const open =
      opened.pointerAt !== null && opened.paintedAt !== null
        ? opened.paintedAt - opened.pointerAt
        : null;
    const close =
      closed.removedAt !== null && closed.paintedAt !== null
        ? closed.paintedAt - closed.keyAt
        : null;
    if (open === null || close === null) throw new Error(`cycle ${String(run)} produced no timing`);
    openMs.push(open);
    closeMs.push(close);
    longTaskMs.push(opened.longTaskMs);
  }

  const summary = {
    cycles: openMs.length,
    openMedianMs: round(median(openMs)),
    openMinMs: round(Math.min(...openMs)),
    openMaxMs: round(Math.max(...openMs)),
    closeMedianMs: round(median(closeMs)),
    longTaskMedianMs: round(median(longTaskMs)),
    engine: 'chromium (headless), reduced motion, Vite dev server',
  };

  if (asJson) {
    console.log(JSON.stringify({ ...summary, openMs: openMs.map(round) }, null, 2));
  } else {
    console.log(`cycles                  ${String(summary.cycles)}`);
    console.log(`open, median            ${String(summary.openMedianMs)} ms`);
    console.log(
      `open, range             ${String(summary.openMinMs)} - ${String(summary.openMaxMs)} ms`,
    );
    console.log(`close, median           ${String(summary.closeMedianMs)} ms`);
    console.log(`long tasks during open  ${String(summary.longTaskMedianMs)} ms`);
    console.log(`per-cycle open          ${openMs.map(round).join(', ')} ms`);
  }

  const out = join(repoRoot, '.copilot-tmp', 'settings-paint.json');
  writeFileSync(
    out,
    `${JSON.stringify({ ...summary, openMs: openMs.map(round), closeMs: closeMs.map(round) }, null, 2)}\n`,
  );
  console.log(`written to ${out}`);

  // Read back, so a truncated write is a loud failure rather than a silent one.
  JSON.parse(readFileSync(out, 'utf8'));
} finally {
  if (browser !== null) await browser.close();
  vite.kill();
  // Vite leaves this behind on Windows when killed directly.
  rmSync(join(desktopDir, 'node_modules', '.vite', 'deps_temp'), { recursive: true, force: true });
}
