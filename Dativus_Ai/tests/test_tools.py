import datetime as dt

import pytest

from ai_core import github_activity as gh
from ai_core import quick, read_link

NOW = dt.datetime(2026, 12, 16, 20, 5, tzinfo=dt.timezone(dt.timedelta(hours=9)))   # 수요일


# ── 날짜·계산 (모델 없이) ─────────────────────────────────
@pytest.mark.parametrize("q,must", [
    ("오늘 며칠이야?", "12월 16일 수요일"), ("오늘 무슨 요일이야?", "수요일"), ("지금 몇 시야?", "오후 8시 5분"),
    ("내일 무슨 요일이지?", "12월 17일 목요일"), ("어제 며칠이었어?", "12월 15일 화요일"), ("모레 날짜 알려줘", "12월 18일 금요일"),
    ("크리스마스까지 며칠 남았어?", "9일"), ("12월 31일까지 며칠 남았지?", "15일"), ("3월 1일까지 며칠 남았어?", "75일"),
    ("2027년 3월 28일까지 며칠 남았어?", "102일"), ("100일 뒤는 며칠이야?", "2027년 3월 26일"), ("12월 25일은 무슨 요일이야?", "금요일"),
])
def test_dates(q, must):
    assert must in (quick.answer(q, NOW) or ""), quick.answer(q, NOW)


@pytest.mark.parametrize("q,must", [
    ("37 곱하기 43은?", "1,591"), ("37*43", "1,591"), ("37×43은 얼마야?", "1,591"), ("(12+5)/4 계산해줘", "4.25"), ("100 나누기 3은?", "33.33"),
    ("1200의 15%는 얼마야?", "180"), ("2의 10제곱은?", "1,024예요."), ("3*7", "= 21이에요."), ("1,500,000 더하기 350,000은 얼마예요?", "1,850,000"), ("0.1+0.2", "0.3"),
    ("5 나누기 0은?", "0으로 나눌 수 없어요"), ("7 빼기 10은 몇이야?", "-3"),
])
def test_calculation(q, must):
    assert must in (quick.answer(q, NOW) or ""), quick.answer(q, NOW)


@pytest.mark.parametrize("q", [
    "오늘 회의 며칠로 잡을까?", "어제 뭐 했지?", "지금 몇 시간째 코딩했어?", "2026-12-16", "010-1234-5678", "파이썬 3.12", "9**9**9", "1부터 100까지 소수 합 구해줘",
    "프로젝트 마감까지 며칠 남았어?", "React 19 나누기", "안녕", "", "3일 전에 뭐 했어?", "13월 40일까지 며칠 남았어?", "2*3 행렬 만드는 코드 짜줘",
])
def test_not_for_quick_answers(q):
    assert quick.answer(q, NOW) is None, quick.answer(q, NOW)


def test_now_line():
    assert quick.now_line(NOW) == "오늘은 2026년 12월 16일 수요일이고, 지금은 오후 8시 5분입니다 (한국 시간)."


# ── 링크 ─────────────────────────────────────────────────
@pytest.mark.parametrize("q,url", [
    ("https://docs.python.org/3/whatsnew/3.14.html 요약해줘", "https://docs.python.org/3/whatsnew/3.14.html"),
    ("이거 읽고 핵심만 알려줘 (https://example.com/a?b=1).", "https://example.com/a?b=1"), ("https://example.com", "https://example.com"),
    ("https://example.com/글을 정리해줘", "https://example.com/글을"),
    ("https://ko.wikipedia.org/wiki/파이썬 여기서 3.0이랑 2.x 호환성은 어떻게 돼?", "https://ko.wikipedia.org/wiki/파이썬"),
    ("https://example.com/post 이 글에서 출시일이 언제야", "https://example.com/post"),
])
def test_link_to_read(q, url):
    assert read_link.link_to_read(q) == url


@pytest.mark.parametrize("q", [
    "http://localhost:8080 접속하면 에러 나는데 알려줘", "http://192.168.0.10/admin 요약해줘", "requests.get('https://a.com') 코드에서 Timeout 에러 고쳐줘",
    "ftp://a.com/x 읽어줘", "링크 요약해줘", "",
    "https://example.com 이 사이트 왜 안 열려?", "https://example.com 접속하면 오류가 뭐야?",
])
def test_not_a_link_to_read(q):
    assert read_link.link_to_read(q) is None


@pytest.mark.parametrize("ip,ok", [
    ("8.8.8.8", True), ("127.0.0.1", False), ("10.0.0.5", False), ("192.168.0.1", False), ("172.17.0.1", False), ("169.254.169.254", False),
    ("100.64.0.1", False), ("0.0.0.0", False), ("::1", False), ("fd00::1", False), ("::ffff:127.0.0.1", False), ("64:ff9b::7f00:1", False), ("2606:4700::1111", True),
])
def test_only_public_addresses(ip, ok):
    assert read_link.is_public_ip(ip) is ok


def test_a_public_name_that_points_home_is_refused(monkeypatch):
    monkeypatch.setattr(read_link.socket, "getaddrinfo", lambda *a, **k: [(2, 1, 6, "", ("8.8.8.8", 443)), (2, 1, 6, "", ("192.168.0.2", 443))])
    with pytest.raises(read_link.CannotRead):
        read_link.check_url("https://looks-public.example")
    for bad in ("file:///etc/passwd", "https://a.com:8123/", "http://user:pw@a.com/", "https:///x"):
        with pytest.raises(read_link.CannotRead):
            read_link.check_url(bad)


def test_redirects_are_checked_again(monkeypatch):
    seen = []
    monkeypatch.setattr(read_link, "check_url", lambda u: seen.append(u) or (_ for _ in ()).throw(read_link.CannotRead("안쪽 주소")) if "neo4j" in u else seen.append(u) or "8.8.8.8")
    monkeypatch.setattr(read_link, "_get_once", lambda u, ip: (302, {"location": "http://neo4j:7474/"}, b""))
    with pytest.raises(read_link.CannotRead):
        read_link.fetch("https://a.com/x")
    assert seen == ["https://a.com/x", "http://neo4j:7474/"]


# ── GitHub ───────────────────────────────────────────────
def test_github_login_is_per_user(monkeypatch):
    monkeypatch.setenv("GITHUB_LOGINS", "7:someone, 12:other-dev")
    assert gh.login_for("7") == "someone" and gh.login_for(12) == "other-dev" and gh.login_for("1") == "" and gh.login_for("") == ""
    monkeypatch.delenv("GITHUB_LOGINS")
    assert gh.login_for("7") == ""


def test_github_question():
    for q in ("이번 주에 커밋 몇 개 했어?", "어제 깃허브에 뭐 올렸어?", "이번 주에 뭐 개발했지?", "어제 코딩 뭐 했어?", "어제 뭐 했지?"):
        assert gh.is_relevant(q), q
    for q in ("어제 유튜브 얼마나 봤어?", "어제 게임 얼마나 했지?", "커밋이 뭐야?", "어제 제일 오래 본 사이트가 뭐야?"):
        assert not gh.is_relevant(q), q


def test_github_commits_are_counted_once(monkeypatch):
    def row(sha, title, at, parents=1):
        return {"sha": sha, "parents": [0] * parents, "commit": {"message": title, "author": {"date": at}}}

    def fake(path, params=None):
        if path.endswith("/repos"):
            return [{"full_name": "me/A", "pushed_at": "2026-12-15T10:00:00Z"}, {"full_name": "me/Old", "pushed_at": "2026-11-01T00:00:00Z"}]
        if path == "/repos/me/A/activity":
            return [{"timestamp": "2026-12-15T10:00:00Z", "ref": "x", "after": "s2"}, {"timestamp": "2026-12-15T09:00:00Z", "ref": "x", "after": "s1"},
                    {"timestamp": "2026-12-15T08:30:00Z", "ref": "gone", "after": "0" * 40}, {"timestamp": "2026-12-15T08:00:00Z", "ref": "main", "after": "r1"}]
        assert path == "/repos/me/A/commits" and params["author"] == "me" and params["sha"] in ("s2", "r1")
        first = row("s1" if params["sha"] == "s2" else "rebased", "첫 커밋\n\n자세히", "2026-12-15T08:00:00Z")
        return [row("s2", "둘째", "2026-12-15T10:00:00Z"), row("m", "Merge #1", "2026-12-15T09:30:00Z", 2), first] if params["sha"] == "s2" else [first]
    monkeypatch.setattr(gh, "_get", fake)
    gh.clear_cache()
    commits, partial = gh.commits("me", ["2026-12-15"])
    assert [(c["repo"], c["title"]) for c in commits] == [("A", "둘째"), ("A", "첫 커밋")] and not partial
    assert "커밋 2개를" in gh.sentence("어제", commits) and "2개 이상을" in gh.sentence("어제", commits, True)
    assert "찾지 못했어요" in gh.sentence("어제", [])
