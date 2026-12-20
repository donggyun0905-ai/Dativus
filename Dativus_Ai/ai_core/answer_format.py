"""답 형식 검사·손질 (계획서 8번, 순수 함수, 테스트 있음).

작은 모델(3b)은 형식을 자주 어긴다. 모델에게 다시 쓰게 하면 CPU에서 20초가 넘으니,
코드로 찾을 수 있는 문제는 코드로 찾고, 고칠 수 있는 것만 코드로 고친다.

- check(kind, text, query) → 문제 이름 목록 (빈 목록이면 통과). 평가에서 '형식 통과율'로 센다.
- tidy(text, query) → 손질한 답. 고치는 것:
  · 같은 말("파이썬은 …")로 시작하는 문장이 이어지면 둘째부터 그 말을 뺀다
  · 끝의 상투적 꼬리말("더 궁금한 점이 있으면 …")을 뺀다
  · "한 줄로·세 줄로"처럼 길이를 정한 질문은 그 길이에 맞춘다
"""
from __future__ import annotations

import re

# 종류별 길이 상한 (글자). 넘으면 check가 'too_long'
MAX_CHARS = {"general": 700, "expert": 1600, "coding": 2200, "compare": 1400, "plan": 1400}
MAX_PARAGRAPHS = {"general": 3}

_FENCE_RE = re.compile(r"```.*?(?:```|$)", re.S)
_SENT_END_RE = re.compile(r"(?<=[.!?。])\s+")
_TOPIC_RE = re.compile(r"^((?:[A-Za-z0-9가-힣.+#\-]+\s){0,2}[A-Za-z0-9가-힣.+#\-]+?)(은|는)\s+(?=\S)")

# 답 끝에 붙는 상투적 꼬리말 (정보가 없는 문장)
_TAIL_RE = re.compile(
    r"(궁금한\s*(?:점|것|사항)이?\s*(?:더\s*)?(?:있으시면|있으면|있다면)"
    r"|도움이\s*(?:되었|됐|되셨)(?:으면|기를|길)"
    r"|추가\s*(?:오류|질문|문의)(?:가|이)?\s*(?:있으시면|있으면)"
    r"|언제든(?:지)?\s*(?:물어|질문|말씀|문의)"
    r"|더\s*필요한\s*(?:것|점|게)이?\s*(?:있으시면|있으면))")

_TEMPLATE_RE = re.compile(r"^\s*#{1,4}\s*(?:[ABC]안|Step\s*\d)|^\s*>?\s*\*\*(?:원인|Next Step)\b", re.M)
_PLACEHOLDER_RE = re.compile(r"\((?:선택지 이름|하나를 고르고[^)]*|빈칸|예시)\)|\{[a-z_]+\}")

_COUNT = {"한": 1, "두": 2, "세": 3, "네": 4, "다섯": 5, "1": 1, "2": 2, "3": 3, "4": 4, "5": 5}
_BRIEF_RE = re.compile(r"(한|두|세|네|다섯|[1-5])\s*(?:줄|문장)(?:로|으로|만)?")


def wanted_lines(query: str) -> int | None:
    """'한 줄로' → 1, '세 줄로' → 3. 길이를 정하지 않았으면 None."""
    m = _BRIEF_RE.search(query or "")
    return _COUNT[m.group(1)] if m else None


def _prose_lines(text: str) -> list[str]:
    """코드 블록·표·제목을 뺀 글 줄."""
    body = _FENCE_RE.sub("", text or "")
    return [ln for ln in body.split("\n")
            if ln.strip() and not ln.lstrip().startswith(("|", "#", ">"))]


def sentences(text: str) -> list[str]:
    out = []
    for ln in _prose_lines(text):
        ln = re.sub(r"^\s*(?:[-*•]|\d+[.)])\s*", "", ln)
        out += [s.strip() for s in _SENT_END_RE.split(ln) if s and s.strip()]
    return out


def _topic(sent: str) -> str | None:
    m = _TOPIC_RE.match(sent.replace("*", ""))
    return m.group(1) if m else None


def repeated_topic(text: str, times: int = 3) -> str | None:
    """같은 주제어(X은/는)로 시작하는 문장이 times번 이상이면 그 주제어."""
    seen: dict[str, int] = {}
    for s in sentences(text):
        t = _topic(s)
        if t:
            seen[t] = seen.get(t, 0) + 1
            if seen[t] >= times:
                return t
    return None


def _drop_repeated_topic(text: str) -> str:
    """같은 주제어로 시작하는 문장이 셋 이상이면, 처음 것만 남기고 뒤 문장들에서 'X은/는 '을 뺀다."""
    topic = repeated_topic(text)
    if not topic:
        return text
    pat = re.compile(r"(^|(?<=[.!?]\s)|(?<=[다요죠]\.\s)|(?<=^[-*•]\s)|(?<=\d\.\s))(\*{0,2})"
                     + re.escape(topic) + r"(\*{0,2})(은|는)\s+", re.M)
    parts = re.split(r"(```.*?(?:```|$))", text, flags=re.S)   # 코드 블록은 건드리지 않는다
    first = [True]

    def sub(m: re.Match) -> str:
        if first[0]:
            first[0] = False
            return m.group(0)
        return m.group(1)

    return "".join(p if p.startswith("```") else pat.sub(sub, p) for p in parts)


def _drop_tail(text: str) -> str:
    """마지막 문단·문장이 꼬리말이면 뺀다. 남는 글이 없으면 그대로."""
    t = text.rstrip()
    for _ in range(2):
        paras = t.split("\n")
        last = paras[-1]
        if not _TAIL_RE.search(last) or last.lstrip().startswith(("|", "```")):
            break
        sents = re.split(r"(?<=[.!?])\s+", last.strip())
        keep = [s for s in sents if not _TAIL_RE.search(s)]
        rest = "\n".join(paras[:-1]).rstrip()
        cand = (rest + ("\n" if rest and keep else "") + " ".join(keep)).rstrip()
        if not cand.strip():
            break
        t = cand
    return t


def _fit_lines(text: str, n: int) -> str:
    """'한 줄로·세 줄로' 질문: 코드·표가 없는 답이면 앞의 n문장(줄)만 남긴다."""
    if "```" in text or "|" in text:
        return text
    lines = [ln.strip() for ln in text.split("\n") if ln.strip()]
    if len(lines) >= n and len(lines) > 1:
        return "\n".join(lines[:n]) if len(lines) > n else text
    sents = sentences(text)
    if len(sents) > n:
        return " ".join(sents[:n])
    return text


# 지시문의 칸 이름이 답에 새어 나온 것 ('[이전 대화] ```', 12/20 c-ctx-01)
_LEAK_RE = re.compile(r"\s*\[(?:이전 대화|찾은 자료[^\]]*|사용자에 대해 아는 것[^\]]*)\][^\n]*$", re.M)
_INLINE_FENCE_RE = re.compile(r"```[ \t]*([^`\n]+?)[ \t]*```")


def _fix_fences(text: str) -> str:
    """한 줄 안의 '``` 명령 ```'은 `명령`으로. 그래도 ```가 홀수면: 끝에 홀로 남은 ```는 지우고, 아니면 닫아 준다."""
    out = _INLINE_FENCE_RE.sub(lambda m: f"`{m.group(1)}`", text)
    if out.count("```") % 2 == 0:
        return out
    stripped = out.rstrip()
    if re.search(r"\n[ \t]*```$", stripped):
        cand = stripped[:-3].rstrip()
        if cand.count("```") % 2 == 0:
            return cand
    return out.rstrip() + "\n```"


def tidy(text: str, query: str = "") -> str:
    if not text or not text.strip():
        return text
    out = _LEAK_RE.sub("", text).rstrip() or text
    out = _fix_fences(out)
    out = _drop_repeated_topic(out)
    out = _drop_tail(out)
    n = wanted_lines(query)
    if n:
        out = _fit_lines(out, n)
    return out


def check(kind: str, text: str, query: str = "") -> list[str]:
    """형식 문제 목록. 빈 목록이면 통과."""
    text = text or ""
    if not text.strip():
        return ["empty"]
    probs = []
    if repeated_topic(text):
        probs.append("repeat_start")
    last = text.rstrip().split("\n")[-1]
    if _TAIL_RE.search(last) and _drop_tail(text) != text.rstrip():   # 인사 답처럼 그 말뿐이면 꼬리말이 아니다
        probs.append("tail")
    if _TEMPLATE_RE.search(text) and kind != "compare":
        probs.append("template")
    if _PLACEHOLDER_RE.search(re.sub(r"`[^`\n]*`", "", _FENCE_RE.sub("", text))):   # 코드 속 {count}는 빼고
        probs.append("placeholder")
    if text.count("```") % 2:
        probs.append("open_code")
    if len(text) > MAX_CHARS.get(kind, MAX_CHARS["expert"]):
        probs.append("too_long")
    paras = [p for p in re.split(r"\n\s*\n", _FENCE_RE.sub("", text)) if p.strip()]
    if kind in MAX_PARAGRAPHS and len(paras) > MAX_PARAGRAPHS[kind]:
        probs.append("too_many_paragraphs")
    n = wanted_lines(query)
    if n and "```" not in text and "|" not in text:
        lines = [ln for ln in text.split("\n") if ln.strip()]
        if max(len(lines), len(sentences(text)) if len(lines) == 1 else len(lines)) > n:
            probs.append("not_brief")
    return probs
