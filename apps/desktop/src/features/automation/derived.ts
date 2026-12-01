/**
 * Numbers that are not measured, but computed from ones that are.
 *
 * # Why these exist at all
 *
 * The owner's observation is the reason. He lowered a fan's speed and the AIO
 * did *better*: in a cooler room, a faster fan was not more cooling. That is not
 * a mistake in his machine, it is how a liquid cooler works. A radiator moves
 * heat into the air, and how much it can move depends on the difference between
 * the coolant and the room — not on the absolute temperature of the processor.
 * Past a certain airflow the radiator is already moving everything it can, so
 * more RPM buys noise and nothing else.
 *
 * A curve drawn against the processor's own temperature cannot express that,
 * because it cannot tell "60 °C in a 30 °C room" (working hard, room is hot)
 * from "60 °C in a 18 °C room" (hardly working at all, and the fan may be
 * louder than it needs to be). The two readings a curve needs are:
 *
 * - {@link deltaAbove}: how far above the room a part is running. The number the
 *   radiator actually responds to.
 * - {@link coolantProxyCelsius}: roughly what the coolant has settled at, which
 *   is what the radiator is trying to bring down.
 *
 * # A derived number obeys the same rule as a measured one
 *
 * If either input is missing or stale, the result is `null`. There is no
 * "assume the room is 20 °C" and no "treat a stale reading as its last value":
 * both would silently turn an unknown into a number, which is the single
 * mistake this whole app is written against.
 */

import { freshValue, type ExternalRegistry } from './externalSensors';

/**
 * How much warmer a part is than the room, or `null` when either is unknown.
 *
 * Both readings must be fresh, because a difference between a live number and a
 * three-hour-old one is not a difference — it is two different instants
 * subtracted from each other, and it would drift whenever either source
 * hiccupped.
 */
export function deltaAbove(
  registry: ExternalRegistry,
  partId: string,
  ambientId: string,
  now: number,
): number | null {
  const part = freshValue(registry, partId, 'celsius', now);
  const ambient = freshValue(registry, ambientId, 'celsius', now);
  if (part === null || ambient === null) return null;
  return Math.round((part - ambient) * 10) / 10;
}

/** One temperature sample with the instant it was taken. */
export interface TemperatureSample {
  readonly at: number;
  readonly celsius: number;
}

/**
 * What the coolant has probably settled at, from the processor's temperature.
 *
 * An AIO has no coolant sensor Vitals can read, and the processor's own sensor
 * measures a die that heats and cools in milliseconds while the litres around it
 * take minutes. The one fact that ties them together is that **heat only flows
 * one way**: the die cannot be cooler than the coolant. So the coldest the
 * package has been over a recent window is the closest thing to a coolant
 * reading that exists without a sensor, and it is the number a curve should
 * follow because it is the number the radiator is actually fighting.
 *
 * A window rather than an average on purpose. An average over a working machine
 * is dominated by the load spikes, which is exactly the signal this is trying to
 * look past; a minimum is not, and it is honest about what it is.
 *
 * `null` when the window holds nothing recent enough — a machine that has been
 * asleep has no coolant to speak of until it has run for a while.
 */
export function coolantProxyCelsius(
  samples: readonly TemperatureSample[],
  now: number,
  windowMs: number,
): number | null {
  let coldest: number | null = null;
  let newest = 0;

  for (const sample of samples) {
    if (!Number.isFinite(sample.celsius)) continue;
    if (now - sample.at > windowMs || sample.at > now) continue;
    coldest = coldest === null ? sample.celsius : Math.min(coldest, sample.celsius);
    newest = Math.max(newest, sample.at);
  }

  // A window whose newest sample is most of the window old has not been watched
  // for the whole period, so its minimum is the minimum of whatever was seen —
  // which is not the same claim.
  if (coldest === null || now - newest > windowMs / 2) return null;
  return Math.round(coldest * 10) / 10;
}

/**
 * How fast a reading is changing, in units per minute, or `null`.
 *
 * Used to answer "is this still climbing", which a threshold alone cannot: a
 * room at 29 °C on its way to 34 °C and a room settling at 29 °C cross the same
 * line, and only one of them is worth reacting to early. Needs two samples at
 * least a few seconds apart, because a slope between two readings a millisecond
 * apart is noise divided by nothing.
 */
export function slopePerMinute(
  samples: readonly TemperatureSample[],
  now: number,
  windowMs: number,
): number | null {
  const recent = samples
    .filter(
      (sample) =>
        Number.isFinite(sample.celsius) && sample.at <= now && now - sample.at <= windowMs,
    )
    .sort((a, b) => a.at - b.at);

  const oldest = recent[0];
  const newest = recent[recent.length - 1];
  if (oldest === undefined || newest === undefined) return null;

  const spanMs = newest.at - oldest.at;
  // Under ten seconds the quotient is dominated by sensor resolution.
  if (spanMs < 10_000) return null;

  const perMs = (newest.celsius - oldest.celsius) / spanMs;
  return Math.round(perMs * 60_000 * 10) / 10;
}
