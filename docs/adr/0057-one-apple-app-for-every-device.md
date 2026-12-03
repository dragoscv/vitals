# 0057 — One Apple app for every device: extend the iOS record, do not start a new one

- Status: Accepted
- Date: 2026-12-02
- Tracker: S30-01

## Context

Vitals is one product with one name on every store it ships to, except Apple:

- **Microsoft Store** — one identity, one product page, x64 and arm64 in one submission.
- **Google Play** — one app (`app.vitals`) whose phone, Wear and TV surfaces share
  one listing.
- **Apple** — **two App Store Connect records**: the iPhone app `6827931747`
  (bundle `app.vitals.ios`) and the Mac app `6827932703` (bundle
  `app.vitals.desktop`), made when the Mac app was its own product.

The owner asked for the Apple side to match the others: **one app and one name for
iPhone, iPad, Mac and Apple TV.**

The first draft of this ADR assumed that meant a **new** app on the bundle id
`app.vitals`, with the live iOS record abandoned. That draft was wrong, and App
Store Connect says so in its own words. Opening **Add Platform** on the iOS record
shows the supported path:

> "You can add platforms to an app to create a universal purchase… you can include
> the macOS, tvOS, and visionOS versions of your app within an existing iOS app."

Apple's help page <https://developer.apple.com/support/universal-purchase> confirms
the two facts the draft got wrong:

1. A macOS/tvOS version **added to an existing app** "uses the same Apple ID (app
   identifier), SKU, and **bundle ID** as the iOS app." So the unified bundle id is
   the **existing** `app.vitals.ios`, not a new `app.vitals`.
2. Two records **cannot be merged**, but they do not need to be: the correct move
   is "remove all but one version from sale, and add the other versions to the
   remaining app's record." Ratings and reviews stay with the record that is kept —
   the iOS one.

So the element that makes this possible is `Add Platform`, and it preserves the
install base instead of resetting it.

## Decision

Ship Apple as **one app — the existing iOS record — with more platforms**:

1. **Keep the iOS record** `6827931747` and its bundle id **`app.vitals.ios`**. Its
   ratings, reviews and installed base are preserved.
2. **Add macOS and tvOS to it** (done in App Store Connect on 2026-12-02). The Mac
   and TV builds must use the **same bundle id, `app.vitals.ios`**, and the same
   app group `group.app.vitals.ios`.
3. **The old Mac record** `6827932703` (bundle `app.vitals.desktop`) is **removed
   from sale**. It was a rejected first version, so nothing is lost; Apple
   transfers no reviews between records, which is another reason to keep the iOS
   one.
4. Once App Review approves **at least two** platform versions, the app becomes a
   **universal purchase** — one purchase, all platforms — and a platform version
   can no longer be removed.

This supersedes the draft's "new app on `app.vitals`" plan. `app.vitals` is not
used as an Apple bundle id; `app.vitals.ios` is the one Apple id, and it is only a
name — the string `.ios` is historical, not a constraint.

## The cost, stated plainly

- **Nothing is abandoned.** The iOS install base and reviews stay; the Mac record
  left behind is a rejected first version with nothing to lose.
- The old Mac record must be taken off sale (owner action in App Store Connect).
- The Mac build changes bundle id, so its Windows/macOS data directory changes
  (below); the code carries a one-time migration.
- The `app.vitals.ios` bundle id on a Mac app is unusual to read but correct: it is
  the mechanism Apple requires, and the product name a person sees is still
  "Vitals: System Monitor".

## What changes in the tree

The full inventory, from
`rg -n "app\.vitals\.ios|app\.vitals\.desktop|group\.app\.vitals\.ios"` over tracked
files.

**Live config — change** (bundle id `app.vitals.desktop` → `app.vitals.ios`; the
app group `group.app.vitals.ios` is **kept**, it is already the record's group):

- `apps/desktop/src-tauri/tauri.conf.json` (the `identifier`).
- `apps/desktop/src-tauri/macos/Entitlements.appstore.plist` (the app group).
- `scripts/macos/build-appstore.sh`, `scripts/macos/appstore-screenshots.sh`,
  `scripts/macos/appstore-profile.mjs`.
- `apps/desktop/store/macos-listing.json` (the bundle id in the copy).
- `apps/desktop/src/features/performance/fanProposal.live.test.ts` (the `%APPDATA%`
  path — see the migration).
- `apps/ios/*` and `scripts/ios-*` are **unchanged**: the iOS bundle id and app
  group stay exactly as they are.

**History and prose — do NOT change:** `docs/**` (this ADR, the runbook,
`docs/releasing.md`, `docs/research/`, the multicast request, the ledger),
`PRIVACY.md`, `apps/site/src/content/docs/**/privacy.md`. The privacy pages name
the Windows data directory a reader may see; that is corrected when the new
directory is the live one, not before.

### The macOS data directory moves with the identifier — migrate it

The Tauri `identifier` is also the macOS/Windows app-data key: settings, history
and logs live under `%APPDATA%\<identifier>\` — today `%APPDATA%\app.vitals.desktop\`
(the live test `fanProposal.live.test.ts` reads exactly that path). Changing it to
`app.vitals.ios` relocates the directory, so an upgraded install must **migrate**:
on first run, if `%APPDATA%\app.vitals.ios\` is absent and
`%APPDATA%\app.vitals.desktop\` exists, copy `settings.json`, `dashboard.json`,
`app-history.json`, the history SQLite database (+ `-wal`/`-shm`) and the widget
files across before anything reads them. `installMode: currentUser` (ADR 0053)
means the data lives in `%APPDATA%`, so a normal upgrade does not move it — only
the identifier change does, which is why the switch and the migration are one
slice.

## Order of work (each slice verifiable)

1. This decision (the ADR) and the runbook `docs/store/apple-unified-app.md`.
2. **Done 2026-12-02 in App Store Connect:** Add Platform → macOS and tvOS on the
   iOS record. (The first macOS attempt returned "unexpected error"; a retry
   succeeded. tvOS was added on the first try.)
3. **Console (owner):** remove the old Mac record `6827932703` from sale.
4. **Code:** change the Mac bundle id and the entitlements/profile/listing strings
   to `app.vitals.ios`, **including the data-directory migration** above, in one
   commit; prove it with `rg` that nothing live still says `app.vitals.desktop` and
   with `scripts/check-drift.ps1`.
   **Done 2026-12-02** (`b4bfb826`, plus the store tooling in `6c68dc86` and
   `9540d0dd`: every script that named the old Mac record now selects by platform
   on `6827931747`).
5. **Guest:** build the macOS app under `app.vitals.ios` and upload; the iOS build
   is unchanged. **Done 2026-12-02**: macOS build 672 (`VALID`, marketing version
   1.7.0) uploaded and attached to the macOS version. A **tvOS target does not
   exist** — the tvOS platform was added to the record, but no tvOS app has been
   written, so that platform has no version to submit.
6. **Listings:** the macOS version inherits metadata from iOS except promotional
   text, description and screenshots. **Done for text 2026-12-02** (both locales
   applied). **Blocked on screenshots**: the Mac App Store needs at least one per
   locale, and `vmui-mac` cannot produce one — `screencapture` is refused
   ("could not create image from display"/"from window") even though the guest has
   a console GUI session, and a QEMU QMP `screendump` from the host returns a blank
   frame (one colour, `#E5E5E5`, stddev 0): the guest's WindowServer never writes
   to QEMU's VRAM. Evidence and the two remaining routes are in the runbook.
7. **Submit**, and after at least two platforms are approved the app is a universal
   purchase. **Held**: owner decision D6 (S23-16) was "no new Mac App Store
   submission until Apple answers the 4.3 Spam / 4.2.6 questions" that rejected
   the old Mac record, so the submit is the owner's call, not a step an agent
   takes on its own.
   **Decided 2026-12-02 (owner):** the Mac submission goes under the unified
   record rather than being held for Apple's answer — D6 applied to the retired
   record `6827932703`, and S23-16 is closed as superseded. That same round the
   owner chose not to ship the Mac edition yet (its screenshots cannot be taken
   on `vmui-mac`; see the runbook), so the iPhone half went alone: build 675
   attached to iOS **1.7.0** and the version **submitted** —
   `WAITING_FOR_REVIEW`.

## Consequences

- Apple stops being the odd store out: one app, one name, one purchase across
  iPhone, iPad, Mac and Apple TV — the same shape as the Microsoft Store and Google
  Play.
- Because the iOS record is the survivor, the reviews and the installed base are
  kept; the alternative (a new record) would have reset them.
- A future visionOS target can be added to the same record the same way.
- One irreversible point: once two platform versions are approved, the universal
  purchase cannot be split back apart.
