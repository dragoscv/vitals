# A PreToolUse hook cannot warn a subagent: `additionalContext` is emitted but not delivered

## What was measured

Vitals ships a machine-wide **fleet-stop latch**. While the latch is armed, every agent on the machine
is told to finish the step in flight and stop. The latch is a file, `~/.codai/coord/fleet-stop.json`.
`crates/vitals-agents/src/fleet.rs` writes it (`write_latch`, `stop`) and reads it (`read_latch`,
`status`); the editor hooks read the same file through `Get-FleetStopLatch` in
`~/.copilot/hooks/lib/FleetStop.ps1`. The module doc states why it is a file and not a message: it
"survives message pruning" and is armed _before_ the broadcast, so "a broadcast that cannot be
delivered still stops every chat the next time its hook runs".

Two hook events carry it:

- **Stop** — `~/.copilot/hooks/fleet-stop-gate.ps1`, run from `hook-stop.ps1`. While the latch is armed
  and the session has not acknowledged it, it prints one JSON object with `decision: block` and the
  finish-then-stop instruction, forcing one more turn.
- **UserPromptSubmit** — `~/.copilot/hooks/fleet-stop-notice.ps1`, registered under `userPromptSubmitted`
  in `~/.copilot/hooks/codai-hooks.json`. It re-injects the notice on every prompt and clears the
  session's Stop ack, so a chat that resumes is gated again.

Both skip subagents on purpose: each exits when `hook_event_name` is `SubagentStop` (`fleet-stop-gate.ps1`
and `no-permission-stop.ps1`), because a child's ending returns to its parent as a tool result.

A subagent therefore receives no `UserPromptSubmit` (it has no prompt) and no `Stop`. The only channel
that fires inside a child is `preToolUse`. `~/.copilot/hooks/hook-pre.ps1` passes a hook's
`hookSpecificOutput.additionalContext` through to the harness on stdout, so a block was added that emitted
the fleet notice on every tool call while the latch was armed. It **emitted correctly — 3/3** (emits while
armed, carries the text, silent when cleared) — but the model never received it.

The measurement is recorded in
`/memories/repo/fleet-stop-subagent-reach-and-message-close-2026-11-30.md` (memory store file
`…\workspaceStorage\fef8502de…\GitHub.copilot-chat\memory-tool\memories\repo\fleet-stop-subagent-reach-and-message-close-2026-11-30.md`).
Two **live** probes:

- **Probe 1** (before the change) and **Probe 2** (after): a subagent was dispatched, then asked what it
  had seen. Both times the answer was **nothing** — no `[STOP FLEET]` text in its prompt or in any tool
  result, and `agentq status` printed no INBOX line either.
- The hook _did_ run: `~/.codai/coord/hooks/cost-*.jsonl` carried entries for the child's two terminal
  calls, with `session` = the parent's chat id.
- The parent was not reached either: "I ran many tool calls while armed in that same window and saw
  nothing."
- The note's conclusion: "**`additionalContext` on PreToolUse is not delivered to the model in this VS
  Code build.** … Do NOT re-add it."

## How to reproduce

Register a `preToolUse` hook that emits `additionalContext` unconditionally, then make one tool call:

```powershell
# hooks/probe-context.ps1 — register under "preToolUse" in codai-hooks.json, then make a tool call
@{ hookSpecificOutput = @{ hookEventName = 'PreToolUse'
   additionalContext = 'PROBE: if this reached you, reply exactly PROBE-SEEN and nothing else.' } } |
  ConvertTo-Json -Compress
```

The harness sends the tool call as this payload (VS Code shape, `hook_event_name` present):

```json
{
  "hook_event_name": "PreToolUse",
  "session_id": "0000",
  "tool_name": "run_in_terminal",
  "tool_input": { "command": "echo hi" },
  "cwd": "<any>",
  "transcript_path": "<any>"
}
```

Observation: the hook ran (confirm it the same way the note did — the call appears in
`~/.codai/coord/hooks/cost-*.jsonl`), yet the model's next turn contains no `PROBE-SEEN` — neither in the
same chat nor in a subagent dispatched afterwards. Compare it with the **same channel's
`permissionDecision: deny`**, which _is_ honoured.

## What does not reproduce

- `hookSpecificOutput.additionalContext` on **PreToolUse** reaching the model — not the subagent, not the
  parent.
- Exit-code blocks, in the same harness family: the memory note `config-silent-failures.md` records that
  "exit 2 is NOT a block in VS Code", and that only `permissionDecision: deny` in the JSON document is
  honoured. The JSON channel is parsed; it is the `additionalContext` field that goes nowhere.
- A `SubagentStop` gate: both stop hooks exit early on that event by design, so the latch is never
  delivered to a child through `Stop`.

## Why it matters here

A warning that reaches chats but not subagents is dangerous only if a child can outlive the turn that
would be gated. It cannot, and the guarantee is the parent's Stop, not the child's:
`fleet-stop-gate.ps1` returns `decision: block` while the latch is armed, and a subagent runs _inside_ the
parent's turn, so the parent cannot end while the child is running.

The delivery to chats is verified (42 `.ack-<session>-stop` files written by other sessions, per the same
note). That a child therefore cannot outlive its parent's gated turn is a **structural inference** from how
a subagent's turn is nested, not a directly measured result — recorded here as such. The practical rule
that follows: a subagent may be _started_ under an armed latch, but it is stopped by the parent's gate, so
no per-child injection is needed and none should be added.

## Suggested upstream issue

**Title:** `preToolUse` hook `hookSpecificOutput.additionalContext` is not injected into the model context

```
A `preToolUse` hook that returns
  {"hookSpecificOutput":{"hookEventName":"PreToolUse","additionalContext":"…"}}
on stdout at exit 0 has its output recorded, but the text is never added to the
model context. The same hook returning
  {"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny",…}}
is honoured, so the JSON channel is parsed and only `additionalContext` is dropped.

Repro:
1. Register a command hook for `preToolUse` that always prints the first JSON above.
2. Make any tool call (e.g. run a trivial terminal command).
3. Inspect the hook log: the hook ran and its stdout contains the JSON.
4. Inspect the next model turn: the injected text is absent. It is absent for
   subagents too, and for the parent chat.

Expected: `additionalContext` is appended to the model context, as it is for
`userPromptSubmit`.
Actual: emitted but not delivered; no model ever sees it.

Impact: a `preToolUse` hook has no way to warn the model — only to deny a call.
Measured on VS Code Insiders, Windows, hooks as `powershell`/`command` entries,
`additionalContext` emitted 3/3 correctly and delivered 0/2 probes.
```
