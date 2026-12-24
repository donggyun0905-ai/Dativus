# 학습하기 (PC에서). 처음에는 원래 모델 6GB를 내려받는다.
#   연습:  powershell -ExecutionPolicy Bypass -File lora\train.ps1 -Practice
#   진짜:  powershell -ExecutionPolicy Bypass -File lora\train.ps1 -Data "$env:USERPROFILE\Downloads\dati-training-2026-12-24.jsonl" -Name v1
param([string]$Data = "", [string]$Name = "", [switch]$Practice, [int]$Epochs = 0, [string]$Lr = "")
$ErrorActionPreference = "Stop"
$here = $PSScriptRoot
$py = Join-Path $here ".venv\Scripts\python.exe"
if (-not (Test-Path $py)) { throw "먼저 준비해 주세요: powershell -ExecutionPolicy Bypass -File lora\setup.ps1" }
$env:PYTHONUTF8 = "1"
$more = @()
if ($Practice) {
  if (-not $Name) { $Name = "practice-" + (Get-Date -Format "MMddHHmm") }
  if (-not $Data) {
    $Data = Join-Path $here "practice.jsonl"
    & $py (Join-Path $here "make_practice.py") $Data
    if ($LASTEXITCODE -ne 0) { throw "연습 자료를 만들지 못했어요" }
  }
  if (-not $Epochs) { $Epochs = 6 }
  $more += "--practice"
}
if (-not $Data -or -not $Name) { throw "-Data(자료 파일)와 -Name(이름, 예: v1)을 주세요. 과정만 보려면 -Practice" }
if ($Epochs) { $more += @("--epochs", "$Epochs") }
if ($Lr) { $more += @("--lr", $Lr) }
& $py (Join-Path $here "train.py") --data $Data --name $Name @more
if ($LASTEXITCODE -ne 0) { throw "학습이 끝나지 않았어요 (위의 까닭을 봐 주세요)" }
