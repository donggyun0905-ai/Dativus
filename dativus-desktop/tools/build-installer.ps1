# Dati 설치 파일(.exe, NSIS)을 만들어 웹 /download/ 폴더에 놓는다.
#   powershell -ExecutionPolicy Bypass -File tools\build-installer.ps1 -AllowedHosts "dativus.내도메인.com"
# -AllowedHosts : dativus:// 로그인 링크가 가리켜도 되는 서버 호스트 (쉼표로 여러 개). 그 밖의 서버로는 로그인하지 않는다.
# 주의: public\voices, public\character 안의 파일도 함께 들어간다. 배포 전 라이선스 확인.
param(
  [string]$AllowedHosts = "localhost,127.0.0.1"
)
$ErrorActionPreference = "Stop"
$desktop = Split-Path -Parent $PSScriptRoot
$repo = Split-Path -Parent $desktop
Set-Location $desktop

$env:DATI_ALLOWED_HOSTS = $AllowedHosts
Write-Host "허용 서버: $AllowedHosts"
npm run tauri build -- --bundles nsis
if ($LASTEXITCODE -ne 0) { throw "tauri build 실패" }

$exe = Get-ChildItem "$desktop\src-tauri\target\release\bundle\nsis\*-setup.exe" |
  Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $exe) { throw "설치 파일을 찾지 못했어요" }

$out = Join-Path $repo "downloads"
New-Item -ItemType Directory -Force $out | Out-Null
Copy-Item $exe.FullName (Join-Path $out "Dati-setup.exe") -Force
$mb = [math]::Round($exe.Length / 1MB, 1)
Write-Host "완료: downloads\Dati-setup.exe ($mb MB) ← $($exe.Name)"
Write-Host "웹에서 http://<서버>/download/Dati-setup.exe 로 받을 수 있어요 (frontend 컨테이너 다시 만들기 필요: docker compose up -d frontend)"
