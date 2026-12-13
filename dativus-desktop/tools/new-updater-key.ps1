# Dati 자동 업데이트 서명 키를 만든다 (한 번만).
#   powershell -ExecutionPolicy Bypass -File tools\new-updater-key.ps1
# - 비밀키: %USERPROFILE%\.dati\updater.key  → 이 PC에만 둔다. 저장소·서버·채팅에 올리지 않는다. 따로 백업해 둔다
# - 공개키: %USERPROFILE%\.dati\updater.key.pub → 빌드 때 Dati 안에 들어간다 (공개돼도 괜찮다)
# 이미 키가 있으면 덮어쓰지 않는다 (덮어쓰면 이미 깔린 Dati가 업데이트를 못 받는다).
$ErrorActionPreference = "Stop"
$desktop = Split-Path -Parent $PSScriptRoot
Set-Location $desktop
$dir = Join-Path $env:USERPROFILE ".dati"
$key = Join-Path $dir "updater.key"
if (Test-Path $key) { Write-Host "이미 키가 있어요: $key (그대로 씀)"; exit 0 }
New-Item -ItemType Directory -Force $dir | Out-Null
npm run tauri signer generate -- --ci -w $key
if ($LASTEXITCODE -ne 0) { throw "키 만들기 실패" }
Write-Host "만들었어요: $key (+ .pub). 비밀키는 USB 등에 따로 백업해 두세요."
