# Trader status under the EU Digital Services Act

Tracker: **S30-02**. This is an owner step in App Store Connect, not a code change.

## Why it is a release blocker, not paperwork

Apple requires an App Store Connect account to declare whether it is a **trader**
under the EU Digital Services Act. Until that declaration is saved, the account's
apps are **not shown in the European Union**. They are not withdrawn or rejected —
they are simply absent, and nothing in the build, the listing or the review
mentions it.

Measured on 2026-12-03 with the public iTunes lookup (no credentials, so it can be
re-run at any time), app id `6827931747`:

| Storefront                 | `resultCount` |
| -------------------------- | ------------- |
| US, GB, CH                 | 1             |
| RO, DE, FR, IT, ES, PL, NL | 0             |

The same built version, the same live review — visible in one market and invisible
in the other. The only difference is the trader declaration.

## Where it is entered

App Store Connect → **Business** → **Trader status**. It is an **account-level**
declaration, so it applies to every app of the account at once, not to Vitals alone.

## What Apple asks for

The trader's legal identity, which is why only the owner can supply it:

- the **legal name** of the trader (the person or company that sells, which for a
  sole trader is the owner's own name);
- the **address**;
- a **phone number** and an **email address**;
- whether the account is a **trader** in the DSA's sense at all.

Because this account sells, the contact details it declares are the ones consumers
see. Treat the fields as public before saving them.

## What happens after it is saved

- The declaration applies to every app of the account; the EU storefronts become
  available as soon as Apple processes it.
- The app then appears in the EU storefronts that are enabled in the app's
  availability (the app is already enabled per territory — the declaration is the
  missing part, not the availability).

## The workaround that is NOT a substitute

A dev-signed build can be put on a device without the store — `apps/ios/scripts/build.sh
devipa` on `vmui-mac`, then the iPhone bridge's `install_app`. That proves the app
runs; it does **not** make it purchasable in the EU, so it does not move S30-02.

## Authority

- Apple's own account declaration is the source of truth for the wording; read it
  in the console before filling it in.
- The measurement above is reproducible with
  `node .copilot-tmp/check-storefronts.mjs 6827931747 us,gb,ch,ro,de,fr,it,es,pl,nl`
  (or any `https://itunes.apple.com/lookup?id=6827931747&country=<cc>` call).

## Current state (2026-12-04, read from the console)

The declaration is not merely absent — it exists and was **Rejected**. In App
Store Connect → **Business** → **Compliance**, the row reads
`Digital Services Act | 27 Countries or Regions | Nov 10, 2026 | Rejected`,
and the banner above it says "To make your content available on the App Store in
the European Union (EU), you need to let us know whether or not you are a
trader", with a **Complete Compliance Requirements** button. That button opens a
**Digital Services Act Compliance** dialog with two choices — "I'm a trader under
the DSA" (the account holds an active Paid Apps Agreement, so this is the true
one) or "I'm not a trader under the DSA or I don't plan to distribute in the EU"
— and, for the trader route, the address, phone and email that are posted on the
product page. The owner opens the Digital Services Act row on the same page to
read why the 2026-11-10 submission was returned, corrects it, and saves. Nothing
here is a code change and no agent may make a legal declaration.
