---
title: The fleet stop
description: What the stop-the-fleet control is, how it counts a working chat, and how to read its state over the LAN API.
---

Vitals has an **AI agents** page that coordinates the coding agents working on this machine. One
control on it is the **fleet stop**: a single switch that tells every chat to finish what it is doing
and stop. It exists for the moment you want the machine back — a restart, an update, a loop that
escaped — and it has to work even when a chat is mid-turn and not listening.

## What it is

The stop is a **latch**, not a message. It is written to a small file
(`%USERPROFILE%\.codai\coord\fleet-stop.json`), and the editor and CLI hooks read that file every
time a chat finishes a turn. A message alone would not do: it can be missed, pruned, or never
delivered — the latch is what makes the stop hold. It is armed **before** the broadcast is sent, so a
chat that never receives the message still stops the next time its hook runs.

**Only the owner clears it.** A chat cannot un-stop the fleet, and neither can a paired device:
clearing the latch is a control action on the desktop, deliberately not something the LAN API
exposes.

## How a working chat is counted

The control shows how many chats are working, and that number is a measurement, not a guess. A chat
counts as **working** only when its transcript file **grew** across a sampling window of a few
seconds. A file whose timestamp merely changed — a flush, a touch, a backup — reads as **idle**,
because mtime alone would call a quiet machine busy.

That count is what the stop is pressed against: it is read just before the latch is armed, so the
record keeps the number the press was actually made against.

**A window with only one sample has no answer yet**, and the control says so rather than showing a
zero: opening the page and pressing immediately would otherwise report "0 of 0", which reads as
_nobody was working_ when the truth is _nothing has been compared yet_. Until the window can answer,
the count is absent (`null` over the LAN, and a completed count with no total in the toast and
the history), and a row recorded before this distinction existed is read the same way.

## What the history records

Every press appends one line to `fleet-stop-history.jsonl` (newest last). Each line records:

- **when** the stop was asked for,
- the **scope** — everyone (`all`), one repository (`repo`), or one chat (`chat`) — and its target,
- **why** it was asked for,
- how many live agents the broadcast **reached**, and
- how many chats were **working** when it was pressed (absent when the window could not tell).

The last two are the "how many out of how many": `reached` out of `activeBefore`. A press is a
request, not a result — a chat caught mid-turn will finish it before it stops — so the history says
what was asked, not a promise about what happened.

## Reading it over the LAN

`GET /api/v1/agents/fleet`, read scope. It returns the latch and the last 20 recorded stops:

```json
{
  "available": true,
  "status": {
    "armed": true,
    "armedAt": "2026-12-01T08:12:00Z",
    "reason": "machine restart",
    "lanesHeld": 2,
    "activeChats": 4
  },
  "history": [
    {
      "at": "2026-12-01T08:12:00Z",
      "scope": "all",
      "target": null,
      "reason": "machine restart",
      "reached": 8,
      "activeBefore": 22
    }
  ]
}
```

**Branch on `available`, not on `armed`.** On a machine with no agentq state the route answers
`available: false` with `status: null` — the state is simply not readable here, which is a different
fact from an `armed` flag that happens to be `false`. Reading a missing latch as "the fleet is
running" is the one mistake this field exists to prevent.

The route needs a paired token (read scope is enough) and is reachable only while
[remote access](/guides/remote-access/) is on. It is also part of the full contract in
[`docs/api/openapi.yaml`](https://github.com/dragoscv/vitals/blob/main/docs/api/openapi.yaml).
