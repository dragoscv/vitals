# A physical Samsung TV pairs with this PC and reads its live metrics (2026-11-29)

S24-16 carried an item that no test could close from the repository: _"a physical
phone or TV is needed to scan the pairing QR"_. The pairing code path
(`POST /api/v1/pair`, ADR 0036) was unit tested, but no real TV had ever
redeemed a code from a real PC. This record closes that with the device itself.

## Hardware and software

- TV: Samsung Odyssey G8 (`LS34DG850SU`), Tizen 9.0, Chromium M120, duid
  `RLCAX3YHYQ2UW`, at `192.168.100.135:26101` (reached with `sdb` from Tizen
  Studio 10.0).
- PC: this workstation (`DRAGOS`), address `192.168.100.61` on the same subnet
  (interface _vEthernet (Windows 11 Enterprise)_, category Private).
- Server: `vitals 1.6.0`, `target/debug/vitals.exe serve --port 7331`, i.e. the
  CLI's headless LAN server built from the tree at `c013f90`.
- TV app: the installed package `VitalsTv01.Vitals`, launched in debug mode by
  `apps/tizen/scripts/tv-deploy.ps1 -DevTools` so `cdp.mjs` can drive it through
  the forwarded DevTools port.

## What was proven, and by whom

The decisive step is the TV's **own browser** making the requests, over the LAN,
to this PC. Nothing is simulated on the PC side: the page's `location.origin` is
`file://`, so the request comes from the packaged app on the device.

```json
{
 "origin": "file://",
 "visible": "visible",
 "pairStatus": 200,
 "pairMs": 11,
 "pairKeys": ["token", "scope"],
 "tokenLen": 43,
 "scope": "read",
 "hostStatus": 200,
 "hostName": "DRAGOS",
 "hostKeys": ["hostname", "osName", "osVersion", "kernelVersion", "architecture",
              "cpuModel", "cpuVendor", "physicalCores", "logicalCores",
              "coreTopology", "totalMemory", "bootTimeMs", "isVirtualMachine",
              "motherboard"],
 "summaryStatus": 200,
 "cpu": { "total": 96.39085, "perCore": [91.54929, 92.95775, 88.73239, 90.14085, 94.366196, ...] }
}
```

Read as four facts:

1. The TV redeemed a six-digit code minted by the PC — `POST /api/v1/pair`
   answered **200 in 11 ms** and returned a **43-character token with scope
   `read`**, exactly the shape `POST /api/v1/pair` promises.
2. With that token the TV read **`/api/v1/host` → 200** and got the PC's
   identity: hostname `DRAGOS` plus fourteen fields (cpuModel, physicalCores,
   logicalCores, coreTopology, totalMemory, bootTimeMs, isVirtualMachine, …).
3. The TV read **`/api/v1/summary` → 200** and got live load: `cpu.total`
   **96.39 %** with a real `perCore` array, taken while the machine was busy
   building.
4. The TV also held an `Established` TCP connection to `192.168.100.61:7331`
   (visible in `Get-NetTCPConnection`), i.e. the app's own long-lived stream
   reaches the PC too.

An earlier run of the same one-shot probe, before the pairing step, had already
shown the plain read working: `summaryStatus: 200`, `ms: 9`.

## The trap that cost the most time

**A Tizen page that is not the foreground app has its timers frozen**, so every
promise — a `fetch`, a `setTimeout`, an `await` — stops settling and the DevTools
call simply times out:

- `document.visibilityState` was `hidden` while the DOM still read back
  perfectly (`document.body.innerText` returned the app's full text), which makes
  it look like the page is alive when it is not.
- Every fetch hung for the full 60 s deadline, including a plain
  `GET /api/v1/health` that `curl` answers in 5 ms — which reads like a CORS or
  firewall block and is neither.
- The fix is to relaunch the app (`sdb shell 0 was_kill VitalsTv01`, then
  `sdb shell 0 debug VitalsTv01.Vitals`, then re-forward the debug port) and run
  the _whole_ test in one shot while `visibilityState` is `visible`.

Related, and worth knowing before blaming the server: the app's D-pad rail did
not respond to synthetically dispatched `keydown` events, and the PC card it
focuses is re-created on every live re-render, so a walk-based driver is not a
reliable way to reach the _Add a PC_ screen. This record therefore drives the
same requests the screen would make, from the page, rather than the screen
itself. The screen's own path remains covered by the app's tests.

## One latent hazard found on the way

`OPTIONS` on a server route answers **405** and no route sends CORS headers:

```
OPTIONS /api/v1/pair -> 405 in 3.4 ms      (no Access-Control-Allow-* headers)
POST    /api/v1/pair -> 403 in 17 ms       (curl, no Origin: endpoint fine)
GET     /api/v1/health -> 200 in 4.8 ms
```

The packaged TV app is unaffected — its origin is `file://`, and its fetches to
the LAN server succeed (above), so it is not subject to a CORS check here — and
the phone page is served _by_ the server, so it is same-origin. A **browser**
client on a third origin would be blocked (a JSON `POST` preflights, and 405 with
no CORS headers is not a valid preflight answer). Nothing ships in that shape
today; recorded so that a future web client is not surprised.

## How to reproduce

```powershell
# 1. the PC serves itself, read-only, with a token that does not expire
E:\gh\vitals\target\debug\vitals.exe serve --port 7331 --token <43 base64url chars>
#    it prints: TV pairing code (valid 5 minutes, single use): NNN NNN

# 2. the TV app, in the foreground, with its DevTools port forwarded to :9222
pwsh -NoProfile -File apps/tizen/scripts/tv-deploy.ps1 -DevTools

# 3. one shot, from the TV's own page (node apps/tizen/scripts/cdp.mjs eval "<expr>")
#    POST {code, label} to /api/v1/pair -> token; then GET /api/v1/host and
#    /api/v1/summary with Authorization: Bearer <token>
```

The probe scripts used here live in the scratch directory
`E:\gh\.scratch\20261129-053156-vitals-s26-68-csv-column-drift-r-110300\`
(`server-token.ps1`, `tv-shot.ps1`, `tv-pair-now.ps1`) and are not deliverables.

## What this does not claim

- It does not claim the _Add a PC_ screen was walked with a remote on the TV.
  It claims the device performed the pairing exchange and the authenticated
  reads the screen performs, from the device's own origin, over the LAN.
- It does not claim anything about a phone: only this TV was available.
- No screenshot is attached: `view_image` of a TV capture comes back elided
  through the tooling, so the evidence is the DOM and the HTTP results above.
