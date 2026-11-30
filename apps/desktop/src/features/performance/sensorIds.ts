/**
 * The grammar of a temperature reading id, in one place.
 *
 * A fan is paired with a temperature by id (`cpu`, `gpu:0:hotspot`,
 * `disk:2`), and two different parts of the app now have to agree on what those
 * ids mean: the Thermals page builds them from a frame, and the fan recorder
 * reads a temperature back out of a later frame with the id a person chose.
 * Building the string in one file and parsing it in another is exactly the kind
 * of contract no compiler checks — renaming a field in Rust would leave both
 * sides silently agreeing on nothing — so the builders and the reader live
 * together, and `sensorIds.test.ts` asserts that every id the page produces can
 * be resolved back to the reading it was built from.
 */

import type { SystemMetrics } from '@vitals/protocol';

export const SENSOR_CPU = 'cpu';
export const SENSOR_BATTERY = 'battery';

const GPU_PREFIX = 'gpu:';
const DISK_PREFIX = 'disk:';
const HOTSPOT_SUFFIX = ':hotspot';

export const gpuSensorId = (id: number, hotspot = false): string =>
  hotspot ? `${GPU_PREFIX}${id}${HOTSPOT_SUFFIX}` : `${GPU_PREFIX}${id}`;

export const diskSensorId = (id: number): string => `${DISK_PREFIX}${id}`;

const idFrom = (value: string, prefix: string): number | null => {
  const rest = value.slice(prefix.length);
  if (rest === '' || !/^\d+$/.test(rest)) return null;
  return Number(rest);
};

/**
 * The temperature behind a reading id, or null if this frame cannot supply it.
 *
 * Null rather than zero when the id names something the frame does not carry:
 * a disk that stopped reporting is not a disk at 0 °C, and a fan curve fed a
 * zero would drive the fan to its maximum for no reason.
 */
export function sensorCelsius(system: SystemMetrics, id: string): number | null {
  if (id === SENSOR_CPU) return system.cpu.temperature;
  if (id === SENSOR_BATTERY) return system.battery?.temperature ?? null;

  if (id.startsWith(GPU_PREFIX)) {
    const hotspot = id.endsWith(HOTSPOT_SUFFIX);
    const raw = hotspot ? id.slice(0, -HOTSPOT_SUFFIX.length) : id;
    const index = idFrom(raw, GPU_PREFIX);
    if (index === null) return null;
    const gpu = system.gpus.find((candidate) => candidate.id === index);
    if (gpu === undefined) return null;
    return hotspot ? gpu.hotspotTemperature : gpu.temperature;
  }

  if (id.startsWith(DISK_PREFIX)) {
    const index = idFrom(id, DISK_PREFIX);
    if (index === null) return null;
    return system.disks.find((disk) => disk.id === index)?.temperature ?? null;
  }

  return null;
}
