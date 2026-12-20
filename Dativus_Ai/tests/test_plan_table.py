from ai_core import plan_table as pt
from ai_core.dashboard_kind import answer_shape


def test_horizon():
    assert pt.horizon("데이터 엔지니어 취업 준비 3개월 계획 세워줘") == ("주", 13)
    assert pt.horizon("스타트업 첫 6개월 로드맵을 분기별 목표로 짜줘") == ("개월", 6)
    assert pt.horizon("2주 동안 파이썬 공부 계획") == ("일", 14)
    assert pt.horizon("1년 계획") == ("개월", 12)
    assert pt.horizon("한 달 운동 계획 짜줘") == ("주", 4)
    assert pt.horizon("공부 계획 짜줘") is None


def test_spans_fit_total():
    r = pt.spans([2, 2, 4, 2, 2], 13)
    assert r[0][0] == 1 and r[-1][1] == 13
    assert all(b >= a for a, b in r)
    assert all(r[i][1] + 1 == r[i + 1][0] for i in range(len(r) - 1))


def test_spans_without_total():
    assert pt.spans([1, 2, 3], None) == [(1, 1), (2, 3), (4, 6)]


def test_spans_more_steps_than_total():
    r = pt.spans([1, 1, 1, 1], 2)        # 기간보다 단계가 많으면 1씩 (겹치지 않게)
    assert r == [(1, 1), (2, 2), (3, 3), (4, 4)]


DATA = {"요약": "3개월 안에 데이터 엔지니어로 지원할 준비를 마친다",
        "단계": [{"이름": "기초", "할 일": "SQL과 파이썬 복습", "길이": 3},
                {"이름": "도구", "할 일": "Airflow·Spark 실습", "길이": 4},
                {"이름": "프로젝트", "할 일": "파이프라인 포트폴리오 하나 완성", "길이": 4},
                {"이름": "지원", "할 일": "이력서 쓰고 면접 연습", "길이": 2}],
        "첫 할 일": "오늘 SQL 문제 다섯 개 풀기"}


def test_render():
    q = "데이터 엔지니어 취업 준비 3개월 계획 세워줘"
    out = pt.render(DATA, q)
    assert out.startswith("4단계 계획이에요 (전체 13주).")
    assert "| 단계 | 할 일 | 기간 |" in out
    assert "| 1. 기초 | SQL과 파이썬 복습 | 1~3주차 |" in out
    assert "13주차 |" in out
    assert out.rstrip().endswith("**먼저 할 일:** SQL과 파이썬 복습.")


def test_render_months():
    q = "스타트업 첫 6개월 로드맵을 분기별 목표로 짜줘"
    d = {"요약": "x", "단계": [{"이름": f"a{i}", "할 일": "b", "길이": 2} for i in range(3)], "첫 할 일": ""}
    out = pt.render(d, q)
    assert "1~2개월차" in out and "5~6개월차" in out
    assert "(전체 6개월)" in out


def test_render_too_few_steps():
    assert pt.render({"단계": [{"이름": "a", "할 일": "b", "길이": 1}]}, "계획") == ""
    assert pt.render("x", "계획") == ""


def test_render_cleans_pipes():
    d = {"요약": "", "단계": [{"이름": "a|b", "할 일": f"c\nd{i}", "길이": 1} for i in range(3)], "첫 할 일": ""}
    out = pt.render(d, "계획 짜줘")
    assert "a b" in out and "c d" in out


def test_schema_and_prompt():
    s = pt.schema("주")
    assert s["properties"]["단계"]["maxItems"] == pt.MAX_STEPS
    system, user = pt.prompt("3개월 계획 세워줘", "기본")
    assert "13주" in system and "날짜는 쓰지" in system
    assert s["required"] == ["단계"]


def test_roadmap_is_plan_shape():
    assert answer_shape("스타트업 첫 6개월 로드맵을 분기별 목표로 짜줘") == "plan"
    assert answer_shape("데이터 엔지니어 취업 준비 3개월 계획 세워줘") == "plan"


def test_title():
    assert pt.title("데이터 엔지니어 취업 준비 3개월 계획 세워줘") == "데이터 엔지니어 취업 준비 3개월 계획"
    assert pt.title("React랑 Vue 비교해줘") == "React랑 Vue"
    assert pt.title("") == "표"
    assert len(pt.title("가" * 50)) == 30


def test_time_only_names_replaced():
    d = {"요약": "", "단계": [{"이름": n, "할 일": "공부", "길이": 1} for n in ("주간 1", "Q2", "3주차: 실습", "기초 문법")],
         "첫 할 일": ""}
    out = pt.render(d, "2주 공부 계획 짜줘")
    assert "| 1. 1단계 |" in out and "| 2. 2단계 |" in out
    assert "| 3. 실습 |" in out and "| 4. 기초 문법 |" in out


def test_short_horizon_one_step_per_unit():
    """12/20: '토익 4주'가 3단계로 뭉뚱그려짐 → 4주면 4단계, 한 단계에 한 주."""
    q = "토익 시험까지 4주 남았어. 공부 계획 짜줘"
    assert pt.step_range(q) == (4, 4)
    sch = pt.schema(pt.unit_of(q), pt.step_range(q))["properties"]["단계"]
    assert sch["minItems"] == sch["maxItems"] == 4
    assert pt.step_range("3개월 계획 세워줘") == (pt.MIN_STEPS, pt.MAX_STEPS)
    assert "4개" in pt.prompt(q, "")[0]


def test_duplicate_steps_dropped():
    q = "4주 계획"
    data = {"단계": [{"이름": "시작", "할 일": "토익 공부 시작", "길이": 1},
                     {"이름": "시작", "할 일": "토익 공부 시작.", "길이": 1},
                     {"이름": "문법", "할 일": "문법 정리", "길이": 1},
                     {"이름": "모의고사", "할 일": "모의고사 두 번", "길이": 1}]}
    out = pt.render(data, q)
    assert out.count("토익 공부 시작") == 2   # 표 한 번 + 먼저 할 일 한 번
    assert out.startswith("3단계 계획")
