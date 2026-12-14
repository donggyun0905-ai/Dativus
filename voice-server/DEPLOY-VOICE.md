# Dati 목소리 서버 설치 안내 (집 서버 homelab용)

이 묶음은 주인의 PC에서 학습한 **Dati 목소리**를 서버에서 돌리는 작은 API다.
GPT-SoVITS v2Pro(MIT)를 CPU로 돌린다. 코드는 이 폴더(Dativus 저장소 `voice-server/`), 목소리·기본 모델 파일(약 1.4GB)은 저장소 밖에서 따로 복사한다. 빌드된 이미지 약 6GB. 쓰는 사람은 주인 한 명(+면접 시연)이다.

## 0. 들어 있는 것

| 경로 | 크기 | 내용 |
|---|---|---|
| `Dockerfile` | | python 3.10 + CPU torch 2.5.1 + GPT-SoVITS 공식 저장소 커밋 `445d18cc` (학습에 쓴 코드와 같은 TTS.py, 스트리밍 지원) |
| `dati_voice_server.py` | | API (`/health`, `/speak`) |
| `docker-compose.voice.yml` | | 컨테이너 설정 (메모리 5GB, CPU 4개, 127.0.0.1에만 열림) |
| `voice/weights/` (저장소에 없음) | 약 279MB | 학습한 Dati 목소리 (`dati-gpt.ckpt`, `dati-sovits.pth`) |
| `voice/refs/`, `voice/emotions.json` (저장소에 없음) | | 감정별 기준 음성 8개 (평소·신남·다정·슬픔·화남·걱정·놀람·얀데레) |
| `models/` (저장소에 없음) | 약 1.1GB | GPT-SoVITS 기본 모델 (hubert, roberta, sv, fast_langdetect) |

이 묶음은 주인 PC에서 **도커로 빌드·실행해 확인했다** (아래 "확인한 것").

## 1. 서버로 옮기기

1) 코드: 서버의 Dativus 저장소에서 이 브랜치를 받는다 (`voice-server/` 폴더).
2) 목소리·기본 모델 (주인 PC에서, 주인이 허락한 뒤): `voice/`, `models/` 두 폴더를 서버의 `voice-server/` 안으로 복사한다.

```powershell
scp -r C:\Users\PC_1M\Desktop\dati-voice\server-bundle\voice C:\Users\PC_1M\Desktop\dati-voice\server-bundle\models dg@homelab:hub/dati-voice-src/voice-server/
```

## 2. 서버에서 빌드·실행

```bash
cd ~/hub/dati-voice-src/voice-server
docker compose -p dati-voice -f docker-compose.voice.yml up -d --build   # 첫 빌드는 수 분~10분대 (pip 설치)
docker compose -p dati-voice -f docker-compose.voice.yml logs -f          # 모델 올리기 + 준비 운동 (주인 PC 도커에서 42초)
curl -s http://127.0.0.1:9880/health
# {"ok":true,"device":"cpu","emotions":["평소",...]}
```

## 3. 말하기 시험 + 속도 재기 (3회)

```bash
for i in 1 2 3; do
  curl -s -G -o /tmp/t$i.wav -w "first=%{time_starttransfer}s total=%{time_total}s\n" \
    --data-urlencode "text=벌써 열두 시 반이야. 점심 먹고 와!" --data-urlencode "emotion=평소" \
    http://127.0.0.1:9880/speak
done
```
- `first`는 머리말이 바로 와서 작게 나온다. 실제 "첫 소리"는 `total`과 소리 길이로 판단한다.
- 결과(3회 total, `docker stats --no-stream`의 메모리)를 주인에게 알려 준다.
- 주인 PC 도커(CPU 4개) 기준: 첫 소리 2.3~3.8초, 전체 6.2~7.7초 (소리 약 3.6초). 서버 CPU는 다를 수 있다.
- 컨테이너 안에서 재려면 `docker exec`로 파이썬 클라이언트를 돌려 첫 조각이 오는 시각을 잰다 (curl의 first는 머리말이라 의미 없음).

## 4. 메모리·CPU

- 컨테이너 한도: 메모리 5GB, CPU 4개. 실제 사용 3.1~3.9GB (주인 PC 도커에서 잰 값).
- 서버 메모리가 빠듯하면 `VOICE_THREADS`·`cpus`를 줄인다(느려진다).
- 한 번에 한 문장씩만 만든다(요청이 겹치면 줄을 선다).

## 5. Dativus와 연결 (코드 작업은 Dativus 저장소에서)

- **바깥에 직접 열지 않는다.** Cloudflare 터널·nginx에 9880을 연결하지 않는다.
- compose가 이 컨테이너를 Dativus 네트워크(`dativus_default`)에 `dati-voice`라는 이름으로 붙인다.
  Dativus 쪽 설정(`VOICE_URL`, `VOICE_ALLOWED_USERS`, `deploy/voice.server.yml`)은 `docs/voice-server.md`.
  Dativus 스택이 먼저 떠 있어야 한다 (네트워크가 없으면 시작 실패).
- 응답은 `audio/wav` 스트림(16bit, 1채널, 32kHz, 길이 자리는 최댓값).
- 글자 수 300자 제한. 긴 답은 문장 몇 개만 읽게 한다.

## 6. 업데이트·되돌리기

- 목소리를 다시 학습하면 `voice/weights/` 두 파일만 바꾸고 `docker compose -p dati-voice -f docker-compose.voice.yml restart`.
- 끄기: `docker compose -p dati-voice -f docker-compose.voice.yml down` (파일은 남는다). 지우기: 폴더 삭제 + `docker image rm dati-voice:445d18cc`.

## 확인한 것 (주인 PC, 2026-12-14)

- 학습: 새 샘플 48개(2분 56초), SoVITS 8에폭 + GPT 15에폭, RTX 3060에서 약 10분.
- 속도(같은 문장 3개 × 3회 중앙값): 그래픽카드 스트리밍 첫 소리 0.5~0.6초 / CPU 스트리밍 2.1~2.5초 / CPU 기본 6.5~11.2초.
- API(윈도 CPU): 첫 소리 3.1~4.2초, 결과 WAV 정상(32kHz, 1채널).
- 도커(리눅스, python:3.10-slim) 빌드 성공, 이미지 약 6GB. `/health` 정상, 8개 감정 응답.
- 도커 안 스트리밍: 첫 소리 2.3~3.8초 / 전체 6.2~7.7초 (재시작 후 준비 운동 포함 7회). 메모리 3.1~3.9GB.
- 처음 만든 이미지(공식 태그 코드)는 스트리밍이 안 돼서 첫 소리 = 전체(6~7초)였다 → 학습에 쓴 코드와 TTS.py가 같은 커밋 `445d18cc`로 바꿨다.
  (그 커밋과 학습 패키지는 추론 코드가 같다. 다른 곳은 학습·onnx·웹UI 쪽뿐)
- 이 저장소 버전(`voice-server/`)으로 다시 빌드·실행: 켜기 39초, 첫 소리 2.1~3.3초 / 전체 6.6~7.3초, 메모리 4.0GB, 이미지 6.0GB.
