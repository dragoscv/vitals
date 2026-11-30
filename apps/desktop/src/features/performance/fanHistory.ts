/**
 * What each fan actually does, measured rather than assumed.
 *
 * The owner's complaint is specific: he does not want to hear the speed change
 * often, and a higher speed does not necessarily mean a lower temperature. Both
 * statements are about behaviour **over time**, and nothing in a single frame
 * can answer them. A curve proposed against one frame is a guess; this module
 * is the evidence a real proposal needs: for every header, the range it
 * actually works in, the band of temperatures it was seen at, and how often it
 * moves.
 *
 * # Counters, not samples
 *
 * A minute of frames is 60 samples per header, and a week of them would be
 * hundreds of thousands of points to keep in a settings file. So nothing here
 * stores a series: each header accumulates eleven numbers, and the file stays a
 * few hundred bytes however long the machine runs. The cost is that the exact
 * shape of a curve cannot be reconstructed from it — which is fine, because
 * what a proposal needs is the range, the knee and the flap rate, not a chart.
 *
 * # Three things this deliberately does not count
 *
 * - **A gap is not a change.** If the app was not running, the fan may have
 *   moved for reasons nobody watched; counting that as a speed change would
 *   blame the fan for the app being closed.
 * - **A wobble is not a change.** A tachometer reports 1204 and 1211 for the
 *   same speed. The deadband below is the difference between a flap rate a
 *   person would call real and one that is measurement noise.
 * - **A missing header is not a stopped fan.** A header that the frame does not
 *   carry — the sensor service is not installed, the board reports fewer
 *   headers than last time — is skipped entirely. Recording it as 0 RPM would
 *   turn "we cannot see this fan" into "this fan has stopped", which is the one
 *   error that makes a fan tool dangerous.
 *
 * Nothing here writes to the hardware, and nothing here applies a curve.
 */

import type { SystemMetrics } from '@vitals/protocol';

import { reportToLog } from '@/lib/logToFile';
import { createKeyedBackend, type KeyedBackend } from '@/settings/persistence';

import { activeFanLabels, fanSensorFor, parseFanLabels, setActiveFanLabels } from './fanLabels';
import { sensorCelsius } from './sensorIds';

/** One key of the shared settings file, alongside `widgets` and `fan-labels`. */
export const FAN_RECORDS_KEY = 'fan-records';

/**
 * Ignore a difference smaller than this when counting speed changes.
 *
 * Two per cent covers the plus or minus a tachometer jitters at 1500 RPM (~30
 * RPM), and the absolute floor keeps a very slow fan from being counted as
 * flapping on a difference of two.
 */
const CHANGE_DEADBAND_RPM = 20;
const CHANGE_DEADBAND_FRACTION = 0.02;

/**
 * A longer pause than this between frames is treated as the app not watching.
 *
 * Frames tick at 1 Hz, so anything past five seconds means the window was
 * closed, the machine slept, or the sampler was stopped — none of which is the
 * fan changing its mind.
 */
export const FAN_GAP_MS = 5_000;

/** Below this span a rate is not worth printing; an hour is one honest unit. */
const MIN_SPAN_FOR_RATE_MS = 60_000;

/** The accumulated counters for one header. */
export interface FanRecord {
  readonly firstMs: number;
  readonly lastMs: number;
  readonly samples: number;
  readonly rpmMin: number;
  readonly rpmMax: number;
  readonly rpmSum: number;
  readonly lastRpm: number;
  /** Transitions past the deadband, excluding the ones across a gap. */
  readonly changes: number;
  /** Separate count: a header can be seen without a temperature chosen for it. */
  readonly celsiusSamples: number;
  readonly celsiusMin: number;
  readonly celsiusMax: number;
  readonly celsiusSum: number;
}

export type FanRecords = Readonly<Record<string, FanRecord>>;

/** One header in one frame, already paired with the temperature it follows. */
export interface FanSample {
  readonly header: string;
  readonly rpm: number;
  /** Null when nobody has chosen a temperature for this header. */
  readonly celsius: number | null;
}

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

function addSample(record: FanRecord | undefined, timestampMs: number, sample: FanSample) {
  const rpm = sample.rpm;
  const celsius = sample.celsius;

  if (record === undefined) {
    return {
      firstMs: timestampMs,
      lastMs: timestampMs,
      samples: 1,
      rpmMin: rpm,
      rpmMax: rpm,
      rpmSum: rpm,
      lastRpm: rpm,
      changes: 0,
      celsiusSamples: celsius === null ? 0 : 1,
      celsiusMin: celsius ?? 0,
      celsiusMax: celsius ?? 0,
      celsiusSum: celsius ?? 0,
    } satisfies FanRecord;
  }

  const withinWatch = timestampMs - record.lastMs <= FAN_GAP_MS;
  const moved = Math.abs(rpm - record.lastRpm);
  const deadband = Math.max(CHANGE_DEADBAND_RPM, record.lastRpm * CHANGE_DEADBAND_FRACTION);
  const changed = withinWatch && moved >= deadband;

  return {
    firstMs: record.firstMs,
    lastMs: timestampMs,
    samples: record.samples + 1,
    rpmMin: Math.min(record.rpmMin, rpm),
    rpmMax: Math.max(record.rpmMax, rpm),
    rpmSum: record.rpmSum + rpm,
    lastRpm: rpm,
    changes: record.changes + (changed ? 1 : 0),
    celsiusSamples: record.celsiusSamples + (celsius === null ? 0 : 1),
    celsiusMin: celsius === null ? record.celsiusMin : Math.min(record.celsiusMin, celsius),
    celsiusMax: celsius === null ? record.celsiusMax : Math.max(record.celsiusMax, celsius),
    celsiusSum: record.celsiusSum + (celsius ?? 0),
  } satisfies FanRecord;
}

/**
 * Folds one frame into the counters.
 *
 * Returns the same object when the frame carries no fans at all, so a machine
 * without a sensor service does not cause a write every second.
 */
export function recordFrame(
  records: FanRecords,
  timestampMs: number,
  samples: readonly FanSample[],
): FanRecords {
  if (samples.length === 0) return records;

  const next: Record<string, FanRecord> = { ...records };
  let touched = false;

  for (const sample of samples) {
    if (!isFiniteNumber(sample.rpm)) continue;
    next[sample.header] = addSample(records[sample.header], timestampMs, sample);
    touched = true;
  }

  return touched ? next : records;
}

/** What the page prints, derived rather than stored. */
export interface FanSummary {
  readonly samples: number;
  readonly hours: number;
  readonly rpmMin: number;
  readonly rpmMax: number;
  readonly rpmAvg: number;
  /** Null when no temperature has ever been paired with this header. */
  readonly celsiusMin: number | null;
  readonly celsiusMax: number | null;
  readonly celsiusAvg: number | null;
  /** Null until there is enough of a span for a rate to mean anything. */
  readonly changesPerHour: number | null;
}

export function summariseFan(record: FanRecord): FanSummary {
  const spanMs = Math.max(0, record.lastMs - record.firstMs);
  const hours = spanMs / 3_600_000;
  const hasTemperature = record.celsiusSamples > 0;

  return {
    samples: record.samples,
    hours,
    rpmMin: record.rpmMin,
    rpmMax: record.rpmMax,
    rpmAvg: record.rpmSum / Math.max(1, record.samples),
    celsiusMin: hasTemperature ? record.celsiusMin : null,
    celsiusMax: hasTemperature ? record.celsiusMax : null,
    celsiusAvg: hasTemperature ? record.celsiusSum / record.celsiusSamples : null,
    changesPerHour: spanMs >= MIN_SPAN_FOR_RATE_MS ? record.changes / hours : null,
  };
}

/**
 * Defensive, like every reader of this file: counters written by a previous
 * version, or edited by hand, must not be able to stop the page from opening.
 * A record missing a field is dropped rather than half-read.
 */
export function parseFanRecords(value: unknown): FanRecords {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};

  const records: Record<string, FanRecord> = {};

  for (const [header, raw] of Object.entries(value as Record<string, unknown>)) {
    if (header === '' || typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue;

    const fields = raw as Record<string, unknown>;
    const numbers = [
      fields['firstMs'],
      fields['lastMs'],
      fields['samples'],
      fields['rpmMin'],
      fields['rpmMax'],
      fields['rpmSum'],
      fields['lastRpm'],
      fields['changes'],
      fields['celsiusSamples'],
      fields['celsiusMin'],
      fields['celsiusMax'],
      fields['celsiusSum'],
    ];

    if (!numbers.every(isFiniteNumber)) continue;
    const [firstMs, lastMs, samples, rpmMin, rpmMax, rpmSum, lastRpm, changes] = numbers;
    if (
      firstMs === undefined ||
      lastMs === undefined ||
      samples === undefined ||
      rpmMin === undefined ||
      rpmMax === undefined ||
      rpmSum === undefined ||
      lastRpm === undefined ||
      changes === undefined ||
      samples < 1 ||
      lastMs < firstMs
    ) {
      continue;
    }

    records[header] = {
      firstMs,
      lastMs,
      samples,
      rpmMin,
      rpmMax,
      rpmSum,
      lastRpm,
      changes,
      celsiusSamples: numbers[8] as number,
      celsiusMin: numbers[9] as number,
      celsiusMax: numbers[10] as number,
      celsiusSum: numbers[11] as number,
    };
  }

  return records;
}

/**
 * The frame stream, turned into counters, readable from anywhere.
 *
 * A module singleton for the same reason the metric history is one: a
 * measurement that restarts whenever the user opens a different page answers
 * nothing. `push` is called from the session-long subscription at boot.
 */
export class FanRecordCollector {
  private records: FanRecords = {};
  private readonly listeners = new Set<() => void>();
  private hydrated = false;

  /** Fold one frame in, and tell whoever is looking. */
  push(frame: { readonly system: SystemMetrics; readonly timestampMs: number }): void {
    const samples: FanSample[] = [];
    const labels = activeFanLabels();

    for (const fan of frame.system.fans ?? []) {
      // The temperature comes from the id the person chose for this header, and
      // it may be missing from this frame; the rpm is still worth counting.
      const sensor = fanSensorFor(labels, fan.name);
      samples.push({
        header: fan.name,
        rpm: fan.rpm,
        celsius: sensor === null ? null : sensorCelsius(frame.system, sensor),
      });
    }

    const next = recordFrame(this.records, frame.timestampMs, samples);
    if (next === this.records) return;

    this.records = next;
    for (const listener of this.listeners) listener();
  }

  /** Replaces the counters with what was stored, once, at startup. */
  hydrate(stored: unknown): void {
    if (this.hydrated) return;
    this.hydrated = true;
    this.records = parseFanRecords(stored);
    for (const listener of this.listeners) listener();
  }

  /** True once something has been measured, so the page can stay quiet before. */
  get started(): boolean {
    return Object.keys(this.records).length > 0;
  }

  current(): FanRecords {
    return this.records;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

export const fanRecords = new FanRecordCollector();

/**
 * Stable references for `useSyncExternalStore`.
 *
 * Declared at module scope rather than inline in the component: an inline
 * `subscribe` is a new function on every render, which makes React resubscribe
 * on every frame — sixty times a second on a busy machine.
 */
export const subscribeFanRecords = (listener: () => void): (() => void) =>
  fanRecords.subscribe(listener);

export const getFanRecords = (): FanRecords => fanRecords.current();

/** How often the counters are written back, at most. */
const SAVE_EVERY_MS = 60_000;

export interface FanRecorderBackends {
  readonly labels?: KeyedBackend;
  readonly records?: KeyedBackend;
  /** Injected by tests, so they do not share the process-wide singleton. */
  readonly collector?: FanRecordCollector;
}

/**
 * Loads what was measured before, and keeps writing it back.
 *
 * Called at boot rather than from a screen: the whole value of this data is
 * that it accumulates while the machine is being used, and a measurement that
 * only ran while one page was open would be a measurement of that page. The
 * frames themselves are folded in by a session-long subscription at the same
 * call site, which is what keeps this function free of the Tauri channel and
 * therefore testable.
 *
 * The names are loaded here as well as in the panel, because the recorder has
 * to know which temperature each header follows even on a run where nobody
 * opens the Thermals page — otherwise a machine would be measured for rpm only
 * until the first visit, and the temperatures would start a day late.
 *
 * Returns a stop function. The counters are only written when they changed:
 * an idle machine that writes a 300-byte file every minute forever is a
 * battery complaint waiting to happen.
 */
export function startFanRecording(options: FanRecorderBackends = {}): () => void {
  const labels = options.labels ?? createKeyedBackend('fan-labels');
  const records = options.records ?? createKeyedBackend(FAN_RECORDS_KEY);
  const collector = options.collector ?? fanRecords;

  void labels
    .load()
    .then((stored) => {
      setActiveFanLabels(parseFanLabels(stored));
    })
    .catch((error: unknown) => {
      reportToLog('warn', error, 'performance');
    });

  void records
    .load()
    .then((stored) => {
      collector.hydrate(stored);
    })
    .catch((error: unknown) => {
      reportToLog('warn', error, 'performance');
    });

  let saved: FanRecords | null = null;
  const timer = setInterval(() => {
    const current = collector.current();
    // Reference equality is exact here: the collector replaces the object on
    // every frame that carried a fan, and reuses it otherwise.
    if (current === saved) return;
    saved = current;
    void records.save(current).catch((error: unknown) => {
      reportToLog('warn', error, 'performance');
    });
  }, SAVE_EVERY_MS);

  return () => {
    clearInterval(timer);
  };
}
