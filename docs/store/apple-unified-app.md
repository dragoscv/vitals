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

## Done 2026-12-02

- **The macOS build is uploaded and attached.** `scripts/macos-appstore.ps1
-Mode upload -Ref origin/main` (commit `564cd111`) built the sandboxed,
  universal `.app`, signed it, packaged `VitalsMonitor_1.7.0_672.pkg` and uploaded
  it; the App Store Connect API reads it back as a `VALID` macOS build with
  marketing version **1.7.0** attached to the macOS version (`e825e2fd`, moved
  from 1.0 to 1.7.0 by `PATCH /v1/appStoreVersions`).
- **The macOS listing is applied**, both locales: `node scripts/ios-store.mjs
--platform macos` set the description, keywords, promotional text, subtitle,
  URLs, copyright, category, content rights, age rating, review contact and the
  free price schedule. `--check --platform macos` then reported every row set
  except the screenshots.
- **The store tooling was corrected for the merged record**: `ios-store.mjs`,
  `ios-screenshots-upload.mjs`, `check-store-listing.mjs` and
  `check-apple-hold.mjs` all named the old Mac app `6827932703`; they now name
  `6827931747` and select by platform. The hold gate's strict-behind assertion
  became a "never AHEAD" assertion, because a listing that names the version
  being submitted is the ordinary shape of a release.

### Screenshots: a Mac App Store version needs them, and this VM cannot take them

The store **requires at least one screenshot per locale** for a macOS version —
`node scripts/ios-store.mjs --check --platform macos` reports `en-GB screenshots
none`, `ro screenshots none` and exits non-zero. Measured on 2026-12-02, they
cannot be produced on `vmui-mac`:

- `screencapture` is refused there: `could not create image from display`
  (full screen) and `could not create image from window` (`-l <winid>`, the mode
  `appstore-screenshots.sh` uses). The guest has a console GUI session
  (`who` → `dragos console`, `launchctl print gui/501`), so this is not a
  missing session — macOS will not hand a screen image to a process outside it.
- Dumping the framebuffer from the **host** over QEMU QMP (`{"execute":
"screendump"}` on 127.0.0.1:4444, which works) returns a **blank screen**: the
  1920x1080 PPM is one colour, `#E5E5E5`, `stddev=0`, `colors=1`. The guest's
  WindowServer reports a 1920x1080 display and its windows (`Finder`, `Safari`,
  `loginwindow`), but nothing it draws reaches QEMU's VRAM. So neither QMP nor a
  VNC client can see this VM's UI, and no guest-side or host-side trick can
  photograph it.

Two routes remain, both the owner's to choose: real captures from a Mac with a
working display, or a decision to ship the Mac edition without store
screenshots (which App Store Connect refuses at "Add for Review").

### Owner decision 2026-12-02, and what shipped

Asked directly, the owner chose **not to ship the Mac edition in this round** —
the platform stays on the record for later — and to **submit under the unified
record** rather than keep the D6 hold (S23-16), which is now closed as
superseded. So the D6 rule ("no new Mac submission until Apple answers 4.3 /
4.2.6") no longer governs: the Mac submission will go to `6827931747`, the same
app as the iPhone, whenever its screenshots exist. tvOS stays on the record with
no app behind it, which blocks nothing (a platform with no approved version does
not force a universal purchase).

The iPhone half of 1.7.0 **did** ship in this round:

- `scripts/ios-build.ps1 -Mode upload -Ref origin/main` archived and uploaded
  build **675**; `scripts/apple-attach-build.mjs --platform ios --version 1.7.0`
  attached it.
- The iPhone 1.7.0 screenshots were carried over from the released 1.6.0 version
  (download the 1.6.0 assets, re-upload with
  `scripts/ios-screenshots-upload.mjs <dir> --version 1.7.0`, once for the iPhone
  set and once with `--watch` for the Apple Watch one — the script infers one
  display type per run).
- `scripts/ios-store.mjs --version 1.7.0` applied the listing in both locales,
  and `scripts/apple-submit.mjs --platform ios --yes` submitted it:
  **`WAITING_FOR_REVIEW`**.

**One requirement nothing reported until the submit was refused:**
`privacyPolicyText`. App Store Connect will not accept a review item while an
app-info localization lacks it, and it says so as an associated error on the
ITEM, not on the version, so a version whose text, build, screenshots and price
are all present still cannot be submitted. The field is app-wide, but only the
**editable** app info can be written — the live one answers "The field 'subtitle'
can not be modified in the current state". Both halves are now handled:
`ios-store.mjs` writes it on every editable app info, and `--check` has a
`privacy policy` row, so the next submission cannot be blocked by it.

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
