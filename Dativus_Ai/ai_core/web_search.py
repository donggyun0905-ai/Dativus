"""웹 검색 (ddgs). 결과를 '제목: 내용 (주소)' 줄로 만든다.

전에는 LangChain 도구가 준 한 줄 글을 정규식으로 잘랐다. 첫 쉼표에서 끊겨 'September 9'만 남기도 했고,
ddgs 패키지가 설치 목록에 없어서 늘 빈 결과였다 (2026-12-16에 찾음). 이제 목록을 바로 받는다.
"""
from __future__ import annotations

import re

REGION = "kr-kr"


def format_results(rows: list[dict], *, limit: int = 3, body_chars: int = 180) -> str:
    out, seen = [], set()
    for r in rows or []:
        url = (r.get("href") or "").strip()
        title = re.sub(r"\s+", " ", r.get("title") or "").strip()
        body = re.sub(r"\s+", " ", r.get("body") or "").strip()
        if not (title or body) or url in seen:
            continue
        seen.add(url)
        # 광고 이동 주소처럼 완전하지 않은 주소는 보이지 않는다
        src = f" ({url})" if url.startswith("http") and len(url) <= 200 else ""
        out.append(f"- {title[:80]}: {body[:body_chars]}{src}")
        if len(out) >= limit:
            break
    return "\n".join(out)


def search(query: str, *, limit: int = 3, timeout: int = 6) -> str:
    """찾은 것이 없으면 빈 문자열. 검색 자체가 안 되면 예외를 그대로 올린다 (빈 결과와 구분)."""
    from ddgs import DDGS
    from ddgs.exceptions import DDGSException
    try:
        rows = DDGS(timeout=timeout).text(query, region=REGION, max_results=limit + 2)
    except DDGSException as e:
        if "no results" in str(e).lower():
            return ""
        raise
    return format_results(rows, limit=limit)
