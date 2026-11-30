/**
 * Saved fan profiles: what was proposed, what was accepted, and what has been
 * done.
 *
 * # Nothing here changes a fan
 *
 * The section exists before the write path does, on purpose. A curve is only
 * safe to apply once three things exist: the floors (in `fanProfile`), a
 * consent bound to the exact numbers (here), and a journal of what happened
 * (also here). Building the page first means the write, when it lands, has
 * somewhere to be *checked* rather than somewhere to be trusted.
 *
 * The apply control is therefore present and disabled, with the reason next to
 * it, which is this app's rule for anything it cannot yet do: a greyed control
 * with a sentence beats a button that throws.
 */

import { useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

import type { SystemMetrics } from '@vitals/protocol';
import {
  Badge,
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Input,
  formatCount,
  formatTemperature,
} from '@vitals/ui';

import { fanKindFor, fanLabelFor, fanSensorFor, type FanLabelMap } from '../fanLabels';
import { getFanRecords, summariseFan, subscribeFanRecords } from '../fanHistory';
import { acceptanceCovers, plannedDuty, validateProfile, type FanProfile } from '../fanProfile';
import { exportProfilesText, parseProfilesText } from '../fanProfileFile';
import { newestFirst } from '../fanJournal';
import {
  proposeProfile,
  type ProfileProposal,
  type RationaleLine,
  type SkipReason,
} from '../fanProposal';
import { sensorCelsius } from '../sensorIds';
import { useFanProfiles } from '../useFanProfiles';
import { PERFORMANCE_NS } from '../strings';

/** A stable id for a new profile, unique enough for one settings file. */
const newProfileId = (now: number): string =>
  `fan-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** The import failure reasons, mapped to keys with no punctuation in them. */
const IMPORT_BAD: Readonly<Record<string, string>> = {
  'not-json': 'importBadNotJson',
  'wrong-kind': 'importBadWrongKind',
  'no-profiles': 'importBadNoProfiles',
};

/** The validity problems, mapped the same way. */
const PROBLEM_KEY: Readonly<Record<string, string>> = {
  'empty-name': 'problemEmptyName',
  'no-curves': 'problemNoCurves',
  'empty-curve': 'problemEmptyCurve',
  'pump-beneath-floor': 'problemPumpBeneathFloor',
};

export function FanProfilesPanel({
  system,
  labels,
  locale,
}: {
  readonly system: SystemMetrics;
  readonly labels: FanLabelMap;
  readonly locale: string;
}): React.JSX.Element {
  const { t } = useTranslation(PERFORMANCE_NS);
  const tr: TranslateFn = (key, options) => t(key, options ?? {});
  const { profiles, acceptances, journal, hydrated, save, remove, accept, record } =
    useFanProfiles();
  const records = useSyncExternalStore(subscribeFanRecords, getFanRecords);

  const [proposal, setProposal] = useState<ProfileProposal | null>(null);
  const [draftName, setDraftName] = useState('');
  const [importText, setImportText] = useState('');
  const [importNote, setImportNote] = useState<string | null>(null);

  const measuredHeaders = Object.keys(records);

  const buildProposal = (): void => {
    const inputs = measuredHeaders.map((header) => ({
      header,
      displayName: fanLabelFor(labels, header),
      kind: fanKindFor(labels, header),
      summary: summariseFan(records[header]!),
    }));
    const name = `${t('thermals.fans.proposalName')} ${new Date().toLocaleDateString(locale)}`;
    const built = proposeProfile(name, inputs, Date.now(), newProfileId(Date.now()));
    setProposal(built);
    setDraftName(built?.profile.name ?? name);
  };

  const acceptProposal = (): void => {
    if (proposal === null) return;
    const named: FanProfile = { ...proposal.profile, name: draftName };
    save(named);
    accept(named, 'thermals');
    setProposal(null);
  };

  const loadImport = (): void => {
    const result = parseProfilesText(importText);
    if (!result.ok) {
      setImportNote(t(`thermals.fans.${IMPORT_BAD[result.reason] ?? 'importBadNotJson'}`));
      return;
    }
    for (const profile of result.profiles) save(profile);
    // Journalled because an import is a state change a person should be able to
    // find later: a file that arrived is not the same as a curve typed here.
    record({
      at: Date.now(),
      kind: 'imported',
      profileId: result.profiles[0]?.id ?? '',
      profileName: result.profiles[0]?.name ?? '',
      digest: '',
      detail: `count:${String(result.profiles.length)}`,
    });
    setImportNote(
      result.dropped > 0
        ? t('thermals.fans.importDropped', { count: result.dropped })
        : t('thermals.fans.importOk', { count: result.profiles.length }),
    );
    setImportText('');
  };

  return (
    <div className="flex flex-col gap-3">
      <p className="text-2xs text-[var(--color-fg-muted)]">{t('thermals.fans.title')}</p>
      <p className="text-2xs text-[var(--color-fg-muted)]">{t('thermals.fans.hint')}</p>

      {/* The proposal is built from the counters, so it can only exist once the
          machine has actually been watched. Saying that beats a button that
          does nothing. */}
      {measuredHeaders.length === 0 ? (
        <p className="text-2xs text-[var(--color-fg-subtle)]">{t('thermals.fans.proposeEmpty')}</p>
      ) : (
        <div className="flex items-center gap-2">
          <Button size="sm" onClick={buildProposal}>
            {t('thermals.fans.propose')}
          </Button>
          <span className="text-2xs text-[var(--color-fg-subtle)]">
            {t('thermals.fans.proposeMeasured', { count: measuredHeaders.length })}
          </span>
        </div>
      )}

      {proposal !== null && (
        <div className="flex flex-col gap-2 rounded border border-[var(--color-border-default)] p-2">
          <div className="flex items-center gap-2">
            <Input
              className="flex-1"
              ariaLabel={t('thermals.fans.proposalNameLabel')}
              value={draftName}
              maxLength={40}
              onChange={(event) => {
                setDraftName(event.target.value);
              }}
            />
            <Button size="sm" variant="primary" onClick={acceptProposal}>
              {t('thermals.fans.proposalAccept')}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setProposal(null);
              }}
            >
              {t('thermals.fans.proposalDiscard')}
            </Button>
          </div>

          {Object.entries(proposal.rationale).map(([header, lines]) => (
            <div key={header} className="flex flex-col gap-0.5">
              <span className="text-xs text-[var(--color-fg-default)]">
                {fanLabelFor(labels, header)}
              </span>
              {lines.map((line) => (
                <span key={line.code} className="text-2xs text-[var(--color-fg-subtle)]">
                  {rationaleText(line, locale, tr)}
                </span>
              ))}
            </div>
          ))}

          {Object.entries(proposal.skipped).map(([header, reason]) => (
            <span key={header} className="text-2xs text-[var(--color-warn-text)]">
              {fanLabelFor(labels, header)}: {skipText(reason, tr)}
            </span>
          ))}
        </div>
      )}

      {hydrated &&
        profiles.map((profile) => {
          const consent = acceptances[profile.id] ?? null;
          const covered = acceptanceCovers(consent, profile);
          const problems = validateProfile(profile, labels);
          return (
            <div
              key={profile.id}
              className="flex flex-col gap-1 rounded border border-[var(--color-border-default)] p-2"
            >
              <div className="flex items-center gap-2">
                <span className="flex-1 truncate text-xs text-[var(--color-fg-default)]">
                  {profile.name}
                </span>
                <Badge tone={covered ? 'ok' : 'warn'}>
                  {covered ? t('thermals.fans.acceptedBadge') : t('thermals.fans.staleBadge')}
                </Badge>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    remove(profile.id);
                  }}
                >
                  {t('thermals.fans.remove')}
                </Button>
              </div>

              {problems.length > 0 && (
                <span className="text-2xs text-[var(--color-warn-text)]">
                  {problems
                    .map((problem) =>
                      t(`thermals.fans.${PROBLEM_KEY[problem.code] ?? problem.code}`),
                    )
                    .join(' · ')}
                </span>
              )}

              {/* What it would do right now, from the live temperatures. This
                  is the one place a person can see the effect before agreeing
                  to it. */}
              <div className="flex flex-wrap gap-x-3 gap-y-0.5">
                {Object.keys(profile.curves)
                  .sort()
                  .map((header) => {
                    const sensor = fanSensorFor(labels, header);
                    const celsius = sensor === null ? null : sensorCelsius(system, sensor);
                    const duty = plannedDuty(profile, header, celsius, labels);
                    return (
                      <span key={header} className="text-2xs text-[var(--color-fg-subtle)]">
                        {fanLabelFor(labels, header)}:{' '}
                        {duty === null
                          ? t('thermals.fans.previewNoReading')
                          : `${formatCount(duty, locale)} %`}
                        {celsius !== null && ` @ ${formatTemperature(celsius, locale)}`}
                      </span>
                    );
                  })}
              </div>
            </div>
          );
        })}

      {/* Present and disabled, with the reason: the write path is a privileged
          operation and saying so is the honest form of "not yet". */}
      <div className="flex items-center gap-2">
        <Button size="sm" disabled aria-label={t('thermals.fans.apply')}>
          {t('thermals.fans.apply')}
        </Button>
        <span className="text-2xs text-[var(--color-fg-subtle)]">
          {t('thermals.fans.applyHint')}
        </span>
      </div>

      <Collapsible>
        <CollapsibleTrigger className="text-2xs text-[var(--color-fg-muted)] underline">
          {t('thermals.fans.transferTitle')}
        </CollapsibleTrigger>
        <CollapsibleContent className="flex flex-col gap-2 pt-2">
          <p className="text-2xs text-[var(--color-fg-subtle)]">{t('thermals.fans.exportHint')}</p>
          <textarea
            className="h-24 w-full resize-y rounded border border-[var(--color-border-default)] bg-[var(--color-bg-inset)] p-2 font-mono text-2xs text-[var(--color-fg-default)]"
            aria-label={t('thermals.fans.exportLabel')}
            readOnly
            value={exportProfilesText(profiles)}
          />
          <p className="text-2xs text-[var(--color-fg-subtle)]">{t('thermals.fans.importHint')}</p>
          <textarea
            className="h-24 w-full resize-y rounded border border-[var(--color-border-default)] bg-[var(--color-bg-inset)] p-2 font-mono text-2xs text-[var(--color-fg-default)]"
            aria-label={t('thermals.fans.importLabel')}
            value={importText}
            onChange={(event) => {
              setImportText(event.target.value);
            }}
          />
          <div className="flex items-center gap-2">
            <Button size="sm" disabled={importText.trim() === ''} onClick={loadImport}>
              {t('thermals.fans.importLoad')}
            </Button>
            {importNote !== null && (
              <span className="text-2xs text-[var(--color-fg-subtle)]">{importNote}</span>
            )}
          </div>
        </CollapsibleContent>
      </Collapsible>

      {journal.length > 0 && (
        <div className="flex flex-col gap-0.5">
          <span className="text-2xs text-[var(--color-fg-muted)]">
            {t('thermals.fans.journalTitle')}
          </span>
          {newestFirst(journal)
            .slice(0, 6)
            .map((entry) => (
              <span
                key={`${String(entry.at)}-${entry.profileId}-${entry.kind}`}
                className="text-2xs text-[var(--color-fg-subtle)]"
              >
                {new Date(entry.at).toLocaleTimeString(locale)}{' '}
                {t(`thermals.fans.journalKind.${entry.kind}`, { name: entry.profileName })}
              </span>
            ))}
        </div>
      )}
    </div>
  );
}

type TranslateFn = (key: string, options?: Record<string, unknown>) => string;

function rationaleText(line: RationaleLine, locale: string, t: TranslateFn): string {
  switch (line.code) {
    case 'band':
      return t('thermals.fans.rationaleBand', {
        samples: formatCount(line.samples, locale),
        hours: formatCount(Math.round(line.hours * 10) / 10, locale),
        rpmMin: formatCount(line.rpmMin, locale),
        rpmMax: formatCount(line.rpmMax, locale),
        celsiusMin: formatTemperature(line.celsiusMin, locale),
        celsiusMax: formatTemperature(line.celsiusMax, locale),
      });
    case 'flap':
      return t('thermals.fans.rationaleFlap', {
        rate: formatCount(Math.round(line.changesPerHour * 10) / 10, locale),
        steps: formatCount(line.steps, locale),
      });
    case 'floor':
      return line.pump
        ? t('thermals.fans.rationaleFloorPump', { percent: formatCount(line.percent, locale) })
        : t('thermals.fans.rationaleFloor', { percent: formatCount(line.percent, locale) });
    case 'headroom':
      return t('thermals.fans.rationaleHeadroom', {
        celsius: formatTemperature(line.celsius, locale),
      });
  }
}

function skipText(reason: SkipReason, t: TranslateFn): string {
  return reason.code === 'no-temperature'
    ? t('thermals.fans.skippedNoTemperature')
    : t('thermals.fans.skippedTooFewSamples', { samples: formatCount(reason.samples, 'en') });
}
