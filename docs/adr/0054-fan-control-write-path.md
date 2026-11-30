# 0054 — Fans are named, measured and proposed today; a write comes last and stays off

- Status: Accepted
- Date: 2026-11-30
- Tracker: S29-03

## Context

The owner asked for several fan profiles, proposed by an assistant and saved,
after saying that he controls his fans from Gigabyte Control Center, does not
believe they are set for the best temperatures, and does not want to hear the
speed changing often. The programme was ordered by safety rather than by size,
because on his machine the header named `System 4 Pump` drives the processor's
pump: a wrong curve there is not a noisy fan, it is a machine that throttles or
stops, and no test can undo it.

Three facts shape this decision, and all three were checked in the tree rather
than assumed:

1. **Reading already works.** `FanMetrics` (header name and rpm) is in every
   frame, and `vitals-sensors.exe` names headers the way the chip labels them.
2. **Nothing writes.** `crates/vitals-sensors/src/superio.rs` reads fan
   counters and writes only config-mode and register _indexes_; [0034](0034-cpu-sensors-service.md)
   states the service writes no fan, PWM or voltage register. The service's
   named pipe is `PIPE_ACCESS_OUTBOUND`, so there is no channel to send it a
   command even if one existed.
3. **The component that would write does not exist yet.** `vitals_ipc::Command`
   already carries `SetFanDuty { sensor_id, percent }` and marks it
   `requires_advanced_mode`, and `vitals_core::provider::SensorProvider` already
   declares `write`. But `apps/helper` — the elevated binary whose command set
   that protocol serves — ends in `anyhow::bail!("not yet implemented — service
host is in progress")`. There is no pipe server, no dispatcher, and no
   Super-I/O PWM register table anywhere in the tree.

A curve is therefore the first thing in this product that could be written
_back_ to the hardware, and the only careful way to add one is to build
everything that decides, constrains and records a write before building the
write.

## Decision

Ship the decision layer now, and keep the write behind an explicit, unimplemented
boundary. In this order:

1. **A named curve per header**, stored with the profiles, normalised on the way
   in and on the way out: sorted, one point per temperature, clamped to
   `0..100`, and never falling as the temperature rises.
2. **The floors, applied at the point of use**, not at the point of saving.
   `dutyFor` clamps _after_ interpolation, so a hand-edited settings file or an
   imported profile cannot smuggle a forbidden number past it. A header the
   owner marked as a pump is held at `PUMP_FLOOR_PERCENT` (40 %) even when its
   own curve asks for less, and the mark is read from `fanLabels` — a decision
   the person made — rather than guessed from a header name.
3. **No reading, no decision.** A header whose temperature is unknown resolves
   to `null`, which means _write nothing_. A fan fed a zero would go to its
   maximum, and a fan fed a guess would go somewhere nobody chose; neither is an
   acceptable answer to "we do not know".
4. **An acceptance bound to the numbers.** Applying requires an `Acceptance`
   whose digest matches the profile _as it is now_, so editing a profile after
   accepting it invalidates the consent and the user has to look again.
5. **A journal.** Acceptances, applications, refusals and reversions are
   appended and capped, carrying the digest they were taken against, so "what
   did this do to my machine, and against which consent" has an answer.
6. **A proposal derived from the measurement.** The counts S29-04 accumulates
   decide the shape: the noisier a header was measured to be, the _fewer_ steps
   its curve gets, which is the opposite of a responsive curve and exactly what
   "I do not want to hear it changing" asks for. Every curve carries the numbers
   it was argued from.

## What is deliberately not built

The write. It is a privileged operation and it has four prerequisites, in this
order, each of which is a slice rather than a line:

1. The helper's service host and pipe server (`apps/helper`), with a DACL that
   grants the invoking user alone, and a dispatcher for the handful of commands
   it accepts. Until it exists, `SetFanDuty` has nowhere to arrive.
2. A Super-I/O PWM writer in `vitals-sensors`: the per-chip PWM and fan-control
   register maps for the ITE and Nuvoton families already supported for reads,
   taken from the same sources the read path cites (`it87.c`, `nct6775.c`,
   LibreHardwareMonitor) and **validated on the actual board** — the chip's own
   identifier is readable, so the table can be selected rather than guessed. A
   wrong scaling factor here is invisible until something overheats.
3. A restore path: switching a header to manual control takes it away from the
   firmware, so the service must put it back on stop, on crash and on uninstall,
   or a machine is left with fans frozen at whatever was last written.
4. A capability that reports the truth: `Capability::FanControl` moves from
   `NeedsPlugin` to available only when the helper is present _and_ a write was
   proved end to end.

The page reflects this honestly: the apply control exists, is disabled, and
says why, which is this project's rule for any capability it cannot yet reach.

## Trade-off

Building the page before the write means a user can create, review and export
profiles that do not yet change anything, and could read that as a feature that
does not work. The alternative — a write path with no floors, no consent bound
to the numbers and no journal — makes the first mistake irreversible, on a
header that in this case drives a pump. A greyed control with a sentence is the
cheaper of the two failures.

## Consequences

- `apps/desktop/src/features/performance/fanProfile.ts` is the single place the
  arithmetic and the floors live; a future Rust writer must apply the same rules
  again rather than trust a value that arrived over a pipe.
- `Capability::FanControl` remains a read capability until the helper lands, and
  the Devices page keeps saying so.
- The next slice is the helper host, and it needs a decision from the owner
  before it can be tested, because testing it writes to his hardware.
