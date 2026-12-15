import datetime as dt

from ai_core import work_dashboard as wd


def seg(app, start, sec, host="", title="t", cat="work"):
    return {"app": app, "title": title, "host": host, "category": cat, "start": start, "seconds": sec}


def test_질문_알아보기():
    assert wd.is_work_dashboard_query("오늘 작업 대시보드 만들어 줘")
    assert wd.is_work_dashboard_query("이번 주 뭐 했는지 차트로 보여 줘")
    assert wd.is_work_dashboard_query("어제 활동 현황")
    assert not wd.is_work_dashboard_query("매출 대시보드 만들어 줘")
    assert not wd.is_work_dashboard_query("오늘 뭐 했지?")


def test_기간():
    t = dt.date(2026, 12, 13)
    assert wd.period_of("오늘 작업 현황", t) == (t, t, "오늘")
    assert wd.period_of("어제 작업 대시보드", t)[2] == "어제"
    assert wd.period_of("이번 주 활동 차트", t) == (t - dt.timedelta(days=6), t, "최근 7일")
    assert wd.period_of("작업 대시보드", t)[2] == "오늘"


def test_숫자는_기록에서_센다():
    segs = [
        seg("chrome", "2026-12-13 09:10:00", 1800, host="www.github.com", title="PR #13"),
        seg("chrome", "2026-12-13 09:40:00", 600, host="github.com", title="PR #13"),
        seg("code", "2026-12-13 10:00:00", 3600, title="App.jsx"),
        seg("dati", "2026-12-13 10:05:00", 900),             # Dati 자기 창은 뺀다
        seg("code", "2026-12-13 11:00:00", 5),               # 15초 미만은 뺀다
        seg("chrome", "2026-12-13 11:30:00", 1200, host="youtube.com", cat="video"),
        seg("chrome", "2026-12-13 11:30:00", 1200, host="youtube.com", cat="video"),  # 같은 구간 두 번
    ]
    d, text = wd.build_dashboard(segs, "오늘")
    charts = {c["id"]: c for c in d["charts"]}
    score = {x["name"]: x["value"] for x in charts["work_score"]["data"]}
    assert score["총 작업 시간"] == "2시간 0분" or score["총 작업 시간"] == "2시간"
    assert score["창 전환"] == "4번"
    places = {x["name"]: x["value"] for x in charts["work_places"]["data"]}
    assert places == {"code": 60, "github.com": 40, "youtube.com": 20}
    kinds = {x["name"]: x["value"] for x in charts["work_kinds"]["data"]}
    assert kinds == {"작업": 83, "영상": 17}
    hours = [x["name"] for x in charts["work_hours"]["data"]]
    assert hours == ["9시", "10시", "11시"]
    assert charts["work_titles"]["data"][0]["value"] == "1시간"
    assert "총 2시간" in text


def test_기록이_없으면_안내만():
    d, text = wd.build_dashboard([], "어제")
    assert d == {}
    assert "어제" in text


def test_꺼져_있으면_안내(monkeypatch):
    monkeypatch.delenv("BRAIN_CLICKHOUSE_URL", raising=False)
    d, text = wd.make("u", "오늘 작업 대시보드")
    assert d == {} and "연결" in text
