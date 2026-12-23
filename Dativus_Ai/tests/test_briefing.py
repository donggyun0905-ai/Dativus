import datetime as dt
import time

import pytest

from ai_core import briefing as bf
from ai_core import helper

KST = dt.timezone(dt.timedelta(hours=9))
NOW = dt.datetime(2026, 12, 24, 8, 0, tzinfo=KST)
ROWS = [{"id": 1, "text": "보고서", "at": NOW - dt.timedelta(days=1), "timed": False, "repeat": ""},
        {"id": 2, "text": "회의", "at": NOW + dt.timedelta(hours=7), "timed": True, "repeat": ""},
        {"id": 3, "text": "치과", "at": NOW + dt.timedelta(days=2), "timed": True, "repeat": ""}]


@pytest.mark.parametrize("q", ["브리핑", "오늘 브리핑", "아침 브리핑 해줘", "브리핑 보여줘", "오늘 아침 브리핑"])
def test_ask(q):
    assert bf.is_briefing(q)


@pytest.mark.parametrize("q", ["브리핑 자료 만들어줘", "뉴스 브리핑 해줘", "브리핑이 뭐야?", ""])
def test_not_ask(q):
    assert not bf.is_briefing(q)


def test_build():
    b = bf.build(NOW, rows=ROWS, yesterday="어제 기록은 모두 3시간이에요.", github="어제 GitHub에는 커밋 1개를 올렸어요.\n- 고침")
    assert b["greeting"] == "좋은 아침이에요! 12월 24일 목요일이에요."
    assert [s["title"] for s in b["sections"]] == ["오늘 할 일", "어제 한 일", "어제 올린 커밋"]
    assert b["sections"][0]["lines"] == ["보고서 (어제 · 지남)", "회의 (오늘 오후 3시)"]
    assert "- 고침" in bf.text(b)


def test_empty_and_unread():
    assert bf.build(NOW, rows=[], yesterday="", github="")["empty"]
    assert "보여 드릴 것이 없어요" in bf.text(bf.build(NOW, rows=[], yesterday="", github=""))
    assert "읽지 못했어요" in bf.text(bf.build(NOW, rows=None, yesterday="", github=""))


def test_slow_or_broken_part_is_skipped(monkeypatch):
    monkeypatch.setattr(bf, "WAIT_SEC", 0.2)
    monkeypatch.setattr(bf, "_github", lambda u, n: time.sleep(1) or "늦음")

    def boom(*a):
        raise RuntimeError
    monkeypatch.setattr(bf, "_yesterday", boom)
    t = time.time()
    b = bf.make("w", "u", NOW, lambda u: ROWS)
    assert time.time() - t < 0.8 and [s["title"] for s in b["sections"]] == ["오늘 할 일"]


def test_team_is_closed():
    assert helper.wants("오늘 브리핑", "a")
    assert "개인 공간" in helper.answer("오늘 브리핑", "a", False)
