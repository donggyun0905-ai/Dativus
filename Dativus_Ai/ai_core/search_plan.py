"""전문가 답 전에 무엇을 검색할지 규칙으로 정한다 (순수 함수, 테스트 있음).

12-18 사이트 실측(트레이스): 비교 질문 첫 글자까지 15초 중 답 쓰기 전 단계가 대부분이었다.
  질문 다시 쓰기(20b) 0.9초 + 검색 2~6초(웹 포함) + 검색 평가(20b) 0.9초, 평가가 '부족'이면 검색+평가를 한 번 더.
그래서
- 짧고 한 가지를 묻는 질문은 LLM으로 다시 쓰지 않는다 (원문으로 검색)
- 웹 검색은 최신 정보가 필요한 말이 있을 때만 (React vs Vue 같은 일반 지식은 모델이 안다)
- 사내 문서 검색은 그 공간에 올린 문서가 있을 때만
- 검색 평가 LLM은 요청한 검색이 아무것도 못 찾았을 때만
SEARCH_PLAN=llm 이면 예전처럼 늘 LLM이 정한다 (비교용).
"""
from __future__ import annotations

import os
import re

_FRESH_RE = re.compile(
    r"최신|요즘|최근|현재|지금\s*(?:나와|나온|출시|가격|버전)|오늘|이번\s*(?:주|달|해)|올해|내년|작년|20\d\d년?|"
    r"뉴스|소식|가격|시세|환율|주가|버전|릴리스|출시|업데이트|트렌드|동향|날씨|순위|랭킹|"
    r"검색해|찾아\s*봐|웹에서|인터넷|링크|사이트|공식\s*문서")
# 여러 단계로 나눠 찾아야 하는 질문 ("우리 스택 기반으로 개선안", "A 하고 나서 B")
_MULTI_HOP_RE = re.compile(r"기반으로|바탕으로|토대로|고려해서|참고해서|반영해서|맞춰서|그걸로|그거로|에\s*따라|이용해서")
SIMPLE_MAX_CHARS = 80


def rules_on() -> bool:
    return os.getenv("SEARCH_PLAN", "rules").strip().lower() != "llm"


def needs_web(query: str) -> bool:
    return bool(_FRESH_RE.search(query or ""))


def is_simple(query: str, history_len: int = 0) -> bool:
    """LLM으로 다시 쓰지 않아도 되는 질문: 짧고, 여러 단계가 아니고, 앞 대화를 가리키지 않는다."""
    q = (query or "").strip()
    if not q or len(q) > SIMPLE_MAX_CHARS or _MULTI_HOP_RE.search(q):
        return False
    if history_len and re.search(r"이거|그거|저거|그것|위에|아까|방금|앞에서", q):
        return False
    return True


def lanes(query: str, has_docs: bool) -> list[str]:
    """검색할 곳. 대화 기억(graph)은 로컬이라 늘 본다."""
    out = []
    if has_docs:
        out.append("vector")
    if needs_web(query):
        out.append("web")
    out.append("graph")
    return out


def trim(llm_lanes: list[str], query: str, has_docs: bool) -> list[str]:
    """LLM이 고른 레인에서 확실히 필요 없는 것만 뺀다 (문서가 없으면 vector, 최신 정보가 필요 없으면 web)."""
    keep = [l for l in (llm_lanes or []) if l in ("vector", "web", "graph")]
    if not has_docs:
        keep = [l for l in keep if l != "vector"]
    if "web" in keep and not needs_web(query):
        keep.remove("web")
    if "graph" not in keep:
        keep.append("graph")
    return keep


def grader_needed(plan: list[str], search_ctx: str, web_ctx: str) -> bool:
    """검색 평가 LLM은 문서·웹을 찾으라고 했는데 아무것도 못 찾았을 때만."""
    asked = [l for l in plan if l in ("vector", "web")]
    if not asked:
        return False
    got = bool((search_ctx or "").strip()) or bool((web_ctx or "").strip())
    return not got
