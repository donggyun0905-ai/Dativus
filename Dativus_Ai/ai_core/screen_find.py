"""Dati '찾아줘': 말뜻 판단(시맨틱)과 화면 요소 고르기.

모두 로컬에서만 돈다. 임베딩은 시맨틱 라우터와 같은 bge-m3, 애매할 때만 Ollama qwen.
화면 글자는 Groq 같은 외부 API로 보내지 않는다 (개인 정보가 섞이므로).

encode(list[str]) -> np.ndarray (정규화된 벡터), llm.invoke(prompt) -> .content 를 받아서
테스트에서는 가짜를 넣을 수 있게 했다.
"""
import re
import numpy as np

FIND_EXAMPLES = [
    "저장 버튼 찾아줘", "설정 어디 있어?", "로그인 버튼 어딨어", "플러그인 메뉴 좀 찾아줘",
    "다운로드 폴더 위치 알려줘", "검색창 어디야", "새로 만들기 눌러야 하는데 어디 있지",
    "닫기 버튼 표시해줘", "이 화면에서 업로드 하는 곳 찾아줘", "환경설정 여는 데 어디야",
    "확장 프로그램 들어가는 곳 알려줘", "보내기 버튼 어디 있는지 알려줘",
    "where is the settings button", "find the save button",
]
OPEN_EXAMPLES = [
    "유튜브 틀어져 있는 웹 띄워줘", "유튜브 창 열어줘", "깃허브 탭 보여줘", "아까 보던 크롬 창 띄워줘",
    "카톡 창 앞으로 가져와", "노션 열어줘", "음악 나오는 탭으로 바꿔줘", "VS Code 창 띄워줘",
    "다른 창에 있는 문서 보여줘", "메일 창으로 전환해줘", "switch to the youtube tab", "bring up chrome",
]
CHAT_EXAMPLES = [
    "안녕", "오늘 기분 어때?", "파이썬으로 정렬 코드 짜줘", "이 에러 왜 나는 거야?",
    "점심 뭐 먹을까", "딥러닝이 뭐야?", "내 이름 기억해?", "오늘 뭐 했는지 정리해줘",
    "방금 내가 뭐 물어봤지?", "이 문장 영어로 번역해줘", "고마워", "피곤하다",
    "좋은 노래 추천해줘", "설정 파일 구조를 설명해줘", "로그인 기능은 어떻게 구현해?",
]

_FIND_HINT = re.compile(r"(찾아|어디|어딨|위치|표시해|where is|find the)", re.I)
_OPEN_HINT = re.compile(r"(띄워|열어|켜\s*줘|보여\s*줘|앞으로|전환|바꿔\s*줘|switch to|bring up)", re.I)
_UI_TYPES = re.compile(r"(버튼|버턴|아이콘|메뉴|탭|링크|입력창|입력칸|검색창|창|칸)$")

_cache: dict = {}
LABEL_SLACK = 12   # 찾는 말보다 이만큼 넘게 긴 글자는 버튼이 아니라 문장으로 본다


def _examples(encode):
    if "find" not in _cache:
        _cache["find"] = np.asarray(encode(FIND_EXAMPLES))
        _cache["open"] = np.asarray(encode(OPEN_EXAMPLES))
        _cache["chat"] = np.asarray(encode(CHAT_EXAMPLES))
    return _cache["find"], _cache["open"], _cache["chat"]


def classify_intent(query: str, encode) -> dict:
    """찾기(find) / 창·탭 띄우기(open) / 대화(chat). 예시 문장과의 최대 유사도에 힌트 단어 가산점."""
    q = (query or "").strip()
    if not q:
        return {"kind": "chat", "find": False, "find_score": 0.0, "open_score": 0.0, "chat_score": 0.0}
    fv, ov, cv = _examples(encode)
    v = np.asarray(encode([q]))[0]
    fs, os_, cs = float(np.max(fv @ v)), float(np.max(ov @ v)), float(np.max(cv @ v))
    fs_b = fs + (0.05 if _FIND_HINT.search(q) else 0.0)
    os_b = os_ + (0.05 if _OPEN_HINT.search(q) else 0.0)
    kind = "chat"
    best = max(fs_b, os_b)
    if best > cs and best >= 0.5:
        kind = "open" if os_b > fs_b else "find"
    return {"kind": kind, "find": kind == "find", "find_score": round(fs, 3),
            "open_score": round(os_, 3), "chat_score": round(cs, 3)}


def _norm(s: str) -> str:
    return re.sub(r"\s+", "", s or "").lower()


def _core(target: str) -> str:
    words = [w for w in (target or "").split() if not _UI_TYPES.fullmatch(w)]
    return " ".join(words) or (target or "")


def pick(query: str, target: str, candidates: list, encode, llm=None,
         min_score: float = 0.6, min_margin: float = 0.04) -> dict:
    """화면 요소 이름 목록에서 사용자가 말한 것을 고른다.
    1) 글자 포함  2) bge-m3 유사도  3) 애매하면 로컬 LLM. 못 고르면 index -1."""
    names = [str(c or "").strip()[:400] for c in candidates][:400]
    if not names:
        return {"index": -1, "via": "none", "score": 0.0}
    t = _norm(_core(target))
    if t:
        # 긴 문장(채팅 글 등)에 단어가 섞인 건 버튼이 아니므로 제외
        hits = [i for i, n in enumerate(names) if t in _norm(n) and len(_norm(n)) <= len(t) + LABEL_SLACK]
        if hits:
            best = min(hits, key=lambda i: len(_norm(names[i])))
            return {"index": best, "via": "text", "score": 1.0}

    probe = _core(target) or query
    v = np.asarray(encode([probe]))[0]
    m = np.asarray(encode(names))
    sims = m @ v
    # 찾는 말을 그대로 품은 긴 문장은 '말한 내용'일 뿐 가리킬 대상이 아니다
    if t:
        for i, n in enumerate(names):
            if t in _norm(n):
                sims[i] = -1.0
    order = list(np.argsort(-sims))
    top = float(sims[order[0]])
    second = float(sims[order[1]]) if len(order) > 1 else -1.0
    if top >= min_score and top - second >= min_margin:
        return {"index": int(order[0]), "via": "embed", "score": round(top, 3)}
    if llm is None:
        return {"index": -1, "via": "embed", "score": round(top, 3)}

    shortlist = order[:20]
    listing = "\n".join(f"{k}. {names[i][:160]}" for k, i in enumerate(shortlist))
    prompt = (
        "사용자가 화면에서 무언가를 찾아 달라고 했다.\n"
        f"사용자 말: {query}\n\n"
        "아래는 지금 화면에 있는 버튼·메뉴·글자 목록이다.\n"
        f"{listing}\n\n"
        "사용자가 말한 것에 해당하는 번호 하나만 숫자로 답해라. 없으면 -1."
    )
    try:
        out = llm.invoke(prompt)
        text = getattr(out, "content", str(out))
        mnum = re.search(r"-?\d+", text)
        k = int(mnum.group()) if mnum else -1
    except Exception as e:  # Ollama가 꺼져 있어도 찾기 자체는 실패로 끝낸다
        print(f"[ScreenFind] 로컬 LLM 실패: {e}")
        k = -1
    if 0 <= k < len(shortlist):
        i = int(shortlist[k])
        return {"index": i, "via": "llm", "score": round(float(sims[i]), 3)}
    return {"index": -1, "via": "llm", "score": round(top, 3)}
