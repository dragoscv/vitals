/**
 * The axe scan every accessibility spec uses, plus the evidence a scoped scan
 * needs to explain itself when it fails.
 *
 * It lives here rather than inside `a11y.spec.ts` because a second spec
 * exercises the failure path of the scope check, and a copy of the guard would
 * be a second thing to keep in step — the copy that is never mutated is the
 * one that silently stops protecting anything.
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

/** WCAG 2.2 AA, which the repo's accessibility rule commits to. */
export const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/**
 * Serious and critical only. Moderate and minor findings are real, but they
 * are mostly best-practice advice, and a gate that fails on them gets
 * disabled rather than fixed. The blocking set is what stops someone using
 * the screen at all: missing names, unreadable contrast, broken ARIA.
 */
export const BLOCKING = new Set(['serious', 'critical']);

/**
 * What the page-side recorder left behind: the last events that can dismiss a
 * layer, and how often the dialog left the document.
 */
export interface ScanTrace {
  readonly events: readonly string[];
  readonly removals: number;
  readonly activeAtRemoval: string | null;
}

/**
 * Watches the document for the two facts a scoped scan cannot report.
 *
 * A scoped scan failed once in thirteen runs with axe reporting no elements
 * for its include, and axe cannot say why the dialog was gone. A retry would
 * turn that red into a green and destroy the only evidence, so instead this
 * keeps the events that can dismiss a layer — a key, a pointer or a focus
 * arriving outside it — and counts the moment the dialog leaves the DOM. A
 * failing run then names its own cause.
 *
 * Written as a page function so the two installers below share one
 * implementation: a copy that only one of them got would be the copy nobody
 * notices has stopped recording.
 */
function installDismissalRecorder(): void {
  const trace = {
    events: [] as string[],
    removals: 0,
    activeAtRemoval: null as string | null,
  };
  (window as unknown as { __vitalsScanTrace?: typeof trace }).__vitalsScanTrace = trace;

  const describe = (target: EventTarget | null): string => {
    if (!(target instanceof Element)) return target === null ? 'null' : 'a non-element target';
    const where = target.closest('[role="dialog"]') === null ? 'outside' : 'inside';
    return `${where} ${target.getAttribute('role') ?? target.tagName.toLowerCase()}`;
  };

  for (const type of ['keydown', 'pointerdown', 'focusin']) {
    document.addEventListener(
      type,
      (event) => {
        const key = event instanceof KeyboardEvent ? ` key=${event.key}` : '';
        trace.events.push(`${type}${key} ${describe(event.target)}`);
        if (trace.events.length > 12) trace.events.shift();
      },
      true,
    );
  }

  new MutationObserver(() => {
    if (document.querySelector('[role="dialog"]') !== null) return;
    trace.removals += 1;
    trace.activeAtRemoval =
      document.activeElement instanceof Element
        ? (document.activeElement.getAttribute('role') ??
          document.activeElement.tagName.toLowerCase())
        : null;
  }).observe(document.documentElement, { childList: true, subtree: true });
}

/**
 * Records dismissals in the document that is open right now.
 *
 * For a test that drives one page: called before the dialog opens, because the
 * interesting events are the ones that arrive while it is up.
 */
export async function watchDismissalsHere(page: Page): Promise<void> {
  await page.evaluate(installDismissalRecorder);
}

/**
 * Records dismissals in every document this page loads from now on.
 *
 * For a test that reopens the page repeatedly — a fresh navigation discards
 * the previous document's listeners, so a recorder installed once would go
 * quiet after the first iteration and report nothing about the rest.
 */
export async function watchDismissalsOnEachPage(page: Page): Promise<void> {
  await page.addInitScript(installDismissalRecorder);
}

/** The recorder's findings, or a note that it was never installed. */
async function describeScope(page: Page, selector: string): Promise<string> {
  const count = await page.locator(selector).count();
  const trace = await readDismissalTrace(page);
  const lines = [`${selector} matched ${String(count)} element(s) when the scan ran`];
  if (trace === null) {
    lines.push('no dismissal recorder was installed for this scan');
    return lines.join('\n');
  }
  lines.push(`dialog removals seen: ${String(trace.removals)}`);
  lines.push(`active element when it was removed: ${trace.activeAtRemoval ?? '(never removed)'}`);
  lines.push(`last events: ${trace.events.join(' | ') || '(none)'}`);
  return lines.join('\n');
}

/**
 * What the recorder has seen so far, or `null` if it was never installed.
 *
 * A test can assert that nothing dismissed the dialog even when the scan
 * succeeded: a dismissal after a successful scan is invisible to the scan and
 * is still the event this recorder exists to catch.
 */
export async function readDismissalTrace(page: Page): Promise<ScanTrace | null> {
  return await page.evaluate(
    () => (window as unknown as { __vitalsScanTrace?: ScanTrace }).__vitalsScanTrace ?? null,
  );
}

/** A defect accepted on purpose, pinned so it cannot hide a second one. */
export interface KnownViolation {
  /** axe rule id, e.g. `color-contrast`. */
  readonly id: string;
  /** How many offending nodes it must have, so a new node is not absorbed. */
  readonly nodes: number;
}

/**
 * Runs an axe scan and fails with every blocking violation it found.
 *
 * `include` narrows the scan to one element — a dialog, an overlay panel — so
 * a surface that is only part of the document is still checked on its own.
 * `allow` names a defect that is real but lives outside this suite's reach;
 * it is matched on rule AND node count, so a second node failing the same rule
 * is still a failure.
 * Kept in one place so the violation report is formatted once and every scan,
 * whole-page or scoped, asserts the same set.
 */
export async function expectNoBlockingViolations(
  page: Page,
  options: { include?: string; allow?: readonly KnownViolation[] } = {},
): Promise<void> {
  let builder = new AxeBuilder({ page }).withTags(TAGS);
  if (options.include !== undefined) builder = builder.include(options.include);

  // A scoped scan has one failure mode that explains nothing: axe's own
  // `No elements found for include in page Context`, which says the element
  // was absent when the context was resolved but never why. Check the scope
  // ourselves first, and enrich an axe error with the same findings, so a
  // failure names the scope and what happened to it.
  if (options.include !== undefined) {
    const present = await page.locator(options.include).count();
    if (present === 0) {
      throw new Error(
        `the scan scope ${options.include} is not in the document\n${await describeScope(page, options.include)}`,
      );
    }
  }

  let results: Awaited<ReturnType<AxeBuilder['analyze']>>;
  try {
    results = await builder.analyze();
  } catch (error) {
    if (options.include === undefined) throw error;
    const message = error instanceof Error ? error.message : String(error);
    const detail = await describeScope(page, options.include);
    throw new Error(`${message}\n${detail}`, { cause: error });
  }
  const allow = options.allow ?? [];
  const blocking = results.violations.filter(
    (violation) =>
      violation.impact != null &&
      BLOCKING.has(violation.impact) &&
      !allow.some((known) => known.id === violation.id && known.nodes === violation.nodes.length),
  );

  const report = blocking
    .map((violation) => {
      const nodes = violation.nodes
        .map((node) => `    ${node.target.join(' ')}\n      ${node.failureSummary ?? ''}`)
        .join('\n');
      return `[${violation.impact ?? '?'}] ${violation.id}: ${violation.help}\n  ${violation.helpUrl}\n${nodes}`;
    })
    .join('\n\n');

  expect(blocking, report).toEqual([]);
}
