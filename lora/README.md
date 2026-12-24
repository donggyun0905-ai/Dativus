# Dati에게 말하는 법 가르치기 (LoRA)

원래 모델은 그대로 두고 작은 덧붙임(LoRA)만 학습해서, 서버에서 붙였다 뗀다.
PC(NVIDIA 12GB 이상, 확인한 목표는 RTX 3060)에서 학습하고, 서버(CPU)에서 합쳐 쓴다.

## 1. PC: 준비 (한 번만)

```powershell
powershell -ExecutionPolicy Bypass -File lora\setup.ps1
```

## 2. PC: 연습 — 자료가 모이기 전에 끝까지 되는지 확인

```powershell
powershell -ExecutionPolicy Bypass -File lora\train.ps1 -Practice
```

말끝에 "까악!"을 붙이는 연습 자료 30개로 학습한다. 끝나면 `lora\out\practice-…\결과.md`에서 배우기 전과 뒤의 답을 견줘 본다.
게임, Dati 목소리, Ollama처럼 그래픽카드를 쓰는 것은 꺼 둔다.

## 3. PC: 진짜 학습

웹 Dativus의 "학습 자료 고르기"에서 파일을 받아서 (100개 이상, 200개 권함):

```powershell
powershell -ExecutionPolicy Bypass -File lora\train.ps1 -Data "$env:USERPROFILE\Downloads\dati-training-2026-12-24.jsonl" -Name v1
```

- 자료의 10%는 가르치지 않고 재는 데만 쓴다. 그 오차가 다시 커지면 외우기 시작한 것이라 멈추고 제일 좋았던 때를 고른다. 배우기 전보다 나쁘면 결과를 내지 않는다.
- `결과.md`를 읽어 보고 마음에 들면 `dati-v1.zip`을 서버로 보낸다: `scp lora\out\v1\dati-v1.zip dg@서버:~/`

## 4. 서버: 합치고, 시험하고, 켜기

```bash
lora/server.sh add ~/dati-v1.zip   # 1분쯤. 원래 모델의 복사본에 합쳐 새 모델을 만든다
lora/server.sh test v1             # 평가 63문항을 원래 모델과 견준다. 40분쯤, 그동안 답이 느리다
lora/server.sh on v1               # 시험을 통과해야 켜진다
lora/server.sh off                 # 언제든 원래 모델로
```

통과율·형식이 떨어지거나, 안전·지어내지 않기 문항이 나빠지거나, 1.5배 넘게 느려지면 켜지지 않는다. 연습용 모델은 켜지지 않는다.

## 알아 둘 것

- **학습 자료(.jsonl)와 학습한 파일(.zip)에는 개인 이야기가 남는다.** 이 저장소는 공개라 `.gitignore`로 막아 두었다. 다른 곳에도 올리지 말 것. `결과.md`도 질문과 답이 들어 있다 (zip에는 안 들어간다).
- 말투와 형식을 가르치는 데 쓴다. 내 정보나 최신 사실은 기억·문서 검색이 맞다 (고치고 지우기 쉽다).
- Qwen2.5-3B는 비상업용 라이선스다.
- 왜 합치나: Ollama 0.40.22가 LoRA 붙이기(`ADAPTER`)와 양자화를 뺐다(12/24 확인). `merge.py`가 LoRA가 건드리는 칸만 풀어서 더하고(Q8), 나머지는 원본 바이트를 그대로 옮긴다. 파일은 1.9 → 2.1GB, 속도는 10%쯤 느려진다.
