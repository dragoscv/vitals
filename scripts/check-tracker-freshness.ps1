<#
.SYNOPSIS
    Fails when an OPEN tracker row carries no date, or a date too old to be a
    claim anyone has re-verified.

.DESCRIPTION
    docs/tracker.csv is the file of record for what is still in flight, and an
    open row rots silently: its `verification` field records what was believed
    on some past day, and nothing re-reads it. Row S26-29 sat `in-progress`
    claiming the 1.6.0 Microsoft Store submission was "in certification" while
    the live store had already published it — a stale claim on an open row, with
    no gate anywhere that could notice.

    A CI gate cannot read a store console. The store's state is behind
    credentials this build does not hold and a network it cannot rely on, so the
    only honest thing this gate can do is catch what is DETECTABLE OFFLINE:
    whether an open row still carries a dated marker recent enough to have been
    re-checked. It is a freshness proxy, not a substitute for looking at the
    store — it cannot see that S26-29 is actually done, only that the row has
    aged past the point where someone should have looked.

    Two rules, so that a green run means the open rows are both DATED and FRESH:

      a. FRESHNESS — an open, not-yet-blocked row (`in-progress` or `todo`) must
         carry at least one ISO date in `verification` no older than
         -MaxAgeDays (default 30). Past that, the row's claim is only as good as
         its last re-verification, which is now N days ago.

      b. UNDATED OPEN CLAIM — any open row (`in-progress`, `todo` or `blocked`)
         must carry at least one ISO date in `verification` at all. A row with
         no date is a claim with no age, and an age-less claim can never go
         stale: it would sit there forever. That is the worse defect, so it is
         caught at every open status, blocked ones included.

    A `blocked` row is exempt from rule (a) on purpose: it is waiting on a third
    party (Apple, an owner decision), and demanding a fresh date on it would
    only force noise edits to a row whose blocker has not moved. It is still
    required to be dated by rule (b), so it cannot be a claim with no age.

    `done` and `dropped` rows are never judged. Their `verification` history
    legitimately quotes "STILL OPEN" text from the past, and the point of the
    gate is the OPEN rows: a closed row is history, and history is allowed to be
    old.

    Read-only, a few tens of milliseconds, one line per problem, and a final
    `check-tracker-freshness: N problem(s)` line. A clean tree prints that line
    and nothing else, so it is safe inside scripts/verify.ps1.

.PARAMETER Csv
    The tracker CSV. Default docs/tracker.csv. Point it at a copy (or a small
    fixture) to prove the gate fails without touching the real file.

.PARAMETER MaxAgeDays
    How old the newest dated marker on an open `in-progress`/`todo` row may be
    before it reads as stale. Default 30.

.EXAMPLE
    pwsh -NoProfile -File scripts/check-tracker-freshness.ps1

.EXAMPLE
    pwsh -NoProfile -File scripts/check-tracker-freshness.ps1 -Csv .copilot-tmp/tracker-small.csv -MaxAgeDays 7

.NOTES
    Exit code is the number of problems (capped at 255), so a wrapper can read
    how many there were; 0 means every open row is dated and fresh. The gate and
    its own mutation test are scripts/check-tracker-freshness.test.ps1.
#>
[CmdletBinding()]
param(
    [string]$Csv = 'docs/tracker.csv',
    [int]$MaxAgeDays = 30
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Resolve-UnderRoot {
    param([string]$Path)
    if ([System.IO.Path]::IsPathRooted($Path)) { return $Path }
    return (Join-Path $root $Path)
}

$csvPath = Resolve-UnderRoot $Csv

if (-not (Test-Path -LiteralPath $csvPath)) {
    Write-Host "$csvPath not found"
    exit 1
}

$problems = [System.Collections.Generic.List[string]]::new()

# A real CSV reader, not `-split ','` and not Import-Csv. A field here holds
# commas and `""` escapes (the `detail` column holds both, and newlines), and
# Import-Csv pads a row with too FEW fields to the header's width, so the very
# shapes this tracker is prone to — a field pasted twice, or a record split
# across lines — read as a correct row. This honours quotes, keeps newlines
# inside a quoted field, takes LF and CRLF endings alike, and remembers the
# physical line each record starts on so a problem can be found in an editor.
# Copied from check-tracker.ps1 so both gates read the CSV the same way.
function Read-CsvRecords {
    param(
        [string]$Text,
        # Handed the defects this reader cannot see for itself — see the
        # `$inQuotes` check at the end of the loop, which is the one shape that
        # makes a record vanish rather than look wrong.
        [System.Collections.Generic.List[string]]$Problems
    )
    $records = [System.Collections.Generic.List[object]]::new()
    $fields = [System.Collections.Generic.List[string]]::new()
    $sb = [System.Text.StringBuilder]::new()
    $inQuotes = $false
    $quoteOpenLine = 0
    $line = 1
    $recordLine = 1
    $i = 0
    $n = $Text.Length
    while ($i -lt $n) {
        $c = $Text[$i]
        if ($inQuotes) {
            if ($c -eq '"') {
                if (($i + 1) -lt $n -and $Text[$i + 1] -eq '"') {
                    [void]$sb.Append('"'); $i += 2
                } else {
                    $inQuotes = $false; $i += 1
                }
            } else {
                if ($c -eq "`n") { $line += 1 }
                [void]$sb.Append($c); $i += 1
            }
            continue
        }
        if ($c -eq '"') { $inQuotes = $true; $quoteOpenLine = $line; $i += 1; continue }
        if ($c -eq ',') { $fields.Add($sb.ToString()); [void]$sb.Clear(); $i += 1; continue }
        if ($c -eq "`r") { $i += 1; continue }
        if ($c -eq "`n") {
            $fields.Add($sb.ToString()); [void]$sb.Clear()
            $records.Add([pscustomobject]@{ Line = $recordLine; Fields = $fields.ToArray() })
            $fields = [System.Collections.Generic.List[string]]::new()
            $line += 1; $recordLine = $line
            $i += 1; continue
        }
        [void]$sb.Append($c); $i += 1
    }
    # The file carries no trailing newline, so the last record is still in
    # flight when the loop ends.
    if ($sb.Length -gt 0 -or $fields.Count -gt 0) {
        $fields.Add($sb.ToString())
        $records.Add([pscustomobject]@{ Line = $recordLine; Fields = $fields.ToArray() })
    }
    # The defect this reader must report itself: an unterminated quote does not
    # make a record look wrong, it makes every later record disappear into this
    # one — and a vanished row is exactly what this gate exists to notice (an
    # open row that simply is not there reads as an open row that is fine).
    # `-ne $null`, not a bare truthiness test: an empty List[string] converts to
    # `$false`, so the obvious `-and $Problems` would skip this report until some
    # earlier check had already added a problem.
    if ($inQuotes -and $null -ne $Problems) {
        $Problems.Add("${Csv}: the file ends inside a quoted field opened on line $quoteOpenLine - a closing quote is missing, so the rest of the file was swallowed into that one field and no record after it exists as far as this gate is concerned")
    }
    return $records
}

$csvText = [System.IO.File]::ReadAllText($csvPath)
$records = @(Read-CsvRecords -Text $csvText -Problems $problems)
if ($records.Count -eq 0) {
    Write-Host "${Csv} is empty"
    exit 1
}

# The columns this gate reads. Verified by name rather than by position: the
# header is the file's own contract, and reading `verification` by a fixed index
# would silently judge the wrong column the day a column is inserted.
$header = $records[0].Fields
$col = @{}
for ($i = 0; $i -lt $header.Count; $i++) {
    $name = $header[$i].Trim()
    if (-not $col.ContainsKey($name)) { $col[$name] = $i }
}
$needed = @('id', 'status', 'verification')
$missing = @($needed | Where-Object { -not $col.ContainsKey($_) })
if ($missing.Count) {
    $problems.Add("${Csv}: header is missing column(s) $($missing -join ', ') — nothing can be checked without them")
    $problems | ForEach-Object { Write-Host $_ }
    Write-Host "check-tracker-freshness: $($problems.Count) problem(s)"
    exit [Math]::Min($problems.Count, 255)
}

# The statuses the rules speak about. `blocked` is open for rule (b) but exempt
# from rule (a): see the note at the top of the file.
$openStatuses = @('in-progress', 'todo', 'blocked')
$freshnessStatuses = @('in-progress', 'todo')

# A dated marker is an ISO calendar date and nothing looser. The regex is
# bounded (\b...\b) so a 2026-11-290 or a 12026-11-29 cannot pass as one, and
# the candidate is parsed as a real date so 2026-13-45 is not counted as one.
$datePattern = '\b(\d{4})-(\d{2})-(\d{2})\b'

# Today, in UTC, at day grain. The tracker is written by hand on a machine in
# whatever zone; UTC keeps the gate's verdict from depending on when in the day
# it runs.
$today = [datetime]::UtcNow.Date

function Get-IsoDates {
    # Every valid ISO date found in a field, deduplicated by value. Invalid
    # calendar dates that match the shape are dropped rather than counted.
    param([string]$Text)
    if ([string]::IsNullOrWhiteSpace($Text)) { return @() }
    $found = [System.Collections.Generic.HashSet[datetime]]::new()
    foreach ($m in [regex]::Matches($Text, $datePattern)) {
        $d = [datetime]::MinValue
        if ([datetime]::TryParseExact($m.Value, 'yyyy-MM-dd', [System.Globalization.CultureInfo]::InvariantCulture, [System.Globalization.DateTimeStyles]::None, [ref]$d)) {
            [void]$found.Add($d.Date)
        }
    }
    return @($found)
}

for ($r = 1; $r -lt $records.Count; $r++) {
    $rec = $records[$r]
    $f = $rec.Fields
    $id = if ($col.id -lt $f.Count) { $f[$col.id] } else { '' }
    $status = if ($col.status -lt $f.Count) { $f[$col.status] } else { '' }
    $verification = if ($col.verification -lt $f.Count) { $f[$col.verification] } else { '' }

    # Only the open rows are judged; `done`/`dropped` history is allowed to be
    # old, and is where the "STILL OPEN" quotes live. Case-sensitive: the status
    # vocabulary is lowercase, and `-contains` on the array is already ordinal.
    if ($status -cnotin $openStatuses) { continue }

    $label = if ($id) { $id } else { "row $r" }
    $where = "docs/tracker.csv:${label}:"
    $dates = Get-IsoDates -Text $verification

    if ($dates.Count -eq 0) {
        # Rule (b): an open row with no date is a claim with no age, and one
        # that can never go stale. Reported for every open status, `blocked`
        # included.
        $problems.Add("$where undated open row (status '$status', line $($rec.Line)) - its verification field holds no ISO date, so nothing can tell whether the claim is old")
        continue
    }

    # Rule (a): only the statuses that are not waiting on a third party.
    if ($status -cnotin $freshnessStatuses) { continue }

    $newest = $dates | Sort-Object -Descending | Select-Object -First 1
    $age = [int]($today - $newest).TotalDays
    if ($age -gt $MaxAgeDays) {
        $problems.Add("$where stale open row (status '$status', line $($rec.Line)) - newest dated marker $($newest.ToString('yyyy-MM-dd')) is $age days old (older than $MaxAgeDays)")
    }
}

foreach ($p in $problems) { Write-Host $p }
Write-Host "check-tracker-freshness: $($problems.Count) problem(s)"
exit [Math]::Min($problems.Count, 255)
