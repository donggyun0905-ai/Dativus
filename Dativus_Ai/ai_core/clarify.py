"""되묻기(역질문) 판단 결과 다듬기. 모델을 부르지 않는 순수 함수라 따로 둔다."""
import re

DEFAULT_OPTIONS = ("코드나 프로그램", "물건 고르기", "문서나 일정")
_ECHO_RE = re.compile(r"이거|그거|저거|이것|그것|저것|이게|그게|저게|이래")
_NOT_OPTIONS = {"네", "예", "아니요", "아니오"}


def clean_clarification(result: dict) -> dict | None:
    """판단 결과를 화면에 내보낼 모양으로. 되물을 필요가 없으면 None.
    작은 모델이 가끔 중국어로 쓰거나 빈 값을 주므로, 그때는 기본 질문으로 바꾼다."""
    if result.get("needed") is not True or str(result.get("subject") or "").strip():
        return None

    def korean(t) -> bool:
        return isinstance(t, str) and bool(re.search(r"[가-힣]", t)) and not re.search(r"[\u4e00-\u9fff]", t)

    # 사용자 말을 그대로 되풀이한 질문('이거와 그거의 차이가 뭐니?')은 묻는 말이 되지 않는다
    q, options = result.get("question"), result.get("options")
    good_q = korean(q) and not _ECHO_RE.search(q)
    opts = [o.strip() for o in options if korean(o) and o.strip() not in _NOT_OPTIONS] if isinstance(options, list) else []
    return {
        "question": q.strip() if good_q else "무엇에 대한 질문인가요?",
        "options": (opts if len(opts) >= 2 else list(DEFAULT_OPTIONS))[:4],
        "multi_select": result.get("multi_select") is True,
    }
