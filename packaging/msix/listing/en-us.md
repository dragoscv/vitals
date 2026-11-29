# Microsoft Store listing — English (en-us)

Paste each block into Partner Center > Store listings > English (United States).
Limits are Partner Center's, checked October 2026 (sources and character counts
in `docs/store-research-2026-10.md`). Every claim below exists in the Store
build: the self-updater, the Task Manager replacement, the sensors service and
the CLI are not in the MSIX, so they are not mentioned here.

## Product name

Vitals: System Monitor

(Store ID 9P95RK5VMGPJ — https://apps.microsoft.com/detail/9P95RK5VMGPJ. "Vitals" alone is taken in the Store.)

## Short description (≤ 1000 characters; only the first 270 show in some views)

See what your computer is actually doing, and why it is slow. Processes with real names and icons, temperatures, drive health, storage clean-up and a lag watchdog. Free, open source and private.

## Description (≤ 10 000 characters)

Is your PC slow? Vitals tells you why, in plain words.

Press one button and Vitals looks at what is using your processor, memory, disk and network right now, and names the program responsible — "Chrome is using most of your memory", not a wall of numbers.

PROCESSES, MADE CLEARER
• Real app names and each program's own icon, grouped and sorted by what matters
• Totals above every column, so you see how busy the whole machine is at a glance
• Power usage and power trend, estimated from activity — Windows does not report energy per program, and Vitals says so
• Right-click to end a program, change its priority, bring its window to the front or open its folder
• Ending or suspending a program states what will happen first, and anything Windows depends on asks before it is touched

PERFORMANCE AND HARDWARE
• Live graphs for the processor, memory, graphics card, every drive and every network adapter, each kind in its own colour
• CPU speed, and temperatures for every drive, NVIDIA graphics cards and the processor where Windows reports it
• SSD health: how much of the drive's rated life is left, with hours on and data written, where the drive reports them
• Optional CPU load on the taskbar button while the window is open
• Hardware inventory, a Device Manager view, battery and power state

STORAGE
• Scan a drive and explore it as a map; find the largest folders and files
• Put what you no longer need in review, then send it to the Recycle Bin in one step, from where it can be restored
• Free Windows' own space with Windows' own tools (Disk Cleanup, DISM), and see how much was actually freed
• Developer clean-up: build output, unused git worktrees, package caches and Docker leftovers, removed only after you confirm
• When a file will not delete, Vitals names the program holding it

AND MORE
• Startup apps and services you can switch off, start or stop, with Microsoft's own entries hidden until you ask for them
• A lag watchdog that notices when Windows stops responding, names the program behind it and offers to end it, lower its priority or restart a frozen Explorer. It never ends anything on its own
• Alerts, a configurable dashboard, light and dark themes and ten accent colours
• An optional view of your PC from your phone or TV on your home network, plus Prometheus and Home Assistant endpoints — all off by default

Honest numbers: when something cannot be measured, Vitals shows a dash, never a made-up zero.

Private by design: no ads, no telemetry, no analytics, and no account needed. Nothing leaves your computer unless you turn on remote access; the only two other connections, the AI agents page signing in to your own Codwen account and the Health page reading from a vmui server you run yourself, are off until you enable them.

Free and open source (MIT). Available in English and Romanian.

## What's new in this version (≤ 1500 characters)

What's new in 1.6.0

• Widgets can leave the main window: pin one as a small window that stays on top of what you are working in, as a ring or a card, and it remembers where you left it
• A widget can show a reading from another machine on your network, and that window gets no access to anything else
• The thermal widget shows the fastest fan and the power the processor package is drawing, when the machine reports them; a machine that measures neither shows a dash, never a zero
• Widgets follow the colour you chose, and every word they show exists in English as well as Romanian
• The widget panel was too transparent to read against a bright desktop, and a ring with no percentage to fill drew nothing; both are fixed
• Every Vitals tool now shows the Vitals mark and its own version, so Windows no longer offers a nameless program with a blank icon

Also new since 1.4: when the readings stop arriving — a stalled sample, a machine that went to sleep, a PC that stopped answering — the window says how long ago the last one was and asks for the current numbers instead of waiting for a change that may never come; a refusal reads as a sentence in your own language, with the technical wording kept under Details; a reading the computer never took is a dash, not a zero; a screen that fails to load offers a plain sentence and a way to try again; and the AI agents page signs in to your own Codwen account, with a key from an earlier version moved across by itself.

## Features (up to 20, ≤ 200 characters each)

- A plain-language answer to "why is my PC slow?" from live readings
- Processes with real app names, program icons and right-click actions
- Totals for the whole machine above every process column
- Power usage and power trend per program, estimated from activity
- Bring any app's window to the front from the process list
- Live graphs for CPU, memory, GPU, every drive and network adapter
- Temperatures for the CPU, NVIDIA graphics cards and every drive
- SSD health: rated life left, hours on and data written
- CPU speed and an optional CPU gauge on the taskbar button
- Storage map with the largest folders and files
- Clean-up you review first, sent to the Recycle Bin so it can be restored
- Developer clean-up for build output, caches, worktrees and Docker leftovers
- Startup apps and services you can switch off, start or stop
- Lag watchdog that names a frozen program and can restart Explorer
- Hardware inventory and a Device Manager view
- Alerts and a configurable dashboard with light and dark themes
- Optional phone and TV view of your PC on your home network
- Prometheus and Home Assistant endpoints, off by default
- No ads, no telemetry, no analytics, no account needed
- Free and open source (MIT), in English and Romanian

## Keywords (up to 7, ≤ 40 characters each, ≤ 21 words in total)

task manager, system monitor, slow pc, cpu temperature, disk cleanup, ssd health, startup apps

## Screenshots (1920 × 1080 PNG, caption ≤ 200 characters each)

Upload in this order from `screenshots/`. Dark first; the light set follows so
people on a light Windows theme see themselves too. Real captures of the
release build on a clean machine (`scripts/screenshots/run.ps1`).

| File                        | Caption                                                                                                                         |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `01-dashboard-dark.png`     | The dashboard: one line tells you whether anything needs your attention, above live processor, memory, disk and network charts. |
| `02-diagnosis-dark.png`     | "Why is my PC slow?" looks at everything at once and answers in plain words.                                                    |
| `03-processes-dark.png`     | Every program with its own icon, and totals for the whole machine above each column.                                            |
| `04-performance-dark.png`   | Live graphs for the processor, memory, graphics card, every drive and network adapter.                                          |
| `05-storage-dark.png`       | See what fills a drive as a map, then clean up safely through the Recycle Bin.                                                  |
| `06-remote-access-dark.png` | Optional: pair your phone with a QR code and watch this PC on your home network.                                                |
| `01-dashboard-light.png`    | The same dashboard in the light theme.                                                                                          |
| `02-diagnosis-light.png`    | A plain-language verdict, in the light theme.                                                                                   |
| `03-processes-light.png`    | Processes with icons and totals, in the light theme.                                                                            |
| `04-performance-light.png`  | Performance graphs, in the light theme.                                                                                         |

`07-widgets-dark.png` and `07-widgets-light.png` are the screen 1.6.0 is about:
the widgets, which the ten images uploaded with the first submission did not
show at all (S26-68). The capture run produces them last so they can be dropped
in without disturbing the numbering above.

Partner Center allows ten desktop screenshots and the walk now produces fourteen
files: six dark, six light, and the widget pair. Ten are uploaded. The light
storage and remote access captures are in the folder for the website but not
uploaded, which leaves `04-performance-light.png` as the one to leave out so the
dark widgets can go in: the dark performance capture already shows the same
charts, whereas the widget screen appears nowhere else in the set.

## Category

Utilities & tools > System tools (fallback: Utilities & tools)

## Privacy policy URL

https://vitals.dragoscatalin.ro/privacy/

## Website

https://vitals.dragoscatalin.ro

## Support contact

dragoscv12@gmail.com

## Copyright and trademark info

© 2026 Dragos Catalin Vladulescu and Vitals contributors. MIT licence.

## Additional licence terms

https://github.com/dragoscv/vitals/blob/main/LICENSE

## Restricted capability justification (runFullTrust)

Vitals is a Win32 system monitor and task manager built with Tauri. It needs full trust to read process, performance, drive and hardware information through Win32 APIs and performance counters; to end, suspend or re-prioritise a process and bring its window to the front when the user asks; to scan drives and move files the user selected to the Recycle Bin; to start Windows' own maintenance tools (Disk Cleanup, DISM, powercfg) through a UAC prompt the user approves; and to run its lag watchdog, a second executable in the package, through the windows.startupTask extension.

## Notes for certification

Screenshots: ten direct, unedited 1920x1080 captures of Vitals running on a real PC — Dashboard, "Why is my PC slow?", Processes, Performance, Storage after a real drive scan, Remote access (dark theme), then Dashboard, "Why is my PC slow?", Processes and Performance (light theme). No mock-ups, frames or marketing overlays.

Vitals runs as a normal desktop app. No account is needed for any feature except the optional AI agents page, where the user may sign in to their own Codwen account. Remote access (a LAN server for the phone and TV views) is off by default and only starts when the user turns it on in Settings > Remote access; while it is off, only a loopback-only API on 127.0.0.1 is open. The self-updater, the Task Manager replacement and the optional sensors service (driver) are disabled in the Store build. Nothing changes a Windows setting without the user's action: actions that need administrator rights ask through UAC, once, for that action only, and the irreversible ones (emptying the Recycle Bin, removing the previous Windows installation, turning hibernation off) need an extra tick first. The lag watchdog only offers actions in a notification; it never ends a process on its own and can be turned off in Settings > Watchdog. CPU load on the taskbar button can be turned off in Settings.
