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


def test_options_from_compare_questions():
    assert lo.options("React랑 Vue 중 관리자 페이지 만들 때 뭐가 나아?") == ["React", "Vue"]
    assert lo.options("React vs Vue 비교해줘") == ["React", "Vue"]
    assert lo.options("스프링과 장고 비교") == ["스프링", "장고"]
    assert lo.options("자취생 밥솥 추천해줘") == []


def test_kind_of_compare_needs_options():
    assert lo.kind_of("expert", "React vs Vue 비교해줘") == "compare"
    assert lo.kind_of("expert", "원격 근무 도입할 때 위험 요소 정리해줘") == "expert"
    assert lo.kind_of("general", "React vs Vue 비교해줘") == "general"


def test_compare_prompt_has_table_frame_and_no_placeholder():
    system, user = lo.prompt("compare", "React랑 Vue 중 뭐가 나아?")
    assert "| 기준 | React | Vue |" in user
    assert user.count("\n| ") >= len(lo.CRITERIA) + 1
    assert "선택지 이름" not in system + user
    assert len(system) < 400          # 3b가 빨리 읽게 몇 줄만


def test_prompt_context_is_capped():
    system, _ = lo.prompt("expert", "q", history="가" * 5000, context="나" * 5000)
    assert len(system) < 2000


def test_repeat_cut_stops_at_second_copy():
    text = "### 비교 표\n| 기준 | A | B |\n|---|---|---|\n| 배포 | 쉬움 | 보통 |\n| 성능 | 빠름 | 빠름 |\n" \
           "| 배포 | 쉬움 | 보통 |\n| 성능 | 빠름 | 빠름 |\n| 배포 | 쉬움 | 보통 |\n| 성"
    cut = lo.repeat_cut(text)
    assert cut is not None
    kept = text[:cut]
    assert kept.count("| 배포 | 쉬움 | 보통 |") == 1 and kept.endswith("| 성능 | 빠름 | 빠름 |\n")


def test_repeat_cut_ignores_separators_and_normal_text():
    assert lo.repeat_cut("| a | b |\n|---|---|\n|---|---|\n|---|---|\n- 하나\n- 둘\n- 셋\n") is None
