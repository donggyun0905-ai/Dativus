"""개인 모드 — 외부 AI(Groq)를 한 번도 부르지 않고 서버의 로컬 모델만 쓴다 (순수 함수, 테스트 있음).

켜기: LOCAL_ONLY=on (기본 off, 지금과 같음)

사용자 목표 (2026-12-18): 비밀까지 맡길 수 있게 질문·기억·문서가 서버 밖 AI로 나가지 않는 것.
서버 모델은 CPU에서 도는 작은 모델(qwen2.5:3b)이라 느리고 덜 똑똑하다. 그래서 개인 모드에서는
- 부서 고르기: 규칙 → bge-m3 점수 1등 (LLM 없음). 대상이 빠진 질문만 로컬 모델이 되묻기를 정한다.
- 답: 로컬 모델 하나가 쓰고, 글자를 바로 보낸다.
- 검색 계획·검색 평가·검수: 코드 규칙만 (모델 호출 없음). 고쳐 쓰기는 한 번까지.
- 캔버스: 답 안의 마크다운 표와 '추천' 줄로만 만든다 (모델 호출 없음).
웹 검색은 최신 정보가 필요한 질문에만 돈다 (search_plan.needs_web). 그때는 검색어가 검색 엔진으로 나간다.
"""
from __future__ import annotations

import os

from ai_core import route_fast
from ai_core.dashboard_kind import markdown_tables, recommend_card

MAX_REVISIONS = 1   # 3b가 다시 쓰면 CPU에서 15초 넘게 더 걸린다


def on() -> bool:
    return os.getenv("LOCAL_ONLY", "off").strip().lower() in ("on", "1", "true", "yes")


def pick_route(query: str, scores_fn) -> tuple[str, str]:
    """(부서, 단계). 규칙이 확실하면 규칙, 아니면 시맨틱 점수 1등. scores_fn은 규칙으로 못 정할 때만 부른다."""
    hit = route_fast.rule_route(query)
    if hit:
        return hit[0], "rule"
    scores = scores_fn() or {}
    if not scores:
        return "general_agent", "semantic"
    return max(scores, key=scores.get), "semantic"


def dashboard_from_answer(text: str) -> dict:
    """답 글에 있는 표와 추천 줄로 캔버스를 만든다. 표가 없으면 {}."""
    tables = markdown_tables(text)
    if not tables:
        return {}
    return {"title": tables[0].get("title") or "표", "description": "답에 있는 표",
            "charts": tables + recommend_card(text)}
