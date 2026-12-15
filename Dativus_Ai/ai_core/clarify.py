"""되묻기(역질문) 판단 결과 다듬기. 모델을 부르지 않는 순수 함수라 따로 둔다."""
import re


def clean_clarification(result: dict) -> dict | None:
    """판단 결과를 화면에 내보낼 모양으로. 되물을 필요가 없으면 None.
    작은 모델이 가끔 중국어로 쓰거나 빈 값을 주므로, 그때는 기본 질문으로 바꾼다."""
    if result.get("needed") is not True or str(result.get("subject") or "").strip():
        return None

    def korean(t) -> bool:
        return isinstance(t, str) and bool(re.search(r"[가-힣]", t)) and not re.search(r"[\u4e00-\u9fff]", t)

    q = result.get("question")
    options = result.get("options")
    return {
        "question": q.strip() if korean(q) else "무엇에 대한 질문인가요?",
        "options": [o.strip() for o in options if korean(o)][:4] if isinstance(options, list) else [],
        "multi_select": result.get("multi_select") is True,
    }
