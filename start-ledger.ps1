# 대형수산 장부 서버 실행기: Node.js 24 이상을 찾아 server.mjs를 실행합니다.
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

function Get-NodeMajor([string]$Path) {
    try { return [int](& $Path -p "process.versions.node.split('.')[0]" 2>$null) } catch { return 0 }
}

$candidates = @()
$onPath = Get-Command node.exe -ErrorAction SilentlyContinue
if ($onPath) { $candidates += $onPath.Source }
$candidates += Join-Path $env:ProgramFiles 'nodejs\node.exe'
$candidates += Join-Path $PSScriptRoot 'runtime\node.exe'

$node = $candidates | Where-Object { $_ -and (Test-Path -LiteralPath $_) -and (Get-NodeMajor $_) -ge 24 } | Select-Object -First 1
if (-not $node) {
    Write-Host 'Node.js 24 이상을 찾지 못했습니다.'
    Write-Host '다음 중 하나로 설치한 뒤 이 파일을 다시 실행하세요.'
    Write-Host '  1) PowerShell에서: winget install --id OpenJS.NodeJS.LTS -e'
    Write-Host '  2) https://nodejs.org 에서 LTS 버전 설치'
    Write-Host '  3) node.exe를 이 폴더의 runtime\node.exe 위치에 복사'
    exit 1
}

Write-Host ('Node.js ' + (& $node --version) + ' 사용: ' + $node)
& $node server.mjs
exit $LASTEXITCODE