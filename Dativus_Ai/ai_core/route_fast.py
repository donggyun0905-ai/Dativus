"""2단계 라우팅의 1단계 — LLM 없이 부서를 정할 수 있는 경우를 고른다 (순수 함수, 테스트 있음).

지금 라우팅은 거의 모든 질문에 Groq LLM을 한 번 부른다(수백 ms~수 초).
여기서는 '규칙으로 확실한 것'과 '시맨틱 점수 차이가 큰 것'만 바로 정하고,
애매한 질문만 2단계(LLM)로 넘긴다.

켜기: ROUTE_FAST = off(기본, 지금과 같음) | rules(규칙만) | on(규칙 + 점수 차이)
     ROUTE_FAST_MARGIN = 1등과 2등 점수 차이 기준 (기본 0.12 —
     2026-12-16에 기본 문항과 새 문항에서 모두 100% 맞은 값. docs/eval.md의 기록)
"""
from __future__ import annotations

import os
import re

AGENTS = ("general_agent", "expert_agent", "coding_math_agent")
DEFAULT_MARGIN = 0.12

# 코드 조각·에러 출력이 붙어 있으면 코딩
_CODE_RE = re.compile(
    r"```|Traceback \(most recent call last\)|\bat [\w.$]+\([\w.]+:\d+\)|"
    r"\b(?:def|class|function|import|public static|console\.log|SELECT .+ FROM)\b|"
    r"\b\w+(?:Error|Exception)\b|[;{}]\s*$",
    re.IGNORECASE | re.MULTILINE,
)
# 순수 계산식 (숫자와 연산자만): "37*48", "(12+5)/3 은?"
_ARITH_RE = re.compile(r"^[\s\d.,+\-*/×÷^()%=]+(?:은|는|이|가)?\s*(?:얼마|몇)?\s*(?:야|이야|에요|인가요)?\??$")
# 짧은 인사·감사
_GREETING_RE = re.compile(
    r"^(?:안녕(?:하세요)?|하이|ㅎㅇ|반가워(?:요)?|고마워(?:요)?|감사(?:합니다|해요)?|"
    r"잘\s*자|좋은\s*아침|굿모닝|hi|hello|thanks?)[\s!~.ㅎㅋ^]*$",
    re.IGNORECASE,
)
# 내 활동 기록 질문("어제 뭐 했지?")은 ROUTE_FAST와 상관없이 records.is_records_query가 먼저 정한다
# "X가 뭐야?" / "X란?" 단순 정의 질문 → 일반 대화팀 (ROUTE_FAST와 상관없이 늘 쓴다).
# X는 두 낱말까지만. "원격 근무 제도를 도입할 때 위험 요소가 뭐야?"처럼 긴 것은 정의가 아니라 분석 질문이다
DEFINITION_RE = re.compile(
    r"^[\w.#+/-]{1,25}(?:\s[\w.#+/-]{1,25})?\s*(?:이(?:란|란게|라는게)?|란|가|은|는)?\s*"
    r"(?:뭐야|뭔가요|뭔지|무엇이야|무엇인가요)\??$",
    re.IGNORECASE,
)


def mode() -> str:
    m = os.getenv("ROUTE_FAST", "off").strip().lower()
    return m if m in ("off", "rules", "on") else "off"


def margin_threshold() -> float:
    try:
        return float(os.getenv("ROUTE_FAST_MARGIN", DEFAULT_MARGIN))
    except ValueError:
        return DEFAULT_MARGIN


_BRIEF_RE = re.compile(r"한\s*줄|한\s*문장|짧게|간단히|간단하게|한마디로|한\s*마디로")
_DEFINE_RE = re.compile(r"뭔지|뭐야|뭐예요|뭐에요|무엇인지|무엇이야|란\s*뭐|이란|뜻이|뜻은|뜻을|정의")


def rule_route(query: str) -> tuple[str, str] | None:
    """(부서, 이유) 또는 None. 규칙이 확실할 때만."""
    q = (query or "").strip()
    if not q:
        return None
    if _CODE_RE.search(q):
        return "coding_math_agent", "code"
    if _ARITH_RE.match(q) and re.search(r"\d", q) and re.search(r"[+\-*/×÷^%]", q):
        return "coding_math_agent", "arith"
    if len(q) <= 20 and _GREETING_RE.match(q):
        return "general_agent", "greeting"
    if _BRIEF_RE.search(q) and _DEFINE_RE.search(q):   # "벡터 DB가 뭔지 한 줄로": 짧은 뜻풀이는 일반 대화 (r-gen-10)
        return "general_agent", "brief-definition"
    return None


def margin_route(scores: dict, threshold: float) -> tuple[str, float] | None:
    """1등 점수가 2등보다 threshold 이상 높으면 (1등, 차이). 아니면 None."""
    ranked = sorted(((v, k) for k, v in scores.items() if k in AGENTS), reverse=True)
    if len(ranked) < 2:
        return None
    gap = ranked[0][0] - ranked[1][0]
    return (ranked[0][1], gap) if gap >= threshold else None


def fast_route(query: str, scores_fn, *, how: str | None = None,
               threshold: float | None = None) -> dict | None:
    """1단계 결정. 정하면 {"agent", "stage", "reason"}, 못 정하면 None (→ LLM).
    scores_fn은 점수가 필요할 때만 부른다 (규칙으로 끝나면 임베딩도 안 함)."""
    how = how or mode()
    if how == "off":
        return None
    hit = rule_route(query)
    if hit:
        return {"agent": hit[0], "stage": "rule", "reason": hit[1]}
    if how != "on":
        return None
    picked = margin_route(scores_fn(), margin_threshold() if threshold is None else threshold)
    if picked:
        return {"agent": picked[0], "stage": "margin", "reason": f"{picked[1]:.3f}"}
    return None


def sweep(rows: list[dict], thresholds: list[float]) -> list[dict]:
    """평가용: rows = [{"expected", "scores"}]. 기준마다 '바로 정한 비율'과 '그중 맞힌 비율'.
    규칙은 따로 센다 (rule_hit 문항은 점수와 상관없이 규칙 결과로)."""
    out = []
    for t in thresholds:
        decided = correct = 0
        for r in rows:
            if r.get("rule"):
                pred = r["rule"]
            else:
                m = margin_route(r["scores"], t)
                pred = m[0] if m else None
            if pred is None:
                continue
            decided += 1
            correct += pred == r["expected"]
        n = len(rows)
        out.append({"threshold": t, "coverage": decided / n if n else None,
                    "accuracy": correct / decided if decided else None, "decided": decided, "n": n})
    return out
