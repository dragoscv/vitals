# SignPath Foundation application pack

This is everything the owner needs to apply to the **SignPath Foundation** —
free code signing for open-source projects — and it is the no-cost route out of
tracker row **S26-40**, where the installers and console binaries ship unsigned
and so Windows SmartScreen warns on first run and the elevation prompt names a
product but no publisher.

The decision record for the warning itself, the two routes and the change that
would be built on acceptance is in [`docs/signing.md`](../signing.md); this
document is the application pack, ready to paste, with every fact traced to a
file in this repository.

The route is named in
[`docs/repository-security.md`](../repository-security.md) section 4
("Authenticode through SignPath Foundation (free for open source)"), which
records that Windows shows SmartScreen for an unsigned installer and that
`vitals-sensors.exe` runs as SYSTEM unsigned, and that
`.github/workflows/release.yml` already signs when a certificate is present.

## 1. The two routes, and why this one

[`docs/repository-security.md`](../repository-security.md) section 4 names
exactly two ways to clear the warning: a **commercial OV/EV certificate**, or
**SignPath Foundation**, which signs open-source projects at no cost and is an
application rather than a purchase. Tracker row S26-40 records the same pair and
states that neither is obtainable from the repository, which is why the row
stays `blocked`.

The Foundation is the route this pack applies for. It buys the one thing that
removes the warning — an Authenticode signature from a Windows-trusted
publisher — at no cost, in exchange for a review and a per-release approval.

## 2. What is already in place

Nothing has to be built while the certificate is absent. The code that consumes
a certificate already exists and is exercised by the release workflow on every
Windows leg, so the day a signature exists the workflow uses it with no source
change.

- **The certificate is read, optionally.** The Windows build leg reads
  `WINDOWS_CERTIFICATE` and `WINDOWS_CERTIFICATE_PASSWORD`
  (`.github/workflows/release.yml`, the `Build configuration` step). The secret
  table in [`docs/releasing.md`](../releasing.md) marks both **Authenticode
  (optional)** and states the behaviour when they are absent: "Absent: unsigned,
  with a notice in the log."
- **Absent means the documented unsigned path.** With neither secret set the
  step prints
  `::notice::No WINDOWS_CERTIFICATE: the installer is not Authenticode-signed.`
  and the leg builds unsigned (`.github/workflows/release.yml`).
- **Present means Tauri signs during the build.** With both set, the leg imports
  the PFX into the runner's user store and passes Tauri
  `bundle.windows.certificateThumbprint`, `digestAlgorithm: sha256` and
  `timestampUrl: http://timestamp.digicert.com` through a `--config` override
  (`.github/workflows/release.yml`; the same behaviour is described under
  "Authenticode, when a certificate exists" in
  [`docs/releasing.md`](../releasing.md)). Tauri then signs the application
  binary and the installer during `tauri build`, before the updater's minisign
  `.sig` is computed, so the updater signature covers the signed bytes.
- **Neither secret exists today.** `gh secret list` returns twelve names and no
  certificate variable is among them (`docs/TRACKER.md`, S26-40).

## 3. Project facts a reviewer asks for

Each value below is read from a file in this repository.

| Field        | Value                                                                                            | Source                                                              |
| ------------ | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------- |
| Project name | Vitals                                                                                           | `apps/desktop/src-tauri/tauri.conf.json` (`productName`)            |
| Repository   | https://github.com/dragoscv/vitals                                                               | `Cargo.toml` (`workspace.package.repository`)                       |
| Licence      | MIT, OSI-approved, no commercial dual-licensing                                                  | `LICENSE` (line 1), `Cargo.toml` (`license = "MIT"`)                |
| Website      | https://vitals.dragoscatalin.ro                                                                  | `apps/desktop/src-tauri/tauri.conf.json` (`homepage`), `PRIVACY.md` |
| Maintainer   | Dragos Catalin Vladulescu ([@dragoscv](https://github.com/dragoscv)), the only human contributor | `CONTRIBUTORS.md`, `GOVERNANCE.md`                                  |
| Contact      | dragoscv12@gmail.com                                                                             | `CONTRIBUTORS.md`, `PRIVACY.md`                                     |
| Build system | GitHub Actions, `.github/workflows/release.yml`, triggered by a `v*` tag                         | `.github/workflows/release.yml` (`on: push: tags: v*`)              |
| Versioning   | SemVer; released from annotated tags `vX.Y.Z`                                                    | `.github/workflows/release.yml`, `Cargo.toml` (`version = "1.6.0"`) |

### Artefacts that would be signed

- `Vitals_<version>_x64-setup.exe` and `Vitals_<version>_arm64-setup.exe` — the
  Windows NSIS installers (`apps/desktop/src-tauri/tauri.conf.json`,
  `bundle.targets`).
- `vitals-sensors.exe` and `vitals-watchdog.exe` — the elevated helpers the
  installer carries
  ([`docs/repository-security.md`](../repository-security.md) section 4).
- Optionally `vitals.exe` from the CLI zip `vitals-cli_<version>_x64.zip`
  ([`docs/distribution.md`](../distribution.md), "The command line").

### Reproducibility and provenance

Builds are produced by a public GitHub Actions workflow from a tagged commit, so
anyone can read exactly what produced a binary
([`docs/distribution.md`](../distribution.md), "Reproducible builds, publicly
verifiable"). Every artefact already ships a SHA-256 checksum in
`SHA256SUMS.txt`, an SBOM and a SLSA provenance attestation generated by
`actions/attest-build-provenance` (`.github/workflows/release.yml`;
[`docs/distribution.md`](../distribution.md), "Checksums and build
provenance"). The build is deterministic enough that the same tree, built
locally and on CI, differs by a few kilobytes — S26-41 measured a 1.6 KB
spread. Provenance proves _what source_ built a binary; a certificate proves
_who_ built it, which is the half Windows actually checks.

### Practices enforced, not promised

Each of these is a gate, so it is a fact about the build rather than a claim:

- Every action pinned to a full-length commit SHA
  ([`docs/repository-security.md`](../repository-security.md)).
- Licence and crate-source allowlists in `deny.toml`, checked by `cargo deny`
  ([`docs/repository-security.md`](../repository-security.md)).
- Contract-drift, bindings-drift and binary-identity gates in
  `scripts/verify.ps1`.
- Build legs never hold a signing key; the updater key is read in exactly one
  place, after the owner approves the `release` environment
  ([`docs/releasing.md`](../releasing.md)).

### The Foundation's stated requirements

[`docs/repository-security.md`](../repository-security.md) section 4 records
what the Foundation requires and that this project meets each:

- an OSI-approved licence — MIT, yes;
- builds from a public CI — yes, `.github/workflows/release.yml`;
- a code of conduct and a security policy — both in the repository
  (`CODE_OF_CONDUCT.md`, `SECURITY.md`);
- the signing request comes **from CI**, never a workstation — the release
  workflow only, on a `vX.Y.Z` tag.

## 4. Ready to paste

```text
Project: Vitals
Repository: https://github.com/dragoscv/vitals
Licence: MIT (OSI-approved, no commercial dual-licensing)
Maintainer: Dragos Catalin Vladulescu (@dragoscv), the only human contributor
Contact: dragoscv12@gmail.com
Website: https://vitals.dragoscatalin.ro
Build: GitHub Actions, .github/workflows/release.yml, on a vX.Y.Z tag
Artefacts: Vitals_<version>_x64-setup.exe and Vitals_<version>_arm64-setup.exe
  (NSIS installers), the vitals-sensors.exe and vitals-watchdog.exe they carry,
  and optionally vitals.exe from the CLI zip vitals-cli_<version>_x64.zip
Signing requested by: CI on a tag only, never a workstation
Legal name for the certificate: <OWNER>
```

One paragraph of description:

> Vitals is a free, open-source (MIT) system monitor and task manager for
> Windows 10 and 11, with companion apps for Android, Wear OS, Google TV, iOS
> and Samsung TVs. It shows a person what their computer is doing and why it is
> slow: processes with real names and icons, live processor, memory, graphics
> and network readings, drive health, temperatures, storage clean-up and a lag
> watchdog that names the program behind a frozen window. It is written in Rust
> (a Tauri 2 app with a React webview) and TypeScript, and tested in public CI.

### What signing would change for users

Today an unsigned installer makes Windows Defender SmartScreen show "Windows
protected your PC" on first run, and the elevation prompt names the product but
shows no publisher, because there is no Authenticode signature to name one
(`docs/TRACKER.md`, S26-40). Signing replaces that with a named publisher and,
once reputation is built, removes the warning — the same change a purchased
certificate would bring. It does not change what the app does, what it collects,
or how updates are verified: the updater's minisign signature is separate and
already in place ([`docs/distribution.md`](../distribution.md), "Update signing
is separate, and is already done").

## 5. The gap being fixed, measured

The row had to stop at the repository because whether the shipped binaries are
signed is a fact about the artefacts, not about the tree, and it said so rather
than inferring it (`docs/TRACKER.md`, S26-40). Both artefacts are published, so
the fact is now readable, and it was read and reproduced for this pack.

From `docs/TRACKER.md`, section "S26-40 continued — the unsigned claim is
measured off the published artefacts (2026-11-29)":

- `Vitals_1.6.0_x64-setup.exe`, 6124661 bytes, sha256
  `a0b9dc404e796e5313f691977f66766bb50305cd296513c009ba2926611b866f`, which is the
  line the published `SHA256SUMS.txt` carries for that file.
- `Get-AuthenticodeSignature` over it: `Status: NotSigned`, `Signer: (none)`.
- `vitals.exe` from the published `vitals-cli_1.6.0_x64.zip` (1826588 bytes):
  `NotSigned`, no signer, `ProductVersion 1.6.0`.

Reproduced against the published asset (2026-11-29):

- `Vitals_1.6.0_x64-setup.exe` downloaded from the v1.6.0 release:
  `6124661` bytes,
  sha256 `a0b9dc404e796e5313f691977f66766bb50305cd296513c009ba2926611b866f`,
  `Get-AuthenticodeSignature` → `Status: NotSigned`, `Signer: (none)`.

The row stays `blocked`, on the same two routes and no others: a commercial OV
or EV certificate, or a SignPath Foundation signature. Neither is obtainable
from this repository, which is what `blocked` has meant since it was written.

## 6. The fallback: a commercial OV/EV certificate

If the Foundation application is not accepted, the other route is to buy a
certificate. [`docs/distribution.md`](../distribution.md) tabulates the options
and what each removes; [`docs/signing.md`](../signing.md) section 5 records the
decision.

| Route                   | Cost/year | Removes SmartScreen                            | Key custody                  |
| ----------------------- | --------- | ---------------------------------------------- | ---------------------------- |
| SignPath Foundation     | None      | Reputation-based; needs an established project | SignPath's HSM; we hold none |
| OV certificate          | ~€250–600 | Reputation-based                               | Ours, in a certified HSM     |
| EV certificate          | ~€250–600 | Reputation-based (same as OV since 2024)       | Ours, in a certified HSM     |
| Self-signed certificate | Free      | **No** — worse; it looks like forgery          | Ours                         |

What each buys: the Foundation route costs nothing and its key never leaves
SignPath's HSM, at the price of a review, no published SLA, and a manual
approval for every release. A purchased **OV** certificate is sufficient —
reputation is what clears the warning, and since 2024 an **EV** certificate
builds that reputation the same way, so EV's extra cost buys a verified
legal-entity subject rather than a faster removal
([`docs/distribution.md`](../distribution.md)). Either purchased route requires
the subscriber key to live in a FIPS 140-2 Level 2 (or Common Criteria EAL 4+)
Hardware Crypto Module, so it would be a certified token or a cloud HSM driven
through `bundle.windows.signCommand` rather than `certificateThumbprint`
([`docs/signing.md`](../signing.md) section 5). A self-signed certificate is not
a route: an untrusted chain is indistinguishable from a tampered binary
(`docs/TRACKER.md`, S26-40).

## 7. What happens once accepted

The Foundation issues an organisation id, a project slug and an API token. The
integration is confined to the `publish` job of `.github/workflows/release.yml`,
in this order ([`docs/signing.md`](../signing.md) section 4):

1. Add `signpath/github-action-submit-signing-request` to the repository's
   allowed-actions list by full path, pinned to a SHA
   ([`docs/repository-security.md`](../repository-security.md)).
2. Sign after the installers are assembled and **before** the stable download
   names and the checksums are written, because Authenticode changes the bytes
   and `SHA256SUMS.txt` must describe what a user downloads.
3. Sign **before** the updater's minisign signature, which covers the final
   bytes.
4. Nothing else moves: the build legs stay unsigned and key-free; the signing
   step runs only after the owner approves the `release` environment.

## Unverified

- The cost and reputation figures for a purchased certificate come from
  [`docs/distribution.md`](../distribution.md), not a vendor page read for this
  pack.
- The Foundation's own form could not be read, so any field it asks for beyond
  those above is UNVERIFIED; the requirements listed in section 3 are quoted
  from [`docs/repository-security.md`](../repository-security.md) section 4.

## 7. Submitting the application (2026-12-04)

The Foundation takes applications at <https://signpath.org/apply> ("Apply for
Free Code Signing"), an embedded form. It asks for the project's repository URL,
its download-page URL and a description, all in section 4 above and, for
convenience, the repository is `https://github.com/dragoscv/vitals` and the
download page is `https://vitals.dragoscatalin.ro/download/`.

Two things a reviewer checks are already true here: `LICENSE` at the repository
root, and a README that says what the product is and where it downloads. The
form also expects the download page to reference SignPath; this repository's
security notice already says signing is being set up. The application is made
under the project's own SignPath account, with two-factor authentication
enabled, so it is the owner's to submit — this repository cannot submit it.

**After approval** the Foundation requires a **code signing policy** on the
project's home page, with the term "Code signing policy" also referenced from
the download and release pages, containing this exact sentence:

> Free code signing provided by SignPath.io, certificate by SignPath Foundation

together with the signing team's roles (committers/reviewers and approvers) and
a link to the privacy policy, and the SignPath GitHub App installed with those
roles defined. That is a follow-up slice; `.github/workflows/release.yml` does
not change until a policy exists, because the Windows leg signs only when
`WINDOWS_CERTIFICATE` is present (section 2).
