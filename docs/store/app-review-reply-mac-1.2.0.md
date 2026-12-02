# App Review reply — Vitals for Mac, 1.2.0, Guidelines 4.3 and 4.2.6

The Mac App Store submitted build 254 (version 1.2.0) and Apple rejected it on
2026-11-09 under "Guideline 4.3 - Spam" and "Guideline 4.2.6 - App Generation
Services", with **nine questions**. Owner decision D6 holds no new Mac App Store
submission until Apple answers, because 4.3(b) warns that repeated submissions
of this kind can end in removal from the developer programme.

What has already happened, and what this document is:

- **The nine answers were sent on 2026-11-11 at 12:28 local time**, with the
  owner's approval, from App Store Connect's Resolution Center (recorded in
  `docs/TRACKER.md`, entry "2026-11-11 — S23-16"). The text of those answers is
  **not stored in this repository**; the full inventory of the account, the exact
  rejection wording and the fact-check live in the codai repository,
  `docs/status/store-reviews-reality-check-2026-11-11.md`.
- **This document is therefore not the original reply.** It is (a) the status,
  and (b) a **paste-ready follow-up** the owner may send if a nudge is wanted,
  plus (c) the account-level context that 4.3 turns on, kept here so the next
  reader does not re-derive it. It makes **no new claim about the app** beyond
  what the repository already holds, and every claim below should be re-checked
  against the shipped build before it is sent.

## The account-level trigger (4.3)

The same 4.3 / 4.2.6 message reached **three other apps of the same account in
the same minute** (Codwen for iPhone, MixAI TV for Mac, MixAI Music for Mac) —
nine new records submitted in twelve days. Guideline 4.3 is about an account's
submission pattern, so the trigger is the account, not anything in Vitals
(`docs/TRACKER.md`, entry "2026-11-11").

## What Vitals for Mac is (the substance 4.2.6 asks about)

Vitals for Mac is a system monitor, not a template or a generated app. It reads
the machine it runs on — CPU, memory, disk and network activity, the battery and
its charge state — and shows them in a **menu-bar readout** (a tray title the
icon is drawn into, not a stock string), a metrics window, and optional alerts
that fire locally when a reading crosses a threshold. It pairs with the user's
own **Vitals** LAN server to show a second machine (a PC) beside the Mac, using
a token the user creates; nothing is sent to the developer. The Mac edition is
built from the same MIT-licensed source as the Windows edition
(`github.com/dragoscv/vitals`), and the menu-bar and battery behaviour is
covered by unit tests (`crates/vitals-macos`, Clippy and `cargo test` in CI).

The honest limits, stated the same way the iOS reply states them: the Mac build
is tested by the owner and in CI on macOS, and it does not have a widget, a
watch app or the Health page the iOS build has.

## Paste-ready follow-up (send only if a nudge is wanted)

> Thank you for the review of Vitals for Mac 1.2.0 (build 254). We answered your
> nine questions on 2026-11-11 and have made no new submission since, so the
> review is neither waiting on us nor at risk of a duplicate submission. If any
> answer needs more detail, or if a specific screen would help, tell us and we
> will provide it; we would rather answer here than resubmit. Vitals for Mac is
> a system monitor built from our own MIT-licensed source (github.com/dragoscv/vitals),
> the same code as the Windows edition, and it is updated and tested on macOS in
> our CI.

## What this does and does not guarantee

It does not guarantee approval; only Apple can answer 4.3. It does not claim bug
fixes (there is no `### Fixed` section for 1.2.0 to point at). Its value is that
the follow-up is grounded and truthful, and that the status is recorded where
the next reader looks.
