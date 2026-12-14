# Dati 목소리 서버 (개인용)

Dati가 말풍선과 같이 **학습한 Dati 목소리**로 말하게 한다. 학습은 집 PC 그래픽카드(RTX 3060)에서 한 번 하고,
서버는 만들어진 목소리로 **읽기만** 한다(CPU). 그래서 회사 노트북처럼 그래픽카드 없는 곳에서도 같은 목소리가 나온다.

```
Dati / 웹 ──(로그인 토큰)──> FastAPI /api/v1/voice/speak ──> 목소리 서버 (GPT-SoVITS api_v2, 서버 본체 172.17.0.1:9880)
                               │  허락된 계정만                    └ tones.json의 감정별 기준 음성
                               └  한 번 만든 소리는 캐시 (fastapi_data/voice_cache)
```

## 0. 꼭 지킬 것

- **개인용이다.** 목소리는 Fish Audio 무료 음성으로 학습했다(비상업·개인 용도). `.env`의 `VOICE_ALLOWED_USERS`에
  주인 계정 user_id만 적는다. 다른 계정은 메뉴도 안 보이고 `/voice/speak`는 403이다.
- 목소리 모델(.pth/.ckpt), 기준 음성, `tones.json`은 **공개 저장소에 넣지 않는다.** 서버의 `VOICE_DIR`(기본 `~/hub/voice`)에만 둔다.
- PC → 서버로 파일을 옮기기 전(scp)에는 **사람에게 먼저 묻는다.**
- 이미 돌고 있는 서비스 설정은 바꾸지 않는다. 메모리가 모자라면 멈추고 사람에게 알린다.

## 1. 서버 점검 (바꾸는 것 없음)

```bash
nproc; free -h; lscpu | grep -E "Model name|^CPU\(s\)"; df -h ~
```
- 목소리 서버는 모델을 올려 두는 데 약 2~4GB를 쓴다(추정). `free -h`의 available이 5GB보다 적으면 멈추고 사람에게 알린다.
- 결과(CPU 이름, 코어 수, 남은 메모리)를 사람에게 그대로 알린다.

## 2. PC에서 목소리 묶기 (PC 쪽 Claude가 한다)

`Desktop\dati-voice`에서 아래만 모아 `dati-voice-server.zip`을 만든다. 학습 자료와 원본 mp3 전체는 넣지 않는다.
```
dati-voice-server/
  weights/  <GPT 가중치>.ckpt  <SoVITS 가중치>.pth        # 학습 결과 (약 290MB)
  ref/      normal.<확장자> happy.… sad.… angry.… worry.… surprise.… gentle.… yandere.…   # 감정별 기준 음성 (각 3~10초)
  tones.json                                              # 3장 형식, 서버 경로로 적는다
  VERSION.txt                                             # PC에 설치한 GPT-SoVITS 버전/커밋, 쓴 기본 모델 이름
```
그다음 **사람에게 물어서 허락을 받은 뒤** 옮긴다:
```powershell
scp dati-voice-server.zip dg@homelab:hub/
```

## 3. tones.json

```json
{
  "default": "평소",
  "params": { "streaming_mode": true, "media_type": "wav", "text_split_method": "cut5" },
  "tones": {
    "평소": { "ref_audio_path": "/home/dg/hub/voice/ref/normal.mp3", "prompt_text": "찾았어. 오른쪽 위에 있는 파란 버튼이야." },
    "신남": { "ref_audio_path": "/home/dg/hub/voice/ref/happy.mp3",  "prompt_text": "…그 기준 음성의 대사 그대로…" }
  }
}
```
- `ref_audio_path`는 **목소리 서버(서버 본체)** 기준 경로다. `prompt_text`는 그 음성에서 실제로 말한 대사다.
- `params`는 모든 요청에 붙는 api_v2 설정이다. PC에서 재 본 가장 빠른 설정(스트리밍)을 PC 쪽 Claude가 적어 준다.
  설치한 api_v2 버전에 따라 `streaming_mode`가 true/false 대신 숫자일 수 있으니 `api_v2.py` 맨 위 설명을 보고 맞춘다.
- 감정 이름은 Dati가 보내는 값이다. 없는 이름이 오면 `default`로 읽는다.
- 이 파일을 고치면 fastapi를 다시 띄울 필요는 없다 (요청마다 읽는다). 설정이 바뀌면 캐시 키도 바뀐다.

## 4. 목소리 서버 설치 (서버 본체, CPU)

```bash
mkdir -p ~/hub/voice && cd ~/hub/voice
unzip ~/hub/dati-voice-server.zip && mv dati-voice-server/* . && rmdir dati-voice-server
cat VERSION.txt                                  # PC와 같은 버전을 받는다
git clone https://github.com/RVC-Boss/GPT-SoVITS.git && cd GPT-SoVITS
git checkout <VERSION.txt의 태그 또는 커밋>
python3 -m venv .venv && . .venv/bin/activate
pip install torch torchaudio --index-url https://download.pytorch.org/whl/cpu    # CPU판 (CUDA판을 받지 않는다)
pip install -r requirements.txt                  # 실패하는 줄이 있으면 멈추고 사람에게 알린다
```
- 기본 모델(`GPT_SoVITS/pretrained_models`)은 VERSION.txt에 적힌 것과 같은 것을 공식 Hugging Face(`lj1995/GPT-SoVITS`)에서 받는다.
  저장소 README의 "Pretrained Models" 안내를 따른다.
- `GPT_SoVITS/configs/tts_infer.yaml`을 복사해 `dati_infer.yaml`을 만들고 버전 칸에 아래를 적는다:
  `device: cpu`, `is_half: false`, `t2s_weights_path: /home/dg/hub/voice/weights/<GPT>.ckpt`,
  `vits_weights_path: /home/dg/hub/voice/weights/<SoVITS>.pth`, `version:`은 VERSION.txt대로(v2Pro).
- 손으로 한 번 띄워서 확인:
```bash
python api_v2.py -a 127.0.0.1 -p 9880 -c GPT_SoVITS/configs/dati_infer.yaml &
sleep 60
time curl -s -o /tmp/t.wav -X POST http://127.0.0.1:9880/tts -H 'Content-Type: application/json' \
  -d '{"text":"안녕! 오늘도 같이 힘내 보자.","text_lang":"ko","ref_audio_path":"/home/dg/hub/voice/ref/normal.mp3","prompt_text":"찾았어. 오른쪽 위에 있는 파란 버튼이야.","prompt_lang":"ko","media_type":"wav"}'
ls -l /tmp/t.wav; kill %1
```
  걸린 시간과 파일 크기를 사람에게 알린다 (PC CPU는 기본 설정 6.5~11초, 스트리밍 첫 소리 2.1~2.5초였다).

## 5. 늘 켜 두기 (systemd)

```bash
cd ~/hub/voice/GPT-SoVITS
sed -e "s#__USER__#$USER#" -e "s#__DIR__#$PWD#" ~/hub/dativus/deploy/dati-voice.service \
  | sudo tee /etc/systemd/system/dati-voice.service >/dev/null
sudo systemctl daemon-reload && sudo systemctl enable --now dati-voice
sleep 60; journalctl -u dati-voice -n 30
```
- `172.17.0.1`(docker0)에만 듣는다. 서버 밖에서는 안 보이고 컨테이너에서만 닿는다.
- ufw를 쓰는 서버라면: `sudo ufw allow from 172.16.0.0/12 to any port 9880 proto tcp`
- 메모리 상한 4GB, 낮은 우선순위(Nice=10)로 돈다.

## 6. Dativus에 연결

`~/hub/dativus/.env`에 더한다:
```
VOICE_DIR=/home/dg/hub/voice
VOICE_ALLOWED_USERS=<주인 계정 user_id>      # 사람에게 묻는다. 여러 개면 쉼표
```
띄우는 명령에 `-f deploy/voice.server.yml`을 더한다 (`deploy/auto-update.env`의 `DATIVUS_UP`도 같이 고친다):
```bash
docker compose -p dativus -f docker-compose.yml -f deploy/docker-compose.server.yml -f deploy/voice.server.yml --profile tunnel up -d --build fastapi
```
확인 (컨테이너 → 목소리 서버):
```bash
docker compose -p dativus exec fastapi python -c "import httpx;print(httpx.get('http://host.docker.internal:9880/docs',timeout=5).status_code)"
```
200이 나오면 끝. 실제 재생 확인은 Dati에서 한다 (주인 계정으로 로그인 → 메뉴 "목소리").

## 7. 문제 해결

- `/api/v1/voice/status`가 `enabled:false` → 계정이 `VOICE_ALLOWED_USERS`에 없거나, `VOICE_URL`/`tones.json`이 없다.
- `/voice/speak`가 502 → 목소리 서버 기록 `journalctl -u dati-voice -n 50`. 기준 음성 경로가 서버 기준인지 본다.
- 너무 느리다 → `tones.json`의 `params`에서 스트리밍이 켜져 있는지 본다. 그래도 느리면 자주 쓰는 대사를 미리 한 번씩 읽혀
  캐시에 넣어 둔다. 새 미니 PC가 오면 목소리 서버만 그쪽으로 옮기고 `VOICE_URL`을 바꾼다.
- 끄기: `sudo systemctl disable --now dati-voice` 후 띄우는 명령에서 `-f deploy/voice.server.yml`을 뺀다.
