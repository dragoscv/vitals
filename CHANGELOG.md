# Changelog

All notable changes to Vitals are recorded here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.8.0] - 2026-12-07

### Added

- Fan control gained its foundation without gaining a way to do harm. The
  privileged helper is no longer a stub: it runs a service entry point, a
  named pipe, a frame codec with a hard size limit, a protocol that validates
  before anything is acted on, and a client the app can call. Beside it sits a
  planner that knows what a fan write _would_ be for the Super-IO families
  whose encoding is actually known, refuses rather than guesses anywhere else,
  and can put back the value it found. Nothing writes to a fan yet, on
  purpose: a wrong register here is not a crash but a fan that stops turning,
  so the plan is complete and tested while the act stays unbuilt until it can
  be validated on the board it would run on.

- Fans can be driven by readings from outside the machine. A room thermometer
  reaching Vitals over the network is listed with its age and its source, and a
  reading that has stopped — or a value that was never there — is treated as
  unknown rather than as a zero, so an automation on a dead sensor holds still
  instead of driving the fans. A profile may be drawn against the _rise above the
  room_ rather than against absolute temperature, which is what a liquid cooler
  actually responds to: in a cooler room the fan slows down with it, because the
  same 60 °C means something different in an 18 °C room and a 30 °C one.
  Scenarios link a reading to a profile, with a margin so a room sitting on the
  threshold cannot set and reset the fans all evening, an optional schedule, and
  a rule that a scenario may only apply a profile you have accepted. Every
  refusal is named on the page. Nothing writes to a fan yet: the apply control is
  disabled and says why. The Thermals page also reports, from what it has
  measured, whether more fan speed was buying any temperature at all.

- Vitals can read a room sensor back from an MQTT broker — the same broker it
  may already publish to — so the readings those fans are driven by no longer
  need another copy of Vitals on the network. It is its own switch, off by
  default and independent of publishing, and each reading is named with the
  topic it comes from and the unit it carries; a reading whose unit cannot be
  interpreted is refused rather than guessed at. A message that carries no
  number — a status word, a key that is not there, `NaN` — produces nothing at
  all rather than a zero, so a sensor that has stopped is never mistaken for a
  room at 0 °C. It subscribes again on every reconnect, since a broker forgets
  the subscriptions when the link drops, and it uses its own client id so it
  can never evict the publisher Home Assistant is watching. A message read here
  can only ever lead to a fan profile you have already accepted.

- The iPhone widget can be aimed at a machine and led by a reading of its own.
  App Store review rejected 1.3.0 under guideline 4.4 — "there are insufficient
  features or functionality in your widgets" — and the widget was one fixed view
  of the headline PC's processor and memory. It is a configurable widget now:
  the machine comes from the pairing's own list, the reading it leads with is
  one of six (processor, memory, disk, network, temperature, alerts), the large
  family adds programs, disk space and how long the PC has been up, and the
  accessory families put it on the Lock Screen. The snapshot the app publishes
  carries the disk, network, process-count and uptime fields those views read.
  A CI gate (`VitalsWidgetTests`, on the Apple job) asserts the six readings
  with their raw values and the large plus accessory families, so the
  configurability the review asked for cannot be removed without a red build.

### Fixed

- `vitals serve` no longer prints a pairing URL for a page it does not have.
  Its start-up notes carried the desktop's `http://<ip>:<port>/mobile.html#t=…`
  link, and a browser that followed one got `404 no web app is bundled with
this server` — the CLI embeds no web assets, only the desktop does. The notes
  now give the address a device pairs against and say plainly that the mobile
  page ships with the app, and `--json` reports `address` instead of a `url`
  that could never resolve (measured on a phone, 2026-11-29).

### Security

- `cross-spawn` is held on the fixed 7.1.x line rather than the vulnerable
  7.0.x the lockfile had resolved it to (GHSA-ghv9-86vm-4v8m, critical: command
  injection on Windows when spawning a batch file). It arrives transitively and
  this application spawns processes on Windows, so the vulnerable range was not
  something to wait out. The pin is bounded above at 8 so the fix does not drag
  in an unreviewed major version of a dependency nobody here chose directly;
  the constraint lives in `pnpm-workspace.yaml` beside the other advisory pins,
  with the reason beside it.

- Three Dependabot advisories in the lockfile are cleared by moving four direct
  dependencies rather than by adding overrides, because each fix is now inside a
  version the dependant itself asks for. `minimatch` (>= 7.0.0 and < 11.0.1,
  denial of service through glob-part amplification) reached us through ESLint's
  `@eslint/config-array`, `@typescript-eslint/typescript-estree` and `rimraf`'s
  `glob`, so `eslint` 10.11.0 → 10.16.0, `typescript-eslint` 8.71.0 → 8.74.0 and
  `rimraf` 6.1.3 → 6.1.4 move every one of those paths onto `minimatch` ^11,
  and one `minimatch@11.0.9` remains in the tree. Both `@vitest/mocker`
  advisories (code injection through an unauthenticated manual mock, and a
  Windows backslash traversal bypassing the mock redirect allowlist) are fixed
  by `vitest` and `@vitest/coverage-v8` 5.0.2 → 5.1.2. Every one of the three
  was reachable only from a development or build-time path; nothing Vitals ships
  contained them.

## [1.7.0] — 2026-11-30

### Added

- Fan headers can be named, and each one told which temperature it follows, so a
  curve speaks about `System 4 Pump` rather than `Fan 6`. The pair is stored by
  header name, because the order the board reports headers in is the driver's
  business and a header that moved must not inherit the label of the one that
  used to be there.
- The Thermals page measures what each fan actually does while the machine is
  being used: the range it works in, the band of temperatures it was seen at and
  how often it moves — counters rather than a series, so the file stays a few
  hundred bytes however long the machine runs. Three things it refuses to count:
  a gap longer than five seconds is the app not watching, a difference inside a
  deadband is tachometer jitter, and a header the frame does not carry is
  skipped rather than recorded as stopped.
- Fan profiles: a named curve per header, proposed from those measurements,
  shown with the numbers it was argued from, and accepted before anything could
  be applied. A header marked as a pump is held at a floor whatever its curve
  says, a header whose temperature is unknown decides nothing rather than
  guessing, and changing a profile after accepting it invalidates the consent.
  Profiles export and import as text. Applying is not yet wired to the hardware,
  and the page says so rather than offering a control that throws.
- A stop-the-fleet button on the AI agents page, over a count of the chats that
  are actually working rather than only the ones agentq happens to know about.
- Overlay panels: several readings in one panel, a name and a colour per panel,
  one panel's look applied to every panel of its kind, magnetic alignment
  between panels, hide and show, export and import of the arrangement, and a
  right-click menu on the panel itself.

## [1.6.0] — 2026-11-28

The first release to carry the changes below. A 1.5.1 tag was cut on
2026-11-28 and cancelled before anything was published, so nothing ever shipped
under that number; its fixes are here, and every surface that names the version
moved with them.

### Changed

- The Windows installer installs per-user by default, into
  `%LOCALAPPDATA%\Programs\Vitals`, and never raises a UAC prompt. The app's
  data still lives in `%LOCALAPPDATA%\Vitals`.

### Fixed

- The brand mark and the version block now reach **every** Windows binary Vitals
  ships. `vitals-cli.exe`, `vitals-sensors.exe` and `vitals-watchdog.exe` were
  linked without a resource compiler, so Windows drew them with its own generic
  icon and their Properties dialog carried no product, publisher, version or
  copyright at all. The visible half of that is the Windows Firewall prompt,
  which asked whether to allow a program with a blank icon and an empty
  publisher. `vitals-desktop.exe` was never affected — `tauri-build` compiles a
  resource for it — and the same resource is now compiled for the other three,
  from the same product name, publisher, copyright and icon, out of one script
  per crate. `scripts/check-drift.ps1` fails if those strings stop matching
  `tauri.conf.json`, or if the three scripts drift apart.

- The version named in the documentation now follows the build. The three sample
  transcripts in `docs/api/README.md` and the "current release" sentence on the
  website's terms pages, in both languages, are written by hand and no release
  step moved them — so they named 1.5.0, and before that versions from three
  releases earlier. `scripts/release-doctor.mjs` reads all four back and reports
  a stale one before a tag is pushed rather than after.

- The identity gate no longer asks for an icon reference a caller has already
  said it cannot use. `packaging/msix/build-and-upload.ps1` and the post-publish
  readback job both pass `-SkipIcon` — the first because its Store package holds
  an x64 and an ARM64 binary and one host cannot draw the second one's mark, the
  second because the reference is not itself a published file — and the gate
  resolved the reference anyway, then failed them for not supplying it, so the
  Store route stopped before it uploaded anything. Nothing a user sees changed:
  what changed is that `-SkipIcon` drops the reference together with the
  comparison, and a release that reads its own artefacts back no longer trips on
  the half it was told not to check.

- The benchmark suite no longer reports a red gate because a machine was busy.
  `vitals-bench`'s throughput test timed one 200 000-iteration window and one
  2 000 000-iteration window, once each, and asked the second to be at least
  twice the first — but the smaller window takes about 2 ms, well under the
  15.6 ms quantum Windows schedules on, so a single descheduling inside it
  measured the scheduler instead of the loop. On a two-core CI runner that read
  as "the loop is not running" on a loop that was running, and it stopped the
  release at its verify step. The test now times each side five times and keeps
  the shortest, after a warm-up, and its failure message reports both minima at
  their best of five, so the number it prints is the number it judged. Five
  samples were enough to discard a stall of one quantum in the first sample and
  not enough to hide a loop that really did stop working — both directions are
  measured, not assumed.

- The widget's panel was too transparent to read a number against a bright
  desktop. At 0.55 opacity a muted reading measured 1.64:1 over white and the
  default text 3.51:1, both under the 4.5:1 a body of text needs; the glass is
  now 0.84, which clears it in the same measurement rather than by eye.

- A ring widget with no percentage to fill drew nothing at all. An unmeasured
  reading is `null` and never `0`, and the ring had no path for that state: the
  ring is now drawn empty with the reading printed inside it.

### Added

- **Tracking** — one page for every plan on the machine, read from the index
  `agentq`'s `tools/tracker-lint.mjs --scan` writes after reading each
  repository's own tracker. Repositories, their trackers and their rows, with
  the per-status tallies and the drift findings the scanner recorded, so a
  question that used to mean opening eight repositories is answered in one
  place. It is a **view and nothing else**: it holds no second copy of any
  tracker, writes to nothing, and cannot mark a row — the file each repository
  owns stays the source of truth, and the page says which scan it is drawing
  and how long ago it ran. A machine with no scan yet is told the command that
  produces one rather than shown an empty list, and a status the scanner could
  not map onto the canonical vocabulary is displayed as the raw token it found
  instead of being quietly dropped. The page is honest about where it is
  running too: read from a local scan it says local-only, and the header turns
  to the Codwen account only for the fact that one is stored, which is the same
  read the Cloud tab already makes.

- **A release reads back what it shipped, not what it built.**
  `scripts/check-binary-identity.ps1` reads the mark, the product, the publisher
  and the version out of a finished artefact — an installer, a CLI zip, an MSIX
  — and the new `readback` job in `.github/workflows/release.yml` downloads the
  published Windows assets from the release itself and checks those. No hash is
  pinned: the reference is a binary built in the same run, because the bytes of
  an icon inside a binary are not the bytes of the `.ico` it was drawn from.
  The Store route runs the same script before it uploads a package.

- **A widget can be a window of its own, and can watch another machine.** Each
  widget is pinned as its own small always-on-top window — a ring or a card —
  which remembers where it was left. A widget asked for a reading from a remote
  machine does not read the settings file: it asks the main window over an event
  channel, and the widget window carries only the permissions a widget needs, so
  a pinned reading is not a way into everything else.

- The command line can manage them: `vitals widget list|add|remove`, over the
  same protocol the other clients speak. A widget request an older build does
  not model is refused as `UNSUPPORTED` with its own exit code rather than
  ignored, so a script cannot mistake "I did not understand that" for "done".

- The thermal widget shows the fastest fan and the package power draw on a
  machine that reports them, named as the vendor's own tool names them. A
  machine with no tachometer and no power sensor shows a dash, never a zero.

- The widget window follows the accent colour chosen in the app, and every
  string it can display exists in both languages, so a widget is not the one
  surface left in English on a Romanian machine.

- The website documents widgets and the command line in English and Romanian,
  and `docs/research/windows-widgets-sparse-package-2026-11-28.md` records why
  the Windows 11 board widget cannot carry this: a sparse package is the only
  route the Store allows for a third-party board widget, its skeleton is in
  `packaging/msix/sparse/`, and nothing in the build path uses it until the
  package is signed and registered on a real machine.

## [1.5.0] — 2026-11-27

### Added

- AI page → **Projects**: the Codwen projects pane, built against the contract
  the platform has specified but does not serve yet. It is a read-client and
  nothing more — it keeps no second list, invents no endpoint and persists
  nothing. Whether a Codwen account is stored is the real read the Cloud tab
  already makes; the project list itself is a fixture, and **only in a
  development build**. A packaged build with an account signed in says the
  projects could not be read rather than showing invented ones, which is also
  what a signed-out one says, in its own words. Projects are listed
  worst-first, each with what is wrong and since when, and a reading that was
  never measured is a dash — a zero there would read as healthy. Beside them
  sits the devcloud half this window can already prove: how many cloud runs
  went out in the window, and which workspaces are marked down, with the reason
  where one was recorded. The live half of a workspace — how long ago it
  reported, whether it is busy, what is queued for it — is read from agentq's
  own read-only status document, through a Rust command that runs it under the
  same ownership guards the agentq actions use; the webview spawns nothing, a
  figure the document did not carry is an em dash rather than a zero, and a
  read that failed is a sentence naming which failure it was. The tab itself is
  a development-build surface for now: a packaged build has no reader for the
  list, so the tab is absent rather than present and broken, and it returns in
  the commit that gives `projectsApi` a real source.

- **The Tizen lane is a script now, not a recipe**: `scripts/tizen-package.ps1`
  builds the widget, signs it, and refuses to hand back a package the Tizen CLI
  did not sign — a TV refuses an unsigned archive, and a hosted runner that
  cannot sign would otherwise produce one silently. It refuses to start at all
  without Tizen Studio and the signing profile, naming exactly what is missing,
  and it cross-checks the version `scripts/version.ps1` owns against the widget
  manifest. `-DryRun` prints the plan and runs on a machine without the SDK.

- **The tracker's own conventions are a gate**: `scripts/check-tracker.ps1`
  runs inside `scripts/verify.ps1` and fails when a `docs/tracker.csv` row
  loses a field, when an id is duplicated or names another slice's id, when an
  id referenced in `docs/TRACKER.md` has no row, when a slice has no section,
  or when a status leaves the vocabulary the file actually uses. Four rows were
  added by hand with nothing watching them; this is the gate that would have
  said so.

- **The command line grew the rest of the machine**: `vitals sensors` and
  `vitals history` read what the window reads, `vitals alerts` lists what the
  alert engine has raised, and `vitals completions` prints a completion script
  for the shell you name. `--source` chooses where the numbers come from —
  attach to a running app, or sample directly — and says which one happened on
  stderr, so `--json` stays parseable. `vitals top` prints one snapshot and
  exits 0 when stdout is not a terminal, because a pipe is not a place to draw
  an alternate screen. `vitals serve --json` prints the port, scope, token,
  pairing code and URL as one object before it starts serving, so a script that
  let the server generate a token can still learn it, and `--control` is
  refused: a headless server holds no pairing to grant it. A PID given to a
  process action is resolved to PID plus start time from a fresh sample, so a
  recycled PID is never hit. All of it is written down in `docs/cli.md`.

- **The window says when its numbers are old.** When the sampler's stream stops
  — a stalled sample, a machine that slept, a workspace that stopped answering —
  the shell puts a banner under the title bar saying how long ago the last
  reading was, and asks the backend for a keyframe instead of waiting for a
  delta that may never come. The phone shows the same age against the machine it
  is watching, and the TV dims what it cannot vouch for.

### Changed

- **A refusal is a sentence in your language, not a debug string.** The
  command-error kinds — denied, not found, unsupported, refused, internal — map
  to sentences in English and Romanian, and the raw text the backend sent stays
  available under **Details** rather than being replaced by a polite nothing. A
  refusal that names a setting is a stable key now rather than a Rust `{:?}`
  (the watchdog's "when to warn" was the last one), and the file dialog the
  watchdog asks for is named in the language the reader is using instead of a
  hard-coded `Audio`.

- **A reading that was never taken is a dash, everywhere.** The phone and the
  television printed a fabricated `0` for memory they could not read and for a
  status they did not have; both print a dash now, and the same rule holds in
  the storage, agents and benchmark windows. Zero is a measurement.

- **The phone says the pairing expired instead of retrying forever.** A `401`
  marks the pairing unauthorised and stops the retry loop, with a sentence and a
  way to pair again. A `403` is deliberately not treated as a dead key: a scope
  refusal is not a revoked credential.

- **`PID` is translated, and the phone's active tab is readable.** The diagnosis
  dialog and the phone's process list printed a hard-coded English `PID`; both
  read `process.pid`. The mobile active tab uses the readable accent rather than
  the fill accent, which measured 4.08:1 on the subtle background in the light
  theme, below the 4.5:1 a small label needs — and the accessibility scan's
  allowance for it is gone, so putting it back fails a test rather than passing
  quietly.

### Fixed

- **An unmeasured sampling schedule is nothing, not a crash** — a machine that
  reports no supported interval left the schedule blank and the settings restore
  step dereferenced it.

- **The AI page's cloud-status refresh survives a re-render.** It is a property
  holding a function, so the effect no longer restarts on every render and
  cannot drop an in-flight read.

- **A blank screen is not an error message.** The phone, the TV and the HUD each
  mount their own error boundary, so a component that throws shows a sentence
  and a way to retry instead of leaving an empty surface. Each is a local copy,
  because those roots are fenced off from the shell: the HUD is a 220×96 overlay
  and has no business carrying the window's bundle.

### Security

- **A half-sent request cannot hold a connection open.** The LAN server wraps
  every accepted socket in a five-second request-head deadline, because axum 0.8
  exposes no header-read timeout and a slowloris is what one is for. An accept
  error backs off and keeps accepting rather than ending the server.

- **Redaction covers the places a credential actually hides**: the userinfo of a
  URL (`scheme://user:pass@host` becomes `scheme://[redacted]@host`, which a git
  remote or a webhook carries), `pwd`, `cookie`, `credential` and `session`
  values, and a recognised key prefix with no label at all. Home directories are
  still replaced by `~`.

- **Two RustSec advisories left the dependency list before it shipped**: `cookie`
  0.18.3 (RUSTSEC-2026-0594, published 2026-11-23) and `url` 2.5.9
  (RUSTSEC-2026-0592, 2026-11-20), plus the `form_urlencoded` that follows
  `url`. Both crates are transitive — neither is named in any manifest or in
  `crates/` or `apps/` — so no code path here reaches either one, but a
  dependency list is a claim about what is installed, and "the advisory is not
  reachable" is an argument a reader can only take on trust. Bumping it in the
  release that would otherwise have carried the versions is the end of the
  argument. `scripts/third-party-notices.ps1` was regenerated with them, which
  is why its crate count moved.

## [1.4.0] — 2026-11-25

### Added

- AI page → **Actions**: run agentq from the window instead of a terminal.
  Clear a frozen or blocked resource, remove a stale ticket, raise one that has
  waited too long, add a temporary slot, queue a command, commit explicit
  paths, land a branch, leave a note, release a worktree, stop a background job
  — plus what the machine says is worth doing first, read from the live state.
  Every action shows the exact command it will run before it runs it, and the
  ones that change another agent's work say so and ask once more. The tab, and
  its place in the sidebar, appear only when agentq is installed on the
  computer.

- AI page → **Resources**: what each installed AI tool is costing the machine —
  the processes it is running, the processor and memory it holds, the disk and
  network it moves and the graphics memory it uses where the driver reports it.
  The same section sits on the Overview. Each process is credited to a tool by
  what the tool itself recorded — agentq by its own job files, a client by the
  process and shell it wrote down — and never by its executable name alone. A
  process is counted once, under the nearest tool that claims it, and a tool
  with nothing running gets no row. Shared runtimes are left alone on purpose:
  `node.exe` runs most npm commands and every build script on the machine, so
  blaming it for an agent would put everything compiling on that agent's bill.
  A reading any contributor cannot report stays a dash, not a partial sum.

- AI page → **Resources**: the agentq figure is broken down into what agentq is
  actually doing — a row per queue ticket it holds, release run or background
  job, in progress, with the kind of work (build, test, commit, push, land,
  install, deploy, job), how long it has been running, its processes, processor
  and memory, its repository and the session that asked for it, and the purpose
  or command agentq recorded. The rows are measured from the same process table
  as the figure above them, so they always add up to it exactly, and a row
  appears only while that work owns a process. A command nobody recorded with
  agentq stays with whoever started it. The kind is the one agentq wrote down —
  the resource a held ticket names, or the command it ran — and never a guess
  from prose: a release run is a deploy and a job is a job, so a job whose script
  happens to be called `land-when-unfrozen.ps1` is not reported as a land.

### Changed

- **The product is now called Codwen.** It was Kodwen, and codai before that,
  and the name this app shows had fallen a rename behind. The AI agents page
  signs in at `auth.codwen.com` and reads sessions from `ai.codwen.com`; every
  string, both locales, the store listings, the site and the phone, watch and
  TV apps follow the same name. Three things deliberately did not move, because
  they are issued by the service rather than chosen here: the OIDC client id
  `codai-cli`, the `codai_`/`kodwen_` key prefixes a minted key carries, and
  the `x-codai-client` request header. A key saved by an earlier version is
  moved to the new credential name the first time it is used, and the session
  contract still decodes the two earlier spellings of the client, so an older
  phone or a stored frame reads as Codwen rather than as an unknown tool.

### Fixed

- Processes: clicking a column header sorts again. The freeze that keeps rows
  from jumping under your pointer was also swallowing the click that asked for
  the sort — the pointer can only be over the table at the moment a header is
  clicked — so the request was ignored. A column or a direction change now
  outranks the freeze, and the order you asked for arrives at once.
- Processes: a row you expand arrives in a stable order instead of the order
  the feed happened to deliver it. A new child is placed by its display name in
  the language you are using, then by its identifier, so the same list looks
  the same every time.
- Processes: a search with a trailing space matches. A query of `foo ` no
  longer reports nothing while `foo` finds it.
- Processes: **End task** is a toolbar button as well as a right-click item,
  disabled until you select a row, and it reaches the same confirmation the
  menu does. Where the machine cannot end another account's process it stays
  disabled and says why.

## [1.3.1] — 2026-11-20

### Added

- Settings → Remote access → MQTT: publish the readings Vitals measures to a
  broker of your own, with Home Assistant discovery, from a screen instead of a
  command-line flag. Off until you turn it on, and the address has to be an
  `mqtt://` or `mqtts://` URL with a host — a username and password smuggled
  into the address are refused, because the address is written to the settings
  file and a password is not. The password goes to your operating system's
  secret store, and the uninstaller removes it. What is published is the
  readings (processor, memory, temperature, battery, and how many alerts are
  active) — not the process list, and not which programs you run.

### Fixed

- Home Assistant created no entity at all from the MQTT integration. Each
  announcement carried its availability topic inside the device block, and
  Home Assistant checks that block against a schema with no place for it, so
  it discarded the whole announcement and logged `not a valid option at
'device.availability_topic'`. The reading topics Vitals published were
  correct and the broker kept them; there was simply nothing on the other end
  to receive them. Availability now travels on the entity, where Home
  Assistant expects it. Every 1.3.0 desktop build — Windows and the macOS
  download — carries the old payload. The phone and watch apps never publish
  MQTT themselves, so they are unaffected.

- A reading the hardware cannot report no longer arrives as a zero. The
  computer's processor count, thread count and disk activity, the graphics
  memory and temperature of a card whose driver does not answer, a desktop's
  battery, a disconnected adapter's counters — each was a plausible-looking
  `0` on at least one surface, and a zero is not an absence: it is a
  measurement, and it poisons every average drawn from it. They now stay
  absent all the way out — the em dash in the app, no series in Prometheus
  (which has `absent()` for exactly this), no entity attribute in Home
  Assistant, no point in the history chart — on all five clients, including
  the phone and the watch.

- Android: the phone build no longer requires Wi-Fi or a camera, and the TV
  build no longer declares a camera it does not use. Android marks a hardware
  feature required when a permission implies it (`ACCESS_WIFI_STATE` →
  `android.hardware.wifi`, `CAMERA` → `android.hardware.camera`) unless the
  manifest says otherwise, and Play then hides the app from every device that
  lacks it — Ethernet-only phones and tablets, camera-less Chromebooks and
  Android XR. Both are declared optional now, so the next bundle is offered to
  those users. The 1.3.0 build already in review was made from the old
  manifest and keeps the restriction.

## [1.3.0] — 2026-11-17

### Added

- AI page: a session now shows what it actually used — input, output, cached
  and reasoning tokens, the number of requests, the output speed in tokens per
  second, the time to the first token and the cost — wherever the client
  records them. Copilot CLI sessions stop reading as an em dash; VS Code
  Copilot Chat sessions say the client records no usage instead. The Insights
  tab gains the same numbers as a page total (ADR 0043).

- Alerts you write yourself: pick a reading (CPU, CPU temperature, memory, disk
  activity, battery, dropped packets), a side of a threshold and how long it
  has to hold, and Vitals watches it. The window and the cooldown are per
  rule, so "CPU above 90% for 30 seconds" means that at every sampling rate.
- Alert destinations: a webhook, an ntfy topic, a Discord webhook or a Home
  Assistant instance, each alert routed to the ones you choose, with a Test
  button per destination. A webhook is signed with HMAC so your endpoint can
  verify the sender. Nothing is sent until you add an address.
- "Is it my PC, my router or my internet?" — a probe in the diagnosis dialog,
  on a button, that sends four echo requests to the router and to two public
  addresses and says which of the three is at fault. Also available to a paired
  phone over the LAN (`GET /api/v1/connectivity`) so the answer is on the phone
  too.
- A service that was running and stopped is now an alert, and one you stopped
  yourself in Vitals is not.
- The watchdog checks GitHub once a day and says so when a newer Vitals exists,
  which covers the machine where the app itself is not running. It only looks:
  nothing is downloaded and nothing is installed from there.
- The tray icon can carry a reading — CPU, CPU temperature, memory or network
  traffic — instead of the plain mark. Off by default, and free when off: no
  value is computed and no bitmap drawn.

- Health: connect Vitals to your vmui account and see your own health and
  nutrition summary on the desktop, iPhone and Android. Held in memory only,
  never written to disk; the page stays hidden until you connect.
- Apple Watch: a companion inside the iPhone app shows the PC you are
  watching on your wrist, fed by the phone.
- Mac App Store edition ("Vitals Monitor"): sandboxed and built without the
  self-updater, so updates come from the App Store. It cannot see other
  apps' processes or the temperature sensors, and says so.

### Changed

- The controls that only exist on Windows are hidden elsewhere rather than
  shown and failing: the navigation, the command palette, the process menu and
  the Settings rows all ask the backend what this machine can do.
- Dialogs, menus, tooltips and sheets animate in and out. They did not before:
  the overlay style was a CSS transition while the layer that unmounts them
  waits for an _animation_, so every overlay was removed in the same tick it
  was closed.

- The AI agents page now names the service **Kodwen**, its new name after the
  November 2026 rebrand, and speaks to `ai.kodwen.com` and `auth.kodwen.com`
  instead of `ai.codai.ro` and `auth.codai.ro`. A key stored by an earlier
  version is moved to the new Credential Manager entry on first use, so
  nobody is signed out by the update. The old hosts still work, so an
  un-updated build keeps signing in during the changeover (ADR 0042).

## [1.2.0] — 2026-10-28

Vitals comes to Apple. In short:

- macOS: a real, signed and notarised Mac app, published beside the Windows installer.
- iPhone: a native app that watches your PCs and Macs on your network.

### Added

- macOS: Vitals measures a Mac for real — processor per core, memory the
  way Activity Monitor counts it, swap, disks, network, temperatures and
  every process with its disk activity — and can end, pause, resume or
  reprioritise a process, with the same recycled-process guard as Windows.
  The app is signed with a Developer ID and notarised by Apple, so it opens
  without a warning (ADR 0041).
- iPhone: a native app, "Vitals: System Monitor", that pairs with a PC by
  QR code, nearby discovery, a six-digit code or an address, and shows the
  same live readings, sensors, history and processes as the Android app, in
  English and Romanian. A labelled Sample PC shows what it does before you
  pair.
- `vitals` command line and LAN server work on macOS.

### Changed

- Memory figures that only Windows has (committed memory, the commit limit,
  paged and non-paged pool, hardware reserved) are now absent rather than
  zero where a system does not report them. Windows no longer sends a
  made-up zero for hardware-reserved memory; the commit alert and the
  memory panels skip what is not measured.

## [1.1.1] — 2026-10-28

The watch app fits round watches. In short:

- Wear OS: every screen fits a round watch, small or large, with nothing cut
  at the edge — the reason Google Play turned the watch app down.
- Live lists stay still between updates.

### Fixed

- Wear OS: no text or button is cut by the edge of a round watch any more.
  Google Play's review turned the watch app down on 2026-10-19 because the
  first card, the "No PCs yet" text and the sensor rows touched the bezel.
  Each reading is now its own row, so rows narrow as they reach the top and
  bottom of the screen instead of one tall card riding the curve; lists start
  and end where Material 3 recommends for a round screen; explanations and
  empty-state text are centred and kept to the middle of the display; the
  small ring on the home cards sits in the middle; long names end in "…".
  Checked on small round (192 dp), large round (227 dp) and square watches,
  at the largest font and in Romanian, by a test that fails when any line of
  text or any button crosses the display.
- Live lists stay still. On Performance, a reading that comes and goes
  (CPU power or temperature, GPU power, Wi-Fi signal) keeps its place and
  shows a dash while it is missing, so the other figures no longer jump from
  one cell to another every second; the same holds for temperatures and fans
  on Thermals and on the Dashboard. On the AI page, agent cards, queues, jobs
  and per-project rows keep their places while the figures update, and still
  move straight away when an agent starts or stops working (otherwise the
  list re-sorts every 30 seconds). The Processes table, the Dashboard's top
  programs, Network and the phone's process list re-sort every few seconds
  instead of on every update. Nothing moves while the pointer is over a list
  or the keyboard focus is inside it, so a row never slides away from a click.

## [1.1.0] — 2026-10-19

A clean-up for each drive, in plain steps. In short:

- Every drive has a **Clean up** button: Vitals measures what can go, shows
  which programs it will stop and start again, and reports what it freed.
- An optional weekly clean-up per drive does the safe part on its own.
- "Why is this drive growing?" shows how fast each drive fills up.
- Linux (WSL) and Docker disks can be moved to a drive with more room.
- Scheduled tasks on Startup apps say how often they run.
- The mouse wheel scrolls the page again over cards and lists, and text
  stays inside its box on every page.

### Added

- Storage: every drive card (except network and optical drives) has a
  **Clean up** button that opens a three-step wizard: it measures what could
  be cleaned on that drive, lets you choose by group with the space each
  would give back, lists the programs that will be stopped and started again
  (Linux distributions, Docker Desktop, containers, scheduled tasks, runners,
  virtual machines) before you confirm, shows each stage live, and ends with
  a report that says what was freed and what could not be restarted. Items
  that cannot be undone need their own tick; "select all" never ticks them.
  "Remember my choices for this drive" saves the kinds of item for a
  one-click "Run my usual clean-up" that still stops at the confirmation.
  Something that is listed for its size but cannot be removed from here
  (a hibernation file Windows will not let go of, say) says why and cannot
  be ticked.
  A "drive nearly full" alert now offers "Clean up this drive". (S22-02)
- Storage clean-up: on a drive that is low on space, each Linux (WSL) or
  Docker Desktop disk has **Move to another drive…**. For a Linux
  distribution Vitals lists every drive and says why the ones that cannot
  take it are refused (the same drive, removable or network, not NTFS, not
  enough room), stops only that distribution, has WSL move its disk
  (`wsl --manage --move`, WSL 2.3.11 or later, no administrator prompt),
  shows the copy live, checks the result and starts the distribution again.
  It can be moved back the same way. Docker Desktop moves its own disk, so
  Vitals shows the exact setting and folder, opens Docker Desktop, and checks
  afterwards that the disk has left the drive. (S22-07)
- Storage: a **weekly clean-up** per drive, off until you turn it on in the
  clean-up wizard. Pick a day and time; it runs the safe part of your saved
  choices (old temporary files, download caches, Docker build cache and old
  images, Linux package caches) and never anything that needs administrator
  approval, stops WSL or Docker, compacts a disk or cannot be undone. It
  waits for the PC to be idle and plugged in (or runs within a day if it
  never is), catches up at the next start if Vitals was closed, says what it
  freed in a notification, and the wizard lists recent clean-ups. (S22-05)
- Storage: **"Why is this drive growing?"** in the clean-up wizard. Vitals
  reads how full each drive is once an hour and shows growth per day over
  24 hours, 7 days and 30 days with a small chart, and what grew since the
  previous analysis ("Docker disk file +42 GB since 12 Oct"). It says when
  there are not enough readings or no earlier analysis yet. Kept in
  `drive-history.sqlite` for 180 days (see PRIVACY.md). (S22-06)
- Startup: scheduled tasks show how often they run. A "Scheduled task" row
  gets a second line under its source ("At sign-in · every 5 min",
  "At sign-in · daily"), and the export and "Copy details" gain a Schedule
  field. A task whose triggers cannot be read shows nothing rather than a
  guess. (S22-08)

### Fixed

- Storage clean-up: "Let a virtual disk shrink by itself" is no longer
  offered on WSL 2.5.6 or later, which refuses sparse disks because they
  were found to damage distributions — the step always failed there. It is
  still listed, with that reason, and cannot be ticked; it is also withheld
  when the WSL version cannot be read. Vitals never forces it with
  `--allow-unsafe`; if WSL refuses it anyway the report says so instead of
  showing a bare error code. (S22-03)
- The mouse wheel scrolls the page again when the pointer is over a card or
  list that has nothing left to scroll. On Storage the page stopped dead
  over the clean-up cards, the empty project clean-up card and the folder
  list once it reached its end; every page with cards or tables did the
  same. Lists still scroll themselves first when they have more to show.
- Text stays inside its box on every page, in English and Romanian, from
  900 px wide to full HD: App history keeps a readable name column and
  scrolls the table sideways instead of letting the header spill over the
  next column; a card title is no longer cut to a few letters when its badge
  is wide (Devices → thermal zones); the CPU column header of Processes fits
  "Procesor" with its sort arrow. Every page's title row now has the same
  layout, so Refresh stays in the top-right corner instead of dropping under
  a long subtitle on some pages. (S22-04)

## [1.0.6] — 2026-10-18

The first published build of the 1.0.5 changes: 1.0.5 was tagged but never
published, so everything listed under [1.0.5] below reaches you with this
release. In short:

- Updates install while you are away: after ten minutes with no Vitals window
  open, a downloaded update installs and Vitals comes back in the tray. Never
  during a Windows restart or sign-out.
- Declining the administrator prompt for an update no longer leaves Vitals
  half-stopped.
- AI page: the codai sign-in is read-only and is revoked when you sign out;
  other accounts on this PC cannot read your agent sessions.
- Remote access binds to the network adapter you pick.
- Uninstalling a per-user copy also removes the optional sensors service.
- Android: the AI agents card follows each PC's LAN sharing setting; Wear OS
  gains an open-source licences screen.

### Fixed

- **Release signing of the Android builds.** The release stopped before
  publishing anything because the signing step did not understand the output
  of the newest Android build tools, and it failed without saying why. It now
  checks every signature explicitly (one signer, the upload certificate, the
  16 KB alignment) and names whatever fails.

## [1.0.5] — 2026-10-18 (not published)

Updates that install while you are away, and a safer AI page. Tagged but
never published: the release stopped at Android signing. These changes ship
in 1.0.6.

### Changed

- **AI page: signing in to codai is read-only.** Vitals asks codai only for
  permission to read your agents, never to act for you. Signing out revokes
  the key on codai's side, and uninstalling deletes it from this PC. The
  privacy notice now describes this sign-in.
- **AI page over the network needs a pairing token, even from this PC.**
  `/api/v1/agents`, its actions and the agent series in `/metrics` are no
  longer part of the token-free local read, so another account on the same PC
  cannot read your agent sessions. A paired token presented locally is now
  honoured instead of being treated as the token-free read.
- The AI page's queue actions refuse to run while Vitals runs as
  administrator, run only agentq from your own profile folder, and stop after
  two minutes.
- The AI page stops reading agent data while its window is hidden.
- **Android:** the AI agents card follows the PC's LAN sharing setting and
  copes with agent types it does not know yet ("Other agent"); Vitals talks to
  your PCs over a VPN only when that VPN runs over Wi-Fi or Ethernet; Wear OS
  gains an open-source licences screen.

### Fixed

- A rare crash when Windows closed the background COM apartment that the
  startup-task readers were using. Vitals now keeps it open for as long as it
  runs.
- **Updates install again on PCs where Vitals lives in the tray.** An update
  used to install only when you quit, and for most people the only "quit" is a
  Windows restart, which ended the session under the setup: three releases
  were downloaded and lost that way on one PC. A downloaded update now also
  installs after ten minutes away from the PC with no Vitals window open, then
  Vitals comes back in the tray. It is never started during a restart or
  sign-out.
- **Declining the administrator prompt for an update no longer leaves Vitals
  half-stopped.** The tray icon, the window, sampling, the local API and the
  `vitals top` pipe all come back, and the download stays ready for another
  try. Updates downloaded from Settings › About now install the same way, so
  they get the same clean stop and the same way back.
- The Remote access panel binds the server to the network adapter you pick,
  instead of to every adapter on the PC. Choose the adapter before you turn
  sharing on.
- Elevated helper runs (Task Manager switch, ending a protected process,
  clean-up, removing an old copy) no longer write a log or crash dump into
  your user folder while running as administrator.
- The sensors helper installs a copy of exactly the file that is running, so
  swapping the file in a per-user install folder during the prompt cannot
  turn a different program into the SYSTEM service.
- Uninstalling a copy of Vitals installed for you only now removes the
  optional sensors service too: it asks for administrator rights with one
  Windows prompt. If you decline, the service stays and the uninstaller shows
  the command to remove it later. Before, the SYSTEM service and its folder in
  Program Files were left behind silently. Updates never remove it.
- Turning Task Manager replacement on is confirmed only when Windows names
  this exact copy, not any file called `vitals-desktop.exe`.
- Crash dumps keep working after WebView2 or a graphics driver installs its
  own crash handler; theirs is called after ours.
- Clearing app history and turning recording on or off no longer pause the
  window while the file is written.

## [1.0.4] — 2026-10-18

The AI agents page, and updates that install themselves.

### Added

- **Restart to update**, in Settings › About and in the tray menu, for a copy
  installed for everyone: Windows asks an administrator to approve its
  updates, so the prompt now follows your click instead of your Quit.
- After an update, Vitals says once whether it worked: "Vitals updated to x",
  or "x was not installed" with a way to try again.
- After moving out of Program Files, Settings › About offers to remove the
  old copy (one administrator prompt). Start with Windows follows the move.
- **AI agents page.** See which AI coding agents are working on this
  machine — VS Code Copilot Chat, Copilot CLI, Codai, Codex and Claude Code —
  what each is doing right now, how long the session has run and how much of
  that it spent actually working, its turns, tool calls and the tool running
  this second. Tabs for agentq's build queues and worktree slots, background
  jobs and releases, a live journal, cloud agents from your codai account, and
  24-hour insights (time spent waiting, slow builds, failures per repository).
  Updates live every two seconds while the page is open and costs nothing
  when it is not. Freeze or clear a queue, remove a dead ticket, release an
  abandoned worktree, stop a background job or close idle agent terminals,
  each with a reason that the other agents can read.
- **AI agents over the network.** A paired phone, a script or Prometheus can
  read the AI page at `GET /api/v1/agents` (read access) and run the same
  queue actions at `POST /api/v1/agents/actions` (control access). User
  folders and anything that looks like a password or key are hidden before
  it leaves the PC. Prometheus gains `vitals_agents_sessions` and
  `vitals_agentq_waiters`; the TypeScript client gains `agents()` and
  `agentqAction()`; the Android app shows which agents are working and
  which queues have someone waiting on each PC's Now tab.

### Changed

- The installer asks whether to install for you only or for everyone on
  this PC. `/S /CurrentUser` and `/S /AllUsers` script either; winget and
  Chocolatey now install for the current user.

### Fixed

- **Updates now install when you quit, without a hidden administrator
  prompt** (DEV-3). Vitals runs without administrator rights, and its
  Program Files installation needed approval for every update, so the prompt
  appeared as the window vanished, nobody answered it, and the next launch
  was the old version again. Vitals can now be installed for you only
  (`%LOCALAPPDATA%\Programs\Vitals`), and such a copy updates itself with no
  prompt at all. Copies installed by 1.0.3 or earlier move there on their
  next update (ADR 0038).
- **"Report a problem" and "Source code" in About did nothing.** The window
  was allowed to open links in your browser but no address was on the list,
  so every link was refused silently. The list now names exactly the two
  places Vitals opens: its GitHub page and the codai sign-in page.
- **AI page: a conversation no longer appears twice once you sign in to
  codai.** codai keeps a cloud copy of each local chat; the cloud list now
  leaves out the ones already read from this PC. Cloud sessions report no
  turns or tool calls, so those show a dash instead of a misleading 0 — in
  the app, over the network (`null` in `GET /api/v1/agents`) and in the SDK.

## [1.0.3] — 2026-10-17

The launch-readiness release: eleven specialist reviews
(`docs/audit/launch-readiness-2026-10-17.md`) and everything they found that
would embarrass a public launch.

### Added

- **Health strip** across the top of the Dashboard: a one-line answer to "why
  is my PC slow?", with a button that opens the full diagnosis.
- **First-run card** that explains what Vitals does and lets you turn on the
  freeze watchdog. The watchdog is now opt-in (it used to start itself).
- **Command line:** `vitals kill`, `suspend`, `resume` and
  `priority <pid> <level>`. Each checks the PID against a fresh sample, so a
  recycled PID is never hit, and refuses processes Windows cannot do without.
  The CLI now ships with the app as a zip on every release.
- **SDK** (`@vitals-app/client`): `summary()`, `history()`, `sensors()` and
  `VitalsClient.pair()` — every route of the local API now has a method.
- **Crash dumps:** a native crash writes `logs\crash.dmp` (thread stacks and
  modules, no memory contents) and Windows restarts Vitals to the tray.
  Nothing is sent anywhere.
- Windows Contrast themes are supported throughout.

### Changed

- Processes is fully translated into Romanian, numbers and units follow the
  language, and the page language follows the app's.
- The sampler sleeps when nothing is watching, the flight recorder keeps its
  buffer in memory with history off, and hidden autostart no longer preloads
  every screen.
- Remote access can bind to one adapter you choose instead of every interface.
- Text contrast, keyboard focus in the process list and chart summaries for
  screen readers.

### Fixed

- Uninstalling removes the CPU sensors service and the autostart entry.
- The Task Manager replacement only hooks a copy installed under Program
  Files whose folder ordinary accounts cannot write to.
- A mapped network drive that stops answering no longer stalls the sampler.
- The window reloads by itself if its WebView2 renderer crashes.

### Security

- The updater no longer pulls in zip 4 (RUSTSEC-2026-0367/0368/0369); its
  signing key is only reachable from the reviewed publish job.

## [1.0.2] — 2026-10-14

### Changed

- Android: two builds. The Google Play build no longer asks for access to all
  files, which Google refused for a system monitor. Its storage screen shows
  what fills the phone or TV by category, which apps keep the most cache, and
  opens the system's storage manager for the rest. The APK on GitHub keeps
  the full folder scan and file cleanup.

### Fixed

- Google Play: the release workflow now refuses a Play bundle that declares
  all-files access, so the rejection cannot recur unnoticed.

## [1.0.1] — 2026-10-14

Same app as 1.0.0; this release carries it to the channels 1.0.0 missed.

### Fixed

- Google Play: the first production release is uploaded as a draft, which is
  all Play accepts from an app that has not yet passed review. Staged
  rollouts start with the next release once the app is live.
- winget: the update job could not start, because the action it used pulls
  in an unpinned action this repository's pinning policy refuses. It now
  runs Komac directly, pinned by version and checksum.

## [1.0.0] — 2026-10-14

The first production release: Windows (installer and Microsoft Store),
Android phone, Wear OS and Android TV. It also carries everything listed
under 0.9.0, which was tagged but never published.

### Added

- **Program icons in the process list** — each row shows the program's own
  icon, as Task Manager does, including services and other accounts'
  processes that refuse to be opened. Kernel processes with no file show a
  small glyph for their kind.
- **Totals in the column headers** — CPU, memory, disk, network and GPU show
  how busy the whole machine is above each column. Disk and GPU show the
  busiest device; a reading the machine cannot give shows a dash, not 0 %.
- **Power usage columns** — "Power usage" and "Power usage trend" on Task
  Manager's five-step scale, estimated from CPU, GPU, disk and network
  activity (Windows does not report energy per process; the column's
  tooltip says so). The trend smooths over about two minutes.
- **More columns** — Type, Working set, Disk read, Disk write and Parent PID.
- **Bring to front** — right-click an app with a window to restore and raise
  it. Offered only for processes that have a window to show.
- **The Apps filter works** — processes with a window you can switch to are
  now recognised as apps, as Task Manager counts them.
- **Temperatures and drive health in Performance** — CPU, NVIDIA GPU and every
  drive show their temperature in the list and in detail. SSDs show how much
  of their rated life is left (NVMe and SATA), with hours on, total written
  and media errors where the drive reports them.
- **CPU speed** — the current and base clock, the way Task Manager computes
  them. It said "not reported by your hardware" before; the counter was
  simply never read.
- **CPU load on the taskbar** — while the window is open, its taskbar button
  fills with the current CPU load, smoothly, turning amber above 75 % and
  red above 90 %. Can be turned off in Settings.
- **Colours per kind of hardware** in Performance: memory violet, GPU red,
  disks amber, network blue, temperatures orange. CPU keeps your accent.
- **Brand kit** — logo motion (animated SVG, Lottie, MP4, GIF, WebM), splash
  screens, animated icons, social and store images in English and Romanian,
  a brand book (HTML and PDF) and a press kit, all generated from the one
  brand source (`node brand/scripts/kit.mjs`, see `docs/brand-kit.md`).

### Changed

- **The watchdog leaves builds alone** — a compiler, bundler or package
  manager keeping every core busy is no longer offered for ending when the
  desktop is still responsive. It is named only under real memory pressure
  (90 % or more) or when a window has hung. On the owner's machine it had
  offered to end `turbo`, `node` and `rg` fifteen times in two days.
- Store listings for Microsoft Store and Google Play rewritten around the
  current features, in English and Romanian, with 1.0.0 release notes.

### Fixed

- Storage, Devices, Benchmarks and Users: cards are as tall as their content
  and the page scrolls when they do not fit, instead of each card scrolling
  inside a slice of the window. Storage's clean-up cards were squeezed to
  their title with the content cut off; when everything fits, nothing
  scrolls. Only a very long list (hundreds of sensor readings, a large
  folder) scrolls inside its card, with its header kept in view.
- Charts ignored the chosen accent colour and were always drawn in the
  default green: they read a colour variable that did not exist.
- Threads, Handles and Uptime (any column off by default) could not be
  turned on from the Columns menu.
- Dragging a column edge sorted by the next column instead of resizing; the
  handle now sits on top and keeps the drag. Double-click resets a width.
- The search box now lines up with the edge of the table below it.
- A process key sent back from the app or a paired phone could fail its
  identity check as "PID reused", because the webview prints large numbers
  in a shorter form than it stores. Keys are now normalised when read.

## [0.9.0] — 2026-10-06

Out of beta, and the first version for the Microsoft Store.

### Added

- **A new look** — the "All clear" mark (a calm line that dips and rises past
  where it started), a fern-green theme, and the mark in motion: it assembles
  on start-up, slides into the title bar, and traces itself while a scan or a
  benchmark is running. Every icon — Windows, Store tiles, Android, watch,
  TV, website — is drawn from one source.
- **Microsoft Store version** — the same app, signed by Microsoft, so Windows
  never shows a "unknown publisher" warning. The Store updates it, so its
  own updater, the Task Manager replacement and the sensors service are off
  there; start with Windows works through the Store's own mechanism.
- **Right-click menus everywhere** — every list, the dashboard widgets and
  the title bar (minimise, maximise, hide to tray, close, quit). Menus open
  only on a right click or the menu key, never on a left click.
- **App names in the process list** — "Google Chrome", not `chrome.exe`;
  the file name is first in the right-click menu. Search finds either.
- **A hideable details panel** on the Processes screen.
- **The watchdog can rescue a frozen desktop** — restart Explorer or the
  window manager from its prompt or with Ctrl+Alt+Shift+E / D, and a warning
  before the computer runs out of memory to commit.

### Changed

- The default accent colour is fern green; the other nine remain in Settings.
- Scrollbars appear only when you point at or move through a list.
- Stray borders and text glyphs are gone in favour of cards and icons.

### Fixed

- Pointing at a process no longer pushes the table down one row.
- The watchdog's `--install` no longer hangs the shell that started it.

## [0.9.0-beta.2] — 2026-09-30

### Security

- **The local API is read-only** — `127.0.0.1:7330` no longer lets a
  program end or pause your processes without a token. Another Windows
  account on the same PC could reach it; the `vitals` CLI now acts on your
  own machine through Windows directly, with your own rights.
- **The CLI pipe is locked to your account** — an explicit access list
  (you, SYSTEM, administrators) replaces the Windows default, which also let
  everyone read it.
- **The phone page is harder to attack** — every response from the LAN
  server carries a content security policy and refuses to be framed; request
  bodies and WebSocket messages are capped.
- **Releases wait for the owner** — publishing needs approval, release tags
  can only be created by the owner, and every build action is pinned to an
  exact version.

### Added

- **Vitals for Android and Wear OS** — native phone and watch apps. The phone
  opens on This phone: processor, graphics, memory, battery, temperatures,
  storage with a folder map and cleanup, per-app time and data, sensors, a
  week of history and alerts, all read through Android's public interfaces.
  Pair a PC with a QR code to see it, its processes and sensors, wake it and,
  with a control token, end or suspend processes. The watch monitors itself
  and your PCs, with a tile and complications. Signed APKs ship with every
  release, so Obtainium can follow them.
- **Developer cleanup** — on the Storage screen, scan your project folders
  and choose what to remove: build output (`node_modules`, `target`, `.next`,
  `dist` and the like, only where the project that makes them lives), git
  worktrees that are clean, pushed and unused, package caches through each
  tool's own command, Docker's unused images and build cache (never its
  volumes), and the WSL and Docker virtual disks, compacted so the space goes
  back to Windows. Projects untouched for 30 days are ticked for you; nothing
  is removed until you confirm, and each item says how to bring it back.
- **Free Windows' own space with Windows' own tools** — in Reclaimable space,
  the Windows Update cache, system temporary files, the thumbnail cache, crash
  dumps, the component store, the previous Windows installation, the Recycle
  Bin and the hibernation file now have a button that runs the tool Windows
  provides for each (Disk Cleanup, DISM or powercfg). Windows asks for
  administrator approval once, for that action only; you see what it is doing
  while it works, and afterwards how much space was actually freed, measured
  before and after. Emptying the bin, removing the previous Windows and
  turning hibernation off say what cannot be undone and need a tick first.

- **Free space from a storage scan** — put folders and files in review with
  the + beside them (or right-click on the map), check the list and its
  total, and send them to the Recycle Bin in one step, from where any of them
  can be put back. Windows, installed programs and the folders your account
  is made of are refused, and anything the bin could not hold is left where
  it is rather than deleted for good. The sizes go down straight away,
  without scanning again.
- **Why can't I delete this** — when something is in use, Vitals names the
  program holding it, so you know what to close.

- **Explore a storage scan** — after a scan, a map shows every folder sized by
  the space it takes, as layers or as blocks. Click a block to go inside, use
  the breadcrumb or Up to come back, and hover for its size and share. A list
  beside it can be driven with the keyboard, and every row can be opened,
  shown in File Explorer or have its path copied.
- **Largest files** — the thousand biggest files on the scanned drive, each one
  click away from File Explorer.

- **Act on startup items and services** — right-click a row, or use the
  button at its end. Startup items switch off and on the way Task Manager
  does it; services start, stop, restart, and can be set to start
  automatically, manually or never. Both open the file location, its
  properties, a web search, or copy their details.
- **Hide Microsoft services** — ticked by default on Startup and Services,
  so the lists show what other software added; the hidden count is shown
  and one click brings them back.
- **Safe by default** — anything Windows depends on asks before it is
  switched off, what Windows forbids is not offered, and a change that
  needs administrator rights asks once, for that change only.
- **CPU temperature and package power** — install the optional sensors
  service from Devices & sensors (one administrator prompt) and Vitals shows
  the CPU package temperature, the hottest core and the package power draw
  on Devices, the Thermals chart, Prometheus (`vitals_cpu_power_watts`) and
  Home Assistant. It uses the signed PawnIO driver, only reads, and can be
  removed from the same screen.
- **Hardware** — Devices & sensors shows what the computer is made of:
  processor, every memory module, graphics cards, drives (with temperature
  and health) and the motherboard and BIOS.
- **Device Manager** — every device Windows lists, grouped the same way,
  with its driver and any problem it reports. You can search, and show
  devices that are not connected.
- **Fan speeds** — with the sensors service installed, the motherboard's fan
  speeds appear on Devices, the Thermals chart, Prometheus
  (`vitals_fan_rpm`) and the LAN API.
- **Drive temperatures** without administrator rights.
- **Lag watchdog** — `vitals-watchdog` notices when a window you are using
  stops answering, or programs cannot get the processor in time, names the
  process behind it (never the shell or IDE it was started from), and offers
  End, Lower its priority or Ignore from a notification. It never ends
  anything on its own, and `--diagnose` shows what it would decide.
- **The watchdog ships with Vitals** — it is part of the installer and turns
  itself on at the first launch. Settings → Watchdog turns it off, chooses
  the sensitivity (Relaxed, Normal or Sensitive) and the warning sound: any
  of Windows' notification sounds, none, or your own audio file with a
  volume, and a Test button.

### Changed

- **Privacy policy** covers the Android and Wear OS apps: the two kinds of
  special access and what they stay on, the phone-to-watch link, and the
  diagnostics Google ML Kit sends when the QR scanner opens.
- **Storage scans are about 80 times faster and count everything** — a whole
  drive of eight million files is read in about seven minutes instead of
  never finishing, and `Program Files` in six seconds instead of eight
  minutes. There is no depth choice any more: every folder is counted, at
  every depth, and the scan shows live progress and the folder it is reading.

- CI takes about 8 minutes instead of 49: the Windows checks run as three
  parallel jobs with their own caches, and a push that only changes the
  website or prose skips the Rust jobs.
- Scoop is available (`scoop bucket add vitals https://github.com/dragoscv/scoop-vitals`);
  winget and Chocolatey are submitted and awaiting their moderators.

### Fixed

- **A debug build takes about 10 GB instead of growing without limit** — the
  desktop crate no longer builds two extra copies of itself for mobile targets
  Vitals does not ship, and `verify.ps1` prunes abandoned incremental caches
  and fails when `target/` goes over budget (contributors only).
- **OneDrive folders are counted** in storage scans; they used to be skipped.
- **Stopping a scan no longer stops a cleanup search** (or the other way
  round) — each has its own Stop button.
- **Links are no longer reported as unreadable folders** — a scan that only
  passed over shortcuts to other places is complete, and says how many it did
  not follow.
- **A shortcut to a file no longer counts as the file's size.**
- **Scanning a drive scans the drive** — choosing C: could scan whichever
  folder Vitals was started from instead.

- The board's thermal zones are labelled as such, so a 28 °C chipset
  reading is no longer mistaken for the CPU temperature.
- The watchdog no longer warns during builds or while you are away from the
  computer: a busy processor on its own is not a freeze.
- The macOS build compiles again: the desktop overlay is transparent on
  Windows and Linux only, because on macOS a transparent window needs Tauri's
  private-API feature. macOS is built on every release but not yet published.

## [0.9.0-beta.1] — 2026-09-28

The first public release. A beta: every screen works against live data on
Windows, and this is the first build to go through the release pipeline end
to end.

### 2026-09-28 — real temperatures on Devices & sensors

#### Features

- **Temperatures without administrator rights** — the machine's thermal
  zones are read through Windows' performance counters when the usual query
  is refused, and NVIDIA graphics cards report temperature, fan speed and
  power through their own driver.

#### Changed

- **Devices & sensors** — Power and Thermal zones are separate cards that
  never scroll; the readings table and the list of what cannot be measured
  scroll on their own.

### Added

- **Updates install themselves.** About twenty seconds after launch Vitals
  checks GitHub for a newer version, downloads it in the background, checks
  its signature, and installs it when you quit — never while you are using
  it. Settings → About has the switch to turn it off, and shows a version
  that is downloaded and waiting.
- **A log file and a crash file.** Vitals now writes `vitals.log` (capped, so
  it cannot fill a disk) and, if it ever crashes, `crash.txt` in
  `%LOCALAPPDATA%\Vitals\logs`. Nothing is sent anywhere; attach them to a
  bug report if you want to.
- **Legal and community documents:** privacy policy, terms of use, third-party
  licence notices, contributors, support, governance, and a Contributor
  Covenant 3.0 code of conduct. The Privacy and About panels link to them.
- **A website** at [vitals.dragoscatalin.ro](https://vitals.dragoscatalin.ro),
  in English and Romanian, with the download, guides and reference.
- **The installer speaks Romanian** as well as English.

### Changed

- **The Privacy panel tells the whole truth.** It used to say Vitals "sends
  nothing anywhere"; it now names the update check and the local-only
  connection on `127.0.0.1` that the `vitals` command-line tool uses.
- **Running benchmarks no longer freezes the window.** The run moved off the
  main thread.

### Security

- **Pairing tokens are stored as hashes.** `lan-tokens.json` used to hold
  every paired phone's secret in plain text; it now holds a SHA-256 hash and
  the eight-character prefix you see in Settings. An existing file is
  converted the first time this version starts, and existing pairings keep
  working.
- **The flight recorder no longer writes who is signed in or your network
  adapters' hardware addresses.** It still records process names and
  resource use for bug reports.

### 2026-09-28 — "show hidden devices" at the top of the list

#### Changed

- **The "Show hidden devices" switch is at the top of the device list** on
  the Performance page, so it is in reach however long the list gets. Its
  explanation opens from the (i) beside it.

### 2026-09-28 — the network chart shows the adapter you chose

#### Fixed

- **The network chart shows the adapter you chose** — on the Performance
  page every adapter drew the same total for the whole machine, so picking
  another one seemed to do nothing. Each adapter now has its own chart.
- **The scrollbar no longer covers the device list** on the Performance
  page.

### 2026-09-28 — hide the devices you do not need

#### Added

- **Hide devices on the Performance page** — right-click any disk, GPU or
  network adapter and choose Hide; "Show hidden devices" brings them all
  back, dimmed, and the same menu shows one again. The choice is
  remembered across restarts.

#### Fixed

- **Virtual network adapters are recognised as virtual** — Hyper-V
  switches, WAN miniports and Wi-Fi Direct reported themselves as Ethernet
  or Wi-Fi, so they could not be filtered out. They now start hidden, with
  unused tunnels and displays that report nothing.

### 2026-09-28 — no page scroll on any screen

#### Changed

- **Every screen fits the window** — titles, toolbars and selections stay
  put, and only the part that needs it scrolls: a table, a list, a card's
  contents. In a very short window a screen's body scrolls as one, so
  nothing gets squeezed unreadably small.

### 2026-09-28 — a dashboard that fits the window

#### Changed

- **The dashboard fits the window** — cards share the window's height and
  width instead of growing with their content, so the page never scrolls;
  a card that is short on room scrolls inside itself. Each card leads with
  its key number in the header, and charts grow into the space left.

### 2026-09-28 — every tab is ready before you open it

#### Changed

- **Every tab is ready before its first visit** — after the window paints,
  each section's code and data are loaded in the background while the app
  is idle, so opening a tab for the first time shows its content at once
  instead of a loading skeleton. Disk scans and benchmarks still only run
  when you start them.

#### Fixes

- Processes opened for the first time could list only the processes that
  had changed recently (116 of 780) for up to thirty seconds.
- Reading startup items, installed apps, sensors and connections no longer
  freezes the window while it runs.

### 2026-09-28 — one window background

#### Changed

- **One window background** — the title bar, sidebar and content share one
  canvas with no borders between them; the window no longer reads as three
  panels.
- **Removed the Surface setting** (solid / mica / acrylic). It only tinted
  the title bar and sidebar, which now have no fill of their own; a saved
  value is ignored.

#### Fixes

- The active sidebar item's label now meets WCAG AA contrast for every
  accent (it measured 4.12:1 in light mode).

### 2026-09-27 — redesign and the truths it exposed

#### Features

- **Fluent depth** — cards are lit from above with a gradient surface, an
  edge highlight and a layered shadow; the accent is used as light on the
  active nav item, the primary button and the selected rail entry; two
  static pools of the accent hue sit behind the content. Tokens in
  `theme.css`, both modes (ADR 0030).
- **Navigation morphs** — section changes run as a View Transition: the old
  screen blurs out, the new one rises, the page title morphs between its
  boxes, and the chrome stays put. A single sidebar indicator springs
  between items. Skipped entirely under reduced motion.
- **Numbers roll** — every meter's reading tweens to its new value inside
  the formatter's own string; dashboard cards stagger in; skeletons
  shimmer; charts fade their fill and mark the live edge with a glowing dot.
- **GPU memory** — dedicated VRAM per adapter from DXGI, shown where a
  dash used to be.

#### Fixes

- Disk read/write throughput, active time and response time were `0` on
  every volume: the rate arithmetic had no caller. Counters are now read
  per volume every tick, without administrator rights.
- Drive kind read "Unknown type" for every fixed disk; now NVMe / SSD / HDD
  / Removable from the device itself, on the Storage screen and the
  dashboard alike.
- A GPU the driver would not name showed as `Display adapter 0x00033f83`;
  DXGI names it, and an indirect display that borrows its render card's
  name is marked `(virtual display)`.
- The Processes User column was empty on every row; it now shows the
  account for every process the current user may open.
- Eleven CSS tokens (`--color-accent-solid`, `--color-chart-1`, …) were
  referenced but never defined, leaving per-core bars, alert icons and HUD
  sparklines colourless.
- `AnimatedValue` and the sidebar indicator honour the app's own
  reduce-motion setting, not only the operating system's.

#### Build and tooling

- Size budget raised to the measured 188 880 B initial / 382 460 B shipped
  (gzip) for the above; HUD and mobile unchanged.
- `prove_devices` and `cost_probe` examples in `vitals-win`.

### Since the S1 upgrade commit (`7d9128c`)

The session of 2026-09-10 turned a single-window monitor into a set of
clients over one sampler. Grouped by Conventional Commit type; the hashes
are the commits in `git log --oneline 7d9128c..HEAD`.

#### Features

- **LAN server** (`vitals-server`) — REST, SSE, WebSocket and Prometheus
  `/metrics` over axum, hosted by the desktop app and off by default
  (`76e2c4f`, `201fe3d`). Advertised as `_vitals._tcp` over mDNS only while
  running (`cac19cd`). A loopback listener on `:7330` lets the CLI attach
  without a token (`9570564`).
- **Remote access UI** — pairing with a QR code rendered in Rust so the
  secret reaches the webview once; read and control token scopes
  (`201fe3d`).
- **The phone app** — `mobile.html`, a lean PWA: machines, processes,
  control with two-tap confirm, several PCs side by side (`2861e6f`), and an
  alerts feed per machine card polled from `/api/v1/alerts` (`7c9fc20`).
- **`@vitals/client`** — a typed TypeScript SDK over REST, SSE and WebSocket
  (`9b69325`).
- **CLI** — `vitals ps / top / info / report / serve`, attached to the app
  over loopback or sampling directly when it is closed (`c214938`).
- **History for real** — `vitals-store` gains SQLite, retention and a flight
  recorder (`89f189a`).
- **Alerts engine** in Rust with sustain, hysteresis and cooldown
  (`6a4b4f6`), run on the sampler thread and fanned out to the dashboard,
  tray, toasts and LAN (`3c5f946`).
- **"Why is my PC slow?"** — a verdict, the culprits and a minute of chart
  (`8e293b7`).
- **Tray icon** showing CPU; the close button can mean hide (`f1d1112`).
- **HUD** — an always-on-top transparent overlay, `Ctrl+Shift+H`
  (`f8505d5`).
- **Updater** — a real minisign key, a published `latest.json`, an honest UI
  state (`c0486da`).
- **Command palette**, keyboard shortcuts, route transitions and a motion
  config on `motion/react-m` (`45371d1`).
- **CSV/JSON export and URL-backed search** on every table (`50c1d01`).
- **Shared `StatList` and `Toaster` primitives**, ultrawide breakpoints and
  container queries, chart tests that assert the guarantee (`1a823a9`).
- **Windows sampler** — storage-stack disk counters (Task Manager's Disk
  column), efficiency mode, per-process handles and modules (`7f43315`).
- **Processes** — efficiency mode, affinity presets, handles, modules and
  file actions in the UI (`bba9c51`); set-efficiency-mode across the LAN
  API, SDK and CLI (`1d53032`).

#### Fixes

- Settings that did nothing now do something, or are gone (`b19233b`).
- The System Idle Process no longer ships in every frame — `PID 0 · 43 %`
  was the first thing the phone showed (`d093acc`).
- GPU utilisation is `Option`: `None` for an adapter with no counters, not
  `0 %` beside a real GPU (`5b9ed32`). The phone showed the real GPU rather
  than the virtual display enumerated first (`f08f1ff`).
- The control route checks scope before parsing the body, so an
  unauthorised caller cannot probe the schema (`2adcd8e`).
- A route hidden and shown again stopped receiving frames — the disposed
  flag was never reset (`9e65797`); the third copy of the same defect in
  `useProcessSnapshot` (`b83ffb9`).
- `ProcessKey` survives the trip through a JavaScript number (`c44faf8`).
- Each entry point is budgeted from its real module graph; the filename
  pattern was wrong in both directions (`8b00516`).

#### Build and tooling

- Contract-drift gate (`scripts/check-drift.ps1`) and a pre-commit hook
  that refuses what shipped before: kebab-case serde against camelCase
  bindings, `invoke()` with no command, locale parity, secrets, `.only`
  (`6ba9f02`).

#### Refactoring

- Dashboard alerts render from the Rust engine; the TypeScript copy is
  deleted (`acf1156`).

#### Tests

- Typed lint and typecheck satisfied in the LAN panel test (`217e5bc`);
  a protocol assertion typed lint rejects dropped (`539f5f1`).

#### Documentation

- OpenAPI 3.1 document and integration guide with a route drift test
  (`38aecf2`); Home Assistant package with a test that keeps the templates
  honest (`739fa15`); `AGENTS.md` and two skills written from the day's
  defects (`1d88d42`, `41cce6a`); tracker entries for S3–S9
  (`8a30c37`, `32655b0`, `e3c0b45`, `bb8f2e7`, `95819b2`).

### Before that

Every section now works against live data — there are no placeholder screens
left. There is still no release to install: the installer builds and runs,
but nothing has been through a public beta.

### Added

#### Foundations

- **Domain model** (`vitals-core`) — an OS-agnostic model of processes,
  metrics and sensors, plus the provider traits every platform backend
  implements. Units are newtypes (`Bytes`, `Percent`, `Hertz`) so a
  megabyte can never be passed where bytes are expected.
- **Race-free process identity** — `ProcessKey` pairs a PID with the process
  start time. Every mutating operation requires one, so a stale reference
  cannot terminate a process that merely inherited a recycled PID.
- **Capability model** — backends declare what they can do and why they
  cannot, so the UI disables an affordance with a reason instead of throwing
  when it is clicked.
- **Frame transport** (`vitals-ipc`) — an overwriting ring buffer that drops
  stale frames rather than stalling the sampler, and an enumerable command
  protocol for the elevated helper.
- **Canvas chart renderer** (`@vitals/charts`) — a fixed-allocation
  `RingBuffer` and a canvas time-series renderer with axis snapping, gap
  handling and HiDPI support.
- **Theme system** — light/dark, ten accents and three surface modes as three
  independent axes (the surface modes were removed on 2026-09-28), built on OKLCH so every accent stays legible in both
  modes.
- **Internationalisation** — English and Romanian, with tests enforcing key
  parity, placeholder parity and Romanian's three-form plural rule.
- **Generated type bindings** — TypeScript types are generated from the Rust
  model by `ts-rs`; CI fails if the committed output has drifted.
- **Windows capability policy** (`vitals-win`) — the mapping from privilege
  and installed components to available features, unit-tested without needing
  a Windows machine in the loop.

#### Measurement

- **Windows sampler** — CPU, memory, processes, disks and network read
  through the NT native API (`NtQuerySystemInformation`) and `GetIfTable2`
  rather than WMI, which is far too slow for a per-second tick. A full
  sample of a 32-core machine with 587 processes and 30 adapters takes a
  median **13 ms**, or 0.13% of one core at 1 Hz.
- **Verified against Windows itself** — CPU matches
  `\Processor(_Total)\% Processor Time` to within 0.9 points; memory totals
  match CIM exactly; the top ten processes by private bytes match
  `Get-Process`; the service count matches at 374 = 374.
- **Delta-encoded frames** — a keyframe every 30 frames, deltas in between.
  240 KB becomes 41 KB, an 83% reduction. Exits are applied before changes so
  a recycled PID cannot inherit the previous owner's metrics.
- **GPU enumeration** via `D3DKMTEnumAdapters2`. Engine utilisation is
  reported as _unavailable_ rather than zero until `D3DKMTQueryStatistics` is
  wired against a known-good reference — an unmeasured engine and an idle one
  are different facts.
- **Storage analysis** — `FindFirstFileEx` for sizes, `FSCTL_ENUM_USN_DATA`
  for fast namespace discovery. The MFT path accelerates _discovery_, not
  measurement: a USN record carries no size, and inferring one would be
  fabrication. Totals are allocated size, cluster-rounded, with hard links
  deduplicated and unreadable directories listed rather than counted as zero.
- **Sensors** — thermals, power and battery, on their own slower cadence with
  a TTL cache. A WMI round trip costs tens of milliseconds and would blow the
  sampler's 30 ms budget on its own.

#### Screens

- **Dashboard** with configurable widgets. Layout is an ordered list plus a
  size hint rather than grid coordinates, so a layout saved on an ultrawide is
  still correct on a laptop and no stored state can describe an impossible
  arrangement.
- **Diagnostic alerts** that explain _why_, not just _what_. Memory pressure
  requires a high page-fault rate **and** low free memory — 90% RAM full of
  file cache is a healthy machine, and reporting it as a problem is the
  mistake every other monitor makes. Every threshold is sustained over 15
  samples, because CPU hits 100% during any application launch.
- **Performance** — a rail of resources with a detail panel each, including a
  **Thermals** tab that enumerates what it _cannot_ measure and why. Most
  consumer sensors need a kernel-mode driver Vitals does not install; showing
  zero would be a lie the user believes, and showing nothing makes the tool
  look broken.
- **Processes** with row ordering that holds still. Exponential smoothing, a
  deadband comparator over a stable insertion sort, and freezing while the
  pointer is over the table. Sampling noise makes dozens of adjacent pairs
  swap every tick; in a tool whose main verb is "end task", a row moving out
  from under the cursor is how you kill the wrong process.
- **Network connections** grouped by application, not by socket. Distinct
  remote hosts are counted rather than sockets, so twenty connections to one
  CDN edge read as one host instead of looking like a botnet.
- **Startup and Services**, which state their undercount out loud. Unelevated,
  some task definitions are ACL'd to SYSTEM and many service configurations
  cannot be queried; those are reported as unknown rather than assumed
  enabled or manual, and the screen says the totals are a floor.
- **Installed apps**, with an uninstall that launches the vendor's own
  uninstaller and deletes nothing itself. Sizes are labelled as declared by
  the installer, because Windows never recomputes them.
- **Disk storage** — largest directories, per-volume usage and cleanup
  candidates. A location whose size could not be measured is reported as
  unmeasured rather than contributing zero, so the "you can reclaim this
  much" figure is never quietly short. Cancelling a scan reports unknown
  instead of presenting a truncated total as a measurement.
- **Devices & sensors** — temperatures, battery and power state, with the
  gaps enumerated. Most consumer sensors need a ring-0 driver Vitals does not
  install, and `MSAcpi_ThermalZoneTemperature` returns access-denied without
  elevation; both are reported as unavailable, never as zero. Sampled on its
  own 5-second cadence because a cold WMI query costs ~50 ms and has no
  business on the 1 Hz tick.
- **Benchmarks** with reproducible workloads and stated run conditions. A
  seeded PRNG makes two runs on the same machine comparable, results report
  the median and spread rather than a best case, and each result carries what
  the machine was doing at the time — a score without its conditions is a
  number without a meaning.
- **App history** — accumulated per-application CPU, disk and peak memory.
  This is Vitals' own tally, not Windows' SRUM database, and the UI says so:
  history starts empty at first run. A process seen for the first time
  credits nothing, because its existing counters describe time this history
  did not observe.
- **Users** — logon sessions with per-session process and resource rollups.
  Logon time is reported as unavailable rather than guessed: the buffer
  `WTSQuerySessionInformationW` returns does not match the documented
  `WTSINFOW` layout, and parsing it anyway would produce a plausible wrong
  answer.
- **GPU engine utilisation**, per engine and per process, from the WDDM
  performance counters — the same source Task Manager reads. Per-engine
  rather than one blended number: a machine transcoding video is 100% busy
  on the encode engine and idle on 3D, and averaging them reports 50%, which
  describes neither. GPU memory, clocks and fan still need a vendor SDK and
  remain unavailable rather than guessed.

#### Actions

- **Process actions with a real safety model** — four risk levels, each with
  its own consequence text. Ending `explorer.exe` warns that the desktop goes
  away; `csrss.exe` warns that Windows bugchecks; protected processes are
  refused outright rather than offering an elevation prompt that cannot help.
- **Race-free termination** — identity is verified against the start time
  _and_ a non-zero exit code before acting. A dead-but-unreaped process opens
  successfully and then fails with `ACCESS_DENIED`, which would otherwise be
  reported to the user as "needs elevation".

#### Distribution

- **Silent installer** — no wizard, no agreement page, just a splash. NSIS
  hooks terminate a running instance before install and uninstall, because
  NSIS otherwise overwrites an open binary and the update silently no-ops.
  2.77 MB; installs in 5.2 s with no windows. Uninstalling keeps user data.
- **Nightly and tagged releases** with SLSA build provenance and SHA256SUMS,
  using only free infrastructure.

#### Application shell

- **Shell, settings and theming** — title bar, sidebar, a validated settings
  schema that degrades a single bad value to its default rather than failing
  to start, and persistence debounced so dragging a slider is not one fsync
  per frame.
- **Error boundary** around route content. A crash in one screen leaves the
  sidebar and Settings usable, shows the error message rather than burying
  it, and offers a manual retry — automatic retry would be a hot loop pinning
  a core inside a performance monitor.

### Fixed

- **The app could hang on its splash screen forever.** `registerShellStrings`
  ran at module scope, but i18next does not define `addResourceBundle` until
  `init()` has run — so the throw aborted the module graph before React
  mounted. Registration moved after the await, a descriptive guard added, and
  a bootstrap `catch` now replaces the splash with a readable error instead of
  pulsing indefinitely.
- **Loading states that could never resolve.** The dashboard sat on skeletons
  and Processes on "0 of 0 processes" whenever no frame arrived. Every source
  now resolves either way: immediately when there is no host, otherwise after
  a timeout. An app that looks busy is not reported as broken.
- **Placeholder strings would have shadowed the real translations.**
  `addResourceBundle(..., deep: false, overwrite: false)` shallow-merges, so
  the incoming bundle wins and `overwrite: false` protects nothing.
- **App history read and wrote nothing.** Each command held its own
  function-local `static` store and neither was ever populated, so the screen
  would have shown an empty list forever and "clear history" would have
  cleared nothing. The store now lives in the sampler — the only thing that
  sees every tick — and the commands hold a handle to that same one.
- **An out-of-bounds read in session enumeration.** The wide-string scan
  bounded its length with `take` applied _after_ an unbounded `take_while`,
  so it dereferenced past the end of the allocation before the limit was ever
  consulted. The range is bounded up front now.
- **CI could never upload the installer.** The artifact path pointed inside
  `src-tauri`, but a Cargo workspace shares one target directory at the repo
  root. With `if-no-files-found: error`, that step could only fail.

### Performance

- **The test suite spent 29.6 seconds waiting on an orphan.** Process-action
  tests used `cmd /c ping -n 30` as their victim, which spawns a grandchild:
  killing `cmd` left `ping` alive holding the inherited stdout pipe, and the
  harness blocked until it finished on its own — for tests whose assertions
  take 0.07 s.
- **Prettier walked the entire tree**, `target/` and its 2281 JSON files
  included, spending 28 seconds to find 3 formattable files. Scoping the
  globs to the source roots is the fix; a `.prettierignore` alone is not,
  because the glob is expanded before ignores are consulted.
- **Benchmark tests ran the real workload in a debug build** — 12 million
  iterations and a 512 MB working set — to assert that a score is finite.
  The two assertions that genuinely need DRAM are now `#[ignore]`d and run in
  release by CI.
- Full gate run: 95 s to 27 s.
- **Source maps were shipping inside the installer.** `frontendDist` is the
  whole `dist` directory, so 3 MB of maps went into the download and would
  have gone into every differential update. Vite's `hidden` is not enough —
  it drops the comment but still writes the files.
- **Every screen loaded eagerly** although only one is ever visible, and
  `@vitals/ui` declared no `sideEffects`, so no unused Radix primitive could
  be dropped. Routes are lazy now, each registering its translations inside
  its own chunk. Initial parse fell from 236 KB to 151 KB gzipped, the
  packaged `dist` from 3866 KB to 815 KB, and the installer from 3.41 MB to
  2.86 MB.
- **`.pnpm-cache/` was committed** — 399 files, 214 MB. `.gitignore` named
  `.pnpm-store/`, which is not the directory pnpm uses here.

### Notes on dependencies

- `ts-rs` is used rather than `specta`: `specta-typescript` only supports a
  `2.0.0-rc` pre-release of specta, and the last stable specta line ships no
  TypeScript exporter at all.
- TypeScript 7 and TypeScript 6 are installed side by side, per Microsoft's
  [documented arrangement](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/#running-side-by-side-with-typescript-6.0).
  `tsc` is 7 and type-checks the codebase; `typescript-eslint` needs the 6.0
  API because TypeScript 7 does not yet expose a stable one.
