/**
 * The bridge for readings taken *from* a broker, and the pure rules that
 * decide whether a subscription may be saved.
 *
 * Separate from `api.ts`, which publishes: the two directions have their own
 * switches, their own status and their own failure modes, and keeping them in
 * one file would make "the broker is down" mean two different things.
 *
 * The conversion from a Rust reading to the app's external reading lives here
 * rather than in a component so it can be tested without a host: everything a
 * reading needs to be useful — an id nobody else can collide with, a unit the
 * rules engine understands, and a receipt time — is decided in one place.
 */

import type { ExternalReading, SensorUnit } from '../../features/automation/externalSensors';
import type { MqttReadingSubscription, ReadingUnit } from '../schema';
import { readingUnits } from '../schema';
import { hasTauriHost } from '../../shell/host';

/** A reading as Rust sends it, camelCase like the rest of the contract. */
export interface MqttReading {
  readonly sensorId: string;
  readonly name: string;
  readonly topic: string;
  readonly unit: string;
  readonly value: number;
  /** When this machine received it, in milliseconds since the epoch. */
  readonly atMs: number;
}

export interface ReadsStatus {
  /** Whether the reader is up — not whether the broker is reachable. */
  readonly running: boolean;
  /** The last refused start, if any. */
  readonly error: string | null;
  readonly sensors: number;
}

export interface ReadsRequest {
  readonly url: string;
  readonly username?: string;
  readonly sensors: readonly MqttReadingSubscription[];
}

export interface ReadsApi {
  status(): Promise<ReadsStatus>;
  start(request: ReadsRequest): Promise<ReadsStatus>;
  stop(): Promise<ReadsStatus>;
  /**
   * Subscribes to incoming readings and resolves to the unsubscribe function.
   * The caller must call it: a listener left behind outlives the panel.
   */
  onReading(handler: (reading: MqttReading) => void): Promise<() => void>;
}

async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const core = await import('@tauri-apps/api/core');
  return core.invoke<T>(command, args);
}

export const tauriReadsApi: ReadsApi = {
  status: () => invoke<ReadsStatus>('get_mqtt_reads_status'),
  start: (request) =>
    invoke<ReadsStatus>('start_mqtt_reads', {
      url: request.url,
      username: request.username === undefined || request.username === '' ? null : request.username,
      sensors: request.sensors,
    }),
  stop: () => invoke<ReadsStatus>('stop_mqtt_reads'),
  async onReading(handler) {
    const event = await import('@tauri-apps/api/event');
    return event.listen<MqttReading>(MQTT_READING_EVENT, (message) => handler(message.payload));
  },
};

/**
 * What the panel gets without a host: nothing runs, and nothing pretends to.
 *
 * `start` rejects rather than resolving, because a subscription saved against
 * a reader that was never started would look like a working sensor that simply
 * never reports — the least debuggable state there is.
 */
export const noHostReadsApi: ReadsApi = {
  status: () => Promise.resolve({ running: false, error: null, sensors: 0 }),
  start: () => Promise.reject(new Error('no host')),
  stop: () => Promise.resolve({ running: false, error: null, sensors: 0 }),
  onReading: () => Promise.resolve(() => undefined),
};

export function defaultReadsApi(): ReadsApi {
  return hasTauriHost() ? tauriReadsApi : noHostReadsApi;
}

/** The prefix on the id a reading gets, so it can never collide with a
 * locally-measured reading or with a future transport. */
export const MQTT_ID_PREFIX = 'mqtt:';

/**
 * The event one reading arrives on, matching `READING_EVENT` in
 * `apps/desktop/src-tauri/src/mqtt.rs`.
 *
 * Exported and asserted against that file by `reads.test.ts`, because the two
 * sides compile separately: a rename on either side would otherwise fail
 * silently, and a sensor that never reports looks exactly like a sensor that
 * is not there.
 */
export const MQTT_READING_EVENT = 'mqtt-reading';

const unitMap: Readonly<Record<ReadingUnit, SensorUnit>> = {
  celsius: 'celsius',
  percent: 'percent',
  rpm: 'rpm',
  ppm: 'ppm',
};

/**
 * One reading from the broker, as the rest of the app sees an external one.
 *
 * `source` is `mqtt` so the panel can say where a number came from, and the
 * id is prefixed so a scenario written against `mqtt:room-temp` cannot be
 * silently satisfied by a different transport later. A unit the app has no
 * name for produces `null` rather than a guess: a value nobody can interpret
 * must not be able to take part in a rule.
 */
export function toExternalReading(reading: MqttReading): ExternalReading | null {
  const unit = unitMap[reading.unit as ReadingUnit];
  if (unit === undefined) return null;
  if (!Number.isFinite(reading.value)) return null;
  const id = `${MQTT_ID_PREFIX}${reading.sensorId.trim()}`;
  if (id === MQTT_ID_PREFIX) return null;
  return {
    id,
    name: reading.name.trim() === '' ? id : reading.name,
    unit,
    value: reading.value,
    at: reading.atMs,
    source: 'mqtt',
  };
}

/** A subscription being written in the panel, before it has an id. */
export interface ReadingDraft {
  readonly name: string;
  readonly topic: string;
  readonly path: string;
  readonly unit: ReadingUnit;
}

export const emptyDraft: ReadingDraft = {
  name: '',
  topic: '',
  path: '',
  unit: 'celsius',
};

/**
 * Whether a topic filter is one a broker accepts.
 *
 * `+` must be a whole level and `#` must be the last level on its own; the
 * same rule `vitals_mqtt::subscribe::valid_filter` enforces. Checked here as
 * well so the form can refuse before a save round trip, and because a filter
 * the broker rejects is a sensor that never reports with nothing on screen to
 * say why.
 */
export function validFilter(filter: string): boolean {
  if (filter === '' || filter.length > 65_535) return false;
  const levels = filter.split('/');
  return levels.every((level, index) => {
    if (level.includes('#')) return level === '#' && index === levels.length - 1;
    return !level.includes('+') || level === '+';
  });
}

/**
 * The id a draft is stored under: its name, reduced to something stable.
 *
 * Derived from the name so the id in a scenario reads like the thing it
 * refers to, and suffixed when that name is already taken — two readings with
 * one id would mean the second silently replaces the first.
 */
export function idFor(name: string, taken: readonly string[]): string {
  const base =
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'reading';
  if (!taken.includes(base)) return base;
  for (let suffix = 2; suffix < 1000; suffix += 1) {
    const candidate = `${base}-${suffix}`;
    if (!taken.includes(candidate)) return candidate;
  }
  return `${base}-reading`;
}

/** Why a draft cannot be saved, in the words the form shows. */
export type DraftProblem = 'name' | 'topic' | 'filter' | 'duplicate';

/**
 * Everything wrong with a draft, as a set of field names.
 *
 * A set rather than one message: a form that reports one problem at a time
 * makes the user submit repeatedly to discover the rest.
 */
export function draftProblems(
  draft: ReadingDraft,
  existing: readonly MqttReadingSubscription[],
): readonly DraftProblem[] {
  const problems: DraftProblem[] = [];
  const name = draft.name.trim();
  const topic = draft.topic.trim();
  if (name === '') problems.push('name');
  if (topic === '') {
    problems.push('topic');
  } else if (!validFilter(topic)) {
    problems.push('filter');
  }
  if (!readingUnits.includes(draft.unit)) problems.push('topic');
  // A name that reduces to an id another reading already holds is refused
  // rather than renamed behind the user's back: the id is what a scenario
  // names, and quietly changing it would break a rule they already wrote.
  const id = idFor(name, []);
  if (name !== '' && existing.some((sensor) => sensor.id === id)) problems.push('duplicate');
  return problems;
}

/** Turns a draft into the row that is stored. */
export function toSubscription(
  draft: ReadingDraft,
  existing: readonly MqttReadingSubscription[],
): MqttReadingSubscription {
  const name = draft.name.trim();
  return {
    id: idFor(
      name,
      existing.map((sensor) => sensor.id),
    ),
    name,
    topic: draft.topic.trim(),
    path: draft.path.trim(),
    unit: draft.unit,
    scale: null,
  };
}
