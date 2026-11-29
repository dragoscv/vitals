/**
 * The first-run wizard: what this computer is missing, built over the
 * prerequisites catalogue rather than over a second list of requirements.
 *
 * # It is the Prerequisites tab, opened early
 *
 * The list, the detection and the install vectors all come from
 * `settings/apps/catalogue.ts` through `usePrerequisites`, exactly as the tab
 * does. Adding an application to the catalogue is the only step needed for it
 * to be mentioned here — nothing in this file names one. Where the catalogue
 * can install (`canInstall`), the row installs; where it cannot, the row opens
 * the Prerequisites tab instead of offering a button that would do nothing.
 *
 * # It is honest about what it did not measure
 *
 * With no Tauri host — the browser build, the site — nothing can be read and
 * every entry comes back `unknown`. That is a state, not an empty list: the
 * missing step says it could not check this computer and shows the catalogue
 * with its “not checked” badges, rather than claiming nothing is missing.
 *
 * # It never blocks the window
 *
 * A non-modal panel, not a dialog: the dashboard behind it stays usable, and
 * Escape, the × and Skip all close it. It is the one overlay in this app that
 * deliberately does not trap focus — a first run that hijacked the window is
 * the failure this feature exists to avoid. Focus still moves in on open and
 * back to where it was on close, so the whole panel is reachable and
 * dismissible from the keyboard.
 */

import { X } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { Badge, Button, IconButton, Spinner } from '@vitals/ui';

import { canInstall, type PrereqState, type Prerequisite } from '../settings/apps/catalogue';
import {
  usePrerequisites,
  type PrereqHost,
  type PrereqReading,
} from '../settings/apps/usePrerequisites';
import { useSettings } from '../settings/store';
import { openSettingsAt } from '../shell/navigation';
import { SHELL_NS } from '../shell/strings';
import { ONBOARDING_NS } from './strings';

/** The three steps, in order. The last is where the tour ends. */
export const ONBOARDING_STEPS = ['welcome', 'missing', 'done'] as const;
type Step = (typeof ONBOARDING_STEPS)[number];

/**
 * How each catalogue state reads as a badge.
 *
 * `unknown` is a warning tone on purpose: an unmeasured entry and a genuinely
 * installed one must not look the same, which is the whole reason the state
 * exists.
 */
const STATE_TONE: Readonly<Record<PrereqState, 'ok' | 'neutral' | 'warn'>> = {
  running: 'ok',
  installed: 'ok',
  missing: 'neutral',
  unknown: 'warn',
};

export interface OnboardingWizardProps {
  /**
   * Injectable, like the Prerequisites panel's, so the wizard can be driven
   * without a Tauri host. The real app passes nothing.
   */
  readonly host?: PrereqHost;
  /** Injectable catalogue, so a test can prove a new entry appears unaided. */
  readonly entries?: readonly Prerequisite[];
}

/** One catalogue entry: what it is, what it buys, and its single action. */
function EntryRow({
  name,
  blurb,
  state,
  action,
}: {
  readonly name: string;
  readonly blurb: string | null;
  readonly state: PrereqState;
  readonly action: ReactNode;
}) {
  const { t } = useTranslation(SHELL_NS);
  return (
    <li className="flex items-start justify-between gap-3 py-2">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-[var(--color-fg-default)]">{name}</span>
          <Badge tone={STATE_TONE[state]}>{t(`settings.prereq.state.${state}`)}</Badge>
        </div>
        {blurb !== null && <p className="mt-0.5 text-2xs text-[var(--color-fg-muted)]">{blurb}</p>}
      </div>
      <div className="shrink-0">{action}</div>
    </li>
  );
}

export function OnboardingWizard({ host, entries }: OnboardingWizardProps = {}): React.JSX.Element {
  const { t } = useTranslation(ONBOARDING_NS);
  // The catalogue's own wording lives in the shell namespace, beside the
  // catalogue. Resolved here rather than duplicated into this bundle.
  const { t: ts, i18n } = useTranslation(SHELL_NS);
  const { readings, loading, progress, install } = usePrerequisites(host, entries);
  const markSeen = useSettings((state) => state.markOnboardingSeen);
  const [step, setStep] = useState<Step>('welcome');
  const panel = useRef<HTMLDivElement | null>(null);
  const headingId = useId();

  const close = useCallback(() => {
    // The only trace the tour leaves is this flag. Everything else — the open
    // panel, the measured list — goes away with the component.
    markSeen(true);
  }, [markSeen]);

  // Focus into the panel on open, and back to where the user was on close.
  // Escape is bound here rather than on the window: this panel is non-modal,
  // so Escape should mean “close the thing I am in”, not “close whatever is on
  // screen”, and that is exactly what a panel-scoped listener gives.
  useEffect(() => {
    const node = panel.current;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    node?.focus();
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      close();
    };
    node?.addEventListener('keydown', onKeyDown);
    return () => {
      node?.removeEventListener('keydown', onKeyDown);
      // Falls back to the content region when the previously focused element
      // has gone (a screen that unmounted while the tour was open). Without
      // it, dismissing the tour drops a keyboard user at the top of the
      // document.
      const target =
        previous !== null && previous.isConnected
          ? previous
          : document.getElementById('main-content');
      target?.focus();
    };
  }, [close]);

  // What the check found, counted from the same readings the rows render, so
  // the summary cannot disagree with the list.
  let installed = 0;
  let missingCount = 0;
  let unknown = 0;
  for (const reading of readings) {
    if (reading.state === 'running' || reading.state === 'installed') installed += 1;
    else if (reading.state === 'missing') missingCount += 1;
    else unknown += 1;
  }

  // Whether any question could be asked at all. `unknown` is produced only
  // when there is no host, so a single measured reading means the machine was
  // really read.
  const measured = readings.some((reading) => reading.state !== 'unknown');
  const missing = readings.filter((reading) => reading.state === 'missing');

  /** The catalogue's name for an entry, or its id when nothing was written. */
  const nameOf = (entry: Prerequisite): string => {
    const key = `settings.prereq.item.${entry.id}.name`;
    return i18n.exists(key, { ns: SHELL_NS }) ? ts(key) : entry.id;
  };
  /** The catalogue's blurb, or null when there is none. */
  const blurbOf = (entry: Prerequisite): string | null => {
    const key = `settings.prereq.item.${entry.id}.blurb`;
    return i18n.exists(key, { ns: SHELL_NS }) ? ts(key) : null;
  };

  /** The single action for a missing entry: install it, or show it in Settings. */
  const actionFor = (reading: PrereqReading): ReactNode => {
    const { entry } = reading;
    if (!canInstall(entry)) {
      // No package id exists, so there is nothing honest to install. Opening
      // the Prerequisites tab is the action that can actually help.
      return (
        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            openSettingsAt('prerequisites');
          }}
        >
          {t('missing.openPrerequisites')}
        </Button>
      );
    }
    const current = progress[entry.id];
    if (current !== undefined && current.done) {
      return current.ok === true ? (
        <Badge tone="ok" role="status">
          {t('missing.installed')}
        </Badge>
      ) : (
        <span role="status" className="text-2xs text-[var(--color-danger-text)]">
          {t('missing.installFailed')}
        </span>
      );
    }
    return (
      <Button
        variant="secondary"
        size="sm"
        // In flight as soon as a progress entry exists and is not finished.
        loading={current !== undefined}
        loadingLabel={t('missing.installing')}
        onClick={() => void install(entry)}
      >
        {t('missing.install')}
      </Button>
    );
  };

  const stepIndex = ONBOARDING_STEPS.indexOf(step);
  const isLast = stepIndex === ONBOARDING_STEPS.length - 1;
  const advance = (): void => {
    if (isLast) {
      close();
      return;
    }
    setStep(ONBOARDING_STEPS[stepIndex + 1] ?? 'done');
  };
  const primaryLabel = isLast ? t('finish') : t('next');

  // A region, not a dialog. The panel does not trap focus and does not block
  // the screen behind it, so `role="dialog"` described something it is not —
  // and a modal role on a corner panel makes every global
  // `getByRole('dialog')` ambiguous. That is not hypothetical: the e2e suite
  // looks dialogs up that way in three files, and the first browser
  // measurement of the Settings dialog resolved to this tour instead of to the
  // dialog (2026-11-29).
  return (
    <div
      ref={panel}
      role="region"
      aria-labelledby={headingId}
      tabIndex={-1}
      data-onboarding-step={step}
      // Bottom-right and above the content but below a modal dialog (z-50), so
      // opening Settings from here covers the tour rather than fighting it.
      className="fixed right-4 bottom-4 z-40 flex max-h-[calc(100dvh-2rem)] w-[min(26rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-[var(--radius-widget)] border border-[var(--color-border-default)] bg-[var(--color-bg-raised)] text-[var(--color-fg-default)] shadow-[var(--shadow-overlay)] focus:outline-none"
    >
      <header className="flex shrink-0 items-start gap-2 border-b border-[var(--color-border-subtle)] px-4 py-3">
        <h2 id={headingId} className="min-w-0 flex-1 text-sm font-semibold">
          {t('title')}
        </h2>
        <IconButton label={t('close')} icon={<X />} variant="ghost" size="md" onClick={close} />
      </header>

      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain px-4 py-3">
        {step === 'welcome' && (
          <>
            <h3 className="text-sm font-semibold">{t('welcome.heading')}</h3>
            <p className="text-2xs text-[var(--color-fg-muted)]">{t('welcome.body')}</p>
            <p className="pt-1 text-2xs text-[var(--color-fg-subtle)]">
              {loading
                ? t('missing.checking')
                : t('summary', { installed, missing: missingCount, unknown })}
            </p>
          </>
        )}

        {step === 'missing' && (
          <>
            <h3 className="text-sm font-semibold">{t('missing.heading')}</h3>
            {loading ? (
              <p className="flex items-center gap-2 text-2xs text-[var(--color-fg-muted)]">
                <Spinner />
                {t('missing.checking')}
              </p>
            ) : !measured ? (
              <>
                <p className="text-2xs font-medium text-[var(--color-fg-default)]">
                  {t('missing.notMeasuredTitle')}
                </p>
                <p className="text-2xs text-[var(--color-fg-muted)]">
                  {t('missing.notMeasuredBody')}
                </p>
                {/* The catalogue is still shown, with its “not checked”
                    badges — never an empty list where a measurement was
                    expected and none could be taken. */}
                <ul className="divide-y divide-[var(--color-border-subtle)] pt-1">
                  {readings.map((reading) => (
                    <EntryRow
                      key={reading.entry.id}
                      name={nameOf(reading.entry)}
                      blurb={blurbOf(reading.entry)}
                      state={reading.state}
                      action={null}
                    />
                  ))}
                </ul>
              </>
            ) : missing.length === 0 ? (
              <p className="text-2xs text-[var(--color-fg-muted)]">{t('missing.none')}</p>
            ) : (
              <>
                <p className="text-2xs text-[var(--color-fg-muted)]">{t('missing.body')}</p>
                <ul className="divide-y divide-[var(--color-border-subtle)] pt-1">
                  {missing.map((reading) => (
                    <EntryRow
                      key={reading.entry.id}
                      name={nameOf(reading.entry)}
                      blurb={blurbOf(reading.entry)}
                      state={reading.state}
                      action={actionFor(reading)}
                    />
                  ))}
                </ul>
              </>
            )}
          </>
        )}

        {step === 'done' && (
          <>
            <h3 className="text-sm font-semibold">{t('done.heading')}</h3>
            <p className="text-2xs text-[var(--color-fg-muted)]">{t('done.body')}</p>
          </>
        )}
      </div>

      <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--color-border-subtle)] px-4 py-3">
        <div className="flex items-center gap-2">
          {!isLast && (
            <Button variant="ghost" size="sm" onClick={close}>
              {t('skip')}
            </Button>
          )}
          {step === 'missing' && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                openSettingsAt('prerequisites');
              }}
            >
              {t('openPrerequisites')}
            </Button>
          )}
        </div>
        <div className="flex items-center gap-2">
          {stepIndex > 0 && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setStep(ONBOARDING_STEPS[stepIndex - 1] ?? 'welcome');
              }}
            >
              {t('back')}
            </Button>
          )}
          <Button variant="primary" size="sm" onClick={advance}>
            {primaryLabel}
          </Button>
        </div>
      </footer>
    </div>
  );
}
