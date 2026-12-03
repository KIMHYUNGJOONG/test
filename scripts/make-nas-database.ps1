# Builds dist\seaweed-ledger-data.zip: a copy of this PC's ledger (data\ledger.sqlite) for the NAS, kept apart
# from the program ZIP. Unzip it inside the NAS project folder so it lands at seaweed-ledger\data\ledger-import.sqlite.
# On its next start the server checks that file, moves the current ledger and its -wal/-shm into a
# data\replaced-<time> folder, and switches to the imported copy. Never unzip it over ledger.sqlite directly.
# Safe to run while the PC server is running. Login sessions are left out; accounts and records are kept.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$source = Join-Path $root 'data\ledger.sqlite'
if (-not (Test-Path $source)) { throw "장부 파일이 없습니다: $source" }

$node = @((Get-Command node.exe -ErrorAction SilentlyContinue).Source, (Join-Path $root 'runtime\node.exe')) |
  Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if (-not $node) { throw 'Node.js를 찾지 못했습니다 (runtime\node.exe).' }

$stage = Join-Path $root 'dist\nas-database'
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force -Confirm:$false }
New-Item -ItemType Directory -Force (Join-Path $stage 'data') | Out-Null

& $node (Join-Path $PSScriptRoot 'nas-database-snapshot.mjs') $source (Join-Path $stage 'data\ledger-import.sqlite')
if ($LASTEXITCODE -ne 0) { throw "장부 복사 실패 ($LASTEXITCODE)" }

$zip = Join-Path $root 'dist\seaweed-ledger-data.zip'
if (Test-Path $zip) { Remove-Item $zip -Force -Confirm:$false }
& "$env:SystemRoot\System32\tar.exe" -a -c -f $zip -C $stage 'data'
if ($LASTEXITCODE -ne 0) { throw "tar failed ($LASTEXITCODE)" }
Remove-Item $stage -Recurse -Force -Confirm:$false
$size = [math]::Round((Get-Item $zip).Length / 1KB)
Write-Host "Created $zip ($size KB)"
