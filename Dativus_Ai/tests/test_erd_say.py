"""말로 ERD 고치기: 말에서 할 일을 읽고, 지울 것은 추측하지 않는다 (모델 없이)."""
import json
from pathlib import Path

import pytest

from ai_core import erd_say

SHOP = """CREATE TABLE users (id BIGINT PRIMARY KEY, email VARCHAR(100) NOT NULL UNIQUE, name VARCHAR(50));
CREATE TABLE products (id BIGINT PRIMARY KEY, name VARCHAR(100), price DECIMAL(12,2));
CREATE TABLE orders (id BIGINT PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(id), status VARCHAR(20), total_price DECIMAL(12,2));
CREATE TABLE coupons (id BIGINT PRIMARY KEY, code VARCHAR(30));"""


def never(*_):
    raise AssertionError("모델을 부르면 안 된다")


def do(say, picked="", sql=SHOP, fill=never):
    return erd_say.plan(sql, say, picked, fill)


def short(say, picked="", **kw):
    return [(a["op"], a.get("table") or a.get("name") or a.get("id"), a.get("column") or a.get("to") or a.get("name")) for a in do(say, picked, **kw)["acts"]]


@pytest.mark.parametrize("say,want", [
    ("주문 표에 배송지 칸 추가해줘", [("add", "orders", "shipping_address")]),
    ("회원에 전화번호 추가하고 쿠폰 표는 지워줘", [("add", "users", "phone"), ("dropTable", "coupons", None)]),
    ("쿠폰에 회원 번호 넣어줘", [("relation", "coupons", "users")]),
    ("주문에 쿠폰 연결해줘", [("relation", "orders", "coupons")]),
    ("회원이랑 쿠폰 이어줘", [("relation", "coupons", "users")]),
    ("orders 테이블에 deleted_at 컬럼을 TIMESTAMP로 추가", [("add", "orders", "deleted_at")]),
    ("회원의 name을 nickname으로 바꿔줘", [("rename", "users", "name")]),
    ("회원 이름 중복 없애줘", [("unique", "users", None)]),
    ("모든 표에 만든 시각 추가해줘", [("add", t, "created_at") for t in ("users", "products", "orders", "coupons")]),
])
def test_reads_without_model(say, want):
    assert short(say) == want


@pytest.mark.parametrize("say,picked", [("회원 표 지우지 마", ""), ("이거 지워줘", "coupons"), ("전부 지워줘", ""), ("전부 지워줘", "orders"), ("지워줘", "orders"), ("주문 상태를 필수로 하지 말아줘", ""), ("회원 이메일 유일 제약 빼줘", ""), ("주문에 인덱스 추가해줘", ""), ("배송지 추가", ""), ("표 하나 추가해줘", ""), ("이 설계 어때?", "orders"), ("", ""), ("ㅋㅋㅋ", "")])
def test_does_nothing_when_unsure(say, picked):
    got = do(say, picked)
    assert got["acts"] == [] and got["note"]


def test_negated_part_is_skipped():
    assert short("주문 표는 빼지 말고 쿠폰만 빼줘") == [("dropTable", "coupons", None)]


def test_picked_table_is_the_default():
    assert short("여기에 메모 칸 추가", "orders") == [("add", "orders", "memo")]
    assert short("배송지 추가", "orders") == [("add", "orders", "shipping_address")]


def test_model_only_fills_blanks():
    seen = {}

    def fill(system, user, form):
        seen.update(form["properties"])
        return json.dumps({k: "bookmark" for k in form["properties"]})
    got = do("회원이랑 상품으로 즐겨찾기 표 만들어줘", fill=fill)
    assert got["acts"][0] == {"op": "addTable", "name": "bookmarks", "columns": [{"name": "created_at", "type": "TIMESTAMP"}]} and "기본 칸만" in got["note"]
    assert [(a["table"], a["to"]) for a in got["acts"][1:]] == [("bookmarks", "users"), ("bookmarks", "products")] and len(seen) == 1


def test_unknown_column_to_drop_can_be_none():
    got = do("주문에서 포장 방식 빼줘", fill=lambda s, u, f: json.dumps({k: "없음" for k in f["properties"]}))
    assert got["acts"] == [] and "찾지 못했어요" in got["note"]


@pytest.mark.parametrize("bad", ["", "글", "{}", "[]"])
def test_broken_model_answer(bad):
    got = do("즐겨찾기 표 추가해줘", fill=lambda *_: bad)
    assert got["acts"] == [] and got["note"]


def test_existing_things_are_not_made_twice():
    assert "이미" in do("회원에 이메일 추가해줘")["note"] and "이미" in do("주문을 회원이랑 이어줘")["note"]
    spare = SHOP + "\nCREATE TABLE notes (id BIGINT PRIMARY KEY, user_id BIGINT);"
    assert do("notes를 회원이랑 이어줘", sql=spare)["acts"][0]["column"] == "user_id"


def test_works_on_an_empty_design():
    got = do("리뷰 표 추가해줘. 별점이랑 내용이 있어야 해", sql="", fill=lambda s, u, f: json.dumps({k: "reviews" for k in f["properties"]}))
    assert [c["name"] for c in got["acts"][0]["columns"]] == ["rating", "content"]


def test_camel_case_design_keeps_its_style():
    assert short("orders에 만든 시각 추가해줘", sql="CREATE TABLE orders (id INT PRIMARY KEY, userId INT);") == [("add", "orders", "createdAt")]


def test_names_follow_rules():
    def fill(system, user, form):
        return json.dumps({k: {"이름": "has_publication_date_at", "종류": f["properties"]["종류"]["enum"][0]} for k, f in form["properties"].items()})
    assert do("신고 표 추가해줘. 처리일이 필요해", fill=fill)["acts"] == [{"op": "addTable", "name": "reports", "columns": [{"name": "publication_date", "type": "DATE"}]}]
    assert do("회원에 추천인 코드 넣어줘", fill=lambda s, u, f: json.dumps({k: {"이름": "referral_code", "종류": "짧은 글"} for k in f["properties"]}))["acts"][0]["column"] == "referral_code"
    assert do("신고 표 추가해줘. 메모가 필요해", sql="CREATE TABLE member (id INT PRIMARY KEY);")["acts"][0]["name"] == "report"


def test_exam_files_are_answerable():
    for name in ("cases_erdsay.jsonl", "cases_erdsay_holdout.jsonl"):
        rows = [json.loads(x) for x in (Path(__file__).parent.parent / "evalset" / name).read_text(encoding="utf-8").splitlines()]
        assert rows and all(isinstance(r["want"], list) and r["sql"] for r in rows)


MORE = [json.loads(x) for x in (Path(__file__).parents[1] / "evalset" / "cases_erdsay_more.jsonl").read_text(encoding="utf-8").splitlines()]


@pytest.mark.parametrize("c", MORE, ids=[c["query"] for c in MORE])
def test_index_cascade_and_many_to_many_without_a_model(c):
    from evalset.say_check import same

    def never(*_):
        raise AssertionError("모델을 부르면 안 된다")
    got = erd_say.plan(c["sql"], c["query"], c["picked"], never)
    assert same(got["acts"], c["want"]), got
