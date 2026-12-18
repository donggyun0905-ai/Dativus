"""개인 모드(LOCAL_ONLY) — 외부 AI 없이 정하는 라우팅·캔버스."""
from ai_core import local_only as lo


def test_off_by_default(monkeypatch):
    monkeypatch.delenv("LOCAL_ONLY", raising=False)
    assert lo.on() is False
    monkeypatch.setenv("LOCAL_ONLY", "on")
    assert lo.on() is True
    monkeypatch.setenv("LOCAL_ONLY", "off")
    assert lo.on() is False


def test_rule_route_skips_embedding():
    def boom():
        raise AssertionError("규칙으로 정해지면 점수를 계산하지 않는다")
    assert lo.pick_route("37*48", boom) == ("coding_math_agent", "rule")
    assert lo.pick_route("안녕하세요", boom) == ("general_agent", "rule")


def test_semantic_top_score_wins():
    scores = {"general_agent": 0.41, "expert_agent": 0.58, "coding_math_agent": 0.40}
    assert lo.pick_route("관리자 페이지 프레임워크 골라줘", lambda: scores) == ("expert_agent", "semantic")


def test_no_scores_goes_general():
    assert lo.pick_route("음", lambda: {}) == ("general_agent", "semantic")


def test_dashboard_from_answer_table_and_reco():
    text = ("### 비교\n| 기준 | React | Vue |\n|---|---|---|\n| 러닝 커브 | 중간 | 낮음 |\n"
            "| 생태계 | 매우 큼 | 큼 |\n\n**추천:** Vue. 작은 팀이 빨리 만들기 좋아요.")
    d = lo.dashboard_from_answer(text)
    kinds = [c["chartType"] for c in d["charts"]]
    assert kinds == ["table", "scorecard"]
    assert d["charts"][0]["columns"] == ["기준", "React", "Vue"]


def test_dashboard_from_answer_without_table_is_empty():
    assert lo.dashboard_from_answer("그냥 설명하는 글이에요.") == {}
