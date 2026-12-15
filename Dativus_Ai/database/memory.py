# database/memory.py
"""
기억 인터페이스 — 노드들이 기억을 다룰 때 이 모듈만 부른다.

전에는 conversation_memory / code_search / selective_search 노드가 각자
에피소드 저장 → 개수 확인 → 시맨틱 통합을 복사해서 호출했다. 이를 한곳에 모아
Brain_Data(Kafka) 연결과 통합 방식 전환을 이 파일에서만 바꾸면 되도록 한다.

뇌에 빗대면
- record_turn        : 해마에 새 경험을 적는다 (에피소딕 저장 + Brain_Data로 발행)
- maybe_consolidate  : 장기 기억으로 옮긴다 (SemanticFact 승격)
- recall             : 단기·장기 기억을 꺼낸다

환경 변수
- MEMORY_CONSOLIDATION : "inline"(기본, 지금처럼 20턴마다 바로 통합)
                         | "sleep"(바로 통합하지 않음. Brain_Data 수면 재생이 밤에 처리)
"""
from __future__ import annotations

import os
import threading

from database import brain_bus
from database.memory_store import (
    save_episode,
    prune_episodes,
    save_episode_from_history,
    count_episodes,
    format_episodic_context,
    CONSOLIDATE_THRESHOLD,
)
from database.graph_store import (
    load_daily_activity,
    consolidate_to_semantic,
    load_semantic_facts,
    load_semantic_facts_for_query,
)


def consolidation_mode() -> str:
    mode = os.getenv("MEMORY_CONSOLIDATION", "inline").strip().lower()
    return mode if mode in ("inline", "sleep") else "inline"


def maybe_consolidate(workspace_id: str, llm, *, background: bool = True) -> bool:
    """에피소드 수가 기준 배수에 닿으면 시맨틱 통합을 시작한다. 시작했으면 True."""
    if not workspace_id or consolidation_mode() == "sleep":
        return False
    ep_count = count_episodes(workspace_id)
    if ep_count <= 0 or ep_count % CONSOLIDATE_THRESHOLD != 0:
        return False
    ep_text = format_episodic_context(workspace_id, limit=20)
    if background:
        threading.Thread(
            target=consolidate_to_semantic,
            args=(workspace_id, ep_text, llm),
            daemon=True,
        ).start()
    else:
        consolidate_to_semantic(workspace_id, ep_text, llm)
    return True


def record_turn(
    workspace_id: str,
    history_list: list,
    llm=None,
    *,
    user_id: str = "",
    agent: str = "",
    consolidate: bool = True,
) -> dict | None:
    """직전 user/AI 한 턴을 기억에 적는다. 저장한 에피소드를 돌려준다."""
    if not workspace_id or not history_list:
        return None
    ep = save_episode_from_history(workspace_id, history_list)
    if ep:
        brain_bus.publish_episode(workspace_id, ep, user_id=user_id, agent=agent)
    if consolidate and llm is not None:
        maybe_consolidate(workspace_id, llm)
    return ep


def record_exchange(
    workspace_id: str,
    user_msg: str,
    ai_msg: str,
    llm=None,
    *,
    user_id: str = "",
    agent: str = "",
    consolidate: bool = True,
) -> dict | None:
    """요청이 끝난 직후 이번 턴(질문 + 최종 답)을 바로 기억에 적는다.

    전에는 '다음 요청의 history에서 직전 턴을 꺼내 저장'했다. 그래서
    ① 다음 요청이 되묻기 경로로 가거나 오지 않으면 턴이 빠지고
    ② 다음 턴을 맡은 에이전트 이름이 붙고
    ③ history를 안 보내는 /api/v1/chat에서는 아예 쌓이지 않았다.
    이 함수는 세 문제를 한 번에 없앤다. 저장한 에피소드를 돌려준다."""
    if not workspace_id or not (user_msg or "").strip() or not (ai_msg or "").strip():
        return None
    ep = save_episode(workspace_id, user_msg, ai_msg)
    prune_episodes(workspace_id)
    if ep:
        brain_bus.publish_episode(workspace_id, ep, user_id=user_id, agent=agent)
    if consolidate and llm is not None:
        maybe_consolidate(workspace_id, llm)
    return ep


def days_in_query(query: str, today=None) -> list[str]:
    """질문에 날짜를 가리키는 말이 있으면 그 날짜들 (YYYY-MM-DD). 하루 활동 요약을 꺼낼 때 쓴다.
    오늘 / 어제 / 그제·그저께 / N일 전 / 이번 주·요즘(최근 7일) / 지난주(지난 월~일)"""
    import datetime as _dt
    import re as _re
    q = query or ""
    today = today or _dt.date.today()
    days: list[_dt.date] = []
    if "오늘" in q:
        days.append(today)
    if "어제" in q:
        days.append(today - _dt.timedelta(days=1))
    if _re.search(r"그제|그저께", q):
        days.append(today - _dt.timedelta(days=2))
    for m in _re.finditer(r"(\d+)\s*일\s*전", q):
        days.append(today - _dt.timedelta(days=int(m.group(1))))
    if _re.search(r"이번\s*주|요즘|최근|지난\s*며칠", q):
        days.extend(today - _dt.timedelta(days=i) for i in range(7))
    if _re.search(r"지난\s*주|저번\s*주", q):
        monday = today - _dt.timedelta(days=today.weekday() + 7)
        days.extend(monday + _dt.timedelta(days=i) for i in range(7))
    return sorted({d.isoformat() for d in days})


def recall(workspace_id: str, query: str | None = None, model=None,
           *, episodic_limit: int = 5, semantic_limit: int = 6,
           min_score: float | None = None, min_margin: float | None = None) -> tuple[str, str]:
    """(에피소딕 문맥, 시맨틱 문맥)을 돌려준다. query와 model이 있으면 질문 관련 사실을 고른다."""
    if not workspace_id:
        return "", ""
    episodic = format_episodic_context(workspace_id, limit=episodic_limit)
    if query and model is not None:
        semantic = load_semantic_facts_for_query(workspace_id, query, model, limit=semantic_limit,
                                                 min_score=min_score, min_margin=min_margin)
    else:
        semantic = load_semantic_facts(workspace_id, limit=semantic_limit)
    # "어제 뭐 했지?"처럼 날짜를 물으면 그날 활동 요약(Brain_Data 밤 정리)을 같이 넣는다
    days = days_in_query(query or "")
    if days:
        try:
            daily = load_daily_activity(workspace_id, days)
        except Exception as e:  # Neo4j가 잠깐 안 돼도 대화는 계속
            print(f"🧠 [DailyActivity] 읽기 실패: {e}")
            daily = ""
        if daily:
            semantic = f"{semantic}\n{daily}".strip()
    return episodic, semantic


# ──────────────────────────────────────────────
# 수면 재생 (Brain_Data가 밤마다 부름)
# ──────────────────────────────────────────────
SLEEP_CHUNK = 20          # LLM 한 번에 넘길 턴 수 (기존 inline 통합과 같은 크기)
SLEEP_MAX_EPISODES = 200  # 한 워크스페이스에서 하룻밤에 다룰 최대 턴 수 (추측값, 비용 보고 조정)


def format_sleep_episodes(episodes: list) -> str:
    """Brain_Data가 고른 턴들을 통합 프롬프트용 텍스트로 만든다. core 턴에는 [핵심] 표시."""
    lines = ["[에피소딕 메모리 — 오늘 대화 중 기억할 만한 턴]"]
    for ep in episodes:
        mark = "[핵심] " if ep.get("kind") == "core" else ""
        lines.append(f"{mark}사용자: {(ep.get('user') or '').strip()[:400]}")
        lines.append(f"Dati: {(ep.get('ai') or '').strip()[:400]}")
    return "\n".join(lines)


def consolidate_sleep(workspace_id: str, episodes: list, llm, *, chunk: int = SLEEP_CHUNK) -> dict:
    """밤 수면 재생: 고른 턴들을 묶음 단위로 장기 기억(SemanticFact)에 통합한다.
    낮의 5분 스로틀은 쓰지 않는다. {"chunks": 묶음 수, "facts": 저장한 사실 수}를 돌려준다."""
    if not workspace_id or not episodes:
        return {"chunks": 0, "facts": 0}
    episodes = sorted(episodes, key=lambda e: e.get("ts_ms") or 0)[-SLEEP_MAX_EPISODES:]
    chunks = facts = 0
    for i in range(0, len(episodes), chunk):
        part = episodes[i:i + chunk]
        facts += consolidate_to_semantic(workspace_id, format_sleep_episodes(part), llm,
                                         throttle=False, max_facts=5)
        chunks += 1
    return {"chunks": chunks, "facts": facts}
