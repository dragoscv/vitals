/**
 * What a person calls their fans.
 *
 * The board reports a header — "Fan 1", "System 4 Pump", "CPU OPT" — which is
 * what the socket on the motherboard is called, not what is plugged into it.
 * The person who built the machine knows: they are the ones who ran the AIO's
 * tubes up to the top case fan. This module is the whole of that knowledge: a
 * name per header, and the temperature reading the fan answers to, so a curve
 * proposed later can be judged against the right sensor instead of the nearest
 * one alphabetically.
 *
 * Keyed by the reported header name rather than by position, because the order
 * the headers come back in is the driver's business: a header that moved must
 * not inherit the label of the one that used to be there. A header that
 * disappears keeps its entry — the fan may be back after a firmware update, and
 * silently forgetting a name someone typed is the worse failure.
 *
 * Nothing here writes to hardware. Naming a fan decides which line a later
 * profile speaks about, and that is all it does until a profile is applied.
 */

/**
 * What is physically plugged into a header.
 *
 * The distinction exists because the consequences differ: a case fan that is
 * told to stop is quiet, and the pump on an AIO that is told to stop is a
 * processor that throttles or shuts down. Nothing in the frame says which is
 * which — the board labels every socket the same way — so the person who built
 * the machine says so, once, and every safety rule keys on that answer rather
 * than on a header name guessed from a string.
 */
export type HeaderKind = 'fan' | 'pump';

/** One header's entry. Both fields are optional in practice, not in shape. */
export interface FanLabel {
  /** What the person calls it. Empty means "no custom name yet". */
  readonly name: string;
  /** Reading id this fan answers to, or null while nobody has chosen one. */
  readonly sensor: string | null;
  /**
   * Present only when the header is a pump.
   *
   * Storing the mark rather than the default keeps the file honest about the
   * one decision that changes the safety rules, and absent is read as a fan —
   * the direction that imposes no floor a later version might not lift.
   */
  readonly kind?: HeaderKind;
}

export type FanLabelMap = Readonly<Record<string, FanLabel>>;

/** Long enough for "Top radiator push/pull", short enough for a control. */
const MAX_NAME = 40;

export const EMPTY_FAN_LABELS: FanLabelMap = {};

const clean = (value: string): string => value.trim().slice(0, MAX_NAME);

/**
 * Defensive, because the file is written by a previous version of this app and
 * is editable by hand. Anything unrecognised is dropped rather than thrown: a
 * cosmetic name must never stop the page from opening.
 */
export function parseFanLabels(value: unknown): FanLabelMap {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return EMPTY_FAN_LABELS;

  const entries = Object.entries(value as Record<string, unknown>);
  const labels: Record<string, FanLabel> = {};

  for (const [header, raw] of entries) {
    if (header === '' || typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue;

    const record = raw as Record<string, unknown>;
    const name = typeof record['name'] === 'string' ? clean(record['name']) : '';
    const sensor = typeof record['sensor'] === 'string' ? record['sensor'].trim() : '';
    // Only `pump` is stored: absence is a fan, and writing the default into
    // every entry would inflate the file with a value nobody chose.
    const kind = record['kind'] === 'pump' ? ('pump' as const) : undefined;
    if (name === '' && sensor === '' && kind === undefined) continue;

    const chosen = sensor === '' ? null : sensor;
    labels[header] = kind === undefined ? { name, sensor: chosen } : { name, sensor: chosen, kind };
  }

  return labels;
}

/**
 * Normalises one entry and drops it when it says nothing.
 *
 * Dropping matters: an empty control in a list of six headers would otherwise
 * leave six `{"name":""}` records in the settings file, and a file that grows
 * with blanks is one nobody can read to answer "what did I rename?".
 */
function withFan(
  labels: FanLabelMap,
  header: string,
  name: string,
  sensor: string | null,
  kind: HeaderKind,
) {
  const next: Record<string, FanLabel> = { ...labels };
  const trimmed = clean(name);
  const chosen = sensor === null || sensor.trim() === '' ? null : sensor.trim();

  // A header marked as a pump is kept even with no name and no sensor: the
  // mark alone is the safety decision, and dropping it would silently lift the
  // floor the next time the same header came back.
  if (trimmed === '' && chosen === null && kind === 'fan') {
    delete next[header];
  } else {
    // A fan's entry carries no `kind` key, so a file with no pumps in it is
    // byte-for-byte what the previous version wrote.
    next[header] =
      kind === 'fan' ? { name: trimmed, sensor: chosen } : { name: trimmed, sensor: chosen, kind };
  }

  return next;
}

export function renameFan(labels: FanLabelMap, header: string, name: string): FanLabelMap {
  return withFan(
    labels,
    header,
    name,
    labels[header]?.sensor ?? null,
    labels[header]?.kind ?? 'fan',
  );
}

export function setFanSensor(
  labels: FanLabelMap,
  header: string,
  sensor: string | null,
): FanLabelMap {
  return withFan(labels, header, labels[header]?.name ?? '', sensor, labels[header]?.kind ?? 'fan');
}

/** Marks a header as a pump, or puts it back to a fan. */
export function setFanKind(labels: FanLabelMap, header: string, kind: HeaderKind): FanLabelMap {
  return withFan(labels, header, labels[header]?.name ?? '', labels[header]?.sensor ?? null, kind);
}

/** Fan unless the person said otherwise. */
export function fanKindFor(labels: FanLabelMap, header: string): HeaderKind {
  return labels[header]?.kind ?? 'fan';
}

/**
 * Every header marked as a pump.
 *
 * Returned as a set so the safety rules can ask once per header rather than
 * scanning the map on every applied value, and so a rule cannot accidentally
 * read a stale copy.
 */
export function pumpHeaders(labels: FanLabelMap): ReadonlySet<string> {
  const pumps = new Set<string>();
  for (const [header, label] of Object.entries(labels)) {
    if (label.kind === 'pump') pumps.add(header);
  }
  return pumps;
}

/** The name to show: what the person typed, or the header as the board spells it. */
export function fanLabelFor(labels: FanLabelMap, header: string): string {
  const custom = labels[header]?.name ?? '';
  return custom === '' ? header : custom;
}

export function fanSensorFor(labels: FanLabelMap, header: string): string | null {
  return labels[header]?.sensor ?? null;
}

/** True when the header carries a name of its own, so the UI can offer a reset. */
export function isFanRenamed(labels: FanLabelMap, header: string): boolean {
  return (labels[header]?.name ?? '') !== '';
}

/**
 * The mapping in force, readable from outside React.
 *
 * The recorder folds frames in at boot, where no component exists to ask, and
 * a frame has to be paired with the sensor the person chose *now* rather than
 * with a copy taken when the page first opened. The hook publishes here on
 * every change; the recorder reads it per frame. A module holder rather than
 * context because the reader is not a component.
 */
let active: FanLabelMap = {};

export function setActiveFanLabels(next: FanLabelMap): void {
  active = next;
}

export function activeFanLabels(): FanLabelMap {
  return active;
}
