"""데이터 흐름 봐주기: 말에서 단계를 읽고, 조합마다 빠진 것을 짚고, 챙긴 것은 넘어간다."""
import json
from pathlib import Path

import pytest

from ai_core import flow_review as fr

BASE = "주문을 Kafka로 받아서 Flink로 분마다 매출 집계하고 ClickHouse에 넣을 거야. 문제 없을까?"


def names(q):
    return [s.name for s in fr.stages(q)]


def whats(q):
    return [f.what for f in fr.review(q)[0]]


@pytest.mark.parametrize("q,line", [
    (BASE, ["주문", "Kafka", "Flink", "ClickHouse"]),
    ("매일 새벽에 cron으로 MySQL에서 ClickHouse로 주문을 옮기려고 해", ["MySQL", "cron", "ClickHouse"]),
    ("PostgreSQL → Debezium → Kafka → ClickHouse 이 구조 괜찮아?", ["PostgreSQL", "Debezium", "Kafka", "ClickHouse"]),
    ("ClickHouse에 넣을 건데 Kafka에서 받아서 PyFlink로 처리해", ["보내는 앱", "Kafka", "Flink", "ClickHouse"]),
    ("Airflow로 매시간 Postgres에서 바뀐 것만 뽑아 S3에 쌓고 있어. 빠진 거 있어?", ["PostgreSQL", "Airflow", "S3"]),
    ("채팅을 카프카로 받아서 포스트그레스에 저장하려고", ["대화", "Kafka", "PostgreSQL"]),
])
def test_reads_the_line(q, line):
    assert names(q) == line and fr.is_flow(q)


@pytest.mark.parametrize("what,add", [
    ("두 번 저장", "중복은 event_id로 막아"), ("한 건씩", "1000건씩 모아서 넣어"), ("늦게 온", "워터마크는 30초"), ("계산하던 값", "체크포인트는 1분"),
    ("순서가 뒤바뀔", "메시지 키는 order_id"), ("못 읽은 자료", "보관은 7일"), ("이상한 메시지", "깨진 건 DLQ로 보내"), ("아무도 몰라요", "lag이 커지면 알림 받을게"),
    ("되돌릴 수 없", "원본은 S3에 따로 남겨"), ("칸을 바꾸면", "스키마는 Avro로 관리"), ("맞는지 볼 방법", "매일 건수를 대조해"), ("파티션 수를", "파티션은 12개"),
])
def test_what_is_taken_care_of_is_not_repeated(what, add):
    assert any(what in w for w in whats(BASE))
    assert not any(what in w for w in whats(f"{BASE} {add}"))


def test_saying_it_is_missing_does_not_count():
    assert any("이상한 메시지" in w for w in whats(BASE + " DLQ는 아직 없어"))
    assert any("두 번 저장" in w for w in whats(BASE + " 중복 처리는 어떻게 할지 모르겠어"))
    assert not any("이상한 메시지" in w for w in whats(BASE + " DLQ는 아직 없어. DLQ도 둘게"))


@pytest.mark.parametrize("q,what", [
    ("주문이 들어오면 MySQL에 저장하고 Kafka로도 보낼 거야 괜찮을까?", "한쪽에만 들어갈"),
    ("PostgreSQL에서 Debezium으로 읽어 Kafka로 보내고 ClickHouse에 넣을 거야", "디스크가 차요"),
    ("PostgreSQL에서 Debezium으로 읽어 Kafka로 보내고 ClickHouse에 넣을 거야", "지운 행이"),
    ("매일 새벽에 cron으로 MySQL에서 ClickHouse로 주문을 옮기려고 해", "다시 돌리면 두 번"),
    ("매일 새벽에 cron으로 MySQL에서 ClickHouse로 주문을 옮기려고 해", "서비스가 느려질"),
    ("Airflow로 매일 MySQL에서 updated_at 기준으로 뽑아 BigQuery에 넣을 건데", "지워진 행과"),
    ("5분마다 cron으로 Oracle에서 뽑아 ClickHouse에 넣을 거야", "다음 것이 시작"),
    ("주문을 Kafka로 받아서 확인 메일을 보내는 구조야 문제 없을까?", "두 번 나갈"),
    ("Redis Pub/Sub으로 메시지를 보내고 MongoDB에 저장하는 구조인데 괜찮아?", "그대로 사라져"),
    ("센서 값을 Kafka로 받아서 S3에 쌓을 거야", "작은 파일"),
    ("주문을 Kafka로 받아서 일별 매출을 집계해 PostgreSQL에 넣고 대시보드로 볼 거야", "아침 9시"),
    ("회원 이메일이랑 주소를 Kafka로 보내서 BigQuery에 쌓을 거야", "개인정보가"),
    ("키는 user_id로 해서 클릭 로그를 Kafka로 받아 ClickHouse에 넣을 거야", "한 파티션에만"),
])
def test_known_traps(q, what):
    assert fr.is_flow(q) and any(what in w for w in whats(q)), whats(q)


def test_pub_sub_does_not_send_twice():
    w = whats("Redis Pub/Sub으로 메시지를 보내고 MongoDB에 저장하는 구조인데 괜찮아?")
    assert not any("두 번" in x or "이상한 메시지" in x for x in w)


def test_volume_decides_size():
    small = "하루에 500건 정도 가입 이벤트를 Kafka로 받아서 PostgreSQL에 저장하려고 해"
    big = "하루 5천만 건을 Kafka로 받아서 ClickHouse에 넣을 거야"
    assert any("도구가 커요" in w for w in whats(small)) and not any("파티션 수" in w for w in whats(small))
    assert not any("도구가 커요" in w for w in whats(big)) and "초당 579건" in next(f.when for f in fr.review(big)[0] if "파티션 수" in f.what)
    assert fr._volume("초당 100건") == 8_640_000 and fr._volume("하루에 1만 명") == 10_000 and fr._volume("7일 보관") == 0


def test_exactly_once_is_not_taken_at_its_word():
    f = next(f for f in fr.review("주문을 Kafka로 받아 Flink로 정확히 한 번 처리해서 ClickHouse에 넣을 거야")[0] if "두 번 저장" in f.what)
    assert "ClickHouse까지 저절로 지켜지지는 않아요" in f.when


def test_added_words_continue_the_design():
    chat = [{"role": "user", "content": BASE}, {"role": "ai", "content": fr.answer(BASE)[:400]}]
    more = fr.design("중복은 event_id로 막고 체크포인트는 1분으로 할게", chat)
    assert BASE in more and not any("두 번 저장" in w or "계산하던" in w for w in whats(more))
    assert "하루에 몇 건" not in fr.answer(fr.design("하루에 500만 건이야", chat))
    for q in ("체크포인트가 뭐야?", "고마워", "내일 3시에 회의 알려줘", "왜 중복이 생겨?"):
        assert fr.design(q, chat) == ""
    assert fr.design("중복은 event_id로 막을게", []) == ""


def test_other_questions_are_left_alone():
    for path in Path(__file__).parent.parent.glob("evalset/cases*.jsonl"):
        for line in path.read_text(encoding="utf-8").splitlines():
            q = json.loads(line).get("query") or "" if line.strip() else ""
            assert not fr.is_flow(q), q


@pytest.mark.parametrize("q", ["Kafka랑 RabbitMQ 중에 뭐가 나아?", "Kafka로 메시지 보내는 코드 짜줘", "Kafka에서 ClickHouse로 어떻게 보내?", "오늘 Kafka 공부했어", "Kafka 컨슈머가 안 받아지는데 에러가 나",
                               "이메일 보내는 거 괜찮을까?", "PostgreSQL에 저장했어", "내일 Airflow 강의 듣고 정리해야 한다고 알려줘"])
def test_not_a_design(q):
    assert not fr.is_flow(q)


def test_every_answer_reads_well():
    for q in (BASE, "PostgreSQL → Debezium → Kafka → ClickHouse 이 구조 괜찮아?"):
        a = fr.answer(q)
        assert a.startswith(fr.MARK) and "캔버스" in a and "None" not in a
        marked = {s["name"] for s in fr.dashboard(q)["charts"][0]["stages"]}
        assert {i["stage"] for i in fr.dashboard(q)["charts"][0]["issues"]} <= marked      # 그림에 없는 단계를 가리키지 않는다
