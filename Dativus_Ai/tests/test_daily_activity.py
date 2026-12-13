"""하루 활동 요약을 꺼낼 날짜 읽기 (Neo4j 없이)."""
import datetime as dt

from database.memory import days_in_query

TODAY = dt.date(2026, 12, 13)


def test_days_in_query():
    assert days_in_query("어제 뭐 했지?", TODAY) == ["2026-12-12"]
    assert days_in_query("오늘이랑 어제 비교해줘", TODAY) == ["2026-12-12", "2026-12-13"]
    assert days_in_query("그저께 하던 거", TODAY) == ["2026-12-11"]
    assert days_in_query("3일 전에 본 문서", TODAY) == ["2026-12-10"]
    assert len(days_in_query("요즘 내가 뭐에 시간 많이 써?", TODAY)) == 7
    assert days_in_query("파이썬 정렬 알려줘", TODAY) == []
