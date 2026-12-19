"""링크 요약 발췌 (ai_core/link_digest.py)."""
from ai_core import link_digest as ld

PAGE = """파이썬
파이썬은 1991년 귀도 반 로섬이 발표한 고급 프로그래밍 언어이다.
파이썬은 플랫폼에 독립적이며 인터프리터식, 객체지향적, 동적 타이핑 대화형 언어이다.
파이썬 2.0은 2000년에 나왔고 가비지 컬렉션과 유니코드를 지원했다.
파이썬 3.0은 2008년에 나왔으며 2.x 버전과 하위 호환되지 않는다.
파이썬은 들여쓰기로 블록을 구분하여 코드를 읽기 쉽게 한다.
파이썬은 들여쓰기로 블록을 구분해서 코드를 읽기 쉽게 만든다.
많은 회사와 단체가 파이썬을 웹 개발, 데이터 분석, 인공지능에 쓴다.
메뉴 보기"""


def test_split_drops_short_lines():
    s = ld.split(PAGE)
    assert "메뉴 보기" not in s and "파이썬" not in s
    assert any("1991년" in x for x in s)


def test_pick_keeps_order_and_skips_near_duplicates():
    s = ld.split(PAGE)
    idx = ld.pick(s, "요약해줘", k=7)
    assert idx == sorted(idx)
    chosen = [s[i] for i in idx]
    assert sum("들여쓰기" in x for x in chosen) == 1


def test_pick_prefers_what_the_user_asked():
    s = ld.split(PAGE)
    chosen = [s[i] for i in ld.pick(s, "https://x.org 여기서 3.0 호환성만 알려줘", k=2)]
    assert any("3.0" in x for x in chosen)


def test_check_replaces_wrong_number_and_invented_items():
    ex = ld.split(PAGE)[:4]
    answer = "- 파이썬은 1991년에 발표됐어요.\n- 파이썬 3.0은 2010년에 나왔어요.\n- 커피 원두는 에티오피아에서 처음 재배됐어요."
    fixed, changed = ld.check(answer, ex, PAGE)
    assert "1991년에 발표됐어요" in fixed                     # 맞는 항목은 그대로
    assert "2010" not in fixed and "2008년" in fixed           # 틀린 숫자는 원문 문장으로
    assert "커피" not in fixed                                  # 지어낸 항목은 빠진다
    assert len(changed) == 2


def test_check_falls_back_to_excerpts_when_model_wrote_nothing():
    ex = ld.split(PAGE)[:3]
    fixed, _ = ld.check("", ex, PAGE)
    assert fixed.count("- ") == 3


def test_summarize_survives_model_failure():
    def boom(_):
        raise TimeoutError
    out = ld.summarize({"text": PAGE, "title": "파이썬"}, "요약해줘", boom)
    assert out["answer"].startswith("- ") and out["excerpts"]


def test_prompt_contains_only_excerpts():
    p = ld.prompt(["가나다라마바사 문장."], "요약해줘", "제목")
    assert "가나다라마바사" in p and "발췌에 적힌 그대로" in p


def test_cache_reuses_until_ttl():
    ld._cache.clear()
    calls = []
    t = [1000.0]
    make = lambda: calls.append(1) or "page"
    assert ld.cached("k", make, now=lambda: t[0]) == "page"
    ld.cached("k", make, now=lambda: t[0])
    assert len(calls) == 1
    t[0] += ld.CACHE_TTL + 1
    ld.cached("k", make, now=lambda: t[0])
    assert len(calls) == 2
