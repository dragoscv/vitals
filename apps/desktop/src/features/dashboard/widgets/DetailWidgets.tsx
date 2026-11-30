/**
 * The remaining widgets: GPU, thermals, battery, top processes, system,
 * storage.
 *
 * These share a rule the resource widgets do not need: every one of them can
 * find that the machine reports nothing. A desktop has no battery, most
 * machines report no CPU temperature without a ring-0 driver, and an integrated
 * GPU may expose no memory figures.
 *
 * In every such case the widget says so in words. It does not render `0`,
 * `—`, or an empty chart. Zero degrees and "we cannot read the sensor" are
 * different facts, and a monitoring tool that conflates them is worse than one
 * that omits the reading, because the user believes the number.
 */

import { useTranslation } from 'react-i18next';

import type { Process, SystemMetrics } from '@vitals/protocol';
import {
  Badge,
  Meter,
  ProgressBar,
  formatBytes,
  formatCount,
  formatFrequency,
  formatPercent,
  formatTemperature,
  formatUptime,
  formatWatts,
  useSeenKeys,
  useHoverHold,
  useStableOrder,
  useStickyRows,
} from '@vitals/ui';

import { DASHBOARD_NS } from '../strings';
import { topByCpu, topByMemory, type TopEntry } from '../topProcesses';

export interface DetailWidgetProps {
  readonly system: SystemMetrics;
  readonly locale: string;
  /**
   * Wall-clock time of the frame these readings came from.
   *
   * Passed in rather than read from `Date.now()` during render, which is an
   * impure call the compiler rejects — and rightly: the boot time would drift
   * by a second every time the component happened to re-render, from a clock
   * unrelated to the sample. This is the time the sampler actually measured.
   */
  readonly timestampMs: number;
}

/** Shown in place of a reading the hardware does not provide. */
function Unavailable() {
  const { t } = useTranslation(DASHBOARD_NS);
  return <p className="text-2xs text-[var(--color-fg-muted)]">{t('unavailable')}</p>;
}

export function GpuWidget({ system, locale }: DetailWidgetProps): React.JSX.Element {
  const { t } = useTranslation(DASHBOARD_NS);

  return (
    <div className="flex flex-col gap-3">
      {system.gpus.map((gpu) => (
        <div key={gpu.id} className="flex flex-col gap-1.5">
          <div className="flex items-baseline justify-between gap-2">
            <span className="truncate text-sm font-medium">{gpu.name}</span>
            {gpu.throttled !== null && (
              <Badge tone="warn">{t('alert.gpuThrottled.title', { gpu: gpu.name })}</Badge>
            )}
          </div>
          {gpu.utilization !== null ? (
            <Meter
              label={t('metric.gpu', { ns: 'translation' })}
              accessibleLabel={gpu.name}
              value={gpu.utilization}
              valueText={formatPercent(gpu.utilization, locale)}
            />
          ) : (
            <Unavailable />
          )}
          {gpu.memoryUsed !== null && gpu.memoryTotal !== null ? (
            <Meter
              label={t('gpu.memory')}
              accessibleLabel={`${gpu.name} ${t('gpu.memory')}`}
              value={gpu.memoryUsed}
              max={gpu.memoryTotal}
              valueText={`${formatBytes(gpu.memoryUsed, locale)} / ${formatBytes(gpu.memoryTotal, locale)}`}
            />
          ) : (
            <Unavailable />
          )}
        </div>
      ))}
    </div>
  );
}

/**
 * Every fan header the board's monitoring chip counts, by name.
 *
 * One row per header, and the name is the chip's own — `Fan 1`, `SYS_FAN2` —
 * because that is the only name that exists before the user gives it one. The
 * point of listing all of them rather than one aggregate is that the aggregate
 * cannot answer the question a fan problem starts with: which header is it?
 *
 * Nothing here writes to the hardware, and nothing here guesses. A header the
 * chip does not count is absent rather than zero, and a machine that reports no
 * headers at all says so in words instead of drawing an empty list — which is
 * also the honest picture of a machine where the sensor service is not
 * installed, since that service is what reaches the chip.
 */
export function FansWidget({ system, locale }: DetailWidgetProps): React.JSX.Element {
  const { t } = useTranslation(DASHBOARD_NS);

  if (system.fans.length === 0) return <Unavailable />;

  return (
    <ul className="flex flex-col gap-2">
      {system.fans.map((fan) => (
        <li key={fan.name} className="flex items-baseline justify-between gap-3">
          <span className="min-w-0 truncate text-2xs text-[var(--color-fg-muted)]">{fan.name}</span>
          <span className="font-mono text-sm leading-none font-semibold tabular-nums">
            {/* A header the chip reports as stopped is a real reading of zero,
                which is why it is printed as a number rather than as a dash. */}
            {`${formatCount(fan.rpm, locale)} ${t('widget.fans.rpm')}`}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function ThermalsWidget({ system, locale }: DetailWidgetProps): React.JSX.Element {
  const { t } = useTranslation(DASHBOARD_NS);

  const measured: ThermalLine[] = [];
  if (system.cpu.temperature !== null) {
    measured.push({ key: 'cpu', label: t('cpu.total'), celsius: system.cpu.temperature });
  }
  for (const gpu of system.gpus) {
    if (gpu.temperature !== null) {
      // Prefixed rather than the bare id: gpu ids are numbers and would
      // collide with a future numeric key from another source in the same list.
      measured.push({ key: `gpu:${gpu.id}`, label: gpu.name, celsius: gpu.temperature });
    }
  }
  // A sensor that skips a tick keeps its line (empty track, dash) instead of
  // vanishing and moving the line below it up (S22-10).
  const readings = useStickyRows(measured, thermalKey);

  if (readings.length === 0) return <Unavailable />;

  return (
    <div className="flex flex-col gap-2">
      {readings.map(({ key, row: reading, present }) => (
        <Meter
          key={key}
          label={reading.label}
          accessibleLabel={`${reading.label} ${
            present ? formatTemperature(reading.celsius, locale) : t('unavailable')
          }`}
          value={present ? reading.celsius : null}
          // 100°C rather than autoscaling: a temperature bar means nothing
          // without a reference, and every consumer CPU and GPU throttles at
          // or below this, so the bar reaching the end is meaningful.
          max={100}
          valueText={present ? formatTemperature(reading.celsius, locale) : '—'}
          tone={
            !present
              ? 'neutral'
              : reading.celsius > 90
                ? 'danger'
                : reading.celsius > 75
                  ? 'warn'
                  : 'accent'
          }
        />
      ))}
    </div>
  );
}

interface ThermalLine {
  readonly key: string;
  readonly label: string;
  readonly celsius: number;
}

const thermalKey = (line: ThermalLine): string => line.key;

export function BatteryWidget({ system, locale }: DetailWidgetProps): React.JSX.Element {
  const { t } = useTranslation(DASHBOARD_NS);
  const battery = system.battery;
  // Power draw in particular comes and goes with the charger's reporting; a
  // cell that has shown a figure keeps its place and shows a dash meanwhile.
  const seen = useSeenKeys(
    battery === null
      ? []
      : [
          ...(battery.health !== null ? ['health'] : []),
          ...(battery.cycleCount !== null ? ['cycles'] : []),
          ...(battery.power !== null ? ['power'] : []),
        ],
  );
  if (battery === null) return <Unavailable />;

  const status = battery.charging
    ? t('battery.charging')
    : battery.timeRemainingSecs !== null
      ? t('battery.remaining', { time: formatUptime(battery.timeRemainingSecs) })
      : battery.charge >= 99
        ? t('battery.charged')
        : '';

  return (
    <div className="flex flex-col gap-2">
      <Meter
        label={status}
        accessibleLabel={t('widget.battery.title')}
        value={battery.charge}
        valueText={formatPercent(battery.charge, locale, 0)}
        tone={battery.charge < 10 && !battery.charging ? 'danger' : 'accent'}
      />
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5">
        {seen.has('health') && (
          <div>
            <dt className="text-2xs text-[var(--color-fg-muted)]">{t('battery.health')}</dt>
            <dd className="tnum font-mono text-sm">
              {battery.health === null ? (
                <Dash label={t('unavailable')} />
              ) : (
                formatPercent(battery.health, locale, 0)
              )}
            </dd>
          </div>
        )}
        {seen.has('cycles') && (
          <div>
            <dt className="text-2xs text-[var(--color-fg-muted)]">{t('battery.cycles')}</dt>
            <dd className="tnum font-mono text-sm">
              {battery.cycleCount === null ? (
                <Dash label={t('unavailable')} />
              ) : (
                formatCount(battery.cycleCount, locale)
              )}
            </dd>
          </div>
        )}
        {seen.has('power') && (
          <div>
            <dt className="text-2xs text-[var(--color-fg-muted)]">
              {t('metric.power', { ns: 'translation' })}
            </dt>
            {/* Absolute value: the sign encodes direction, which the status
                line already says in words, and "-14 W" reads as an error. */}
            <dd className="tnum font-mono text-sm">
              {battery.power === null ? (
                <Dash label={t('unavailable')} />
              ) : (
                formatWatts(Math.abs(battery.power), locale)
              )}
            </dd>
          </div>
        )}
      </dl>
    </div>
  );
}

/** A reading that dropped out after being shown: a named dash, never a 0. */
function Dash({ label }: { readonly label: string }) {
  return (
    <span className="text-[var(--color-fg-subtle)]" aria-label={label} title={label}>
      —
    </span>
  );
}

export interface TopWidgetProps {
  readonly processes: ReadonlyMap<string, Process>;
  readonly locale: string;
  readonly onSelect: () => void;
}

const topKey = (entry: TopEntry): string => entry.name;

/**
 * How often the five rows may trade places. Two apps near the same figure
 * crossed every second; the bars still move every tick, the rows every few.
 */
const TOP_SETTLE_MS = 5000;

function TopList({
  entries: incoming,
  format,
  onSelect,
}: {
  readonly entries: readonly TopEntry[];
  readonly format: (value: number) => string;
  readonly onSelect: () => void;
}) {
  const { t } = useTranslation(DASHBOARD_NS);
  const { held, bind } = useHoverHold();
  const entries = useStableOrder(incoming, topKey, { settleMs: TOP_SETTLE_MS, held });
  // The largest of the five, wherever it is shown: between settles the top row
  // is not necessarily the biggest any more.
  const max = Math.max(0, ...entries.map((entry) => entry.value));
  if (entries.length === 0) {
    return <p className="text-2xs text-[var(--color-fg-muted)]">{t('top.idle')}</p>;
  }

  return (
    <ol className="flex flex-col gap-1" {...bind}>
      {entries.map((entry) => (
        <li key={entry.name} className="flex flex-col gap-0.5">
          <div className="flex items-baseline justify-between gap-2">
            <span className="truncate text-xs">
              {entry.name}
              {entry.count > 1 && (
                <span className="ml-1.5 text-2xs text-[var(--color-fg-muted)]">
                  {t('top.processCount', { count: entry.count })}
                </span>
              )}
            </span>
            <span className="tnum shrink-0 font-mono text-xs">{format(entry.value)}</span>
          </div>
          <ProgressBar
            // Scaled against the largest entry rather than against 100% or
            // total RAM: the point of the bar is to compare these five with
            // each other, and against an absolute scale five processes using
            // 2% each are five indistinguishable slivers.
            value={max > 0 ? (entry.value / max) * 100 : 0}
            label={entry.name}
            valueText={format(entry.value)}
            size="sm"
          />
        </li>
      ))}
      <li>
        <button
          type="button"
          onClick={onSelect}
          className="text-2xs text-[var(--color-accent)] underline-offset-2 hover:underline"
        >
          {t('top.viewAll')}
        </button>
      </li>
    </ol>
  );
}

export function TopCpuWidget({ processes, locale, onSelect }: TopWidgetProps): React.JSX.Element {
  return (
    <TopList
      entries={topByCpu(processes)}
      format={(value) => formatPercent(value, locale)}
      onSelect={onSelect}
    />
  );
}

export function TopMemoryWidget({
  processes,
  locale,
  onSelect,
}: TopWidgetProps): React.JSX.Element {
  return (
    <TopList
      entries={topByMemory(processes)}
      format={(value) => formatBytes(value, locale)}
      onSelect={onSelect}
    />
  );
}

export function SystemWidget({
  system,
  locale,
  timestampMs,
}: DetailWidgetProps): React.JSX.Element {
  const { t } = useTranslation(DASHBOARD_NS);
  const { cpu, memory } = system;

  const bootTime = new Date(timestampMs - cpu.uptimeSecs * 1000);

  return (
    <dl className="grid grid-cols-2 gap-x-3 gap-y-2">
      <div className="col-span-2">
        <dt className="text-2xs text-[var(--color-fg-muted)]">{t('system.uptime')}</dt>
        <dd className="tnum font-mono text-sm">{formatUptime(cpu.uptimeSecs)}</dd>
        <dd className="text-2xs text-[var(--color-fg-muted)]">
          {t('system.since', {
            date: new Intl.DateTimeFormat(locale, {
              dateStyle: 'medium',
              timeStyle: 'short',
            }).format(bootTime),
          })}
        </dd>
      </div>
      <div>
        <dt className="text-2xs text-[var(--color-fg-muted)]">{t('cpu.processes')}</dt>
        <dd className="tnum font-mono text-sm">{formatCount(cpu.processCount, locale)}</dd>
      </div>
      <div>
        <dt className="text-2xs text-[var(--color-fg-muted)]">{t('cpu.threads')}</dt>
        <dd className="tnum font-mono text-sm">{formatCount(cpu.threadCount, locale)}</dd>
      </div>
      {memory.speed !== null && (
        <div>
          <dt className="text-2xs text-[var(--color-fg-muted)]">{t('memory.speed')}</dt>
          <dd className="tnum font-mono text-sm">{formatFrequency(memory.speed, locale)}</dd>
        </div>
      )}
      {memory.slotsUsed !== null && memory.slotsTotal !== null && (
        <div>
          <dt className="text-2xs text-[var(--color-fg-muted)]">
            {t('metric.memory', { ns: 'translation' })}
          </dt>
          <dd className="tnum font-mono text-sm">
            {t('memory.slots', { used: memory.slotsUsed, total: memory.slotsTotal })}
          </dd>
        </div>
      )}
    </dl>
  );
}

export function StorageWidget({ system, locale }: DetailWidgetProps): React.JSX.Element {
  const { t } = useTranslation(DASHBOARD_NS);

  // Drives reporting no capacity are filtered out rather than shown at 0%:
  // an empty card reader is a device, not a full disk, and a red bar for one
  // is a false alarm on a machine that is completely healthy.
  const drives = system.disks.filter((disk) => disk.total > 0);
  if (drives.length === 0) return <Unavailable />;

  return (
    <div className="flex flex-col gap-2">
      {drives.map((disk) => {
        const usedPercent = ((disk.total - disk.free) / disk.total) * 100;
        const label = disk.mount ?? disk.name;
        return (
          <Meter
            key={disk.id}
            label={label}
            accessibleLabel={`${label} ${t('storage.used', { percent: Math.round(usedPercent) })}`}
            value={usedPercent}
            valueText={t('storage.free', {
              free: formatBytes(disk.free, locale),
              total: formatBytes(disk.total, locale),
            })}
            tone={usedPercent > 95 ? 'danger' : usedPercent > 85 ? 'warn' : 'accent'}
          />
        );
      })}
    </div>
  );
}
