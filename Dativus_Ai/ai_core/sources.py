"""답에 쓴 사내 문서의 출처를 찾아 답 끝에 붙인다 (순수 함수, 테스트 있음).

검색은 질문과 상관없는 문서 조각도 늘 몇 개 가져온다. 그래서 두 가지를 모두 볼 때만 출처로 친다.
1) 검색 거리(코사인)가 DOC_SOURCE_MAX_DIST 이하일 때만 조각에 [문서: 이름] 꼬리표를 단다 (tag)
2) 답 글에 그 조각의 낱말이 MIN_SHARED개 이상 실제로 들어 있다 (used)
"""
from __future__ import annotations

import os
import re

MIN_SHARED = 3
_TAG_RE = re.compile(r"\[문서:\s*([^\]\n]+)\]")
_WORD_RE = re.compile(r"[가-힣]{2,}|[A-Za-z][A-Za-z0-9_\-]{2,}|\d+(?:[.,]\d+)?")
# 흔한 말은 겹쳐도 근거가 아니다
_COMMON = set("""있습니다 합니다 그리고 하지만 또한 경우 때문 위해 대한 통해 있는 하는 것을 것이 수 있 the and for with
이번 다음 사용 진행 관련 내용 정도 가능 필요 기능 방법 문제 결과 기준 이상 이하""".split())


def max_dist() -> float:
    try:
        return float(os.getenv("DOC_SOURCE_MAX_DIST", "0.5"))
    except ValueError:
        return 0.5


def label(meta: dict | None) -> str:
    meta = meta or {}
    name = str(meta.get("file_name") or "").strip()
    if not name or name.startswith("import:"):   # 다른 AI 대화 가져오기는 문서가 아니다
        return ""
    page = meta.get("page")
    return f"{name} · {page}쪽" if isinstance(page, int) and page > 0 else name


def tag(doc: str, meta: dict | None, dist: float | None) -> str:
    """검색 조각 하나. 가까운 조각에만 [문서: …] 꼬리표를 단다."""
    name = label(meta)
    if name and dist is not None and dist <= max_dist():
        return f"[문서: {name}]\n{doc}"
    return doc


def tag_result(r: dict) -> list[str]:
    """chroma query 결과(질문 1개) → 꼬리표 단 조각들."""
    docs = (r.get("documents") or [[]])[0] or []
    metas = (r.get("metadatas") or [[]])[0] or [None] * len(docs)
    dists = (r.get("distances") or [[]])[0] or [None] * len(docs)
    return [tag(d, m, x) for d, m, x in zip(docs, metas, dists)]


def _words(text: str) -> set[str]:
    return {w.lower() for w in _WORD_RE.findall(text or "") if w.lower() not in _COMMON}


def used(answer: str, contexts: list[str]) -> list[str]:
    """답에 실제로 쓴 문서 이름들 (나온 차례, 중복 없이)."""
    ans = _words(answer)
    out: list[str] = []
    for ctx in contexts:
        parts = _TAG_RE.split(ctx or "")
        # split 결과: [앞글, 이름1, 조각1, 이름2, 조각2, ...]
        for name, chunk in zip(parts[1::2], parts[2::2]):
            chunk = re.split(r"\n\[서브쿼리:", chunk)[0]
            name = name.strip()
            if name not in out and len(_words(chunk) & ans) >= MIN_SHARED:
                out.append(name)
    return out[:4]


def footer(names: list[str]) -> str:
    return f"\n\n> 📄 출처: {', '.join(names)}" if names else ""
