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

/**
 * The airflow histogram: which temperature was seen at which speed.
 *
 * Eleven totals answer "how fast does it go" and "how often does it move", and
 * neither can answer the question the owner actually asked — whether a faster fan
 * was buying anything. That is a question about a *pair* of numbers, so this
 * keeps a small fixed histogram of rpm against temperature instead of a series:
 * a bucket per 200 RPM, and in each bucket how many samples landed there and
 * what they added up to in degrees.
 *
 * Twenty buckets covers 0–4000 RPM, which is every fan this is likely to meet;
 * anything faster lands in the last one, so the arrays are a fixed size and the
 * record cannot grow with how long the machine runs. The cost is stated plainly:
 * this is a correlation over the machine's own behaviour and not a controlled
 * experiment, because the load moved the fan and the temperature at the same
 * time. It can show that extra airflow was *not* buying anything, which is the
 * useful direction; it can never prove that it was.
 */
export const FAN_RPM_BUCKET = 200;
export const FAN_RPM_BUCKETS = 20;

/** The bucket a speed lands in, clamped so the histogram cannot grow. */
export function bucketIndex(rpm: number): number {
  if (!Number.isFinite(rpm) || rpm <= 0) return 0;
  return Math.min(FAN_RPM_BUCKETS - 1, Math.floor(rpm / FAN_RPM_BUCKET));
}

/** The speed a bucket stands for, its lower edge. */
export function bucketRpm(index: number): number {
  return index * FAN_RPM_BUCKET;
}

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
  /** Samples per speed bucket; always `FAN_RPM_BUCKETS` long. */
  readonly bucketSamples: readonly number[];
  /** Sum of the temperatures observed in each bucket, of the same length. */
  readonly bucketCelsiusSum: readonly number[];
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

/** A fresh, empty histogram. */
function emptyBuckets(): number[] {
  return new Array<number>(FAN_RPM_BUCKETS).fill(0);
}

/**
 * A record's histogram, or empty buckets when it has none.
 *
 * A record written before the histogram existed has no such fields, and
 * dropping it would throw away every counter the machine had already
 * accumulated — the one outcome worse than a missing histogram. So an absent or
 * malformed histogram reads as empty, and `parseFanRecords` keeps the record.
 */
function readBuckets(value: unknown, length: number): number[] {
  if (!Array.isArray(value) || value.length !== length) return emptyBuckets();
  return value.every(isFiniteNumber) ? [...value] : emptyBuckets();
}

function addSample(record: FanRecord | undefined, timestampMs: number, sample: FanSample) {
  const rpm = sample.rpm;
  const celsius = sample.celsius;

  if (record === undefined) {
    const samples = emptyBuckets();
    const sums = emptyBuckets();
    if (celsius !== null) {
      const bucket = bucketIndex(rpm);
      samples[bucket] = 1;
      sums[bucket] = celsius;
    }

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
      bucketSamples: samples,
      bucketCelsiusSum: sums,
    } satisfies FanRecord;
  }

  const withinWatch = timestampMs - record.lastMs <= FAN_GAP_MS;
  const moved = Math.abs(rpm - record.lastRpm);
  const deadband = Math.max(CHANGE_DEADBAND_RPM, record.lastRpm * CHANGE_DEADBAND_FRACTION);
  const changed = withinWatch && moved >= deadband;

  // A histogram is a fresh pair of arrays, like every other field: the record is
  // replaced, never mutated, so the collector's identity check keeps working.
  const bucketSamples = [...record.bucketSamples];
  const bucketCelsiusSum = [...record.bucketCelsiusSum];
  if (celsius !== null) {
    const bucket = bucketIndex(rpm);
    bucketSamples[bucket] = (bucketSamples[bucket] ?? 0) + 1;
    bucketCelsiusSum[bucket] = (bucketCelsiusSum[bucket] ?? 0) + celsius;
  }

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
    bucketSamples,
    bucketCelsiusSum,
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

/** The least evidence a bucket needs before it may speak for its speed. */
const MIN_BUCKET_SAMPLES = 5;

/** Below this the two buckets are the same speed with extra steps. */
const MIN_BUCKET_SPAN_RPM = 400;

/**
 * What the histogram says about whether more airflow was buying anything.
 *
 * The three verdicts, and the honesty each one owes:
 *
 * - `airflow-cools` — the warmer buckets were measured *cooler*. The fan was
 *   gaining something.
 * - `flat` — the warmer buckets were measured at about the same temperature.
 *   In the range this fan actually ran, more speed did not buy temperature, and
 *   that is the case a quieter curve is safe.
 * - `load-dominated` — the warmer buckets were measured warmer. This is the
 *   ordinary confound and it means nothing on its own: the machine turned the
 *   fan up *because* it was working harder, so of course it was hotter. It is
 *   reported rather than hidden, because a person reading "the fan helps" out of
 *   a positive number has learned the opposite of the truth.
 *
 * `too-little-data` when fewer than two speed buckets have enough samples, or
 * when they are close enough to be one speed. A verdict from one bucket would be
 * a verdict about nothing, and printing "flat" from a single speed is exactly
 * the kind of confident sentence this app refuses to make.
 */
export type FanSaturationVerdict = 'airflow-cools' | 'flat' | 'load-dominated' | 'too-little-data';

export interface FanSaturation {
  readonly verdict: FanSaturationVerdict;
  /** The slower of the two buckets used, its lower edge in RPM. */
  readonly lowRpm: number;
  readonly lowCelsius: number;
  readonly highRpm: number;
  readonly highCelsius: number;
  /** Degrees per 1000 RPM between them, or null when there was no pair. */
  readonly celsiusPer1000Rpm: number | null;
}

export function saturation(record: FanRecord): FanSaturation {
  const usable: { rpm: number; celsius: number }[] = [];

  for (let index = 0; index < Math.min(record.bucketSamples.length, FAN_RPM_BUCKETS); index += 1) {
    const count = record.bucketSamples[index] ?? 0;
    const sum = record.bucketCelsiusSum[index] ?? 0;
    if (count < MIN_BUCKET_SAMPLES) continue;
    usable.push({ rpm: bucketRpm(index), celsius: sum / count });
  }

  const low = usable[0];
  const high = usable[usable.length - 1];

  if (low === undefined || high === undefined || high.rpm - low.rpm < MIN_BUCKET_SPAN_RPM) {
    return {
      verdict: 'too-little-data',
      lowRpm: low?.rpm ?? 0,
      lowCelsius: low?.celsius ?? 0,
      highRpm: high?.rpm ?? 0,
      highCelsius: high?.celsius ?? 0,
      celsiusPer1000Rpm: null,
    };
  }

  const per1000 = ((high.celsius - low.celsius) / (high.rpm - low.rpm)) * 1_000;
  const rounded = Math.round(per1000 * 10) / 10;

  return {
    verdict: rounded <= -0.5 ? 'airflow-cools' : rounded <= 1.5 ? 'flat' : 'load-dominated',
    lowRpm: low.rpm,
    lowCelsius: Math.round(low.celsius * 10) / 10,
    highRpm: high.rpm,
    highCelsius: Math.round(high.celsius * 10) / 10,
    celsiusPer1000Rpm: rounded,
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
      bucketSamples: readBuckets(fields['bucketSamples'], FAN_RPM_BUCKETS),
      bucketCelsiusSum: readBuckets(fields['bucketCelsiusSum'], FAN_RPM_BUCKETS),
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
