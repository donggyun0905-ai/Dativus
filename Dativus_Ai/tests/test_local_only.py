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
    assert lo.options("마이크로서비스와 모놀리식 장단점을 비교해서 우리 팀(3명)에 맞는 걸 골라줘") == ["마이크로서비스", "모놀리식"]
    assert lo.options("PostgreSQL이랑 MySQL의 차이점 비교") == ["PostgreSQL", "MySQL"]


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


def test_compare_schema_forces_every_cell_and_pick():
    sc = lo.compare_schema(["React", "Vue"])
    assert sc["required"] == ["React", "Vue", "추천", "이유"]
    assert sc["properties"]["추천"]["enum"] == ["React", "Vue"]
    assert sc["properties"]["Vue"]["required"] == list(lo.CRITERIA)


def test_compare_answer_builds_table_and_reco():
    data = {"React": {"특징": "JSX", "장점": "생태계 큼", "단점": "설정 많음", "이럴 때 좋음": "큰 팀"},
            "Vue": {"특징": "템플릿", "장점": "배우기 쉬움", "단점": "자료 적음", "이럴 때 좋음": "작은 팀|빠른 개발"},
            "추천": "Vue", "이유": "관리자 페이지는 빨리 만드는 게 중요해요."}
    text = lo.compare_answer(data, ["React", "Vue"])
    assert text.startswith("| 기준 | React | Vue |")
    assert "| 이럴 때 좋음 | 큰 팀 | 작은 팀 빠른 개발 |" in text
    assert text.endswith("**추천:** Vue. 관리자 페이지는 빨리 만드는 게 중요해요.")
    from ai_core.dashboard_kind import markdown_tables, recommend_card
    assert markdown_tables(text) and recommend_card(text)


def test_compare_answer_empty_cells_falls_back():
    assert lo.compare_answer({"추천": "Vue"}, ["React", "Vue"]) == ""
    assert lo.compare_answer("not json", ["React", "Vue"]) == ""


def test_changing_lines_come_after_fixed_rules():
    s1, _ = lo.prompt("general", "a", now_line="지금은 18:59")
    s2, _ = lo.prompt("general", "b", now_line="지금은 19:00")
    fixed = s1.split("지금은")[0]
    assert fixed and s2.startswith(fixed) and lo._KIND_RULE["general"] in fixed


def test_dashboard_title_from_query():
    text = "| 단계 | 할 일 | 기간 |\n|---|---|---|\n| 1. 기초 | SQL | 1~3주차 |\n| 2. 도구 | Spark | 4~7주차 |"
    assert lo.dashboard_from_answer(text, "3개월 취업 계획")["title"] == "3개월 취업 계획"
    assert lo.dashboard_from_answer(text)["title"]


def test_options_drop_leading_context():
    assert lo.options("사내 관리자 페이지에는 React와 Vue 중 뭐가 좋아?") == ["React", "Vue"]


def test_difference_questions_explain_not_pick():
    """12/20: '리스트랑 튜플 차이가 뭐야?'에 장단점 목록과 '추천: 튜플'이 나왔다 → 차이 설명."""
    assert lo.kind_of("expert", "파이썬에서 리스트랑 튜플 차이가 뭐야?") == "diff"
    assert lo.kind_of("expert", "Docker 컨테이너랑 가상머신 차이 설명해줘") == "diff"
    assert lo.kind_of("expert", "React랑 Vue 중 뭐가 나아?") == "compare"
    assert lo.kind_of("expert", "PostgreSQL이랑 MySQL의 차이점 비교") == "compare"
    assert lo.kind_of("expert", "Kafka와 RabbitMQ 차이랑 뭐가 더 좋은지") == "compare"
    system, _ = lo.prompt("diff", "파이썬에서 리스트랑 튜플 차이가 뭐야?")
    assert "리스트" in system and "튜플" in system and "고르지 말고" in system


def test_difference_without_difference_word():
    """12/20: '튜플이랑 리스트는 뭐가 달라?'가 코딩 담당으로 가서 한 줄 답."""
    assert lo.options("튜플이랑 리스트는 뭐가 달라?") == ["튜플", "리스트"]
    assert lo.kind_of("expert", "튜플이랑 리스트는 뭐가 달라?") == "diff"


def test_prompt_is_shorter_for_explanations():
    """12/21 속도: 앞 대화를 가리키지 않는 설명형 질문은 앞 대화를 짧게."""
    hist = "뷁" * 1000
    sys_expert, _ = lo.prompt("expert", "Kafka 파티션이 뭐야?", history=hist)
    sys_follow, _ = lo.prompt("expert", "그거 더 자세히", history=hist)
    sys_general, _ = lo.prompt("general", "안녕", history=hist)
    assert sys_expert.count("뷁") == 200
    assert sys_follow.count("뷁") == 600 and sys_general.count("뷁") == 600
    assert lo.ANSWER_TOKENS["expert"] <= 400 and lo.ANSWER_TOKENS["diff"] <= 350
