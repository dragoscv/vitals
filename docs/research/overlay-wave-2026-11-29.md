> Status: research snapshot, 2026-11-29. Read-only: no code was changed. Not
> normative — decisions live in `docs/TRACKER.md` and `docs/adr/`. Row S27-05.

# The overlay wave: what exists to build on, and the one risk that decides it

Read-only research, 2026-11-29. Scope: this repository only. Every claim is
tagged **VERIFIED** (the file was read and the line says it) or **EXPECTED**
(reasoned from what was read). Claims about behaviour at runtime are EXPECTED
unless a test was read saying so.

## The question

S27-05 (`docs/tracker.csv:414`) asks for a customisable overlay system:
overlays showing CPU, RAM, GPU, NPU, FPS, latency, network and input lag as
values, graphs, percentages and averages; fully customisable skin, colour,
layout, placement, size, spacing and font; duplicable onto several monitors;
each with a right-click menu (hide, lock, duplicate, open-in-Vitals, and a
submenu of what to hide); and a Settings tab that lists, previews, hides,
duplicates, creates and edits them, with titles. Is this an extension of the
HUD, a generalisation of the widgets feature, or a new subsystem — and which of
the eight readings exist today?

## Verdict (one paragraph)

**Mostly a generalisation of the widgets feature; there is no new subsystem to
invent, and the one real risk is already retired.** The desktop already creates
on demand **up to twelve always-on-top, taskbar-less, cursor-pass-through
windows, positioned individually and aware of which monitors exist** — that is
`widgets.rs` + `widgets.json`, VERIFIED — so "several overlays on several
monitors" is not an open question: the mechanism exists, is capped, is
lease-and-reconcile modelled, is drift-pinned between Rust and TypeScript, and
already has a settings route, a gallery, a store and a bridge to copy. What the
owner calls an overlay is a **widget that binds several readings at once and
binds to a monitor**, where today's widget reads one _kind_ and carries no
monitor field. The single HUD (`hud.rs`) is a fixed three-number overlay with
its own one-switch setting; it is a precedent for the window flags, not a base
to extend — it is deliberately fixed at 220×96 and shows numbers and nothing
else. The readings themselves are the reason to be careful rather than the
reason to stop: **CPU, RAM, GPU and network are sampled every frame today, and
network latency is measured by an existing on-demand probe; NPU, FPS and input
lag do not exist anywhere in the protocol and each carries the full
nine-step new-metric ripple.** So the wave is presentation, management and a
monitor binding — with a separate, smaller metric wave for the three that are
genuinely absent.

## What exists — hits table

| Path                                                                                              | What it is                                                                                                                                                                                                                                 | Real or incidental                                            |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| `apps/desktop/src-tauri/src/widgets.rs`                                                           | The multi-window host. `WidgetSpec` (`:100`), the live `Widgets` list (`:141`), `sync_widgets` (`:392`), `reconcile` (`:408`), `create` (`:322`) with `set_position` (`:361`), `MAX_WIDGETS = 12` (`:84`), label prefix `widget-` (`:57`). | **Real — the closest thing to the feature already built**     |
| `apps/desktop/src/features/widgets/model.ts`                                                      | The persisted model. `widgetKinds` (`:22`), `widgetSizes` (`:26`), `widgetStyles` (`:38`), `widgetLayouts` (`:42`), `WidgetInstance` (`:53`), `MAX_WIDGETS` (`:95`), `defaultPosition` (`:120`), `toWindowSpec` (`:415`).                  | **Real — the data model to generalise**                       |
| `apps/desktop/src/features/widgets/describe.ts`                                                   | Frame → readings. `WidgetInput` (`:57`), `WidgetReading` (`:40`), `describe` (`:387`), `totalDiskRead`/`totalNetworkRx`.                                                                                                                   | **Real — the frame→values layer to reuse**                    |
| `apps/desktop/src/features/widgets/store.ts`                                                      | `useWidgets`: load/parse, 250 ms disk write, 120 ms push to Rust.                                                                                                                                                                          | **Real — the store pattern to copy**                          |
| `apps/desktop/src/features/widgets/windows.ts`                                                    | The bridge and placement. `GRID_STEP` (`:219`), `bringOnScreen` (`:361`), `monitorWorkArea` (`:395`), `hostScreens` → `availableMonitors` (`:412`), `createScreenSource` (`:468`).                                                         | **Real — monitor enumeration and re-homing already exist**    |
| `apps/desktop/src/widgets/WidgetApp.tsx` + `main.tsx` + `widget.html`                             | A placed widget's own webview: drag, a hover toolbar (pin, click-through, settings, close), frames from `vitals://frame`.                                                                                                                  | **Real — the overlay-window skeleton**                        |
| `apps/desktop/src-tauri/capabilities/widgets.json`                                                | The widget window's capability: dragging, cursor pass-through, always-on-top, close, **`core:window:allow-available-monitors`**, events. No store, no filesystem, no set-position.                                                         | **Real — the capability to copy, narrowed already**           |
| `apps/desktop/src/features/widgets/WidgetsScreen.tsx` + `WidgetGallery.tsx` + `WidgetPreview.tsx` | The settings route: a list (not a canvas), a gallery, a live preview, a machines panel, a bring-back button.                                                                                                                               | **Real — the Settings-tab precedent**                         |
| `apps/desktop/src/routes.tsx:481`                                                                 | `case 'widgets'` → `WidgetsScreen`; loader at `:118`/`:138`.                                                                                                                                                                               | **Real**                                                      |
| `apps/desktop/src-tauri/src/hud.rs`                                                               | The single overlay: `LABEL = "hud"` (`:23`), fixed 220×96 (`:28-29`), `toggle_hud` (`:82`), `set_hud_visible` (`:113`), one window built in `set_hud_visible` (`:129`). Shows CPU, RAM, GPU only (`HudApp.tsx`).                           | **Real — a fixed precedent, not a base**                      |
| `apps/desktop/src-tauri/capabilities/hud.json`                                                    | The HUD window's capability: **no `available-monitors`** — the HUD cannot see screens.                                                                                                                                                     | **Real — must not be reused as-is**                           |
| `apps/desktop/src/settings/schema.ts:101` / `settings/panels.tsx:211`                             | The single `hudVisible` boolean and its one switch.                                                                                                                                                                                        | **Real — a one-bit setting with no list**                     |
| `crates/vitals-core/src/metrics.rs`                                                               | `SystemMetrics` (`:14`), `CpuMetrics` (`:58`), `MemoryMetrics` (`:130`), `DiskMetrics` incl. `response_ms` (`:220`), `NetworkMetrics` (`:271`), `GpuMetrics` (`:320`, `engines` `:329`, `utilization` `:337`).                             | **Real — four of the eight readings live here**               |
| `crates/vitals-core/src/connectivity.rs:54` + `crates/vitals-win/src/connectivity.rs:168`         | `TargetProbe.rtt_ms`, from an ICMP round-trip; rendered on demand in `features/diagnosis/DiagnosisDialog.tsx` (`ConnectivityCard`).                                                                                                        | **Real — a latency reading, but not a per-frame one**         |
| `apps/desktop/src-tauri/src/sampling.rs:23` + `:342`                                              | `FRAME_EVENT = "vitals://frame"`, emitted every tick; intervals 500 ms / 1 s / 20 s / paused (`crates/vitals-core/src/sample.rs:71-75`).                                                                                                   | **Real — the frame channel every overlay already listens to** |
| `docs/adr/0032-lag-watchdog.md`                                                                   | Input latency (“User Input Delay” counters) **cannot** be measured here; the watchdog uses `SendMessageTimeout(WM_NULL)` + scheduler delay instead, inside `apps/watchdog` only.                                                           | **Real — the reason input lag is new, not a wire-up**         |
| `docs/store-research-2026-10.md:216,222,247`                                                      | NPU graphs (Copilot+ PCs) and RivaTuner-style FPS overlays listed as competitor features **not yet built here**; NPU usage is idea #5.                                                                                                     | **Real (an idea list), incidental to code**                   |

## The window question, answered

**Can this app have several overlays on several monitors today? Yes — the
mechanism is `widgets.rs` and it is already in production** (VERIFIED by
reading the file, its capability and the frontend bridge):

- `sync_widgets` (`widgets.rs:392`) reconciles the live windows to a list of up
  to `MAX_WIDGETS = 12` specs (`:84`); `create` (`:322`) builds each with
  `decorations(false)`, `always_on_top`, `skip_taskbar(true)`, `resizable(false)`,
  `focused(false)`, `shadow(false)`, and places it with
  `set_position(LogicalPosition::new(x, y))` (`:361`).
- Each window is its own webview (`widget.html`), so "several overlays" is
  several windows, exactly what the owner asked for.
- Monitors **can be enumerated from the webview**: `capabilities/widgets.json`
  grants `core:window:allow-available-monitors` (VERIFIED), and
  `windows.ts:412` `hostScreens()` reads them, converts physical→logical
  (`monitorWorkArea` `:395`) and feeds `bringOnScreen` (`:361`).

**What is not there, and is the only real gap:** the model has **no monitor
field**. `WidgetInstance` (`model.ts:53`) stores an absolute `x`/`y` and nothing
else; `widgets.rs` has no monitor concept. On a single-DPI setup that is
sufficient. On a **mixed-DPI** multi-monitor desk a stored absolute logical
coordinate can resolve differently after a monitor is unplugged, re-arranged or
scaled — which is exactly why `bringOnScreen` exists as a safety net, but a net
is not a binding: it re-homes a lost window, it does not remember which screen
the user chose. **EXPECTED (not tested here):** adding a `monitorId` (the
monitor `name`, or a position+size fingerprint) to the record and resolving the
window from it at creation is the change that makes "duplicate onto monitor 2"
honest. The `Moved` write-back (`widgets.rs:544` `handle_window_event`) already
converts physical→logical, so it is the natural place to also record which
monitor the corner landed on. No new Tauri capability is needed: the widget
capability already grants monitor enumeration, and position is set by Rust, not
by the page.

## The eight metrics, one by one

| Reading   | Measured today? | Where / why                                                                                                                                                                                                                        |
| --------- | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CPU       | **Yes**         | `CpuMetrics` (`metrics.rs:58`), `total`/`per_core`/`kernel`/`temperature`/`power`. In every frame.                                                                                                                                 |
| RAM       | **Yes**         | `MemoryMetrics` (`:130`); `memoryPercent` helper used by HUD and widgets.                                                                                                                                                          |
| GPU       | **Yes**         | `GpuMetrics` (`:320`), per-engine (`:329`), `utilization` (`:337`), temperature, VRAM. In every frame.                                                                                                                             |
| Network   | **Yes**         | `NetworkMetrics` (`:271`), `rx`/`tx`/`rx_total`/`tx_total`/`signal`/`errors_per_sec`. In every frame.                                                                                                                              |
| Latency   | **Partly**      | Network RTT exists but only from an **on-demand** probe (`connectivity.rs:54`, `run_connectivity_probe`, `lib.rs:446`), not the frame. Disk `response_ms` (`metrics.rs:220`) is a per-frame latency but of disks, not the network. |
| NPU       | **No — new**    | No NPU/NSP sampler anywhere in `crates/`; only an Android _battery-zone_ word “npu”. Idea #5 in `store-research-2026-10.md:247`.                                                                                                   |
| FPS       | **No — new**    | No PresentMon, no frame-time sampler. Listed as an idea in `store-research-2026-10.md:222,260`.                                                                                                                                    |
| Input lag | **No — new**    | ADR-0032: the “User Input Delay” counters do not exist on this machine; the watchdog’s `WM_NULL`/scheduler signal lives in `apps/watchdog` only and never reaches the protocol (`docs/adr/0032-lag-watchdog.md:78`).               |

**Ripple a new metric carries** (from `.github/skills/add-a-metric/SKILL.md`,
VERIFIED): decide `Option<T>`; add the field + unit newtype in
`crates/vitals-core/src/metrics.rs`; sample it in `crates/vitals-win`; add a
fixture in `crates/vitals-core/src/fixtures.rs`; regenerate
`packages/protocol/src/generated`; render it in the UI with an em dash for
`null`; add both locales; add a Prometheus gauge that is **omitted** when
absent; touch history/export if it persists. FPS needs a new _source_ (a
PresentMon-style ETW client or its own helper) before any of that; NPU needs a
Windows AI/PDH counter path; input lag needs a decision about which signal
(ADR-0032 already rejected the OS counters).

## A data model for one overlay

An **overlay is not a widget kind**. Where `WidgetInstance.kind` is one of six
fixed readings (`model.ts:22`), an overlay carries a **list** of readings and a
**monitor binding**. Sketch:

```ts
/** One reading placed on an overlay, with how it is drawn. */
interface OverlayMetric {
  readonly metric: MetricId; // 'cpu' | 'memory' | 'gpu' | 'network' | 'latency' | 'npu' | 'fps' | 'inputLag'
  readonly display: 'value' | 'percent' | 'graph' | 'average' | 'sparkline';
  /** Which engine/adapter/core, when the metric has several. */
  readonly source?: string | null; // e.g. a GPU engine name, a NIC name
}

/** One overlay: a titled panel of readings on one monitor. */
interface Overlay {
  readonly id: string; // becomes the window label `overlay-<id>`
  readonly title: string; // the owner asked for titles; also the a11y name
  readonly metrics: readonly OverlayMetric[];
  readonly layout: OverlayLayout; // 'row' | 'column' | 'grid' | 'ring'
  readonly skin: OverlaySkin; // 'plain' | 'glass' | 'outline' | user skins
  readonly colours: OverlayColours; // per-tone overrides, else the chart tokens
  readonly font: OverlayFont; // family key, size, weight
  readonly spacing: number; // row gap / padding, in logical px
  readonly size: 'small' | 'medium' | 'large' | 'custom';
  readonly width?: number; // only when size === 'custom'
  readonly height?: number;
  readonly opacity: number;
  readonly monitorId: string | null; // which screen it belongs to; null = primary/first
  readonly x: number; // logical, relative to that monitor
  readonly y: number;
  readonly alwaysOnTop: boolean;
  readonly clickThrough: boolean;
  readonly locked: boolean; // ignore drags; right-click still works
  readonly hiddenMetrics: readonly MetricId[]; // the right-click "hide from this overlay" set
  readonly remoteConnectionId: string | null; // another machine's readings
  readonly monitorIndex: number; // for "duplicate onto monitor N"
}
```

Why these fields, and what an earlier model would have made impossible:

- **`metrics: OverlayMetric[]`, not a single `kind`.** This is the whole feature.
  A single kind (`model.ts:22`) cannot show CPU _and_ GPU with a graph each in
  one window; the owner asked for exactly that. Making it a list also makes the
  “submenu choosing what to hide” natural: hiding is removing one entry.
- **`title` separate from `id`.** The owner asked for titles; the widget model
  derives its heading from the kind (`describe.ts` `titleKey`), so two CPU
  overlays are indistinguishable in a list. A stored title fixes the list, the
  window’s accessible name and the duplicate’s “(copy)” suffix.
- **`monitorId`, and `x`/`y` relative to it.** An absolute `x`/`y`
  (`WidgetInstance.x`) is what makes “remember this is monitor 2” impossible;
  relative coordinates plus a monitor identity survive a re-arranged desk.
- **`monitorIndex` (or a `duplicateToMonitor` action) distinct from
  `monitorId`.** Duplication is “same overlay definition, different screen”, so
  the binding has to be the _only_ thing that varies — otherwise a duplicate
  drags its absolute pixels onto a second monitor and lands at the wrong place.
- **`colours`, `font`, `spacing` as first-class.** The current skins are two
  enum values (`model.ts:38`) with no colour, font or spacing override, so
  “fully customisable appearance” is not reachable by adding a third skin.
- **`hiddenMetrics` alongside `metrics`.** The right-click “hide X from this
  overlay” is per-overlay, not per-metric: removing the entry would lose the
  user’s formatting, so hiding keeps the entry and a set of what to draw.
- **`locked` separate from `clickThrough`.** Lock means “do not move”; it must
  not imply “do not click”, or the lock could never be undone from the menu.
- **`display` per metric.** “Percentages and averages” are per-reading choices;
  a single layout enum (`widgetLayouts`, `:42`) cannot express “CPU as a graph,
  RAM as an average” in one overlay.

## The task list

Ordered, each small enough to verify. Paths name what would change; each item
says how it is proved done. No item touches a real sampler until item 6.

1. **Name the subsystem.** Decide `overlay-` as the window label prefix and a
   new `features/overlays/` folder beside `features/widgets/`. Prove: a one-line
   ADR or TRACKER note recording the decision and why a new prefix beats reusing
   `widget-`. Files: `docs/adr/` (new), `docs/TRACKER.md`.
2. **The model, pure and tested.** Add `model.ts` and `parseOverlays` mirroring
   `widgets/model.ts` (`WidgetInstance` `:53`, `parseWidgets`, `sameWidget`).
   Prove: vitest on parse (nonsense JSON, unknown metric dropped, duplicate id
   dropped, cap enforced) and on `sameOverlay`. Files: `features/overlays/model.ts`
   (+ `.test.ts`).
3. **The window spec and its drift pin.** Add the Rust `OverlaySpec` mirroring
   `WidgetSpec` (`widgets.rs:100`) with `#[serde(rename_all = "camelCase")]`, and
   a test asserting the serialised key set — the pattern `widgets.rs` uses to
   pin the two ends without `ts_rs`. Prove: `cargo test -p vitals-desktop` green;
   `scripts/check-drift.ps1` green. Files: `src-tauri/src/overlays.rs`.
4. **The host.** Port `sync_widgets`/`reconcile`/`create`/`handle_window_event`
   (`widgets.rs:322,392,408,544`) into `overlays.rs` under an `overlay-` prefix,
   with a new `OverlaySpec` cap. Prove: an example or a unit test that a spec
   list reconciles to the same ids, as `widgets.rs`’s own tests do; the window
   appears on screen via `serve_dev`. Files: `src-tauri/src/overlays.rs`,
   `lib.rs` (register commands beside `widgets::sync_widgets` `:471`).
5. **The capability.** Copy `capabilities/widgets.json` to `overlays.json` with
   `"windows": ["overlay-*"]`, keeping `allow-available-monitors` and adding
   **no `set-position`** (position stays Rust-owned). Prove: the window can call
   `availableMonitors` and cannot write the store. Files:
   `src-tauri/capabilities/overlays.json`.
6. **The monitor binding.** Add `monitorId` + relative `x`/`y` to the model and
   resolve the creation position from it in Rust, using `hostScreens`-equivalent
   data; update the `Moved` write-back to record the monitor. Prove: a unit test
   that a spec bound to a monitor resolves to that monitor’s origin plus the
   offset, and that a spec whose monitor is gone falls back to
   `bringOnScreen`’s nearest-screen rule (`windows.ts:361`). Files:
   `features/overlays/model.ts`, `src-tauri/src/overlays.rs`.
7. **The overlay window UI.** Fork `widgets/WidgetApp.tsx`: render a titled
   panel of `OverlayMetric[]` from the existing `describe.ts` frame→value layer,
   with the graph/average modes. Prove: `WidgetApp.test.tsx`-equivalent tests
   for value/graph/average and an em dash for a `null` reading; a11y test as
   `widgets/accessibility.test.tsx` does. Files: `overlays/main.tsx`,
   `overlays/OverlayApp.tsx`.
8. **The right-click menu.** Build on the UI package’s Radix `ContextMenu`
   (`packages/ui/src/components/ContextMenu.tsx`; `ProcessMenu.tsx` is the model
   — it inherits Shift+F10 and the Menu key, which a hand-rolled handler would
   not). Items: Hide, Lock, Duplicate, Open in Vitals to edit, and a
   `ContextMenuSub` of the overlay’s metrics to hide. Prove: a test firing
   `contextMenu` and asserting each item, plus keyboard open. Files:
   `overlays/OverlayMenu.tsx`.
9. **The Settings tab.** Add `'overlays'` to `SETTINGS_TABS`
   (`settings/search.ts:20`), a panel that lists, previews, hides, duplicates,
   creates and edits — copy the shape of `WidgetsScreen.tsx`. Add every index
   row so search finds the settings. Prove: `SettingsDialog.test.tsx` (tab
   present), `search.test.ts`, and a screen test that duplicate adds a second
   record bound to another monitor. Files: `settings/search.ts`,
   `settings/panels.tsx`, `features/overlays/OverlaysScreen.tsx`.
10. **Route + gallery + strings.** Add the `overlays` route
    (`shell/navigation.ts:86,142`, `routes.tsx` beside `case 'widgets'` `:481`),
    a gallery, and **both locales** for every new key. Prove:
    `scripts/check-drift.ps1` (locale parity) and the route test. Files:
    `shell/navigation.ts`, `routes.tsx`, `features/overlays/*`, locale JSON.
11. **Retire or coexist with the HUD.** Decide whether the single `hud` window
    and its `hudVisible` switch (`settings/schema.ts:101`) stay, become a preset
    overlay, or are removed. Prove: the decision is recorded and the `hud.json`
    capability is either unchanged or removed with its command
    (`lib.rs:466-467`). Files: `docs/adr/`, possibly `hud.rs`.
12. **The metrics wave (separate, only if wanted).** For each of NPU, FPS, input
    lag: an ADR naming the source, then the nine steps of
    `.github/skills/add-a-metric/SKILL.md`. Prove: a prover
    (`cargo run -p <crate> --example prove_*`) printing a real, non-zero value
    on a machine that has the hardware (**VERIFIED** by reading the output, not
    by the build passing). Files: a crate, `metrics.rs`, `fixtures.rs`,
    `packages/protocol/src/generated`, `prometheus.rs`, UI, locales.

A first cut that stops after items 1–10 delivers every management, layout and
menu feature with the four measured readings; item 12 is the only part that can
be deferred without the overlay feature looking unfinished.

## What is uncertain

- **Mixed-DPI placement is reasoned, not measured.** No test here proves how a
  stored relative coordinate resolves across two monitors at different scale
  factors. `widgets.rs` already divides by scale on a move (`:544`) and
  `monitorWorkArea` converts on the read (`windows.ts:395`), so the primitives
  exist; whether a _relative_ coordinate is enough, or the record needs the
  monitor’s scale factor too, is EXPECTED and should be proved on a real
  two-monitor machine before item 6 is called done.
- **The cost of N overlays.** Each overlay is a webview process.
  `MAX_WIDGETS = 12` (`widgets.rs:84`) exists as a resource budget, but it was
  chosen for widgets; whether an overlay showing four readings and a graph each
  can afford the same number, and what the frame-parse cost is per window, is
  unmeasured here (`hud/lib/live.ts` argues the HUD is kept cheap on purpose).
- **FPS has no source in this repo.** PresentMon is not linked or bundled
  (VERIFIED absent by search); item 12 assumes a new ETW/helper source, and its
  cost and the permission it needs are unknown.
- **NPU coverage is hardware-gated.** It only exists on Copilot+ / AI-PC
  hardware; on most machines it will be an em dash forever, which the `Option`
  rule handles but a user will read as “broken”. Worth a design decision.
- **Input lag may be undeliverable as asked.** ADR-0032 already rejected the OS
  counters as absent on this machine; the watchdog’s signal is a _scheduler_
  delay, not input latency. Whether the owner accepts that proxy, or a
  `WM_NULL`-style round-trip, is a scope question, not a coding one.
- **The HUD’s fate is a product decision**, listed as item 11 rather than
  assumed: keeping two overlay systems is a maintenance cost the ADR should own.
- **Not checked:** whether `docs/research/index.md` should list this file (it was
  not modified here), and whether any Store/Tizen/Android surface needs a
  parallel overlay concept — out of scope for this survey.
