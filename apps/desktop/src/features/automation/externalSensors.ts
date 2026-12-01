/**
 * Readings that do not come from this machine.
 *
 * # Why this is a layer of its own
 *
 * Everything Vitals measures today is read from the machine it runs on, in the
 * same frame, at the same instant. A room thermometer is none of those things:
 * it belongs to somebody else, it arrives over a network, it publishes on its
 * own schedule, and it can stop. A fan curve fed by a sensor that stopped three
 * hours ago is worse than a fan curve fed by nothing, because it looks
 * informed.
 *
 * So an external reading carries the two facts the local ones never needed —
 * **where it came from** and **when it was measured** — and the rule that makes
 * this safe is the same rule the rest of the app already follows: a value that
 * is not there is `null`, never `0`. A dead thermometer is not a room at 0 °C,
 * and a scenario that treats it as one would drive the fans to maximum in a
 * heatwave.
 *
 * # Why the freshness window is per source, and in the record
 *
 * A phone publishes a step count once an hour; an ESP32 in the corner publishes
 * a temperature every ten seconds. One number cannot serve both, so the default
 * belongs to the source and the record keeps the age it was given, which means a
 * scenario can demand a tighter bound than the default without the transport
 * having to know what a scenario is.
 *
 * Nothing in this file opens a socket. It is the shape and the arithmetic, so
 * every transport — a LAN Vitals, an MQTT subscription, Vatra — produces the
 * same records and is judged by the same rules.
 */

/** What a number means, so a comparison never mixes a humidity with a fan. */
export type SensorUnit = 'celsius' | 'percent' | 'rpm' | 'ppm' | 'unknown';

/**
 * Where a reading came from.
 *
 * Kept because the same room can be reported twice — once by Vatra, once by
 * Home Assistant — and the person has to be able to tell which one they linked
 * a scenario to when one of them stops.
 */
export type SensorSource = 'lan' | 'mqtt' | 'vatra' | 'manual';

export interface ExternalReading {
  /** Stable across restarts: `<source>:<source-native id>`. */
  readonly id: string;
  /** What the person calls it. Defaults to the id when nobody has named it. */
  readonly name: string;
  readonly unit: SensorUnit;
  /**
   * The measurement, or `null` when the source has none.
   *
   * `null` and `0` are different facts: a sensor that is offline and a sensor
   * reporting zero are not the same thing, and only one of them should stop an
   * automation.
   */
  readonly value: number | null;
  /** Epoch ms the source measured it, or `null` when the source does not say. */
  readonly at: number | null;
  readonly source: SensorSource;
}

export interface ExternalRegistry {
  readonly readings: Readonly<Record<string, ExternalReading>>;
}

export const EMPTY_REGISTRY: ExternalRegistry = { readings: {} };

/**
 * How long a reading stays usable, per source.
 *
 * Two minutes is deliberately generous for a battery-powered thermometer that
 * publishes on change, and deliberately short compared with the hour a phone
 * takes to publish steps: an automation keyed on steps is not a thing anybody
 * builds, and if they do, they pass their own bound.
 */
export const DEFAULT_MAX_AGE_MS: Readonly<Record<SensorSource, number>> = {
  lan: 10_000,
  mqtt: 120_000,
  vatra: 300_000,
  manual: Number.POSITIVE_INFINITY,
};

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const isUnit = (value: unknown): value is SensorUnit =>
  value === 'celsius' ||
  value === 'percent' ||
  value === 'rpm' ||
  value === 'ppm' ||
  value === 'unknown';

const isSource = (value: unknown): value is SensorSource =>
  value === 'lan' || value === 'mqtt' || value === 'vatra' || value === 'manual';

/**
 * Whether a reading is recent enough to act on.
 *
 * A reading with no timestamp is never fresh: a source that does not say when it
 * measured something has not earned the right to drive a fan. `manual` is the
 * one exception, because a value typed by hand has no clock behind it and the
 * person knows that.
 */
export function isFresh(reading: ExternalReading, now: number, maxAgeMs?: number): boolean {
  if (reading.value === null) return false;
  if (reading.at === null) return reading.source === 'manual';
  const bound = maxAgeMs ?? DEFAULT_MAX_AGE_MS[reading.source];
  if (!Number.isFinite(bound)) return true;
  return now - reading.at <= bound;
}

/** How old a reading is, in ms, or `null` when it has no timestamp. */
export function ageMs(reading: ExternalReading, now: number): number | null {
  return reading.at === null ? null : Math.max(0, now - reading.at);
}

/** One reading by id, or `undefined` when nothing carries that id. */
export function readingById(registry: ExternalRegistry, id: string): ExternalReading | undefined {
  return registry.readings[id];
}

/**
 * A fresh value in the unit asked for, or `null`.
 *
 * The unit is checked rather than assumed: a scenario that keys a fan on a
 * sensor which turned out to be a humidity would otherwise compare a percentage
 * against a temperature and look like it worked.
 */
export function freshValue(
  registry: ExternalRegistry,
  id: string,
  unit: SensorUnit,
  now: number,
  maxAgeMs?: number,
): number | null {
  const reading = registry.readings[id];
  if (reading === undefined || reading.unit !== unit) return null;
  if (!isFresh(reading, now, maxAgeMs)) return null;
  return reading.value;
}

/** Everything usable right now, newest first, for a list on a page. */
export function freshReadings(
  registry: ExternalRegistry,
  now: number,
  maxAgeMs?: number,
): ExternalReading[] {
  return Object.values(registry.readings)
    .filter((reading) => isFresh(reading, now, maxAgeMs))
    .sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
}

/**
 * Inserts or replaces one reading, and drops it when it says nothing.
 *
 * A record with no id is dropped rather than stored under an empty key; a record
 * whose value is `null` is KEPT, because "the sensor answered and it has no
 * reading" is information a page must be able to show, and it is the state a
 * scenario has to refuse to act on.
 */
export function upsertReading(
  registry: ExternalRegistry,
  reading: ExternalReading,
): ExternalRegistry {
  if (reading.id === '') return registry;
  return { readings: { ...registry.readings, [reading.id]: reading } };
}

/**
 * Defensive, like every reader of a stored file.
 *
 * An entry that is not a well-formed record is dropped rather than repaired: a
 * half-read sensor is one a scenario could act on wrongly.
 */
export function parseRegistry(value: unknown): ExternalRegistry {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return EMPTY_REGISTRY;

  const raw = (value as Record<string, unknown>)['readings'];
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return EMPTY_REGISTRY;

  const readings: Record<string, ExternalReading> = {};
  for (const [id, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (id === '' || typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const unit = record['unit'];
    const source = record['source'];
    const value = record['value'];
    const at = record['at'];
    if (!isUnit(unit) || !isSource(source)) continue;
    if (value !== null && !isFiniteNumber(value)) continue;
    if (at !== null && !isFiniteNumber(at)) continue;

    readings[id] = {
      id,
      name: typeof record['name'] === 'string' && record['name'] !== '' ? record['name'] : id,
      unit,
      value: value === null ? null : value,
      at: at === null ? null : at,
      source,
    };
  }

  return { readings };
}

/**
 * The registry as it is stored, so a restart does not start from nothing.
 *
 * Named readings are kept and unnamed ones are not: the values are re-read from
 * their sources within seconds of launch, and a file full of last-run numbers is
 * a file that could be shown as current. The names are the person's, they cannot
 * be re-derived, and losing one is the failure worth preventing.
 */
export function registryForStorage(registry: ExternalRegistry): ExternalRegistry {
  const readings: Record<string, ExternalReading> = {};
  for (const [id, reading] of Object.entries(registry.readings)) {
    if (reading.name === id) continue;
    readings[id] = { ...reading, value: null, at: null };
  }
  return { readings };
}
