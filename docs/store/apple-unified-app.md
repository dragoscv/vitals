# One Apple app for every device — runbook

Decision: [ADR 0057](../adr/0057-one-apple-app-for-every-device.md). This is the
step-by-step to take Apple from **two records** (iPhone `6827931747`, Mac
`6827932703`) to **one multiplatform record** on the bundle id `app.vitals`.

The steps split by who can do them:

- **Console** steps are the owner's — Apple has no create-app API and the app-group
  assignment is a portal action.
- **Code** steps are the repository's.
- **Guest** steps run on the macOS build machine (`vmui-mac`).

## Why this order

The bundle-id change is meaningless until the App ID exists, and the record cannot
be created until the App ID and group exist. Doing the code change first would
break the current iOS build for no gain. So: console first, then code, then guest.

## 1. Console — App ID and app group (owner)

1. developer.apple.com → Certificates, Identifiers & Profiles → **Identifiers**.
2. Register a new **App ID** `app.vitals` (explicit). Enable the capabilities the
   app needs: App Groups, plus whatever the current `app.vitals.ios` has.
3. **App Groups**: create `group.app.vitals`.
4. Assign `group.app.vitals` to the App ID `app.vitals`:
   Identifiers → App IDs → `app.vitals` → App Groups → Configure → tick
   `group.app.vitals` → Continue → Save. **This step is the one whose absence
   fails every archive** with a misleading signing error (the S23 lesson).
5. Create the four distribution profiles against `app.vitals` (the app, the Watch
   app, the two widgets). `scripts/ios-appstore-profiles.mjs` can generate them
   once its app-group string is updated (step 3 below).

## 2. Console — the new App Store Connect record (owner)

1. appstoreconnect.apple.com → My Apps → **+ New App**.
2. Platform: pick the multiplatform option so the record carries **iOS, macOS**
   (and **tvOS** when the target exists) — this is what "one app for every device"
   means in Apple terms.
3. Name: **Vitals: System Monitor** if free (the old iPhone record holds it until
   it is gone), else **Vitals**.
4. Bundle ID: `app.vitals`. SKU: `vitals`.
5. Availability: All Countries or Regions (the 2026-11-18 lesson: an app with no
   availability record is a product nobody can install — `appAvailabilityV2 → 404`).

## 3. Code — the bundle-id and app-group change (repository)

One commit, touching:

- `apps/ios/project.yml` — `PRODUCT_BUNDLE_IDENTIFIER` `app.vitals.ios` →
  `app.vitals`; the two children → `app.vitals.watchkitapp`, `app.vitals.widget`;
  every `group.app.vitals.ios` → `group.app.vitals`; the `UIApplicationShortcutItemType`
  and `WKCompanionAppBundleIdentifier` strings.
- `apps/desktop/src-tauri/tauri.conf.json` — `identifier` →
  `app.vitals`.
- `scripts/ios-appstore-profiles.mjs` — the app-group key it matches profiles by.
- The entitlements files that embed `group.app.vitals.ios`.
- `apps/ios/store/listing.json` + `apps/desktop/store/macos-listing.json` → one
  merged listing.

Proof nothing is left behind: `rg -n "app\.vitals\.ios|app\.vitals\.desktop|group\.app\.vitals\.ios"`
returns only historical notes (this runbook, ADR 0057), never live config.

## 4. Guest — build and upload

- `pwsh scripts/ios-build.ps1 -Mode upload -Ref <sha>` (iPhone, iPad, Watch),
  pointed at the new record's bundle id.
- `pwsh scripts/macos-appstore.ps1 -Mode build|upload -Ref <sha>` for the Mac.
- The guest clock must be in sync (the skew guard refuses otherwise) and the
  device-family setting must include iPad.

## 5. Submit, then let the old records lapse

- Attach the builds, run `node scripts/ios-store.mjs --check` against the new
  record, submit.
- Do **not** delete the old records immediately: leave them until the new app is
  live and the listings are pointed at it, then remove them.

## Rollback

Nothing in steps 1–2 touches the live app; the old record keeps serving until the
new one is live. Step 3 is a plain commit and can be reverted like any other —
which is why it is one commit, not a scatter.
