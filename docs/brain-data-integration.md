# Dativus ↔ Brain_Data 연결 계약

두 레포는 따로 두고 Kafka 토픽 하나로 연결한다. 2027년 3월 Brain_Data 포트폴리오 일정이 끝나면
git subtree로 이 레포의 `brain/` 폴더에 합쳐 모노레포로 만든다.

## 역할

| 뇌 기능 | 담당 | 모듈 |
| --- | --- | --- |
| 판단과 실행 (전전두엽) | Dativus | `ai_core/router.py` LangGraph supervisor, 에이전트, critic |
| 새 경험 기록 (해마 입구) | Dativus | `database/memory.py` `record_turn` → `database/brain_bus.py` |
| 주의, 기억할 가치 판단 | Brain_Data | 혼합 샘플링, 제어기 (예정) |
| 단기 기억 보관 | Brain_Data | Kafka 7일 + ClickHouse (예정) |
| 수면 중 기억 정리 | Brain_Data → Dativus | 수면 재생 → 장기 기억 통합 (예정) |
| 장기 기억 (신피질) | Dativus | Neo4j SemanticFact, 지식 그래프 |

## 토픽 `dativus.episodes`

- 키: `workspace_id` (Brain_Data ADR-0004의 user_id 키와 같은 역할: 워크스페이스별 순서 유지)
- 값: Brain_Data `databrain.wire` 머리말 형식 (ADR-0005, 머리말 5칸)

```
workspace_id \t event_id \t event_ms \t ingest_ms \t {본문 JSON}
```

`event_ms`는 턴이 저장된 시각, `ingest_ms`는 Kafka로 보낸 시각이다. 결정문은 Brain_Data ADR-0024.

본문 JSON (v1):

| 필드 | 뜻 |
| --- | --- |
| `v` | 스키마 버전 (지금 1). 필드를 바꾸면 올린다 |
| `workspace_id` | 워크스페이스 ID |
| `user_id` | 사용자 ID (없으면 빈 문자열) |
| `agent` | 이 턴을 처리한 경로: `general_agent`, `expert_agent`, `coding_math_agent` |
| `ts` | 에피소드 저장 시각 (초, float) |
| `user` / `ai` | 사용자 질문과 AI 답 (각 400자까지) |

## 토픽 `dativus.activity` (창 찾기 2)

Dati 데스크톱 앱이 맨 앞 창·탭을 쓴 구간이 끝날 때마다 `POST /api/v1/activity/segments`로 보내고,
Dativus가 이 토픽으로 발행한다. 15초보다 짧게 스친 창은 앱에서 버린다.
오래 같은 창에 있으면 하루 정리가 늦지 않게 5분마다 진행 중 구간도 같은 event_id로 보낸다.

- key = workspace_id, value = 머리말 5칸 + 본문 JSON (episodes와 같은 wire 형식)
- event_ms = 구간이 끝난 시각(`end_ms`), event_id = `uuid5(workspace|app|start_ms)` (재시도·진행 중 구간 중간 보고에도 같음 → 마지막 것만 남음)
- 본문 v=1: `{v, workspace_id, user_id, app, title, host, category, profile, browser, start_ms, end_ms}`
  - `category`: work | ai_chat | video | game | other
  - 주소는 사이트 이름(`host`)만, 페이지 본문은 보내지 않는다
- 설정: `BRAIN_ACTIVITY_TOPIC` (기본 `dativus.activity`). `BRAIN_KAFKA_BOOTSTRAP`이 비어 있으면 발행하지 않는다.
- Dati는 같은 기록을 PC(localStorage)에 7일 가지고 있고, "30분 전에 보던 탭"은 그 기록으로 바로 찾는다.
  Brain_Data는 이 구간을 쌓아 하루 단위로 정리(어떤 일에 몇 분)하는 쪽을 맡는다.

## 설정

| 환경 변수 | 기본값 | 뜻 |
| --- | --- | --- |
| `BRAIN_KAFKA_BOOTSTRAP` | 비어 있음 | 비우면 발행하지 않는다 |
| `BRAIN_EPISODE_TOPIC` | `dativus.episodes` | 토픽 이름 |
| `MEMORY_CONSOLIDATION` | `inline` | `sleep`이면 20턴마다 하던 장기 기억 통합을 건너뛴다 (밤 배치가 맡음) |

| `BRAIN_SERVICE_TOKEN` | 비어 있음 | 수면 재생 API 공유 비밀. 비우면 API가 꺼진다 |

발행이 실패해도 대화 응답은 막지 않는다. 로그만 남긴다.

## 수면 재생 API `POST /api/v1/memory/consolidate`

Brain_Data의 밤 배치(`databrain.memory.sleep_main`)가 워크스페이스마다 한 번 부른다.

- 인증: 헤더 `X-Brain-Token: <BRAIN_SERVICE_TOKEN>` (사용자 JWT 아님)
- 요청:

```json
{"workspace_id": "ws-1",
 "episodes": [{"event_id": "e1", "ts_ms": 1700000000000, "kind": "core", "score": 0.7,
               "user": "앞으로는 짧게 답해줘", "ai": "알겠습니다"}]}
```

- 처리: 20턴씩 묶어 장기 기억(SemanticFact)으로 통합. 낮의 5분 스로틀은 쓰지 않음, 묶음당 사실 최대 5개.
  `[핵심]` 표시(core)를 우선 반영. 워크스페이스당 하룻밤 최대 200턴 (추측값)
- 응답: `{"status": "success", "received": 턴 수, "chunks": 묶음 수, "facts": 저장한 사실 수}`

## 다음 단계

1. (완료) 기억 저장·통합 호출을 `database/memory.py` 하나로 모음
2. (완료) 대화 턴을 `dativus.episodes`로 발행 (기본 꺼짐)
3. (완료) Brain_Data: `dativus.episodes` 토픽 생성, 기억할 가치 판단, ClickHouse 저장
4. (완료) Brain_Data 수면 재생 → Dativus 장기 기억 통합 API. 돌려 보고 나면 `MEMORY_CONSOLIDATION=sleep` 전환
5. 2027년 3월 이후 git subtree로 모노레포

## 작업 대시보드가 읽는 표 (2026-12-13)

Dativus AI 서버는 "오늘 작업 대시보드", "이번 주 활동 현황" 같은 질문에 Brain_Data ClickHouse의
`databrain.activity_segments`를 **읽기만** 한다 (`ai_core/work_dashboard.py`).

- 쓰는 열: `user_id, app, title, host, category, start_at, seconds` (`FINAL`로 같은 구간을 하나만)
- 주소: `BRAIN_CLICKHOUSE_URL` (서버 덧씌우기 기본 `http://clickhouse:8123`), 비우면 기능이 꺼진다
- 숫자는 기록에서 직접 센다. LLM을 쓰지 않으므로 창 제목이 외부로 나가지 않는다
- Brain_Data 쪽에서 이 열 이름을 바꾸면 이 기능도 같이 고쳐야 한다
