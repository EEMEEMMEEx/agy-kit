# Close Antigravity first. All arguments are forwarded to the shared installer.
$ErrorActionPreference = 'Stop'

$nodeCmd = $null
$foundNode = Get-Command -Name 'node' -ErrorAction SilentlyContinue | Select-Object -First 1
if ($foundNode -and $foundNode.Source) {
  $nodeCmd = $foundNode.Source
} elseif ($env:APPDATA) {
  $bundled = Join-Path $env:APPDATA 'Antigravity\bin\agy-node.cmd'
  if (Test-Path -LiteralPath $bundled -PathType Leaf) {
    $nodeCmd = $bundled
  }
}

if (-not $nodeCmd) {
  Write-Error 'Node.js (>= 22.12) was not found in PATH and no bundled Antigravity Node runtime was detected. Install Node.js 22.12+ and retry.'
  exit 1
}

$installer = Join-Path $PSScriptRoot 'scripts\deploy.mjs'
& $nodeCmd $installer @args
exit $LASTEXITCODE
