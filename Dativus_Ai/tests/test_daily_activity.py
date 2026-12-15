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


def test_days_in_query_last_week():
    # 2026-12-13은 일요일 → 지난주는 11/30(월)~12/6(일)
    days = days_in_query("지난주에 내가 뭐 했지?", TODAY)
    assert days[0] == "2026-11-30" and days[-1] == "2026-12-06" and len(days) == 7
    # 월요일에 물어도 지난 월~일
    assert days_in_query("저번 주 요약", dt.date(2026, 12, 14))[0] == "2026-12-07"
    # '지난 며칠'은 지난주가 아니다
    assert "2026-12-13" in days_in_query("지난 며칠 뭐 했어", TODAY)
