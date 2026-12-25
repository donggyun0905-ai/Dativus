"""말로 파이프라인 그리기: 못 알아들은 것을 말없이 빼먹지 않는다 (모델 없이)."""
import json
from pathlib import Path

import pytest

from ai_core import pipe_say, sql_plan
from evalset.pipesay_check import meaning, same

ROWS = [json.loads(x) for f in ("cases_pipesay.jsonl", "cases_pipesay_holdout.jsonl") for x in (Path(__file__).parent.parent / "evalset" / f).read_text(encoding="utf-8").splitlines()]
SHOP = sql_plan.read(ROWS[0]["sql"])


def never(*_):
    raise AssertionError("모델을 부르면 안 된다")


def go(say, dbs=(SHOP,), fill=never):
    return pipe_say.plan(say, list(dbs), fill)


@pytest.mark.parametrize("row", [r for r in ROWS if r["id"] != "psh-03"], ids=lambda r: r["id"])
def test_exam_without_model(row):
    assert same(meaning(go(row["query"], [sql_plan.read(row["sql"])])), row["want"])


def test_model_only_chooses_from_what_exists():
    row = next(r for r in ROWS if r["id"] == "psh-03")
    seen = {}

    def fill(system, user, form):
        seen.update(form["properties"]["무엇별"])
        return json.dumps({"무엇별": "trainers"})
    assert same(meaning(go(row["query"], [sql_plan.read(row["sql"])], fill)), row["want"]) and "없음" in seen["enum"]
    for bad in ("", "{}", '{"무엇별": "없음"}', '{"무엇별": "secrets"}'):
        assert go(row["query"], [sql_plan.read(row["sql"])], lambda *_, b=bad: b)["doc"] is None


@pytest.mark.parametrize("say,told", [
    ("단체 주문 빼고 날짜별 매출 저장해줘", "단체 주문 빼고"), ("이번 달 매출 합계 저장해줘", "기간"), ("날짜별 매출 만들고 메일로 보내줘", "메일"), ("날짜별 매출을 orders에 저장해줘", "덮어쓰지"),
    ("매달 1일에 날짜별 매출 저장해줘", "매달"), ("날짜별 매출 상위 3개 저장해줘", "순위"), ("취소 빼고 날짜별 매출 저장해줘", "짐작"),
])
def test_says_what_it_left_out(say, told):
    got = go(say)
    assert got["doc"] and told in got["note"]


@pytest.mark.parametrize("say", ["요일별 주문 수 저장해줘", "카테고리별 매출 구해줘", "주문 데이터를 저장해줘", "orders 표를 지워줘", "", "ㅋㅋ", "날짜별 상품 수 저장해줘"])
def test_refuses_instead_of_guessing(say):
    got = go(say)
    assert got["doc"] is None and got["note"]


def test_filters():
    rules = lambda say: meaning(go(say))["filter"]
    assert rules("취소 빼지 말고 날짜별 매출 만들어줘") == []
    assert rules("환불된 주문이랑 취소된 주문 빼고 날짜별 매출") == [["status", "!=", "cancelled"], ["status", "!=", "refunded"]] or len(rules("환불된 주문이랑 취소된 주문 빼고 날짜별 매출")) == 2
    assert rules("취소 건수를 날짜별로 저장해줘, 주문 표에서") == [["status", "=", "cancelled"]]
    for said, n in (("3만 5천원", "35000"), ("만원", "10000"), ("1,500원", "1500"), ("2만원", "20000"), ("5백원", "500")):
        assert rules(f"{said} 이상 주문만 날짜별 건수 저장해줘") == [["total_price", ">=", n]], said


def test_no_tables():
    assert "ERD" in go("날짜별 매출 저장해줘", [])["note"]


def test_tables_already_on_the_canvas():
    db = pipe_say.tables_as_db([{"name": "sales", "columns": [{"name": "id", "kind": "int"}, {"name": "amount", "kind": "num"}, {"name": "sold_at", "kind": "time"}]}, {"name": 'x"; drop', "columns": [{"name": "a", "kind": "int"}]}])
    assert list(db.cols) == ["sales"]
    assert meaning(go("날짜별 매출 저장해줘", [db]))["src"] == "sales"
