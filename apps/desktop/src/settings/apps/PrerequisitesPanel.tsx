/**
 * The Prerequisites tab: what Vitals works alongside, and what is missing.
 *
 * The list itself lives in `catalogue.ts`, so this file knows nothing about
 * any particular application — it walks `readings` and renders whatever the
 * catalogue says. Adding an entry there is enough; nothing here changes.
 *
 * # The install is one button, one confirmation, and it reports in place
 *
 * Windows Package Manager runs silently, so there is no wizard to walk and
 * nothing to click twice: the button asks once, then becomes the progress
 * indication. A bar whose width is animated, with the installer's own last
 * line beside it, and a morph to a check when the answer comes back. When the
 * installer reports no percentage the bar is indeterminate — a bar stuck at
 * zero reads as a hung install.
 *
 * # Accessibility
 *
 * The progress is a real `progressbar` with `aria-busy` on its row, and the
 * outcome is announced through `role="status"`, because a colour change and a
 * check mark are invisible to a screen reader.
 */

import { Check, Download, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Badge, Button, Spinner, cn } from '@vitals/ui';

import { SHELL_NS } from '../../shell/strings';
import { SettingsSection } from '../SettingsRow';
import { canInstall, prereqGroups, type PrereqState, type Prerequisite } from './catalogue';
import { usePrerequisites, type InstallProgress, type PrereqReading } from './usePrerequisites';

const STATE_TONE: Readonly<Record<PrereqState, 'ok' | 'neutral' | 'warn'>> = {
  running: 'ok',
  installed: 'ok',
  missing: 'neutral',
  unknown: 'warn',
};

export interface PrerequisitesPanelProps {
  /** Injectable so the panel is testable without a Tauri host. */
  readonly host?: Parameters<typeof usePrerequisites>[0];
  /** Where the "connect it instead" link goes. */
  readonly onOpenAccounts?: () => void;
}

export function PrerequisitesPanel({ host, onOpenAccounts }: PrerequisitesPanelProps = {}) {
  const { t } = useTranslation(SHELL_NS);
  const { readings, loading, progress, install } = usePrerequisites(host);

  if (loading) return <Spinner />;

  return (
    <div>
      <SettingsSection title={t('settings.prereq.title')}>
        <p className="py-2 text-2xs text-[var(--color-fg-muted)]">{t('settings.prereq.intro')}</p>
      </SettingsSection>

      {prereqGroups.map((group) => {
        const inGroup = readings.filter((reading) => reading.entry.group === group);
        if (inGroup.length === 0) return null;
        return (
          <SettingsSection key={group} title={t(`settings.prereq.group.${group}`)}>
            <ul className="divide-y divide-[var(--color-border-subtle)]">
              {inGroup.map((reading) => (
                <Row
                  key={reading.entry.id}
                  reading={reading}
                  progress={progress[reading.entry.id]}
                  onInstall={() => void install(reading.entry)}
                  onOpenAccounts={onOpenAccounts}
                />
              ))}
            </ul>
          </SettingsSection>
        );
      })}
    </div>
  );
}

function Row({
  reading,
  progress,
  onInstall,
  onOpenAccounts,
}: {
  readonly reading: PrereqReading;
  readonly progress: InstallProgress | undefined;
  readonly onInstall: () => void;
  readonly onOpenAccounts?: (() => void) | undefined;
}) {
  const { t } = useTranslation(SHELL_NS);
  const [confirming, setConfirming] = useState(false);
  const { entry, state, version, foundName } = reading;
  const installing = progress !== undefined && !progress.done;
  const finished = progress?.done === true && progress.ok === true;
  const failed = progress?.done === true && progress.ok === false;

  return (
    <li className="flex items-start justify-between gap-4 py-2.5" aria-busy={installing}>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-[var(--color-fg-default)]">
            {t(`settings.prereq.item.${entry.id}.name`)}
          </span>
          <Badge tone={finished ? 'ok' : STATE_TONE[state]}>
            {t(`settings.prereq.state.${state}`)}
          </Badge>
          {version !== null && (
            <span className="tnum font-mono text-2xs text-[var(--color-fg-subtle)]">{version}</span>
          )}
        </div>
        <p className="mt-0.5 text-2xs text-[var(--color-fg-muted)]">
          {/* The registry's own wording, which is what the user sees in
              Settings → Apps; without it a match looks arbitrary. */}
          {foundName !== null && foundName !== t(`settings.prereq.item.${entry.id}.name`)
            ? t('settings.prereq.matchedAs', { name: foundName })
            : t(`settings.prereq.item.${entry.id}.blurb`)}
        </p>
        {installing && progress.line !== null && (
          <p className="mt-0.5 truncate text-2xs text-[var(--color-fg-subtle)]">{progress.line}</p>
        )}
        {failed && (
          <p role="alert" className="mt-0.5 text-2xs text-[var(--color-danger-text)]">
            {progress.error ?? t('settings.prereq.failed')}
          </p>
        )}
      </div>

      <div className="w-40 shrink-0">
        <Action
          entry={entry}
          installing={installing}
          finished={finished}
          failed={failed}
          percent={progress?.percent ?? null}
          confirming={confirming}
          onConfirm={() => {
            setConfirming(true);
          }}
          onCancel={() => {
            setConfirming(false);
          }}
          onInstall={() => {
            setConfirming(false);
            onInstall();
          }}
          onOpenAccounts={onOpenAccounts}
        />
      </div>
    </li>
  );
}

function Action({
  entry,
  installing,
  finished,
  failed,
  percent,
  confirming,
  onConfirm,
  onCancel,
  onInstall,
  onOpenAccounts,
}: {
  readonly entry: Prerequisite;
  readonly installing: boolean;
  readonly finished: boolean;
  readonly failed: boolean;
  readonly percent: number | null;
  readonly confirming: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
  readonly onInstall: () => void;
  readonly onOpenAccounts?: (() => void) | undefined;
}) {
  const { t } = useTranslation(SHELL_NS);

  if (installing) {
    return (
      <div
        role="progressbar"
        aria-label={t('settings.prereq.installing', {
          name: t(`settings.prereq.item.${entry.id}.name`),
        })}
        {...(percent !== null && {
          'aria-valuenow': percent,
          'aria-valuemin': 0,
          'aria-valuemax': 100,
        })}
        className="rounded-[var(--radius-control)] border border-[var(--color-border-subtle)] p-2"
      >
        <div className="h-1 w-full overflow-hidden rounded-full bg-[var(--color-bg-inset)]">
          {percent === null ? (
            <div className="h-full w-1/3 animate-pulse rounded-full bg-[var(--color-accent)] motion-reduce:animate-none" />
          ) : (
            <div
              className="h-full rounded-full bg-[var(--color-accent)] transition-[width] duration-300 ease-out motion-reduce:transition-none"
              style={{ width: `${Math.min(100, Math.max(0, percent))}%` }}
            />
          )}
        </div>
        <p className="mt-1 truncate text-2xs text-[var(--color-fg-muted)]">
          {t('settings.prereq.installing', { name: t(`settings.prereq.item.${entry.id}.name`) })}
        </p>
      </div>
    );
  }

  if (finished) {
    return (
      <p
        role="status"
        className={cn(
          'flex items-center gap-1.5 text-2xs text-[var(--color-ok-text)]',
          'transition-opacity duration-300 ease-out motion-reduce:transition-none',
        )}
      >
        <Check aria-hidden="true" className="size-4" />
        {t('settings.prereq.installed')}
      </p>
    );
  }

  if (!canInstall(entry)) {
    // The truth about the owner's own applications until they publish a
    // package: Vitals cannot install what has no id to install from. Saying so
    // is better than a button that fails, and the account entry still has
    // somewhere useful to go.
    return (
      <div className="flex flex-col items-end gap-1">
        <p className="text-right text-2xs text-[var(--color-fg-subtle)]">
          {t('settings.prereq.notPublished')}
        </p>
        {entry.link !== undefined && onOpenAccounts !== undefined && (
          <Button variant="ghost" size="sm" onClick={onOpenAccounts}>
            {t('settings.prereq.openAccounts')}
          </Button>
        )}
      </div>
    );
  }

  if (confirming) {
    return (
      <div className="flex flex-col items-end gap-1">
        <p className="text-right text-2xs">
          {t('settings.prereq.confirm', { name: t(`settings.prereq.item.${entry.id}.name`) })}
        </p>
        <div className="flex items-center gap-1">
          <Button variant="primary" size="sm" onClick={onInstall}>
            {t('settings.prereq.confirmYes')}
          </Button>
          <Button variant="ghost" size="sm" onClick={onCancel}>
            {t('settings.prereq.cancel')}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <Button
      variant={failed ? 'secondary' : 'primary'}
      size="sm"
      onClick={() => {
        if (failed) onInstall();
        else onConfirm();
      }}
    >
      {failed ? (
        <RefreshCw aria-hidden="true" className="me-1.5 size-3.5" />
      ) : (
        <Download aria-hidden="true" className="me-1.5 size-3.5" />
      )}
      {failed ? t('settings.prereq.retry') : t('settings.prereq.install')}
    </Button>
  );
}
