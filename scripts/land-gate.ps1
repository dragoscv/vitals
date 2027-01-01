# Land gate for agentq: run the repository's own verification chain.
#
# This is the command wired into the machine-wide agentq config as
# `landGate['vitals']`, so `agentq land` refuses a topic unless it passes.
# scripts/verify.ps1 is the repository's single gate runner - "runs every
# quality gate CI runs, locally" - so a land gate, a pre-push and a release
# all mean the same thing, defined once in that script.
#
# -Where local: the devcloud workspace `vitals-win` is missing (it 404s), and
# a land gate must not depend on a machine that is not there, so every lane
# runs here. -SkipPerf: the release-build overhead budget fails on a saturated
# workstation by design (vitals-win tests/overhead.rs measures the load it
# runs under, 127.5 ms against a 120 ms debug budget at 100% system-busy), and
# CI's hosted runner is the authority for it.
#
# Bootstraps node_modules like titi's scripts/land_gate.ps1: agentq runs a
# land gate in a freshly reset slot and installs dependencies only when the
# topic touches the lockfile, so a topic that does not would otherwise reach
# `pnpm` with no node_modules and block every land.
$ErrorActionPreference = 'Stop'

# Anchor on this script's own location so the gate behaves identically however
# agentq invokes it.
$root = Split-Path -Parent $PSScriptRoot
Push-Location $root
try {
    if (-not (Test-Path (Join-Path $root 'node_modules'))) {
        'land gate: node_modules absent - pnpm install --frozen-lockfile --prefer-offline'
        & pnpm install --frozen-lockfile --prefer-offline
        if ($LASTEXITCODE -ne 0) {
            "land gate FAILED: pnpm install exited with code $LASTEXITCODE"
            exit $LASTEXITCODE
        }
    }
    & pwsh -NoProfile -File scripts/verify.ps1 -Where local -SkipPerf
    $code = $LASTEXITCODE
}
finally {
    Pop-Location
}
if ($code -ne 0) {
    "land gate FAILED: scripts/verify.ps1 exited with code $code"
    exit $code
}
'land gate passed'
exit 0
