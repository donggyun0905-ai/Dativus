"""캔버스 대시보드를 만들 질문 고르기와 표 차트 검사 (LLM 없이)."""
import pytest

from ai_core.dashboard_kind import chart_ok, dashboard_kind


@pytest.mark.parametrize("q,want", [
    ("React랑 Vue 중 관리자 페이지에 뭐가 나아?", "compare"),
    ("파이썬이랑 자바 중에 뭘 먼저 배울까", "compare"),
    ("PostgreSQL vs MySQL", "compare"),
    ("맥북과 그램 비교해줘", "compare"),
    ("Docker와 Podman 차이가 뭐야?", "compare"),
    ("파이썬과 자바 중 뭐가 좋아", "compare"),
    ("React랑 Vue 비교", "compare"),
    ("스프링하고 장고 중에 어느 게 배우기 쉬워?", "compare"),
    ("React 장단점 알려줘", "compare"),
    ("한 달 토익 공부 계획 짜줘", "plan"),
    ("3주 여행 일정 세워줘", "plan"),
    ("백엔드 공부 순서 알려줘", "plan"),
    ("이번 분기 지표 대시보드로 보여줘", "ask"),
    ("매출 차트 그려줘", "ask"),
])
def test_wants_dashboard(q, want):
    assert dashboard_kind(q) == want


@pytest.mark.parametrize("q", [
    "안녕", "이거 왜 이래?", "파이썬 리스트 뒤집는 법", "오늘 며칠이야?", "37 곱하기 43은?",
    "오늘 뭐 했어?", "내일 일정 알려줘", "이 링크 요약해줘", "회의 결과 정리해줘", "친구와 싸웠어",
    "친구랑 볼 영화 추천해줘", "엄마랑 갈 맛집 추천", "팀원과 회의 중 뭐가 문제였지", "동생이랑 싸웠는데 어떻게 하지",
    "오늘 서울 대 부산 경기 결과",
])
def test_no_dashboard(q):
    assert dashboard_kind(q) == ""


def test_table_rows_kept_when_cells_match():
    c = {"chartType": "table", "title": "비교", "columns": ["기준", "React", "Vue"],
         "rows": [["러닝 커브", "중간", "낮음"], ["생태계", "매우 큼"], ["타입", 1, 2]]}
    assert chart_ok(c)
    assert c["rows"] == [["러닝 커브", "중간", "낮음"], ["타입", "1", "2"]]
    assert c["data"] == []


@pytest.mark.parametrize("c", [
    {"chartType": "table", "columns": ["기준"], "rows": [["a"]]},
    {"chartType": "table", "columns": ["a", "b"], "rows": [["x"]]},
    {"chartType": "pie", "data": []},
    {"title": "no type", "data": [{"name": "a", "value": 1}]},
    "not a chart",
])
def test_bad_charts_dropped(c):
    assert not chart_ok(c)


def test_plain_charts_pass():
    assert chart_ok({"chartType": "scorecard", "title": "추천", "data": [{"name": "추천", "value": "React"}]})
