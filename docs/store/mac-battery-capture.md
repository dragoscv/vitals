# Capturing the battery reading on a Mac that has one

**Why this exists.** Tracker row `S24-10` ("Apple P1 + iPhone notifications/widget

- Mac battery and menu bar") has one item left open: whether the numbers are
  right on a Mac that actually has a battery. The macOS sampler is written and
  runs under CI on a real macOS runner, but that runner is a desktop with no
  battery, and `vmui-mac` (the owner's macOS VM on GCE) is a guest that has no
  battery either, so nothing the agent can run will exercise the reading. This
  page is the recipe for a human with Mac laptop hardware to capture the numbers
  and close the row.

This is a documentation-only capture task. Nothing in this repository needs to
change.

---

## 1. What the macOS sampler reads, and what it leaves `None`

The whole battery reading lives in one file: `crates/vitals-macos/src/power.rs`.
The entry point is `battery()` (`power.rs:358`), a small hand-written IOKit
binding because macOS exposes a live battery reading through Core Foundation only
— there is no `sysctl` for it and `sysinfo` carries none.

It reads the first power source that carries a usable capacity, via three IOKit
functions (`IOPSCopyPowerSourcesInfo`, `IOPSCopyPowerSourcesList`,
`IOPSGetPowerSourceDescription`) and seven dictionary keys
(`Keys`, `power.rs:138`):

| IOKit key             | Field in the reading           | Becomes                                  |
| --------------------- | ------------------------------ | ---------------------------------------- |
| `Is Present`          | `present`                      | gate for the whole reading               |
| `Current Capacity`    | `current_capacity`             | numerator of `charge`                    |
| `Max Capacity`        | `max_capacity`                 | denominator of `charge` (usually `100`)  |
| `Is Charging`         | `charging`                     | `BatteryMetrics.charging`                |
| `Time to Empty`       | `time_to_empty_minutes`        | `time_remaining_secs` while discharging  |
| `Time to Full Charge` | `time_to_full_minutes`         | `time_remaining_secs` while charging     |
| `Power Source State`  | `state` (AC / Battery / other) | direction fallback for the two time keys |

The mapping is `battery_from_reading()` (`power.rs:298`), a pure function so it
can be tested without a battery:

- **Charge** is `current / max` as a `Percent` (`power.rs:311`). It reads from
  `IOPSCopyPowerSourcesInfo` (charge as `Current Capacity` / `Max Capacity`).
- **Charging** is the `Is Charging` flag, defaulting to `false` when absent.
- **Direction of the time estimate.** `Time to Full Charge` is only valid while
  charging and `Time to Empty` only while discharging, so the charging flag
  picks the key. When `Is Charging` is absent, the `Power Source State` string
  decides — AC means "heading to full", anything else means "heading to empty".
  That is the **only** thing `Power Source State` is used for: a direction
  fallback, never the reading itself.
- **A negative time value is `None`, not zero.** IOKit returns `-1` for "still
  calculating" (`power.rs:326`), so `0 minutes` is never claimed for a battery
  with hours left.

These fields stay `None` on macOS, deliberately (`power.rs:340`):

- **`power` (Watts)** — the live amperage is not in this dictionary.
- **`health`** — IOKit normalises the capacities (`Max Capacity` is `100`), so it
  cannot be compared against a design capacity.
- **`cycle_count`** — not exposed here.
- **`temperature`** — the pack temperature lives in the raw `AppleSmartBattery`
  gauge, not in the power-source description.

The **whole reading is `None`** (never a zero — the repository's first principle)
whenever: the source is not present; `Current Capacity` or `Max Capacity` is
absent; `current < 0` or `max <= 0` (`power.rs:309`); or there is no power source
at all (a Mac mini or an iMac). An unmeasured battery renders as an em dash.

**Where it surfaces.** The charge is a first-class tray reading:
`TrayMetric::Battery` (`apps/desktop/src-tauri/src/tray.rs:59`), whose value is
`round_percent(b.charge.0)` (`tray.rs:590`). A machine with no battery draws the
plain mark, the same rule every unreadable reading follows. There is no
`set_title` call anywhere in the tree — the number is drawn into the icon bitmap,
so the same behaviour applies on Windows and macOS.

---

## 2. The one command

`vitals-macos` ships **no `examples/` directory**, so there is no
`cargo run -p vitals-macos --example …` for the battery. The smallest existing
command that surfaces the reading is the CLI, which samples this machine
directly on macOS and prints the whole `SystemMetrics` object — battery
included — as JSON:

```
cargo run -p vitals-cli -- info --json
```

Add `--source local` to force direct sampling rather than attaching to a running
desktop app:

```
cargo run -p vitals-cli -- info --json --source local
```

`vitals info` (see `apps/cli/src/commands/info.rs`) puts the machine's
`SystemMetrics` into the `system` field, and on macOS the sampler fills
`system.battery` from `vitals_macos::power::battery()`.

> **Use `--json`.** `vitals info` without `--json` renders `render::system`,
> which does **not** include the battery rows — the reading only appears in the
> JSON output.

To see just the battery without the rest of the document, pipe through `jq` if
it is installed:

```
cargo run -p vitals-cli -- info --json --source local | jq '.system.battery'
```

> **Caveat.** This command is **EXPECTED, not VERIFIED**: it has been read from
> the source but never run on a Mac that has a battery, because the only Mac
> the agent can reach (`vmui-mac`) has none. Run it once and the numbers are the
> proof.

(For reference, the server examples `serve_dev` and `prove_lan` also sample on
macOS, but neither prints the battery field — the CLI is the shortest path.)

---

## 3. What to paste back

Run the command in §2 and paste the `battery` object it prints. It looks like
this (field names are exactly as emitted, because the model is
`#[serde(rename_all = "camelCase")]`):

```json
"battery": {
  "charge": 87.0,
  "charging": false,
  "timeRemainingSecs": 7200,
  "power": null,
  "health": null,
  "cycleCount": null,
  "temperature": null
}
```

The three lines that **prove** the reading are `charge` (the percentage),
`charging` (the state) and `timeRemainingSecs` (the time to full or to empty —
`null` while IOKit is still calculating). Run it once on battery and once on
charger, so both the time-to-empty and the time-to-full paths are exercised;
`power`, `health`, `cycleCount` and `temperature` are expected to stay `null`
(§1).

**If the desktop app is available**, also capture the tray gauge: open
**Settings → General → Tray icon** and choose **Battery charge**, then take a
screenshot of the menu-bar icon — once on battery and once on the charger. The
icon fills from the bottom in proportion to the charge, which is the shape a
battery gauge has.

Wherever the numbers land, they belong in the `S24-10` verification log in
`docs/TRACKER.md` (command, real output, date) — that is the durable trail, not
a file under `runs/`.

---

## 4. Availability — an honest note

`vmui-mac` is the owner's macOS VM on Google Compute Engine
(`docs/research/ios-cloud-lane.md`) and, being a GCE guest, **it has no
battery** (`docs/TRACKER.md`, the `S24-10` restatement). The macOS CI runner is
likewise a desktop. Consequently the agent **cannot run this recipe** — it is
for the owner or anyone with Mac laptop hardware. Until a run with a real
battery is pasted back, `S24-10`'s remaining item stays open.
