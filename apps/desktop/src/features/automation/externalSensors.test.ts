/**
 * External readings, whose whole job is to be honest about two things a local
 * reading never needed: where it came from, and when it was measured.
 *
 * Every test here corresponds to a way a dead or lying sensor could drive a fan.
 */

import { describe, expect, it } from 'vitest';

import {
  DEFAULT_MAX_AGE_MS,
  EMPTY_REGISTRY,
  ageMs,
  freshReadings,
  freshValue,
  isFresh,
  parseRegistry,
  registryForStorage,
  upsertReading,
  type ExternalReading,
} from './externalSensors';

const NOW = 1_000_000;

const reading = (over: Partial<ExternalReading> = {}): ExternalReading => ({
  id: 'mqtt:home/room/temperature',
  name: 'Room',
  unit: 'celsius',
  value: 21.5,
  at: NOW - 1_000,
  source: 'mqtt',
  ...over,
});

describe('isFresh', () => {
  it('accepts a reading inside its window and refuses one outside it', () => {
    expect(isFresh(reading(), NOW)).toBe(true);
    expect(isFresh(reading({ at: NOW - DEFAULT_MAX_AGE_MS.mqtt - 1 }), NOW)).toBe(false);
  });

  it('refuses a reading whose value is missing, however recent it is', () => {
    // The whole point: "the sensor answered and had nothing" is not a reading.
    expect(isFresh(reading({ value: null }), NOW)).toBe(false);
  });

  it('bends the window per source, because sources publish at different rates', () => {
    // A LAN Vitals reports every second; a battery thermometer on change.
    const lan = reading({ source: 'lan', at: NOW - 30_000 });
    const mqtt = reading({ source: 'mqtt', at: NOW - 30_000 });

    expect(isFresh(lan, NOW)).toBe(false);
    expect(isFresh(mqtt, NOW)).toBe(true);
  });

  it('honours a tighter bound when the caller demands one', () => {
    expect(isFresh(reading({ at: NOW - 5_000 }), NOW, 1_000)).toBe(false);
  });

  it('refuses a reading with no timestamp, except one typed by hand', () => {
    expect(isFresh(reading({ at: null }), NOW)).toBe(false);
    expect(isFresh(reading({ at: null, source: 'manual' }), NOW)).toBe(true);
  });
});

describe('ageMs', () => {
  it('reports the age, and refuses to invent one for an undated reading', () => {
    expect(ageMs(reading({ at: NOW - 7_000 }), NOW)).toBe(7_000);
    expect(ageMs(reading({ at: null }), NOW)).toBeNull();
  });
});

describe('freshValue', () => {
  it('answers only when the unit matches, so a humidity is never a temperature', () => {
    const registry = upsertReading(EMPTY_REGISTRY, reading({ unit: 'percent', value: 55 }));

    expect(freshValue(registry, 'mqtt:home/room/temperature', 'celsius', NOW)).toBeNull();
    expect(freshValue(registry, 'mqtt:home/room/temperature', 'percent', NOW)).toBe(55);
  });

  it('answers null for a stale reading rather than its last value', () => {
    const registry = upsertReading(EMPTY_REGISTRY, reading({ at: NOW - 600_000 }));

    expect(freshValue(registry, 'mqtt:home/room/temperature', 'celsius', NOW)).toBeNull();
  });

  it('answers null for an id nobody carries', () => {
    expect(freshValue(EMPTY_REGISTRY, 'mqtt:nope', 'celsius', NOW)).toBeNull();
  });
});

describe('upsertReading', () => {
  it('replaces by id, so a sensor that moved keeps one entry', () => {
    const first = upsertReading(EMPTY_REGISTRY, reading({ value: 20 }));
    const second = upsertReading(first, reading({ value: 22 }));

    expect(Object.keys(second.readings)).toHaveLength(1);
    expect(second.readings['mqtt:home/room/temperature']?.value).toBe(22);
  });

  it('keeps a reading whose value is missing, because that is information', () => {
    // Dropping it would make a page show "no such sensor" instead of "the
    // sensor is there and answered nothing", which are different failures.
    const registry = upsertReading(EMPTY_REGISTRY, reading({ value: null }));

    expect(registry.readings['mqtt:home/room/temperature']).toBeDefined();
  });

  it('refuses a record with no id rather than storing it under a blank key', () => {
    expect(upsertReading(EMPTY_REGISTRY, reading({ id: '' }))).toBe(EMPTY_REGISTRY);
  });
});

describe('freshReadings', () => {
  it('lists what is usable now, newest first', () => {
    let registry = upsertReading(EMPTY_REGISTRY, reading({ id: 'a', at: NOW - 5_000 }));
    registry = upsertReading(registry, reading({ id: 'b', at: NOW - 1_000 }));
    registry = upsertReading(registry, reading({ id: 'c', at: NOW - 900_000 }));

    expect(freshReadings(registry, NOW).map((entry) => entry.id)).toEqual(['b', 'a']);
  });
});

describe('parseRegistry', () => {
  it('reads back what it stored', () => {
    const registry = upsertReading(EMPTY_REGISTRY, reading());
    const stored = JSON.parse(JSON.stringify(registry));

    expect(parseRegistry(stored)).toEqual(registry);
  });

  it('drops an entry it cannot read rather than half-reading it', () => {
    const parsed = parseRegistry({
      readings: {
        good: { unit: 'celsius', source: 'mqtt', value: 20, at: 1, name: 'Ok' },
        noUnit: { source: 'mqtt', value: 20, at: 1 },
        badUnit: { unit: 'bananas', source: 'mqtt', value: 20, at: 1 },
        noSource: { unit: 'celsius', value: 20, at: 1 },
        notObject: 'nonsense',
      },
    });

    expect(Object.keys(parsed.readings)).toEqual(['good']);
  });

  it('accepts a reading with no value and no timestamp, because that is a state', () => {
    const parsed = parseRegistry({
      readings: { a: { unit: 'celsius', source: 'mqtt', value: null, at: null } },
    });

    expect(parsed.readings['a']?.value).toBeNull();
    expect(parsed.readings['a']?.name).toBe('a');
  });

  it('survives anything that is not a registry', () => {
    for (const value of [null, undefined, 42, 'x', [], { readings: 'x' }]) {
      expect(parseRegistry(value)).toEqual(EMPTY_REGISTRY);
    }
  });
});

describe('registryForStorage', () => {
  it('keeps the name a person typed and forgets the reading', () => {
    // The values are re-read within seconds of launch; the name cannot be
    // re-derived, so losing it is the failure worth preventing.
    const registry = upsertReading(EMPTY_REGISTRY, reading({ name: 'Living room' }));
    const stored = registryForStorage(registry);

    expect(stored.readings['mqtt:home/room/temperature']?.name).toBe('Living room');
    expect(stored.readings['mqtt:home/room/temperature']?.value).toBeNull();
    expect(stored.readings['mqtt:home/room/temperature']?.at).toBeNull();
  });

  it('drops an entry nobody named, because an unnamed reading is not worth a file', () => {
    const unnamed = reading({ name: 'mqtt:home/room/temperature' });

    expect(registryForStorage(upsertReading(EMPTY_REGISTRY, unnamed)).readings).toEqual({});
  });
});
