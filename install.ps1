[CmdletBinding(PositionalBinding=$false)]
param(
  [ValidateSet('Install','Uninstall')][string]$Mode='Install',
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

$runtime = Resolve-NodeRuntime
if (-not $runtime) {
  Fail-Installer 'Node.js (>= 22.13) was not found in PATH and no bundled Antigravity Node runtime was detected.'
}

$localCli = if (-not $isPiped) { Join-Path $PSScriptRoot 'packages\cli\bin\agy-kit.mjs' } else { '' }
$cli = $null

if ($localCli -and (Test-Path -LiteralPath $localCli -PathType Leaf)) {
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
  $installDir = if ($env:AGY_KIT_HOME) { $env:AGY_KIT_HOME } else { Join-Path $HOME '.agy-kit' }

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

    if (Test-Path -LiteralPath $installDir) {
      Remove-Item -LiteralPath $installDir -Recurse -Force
    }
    New-Item -ItemType Directory -Path (Split-Path -Parent $installDir) -Force | Out-Null
    Move-Item -LiteralPath $payloadDir -Destination $installDir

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
& $runtime $cli $subcommand @Arguments
$exitCode = $LASTEXITCODE
if ($isPiped) {
  if ($exitCode -ne 0) {
    throw "agy-kit $subcommand exited with code $exitCode"
  }
  return
}
exit $exitCode
