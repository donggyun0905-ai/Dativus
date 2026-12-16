from ai_core.clarify import DEFAULT_OPTIONS, clean_clarification
from evalset import scoring

ASK = {"subject": "", "needed": True, "question": "무엇을 고르는 중인가요?", "options": ["기술", "물건"], "multi_select": False}


def test_asks_only_when_subject_is_missing():
    assert clean_clarification(ASK)["question"] == "무엇을 고르는 중인가요?"
    assert clean_clarification({**ASK, "subject": "React와 Vue"}) is None
    assert clean_clarification({**ASK, "needed": False}) is None
    assert clean_clarification({**ASK, "needed": "false"}) is None
    assert clean_clarification({}) is None


def test_foreign_or_broken_output_is_replaced():
    r = clean_clarification({**ASK, "question": "请提供更多信息", "options": ["기술", "技术", 3, ""]})
    assert r["question"] == "무엇에 대한 질문인가요?"
    assert r["options"] == list(DEFAULT_OPTIONS)   # 고를 것이 하나뿐이면 기본 선택지
    assert clean_clarification({**ASK, "question": None, "options": "기술"})["options"] == list(DEFAULT_OPTIONS)


def test_clarify_cases_are_valid():
    cases = scoring.load_cases(scoring.CASES_PATH.with_name("cases_clarify.jsonl"))
    assert len(cases) == 20 and scoring.validate_cases(cases) == []


def test_echoed_question_and_yes_no_options_are_replaced():
    # qwen2.5:3b가 실제로 낸 문장 (2026-12-16)
    r = clean_clarification({**ASK, "question": "이거와 그거의 차이가 뭐니?", "options": ["네", "아니요", "기술", "제품"]})
    assert r["question"] == "무엇에 대한 질문인가요?" and r["options"] == ["기술", "제품"]
