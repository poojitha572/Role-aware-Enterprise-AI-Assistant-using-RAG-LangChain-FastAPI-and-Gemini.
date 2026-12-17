$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

Write-Host "Company AI Assistant - Windows setup" -ForegroundColor Cyan
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw "Node.js is not installed. Install Node.js 22.5+ and reopen PowerShell."
}
$nodeVersion = [version](node -p "process.versions.node")
if ($nodeVersion -lt [version]"22.5.0") { throw "Node.js 22.5+ is required." }

$pyExe = $null
$pyArgs = @()
foreach ($candidate in @("py -3.12", "py -3.11", "python")) {
  try {
    $parts = $candidate.Split(' ')
    $cmd = $parts[0]
    $args = @()
    if ($parts.Length -gt 1) { $args = $parts[1..($parts.Length-1)] }
    $v = & $cmd @args --version 2>$null
    if ($LASTEXITCODE -eq 0 -and $v -match "Python 3\.(11|12)") { $pyExe = $cmd; $pyArgs = $args; break }
  } catch {}
}
if (-not $pyExe) { throw "Python 3.11 or 3.12 is required. Install it from python.org, then rerun setup." }

if (-not (Test-Path ".venv\Scripts\python.exe")) {
  & $pyExe @pyArgs -m venv .venv
}
& ".venv\Scripts\python.exe" -m pip install --upgrade pip
& ".venv\Scripts\python.exe" -m pip install -r requirements.txt
if ($LASTEXITCODE -ne 0) { throw "Python dependency installation failed." }
Write-Host "`nSetup complete. Run .\start.bat to launch the application." -ForegroundColor Green
