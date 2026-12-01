# 0055 — External readings, ambient-relative curves, and scenarios

- Status: Accepted
- Date: 2026-12-01
- Tracker: S29-07

## Context

The owner asked for the fans to be driven by things outside the machine — a
temperature and humidity sensor in the room, reachable through Vatra — and for
"scenarios" that link readings to profiles. He gave the reason in his own words:
he lowered a fan's speed and the AIO did _better_. In a cooler room a faster fan
was not more cooling.

That observation is not a quirk of his machine; it is how a liquid cooler works,
and it is the reason this decision exists. A radiator moves heat into the air in
proportion to the difference between the coolant and the room. Past a certain
airflow it is already moving everything it can, and more RPM buys noise. A curve
drawn against the processor's own temperature cannot express any of that, because
it cannot tell "60 °C in a 30 °C room" from "60 °C in an 18 °C room".

What existed before this decision, checked rather than assumed:

- **MQTT is publish-only, deliberately.** `crates/vitals-mqtt/src/lib.rs` says
  it in the first paragraph: no `switch`, `button` or `number` entity is ever
  announced, so Home Assistant can watch this machine and never act on it.
  Subscribing to a sensor is therefore a change of posture, not a feature flag.
- **Vatra has no device route.** `docs/api/vmui-health.md` documents a health
  contract, and says the revoke route is not implemented in Vatra either. There
  is no route that lists a smart home's devices, so "show my room sensor in
  Vatra" is work in the Vatra repository, not in this one.
- **A Vitals already reads another Vitals over the LAN.** `features/widgets/remote.ts`
  polls a paired machine's API and folds it through the same code as a local
  reading. That transport exists and is tested; it is the one this layer can
  already be fed from.

## Decision

**1. External readings are a layer of their own, and they carry two facts a local
reading never needed: where they came from, and when they were measured.** An
external value belongs to somebody else, arrives over a network, publishes on its
own schedule and can stop. The freshness bound is per source, because a phone
publishes a step count once an hour and a thermometer publishes every ten
seconds, and one number cannot serve both.

**2. A missing or stale reading is `null`, and `null` stops an automation.** This
is the app's oldest rule applied where it now matters most: a dead thermometer is
not a room at 0 °C, and a scenario that treated it as one would drive the fans to
maximum in a heatwave. The engine refuses on a stale reading and says which kind
of absent it was, so a page can explain itself.

**3. Ambient-relative curves are first class.** A profile may declare
`basis: 'delta-above-ambient'` and name the reading it is measured against, and
then every step is reached at a fixed _rise over the room_. A cooler room
therefore cools the fan down with it, which is exactly what the owner was doing
by hand. The floors and the pump floor apply identically on both bases, and a
delta curve with no room named is refused by validation, because it could never
be evaluated.

**4. A coolant proxy, because an AIO has no coolant sensor Vitals can read.** The
coldest the package has been over a recent window is the closest thing to a
coolant reading that exists without one: heat only flows one way, so the die
cannot be cooler than the liquid around it. It is a minimum rather than an
average, and it refuses a window it has not been watching for the whole of.

**5. A scenario is trigger → guard → action, and its only action is "apply a
profile".** It cannot write a duty directly, so a scenario cannot reach the
hardware by a route that skips the floors — including the pump floor — because
that path already applies them at the point of use. A scenario whose profile has
not been **accepted** refuses to run: consent is to a specific set of numbers,
and an automation must not be a second door onto them.

**6. Every refusal is named and shown, in order.** Off, profile missing, profile
not accepted, outside its schedule, no reading, reading too old, condition not
crossed, waiting for the hysteresis margin. The page prints the reason, because
"why did nothing happen" should not require reading code at midnight.

**7. Hysteresis is re-armed strictly past the margin.** A reading that lands
exactly on `threshold − margin` has not demonstrated that the condition cleared,
and re-arming there is the first half of the chatter the owner asked to stop
hearing. A negative margin is clamped to zero rather than honoured.

**8. A temperature-against-speed histogram, stated as the correlation it is.**
Eleven totals could say how fast a fan goes and how often it moves, and neither
can answer whether a faster fan was buying anything: that is a question about a
_pair_ of numbers. A bucket per 200 RPM, twenty buckets, so the record cannot
grow with how long the machine runs. The verdicts name their own limits: a rise
is `load-dominated` (the machine turned the fan up _because_ it was working
harder, so of course it was hotter), and only a flat or falling line is evidence
about airflow. This is the machine's own behaviour and not a controlled
experiment; it can rule airflow out, never prove it in.

## What is deliberately not built

1. **The MQTT subscription.** It is the transport the owner will actually have
   readings from, and it is the next slice rather than part of this one, because
   subscribing reverses a documented design decision (`vitals-mqtt` is
   publish-only _on purpose_), opens an inbound data path into the app, and adds
   a Rust client dependency to a shipped crate with its own supply-chain gate.
   That is a change worth reviewing on its own, not a line inside this one.
2. **A device route in Vatra.** Another repository. Vitals cannot invent a route
   the service does not serve.
3. **The privileged writer.** Unchanged from [0054](0054-fan-control-write-path.md):
   scenarios are decided, previewed and journalled, and the Apply control exists,
   is disabled, and says why.

## Trade-off

Building the reading layer, the engine and the page before any transport means a
person can create scenarios that watch nothing. The alternative — a transport
first, with no answer for a stale reading, no floors on the path an automation
takes, and no consent gate — makes the first mistake irreversible on a header
that drives a pump. The empty state says plainly that a reading needs a source,
which is the cheaper of the two failures.

## Consequences

- `features/automation/` is transport-free: every transport produces the same
  records and is judged by the same freshness rule, so adding one cannot change
  what safety means.
- `FanProfile` gains an optional basis whose default is exactly what every
  existing profile already meant, and `profileDigest` folds the basis in **only
  when it is not the default** — so a consent given before this decision is still
  valid after it. That property has its own test.
- The fan counters gain a fixed histogram, and a record written before it reads
  as an empty histogram rather than being dropped: throwing away counters someone
  had already accumulated is the worse failure.
- A future writer must apply the floors again on the Rust side; the numbers that
  cross a pipe are not trusted.
