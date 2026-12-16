"""에이전트 카드, 내 기록 담당, 검수 규칙 (LLM·DB 없이)."""
import datetime as dt

import pytest

from ai_core import cards, records, review


def test_cards_are_consistent():
    assert len(set(cards.NAMES)) == len(cards.CARDS)
    assert all(c.review in ("none", "code", "sourced") and c.does and c.label and c.entry for c in cards.CARDS)
    assert cards.card("records_agent").private
    assert cards.card("clarify") is None
    block = cards.departments_block()
    assert all(n in block for n in cards.NAMES)
    assert "records_agent" not in cards.scores_block({"general_agent": 0.5})


@pytest.mark.parametrize("text,want", [
    ("expert_agent", "expert_agent"), (" Expert_Agent.\n", "expert_agent"),
    ("부서: coding_math_agent", "coding_math_agent"),
    ("general_agent 또는 expert_agent", "general_agent"), ("", "general_agent"), ("모르겠음", "general_agent")])
def test_parse_choice(text, want):
    assert cards.parse_choice(text) == want


@pytest.mark.parametrize("q", [
    "어제 내가 뭐 했지?", "오늘 제일 오래 본 사이트가 뭐야?", "그제 공부는 얼마나 했어?", "3일 전에 코딩 몇 시간 했지?",
    "이번 주에 제일 많이 한 게 뭐야?", "지난주에 뭐 했는지 짧게 요약해줘", "어제 본 거 중에 일 아닌 건 뭐였어?",
    "요즘 유튜브 얼마나 봤어?", "어제 하던 작업 뭐였지?"])
def test_records_questions(q):
    assert records.is_records_query(q), q


@pytest.mark.parametrize("q", [
    "오늘 기분 어때?", "오늘 점심 뭐 먹을까?", "오늘 날씨 어때?", "요즘 뜨는 프레임워크 추천해줘", "최근 트렌드 알려줘",
    "지난주에 내가 보낸 파일 요약해줘", "어제 내가 뭐 물어봤지?", "어제 우리 무슨 얘기 했지?", "이번 주 계획 세워줘",
    "방금 내가 뭐 물어봤지?", "오늘 하루 정말 길었다", "나 오늘 생일이야", "최근에 나온 파이썬 버전 뭐가 달라?", "안녕"])
def test_not_records_questions(q):
    assert not records.is_records_query(q), q


def _seg(app, start, sec, host="", cat="work", title=""):
    return {"app": app, "host": host, "category": cat, "title": title, "start": start, "seconds": sec}


def test_facts_count_by_day_and_total():
    text = records.facts_from_segments([
        _seg("Code", "2026-12-15 10:00:00", 3600, title="Brain_Data"), _seg("Code", "2026-12-15 12:00:00", 1800),
        _seg("chrome", "2026-12-15 13:00:00", 600, host="www.youtube.com", cat="video"),
        _seg("Code", "2026-12-16 09:00:00", 1800), _seg("dati", "2026-12-16 09:40:00", 900),
        _seg("chrome", "2026-12-16 09:50:00", 5, host="a.com")])
    a, b, total = text.splitlines()
    assert a.startswith("[2026-12-15] 모두 1시간 40분. 앱·사이트: Code 1시간 30분, youtube.com 10분.") and "Brain_Data 1시간" in a
    assert b.startswith("[2026-12-16] 모두 30분.")   # Dati 자신과 15초 미만은 뺀다
    assert total == "[기간 합계] Code 2시간, youtube.com 10분"
    assert records.facts_from_segments([]) == ""


def test_items_from_summaries():
    two = "[2026-12-14] 코딩 2시간 10분, 유튜브 40분\n[2026-12-15] 코딩 50분"
    assert records.items_from_summaries(two) == [("코딩", 180), ("유튜브", 40)]
    assert records.total_line(records.items_from_summaries(two)) == "[기간 합계] 코딩 3시간, 유튜브 40분"
    assert records.items_from_summaries("[2026-12-14] 코딩 2시간\n[2026-12-15] 푹 쉼") == []   # 못 읽으면 세지 않음


def test_code_does_the_sum():
    items = [("백준", 65), ("인프런 강의", 50), ("YouTube 휴식", 30)]
    assert records.is_time_question("그제 공부는 얼마나 했어?") and not records.is_time_question("어제 뭐 했지?")
    chosen = records.picked('{"items": [2, 1, 9]}', items)
    assert chosen == items[:2]
    assert records.time_answer("그제", chosen, items).startswith("그제 기록으로는 모두 1시간 55분이에요.")
    assert "찾지 못했어요" in records.time_answer("그제", records.picked('{"items": []}', items), items)
    assert records.picked("모르겠음", items) is None
    assert records.made_up_times("모두 2시간 5분", "백준 1시간 5분, 강의 50분") == {125}
    assert records.made_up_times("백준을 1시간 5분 했어요", "백준 1시간 5분, 강의 50분") == set()


def test_day_label():
    assert records.day_label(["2026-12-15"], "어제 뭐 했지?") == "어제(12월 15일)"
    assert records.day_label(["2026-12-10", "2026-12-16"], "이번 주 뭐 했어") == "이번 주(12월 10일~12월 16일)"
    assert records.day_label(["2026-12-15", "2026-12-16"], "어제랑 오늘 뭐 했지") == "12월 15일~12월 16일"


def test_gather_tells_empty_from_failure(monkeypatch):
    from ai_core import work_dashboard as wd
    from database import graph_store
    today = dt.date(2026, 12, 16)
    monkeypatch.setattr(wd, "is_enabled", lambda: True)
    monkeypatch.setattr(wd, "fetch_segments", lambda *a, **k: [_seg("Code", "2026-12-15 10:00:00", 3600)])
    monkeypatch.setattr(graph_store, "load_daily_activity", lambda ws, d: "[daily_activity] [2026-12-15] 요약 1시간")
    assert records.gather("w", "u", "어제 뭐 했지?", today)[0].startswith("[2026-12-15] 모두 1시간")

    def boom(*a, **k):
        raise OSError("down")
    monkeypatch.setattr(wd, "fetch_segments", boom)
    assert records.gather("w", "u", "어제 뭐 했지?", today)[0] == "[2026-12-15] 요약 1시간"   # 하루 요약으로
    monkeypatch.setattr(graph_store, "load_daily_activity", lambda ws, d: "")
    with pytest.raises(RuntimeError):      # 창 기록을 못 읽었으면 '기록 없음'이라고 하지 않는다
        records.gather("w", "u", "어제 뭐 했지?", today)
    monkeypatch.setattr(wd, "fetch_segments", lambda *a, **k: [])
    assert records.gather("w", "u", "어제 뭐 했지?", today) == ("", ["2026-12-15"], [])


def test_review_rules(monkeypatch):
    monkeypatch.delenv("REVIEW_MODE", raising=False)
    assert review.problems("code", "정렬 함수 짜줘", "설명만") and not review.problems("code", "1부터 100까지 합은?", "5050")
    assert review.problems("sourced", "q", "```py\nx") and review.problems("none", "q", " ")
    assert review.problems("sourced", "q", "[사용자 질문] 답") and not review.problems("sourced", "q", "[링크](http://a)")
    assert review.needs_llm("sourced", used_sources=True) and not review.needs_llm("sourced", used_sources=False)
    assert not review.needs_llm("code", used_sources=True) and not review.needs_llm("none", used_sources=True)
    monkeypatch.setenv("REVIEW_MODE", "always")
    assert review.needs_llm("code", used_sources=False) and not review.needs_llm("none", used_sources=True)
