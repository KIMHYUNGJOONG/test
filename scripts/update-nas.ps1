# 현재 코드를 시놀로지 NAS의 Container Manager 프로젝트에 올리고 다시 빌드합니다.
#   .\scripts\update-nas.ps1
# 1) 문법 검사와 단위 테스트  2) DSM 로그인(계정·비밀번호·2단계 인증 코드를 직접 입력, 저장하지 않음)
# 3) 프로그램 파일만 업로드 (data 폴더와 NAS의 docker-compose.yml은 건드리지 않음)  4) 프로젝트 빌드  5) 접속 확인
# 장부(data)는 올리지 않습니다. 장부를 옮길 때는 make-nas-database.ps1을 쓰세요.
param(
  [string]$Server = 'https://dsm.habeats.co.kr',
  [string]$RemoteDir = '/docker/seaweed-ledger',
  [string]$ProjectPath = '/volume1/docker/seaweed-ledger',
  [string]$SiteUrl = 'https://kim.habeats.co.kr',
  [string]$Account,
  [switch]$IncludeCompose,   # NAS의 docker-compose.yml도 이 PC의 파일로 바꿀 때만
  [switch]$SkipTests,
  [switch]$SkipBuild
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

function Write-Step($text) { Write-Host ''; Write-Host "== $text" -ForegroundColor Cyan }

# --- 1. 검사 -------------------------------------------------------------------------------------
$node = @((Join-Path $root 'runtime\node.exe'), (Get-Command node.exe -ErrorAction SilentlyContinue).Source) |
  Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if (-not $SkipTests) {
  if (-not $node) { throw 'Node.js를 찾지 못했습니다 (runtime\node.exe). -SkipTests로 건너뛸 수 있습니다.' }
  Write-Step '문법 검사와 단위 테스트'
  & $node scripts/check.mjs; if ($LASTEXITCODE -ne 0) { throw '문법 검사 실패: 업로드하지 않았습니다.' }
  & $node --test --test-reporter=dot; if ($LASTEXITCODE -ne 0) { throw '단위 테스트 실패: 업로드하지 않았습니다.' }
}
if ([IO.File]::ReadAllText((Join-Path $root 'docker-entrypoint.sh')).Contains("`r")) {
  throw 'docker-entrypoint.sh에 Windows 줄바꿈(CRLF)이 있습니다. LF로 바꾼 뒤 다시 실행하세요.'
}

# 올릴 파일: Dockerfile의 COPY 목록과 같습니다.
$files = @('Dockerfile', 'docker-entrypoint.sh', '.dockerignore', 'package.json', 'schema.sql',
  'server.mjs', 'record-rules.mjs', 'static-files.mjs', 'accounts.mjs', 'ledger.mjs', 'contract.mjs',
  'export.mjs', 'auction-import.mjs', 'auction-tesseract.mjs', 'print-pdf.mjs')
if ($IncludeCompose) { $files += 'docker-compose.yml' }
$files += Get-ChildItem (Join-Path $root 'wwwroot') -Recurse -File |
  ForEach-Object { $_.FullName.Substring($root.Length + 1).Replace('\', '/') }
foreach ($f in $files) { if (-not (Test-Path (Join-Path $root $f))) { throw "파일이 없습니다: $f" } }


# --- 2. 로그인 -----------------------------------------------------------------------------------
$api = "$Server/webapi/entry.cgi"
$script:sid = $null; $script:token = $null

# DSM 응답은 UTF-8입니다. Windows PowerShell 5.1이 글자를 깨뜨리지 않도록 바이트에서 직접 읽습니다.
function Read-Utf8($response) { [Text.Encoding]::UTF8.GetString($response.RawContentStream.ToArray()) }
function Get-DsmUri { $api + $(if ($script:sid) { "?_sid=$script:sid" } else { '' }) }
function Get-DsmHeaders { $h = @{}; if ($script:token) { $h['X-SYNO-TOKEN'] = $script:token }; $h }
function Invoke-Dsm([hashtable]$fields, [int]$timeout = 60) {
  $response = Invoke-WebRequest -Uri (Get-DsmUri) -Method Post -Body $fields -Headers (Get-DsmHeaders) -UseBasicParsing -TimeoutSec $timeout
  return Read-Utf8 $response
}
function Send-DsmFile([string]$dir, [string]$name, [byte[]]$data) {
  $boundary = [guid]::NewGuid().ToString('N')
  $body = New-Object IO.MemoryStream
  $write = { param($text) $b = [Text.Encoding]::UTF8.GetBytes($text); $body.Write($b, 0, $b.Length) }
  foreach ($pair in @(@('api','SYNO.FileStation.Upload'),@('version','2'),@('method','upload'),@('path',$dir),
      @('create_parents','true'),@('overwrite','true'))) {
    & $write ("--$boundary`r`nContent-Disposition: form-data; name=`"$($pair[0])`"`r`n`r`n$($pair[1])`r`n")
  }
  & $write ("--$boundary`r`nContent-Disposition: form-data; name=`"file`"; filename=`"$name`"`r`nContent-Type: application/octet-stream`r`n`r`n")
  $body.Write($data, 0, $data.Length)
  & $write ("`r`n--$boundary--`r`n")
  $response = Invoke-WebRequest -Uri (Get-DsmUri) -Method Post -Body $body.ToArray() -ContentType "multipart/form-data; boundary=$boundary" `
    -Headers (Get-DsmHeaders) -UseBasicParsing -TimeoutSec 300
  return (Read-Utf8 $response) | ConvertFrom-Json
}

Write-Step "DSM 로그인 ($Server)"
if (-not $Account) { $Account = Read-Host 'DSM 계정' }
$secure = Read-Host 'DSM 비밀번호' -AsSecureString
$login = @{ api = 'SYNO.API.Auth'; version = '6'; method = 'login'; account = $Account;
  passwd = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure));
  session = 'SeaweedUpdate'; format = 'sid'; enable_syno_token = 'yes' }
$result = (Invoke-Dsm $login) | ConvertFrom-Json
if (-not $result.success -and $result.error.code -eq 403) {
  $login.otp_code = Read-Host '2단계 인증 코드'
  $result = (Invoke-Dsm $login) | ConvertFrom-Json
}
$login.passwd = $null; $secure = $null
if (-not $result.success) {
  $why = @{ 400 = '계정 또는 비밀번호가 틀렸습니다'; 401 = '계정이 비활성화되었습니다'; 402 = '권한이 없습니다';
    404 = '2단계 인증 코드가 틀렸습니다'; 407 = '로그인 시도가 너무 많아 IP가 차단되었습니다' }[[int]$result.error.code]
  throw "로그인 실패 (DSM 오류 코드 $($result.error.code)) $why"
}
$script:sid = $result.data.sid; $script:token = $result.data.synotoken
Write-Host '로그인했습니다.'

try {
  # --- 3. 업로드 ---------------------------------------------------------------------------------
  Write-Step "프로그램 파일 업로드 → $RemoteDir ($($files.Count)개)"
  foreach ($f in $files) {
    $dir = $RemoteDir + $(if ($f.Contains('/')) { '/' + $f.Substring(0, $f.LastIndexOf('/')) } else { '' })
    $name = $f.Substring($f.LastIndexOf('/') + 1)
    $reply = Send-DsmFile $dir $name ([IO.File]::ReadAllBytes((Join-Path $root $f)))
    if (-not $reply.success) { throw "업로드 실패: $f (DSM 오류 코드 $($reply.error.code))" }
    Write-Host "  $f"
  }

  if ($SkipBuild) { Write-Host '빌드는 건너뛰었습니다 (-SkipBuild). Container Manager에서 프로젝트를 빌드하세요.'; return }

  # --- 4. 빌드 -----------------------------------------------------------------------------------
  $projects = ((Invoke-Dsm @{ api = 'SYNO.Docker.Project'; version = '1'; method = 'list' }) | ConvertFrom-Json).data
  $project = $projects.PSObject.Properties.Value | Where-Object { $_.path -eq $ProjectPath } | Select-Object -First 1
  if (-not $project) { throw "Container Manager에서 경로가 $ProjectPath 인 프로젝트를 찾지 못했습니다." }
  Write-Step "프로젝트 '$($project.name)' 빌드 (이미지 다시 만들고 컨테이너 재시작, 몇 분 걸릴 수 있음)"
  # 실행 중인 프로젝트에 빌드만 요청하면 기존 이미지를 그대로 다시 쓰는 경우가 있어, 먼저 멈춘 뒤 빌드합니다.
  $stopLog = Invoke-Dsm @{ api = 'SYNO.Docker.Project'; version = '1'; method = 'stop_stream'; id = '"' + $project.id + '"' } 300
  if ($stopLog -notmatch 'Exit Code:\s*0') { Write-Host '  (프로젝트를 멈추지 못했지만 빌드를 계속합니다)' -ForegroundColor Yellow }
  $buildLog = Invoke-Dsm @{ api = 'SYNO.Docker.Project'; version = '1'; method = 'build_stream'; id = '"' + $project.id + '"' } 1800
  $buildLog -split "`n" | Where-Object { $_.Trim() } | ForEach-Object { Write-Host "  $_" }
  if ($buildLog -notmatch 'Exit Code:\s*0') { throw '빌드가 성공으로 끝나지 않았습니다. 위 출력과 Container Manager 로그를 확인하세요.' }
  if ($buildLog -notmatch 'Successfully (built|tagged)|naming to') {
    throw '이미지를 새로 만들지 않았습니다(올린 코드가 반영되지 않음). NAS의 docker-compose.yml에 pull_policy: build가 있는지 확인하세요.'
  }

  # --- 5. 확인 -----------------------------------------------------------------------------------
  Write-Step "접속 확인 ($SiteUrl)"
  $ok = $false
  for ($i = 0; $i -lt 12 -and -not $ok; $i++) {
    Start-Sleep -Seconds 5
    try { $ok = (Invoke-WebRequest "$SiteUrl/api/auth/session" -UseBasicParsing -TimeoutSec 10).StatusCode -eq 200 } catch {}
  }
  if (-not $ok) { throw "빌드는 끝났지만 $SiteUrl 이 응답하지 않습니다. Container Manager → 컨테이너 → 로그를 확인하세요." }
  Write-Host "업데이트 완료: $SiteUrl" -ForegroundColor Green
}
finally {
  if ($script:sid) { try { [void](Invoke-Dsm @{ api = 'SYNO.API.Auth'; version = '6'; method = 'logout'; session = 'SeaweedUpdate' }) } catch {} }
}
