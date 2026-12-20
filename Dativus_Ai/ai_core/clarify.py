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


# ── 되물을지 코드로 정하기 (계획서 5번) ─────────────────────────────
# 12/19 "친구랑 볼 영화 추천해줘"처럼 대상이 적힌 요청도 3b(약 7초)가 장르를 되물었다.
# 질문에서 가리키는 말·막연한 말·요청 말투를 빼고도 남는 낱말이 있으면 대상이 있다고 본다.
# 모두 빠지면("그거 다시 해줘", "어느 쪽이 좋아?") 그때만 되묻는다. 모델은 묻는 말을 만들 때만 쓴다.
# 한 글자 말("안", "해", "쓸")은 낱말 전체가 같을 때만, 두 글자 이상은 앞부분이 같으면 뺀다 ("안녕하세요"는 남는다).
_VAGUE_STEMS = (
    "이거", "그거", "저거", "이것", "그것", "저것", "이게", "그게", "저게", "이걸", "그걸", "저걸", "이건", "그건", "저건",
    "여기", "거기", "저기", "둘", "하나", "셋", "좋은", "좋을", "좋아", "좋겠", "어떤", "어느", "쪽", "뭐", "뭘", "무엇", "무슨",
    "왜", "안", "다시", "해", "하면", "하지", "할", "골라", "고르", "추천", "설명", "비교", "바꿔", "고쳐", "맞는", "맞아", "맞게",
    "최선", "얼마", "차이", "다른", "달라", "뜻", "어떻게", "어떡", "나아", "나은", "낫", "써", "쓸", "쓰", "돼", "되", "될",
    "이래", "저래", "그래", "중", "더", "제일", "가장", "거", "것", "게", "걸", "알려", "정해", "줘", "있어", "없어", "같아",
    "건가", "인가", "이야", "좀", "그냥", "아무", "괜찮", "봐", "줄래", "주세요", "나", "내", "제",
    # 요청 말투 (한 글자 줄기 "해"·"할"은 "해시"·"할인"까지 지우므로 쓰지 않고 꼴을 적는다)
    "해줘", "해줄래", "해주세요", "해봐", "해야", "할까", "할래", "써야", "써줘", "쓸까", "쓰면", "될까", "되나", "봐줘",
)
_PARTICLE = re.compile(r"(?:이랑|랑|이야|야|이에요|예요|에요|요|이|가|은|는|을|를|과|와|도|만|에서|에|으로|로|의|까지|부터)$")


def content_words(query: str) -> list[str]:
    """가리키는 말·막연한 말·요청 말투를 뺀 낱말 (숫자·영문 낱말은 늘 남긴다)."""
    out = []
    for tok in re.findall(r"[가-힣]+|[A-Za-z][A-Za-z0-9.+#-]*|\d+", query or ""):
        if re.match(r"[A-Za-z\d]", tok):
            out.append(tok)
            continue
        w = tok
        for _ in range(2):   # "이것도", "이거랑" 처럼 조사가 붙은 것
            w2 = _PARTICLE.sub("", w)
            if w2 == w or not w2:
                break
            w = w2
        vague = w in _VAGUE_STEMS or any(w.startswith(s) for s in _VAGUE_STEMS if len(s) >= 2)
        if not vague and len(w) >= 2:
            out.append(w)
    return out


def needs_clarify(query: str, history_turns: int = 0) -> bool:
    """대상이 빠진 질문인가 (모델 없이). 이전 대화가 있으면 대상은 대화 안에 있다고 보고 되묻지 않는다."""
    if history_turns >= 2:
        return False
    return not content_words(query)
