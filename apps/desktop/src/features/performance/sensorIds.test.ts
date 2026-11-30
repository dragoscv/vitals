/**
 * The contract between the two halves of the sensor grammar.
 *
 * The Thermals page turns a frame into reading ids, and the fan recorder turns
 * an id a person chose back into a temperature out of a later frame. Nothing
 * in the type system connects those two directions, so the assertion that
 * matters is a round trip: every id the page can build must resolve, from the
 * same frame, back to the reading it was built from.
 */

import { describe, expect, it } from 'vitest';

import { makeBattery, makeCpu, makeDisk, makeSystem } from '@/features/dashboard/test-fixtures';

import { SENSOR_BATTERY, SENSOR_CPU, diskSensorId, gpuSensorId, sensorCelsius } from './sensorIds';

const machine = () =>
  makeSystem({
    cpu: { temperature: 47 },
    gpus: [
      { id: 0, temperature: 52, hotspotTemperature: 68 },
      { id: 3, temperature: 61, hotspotTemperature: null },
    ],
    disks: [
      { id: 0, temperature: 38 },
      { id: 2, temperature: 41 },
    ],
    battery: makeBattery({ temperature: 30 }),
  });

describe('the id the page builds is the id the recorder can resolve', () => {
  it('resolves every GPU reading the page would show, core and hotspot alike', () => {
    const system = machine();

    for (const gpu of system.gpus) {
      if (gpu.temperature !== null) {
        expect(sensorCelsius(system, gpuSensorId(gpu.id))).toBe(gpu.temperature);
      }
      if (gpu.hotspotTemperature !== null) {
        expect(sensorCelsius(system, gpuSensorId(gpu.id, true))).toBe(gpu.hotspotTemperature);
      }
    }
  });

  it('resolves every disk and both single readings', () => {
    const system = machine();

    for (const disk of system.disks) {
      if (disk.temperature !== null) {
        expect(sensorCelsius(system, diskSensorId(disk.id))).toBe(disk.temperature);
      }
    }
    expect(sensorCelsius(system, SENSOR_CPU)).toBe(47);
    expect(sensorCelsius(system, SENSOR_BATTERY)).toBe(30);
  });

  it('keeps a hotspot apart from the core reading of the same card', () => {
    // The suffix is the whole difference, and a parse that dropped it would
    // silently feed a fan the core number while the page showed the hotspot.
    expect(gpuSensorId(0)).not.toBe(gpuSensorId(0, true));
    const system = machine();
    expect(sensorCelsius(system, gpuSensorId(0))).toBe(52);
    expect(sensorCelsius(system, gpuSensorId(0, true))).toBe(68);
  });
});

describe('a reading the frame cannot supply is null, never zero', () => {
  it('answers null for an index the frame does not carry', () => {
    const system = machine();

    expect(sensorCelsius(system, gpuSensorId(9))).toBeNull();
    expect(sensorCelsius(system, diskSensorId(9))).toBeNull();
  });

  it('answers null for an id that is not an id at all', () => {
    const system = machine();

    for (const id of ['', 'gpu:', 'gpu:x', 'disk:', 'disk:', 'diskData', 'cpu package', 'cpu:0']) {
      expect(sensorCelsius(system, id)).toBeNull();
    }
  });

  it('answers null when the reading exists in shape but not in this frame', () => {
    const system = machine();

    // A card that reports a core temperature and no hotspot, and a machine
    // with no battery at all: both are unmeasured, which is not 0 °C.
    expect(sensorCelsius(system, gpuSensorId(3, true))).toBeNull();
    expect(sensorCelsius(makeSystem({ battery: null }), SENSOR_BATTERY)).toBeNull();
    expect(
      sensorCelsius(makeSystem({ cpu: makeCpu({ temperature: null }) }), SENSOR_CPU),
    ).toBeNull();
  });

  it('answers null for a disk that stopped reporting rather than room temperature', () => {
    const system = makeSystem({ disks: [makeDisk({ temperature: null })] });

    expect(sensorCelsius(system, diskSensorId(0))).toBeNull();
  });
});
