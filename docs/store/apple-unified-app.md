# One Apple app for every device — runbook

Decision: [ADR 0057](../adr/0057-one-apple-app-for-every-device.md). This takes
Apple from **two records** (iPhone `6827931747`, Mac `6827932703`) to **one app —
the iOS record — with macOS and tvOS added as platforms** (universal purchase).
The iOS record keeps its bundle id `app.vitals.ios`, its reviews and its installed
base; the Mac build adopts that bundle id.

Authority: Apple, <https://developer.apple.com/support/universal-purchase> — a
macOS/tvOS version added to an existing app "uses the same Apple ID (app
identifier), SKU, and bundle ID as the iOS app", and two records cannot be merged
but do not need to be ("remove all but one version from sale, and add the other
versions to the remaining app's record").

## Already done (2026-12-02, in App Store Connect)

- **Add Platform → macOS and tvOS** on the iOS app `6827931747`. tvOS was added on
  the first try; the first macOS attempt returned "unexpected error with adding
  your platform", and a retry succeeded. The sidebar now lists **iOS, macOS, tvOS**.

## Remaining steps

### 1. Console (owner) — take the old Mac record off sale

The old Mac app `6827932703` (bundle `app.vitals.desktop`) must be removed from
sale: it is a rejected first version, so nothing is lost, and Apple transfers no
reviews between records. Its product page then disappears.

### 2. Code — the Mac bundle id becomes `app.vitals.ios`

One commit. Bundle id `app.vitals.desktop` → `app.vitals.ios`; the app group stays
`group.app.vitals.ios`. **iOS is untouched.**

| File                                                             | What                                   |
| ---------------------------------------------------------------- | -------------------------------------- |
| `apps/desktop/src-tauri/tauri.conf.json`                         | `identifier` → `app.vitals.ios`        |
| `apps/desktop/src-tauri/macos/Entitlements.appstore.plist`       | the app-group string                   |
| `scripts/macos/build-appstore.sh`                                | `BUNDLE_ID`                            |
| `scripts/macos/appstore-profile.mjs`                             | `BUNDLE`                               |
| `scripts/macos/appstore-screenshots.sh`                          | the `Library/Application Support` path |
| `apps/desktop/store/macos-listing.json`                          | the bundle id in the copy              |
| `apps/desktop/src/features/performance/fanProposal.live.test.ts` | the `%APPDATA%` path                   |

**Do NOT change** `docs/**`, `PRIVACY.md`, `apps/site/**` — the privacy pages name
the data directory a reader may see; correct them when the new one is live.

### The macOS data directory moves — migrate it

The Tauri `identifier` is also the app-data key: `%APPDATA%\<identifier>\`. Changing
it to `app.vitals.ios` relocates settings/history, so carry a **one-time migration**:
on first run, if `%APPDATA%\app.vitals.ios\` is absent and
`%APPDATA%\app.vitals.desktop\` exists, copy `settings.json`, `dashboard.json`,
`app-history.json`, the history SQLite database (+ `-wal`/`-shm`) and the widget
files across before anything reads them.

Prove the slice with `rg -n "app\.vitals\.desktop"` (only history/prose left) and
`scripts/check-drift.ps1`.

### 3. Guest — build and upload

- macOS: `pwsh scripts/macos-appstore.ps1 -Mode build|upload -Ref <sha>` under
  `app.vitals.ios`. The App ID `app.vitals.ios` and the app group
  `group.app.vitals.ios` already exist (the iOS app uses them), so no new profile
  or App ID is needed for the shared identifier — only a Mac provisioning profile
  for it.
- tvOS: a tvOS target must exist and build under `app.vitals.ios` (there is none
  yet; its version can differ from iOS).

### 4. Listings, then submit

When a platform is added, metadata is copied from iOS **except promo text,
description and screenshots** — fill those for macOS and tvOS. Attach builds, run
`node scripts/ios-store.mjs --check`, submit. After at least two platform versions
are approved the app becomes a universal purchase and can no longer be split.

## Rollback

Step 1 (taking the old Mac off sale) is reversible. A platform with no uploaded
build can be deleted from the record before two versions are approved; after that
it cannot. Step 2 is a plain commit and reverts like any other.
