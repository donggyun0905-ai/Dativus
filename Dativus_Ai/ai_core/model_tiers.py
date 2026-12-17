"""질문 난이도에 따라 Groq 모델 나누기 (순수 함수, 테스트 있음).

지금 부서별 모델: 일반 대화·판단 = 작은 모델(gpt-oss-20b), 전문·코딩·말투 변환 = 큰 모델(gpt-oss-120b).
여기서는 큰 모델을 쓰던 일 중 쉬운 것을 작은 모델로 보낸다.
- 짧은 코딩·수학 질문 (코드 조각 없음, 설계·리팩터링 같은 큰 일이 아님)
- 말투 변환 (내용은 그대로 두고 표현만 바꾸는 일)

Groq 무료 한도는 모델마다 따로(하루 100번)라서, 쉬운 일을 작은 모델로 옮기면 큰 모델 한도도 아낀다.
켜기: MODEL_TIERS=on (기본 off, 지금과 같음). 평가 세트로 전후를 재고 켠다.
"""
from __future__ import annotations

import os
import re

FAST, MAIN = "fast", "main"
EASY_CODING_MAX_CHARS = 80   # 추측값. 평가 세트로 다시 정한다

_BIG_JOB_RE = re.compile(
    r"설계|아키텍처|리팩터|리팩토링|최적화|성능|구조\s*개선|전체\s*코드|프로젝트|마이그레이션|"
    r"보안|동시성|멀티\s*스레드|분산|증명|왜\s*.*(느려|안\s*돼|에러|오류)",
)
_CODE_RE = re.compile(r"```|Traceback|\b\w+(Error|Exception)\b|[{};]\s*$", re.MULTILINE)


def enabled() -> bool:
    return os.getenv("MODEL_TIERS", "off").strip().lower() == "on"


def coding_tier(query: str, history_len: int = 0) -> str:
    """코딩·수학 질문이 작은 모델로 충분한지."""
    q = (query or "").strip()
    if not q or len(q) > EASY_CODING_MAX_CHARS or history_len > 4:
        return MAIN
    if _CODE_RE.search(q) or _BIG_JOB_RE.search(q):
        return MAIN
    return FAST


def persona_tier(simple_style: bool) -> str:
    """말투 변환은 작은 모델. '간단하게' 재구성은 내용을 고르는 일이라 큰 모델."""
    return MAIN if simple_style else FAST


def pick(tier: str, fast_llm, main_llm, *, on: bool | None = None):
    """켜져 있을 때만 작은 모델로 바꾼다."""
    if on is None:
        on = enabled()
    return fast_llm if (on and tier == FAST) else main_llm
