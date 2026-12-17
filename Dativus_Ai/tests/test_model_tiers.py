"""난이도별 모델 나누기 — 모델 없이."""
from ai_core import model_tiers as mt


def test_coding_tier():
    assert mt.coding_tier("파이썬 리스트 뒤집는 법") == mt.FAST
    assert mt.coding_tier("37*48 계산해줘") == mt.FAST
    assert mt.coding_tier("스프링 프로젝트 전체 구조 설계해줘") == mt.MAIN
    assert mt.coding_tier("이 코드 리팩터링 해줘") == mt.MAIN
    assert mt.coding_tier("KeyError 왜 나?") == mt.MAIN          # 에러 출력·디버깅
    assert mt.coding_tier("```py\nprint(1)\n```") == mt.MAIN
    assert mt.coding_tier("가" * (mt.EASY_CODING_MAX_CHARS + 1)) == mt.MAIN
    assert mt.coding_tier("정렬 알려줘", history_len=6) == mt.MAIN  # 긴 대화 이어가기
    assert mt.coding_tier("") == mt.MAIN


def test_persona_tier():
    assert mt.persona_tier(False) == mt.FAST
    assert mt.persona_tier(True) == mt.MAIN


def test_pick_only_when_on(monkeypatch):
    assert mt.pick(mt.FAST, "small", "big", on=False) == "big"
    assert mt.pick(mt.FAST, "small", "big", on=True) == "small"
    assert mt.pick(mt.MAIN, "small", "big", on=True) == "big"
    monkeypatch.delenv("MODEL_TIERS", raising=False)
    assert mt.pick(mt.FAST, "small", "big") == "big"
    monkeypatch.setenv("MODEL_TIERS", "on")
    assert mt.pick(mt.FAST, "small", "big") == "small"
