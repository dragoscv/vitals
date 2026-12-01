/**
 * The fan measurement, whose whole job is to be right about three things:
 *
 * - a gap is not a speed change (the app was closed, the machine slept),
 * - a wobble is not a speed change (the tachometer jitters),
 * - a header with no reading is not a stopped fan.
 *
 * Each of those is the reason a rule exists in the module, so each gets the
 * test that fails when the rule is removed.
 */

import { describe, expect, it, vi } from 'vitest';

import { makeSystem } from '@/features/dashboard/test-fixtures';

import {
  FAN_GAP_MS,
  FAN_RPM_BUCKETS,
  FanRecordCollector,
  bucketIndex,
  parseFanRecords,
  recordFrame,
  saturation,
  summariseFan,
  type FanRecord,
  type FanSample,
} from './fanHistory';
import { setActiveFanLabels } from './fanLabels';
import { SENSOR_CPU } from './sensorIds';

/** The histogram arrays every record carries, all empty. */
const zeros = (): number[] => new Array<number>(FAN_RPM_BUCKETS).fill(0);

const sample = (header: string, rpm: number, celsius: number | null = null): FanSample => ({
  header,
  rpm,
  celsius,
});

describe('recordFrame', () => {
  it('seeds the range, the total and the count from the first sample', () => {
    const records = recordFrame({}, 1_000, [sample('Fan 1', 1_500)]);

    expect(records['Fan 1']).toEqual({
      firstMs: 1_000,
      lastMs: 1_000,
      samples: 1,
      rpmMin: 1_500,
      rpmMax: 1_500,
      rpmSum: 1_500,
      lastRpm: 1_500,
      changes: 0,
      celsiusSamples: 0,
      celsiusMin: 0,
      celsiusMax: 0,
      celsiusSum: 0,
      bucketSamples: zeros(),
      bucketCelsiusSum: zeros(),
    });
  });

  it('counts a move past the deadband and ignores one inside it', () => {
    // 1500 RPM carries a deadband of max(20, 2% = 30). Ten RPM is a wobble;
    // forty-five is the fan changing speed.
    let records = recordFrame({}, 0, [sample('Fan 1', 1_500)]);
    records = recordFrame(records, 1_000, [sample('Fan 1', 1_510)]);
    expect(records['Fan 1']?.changes).toBe(0);

    records = recordFrame(records, 2_000, [sample('Fan 1', 1_545)]);
    expect(records['Fan 1']?.changes).toBe(1);

    // Holding the same speed is not another change.
    records = recordFrame(records, 3_000, [sample('Fan 1', 1_545)]);
    expect(records['Fan 1']?.changes).toBe(1);
    expect(records['Fan 1']?.rpmMin).toBe(1_500);
    expect(records['Fan 1']?.rpmMax).toBe(1_545);
  });

  it('does not blame the fan for the time the app was not watching', () => {
    let records = recordFrame({}, 0, [sample('Fan 1', 1_500)]);
    // The app was closed or the machine slept: the fan may have moved for
    // reasons nobody recorded, so the jump across the gap is not a change.
    records = recordFrame(records, FAN_GAP_MS + 1, [sample('Fan 1', 2_000)]);
    expect(records['Fan 1']?.changes).toBe(0);

    // Resuming does not swallow the next real change: the baseline is now 2000.
    records = recordFrame(records, FAN_GAP_MS + 1 + 1_000, [sample('Fan 1', 2_050)]);
    expect(records['Fan 1']?.changes).toBe(1);
  });

  it('returns the same object when the frame carries no fan at all', () => {
    // Identity, not equality: this is the guard that keeps an idle machine from
    // writing a file every second.
    const records = recordFrame({}, 0, [sample('Fan 1', 1_500)]);

    expect(recordFrame(records, 1_000, [])).toBe(records);
  });

  it('skips a header the frame reports without a reading', () => {
    // NaN is "we cannot see this fan". Recording it as 0 would turn a missing
    // sensor service into a machine full of stopped fans.
    for (const rpm of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const records = recordFrame({}, 1_000, [sample('Fan 1', rpm)]);
      expect(records).toEqual({});
    }
  });

  it('keeps counting the rpm of a header whose temperature is missing', () => {
    const records = recordFrame({}, 1_000, [sample('Fan 1', 1_500, null)]);

    expect(records['Fan 1']?.samples).toBe(1);
    expect(summariseFan(records['Fan 1'] as FanRecord).celsiusAvg).toBeNull();
  });
});

describe('summariseFan', () => {
  const hourOfWatch = (overrides: Partial<FanRecord> = {}): FanRecord => ({
    firstMs: 0,
    lastMs: 3_600_000,
    samples: 3_601,
    rpmMin: 900,
    rpmMax: 1_800,
    rpmSum: 1_500 * 3_601,
    lastRpm: 1_500,
    changes: 6,
    celsiusSamples: 0,
    celsiusMin: 0,
    celsiusMax: 0,
    celsiusSum: 0,
    bucketSamples: zeros(),
    bucketCelsiusSum: zeros(),
    ...overrides,
  });

  it('reports the range, the average and the rate over the span it saw', () => {
    const summary = summariseFan(hourOfWatch());

    expect(summary.hours).toBe(1);
    expect(summary.rpmMin).toBe(900);
    expect(summary.rpmMax).toBe(1_800);
    expect(summary.rpmAvg).toBe(1_500);
    expect(summary.changesPerHour).toBe(6);
  });

  it('reports no rate until there is a span for one to mean anything', () => {
    // Two changes in thirty seconds is not a per-hour figure; printing
    // "240 changes per hour" from half a minute of data is a fabricated number.
    const summary = summariseFan(hourOfWatch({ lastMs: 30_000, samples: 31 }));

    expect(summary.changesPerHour).toBeNull();
    expect(summary.hours).toBeCloseTo(30_000 / 3_600_000, 10);
  });

  it('reports no temperature when none was ever paired with the fan', () => {
    const summary = summariseFan(hourOfWatch());

    expect(summary.celsiusMin).toBeNull();
    expect(summary.celsiusMax).toBeNull();
    expect(summary.celsiusAvg).toBeNull();
  });

  it('averages the temperature over the samples that had one', () => {
    const summary = summariseFan(
      hourOfWatch({ celsiusSamples: 2, celsiusMin: 45, celsiusMax: 55, celsiusSum: 100 }),
    );

    expect(summary.celsiusMin).toBe(45);
    expect(summary.celsiusMax).toBe(55);
    // 100 over two samples, not over the 3601 rpm samples.
    expect(summary.celsiusAvg).toBe(50);
  });
});

describe('parseFanRecords', () => {
  it('reads back exactly what recordFrame wrote, through JSON', () => {
    // The store holds JSON, so this is the real path a restart takes.
    const records = recordFrame({}, 1_000, [sample('Fan 1', 1_500, 45)]);
    const stored = JSON.parse(JSON.stringify(records));

    expect(parseFanRecords(stored)).toEqual(records);
  });

  it('drops a record that is missing a field rather than half-reading it', () => {
    expect(parseFanRecords({ 'Fan 1': { firstMs: 0, lastMs: 1, samples: 1 } })).toEqual({});
  });

  it('drops a record whose times run backwards or whose count is zero', () => {
    const complete = hourRecord();
    expect(parseFanRecords({ 'Fan 1': { ...complete, lastMs: -1 } })).toEqual({});
    expect(parseFanRecords({ 'Fan 1': { ...complete, samples: 0 } })).toEqual({});
  });

  it('survives anything that is not a map of records', () => {
    for (const value of [null, undefined, 42, 'Fan 1', ['Fan 1'], true]) {
      expect(parseFanRecords(value)).toEqual({});
    }

    expect(parseFanRecords({ 'Fan 1': null, 'Fan 2': 'x', 'Fan 3': [] })).toEqual({});
  });
});

/** A complete record, for the parse tests that mutilate one field of it. */
function hourRecord(): FanRecord {
  return {
    firstMs: 0,
    lastMs: 3_600_000,
    samples: 3_601,
    rpmMin: 900,
    rpmMax: 1_800,
    rpmSum: 1_500 * 3_601,
    lastRpm: 1_500,
    changes: 6,
    celsiusSamples: 0,
    celsiusMin: 0,
    celsiusMax: 0,
    celsiusSum: 0,
    bucketSamples: zeros(),
    bucketCelsiusSum: zeros(),
  };
}

describe('the temperature-against-speed histogram', () => {
  it('puts a sample in the bucket its speed falls in, clamped at the top', () => {
    // The clamp is the rule that keeps the arrays a fixed size however fast a
    // fan runs: 99 999 RPM must land in the last bucket, not create a 500th one.
    expect(bucketIndex(0)).toBe(0);
    expect(bucketIndex(199)).toBe(0);
    expect(bucketIndex(200)).toBe(1);
    expect(bucketIndex(3_800)).toBe(FAN_RPM_BUCKETS - 1);
    expect(bucketIndex(99_999)).toBe(FAN_RPM_BUCKETS - 1);
    expect(bucketIndex(Number.NaN)).toBe(0);
  });

  it('records the temperature against the speed it was seen at', () => {
    const records = recordFrame({}, 1_000, [sample('Fan 1', 1_000, 50)]);

    expect(records['Fan 1']?.bucketSamples[bucketIndex(1_000)]).toBe(1);
    expect(records['Fan 1']?.bucketCelsiusSum[bucketIndex(1_000)]).toBe(50);
  });

  it('leaves the histogram alone for a sample with no temperature', () => {
    // The rpm is counted, the pairing is not invented: a bucket with a speed and
    // no temperature would poison the one average this histogram exists for.
    const records = recordFrame({}, 1_000, [sample('Fan 1', 1_000, null)]);

    expect(records['Fan 1']?.bucketSamples).toEqual(zeros());
    expect(records['Fan 1']?.bucketCelsiusSum).toEqual(zeros());
  });

  it('never grows the arrays past their fixed length', () => {
    let records = recordFrame({}, 0, [sample('Fan 1', 99_999, 40)]);
    records = recordFrame(records, 1_000, [sample('Fan 1', 99_999, 41)]);

    expect(records['Fan 1']?.bucketSamples).toHaveLength(FAN_RPM_BUCKETS);
  });

  it('reads a record written before the histogram existed instead of dropping it', () => {
    // Throwing away counters someone had already accumulated is a worse failure
    // than a missing histogram, so an absent one reads as empty.
    const { bucketSamples: _s, bucketCelsiusSum: _c, ...older } = hourRecord();
    const parsed = parseFanRecords({ 'Fan 1': older });

    expect(parsed['Fan 1']?.samples).toBe(3_601);
    expect(parsed['Fan 1']?.bucketSamples).toEqual(zeros());
  });

  it('reads a malformed histogram as empty rather than as someone\u2019s numbers', () => {
    const parsed = parseFanRecords({
      'Fan 1': { ...hourRecord(), bucketSamples: [1, 2], bucketCelsiusSum: ['x'] },
    });

    expect(parsed['Fan 1']?.bucketSamples).toEqual(zeros());
  });
});

describe('saturation', () => {
  /** A record whose histogram is given directly, so the buckets are the subject. */
  const withBuckets = (pairs: readonly (readonly [number, number, number])[]): FanRecord => {
    const bucketSamples = zeros();
    const bucketCelsiusSum = zeros();
    for (const [rpm, celsius, count] of pairs) {
      const index = bucketIndex(rpm);
      bucketSamples[index] = count;
      bucketCelsiusSum[index] = celsius * count;
    }
    return { ...hourRecord(), bucketSamples, bucketCelsiusSum };
  };

  it('says more airflow bought nothing when the warmer speeds were as cool', () => {
    const verdict = saturation(
      withBuckets([
        [1_000, 50, 60],
        [2_000, 50, 60],
      ]),
    );

    expect(verdict.verdict).toBe('flat');
    expect(verdict.celsiusPer1000Rpm).toBe(0);
  });

  it('says the airflow was cooling when the warmer speed was cooler', () => {
    const verdict = saturation(
      withBuckets([
        [1_000, 62, 60],
        [2_000, 55, 60],
      ]),
    );

    expect(verdict.verdict).toBe('airflow-cools');
    expect(verdict.celsiusPer1000Rpm).toBe(-7);
  });

  it('refuses a verdict from one bucket rather than printing a confident zero', () => {
    const verdict = saturation(withBuckets([[1_000, 50, 600]]));

    expect(verdict.verdict).toBe('too-little-data');
    expect(verdict.celsiusPer1000Rpm).toBeNull();
  });

  it('refuses a verdict from two buckets that are the same speed', () => {
    // 1000 and 1200 RPM are one bucket apart
    const verdict = saturation(
      withBuckets([
        [1_000, 50, 60],
        [1_200, 52, 60],
      ]),
    );

    expect(verdict.verdict).toBe('too-little-data');
  });

  it('ignores a bucket with too few samples to speak for its speed', () => {
    const verdict = saturation(
      withBuckets([
        [1_000, 50, 60],
        [3_000, 60, 2],
      ]),
    );

    expect(verdict.verdict).toBe('too-little-data');
  });

  it('calls a strong rise what it is: the load, not the fan', () => {
    const verdict = saturation(
      withBuckets([
        [800, 40, 60],
        [2_800, 78, 60],
      ]),
    );

    expect(verdict.verdict).toBe('load-dominated');
    expect(verdict.celsiusPer1000Rpm).toBe(19);
  });
});

describe('FanRecordCollector', () => {
  const frame = (rpm: number, temperature: number | null, timestampMs: number) => ({
    system: makeSystem({ cpu: { temperature }, fans: [{ name: 'Fan 1', rpm }] }),
    timestampMs,
  });

  it('pairs a frame with the temperature the person chose for that header', () => {
    setActiveFanLabels({ 'Fan 1': { name: '', sensor: SENSOR_CPU } });
    const collector = new FanRecordCollector();

    collector.push(frame(1_500, 45, 1_000));

    expect(summariseFan(collector.current()['Fan 1'] as FanRecord).celsiusAvg).toBe(45);
  });

  it('still counts the rpm when no temperature was ever chosen', () => {
    setActiveFanLabels({});
    const collector = new FanRecordCollector();

    collector.push(frame(1_500, 45, 1_000));

    const record = collector.current()['Fan 1'] as FanRecord;
    expect(record.samples).toBe(1);
    expect(summariseFan(record).celsiusAvg).toBeNull();
  });

  it('counts the rpm when the chosen temperature is absent from this frame', () => {
    setActiveFanLabels({ 'Fan 1': { name: '', sensor: SENSOR_CPU } });
    const collector = new FanRecordCollector();

    collector.push(frame(1_500, null, 1_000));

    const summary = summariseFan(collector.current()['Fan 1'] as FanRecord);
    expect(summary.samples).toBe(1);
    expect(summary.celsiusAvg).toBeNull();
  });

  it('reads what was stored exactly once, so a late start cannot erase it', () => {
    const stored = recordFrame({}, 1_000, [sample('Fan 1', 1_500, 45)]);
    const collector = new FanRecordCollector();

    collector.hydrate(stored);
    collector.hydrate({});

    expect(collector.current()).toEqual(stored);
    expect(collector.started).toBe(true);
  });

  it('stays quiet until something has been measured', () => {
    const collector = new FanRecordCollector();

    expect(collector.started).toBe(false);
    collector.push(frame(1_500, 45, 1_000));
    expect(collector.started).toBe(true);
  });

  it('tells its subscribers only when a frame actually carried a fan', () => {
    setActiveFanLabels({});
    const collector = new FanRecordCollector();
    const listener = vi.fn();
    const stop = collector.subscribe(listener);

    collector.push({ system: makeSystem({ fans: [] }), timestampMs: 1_000 });
    expect(listener).not.toHaveBeenCalled();

    collector.push(frame(1_500, 45, 2_000));
    expect(listener).toHaveBeenCalledTimes(1);

    stop();
    collector.push(frame(1_545, 45, 3_000));
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
