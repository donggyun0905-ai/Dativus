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
    assert score["작업 시간"] == "1시간 40분"          # github 40분 + code 60분
    assert score["쉬는 시간 (영상·게임·메신저)"] == "20분"   # youtube
    places = {x["name"]: x["value"] for x in charts["work_places"]["data"]}
    assert places == {"code": 60, "github.com": 40, "youtube.com": 20}
    kinds = {x["name"]: x["value"] for x in charts["work_kinds"]["data"]}
    assert kinds == {"개발": 83, "영상": 17}
    hours = [x["name"] for x in charts["work_hours"]["data"]]
    assert hours == ["9시", "10시"]                     # 11시 youtube는 쉬는 시간이라 뺀다
    assert charts["work_titles"]["data"][0]["value"] == "1시간"
    assert "작업은 1시간 40분" in text


def test_기록이_없으면_안내만():
    d, text = wd.build_dashboard([], "어제")
    assert d == {}
    assert "어제" in text


def test_꺼져_있으면_안내(monkeypatch):
    monkeypatch.delenv("BRAIN_CLICKHOUSE_URL", raising=False)
    d, text = wd.make("u", "오늘 작업 대시보드")
    assert d == {} and "연결" in text


def test_종류_나누기():
    k = wd.kind_of
    assert k(seg("Endfield.exe", "", 60, cat="other")) == "게임"
    assert k(seg("KakaoTalk", "", 60, cat="other")) == "메신저"
    assert k(seg("msedge", "", 60, host="claude.ai", cat="ai_chat")) == "AI 대화"
    assert k(seg("chrome", "", 60, host="www.google.com", cat="other")) == "검색"
    assert k(seg("chrome", "", 60, host="docs.python.org", cat="other")) == "문서"
    assert k(seg("chrome", "", 60, host="github.com", cat="work")) == "개발"
    assert k(seg("chrome", "", 60, host="m.youtube.com", cat="video")) == "영상"
    assert k(seg("chrome", "", 60, host="shop.example.com", cat="other")) == "기타"
    assert k(seg("unknown-ide", "", 60, cat="work")) == "기타 작업"


def test_게임은_작업_시간에_안_들어간다():
    segs = [seg("Endfield", "2026-12-13 20:00:00", 1800, cat="other"),
            seg("msedge", "2026-12-13 21:00:00", 660, host="claude.ai", cat="ai_chat")]
    d, _ = wd.build_dashboard(segs, "어제")
    score = {x["name"]: x["value"] for x in d["charts"][0]["data"]}
    assert score["작업 시간"] == "11분"
    assert score["쉬는 시간 (영상·게임·메신저)"] == "30분"
    assert score["가장 긴 집중"].startswith("11분")   # 게임은 집중으로 안 친다
    assert score["가장 오래 쓴 곳"] == "Endfield"


def test_예전_Dati가_보낸_앱_이름도_알아본다():
    k = wd.kind_of
    for app, kind in [("Visual Studio Code", "개발"), ("Windows PowerShell 5.1", "개발"), ("Docker Desktop Launcher", "개발"),
                      ("PyCharm", "개발"), ("Microsoft Excel", "문서"), ("HWP 2022", "문서"), ("KakaoTalk(32-bit)", "메신저")]:
        assert k(seg(app, "", 60, cat="other")) == kind, app


def test_구글_메일과_지도는_검색이_아니다():
    k = lambda h: wd.kind_of(seg("chrome", "", 60, host=h, cat="other"))
    assert k("google.com") == k("www.google.co.kr") == "검색"
    assert k("mail.google.com") == "기타 작업"
    assert k("drive.google.com") == "문서"
    assert k("colab.research.google.com") == "개발"
    assert k("maps.google.com") == "기타"


def test_긴_구간은_시간대별로_나눈다():
    d, _ = wd.build_dashboard([seg("Code.exe", "2026-12-13 09:30:00", 7200)], "어제")
    hours = {x["name"]: x["value"] for c in d["charts"] if c["id"] == "work_hours" for x in c["data"]}
    assert hours == {"9시": 30, "10시": 60, "11시": 30}
