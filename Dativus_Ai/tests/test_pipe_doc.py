import pytest
from pydantic import ValidationError

from ai_core.pipe_doc import Doc

BOX = {"id": "n1", "kind": "table", "x": 0, "y": 0, "conf": {"table": "orders"}}


def test_round_trip_keeps_the_picture():
    doc = {"nodes": [{**BOX, "name": "주문"}, {**BOX, "id": "n2", "kind": "save", "name": ""}], "edges": [{"from": "n1", "to": "n2", "port": "in"}], "schedule": {"every": "week", "at": "06:30", "start": "2026-12-25"}}
    assert Doc(**doc).plain() == doc
    assert Doc().plain()["nodes"] == []
    with_rows = {**doc, "sample": {"day": "2026-12-24", "tables": {"table:orders": [{"id": "1", "이름": ""}]}}, "ignored": ["n4:append"]}
    assert Doc(**with_rows).plain() == with_rows


@pytest.mark.parametrize("bad", [
    {"nodes": [BOX, BOX]}, {"nodes": [{**BOX, "kind": "shell"}]}, {"nodes": [{**BOX, "id": "../x"}]}, {"nodes": [BOX], "edges": [{"from": "n1", "to": "n9"}]},
    {"sample": {"tables": {"t": [{"a": "1"}] * 51}}}, {"sample": {"tables": {"t": [{"a": 1}]}}}, {"sample": {"day": "오늘"}},
    {"schedule": {"every": "* * * * *"}}, {"schedule": {"at": "25:00"}}, {"nodes": [{**BOX, "conf": {"table": "x" * 200_001}}]}, {"nodes": [{**BOX, "id": f"n{i}"} for i in range(61)]},
])
def test_refuses_odd_shapes(bad):
    with pytest.raises(ValidationError):
        Doc(**bad)


def test_waiting_for_another_pipeline():
    doc = Doc(**{"schedule": {"every": "after", "wait": ["daily_sales"]}}).plain()
    assert doc["schedule"]["wait"] == ["daily_sales"]
    with pytest.raises(ValidationError):
        Doc(**{"schedule": {"every": "after", "wait": ["a"] * 21}})
