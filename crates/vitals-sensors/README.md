# vitals-sensors

Optional Windows service (`LocalSystem`) that reads CPU package temperature,
the hottest core and package power through the signed
[PawnIO](https://pawnio.eu) driver and serves them **read-only** on
`\\.\pipe\vitals-sensors`. The app only reads the pipe; it never opens the
driver. Decision: [ADR-0034](../../docs/adr/0034-cpu-sensors-service.md).
Ported from `codai-sensors`, the author's own code in the Codwen project,
relicensed MIT by its copyright holder for Vitals; RAPL package power added.

## Commands

| Command                                   | What it does                                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `service`                                 | Run under the SCM (service `vitals-sensors`).                                                                                                                                                                                                                                                                                                                                                   |
| `read`                                    | Elevated console debug: open PawnIO directly, print one line (two reads 1 s apart, so power is present). Exit 0 ok, 5 access denied, 1 other.                                                                                                                                                                                                                                                   |
| `install [--pawnio-setup <PawnIO_setup>]` | Elevated. Installs PawnIO 2.2.0 if missing (SHA-256-checked copy, `-install -silent`), copies itself to `Program Files\Vitals Sensors\` (resolved via `FOLDERID_ProgramFiles`, never `%ProgramFiles%`), creates and starts the auto-start service, waits for the first reading. Log: `Program Files\Vitals Sensors\install.log` (admin-only, capped at 1 MB). Exit 5 not elevated, 3 no PawnIO. |
| `uninstall`                               | Elevated. Stops and deletes the service, removes the install directory. Never removes PawnIO.                                                                                                                                                                                                                                                                                                   |
| `version`                                 | `vitals-sensors <version>`                                                                                                                                                                                                                                                                                                                                                                      |

The app does all of this from **Devices & sensors → CPU temperature and
power**, with one administrator prompt.

## Pipe contract (v1)

Connect, read one line; the server then disconnects. It never reads client
input. A background thread refreshes the reading once a second.

```json
{"v":1,"ok":true,"vendor":"intel","packageC":57.0,"hottestCoreC":61.0,"tjMaxC":100,"packageW":41.5,"source":"pawnio"}
{"v":1,"ok":true,"vendor":"intel","packageC":81.0,"hottestCoreC":81.0,"tjMaxC":100,"packageW":179.4,"superIo":"IT8689E","fans":[{"name":"Fan 1","rpm":1467.0},{"name":"Fan 6","rpm":2170.0}],"source":"pawnio"}
{"v":1,"ok":true,"vendor":"amd","packageC":48.5,"hottestCoreC":null,"tjMaxC":null,"packageW":null,"source":"pawnio"}
{"v":1,"ok":false,"error":"..."}
```

A value that was not measured is `null`, never `0`. Rust clients use
`vitals_sensors::read_pipe(Duration)`. The pipe disconnects right after the
line, so a reader must treat a disconnect after data as the end of the
message (`read_line`), not as an error.

## Modules

`modules/IntelMSR.bin` and `modules/AMDFamily17.bin` are the signed
[PawnIO.Modules 0.2.11](https://github.com/namazso/PawnIO.Modules/tree/0.2.11)
release, © 2025 namazso, LGPL-2.1-or-later (`modules/COPYING`). They are
embedded unmodified in the exe and SHA-256-pinned in `src/lib.rs`;
`scripts/bundle-sensors.ps1` installs the licence text beside the exe and
`THIRD_PARTY_NOTICES.md` lists them with their source.

- Intel: `TjMax` 0x1A2, package 0x1B1, hottest core 0x19C on every logical
  CPU, RAPL 0x606/0x611.
- AMD 17h–1Ah: `Tctl` from SMN 0x59800, RAPL 0xC0010299/0xC001029B.
- Fans: `modules/LpcIO.bin` (same release) for Super-I/O port access, under
  the global `Access_ISABUS.HTP.Method` mutex. ITE: 16-bit counters at
  0x0D–0x0F/0x80/0x82/0x4C (low) and 0x18–0x1A/0x81/0x83/0x4D (high),
  RPM = 1.35e6 / (2 × count). Nuvoton NCT679x: 13-bit counts at bank 4
  0x4B0…0x4CC, RPM = 1.35e6 / count. `superIo` and `fans` are omitted when
  no supported chip is found.

Prover: `cargo run -p vitals-win --example prove_sensors_service`.
