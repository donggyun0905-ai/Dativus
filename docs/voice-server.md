# Dati 목소리 서버 (개인용)

Dati가 말풍선과 같이 **학습한 Dati 목소리**로 말하게 한다. 학습은 집 PC 그래픽카드(RTX 3060)에서 한 번 하고,
서버는 만들어진 목소리로 **읽기만** 한다(CPU). 그래서 회사 노트북처럼 그래픽카드 없는 곳에서도 같은 목소리가 나온다.

```
Dati / 웹 ──(로그인 토큰)──> FastAPI /api/v1/voice/speak ──> dati-voice 컨테이너 GET /speak?text=&emotion=
                               ├ 허락된 계정만 (VOICE_ALLOWED_USERS)
                               └ 한 번 만든 소리는 캐시 (fastapi_data/voice_cache)
```

## 0. 꼭 지킬 것

- **개인용이다.** 목소리는 Fish Audio 무료 음성으로 학습했다(비상업·개인 용도). `.env`의 `VOICE_ALLOWED_USERS`에
  주인 계정 user_id만 적는다. 다른 계정은 메뉴도 안 보이고 `/voice/speak`는 403이다.
- 목소리 모델, 기준 음성, 기본 모델은 **공개 저장소에 넣지 않는다.** 서버의 `~/hub/dati-voice-src/voice-server/voice`, `models`에만 둔다 (`.gitignore`로 빠짐).
- PC → 서버로 묶음을 옮기기 전(scp)에는 **사람에게 먼저 묻는다.**
- 목소리 컨테이너는 메모리를 3~4GB 쓴다(PC 리눅스 도커에서 3.1~3.9GB). 올리기 전에 `free -h`로 여유를 보고,
  available이 5GB보다 적으면 멈추고 사람에게 알린다.

## 1. 목소리 컨테이너 (dati-voice)

코드(Dockerfile, `dati_voice_server.py`, `docker-compose.voice.yml`, 설치 안내 `DEPLOY-VOICE.md`)는 이 저장소의 `voice-server/`에 있다.
목소리·기본 모델 파일(약 1.4GB: 학습한 목소리, 기본 모델, 감정별 기준 음성 8개)은 PC의 `Desktop\dati-voice\server-bundle`에서
사람의 허락을 받고 서버 `~/hub/dati-voice-src/voice-server/`의 `voice/`, `models/`로 옮긴다. 띄우는 방법은 `voice-server/DEPLOY-VOICE.md`.

- API: `GET /health`, `GET /speak?text=<300자 이하>&emotion=<평소|신남|다정|슬픔|화남|걱정|놀람|얀데레>`
  → `audio/wav` 스트리밍 (16bit 모노 32kHz, 길이 칸이 0xFFFFFFFF인 머리말 뒤에 PCM 조각)
- 서버 밖으로 포트를 열지 않는다. Dativus 네트워크(`dativus_default`)에 `dati-voice`라는 이름으로 붙는다.
- PC 리눅스 도커(CPU 4개)에서 잰 값: 첫 소리 2.3~3.8초, 3.6초짜리 말 전체 6.2~7.7초, 켜는 데 42초.
  서버에서 같은 문장으로 다시 재서 사람에게 알린다.

## 2. Dativus에 연결

`~/hub/dativus/.env`에 더한다:
```
VOICE_ALLOWED_USERS=<주인 계정 user_id>      # 사람에게 묻는다. 여러 개면 쉼표
# VOICE_URL=http://dati-voice:9880           # 기본값. 목소리 컨테이너를 다른 기계로 옮기면 바꾼다
# VOICE_MODEL_TAG=v1                         # 목소리를 다시 학습하면 v2로 바꿔 예전 캐시를 안 쓰게 한다
```
띄우는 명령에 `-f deploy/voice.server.yml`을 더한다 (`deploy/auto-update.env`의 `DATIVUS_UP`도 같이 고친다):
```bash
docker compose -p dativus -f docker-compose.yml -f deploy/docker-compose.server.yml -f deploy/voice.server.yml --profile tunnel up -d --build fastapi
docker compose -p dativus exec fastapi python -c "import httpx;print(httpx.get('http://dati-voice:9880/health',timeout=5).status_code)"
```
200이 나오면 끝. 실제 재생 확인은 Dati에서 한다 (주인 계정으로 로그인 → 메뉴 "목소리").

## 3. 문제 해결

- `/api/v1/voice/status`가 `enabled:false` → 계정이 `VOICE_ALLOWED_USERS`에 없거나 `VOICE_URL`이 비어 있다.
- `/voice/speak`가 502 → 목소리 컨테이너 기록(`docker logs dati-voice --tail 50`)과 네트워크 연결을 본다.
- 느리다 → 자주 쓰는 대사를 미리 한 번씩 읽혀 캐시에 넣어 둔다. 새 미니 PC가 오면 목소리 컨테이너만 옮기고 `VOICE_URL`을 바꾼다.
- 끄기: 띄우는 명령에서 `-f deploy/voice.server.yml`을 빼고, 목소리 컨테이너를 내린다.
