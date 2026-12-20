"""2단계 라우팅 1단계(빠른 길) — LLM·임베딩 없이."""
from ai_core import route_fast as rf


def test_rules():
    assert rf.rule_route("안녕하세요!") == ("general_agent", "greeting")
    assert rf.rule_route("고마워~") == ("general_agent", "greeting")
    assert rf.rule_route("37*48") == ("coding_math_agent", "arith")
    assert rf.rule_route("(12+5)/3은 얼마야?") == ("coding_math_agent", "arith")
    assert rf.rule_route("```py\nprint(1)\n```") [0] == "coding_math_agent"
    assert rf.rule_route("KeyError: 'name' 왜 나?")[0] == "coding_math_agent"
    assert rf.rule_route("어제 내가 뭐 했지?") == None  # records.is_records_query가 먼저 정한다
    # 애매한 건 규칙으로 안 정한다
    assert rf.rule_route("React랑 Vue 중 뭐가 나아?") is None
    assert rf.rule_route("안녕하세요 다음 분기 계획 세우는 거 도와줄래요?") is None
    assert rf.rule_route("2026") is None  # 연산자 없는 숫자
    assert rf.rule_route("") is None


def test_margin_route():
    s = {"general_agent": 0.40, "expert_agent": 0.62, "coding_math_agent": 0.45}
    assert rf.margin_route(s, 0.12) == ("expert_agent", s["expert_agent"] - s["coding_math_agent"])
    assert rf.margin_route(s, 0.20) is None


def test_fast_route_modes(monkeypatch):
    calls = []

    def scores():
        calls.append(1)
        return {"general_agent": 0.3, "expert_agent": 0.8, "coding_math_agent": 0.4}

    assert rf.fast_route("계획 세워줘", scores, how="off") is None
    assert rf.fast_route("계획 세워줘", scores, how="rules") is None
    assert not calls  # rules 모드는 임베딩을 안 부른다
    assert rf.fast_route("안녕", scores, how="on")["stage"] == "rule" and not calls
    got = rf.fast_route("계획 세워줘", scores, how="on", threshold=0.2)
    assert got == {"agent": "expert_agent", "stage": "margin", "reason": "0.400"}
    monkeypatch.setenv("ROUTE_FAST", "weird")
    assert rf.mode() == "off"
    monkeypatch.setenv("ROUTE_FAST_MARGIN", "x")
    assert rf.margin_threshold() == rf.DEFAULT_MARGIN


def test_sweep():
    rows = [
        {"expected": "general_agent", "rule": "general_agent", "scores": {}},
        {"expected": "expert_agent", "rule": None,
         "scores": {"general_agent": 0.1, "expert_agent": 0.5, "coding_math_agent": 0.2}},
        {"expected": "coding_math_agent", "rule": None,
         "scores": {"general_agent": 0.1, "expert_agent": 0.45, "coding_math_agent": 0.4}},
    ]
    t = {r["threshold"]: r for r in rf.sweep(rows, [0.0, 0.1, 1.0])}
    assert t[0.0]["decided"] == 3 and abs(t[0.0]["accuracy"] - 2 / 3) < 1e-9
    assert t[0.1]["decided"] == 2 and t[0.1]["accuracy"] == 1.0
    assert t[1.0]["decided"] == 1  # 규칙만


def test_definition_is_short_subject_only():
    from ai_core.route_fast import DEFINITION_RE as d
    for q in ("React가 뭐야?", "블록체인이 뭐야", "Kafka가 뭔가요?", "React Native가 뭐야?", "C++이 무엇인가요?"):
        assert d.match(q), q
    for q in ("원격 근무 제도를 도입할 때 위험 요소가 뭐야?", "기술 스택 선택 기준이 뭐야?", "어제 내가 본 문서가 뭐야?"):
        assert not d.match(q), q


def test_route_holdout_cases_are_valid():
    from evalset import scoring
    cases = scoring.load_cases(scoring.CASES_PATH.with_name("cases_route_holdout.jsonl"))
    assert len(cases) == 30 and scoring.validate_cases(cases) == []


def test_brief_definition_goes_to_general():
    from ai_core import route_fast as rf
    assert rf.rule_route("벡터 데이터베이스가 뭔지 한 줄로 알려줘") == ("general_agent", "brief-definition")
    assert rf.rule_route("쿠버네티스가 뭐야? 간단히") == ("general_agent", "brief-definition")
    assert rf.rule_route("쿠버네티스 도입 전략 짜줘") is None
    assert rf.rule_route("한 줄로 요약해줘") is None   # 뜻풀이가 아님


def test_brief_rule_matches_eval_expectations():
    import json, glob
    from ai_core import route_fast as rf
    bad = []
    for f in glob.glob("evalset/cases*.jsonl"):
        for line in open(f, encoding="utf-8"):
            c = json.loads(line)
            hit = rf.rule_route(c["query"])
            want = c["expect"].get("agent")
            if hit and hit[1] == "brief-definition" and want and want != hit[0]:
                bad.append(c["id"])
    assert bad == []
