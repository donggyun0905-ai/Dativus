import sqlite3

import pytest

from ai_core import erd

DDL = """CREATE TABLE IF NOT EXISTS `shop`.`users` (
  id BIGINT AUTO_INCREMENT PRIMARY KEY, -- 회원, 번호
  email VARCHAR(100) NOT NULL UNIQUE COMMENT 'a, b (c) PRIMARY KEY',
  /* 메모 */ balance DECIMAL(10, 2) DEFAULT 0
);
create table orders (
  id bigint, user_id BIGINT NOT NULL,
  coupon_id INT REFERENCES coupons(id) ON DELETE SET NULL,
  status ENUM('a','b'),
  PRIMARY KEY (id), KEY idx (user_id),
  CONSTRAINT fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);
CREATE TABLE "coupons" (id INT PRIMARY KEY, name TEXT);
CREATE TABLE reviews (id INT PRIMARY KEY, order_id INT, writer_id INT, ghost_id INT);
ALTER TABLE reviews ADD CONSTRAINT fk2 FOREIGN KEY (writer_id) REFERENCES users(id);"""


@pytest.mark.parametrize("q", ["쇼핑몰 ERD 만들어줘", "도서관 대출 시스템 erd 그려줘", "블로그 테이블 관계도 그려줘", "예약 앱 DB 설계도 짜줘",
                               "ERD 제작해줘 병원 예약", DDL, DDL + " ERD로 그려줘", "이 SQL ERD로 그려줘 " + DDL])
def test_is_erd(q):
    assert erd.is_erd(q)


@pytest.mark.parametrize("q", ["ERD가 뭐야?", "ERD 그리는 방법 알려줘", "ERD 툴 추천해줘", "표로 보여줘", "이 SQL 왜 오류나? " + DDL,
                               "우리 DB 설계 어때?", "", "계획 짜줘"])
def test_not_erd(q):
    assert not erd.is_erd(q)


def test_parse_ddl():
    e = erd.parse_ddl(DDL)
    t = {x["name"]: {c["name"]: c for c in x["columns"]} for x in e["tables"]}
    assert set(t) == {"users", "orders", "coupons", "reviews"}
    assert list(t["users"]) == ["id", "email", "balance"] and t["users"]["balance"]["type"] == "DECIMAL(10,2)"
    assert t["users"]["id"]["pk"] and not t["users"]["email"]["pk"] and t["orders"]["id"]["pk"]
    rel = {(r["from"], r["column"], r["to"], r["guess"]) for r in e["relations"]}
    assert rel == {("orders", "user_id", "users", False), ("orders", "coupon_id", "coupons", False),
                   ("reviews", "writer_id", "users", False), ("reviews", "order_id", "orders", True)}
    assert "점선" in erd.answer(e, True)


def test_one_line_and_broken_sql():
    one = "CREATE TABLE a (id INT PRIMARY KEY, name TEXT); CREATE TABLE b (id INT, a_id INT, FOREIGN KEY (a_id) REFERENCES a(id))"
    assert len(erd.parse_ddl(one)["relations"]) == 1
    assert erd.parse_ddl("CREATE TABLE a (id INT, name")["tables"][0]["columns"][0]["name"] == "id"
    assert erd.parse_ddl("CREATE TABLE")["tables"] == []
    assert len(erd.parse_ddl("CREATE TABLE t%d (id INT);" * 0 + "".join(f"CREATE TABLE t{i} (id INT);" for i in range(250)))["tables"]) == erd.MAX_TABLES


MODEL = {"tables": [
    {"name": "users", "korean": "회원", "columns": ["email", "id", "is_admin"], "belongs_to": ["orders"]},
    {"name": "orders", "korean": "주문", "columns": ["total_price", "user_id", "status"], "belongs_to": ["users", "nothing"]},
    {"name": "order_items", "korean": "주문 상품", "columns": ["quantity"], "belongs_to": ["orders", "products"]},
    {"name": "products", "korean": "상품", "columns": ["name", "price"], "belongs_to": []},
    {"name": "product", "korean": "겹침", "columns": ["x"], "belongs_to": []}]}


def test_from_model_fixes_mistakes_and_sql_runs():
    e = erd.from_model(MODEL)
    assert [t["name"] for t in e["tables"]] == ["users", "orders", "order_items", "products"]
    for t in e["tables"]:
        names = [c["name"] for c in t["columns"]]
        assert names[0] == "id" and len(names) == len(set(names))
    assert ("orders", "user_id", "users") in {(r["from"], r["column"], r["to"]) for r in e["relations"]}
    assert "order_id" not in [c["name"] for c in e["tables"][0]["columns"]]      # 회원이 주문에 딸렸다는 말은 버린다
    sql = erd.to_sql(e)
    assert sql.index("TABLE users") < sql.index("TABLE orders") < sql.index("TABLE order_items")   # 부모부터
    db = sqlite3.connect(":memory:")
    db.execute("PRAGMA foreign_keys=ON")
    db.executescript(sql)
    assert {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")} == {"users", "orders", "order_items", "products"}
    # 만든 SQL을 다시 읽으면 같은 그림이 나온다
    back = erd.parse_ddl(sql)
    key = lambda x: {(r["from"], r["column"], r["to"]) for r in x["relations"]}
    assert key(back) == key(e) and not any(r["guess"] for r in back["relations"])


def test_bad_model_output():
    for bad in ({}, {"tables": []}, {"tables": [{"name": "a"}]}, {"tables": ["x", None]}, []):
        assert erd.from_model(bad)["tables"] == []


def test_title_and_types():
    assert erd.dashboard({"tables": [], "relations": []}, "쇼핑몰 ERD 만들어줘")["title"] == "쇼핑몰 ERD"
    assert erd.dashboard({"tables": [], "relations": []}, DDL)["title"] == "ERD"
    assert erd.type_of("created_at") == "TIMESTAMP" and erd.type_of("phone_number") == "VARCHAR(50)" and erd.type_of("is_paid") == "BOOLEAN"


def test_editor_opens_the_original_sql():
    """편집 화면은 붙여 넣은 글 그대로(주석·인덱스까지) 연다. 말은 빼고."""
    q = "이 설계 봐줘\n-- 회원\nCREATE TABLE users (id INT PRIMARY KEY); -- 끝\nCREATE INDEX i ON users (id);\n문제 없을까?"
    sql = erd.dashboard(erd.parse_ddl(q), q)["charts"][0]["sql"]
    assert sql.startswith("CREATE TABLE users") and sql.endswith("ON users (id);") and "문제" not in sql
    assert erd.source({"tables": [], "relations": []}, "```sql\nCREATE TABLE a (id INT);\n```\n봐줘") == "CREATE TABLE a (id INT);"
    draft = erd.from_model({"tables": [{"name": "users", "korean": "회원", "columns": ["name"], "belongs_to": []}, {"name": "posts", "korean": "글", "columns": ["title"], "belongs_to": ["users"]}]})
    assert "CREATE TABLE users" in erd.dashboard(draft, "회원 ERD 그려줘")["charts"][0]["sql"]
