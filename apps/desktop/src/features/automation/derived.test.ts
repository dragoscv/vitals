/**
 * The derived readings, whose reason to exist is one observation: in a cooler
 * room the same processor temperature means the fan does not have to work as
 * hard, and a curve drawn against absolute temperature cannot see that.
 */

import { describe, expect, it } from 'vitest';

import { coolantProxyCelsius, deltaAbove, slopePerMinute } from './derived';
import { EMPTY_REGISTRY, upsertReading, type ExternalReading } from './externalSensors';

const NOW = 1_000_000;

const reading = (
  id: string,
  value: number | null,
  at: number | null = NOW - 1_000,
): ExternalReading => ({
  id,
  name: id,
  unit: 'celsius',
  value,
  at,
  source: 'mqtt',
});

describe('deltaAbove', () => {
  it('subtracts the room from the part when both are live', () => {
    let registry = upsertReading(EMPTY_REGISTRY, reading('cpu', 62));
    registry = upsertReading(registry, reading('room', 21.5));

    expect(deltaAbove(registry, 'cpu', 'room', NOW)).toBe(40.5);
  });

  it('answers nothing when the room is unknown', () => {
    // Treating a missing room as 0 °C would make every delta enormous and drive
    // the fans to maximum exactly when the room sensor had failed.
    const registry = upsertReading(EMPTY_REGISTRY, reading('cpu', 62));

    expect(deltaAbove(registry, 'cpu', 'room', NOW)).toBeNull();
  });

  it('answers nothing when the room is stale, even beside a live part', () => {
    // A live number minus a three-hour-old one is not a difference: it is two
    // instants subtracted from each other.
    let registry = upsertReading(EMPTY_REGISTRY, reading('cpu', 62));
    registry = upsertReading(registry, reading('room', 21.5, NOW - 900_000));

    expect(deltaAbove(registry, 'cpu', 'room', NOW)).toBeNull();
  });

  it('answers nothing when either source has no value', () => {
    let registry = upsertReading(EMPTY_REGISTRY, reading('cpu', null));
    registry = upsertReading(registry, reading('room', 21.5));

    expect(deltaAbove(registry, 'cpu', 'room', NOW)).toBeNull();
  });
});

describe('coolantProxyCelsius', () => {
  const window = 300_000;

  it('reports the coldest the part has been, which is the closest thing to a coolant', () => {
    const samples = [
      { at: NOW - 200_000, celsius: 55 },
      { at: NOW - 100_000, celsius: 38 },
      { at: NOW - 10_000, celsius: 47 },
    ];

    expect(coolantProxyCelsius(samples, NOW, window)).toBe(38);
  });

  it('refuses a window it has not been watching for', () => {
    // A minimum taken over a window whose newest sample is most of the window
    // old is the minimum of whatever was seen, which is not the same claim.
    const samples = [{ at: NOW - 250_000, celsius: 38 }];

    expect(coolantProxyCelsius(samples, NOW, window)).toBeNull();
  });

  it('ignores samples outside the window rather than taking an ancient minimum', () => {
    const samples = [
      { at: NOW - 900_000, celsius: 30 },
      { at: NOW - 20_000, celsius: 48 },
    ];

    expect(coolantProxyCelsius(samples, NOW, window)).toBe(48);
  });

  it('answers nothing for an empty window', () => {
    expect(coolantProxyCelsius([], NOW, window)).toBeNull();
  });

  it('ignores a sample from the future, which is a clock problem not a reading', () => {
    const samples = [
      { at: NOW + 5_000, celsius: 10 },
      { at: NOW - 20_000, celsius: 45 },
    ];

    expect(coolantProxyCelsius(samples, NOW, window)).toBe(45);
  });
});

describe('slopePerMinute', () => {
  it('reports how fast a reading is climbing', () => {
    const samples = [
      { at: NOW - 180_000, celsius: 24 },
      { at: NOW - 60_000, celsius: 27 },
    ];

    // 3 °C over 120 s is 1.5 °C a minute.
    expect(slopePerMinute(samples, NOW, 300_000)).toBe(1.5);
  });

  it('refuses a slope between two readings a moment apart', () => {
    const samples = [
      { at: NOW - 5_000, celsius: 24 },
      { at: NOW - 4_000, celsius: 24.1 },
    ];

    expect(slopePerMinute(samples, NOW, 300_000)).toBeNull();
  });

  it('does not care what order the samples arrive in', () => {
    const samples = [
      { at: NOW - 60_000, celsius: 27 },
      { at: NOW - 180_000, celsius: 24 },
    ];

    expect(slopePerMinute(samples, NOW, 300_000)).toBe(1.5);
  });

  it('answers nothing from a single sample', () => {
    expect(slopePerMinute([{ at: NOW - 60_000, celsius: 24 }], NOW, 300_000)).toBeNull();
  });
});
