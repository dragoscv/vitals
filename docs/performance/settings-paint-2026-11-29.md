# Settings dialog — real paint, 2026-11-29

**Question.** `docs/performance/settings-2026-11-29.md` measures the dialog's
open cost in `happy-dom` and then says, in its own words, that the single biggest
blind spot is that there is **no real paint or layout**: "a change that makes the
dialog _lay out_ expensively … costs nothing here and is invisible to this
budget". This file is the other half of that measurement. It answers what the
number is once a browser has to lay the dialog out and paint it, and how far the
two numbers are apart.

**The tool.** `scripts/measure-settings-open.mjs`, run with
`node scripts/measure-settings-open.mjs [--cycles 7] [--json]`. It drives the
same Vite server the e2e suite uses and drives it the way a user does: reload,
click Settings in the sidebar, press Escape.

## What is measured

From the **`pointerdown`** that starts the interaction to the **second animation
frame after the dialog element entered the DOM**. That frame is the first one
that can have painted it. The close is measured the same way: from the Escape
keypress to the second frame after the element is gone.

Six cycles are reported, after one discarded cycle. The first click of a run pays
for Vite transforming the whole settings tree — a property of the dev server, not
of the dialog — so it is dropped rather than averaged in.

Three things the tool does that a naive version does not, because getting each
wrong cost a run that produced nothing (all three are commented in the script):

1. **It retries the click.** The dialog is behind a dynamic import, and a click
   landing in the first few hundred milliseconds after the sidebar appears is
   lost outright — the dialog never opens at all. The e2e suite retries for the
   same reason (`e2e/dialogs.spec.ts`).
2. **It dismisses the first-run tour, waiting for it first.** Nothing is
   persisted without a Tauri host, so the tour opens on every load; checking for
   it before it hydrates finds nothing and leaves it to arrive on top of the
   measurement.
3. **It reads the paint marks only once they exist.** They land two frames after
   the element appears, so reading on the line after the element becomes visible
   races them and reports "no timing" for a cycle that measured fine.

The browser context sets `reducedMotion: 'reduce'`, as the e2e suite does, so a
measurement never lands on a half-faded frame whose geometry is mid-animation.

## The numbers (this workstation, not CI)

Machine: Windows 11 developer workstation, 32 logical cores, headless Chromium
(Playwright 1.63), Vite dev server, **shared with other agents** — the figures
below were taken while two other jobs were in flight.

| Half of the cycle                 | Median       | Range            |
| --------------------------------- | ------------ | ---------------- |
| click → dialog painted (headline) | **399.1 ms** | 378.5 – 404.6 ms |
| Escape → dialog unpainted         | **50.9 ms**  | 19.7 – 85.3 ms   |
| long tasks inside the open window | 66.5 ms      | —                |

Per-cycle open, in order: 378.5, 393.1, 401.1, 404.6, 398.5, 399.8 ms.

Two things are worth reading off that table rather than the headline alone:

- **The spread is tiny (±3 %).** Unlike the `happy-dom` budget, whose median moved
  from 74 to 116 ms between runs on the same machine, this measurement is stable
  enough that a 2× regression would be unmistakable. Real paint times are better
  behaved than a render into a document with nothing to lay out.
- **About a sixth of the open is blocking work.** The (heavily simplified) long
  task total of 66.5 ms inside a 399 ms open says the dialog does not hold the
  main thread for the whole of it; the rest is layout, style recalculation, the
  portal mount and the paint itself.

## Why this is ~5× the happy-dom number

`happy-dom` reports ≈ 80 ms for the same open; a browser reports ≈ 399 ms. The
gap is not noise and not load — it is the work that only exists when there is a
layout engine and a compositor: building layout boxes for ten panels, resolving
the app's own theme tokens, and painting the result. The number also includes
things the budget deliberately excludes — the dialog is a **dynamic import**, so
the first open in this run is the first time the chunk is evaluated (the discarded
cycle pays the transform, not the module evaluation on every cycle).

The practical reading: **the figure to quote about how fast Settings opens is this
one, not the 80 ms.** The happy-dom budget remains useful as a cheap CI gate on
React doing an order of magnitude more work, but it understates the user-visible
cost by a factor of five, and it will not move at all when a change makes the
dialog expensive to lay out.

## What this number does **not** capture

- **Not a packaged build.** It is the dev server: modules are transformed per
  request rather than pre-bundled, and the client is Chromium, not WebView2. A
  release build in the real webview is the number a user feels, and it is not
  this one.
- **Not input-to-photon latency.** It starts at `pointerdown`, not at the mouse
  hardware event, and ends at the second animation frame, not at the compositor
  presenting it. The real interval is longer by an amount this cannot see.
- **Not a cold app start.** The shell is already loaded and the sidebar is
  already on screen; the reload is excluded from the timed window.
- **No GPU or real compositing** in headless mode, and `reducedMotion: 'reduce'`
  means the Motion animations are skipped rather than measured. A machine with a
  slower GPU, or a user with animations on, sees something different.
- **Not the other six panels.** Whatever a panel does after it mounts — the host
  query, the history usage, the update check — settles outside the timed window,
  exactly as in the `happy-dom` budget.
- **One machine, one run.** Six cycles on a shared workstation is a regression
  guard, not a benchmark. Run it again before quoting a change in it.

A regression that lives only in one of those blind spots will pass this too.
