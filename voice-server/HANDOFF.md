# 넘겨받기 (2026-12-14, 주인 PC Claude → 다음 작업자)

주인 PC 세션 토큰이 거의 다 떨어져서, 지금부터는 다른 계정의 Claude가 이어서 한다.
이 문서 하나로 이어 갈 수 있게 적었다. 수치는 모두 실제로 잰 값이고, 추측은 추측이라고 적었다.

## 1. 지금 상태

| 무엇 | 상태 |
|---|---|
| 목소리 학습 | 끝. 주인 PC(RTX 3060)에서 GPT-SoVITS v2Pro로 학습 (샘플 48개, 2분 56초, SoVITS 8에폭 + GPT 15에폭, 약 10분) |
| 목소리 서버 코드 | 이 브랜치 `voice-server/` (커밋 7f47176, 8162575) |
| 서버에 띄우기 | 끝 (서버 Claude). 코드 `~/hub/dati-voice-src`(이 브랜치), 파일 `~/hub/dati-voice-src/voice-server/{voice,models}`. 127.0.0.1:9880 + `dativus_default` 네트워크 |
| 서버 속도 | 첫 소리 2.0~3.1초 / 전체 5.8~6.5초 (3.6초짜리 말, 3회). 켜기 약 30초, 빌드 약 7분, 이미지 6.0GB |
| 서버 메모리 | 컨테이너 3.83GB → **중국어 BERT 뺀 뒤 쉬는 중 2.34GiB / 말한 뒤 2.99GiB** (전 3.97 / 3.83). 2026-12-14 |
| Dativus 연결 | 안 함. 코디네이터가 이 브랜치에 API·문서를 올려 둠 (`Dativus_Ai/ai_core/voice.py`, `docs/voice-server.md`, `deploy/voice.server.yml`) |
| main 합치기 | 안 함. **기능 전체(서버 + Dativus 연결 + Dati/웹 재생)가 되면** 합친다 (주인 결정 12/14). 합치기 전에 주인에게 묻는다 |
| 원본 파일 | 주인 PC `Desktop\dati-voice\` (학습 데이터, 학습 결과, `server-bundle\`). 저장소에는 목소리·모델 파일을 넣지 않는다 |

## 2. 다음 할 일 (순서대로)

### 2-1. 메모리 줄이기: 안 쓰는 중국어 모델 빼기 ✅ 2026-12-14 (서버 Claude)
- 결과: 쉬는 중 3.97 → **2.34GiB**, 말한 뒤 3.83 → **2.99GiB**. 첫 소리 2.1~3.2초(평소 3회 2.77·2.14·3.18), 전체 6.1~6.8초 — 전과 같은 범위
- 감정 8개 모두 소리 나옴(길이 3.3~3.9초, 음량 정상). 첫 소리 2.5~3.8초. **사람 귀로 들어 보는 확인은 주인 몫**
- 서버는 push 권한이 없어 이 변경은 서버 `~/hub/dati-voice-src`의 로컬 커밋으로만 있다 (브랜치에 올리는 방법은 주인에게 물음)

- **이유**: 켤 때 `chinese-roberta-wwm-ext-large`(BERT)를 메모리에 올린다. 그런데 이 모델은 **중국어(zh)에만** 쓰인다.
  `GPT_SoVITS/TTS_infer_pack/TextPreprocessor.py`의 `get_bert_inf`가 `language == "zh"`일 때만 BERT를 부르고,
  한국어는 0으로 채운 값을 쓴다. 우리는 한국어만 읽으니 메모리만 차지한다.
- **줄어들 양**: 약 1.2GB (추측. 모델 파일 622MB + 실행 중 부담). 재서 확인할 것. 3.8GB → 2.6GB 근처 기대
- **고치는 법** (`voice-server/dati_voice_server.py`, TTS를 만들기 전에 넣는다):
  ```python
  from transformers import AutoTokenizer
  def _skip_bert(self, base_path):           # 한국어만 읽으므로 BERT 모델은 올리지 않는다 (토크나이저만)
      self.bert_tokenizer = AutoTokenizer.from_pretrained(base_path)
      self.bert_model = None
  TTS.init_bert_weights = _skip_bert
  ```
  - 확인할 곳: `TTS.py` 472줄(`self.init_bert_weights(...)`), 711줄(`if self.bert_model is not None`)은 None을 견딘다.
  - 모델 폴더에서 `chinese-roberta-wwm-ext-large`의 큰 파일은 남겨 둬도 된다 (토크나이저 파일이 같은 폴더에 있음).
- **확인**: ① `/health` 정상 ② 감정 2개 × 3회 말하기, 결과 WAV가 들리는지·길이 비슷한지 ③ `docker stats` 메모리 전후
  ④ 첫 소리 속도가 나빠지지 않았는지. 결과는 3회 값과 범위로 적는다.
- 그다음 서버: `~/hub/dati-voice-src`에서 브랜치를 다시 받고 `docker compose -p dati-voice -f docker-compose.voice.yml up -d --build`.

### 2-2. 안내서 위치 맞추기 ✅ (DEPLOY-VOICE.md·docs/voice-server.md·compose 주석)
- `voice-server/DEPLOY-VOICE.md`, `docs/voice-server.md`는 위치를 `~/hub/dativus/voice-server`로 적었는데,
  실제로는 `~/hub/dati-voice-src/voice-server`에 띄웠다 (main 자동 업데이트와 안 부딪히게). 실제 위치로 고친다.
- `~/hub/dativus/voice-server/`에 빈 폴더가 남아 있다. 브랜치를 main에 합칠 때 정리한다
  (합친 뒤에는 서버 실행 위치를 하나로 정한다: 계속 따로 둘지, `~/hub/dativus/voice-server`로 옮길지).

### 2-3. 메모리 정책 정하기
- 목소리 서버는 켜져 있는 동안 계속 메모리를 쓴다. Dativus를 한창 쓰면(+약 4GB) 여유가 1~2GB까지 내려갈 수 있다.
- 2-1 이후에 관리 화면의 "7일 최저 여유"를 보고 정한다. 선택지: 그대로 / 쓸 때만 켜기(켜기 약 30초 → 첫 대답이 늦음)
  / 새 미니 PC(서버 2)가 오면 목소리 컨테이너만 옮기고 `VOICE_URL`만 바꾸기.

### 2-4. Dativus 연결 (`docs/voice-server.md` 2장)
- `~/hub/dativus/.env`에 `VOICE_ALLOWED_USERS=<주인 user_id>` (**주인에게 묻는다**). `VOICE_URL` 기본값 `http://dati-voice:9880`.
- 띄우는 명령에 `-f deploy/voice.server.yml`. 단, 이 파일은 아직 이 브랜치에만 있다 → main에 합친 뒤에 한다.
- 개인용이다. 목소리는 Fish Audio 음성으로 학습했다(비상업·개인 용도). 다른 계정에는 열지 않는다.

### 2-5. Dati·웹에서 재생 (코드 작업, 같은 기능 브랜치에서)
- Dati(데스크톱)와 웹이 `/api/v1/voice/speak` 스트림을 재생한다.
- 소리가 올 때까지 깃펜이 "쓰는 중" 움직임으로 기다림을 가린다 (주인 아이디어).
- Dati 말투(평소/슬픔/얀데레 등) → 감정 이름으로 이어 준다. 긴 답은 앞의 1~2문장만 읽는다. 소리 끄기 버튼.
- 감정 8개: 평소·신남·다정·슬픔·화남·걱정·놀람·얀데레 (`voice/emotions.json`).

## 3. 목소리와 별개로 남은 일

- **PR #21 Dati 0.2.4** (깃펜 입력 + 로그인 유지 + 업데이트 확인 개선): 주인 PC에서 빌드·마우스 시험 후 합치기. 설치 파일 올리기 전에 주인에게 묻는다.
- **PR #7**: 열려 있음.
- **로드맵 문서** `docs/roadmap-2026-12.md`: 주인이 고른 Dati 기능 5묶음 15개, AI 구조 업그레이드(여러 스킬 라우터, 스킬 목록, 병렬 실행, 평가 50문항), Brain_Data와 합친 전체 순서. 이 브랜치에 같이 올렸다 (목소리와 별개 문서).
- **서버 2(듀얼 서버) 결정 대기**: 지금 그래픽카드 있는 기계 vs 미니 PC 먼저 + 나중에 OCuLink 외장 그래픽카드. 지금 램·그래픽카드 값이 매우 비싸다 (DDR5 32GB 한 장 약 79만 원, 중고 RTX 3090 약 $1,600). 주인 답 대기.
- **감정 시험 소리 8개** 주인 반응 대기 (주인 PC `Desktop\dati-voice\test\emotion\`).
- 작업 대시보드 개선 의견 (코디네이터에 전달함): 게임이 일로 집계됨, 분류가 거침, 도넛 "67%" 잘림, Dati가 꺼진 구간이 빈칸.

## 4. 지킬 것

- 서버(homelab) 접속·업로드 전에 주인에게 묻는다. main 합치기 전에 묻는다.
- 키·토큰·`.env` 내용은 출력하거나 커밋하지 않는다. Dati 서명 키(`C:\Users\PC_1M\.dati\updater.key`)는 저장소·서버·대화에 절대 올리지 않는다.
- 목소리 모델·기준 음성은 공개 저장소에 넣지 않는다.
- 주인 PC에 남은 것: 시험용 도커 이미지 약 6GB 2개(`dati-voice:20250606v2pro`, `dati-voice:445d18cc`) — 필요 없으면 지워도 된다고 주인에게 물어볼 것.
