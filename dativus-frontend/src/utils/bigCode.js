// 큰 데이터 연습장의 설정 → 진짜로 도는 ClickHouse·Spark 꾸러미, 내 ERD의 표를 ClickHouse로 옮기는 SQL (순수 함수)
import { baseOf, choices, isInt, isNum, keysOf, readForGym } from './gymErd.js';
import { CLICK, KEY_SQL, QUERIES } from './clickSim.js';
import { ADD, NOT_ADD, calls, look, snake, typeIn } from './mart.js';
import { JOB } from './sparkSim.js';

const PART = { month: 'PARTITION BY toYYYYMM(ts)\n', day: 'PARTITION BY toDate(ts)\n', user: 'PARTITION BY user_id % 16\n', '': '' };
export const clickTable = (c) => `CREATE TABLE events (
    event_id UInt64,
    ts       DateTime('Asia/Seoul'),            -- 시간대를 안 적으면 하루가 아침 9시에 바뀐다
    user_id  UInt32,
    event    LowCardinality(String),            -- 종류가 적은 글자는 번호로 바꿔 담는다
    country  LowCardinality(String),
    page     UInt16,
    price    UInt32${c.skip ? `,\n    INDEX find_${c.skip} ${c.skip} TYPE bloom_filter GRANULARITY 1  -- 묶음마다 “이 값은 없음”을 알려 준다` : ''}
) ENGINE = MergeTree
${PART[c.by]}ORDER BY ${c.order.length ? `(${c.order.map(k => KEY_SQL[k] || k).join(', ')})` : 'tuple()'}                -- 저장하는 순서이자 색인
SETTINGS min_bytes_for_wide_part = 0;   -- 작은 표도 칸마다 파일을 따로 둔다 (칸의 크기를 보려고. 실제로는 안 적어도 된다)
${c.sum ? `
-- 날짜·나라·종류별로 미리 더해 둔 표. events에 넣을 때마다 저절로 더해진다
CREATE TABLE events_daily (d Date, country LowCardinality(String), event LowCardinality(String), n UInt64, price UInt64)
ENGINE = SummingMergeTree ORDER BY (d, country, event);
CREATE MATERIALIZED VIEW events_to_daily TO events_daily AS
SELECT toDate(ts) AS d, country, event, count() AS n, sum(price) AS price FROM events GROUP BY d, country, event;
` : ''}`;
const FILL = `-- 지어낸 100만 줄. 뒤의 사용자는 드물고 앞의 사용자는 잦다
INSERT INTO events
SELECT number * 7919 + rand(1) % 1000, toDateTime('2026-09-27 00:00:00', 'Asia/Seoul') + intDiv(number * 7776, 1000), 1 + toUInt32(50000 * pow(rand(2) / 4294967296, 2)),
       multiIf(rand(3) % 1000 < 850, 'view', rand(3) % 1000 < 950, 'cart', rand(3) % 1000 < 995, 'pay', 'refund') AS e,
       ['KR', 'KR', 'KR', 'KR', 'KR', 'US', 'US', 'JP', 'DE', 'FR'][1 + cityHash64(user_id) % 10], 1 + toUInt16(499 * pow(rand(5) / 4294967296, 3)), if(e IN ('pay', 'refund'), 1000 * (1 + rand(6) % 90), 0)
FROM (SELECT number, 1 + toUInt32(50000 * pow(rand(2) / 4294967296, 2)) AS user_id FROM numbers(1000000));
`;
const CLICK_README = (c) => `# ClickHouse 저장 순서 연습

    docker compose up -d
    docker compose exec clickhouse clickhouse-client --queries-file /work/fill.sql
    docker compose exec clickhouse clickhouse-client --queries-file /work/look.sql

look.sql은 질문마다 EXPLAIN indexes = 1 을 붙여, 묶음(그래뉼) 몇 개를 읽는지 보여 줍니다.
“Granules: 3/123”이면 123묶음 가운데 3묶음만 읽는다는 뜻입니다. 이 숫자가 작을수록 빠르고 쌉니다.

순서를 바꿔 보려면 table.sql의 ORDER BY를 고친 뒤 \`docker compose down -v\`로 지우고 다시 켜세요.
이미 쌓인 표의 ORDER BY는 고칠 수 없습니다. 새 표를 만들어 옮겨야 합니다. 그래서 처음에 정하는 것이 중요합니다.
${c.sum ? '\n미리 더해 둔 표(events_daily)를 볼 때도 sum()으로 묶으세요. 합쳐지기 전의 조각이 여러 줄로 남아 있을 수 있습니다.\n' : ''}
비밀번호 없이 이 컴퓨터 안에서만 열립니다. 실제로 쓸 때는 계정과 비밀번호를 꼭 만드세요.
`;
export function toClickFiles(input) {
  const c = { ...CLICK, ...input };
  return [{ name: 'table.sql', text: clickTable(c) }, { name: 'fill.sql', text: FILL }, { name: 'look.sql', text: `${QUERIES.map(q => `SELECT '${q.title}' AS "질문";\nEXPLAIN indexes = 1 ${(c.sum && q.id === 'yesterday' ? "SELECT event, sum(n) FROM events_daily WHERE d = '2026-12-25' GROUP BY event" : c.sum && q.id === 'sales' ? "SELECT d, sum(price) FROM events_daily WHERE country = 'KR' AND event = 'pay' AND d >= '2026-11-26' GROUP BY d ORDER BY d" : q.sql).replace('{id}', '(SELECT any(event_id) FROM events)')};`).join('\n\n')}\n\nSELECT name AS "칸", formatReadableSize(data_compressed_bytes) AS "눌린 크기", round(data_uncompressed_bytes / data_compressed_bytes, 1) AS "몇 배" FROM system.columns WHERE database = currentDatabase() AND table = 'events' ORDER BY data_compressed_bytes DESC;\n` },
    { name: 'compose.yml', text: `services:\n  clickhouse:\n    image: clickhouse/clickhouse-server:25.8\n    environment: { CLICKHOUSE_SKIP_USER_SETUP: "1", TZ: Asia/Seoul }   # 연습용이라 비밀번호가 없다. 밖으로 열지 마세요\n    ports: ["127.0.0.1:18123:8123"]\n    volumes: [".:/work:ro", "./table.sql:/docker-entrypoint-initdb.d/table.sql:ro"]\n    ulimits: { nofile: 262144 }\n` }, { name: 'README.md', text: CLICK_README(c) }];
}

/** Spark 일: 주문을 회원과 이어 날짜별로 저장한다 */
const GROUP = (j) => `
${j.what === 'list' ? `# 회원마다 주문을 모두 모아 시간 순서로 늘어놓는다. 한 회원의 것이 한 조각에 다 들어간다
# 비회원(0번)처럼 끝없이 많은 키는 빼거나 따로 처리하세요. 개수나 합계면 되는지 먼저 보세요
result = (orders.where("user_id <> 0").groupBy("user_id")
          .agg(F.count("*").alias("n"), F.sort_array(F.collect_list(F.struct("ordered_at", "order_id", "amount"))).alias("orders")))` : `# 읽는 쪽에서 먼저 더해 줄인 뒤 보낸다. 비회원(0번)이 많아도 몰리지 않는다
result = orders.groupBy("user_id").agg(F.count("*").alias("n"), F.sum("amount").alias("amount"), F.max("ordered_at").alias("last_at"))`}

result.withColumn("month", F.lit(month)).write.mode("overwrite").partitionBy("month").parquet("/data/user_months")

before = orders${j.what === 'list' ? '.where("user_id <> 0")' : ''}.count()
after = spark.read.parquet("/data/user_months").where(F.col("month") == month).agg(F.sum("n")).first()[0] or 0
print(f"읽은 주문 {before:,}줄, 결과에 든 주문 {after:,}줄")
if before != after:
    sys.exit("줄 수가 달라요")
`;
export function toSparkFiles(input) {
  const j = { ...JOB, ...input }, group = j.what !== 'join', wide = j.join === 'broadcast', salted = !wide && j.salt > 1;
  return [{ name: 'job.py', text: `"""${group ? '주문을 회원마다 모은다' : '주문을 회원 표와 이어 날짜별 폴더에 저장한다'}.  spark-submit job.py <처리할 달> (예: 2026-12)"""
import sys

from pyspark.sql import SparkSession, functions as F

spark = (SparkSession.builder.appName("orders_with_users")
         .config("spark.sql.shuffle.partitions", ${j.shuffle})             # 셔플 뒤의 조각 수. 조각 하나가 100~200MB쯤 되게
         .config("spark.sql.adaptive.enabled", "${j.aqe}")            # ${j.aqe ? '작은 조각은 합치고, 이을 때 큰 조각은 쪼갠다' : '꺼져 있다. 큰 조각을 알아서 쪼개지 않는다'}
         .config("spark.sql.sources.partitionOverwriteMode", "dynamic")  # 이번에 쓰는 날짜의 폴더만 바꾼다. 안 적으면 다른 날짜까지 지워진다
         .config("spark.sql.session.timeZone", "Asia/Seoul")
         .getOrCreate())

month = sys.argv[1]
orders = (spark.read.schema("order_id BIGINT, user_id BIGINT, amount INT, ordered_at TIMESTAMP, memo STRING").parquet("/data/orders")
          .where(F.date_format("ordered_at", "yyyy-MM") == month)
          .withColumn("day", F.to_date("ordered_at")))
${group ? GROUP(j) : `users = spark.read.parquet("/data/users").select("user_id", "city", "grade")

${salted ? `# 한 회원에 몰린 줄을 ${j.salt}조각으로 흩는다. 회원 표는 그만큼 복사해야 짝이 맞는다
orders = orders.withColumn("salt", F.pmod(F.col("order_id"), F.lit(${j.salt})).cast("int"))
users = users.withColumn("salt", F.explode(F.sequence(F.lit(0), F.lit(${j.salt - 1}))))
joined = orders.join(users, ["user_id", "salt"], "left").drop("salt")` : `joined = orders.join(${wide ? 'F.broadcast(users)' : 'users'}, "user_id", "left")  # ${wide ? '작은 표를 모든 일꾼에게 나눠 준다. 큰 표는 움직이지 않는다' : '회원이 없는 주문도 남긴다. inner로 하면 말없이 사라진다'}`}

${j.write === 'day' ? `# 같은 날짜끼리 모은 뒤 저장한다. 날짜마다 파일이 하나씩만 생긴다
(joined.repartition("day")` : `# 조각마다 날짜마다 파일이 생긴다. 많으면 repartition("day")를 먼저 하세요
(joined`}
 .write.mode("overwrite").partitionBy("day").parquet("/data/orders_with_users"))

before, after = orders.count(), spark.read.parquet("/data/orders_with_users").where(F.date_format("day", "yyyy-MM") == month).count()
print(f"읽은 주문 {before:,}줄, 저장한 주문 {after:,}줄")
if before != after:
    sys.exit("줄 수가 달라요. 회원 표에 같은 회원이 두 번 있으면 늘어납니다")
`}` }, { name: 'make_data.py', text: `"""지어낸 주문과 회원.  spark-submit make_data.py [줄 수]"""
import sys

from pyspark.sql import SparkSession, functions as F

n = int(sys.argv[1]) if sys.argv[1:] else 2_000_000
spark = SparkSession.builder.config("spark.sql.session.timeZone", "Asia/Seoul").getOrCreate()
(spark.range(n, numPartitions=${Math.min(200, j.files)})
 .select(F.col("id").alias("order_id"),
         F.expr("CASE WHEN rand(1) < ${j.hot} THEN 0 ELSE 1 + CAST(200000 * pow(rand(2), 2) AS BIGINT) END").alias("user_id"),  # 0은 비회원
         F.expr("CAST(1000 * (1 + rand(3) * 90) AS INT)").alias("amount"),
         F.expr("timestamp_seconds(1790434800 + CAST(rand(4) * 7776000 AS BIGINT))").alias("ordered_at"),
         F.sha2(F.col("id").cast("string"), 256).alias("memo"))
 .write.mode("overwrite").parquet("/data/orders"))
(spark.range(200001).select(F.col("id").alias("user_id"), F.expr("element_at(array('서울', '부산', '대구', '인천'), 1 + CAST(id % 4 AS INT))").alias("city"), F.expr("CASE WHEN id % 10 = 0 THEN 'VIP' ELSE 'BASIC' END").alias("grade"))
 .coalesce(1).write.mode("overwrite").parquet("/data/users"))
print(f"주문 {n:,}줄, 회원 200,001줄")
` }, { name: 'run.sh', text: `#!/bin/sh
# 이 컴퓨터 한 대에서 돌린다. 끝난 뒤에도 /data에 결과가 남는다
set -e
mkdir -p data && chmod 777 data
spark() { docker run --rm -p 127.0.0.1:4040:4040 -v "$PWD":/work:ro -v "$PWD/data":/data apache/spark:4.0.1-python3 /opt/spark/bin/spark-submit --master 'local[4]' --driver-memory 2g --conf spark.ui.showConsoleProgress=false "$@" 2>&1 | grep -vE ' (INFO|WARN) |^WARNING|^Using Spark'; }
[ -d data/orders ] || spark /work/make_data.py 2000000
spark /work/job.py "\${1:-2026-12}"
echo "저장된 파일 $(find data/${group ? 'user_months' : 'orders_with_users'} -name '*.parquet' | wc -l)개"
` }, { name: 'README.md', text: `# Spark로 ${group ? '회원마다 모으기' : '주문과 회원 잇기'}\n\n    sh run.sh 2026-12\n\n도는 동안 http://localhost:4040 을 열면 Spark 화면이 보입니다. Stages에서 “Max”가 “Median”보다 몇 배 크면 한 조각에 몰린 것입니다.\n\n같은 달을 다시 돌려도 그 달의 폴더만 바뀝니다. 겹쳐 쌓이지 않습니다.\n\n연습장의 시간은 주문 1억 줄에 코어 ${j.cores}개일 때의 어림입니다. 여기서는 200만 줄이라 훨씬 빨리 끝납니다. 줄 수는 make_data.py에 적습니다.\n${salted ? '\n소금은 이을 때 AQE가 못 쪼개는 경우에 씁니다. 회원 표가 그만큼 커지니, 먼저 AQE로 되는지 보세요.\n' : ''}` }];
}

/** 내 ERD의 표를 ClickHouse로 옮기기 */
const chType = (type, set, must) => { const t = type.trim(), n = /\((\d+)\s*,\s*(\d+)\)/.exec(t), base = isInt(t) ? (/^(?:SMALL|TINY)/i.test(t) ? 'Int32' : 'Int64') : /^(?:DEC|NUM)/i.test(t) ? `Decimal(${Math.min(38, Number(n?.[1]) || 18)}, ${n ? Math.min(Number(n[2]), Number(n[1]) || 18) : 2})` : isNum(t) ? 'Float64' : /^BOOL/i.test(t) ? 'Bool' : /^TIMESTAMP|^DATETIME/i.test(t) ? "DateTime64(3, 'Asia/Seoul')" : /^DATE\b/i.test(t) ? 'Date32' : /^UUID$/i.test(t) ? 'UUID' : 'String', few = base === 'String' && set?.length; return few ? `LowCardinality(${must ? 'String' : 'Nullable(String)'})` : must ? base : `Nullable(${base})`; };
export function clickTables(ddl) { const doc = readForGym(ddl); return doc.tables.filter(t => look(doc, t).pk && look(doc, t).when).map(t => ({ table: t.name, says: calls(t), n: 3 * Math.min(look(doc, t).ups.length, 3) + 3 * look(doc, t).nums.some(c => ADD.test(snake(c.name)) && !NOT_ADD.test(snake(c.name))) + 3 * /order|sale|payment|event|log|주문|결제|기록/i.test(t.name) })).sort((a, b) => b.n - a.n || a.table.localeCompare(b.table)); }
/** changes: 줄이 나중에 바뀌나 (상태, 취소) → ReplacingMergeTree */
export function clickOwn(ddl, table, changes = true) {
  const doc = readForGym(ddl), t = doc.tables.find(x => x.name === table), l = t && look(doc, t); if (!l?.pk || !l.when) return null;
  const cols = t.columns.map(x => x.col), at = l.when, ver = cols.find(c => /^(?:updated|modified)/i.test(snake(c.name)) && /^(?:TIMESTAMP|DATETIME)/i.test(typeIn(doc, c))), q = (c) => `\`${c.name.replaceAll('`', '')}\``, links = keysOf(doc, t).filter(k => k.cols.length === 1 && k.to !== t && k.cols[0] !== l.pk), set = (c) => choices(doc, t, c, true) || (/(?:^|_)(?:status|state|type|kind|category|country|method|channel|grade)$/.test(snake(c.name)) ? ['?'] : null);
  const must = (c) => !!(c.notnull || c.pk || c === l.pk || c === at), lead = links.find(k => must(k.cols[0]))?.cols[0], key = [`toDate(${q(at)})`, ...(lead ? [q(lead)] : []), q(l.pk)], src = t.tok.text.replaceAll('"', ''), notes = [`-- 순서: 하루를 먼저 모으고${lead ? `, 그 안에서 ${lead.name}끼리 모은다` : ''}. 마지막의 ${l.pk.name}은(는) 줄 하나를 가리킨다`, ...(changes ? [`-- ${l.pk.name}이(가) 같은 줄이 다시 오면 ${ver ? `${ver.name}이(가) 더 새것` : '나중에 넣은 것'}만 남긴다. 합쳐지기 전에는 둘 다 보이므로 볼 때 FINAL을 붙인다`, `-- 순서에 든 칸(${at.name}${lead ? `, ${lead.name}` : ''})이 바뀌는 표라면 다른 줄로 남으니 쓰면 안 된다`] : ['-- 한 번 쌓이면 바뀌지 않는 기록이라고 보았다. 바뀐다면 “나중에 바뀜”을 고르세요'])];
  const type = (c) => chType(baseOf(doc, typeIn(doc, c)), set(c), must(c)), name = `\`${t.name.replaceAll('`', '')}\``;
  return { table: t.name, pk: l.pk.name, at: at.name, lead: lead?.name || '', ver: ver?.name || '', sql: `${notes.join('\n')}
CREATE TABLE ${name} (
${cols.map(c => `    ${q(c)} ${type(c)}`).join(',\n')}
) ENGINE = ${changes ? `ReplacingMergeTree${ver && must(ver) ? `(${q(ver)})` : ''}` : 'MergeTree'}
PARTITION BY toYYYYMM(${q(at)})
ORDER BY (${key.join(', ')});

-- PostgreSQL에서 하루치 옮기기. 비밀번호는 여기 적지 말고 이름 붙인 연결(named collection)에 두세요
${changes ? '-- 같은 날을 다시 옮겨도 합쳐지면서 하나만 남는다' : '-- 같은 날을 다시 옮기면 겹친다. 먼저 지운다'}
${changes ? '' : `ALTER TABLE ${name} DELETE WHERE toDate(${q(at)}) = {day:Date} SETTINGS mutations_sync = 1;\n`}INSERT INTO ${name}
SELECT ${cols.map(q).join(', ')}
FROM postgresql(my_postgres, table = '${src.replaceAll("'", "''")}')
WHERE ${q(at)} >= {day:Date} AND ${q(at)} < {day:Date} + 1;

-- 볼 때: toDate(…) 조건도 함께 적어야 앞의 날짜 색인을 확실히 쓴다
SELECT count() FROM ${name}${changes ? ' FINAL' : ''} WHERE toDate(${q(at)}) = {day:Date};
` };
}
