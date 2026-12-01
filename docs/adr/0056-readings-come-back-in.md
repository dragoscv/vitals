# 0056 — Readings come back in: an opt-in MQTT subscription

- Status: Accepted
- Date: 2026-12-01
- Tracker: S29-07

## Context

ADR 0055 built the model, the curve arithmetic and the scenario engine, and
deliberately left the transport out. This is the transport the owner asked for
first: a temperature and humidity sensor in his room, publishing to the same
MQTT broker Home Assistant already uses.

That direction reverses a decision this repository states in prose and in code.
`crates/vitals-mqtt/src/lib.rs` says Vitals is **read-only by design**: no
`switch`, `button` or `number` entity is ever announced, so Home Assistant can
watch this machine and never act on it. Adding a subscription does not undo
that sentence — nothing on the broker still cannot command this machine — but
it does open an inbound path that did not exist, and an inbound path deserves
its own record rather than a quiet edit to a module's documentation.

Three facts were checked before deciding, rather than assumed:

1. `rumqttc` is already a workspace dependency, used by the publisher. The
   subscription therefore adds **no new dependency** and no new supply-chain
   surface; the earlier worry that it would was wrong.
2. Two MQTT connections need two client ids. `Publisher` builds
   `<node>-<pid>`; a reader that reused it would evict the publisher's session,
   and the publisher is the one Home Assistant is watching.
3. A retained payload is replayed to every new subscription, so the same
   reading can arrive twice — after a reconnect, or when the reader is
   restarted by a settings edit.

## Decision

1. **Reading is a second, independent switch.** `MqttConfig.reads.enabled`,
   separate from the publishing `enabled`. A machine may be read from without
   being published, and the other way round. Both are off by default, and
   nothing connects while either is off.

2. **a subscription is named per topic, with its unit.** A reader never
   subscribes to "everything". A subscription whose unit is not one of
   `celsius`, `percent`, `rpm`, `ppm` is refused at validation, and the refusal
   names the offending row — because a number nobody can interpret cannot take
   part in a rule, and "invalid" without saying which row is a report nobody
   can act on.

3. **A value that cannot be read is not a value.** An unparsable payload, an
   absent JSON path, `NaN`, a JSON object where a scalar was expected: each
   yields nothing, never zero. Zero is a measurement; unknown is not. The
   caller keeps the previous reading until its freshness window closes, and the
   app then treats it as stale rather than as a cold room. A boolean is
   refused for the same reason: `true` is somebody's state, and turning it into
   `1.0` would invent a measurement.

4. **The receipt time is this machine's clock.** `at_ms` is when _this_ machine
   received the message, not a timestamp the payload may carry. Freshness is a
   property of the link between two devices, and a device with a wrong clock
   must not be able to make its own reading look fresh forever.

5. **The reader re-subscribes on every accepted connection.** `clean_session`
   is on, so the broker forgets the subscriptions the moment the link drops.
   Subscribing once at start-up would stop delivering readings after the first
   reconnect, silently — closing a laptop lid is enough to trigger it.

6. **The reader publishes nothing, so it carries no Last Will.** The will is
   how Home Assistant learns this machine went away; a reader that also carried
   it would take the machine offline whenever the reader happened to be the
   last connection to drop.

7. **Retained duplicates are accepted, and the consumer is idempotent.** The
   registry upserts by id, so a replay is a timestamp refresh and nothing more.
   Recorded here because it looks like a defect and is not; a test in
   `crates/vitals-mqtt/tests/readings.rs` asserts the property that _is_ claimed
   (an unwatched topic and a numeric-less payload produce nothing) rather than
   "no second message ever arrives", which no broker promises.

8. **Nothing read here can reach hardware on its own.** A message becomes a
   number with a time, and the only thing that may happen next is that the
   scenario engine applies a fan profile **the user already accepted**. There
   is no path from a topic to a fan write that skips that consent. This is the
   same rule as ADR 0055, restated because a new inbound path is exactly where
   it would be lost.

## Consequences

- The app can finally show a room sensor, which was the point. The value
  arrives as an ordinary external reading with `source: 'mqtt'` and an id
  prefixed `mqtt:`, so a scenario written against it cannot later be satisfied
  by a different transport by accident.
- The two halves compile separately: Rust emits on a named event, TypeScript
  listens for it. Nothing but a test notices a rename, and its failure mode is
  a sensor that silently never reports — which looks exactly like a sensor that
  is not configured. `reads.test.ts` therefore reads the Rust source and
  asserts the event name and the command names against it.
- A broker password is read from the OS secret store by the backend, never sent
  from the webview, so it cannot reach `settings.json` by construction.
- Still not built, and unchanged by this record: a Vatra device route (another
  repository has no such route), and the privileged fan writer (ADR 0054).
- The subscription is the first inbound data path in this application. Future
  inbound paths should be able to point at this one as the shape they follow:
  opt-in, named, unit-checked, null-never-zero, and unable to act on its own.
