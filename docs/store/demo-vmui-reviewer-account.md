# Demo vmui server and a reviewer account (tracker S24-07)

The file-side half of S24-07 is finished: the Play listing, the Android
`play/README.md` declarations, the iOS listing and review notes, and
`PrivacyInfo.xcprivacy` all describe the Health tab and the vmui it reads
(see `docs/TRACKER.md`, "S24-07 and S24-10 — restated as blocked"). The only
work that remains is console work the **owner** performs while signed in, and
one of those forms asks for a reachable server and an account a reviewer can
use. This runbook is how the owner stands that up and takes it down again.

Nothing here is legal advice. The answer to question 4 of
`docs/legal/LAWYER-CHECKLIST.md` — whether reading from a server the user runs
counts as "health and fitness data collected" — decides whether the Play
Data-safety form stays "not collected" or carries the extra Health-info row
already written in `apps/android/play/README.md`.

## 1. What the reviewer is actually being asked to exercise

- **The Health tab needs a server URL and a token. Everything else in the app
  is reachable with no account at all.** So the demo the owner supplies is a
  vmui server plus a way for the reviewer's device to get a token for it.

  - `apps/android/play/README.md`, "What a reviewer needs to exercise this":
    "**A demo vmui server and account** for the Health tab, to exercise the
    'Health info' row and the health declaration end to end. Without a vmui
    the tab stays hidden … Supply the address and a pairing code or an
    owner-approved token; the readings are the owner's own."
  - The same section also names the **second** thing only the owner can give:
    "**A PC running Vitals** on the reviewer's network for the PC pane, the
    widgets and the `specialUse` foreground service — paired by QR code or
    the six-digit code, with remote access on in the PC's Settings." The PC
    is paired by the app itself; it needs no account. Treat it as a separate,
    optional demo (section 4d).
  - `apps/ios/store/listing.json`, `review.notes`: "No account, no login, no
    in-app purchases, no tracking. … The Health tab is optional and is not
    needed to review the app: it appears only after pairing a vmui server of
    your own (Settings > Health > Pair, and the server shows a code). It shows
    health and nutrition readings read from that server … A demo vmui address
    and account can be supplied on request." `review.demoAccountRequired` is
    `false` — the reviewer can review everything except the Health tab without
    the demo.

- **The mobile apps have no Codwen account path.** The Android app's only
  network-capable parts are Google ML Kit (the QR scanner) and the Health tab
  that reads the user's own vmui; neither is a sign-in:
  - `apps/android/play/README.md`, Data safety: "Does the app collect or share
    user data? Yes — Google ML Kit (the QR scanner), and the Health tab while
    it is connected"; "Which code backs the rows. ML Kit is
    `com.google.mlkit:barcode-scanning` … runs only in
    `app/src/main/kotlin/app/vitals/phone/ui/add/QrScanner.kt`; the Health read
    is HTTPS-only in
    `core/src/main/kotlin/app/vitals/core/health/HealthClient.kt`".
  - The `codwen`/`codai` names in the mobile code are the `AgentClient` enum
    for the AI-agent card, which reads sessions from the **paired PC** and is
    not a sign-in: `apps/android/core/src/main/kotlin/app/vitals/core/model/Agents.kt:75`
    (`Codwen("codwen")`) and `apps/ios/VitalsCore/Sources/VitalsCore/Agents.swift:52`.
  - So there is no account with the developer to hand the reviewer, on either
    store. The redirect only ever goes to the owner's own vmui.

## 2. The consistency constraint

The three declarations of the same behaviour must agree, or they contradict
each other and a reviewer reading one against the other sees a gap:

- the Play **Data-safety** answers (`apps/android/play/README.md`, "Data
  safety answers" and "What to select in the Console"),
- the Play **Health** declaration (`apps/android/play/README.md`, "Health
  declaration" and "What to select in the Console (Health)"),
- the iOS **listing + review notes** (`apps/ios/store/listing.json`) and the
  **App Privacy** manifest (`apps/ios/Vitals/PrivacyInfo.xcprivacy`).

The failure this runbook exists to prevent is the one the 2026-11-12 reality
check recorded as P0-2/P0-3 (`docs/audit/reality-check-2026-11-12.md`): "the
iPhone app on sale contains the Health page and the listing denies it" and
"the next Android release breaks the Play declaration" — the listing saying
the app "talks only to the PCs you pair" while the Health tab reads a vmui over
the internet. The privacy manifest says so in its own header:
`PrivacyInfo.xcprivacy` declares Health & Fitness "because owner decision D2
(2026-11-12) is 'keep Health and declare it everywhere', and the App Privacy
answers in App Store Connect are what a reviewer compares against this
manifest. Over-declaring cannot be a violation; under-declaring is."

What the demo server changes is only whether a reviewer can _exercise_ the
declared rows, not what the rows say. Choose the rows by the answer to
`LAWYER-CHECKLIST.md` Q4; use the demo so the chosen rows are reachable.

## 3. The demo server: what it is, and who runs it

- **vmui is a separate self-hosted app, not part of this repository.** The
  contract every Vitals surface codes against is `docs/api/vmui-health.md`,
  whose source of truth is vmui's own `src/lib/health/me.ts`. Nothing in this
  repository runs a vmui, and none can be stood up from here.
- **The owner runs it.** The instance the Health feature was proved against is
  on `homepi`, reached at a tailnet-only address
  (`docs/tracker.csv`, row S23-14: "deployed to homepi; tailnet-only
  https://homepi.taild1532d.ts.net:8443 (tailscale serve)").
- **The address given to the reviewer must be publicly reachable over
  `https://`.** Both phone apps refuse a cleartext address except loopback, so
  a private or tailnet-only URL will not load:
  - Android: `apps/android/core/src/main/kotlin/app/vitals/core/health/HealthClient.kt`,
    `SchemePolicy.Secure` — `url.isHttps || (http only for localhost / 127.0.0.1)`.
  - iOS: `apps/ios/VitalsCore/Sources/VitalsCore/Health.swift`,
    `HealthClient.normalise` — the same rule ("Plain http is accepted only for
    localhost and 127.0.0.1 (development)").
  - Desktop: `apps/desktop/src-tauri/src/health.rs` — "`https` only".
    A reviewer holds no node on the owner's tailnet (EXPECTED — a tailnet is a
    private WireGuard network), so the existing `homepi` address will not do as
    it stands. Expose the same vmui through something the reviewer can reach
    over public HTTPS — Tailscale **Funnel** on that host, or a public reverse
    proxy with a certificate in front of the same instance. Serve only the vmui
    routes the Health tab needs; there is no reason to expose the owner's whole
    home network.

**Do not give the reviewer a public address for the PC pane.** The PC pairing
is deliberately local-network only: `apps/ios/store/listing.json`,
`review.notes` — "it cannot reach a PC over the internet by design (it refuses
public addresses)". A PC demo must be a machine on the reviewer's own network.

## 4. Runbook

### (a) Stand up the demo vmui

1. Start the owner's vmui instance (on `homepi`, or a throwaway copy) and make
   it reachable over public `https://` as in section 3.
2. Confirm it answers the Health contract before handing anything out. The
   address a device uses is the `base`; the read is one route:
   `GET {base}/api/v1/me/health` with `Authorization: Bearer vmd_...`
   (`docs/api/vmui-health.md`). The owner can check this with the owner's own
   approved token before involving a reviewer.
3. Give the instance **throwaway readings** if the owner does not want their
   real numbers reviewed — the tab only renders whatever `GET
/api/v1/me/health` returns (`apps/ios/Vitals/Screens/HealthView.swift`,
   `apps/android/app/src/main/kotlin/app/vitals/phone/ui/health/HealthScreen.kt`),
   so a seeded account shows the reviewer every card without exposing the
   owner's own health and nutrition.

### (b) Give the reviewer a URL and a throwaway paired token

The apps have **no field to paste a token into**: the token is minted by
pairing, then kept in the OS secret store. The reviewer's own device pairs, and
the owner approves it. The vmui routes are documented in
`docs/api/vmui-health.md` ("Pairing (getting a token)"):

1. The reviewer opens **Settings → Health**, enters the demo `https://` base
   URL, and taps **Pair**. The app shows a **four-digit code** and starts
   polling.
   - Android: `apps/android/app/src/main/kotlin/app/vitals/phone/ui/settings/HealthSettingsCard.kt`
     (the base field and the Pair button) driving
     `HealthClient.pairStart` / `pairPoll` in `HealthClient.kt`.
   - iOS: `apps/ios/store/listing.json`, `review.notes` — "Settings > Health >
     Pair, and the server shows a code".
2. Under the hood the app sends the first vmui route —
   `POST {base}/api/devices/pair` with
   `{"name": "<device name>", "platform": "vitals-desktop" | "vitals-ios" | "vitals-android"}`
   — and gets back `{"id", "token": "vmd_...", "code": "1234", "status": "pending"}`
   (`docs/api/vmui-health.md`; the platform strings are in
   `apps/ios/VitalsCore/Sources/VitalsCore/Health.swift`, `HealthClient.platform`,
   and in `HealthClient.kt`).
3. The **owner approves the four-digit code in vmui** (Home → Notifications →
   Paired devices, or the toast — `docs/api/vmui-health.md`). The app polls
   the second route, `GET {base}/api/devices/pair?id=<id>`, every 3 s until
   `{"status": "approved"}`, then holds the token. The title of the paired
   device is the reviewer's own device name, so the owner can tell it apart and
   revoke it in (d).
4. **Instant alternative** (not recommended): the sign-in path,
   `POST {base}/api/devices/pair {name, platform, email, password}` →
   `{"status": "approved"}` — but vmui answers `403` for any account that is
   not the owner's (`GET /api/v1/me/health` → 403: "device is not the owner's",
   `docs/api/vmui-health.md`; the app shows "This vmui account is not the
   owner", `HealthSettingsCard.kt`). So the only credential that works here is
   the **owner's own** vmui login, which should not be handed out. Prefer the
   code-approval path in step 3, which mints a revocable device token without
   disclosing the account password.

Give the reviewer, then, exactly two things: the demo **base URL**, and the
instruction to tap **Pair** and read back the four-digit code for the owner to
approve. The "account" is that approved device pairing — a throwaway token the
owner can revoke at any time from step (d).

### (c) What to paste into the consoles

These are the values already written in the repository; the owner selects them
while signed in. Reproduced here so the runbook is self-contained.

**Play Console → Data collection and security** (`apps/android/play/README.md`,
"What to select in the Console"):

| Console question                                                      | Select  |
| --------------------------------------------------------------------- | ------- |
| Does your app collect or share any of the required user data types?   | **Yes** |
| Is all of the user data collected by your app encrypted in transit?   | **Yes** |
| Do you provide a way for users to request that their data is deleted? | **No**  |

Then in **Data types**, exactly these and nothing else:

| Data type                                                     | Collected or shared | Required or optional | Purpose           | Processed ephemerally |
| ------------------------------------------------------------- | ------------------- | -------------------- | ----------------- | --------------------- |
| App info and performance → **Diagnostics**                    | Collected           | Optional             | Analytics         | No                    |
| **Device or other IDs**                                       | Collected           | Optional             | Analytics         | No                    |
| Health and fitness → **Health info** (only if Q4 answers yes) | Collected           | Optional             | App functionality | No                    |

**Play Console → App content → Health apps** (`apps/android/play/README.md`,
"What to select in the Console (Health)"):

| Console question                                         | Select                                                                                                                                                                                                                                                   |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Does your app access, collect, use or share health data? | **Yes** — the optional Health tab                                                                                                                                                                                                                        |
| Which health data is read?                               | steps, distance, floors, energy, heart rate, resting heart rate, HRV, blood oxygen, breathing rate, blood pressure, VO2 max, sleep, weight, body fat, resting energy, BMI, muscle, body water, nutrition totals (the `health_*` strings the tab renders) |
| Why is it read?                                          | **App functionality** only                                                                                                                                                                                                                               |
| Where does it come from?                                 | a vmui server the user runs; one request, `GET /api/v1/me/health`                                                                                                                                                                                        |
| Is it shared with third parties?                         | **No**                                                                                                                                                                                                                                                   |
| Is it used for advertising, analytics or research?       | **No**                                                                                                                                                                                                                                                   |
| Is it required for the app to work?                      | **No** — optional, hidden until a vmui is connected                                                                                                                                                                                                      |
| Is your app a medical device?                            | **No** — informational only                                                                                                                                                                                                                              |
| Does the app use Health Connect?                         | **No**                                                                                                                                                                                                                                                   |

**App Store Connect → App Privacy** — answer to match
`apps/ios/Vitals/PrivacyInfo.xcprivacy`:

- **Tracking:** No (`NSPrivacyTracking` = `false`; `NSPrivacyTrackingDomains`
  empty).
- **Data types:** every type is "Data Not Collected" **except** Health &
  Fitness → **Health**:
  - Collected: **Yes**
  - Linked to the user's identity: **No** (`NSPrivacyCollectedDataTypeLinked`
    = `false`)
  - Used for tracking: **No**
  - Purposes: **App Functionality** only
    (`NSPrivacyCollectedDataTypePurposeAppFunctionality`)
- **Required-reason API:** `UserDefaults`, reason `CA92.1` (the app's own
  settings). This is the `NSPrivacyAccessedAPITypes` entry, not an
  App-Privacy answer, but it is part of the same manifest a reviewer compares
  against.

The demo server does not change any of these values; it makes the "Health info"
row and the Health declaration exercisable so the reviewer can confirm the app
behaves as declared.

### (d) Revoke afterwards

- **vmui (the Health token).** The token lives only on the reviewer's device
  until it is revoked at vmui. Remove the paired device in vmui (**Home →
  Notifications → Paired devices**, `docs/api/vmui-health.md`); the reviewer
  can also tap **Disconnect** in Settings → Health, which deletes the stored
  token on the device (`HealthSettingsCard.kt`, `health_disconnect`). Revoking
  in vmui is what actually invalidates it — the next fetch returns `401`
  ("token is unknown or revoked"), which the app shows as "Pair again"
  (`apps/ios/Vitals/Screens/HealthView.swift`, `IssueSection`, and
  `HealthSettingsCard.kt`, `HealthFailure.SignedOut`).
- **If a PC demo was given too (optional).** The PC token is separate and is
  revoked on the PC: **Settings → Remote access**, in the paired-device list,
  revoke the entry by its eight-character prefix
  (`apps/desktop/src/settings/lan/api.ts`, `revoke` →
  `invoke('revoke_pairing', { prefix })`; the command and its "exactly one
  token" rule are in `apps/desktop/src-tauri/src/server.rs`,
  `revoke_pairing`). A headless `vitals serve` keeps no token file and forgets
  every pairing on exit (`apps/cli/src/commands/serve.rs`), so restarting it is
  enough there.
- **Tear the demo down.** Once revoked, take the public exposure away: stop
  the Funnel or reverse-proxy mapping so the demo vmui is no longer reachable
  from outside the owner's own network.

## 5. What is NOT covered by this runbook

- **The declarations themselves are console work the owner performs, signed
  in.** This repository can hold the answers (it does) and prove the app
  behaves as they say (it partly does), but nothing here can submit a Play or
  App Store form. See `docs/TRACKER.md`, "S24-07 and S24-10 — restated as
  blocked: nothing in this repository can advance them".
- **Standing up and hosting vmui is out of this repository's scope.** vmui is a
  separate self-hosted app (`docs/api/vmui-health.md`); this repository only
  consumes it.
- **Whether "Health info" is declared at all is a legal question, not a
  technical one.** It turns on `docs/legal/LAWYER-CHECKLIST.md` Q4, still
  `unanswered`. This runbook supplies the demo that makes whichever answer
  reachable; it does not answer the question.
- **The public HTTPS exposure is the owner's to arrange** (Funnel, reverse
  proxy, certificate, and whatever hosts it). This runbook names the
  requirement — public `https://` — and the reason, but not a specific host.
- **The PC demo** (a machine running Vitals on the reviewer's network, paired
  by QR or six-digit code) is described only enough to distinguish it from the
  vmui demo. Its own pairing path is `POST /api/v1/pair`
  (`crates/vitals-server/src/router.rs`; `docs/api/README.md`) and it is off
  until the user turns remote access on in the PC's Settings.

## 6. The host that is used, exposed on 2026-12-04

The public host named as a requirement in section 4 is the owner's **homepi**,
which already runs the Vatra instance the Health feature was proved against. It
served tailnet-only on `https://homepi.taild1532d.ts.net:8443`; on 2026-12-04 the
three routes a reviewer needs were added to the **public** Funnel on port 443,
each proxied to the same Next.js app on `127.0.0.1:3737`:

- `GET /api/v1/me/health` — the reading;
- `POST /api/devices/pair` and `GET /api/devices/pair?id=…` — pairing;
- `POST /api/devices/self/revoke` — disconnect.

The pre-existing public handler, `/hooks/contact`, is untouched. Verify from
anywhere (the first needs no token):

```sh
curl -s -o /dev/null -w '%{http_code}\n' https://homepi.taild1532d.ts.net/api/v1/me/health   # 401
```

**Tear it down** (on `homepi`). `tailscale funnel --https=443 off` removes
_every_ handler on the public 443 listener, `/hooks/contact` included, so
restore that one afterwards. This exact cycle was run and verified on
2026-12-04:

```sh
sudo tailscale funnel --https=443 off
sudo tailscale funnel --bg --yes --set-path /hooks/contact http://127.0.0.1:3737/api/hooks/contact
```

The tailnet-only serve on port `8443` is a different listener and is not
affected.

**Bring the reviewer routes back:**

```sh
sudo tailscale funnel --bg --yes --set-path /api/v1/me/health         http://127.0.0.1:3737/api/v1/me/health
sudo tailscale funnel --bg --yes --set-path /api/devices/pair         http://127.0.0.1:3737/api/devices/pair
sudo tailscale funnel --bg --yes --set-path /api/devices/self/revoke  http://127.0.0.1:3737/api/devices/self/revoke
```

`tailscale funnel status` lists the handlers. The readings a reviewer sees are
the owner's own (section 1); revoke the device in Vatra when done (section 4d).
