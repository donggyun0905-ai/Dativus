// 연습장의 설정 → 진짜로 도는 Kafka 꾸러미 (compose, 표, 프로듀서, 컨슈머, 밀림 보기). 순수 함수
import { START, STEPS } from './stream.js';

const PY = (b) => (b ? 'True' : 'False');
export const toCompose = (c) => `# Kafka 한 대와 PostgreSQL. 연습용이라 이 컴퓨터 안에서만 열린다
services:
  kafka:
    image: apache/kafka:4.1.0
    ports: ["127.0.0.1:19092:19092"]
    environment:
      KAFKA_NODE_ID: 1
      KAFKA_PROCESS_ROLES: broker,controller
      KAFKA_CONTROLLER_QUORUM_VOTERS: 1@kafka:9093
      KAFKA_CONTROLLER_LISTENER_NAMES: CONTROLLER
      KAFKA_LISTENERS: IN://:9092,OUT://:19092,CONTROLLER://:9093
      KAFKA_ADVERTISED_LISTENERS: IN://kafka:9092,OUT://localhost:19092
      KAFKA_LISTENER_SECURITY_PROTOCOL_MAP: IN:PLAINTEXT,OUT:PLAINTEXT,CONTROLLER:PLAINTEXT
      KAFKA_INTER_BROKER_LISTENER_NAME: IN
      KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR: 1      # 한 대뿐이라 1. 실제 서비스는 3대에 3
      KAFKA_TRANSACTION_STATE_LOG_REPLICATION_FACTOR: 1
      KAFKA_TRANSACTION_STATE_LOG_MIN_ISR: 1
      KAFKA_GROUP_INITIAL_REBALANCE_DELAY_MS: 0
      KAFKA_AUTO_CREATE_TOPICS_ENABLE: "false"       # 이름을 잘못 적으면 새 토픽이 생기는 대신 오류가 나게
      KAFKA_HEAP_OPTS: -Xmx512m -Xms256m
    healthcheck: { test: ["CMD-SHELL", "/opt/kafka/bin/kafka-broker-api-versions.sh --bootstrap-server localhost:9092 >/dev/null 2>&1"], interval: 5s, timeout: 10s, retries: 20 }
  topics:
    image: apache/kafka:4.1.0
    depends_on: { kafka: { condition: service_healthy } }
    entrypoint: ["/bin/bash", "-c"]
    command: ["for t in orders:${c.partitions} orders.dlq:1; do /opt/kafka/bin/kafka-topics.sh --bootstrap-server kafka:9092 --create --if-not-exists --topic $\${t%%:*} --partitions $\${t##*:} --replication-factor 1 --config retention.ms=604800000; done"]
  db:
    image: postgres:16-alpine
    environment: { POSTGRES_PASSWORD: practice, POSTGRES_DB: shop }
    volumes: ["./tables.sql:/docker-entrypoint-initdb.d/tables.sql:ro"]
    healthcheck: { test: ["CMD-SHELL", "pg_isready -h 127.0.0.1 -U postgres -d shop"], interval: 3s, timeout: 5s, retries: 20 }
  consumer:
    build: .
    command: ["python", "-u", "consumer.py"]
    restart: always                                  # 죽으면 다시 켠다
    init: true
    stop_grace_period: 60s                           # 끌 때 하던 묶음을 마칠 시간
    environment: &env { KAFKA: "kafka:9092", DATABASE_URL: "postgresql://postgres:practice@db/shop", WORK_MS: "${c.work}" }
    depends_on: { topics: { condition: service_completed_successfully }, db: { condition: service_healthy } }
    deploy: { replicas: ${c.consumers} }
  producer:
    build: .
    command: ["python", "-u", "producer.py"]
    environment: *env
    profiles: ["send"]
    depends_on: { topics: { condition: service_completed_successfully } }
`;
export const TABLES = (c) => `-- 장부: 결제 하나에 한 줄. 매출은 여기서 더한다
CREATE TABLE sales (
  event_id BIGINT NOT NULL${c.sink === 'append' ? '' : ' PRIMARY KEY'},
  order_id BIGINT NOT NULL,
  shop_id INT NOT NULL,
  amount INT NOT NULL,
  made_at TIMESTAMPTZ NOT NULL,                      -- 일어난 때
  saved_at TIMESTAMPTZ NOT NULL DEFAULT now()        -- 우리가 받은 때
);
-- 주문의 지금 상태: 주문 하나에 한 줄
CREATE TABLE order_state (order_id BIGINT PRIMARY KEY, step INT NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now());  -- ${STEPS.map((s, i) => `${i} ${s}`).join(', ')}
${c.sink === 'append' ? '' : `-- 이미 처리한 이벤트. 다시 와도 두 번 세지 않게\nCREATE TABLE handled (event_id BIGINT PRIMARY KEY, handled_at TIMESTAMPTZ NOT NULL DEFAULT now());\n`}${c.sink === 'tx' ? `-- 어디까지 읽었나. 결과와 같은 거래로 저장한다\nCREATE TABLE read_upto (topic TEXT, partition_no INT, next_offset BIGINT NOT NULL, PRIMARY KEY (topic, partition_no));\n` : ''}-- 10초마다의 매출. ${c.time === 'event' ? '일어난 때로 나누므로 늦게 온 것도 제자리에 더해진다' : '받은 때로 나눈다. 늦게 온 것은 엉뚱한 칸에 들어간다'}
CREATE VIEW sales_10s AS
SELECT date_bin('10 seconds', ${c.time === 'event' ? 'made_at' : 'saved_at'}, '2020-01-01Z') AS slot, SUM(amount) AS amount, COUNT(*) AS n FROM sales GROUP BY 1;
`;
export const toProducer = (c) => `"""주문을 만들어 Kafka로 보낸다.  python producer.py [초]   또는  python producer.py --file events.jsonl"""
import json
import os
import random
import sys
import time

from confluent_kafka import Producer

producer = Producer({
    "bootstrap.servers": os.environ.get("KAFKA", "localhost:19092"),
    "acks": "${c.acks === 'all' ? 'all' : '1'}",                       # ${c.acks === 'all' ? '모든 복사본이 받아야 “받았다”로 친다' : '앞장선 한 대만 받으면 “받았다”로 친다. 그 한 대가 바로 죽으면 사라진다'}
    "enable.idempotence": ${PY(c.idempotent && c.acks === 'all')},          # ${c.idempotent && c.acks === 'all' ? '답이 안 와서 다시 보내도 브로커가 한 번만 적는다' : '답이 안 와서 다시 보내면 두 번 적힐 수 있다'}
    "partitioner": "murmur2_random",       # 자바 프로듀서와 같은 계산. 안 적으면 파이썬과 자바가 같은 키를 다른 파티션에 넣는다
    "linger.ms": 20,
    "compression.type": "lz4",
})
failed = 0


def told(error, message):
    """보낸 결과. 이것을 안 보면 못 보낸 것을 아무도 모른다"""
    global failed
    if error:
        failed += 1
        print("못 보냄:", error, flush=True)


def send(event):
    key = ${c.key === 'none' ? 'None  # 키가 없으면 아무 파티션으로나 간다. 같은 주문의 순서가 뒤바뀔 수 있다' : c.key === 'order' ? 'f"order-{event[\'order_id\']}"  # 같은 주문은 같은 파티션으로 → 순서가 지켜진다' : 'f"shop-{event[\'shop_id\']}"  # 같은 가게는 같은 파티션으로. 큰 가게가 있으면 한 파티션에 몰린다'}
    while True:
        try:
            producer.produce("orders", key=key, value=json.dumps(event, ensure_ascii=False), on_delivery=told)
            break
        except BufferError:  # 보낼 것이 너무 쌓였다. 조금 비워질 때까지 기다린다
            producer.poll(0.5)
    producer.poll(0)


def sample(seconds):
    """지어낸 주문: 주문 → 결제 → 배송"""
    now, number, line = time.time(), int(time.time()) * 1000, []
    while time.time() < now + seconds or line:
        if time.time() < now + seconds and random.random() < ${(c.rate / 3).toFixed(2)} * 0.05:
            number, at, order = number + 10, time.time(), {"shop_id": random.randint(1, 40), "amount": 1000 * random.randint(5, 50)}
            for step in range(3):
                line.append((at, {"event_id": number + step, "order_id": number, "step": step, "made_at": at, **order}))
                at += random.uniform(0.3, 1.8)
            line.sort(key=lambda x: x[0])
        while line and line[0][0] <= time.time():
            yield line.pop(0)[1]
        time.sleep(0.05)


def replay(path):
    """적어 둔 이벤트를 그때의 간격대로 다시 보낸다"""
    start = time.time()
    with open(path, encoding="utf-8") as f:
        for text in f:
            event = json.loads(text)
            time.sleep(max(0, start + event.pop("at") - time.time()))
            yield event


sent = 0
for event in replay(sys.argv[2]) if sys.argv[1:2] == ["--file"] else sample(int(sys.argv[1]) if sys.argv[1:] else 120):
    send(event)
    sent += 1
left = producer.flush(30)
print(f"{sent}개 보냄, 못 보낸 것 {failed + left}개", flush=True)
sys.exit(1 if failed + left else 0)
`;
export const toConsumer = (c) => {
  const tx = c.sink === 'tx', mode = tx ? 'tx' : c.commit, once = c.sink !== 'append';
  return `"""Kafka에서 주문을 읽어 PostgreSQL에 쌓는다. 여러 개를 켜면 파티션을 나눠 맡는다.

${{ after: '처리한 뒤에 커밋한다. 죽으면 커밋한 곳부터 다시 읽으므로 빠지지 않지만, 겹칠 수 있다' + (once ? ' → 이미 처리한 번호는 건너뛴다' : ''), before: '읽자마자 커밋한다. 겹치지 않지만, 처리하다 죽으면 그 묶음의 나머지가 빠진다', auto: '5초마다 저절로 커밋한다. 처리했는지는 보지 않으므로 빠질 수도, 겹칠 수도 있다', tx: '결과와 “어디까지 읽었나”를 PostgreSQL에 한 거래로 저장한다. 어디서 죽어도 둘은 늘 맞는다' }[mode]}.
"""
import json
import os
import signal
import time

import psycopg2
from confluent_kafka import Consumer, KafkaError, KafkaException${c.bad === 'dlq' ? ', Producer' : ''}${tx ? ', TopicPartition' : ''}

WORK = float(os.environ.get("WORK_MS", "0")) / 1000  # 연습용: 하나 처리하는 데 걸리는 시간
SERVER = os.environ.get("KAFKA", "localhost:19092")
db = psycopg2.connect(os.environ["DATABASE_URL"])
consumer = Consumer({
    "bootstrap.servers": SERVER,
    "group.id": os.environ.get("GROUP", "sales"),
    "auto.offset.reset": "earliest",       # 처음 보는 그룹은 맨 앞부터. latest면 켜기 전에 온 것을 말없이 건너뛴다
    "enable.auto.commit": ${PY(mode === 'auto')},${mode === 'auto' ? '\n    "auto.commit.interval.ms": 5000,' : ''}
    "session.timeout.ms": ${c.session * 1000},         # 이만큼 소식이 없으면 죽은 것으로 보고 파티션을 넘긴다
${c.named ? '    "group.instance.id": os.environ.get("HOSTNAME", "consumer"),  # 이름표. 죽었다 켜진 것을 알아보고 맡던 파티션을 바로 돌려준다. 컨슈머마다 달라야 한다\n' : ''}    "max.poll.interval.ms": 300000,        # 한 묶음을 이 안에 끝내지 못하면 쫓겨난다
})
${c.bad === 'dlq' ? 'dead = Producer({"bootstrap.servers": SERVER, "enable.idempotence": True})\n' : ''}running = True


def stop(*_):
    global running
    running = False


signal.signal(signal.SIGTERM, stop)  # 배포할 때: 하던 묶음을 마치고 커밋한 뒤 나간다
signal.signal(signal.SIGINT, stop)


def handle(cur, event):
${once ? `    cur.execute("INSERT INTO handled (event_id) VALUES (%s) ON CONFLICT DO NOTHING", (event["event_id"],))
    if not cur.rowcount:
        return  # 이미 처리한 것
` : ''}    cur.execute("INSERT INTO order_state AS s (order_id, step) VALUES (%s, %s) ON CONFLICT (order_id) DO UPDATE SET step = EXCLUDED.step, updated_at = now()${c.guard ? ' WHERE s.step < EXCLUDED.step' : ''}", (event["order_id"], event["step"]))
    if event["step"] == 1:
        cur.execute("INSERT INTO sales (event_id, order_id, shop_id, amount, made_at) VALUES (%s, %s, %s, %s, to_timestamp(%s))", (event["event_id"], event["order_id"], event["shop_id"], event["amount"], event["made_at"]))


def read(message):
    event = json.loads(message.value())
    return {k: event[k] for k in ("event_id", "order_id", "shop_id", "amount", "step", "made_at")}  # 빠진 칸이 있으면 여기서 틀린다


def one(message):
    time.sleep(WORK)
${c.bad === 'stop' ? '    event = read(message)  # 읽지 못하면 오류로 죽는다. 다시 켜져도 같은 자리에서 또 죽는다\n' : `    try:
        event = read(message)
    except (ValueError, KeyError, TypeError) as e:
${c.bad === 'dlq' ? `        dead.produce("orders.dlq", key=message.key(), value=message.value(), headers={"why": type(e).__name__, "from": f"{message.partition()}:{message.offset()}"})
        if dead.flush(10):
            raise RuntimeError("따로 모으는 토픽에 넣지 못했어요")  # 넣은 것을 확인하기 전에는 지나가지 않는다
` : ''}        print(f"읽을 수 없음 ({type(e).__name__}): 파티션 {message.partition()}의 {message.offset()}번", flush=True)
        event = None
`}    with db, db.cursor() as cur:  # 메시지 하나가 거래 하나
        if event:
            handle(cur, event)
${tx ? `        cur.execute("INSERT INTO read_upto VALUES (%s, %s, %s) ON CONFLICT (topic, partition_no) DO UPDATE SET next_offset = EXCLUDED.next_offset", (message.topic(), message.partition(), message.offset() + 1))
` : ''}

def assigned(c, parts):
${tx ? `    """Kafka가 아니라 우리 DB에 적어 둔 곳부터 읽는다"""
    with db, db.cursor() as cur:
        cur.execute("SELECT partition_no, next_offset FROM read_upto WHERE topic = 'orders'")
        upto = dict(cur.fetchall())
    for p in parts:
        p.offset = upto.get(p.partition, 0)
    c.assign(parts)
` : ''}    print("맡은 파티션:", sorted(p.partition for p in parts), flush=True)


consumer.subscribe(["orders"], on_assign=assigned)
try:
    while running:
        batch = consumer.consume(${c.batch}, timeout=1.0)  # ${c.batch}개가 차거나 1초가 지나면
        for m in batch:
            if m.error() and m.error().code() != KafkaError._PARTITION_EOF:
                raise KafkaException(m.error())
        batch = [m for m in batch if not m.error()]
        if not batch:
            continue
${mode === 'before' ? '        consumer.commit(asynchronous=False)  # 아직 처리하지 않았는데 “다 읽었다”고 적는다\n' : ''}        for m in batch:
            one(m)
${mode === 'after' ? '        consumer.commit(asynchronous=False)  # 모두 저장한 뒤에\n' : ''}finally:
    db.close()
    consumer.close()
`;
};
export const CRASH = `"""컨슈머 하나를 갑자기 죽인다 (kill -9: 마무리할 틈이 없다).  docker compose exec --index 1 consumer python crash.py"""
import os
from pathlib import Path

for p in Path("/proc").glob("[0-9]*/cmdline"):
    words = p.read_bytes().split(b"\\0")
    if words[0].endswith(b"python") and b"consumer.py" in words:
        print("죽임:", p.parent.name, flush=True)
        os.kill(int(p.parent.name), 9)
`;
export const LAG = `"""얼마나 밀렸나.  python lag.py   (5초마다. ALERT_LAG보다 30초 넘게 밀려 있으면 ALERT_WEBHOOK으로 한 번 알린다)"""
import json
import os
import time
import urllib.request

from confluent_kafka import Consumer, TopicPartition

GROUP, LIMIT = os.environ.get("GROUP", "sales"), int(os.environ.get("ALERT_LAG", "500"))
c = Consumer({"bootstrap.servers": os.environ.get("KAFKA", "localhost:19092"), "group.id": GROUP, "enable.auto.commit": False})


def tell(text):
    """디스코드나 슬랙으로. 주소는 비밀값이라 기록에 남기지 않는다"""
    print(text, flush=True)
    url = os.environ.get("ALERT_WEBHOOK")
    if not url:
        return
    body = {"text": text} if "slack.com" in url else {"content": text, "allowed_mentions": {"parse": []}}
    try:
        urllib.request.urlopen(urllib.request.Request(url, json.dumps(body).encode(), {"Content-Type": "application/json", "User-Agent": "lag-watch/1.0"}), timeout=10)
    except Exception as e:
        print("알림을 보내지 못했어요:", type(e).__name__, flush=True)


since, told = None, False
while True:
    parts = [TopicPartition("orders", p) for p in c.list_topics("orders", 10).topics["orders"].partitions]
    lags = []
    for p in c.committed(parts, 10):
        low, high = c.get_watermark_offsets(p, 10)
        lags.append(high - (p.offset if p.offset >= 0 else low))
    print(time.strftime("%H:%M:%S"), "밀린 것", sum(lags), lags, "!" if sum(lags) > LIMIT else "", flush=True)
    if sum(lags) > LIMIT:  # 잠깐 몰린 것에는 울리지 않는다
        since = since or time.time()
        if not told and time.time() - since >= 30:
            told = True
            tell(f"⚠️ 주문 처리가 밀리고 있어요: {sum(lags)}건 {lags}")
    else:
        if told:
            tell("✅ 주문 처리가 다시 따라잡았어요")
        since, told = None, False
    time.sleep(5)
`;
export const REDRIVE = `"""따로 모은 메시지를 보고, 고쳐서 다시 넣는다.
  python redrive.py          무엇이 쌓였나 보기만
  python redrive.py --send   fix()로 고친 것을 orders에 다시 넣기 (고치지 못한 것은 남는다)"""
import json
import os
import sys

from confluent_kafka import Consumer, Producer, TopicPartition

SERVER, SEND = os.environ.get("KAFKA", "localhost:19092"), "--send" in sys.argv


def fix(event):
    """여기를 고치세요. 고칠 수 없으면 None. 예: 새 앱이 amount를 price라는 이름으로 보냈다"""
    if "amount" not in event and "price" in event:
        event["amount"] = event.pop("price")
    return event if "amount" in event else None


c = Consumer({"bootstrap.servers": SERVER, "group.id": "redrive", "enable.auto.commit": False, "auto.offset.reset": "earliest"})
out = Producer({"bootstrap.servers": SERVER, "enable.idempotence": True, "partitioner": "murmur2_random"})
low, high = c.get_watermark_offsets(TopicPartition("orders.dlq", 0), 10)
at = c.committed([TopicPartition("orders.dlq", 0)], 10)[0].offset
at = max(at, low)
c.assign([TopicPartition("orders.dlq", 0, at)])
sent = left = 0
while at < high and (m := c.poll(10)):
    if m.error():
        raise RuntimeError(m.error())
    at, why = m.offset() + 1, dict(m.headers() or [])
    try:
        event = fix(json.loads(m.value()))
    except ValueError:
        event = None
    print("고침 " if event else "못 고침", why.get("why", b"").decode(), "처음 자리", why.get("from", b"").decode(), m.value()[:200], flush=True)
    if SEND and event:
        out.produce("orders", key=m.key(), value=json.dumps(event, ensure_ascii=False))
        sent += 1
    elif SEND:
        out.produce("orders.dlq", key=m.key(), value=m.value(), headers=m.headers())  # 잃지 않게 뒤에 다시 둔다
        left += 1
if SEND:
    if out.flush(30):
        sys.exit("다 보내지 못했어요. 다시 해 주세요 (이미 간 것은 받는 쪽이 번호로 걸러요)")
    c.commit(offsets=[TopicPartition("orders.dlq", 0, at)], asynchronous=False)
print(f"다시 넣음 {sent}개, 남음 {left}개" if SEND else "보기만 했어요. 넣으려면 --send", flush=True)
c.close()
`;
const README = (c) => `# 주문 실시간 처리 (연습)

    docker compose up -d --build              # Kafka, PostgreSQL, 컨슈머 ${c.consumers}개
    docker compose run --rm producer python producer.py 60     # 60초 동안 주문을 보낸다
    docker compose exec db psql -U postgres shop -c "SELECT COUNT(*), SUM(amount) FROM sales"
${c.sink === 'tx' ? '' : '    docker compose exec consumer python lag.py                 # 얼마나 밀렸나\n'}
망가뜨려 보기: 보내는 동안 다른 창에서

    docker compose exec --index 1 consumer python crash.py

갑자기 죽었다가 저절로 다시 켜집니다. ${c.named ? '이름표가 있어서 맡았던 파티션이 몇 초 만에 이어집니다' : `죽은 것이 확인될 때까지 ${c.session}초쯤 **모든** 컨슈머가 멈췄다가 이어집니다`}.

그리고 겹친 것과 빠진 것을 봅니다.

    SELECT event_id, COUNT(*) FROM sales GROUP BY 1 HAVING COUNT(*) > 1;

${c.sink === 'tx' ? '읽은 곳을 Kafka가 아니라 우리 DB(read_upto)에 적으므로, 밀린 양을 Kafka 쪽 도구로 보면 늘 틀리게 나옵니다. read_upto와 견주세요.\n\n' : ''}## 처음부터 다시 처리하기

계산이 틀렸던 것을 알았을 때, 보관 중인 이벤트로 표를 새로 만듭니다. Kafka를 쓰는 큰 까닭입니다.

    docker compose stop consumer
${c.sink === 'tx' ? '' : `${c.named ? `    sleep ${c.session + 3}      # 이름표가 있으면 꺼도 한동안 자리를 지켜 준다. 비워질 때까지 기다린다\n` : ''}    docker compose exec kafka /opt/kafka/bin/kafka-consumer-groups.sh --bootstrap-server localhost:9092 --group sales --topic orders --reset-offsets --to-earliest --execute\n`}    docker compose exec db psql -U postgres shop -c "TRUNCATE sales, order_state${c.sink === 'append' ? '' : ', handled'}${c.sink === 'tx' ? ', read_upto' : ''}"
    docker compose start consumer
${c.sink === 'tx' ? '' : '\n되감기에서 “inactive” 오류가 나면 표를 비우지 말고, 잠시 뒤 되감기부터 다시 하세요.\n'}
${c.bad === 'dlq' ? '## 따로 모은 메시지\n\n    docker compose run --rm producer python redrive.py           # 보기\n    docker compose run --rm producer python redrive.py --send    # fix()로 고쳐 다시 넣기\n\n쌓이면 알림이 가게 해 두세요. 아무도 안 보는 따로 모으기는 버리기와 같습니다.\n\n' : ''}## 실제 서비스와 다른 점

브로커가 한 대라 그 한 대가 죽으면 끝입니다. 실제로는 3대에 복사본 3개, min.insync.replicas=2로 씁니다. 비밀번호도 연습용입니다.

끄기: \`docker compose --profile send down -v\` (쌓인 자료도 지워집니다)
`;
export function toStreamFiles(input) {
  const c = { ...START, ...input };
  return [{ name: 'compose.yml', text: toCompose(c) }, { name: 'consumer.py', text: toConsumer(c) }, { name: 'producer.py', text: toProducer(c) }, { name: 'tables.sql', text: TABLES(c) }, { name: 'crash.py', text: CRASH }, ...(c.sink === 'tx' ? [] : [{ name: 'lag.py', text: LAG }]), ...(c.bad === 'dlq' ? [{ name: 'redrive.py', text: REDRIVE }] : []), { name: 'Dockerfile', text: 'FROM python:3.12-slim\nWORKDIR /app\nRUN pip install --no-cache-dir confluent-kafka==2.12.1 psycopg2-binary==2.9.11\nCOPY *.py ./\n' }, { name: 'README.md', text: README(c) }];
}
