"""데이터 흐름 봐주기 — "주문을 Kafka로 받아서 ClickHouse에 넣을 거야"에서 빠진 것을 짚는다 (모델 없음, 순수 함수, 테스트 있음).

말에서 도구를 찾아 단계로 늘어놓고, 그 조합에서 자주 터지는 일 가운데 **말에 없는 것**만 말한다.
이미 챙긴 것은 챙겼다고 하고, "아직 없어"·"모르겠어"라고 한 것은 없는 것으로 본다.
말에 없다고 안 한 것은 아니므로, 정말 사고가 나는 조합만 '위험'으로 둔다.
"""
from __future__ import annotations

import re
from typing import NamedTuple

from ai_core.erd_review import _ICON, LEVELS

SHOW = 4
_F = re.I | re.A      # re.A: 한글 조사가 붙어도(`cron으로`) 영어 낱말의 끝(\b)을 알아본다
MARK = "**읽은 흐름**"      # 답의 첫 줄. 이어지는 말("중복은 event_id로 막을게")을 알아보는 표시

# 이름 → (역할, 찾는 말). 역할 db는 문장에서 자리를 보고 source/sink로 정한다
_TOOLS: dict[str, tuple[str, str]] = {
    "Debezium": ("cdc", r"debezium|디비지움|데베지움"), "CDC": ("cdc", r"\bCDC\b|변경\s*데이터\s*캡처"),
    "Kafka": ("queue", r"kafka(?!\s*(?:엔진|engine|connect|streams))|카프카(?!\s*(?:엔진|커넥트|스트림즈))"), "RabbitMQ": ("queue", r"rabbit\s*mq|래빗\s*(?:mq|엠큐)"), "SQS": ("queue", r"\bSQS\b"),
    "Kinesis": ("queue", r"kinesis|키네시스"), "Pub/Sub": ("queue", r"redis\s*pub\s*/?\s*sub|레디스\s*(?:pub\s*/?\s*sub|펍섭)|(?:google|구글|gcp)\s*pub\s*/?\s*sub"),
    "Flink": ("stream", r"(?:py)?flink|플링크"), "Spark Streaming": ("stream", r"spark\s*(?:structured\s*)?streaming|스파크\s*스트리밍"), "Kafka Streams": ("stream", r"kafka\s*streams|카프카\s*스트림즈"),
    "Airflow": ("batch", r"airflow|에어플로우?"), "cron": ("batch", r"\bcron(?:tab)?\b|크론"), "Spark": ("batch", r"(?:py)?spark(?!\s*(?:structured\s*)?streaming)|스파크(?!\s*스트리밍)"), "dbt": ("batch", r"\bdbt\b"),
    "PostgreSQL": ("db", r"postgre(?:s|sql)?\b|포스트그레\S{0,3}|\bPG\b"), "MySQL": ("db", r"my\s*sql|마이\s*(?:sql|에스큐엘)|maria\s*db"), "Oracle": ("db", r"oracle|오라클"), "MongoDB": ("db", r"mongo\s*(?:db)?\b|몽고\s*(?:db|디비)?"),
    "ClickHouse": ("sink", r"click\s*house|클릭\s*하우스"), "BigQuery": ("sink", r"big\s*query|빅\s*쿼리"), "Snowflake": ("sink", r"snowflake|스노우?플레이크"), "Redshift": ("sink", r"redshift|레드시프트"),
    "Iceberg": ("sink", r"iceberg|아이스버그"), "S3": ("sink", r"\bS3\b|\bminio\b|parquet|파케이|데이터\s*레이크"), "Elasticsearch": ("sink", r"elastic\s*search|엘라스틱\s*(?:서치)?|open\s*search"),
    "Redis": ("sink", r"redis(?!\s*pub)|레디스(?!\s*(?:pub|펍))"),
    "Grafana": ("view", r"grafana|그라파나"), "대시보드": ("view", r"대시\s*보드|dashboard|superset|슈퍼셋|metabase|메타베이스|tableau|태블로"),
}
_RANK = {"source": 0, "cdc": 1, "queue": 2, "stream": 3, "batch": 3, "sink": 4, "view": 5}
_ROLE = {"source": "보내는 곳", "cdc": "변경 읽기", "queue": "줄 세우기", "stream": "실시간 계산", "batch": "정해진 때 처리", "sink": "저장", "view": "보기"}
_STRONG = frozenset({"cdc", "queue", "stream", "batch", "sink"})
_JOSA = r"(?![A-Za-z0-9_])"

_MOVE = re.compile(r"받아|받는|받고|받을|보내|보낼|보냈|넣|옮|쌓|저장|적재|집계|흘|전송|발행|읽어|읽고|가져|수집|동기화|처리|계산|모아|→|->|=>|➡")
_PLAN = re.compile(r"거야|거에요|거예요|건데|려고|려는데|계획|할게|할까|하면|생각(?:이|중|하)|구성|구조|설계|파이프라인|아키텍처|흐름|했어|했는데|있어|중이야|→|->|=>|➡")
_ASK = re.compile(r"봐\s*줘|봐\s*줄|봐\s*주|검토|리뷰|문제|괜찮|어때|어떨까|빠진|빠뜨|놓친|될까|돼\?|맞아|맞나|맞을까|조심|주의|위험")
_NOT = re.compile(r"차이|뭐야|뭔가요|뭔지|무엇|이란\b|비교|\s중에?\s|vs\b|추천|설명|알려\s*줘|짜\s*줘|만들어\s*줘|작성|코드|그려|요약|번역|뜻|장단점|배우|공부|오류|에러|error|실패하는데|안\s*돼|설치|왜\s|어떻게|언제|얼마|방법|하려면|뭘\s*써|뭐가|뭐를", re.I)


class Stage(NamedTuple):
    name: str
    role: str


class Finding(NamedTuple):
    level: str
    stage: str     # 흐름 그림에서 표시할 단계
    what: str
    when: str
    fix: str
    why: str


# ── 말 읽기 ───────────────────────────────────────────────────

def _hits(text: str) -> list[tuple[int, int, str, str]]:
    found = []
    for name, (role, pat) in _TOOLS.items():
        for m in re.finditer(rf"(?<![A-Za-z0-9_])(?:{pat}){_JOSA}", text, _F):
            found.append((m.start(), m.end(), name, role))
    return sorted(found)


def stages(text: str) -> list[Stage]:
    """말에 나온 도구를 자료가 흐르는 순서로."""
    hits = _hits(text)
    if any(n == "Debezium" for *_, n, _r in hits):
        hits = [h for h in hits if h[2] != "CDC"]
    middle = [s for s, _, _, r in hits if r in ("queue", "cdc", "stream", "batch")]
    out: list[Stage] = []
    for s, e, name, role in hits:
        after = text[e:e + 14]
        if role == "db":
            if re.match(r"\s*(?:에서|의\b|(?:을|를)?\s*(?:읽|가져)|\s*(?:→|->|=>|➡))", after):
                role = "source"
            elif re.match(r"\s*(?:에|로|으로)\s", after) and not _dual(text):
                role = "sink"
            else:
                role = "source" if middle and s < max(middle) and not re.search(r"(?:→|->|=>|➡)\s*$", text[:s]) else "sink"
        if all(x.name != name or x.role != role and "source" in (x.role, role) for x in out):
            out.append(Stage(name, role))
    if not re.search(r"→|->|=>|➡", text):
        out.sort(key=lambda x: _RANK[x.role])
    if out and out[0].role in ("queue", "stream", "sink"):
        out.insert(0, Stage(_subject(text), "source"))
    return out


_SUBJECTS = ((r"주문", "주문"), (r"결제|정산|송금", "결제"), (r"클릭|행동\s*로그|조회\s*로그", "행동 로그"), (r"센서|iot", "센서"), (r"로그", "로그"), (r"대화|채팅|메시지", "대화"), (r"회원|가입", "회원"), (r"예약", "예약"))


def _subject(text: str) -> str:
    return next((name for pat, name in _SUBJECTS if re.search(pat, text, re.I)), "보내는 앱")


def _dual(text: str) -> bool:
    """앱이 DB와 큐에 따로따로 쓰나."""
    db = r"(?:DB|디비|데이터베이스|my\s*sql|postgre\w*|oracle|오라클|mongo\w*)"
    q = r"(?:kafka|카프카|rabbit\s*mq|sqs|kinesis|큐)"
    return bool(re.search(rf"{db}\s*에\s*(?:도\s*)?(?:저장|넣|쓰|기록|인서트|insert)[^.\n]{{0,20}}{q}\s*(?:로도|에도|로|에)\s*[^.\n]{{0,12}}(?:보내|보낼|보냄|보냈|발행|쏘|쏠|전송|넣|날)", text, re.I)
                or re.search(rf"{db}(?:랑|와|하고)\s*{q}\s*(?:에|로)\s*(?:둘\s*다|동시에|같이|각각)", text, re.I)
                or re.search(rf"{q}\s*(?:랑|와|하고)\s*{db}\s*(?:에|로)\s*(?:둘\s*다|동시에|같이|각각)", text, re.I))


def is_flow(query: str) -> bool:
    """만들려는(만든) 데이터 흐름을 말하며 봐 달라는 말인가. 지식 질문·비교·코드 부탁은 아니다."""
    q = query or ""
    if not 8 <= len(q) <= 3000 or "```" in q:
        return False
    hits = _hits(q)
    names, roles = {h[2] for h in hits}, {h[3] for h in hits}
    if not roles & _STRONG or not _MOVE.search(q) or not (_PLAN.search(q) or _ASK.search(q)):
        return False
    if _NOT.search(q) and not re.search(r"문제\s*(?:없|있|될|생)|괜찮(?:아|을|나)|빠진\s*(?:거|게|것)|빠뜨린|놓친|봐\s*줘|검토", q):
        return False
    return len(names) >= 2 or bool(roles & {"queue", "stream", "batch", "cdc"}) and bool(_ASK.search(q)) and bool(_PLAN.search(q))


def design(query: str, history: list | None) -> str:
    """봐 줄 설계 글. 방금 봐 준 설계에 덧붙이는 말이면 앞의 설계와 합친다. 아니면 빈 글자."""
    if is_flow(query):
        return query
    msgs = history or []
    last = next((m for m in reversed(msgs) if m.get("role") != "user"), None)
    if not last or MARK not in str(last.get("content") or "") or len(query or "") > 1000 or re.search(r"뭐야|뭔가|왜|설명|어떻게|자세히|알려|코드|\?\s*$", query or ""):
        return ""
    if not any(_covered(query, r.covered) for r in RULES) and not _hits(query) and not _volume(query):
        return ""
    before = [str(m.get("content") or "") for m in msgs if m.get("role") == "user"]
    start = next((i for i, t in enumerate(before) if is_flow(t)), None)
    return "\n".join([*before[start:], query]) if start is not None else ""


_LACK = re.compile(r"^[^.,\n!?]{0,14}?(?:없|안\s*(?:했|하|정|넣|챙|써)|못\s*(?:했|정)|아직|모르|몰라|고민|미정|빼먹)")


def _covered(text: str, pat: str) -> bool:
    """그 말이 있고, 바로 뒤에서 없다고 하지 않았나. 뒤에 한 말이 이긴다."""
    said = [not _LACK.match(text[m.end():]) for m in re.finditer(pat, text, _F)] if pat else []
    return bool(said) and said[-1]


_UNIT = {"": 1, "천": 1e3, "만": 1e4, "십만": 1e5, "백만": 1e6, "천만": 1e7, "억": 1e8, "k": 1e3, "m": 1e6}
_PER = {"초": 86400, "분": 1440, "시간": 24, "하루": 1, "일": 1, "매일": 1, "날마다": 1}


def _volume(text: str) -> float:
    """하루 건수. 말이 없으면 0."""
    found = list(re.finditer(r"(초당|초에|분당|분에|시간당|시간에|하루에?|매일|일)\s*(?:평균\s*|약\s*|한\s*|대략\s*)?(몇\s*)?([\d,.]*)\s*(백만|천만|십만|억|만|천|백|k|m)?\s*(?:건|개|명|번|이벤트|메시지|행|줄|tps)", text, re.I))
    m = found[-1] if found else None       # 고쳐 말했으면 뒤의 것
    if not m or not (m.group(3).strip(",.") or m.group(4)):
        return 0
    try:
        n = float(m.group(3).replace(",", "") or (3 if m.group(2) else 1))
    except ValueError:
        return 0
    unit = {"백": 100}.get(m.group(4) or "") or _UNIT.get((m.group(4) or "").lower(), 1)
    per = next(v for k, v in _PER.items() if m.group(1).startswith(k))
    return n * unit * per


# ── 규칙 ──────────────────────────────────────────────────────

class _Flow:
    def __init__(self, text: str):
        self.text, self.stages = text, stages(text)
        self.names = {s.name for s in self.stages}
        self.day = _volume(text)
        self.dual = _dual(text)
        self.money = self.says(r"주문|결제|정산|송금|매출|환불|포인트|잔액|금액")
        self.agg = self.says(r"집계|합계|매출|통계|평균|랭킹|순위|카운트|건수|분마다|시간별|일별|윈도")
        self.changes = self.says(r"상태|재고|잔액|수정|취소|변경|업데이트|환불")

    def says(self, pat: str) -> bool:
        return bool(re.search(pat, self.text, _F))

    def role(self, *roles: str) -> str:
        """그 역할의 첫 단계 이름. 없으면 빈 글자."""
        return next((s.name for s in self.stages if s.role in roles), "")

    @property
    def queue(self) -> str:
        return self.role("queue")

    @property
    def sink(self) -> str:
        return next((s.name for s in reversed(self.stages) if s.role == "sink"), "")

    @property
    def live(self) -> bool:
        """계속 흘러 들어오나 (정해진 때 한꺼번에가 아니라)."""
        return bool(self.role("queue", "stream", "cdc")) and not (self.role("batch") and not self.role("stream", "queue"))

    @property
    def fire_and_forget(self) -> bool:
        """보관도 재전송도 안 하는 것 (Redis Pub/Sub)."""
        return self.queue == "Pub/Sub" and self.says(r"redis|레디스")

    @property
    def goes_out(self) -> bool:
        return self.says(r"문자|메일|푸시|카톡|알림톡|알림을?\s*(?:보내|보낼|발송)|결제\s*(?:요청|승인)|외부\s*api")

    @property
    def thing(self) -> str:
        s = _subject(self.text)
        return "이벤트" if s == "보내는 앱" else s


class Rule(NamedTuple):
    title: str         # 챙겼을 때 부르는 이름
    covered: str       # 이 말이 있으면 챙긴 것
    check: object      # _Flow → Finding | None


def _dedupe(f: _Flow):
    if not f.queue and not (f.role("stream", "cdc") and f.sink):
        return None
    if f.fire_and_forget or not f.sink and f.goes_out:
        return None
    how = {"ClickHouse": "ClickHouse는 ReplacingMergeTree로 두고, 합치기 전에도 맞게 `FINAL`이나 `argMax`로 조회하기", "PostgreSQL": "INSERT … ON CONFLICT (event_id) DO NOTHING", "MySQL": "event_id에 UNIQUE를 걸고 INSERT … ON DUPLICATE KEY UPDATE",
           "S3": "같은 구간은 같은 파일 이름으로 덮어쓰기", "Redis": "더하기(INCR) 대신 계산한 값을 통째로 SET 하기"}.get(f.sink, "저장할 때 event_id가 이미 있으면 건너뛰기")
    once = f.says(r"정확히\s*한\s*번|exactly[\s-]*once")
    return Finding("위험" if f.money or f.agg else "주의", f.sink or f.queue, "같은 자료가 두 번 저장될 수 있어요",
                   f"저장까지 하고 '여기까지 읽었다'를 적기 직전에 프로그램이 죽으면, 다시 켜졌을 때 같은 {_josa(f.thing, '을', '를')} 또 읽어요. {f.thing} 1건이 2건이 되고 합계도 커져요."
                   + (f" '정확히 한 번'은 {f.queue or f.role('stream')} 안에서의 약속이라, 바깥의 {f.sink}까지 저절로 지켜지지는 않아요." if once and f.sink else ""),
                   f"보낼 때 고유한 event_id를 붙이고, {how}", "줄에서 꺼내 가는 도구는 대부분 '적어도 한 번'을 약속해요. 두 번 와도 결과가 같게 만드는 것(멱등성)은 저장하는 쪽 몫이에요.")


def _key(f: _Flow):
    if not f.names & {"Kafka", "Kinesis"}:
        return None
    key = "order_id" if f.says("주문") else "account_id" if f.says("잔액|송금|계좌") else "user_id"
    return Finding("위험" if f.changes else "주의", f.queue, "순서가 뒤바뀔 수 있어요", "키를 안 정하면 '주문됨'과 '취소됨'이 서로 다른 칸(파티션)으로 가서, 취소가 먼저 처리되고 주문이 나중에 살아날 수 있어요." if f.money or f.changes else "키를 안 정하면 같은 사람의 이벤트가 여러 칸(파티션)으로 흩어져서, 나중 일이 먼저 처리될 수 있어요.",
                   f"메시지 키를 {key}로 정하기", f"{f.queue}는 한 파티션 안에서만 순서를 지켜요. 같은 키는 같은 파티션으로 가요. 순서가 상관없는 자료면 넘어가도 돼요.")


def _skew(f: _Flow):
    if not f.names & {"Kafka", "Kinesis"} or not re.search(r"(?:키|key)[^.\n]{0,12}(?:user|사용자|회원|유저|상점|가게|store|shop)|(?:user_?id|사용자|회원|유저|store_?id|shop_?id)[^.\n]{0,8}(?:키|key)", f.text, re.I):
        return None
    return Finding("제안", f.queue, "한 파티션에만 몰릴 수 있어요", "봇이나 아주 활발한 사용자 하나가 전체의 큰 몫을 보내면, 그 키가 있는 파티션만 밀리고 나머지는 놀아요.",
                   "키별 건수를 세어 보고, 유난히 많은 키만 `user_id#0~9`처럼 나눈 뒤 나중에 합치기", "같은 키는 늘 같은 파티션으로 가기 때문이에요. 나누면 그 키의 순서는 더 이상 지켜지지 않아요.")


def _dual_write(f: _Flow):
    return Finding("위험", f.queue, "DB와 큐 중 한쪽에만 들어갈 수 있어요", f"DB 저장은 됐는데 {f.queue or '큐'}로 보내기 직전에 앱이 죽으면, {_josa(f.thing, '은', '는')} 있는데 뒤쪽은 영영 몰라요. 오류도 안 남아요.",
                   "같은 트랜잭션에서 outbox 테이블에 함께 적고, 따로 도는 프로그램(또는 CDC)이 그 테이블을 읽어 보내기", "DB와 큐는 하나의 트랜잭션으로 묶을 수 없어요. DB에만 쓰고 거기서 흘려보내면 어긋나지 않아요.") if f.dual else None


def _loss(f: _Flow):
    if f.fire_and_forget:
        return Finding("위험", f.queue, "받는 쪽이 꺼져 있으면 그대로 사라져요", "Redis Pub/Sub은 듣고 있는 프로그램에게만 전하고 보관하지 않아요. 배포하느라 10초 끄면 10초치가 없어져요.", "Redis Streams나 Kafka처럼 보관하는 것으로 바꾸기", "방송과 우편함의 차이예요. 놓쳐도 되는 화면 갱신 같은 데는 Pub/Sub도 괜찮아요.")
    if f.queue == "RabbitMQ":
        return Finding("주의", f.queue, "메시지가 사라지거나 다시 못 읽을 수 있어요", "받자마자 확인(ack)하면 처리하다 죽었을 때 그 메시지는 끝이에요. 처리한 메시지는 줄에서 지워져서 나중에 다시 계산할 수도 없어요.", "큐는 durable, 메시지는 persistent로 하고, 저장이 끝난 뒤에 ack 보내기. 원본은 따로 남기기", "RabbitMQ의 일반 큐는 일을 나눠 주는 우편함이라 읽으면 없어져요.")
    if f.queue not in ("Kafka", "Kinesis"):
        return None
    return Finding("주의", f.queue, "오래 멈추면 못 읽은 자료가 지워져요", "연휴에 읽는 프로그램이 죽었는데 보관 기간보다 늦게 알아채면, 그 사이 자료는 이미 지워져 있어요.",
                   ("Kafka 토픽의 retention.ms를 '알아채고 고치는 데 걸릴 가장 긴 시간'보다 넉넉하게 두고, 보내는 쪽은 acks=all, 읽는 쪽은 저장이 끝난 뒤에 커밋하기" if f.queue == "Kafka" else "보관 기간을 '알아채고 고치는 데 걸릴 가장 긴 시간'보다 길게 늘리고, 저장이 끝난 뒤에 읽은 위치 적기"), f"{f.queue}는 읽었는지와 상관없이 정한 기간이 지나면 지워요.")


def _late(f: _Flow):
    tool = f.role("stream")
    if not f.agg or not (tool or f.live):
        return None
    where = tool or f.sink or f.queue
    return Finding("위험" if tool else "주의", where, "늦게 온 자료가 집계에서 빠져요", "지하철에서 끊겼던 휴대폰이 5분 뒤에 보낸 이벤트는, 이미 끝낸 '12시~12시 1분' 칸에 들어가지 못하고 조용히 버려져요.",
                   (f"일이 일어난 시각(event time)으로 묶고, 워터마크로 얼마나 기다릴지 정하기 (보통 늦는 정도를 재서). 그보다 늦은 것은 따로 모아 세어 보기" if tool else "도착한 시각이 아니라 일이 일어난 시각으로 묶고, 지난 구간도 다시 계산할 수 있게 하기"),
                   "오래 기다리면 정확하지만 늦고, 짧게 기다리면 빠르지만 빠져요. 어느 쪽이 중요한지 정하는 문제예요.")


def _state(f: _Flow):
    tool = f.role("stream")
    return Finding("위험" if f.agg else "주의", tool, "다시 켜지면 계산하던 값이 사라져요", f"{tool}가 재시작되면 메모리에 모으던 중간 합계가 0부터 시작하거나, 이미 센 것을 또 세요.",
                   "checkpointLocation을 정해 두기 (S3 같은 바깥 저장소)" if tool == "Spark Streaming" else "체크포인트를 켜고(예: 1분마다) 서버 밖 저장소에 두기. 일부러 껐다 켜서 숫자가 맞는지 한번 해 보기", "체크포인트는 '어디까지 읽었고 얼마까지 셌는지'를 함께 찍어 둔 사진이에요.") if tool and tool != "Kafka Streams" else None


def _parts(f: _Flow):
    if "ClickHouse" not in f.names or not f.live or not any(s.name == "ClickHouse" and s.role == "sink" for s in f.stages):
        return None
    return Finding("위험", "ClickHouse", "한 건씩 넣으면 ClickHouse가 멈춰요", "이벤트가 올 때마다 INSERT하면 작은 파일 조각이 합치는 속도보다 빨리 쌓여서, 'Too many parts' 오류를 내며 저장을 거부해요.",
                   "수천 건 이상 모으거나 1초에 한 번쯤 묶어 넣기. 묶기 어려우면 async_insert=1, wait_for_async_insert=1", "INSERT 한 번이 디스크 조각 하나가 돼요. ClickHouse는 크게 한 번에 넣는 데 맞춰 만들어졌어요.")


def _mutate(f: _Flow):
    if "ClickHouse" not in f.names or not (f.role("cdc") or f.changes and f.live):
        return None
    return Finding("주의", "ClickHouse", "바뀐 값이 두 줄로 보여요", "주문 상태가 '결제'에서 '취소'로 바뀌면 ClickHouse에는 줄이 하나 더 쌓여요. 그냥 세면 한 주문이 두 건이에요.",
                   "ReplacingMergeTree(version)로 만들고 ORDER BY에 주문 번호, version에 바뀐 시각이나 순번. 조회는 FINAL 또는 argMax(status, version)", "ClickHouse는 고치기보다 덧붙이기에 맞춰져 있고, 같은 키를 합치는 일은 나중에 뒤에서 해요. 언제 합쳐질지는 약속하지 않아요.")


def _poison(f: _Flow):
    return Finding("주의", f.queue, "이상한 메시지 하나가 전체를 막아요", "JSON이 깨진 메시지에서 오류가 나면, 다시 켜져서 같은 메시지를 또 읽고 또 죽어요. 뒤의 멀쩡한 자료가 전부 멈춰요.",
                   "몇 번 해 보고 안 되면 따로 둔 곳(DLQ)으로 보내고 다음으로 넘어가기. 그곳에 쌓이면 알리기", "버리지 않고 옆으로 치워 두면, 고친 뒤에 다시 넣을 수 있어요.") if f.queue and not f.fire_and_forget else None


def _schema(f: _Flow):
    return Finding("주의", f.role("cdc", "queue"), "보내는 쪽이 칸을 바꾸면 뒤가 깨져요", "앱에서 `price`를 `total_price`로 바꿔 배포하면, 읽는 쪽은 그때부터 빈 값을 저장해요. 며칠 뒤 매출이 0인 걸 보고 알게 돼요.",
                   "메시지에 version을 넣고, 칸은 추가만 하고 이름 바꾸기·지우기는 새 버전으로. 팀이 커지면 스키마 레지스트리", "보내는 쪽과 받는 쪽이 따로 배포되기 때문이에요. DB의 외래 키처럼 막아 주는 것이 없어요.") if f.role("cdc", "queue") else None


def _raw(f: _Flow):
    if not f.agg or not f.live:
        return None
    return Finding("주의", f.sink or f.role("stream", "queue"), "계산이 틀렸을 때 되돌릴 수 없어요", "한 달 뒤 집계 식에 실수가 있던 걸 알아도, 합친 결과만 남아 있으면 지난달을 다시 계산할 재료가 없어요.",
                   "원본 이벤트도 그대로 한 벌 남기기 (S3에 Parquet, 또는 ClickHouse 원본 테이블 + TTL)", "합친 것은 다시 나눌 수 없어요. 원본이 있으면 식을 고쳐서 다시 돌리면 돼요.")


def _watch(f: _Flow):
    what = "얼마나 밀렸는지(lag)" if f.queue else "성공했는지와 몇 건 들어갔는지"
    return Finding("주의", f.queue or f.role("stream", "batch", "cdc"), "멈춰도 아무도 몰라요", "읽는 프로그램이 밤에 조용히 죽어도 화면은 어제 숫자를 그대로 보여 줘요. 누가 '숫자가 이상한데?'라고 할 때까지요." if f.live else "새벽 작업이 실패해도 화면은 그저께 숫자를 그대로 보여 줘요. 성공했는데 0건인 날도 마찬가지예요.",
                   f"{what}, 마지막으로 들어온 자료의 시각을 재고, 기준을 넘으면 알림 받기", "가장 쓸모 있는 하나만 고르면 '저장된 자료 중 가장 최근 시각이 지금보다 얼마나 늦나'예요. 어디가 멈춰도 여기에 나타나요.") if f.role("queue", "stream", "batch", "cdc") else None


def _reconcile(f: _Flow):
    return Finding("제안", f.sink, "보낸 것과 들어온 것이 맞는지 볼 방법이 없어요", "하루에 3건씩 새도 전체가 10만 건이면 눈으로는 몰라요. 정산할 때 돈이 안 맞고 나서야 찾기 시작해요.",
                   "하루 한 번 보낸 쪽과 저장한 쪽의 건수·금액 합계를 날짜별로 대조하기", "돈이 걸린 흐름은 '잘 만들었다'보다 '맞는지 매일 확인한다'가 더 믿을 만해요.") if f.money and f.sink and f.role("queue", "stream", "batch", "cdc") else None


def _rerun(f: _Flow):
    tool = f.role("batch")
    if not tool or tool == "dbt":
        return None
    return Finding("위험", f.sink or tool, "다시 돌리면 두 번 들어가요", "새벽 작업이 절반 넣고 실패해서 다시 돌리면, 이미 들어간 절반이 두 번이 돼요. 자동 재시도를 켜 두면 사람이 없을 때 일어나요.",
                   "그날 치를 지우고 다시 넣기: 한 트랜잭션에서 DELETE + INSERT, 또는 날짜 파티션을 통째로 바꾸기", "배치는 언젠가 반드시 다시 돌리게 돼요. 몇 번을 돌려도 결과가 같아야(멱등성) 마음 놓고 다시 돌릴 수 있어요.")


def _run_date(f: _Flow):
    tool = f.role("batch")
    if tool not in ("Airflow", "cron", "Spark"):
        return None
    return Finding("주의", tool, "지난 날짜를 다시 돌리면 오늘 자료가 들어가요", "코드 안에서 '오늘'(now)을 계산하면, 지난주 화요일 치를 다시 돌려도 오늘 치를 또 뽑아요.",
                   "날짜를 밖에서 받기: " + ("Airflow의 {{ ds }}나 data_interval_start" if tool == "Airflow" else "실행할 때 --date 2026-12-01처럼 넘기기"), "실패한 날을 채워 넣는 일(백필)이 이것 하나로 쉬워져요.")


def _increment(f: _Flow):
    src = next((s.name for s in f.stages if s.role == "source" and s.name in _TOOLS), "")
    if not src or not f.role("batch") or f.role("cdc"):
        return None
    if f.says(r"updated_at|수정\s*시각|변경분|증분|바뀐\s*것만"):
        return Finding("주의", src, "지워진 행과 늦게 저장된 행을 놓쳐요", "바뀐 시각(updated_at)으로 뽑으면, 원본에서 지운 행은 영영 남아 있고, 뽑는 순간 저장 중이던 행은 다음번에도 빠져요.",
                       "지울 때 deleted_at을 적기 · 뽑는 구간을 조금 겹치게(예: 10분) 잡고 키로 덮어쓰기", "지워진 행에는 updated_at이 없고, 시각은 저장이 끝나기 전에 찍히기 때문이에요.")
    return Finding("주의", src, "뽑는 동안 서비스가 느려질 수 있어요", f"서비스가 쓰는 {src}에서 큰 테이블을 통째로 읽으면, 그 시간에 손님의 화면도 같이 느려져요. 자료가 쌓일수록 매일 더 오래 걸려요.",
                   "바뀐 것만 뽑거나(updated_at + 인덱스), 읽기용 복제본에서 뽑기", "처음엔 작아서 괜찮다가 몇 달 뒤에 문제가 돼요. 하루 몇천 건이면 통째로도 괜찮아요.")


def _overlap(f: _Flow):
    tool = f.role("batch")
    if tool not in ("Airflow", "cron") or not f.says(r"분마다|시간마다|매시간|매분"):
        return None
    return Finding("주의", tool, "앞의 작업이 안 끝났는데 다음 것이 시작돼요", "5분마다 도는 작업이 어느 날 7분 걸리면, 두 개가 같은 자료를 동시에 만져서 겹쳐 들어가요.", "Airflow는 max_active_runs=1" if tool == "Airflow" else "flock -n 잠금파일 명령 — 앞의 것이 돌고 있으면 건너뛰기", "자료가 늘면 언젠가 간격보다 오래 걸리는 날이 와요.")


def _cdc_slot(f: _Flow):
    if not f.role("cdc"):
        return None
    src = next((s.name for s in f.stages if s.role == "source" and s.name in _TOOLS), "")
    if src == "PostgreSQL":
        return Finding("위험", src, "CDC가 멈추면 원본 DB의 디스크가 차요", "Debezium이 주말 동안 꺼져 있으면 PostgreSQL은 '아직 안 읽어 갔다'며 변경 기록(WAL)을 계속 쌓아요. 디스크가 차면 서비스 DB가 멈춰요.",
                       "복제 슬롯이 밀린 크기를 재서 알리고, max_slot_wal_keep_size로 상한 두기 (넘으면 슬롯이 끊겨서 처음부터 다시 떠야 해요)", "슬롯은 읽는 쪽이 확인할 때까지 기록을 지우지 않겠다는 약속이에요. 뒤쪽의 고장이 앞쪽 서비스로 번지는 드문 경우예요.")
    return Finding("주의", src or f.role("cdc"), "오래 멈추면 이어서 못 읽어요", "변경 기록을 원본 DB가 지운 뒤에 다시 켜면 어디서부터 읽을지 몰라서, 처음부터 전부 다시 떠야 해요.", "원본 DB의 변경 기록 보관 기간(MySQL은 binlog)을 가장 길게 멈출 시간보다 넉넉히 두기", "CDC는 DB가 남기는 변경 기록을 따라 읽는 방식이라, 그 기록이 있어야 이어 갈 수 있어요.")


def _cdc_delete(f: _Flow):
    return Finding("주의", f.sink, "원본에서 지운 행이 저장한 쪽에는 남아요", "회원이 탈퇴해서 지웠는데 분석 쪽에는 계속 살아 있어요. 회원 수가 점점 어긋나요.", "삭제 이벤트를 받아 is_deleted로 표시하고, 조회할 때 빼기", "CDC는 삭제도 이벤트로 보내 주지만, 저장하는 쪽이 처리하지 않으면 그냥 지나가요.") if f.role("cdc") and f.sink else None


def _outside(f: _Flow):
    if not f.queue or not f.goes_out:
        return None
    return Finding("위험", f.queue, "같은 알림이나 결제가 두 번 나갈 수 있어요", "메일을 보내고 '처리했다'를 적기 전에 죽으면 다시 켜졌을 때 또 보내요. 저장과 달리 이미 나간 것은 되돌릴 수 없어요.", "보내기 전에 event_id를 UNIQUE 칸에 먼저 적고, 이미 있으면 건너뛰기. 결제는 상대가 받는 멱등 키(Idempotency-Key)를 함께 보내기", "바깥으로 나가는 일은 DB처럼 되돌리기가 없어서 '보내기 전에 적기'가 필요해요.")


def _small_files(f: _Flow):
    if not f.names & {"S3", "Iceberg"} or not f.live:
        return None
    n = "S3" if "S3" in f.names else "Iceberg"
    return Finding("주의", n, "작은 파일이 수만 개 쌓여요", "몇 초마다 파일을 하나씩 쓰면 하루에 만 개가 넘어요. 나중에 조회할 때 자료를 읽는 시간보다 파일 여는 시간이 더 걸려요.", "128MB쯤 모으거나 몇 분에 한 번 쓰고, 하루 한 번 합치기", "파일 하나를 열 때마다 따로 요청이 나가기 때문이에요.")


def _day_line(f: _Flow):
    if not f.says(r"일별|매일|하루\s*(?:매출|통계|집계|합계)|날짜별|일\s*매출|오늘\s*(?:매출|주문)") or not f.agg:
        return None
    return Finding("주의", f.role("stream", "batch", "sink"), "'하루'가 아침 9시에 바뀔 수 있어요", "서버와 도구는 세계 표준시(UTC)를 쓰는 일이 많아요. 그러면 한국의 새벽 0시~9시 주문이 전날 매출로 잡혀요.", "저장은 UTC로, 날짜로 묶을 때만 Asia/Seoul로 바꾸기. 도구마다 시간대 설정 확인하기", "한국은 UTC보다 9시간 빨라요. 도구를 여러 개 이으면 하나만 달라도 어긋나요.")


def _personal(f: _Flow):
    if not f.says(r"이메일(?!\s*(?:알림|을?\s*(?:보내|발송)))|전화\s*번호|휴대폰\s*번호|주소|개인\s*정보|주민|이름과|회원\s*정보") or not f.role("queue", "cdc", "sink"):
        return None
    return Finding("주의", f.role("queue", "cdc") or f.sink, "개인정보가 여러 곳에 복사돼요", "회원이 지워 달라고 하면 DB에서는 지워도 큐와 원본 파일, 분석 테이블에 그대로 남아 있어요.", "꼭 필요한 칸만 보내고, 이메일·전화번호는 빼거나 해시로 바꾸기. 원본에는 보관 기간 두기", "흐름의 단계마다 복사본이 생겨요. 애초에 안 보내는 게 가장 쉬워요.")


def _partitions(f: _Flow):
    if "Kafka" not in f.names or f.day and f.day < 100000:
        return None
    rate = f" 하루 {f.day:,.0f}건이면 평균 초당 {f.day / 86400:,.0f}건이고, 몰릴 때를 5배로 잡으면 {f.day / 86400 * 5:,.0f}건이에요." if f.day else ""
    return Finding("제안", "Kafka", "파티션 수를 아직 안 정했어요", "나중에 읽는 프로그램을 늘려도 파티션 수보다 많은 것은 놀아요. 그때 파티션을 늘리면 같은 키가 다른 칸으로 가서 순서가 섞여요." + rate,
                   "읽는 프로그램 하나가 초당 몇 건 처리하는지 재고, 몰릴 때 건수 ÷ 그 값 × 2쯤으로 시작하기", "한 파티션은 한 그룹에서 한 프로그램만 읽을 수 있어요. 처음에 조금 넉넉히 잡는 게 편해요.")


def _too_big(f: _Flow):
    heavy = [n for n in ("Kafka", "Flink", "Spark", "Spark Streaming", "Kinesis") if n in f.names]
    if not f.day or f.day >= 100000 or not heavy:
        return None
    per = f.day / 86400
    rate = f"초당 {per:.1f}건" if per >= 0.1 else f"{86400 / f.day / 60:.0f}분에 한 건" if 86400 / f.day >= 60 else f"{86400 / f.day:.0f}초에 한 건"
    return Finding("제안", heavy[0], "지금 양에는 도구가 커요", f"하루 {f.day:,.0f}건은 평균 {rate}이에요. PostgreSQL 하나로도 충분한 양인데, {'·'.join(heavy)}를 켜 두면 메모리와 돌볼 일이 더 커요.",
                   "DB 테이블 하나에 쌓고 cron으로 옮기는 것부터 시작하기. 여러 곳에서 같은 자료를 읽거나 양이 백 배가 되면 그때 바꾸기", "배우려고 써 보는 것이라면 좋은 선택이에요. 그 까닭을 README에 한 줄 적어 두면 면접에서도 답이 돼요.")


def _serving(f: _Flow):
    view, last = f.role("view"), f.sink
    if not view or last not in ("PostgreSQL", "MySQL", "Oracle", "MongoDB") or not f.agg:
        return None
    return Finding("제안", last, "화면을 열 때마다 처음부터 더해요", f"행이 수백만이 되면 {_josa(view, '을', '를')} 열 때마다 {last}가 전부 읽어요. 여러 명이 열면 더 느려져요.", "시간별·날짜별로 미리 더해 둔 테이블을 만들고 화면은 그것만 읽기", "분석용 DB(ClickHouse 등)는 큰 합계에 강하지만, 미리 더해 두면 지금 DB로도 한참 버텨요.")


def _cache_only(f: _Flow):
    if f.sink != "Redis" or any(s.role == "sink" and s.name != "Redis" for s in f.stages):
        return None
    return Finding("주의", "Redis", "Redis가 꺼지면 결과가 사라질 수 있어요", "메모리에 두는 저장소라서, 다시 켜지면 최근 몇 초나 전부가 없어질 수 있어요. 메모리가 차면 오래된 것부터 지우기도 해요.", "진짜 자료는 DB에 두고 Redis에는 빨리 보여 줄 복사본만 두기", "복사본이면 사라져도 다시 채우면 돼요.")


RULES: tuple[Rule, ...] = (
    Rule("DB·큐 동시 쓰기", r"outbox|아웃박스|\bCDC\b|debezium", _dual_write),
    Rule("중복 막기", r"멱등|idempoten|중복\S*\s*(?:제거|방지|처리|막|걸러|체크|검사|확인)|중복은|event_?id|이벤트\s*(?:id|아이디|번호)|upsert|업서트|on\s*conflict|dedup|replacingmergetree", _dedupe),
    Rule("두 번 돌려도 같은 결과", r"멱등|idempoten|지우고\s*(?:다시\s*)?넣|delete\s*(?:\+|and|후|하고)\s*insert|덮어\s*쓰|덮어\s*써|overwrite|upsert|업서트|on\s*conflict|merge\b|파티션\S*\s*교체", _rerun),
    Rule("바깥으로 두 번 안 나가게", r"멱등\s*키|idempotency|보내기\s*전에\s*적|발송\s*(?:기록|이력)|중복\s*발송", _outside),
    Rule("묶어서 저장", r"묶어|묶음|모아서|배치로|batch|async_insert|한꺼번에|버퍼|buffer|kafka\s*(?:엔진|engine)|카프카\s*엔진|\d+\s*건씩|\d+\s*초마다", _parts),
    Rule("CDC 밀림", r"슬롯|slot|wal_keep|binlog\s*보관", _cdc_slot),
    Rule("늦게 온 자료", r"워터\s*마크|watermark|늦게\s*(?:온|오는|도착)|event\s*time|이벤트\s*시[각간]|allowed\s*lateness|지연\s*(?:데이터|도착)", _late),
    Rule("체크포인트", r"체크\s*포인트|checkpoint|세이브\s*포인트", _state),
    Rule("순서와 키", r"(?:(?<![가-힣])키|(?:메시지|파티션|파티셔닝)키|key)(?:는|를|로|은|\s*[:=]|\s*로|\s)|순서(?:는|가)?\s*(?:상관|안\s*중요|필요\s*없)", _key),
    Rule("키 쏠림", r"쏠림|skew|salt|솔트|헤비", _skew),
    Rule("바뀐 값 덮기", r"replacingmergetree|argmax|\bfinal\b|collapsing|최신\s*(?:상태|값)만", _mutate),
    Rule("보관 기간·유실", r"보관|retention|리텐션|acks?\b|유실|durable|persistent", _loss),
    Rule("이상한 메시지", r"\bDLQ\b|dead\s*letter|데드\s*레터|실패한?\s*(?:메시지|것|건)\S*\s*(?:은|는|을|를)?\s*따로|깨진\s*메시지|에러\s*토픽", _poison),
    Rule("밀림·멈춤 감시", r"\blag\b|랙|밀림|밀리면|모니터링|감시|prometheus|프로메테우스|경보|실패하면\s*(?:알림|알려|슬랙|디스코드)|(?:슬랙|디스코드|slack|discord)\S*\s*(?:알림|알려)", _watch),
    Rule("지난 날짜 다시 돌리기", r"\{\{\s*ds|data_interval|날짜를?\s*(?:인자|파라미터|변수|밖에서|받)|백필|backfill|--date|logical_date|execution_date", _run_date),
    Rule("원본에서 뽑기", r"복제본|replica|레플리카|deleted_at|겹치게", _increment),
    Rule("작업 겹침", r"max_active_runs|flock|겹치지|잠금|\block\b|동시에\s*하나만", _overlap),
    Rule("삭제 처리", r"삭제\S*\s*(?:이벤트|처리|표시|반영)|is_deleted|tombstone|soft\s*delete|deleted_at", _cdc_delete),
    Rule("원본 남기기", r"원본\S*\s*(?:\S+\s*){0,2}(?:남|보관|저장|쌓|둘|두|한\s*벌)|\braw\b|재처리|다시\s*계산|재계산|백필|backfill", _raw),
    Rule("칸 바뀜", r"스키마|schema|avro|protobuf|프로토버프|버전을?\s*(?:넣|붙|관리)", _schema),
    Rule("작은 파일", r"compact|컴팩션|합치기|파일을?\s*(?:합|모)|\d+\s*MB", _small_files),
    Rule("시간대", r"\bKST\b|\bUTC\b|시간대|timezone|타임존|asia/seoul", _day_line),
    Rule("개인정보", r"마스킹|해시|hash|암호화|비식별|가명|빼고\s*보내", _personal),
    Rule("대조", r"대조|reconcil|건수\S*\s*비교|맞는지\s*(?:확인|비교|검증)|정합성", _reconcile),
    Rule("파티션 수", r"파티션\S*\s*(?:수\S*\s*)?\d+|\d+\s*개?\s*(?:의\s*)?파티션|파티션\s*수(?:는|를)", _partitions),
    Rule("규모", r"배우|공부|연습|포트폴리오|써\s*보고\s*싶", _too_big),
    Rule("미리 더하기", r"미리\s*(?:더|집계|계산)|집계\s*테이블|materialized|구체화", _serving),
    Rule("Redis만 저장", r"\bAOF\b|\bRDB\b|복사본|캐시(?:로|용)", _cache_only),
)


def _josa(word: str, with_final: str, without: str) -> str:
    """받침에 맞는 조사. 한글이 아니면 받침 없음으로 읽는다."""
    last = ord(word[-1]) if word else 0
    return word + (with_final if 0xAC00 <= last <= 0xD7A3 and (last - 0xAC00) % 28 else without)


def review(text: str) -> tuple[list[Finding], list[str]]:
    """(빠진 것, 이미 챙긴 것)."""
    f = _Flow(text)
    found, done = [], []
    for r in RULES:
        if (x := r.check(f)) is None:
            continue
        if _covered(text, r.covered):
            done.append(r.title)
        else:
            found.append(x)
    return sorted(found, key=lambda x: LEVELS.index(x.level)), done


# ── 답 ────────────────────────────────────────────────────────

def answer(text: str) -> str:
    line, (found, done) = stages(text), review(text)
    lines = [f"{MARK} — " + " → ".join(s.name for s in line), ""]
    if found:
        count = {k: sum(x.level == k for x in found) for k in LEVELS}
        lines += ["**아직 말에 없던 것** — " + ", ".join(f"{_ICON[k]} {k} {n}개" for k, n in count.items() if n), ""]
        for i, x in enumerate(found[:SHOW], 1):
            lines += [f"**{i}. {_ICON[x.level]} {x.what}** ({x.stage})", "", x.when, "", f"이렇게: {x.fix}", "", f"왜 그런가: {x.why}", ""]
        if len(found) > SHOW:
            lines += [f"그 밖에 {len(found) - SHOW}개는 오른쪽 캔버스에서 볼 수 있어요.", ""]
    else:
        lines += ["이 조합에서 자주 터지는 일은 모두 챙기셨어요. 이제 일부러 하나씩 꺼 보면서 정말 그렇게 되는지 확인해 보세요.", ""]
    if done:
        lines += [f"**이미 챙긴 것** — {', '.join(dict.fromkeys(done))}", ""]
    ask = "하루에 몇 건쯤 들어오는지도 알려 주시면 규모에 맞는지 볼게요. " if not _volume(text) else ""
    lines.append(ask + "정한 것이 있으면 이어서 말해 주세요. (예: “중복은 event_id로 막고, 보관은 7일”) 그것까지 넣어 다시 볼게요." if found else ask)
    return "\n".join(lines).strip()


def dashboard(text: str) -> dict:
    found, done = review(text)
    title = "데이터 흐름"
    return {"title": title, "description": "", "charts": [{"id": "flow", "chartType": "flow", "title": title, "data": [],
            "stages": [{"name": s.name, "role": _ROLE[s.role]} for s in stages(text)], "issues": [{k: v.replace("`", "") for k, v in x._asdict().items()} for x in found], "done": list(dict.fromkeys(done))}]}
