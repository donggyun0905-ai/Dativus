# Dati 설치 파일(.exe, NSIS)을 만들어 웹 /download/ 폴더에 놓는다. 자동 업데이트 파일(latest.json)도 같이 만든다.
#
#   처음 한 번:  powershell -ExecutionPolicy Bypass -File tools\new-updater-key.ps1
#   새 버전:     powershell -ExecutionPolicy Bypass -File tools\build-installer.ps1 `
#                  -AllowedHosts "dativus.donggyun.app" -Version 0.2.0 -Notes "무엇이 바뀌었는지" `
#                  -Upload "dg@서버:~/dativus-deploy/Dativus/downloads/"
#
# -AllowedHosts : dativus:// 로그인 링크가 가리켜도 되는 서버 호스트 (쉼표로 여러 개). 그 밖의 서버로는 로그인하지 않는다.
#                 첫 번째 바깥 서버의 /download/latest.json 에서 새 버전을 찾는다.
# -Version      : 새 버전 번호. 이미 나간 버전보다 커야 설치된 Dati가 업데이트한다 (예: 0.1.0 → 0.2.0)
# -Notes        : 업데이트 설명 (선택)
# -KeyPath      : 서명 비밀키. 기본 %USERPROFILE%\.dati\updater.key. 없으면 자동 업데이트 없이 설치 파일만 만든다.
#                 비밀키는 저장소·서버·채팅에 절대 올리지 않는다. 잃어버리면 이미 깔린 Dati는 새 키로 만든 업데이트를 못 받는다.
# -Upload       : 주면 만든 파일 3개를 scp로 서버 downloads 폴더에 바로 올린다 (선택)
# 주의: public\voices, public\character 안의 파일도 함께 들어간다. 배포 전 라이선스 확인.
param(
  [string]$AllowedHosts = "localhost,127.0.0.1",
  [string]$Version = "",
  [string]$Notes = "",
  [string]$KeyPath = (Join-Path $env:USERPROFILE ".dati\updater.key"),
  [string]$Upload = ""
)
$ErrorActionPreference = "Stop"
$desktop = Split-Path -Parent $PSScriptRoot
$repo = Split-Path -Parent $desktop
Set-Location $desktop

$env:DATI_ALLOWED_HOSTS = $AllowedHosts
Write-Host "허용 서버: $AllowedHosts"
$server = ($AllowedHosts -split ",") | ForEach-Object { $_.Trim() } |
  Where-Object { $_ -and $_ -ne "localhost" -and $_ -ne "127.0.0.1" } | Select-Object -First 1

$signed = (Test-Path $KeyPath) -and (Test-Path "$KeyPath.pub") -and $server
$config = @{}
if ($signed) {
  if (-not $Version) { throw "-Version을 주세요 (예: -Version 0.2.0). 자동 업데이트는 버전이 올라가야 동작해요" }
  $env:TAURI_SIGNING_PRIVATE_KEY = $KeyPath
  if (-not $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD) { $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = "" }
  $env:DATI_UPDATER_PUBKEY = (Get-Content "$KeyPath.pub" -Raw).Trim()
  $config.bundle = @{ createUpdaterArtifacts = $true }
  # 업데이트 플러그인은 설정(plugins.updater)이 없으면 켤 때 멈춘다. 서명 빌드에서만 넣는다 (개발용 빌드는 플러그인 자체를 안 켬)
  $config.plugins = @{ updater = @{ pubkey = $env:DATI_UPDATER_PUBKEY; endpoints = @("https://$server/download/latest.json") } }
  Write-Host "자동 업데이트: 켬 (https://$server/download/latest.json)"
} else {
  Remove-Item Env:DATI_UPDATER_PUBKEY -ErrorAction SilentlyContinue
  Write-Host "자동 업데이트: 끔 (서명 키가 없거나 바깥 서버가 없음)"
}
if ($Version) { $config.version = $Version }

$cfgFile = Join-Path $env:TEMP "dati-build-config.json"
($config | ConvertTo-Json -Depth 5) | Set-Content -Encoding utf8 $cfgFile
npm run tauri build -- --bundles nsis --config $cfgFile
if ($LASTEXITCODE -ne 0) { throw "tauri build 실패" }

$exe = Get-ChildItem "$desktop\src-tauri\target\release\bundle\nsis\*-setup.exe" |
  Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $exe) { throw "설치 파일을 찾지 못했어요" }

$out = Join-Path $repo "downloads"
New-Item -ItemType Directory -Force $out | Out-Null
Copy-Item $exe.FullName (Join-Path $out "Dati-setup.exe") -Force
$files = @((Join-Path $out "Dati-setup.exe"))

if ($signed) {
  $sigFile = "$($exe.FullName).sig"
  if (-not (Test-Path $sigFile)) { throw "서명 파일(.sig)이 없어요: $sigFile" }
  $verName = "Dati-setup-$Version.exe"
  Copy-Item $exe.FullName (Join-Path $out $verName) -Force
  $platform = @{ signature = (Get-Content $sigFile -Raw).Trim(); url = "https://$server/download/$verName" }
  $latest = [ordered]@{
    version   = $Version
    notes     = $Notes
    pub_date  = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
    platforms = @{ "windows-x86_64" = $platform; "windows-x86_64-nsis" = $platform }
  }
  $latestPath = Join-Path $out "latest.json"
  # BOM 없는 UTF-8 (업데이트 확인이 JSON을 읽을 때 BOM이 있으면 실패할 수 있다)
  [IO.File]::WriteAllText($latestPath, ($latest | ConvertTo-Json -Depth 5), (New-Object Text.UTF8Encoding $false))
  $files += (Join-Path $out $verName), $latestPath
}

$mb = [math]::Round($exe.Length / 1MB, 1)
Write-Host "완료 ($mb MB): $($files -join ', ')"

if ($Upload) {
  # latest.json은 맨 마지막에 올린다 (설치 파일이 다 올라가기 전에 Dati가 새 버전을 보지 않게)
  foreach ($f in $files) {
    scp $f $Upload
    if ($LASTEXITCODE -ne 0) { throw "scp 실패: $f" }
  }
  Write-Host "서버에 올림: $Upload"
} else {
  Write-Host "서버 downloads 폴더에 위 파일을 올려 주세요 (latest.json은 마지막에)."
}
