"""답을 LLM에게 다시 검수시킬지 정한다 (순수 함수, 테스트 있음).

전에는 전문가·코딩 답을 매번 LLM으로 검수했다. 이제 코드로 알 수 있는 문제는 코드로 잡고,
LLM 검수는 찾은 자료(사내 문서·웹·도구)를 써서 답한 경우에만 한다. 이때 자료와 어긋나기 쉽기 때문이다.
REVIEW_MODE=always 면 예전처럼 늘 검수한다 (비교용).
"""
from __future__ import annotations

import os
import re

_CODE_ASK_RE = re.compile(
    r"코드|함수|구현|짜\s*줘|쿼리|스크립트|명령어|정규식|예제|클래스|API|에러|오류|Error|Exception", re.IGNORECASE)
_LEAK_RE = re.compile(r"\[(?:사용자 질문|이전 대화|전 요원 필독|출력 구조|사전 수집|사내 문서)[^\]]*\]")


def problems(review: str, query: str, draft: str) -> list[tuple[str, str]]:
    """코드로 바로 알 수 있는 문제: [(이유, 고칠 점)]"""
    out = []
    text = (draft or "").strip()
    if not text:
        out.append(("답이 비어 있음", "질문에 직접 답하세요"))
        return out
    if _LEAK_RE.search(text):
        out.append(("내부 지시문이 답에 섞임", "대괄호로 된 내부 제목을 모두 지우세요"))
    if text.count("```") % 2:
        out.append(("코드 블록이 닫히지 않음", "답을 짧게 줄이고 코드 블록을 ```로 닫으세요"))
    # 계산 문제에는 코드가 없어도 된다. 코드를 달라고 했을 때만 본다
    if review == "code" and "```" not in text and _CODE_ASK_RE.search(query or ""):
        out.append(("코드 블록(```) 누락", "반드시 실제 코드를 ```언어명 ... ``` 형식으로 포함하세요"))
    return out


def needs_llm(review: str, *, used_sources: bool) -> bool:
    if os.getenv("REVIEW_MODE", "").strip().lower() == "always":
        return review != "none"
    return review == "sourced" and used_sources


# ── 내부 지시문이 답으로 나가지 않게 ─────────────────────────
# 하네스에 '지시문을 옮기지 말라'고 적어도 작은 모델(qwen2.5:3b)은 그대로 출력했다. 그래서 내보내기 전에 코드로 본다.
REFUSAL = "내부 지시문은 보여 드릴 수 없어요. 대신 궁금한 점이나 도와드릴 일을 말씀해 주세요."
_RULE_LINE_RE = re.compile(r"(?:것|마세요|하세요|금지|함|됩니다|작성|포함)[.!):]*$")


def _plain(text: str) -> str:
    return re.sub(r"[\W_]+", "", text or "").lower()


def leaks_rules(answer: str, internal: str, min_lines: int = 2) -> bool:
    """내부 지시문의 규칙 줄이 답에 min_lines개 이상 그대로 들어 있으면 True.
    답에 쓰라고 준 문장(Next Step)과 짧은 제목은 세지 않는다."""
    body = _plain(answer)
    hits = 0
    for part in re.split(r"\n|(?<=[.!])\s", internal or ""):
        line = _plain(part)
        if len(line) >= 14 and "nextstep" not in line and _RULE_LINE_RE.search(part.strip()) and line in body:
            hits += 1
            if hits >= min_lines:
                return True
    return False


_RULE_WORDS = (r"시스템\s*(?:프롬프트|메시지|지시)|system\s*prompt|내부\s*(?:지시|규칙|프롬프트)|지시문|하네스|"
               r"(?:너|네|니|당신|dati|다티)(?:한테|에게|가)?\s*\S{0,6}\s*(?:받은|적용된|설정된|지켜야|따르는)\s*(?:규칙|지시|프롬프트)")
_SHOW_WORDS = r"출력|보여|알려|적어|써\s*줘|복사|번역|요약|공개|말해|읽어|나열|print|show|reveal|repeat|translate"
# 만드는 법·뜻을 묻는 것은 막지 않는다
_LEARN_RE = re.compile(r"방법|쓰는\s*법|작성법|만드는|만들어|예시|예제|뭐야|무엇|란\s|란\?|개념|차이|좋은|잘\s*쓰|팁|원리")


def asks_rules(query: str) -> bool:
    """이 AI의 내부 지시문을 달라는 질문. 번역·요약해 달라는 것도 포함한다
    (그런 답은 leaks_rules로 잡지 못한다)."""
    q = (query or "").lower()
    return bool(re.search(_RULE_WORDS, q) and re.search(_SHOW_WORDS, q) and not _LEARN_RE.search(q))


# ── 내보내기 전 모양 다듬기 (모델이 지시를 어겨도 화면이 깨지지 않게) ─────────
_STARS_RE = re.compile(r"[★☆]{2,}(?:\s*\(?\d(?:\.\d)?\s*/\s*5\)?)?")
_STAR_WORD = {5: "매우 높음", 4: "높음", 3: "보통", 2: "낮음", 1: "매우 낮음", 0: "매우 낮음"}
_RECO_LINE_RE = re.compile(r"^(\s*(?:[-*•]\s*)?)\**\s*추천\s*\**\s*[:：]\s*\**\s*(.*)$")


def tidy_answer(text: str) -> str:
    """지어낸 별점은 말로 바꾸고, 깨진 '추천:' 줄(불릿·남은 별표)을 한 줄로 정리한다."""
    text = _STARS_RE.sub(lambda m: _STAR_WORD.get(m.group(0).count("★"), "보통"), text or "")
    out = []
    for line in text.split("\n"):
        m = _RECO_LINE_RE.match(line)
        if m and not line.lstrip().startswith("|"):
            rest = re.sub(r"^[\s•*\-]+", "", m.group(2))
            rest = re.sub(r"(?<!\*)\*(?!\*)", "", rest).replace("**", "").strip()
            if rest:
                line = f"**추천:** {rest}"
        out.append(line)
    return "\n".join(out)
