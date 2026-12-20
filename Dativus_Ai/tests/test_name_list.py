"""추천 목록 — 검색에서 찾은 이름만 (모델·검색 없이)."""
from ai_core import name_list as nl

SEARCH = "\n".join([
    "- 친구랑 보기 좋은 영화 추천 BEST5: Feb 10, 2026 ... 1. 더 퍼스트 슬램덩크(2022). 관람 가능한 ott> 넷플릭스 · "
    "2. 메이즈러너 (2014) · 3. 짱구는 못말려 ... (https://m.blog.example/1)",
    "- 영화 고르는 법: 늘 하던 대화는 “그거 봤어”, “아무거나”. 영화 고르기 어렵죠. (https://ex.com/2)",
])
PAGE = ("친구랑 볼 영화를 골라 봤어요.\n"
        "- 극한직업. 치킨집을 차린 형사들 이야기라 치킨 먹으면서 보면 딱이에요. Viewers에서 점수 매기기\n"
        "- 부산행. 좀비 영화지만 무섭기만 한 게 아니라 끝까지 손에 땀을 쥐게 해요.\n"
        "- 얼마나 집중해서 볼까요? 치킨 먹고 수다 떠는 자리라면 가벼운 영화가 좋아요.\n"
        "- 비공개 그룹을 만들어요. 초대한 사람만 들어와요.\n")


def test_category_and_count():
    assert nl.category("친구랑 볼 영화 추천해줘") == "영화"
    assert nl.category("이직 준비할 때 읽을 책 세 권 추천해줘") == "책"
    assert nl.category("비 오는 날 듣기 좋은 노래 추천해줘") == "노래"
    assert nl.category("파이썬 리스트 뒤집는 법") is None
    assert nl.category("영화 산업의 역사 설명해줘") is None          # 목록 요청이 아님
    assert nl.category("아까 말한 영화 다시 추천해줘") is None      # 앞 대화를 가리키면 기억 쪽
    assert nl.wanted("책 세 권 추천해줘") == 3 and nl.wanted("노래 2곡") == 2 and nl.wanted("영화 추천") == nl.MAX_PICK
    assert nl.wanted("영화 10편") == nl.MAX_PICK


def test_search_queries_keep_short_words():
    assert nl.search_queries("비 오는 날 듣기 좋은 노래 추천해줘", "노래")[1] == "비 오는 날 노래 추천"
    assert nl.search_queries("3년 차 백엔드 개발자가 이직 준비할 때 읽을 책 세 권 추천해줘", "책")[1] == "백엔드 개발자 이직 책 추천"


def test_names_from_numbered_bullets_and_brackets():
    names = nl.names_in(SEARCH + "\n" + PAGE)
    for n in ("더 퍼스트 슬램덩크", "메이즈러너", "극한직업", "부산행"):
        assert n in names
    assert "얼마나 집중해서 볼까요" not in names and "비공개 그룹을 만들어요" not in names
    assert nl.names_in("『객체지향의 사실과 오해』와 《이펙티브 자바》, 6월 16일") == ["객체지향의 사실과 오해", "이펙티브 자바"]


def test_song_names_are_artist_dash_title():
    text = "1. 이소라 - rainy days and mondays 2. 폴킴 – 비. 00:00 헤이즈 - 비오는 날에 04:22 서영은 - 비오는 거리"
    names = nl.names_in(text, "노래")
    for n in ("이소라 - rainy days and mondays", "폴킴 - 비", "헤이즈 - 비오는 날에", "서영은 - 비오는 거리"):
        assert n in names


def test_gather_ranks_strong_names_and_notes_come_from_text():
    def search(q):
        return SEARCH
    cands, sources = nl.gather("친구랑 볼 영화 추천해줘", search, read=lambda url: {"text": PAGE, "title": "영화 목록"}, kind="영화")
    names = [c["name"] for c in cands]
    assert names.index("극한직업") < len(names) and "그거 봤어" not in names[:4]
    c = next(c for c in cands if c["name"] == "극한직업")
    assert c["note"].startswith("치킨집을 차린 형사들 이야기")
    assert all(c["name"] in sources[c["src"] - 1]["text"] for c in cands)   # 모든 이름이 그 출처 글에 있다


def test_gather_retries_empty_search_once():
    calls = []
    def search(q):
        calls.append(q)
        return "" if len(calls) <= 2 else SEARCH
    cands, _ = nl.gather("친구랑 볼 영화 추천해줘", search, kind="영화")
    assert len(calls) == 4 and cands


def test_check_pick_only_candidates_and_render():
    cands = [{"name": "극한직업", "src": 2, "note": "치킨집을 차린 형사들 이야기예요.", "hits": 2},
             {"name": "부산행", "src": 2, "note": "", "hits": 2}]
    picked = nl.check_pick({"고른": ["미스터 위키", "부산행", "부산행", "극한직업"]}, cands, 3)
    assert [c["name"] for c in picked] == ["부산행", "극한직업"]          # 지어낸 이름은 빠진다
    sources = [{"n": 1, "title": "a", "url": "", "text": ""}, {"n": 2, "title": "영화 목록", "url": "https://v", "text": ""}]
    text = nl.render("영화", picked, sources)
    assert "- **부산행** [1]" in text and "- **극한직업** [1] — 치킨집을" in text and "1. 영화 목록 — https://v" in text
    schema = nl.pick_schema(["극한직업", "부산행"], 2)
    assert schema["properties"]["고른"]["items"]["enum"] == ["극한직업", "부산행"]


def test_not_found_particle():
    assert "영화를 알려" in nl.not_found("영화") and "책을 알려" in nl.not_found("책") and "노래를 알려" in nl.not_found("노래")


def test_short_note_after_name_and_no_particle_fragment():
    page = "- 써니. 학창 시절 친구들이 다시 모이는 이야기예요. 또 봐도 좋아요.\n《대규모 시스템 설계 기초》는 설계를 다룹니다."
    assert nl.note("써니", page) == "학창 시절 친구들이 다시 모이는 이야기예요."
    assert not nl.note("대규모 시스템 설계 기초", page).startswith("는")


def test_reads_next_pages_when_first_pages_have_no_names():
    search = "\n".join(f"- 글 {i}: 영화 이야기를 합니다 (https://ex.com/{i})" for i in range(6))
    read_urls = []
    def read(url):
        read_urls.append(url)
        return {"text": PAGE if url.endswith("/4") else "이름이 없는 글입니다.", "title": url}
    cands, _ = nl.gather("친구랑 볼 영화 추천해줘", lambda q: search, read=read, kind="영화")
    assert len(read_urls) == 6 and "극한직업" in [c["name"] for c in cands]


def test_slow_page_is_not_waited_for(monkeypatch):
    import time as _t
    monkeypatch.setattr(nl, "READ_WAIT", 0.3)
    search = "\n".join(f"- 글 {i}: 영화 이야기를 합니다 (https://ex.com/{i})" for i in range(3))
    def read(url):
        if url.endswith("/0"):
            _t.sleep(2)
        return {"text": PAGE, "title": url}
    t0 = _t.time()
    cands, _ = nl.gather("친구랑 볼 영화 추천해줘", lambda q: search, read=read, kind="영화")
    assert _t.time() - t0 < 1.5 and "극한직업" in [c["name"] for c in cands]


def test_not_caught_without_list_request_or_inside_other_words():
    for q in ("책임감 있게 일하는 법 추천해줘", "게임 이론 알려줘", "영화관 가는 길 알려줘", "곡선 그리는 법 추천",
              "음악 이론 설명해줘", "넷플릭스 해지 방법 알려줘"):
        assert nl.category(q) is None, q
    assert nl.category("넷플릭스 드라마 뭐 볼까") == "드라마"
    assert nl.category("요즘 볼만한 영화 있어?") == "영화"
    assert nl.category("잔잔한 노래 추천") == "노래"
