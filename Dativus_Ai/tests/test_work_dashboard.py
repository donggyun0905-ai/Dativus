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
    assert score["쉬는 시간"] == "20분"   # youtube
    places = {x["name"]: x["value"] for x in charts["work_places"]["data"]}
    assert places == {"VS Code": 60, "github.com": 40, "youtube.com": 20}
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
    assert score["쉬는 시간"] == "30분"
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


def test_지난주():
    t = dt.date(2026, 12, 16)  # 수요일
    d0, d1, label = wd.period_of("지난주 작업 대시보드", t)
    assert (d0, d1, label) == (dt.date(2026, 12, 7), dt.date(2026, 12, 13), "지난주")
    assert wd.previous_period(d0, d1) == (dt.date(2026, 11, 30), dt.date(2026, 12, 6))
    assert wd.previous_period(t, t) == (t - dt.timedelta(days=1), t - dt.timedelta(days=1))


def test_집중은_앱이_바뀌어도_이어서_센다():
    segs = [
        seg("code", "2026-12-13 09:00:00", 1800, title="App.jsx"),
        seg("chrome", "2026-12-13 09:30:30", 600, host="stackoverflow.com"),   # 30초 틈 → 이어짐
        seg("kakaotalk", "2026-12-13 09:40:30", 40),                          # 짧은 메신저 → 안 끊김
        seg("code", "2026-12-13 09:41:30", 1200, title="App.jsx"),
        seg("chrome", "2026-12-13 10:05:00", 1800, host="youtube.com"),       # 긴 영상 → 끊김
        seg("code", "2026-12-13 10:40:00", 900, title="x.py"),
    ]
    for s in segs:
        s["kind"] = wd.kind_of(s)
    blocks = wd.focus_blocks(segs)
    assert round(blocks[0]["minutes"]) == 60           # 30 + 10 + 20 (메신저 40초는 빼고)
    assert blocks[0]["start"].strftime("%H:%M") == "09:00"
    assert len(blocks) == 2 and round(blocks[1]["minutes"]) == 15
    d, text = wd.build_dashboard(segs, "오늘")
    focus = {x["name"]: x for x in d["charts"][0]["data"]}["가장 긴 집중"]
    assert focus["value"] == "1시간" and focus["note"].startswith("09:00~10:01 · ") and focus["note"].endswith(" 등")


def test_이전_기간과_비교():
    now = [seg("code", "2026-12-13 09:00:00", 3600)]
    before = [seg("code", "2026-12-12 09:00:00", 1800)]
    d, text = wd.build_dashboard(now, "오늘", before)
    score = {x["name"]: x for x in d["charts"][0]["data"]}
    assert score["작업 시간"]["value"] == "1시간" and score["작업 시간"]["note"] == "이전보다 30분 많음"
    assert "30분 늘었어요" in text
    d2, text2 = wd.build_dashboard(now, "오늘", [])
    assert "note" not in {x["name"]: x for x in d2["charts"][0]["data"]}["작업 시간"]
    assert "늘었" not in text2


def test_여러_날이면_날짜별_차트():
    segs = [seg("code", "2026-12-12 09:00:00", 3600),
            seg("code", "2026-12-13 09:00:00", 1800),
            seg("chrome", "2026-12-13 20:00:00", 1200, host="youtube.com")]
    d, _ = wd.build_dashboard(segs, "최근 7일")
    days = {c["id"]: c for c in d["charts"]}["work_days"]["data"]
    assert days == [{"name": "12/12", "value": 60, "break": 0}, {"name": "12/13", "value": 30, "break": 20}]
    one, _ = wd.build_dashboard(segs[:1], "오늘")
    assert "work_days" not in {c["id"] for c in one["charts"]}


def test_예전_이름과_새_이름은_한_줄로_합친다():
    d, _ = wd.build_dashboard([seg("Visual Studio Code", "2026-12-13 09:00:00", 600), seg("Code", "2026-12-13 10:00:00", 600),
                               seg("KakaoTalk(32-bit)", "2026-12-13 11:00:00", 300)], "어제")
    places = {x["name"]: x["value"] for c in d["charts"] if c["id"] == "work_places" for x in c["data"]}
    assert places == {"VS Code": 20, "카카오톡": 5}


def test_오늘은_어제도_같은_시각까지만_비교():
    now = [seg("code", "2026-12-13 09:00:00", 3600)]
    before = [seg("code", "2026-12-12 09:00:00", 3600), seg("code", "2026-12-12 20:00:00", 3600)]
    d, text = wd.build_dashboard(now, "오늘", before, prev_until="12:00:00")
    assert d["charts"][0]["data"][0]["note"] == "이전과 같음"
    d2, _ = wd.build_dashboard(now, "오늘", before)
    assert d2["charts"][0]["data"][0]["note"] == "이전보다 1시간 적음"


def test_팀_채널에서는_기록을_읽지도_않는다(monkeypatch):
    read = []
    monkeypatch.setenv("BRAIN_CLICKHOUSE_URL", "http://x")
    monkeypatch.setattr(wd, "fetch_segments", lambda *a, **k: read.append(a) or [
        {"app": "Code", "title": "비밀 제목", "host": "", "category": "work", "start": "2026-12-15 10:00:00", "seconds": 600}])
    dash, text = wd.make_for_chat("u", "어제 작업 대시보드", False)
    assert dash == {} and text == wd.TEAM_NOTICE and not read
    dash, _ = wd.make_for_chat("u", "어제 작업 대시보드", True)
    assert dash["charts"] and read


def _chart(d, cid):
    return {c["id"]: c for c in d["charts"]}[cid]["data"]


def test_기록이_없는_날도_자리를_둔다():
    segs = [seg("code", "2026-12-12 09:00:00", 3600), seg("code", "2026-12-14 09:00:00", 1800)]
    d, _ = wd.build_dashboard(segs, "최근 3일", period=(dt.date(2026, 12, 12), dt.date(2026, 12, 14)))
    days = _chart(d, "work_days")
    assert [x["name"] for x in days] == ["12/12", "12/13", "12/14"] and [x.get("empty", False) for x in days] == [False, True, False]
    score = d["charts"][0]["data"][0]
    assert score["value"] == "45분" and "기록이 있는 2일 기준" in score["note"]      # 빈 날로 평균을 깎지 않는다


def test_자정을_넘겨도_이어진_시간만_그린다():
    night = [seg("code", "2026-12-12 23:10:00", 7200)]
    one, _ = wd.build_dashboard(night, "어제", period=(dt.date(2026, 12, 12), dt.date(2026, 12, 12)))
    assert _chart(one, "work_hours") == [{"name": "23시", "value": 50}, {"name": "0시", "value": 60}, {"name": "1시", "value": 10}]
    week, _ = wd.build_dashboard(night + [seg("code", "2026-12-13 21:00:00", 600)], "최근 7일")
    assert [x["name"] for x in _chart(week, "work_hours")] == ["21시", "22시", "23시", "0시", "1시"]


def test_활동_대시보드_알아보기():
    d, _ = wd.build_dashboard([seg("code", "2026-12-12 09:00:00", 3600)], "어제")
    assert wd.is_activity(d) and not wd.is_activity({"charts": [{"id": "chart_1"}]}) and not wd.is_activity(None) and not wd.is_activity({})
