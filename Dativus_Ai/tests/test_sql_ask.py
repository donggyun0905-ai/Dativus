"""자주 묻는 분석 질문 → SQL: 모양을 읽고, 못 담은 말은 반드시 알린다 (모델 없이)."""
import datetime as dt
import json
import re
from pathlib import Path

import pytest

from ai_core import sql_ask, sql_plan, sql_writer as w

DIR = Path(__file__).parent.parent / "evalset"
ROWS = [json.loads(x) for f in ("cases_sqlask.jsonl", "cases_sqlask_holdout.jsonl", "cases_sqlask_holdout2.jsonl") for x in (DIR / f).read_text(encoding="utf-8").splitlines()]
SHOP, EDU, EAT = (next(r["sql"] for r in ROWS if r["id"].startswith(h)) for h in ("sa-", "sak-", "sam-"))
TODAY = dt.date(2026, 12, 24)


def made(q, ddl=EAT):
    q += " 구하는 SQL 짜줘"
    return sql_ask.build(q, sql_plan.read(ddl), w.period(q, TODAY), None)


@pytest.mark.parametrize("row", [r for r in ROWS if r["id"] != "sam-01"], ids=lambda r: r["id"])
def test_exam_runs_and_leaves_nothing_out(row):
    span = w.period(row["query"], TODAY)
    got = sql_ask.build(row["query"], sql_plan.read(row["sql"]), span, None)
    assert got and got.left == []
    if "PERCENTILE" not in got.sql:
        assert w.run(got.sql, row["sql"], span)["ok"] is True


@pytest.mark.parametrize("q,word", [("서울 고객의 월별 매출", "서울"), ("주말 주문 수", "주말"), ("매출이 100만원 넘는 식당", "100만원"), ("신규 고객 매출", "신규"), ("앱으로 들어온 월별 주문 수", "앱"), ("할인 받은 주문의 월별 매출", "할인")])
def test_words_that_did_not_make_it_are_told(q, word):
    got = made(q)
    assert got is None or any(word in x for x in got.left)


@pytest.mark.parametrize("q", ["월별 매출이랑 평균 별점", "카테고리별 도시별 1위 식당", "리뷰 없는 주문 수", "월별 리텐션", "7일 이동 평균 매출", "월별 배달비 합계"])
def test_does_not_pretend(q):
    assert made(q) is None


def test_every_group_is_kept():
    assert re.search(r"GROUP BY c\.city, r\.category", made("고객 도시별 카테고리별 매출").sql)
    assert made("취소된 주문 빼지 말고 월별 매출").sql.count("WHERE") == 0


def test_answer_warns_when_words_are_missing():
    got = w.write("서울 고객의 월별 매출 구하는 SQL 짜줘", None, EAT, today=TODAY, fill=lambda *_: "")
    assert "다 담지 못했어요" in got["answer"] and "서울" in got["answer"]
    assert got["answer"].index("서울") < got["answer"].index("```sql")


@pytest.mark.parametrize("q,sql,missing", [("월별 매출 비율", "SELECT 1", ["비율", "월별"]), ("누적 매출", "SELECT SUM(x) OVER (ORDER BY d) FROM t", []), ("요일별 주문 수", "SELECT DATE(d) FROM t", ["요일"])])
def test_unmet(q, sql, missing):
    assert sorted(sql_ask.unmet(q, sql)) == sorted(missing)
