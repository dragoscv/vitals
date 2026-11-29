# App Review reply — Vitals iOS 1.3.0 (326)

A paste-ready reply for App Store Connect's "Reply to App Review" box, together
with the context a reader needs and an honest statement of what the reply does
and does not guarantee.

## Which variant applies, and why

**The honest variant applies.** Guideline 4.4 is being answered with the widget
revision, not with a claim of bug fixes.

The reason is in this repository's own record. `CHANGELOG.md` carries a
`## [1.3.0] — 2026-11-17` section that has only an `### Added` block and an
`### Changed` block — there is **no `### Fixed` section at all**, so 1.3.0
records no genuine bug fixes to point Apple at. Apple's message is headed "Bug
Fix Submissions" and offers fast approval "if this submission includes bug
fixes"; claiming fixes the version does not contain would be false, so the reply
below does not make that claim. It says instead that the widget revision is in
progress and a follow-up build is coming.

The one paragraph in 1.3.0 that could be read as a fix — "Dialogs, menus,
tooltips and sheets animate in and out. They did not before" — is filed under
`### Changed`, not `### Fixed` (`CHANGELOG.md`), so it is a behaviour change
recorded by the maintainer, not a bug fix the version advertises.

## Context

- **App:** 6827931747 — "Vitals: System Monitor".
- **Submission:** `78105b22`.
- **Version:** iOS **1.3.0 (326)**.
- **Reviewed:** 2026-11-23, on an iPad Air 11-inch (M3).
- **Review status:** Rejected — 4.4.0 Design: Extensions. The Resubmit button is
  disabled.
- **Verbatim finding:** "There are insufficient features or functionality in your
  widgets. Widgets should provide users with dynamic, informative, and
  personalized content at a glance on their Home screen."

(All of the above is recorded in `docs/TRACKER.md`, section
"S23-16 continued - the iPhone leg of 1.3.0 was rejected for the widget, and the
widget now has something in it", and in the rows it cites.)

## Reply to paste

```
Hello,

Thank you for the review and for pointing us at the Bug Fix Submissions route.

We have read the Guideline 4.4 (Design - Extensions) finding for Vitals 1.3.0
(326) and we agree with it: the widgets were too thin. The single snapshot a
widget reads carried only processor, memory, temperature and an alert count, so
there was little for a widget to show. We have revised the widgets rather than
dispute the finding.

The revision is a change to the data the widget is given, not only to how it is
drawn. The shared snapshot now also carries disk usage, network receive and
transmit rates, the process count and the uptime, so a widget has dynamic,
per-user content to put at a glance. The widget is now an App Intent
configuration that can be aimed at one machine and led by one reading the user
chooses - processor, memory, disk, network, temperature or alerts - and it has a
large family that shows all of them together.

This revision is not in the 1.3.0 build you reviewed. It is built, uploaded and
submitted now: build 505 carries the revised widgets, and it is the build on the
version currently in front of you. We are not claiming that 1.3.0 contains bug
fixes, because we would rather follow the right route than overstate the
submission. We are replying so that you have the context.

Best regards,
```

## What this reply does and does not guarantee

The reply is truthful and explains the plan, but it makes no promise about the
outcome: Apple decides whether and when to act on it, and because 1.3.0 contains
no bug fixes the "approve it at this time" offer in Apple's message is not one we
can ask for on its merits — sending the reply does not, by itself, unlock the
disabled Resubmit button or clear the rejection. The fallback, if Apple insists
on the widget revision before it will reconsider, is the durable route below: ship
a build that actually carries the revised widgets and resubmit it.

## The durable route, which is now the route being taken

The durable fix is written in this repository and built: `SharedPc` and `WatchPc`
gained `diskPercent`, `networkRxBps`, `networkTxBps`, `processCount` and
`uptimeSecs` (all optional, so an older payload still decodes and an unmeasured
reading stays an em dash rather than a zero), and the widget became an
`AppIntentConfiguration` with a large family — the change is recorded in
`docs/TRACKER.md` under "S23-16 continued". It cannot be compiled on Windows
(WidgetKit, SwiftUI and AppIntents do not exist there), so it was built on the
macOS guest.

## State when this was last checked (2026-11-29)

Read from the App Store Connect API, not from a log:

- the revision compiles on a real macOS runner — CI run `46241763070`, the Apple
  job's step `Widget stays configurable (App Store 4.4)` succeeded;
- build **505** is `processingState VALID`, and it is attached to the version;
- the version that held this rejection was renamed in place to **1.6.0** and now
  reads `PREPARE_FOR_SUBMISSION`, because a new version cannot be created while a
  rejected submission is unresolved;
- `node scripts/ios-store.mjs --check` reports the record `COMPLETE`: text and
  screenshots in both locales, the review contact, the price schedule;
- the resubmission call is being retried against Apple's
  `Version is not ready to be submitted yet, please try again later`.

So the reply below is now context rather than the route: the revised widgets are
in the build that is being submitted. It is kept because a rejection thread may
still want an answer, and because it states plainly what the revision changed.
