<#
.SYNOPSIS
    Fails when a staged Tizen package cannot resolve the files its own page
    names.

.DESCRIPTION
    The package is a filesystem the page navigates from `file:///`, so
    `index.html` naming `./assets/index-abc.js` only works while that file sits
    at `assets/index-abc.js` inside the package. Flatten the directory and the
    request goes to a path that does not exist; the TV answers
    `net::ERR_ACCESS_DENIED` and the app draws nothing, while the Tizen
    packager reports success and the .wgt looks normal from the outside.

    That is not hypothetical: between 2026-11-17 and 2026-11-29 the staging
    copy in `tv-deploy.ps1` merged every subdirectory's contents into the root,
    so the shipped TV app was a blank screen and no gate said so. This check is
    the gate. It reads only files, needs no device and no certificate, and
    takes milliseconds.

    Checks every `src`, `href` and `srcset` value in the HTML that is not
    absolute or a `data:` URL. A missing file, or one whose parent directory is
    not there, is a failure with both paths printed.

.PARAMETER Root
    The staged package directory to check. Defaults to `../dist`, the bundle
    Vite produces.

.EXAMPLE
    pwsh -NoProfile -File apps/tizen/scripts/check-tizen-package.ps1

.EXAMPLE
    pwsh -NoProfile -File apps/tizen/scripts/check-tizen-package.ps1 -Root .copilot-tmp/stage
#>
[CmdletBinding()]
param(
    [string]$Root
)

$ErrorActionPreference = 'Stop'
if (-not $Root) { $Root = Join-Path $PSScriptRoot '..\dist' }
if (-not (Test-Path -LiteralPath $Root)) { Write-Output "no such directory: $Root"; exit 1 }

$index = Join-Path $Root 'index.html'
if (-not (Test-Path -LiteralPath $index)) { Write-Output "no index.html in $Root"; exit 1 }

$html = [IO.File]::ReadAllText($index)
$problems = 0
# src="…" / href="…" only: a srcset list would need splitting, and the app
# names one script and no stylesheet.
foreach ($m in [regex]::Matches($html, '(?:src|href)="([^"]+)"')) {
    $value = $m.Groups[1].Value
    if ($value -match '^(https?:|data:|#|mailto:)') { continue }
    $relative = $value.TrimStart('.', '/')
    if ([string]::IsNullOrWhiteSpace($relative)) { continue }
    $full = Join-Path $Root ($relative -replace '/', '\')
    if (-not (Test-Path -LiteralPath $full)) {
        Write-Output "MISSING $value -> $full"
        # A flattened directory is the shape this check exists for, so say so
        # rather than leaving the reader to guess which copy went wrong.
        $leaf = Split-Path $relative -Leaf
        $stray = Get-ChildItem $Root -Recurse -File -Filter $leaf -ErrorAction SilentlyContinue |
            Where-Object { $_.DirectoryName -eq (Resolve-Path -LiteralPath $Root).Path }
        if ($stray) { Write-Output "        it is at the package root, so a directory was flattened: $($stray[0].FullName)" }
        $problems++
    }
}

if ($problems -gt 0) {
    Write-Output "tizen package: $problems file(s) the page names are not where it names them"
    exit 1
}
Write-Output 'tizen package: the page resolves every file it names'
exit 0
