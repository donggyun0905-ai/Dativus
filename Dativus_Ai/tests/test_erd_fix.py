"""점검의 "고치기": 답이 하나인 것만 할 일로 바꾼다. 실제로 고쳐지는지는 화면 쪽 ddlEdit.test.js."""
import pytest

from ai_core import erd, erd_fix, erd_review

SHOP = """CREATE TABLE users (id BIGINT PRIMARY KEY, email VARCHAR(100), password VARCHAR(50));
CREATE TABLE orders (id BIGINT PRIMARY KEY, user_id INT, total_price FLOAT, ordered_at VARCHAR(20), status VARCHAR(10));
CREATE TABLE logs (msg TEXT);"""


def plan(sql):
    d = erd.parse_ddl(sql)
    return erd_fix.plan(d, erd_review.review(d))


def acts(sql, what):
    return next(p["acts"] for p in plan(sql) if what in p["what"])


@pytest.mark.parametrize("what,want", [
    ("기본 키가 없", [{"op": "addId", "table": "logs"}]), ("돈을 FLOAT", [{"op": "type", "table": "orders", "column": "total_price", "type": "DECIMAL(12,2)"}]), ("날짜를 글자로", [{"op": "type", "table": "orders", "column": "ordered_at", "type": "TIMESTAMP"}]),
    ("두 번 가입", [{"op": "unique", "table": "users", "cols": ["email"]}]), ("비밀번호", [{"op": "rename", "table": "users", "column": "password", "name": "password_hash"}]), ("타입이 달라요", [{"op": "type", "table": "orders", "column": "user_id", "type": "BIGINT"}]),
    ("외래 키가 하나도", [{"op": "relation", "table": "orders", "column": "user_id", "to": "users"}]),
])
def test_one_clear_answer_becomes_a_button(what, want):
    assert acts(SHOP, what) == want


def test_choices_stay_with_the_person():
    assert acts(SHOP, "상태 칸") == []                       # 어떤 값을 쓰는지는 사람이 안다
    assert acts("CREATE TABLE people (id INT PRIMARY KEY, age INT);", "틀려지는") == []


def test_every_button_says_what_it_will_do():
    for p in plan(SHOP):
        assert bool(p["acts"]) == bool(p["doing"]), p["what"]


def test_mysql_gets_mysql_answers():
    my = "CREATE TABLE `bikes` (`id` BIGINT AUTO_INCREMENT PRIMARY KEY, `stock` INT);\nCREATE TABLE `users` (`id` BIGINT PRIMARY KEY);\nCREATE TABLE `rentals` (`id` BIGINT PRIMARY KEY, `bike_id` BIGINT, `user_id` BIGINT, `ended_at` DATETIME, FOREIGN KEY (`bike_id`) REFERENCES `bikes`(`id`), FOREIGN KEY (`user_id`) REFERENCES `users`(`id`));"
    assert acts(my, "동시에 빌릴") == []                      # 조건 붙은 인덱스가 없다
    assert "ON UPDATE" in acts(my, "언제 바뀌었는지")[0]["type"]
