"""설정 봐주기: 규칙마다 걸려야 할 설정과 멀쩡한 설정. 비밀값은 답에 나오면 안 된다."""
import json

import pytest

from ai_core import clickhouse_review as ch
from ai_core import config_review as cr
from ai_core import erd, sql_review

GOOD = """name: shop
services:
  db:
    image: postgres:16-alpine
    restart: unless-stopped
    environment: { POSTGRES_PASSWORD: "${DB_PASSWORD:?비밀번호}", TZ: Asia/Seoul }
    volumes: ["db-data:/var/lib/postgresql/data"]
    healthcheck: { test: ["CMD", "pg_isready"], interval: 10s }
    logging: { driver: json-file, options: { max-size: 10m } }
    mem_limit: 512m
  app:
    build: .
    restart: unless-stopped
    ports: ["8080:8080", "127.0.0.1:5005:5005"]
    depends_on: { db: { condition: service_healthy } }
    environment: ["DATABASE_URL=postgresql://app:${DB_PASSWORD}@db:5432/shop", "JWT_ALGORITHM=HS512", "ACCESS_TOKEN_EXPIRE=30"]
    mem_limit: 512m
volumes:
  db-data:
"""


def whats(text):
    return [f.what for f in cr.review(text)[1]]


def test_good_compose_is_left_alone():
    assert whats(GOOD) == [] and "보이지 않아요" in cr.answer(GOOD) and cr.dashboard(GOOD) == {}


@pytest.mark.parametrize("what,old,new", [
    ("그대로 적혀", '"${DB_PASSWORD:?비밀번호}"', "Xk29fjaqLL"),
    ("그대로 적혀", "app:${DB_PASSWORD}@db", "app:Xk29fjaqLL@db"),
    ("짐작할 비밀번호", '"${DB_PASSWORD:?비밀번호}"', "postgres"),
    ("그냥 켜져요", ":?비밀번호}", ":-Xk29fjaqLL}"),
    ("비밀번호 없이", "TZ: Asia/Seoul", "POSTGRES_HOST_AUTH_METHOD: trust"),
    ("밖에서 바로 보여요", "    mem_limit: 512m\n  app:", '    mem_limit: 512m\n    ports: ["5432:5432"]\n  app:'),
    ("둘이 쓰려고", "    mem_limit: 512m\n  app:", '    mem_limit: 512m\n    ports: ["8080:5432"]\n  app:'),
    ("자료도 사라져요", '    volumes: ["db-data:/var/lib/postgresql/data"]\n', ""),
    ("엉뚱한 자리", "db-data:/var/lib/postgresql/data", "db-data:/data"),
    ("엉뚱한 자리", "postgres:16-alpine", "postgres:18"),
    ("서버 전체를", "    build: .\n", '    build: .\n    volumes: ["/var/run/docker.sock:/var/run/docker.sock:ro"]\n'),
    ("모든 권한", "    build: .\n", "    build: .\n    privileged: true\n"),
    ("준비가 덜 된", "depends_on: { db: { condition: service_healthy } }", "depends_on: [db]"),
    ("건강 확인", '    healthcheck: { test: ["CMD", "pg_isready"], interval: 10s }\n', ""),
    ("꺼지면 그대로", "    build: .\n    restart: unless-stopped\n", "    build: .\n"),
    ("메모리를 다 먹을", "    mem_limit: 512m\n  app:", "  app:"),
    ("상한보다 많이", '"JWT_ALGORITHM=HS512"', '"JAVA_TOOL_OPTIONS=-Xmx1g"'),
    ("다른 버전으로", "postgres:16-alpine", "postgres"),
    ("아래에 안 적었어요", "volumes:\n  db-data:\n", ""),
    ("로그가 끝없이", "    logging: { driver: json-file, options: { max-size: 10m } }\n", ""),
    ("version 줄은", "name: shop", 'version: "3.9"'),
])
def test_compose_rules(what, old, new):
    assert old in GOOD and any(what in w for w in whats(GOOD.replace(old, new, 1))), whats(GOOD.replace(old, new, 1))


KAFKA = """services:
  kafka:
    image: apache/kafka:4.1.0
    environment:
      KAFKA_NODE_ID: 1
      KAFKA_ADVERTISED_LISTENERS: INTERNAL://kafka:9092,EXTERNAL://localhost:29092
      KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR: 1
      KAFKA_LOG_DIRS: /var/lib/kafka/data
    volumes: ["k:/var/lib/kafka/data"]
  app: { build: . }
volumes: { k: {} }
"""


@pytest.mark.parametrize("what,old,new", [
    ("Kafka에 못 붙어요", "INTERNAL://kafka:9092,EXTERNAL://localhost:29092", "PLAINTEXT://localhost:9092"),
    ("읽는 쪽이 멈춰", "      KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR: 1\n", ""),
    ("엉뚱한 자리", "      KAFKA_LOG_DIRS: /var/lib/kafka/data\n", ""),
    ("ZooKeeper", "KAFKA_NODE_ID: 1", "KAFKA_ZOOKEEPER_CONNECT: zk:2181"),
    ("오타가", "KAFKA_NODE_ID: 1", 'KAFKA_AUTO_CREATE_TOPICS_ENABLE: "true"'),
])
def test_kafka_in_compose(what, old, new):
    assert not any(what in w for w in whats(KAFKA)), whats(KAFKA)
    assert any(what in w for w in whats(KAFKA.replace(old, new))), whats(KAFKA.replace(old, new))


def test_secrets_are_never_repeated():
    secret = "Zx8-very-private-77"
    text = GOOD.replace('"${DB_PASSWORD:?비밀번호}"', secret).replace("app:${DB_PASSWORD}@db", f"app:{secret}@db") + "이거 괜찮아?"
    kafka = f"bootstrap.servers=k:9092\nacks=1\nsasl.jaas.config=org.X_password={secret}\n이 설정 봐줘"
    for q in (text, text.replace(f"PASSWORD: {secret}", f'PASSWORD: "${{A:-{secret}}}"'), kafka):
        assert cr.is_config(q)
        assert "비밀값" in cr.answer(q) and secret not in cr.answer(q) + json.dumps(cr.dashboard(q), ensure_ascii=False)


def test_overlay_files_are_not_blamed_for_what_the_base_has():
    assert whats('services:\n  kafka:\n    ports: !override ["127.0.0.1:29092:29092"]\n    mem_limit: 700m\n') == []


def test_alias_bomb_is_not_expanded():
    bomb = "x-a: &a { k: v }\n" + "\n".join(f"x-b{i}: &b{i}\n  <<: [*a, *a]" for i in range(50)) + "\nservices:\n  a: { image: b }\n"
    assert not cr.is_config(bomb)


PROPS = "bootstrap.servers=kafka:9092\nacks=all\nenable.auto.commit=false\n"


@pytest.mark.parametrize("what,line", [
    ("조용히 없어질", "acks=0"), ("읽은 것으로 쳐요", "enable.auto.commit=true"), ("멈춰요", "replication.factor=3\nmin.insync.replicas=3"), ("끝나기 전에", "replication.factor=3"),
    ("사라질 수", "unclean.leader.election.enable=true"), ("토픽이 비어", "log.dirs=/tmp/kafka-logs"), ("두 번 들어가요", "enable.idempotence=false"), ("주말 사이에", "log.retention.hours=24"),
    ("디스크가 찰", "retention.ms=-1"), ("그 전의 메시지", "auto.offset.reset=latest"), ("복제본이 없어요", "replication.factor=1"),
])
def test_kafka_props(what, line):
    assert whats(PROPS + "replication.factor=3\nmin.insync.replicas=2\nlog.retention.hours=168") == []
    assert any(what in w for w in whats(PROPS + line)), whats(PROPS + line)


CH = """CREATE TABLE app.orders (order_id UInt64, user_id UInt64, status LowCardinality(String), price Decimal(18,2), created_at DateTime('Asia/Seoul'), updated_at DateTime)
ENGINE = ReplacingMergeTree(updated_at) PARTITION BY toYYYYMM(created_at) ORDER BY (user_id, created_at, order_id); -- SELECT 는 argMax로
SELECT order_id FROM app.orders FINAL;"""


@pytest.mark.parametrize("what,old,new", [
    ("전부 읽어요", "ORDER BY (user_id, created_at, order_id)", "ORDER BY tuple()"), ("조회에 도움이", "ReplacingMergeTree(updated_at) PARTITION BY toYYYYMM(created_at) ORDER BY (user_id,", "MergeTree ORDER BY (event_id,"),
    ("시각이 맨 앞", "(user_id, created_at, order_id)", "(created_at, user_id)"), ("파티션이 너무", "toYYYYMM(created_at)", "user_id"), ("파티션이 너무", "toYYYYMM(created_at)", "toStartOfHour(created_at)"),
    ("하루에 파티션", "toYYYYMM(created_at)", "toDate(created_at)"), ("합쳐지지 않아요", "created_at, order_id)", "status, order_id)"), ("어느 줄이", "(updated_at) PART", " PART"),
    ("달이 다르면", "(user_id, created_at, order_id)", "(user_id, order_id)"), ("두 줄이 보여요", " FINAL", ""), ("어림값", "price Decimal(18,2)", "price Float64"), ("작게 담을", "LowCardinality(String)", "String"),
    ("다시 켜면 비어", "ReplacingMergeTree(updated_at)", "Memory"), ("아침 9시", "created_at DateTime('Asia/Seoul'), updated_at DateTime)\nENGINE = ReplacingMergeTree(updated_at) PARTITION BY toYYYYMM", "created_at DateTime, updated_at DateTime)\nENGINE = ReplacingMergeTree(updated_at) PARTITION BY toDate"),
])
def test_clickhouse_rules(what, old, new):
    base = CH.replace(" -- SELECT 는 argMax로", "")
    assert old in base and whats(base) == [], whats(base)
    assert any(what in w for w in whats(base.replace(old, new))), whats(base.replace(old, new))


def test_clickhouse_is_not_read_as_an_ordinary_database():
    """12/24: '기본 키가 없어요'라고 했다. ClickHouse의 키는 하나뿐임을 지켜 주지 않는다."""
    q = "CREATE TABLE events (event_id String, user_id UInt64, at DateTime) ENGINE = MergeTree ORDER BY (user_id, at);\n이 테이블 설계 봐줘"
    assert cr.is_config(q) and "기본 키" not in cr.answer(q)
    assert not cr.is_config(q.replace("이 테이블 설계 봐줘", "ERD 그려줘")) and erd.is_erd(q.replace("이 테이블 설계 봐줘", "ERD 그려줘"))


def test_comments_at_the_top_are_not_talk():
    assert cr.is_config("# 가게 실행 구성\n#   만들어 둔 것: 설명은 docs에\n" + GOOD)


def test_what_is_and_is_not_a_config():
    assert cr.is_config(GOOD) and cr.is_config("이 compose 괜찮아?\n```yaml\n" + GOOD + "```") and cr.is_config(GOOD + "\n이거 문제 없을까?")
    for q in (GOOD + "\n이거 실행하면 에러 나", "docker compose 파일 짜줘", GOOD + "\n이 파일 설명해줘", "services: 라고 쓰는 게 맞아?", "acks=all이 뭐야?", "CREATE TABLE users (id BIGINT PRIMARY KEY); 이 설계 봐줘"):
        assert not cr.is_config(q), q
    assert sql_review.is_sql("SELECT id FROM users; 봐줘")


def test_canvas_points_at_boxes_that_exist():
    for q in (GOOD.replace("postgres:16-alpine", "postgres").replace("restart: unless-stopped", "tty: true"), PROPS + "acks=0", CH.replace("(user_id, created_at, order_id)", "tuple()")):
        c = cr.dashboard(q)["charts"][0]
        assert {i["stage"] for i in c["issues"]} <= {s["name"] for s in c["stages"]}


def test_clickhouse_날짜와_시각이_함께_있는_정렬():
    """앞의 toDate(ts)는 뒤에 ts가 있으면 쓰이지 않는다 (25.8에서 잰 것)"""
    from ai_core import clickhouse_review as cr
    make = "CREATE TABLE e (ts DateTime('Asia/Seoul'), user_id UInt32) ENGINE = MergeTree ORDER BY ({})"
    said = lambda order: any("쓰이지 않을" in f[2] for f in cr.review(make.format(order)))
    assert said("toDate(ts), user_id, ts") and said("toStartOfHour(`ts`), ts")
    assert not said("toDate(ts), user_id") and not said("user_id, ts") and not said("ts, toDate(ts)")
