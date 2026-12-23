import datetime as dt

import pytest

from ai_core import todos

KST = dt.timezone(dt.timedelta(hours=9))
NOW = dt.datetime(2026, 12, 24, 10, 20, tzinfo=KST)      # 목요일


def at(q, now=NOW):
    r = todos.parse(q, now)
    assert r and r["action"] == "add", (q, r)
    return r["at"].strftime("%m-%d %H:%M") if r["at"] else None, r["text"]


@pytest.mark.parametrize("q,want", [
    ("내일 3시에 회의 알려줘", ("12-25 15:00", "회의")),
    ("내일 오전 9시 30분에 병원 가라고 알려줘", ("12-25 09:30", "병원 가기")),
    ("30분 뒤에 빨래 알려줘", ("12-24 10:50", "빨래")),
    ("한 시간 반 뒤에 회의 있다고 알려줘", ("12-24 11:50", "회의")),
    ("3시에 약 먹으라고 알려줘", ("12-24 15:00", "약 먹기")),
    ("9시에 빨래 알려줘", ("12-24 21:00", "빨래")),
    ("아침 8시에 운동 알려줘", ("12-25 08:00", "운동")),
    ("금요일까지 보고서 쓰기 할 일에 추가해줘", ("12-25 09:00", "보고서 쓰기")),
    ("다음 주 월요일 오후 2시에 치과 알림 설정해줘", ("12-28 14:00", "치과")),
    ("1월 3일 저녁 7시에 가족 모임 알려줘", ("01-03 19:00", "가족 모임")),
    ("내일 15:30에 통화 알려줘", ("12-25 15:30", "통화")),
    ("할 일: 우유 사기", (None, "우유 사기")),
    ("우유 사기 할 일로 적어줘", (None, "우유 사기")),
    ("내일 점심에 은행 가기 알려줘", ("12-25 12:00", "은행 가기")),
    ("내일 병원 예약 잊지 않게 해줘", ("12-25 09:00", "병원 예약")),
    ("3일 뒤 오후 1시에 택배 알려줘", ("12-27 13:00", "택배")),
    ("내일 5시에 팀 회의라고 알려줘", ("12-25 17:00", "팀 회의")),
    ("오늘 밤 12시에 불 끄라고 알려줘", ("12-25 00:00", "불 끄기")),
    ("밤 12시에 알림 해줘", ("12-25 00:00", "알림")),
])
def test_add(q, want):
    assert at(q) == want


@pytest.mark.parametrize("q,rep,want", [
    ("매일 아침 9시에 약 먹으라고 알려줘", "day", "12-25 09:00"),
    ("매주 월요일 10시에 주간 회의 알려줘", "week", "12-28 10:00"),
    ("평일 오후 6시에 운동 알려줘", "weekday", "12-24 18:00"),
])
def test_repeat(q, rep, want):
    r = todos.parse(q, NOW)
    assert r["repeat"] == rep and r["at"].strftime("%m-%d %H:%M") == want


def test_weekday_skips_weekend():
    fri = dt.datetime(2026, 12, 25, 18, 0, tzinfo=KST)
    assert todos.next_time(fri, "weekday", fri).weekday() == 0
    late = todos.next_time(fri, "day", fri + dt.timedelta(days=5))     # 오래 꺼져 있었어도 밀린 만큼 한꺼번에 울리지 않는다
    assert late > fri + dt.timedelta(days=5)


@pytest.mark.parametrize("q", ["오늘 오전 9시에 회의 알려줘", "2월 30일 3시에 회의 알려줘", "이번 주 월요일 3시에 회의 알려줘"])
def test_past_or_wrong(q):
    assert todos.parse(q, NOW)["action"] == "error"


@pytest.mark.parametrize("q,rng", [("할 일 보여줘", ""), ("오늘 할 일 뭐야?", "오늘"), ("이번 주 할 일 알려줘", "이번주"), ("남은 할 일", "남은"),
                                   ("내일 할 일 있어?", "내일"), ("할 일 목록", ""), ("내 할 일 뭐 있어?", ""), ("알림 목록 보여줘", "")])
def test_list(q, rng):
    r = todos.parse(q, NOW)
    assert r == {"action": "list", "range": rng}


def test_nth_and_done():
    assert todos.parse("1번 끝", NOW) == {"action": "done", "nth": 1}
    assert todos.parse("할 일 2번 완료했어", NOW)["action"] == "done"
    assert todos.parse("3번 지워줘", NOW) == {"action": "remove", "nth": 3}
    assert todos.parse("보고서 끝냈어", NOW) == {"action": "done_text", "text": "보고서"}


@pytest.mark.parametrize("q", [
    "내일 날씨 알려줘", "파이썬 리스트 정렬 방법 알려줘", "오늘 뭐 할까?", "3시에 뭐 있는지 알려줘", "딥러닝이란?", "내일 회의 자료 알려줘",
    "할 일 목록 앱 만들어줘", "오늘 할 일 추천해줘", "React랑 Vue 차이 알려줘", "어제 내가 뭐 했지?", "3개월 계획 짜줘", "안녕", "",
    "투두 앱을 리액트로 짜줘", "내일 저녁 7시 경기 결과 알려줘", "1번 문제 풀어줘", "9시간 동안 자면 좋은지 알려줘", "크리스마스까지 며칠 남았어?"])
def test_not_todo(q):
    assert todos.parse(q, NOW) is None, todos.parse(q, NOW)


def rows():
    mk = lambda i, t, d, timed=False, rep="": {"id": i, "text": t, "at": d, "timed": timed, "repeat": rep}
    return [mk(7, "보고서 쓰기", NOW - dt.timedelta(days=1)), mk(3, "회의", NOW + dt.timedelta(hours=2), True),
            mk(5, "치과", NOW + dt.timedelta(days=1), True), mk(9, "우유 사기", None)]


def test_listing_keeps_numbers():
    all_ = todos.listing(rows(), "", NOW)
    assert "할 일 4개" in all_ and "**1번** 보고서 쓰기 (어제 · 지남)" in all_ and "오늘 오후 12시 20분" in all_
    tomorrow = todos.listing(rows(), "내일", NOW)
    assert "**3번** 치과" in tomorrow and "회의" not in tomorrow and "“3번 끝”" in tomorrow
    today = todos.listing(rows(), "오늘", NOW)
    assert "우유 사기" in today and "치과" not in today
    assert "없어요" in todos.listing([], "", NOW)


def test_match_text_only_when_one():
    assert todos.match_text(rows(), "보고서")["id"] == 7
    assert todos.match_text(rows(), "없는 일") is None
    assert todos.match_text(rows() + [{"id": 1, "text": "보고서 검토"}], "보고서") is None


def test_answer_shows_time():
    r = todos.parse("내일 3시에 회의 알려줘", NOW)
    assert "내일 오후 3시" in todos.added(r, NOW)
    assert "매주 월요일 오전 10시" in todos.added(todos.parse("매주 월요일 10시에 주간 회의 알려줘", NOW), NOW)
