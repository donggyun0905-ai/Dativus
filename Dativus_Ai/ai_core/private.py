"""활동 기록(앱·사이트·시간)이 답에 들어간 턴을 외부 LLM 문맥에서 가린다 (모델 없음, 테스트 있음).

내 기록 담당은 외부 LLM을 부르지 않지만, 그 답이 대화에 남아 다음 질문의 '이전 대화'나 단기 기억으로
Groq에 갔다 (2026-12-16에 찾음). 물어봤다는 사실은 남기고 답의 내용만 가린다.
"""
from __future__ import annotations

import re

from ai_core import records

PLACEHOLDER = "(내 활동 기록을 보고 답함. 내용은 여기에 남기지 않음)"
PRIVATE_AGENTS = frozenset({"records_agent", "work_dashboard", "helper_agent"})
# 부서를 직접 고르면 질문만으로는 알 수 없어서, 코드가 쓰는 답의 모양도 본다 (records.answer)
_ANSWER_RE = re.compile(r"\(\d+월 \d+일(?:~\d+월 \d+일)?\)\s*(?:기록|활동 기록|가장 오래 한|작업 시간|영상 시간|게임 시간)"
                        r"|^\d+월 \d+일(?:~\d+월 \d+일)?\s*(?:기록|활동 기록|가장 오래 한|작업 시간|영상 시간|게임 시간)")


def is_private_turn(user_msg: str, ai_msg: str = "", agent: str = "") -> bool:
    from ai_core import briefing, quick, todos, work_dashboard
    return (agent in PRIVATE_AGENTS or records.is_records_query(user_msg)
            or work_dashboard.is_work_dashboard_query(user_msg) or briefing.is_briefing(user_msg)
            or todos.parse(user_msg, quick.now()) is not None or bool(_ANSWER_RE.search(ai_msg or "")))


def mask_history(history: list | None) -> list:
    """[{role, content}, …]에서 활동 기록 답만 가린다. 원본은 바꾸지 않는다."""
    out, last_user = [], ""
    for msg in history or []:
        content = msg.get("content") or ""
        if msg.get("role") == "user":
            last_user = content
        elif is_private_turn(last_user, content):
            msg = {**msg, "content": PLACEHOLDER}
        out.append(msg)
    return out
