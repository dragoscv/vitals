# The prerequisite manifesto

**Status: proposed — 2026-11-29.**

A program that Vitals can find and install publishes a small JSON document that
describes itself: where it lives on the machine, and how to install it. A consumer
reads that document instead of carrying its own copy of the answer per
application. The reference reader is
`apps/desktop/src/settings/apps/manifest.ts`; the catalogue it refines is
`apps/desktop/src/settings/apps/catalogue.ts`.

This document is normative. **MUST**, **MUST NOT**, **SHOULD** and **MAY** carry
their RFC 2119 meaning, and refer to the _consumer_ — the program reading another
program's manifesto.

## Where the document lives

- Over HTTPS at the origin's well-known path:

  ```
  https://<host>/.well-known/prerequisite.json
  ```

- Byte for byte the same document on disk beside the program, so a consumer with
  no network can still read it.

A well-known path is rooted at the origin, so it is the only location. A document
fetched from any other path, over any other scheme, is not this contract. A
consumer **MUST NOT** fetch over anything but HTTPS: a plain-`http` address can be
rewritten by anything on the path — a proxy, a captive portal, another machine on
the LAN — and the scheme a user did not type **MUST NOT** be assumed.

## The document

```jsonc
{
  "schema": "vitals.prerequisite/1",
  "id": "vatra",
  "name": "Vatra",
  "publisher": "Dezux",
  "version": "1.4.2",
  "detection": [{ "kind": "registryName", "value": "Vatra" }],
  "install": { "kind": "notPublished" },
}
```

### Identity

| Field       | Required | Meaning                                                                                         |
| ----------- | -------- | ----------------------------------------------------------------------------------------------- |
| `schema`    | yes      | The contract the document was written to. This version is `vitals.prerequisite/1`.              |
| `id`        | yes      | A stable, machine-readable id, unique among the programs on a machine. The consumer keys on it. |
| `name`      | yes      | The display name a person recognises.                                                           |
| `publisher` | yes      | The entity that publishes the program.                                                          |
| `version`   | yes      | The program's own version, free-form.                                                           |
| `brand`     | no       | The brand a user sees, present only when it differs from `id`.                                  |

### Detection — required

An ordered list of detection entries. Each entry carries a `kind` and the fields
that kind needs. The list **MAY** be empty.

| `kind`              | Fields  | Meaning                                                                                          |
| ------------------- | ------- | ------------------------------------------------------------------------------------------------ |
| `registryName`      | `value` | A case-insensitive substring of a registry display name.                                         |
| `registryPublisher` | `value` | A case-insensitive substring of a registry publisher.                                            |
| `path`              | `path`  | A file that exists when the program is installed: absolute, or `~/`-relative to the user's home. |
| `port`              | `port`  | A loopback TCP port that answers only while the program is running: an integer, 1–65535.         |

Detection kinds are an **open** set. A consumer **MUST** ignore an entry whose
`kind` it does not know, and **MUST NOT** map it onto a kind it does: detection is
a union of independent probes, so dropping one leaves the others and the entry is
still usable.

### Installation — required

| Shape                                        | Meaning                                                                            |
| -------------------------------------------- | ---------------------------------------------------------------------------------- |
| `{ "kind": "winget", "packageId": "…" }`     | A Windows Package Manager id, with no whitespace.                                  |
| `{ "kind": "download", "url": "https://…" }` | An HTTPS download page. A consumer **MUST NOT** present it as a one-click install. |
| `{ "kind": "notPublished" }`                 | Explicitly none.                                                                   |

The install kind is a **closed** set. An install kind the consumer does not know
is a document error: it **MUST** refuse the document rather than present an
install it cannot perform or claim the program is unpublished. "We do not know
how" is a different fact from "there is no way".

### Connection — optional

| Field              | Meaning                                                                                                        |
| ------------------ | -------------------------------------------------------------------------------------------------------------- |
| `link.kind`        | What the program can be connected as: `codwenDeviceFlow` or `vatraPair`. An unknown value **MUST** be ignored. |
| `link.approvalUrl` | An HTTPS page a consumer **MAY** open for the user to approve a link.                                          |

## Rules a consumer must follow

1. **Unknown fields are ignored, never fatal.** A field this version does not
   define is additive information; a consumer **MUST** pass over it in silence.
2. **A version mismatch is refused.** If `schema` is not the version the consumer
   understands, it **MUST** refuse the document. The shared fields of a future
   version cannot be assumed to mean what they meant here, so there is nothing
   safe to read across the boundary.
3. **Only a wrong value of a known field is an error.** A key the consumer does
   not know is ignored (rule 1); a known key whose value is the wrong type, the
   wrong range, or outside the closed set of an exclusive choice **MUST** be
   treated as a broken document.
4. **The document is data, not code.** A consumer **MUST NOT** execute a command,
   script or expression taken from the document, under any field name.
5. **A URL is shown, not followed blindly.** Before opening any URL from the
   document — `install.url`, `link.approvalUrl` — the consumer **MUST** show the
   user the host it is about to contact.
6. **HTTPS only.** Every URL in the document and the fetch of the document itself
   **MUST** be HTTPS. A consumer **MUST NOT** downgrade.

## How Vitals applies a manifesto

Vitals merges an accepted manifesto into its catalogue purely (a new array; the
catalogue it was handed is not changed). The direction is stated so it is not a
judgement call later:

- **Detection and connection: the manifesto wins.** The program describes itself
  better than Vitals' copy does.
- **Install: the manifesto wins, except it never removes a working `winget` id.**
  An out-of-date package id still installs the program; replacing it with a
  download page or with `notPublished` turns a working button into a dead one —
  the more expensive mistake.
- **Id and group stay the catalogue's.** Where an entry is filed in the panel is
  Vitals' decision, not the program's.

## Worked example — Vatra

The description Vatra publishes: the registry names and publisher the catalogue
already matches, no package id yet, and the pairing flow it supports. The second
registry name is the older executable name, kept because a rename that has not
reached every installer should not make the program look uninstalled.

```jsonc
{
  "schema": "vitals.prerequisite/1",
  "id": "vatra",
  "name": "Vatra",
  "publisher": "Dezux",
  "version": "1.4.2",
  "detection": [
    { "kind": "registryName", "value": "Vatra" },
    { "kind": "registryName", "value": "Vatra" },
    { "kind": "registryPublisher", "value": "Dezux" },
  ],
  "install": { "kind": "notPublished" },
  "link": { "kind": "vatraPair", "approvalUrl": "https://vatra.example/pair" },
}
```

## Worked example — a program with only a package id

7-Zip needs nothing but the one thing Vitals acts on: the id `winget install`
takes. Its detection is a single registry-name substring, and it declares no
connection.

```jsonc
{
  "schema": "vitals.prerequisite/1",
  "id": "sevenzip",
  "name": "7-Zip",
  "publisher": "Igor Pavlov",
  "version": "26.06",
  "detection": [{ "kind": "registryName", "value": "7-Zip" }],
  "install": { "kind": "winget", "packageId": "7zip.7zip" },
}
```
