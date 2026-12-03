# Builds dist\seaweed-ledger-nas.zip: the files Container Manager needs to build and run the ledger.
# The ledger data (data\) is never included. Uses Windows' tar.exe so paths inside the ZIP use "/".
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$files = @(
  'Dockerfile', 'docker-compose.yml', 'docker-entrypoint.sh', '.dockerignore',
  'package.json', 'schema.sql',
  'server.mjs', 'record-rules.mjs', 'static-files.mjs', 'accounts.mjs', 'ledger.mjs', 'contract.mjs',
  'export.mjs', 'auction-import.mjs', 'auction-tesseract.mjs', 'print-pdf.mjs',
  'wwwroot'
)
foreach ($f in $files) { if (-not (Test-Path $f)) { throw "Missing: $f" } }

# The entrypoint runs under /bin/sh in the container and must not contain Windows line endings.
if ([IO.File]::ReadAllText((Join-Path $root 'docker-entrypoint.sh')).Contains("`r")) {
  throw 'docker-entrypoint.sh has CRLF line endings; convert it to LF first.'
}

New-Item -ItemType Directory -Force 'dist' | Out-Null
$zip = Join-Path $root 'dist\seaweed-ledger-nas.zip'
if (Test-Path $zip) { Remove-Item $zip -Force -Confirm:$false }
& "$env:SystemRoot\System32\tar.exe" -a -c -f $zip @files
if ($LASTEXITCODE -ne 0) { throw "tar failed ($LASTEXITCODE)" }
$size = [math]::Round((Get-Item $zip).Length / 1KB)
Write-Host "Created $zip ($size KB)"
