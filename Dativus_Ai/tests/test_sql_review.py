"""SQL 봐주기: 규칙마다 걸려야 할 SQL과, 비슷하지만 멀쩡한 SQL."""
import pytest

from ai_core import sql_review as sr

DDL = """CREATE TABLE users (id BIGINT PRIMARY KEY, name VARCHAR(50), phone VARCHAR(20), created_at TIMESTAMP);
CREATE TABLE orders (id BIGINT PRIMARY KEY, user_id BIGINT REFERENCES users(id), total DECIMAL(12,2), status VARCHAR(20), created_at TIMESTAMP, order_day DATE);
CREATE TABLE order_items (id BIGINT PRIMARY KEY, order_id BIGINT REFERENCES orders(id), qty INT, price DECIMAL(12,2));
CREATE TABLE payments (id BIGINT PRIMARY KEY, order_id BIGINT UNIQUE REFERENCES orders(id), amount DECIMAL(12,2));
"""

RULES = [
    ("모든 행이 지워", "DELETE FROM orders", "DELETE FROM orders WHERE id = 3"),
    ("모든 행이 바뀌", "UPDATE orders SET status = 'x'", "UPDATE orders SET status = 'x' WHERE id = 1"),
    ("NULL은 `=`로", "SELECT id FROM users WHERE phone = NULL", "SELECT id FROM users WHERE phone IS NULL"),
    ("NULL이 하나라도", "SELECT id FROM users WHERE id NOT IN (SELECT user_id FROM orders)", "SELECT id FROM users WHERE id NOT IN (SELECT user_id FROM orders WHERE user_id IS NOT NULL)"),
    ("AND와 OR가", "SELECT id FROM orders WHERE user_id = 1 AND status = 'a' OR status = 'b'", "SELECT id FROM orders WHERE user_id = 1 AND (status = 'a' OR status = 'b')"),
    ("`%`로 시작", "SELECT id FROM users WHERE name LIKE '%kim%'", "SELECT id FROM users WHERE name LIKE 'kim%'"),
    ("LAST_VALUE", "SELECT id, LAST_VALUE(total) OVER (PARTITION BY user_id ORDER BY id) FROM orders", "SELECT id, LAST_VALUE(total) OVER (PARTITION BY user_id ORDER BY id ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING) FROM orders"),
    ("순서를 안 정한 번호", "SELECT id, ROW_NUMBER() OVER (PARTITION BY user_id) FROM orders", "SELECT id, ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY id DESC) FROM orders"),
    ("소수점이 버려", "SELECT COUNT(phone) / COUNT(*) FROM users", "SELECT COUNT(phone) * 1.0 / COUNT(*) FROM users"),
    ("0으로 나누는", "SELECT SUM(price) / SUM(qty) FROM order_items", "SELECT SUM(price) / NULLIF(SUM(qty), 0) FROM order_items"),
    ("조인해서 합계가", "SELECT SUM(o.total) FROM orders o JOIN order_items i ON i.order_id = o.id", "SELECT SUM(i.qty * i.price) FROM orders o JOIN order_items i ON i.order_id = o.id"),
    ("조인해서 합계가", "SELECT SUM(i.price) FROM orders o JOIN order_items i ON i.order_id = o.id JOIN refunds r ON r.order_id = o.id", "SELECT SUM(o.total) FROM orders o JOIN users u ON u.id = o.user_id"),
    ("조인해서 개수가", "SELECT COUNT(o.id) FROM orders o JOIN order_items i ON i.order_id = o.id", "SELECT COUNT(DISTINCT o.id) FROM orders o JOIN order_items i ON i.order_id = o.id"),
    ("금액이 같은 두 건", "SELECT SUM(DISTINCT total) FROM orders", "SELECT SUM(total) FROM orders"),
    ("짝이 없는 행이 사라", "SELECT u.id FROM users u LEFT JOIN orders o ON o.user_id = u.id WHERE o.status = 'paid'", "SELECT u.id FROM users u LEFT JOIN orders o ON o.user_id = u.id AND o.status = 'paid' WHERE u.name = 'a'"),
    ("1로 세어져요", "SELECT u.id, COUNT(*) FROM users u LEFT JOIN orders o ON o.user_id = u.id GROUP BY u.id", "SELECT u.id, COUNT(o.id) FROM users u LEFT JOIN orders o ON o.user_id = u.id GROUP BY u.id"),
    ("잇는 조건이 없", "SELECT u.id FROM users u, orders o WHERE o.status = 'a'", "SELECT u.id FROM users u, orders o WHERE o.user_id = u.id"),
    ("DISTINCT로 지우고", "SELECT DISTINCT u.name FROM users u JOIN orders o ON o.user_id = u.id", "SELECT DISTINCT o.status FROM orders o JOIN users u ON u.id = o.user_id"),
    ("마지막 날의", "SELECT id FROM orders WHERE created_at BETWEEN '2026-12-01' AND '2026-12-31'", "SELECT id FROM orders WHERE order_day BETWEEN '2026-12-01' AND '2026-12-31'"),
    ("마지막 날의", "SELECT id FROM orders WHERE created_at <= '2026-12-31'", "SELECT id FROM orders WHERE created_at < '2027-01-01'"),
    ("0시 정각", "SELECT id FROM orders WHERE created_at = '2026-12-31'", "SELECT id FROM orders WHERE order_day = '2026-12-31'"),
    ("글자 칸을 숫자와", "SELECT id FROM users WHERE phone = 1012345678", "SELECT id FROM users WHERE phone = '01012345678'"),
    ("함수로 감싸서", "SELECT id FROM orders WHERE DATE(created_at) = '2026-12-01'", "SELECT id FROM orders WHERE created_at >= DATE('2026-12-01')"),
    ("묶지 않고 꺼내요", "SELECT user_id, status, SUM(total) FROM orders GROUP BY user_id", "SELECT user_id, status, SUM(total) FROM orders GROUP BY user_id, status"),
    ("묶은 다음에 걸러요", "SELECT user_id, SUM(total) FROM orders GROUP BY user_id HAVING user_id > 10", "SELECT user_id, SUM(total) AS s FROM orders GROUP BY user_id HAVING s > 10"),
    ("행마다 안쪽 조회", "SELECT u.id, (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id) FROM users u", "SELECT u.id, (SELECT MAX(id) FROM orders) FROM users u"),
    ("정렬하기 전에", "SELECT id FROM orders WHERE ROWNUM <= 10 ORDER BY id DESC", "SELECT id FROM (SELECT id FROM orders ORDER BY id DESC) WHERE ROWNUM <= 10"),
    ("순서를 안 정하고", "SELECT id FROM orders LIMIT 10", "SELECT id FROM orders ORDER BY id LIMIT 10"),
    ("뒤쪽 페이지", "SELECT id FROM orders ORDER BY id LIMIT 10 OFFSET 50000", "SELECT id FROM orders ORDER BY id LIMIT 10 OFFSET 20"),
    ("모든 칸을", "SELECT * FROM orders WHERE id = 1", "SELECT u.id FROM users u WHERE EXISTS (SELECT * FROM orders o WHERE o.user_id = u.id)"),
    ("UNION은 중복", "SELECT id FROM users UNION SELECT user_id FROM orders", "SELECT id FROM users UNION ALL SELECT user_id FROM orders"),
    ("0 아래로", "UPDATE products SET stock = stock - 1 WHERE id = ?", "UPDATE products SET stock = stock - 1 WHERE id = ? AND stock >= 1"),
    ("계산한 값으로 덮어", "UPDATE products SET stock = ? WHERE id = ?", "UPDATE products SET stock = stock + ? WHERE id = ?"),
    # 아래 셋은 12/24 성능 시험에서 놓친 것
    ("계산한 값으로 덮어", "UPDATE stations SET bikes_available = ? WHERE id = ?", "UPDATE bikes SET is_available = ? WHERE id = ?"),
    ("마지막 하루가", "SELECT id FROM orders WHERE created_at >= '2026-12-01' AND created_at < '2026-12-31'", "SELECT id FROM orders WHERE created_at >= '2026-12-01' AND created_at < '2027-01-01'"),
    ("이름이 같은 사람", "SELECT u.name, COUNT(o.id) FROM users u JOIN orders o ON o.user_id = u.id GROUP BY u.name", "SELECT u.name, COUNT(o.id) FROM users u JOIN orders o ON o.user_id = u.id GROUP BY u.id, u.name"),
    ("넣을 칸 이름", "INSERT INTO users VALUES (1, 'a', 'b', NOW())", "INSERT INTO users (id, name) VALUES (1, 'a')"),
    ("두 번 돌리면", "INSERT INTO daily (d, s) SELECT order_day, SUM(total) FROM orders GROUP BY order_day", "DELETE FROM daily WHERE d = :d; INSERT INTO daily (d, s) SELECT order_day, SUM(total) FROM orders WHERE order_day = :d GROUP BY order_day"),
    ("SQL 글자에 바로", "SELECT id FROM users WHERE name = '${name}'", "SELECT id FROM users WHERE name = #{name}"),
]


def whats(sql, *context):
    return [f.what for f in sr.review(sql, *context)]


@pytest.mark.parametrize("what,bad,good", RULES, ids=[f"{i}-{r[0]}" for i, r in enumerate(RULES)])
def test_rule(what, bad, good):
    assert any(what in w for w in whats(bad, DDL)), whats(bad, DDL)
    assert not any(what in w for w in whats(good, DDL)), whats(good, DDL)


@pytest.mark.parametrize("sql", [
    "SELECT u.id, u.name, SUM(o.total) AS s FROM users u JOIN orders o ON o.user_id = u.id GROUP BY u.id, u.name ORDER BY s DESC LIMIT 10",
    "SELECT SUM(o.total) FROM orders o JOIN payments p ON p.order_id = o.id",      # 결제는 주문당 하나 (UNIQUE)
    "SELECT o.id, x.s FROM orders o JOIN (SELECT order_id, SUM(price) AS s FROM order_items GROUP BY order_id) x ON x.order_id = o.id",
    "SELECT SUM(o.total), SUM(x.s) FROM orders o JOIN (SELECT order_id, SUM(price) AS s FROM order_items GROUP BY order_id) x ON x.order_id = o.id",
    "WITH r AS (SELECT id, user_id, ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY created_at DESC, id DESC) AS rn FROM orders) SELECT id, user_id FROM r WHERE rn = 1",
    "SELECT u.id FROM users u LEFT JOIN orders o ON o.user_id = u.id WHERE o.id IS NULL",
    "SELECT u.id, COALESCE(SUM(o.total), 0) FROM users u LEFT JOIN orders o ON o.user_id = u.id GROUP BY u.id",
    "SELECT order_day, COUNT(*) FROM orders WHERE order_day >= '2026-12-01' GROUP BY 1 ORDER BY 1",
    "INSERT INTO daily (d, s) SELECT order_day, SUM(total) FROM orders GROUP BY order_day ON CONFLICT (d) DO UPDATE SET s = EXCLUDED.s",
    "SELECT DATE_TRUNC('month', created_at) AS m, SUM(total) FROM orders GROUP BY DATE_TRUNC('month', created_at)",
    "SELECT id FROM orders WHERE created_at >= NOW() - INTERVAL '7 days'",
    # 아래는 12/24 실제 프로젝트의 SQL에서 잘못 짚었던 모양
    "SELECT u.name, (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id) FROM users u WHERE u.id = ?",
    "WITH r AS (SELECT total, ROW_NUMBER() OVER (ORDER BY total DESC) AS rk FROM orders) SELECT SUM(total) FILTER (WHERE rk <= 10) FROM r",
    "INSERT INTO orders (id, user_id) SELECT ?, ? FROM dual",
    "SELECT id FROM orders WHERE status = 'wait' LIMIT 10 FOR UPDATE SKIP LOCKED",
])
def test_good_sql_is_left_alone(sql):
    assert whats(sql, DDL) == []


def test_table_name_is_not_a_value():
    assert whats("SELECT COUNT(id) FROM app.{t}") == ["테이블·칸 이름을 글자로 끼워 넣어요"]
    assert whats("SELECT {COLS} FROM users WHERE id = %s") == ["테이블·칸 이름을 글자로 끼워 넣어요"]
    assert "값을 SQL 글자에 바로 끼워 넣어요" in whats("SELECT id FROM users WHERE name LIKE '%{word}%'")


def test_java_format_marks_are_read():
    assert whats("SELECT id FROM orders WHERE id = :1 ORDER BY id FETCH FIRST %d ROWS ONLY") == []


def test_fix_keeps_every_day():
    f = sr.review("SELECT id FROM orders WHERE created_at BETWEEN '2026-12-01' AND '2026-12-31'")[0]
    assert f.fix == "created_at >= '2026-12-01' AND created_at < '2027-01-01'"


def test_day_function_becomes_a_range():
    f = next(f for f in sr.review("SELECT id FROM orders WHERE DATE(created_at) BETWEEN '2026-12-01' AND '2026-12-31'") if "함수" in f.what)
    assert f.fix == "created_at >= '2026-12-01' AND created_at < '2027-01-01'"


def test_later_join_undoes_left_join():
    sql = "SELECT u.id, i.qty FROM users u LEFT JOIN orders o ON o.user_id = u.id {} JOIN order_items i ON i.order_id = o.id"
    assert "LEFT JOIN인데 짝이 없는 행이 사라져요" in whats(sql.format(""), DDL)
    assert whats(sql.format("LEFT"), DDL) == []


def test_needless_join_is_dropped():
    f = sr.review("SELECT SUM(o.total) FROM orders o JOIN order_items i ON i.order_id = o.id", DDL)[0]
    assert "JOIN을 빼면" in f.fix


def test_schema_comes_from_the_conversation():
    q = "이 쿼리 맞아? SELECT SUM(o.total) FROM orders o JOIN order_items i ON i.order_id = o.id"
    assert "짐작" in sr.answer(q) and "짐작" not in sr.answer(q, DDL)


@pytest.mark.parametrize("q", [
    "이 SQL 왜 느려? SELECT * FROM orders WHERE DATE(created_at) = '2026-12-01'",
    "SELECT * FROM orders WHERE id = 1 이거 괜찮아?",
    "SELECT name AS 이름 FROM users ORDER BY 이름\n합계가 두 배로 나와 왜 그래?",
    "```sql\nSELECT id FROM users\n```\n봐줘",
    "SELECT id FROM users;",
    DDL + "SELECT id FROM users WHERE phone = 1; 이 조회 문제 없을까?",
    "DELETE FROM users 검토해줘",
])
def test_asks_for_review(q):
    assert sr.is_sql(q)


@pytest.mark.parametrize("q", [
    "이 SQL 설명해줘 SELECT id FROM users", "SELECT id FROM users 이거 에러 나", "사용자별 마지막 주문 1건만 뽑는 쿼리 짜줘", "SQL에서 SELECT랑 FROM은 무슨 순서야?",
    DDL + "이 설계 봐줘", DDL + "SELECT 1 FROM users; ERD 그려줘", "SQL 조인이 느린데 인덱스를 어떻게 걸어야 해?", "please select a book from the list, 이거 봐줘", "update the readme and set it up 봐줘",
    'def f():\n    cur.execute("SELECT id FROM users WHERE id = 1")\n이 코드 봐줘',
])
def test_not_a_review(q):
    assert not sr.is_sql(q)


def test_talk_is_cut_from_sql():
    assert sr.split("SELECT id FROM users u WHERE u.name = '봐줘' 이거 느려?")[0] == "SELECT id FROM users u WHERE u.name = '봐줘'"
    assert sr.split("SELECT name AS 이름 FROM users")[0].endswith("FROM users")


def test_answer_says_what_it_cannot_know():
    a = sr.answer("이거 왜 느려? SELECT id FROM orders WHERE user_id = 3")
    assert "EXPLAIN" in a and "보이지 않아요" in a
