<#
.SYNOPSIS
  Test / build / upload the Vitals iPhone app (apps/ios) on the devcloud macOS VM vmui-mac.

.DESCRIPTION
  Ships the COMMITTED apps/ios tree at -Ref (git archive, never the dirty
  working tree) to the guest over Tailscale SSH, then runs
  apps/ios/scripts/build.sh there. For -Mode upload the App Store Connect API
  key is read from Secret Manager (project dragos-devcloud, shared by every
  repo that publishes to Apple), copied to the guest as a 0600 file and deleted
  in the same remote command; nothing secret is printed or written to the repo.
  Build number = commit count of -Ref, so every upload is unique and ordered.

.EXAMPLE
  pwsh -NoProfile -File scripts/ios-build.ps1 -Mode test
  pwsh -NoProfile -File scripts/ios-build.ps1 -Mode upload -Ref origin/main
#>
[CmdletBinding()]
param(
  [ValidateSet('test', 'build', 'upload')] [string]$Mode = 'build',
  [string]$Ref = 'HEAD',
  [string]$GuestHost = '100.106.244.19',
  [int]$GuestPort = 10022,
  [string]$GuestUser = 'dragos',
  [string]$Key = (Join-Path $HOME '.ssh\id_ed25519_macvm'),
  [string]$Project = 'dragos-devcloud'
)
$ErrorActionPreference = 'Stop'
$repo = (git rev-parse --show-toplevel).Trim()
$sha = (git -C $repo rev-parse --short=12 "$Ref^{commit}").Trim()
$tmp = Join-Path $repo ".copilot-tmp\ios-build\$sha"
New-Item -ItemType Directory -Force -Path $tmp | Out-Null
$ssh = @('-o', 'BatchMode=yes', '-o', 'ConnectTimeout=20', '-o', 'ServerAliveInterval=30', '-i', $Key, '-p', "$GuestPort")
$target = "$GuestUser" + [char]64 + "$GuestHost"

function Invoke-Guest([string]$cmd) {
  & ssh @ssh $target $cmd
  if ($LASTEXITCODE -ne 0) { throw "guest command failed ($LASTEXITCODE)" }
}

$st = (gcloud compute instances describe vmui-mac --zone europe-central2-a --project $Project --format='value(status)' 2>$null)
if ($st -ne 'RUNNING') {
  Write-Host "vmui-mac is $st -> starting"
  & pwsh -NoProfile -File 'E:\gh\vmui\infra\devcloud\mac\mac-gce.ps1' -Start
}
$ok = $false
for ($i = 0; $i -lt 30 -and -not $ok; $i++) {
  & ssh @ssh $target 'true' 2>$null
  $ok = $LASTEXITCODE -eq 0
  if (-not $ok) { Start-Sleep -Seconds 10 }
}
if (-not $ok) { throw "guest ssh not reachable at ${GuestHost}:$GuestPort" }

# A resumed GCE Mac keeps its old clock; Apple then rejects the API-key JWT
# with an opaque 401 on listTeams. Fix: sudo sntp -sS time.apple.com on the guest.
$guestEpoch = [long]((& ssh @ssh $target 'date -u +%s') | Select-Object -Last 1)
$skew = [math]::Abs($guestEpoch - [DateTimeOffset]::UtcNow.ToUnixTimeSeconds())
if ($skew -gt 120) { throw "guest clock is off by $skew s - run 'sudo sntp -sS time.apple.com' on the Mac" }

$tar = Join-Path $tmp 'ios.tar'
git -C $repo -c core.autocrlf=false -c core.eol=lf archive --format=tar -o $tar "${sha}:apps/ios"
$remote = "vitals-ios/$sha"
Invoke-Guest "rm -rf ~/$remote && mkdir -p ~/$remote"
& scp -q -o BatchMode=yes -i $Key -P $GuestPort $tar "${target}:$remote/ios.tar"
if ($LASTEXITCODE -ne 0) { throw 'scp failed' }
Invoke-Guest "cd ~/$remote && tar -xf ios.tar && rm ios.tar"

$build = (git -C $repo rev-list --count $sha).Trim()
$log = Join-Path $tmp "$Mode.log"
if ($Mode -ne 'upload') {
  & ssh @ssh $target "cd ~/$remote && BUILD_NUMBER=$build bash scripts/build.sh $Mode" *>&1 | Tee-Object -FilePath $log
  $rc = $LASTEXITCODE
} else {
  $p8 = Join-Path $tmp 'k.p8'
  $p12 = Join-Path $tmp 'd.p12'
  $pwf = Join-Path $tmp 'p12.pw'
  try {
    gcloud secrets versions access latest --secret=apple-asc-key-p8 --project $Project --out-file=$p8 2>$null
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path $p8)) { throw 'secret apple-asc-key-p8 missing' }
    $kid = (gcloud secrets versions access latest --secret=apple-asc-key-id --project $Project 2>$null).Trim()
    $iss = (gcloud secrets versions access latest --secret=apple-asc-issuer --project $Project 2>$null).Trim()
    $team = (gcloud secrets versions access latest --secret=apple-team-id --project $Project 2>$null).Trim()
    if ($kid -notmatch '^[A-Z0-9]{8,12}$' -or $team -notmatch '^[A-Z0-9]{10}$' -or $iss -notmatch '^[0-9a-f-]{36}$') { throw 'ASC ids have an unexpected shape' }
    & scp -q -o BatchMode=yes -i $Key -P $GuestPort $p8 "${target}:$remote/.k.p8"
    if ($LASTEXITCODE -ne 0) { throw 'scp key failed' }
    # The signing identity an App Store archive needs. Without it xcodebuild
    # tries to create a distribution certificate itself and reports the failure
    # as an authentication error, which is how this went unexplained for four
    # attempts (2026-11-18): the guest's build keychain held only an Apple
    # Development identity, while notarytool authenticated fine with the same
    # key. Optional: an absence is a warning, not a stop, because a future
    # guest may already carry the identity.
    $distEnv = ''
    gcloud secrets versions access latest --secret=apple-distribution-p12 --project $Project --out-file=$p12 2>$null
    gcloud secrets versions access latest --secret=apple-signing-p12-password --project $Project --out-file=$pwf 2>$null
    if ((Test-Path $p12) -and (Test-Path $pwf) -and (Get-Item $p12).Length -gt 0) {
      & scp -q -o BatchMode=yes -i $Key -P $GuestPort $p12 "${target}:$remote/.d.p12"
      if ($LASTEXITCODE -ne 0) { throw 'scp p12 failed' }
      & scp -q -o BatchMode=yes -i $Key -P $GuestPort $pwf "${target}:$remote/.p12pw"
      if ($LASTEXITCODE -ne 0) { throw 'scp p12 password failed' }
    } else {
      Write-Warning 'distribution p12 unavailable; an App Store archive may fail to sign'
    }
    # The values travel in a FILE the script sources, never as `X=y` words on
    # the ssh command line: PowerShell rewrites those on the way out, and on
    # 2026-11-18 it turned ASC_DIST_PW into a bare path the remote shell tried
    # to execute ("zsh:1: permission denied: .../.d.p12"). A file is also LF,
    # no BOM, as anything destined for Linux must be.
    # The four App Store profiles, fetched (created once) from the API here:
    # the guest's Xcode 26.6 could no longer regenerate them, so the archive
    # signs manually against these instead of calling the provisioning
    # service (2026-11-18).
    $ppDir = Join-Path $tmp 'profiles'
    New-Item -ItemType Directory -Force -Path $ppDir | Out-Null
    $map = & node (Join-Path $repo 'scripts\ios-appstore-profiles.mjs') $ppDir | Select-Object -Last 1
    if ($LASTEXITCODE -ne 0 -or -not $map) { throw 'App Store profile fetch failed' }
    $pm = $map | ConvertFrom-Json
    Invoke-Guest "rm -rf ~/$remote/profiles"
    & scp -q -r -o BatchMode=yes -i $Key -P $GuestPort $ppDir "${target}:$remote/"
    if ($LASTEXITCODE -ne 0) { throw 'scp profiles failed' }

    $envFile = Join-Path $tmp '.iosenv'
    $lines = @(
      'export DEVELOPMENT_TEAM=' + $team
      'export ASC_KEY_ID=' + $kid
      'export ASC_ISSUER_ID=' + $iss
      'export ASC_KEY_PATH="$PWD/.k.p8"'
      'export BUILD_NUMBER=' + $build
      'export VITALS_CODE_SIGN_STYLE=Manual'
      'export VITALS_PP_DIR="$PWD/profiles"'
      "export VITALS_PROFILE_APP='" + $pm.'app.vitals.ios'.name + "'"
      "export VITALS_PROFILE_WATCH='" + $pm.'app.vitals.ios.watchkitapp'.name + "'"
      "export VITALS_PROFILE_WIDGET='" + $pm.'app.vitals.ios.widget'.name + "'"
      "export VITALS_PROFILE_WATCHWIDGET='" + $pm.'app.vitals.ios.watchkitapp.widget'.name + "'"
    )
    if (Test-Path (Join-Path $tmp 'd.p12')) {
      $lines += 'export ASC_DIST_P12="$PWD/.d.p12"'
      $lines += 'export ASC_DIST_PW="$PWD/.p12pw"'
    }
    $text = ($lines -join "`n") + "`n"
    [IO.File]::WriteAllText($envFile, $text, [Text.UTF8Encoding]::new($false))
    & scp -q -o BatchMode=yes -i $Key -P $GuestPort $envFile "${target}:$remote/.iosenv"
    if ($LASTEXITCODE -ne 0) { throw 'scp env file failed' }
  } finally {
    Remove-Item $p8, $p12, $pwf -Force -ErrorAction SilentlyContinue
  }
  # Ids are not secret; the .p8 is, and it is removed whatever build.sh returns.
  $cmd = "cd ~/$remote && chmod 600 .k.p8 .d.p12 .p12pw .iosenv 2>/dev/null; bash scripts/build.sh upload; rc=`$?; rm -f .k.p8 .d.p12 .p12pw .iosenv; exit `$rc"
  & ssh @ssh $target $cmd *>&1 | Tee-Object -FilePath $log
  $rc = $LASTEXITCODE
}
Write-Host "ios-build $Mode @ $sha (build $build) -> rc=$rc (log $log)"

# An upload leaves the build in the account; the version it belongs to still has
# to be told. That was a manual three-call step until 2026-12-02, and it is
# exactly the step a release with two platforms forgets — so it happens here,
# after a successful upload only. A failure to attach is reported as a failure:
# a build nobody attached is not a release.
if ($Mode -eq 'upload' -and $rc -eq 0) {
  $want = (Select-String -Path (Join-Path $repo 'apps\ios\project.yml') -Pattern "^\s*MARKETING_VERSION:\s*'?([^'\r\n#]+?)'?\s*$").Matches[0].Groups[1].Value.Trim()
  Write-Host "attach: build $build -> iOS $want"
  & node (Join-Path $repo 'scripts\apple-attach-build.mjs') --platform ios --version $want
  if ($LASTEXITCODE -ne 0) { $rc = $LASTEXITCODE }
}
exit $rc
