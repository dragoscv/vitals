/**
 * The rules a reading subscription is held to, and the conversion from a
 * broker message to something the app can use.
 *
 * These are the parts that decide whether a room sensor appears at all and
 * whether the number it carries can be trusted, so each test is named for the
 * property it protects rather than for the function it calls.
 */

import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { parseSettings } from '../schema';
import type { MqttReadingSubscription } from '../schema';
import {
  MQTT_READING_EVENT,
  MQTT_ID_PREFIX,
  draftProblems,
  emptyDraft,
  idFor,
  toExternalReading,
  toSubscription,
  validFilter,
  type ReadingDraft,
} from './reads';

/**
 * The Rust half of this feature, read as text.
 *
 * Found by trying the two working directories a test runner may use — the
 * package, or the repository root — rather than by `import.meta.url`, which
 * is not a `file:` URL under this runner. If neither works the test fails
 * with the directory it looked from, instead of passing on an empty string.
 */
const rustSource = (): string => {
  const candidates = [
    join('src-tauri', 'src', 'mqtt.rs'),
    join('apps', 'desktop', 'src-tauri', 'src', 'mqtt.rs'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return readFileSync(candidate, 'utf8');
  }
  throw new Error(`the Rust half was not found from ${process.cwd()}`);
};

const stored = (over: Partial<MqttReadingSubscription> = {}): MqttReadingSubscription => ({
  id: 'room',
  name: 'Room',
  topic: 'zigbee2mqtt/room',
  path: 'temperature',
  unit: 'celsius',
  scale: null,
  ...over,
});

describe('a topic filter the broker would refuse', () => {
  it('accepts a literal topic and one wildcard per level', () => {
    expect(validFilter('zigbee2mqtt/room')).toBe(true);
    expect(validFilter('zigbee2mqtt/+')).toBe(true);
    expect(validFilter('home/+/temp')).toBe(true);
    expect(validFilter('home/room/#')).toBe(true);
    expect(validFilter('#')).toBe(true);
  });

  it('refuses a hash that is not the last level, and a plus inside a level', () => {
    expect(validFilter('home/#/temp')).toBe(false);
    expect(validFilter('home/te#mp')).toBe(false);
    expect(validFilter('home/te+mp')).toBe(false);
    expect(validFilter('')).toBe(false);
  });
});

describe('converting a broker reading for the app', () => {
  it('namespaces the id so a scenario cannot be satisfied by another source', () => {
    const reading = toExternalReading({
      sensorId: 'room-temp',
      name: 'Room',
      topic: 'zigbee2mqtt/room',
      unit: 'celsius',
      value: 21.4,
      atMs: 1_700_000_000_000,
    });
    expect(reading).not.toBeNull();
    expect(reading?.id).toBe(`${MQTT_ID_PREFIX}room-temp`);
    expect(reading?.source).toBe('mqtt');
    expect(reading?.unit).toBe('celsius');
    expect(reading?.at).toBe(1_700_000_000_000);
  });

  it('keeps the unit the payload declared, one for one', () => {
    const base = { sensorId: 'x', name: 'X', topic: 't', value: 1, atMs: 1 };
    expect(toExternalReading({ ...base, unit: 'percent' })?.unit).toBe('percent');
    expect(toExternalReading({ ...base, unit: 'rpm' })?.unit).toBe('rpm');
    expect(toExternalReading({ ...base, unit: 'ppm' })?.unit).toBe('ppm');
  });

  it('refuses a unit the app cannot interpret rather than guessing one', () => {
    // A value nobody can name could not take part in a rule, and storing it
    // would suggest otherwise.
    expect(
      toExternalReading({
        sensorId: 'x',
        name: 'X',
        topic: 't',
        unit: 'bananas',
        value: 1,
        atMs: 1,
      }),
    ).toBeNull();
  });

  it('refuses a value that is not a finite number', () => {
    const base = { sensorId: 'x', name: 'X', topic: 't', unit: 'celsius', atMs: 1 };
    expect(toExternalReading({ ...base, value: Number.NaN })).toBeNull();
    expect(toExternalReading({ ...base, value: Number.POSITIVE_INFINITY })).toBeNull();
    // Zero is a measurement, and is kept.
    expect(toExternalReading({ ...base, value: 0 })?.value).toBe(0);
  });

  it('falls back to the id when the reading has no display name', () => {
    const reading = toExternalReading({
      sensorId: 'room-temp',
      name: '   ',
      topic: 't',
      unit: 'celsius',
      value: 1,
      atMs: 1,
    });
    expect(reading?.name).toBe(`${MQTT_ID_PREFIX}room-temp`);
  });
});

describe('the id a reading is stored under', () => {
  it('reads like the thing it names', () => {
    expect(idFor('Room temperature', [])).toBe('room-temperature');
    expect(idFor('  Sensor #2  ', [])).toBe('sensor-2');
  });

  it('is given a suffix rather than replacing a reading already using it', () => {
    // Two readings with one id would mean the second silently overwrote the
    // first, and any scenario naming it would then watch the wrong sensor.
    expect(idFor('Room', ['room'])).toBe('room-2');
    expect(idFor('Room', ['room', 'room-2'])).toBe('room-3');
  });

  it('still produces something usable from a name that is only punctuation', () => {
    expect(idFor('!!!', [])).toBe('reading');
  });
});

describe('a subscription being written', () => {
  const draft = (over: Partial<ReadingDraft> = {}): ReadingDraft => ({
    name: 'Room',
    topic: 'zigbee2mqtt/room',
    path: 'temperature',
    unit: 'celsius',
    ...over,
  });

  it('has nothing wrong with a complete one', () => {
    expect(draftProblems(draft(), [])).toEqual([]);
  });

  it('reports every problem at once, not one per attempt', () => {
    expect(draftProblems(emptyDraft, [])).toEqual(['name', 'topic']);
  });

  it('refuses an unusable filter and a name another reading already holds', () => {
    expect(draftProblems(draft({ topic: 'a/#/b' }), [])).toEqual(['filter']);
    expect(draftProblems(draft({ name: 'Room' }), [stored()])).toEqual(['duplicate']);
  });

  it('turns a draft into a row, trimming and keeping an empty key as the whole payload', () => {
    const row = toSubscription(draft({ name: '  Room  ', path: '  ' }), []);
    expect(row.name).toBe('Room');
    expect(row.path).toBe('');
    expect(row.id).toBe('room');
    expect(row.scale).toBeNull();
  });
});

describe('settings written by hand', () => {
  it('keeps well-formed reading subscriptions and drops unreadable ones', () => {
    const parsed = parseSettings({
      mqtt: {
        url: 'mqtt://broker.local',
        reads: {
          enabled: true,
          sensors: [
            { id: 'a', topic: 'a/temp', unit: 'celsius', name: 'A', path: 't' },
            { id: 'b', topic: 'b/temp' },
            { topic: 'no-id', unit: 'celsius' },
            { id: 'd', topic: 'd/temp', unit: 'bananas' },
            'not an object',
          ],
        },
      },
    });
    expect(parsed.mqtt.reads.enabled).toBe(true);
    expect(parsed.mqtt.reads.sensors.map((sensor) => sensor.id)).toEqual(['a']);
    expect(parsed.mqtt.reads.sensors[0]?.name).toBe('A');
  });

  it('reads as off when nothing was written, and as off when the switch is not true', () => {
    expect(parseSettings({}).mqtt.reads).toEqual({ enabled: false, sensors: [] });
    expect(parseSettings({ mqtt: { reads: { enabled: 'yes' } } }).mqtt.reads.enabled).toBe(false);
  });

  it('keeps a scale only when it is a usable number', () => {
    const withScale = (scale: unknown): number | null | undefined =>
      parseSettings({
        mqtt: { reads: { sensors: [{ id: 'a', topic: 't', unit: 'celsius', scale }] } },
      }).mqtt.reads.sensors[0]?.scale;
    expect(withScale(0.1)).toBe(0.1);
    // Zero would produce nothing usable, and a non-number is not a scale.
    expect(withScale(0)).toBeNull();
    expect(withScale('0.1')).toBeNull();
    expect(withScale(null)).toBeNull();
  });
});

describe('the contract with the Rust half', () => {
  // The two sides compile separately, so nothing but this test notices a
  // rename. Its failure mode is quiet: readings simply never arrive, which
  // looks the same as a sensor that is not configured.
  //
  // The event name itself is pinned by `contract.test.ts`, which runs the real
  // Rust reader against a real broker and feeds its real output through the
  // shipped converter — a stronger claim than reading the name out of a file,
  // so the weaker assertion is not repeated here.
  it('names an event at all, so a reader has something to listen for', () => {
    expect(MQTT_READING_EVENT).not.toBe('');
  });
  it('asks for commands the Rust side defines', () => {
    const source = rustSource();
    for (const command of ['get_mqtt_reads_status', 'start_mqtt_reads', 'stop_mqtt_reads']) {
      expect(source).toContain(`pub async fn ${command}`);
      expect(source).toContain(`pub async fn ${command}(`);
    }
  });
});
