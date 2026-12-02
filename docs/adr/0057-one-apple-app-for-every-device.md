# 0057 — One Apple app for every device: a single bundle id and one record

- Status: Accepted
- Date: 2026-12-02
- Tracker: S30-01
- Supersedes part of: [0041](0041-apple-platforms.md) (the two-record Apple model)

## Context

Vitals is one product with one name on every store it ships to, except Apple:

- **Microsoft Store** — one identity (`DragosCatalin.VitalsSystemMonitor`), one
  product page, x64 and arm64 in one submission.
- **Google Play** — one app (`app.vitals`) whose phone, Wear and TV surfaces share
  one listing and one version code line.
- **Apple** — **two separate App Store Connect records**: the iPhone app
  `6827931747` (bundle `app.vitals.ios`, with `.watchkitapp`/`.widget` children
  and the app group `group.app.vitals.ios`) and the Mac app `6827932703` (bundle
  `app.vitals.desktop`). They have different names, different bundle ids and
  different app groups.

The owner asked for the Apple side to match the others: **one app, one name, for
iPhone, iPad, Mac, Apple TV and Watch.** The intent is explicit and reasonable —
a person should find "Vitals" once, not a Mac listing beside an iPhone listing.

Two facts were checked before this decision, not assumed:

1. **Apple does not merge App Store Connect records.** There is no operation that
   turns `6827931747` and `6827932703` into one app. A single app for all
   platforms must be a record created as such.
2. **A single record needs one bundle id across platforms.** The iOS build is
   `app.vitals.ios` and the Mac build is `app.vitals.desktop`; a multiplatform
   app requires both builds to share the identifier (and, for shared data, one
   app group). Android already uses `app.vitals`, so `app.vitals` is the natural
   unified id and reads the same on every store.

## Decision

Ship Apple as **one multiplatform app**:

1. **One bundle identifier, `app.vitals`**, used by the iPhone/iPad build and the
   Mac build alike; the embedded Watch app becomes `app.vitals.watchkitapp` and
   the widget `app.vitals.widget`.
2. **One app group, `group.app.vitals`**, replacing `group.app.vitals.ios`, so the
   iOS app and the Mac app share the same container — which is also what lets the
   Mac's readings reach the iPhone over the local network unchanged.
3. **One App Store Connect record** declaring iPhone, iPad, Mac (and, when a tvOS
   target exists, Apple TV), carrying one name and one set of listings. Its name
   is the product name — **"Vitals"**, or "Vitals: System Monitor" if that string
   is free once the old iPhone record no longer holds it.
4. **The two current records are abandoned, not migrated.** Apple cannot move a
   live app to a new bundle id, so the new record is a new app; the existing iOS
   app record (`6827931747`) leaves the store when the new one goes live.

## The cost, stated plainly

- The live iOS app is replaced. Its **ratings, reviews, ranking history and
  installed base do not transfer** to the new record; a user who had the old app
  installs the new one. This is the price of one app and it is why this is the
  owner's decision, recorded here.
- The App ID `app.vitals`, the app group `group.app.vitals`, the four distribution
  profiles and the new ASC record are all **console work**: Apple has no create-app
  API, and the app-group assignment is a portal step (the S23 lesson: an
  unassigned group fails every archive with a misleading signing error).
- The Mac build re-signs under the new id; the old Mac record is left behind too.

## What changes in the tree

- `apps/ios/project.yml` — `PRODUCT_BUNDLE_IDENTIFIER` `app.vitals.ios` →
  `app.vitals` (and the two `.watchkitapp`/`.widget` children), every
  `group.app.vitals.ios` → `group.app.vitals`, and the `UIApplicationShortcutItemType`
  / `WKCompanionAppBundleIdentifier` strings.
- `apps/desktop/src-tauri/tauri.conf.json` — `identifier` `app.vitals.desktop` →
  `app.vitals`.
- `scripts/ios-appstore-profiles.mjs` and `scripts/ios-build.ps1` — the profile
  matching keys on the app-group string `group.app.vitals.ios`; a bundle-id/app-group
  change is a change here too.
- The entitlements files that embed `group.app.vitals.ios`.
- `apps/ios/store/listing.json` / `apps/desktop/store/macos-listing.json` — one
  merged listing for the single record.
- ADR [0041](0041-apple-platforms.md) is amended to point here.

## Order of work (each slice verifiable)

1. This decision (the ADR) and the runbook `docs/store/apple-unified-app.md`.
2. **Console (owner):** create App ID `app.vitals`, app group `group.app.vitals`,
   assign the group to the App ID, generate the four profiles.
3. **Console (owner):** create the new multiplatform app record.
4. **Code:** the bundle-id/app-group change in the files above, in one commit,
   with `scripts/check-drift.ps1` and the string search over `app.vitals.ios` and
   `app.vitals.desktop` as the proof that nothing is left pointing at the old ids.
5. **Build/upload (guest):** archive and upload to the new record.
6. **Listings:** merge both listing files into the one record.
7. **Submit**, and only then let the old records lapse.

## Consequences

- Apple stops being the odd store out; the product name and identity are the same
  everywhere.
- One bundle id makes the iOS/Mac pairing explicit rather than accidental — the
  local-network pairing that already exists keeps working, and a future tvOS
  target joins the same record instead of starting a third one.
- The install-base reset is a one-time cost carried on purpose. Anything that
  would move users without a reinstall would require Apple to support record
  merging, which it does not.
