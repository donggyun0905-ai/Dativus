# Dativus + Brain_Data 서버 배포 안내서

**대상 서버 (사용자 결정 2026-12-13): Oracle Cloud 무료 ARM (Ampere A1, 4 OCPU, 24GB, GPU 없음, Ubuntu).**
홈랩 서버는 메모리(남은 7GB)와 포트가 모자라서 쓰지 않는다. 다른 서버에 올릴 때도 이 문서를 쓰되 2장의 판단을 따른다.

이 문서는 서버에서 작업하는 사람이나 Claude Code 세션이 **처음부터 끝까지 그대로 따라 할 수 있게** 쓴 것이다.
위에서부터 순서대로 하고, 각 단계의 "확인"이 통과한 뒤에 다음으로 넘어간다.

## 0. 꼭 지킬 것

- **비밀값(API 키, 비밀번호, 토큰)은 채팅·로그·커밋에 쓰지 않는다.** `.env` 파일에만 두고, 내용을 출력하지 않는다.
  `GROQ_API_KEY`는 사람이 직접 `.env`에 붙여 넣는다 (세션이 값을 묻거나 받지 않는다).
- 이 두 저장소는 공개 저장소다. 서버에서 **커밋·푸시하지 않는다.** 바꿀 게 생기면 기록만 해 두고 사람에게 알린다.
- 제품 기능에 Gemini 등 유료 외부 API를 쓰지 않는다. 화면 글자·가져온 대화는 서버의 로컬 qwen(Ollama)만 쓴다.
- 밖으로 여는 포트는 **22(SSH), 80, 443** 뿐이다. 나머지는 이 안내서의 덧씌우기 파일이 `127.0.0.1`에만 묶는다.
  Docker가 연 포트는 ufw 방화벽을 **거치지 않으므로** 방화벽만 믿지 말고 덧씌우기 파일을 꼭 쓴다.
- 다른 서비스나 다른 사용자의 컨테이너가 이미 있으면 건드리지 않는다. 포트가 겹치면 멈추고 사람에게 묻는다.

## 1. 구성 한눈에 보기

```
인터넷 ──443──▶ cloudflared(Tunnel) 또는 caddy(80/443) ──▶ frontend(nginx)
                                            ├ /api, /ws   → spring:8080 ─ db(PostgreSQL)
                                            ├ /ai/        → fastapi:8000 ─ neo4j, Chroma, bge-m3
                                            ├ /download/  → Dati-setup.exe
                                            └ 그 밖        → React 화면
fastapi ──(서버 안)──▶ Ollama qwen2.5:14b (호스트에 설치)
fastapi ──Kafka──▶ Brain_Data (kafka → flink/clickhouse)   ← 두 compose를 공유 네트워크로 연결
밤 4시 cron: Brain_Data make memory-night → fastapi /api/v1/memory/consolidate, /api/v1/memory/day
```

- 저장소는 합치지 않는다. 두 compose 묶음을 Docker 네트워크 하나로 잇는다 (Brain_Data 쪽 네트워크 이름: `data-brain_default`).
- 서버용 설정 파일은 Dativus 저장소 `deploy/`에 있다:
  - `deploy/docker-compose.server.yml`: Dativus 덧씌우기 (Caddy, 포트 잠그기, Brain_Data 네트워크, Ollama 연결)
  - `deploy/Caddyfile`: 도메인 → frontend
  - `deploy/brain-data.server.yml`: Brain_Data 덧씌우기 (포트 잠그기)

## 2. 서버 점검

```bash
cat /etc/os-release | head -2
free -g                       # 전체 메모리
nproc
df -h ~                       # 여유 디스크 (최소 60GB 권장: 이미지 + bge-m3 + qwen 9GB + 데이터)
nvidia-smi                    # GPU (없으면 "command not found")
docker version --format '{{.Server.Version}}'
docker compose version        # 2.24 이상이어야 덧씌우기 파일의 !override, !reset이 동작
ss -ltnp | grep -E ':(80|443|8000|8080|8081|8123|3000|9090|29092|7474|7687|11434)\b'   # 이미 쓰는 포트
```

판단:
- **메모리**: Brain_Data core 약 9GB + Dativus 약 5~6GB(neo4j, postgres, spring, fastapi+bge-m3). 32GB 이상이면 그대로,
  16~31GB면 Brain_Data를 `docker-compose.local.yml`(가벼운 설정, 약 7.5GB)과 함께 띄운다 (6장).
  오라클 24GB 예상: Brain_Data 가벼운 설정 약 7.5GB + Dativus 약 6GB + qwen2.5:7b 약 5GB = 약 19GB.
- **GPU / 로컬 LLM**: GPU(VRAM 10GB 이상)가 있으면 `qwen2.5:14b`, 없으면 **`qwen2.5:7b`** (오라클 ARM은 이쪽).
  `.env`의 `LOCAL_LLM_MODEL`로 정한다 (8장). CPU 7b는 "찾아줘" 한 번에 수 초~십수 초 걸린다 (추측, 7장에서 잰다).
- **CPU 종류**: `uname -m`이 `aarch64`(ARM)이면 6장에서 Flink 이미지 빌드가 되는지 특히 확인한다 (PyFlink ARM 설치 파일 여부는 아직 확인 안 함).
- 위 포트 중 이미 쓰이는 게 있으면 멈추고 사람에게 알린다 (특히 80/443).
- 결과를 사람에게 한 번 짧게 보고한다: OS, 메모리, GPU, 디스크, 겹치는 포트.

## 3. 도메인과 방화벽

공개 방식을 사람에게 묻고 하나를 고른다. 이후 명령의 `<공개>` 자리에 `caddy` 또는 `tunnel`을 넣는다.
- **tunnel (추천)**: Cloudflare Tunnel. 서버 포트를 하나도 열지 않는다. 도메인이 Cloudflare에 있어야 한다.
  사람이 Cloudflare 대시보드 → Zero Trust → Networks → Tunnels에서 터널을 만들고, Public Hostname을
  `<도메인>` → 서비스 `http://frontend:80`으로 정한 뒤, 터널 토큰을 서버 `.env`의 `CLOUDFLARE_TUNNEL_TOKEN=`에 **직접** 넣는다
  (토큰은 채팅으로 받지 않는다). 이 방식이면 아래 1~3번(DNS A 레코드, 80/443 열기)은 건너뛰고 4번 시간대만 한다.
  Ollama용 방화벽 규칙은 두 방식 모두 7장에서 한다.
- **caddy**: 서버가 80/443을 직접 받는다. 아래 1~4번을 모두 한다.

1. 사람에게 쓸 도메인을 묻는다 (예: `dativus.example.com`). 도메인의 **A 레코드가 이 서버 공인 IP**를 가리켜야 한다.
   ```bash
   curl -s https://api.ipify.org; echo        # 서버 공인 IP
   getent hosts <도메인>                       # 같은 IP가 나와야 한다
   ```
   다르면 사람에게 DNS 설정을 부탁하고 기다린다 (Caddy가 인증서를 못 받는다).
2. 클라우드 쪽 방화벽:
   - **오라클**: 콘솔 → 네트워킹 → VCN → 보안 목록(Security List)에 TCP 80, 443 수신(0.0.0.0/0) 규칙을 **사람에게** 추가해 달라고 한다.
   - 오라클 Ubuntu 이미지는 서버 안 iptables도 22번 말고 다 막아 둔다. 아래로 연다:
     ```bash
     sudo iptables -I INPUT 6 -p tcp -m state --state NEW --dport 80 -j ACCEPT
     sudo iptables -I INPUT 6 -p tcp -m state --state NEW --dport 443 -j ACCEPT
     sudo netfilter-persistent save
     ```
     이때는 아래 ufw 단계는 건너뛴다 (오라클 이미지는 ufw 대신 iptables를 쓴다. 둘을 섞지 않는다).
   - AWS 등 다른 클라우드도 보안 그룹에서 80, 443을 연다.
3. ufw (오라클이 아닌 서버에서, Ollama 같은 Docker 밖 서비스용):
   ```bash
   sudo ufw allow OpenSSH
   sudo ufw allow 80/tcp
   sudo ufw allow 443/tcp
   sudo ufw status            # 이미 켜져 있으면 규칙만 추가. 꺼져 있으면 사람에게 묻고 `sudo ufw enable`
   ```
   SSH 규칙을 넣기 전에 ufw를 켜지 않는다 (접속이 끊긴다).
4. 시간대: 밤 작업과 "오늘/어제" 계산이 서버 시간대를 따른다.
   ```bash
   sudo timedatectl set-timezone Asia/Seoul
   ```

## 4. 저장소 받기

```bash
mkdir -p ~/dativus-deploy && cd ~/dativus-deploy
git clone https://github.com/donggyun0905-ai/Dativus.git
# 이 안내서가 아직 main에 병합 전이면: (cd Dativus && git checkout docs/server-deploy)
git clone https://github.com/donggyun0905-ai/Brain_Data.git
```

두 폴더가 나란히 있어야 한다 (`~/dativus-deploy/Dativus`, `~/dativus-deploy/Brain_Data`).

## 5. 공유 비밀 만들기

`BRAIN_SERVICE_TOKEN`은 두 저장소의 `.env`에 **같은 값**으로 들어간다. 화면에 찍지 말고 파일로 바로 넣는다.

```bash
cd ~/dativus-deploy
umask 077
echo "BRAIN_SERVICE_TOKEN=$(openssl rand -hex 32)" > /tmp/brain_token.env
```

## 6. Brain_Data 띄우기

```bash
cd ~/dativus-deploy/Brain_Data
cp .env.example .env
sed -i 's/^CAPACITY_EPS=.*/CAPACITY_EPS=640/' .env    # 모를 때는 낮게 (CLAUDE.md 처리 능력 측정 참고)
cat /tmp/brain_token.env >> .env
chmod 600 .env
```

Flink 이미지가 ARM에서 빌드되지 않으면 멈추고 사람에게 알린다. 이때 Flink 없이도 창 기록(activity)과 밤 하루 요약은 동작한다
(ClickHouse Kafka 엔진만 쓴다, ADR-0025). 대화 기억 경로(memory_job)만 빠진다.

메모리 32GB 이상:
```bash
docker compose -f docker-compose.yml -f ../Dativus/deploy/brain-data.server.yml --profile core up -d
```
메모리 16~31GB, **오라클 24GB** (가벼운 설정을 같이 겹친다):
```bash
docker compose -f docker-compose.yml -f docker-compose.local.yml -f ../Dativus/deploy/brain-data.server.yml \
  --profile core up -d
```

확인:
```bash
docker compose ps                                     # kafka, jobmanager, taskmanager, clickhouse가 running/healthy
docker network ls | grep data-brain                   # data-brain_default 가 있어야 한다
docker compose exec kafka /opt/kafka/bin/kafka-topics.sh --bootstrap-server localhost:9092 --list \
  | grep -E '^(dativus\.episodes|dativus\.activity|memory\.episodes)$'
curl -s -u databrain:databrain 'http://localhost:8123/?query=SHOW%20TABLES' | grep -E 'memory_episodes|activity_segments'
```
토픽 3개, 테이블 2개가 보여야 한다. ClickHouse 표가 없으면 볼륨이 예전 것이라 `infra/clickhouse/init.sql`이 안 돈 것이다.
이때는 사람에게 묻고 진행한다 (볼륨을 지우면 그 안 데이터가 사라진다).

대화 기억 실시간 작업(Flink) 제출:
```bash
docker compose exec -d jobmanager flink run -py /opt/databrain/src/databrain/flink_jobs/memory_job.py \
  --pyFiles /opt/databrain/src live
sleep 20
curl -s http://localhost:8081/jobs/overview | grep -o '"name":"[^"]*","state":"[^"]*"'
```
`RUNNING` 작업이 하나 보여야 한다. 쇼핑 로그용 `main_job`/`vital_job`은 서비스에 필요 없으니 띄우지 않는다.

## 7. Ollama + 로컬 qwen (GPU 없으면 7b)

```bash
curl -fsSL https://ollama.com/install.sh | sh
sudo mkdir -p /etc/systemd/system/ollama.service.d
printf '[Service]\nEnvironment="OLLAMA_HOST=0.0.0.0:11434"\nEnvironment="OLLAMA_KEEP_ALIVE=5m"\nEnvironment="OLLAMA_NUM_PARALLEL=1"\n' \
  | sudo tee /etc/systemd/system/ollama.service.d/override.conf
sudo systemctl daemon-reload && sudo systemctl restart ollama
MODEL=qwen2.5:7b                 # GPU(VRAM 10GB 이상)가 있으면 qwen2.5:14b
ollama pull $MODEL               # 7b 약 4.7GB / 14b 약 9GB
time ollama run $MODEL "한 단어로 대답해: 하늘 색은?"   # 답이 나오면 통과. 걸린 시간을 사람에게 알린다
```
컨테이너 → Ollama 방화벽 규칙 (**공개 방식과 상관없이 꼭 한다**. 빠지면 10장의 `host.docker.internal:11434` 확인이 실패한다):
```bash
# 오라클 Ubuntu (iptables가 22번 말고 다 막음)
sudo iptables -I INPUT 6 -s 172.16.0.0/12 -p tcp --dport 11434 -j ACCEPT
sudo netfilter-persistent save
# ufw를 쓰는 서버라면 위 대신
# sudo ufw allow from 172.16.0.0/12 to any port 11434 proto tcp
```
- Ollama는 0.0.0.0으로 듣지만 Docker 네트워크(172.16.0.0/12)에서만 허용했다. 오라클에서는 보안 목록과 iptables가,
  다른 서버에서는 ufw가 밖을 막는다. `curl -m 5 http://<공인IP>:11434` 가 **밖에서** 실패해야 한다.
- 이미 Ollama가 설치돼 다른 용도로 쓰이고 있으면 설정을 바꾸기 전에 사람에게 묻는다.

## 8. Dativus 설정 (.env)

```bash
cd ~/dativus-deploy/Dativus
cp .env.example .env
chmod 600 .env
JWT=$(openssl rand -hex 48)       # 96자. Spring HS512는 64바이트 이상 필요
python3 - "$JWT" <<'PY'
import re, sys, secrets, pathlib
jwt = sys.argv[1]
p = pathlib.Path(".env"); s = p.read_text()
vals = {
  "DB_PASSWORD": secrets.token_hex(24),
  "NEO4J_PASSWORD": secrets.token_hex(24),
  "JWT_SECRET": jwt,
  "JWT_SECRET_KEY": jwt,            # Spring과 FastAPI가 같은 키를 써야 로그인 토큰이 통한다
  "JWT_ALGORITHM": "HS512",
  "GROQ_FAST_MODEL": "openai/gpt-oss-20b",
  "GROQ_MAIN_MODEL": "openai/gpt-oss-120b",
  "BRAIN_KAFKA_BOOTSTRAP": "kafka:9092",
  "BRAIN_EPISODE_TOPIC": "dativus.episodes",
  "MEMORY_CONSOLIDATION": "sleep",
  "LOCAL_LLM_MODEL": "qwen2.5:7b",   # 7장에서 받은 모델과 같게 (GPU 서버면 qwen2.5:14b)
}
for k, v in vals.items():
    s, n = re.subn(rf"^{k}=.*$", f"{k}={v}", s, flags=re.M)
    if not n: s += f"\n{k}={v}"
p.write_text(s)
print("ok")
PY
unset JWT
sed -i '/^BRAIN_SERVICE_TOKEN=/d' .env && cat /tmp/brain_token.env >> .env && rm /tmp/brain_token.env
printf 'DOMAIN=<도메인>\nBRAIN_NETWORK=data-brain_default\nCLOUDFLARE_TUNNEL_TOKEN=\n' >> .env     # <도메인>을 실제 값으로. 토큰은 사람이 직접
grep -c '^GROQ_API_KEY=$' .env     # 1이면 아직 비어 있음
```

`GROQ_API_KEY`: **사람에게** 서버에서 직접 `nano ~/dativus-deploy/Dativus/.env`로 열어 넣어 달라고 한다. 값을 채팅으로 받지 않는다.
넣었는지는 `grep -c '^GROQ_API_KEY=.\+' .env` 가 1인지로만 확인한다.

`CORS_ALLOWED_ORIGINS`는 덧씌우기 파일이 `https://<도메인>,http://localhost`로 채우므로 비워 둬도 된다.

## 9. Dati 설치 파일 올리기

설치 파일은 **사람의 Windows PC**에서 만든다 (Tauri 빌드). 도메인을 허용 목록에 넣어야 Dati가 그 서버로 로그인한다.

사람에게 부탁할 것 (PC의 `Desktop\Dativus`에서, 최신 main을 받은 뒤):
```powershell
powershell -ExecutionPolicy Bypass -File dativus-desktop\tools\build-installer.ps1 -AllowedHosts "<도메인>"
scp downloads\Dati-setup.exe <서버사용자>@<서버주소>:~/dativus-deploy/Dativus/downloads/
```
- `public\voices`, `public\character` 안 파일이 설치 파일에 같이 들어간다. 목소리(Fish Audio)는 라이선스를 확인하기 전까지
  사람이 빼고 빌드할지 정한다.
- 서버 확인: `ls -lh ~/dativus-deploy/Dativus/downloads/Dati-setup.exe` (약 6MB)
- 설치 파일이 없어도 웹은 돌아간다. 웹의 "Dati 켜기"에서 설치 안내 창이 "준비 중"으로 뜰 뿐이다.

## 10. Dativus 띄우기

```bash
cd ~/dativus-deploy/Dativus
docker compose -p dativus -f docker-compose.yml -f deploy/docker-compose.server.yml --profile <공개> config -q && echo 설정OK
docker compose -p dativus -f docker-compose.yml -f deploy/docker-compose.server.yml --profile <공개> up -d --build
```
첫 빌드는 10~20분 걸린다. fastapi는 처음 켤 때 bge-m3(약 2GB)를 받으므로 몇 분 더 걸린다.

확인 (순서대로):
```bash
docker compose -p dativus ps                                   # db, neo4j healthy / 나머지 running
docker compose -p dativus logs --tail=50 fastapi | grep -iE 'error|uvicorn running'
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8000/          # 200
curl -s -o /dev/null -w '%{http_code}\n' https://<도메인>/                 # 200 (HTTPS 인증서 OK)
curl -s -o /dev/null -w '%{http_code}\n' https://<도메인>/ai/              # 200 (FastAPI)
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://<도메인>/api/v1/auth/login \
  -H 'Content-Type: application/json' -d '{}'                           # 400 또는 401 (Spring이 받음)
curl -sI https://<도메인>/download/Dati-setup.exe | head -1              # 200 (9장을 했다면)
docker compose -p dativus exec fastapi python -c "import socket; socket.create_connection(('kafka',9092),3); print('kafka OK')"
docker compose -p dativus exec fastapi python -c "import urllib.request as u; print(u.urlopen('http://host.docker.internal:11434/api/tags',timeout=5).status)"   # 200
```
- `https://<도메인>/`가 실패하면 caddy는 `docker compose -p dativus logs caddy`(보통 DNS가 아직 안 바뀌었거나 80번이 막힘),
  tunnel은 `docker compose -p dativus logs cloudflared`(토큰, Public Hostname의 서비스 주소 `http://frontend:80`)를 본다.
- Spring 시작 로그의 `channel_mode` ddl 경고는 원래 있던 것이라 무시해도 된다.

## 11. 밤 작업 (cron)

밤 작업은 서버 호스트에서 Python으로 돈다 (표준 라이브러리만 쓰지만 Python 3.12로 맞춘다).

```bash
cd ~/dativus-deploy/Brain_Data
python3.12 -m venv .venv || python3 -m venv .venv
.venv/bin/python -m pip install -q -e .
cat > ~/dativus-deploy/night.sh <<'SH'
#!/usr/bin/env bash
# 매일 밤: 걸러진 대화 되살리기 → 장기 기억 통합 → 하루 활동 요약 (Brain_Data make memory-night)
set -euo pipefail
cd ~/dativus-deploy/Brain_Data
set -a; . ./.env; set +a
export PATH="$PWD/.venv/bin:$PATH"
make memory-night
SH
chmod 700 ~/dativus-deploy/night.sh
~/dativus-deploy/night.sh            # 한 번 손으로 돌려 본다
```
마지막 줄에 `[activity-night] 요약 N개, 보냄 N, 실패 0` 이 나오면 통과 (처음엔 활동이 없어 0개일 수 있다).
`make`가 없으면 `sudo apt-get install -y make`.

cron 등록 (매일 04:00 KST):
```bash
( crontab -l 2>/dev/null; echo '0 4 * * * $HOME/dativus-deploy/night.sh >> $HOME/dativus-deploy/night.log 2>&1' ) | crontab -
crontab -l
```

## 12. 사람과 같이 하는 최종 확인

사람에게 차례로 부탁하고 결과를 받는다:
1. 브라우저로 `https://<도메인>` → 회원가입, 로그인, 채팅 한 번
2. 9장의 새 설치 파일로 Dati를 설치하고 웹의 "Dati 켜기" → Dati가 로그인되는지
   (PC에 개발용 Dati가 켜져 있으면 끄고 한다. 마지막에 켠 Dati가 dativus:// 링크를 가져간다)
3. Dati에 "오늘 뭐 했지?" 물어보기

서버 쪽 확인:
```bash
curl -s -u databrain:databrain 'http://localhost:8123/?query=SELECT%20count()%20FROM%20activity_segments'
curl -s -u databrain:databrain 'http://localhost:8123/?query=SELECT%20count()%20FROM%20memory_episodes'
```
Dati를 몇 분 쓰고 대화를 몇 번 하면 둘 다 0보다 커져야 한다.

## 13. 업데이트

```bash
cd ~/dativus-deploy/Dativus && git pull
docker compose -p dativus -f docker-compose.yml -f deploy/docker-compose.server.yml --profile <공개> up -d --build
cd ~/dativus-deploy/Brain_Data && git pull
docker compose -f docker-compose.yml -f ../Dativus/deploy/brain-data.server.yml --profile core up -d   # 16~31GB면 local.yml도 겹친다
```
Brain_Data를 다시 띄운 뒤에는 6장의 Flink `memory_job live` 제출을 다시 확인한다.

## 14. 문제 해결

| 증상 | 확인할 것 |
|---|---|
| `!override` / `!reset` 오류 | docker compose 2.24 미만. 최신 compose 플러그인 설치 |
| `network data-brain_default not found` | Brain_Data를 먼저 띄웠는지, `docker network ls` 이름이 다르면 `.env`의 `BRAIN_NETWORK`를 그 이름으로 |
| 로그인은 되는데 AI 답이 401 | `.env`의 `JWT_SECRET`과 `JWT_SECRET_KEY`가 같은지 (값을 출력하지 말고 비교만) |
| Dati "허용되지 않은 서버" | 설치 파일을 `-AllowedHosts <도메인>`으로 다시 빌드 |
| 밤 작업 401 | 두 `.env`의 `BRAIN_SERVICE_TOKEN`이 같은지, fastapi를 `.env` 바꾼 뒤 다시 만들었는지 |
| "찾아줘"가 아주 느림 | GPU 없이 qwen이 CPU로 도는 중. `ollama ps`, 더 작은 모델(`qwen2.5:3b`)로 `LOCAL_LLM_MODEL` 바꾸고 fastapi 다시 만들기 |
| Flink 이미지 빌드 실패 (ARM) | PyFlink ARM 설치 파일 문제일 수 있음. 사람에게 알리고, 그동안 Flink 없이 kafka·clickhouse만 띄워도 창 기록·하루 요약은 된다 |
| 메모리 부족으로 컨테이너가 죽음 | `docker stats`. Brain_Data를 local.yml과 함께 다시 띄우기 |

막히면 같은 명령을 계속 다시 돌리지 말고, 무엇을 했고 어떤 출력이 나왔는지(비밀값 빼고) 사람에게 보고한다.

## 15. 서버 자동 반영 (main → 서버)

main에 병합되면 서버가 5분 안에 스스로 받아서 다시 띄운다. 서버가 GitHub에서 **당겨 오는** 방식이라
서버로 들어오는 길(포트, GitHub 러너)이 필요 없다. 공개 저장소에 셀프 호스트 러너를 붙이면 남의 코드가
서버에서 돌 수 있어서 쓰지 않는다.

```bash
cd ~/dativus-deploy/Dativus            # 실제 배포 폴더
cp deploy/auto-update.env.example deploy/auto-update.env
nano deploy/auto-update.env            # 폴더, 띄우는 명령(처음 배포 때 쓴 명령 그대로), 건강 확인 주소
deploy/auto-update.sh; echo $?         # 손으로 한 번: 새 커밋이 없으면 아무 말 없이 0
sed -e "s#__USER__#$USER#" -e "s#__DIR__#$PWD#" deploy/dati-auto-update.service \
  | sudo tee /etc/systemd/system/dati-auto-update.service >/dev/null
sudo cp deploy/dati-auto-update.timer /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now dati-auto-update.timer
systemctl list-timers dati-auto-update.timer
```
- 기록 보기: `journalctl -u dati-auto-update -n 50`
- 다시 띄운 뒤 건강 확인(최대 5분)이 실패하면 이전 커밋으로 되돌리고, 그 커밋은 `~/.dati-auto-update/bad-commits`에 적어 다시 받지 않는다.
  고친 커밋이 main에 올라오면 그걸 받는다.
- 서버에서 추적 중인 파일을 고쳐 두면 건너뛴다 (서버만의 설정은 `.env`, `auto-update.env`처럼 git에 안 올라가는 파일에 둔다).
- 끄기: `sudo systemctl disable --now dati-auto-update.timer`

## 16. Dati 새 버전 내보내기 (자동 업데이트)

설치된 Dati는 켤 때와 6시간마다 `https://<도메인>/download/latest.json`을 보고, 새 버전이 있으면
말풍선으로 알리고 오른쪽 클릭 메뉴에 "업데이트"가 생긴다. 누르면 받아서 설치하고 다시 켜진다.
받은 파일은 빌드 PC의 서명 키로 확인하므로, 서버가 털려도 가짜 설치 파일은 깔리지 않는다.

사람의 Windows PC에서 (처음 한 번):
```powershell
powershell -ExecutionPolicy Bypass -File dativus-desktop\tools\new-updater-key.ps1
```
- `%USERPROFILE%\.dati\updater.key`(비밀키)는 그 PC에만 두고 따로 백업한다. 잃어버리면 이미 깔린 Dati는 새 버전을 못 받는다.

새 버전마다 (버전 번호는 매번 올린다):
```powershell
powershell -ExecutionPolicy Bypass -File dativus-desktop\tools\build-installer.ps1 `
  -AllowedHosts "<도메인>" -Version 0.2.0 -Notes "바뀐 점" `
  -Upload "<서버사용자>@<서버주소>:~/dativus-deploy/Dativus/downloads/"
```
- `downloads/`에 `Dati-setup.exe`(웹 설치용 최신), `Dati-setup-0.2.0.exe`, `latest.json`이 생기고 `-Upload`면 서버로 올라간다.
- **서명 키를 넣기 전에 만든 Dati(0.1.0)는 업데이트 기능이 없다.** 키를 만든 뒤 첫 버전은 한 번 손으로 다시 설치해야 하고, 그다음부터 자동이다.
- 확인: `curl -s https://<도메인>/download/latest.json` 에 새 버전 번호가 보이면 된다.
