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
