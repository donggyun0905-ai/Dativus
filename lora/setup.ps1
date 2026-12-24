# 학습 도구 준비 (PC에서 한 번만). 파이썬과 필요한 것을 이 폴더의 .venv 안에만 깐다. 10GB쯤 쓴다.
#   powershell -ExecutionPolicy Bypass -File lora\setup.ps1
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

if (-not (Get-Command nvidia-smi -ErrorAction SilentlyContinue)) { throw "NVIDIA 그래픽카드를 찾지 못했어요. 드라이버를 먼저 깔아 주세요." }
nvidia-smi --query-gpu=name,memory.total,driver_version --format=csv,noheader

if (-not (Get-Command uv -ErrorAction SilentlyContinue)) {
  Write-Host "uv(파이썬 관리 도구)를 깔아요..."
  winget install --id astral-sh.uv -e --accept-source-agreements --accept-package-agreements
  $env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [Environment]::GetEnvironmentVariable("Path", "User")
  if (-not (Get-Command uv -ErrorAction SilentlyContinue)) { throw "uv를 깔았어요. PowerShell을 새로 열고 이 명령을 한 번 더 돌려 주세요." }
}
if (-not (Test-Path ".venv")) {
  uv venv --python 3.11 .venv
  if ($LASTEXITCODE -ne 0) { throw "파이썬 준비 실패" }
}
uv pip install --python .venv "torch==2.14.1" --index-url https://download.pytorch.org/whl/cu126
if ($LASTEXITCODE -ne 0) { throw "torch 설치 실패" }
uv pip install --python .venv -r requirements.txt
if ($LASTEXITCODE -ne 0) { throw "설치 실패" }
.\.venv\Scripts\python.exe -c "import torch, transformers, peft; assert torch.cuda.is_available(), 'CUDA not available'; print('OK', torch.cuda.get_device_name(0))"
if ($LASTEXITCODE -ne 0) { throw "그래픽카드를 쓸 수 없어요. NVIDIA 드라이버를 새것으로 바꾸고 다시 해 주세요." }
Write-Host "준비 끝! 다음: powershell -ExecutionPolicy Bypass -File lora\train.ps1 -Practice"
