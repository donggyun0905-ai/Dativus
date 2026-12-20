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


def test_parse_drops_results_without_korean():
    rows = ce.parse("- React Monitoring: Detect performance issues faster with Datadog.\n- React 정리: 컴포넌트를 재사용한다. (https://a.com)")
    assert [r["title"] for r in rows] == ["React 정리"]


def test_clean_drops_date_and_cuts_long_sentences():
    assert ce.clean("Jul 15, 2026 · Vue는 배우기 쉽다.") == "Vue는 배우기 쉽다."
    assert ce.clean("June 20, 2026 - 독립 배포가 된다.") == "독립 배포가 된다."
    assert ce.clean("네이...: Dec 5, 2026 · React는 빠르다.") == "React는 빠르다."
    long = "가나다라마바사 " * 40
    assert len(ce.clean(long)) <= ce.SENT_CHARS + 1


def test_kind_sorts_pros_and_cons():
    assert ce.kind("React의 단점은 처음 설정이 복잡하다는 점이다.") == "단점"
    assert ce.kind("Vue.js의 장점은 진입장벽이 낮다는 것이다.") == "장점"
    assert ce.kind("프로젝트가 커지면 상태 관리가 어렵고 복잡하다.") == "단점"
    assert ce.kind("배우기 쉽고 빠르게 만들 수 있다.") == "장점"
    assert ce.kind("Vue는 2014년에 처음 공개되었다.") == "특징"


def test_group_per_option_skips_intro_sentences():
    lines = [{"n": 1, "opt": "Vue", "title": "t", "body": "Vue를 사용하는 이유와 그 장단점을 아래에 정리해드릴게요.", "url": ""},
             {"n": 2, "opt": "Vue", "title": "t", "body": "Jul 1, 2025 · 진입장벽이 낮아 배우기 쉽다.", "url": ""},
             {"n": 3, "opt": "React", "title": "t", "body": "JSX 문법 때문에 처음 배우기가 어렵다는 단점이 있다.", "url": ""}]
    g = ce.group(lines, OPTS)
    assert g["Vue"]["장점"] == [("진입장벽이 낮아 배우기 쉽다.", 2)]
    assert g["React"]["단점"][0][1] == 3
    assert not g["Vue"]["특징"]
    meta = [{"n": 1, "opt": "React", "title": "t", "url": "",
             "body": "이번엔 React를 실제로 쓸 때 좋은 점(장점)과 어려운 점(단점)을 솔직하게 알아볼게요."},
            {"n": 2, "opt": "React", "title": "t", "url": "", "body": "둘의 차이를 아는 것이 MSA의 장단점을 판단하는 출발점입니다."}]
    assert not any(ce.group(meta, OPTS)["React"].values())


def test_pick_schema_and_check():
    s = ce.pick_schema(OPTS, 3)
    assert s["properties"]["추천"]["enum"] == ["React", "Vue", ce.PICK_ANY]
    assert s["properties"]["근거"]["enum"] == [0, 1, 2, 3]
    lines = ce.gather("React랑 Vue 비교", OPTS, fake_search)
    ok = ce.check_pick({"추천": "Vue", "이유": "진입장벽이 낮아 배우기 쉽다.", "근거": 3}, OPTS, lines, word_sim)
    assert ok == {"pick": "Vue", "reason": "진입장벽이 낮아 배우기 쉽다", "ref": 3}
    bad = ce.check_pick({"추천": "React", "이유": "대기업이 모두 쓴다", "근거": 1}, OPTS, lines, word_sim)
    assert bad == {"pick": "React", "reason": "", "ref": None}
    odd = ce.check_pick({"추천": "Angular", "이유": "", "근거": 0}, OPTS, lines, word_sim)
    assert odd["pick"] == ce.PICK_ANY
    no_ev = {"React": {"장점": [("빠르다", 1)], "단점": [], "특징": []}, "Vue": {"장점": [], "단점": [], "특징": []}}
    assert ce.check_pick({"추천": "Vue", "이유": "", "근거": 0}, OPTS, lines, word_sim, no_ev)["pick"] == ce.PICK_ANY


def test_render_list_marks_and_sources():
    lines = ce.gather("React랑 Vue 비교", OPTS, fake_search)
    g = {"React": {"장점": [("생태계가 넓고 라이브러리가 많다.", 1)], "단점": [], "특징": []},
         "Vue": {"장점": [("진입장벽이 낮아 배우기 쉽다.", 3)], "단점": [], "특징": []}}
    out = ce.render(g, OPTS, {"pick": "Vue", "reason": "배우기 쉽다", "ref": 3}, lines)
    assert "**React**\n- 장점: 생태계가 넓고 라이브러리가 많다. [1]" in out
    assert "- 장점: 진입장벽이 낮아 배우기 쉽다. [2]" in out
    assert "**추천:** Vue. 배우기 쉽다 [2]." in out
    assert "1. React 장단점 — https://a.com/r" in out and "a.com/r2" not in out
    empty = {"React": {"장점": [], "단점": [], "특징": []}, "Vue": g["Vue"]}
    any_pick = ce.render(empty, OPTS, {"pick": ce.PICK_ANY, "reason": "", "ref": None}, lines)
    assert "- 찾은 근거가 없어요" in any_pick and "상황에 맞게" in any_pick


def test_evidence_shape_for_cites():
    lines = ce.gather("React랑 Vue 비교", OPTS, fake_search)
    ev = ce.evidence(lines)
    assert ev[0]["kind"] == "web" and "생태계" in ev[0]["text"]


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


def test_list_part_is_prefix_of_render_whatever_the_pick():
    opts = ["A", "B"]
    lines = [{"n": 1, "opt": "A", "title": "t1", "url": "u1", "body": "b"},
             {"n": 2, "opt": "B", "title": "t2", "url": "", "body": "b"}]
    grouped = {"A": {"장점": [("빠르다", 1)], "단점": [], "특징": []},
               "B": {"장점": [], "단점": [("느리다", 2)], "특징": []}}
    head = ce.list_part(grouped, opts, lines)
    assert "**추천:**" not in head and "빠르다 [1]" in head and "느리다 [2]" in head
    for pick in ({"pick": "A", "reason": "빠르다", "ref": 1}, {"pick": "B", "reason": "", "ref": None},
                 {"pick": ce.PICK_ANY, "reason": "", "ref": None}):
        assert ce.render(grouped, opts, pick, lines).startswith(head)


def test_render_same_url_gets_one_number():
    """12/20: 같은 글에서 뽑은 근거 세 줄이 2·3·4번으로 따로 나오고 목록에 같은 주소가 세 번."""
    lines = [{"n": 1, "opt": "A", "title": "A 글", "body": "A는 쉽다", "url": "https://a.example/1"},
             {"n": 2, "opt": "B", "title": "B 글", "body": "B는 어렵다", "url": "https://b.example/1"},
             {"n": 3, "opt": "B", "title": "B 글", "body": "B는 복잡하다", "url": "https://b.example/1"}]
    grouped = {"A": {"장점": [("A는 쉽다", 1)], "단점": [], "특징": []},
               "B": {"장점": [], "단점": [("B는 어렵다", 2), ("B는 복잡하다", 3)], "특징": []}}
    out = ce.render(grouped, ["A", "B"], {"pick": "A", "reason": "쉽다", "ref": 1}, lines)
    assert "B는 어렵다 [2]" in out and "B는 복잡하다 [2]" in out and "[3]" not in out
    assert out.count("https://b.example/1") == 1


def test_topic_drops_particles_after_option_names():
    """12/20: 'MySQL이랑 PostgreSQL 중에 뭐가 나아?'의 주제가 '이'로 남아 'PostgreSQL 이 장점 단점'으로 검색."""
    q = "MySQL이랑 PostgreSQL 중에 뭐가 나아?"
    assert ce.topic(q, ["MySQL", "PostgreSQL"]) == ""
    assert ce.search_queries(q, ["MySQL", "PostgreSQL"]) == ["MySQL 장점 단점", "PostgreSQL 장점 단점"]


def test_gather_retries_option_left_without_evidence():
    """한쪽 선택지 검색이 비면(엔진이 백과 결과만 주는 등) 다른 말로 한 번 더 찾는다."""
    asked = []

    def search(q):
        asked.append(q)
        if q.startswith("B") and "장단점" not in q:
            return ""
        name = q.split()[0]
        return (f"- {name} 글: {name}는 배우기 쉬운 장점이 있습니다 (https://{name}.example/1)\n"
                f"- {name} 글2: {name}는 설정이 복잡한 단점이 있습니다 (https://{name}.example/2)")

    lines = ce.gather("A랑 B 비교", ["A", "B"], search)
    assert any(q.startswith("B") and "장단점" in q for q in asked)
    assert sum(1 for l in lines if l["opt"] == "B") >= 2


def test_clean_drops_heading_bullets_and_question_tail():
    """12/20 서버 근거 줄: 글머리 번호, 목록이 붙은 문장, 끝의 물음 문장."""
    assert ce.clean("MySQL의 장점 1. 사용 및 학습 용이성 MySQL은 배우기 쉽습니다.").startswith("사용 및 학습")
    assert ce.clean("MySQL은 오래 쓰인 RDBMS입니다. 하지만 과연 MySQL이 최적의 선택일까요?") == "MySQL은 오래 쓰인 RDBMS입니다."
    assert ce.clean("React는 바뀐 부분만 빠르게 보여줄 수 있음 • Component 개념 리액트는") == "React는 바뀐 부분만 빠르게 보여줄 수 있음"


def test_group_needs_name_for_plain_features_and_keeps_heading_kind():
    lines = [{"n": 1, "opt": "Kafka", "title": "", "url": "",
              "body": "1000명의 손님을 감당하기 위해서는, 여러명의 알바생이 분업하여 일하는게 가장 효과적일 것이다."},
             {"n": 2, "opt": "MySQL", "title": "", "url": "",
              "body": "MySQL의 장점 1. 사용 및 학습 용이성 MySQL은 개발자에게 인기 있는 선택입니다."},
             {"n": 3, "opt": "Kafka", "title": "", "url": "",
              "body": "Kafka는 메시지를 디스크에 저장해 여러 소비자가 다시 읽을 수 있다."}]
    g = ce.group(lines, ["Kafka", "MySQL"])
    assert g["Kafka"]["특징"] == [("Kafka는 메시지를 디스크에 저장해 여러 소비자가 다시 읽을 수 있다.", 3)]
    assert g["MySQL"]["장점"] and g["MySQL"]["장점"][0][1] == 2


def test_clean_drops_broken_chars():
    assert "\ufffd" not in ce.clean("사이트 관리\ufffd\ufffd자에게 문의해 주세요 오류 메시지는 서버 문제를 뜻합니다.")


def test_group_keeps_unnamed_feature_from_single_topic_page_and_drops_footnotes():
    """12/20 PR 58 뒤: Redis 글의 이름 없는 특징 문장까지 빠져 Redis 근거가 비었다."""
    lines = [{"n": 1, "opt": "Redis", "title": "Redis란 무엇인가", "url": "",
              "body": "인메모리 데이터 구조 저장소로 키-값 데이터를 다룬다."},
             {"n": 2, "opt": "Redis", "title": "Redis와 Memcached 비교", "url": "",
              "body": "인메모리 캐시는 디스크보다 훨씬 빠르게 응답한다."},
             {"n": 3, "opt": "Memcached", "title": "Memcached", "url": "",
              "body": "[2] Memcached는 리눅스와 윈도우에서 실행된다. [2]"},
             {"n": 4, "opt": "Memcached", "title": "Memcached란", "url": "",
              "body": "Memcached의 작동 원리와 캐시 관리 과정을 자세히 설명합니다."}]
    g = ce.group(lines, ["Redis", "Memcached"])
    assert [n for _, n in g["Redis"]["특징"]] == [1]
    assert g["Memcached"]["특징"] == [("Memcached는 리눅스와 윈도우에서 실행된다.", 3)]


def test_clean_drops_ellipsis_marks():
    assert ce.clean("... Redis는 데이터를 메모리에 저장한다.") == "Redis는 데이터를 메모리에 저장한다."
    assert ce.clean("Memcached ... Memcached는 범용 분산 캐시 시스템이다.") == "Memcached는 범용 분산 캐시 시스템이다."
    assert ce.clean("Redis는 빠르다 ... 특히 Django 서버에서") == "Redis는 빠르다 특히 Django 서버에서"


def test_group_drops_teaser_lines():
    """12/20 서버: 'MySQL은 … 다음의 세 가지 주요 이점을 제공합니다.'처럼 내용 없는 예고 문장."""
    bodies = ["MySQL은 기능이 적을 수는 있지만, 다음과 같이 대다수가 필요로 하는 기능의 효율을 높입니다:",
              "MySQL은 안정성과 성능을 개선하는 다음의 세 가지 주요 이점을 제공합니다.",
              "MySQL은 경쟁사 대비 세 가지 주요 단점을 갖고 있습니다.",
              "MySQL은 워드프레스 같은 웹 빌더에서 원클릭으로 설치하는 경우가 많습니다."]
    lines = [{"n": i + 1, "opt": "MySQL", "title": "MySQL이란", "url": "", "body": b} for i, b in enumerate(bodies)]
    g = ce.group(lines, ["MySQL", "MongoDB"])
    kept = [n for k in g["MySQL"] for _, n in g["MySQL"][k]]
    assert kept == [4]
