"""분석용 표 봐주기. 문제는 evalset/mart_designs.jsonl"""
import json
import re
from pathlib import Path

import pytest

from ai_core import erd, erd_fix, erd_review

CASES = [json.loads(x) for x in (Path(__file__).parents[1] / "evalset" / "mart_designs.jsonl").read_text(encoding="utf-8").splitlines()]


@pytest.mark.parametrize("c", CASES, ids=[c["id"] for c in CASES])
def test_star_schema(c):
    got = erd_review.review(erd.parse_ddl(c["sql"]))
    if not c["expect"]:
        assert not [f.what for f in got if f.level != "제안"]
    for e in c["expect"]:
        assert any(re.search(e, f.what) for f in got), [f.what for f in got]


def test_service_tables_keep_their_own_rules():
    service = "CREATE TABLE users (id INT PRIMARY KEY, email TEXT); CREATE TABLE posts (id INT PRIMARY KEY, user_id INT REFERENCES users(id));"
    star = CASES[0]["sql"]
    before = {f.what for f in erd_review.review(erd.parse_ddl(service))}
    after = [f for f in erd_review.review(erd.parse_ddl(service + star)) if f.table in ("users", "posts")]
    assert {f.what for f in after} == before and before


def test_buttons():
    doc = erd.parse_ddl(next(c for c in CASES if c["id"] == "mb-15")["sql"])
    plan = erd_fix.plan(doc, erd_review.review(doc))
    assert next(p for p in plan if "이어져 있지" in p["what"])["acts"] == [{"op": "relation", "table": "fact_sales", "column": "user_key", "to": "dim_user"}]
    doc = erd.parse_ddl(next(c for c in CASES if c["id"] == "mb-18")["sql"])
    assert [a["column"] for p in erd_fix.plan(doc, erd_review.review(doc)) if "이력의 끝" in p["what"] for a in p["acts"]] == ["valid_to", "is_current"]
