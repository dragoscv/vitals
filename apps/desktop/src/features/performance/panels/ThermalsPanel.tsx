/**
 * Thermals.
 *
 * # It lists what it cannot measure, and why
 *
 * This is the unusual part. Most of a consumer machine's temperature sensors
 * are unreachable without a kernel-mode driver — per-core CPU temperature, fan
 * RPM, rail voltages. Vitals does not install one, so those readings do not
 * exist here.
 *
 * The tempting options are both wrong. Showing zero is a lie the user will
 * believe. Showing nothing at all makes the tool look broken, and sends
 * someone hunting for a hardware fault that is not there. So the gaps are
 * enumerated with the reason for each: the page states plainly that the
 * limitation is Vitals', not the machine's.
 *
 * # The scale is fixed at 100 °C
 *
 * An autoscaled temperature bar is meaningless — 60 °C rendered full-width
 * looks alarming and 60 °C rendered at a tenth looks fine, for the same
 * reading. Every consumer CPU and GPU throttles at or below 100, so a bar
 * approaching the end genuinely means approaching the limit.
 */

import { useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

import type { SystemMetrics } from '@vitals/protocol';
import {
  Button,
  Checkbox,
  EmptyState,
  Input,
  Meter,
  Select,
  formatCount,
  formatTemperature,
  useStickyRows,
} from '@vitals/ui';
import { StatList } from '../StatList';

import { fanKindFor, fanLabelFor, fanSensorFor, isFanRenamed } from '../fanLabels';
import { getFanRecords, summariseFan, subscribeFanRecords, type FanSummary } from '../fanHistory';
import { useFanLabels } from '../useFanLabels';
import { SENSOR_BATTERY, SENSOR_CPU, diskSensorId, gpuSensorId } from '../sensorIds';
import { FanProfilesPanel } from './FanProfilesPanel';
import { AutomationsPanel } from '../../automation/panels/AutomationsPanel';

import { PERFORMANCE_NS } from '../strings';

/** Above this the hardware is at or near its own limit. */
const CRITICAL_C = 90;
/** Warm, but within design tolerance for every consumer part. */
const WARM_C = 75;

/**
 * Radix refuses an empty string as an item value, so "follows nothing yet" is
 * its own option rather than a blank one.
 */
const NO_SENSOR = 'none';

export interface Reading {
  readonly key: string;
  readonly label: string;
  readonly celsius: number;
}

const readingKey = (reading: Reading): string => reading.key;
const fanKey = (fan: { readonly key: string }): string => fan.key;

export function ThermalsPanel({
  system,
  locale,
}: {
  readonly system: SystemMetrics;
  readonly locale: string;
}): React.JSX.Element {
  const { t } = useTranslation(PERFORMANCE_NS);

  // Sticky: a sensor that skips a tick keeps its line as an empty track and
  // a dash, rather than vanishing and pulling every line below it up (S22-10).
  const readings = useStickyRows(
    collectReadings(system, (key, options) => t(key, options ?? {})),
    readingKey,
  );
  const fans = useStickyRows(collectFans(system), fanKey);
  const { labels, hydrated, rename, setSensor, setKind, reset } = useFanLabels();
  const records = useSyncExternalStore(subscribeFanRecords, getFanRecords);
  const sensorOptions = [
    { value: NO_SENSOR, label: t('thermals.fanSensorNone') },
    ...readings.map(({ row }) => ({ value: row.key, label: row.label })),
  ];
  // Typed text is held here rather than pushed into the store on every
  // keystroke: the store debounces its write, and a name that arrives one
  // letter at a time would otherwise be saved as six different names.
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const commit = (header: string): void => {
    const draft = drafts[header];
    if (draft !== undefined) rename(header, draft);
    setDrafts((current) => {
      const next = { ...current };
      delete next[header];
      return next;
    });
  };

  // Only headers the board still reports. A counter for a header that has
  // vanished stays in the file — the fan may come back after a firmware update
  // — but a line about a fan this machine no longer has is a reading nobody
  // can act on.
  const measured = fans.flatMap(({ key, row: fan }) => {
    const record = records[fan.label];
    if (record === undefined) return [];

    return [
      {
        key,
        name: fanLabelFor(labels, fan.label),
        line: describeMeasured(summariseFan(record), locale, (k, options) => t(k, options ?? {})),
      },
    ];
  });

  return (
    <div className="flex flex-col gap-4" data-category="thermals">
      <p className="text-2xs text-[var(--color-fg-muted)]">{t('thermals.subtitle')}</p>

      {readings.length === 0 ? (
        <EmptyState title={t('unavailable')} description={t('thermals.gapsHint')} />
      ) : (
        <div className="flex flex-col gap-2">
          {readings.map(({ key, row: reading, present }) => {
            const text = present ? formatTemperature(reading.celsius, locale) : '—';
            return (
              <Meter
                key={key}
                label={reading.label}
                accessibleLabel={`${reading.label} ${present ? text : t('unavailable')}`}
                value={present ? reading.celsius : null}
                max={100}
                valueText={text}
                tone={
                  !present
                    ? 'neutral'
                    : reading.celsius > CRITICAL_C
                      ? 'danger'
                      : reading.celsius > WARM_C
                        ? 'warn'
                        : 'accent'
                }
              />
            );
          })}
        </div>
      )}

      {fans.length > 0 && (
        <div>
          <p className="mb-1.5 text-2xs text-[var(--color-fg-muted)]">{t('thermals.fanSpeed')}</p>
          <StatList
            columns={3}
            stats={fans.map(({ key, row: fan, present }) => ({
              key,
              label: fanLabelFor(labels, fan.label),
              value: !present
                ? null
                : fan.rpm !== null
                  ? `${formatCount(fan.rpm, locale)} RPM`
                  : `${fan.percent}%`,
            }))}
          />
        </div>
      )}

      {/* Naming comes before any profile, and does not wait for one: until a
          header has a name, a curve that says "System 4 Pump" is a sentence
          nobody can check against their own machine. */}
      {fans.length > 0 && hydrated && (
        <div>
          <p className="mb-1 text-2xs text-[var(--color-fg-muted)]">{t('thermals.fanNames')}</p>
          <p className="mb-2 text-2xs text-[var(--color-fg-subtle)]">
            {t('thermals.fanNamesHint')}
          </p>
          {readings.length > 0 && (
            <p className="mb-2 text-2xs text-[var(--color-fg-subtle)]">
              {t('thermals.fanSensorHint')}
            </p>
          )}
          <div className="flex flex-col gap-2">
            {fans.map(({ key, row: fan }) => {
              const named = isFanRenamed(labels, fan.label);
              return (
                <div key={key} className="flex items-center gap-2">
                  <span className="w-36 shrink-0 truncate text-xs text-[var(--color-fg-muted)]">
                    {fan.label}
                  </span>
                  <Input
                    className="flex-1"
                    ariaLabel={t('thermals.fanNameLabel', { fan: fan.label })}
                    placeholder={t('thermals.fanNamePlaceholder')}
                    value={drafts[fan.label] ?? labels[fan.label]?.name ?? ''}
                    maxLength={40}
                    onChange={(event) => {
                      const value = event.target.value;
                      setDrafts((current) => ({ ...current, [fan.label]: value }));
                    }}
                    onBlur={() => {
                      commit(fan.label);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') event.currentTarget.blur();
                    }}
                  />
                  {/* Marking a header as a pump is the one decision that
                      changes the safety rules, so it sits beside the name
                      rather than in a settings tab: it belongs to the header,
                      not to the app. */}
                  <Checkbox
                    label={t('thermals.fans.pumpShort')}
                    title={t('thermals.fans.pumpHint')}
                    checked={fanKindFor(labels, fan.label) === 'pump'}
                    onCheckedChange={(checked) => {
                      setKind(fan.label, checked === true ? 'pump' : 'fan');
                    }}
                  />
                  {/* Which temperature this fan answers to. Chosen by hand
                      because the link is physical: nothing in the frame says
                      the top radiator is the one in front of the CPU. */}
                  {readings.length > 0 && (
                    <Select
                      className="w-44 shrink-0"
                      ariaLabel={t('thermals.fanSensorLabel', { fan: fan.label })}
                      value={fanSensorFor(labels, fan.label) ?? NO_SENSOR}
                      onValueChange={(value) => {
                        setSensor(fan.label, value === NO_SENSOR ? null : value);
                      }}
                      options={sensorOptions}
                    />
                  )}
                  {/* Only offered once there is something to undo, so the
                      common row is one control rather than two. */}
                  {named && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        reset(fan.label);
                      }}
                    >
                      {t('thermals.fanNameReset')}
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Measured, not configured. The section says so in words because the
          page now sits next to controls, and a line that looked like a setting
          someone had applied would be a lie about what Vitals does to the
          hardware. */}
      {measured.length > 0 && (
        <div>
          <p className="mb-1 text-2xs text-[var(--color-fg-muted)]">{t('thermals.fanMeasured')}</p>
          <p className="mb-2 text-2xs text-[var(--color-fg-subtle)]">
            {t('thermals.fanMeasuredHint')}
          </p>
          <div className="flex flex-col gap-1">
            {measured.map(({ key, name, line }) => (
              <div key={key} className="flex items-baseline justify-between gap-3 text-2xs">
                <span className="truncate text-[var(--color-fg-muted)]">{name}</span>
                <span className="shrink-0 text-[var(--color-fg-subtle)]">{line}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Profiles, consents and the journal. Rendered even with no measurements
          so the page explains what a profile is before it can propose one. */}
      {hydrated && <FanProfilesPanel system={system} labels={labels} locale={locale} />}

      {/* External readings and the rules that watch them. Rendered after the
          profiles, because a rule may only point at a profile the person has
          already accepted. */}
      {hydrated && <AutomationsPanel system={system} labels={labels} locale={locale} />}

      <Gaps
        cpuMeasured={system.cpu.temperature !== null}
        fansMeasured={(system.fans ?? []).length > 0}
      />
    </div>
  );
}

/**
 * `TranslateFn` rather than i18next's own `TFunction`.
 *
 * `TFunction` is generic over the namespace and its overloads do not reduce
 * to a plain `(key, options) => string`, so naming it here would couple this
 * helper to the namespace it is called from. A structural alias keeps the
 * function testable with a trivial stub.
 */
type TranslateFn = (key: string, options?: Record<string, unknown>) => string;

/**
 * One line of evidence about a fan, in the order a person asks about it.
 *
 * The range it works in first, then the band of temperatures it was seen at,
 * then how often it moves — which is the number the owner's complaint is about
 * ("I do not want to hear it changing all the time"), and the one a smoother
 * curve is supposed to bring down. The span comes last because it qualifies
 * everything before it: two changes in ten minutes is a different report from
 * two changes in three days.
 */
function describeMeasured(summary: FanSummary, locale: string, t: TranslateFn): string {
  const round1 = (value: number): number => Math.round(value * 10) / 10;
  const parts = [
    `${formatCount(summary.rpmMin, locale)}–${formatCount(summary.rpmMax, locale)} RPM`,
  ];

  if (summary.celsiusMin !== null && summary.celsiusMax !== null) {
    parts.push(
      `${formatTemperature(summary.celsiusMin, locale)}–${formatTemperature(summary.celsiusMax, locale)}`,
    );
  }

  if (summary.changesPerHour !== null) {
    parts.push(
      t('thermals.fanMeasuredChanges', {
        rate: formatCount(round1(summary.changesPerHour), locale),
      }),
    );
  }

  parts.push(t('thermals.fanMeasuredSpan', { hours: formatCount(round1(summary.hours), locale) }));
  return parts.join(' · ');
}

export function collectReadings(system: SystemMetrics, t: TranslateFn): readonly Reading[] {
  const readings: Reading[] = [];

  if (system.cpu.temperature !== null) {
    readings.push({
      key: SENSOR_CPU,
      label: t('thermals.cpuPackage'),
      celsius: system.cpu.temperature,
    });
  }

  for (const gpu of system.gpus) {
    if (gpu.temperature !== null) {
      readings.push({
        key: gpuSensorId(gpu.id),
        label: t('thermals.gpuCore', { name: gpu.name }),
        celsius: gpu.temperature,
      });
    }
    // Hotspot is the number that actually triggers throttling on modern cards
    // and runs 10-20 °C above the core reading, so it is shown separately
    // rather than folded into one "GPU temperature".
    if (gpu.hotspotTemperature !== null) {
      readings.push({
        key: gpuSensorId(gpu.id, true),
        label: t('thermals.gpuHotspot', { name: gpu.name }),
        celsius: gpu.hotspotTemperature,
      });
    }
  }

  for (const disk of system.disks) {
    if (disk.temperature !== null) {
      readings.push({
        key: diskSensorId(disk.id),
        label: t('thermals.diskTemp', { name: disk.mount ?? disk.name }),
        celsius: disk.temperature,
      });
    }
  }

  if (system.battery?.temperature != null) {
    readings.push({
      key: SENSOR_BATTERY,
      label: t('thermals.batteryTemp'),
      celsius: system.battery.temperature,
    });
  }

  return readings;
}

function collectFans(system: SystemMetrics) {
  // `?? []`: a phone paired with an older desktop receives frames without it.
  const board = (system.fans ?? []).map((fan, index) => ({
    key: `board:${index}`,
    label: fan.name,
    rpm: fan.rpm,
    percent: 0,
  }));
  const gpus = system.gpus
    .filter((gpu) => gpu.fanRpm !== null || gpu.fanPercent !== null)
    .map((gpu) => ({
      key: `fan:${gpu.id}`,
      label: gpu.name,
      rpm: gpu.fanRpm,
      percent: gpu.fanPercent !== null ? Math.round(gpu.fanPercent) : 0,
    }));
  return [...board, ...gpus];
}

/**
 * The honesty section.
 *
 * Mirrors `DRIVER_GAPS` in the Rust `sensors::driver` module. Kept as a static
 * list here rather than plumbed through the frame because the gaps are a
 * property of this build, not of the machine — every user has the same ones,
 * and shipping them over IPC every second to say something that never changes
 * would be silly.
 */
const CPU_GAP = 'Per-core CPU temperature';
const CPU_FAN_GAP = 'CPU fan speed';
const CASE_FAN_GAP = 'Case fan speeds';
const FAN_GAPS: readonly string[] = [CPU_FAN_GAP, CASE_FAN_GAP];

const GAPS: readonly string[] = [
  CPU_GAP,
  CPU_FAN_GAP,
  'Motherboard and VRM temperatures',
  'Rail voltages',
  CASE_FAN_GAP,
];

/**
 * The optional sensors service (ADR-0034) supplies CPU temperature and, on
 * a board with a supported Super-I/O chip, fan speeds; listing either as
 * unmeasurable beside its own reading would contradict the screen.
 */
export function gapsFor(cpuMeasured: boolean, fansMeasured = false): readonly string[] {
  return GAPS.filter(
    (gap) => !(cpuMeasured && gap === CPU_GAP) && !(fansMeasured && FAN_GAPS.includes(gap)),
  );
}

function Gaps({
  cpuMeasured,
  fansMeasured,
}: {
  readonly cpuMeasured: boolean;
  readonly fansMeasured: boolean;
}) {
  const { t } = useTranslation(PERFORMANCE_NS);

  return (
    <details className="rounded-md border border-[var(--color-border-subtle)] p-2.5">
      <summary className="cursor-pointer text-sm font-medium">{t('thermals.gaps')}</summary>
      <p className="mt-1.5 text-2xs text-[var(--color-fg-muted)]">{t('thermals.gapsHint')}</p>
      <ul className="mt-1.5 list-disc pl-4 text-2xs text-[var(--color-fg-subtle)]">
        {gapsFor(cpuMeasured, fansMeasured).map((gap) => (
          <li key={gap}>{gap}</li>
        ))}
      </ul>
    </details>
  );
}
