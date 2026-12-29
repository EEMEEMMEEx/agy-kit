[CmdletBinding(PositionalBinding=$false)]
param(
  [ValidateSet('Install','Uninstall')][string]$Mode='Install',
  [switch]$DryRun,
  [string]$PayloadDir='',
  [string]$StateDir='',
  [Alias('Home')][string]$TargetHome='',
  [Parameter(ValueFromRemainingArguments=$true)][string[]]$Arguments=@()
)
$ErrorActionPreference = 'Stop'

$isPiped = [string]::IsNullOrWhiteSpace($PSScriptRoot)
$modeExplicit = $PSBoundParameters.ContainsKey('Mode')
if (-not $Arguments) { $Arguments = @() }

if ($Arguments.Count -eq 0 -and $env:AGY_KIT_ARGS) {
  $Arguments = @($env:AGY_KIT_ARGS -split '\s+' | Where-Object { $_ -ne '' })
}
if (-not $modeExplicit -and $Arguments.Count -gt 0) {
  if ($Arguments[0] -eq 'Install' -or $Arguments[0] -eq 'Uninstall') {
    $Mode = if ($Arguments[0] -eq 'Uninstall') { 'Uninstall' } else { 'Install' }
    $modeExplicit = $true
    $Arguments = @($Arguments | Select-Object -Skip 1)
  } elseif ($Arguments[0] -eq '--uninstall') {
    $Mode = 'Uninstall'
    $modeExplicit = $true
    $Arguments = @($Arguments | Select-Object -Skip 1)
  }
}
if (-not $modeExplicit -and $env:AGY_KIT_MODE -and ($env:AGY_KIT_MODE -eq 'Install' -or $env:AGY_KIT_MODE -eq 'Uninstall')) {
  $Mode = if ($env:AGY_KIT_MODE -eq 'Uninstall') { 'Uninstall' } else { 'Install' }
}

$dryRunRequested = [bool]$DryRun
$allowTempDownloadRequested = $false
$resolvedPayloadDir = $PayloadDir
$resolvedStateDir = $StateDir
$resolvedTargetHome = $TargetHome
$jsonRequested = $false
$filteredArgs = New-Object System.Collections.Generic.List[string]
for ($i = 0; $i -lt $Arguments.Count; $i += 1) {
  $tok = $Arguments[$i]
  if ($tok -eq '--dry-run') { $dryRunRequested = $true; continue }
  if ($tok -eq '--allow-temp-download' -or $tok -ieq '-AllowTempDownload') { $allowTempDownloadRequested = $true; continue }
  if ($tok -eq '--json') { $jsonRequested = $true; $filteredArgs.Add($tok); continue }
  if ($tok -eq '--payload-dir' -and $i + 1 -lt $Arguments.Count) { $resolvedPayloadDir = $Arguments[++$i]; continue }
  if ($tok -like '--payload-dir=*') { $resolvedPayloadDir = $tok.Substring('--payload-dir='.Length); continue }
  if ($tok -eq '--state-dir' -and $i + 1 -lt $Arguments.Count) { $resolvedStateDir = $Arguments[++$i]; continue }
  if ($tok -like '--state-dir=*') { $resolvedStateDir = $tok.Substring('--state-dir='.Length); continue }
  if ($tok -eq '--home' -and $i + 1 -lt $Arguments.Count) { $resolvedTargetHome = $Arguments[++$i]; continue }
  if ($tok -like '--home=*') { $resolvedTargetHome = $tok.Substring('--home='.Length); continue }
  $filteredArgs.Add($tok)
}
$Arguments = @($filteredArgs.ToArray())
$reapplyFlags = @('--reapply', '--auto', '--check', '--install-autostart', '--remove-autostart', '--autostart-status')
$reapplyRequested = @($Arguments | Where-Object { $reapplyFlags -contains $_ }).Count -gt 0
$repairRequested = $Arguments -contains '--repair'

function Fail-Installer([string]$Message) {
  if ($isPiped) {
    throw $Message
  }
  Write-Error $Message
  exit 1
}

function Resolve-NodeRuntime {
  $candidates = @()
  $foundNode = Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($foundNode -and $foundNode.Source) { $candidates += $foundNode.Source }

  $appData = if ($env:APPDATA) { $env:APPDATA } else { Join-Path $env:USERPROFILE 'AppData\Roaming' }
  $candidates += (Join-Path $appData 'Antigravity\bin\agy-node.exe')
  $candidates += (Join-Path $appData 'Antigravity\bin\agy-node.cmd')

  foreach ($candidate in $candidates) {
    if (-not (Test-Path -LiteralPath $candidate -PathType Leaf)) { continue }
    $ver = $null
    try {
      $ver = & $candidate --version 2>$null
    } catch {
      continue
    }
    if ($LASTEXITCODE -eq 0 -and "$ver".Trim() -match '^v(\d+)\.(\d+)\.\d+') {
      $major = [int]$Matches[1]
      $minor = [int]$Matches[2]
      if ($major -gt 22 -or ($major -eq 22 -and $minor -ge 13)) {
        return $candidate
      }
    }
  }
  return $null
}

function Get-BloodPlatformTag {
  $osName = 'linux'
  try {
    if ($env:OS -eq 'Windows_NT' -or [System.Environment]::OSVersion.Platform -eq [System.PlatformID]::Win32NT) {
      $osName = 'win32'
    } elseif ([System.Runtime.InteropServices.RuntimeInformation]::IsOSPlatform([System.Runtime.InteropServices.OSPlatform]::OSX)) {
      $osName = 'darwin'
    }
  } catch {
    if ($env:OS -eq 'Windows_NT') { $osName = 'win32' }
  }
  $archName = 'x64'
  $rawArch = if ($env:PROCESSOR_ARCHITECTURE) { $env:PROCESSOR_ARCHITECTURE.ToLowerInvariant() } else { '' }
  if ($rawArch -eq 'arm64' -or $rawArch -eq 'aarch64') { $archName = 'arm64' }
  elseif ($rawArch -eq 'x86' -or $rawArch -eq 'i386') { $archName = 'ia32' }
  elseif ($rawArch -eq 'arm') { $archName = 'arm' }
  return "$osName-$archName"
}

# Collapses trailing separators without corrupting filesystem roots such as
# "/" or "C:\".
function Normalize-InstallPath {
  param([string]$Path)
  if ([string]::IsNullOrWhiteSpace($Path)) { return $Path }
  $value = $Path.Trim()
  $trimmed = $value.TrimEnd('\', '/')
  if ([string]::IsNullOrEmpty($trimmed)) { return $value.Substring(0, 1) }
  if ($trimmed -match '^[A-Za-z]:$') { return $trimmed + '\' }
  return $trimmed
}

function Test-ReparsePoint {
  param([string]$Path)
  $item = Get-Item -LiteralPath $Path -Force -ErrorAction SilentlyContinue
  if (-not $item) { return $false }
  return (($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0)
}

function Test-DirectoryEmpty {
  param([string]$Path)
  if (-not (Test-Path -LiteralPath $Path -PathType Container)) { return $false }
  try {
    $children = @(Get-ChildItem -LiteralPath $Path -Force -ErrorAction Stop)
    return ($children.Count -eq 0)
  } catch {
    return $false
  }
}

function Test-AgyKitInstallation {
  param([string]$Path)
  if (Test-Path -LiteralPath (Join-Path $Path '.agy-kit-install')) { return $true }
  $cliEntry = Join-Path $Path 'packages\cli\bin\agy-kit.mjs'
  $pkgFile = Join-Path $Path 'package.json'
  if (-not (Test-Path -LiteralPath $cliEntry -PathType Leaf)) { return $false }
  if (-not (Test-Path -LiteralPath $pkgFile -PathType Leaf)) { return $false }
  try {
    $meta = Get-Content -LiteralPath $pkgFile -Raw -ErrorAction Stop | ConvertFrom-Json
  } catch {
    return $false
  }
  if (-not $meta) { return $false }
  return ($meta.name -eq 'agy-kit')
}

# Refuses to touch an existing directory that is not an agy-kit installation.
# Runs before anything is deleted or moved.
function Assert-ReplaceableInstallDir {
  param([string]$Path)
  if (Test-ReparsePoint -Path $Path) {
    Fail-Installer "AGY_KIT_HOME ($Path) is a symbolic link or reparse point. Refusing to install into it; point AGY_KIT_HOME at a real directory."
  }
  if (-not (Test-Path -LiteralPath $Path)) { return }
  if (Test-DirectoryEmpty -Path $Path) { return }
  if (Test-AgyKitInstallation -Path $Path) { return }
  Fail-Installer "AGY_KIT_HOME ($Path) already exists and is not an agy-kit installation. Refusing to delete it; set AGY_KIT_HOME to another directory or remove it manually."
}

function Write-InstallMarker {
  param([string]$PayloadDir, [string]$Version)
  $stamp = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
  $lines = @(
    '# agy-kit installation marker. Do not edit.',
    'name=agy-kit',
    "version=$Version",
    "installed_at=$stamp"
  )
  Set-Content -LiteralPath (Join-Path $PayloadDir '.agy-kit-install') -Value $lines -Encoding ASCII
}

# Rewrites the installed plugin overview files and refreshes receipt hashes
# after a successful install so Antigravity never shows a stale cached copy.
function Update-PluginOverview {
  param([string]$RepoRoot, [string]$Runtime, [string]$HomeDir)
  if (-not $RepoRoot) { return }
  $refreshScript = Join-Path $RepoRoot 'scripts\refresh-plugin-overview.mjs'
  if (-not (Test-Path -LiteralPath $refreshScript -PathType Leaf)) { return }
  $pluginManifest = Join-Path $HomeDir '.gemini\config\plugins\agy-kit\plugin.json'
  if (-not (Test-Path -LiteralPath $pluginManifest -PathType Leaf)) { return }
  $refreshArgs = @($refreshScript)
  if ($HomeDir) { $refreshArgs += @('--home', $HomeDir) }
  try {
    & $Runtime @refreshArgs | Out-Null
    if ($LASTEXITCODE -ne 0) {
      Write-Warning 'Unable to refresh the installed plugin overview. Reinstall the plugin and reopen Antigravity.'
    }
  } catch {
    Write-Warning "Unable to refresh the installed plugin overview: $($_.Exception.Message)"
  }
}

# Transactional swap: stage the payload as <dir>.new.<id>, move the previous
# installation to <dir>.old.<id>, activate the new payload, then drop .old.
# Any failure after the previous installation moved aside restores it.
function Install-PayloadAtomically {
  param([string]$PayloadDir, [string]$InstallDir)
  $id = '{0}-{1}' -f $PID, ([DateTime]::UtcNow.ToString('yyyyMMddHHmmssfff'))
  $newPath = "$InstallDir.new.$id"
  $oldPath = "$InstallDir.old.$id"
  $parent = Split-Path -Parent $InstallDir
  if ($parent -and -not (Test-Path -LiteralPath $parent)) {
    New-Item -ItemType Directory -Path $parent -Force | Out-Null
  }
  foreach ($stale in @($newPath, $oldPath)) {
    if (Test-Path -LiteralPath $stale) {
      Remove-Item -LiteralPath $stale -Recurse -Force
    }
  }

  try {
    Move-Item -LiteralPath $PayloadDir -Destination $newPath -ErrorAction Stop
  } catch {
    if (Test-Path -LiteralPath $newPath) {
      Remove-Item -LiteralPath $newPath -Recurse -Force -ErrorAction SilentlyContinue
    }
    Fail-Installer "Unable to stage the new installation at $newPath. $($_.Exception.Message)"
  }

  if (-not (Test-Path -LiteralPath $InstallDir) -and -not (Test-ReparsePoint -Path $InstallDir)) {
    try {
      Move-Item -LiteralPath $newPath -Destination $InstallDir -ErrorAction Stop
      return
    } catch {
      if (Test-Path -LiteralPath $newPath) {
        Remove-Item -LiteralPath $newPath -Recurse -Force -ErrorAction SilentlyContinue
      }
      Fail-Installer "Unable to move the new installation into $InstallDir. $($_.Exception.Message)"
    }
  }

  # Revalidate immediately before moving in case the target changed during download/extraction.
  Assert-ReplaceableInstallDir -Path $InstallDir

  try {
    Move-Item -LiteralPath $InstallDir -Destination $oldPath -ErrorAction Stop
  } catch {
    Remove-Item -LiteralPath $newPath -Recurse -Force -ErrorAction SilentlyContinue
    Fail-Installer "Unable to move the existing installation aside to $oldPath; nothing was changed. $($_.Exception.Message)"
  }

  try {
    Move-Item -LiteralPath $newPath -Destination $InstallDir -ErrorAction Stop
  } catch {
    $activateError = $_.Exception.Message
    $restored = $false
    if (Test-Path -LiteralPath $oldPath) {
      try {
        Move-Item -LiteralPath $oldPath -Destination $InstallDir -ErrorAction Stop
        $restored = $true
      } catch {
        $restored = $false
      }
    }
    Remove-Item -LiteralPath $newPath -Recurse -Force -ErrorAction SilentlyContinue
    if ($restored) {
      Fail-Installer "Unable to activate the new installation at $InstallDir; the previous installation was restored. $activateError"
    }
    Fail-Installer "Unable to activate the new installation at $InstallDir and rollback failed; the previous installation is preserved at $oldPath. $activateError"
  }

  if (-not (Test-ReparsePoint -Path $oldPath) -and ((Test-DirectoryEmpty -Path $oldPath) -or (Test-AgyKitInstallation -Path $oldPath))) {
    Remove-Item -LiteralPath $oldPath -Recurse -Force -ErrorAction SilentlyContinue
  } else {
    Write-Warning "Preserved unexpected backup directory at $oldPath."
  }
}

# --repair is a local-only doctor --repair shortcut (never downloads, never stops/launches Antigravity).
if ($repairRequested) {
  if ($Mode -eq 'Uninstall') {
    Fail-Installer '--repair cannot be combined with Uninstall.'
  }
  if ($Arguments -contains '--all' -or $Arguments -contains '--plugin' -or $Arguments -contains '--gateway') {
    Fail-Installer '--repair cannot be combined with --all, --plugin or --gateway.'
  }
  $repairCli = ''
  if (-not $isPiped -and $PSScriptRoot) {
    $candidate = Join-Path $PSScriptRoot 'packages\cli\bin\agy-kit.mjs'
    if (Test-Path -LiteralPath $candidate -PathType Leaf) { $repairCli = $candidate }
  }
  if (-not $repairCli -and $env:AGY_KIT_HOME) {
    $candidate = Join-Path $env:AGY_KIT_HOME 'packages\cli\bin\agy-kit.mjs'
    if (Test-Path -LiteralPath $candidate -PathType Leaf) { $repairCli = $candidate }
  }
  if (-not $repairCli -and $HOME) {
    $candidate = Join-Path $HOME '.agy-kit\packages\cli\bin\agy-kit.mjs'
    if (Test-Path -LiteralPath $candidate -PathType Leaf) { $repairCli = $candidate }
  }
  if (-not $repairCli) {
    Fail-Installer 'Repair requires an existing local agy-kit checkout or an installed agy-kit at AGY_KIT_HOME / ~/.agy-kit.'
  }
  $repairRuntime = Resolve-NodeRuntime
  if (-not $repairRuntime) {
    Fail-Installer 'Node.js (>= 22.13) was not found in PATH and no bundled Antigravity Node runtime was detected.'
  }
  & $repairRuntime $repairCli doctor @Arguments
  $repairExit = $LASTEXITCODE
  if ($isPiped) {
    if ($repairExit -ne 0) { throw "agy-kit doctor --repair exited with code $repairExit" }
    return
  }
  exit $repairExit
}

# --reapply / --auto / --check / autostart flags are local-only patch operations.
# They never download, never touch the plugin/gateway, and never stop or launch Antigravity.
if ($reapplyRequested) {
  if ($Mode -eq 'Uninstall') {
    Fail-Installer '--reapply/--auto/--check/autostart flags cannot be combined with Uninstall.'
  }
  if ($Arguments -contains '--all' -or $Arguments -contains '--plugin' -or $Arguments -contains '--gateway') {
    Fail-Installer '--reapply/--auto/--check/autostart flags only check or re-apply the app patch and cannot be combined with --all, --plugin or --gateway. Run a normal full install separately if needed.'
  }
  $reapplyCli = ''
  if (-not $isPiped -and $PSScriptRoot) {
    $candidate = Join-Path $PSScriptRoot 'packages\cli\bin\agy-kit.mjs'
    if (Test-Path -LiteralPath $candidate -PathType Leaf) { $reapplyCli = $candidate }
  }
  if (-not $reapplyCli -and $env:AGY_KIT_HOME) {
    $candidate = Join-Path $env:AGY_KIT_HOME 'packages\cli\bin\agy-kit.mjs'
    if (Test-Path -LiteralPath $candidate -PathType Leaf) { $reapplyCli = $candidate }
  }
  if (-not $reapplyCli -and $HOME) {
    $candidate = Join-Path $HOME '.agy-kit\packages\cli\bin\agy-kit.mjs'
    if (Test-Path -LiteralPath $candidate -PathType Leaf) { $reapplyCli = $candidate }
  }
  if (-not $reapplyCli) {
    Fail-Installer 'Reapply requires an existing local agy-kit checkout or an installed agy-kit at AGY_KIT_HOME / ~/.agy-kit. No network download is performed for --reapply/--auto.'
  }
  $reapplyRuntime = Resolve-NodeRuntime
  if (-not $reapplyRuntime) {
    Fail-Installer 'Node.js (>= 22.13) was not found in PATH and no bundled Antigravity Node runtime was detected.'
  }
  $reapplyArgs = @($Arguments | Where-Object { $_ -ne '--reapply' -and $_ -ne '--auto' -and $_ -ne '--patch' })
  & $reapplyRuntime $reapplyCli patch reapply @reapplyArgs
  $reapplyExit = $LASTEXITCODE
  if ($isPiped) {
    if ($reapplyExit -ne 0) { throw "agy-kit patch reapply exited with code $reapplyExit" }
    return
  }
  exit $reapplyExit
}

$subcommand = if ($Mode -eq 'Uninstall') { 'uninstall' } else { 'install' }
$useNodeCli = ($env:AGY_USE_NODE_CLI -eq '1')
$bloodTag = Get-BloodPlatformTag
$bloodFileName = if ($bloodTag.StartsWith('win32-')) { 'agy-kit.exe' } else { 'agy-kit' }
$localBloodCli = ''
$localCli = ''
if (-not [string]::IsNullOrWhiteSpace($resolvedPayloadDir)) {
  if (-not $useNodeCli) {
    $payloadBloodQualified = Join-Path $resolvedPayloadDir "bin\blood\$bloodTag\$bloodFileName"
    if (Test-Path -LiteralPath $payloadBloodQualified -PathType Leaf) { $localBloodCli = $payloadBloodQualified }
  }
  $payloadV2 = Join-Path $resolvedPayloadDir 'bin\agy-kit.mjs'
  $payloadV1 = Join-Path $resolvedPayloadDir 'packages\cli\bin\agy-kit.mjs'
  if (Test-Path -LiteralPath $payloadV2 -PathType Leaf) { $localCli = $payloadV2 }
  elseif (Test-Path -LiteralPath $payloadV1 -PathType Leaf) { $localCli = $payloadV1 }
  elseif (-not $localBloodCli) { Fail-Installer "PayloadDir ($resolvedPayloadDir) does not contain bin\blood\$bloodTag\$bloodFileName, bin\agy-kit.mjs or packages\cli\bin\agy-kit.mjs." }
} elseif (-not $isPiped) {
  if (-not $useNodeCli) {
    $checkoutBloodQualified = Join-Path $PSScriptRoot "bin\blood\$bloodTag\$bloodFileName"
    $checkoutBloodTarget = Join-Path $PSScriptRoot "target\blood\$bloodFileName"
    if (Test-Path -LiteralPath $checkoutBloodQualified -PathType Leaf) { $localBloodCli = $checkoutBloodQualified }
    elseif (Test-Path -LiteralPath $checkoutBloodTarget -PathType Leaf) { $localBloodCli = $checkoutBloodTarget }
  }
  $checkoutV2 = Join-Path $PSScriptRoot 'bin\agy-kit.mjs'
  $checkoutV1 = Join-Path $PSScriptRoot 'packages\cli\bin\agy-kit.mjs'
  if (Test-Path -LiteralPath $checkoutV1 -PathType Leaf) { $localCli = $checkoutV1 }
  elseif (Test-Path -LiteralPath $checkoutV2 -PathType Leaf) { $localCli = $checkoutV2 }
}

if ($dryRunRequested -and -not $localCli -and -not $localBloodCli -and -not $allowTempDownloadRequested) {
  $repo = if ($env:AGY_KIT_REPO) { $env:AGY_KIT_REPO.Trim() } else { 'EEMEEMMEEx/agy-kit' }
  $tag = if ($env:AGY_KIT_VERSION) {
    $t = $env:AGY_KIT_VERSION.Trim()
    if ($t.StartsWith('v')) { $t } else { "v$t" }
  } else { 'latest (remote resolution deferred)' }
  $rawInstallDir = if ($env:AGY_KIT_HOME) { $env:AGY_KIT_HOME } elseif ($resolvedTargetHome) { Join-Path $resolvedTargetHome '.agy-kit' } else { Join-Path $HOME '.agy-kit' }
  $targetInstallDir = Normalize-InstallPath -Path $rawInstallDir
  $archivePattern = "https://github.com/$repo/releases/download/<tag>/agy-kit-<tag>.zip"
  if ($jsonRequested) {
    @{
      ok = $true
      mode = 'remote-dry-run'
      dryRun = $true
      networkAttempted = $false
      writesPerformed = $false
      cliPlan = 'DEFERRED'
      reason = 'requires local payload or --payload-dir'
      action = $subcommand
      repo = $repo
      version = $tag
      targetInstallDir = $targetInstallDir
      archivePattern = $archivePattern
      checksumStep = 'SHA256SUMS.txt'
    } | ConvertTo-Json -Compress
  } else {
    Write-Host "[agy-kit] Remote bootstrap dry-run (no network, no download, no writes)"
    Write-Host "  Action: $subcommand"
    Write-Host "  Repo: $repo"
    Write-Host "  Version: $tag"
    Write-Host "  Target AGY_KIT_HOME: $targetInstallDir"
    Write-Host "  Archive URL: $archivePattern"
    Write-Host "  Verification: SHA256SUMS.txt"
    Write-Host "  CLI Plan: DEFERRED (requires local payload or --payload-dir)"
  }
  if ($isPiped) { return }
  exit 0
}

$runtime = Resolve-NodeRuntime
if (-not $localBloodCli -and -not $runtime) {
  Fail-Installer 'Node.js (>= 22.13) was not found in PATH and no bundled Antigravity Node runtime was detected.'
}

$cli = $null

if ($localBloodCli -and (Test-Path -LiteralPath $localBloodCli -PathType Leaf)) {
  $cli = $localBloodCli
} elseif ($localCli -and (Test-Path -LiteralPath $localCli -PathType Leaf)) {
  $cli = $localCli
} else {
  try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  } catch {}

  $repo = if ($env:AGY_KIT_REPO) { $env:AGY_KIT_REPO.Trim() } else { 'EEMEEMMEEx/agy-kit' }
  if ($repo -notmatch '^[\w.-]+/[\w.-]+$') {
    Fail-Installer "Invalid AGY_KIT_REPO value: $repo"
  }

  $headers = @{ 'User-Agent' = 'agy-kit-installer'; 'Accept' = 'application/vnd.github+json' }
  $tag = if ($env:AGY_KIT_VERSION) { $env:AGY_KIT_VERSION.Trim() } else { '' }
  if (-not $tag) {
    Write-Host "[agy-kit] Resolving latest release from github.com/$repo ..."
    $release = Invoke-RestMethod -Uri "https://api.github.com/repos/$repo/releases/latest" -Headers $headers
    $tag = [string]$release.tag_name
  } elseif (-not $tag.StartsWith('v')) {
    $tag = "v$tag"
  }
  if (-not $tag) {
    Fail-Installer "Unable to resolve a release tag for $repo."
  }
  if ($tag -notmatch '^v[0-9A-Za-z][0-9A-Za-z._+-]*$') {
    Fail-Installer "Invalid release tag: $tag"
  }

  $archiveName = "agy-kit-$tag.zip"
  $baseUrl = "https://github.com/$repo/releases/download/$tag"
  $tmpDir = Join-Path ([System.IO.Path]::GetTempPath()) ("agy-kit-install-" + [System.Guid]::NewGuid().ToString('N'))
  $rawInstallDir = if ($env:AGY_KIT_HOME) { $env:AGY_KIT_HOME } else { Join-Path $HOME '.agy-kit' }
  $installDir = Normalize-InstallPath -Path $rawInstallDir
  Assert-ReplaceableInstallDir -Path $installDir

  New-Item -ItemType Directory -Path $tmpDir -Force | Out-Null
  try {
    $zipPath = Join-Path $tmpDir $archiveName
    $sumsPath = Join-Path $tmpDir 'SHA256SUMS.txt'
    Write-Host "[agy-kit] Downloading $archiveName and SHA256SUMS.txt ..."
    Invoke-WebRequest -Uri "$baseUrl/$archiveName" -OutFile $zipPath -Headers $headers -UseBasicParsing
    Invoke-WebRequest -Uri "$baseUrl/SHA256SUMS.txt" -OutFile $sumsPath -Headers $headers -UseBasicParsing

    $expectedHash = $null
    foreach ($line in (Get-Content -LiteralPath $sumsPath)) {
      if ($line -match '^([a-fA-F0-9]{64})\s+\*?(.+)$') {
        if ($Matches[2].Trim() -eq $archiveName) {
          $expectedHash = $Matches[1].ToLowerInvariant()
          break
        }
      }
    }
    if (-not $expectedHash) {
      Fail-Installer "SHA256SUMS.txt does not contain an entry for $archiveName."
    }
    $actualHash = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actualHash -ne $expectedHash) {
      Fail-Installer "SHA-256 mismatch for $archiveName (expected $expectedHash, got $actualHash)."
    }
    Write-Host "[agy-kit] SHA-256 verified ($($actualHash.Substring(0, 12))...)"

    $extractDir = Join-Path $tmpDir 'extract'
    Expand-Archive -LiteralPath $zipPath -DestinationPath $extractDir -Force
    $payloadDir = Join-Path $extractDir 'agy-kit'
    if (-not (Test-Path -LiteralPath $payloadDir -PathType Container)) {
      $payloadDir = $extractDir
    }

    Write-InstallMarker -PayloadDir $payloadDir -Version $tag
    if ((Test-Path -LiteralPath $installDir) -and -not (Test-DirectoryEmpty -Path $installDir)) {
      Write-Host "[agy-kit] Replacing existing installation at $installDir ..."
    }
    Install-PayloadAtomically -PayloadDir $payloadDir -InstallDir $installDir

    $npmCmd = Get-Command npm.cmd -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $npmCmd) {
      $npmCmd = Get-Command npm -ErrorAction SilentlyContinue | Select-Object -First 1
    }
    if ($npmCmd -and -not (Test-Path -LiteralPath (Join-Path $installDir 'node_modules'))) {
      Write-Host "[agy-kit] Installing production dependencies into $installDir ..."
      Push-Location $installDir
      try {
        & $npmCmd.Source ci --omit=dev --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) {
          Write-Warning "npm ci --omit=dev exited with code $LASTEXITCODE; continuing with bundled runtime."
        }
      } finally {
        Pop-Location
      }
    }

    $cli = Join-Path $installDir 'packages\cli\bin\agy-kit.mjs'
  } finally {
    if (Test-Path -LiteralPath $tmpDir) {
      Remove-Item -LiteralPath $tmpDir -Recurse -Force -ErrorAction SilentlyContinue
    }
  }
}

$subcommand = if ($Mode -eq 'Uninstall') { 'uninstall' } else { 'install' }
$forwardArgs = New-Object System.Collections.Generic.List[string]
if ($dryRunRequested) { $forwardArgs.Add('--dry-run') }
if ($resolvedTargetHome) { $forwardArgs.Add('--home'); $forwardArgs.Add($resolvedTargetHome) }
if ($resolvedStateDir) { $forwardArgs.Add('--state-dir'); $forwardArgs.Add($resolvedStateDir) }
foreach ($a in $Arguments) { $forwardArgs.Add($a) }
if ($dryRunRequested -and $allowTempDownloadRequested -and -not $localCli) {
  Write-Host '[agy-kit] Mode: staged-temp-dry-run (ephemeral temp staging only; target Home/StateDir/AGY_KIT_HOME untouched)'
}
if ($localBloodCli -and $cli -eq $localBloodCli) {
  $previousNodeBin = $env:AGY_NODE_BIN
  if ($runtime -and -not $env:AGY_NODE_BIN) { $env:AGY_NODE_BIN = $runtime }
  try {
    & $localBloodCli $subcommand @($forwardArgs.ToArray())
  } finally {
    if ($null -eq $previousNodeBin) {
      Remove-Item Env:\AGY_NODE_BIN -ErrorAction SilentlyContinue
    } else {
      $env:AGY_NODE_BIN = $previousNodeBin
    }
  }
} else {
  & $runtime $cli $subcommand @($forwardArgs.ToArray())
}
$exitCode = $LASTEXITCODE
if (-not $dryRunRequested -and $Mode -eq 'Install' -and $exitCode -eq 0 -and $runtime) {
  $overviewRoot = if ($isPiped -or -not $PSScriptRoot) { $installDir } else { $PSScriptRoot }
  if ($overviewRoot) {
    Update-PluginOverview -RepoRoot $overviewRoot -Runtime $runtime -HomeDir $HOME
  }
}
if ($isPiped) {
  if ($exitCode -ne 0) {
    throw "agy-kit $subcommand exited with code $exitCode"
  }
  return
}
exit $exitCode
