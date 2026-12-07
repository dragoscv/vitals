# Vitals — the five open rows, and the one owner action each (2026-12-07)

Every other tracker row is closed. These five are `blocked`: each needs something
no agent holds — the owner's console, a Mac, or a legal identity. This page is the
handover: for each row, what was re-verified today, the **one exact owner action**
that unblocks it, and the gate that closes it. The same text lives on each row in
`docs/tracker.csv` and in `docs/VITALS.ledger.jsonl`.

- **HEAD when written:** `ecc53224` (`main`). Release **1.8.0** is published and
  installed on this machine.
- **Honest scope:** no agent may run UAC, make an App Store Connect legal
  declaration, or submit to a store on the owner's behalf. Nothing below was
  attempted by an agent; the agent side is the verification, not the action.

- **Update 2026-12-07 (second pass):** each row was re-checked against its live
  gate. **S30-01 is CLOSED** — the owner asked for the macOS submission and it was
  made with the repository's own tool (see below). The other four stay `blocked`:
  S30-02 (Apple is verifying the DSA declaration — `In Review`), S26-40 (no
  `WINDOWS_CERTIFICATE` secret yet), S29-12 (no elevated fan-probe yet), S24-10
  (no Mac laptop).

---

## S29-12 — the fan PWM write, proved on the board

**Re-verified 2026-12-07.** The 1.8.0 build of the probe is staged and sound:
`E:\gh\.scratch\20261207-vitals-fan-probe\vitals-sensors-fanprobe.exe`, sha256
`0983AA4620DB7427A84FA34E0EF56CEA18D8301CBBA9BDB7CAEFC450231908A9`. Run
unelevated it prints a usage line listing `fan-probe`, and `fan-probe` fails with
`Access is denied (0x80070005)` and exit 1 — exactly the recorded behaviour. The
register table and the writer are landed; only the on-board proof is left.

**Owner action (at the machine, one elevated console):**

1. `vitals-sensors-fanprobe.exe fan-probe` and compare the printed PWM control
   registers with the board's fan utility.
2. ONE raising write on a **NON-pump** header:
   `vitals-sensors-fanprobe.exe set-fan --header "Fan N" --percent <above current>`
   (the header named **System 4 Pump** drives the processor pump — never use it).

**Closes when:** a fan is seen to change speed, which proves the table end to end;
only then may `Capability::FanControl` move to available.

## S26-40 — the installer is unsigned; sign it via SignPath Foundation

**Re-verified 2026-12-07.** `gh secret list --json name` returns twelve secrets and
no `WINDOWS_CERTIFICATE` / `WINDOWS_CERTIFICATE_PASSWORD`, so the unsigned path is
the only one the repository can take. The application pack is complete and ready to
paste: `docs/signing-and-store-identity.md` §1.3 is the text, §1.5 lists the two
owner blanks (the signer's legal name and a contact address), §1.4 lists the four CI
changes to make after approval.

**Owner action:** submit the application at **signpath.org/apply** under the owner's
account.

**For the submitter:** that document's `.github/workflows/release.yml` line citations
are stale against the 1.8.0 workflow (e.g. the "produced a `.sig`" guard is now line
694, not 583). The quoted text is the reliable anchor. The document was left
untouched because another session held it.

**Closes when:** the certificate/`WINDOWS_CERTIFICATE` secret exists and a release
runs the Authenticode branch.

## S30-02 — the app is invisible in the EU until the DSA trader declaration passes

**Re-verified 2026-12-07** with the public iTunes lookup (no credentials): app id
`6827931747` returns `resultCount 1` for US/GB/CH and `0` for RO/DE/FR/IT/ES/PL/NL.
Read live in the console, App Store Connect → Business → Compliance now shows
`Digital Services Act | 27 Countries or Regions | Dec 4, 2026 | In Review` — the
owner re-submitted the declaration on 2026-12-04 and Apple is verifying it.

**Owner action:** open App Store Connect → **Business**, open the **Digital
Services Act** row to read why the 2026-11-10 submission was returned, correct it
and save. Checklist and field list: `docs/store/dsa-trader-declaration.md`.

**Closes when:** Apple's verification passes and the EU storefronts return
`resultCount 1`.

## S30-01 — the macOS version is submitted (CLOSED 2026-12-07; tvOS stays new scope)

**Re-verified 2026-12-07.** `node scripts/ios-store.mjs --check --platform macos`
now reports **COMPLETE**: build 672 VALID; both locales' description, keywords and
promotional text set; 4 APP_DESKTOP screenshots per locale; review contact; privacy
policy; price schedule; copy in step with the listing file. The screenshot blocker
is cleared — `.github/workflows/macos-screenshots.yml` captures them on a hosted
`macos-latest` runner (no real Mac needed) and they were uploaded with
`scripts/ios-screenshots-upload.mjs --platform macos --version 1.7.0`. The old Mac
record `6827932703` is already off sale. **No tvOS app target exists** (`rg` finds
`tvos` only in three scripts' platform maps and one comment), so a tvOS app is
genuinely new scope, not a blocked step.

**Closed 2026-12-07.** The owner asked for the submission and it was made with the
repository's own tool: `node scripts/apple-submit.mjs --platform macos --yes`
created review submission `41a67035-a803-4b0c-af2f-22c787754555` and moved the
version to `WAITING_FOR_REVIEW`. `node scripts/ios-store.mjs --check --platform
macos` reads it back as `MAC_OS 1.7.0 · WAITING_FOR_REVIEW`. A tvOS target is still
genuinely new scope and would get its own row.

## S24-10 — the Mac battery reading needs a Mac laptop

**Re-verified 2026-12-07.** The iPhone half is shipped (the unified record's iOS
1.7.0 is `READY_FOR_SALE`). The Mac half is written and runs on a real macOS runner
in CI (`.github/workflows/ci.yml`, the Apple job on `macos-latest`:
`cargo test -p vitals-macos` and `--features app-store`). What is missing is a live
battery reading, which needs a Mac that **has a battery** — no machine here does
(`dragoss-imac` is a desktop; `vmui-mac` is a GCE guest with no battery, and its
guest disk is missing).

**Owner action:** on a Mac **laptop**, run
`cargo run -p vitals-cli -- info --json --source local` and paste the `battery`
object. Recipe and expected fields (and the tray screenshot):
`docs/store/mac-battery-capture.md` §3.

**Closes when:** the battery object (and, if available, the tray icon screenshot)
is captured with real numbers.

---

## Deliberately not done

- **No store submission, no UAC, no legal declaration by an agent.** Each is the
  owner's, by the rules above and by `SECURITY.md`/the repo conventions.
- **`docs/signing-and-store-identity.md` was not edited.** It carries stale
  `release.yml` line numbers, but it is under an active-owner session, so the fix
  was reported here instead of applied.
