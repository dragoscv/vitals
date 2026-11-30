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
  FanRecordCollector,
  parseFanRecords,
  recordFrame,
  summariseFan,
  type FanRecord,
  type FanSample,
} from './fanHistory';
import { setActiveFanLabels } from './fanLabels';
import { SENSOR_CPU } from './sensorIds';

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
  };
}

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
