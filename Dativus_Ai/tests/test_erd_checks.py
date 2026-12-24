"""표 사이를 보는 규칙 (12/25). 실제 설계를 다른 개발자들이 검토하며 짚은 것에서 모았다."""
import pytest

from ai_core import erd
from ai_core import erd_review as er
from ai_core import sql_plan, sql_writer

U = "CREATE TABLE users (user_id BIGINT PRIMARY KEY, name VARCHAR(50) NOT NULL);\n"
O = U + "CREATE TABLE orders (order_id BIGINT PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(user_id));\n"


def whats(sql):
    return [f.what for f in er.review(erd.parse_ddl(sql))]


PAY = "CREATE TABLE payments (id BIGINT PRIMARY KEY, order_id BIGINT NOT NULL REFERENCES orders(order_id), status VARCHAR(10) CHECK (status IN ('APPROVED','FAILED')), paid_at TIMESTAMP);"
RULES = [
    ("외래 키가 하나도", "CREATE TABLE a (id INT PRIMARY KEY); CREATE TABLE b (id INT PRIMARY KEY); CREATE TABLE c (id INT PRIMARY KEY, a_id INT);", O),
    ("가리키는 표가 없", O + "CREATE TABLE x (id INT PRIMARY KEY, admin_id INT); CREATE TABLE y (id INT PRIMARY KEY, admin_id INT);", O + "CREATE TABLE x (id INT PRIMARY KEY, pg_tx_id INT); CREATE TABLE y (id INT PRIMARY KEY, pg_tx_id INT);"),
    ("어느 표의 번호", O + "CREATE TABLE notices (id INT PRIMARY KEY, ref_id INT, type VARCHAR(10));", O + "CREATE TABLE notices (id INT PRIMARY KEY, ref_id INT, ref_type VARCHAR(10));"),
    ("키가 겹치면", O + "CREATE TABLE req (id INT PRIMARY KEY, user_id BIGINT REFERENCES users(user_id), idempotency_key VARCHAR(64) UNIQUE);", O + "CREATE TABLE req (id INT PRIMARY KEY, user_id BIGINT REFERENCES users(user_id), idempotency_key VARCHAR(64), UNIQUE (user_id, idempotency_key));"),
    ("승인이 두 번", O + PAY, O + PAY + " CREATE UNIQUE INDEX one ON payments (CASE WHEN status = 'APPROVED' THEN order_id END);"),
    ("비어 있어도 저장", "CREATE TABLE a (id INT PRIMARY KEY, " + ", ".join(f"c{x} TEXT" for x in "abcdefgh") + ", total_price DECIMAL(9,2));", "CREATE TABLE a (id INT PRIMARY KEY, " + ", ".join(f"c{x} TEXT NOT NULL" for x in "abcdefgh") + ");"),
    ("안 풀릴 수", "CREATE TABLE seats (id INT PRIMARY KEY,\n status VARCHAR(10), -- HOLD / SOLD\n updated_at TIMESTAMP);", "CREATE TABLE seats (id INT PRIMARY KEY,\n status VARCHAR(10), -- HOLD / SOLD\n hold_expires_at TIMESTAMP, updated_at TIMESTAMP);"),
    ("두 번 들어갈", O + "CREATE TABLE waitlist (id INT PRIMARY KEY, user_id BIGINT REFERENCES users(user_id), order_id BIGINT REFERENCES orders(order_id), status INT, seat INT, asked_at TIMESTAMP);",
     O + "CREATE TABLE waitlist (id INT PRIMARY KEY, user_id BIGINT REFERENCES users(user_id), order_id BIGINT REFERENCES orders(order_id), status INT, seat INT, asked_at TIMESTAMP, UNIQUE (user_id, order_id));"),
    ("같은 통화의", U + "CREATE TABLE wallets (id INT PRIMARY KEY, user_id BIGINT REFERENCES users(user_id), currency CHAR(3), balance BIGINT);", U + "CREATE TABLE wallets (user_id BIGINT REFERENCES users(user_id), currency CHAR(3), balance BIGINT, PRIMARY KEY (user_id, currency));"),
    ("서로 다른 trains의", "CREATE TABLE trains (train_id INT PRIMARY KEY); CREATE TABLE runs (run_id INT PRIMARY KEY, train_id INT REFERENCES trains(train_id)); CREATE TABLE seats (seat_id INT PRIMARY KEY, train_id INT REFERENCES trains(train_id)); CREATE TABLE sold (id INT PRIMARY KEY, run_id INT REFERENCES runs(run_id), seat_id INT REFERENCES seats(seat_id));",
     "CREATE TABLE trains (train_id INT PRIMARY KEY); CREATE TABLE runs (run_id INT PRIMARY KEY, train_id INT REFERENCES trains(train_id)); CREATE TABLE seats (seat_id INT PRIMARY KEY, train_id INT REFERENCES trains(train_id)); CREATE TABLE sold (id INT PRIMARY KEY, run_id INT, seat_id INT, train_id INT, FOREIGN KEY (train_id, run_id) REFERENCES runs (train_id, run_id), FOREIGN KEY (train_id, seat_id) REFERENCES seats (train_id, seat_id));"),
    ("시간이 지나면 틀려", "CREATE TABLE Staff (Id INT PRIMARY KEY, DateOfHiring DATE, YearsOfService INT);", "CREATE TABLE Staff (Id INT PRIMARY KEY, DateOfHiring DATE, PageCount INT);"),
    ("앞자리 0이", "CREATE TABLE people (id INT PRIMARY KEY, Phone1 INT);", "CREATE TABLE people (id INT PRIMARY KEY, phone VARCHAR(20), phone_count INT);"),
    ("거의 똑같아요", "CREATE TABLE gate_a (id INT PRIMARY KEY, amount INT, currency TEXT, memo TEXT, card TEXT, request_id TEXT); CREATE TABLE gate_b (id INT PRIMARY KEY, amount INT, currency TEXT, memo TEXT, card TEXT, ref_code TEXT);",
     "CREATE TABLE orders (id INT PRIMARY KEY, amount INT, currency TEXT, memo TEXT, card TEXT); CREATE TABLE orders_history (id INT PRIMARY KEY, amount INT, currency TEXT, memo TEXT, card TEXT);"),
    ("서로 어긋날", "CREATE TABLE m (id INT PRIMARY KEY, IsComplete BIT, CompletionDate DATE);", "CREATE TABLE m (id INT PRIMARY KEY, IsPublic BIT, CompletionDate DATE);"),
    ("바뀌는 값이 기본 키", "CREATE TABLE u (game INT, x INT, y INT, hp INT, PRIMARY KEY (game, x, y));", "CREATE TABLE u (game INT, slot INT, x INT, PRIMARY KEY (game, slot));"),
    ("이름을 바꾸면", "CREATE TABLE accounts (AccountName VARCHAR(50) PRIMARY KEY); CREATE TABLE p (id INT PRIMARY KEY, a VARCHAR(50) REFERENCES accounts(AccountName));", "CREATE TABLE countries (code CHAR(2) PRIMARY KEY); CREATE TABLE p (id INT PRIMARY KEY, c CHAR(2) REFERENCES countries(code));"),
    ("빈 글자로 저장", "CREATE TABLE s (id INT PRIMARY KEY, SupplierName VARCHAR(30) NOT NULL DEFAULT '');", "CREATE TABLE s (id INT PRIMARY KEY, SupplierName VARCHAR(30) NOT NULL);"),
    ("인덱스가 없", O + "CREATE TABLE a (id INT PRIMARY KEY, o BIGINT REFERENCES orders(order_id), u BIGINT REFERENCES users(user_id));", O + "CREATE TABLE a (id INT PRIMARY KEY, o BIGINT REFERENCES orders(order_id), u BIGINT REFERENCES users(user_id)); CREATE INDEX i ON a (o); CREATE INDEX j ON a (u); CREATE INDEX k ON orders (user_id);"),
    ("끝난 것까지", "CREATE TABLE outbox_event (id INT PRIMARY KEY, status TEXT, body TEXT);", "CREATE TABLE outbox_event (id INT PRIMARY KEY, status TEXT, body TEXT); CREATE INDEX i ON outbox_event (id) WHERE status = 'PENDING';"),
    ("인덱스를 또", "CREATE TABLE maps (maps_id INT, PRIMARY KEY (maps_id), INDEX(maps_id)) ENGINE=InnoDB;", "CREATE TABLE maps (maps_id INT, sent_at TIMESTAMP, PRIMARY KEY (maps_id)); CREATE INDEX i ON maps (maps_id) WHERE sent_at IS NULL;"),
    ("어느 나라 시각", "CREATE TABLE a (id SERIAL PRIMARY KEY, created_at TIMESTAMP, updated_at TIMESTAMP);", "CREATE TABLE a (id SERIAL PRIMARY KEY, created_at TIMESTAMPTZ, updated_at TIMESTAMPTZ);"),
    # 처음 보는 설계 15개로 채점한 뒤에 더한 것
    ("금액을 글자로", "CREATE TABLE pay (id INT PRIMARY KEY, amount varchar(255));", "CREATE TABLE pay (id INT PRIMARY KEY, amount BIGINT, payment_method varchar(20));"),
    ("숫자를 글자로", "CREATE TABLE up (id INT PRIMARY KEY, size varchar(200));", "CREATE TABLE up (id INT PRIMARY KEY, size BIGINT, shirt_size_name varchar(5));"),
    ("비밀번호를 그대로", "CREATE TABLE Users('user_id' int(20) NOT NULL, 'password' VARCHAR(255) NOT NULL, PRIMARY KEY ('user_id'));", "CREATE TABLE Users('user_id' int(20) NOT NULL, 'password_hash' VARCHAR(255) NOT NULL, PRIMARY KEY ('user_id'));"),
    ("번호 붙은 칸", "CREATE TABLE g (id INT PRIMARY KEY, FirstTrimester INT, SecondTrimester INT, ThirdTrimester INT);", "CREATE TABLE g (id INT PRIMARY KEY, first_name TEXT, second_name TEXT);"),
]


@pytest.mark.parametrize("what,bad,good", RULES, ids=[r[0] for r in RULES])
def test_rule(what, bad, good):
    assert any(what in w for w in whats(bad)), whats(bad)
    assert not any(what in w for w in whats(good)), whats(good)


def test_two_column_foreign_key_is_read():
    """12/25: 제자리 최신 설계에서 (train_id, seat_id)를 묶은 외래 키를 못 읽고 '외래 키가 없다'고 했다."""
    sql = "CREATE TABLE seat (seat_id INT PRIMARY KEY, train_id INT); CREATE TABLE inv (id INT PRIMARY KEY, train_id INT, seat_id INT);\nALTER TABLE inv ADD CONSTRAINT f FOREIGN KEY (train_id, seat_id) REFERENCES seat (train_id, seat_id);"
    assert [(r["column"], r["to"], r["guess"]) for r in erd.parse_ddl(sql)["relations"]] == [("seat_id", "seat", False)]


def test_many_tables_are_all_read_and_summarised():
    sql = U + "".join(f"CREATE TABLE t{i} (id INT PRIMARY KEY, user_id BIGINT REFERENCES users(user_id));\n" for i in range(60))
    e = erd.parse_ddl(sql)
    assert len(e["tables"]) == 61
    a = erd.answer(e, True)
    assert "**users** 60곳" in a and "t59" not in a and len(a) < 600
    many = erd.parse_ddl("".join(f"CREATE TABLE t{i} (id INT);" for i in range(erd.MAX_TABLES + 3)))
    assert "나머지 3개" in erd.answer(many, True)


def test_partitions_are_one_table():
    sql = "CREATE TABLE pay (id INT, at DATE) PARTITION BY RANGE (at); CREATE TABLE pay_01 (id INT, at DATE); ALTER TABLE ONLY pay ATTACH PARTITION pay_01 FOR VALUES FROM ('2026-01-01') TO ('2026-02-01');"
    assert [t["name"] for t in erd.parse_ddl(sql)["tables"]] == ["pay"]


def test_many_status_columns_are_said_once():
    w = whats("".join(f"CREATE TABLE t{i} (id INT PRIMARY KEY, status VARCHAR(10), updated_at TIMESTAMP);" for i in range(8)))
    assert sum("상태 칸" in x for x in w) == 1


def test_sql_planner_works_around_a_table_without_a_key():
    db = sql_plan.read(O + "CREATE TABLE seat_inventory (run INT, seat INT, order_id BIGINT REFERENCES orders(order_id));")
    assert db and db.keys["seat_inventory"] == "" and db.links[("orders", "user_id")] == "users"
    plan = {"무엇별": "users", "1. 주문 수": "orders", "기간칸": "없음", "조건": []}
    assert "COUNT(o.order_id)" in sql_plan.build("회원별 주문 수 구하는 SQL 짜줘", db, "aggregate", plan, None)


def test_forgetting_to_split_is_noticed():
    ddl = O
    assert any("GROUP BY" in g for g in sql_writer.gaps("회원별 주문 수 구하는 SQL 짜줘", "SELECT COUNT(o.order_id) FROM orders o", ddl, None))


def test_fixes_name_columns_that_exist():
    f = {x.what[:6]: x.fix for x in er.review(erd.parse_ddl(O + "CREATE TABLE s (run INT, seat INT, UNIQUE (run, seat)); CREATE TABLE m (id INT PRIMARY KEY, order_id BIGINT);"))}
    assert f["기본 키가 "].startswith("ALTER TABLE s ADD PRIMARY KEY (run, seat)")
    assert any("REFERENCES orders(order_id)" in x for x in f.values())
