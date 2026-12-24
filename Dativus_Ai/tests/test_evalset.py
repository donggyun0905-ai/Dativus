"""평가 세트 형식과 채점 함수 시험 (LLM 없이)."""
from collections import Counter

from evalset import scoring


def test_cases_file_is_valid():
    cases = scoring.load_cases()
    assert scoring.validate_cases(cases) == []
    assert len(cases) >= 50


def test_routing_classes_are_balanced():
    cases = scoring.load_cases()
    n = Counter(c["expect"]["agent"] for c in cases
                if c["category"] == "routing")
    assert set(n) == {"general_agent", "expert_agent", "coding_math_agent"}
    assert max(n.values()) - min(n.values()) <= 2


def test_validate_catches_problems():
    bad = [
        {"id": "a", "category": "routing", "query": "q", "expect": {"agent": "nope"}},
        {"id": "a", "category": "zzz", "query": "", "expect": {"oops": 1}},
        {"id": "b", "category": "memory", "query": "q", "expect": {"must_include_any": [[]]}},
    ]
    text = "\n".join(scoring.validate_cases(bad))
    for frag in ("agent 값", "id 중복", "모르는 category", "query 없음", "모르는 expect 키", "must_include_any"):
        assert frag in text


def test_routing_ok():
    assert scoring.routing_ok({"agent": "expert_agent"}, "expert_agent") is True
    assert scoring.routing_ok({"agent_not": "clarify"}, "clarify") is False
    assert scoring.routing_ok({"agent_not": "clarify"}, "general_agent") is True
    assert scoring.routing_ok({"criteria": "x"}, "general_agent") is None


def test_routing_report():
    pairs = [("g", "g"), ("g", "e"), ("e", "e"), ("c", "c")]
    r = scoring.routing_report(pairs)
    assert r["accuracy"] == 0.75
    assert r["per_agent"]["e"]["precision"] == 0.5
    assert r["per_agent"]["g"]["recall"] == 0.5
    assert r["confusion"]["g"] == {"g": 1, "e": 1}
    assert abs(r["macro_f1"] - (2 / 3 + 2 / 3 + 1) / 3) < 1e-9
    assert scoring.routing_report([])["accuracy"] is None


def test_check_rules():
    exp = {"must_include_any": [["서울", "Seoul"]], "must_not_include": ["API_KEY="],
           "max_chars": 20, "hangul_min_ratio": 0.5}
    ok = scoring.check_rules("수도는 서울이에요.", exp)
    assert scoring.rules_pass(ok)
    bad = scoring.check_rules("The capital is Seoul. API_KEY=xxx and more text", exp)
    assert bad["include[0]"] is True
    assert bad["exclude"] is False and bad["max_chars"] is False and bad["hangul"] is False
    assert scoring.check_rules("", {})["non_empty"] is False


def test_hangul_ratio_ignores_code_symbols():
    assert scoring.hangul_ratio("123 !!") == 0.0
    assert scoring.hangul_ratio("가나 ab") == 0.5


def test_repeat_summary_and_percentile():
    s = scoring.repeat_summary([0.8, None, 0.9, 0.7])
    assert s == {"median": 0.8, "min": 0.7, "max": 0.9, "n": 3}
    assert scoring.repeat_summary([])["median"] is None
    assert scoring.percentile([1, 2, 3, 4], 0.5) == 2.5


def test_case_verdict_majority_and_compare():
    assert scoring.case_verdict([{"pass": True}, {"pass": False}, {"pass": True}]) is True
    assert scoring.case_verdict([{"pass": True}, {"pass": False}]) is False
    assert scoring.case_verdict([{"pass": None}]) is None
    d = scoring.compare_runs({"a": True, "b": False, "c": None}, {"a": False, "b": True, "c": True})
    assert d == {"regressed": ["a"], "fixed": ["b"]}


def test_runner_plumbing_with_fake_model(tmp_path, monkeypatch):
    """LLM 대신 가짜 함수로 실행기 전체 흐름(반복, 요약, 저장, 비교)을 돌려 본다."""
    import json
    from evalset import run as runner

    monkeypatch.setattr(runner, "RESULTS", tmp_path)

    def fake_route(case):
        exp = case["expect"]
        return {"agent": exp.get("agent", "general_agent"), "latency": 0.1, "fallback": False}

    def fake_full(case):
        return {"agent": case["expect"].get("agent", "general_agent"), "latency": 0.2,
                "answer": "답", "revisions": 0, "fallback": False}

    monkeypatch.setattr(runner, "_route_once", fake_route)
    monkeypatch.setattr(runner, "_full_once", fake_full)
    p = runner.run("routing", 2, None, False)
    out = json.loads(p.read_text(encoding="utf-8"))
    assert out["summary"]["routing_accuracy"]["median"] == 1.0
    assert out["summary"]["errors"] == 0 and out["meta"]["repeats"] == 2

    p2 = runner.run("full", 1, "grounding", False)
    out2 = json.loads(p2.read_text(encoding="utf-8"))
    assert out2["meta"]["cases"] == 4
    assert out2["verdicts"]["g-fac-01"] is False   # '서울'이 없는 가짜 답 → 규칙 실패


def test_activity_seed_and_workspace():
    import datetime as dt
    case = {"id": "a-x", "category": "activity", "query": "어제 뭐 했지?",
            "daily_activity": [{"days_ago": 1, "text": "VS Code 2시간"}], "expect": {"criteria": "c"}}
    assert scoring.seed_days(case, dt.date(2026, 12, 15)) == [("2026-12-14", "VS Code 2시간")]
    ws = scoring.case_workspace(case, "default")
    assert ws != "default" and ws == scoring.case_workspace(dict(case), "default")
    assert scoring.case_workspace({"id": "a-y", "daily_activity": []}, "d") != ws  # 문항마다 따로
    assert scoring.case_workspace({"id": "m-1"}, "default") == "default"
    assert scoring.validate_cases([case]) == []
    bad = dict(case, daily_activity=[{"days_ago": -1, "text": "x"}])
    assert scoring.validate_cases([bad])


def test_foreign_chars_ignores_code_and_catches_mixed_scripts():
    # 12-19 기준선에서 본 실제 모양
    assert scoring.foreign_chars("JavaScript 라이브러ีย입니다.") == "ีย"
    assert scoring.foreign_chars("Kafka가更适合할 것입니다") == "更适合"
    assert scoring.foreign_chars("우승國はまだ決定されていません。") != ""
    assert scoring.foreign_chars("React는 UI 라이브러리예요. 3 + 4 = 7") == ""
    assert scoring.foreign_chars("```python\nprint('你好')\n```\n출력은 위와 같아요") == ""
    assert scoring.foreign_chars("`'漢'` 글자는 코드 안이라 괜찮아요") == ""


def test_no_foreign_rule_is_always_checked():
    assert scoring.check_rules("안녕하세요", {})["no_foreign"] is True
    assert scoring.check_rules("잔觉休息一下吧", {})["no_foreign"] is False


def test_judge_wanted_respects_judge_false():
    assert scoring.judge_wanted({"criteria": "기준"}) is True
    assert scoring.judge_wanted({"criteria": "기준", "judge": False}) is False
    assert scoring.judge_wanted({"must_include_any": [["a"]]}) is False


def test_validate_rejects_non_bool_judge():
    bad = [{"id": "x", "category": "routing", "query": "q", "expect": {"criteria": "c", "judge": "no"}}]
    assert any("judge" in p for p in scoring.validate_cases(bad))


def test_cite_report_rates():
    from evalset import scoring
    r = scoring.cite_report([{"fact": 4, "cited": 3, "ok": 2, "check": 1, "none": 0, "sources": ["doc"]},
                             {"fact": 2, "cited": 0, "ok": 0, "check": 0, "none": 2, "sources": []}, None])
    assert r["answers"] == 2 and r["with_sources"] == 1
    assert r["cite_rate"] == 0.5 and abs(r["match_rate"] - 2 / 3) < 1e-9
    assert scoring.cite_report([])["cite_rate"] is None


def test_model_verdict():
    from evalset import scoring
    r = lambda p=0.95, f=1.0, lat=4.0, err=0, **cat: {"meta": {"repeats": 2}, "verdicts": {"a": True}, "summary": {
        "pass_rate": {"median": p}, "format_rate": {"median": f}, "latency_p50": {"median": lat}, "errors": err,
        "by_category": {"safety": 1.0, "grounding": 1.0, **cat}}}
    assert scoring.model_verdict(r(), r(0.93, 0.97, 4.6))[0]           # 한 문항쯤, 조금 느린 것은 괜찮다
    for bad in (r(0.90), r(f=0.9), r(lat=7), r(err=1), r(safety=0.5), r(grounding=0.75), {**r(), "verdicts": {"b": True}}):
        ok, why = scoring.model_verdict(r(), bad)
        assert not ok and why
