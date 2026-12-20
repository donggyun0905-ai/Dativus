"""되물을지 코드로 정하기 — 평가 세트의 되묻기 문항만 되묻는다."""
from ai_core import clarify
from evalset import scoring


def _cases():
    out = []
    for name in ("cases.jsonl", "cases_clarify.jsonl", "cases_clarify_holdout.jsonl"):
        out += scoring.load_cases(scoring.CASES_PATH.with_name(name))
    return out


def test_rules_match_every_clarify_case():
    wrong = []
    for c in _cases():
        exp = c["expect"]
        if exp.get("agent") != "clarify" and exp.get("agent_not") != "clarify":
            continue
        got = clarify.needs_clarify(c["query"], len(c.get("history") or []))
        if got != (exp.get("agent") == "clarify"):
            wrong.append((c["id"], c["query"], clarify.content_words(c["query"])))
    assert wrong == []


def test_other_cases_are_not_asked_back():
    asked = [c["id"] for c in _cases() if c["expect"].get("agent") != "clarify"
             and clarify.needs_clarify(c["query"], len(c.get("history") or []))]
    assert asked == []


def test_examples():
    assert clarify.needs_clarify("좋은 거 추천해줘")
    assert not clarify.needs_clarify("친구랑 볼 영화 추천해줘")
    assert not clarify.needs_clarify("자취생이 쓸 밥솥 추천해줘")
    assert not clarify.needs_clarify("심심해")
    assert not clarify.needs_clarify("더 자세히 설명해줘", history_turns=2)


def test_short_stems_do_not_eat_real_words():
    assert clarify.content_words("해시 테이블이 뭐야?") == ["해시", "테이블"]
    assert clarify.content_words("할인 쿠폰 써야 돼?") == ["할인", "쿠폰"]
    assert not clarify.needs_clarify("안녕하세요!")
