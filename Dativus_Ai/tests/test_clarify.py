from ai_core.clarify import clean_clarification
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
    assert r["options"] == ["기술"]
    assert clean_clarification({**ASK, "question": None, "options": "기술"})["options"] == []


def test_clarify_cases_are_valid():
    cases = scoring.load_cases(scoring.CASES_PATH.with_name("cases_clarify.jsonl"))
    assert len(cases) == 20 and scoring.validate_cases(cases) == []
