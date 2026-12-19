"""비교표 칸마다 근거 (ai_core/compare_evidence.py)."""
from ai_core import compare_evidence as ce

OPTS = ["React", "Vue"]
CRIT = ("장점", "단점")
SEARCH = {
    "React": "- React 장단점: 생태계가 넓고 라이브러리가 많다. JSX 학습 곡선이 있다. (https://a.com/r)\n"
             "- React SEO: 초기 로딩이 느릴 수 있다. (https://a.com/r2)",
    "Vue": "- Vue.js의 장점: 진입장벽이 낮아 배우기 쉽다. (https://b.com/v)",
}


def fake_search(q):
    return SEARCH["React" if q.startswith("React") else "Vue"]


def word_sim(a, b):
    """낱말 겹침으로 흉내 낸 유사도."""
    wa, wb = set(a.replace(":", " ").split()), set(b.replace(":", " ").split())
    return len(wa & wb) / (len(wa) or 1)


def test_topic_and_queries():
    q = "React랑 Vue 중 사내 관리자 페이지에는 뭐가 나아?"
    assert ce.topic(q, OPTS) == "사내 관리자 페이지"
    assert ce.search_queries(q, OPTS) == ["React 사내 관리자 페이지 장점 단점", "Vue 사내 관리자 페이지 장점 단점"]


def test_gather_numbers_lines_and_survives_search_error():
    lines = ce.gather("React랑 Vue 비교", OPTS, fake_search)
    assert [(l["n"], l["opt"]) for l in lines] == [(1, "React"), (2, "React"), (3, "Vue")]
    assert lines[0]["url"] == "https://a.com/r"

    def broken(q):
        raise TimeoutError
    assert ce.gather("React랑 Vue 비교", OPTS, broken) == []


def test_schema_only_allows_existing_numbers():
    s = ce.schema(OPTS, CRIT, 3)
    assert s["properties"]["React"]["properties"]["장점"]["properties"]["근거"]["enum"] == [0, 1, 2, 3]
    assert s["properties"]["추천"]["enum"] == OPTS


def test_verify_keeps_supported_cells_and_blanks_the_rest():
    lines = ce.gather("React랑 Vue 비교", OPTS, fake_search)
    data = {
        "React": {"장점": {"값": "생태계가 넓다", "근거": 1}, "단점": {"값": "초기 로딩이 느릴 수 있다.", "근거": 2}},
        # 근거 3은 Vue 줄이 아니라 React 줄을 가리켜야 맞는데 Vue 줄(3)을 React 칸에 쓰면 안 된다
        "Vue": {"장점": {"값": "진입장벽이 낮아 배우기 쉽다.", "근거": 3}, "단점": {"값": "초기 설정이 오래 걸림", "근거": 1}},
        "추천": "Vue", "이유": "진입장벽이 낮아 배우기 쉽다.", "이유근거": 3,
    }
    v = ce.verify(data, OPTS, CRIT, lines, word_sim)
    assert v["cells"]["React"]["단점"] == ("초기 로딩이 느릴 수 있다.", 2)
    assert v["cells"]["Vue"]["장점"][1] == 3
    assert v["cells"]["Vue"]["단점"] == (ce.NO_EVIDENCE, None)     # React 줄로 Vue 칸을 받칠 수 없다
    assert v["pick"] == "Vue" and v["reason_ref"] == 3
    assert v["dropped"] >= 1


def test_unsupported_reason_is_dropped_but_pick_stays():
    lines = ce.gather("React랑 Vue 비교", OPTS, fake_search)
    data = {"React": {}, "Vue": {}, "추천": "React", "이유": "대기업이 모두 쓴다", "이유근거": 1}
    v = ce.verify(data, OPTS, CRIT, lines, word_sim)
    assert v["pick"] == "React" and v["reason"] == "" and v["kept"] == 0


def test_render_marks_and_lists_only_used_sources():
    lines = ce.gather("React랑 Vue 비교", OPTS, fake_search)
    v = {"cells": {"React": {"장점": ("생태계", 1), "단점": (ce.NO_EVIDENCE, None)},
                   "Vue": {"장점": ("쉬움", 3), "단점": (ce.NO_EVIDENCE, None)}},
         "pick": "Vue", "reason": "배우기 쉽다", "reason_ref": 3}
    out = ce.render(v, OPTS, CRIT, lines)
    assert "| 장점 | 생태계 [1] | 쉬움 [2] |" in out
    assert "| 단점 | 근거 없음 | 근거 없음 |" in out
    assert "**추천:** Vue. 배우기 쉽다 [2]." in out
    assert "1. React 장단점 — https://a.com/r" in out and "2. Vue.js의 장점 — https://b.com/v" in out
    assert "a.com/r2" not in out


def test_evidence_shape_for_cites():
    lines = ce.gather("React랑 Vue 비교", OPTS, fake_search)
    ev = ce.evidence(lines)
    assert ev[0]["kind"] == "web" and "생태계" in ev[0]["text"]


def test_placeholder_values_are_not_cells():
    assert ce.placeholder("값", "React", ("장점",))
    assert ce.placeholder("리액트", "React", ("장점",))
    assert ce.placeholder("Vue.js", "Vue", ("장점",))
    assert ce.placeholder("장점", "Vue", ("장점",))
    assert not ce.placeholder("배우기 쉽다", "Vue", ("장점",))
    lines = ce.gather("React랑 Vue 비교", OPTS, fake_search)
    data = {"React": {"장점": {"값": "값", "근거": 1}}, "Vue": {"장점": {"값": "Vue.js", "근거": 3}}}
    v = ce.verify(data, OPTS, CRIT, lines, lambda a, b: 1.0)
    assert v["kept"] == 0


def test_cell_words_must_appear_in_line():
    lines = ce.gather("React랑 Vue 비교", OPTS, fake_search)
    data = {"Vue": {"단점": {"값": "초기 설정이 오래 걸림", "근거": 3}}}
    v = ce.verify(data, ["Vue"], ("단점",), lines, lambda a, b: 1.0)   # 유사도가 높아도 낱말이 없으면 비운다
    assert v["cells"]["Vue"]["단점"] == (ce.NO_EVIDENCE, None)


def test_repeated_and_echoed_values_are_blanked():
    lines = ce.gather("React랑 Vue 비교", OPTS, fake_search)
    data = {"React": {"장점": {"값": "생태계가 넓고 라이브러리가 많다", "근거": 1},
                      "단점": {"값": "생태계가 넓고 라이브러리가 많다", "근거": 1}},
            "Vue": {"장점": {"값": "관리자 페이지", "근거": 3}}}
    v = ce.verify(data, OPTS, CRIT, lines, lambda a, b: 1.0, query="React랑 Vue 중 관리자 페이지에는 뭐가 나아?")
    assert v["cells"]["React"]["장점"][1] == 1
    assert v["cells"]["React"]["단점"] == (ce.NO_EVIDENCE, None)
    assert v["cells"]["Vue"]["장점"] == (ce.NO_EVIDENCE, None)


def test_reason_is_cut_to_first_sentence():
    assert ce._short("배우기 쉽다. 그리고 아주 긴 이야기가 이어진다.") == "배우기 쉽다"
    assert len(ce._short("가" * 300)) == ce.REASON_CHARS


PAGES = {
    "https://a.com/r": {"title": "React 정리", "text": "메뉴\nReact는 컴포넌트를 재사용할 수 있어 큰 화면을 나눠 만들기 쉽다.\n"
                        "React의 단점은 상태 관리 라이브러리를 따로 골라야 해서 처음 설정이 복잡하다는 점이다.\n"
                        "오늘 점심은 김치찌개를 먹었는데 아주 맛있었다고 적어 둔다."},
}


def fake_read(url):
    if url not in PAGES:
        raise TimeoutError
    return PAGES[url]


def test_gather_uses_page_sentences_and_falls_back_to_snippets():
    lines = ce.gather("React랑 Vue 비교", OPTS, fake_search, read=fake_read)
    react = [l for l in lines if l["opt"] == "React"]
    vue = [l for l in lines if l["opt"] == "Vue"]
    assert any("상태 관리" in l["body"] for l in react)          # 본문에서 단점 문장을 가져왔다
    assert not any("김치찌개" in l["body"] for l in lines)       # 장단점과 상관없는 문장은 안 고른다
    assert vue and vue[0]["body"].startswith("진입장벽")         # 본문을 못 읽으면 검색 요약
    assert [l["n"] for l in lines] == list(range(1, len(lines) + 1))
