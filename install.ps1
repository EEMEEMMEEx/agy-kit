param(
  [ValidateSet('Install','Uninstall')][string]$Mode='Install',
  [Parameter(ValueFromRemainingArguments=$true)][string[]]$Arguments
)
$ErrorActionPreference = 'Stop'

$candidates = @()
$foundNode = Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if ($foundNode -and $foundNode.Source) { $candidates += $foundNode.Source }

$appData = if ($env:APPDATA) { $env:APPDATA } else { Join-Path $env:USERPROFILE 'AppData\Roaming' }
$candidates += (Join-Path $appData 'Antigravity\bin\agy-node.exe')
$candidates += (Join-Path $appData 'Antigravity\bin\agy-node.cmd')

$runtime = $null
foreach ($candidate in $candidates) {
  if (-not (Test-Path -LiteralPath $candidate -PathType Leaf)) { continue }
  $ver = & $candidate --version 2>$null
  if ($LASTEXITCODE -eq 0 -and "$ver".Trim() -match '^v(\d+)\.(\d+)\.\d+') {
    $major = [int]$Matches[1]
    $minor = [int]$Matches[2]
    if ($major -gt 22 -or ($major -eq 22 -and $minor -ge 13)) {
      $runtime = $candidate
      break
    }
  }
}

if (-not $runtime) {
  Write-Error 'Node.js (>= 22.13) was not found in PATH and no bundled Antigravity Node runtime was detected.'
  exit 1
}

$cli = Join-Path $PSScriptRoot 'packages\cli\bin\agy-kit.mjs'
$subcommand = if ($Mode -eq 'Uninstall') { 'uninstall' } else { 'install' }
& $runtime $cli $subcommand @Arguments
exit $LASTEXITCODE
