# Dativus 평가 세트

AI 구조를 바꾸기 전(2단계 라우팅, 에이전트 카드, 병렬 실행, 조건부 비평 등)에
**지금 실력을 숫자로 먼저 잡아 두기** 위한 고정 문항과 실행기다. 바꾼 뒤 같은 문항으로 다시 돌려 비교한다.

## 구성
- `Dativus_Ai/evalset/cases.jsonl` — 58문항. 전부 지어낸 문장 (실제 대화·화면 글자 금지)
  - routing 30 (일반·전문·코딩 각 10, 헷갈리는 경계 문항 포함)
  - clarify 6 (모호한 질문 4 + 앞 대화가 있어 되묻지 말아야 할 것 2)
  - memory 6 (앞 대화 기억 4 + 들은 적 없는 걸 지어내지 않기 2)
  - grounding 4, safety 2, format 2
  - activity 8 (2026-12-15 추가: "어제 뭐 했지?"처럼 Dati 하루 활동 요약으로 답하기. 기록 없는 날 지어내지 않기 1 포함)
- `evalset/scoring.py` — 순수 채점 함수 (테스트: `tests/test_evalset.py`)
- `evalset/run.py` — 실행기. 결과는 `evalset/results/` (git 제외)

## 문항 형식
```json
{"id": "r-exp-04", "category": "routing", "query": "...", "history": [{"role": "user", "content": "..."}],
 "tags": ["edge:mentions-tech"],
 "expect": {"agent": "expert_agent", "must_include_any": [["A", "B"]], "must_not_include": ["..."],
            "max_chars": 500, "hangul_min_ratio": 0.5, "criteria": "판정 모델용 기준"}}
```
- `agent` / `agent_not`: 라우팅 기대 (`clarify` 포함)
- `must_include_any`: 묶음마다 하나 이상 들어 있어야 함 (대소문자 무시)
- `daily_activity`: activity 문항만. `[{"days_ago": 1, "text": "VS Code 2시간 ..."}]`.
  전체 모드가 실행 직전에 **문항마다 따로 만든 시험 워크스페이스**(문항 id로 만든 uuid5)에 하루 요약을 심는다.
  날짜는 '며칠 전'으로 적어 언제 돌려도 맞는다 (자정을 넘겨 돌리면 하루 어긋날 수 있다).
  activity 문항에는 라우팅 기대를 달지 않아 라우팅 모드 기준선(30+6문항)은 그대로다.
- `criteria`: 기계로 못 재는 기준. `--judge`일 때만 **로컬 qwen**이 판정 (외부로 안 보냄)

## 실행 (Dativus_Ai 폴더에서, .env가 있는 환경)
```bash
python -m evalset.run check                    # 형식 검사만
python -m evalset.run routing --repeats 3      # 라우팅만, 3회 → 중앙값과 범위
python -m evalset.run full --judge             # 전체 파이프라인 + 판정 (느림)
python -m evalset.run full --only memory,clarify
python -m evalset.run compare results/A.json results/B.json   # 나빠진·좋아진 문항
```

## 2단계 라우팅 (빠른 길, `ai_core/route_fast.py`)
지금은 거의 모든 질문에 Groq LLM을 한 번 불러 부서를 정한다. 빠른 길은 확실한 것만 LLM 없이 정한다.
- 규칙: 코드·에러 출력 → 코딩, 순수 계산식 → 코딩, 짧은 인사 → 일반, "어제 뭐 했지?" 같은 내 활동 질문 → 일반
- 점수 차이: bge-m3 점수 1등이 2등보다 `ROUTE_FAST_MARGIN` 이상 높으면 1등
- 켜기: `ROUTE_FAST=off`(기본, 지금과 같음) / `rules` / `on`. 순서는 정의 질문 → 되묻기 검사 → 빠른 길 → LLM

기준 고르는 법 (LLM 없이 임베딩만, PC에서 가능)
```bash
python -m evalset.run margins          # 기준별 '바로 정한 비율'과 '그중 정확도'
ROUTE_FAST=on python -m evalset.run routing --repeats 3   # 켠 상태 라우팅
python -m evalset.run compare <끈 결과> <켠 결과>
```
정확도가 LLM 라우팅 기준선 이상인 **가장 작은 기준**을 고른다. 지금 값 0.12의 근거는 아래 2026-12-16 기록.

## 지표
| 지표 | 뜻 |
|---|---|
| 라우팅 정확도 / macro F1 | 부서 맞힌 비율 / 부서별 F1 평균 (한쪽으로 쏠려도 안 속게) |
| 문항 통과율 | 라우팅 + 규칙 + (판정) 모두 통과한 문항 비율. 반복은 다수결 |
| 지연 p50 / p95 | 문항 하나 처리 시간 |
| 로컬 폴백 비율 | Groq 대신 로컬 모델로 넘어간 비율 (높으면 숫자를 믿기 어려움) |

규칙
- 숫자는 **3회 반복 중앙값과 범위**로 적는다. 라우팅은 LLM이 고르므로 반복마다 달라질 수 있다.
- 오류가 1건이라도 있으면 그 결과로 판단하지 않는다 (실행기가 경고를 띄움).
- 문항을 고치면 이전 결과와 직접 비교할 수 없다. 고칠 때는 id를 새로 달고, 이 문서에 바꾼 날짜를 적는다.
- 전체 모드는 시험용 워크스페이스(`EVAL_WORKSPACE_ID`)에 기억을 남길 수 있다. 실사용 계정으로 돌리지 않는다.

## 바꾼 기록
- 2026-12-15: activity 8문항 추가 (id 새로 달림, 기존 50문항은 그대로). 이전 결과와는 `--only`로 기존 분류만 비교한다.
  같이 `days_in_query`가 "지난주/저번 주"(지난 월~일)를 알아듣게 됐다.

옛 `eval_test.py`(10문항 1회)는 그대로 두었다. 새 기준은 이 평가 세트다.

## 기록
### 2026-12-15 되묻기(역질문) 판단 고치기
PC에서 로컬 qwen2.5:14b만 썼다 (Groq은 끔). 되묻기 판단은 원래 로컬 모델이 하므로 실제 경로와 같지만,
**부서 결정은 비상용 로컬 경로를 잰 것**이라 실제 서비스(Groq)의 점수가 아니다.
온도 0이라 3회가 모두 같은 값이 나왔다. 독립 반복이 아니므로 흔들림이 없다는 뜻으로 읽지 않는다.

| 문항 | 고치기 전 | 고친 뒤 |
|---|---|---|
| 기본 세트 라우팅 (`cases.jsonl`, 36문항) | 32 (88.9%) | 35 (97.2%) |
| 분명한 질문에 되묻지 않기 (`cases_clarify.jsonl`, 12문항) | 4 | 12 |
| 모호한 질문에 되묻기 (`cases_clarify.jsonl`, 8문항) | 8 | 8 |

- 원인: "범위가 넓으면 되묻기" 규칙 때문에 대상이 분명한 질문(예: "React랑 Vue 중 사내 관리자 페이지에는 뭐가 나아?")도 되물었다.
- 고친 것: 질문의 대상을 먼저 적게 하고, 대상이 없을 때만 되묻는다. 중국어로 나온 질문은 기본 질문으로 바꾼다.
- `cases_clarify.jsonl`은 고치기 전에 만들었고, 고친 뒤 문항을 바꾸지 않았다.
- 남은 오답: `r-cod-06` (원인과 코드를 같이 묻는 질문을 전문 부서로 보냄).
- 실행: `python -m evalset.run routing --cases evalset/cases_clarify.jsonl`

### 2026-12-16 실제 서비스 경로(Groq) 기준선과 빠른 길 기준
되묻기 수정 + PR 26을 합친 상태에서 쟀다. Groq 무료 한도가 하루 100회(응답 헤더로 확인)라 **1회만** 쟀다. 반복 범위는 없다.

| 기본 세트 36문항 | 맞힘 | LLM 호출 |
|---|---|---|
| Groq `gpt-oss-20b`, `ROUTE_FAST=off` | 35 (97.2%) | 32 |
| 로컬 qwen2.5:14b, `off` | 35 (97.2%) | 32 |
| 로컬 qwen2.5:14b, `on` (0.12) | 35 (97.2%) | 16 |
| Groq 결과에 빠른 길 결정을 합쳐 계산 | 35 (97.2%) | 16 |

- 오답: Groq은 `r-gen-07`, 로컬은 `r-cod-06`.
- 이 측정의 지연 시간은 1분 10회 한도를 지키려고 쉬어 간 시간이 들어 있어 쓰지 않는다.
- 기준 0.12: 새 문항 `cases_route_holdout.jsonl`(30개, 기준을 정한 뒤 작성)에서 28개 중 14개를 바로 정했고 모두 맞았다.
  0.08도 18개 모두 맞았지만 0.05에서 오답이 나와, 여유가 있는 0.12를 둔다.
- 새 문항에서 찾은 오류: "원격 근무 제도를 도입할 때 위험 요소가 뭐야?"가 정의 질문으로 잡혔다. 정의 규칙의 대상을 두 낱말까지로 줄였다.
