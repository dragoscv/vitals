<#
.SYNOPSIS
    Proves scripts/check-tracker-freshness.ps1 fails when it should, by feeding
    it small CSV fixtures.

.DESCRIPTION
    A gate that always passes is worse than no gate: it turns "the open rows are
    dated and fresh" into a green tick nobody has earned. This drives the gate
    against fixtures written on the spot and asserts the exact failure each rule
    exists for, so the two rules are shown to be non-vacuous:

      * rule (a): an `in-progress` row whose newest date is old is FLAGGED as
        stale, and the age it reports is right;
      * rule (b): an open row with no date at all is FLAGGED as undated.

    It also pins the boundaries that make the gate safe to leave on: a recent
    open row passes, a `blocked` row is exempt from freshness but must still be
    dated, a `done` row is never judged however old or undated its history, a
    quoted field carrying a comma does not shift the columns, and -MaxAgeDays
    moves the freshness line.

    No test runner exists for scripts/ in this repo, so this is a standalone
    `pwsh` script (the pattern the prompt allows when nothing else fits). It
    exits non-zero when any assertion fails, and prints one line per check.

    Run: pwsh -NoProfile -File scripts/check-tracker-freshness.test.ps1
#>
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
# A red gate is the whole point: half the assertions here run the child and
# expect it to exit non-zero. PowerShell 7.3+ can promote a native command's
# non-zero exit into a terminating error while ErrorActionPreference is Stop,
# which would kill the suite on its first red fixture instead of asserting on
# it. Off, so a non-zero exit is data, not a crash.
$PSNativeCommandUseErrorActionPreference = $false
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$gate = Join-Path $PSScriptRoot 'check-tracker-freshness.ps1'
if (-not (Test-Path -LiteralPath $gate)) {
    Write-Host "cannot test a gate that is not there: $gate"
    exit 1
}

# Fixtures are written to the OS temp directory and removed in a `finally`: they
# are throwaway inputs to a child process, not repo scratch, and leaving them
# next to the repository would make them look like a deliverable. The directory
# is unique per run so two agents running the suite cannot read each other's
# files, and it is deleted whatever the outcome.
$fixtureDir = Join-Path ([System.IO.Path]::GetTempPath()) ("vitals-freshness-test-" + [guid]::NewGuid().ToString('N'))
[void](New-Item -ItemType Directory -Path $fixtureDir -Force)

$failures = 0
$passed = 0

function Assert-True {
    param([bool]$Condition, [string]$Message)
    if ($Condition) {
        $script:passed++
        Write-Host "ok  - $Message"
    } else {
        $script:failures++
        Write-Host "FAIL - $Message"
    }
}

$header = 'id,slice,category,title,detail,decision,status,verification'

function New-Fixture {
    # A fresh file per fixture, so a failure cannot be a stale read of the
    # previous one. Written LF and without a BOM: the gate's reader must cope
    # with the real file's endings, and a fixture that silently differed would
    # test a file nobody has.
    param([string]$Body)
    $path = Join-Path $fixtureDir ([guid]::NewGuid().ToString('N') + '.csv')
    [System.IO.File]::WriteAllText($path, $header + "`n" + $Body, [System.Text.UTF8Encoding]::new($false))
    return $path
}

function Invoke-Gate {
    param([string]$Csv, [int]$MaxAgeDays = 0)
    $argv = @('-NoProfile', '-File', $gate, '-Csv', $Csv)
    if ($MaxAgeDays -gt 0) { $argv += @('-MaxAgeDays', $MaxAgeDays) }
    $out = & pwsh @argv 2>&1
    return [pscustomobject]@{ Code = $LASTEXITCODE; Output = ($out -join "`n") }
}

# Dates relative to now, so the suite keeps meaning as the calendar moves on.
$today = [datetime]::UtcNow.Date
$old = $today.AddDays(-400).ToString('yyyy-MM-dd')
$forty = $today.AddDays(-40).ToString('yyyy-MM-dd')
$recent = $today.AddDays(-2).ToString('yyyy-MM-dd')

try {
    # ── clean tree: nothing open that is undated or stale ───────────────────
    $ok = New-Fixture @"
S1-01,S1,store,Blocked and current,d,D1,blocked,re-checked the store $recent
S1-02,S1,store,Done with no date,d,D1,done,nothing to prove here
S1-03,S1,store,Done and ancient,d,D1,done,gates green $old
"@
    $r = Invoke-Gate -Csv $ok
    Assert-True ($r.Code -eq 0) "a clean tree exits 0 (got $($r.Code))"
    Assert-True ($r.Output -match 'check-tracker-freshness: 0 problem\(s\)') "a clean tree prints 0 problem(s)"

    # ── rule (a), the mutation that must go red ─────────────────────────────
    $stale = New-Fixture "S2-01,S2,release,Stale open claim,d,D1,in-progress,certification pending $old`n"
    $r = Invoke-Gate -Csv $stale
    Assert-True ($r.Code -eq 1) "a stale in-progress row exits 1 (got $($r.Code))"
    Assert-True ($r.Output -match 'stale open row') "a stale in-progress row is FLAGGED as stale open row"
    Assert-True ($r.Output -match "is 400 days old") "the reported age is right (400 days)"

    # ── rule (b), no date anywhere ──────────────────────────────────────────
    $undated = New-Fixture "S3-01,S3,store,Undated open claim,d,D1,todo,looking into it`n"
    $r = Invoke-Gate -Csv $undated
    Assert-True ($r.Code -eq 1) "an undated open row exits 1 (got $($r.Code))"
    Assert-True ($r.Output -match 'undated open row') "an undated todo row is FLAGGED as undated open row"

    # ── rule (b) reaches blocked rows too ───────────────────────────────────
    $undatedBlocked = New-Fixture "S4-01,S4,apple,Blocked with no date,d,D1,blocked,waiting on Apple`n"
    $r = Invoke-Gate -Csv $undatedBlocked
    Assert-True ($r.Code -eq 1) "an undated blocked row exits 1 (got $($r.Code))"
    Assert-True ($r.Output -match 'undated open row') "a blocked row with no date is FLAGGED (not a claim with no age)"

    # ── a blocked row is exempt from freshness, but must be dated ───────────
    $blockedOld = New-Fixture "S5-01,S5,apple,Blocked and old but dated,d,D1,blocked,answered Apple $old`n"
    $r = Invoke-Gate -Csv $blockedOld
    Assert-True ($r.Code -eq 0) "a blocked row with an old date passes (rule (a) spares it, got $($r.Code))"

    # ── a fresh open row is not flagged ─────────────────────────────────────
    $fresh = New-Fixture "S6-01,S6,store,Fresh open claim,d,D1,in-progress,certification started $recent`n"
    $r = Invoke-Gate -Csv $fresh
    Assert-True ($r.Code -eq 0) "a fresh in-progress row passes (got $($r.Code))"

    # ── -MaxAgeDays moves the line ──────────────────────────────────────────
    $fortyRow = New-Fixture "S7-01,S7,store,Forty days old,d,D1,in-progress,checked $forty`n"
    $r = Invoke-Gate -Csv $fortyRow
    Assert-True ($r.Code -eq 1) "40 days old is stale at the default 30 (got $($r.Code))"
    $r = Invoke-Gate -Csv $fortyRow -MaxAgeDays 60
    Assert-True ($r.Code -eq 0) "40 days old is fine at -MaxAgeDays 60 (got $($r.Code))"

    # ── a quoted field with a comma must not shift the columns ──────────────
    $quoted = New-Fixture ('S8-01,S8,store,Quoted detail,"a detail, with a comma",D1,in-progress,checked ' + $recent + "`n")
    $r = Invoke-Gate -Csv $quoted
    Assert-True ($r.Code -eq 0) "a quoted field with a comma keeps status and verification aligned (got $($r.Code))"
} finally {
    Remove-Item -LiteralPath $fixtureDir -Recurse -Force -ErrorAction SilentlyContinue
}

Write-Host "check-tracker-freshness.test: $passed passed, $failures failed"
exit [Math]::Min($failures, 255)
