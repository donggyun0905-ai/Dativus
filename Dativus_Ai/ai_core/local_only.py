"""개인 모드 — 외부 AI(Groq)를 한 번도 부르지 않고 서버의 로컬 모델만 쓴다 (순수 함수, 테스트 있음).

켜기: LOCAL_ONLY=on (기본 off, 지금과 같음)

사용자 목표 (2026-12-18): 비밀까지 맡길 수 있게 질문·기억·문서가 서버 밖 AI로 나가지 않는 것.
서버 모델은 CPU에서 도는 작은 모델(qwen2.5:3b)이라 느리고 덜 똑똑하다. 그래서 개인 모드에서는
- 부서 고르기: 규칙 → bge-m3 점수 1등 (LLM 없음). 대상이 빠진 질문만 로컬 모델이 되묻기를 정한다.
- 답: 로컬 모델 하나가 쓰고, 글자를 바로 보낸다.
- 검색 계획·검색 평가: 코드 규칙만. 검수는 내부 지시문이 새는지만 보고 고쳐 쓰지 않는다.
- 답 지시문: 담당별로 몇 줄짜리 (prompt). 비교 질문은 코드가 표 틀을 주고 3b는 칸만 채운다.
- 같은 줄이 되풀이되면 그 자리에서 멈춘다 (repeat_cut).
- 캔버스: 답 안의 마크다운 표와 '추천' 줄로만 만든다 (모델 호출 없음).
웹 검색은 최신 정보가 필요한 질문과 기술 '왜·어떻게' 질문에만 돈다 (search_plan.needs_web). 그때는 검색어가 검색 엔진으로 나간다.
"""
from __future__ import annotations

import os

from ai_core import route_fast
from ai_core.dashboard_kind import markdown_tables, recommend_card

MAX_REVISIONS = 0   # 3b가 다시 쓰면 CPU에서 20초 넘게 더 걸린다. 내부 지시문이 새는 것만 막고 고쳐 쓰지 않는다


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


def dashboard_from_answer(text: str, title: str = "") -> dict:
    """답 글에 있는 표와 추천 줄로 캔버스를 만든다. 표가 없으면 {}. 제목은 질문에서 (없으면 '표')."""
    tables = markdown_tables(text, title)
    if not tables:
        return {}
    return {"title": title or tables[0].get("title") or "표", "description": "답에 있는 표",
            "charts": tables + recommend_card(text)}


# ── 3b가 읽기 쉬운 짧은 지시문 (2026-12-18 서버 측정) ─────────────────────────────
# 큰 모델용 긴 지시문을 CPU 3b에 주면 읽는 데만 8~10초가 걸리고, "(선택지 이름)" 같은 자리 표시 글을
# 그대로 베끼다 같은 표 줄을 133초 동안 되풀이했다. 그래서 개인 모드는 짧은 지시문 + 코드가 만든 틀을 쓴다.
import re as _re

from ai_core.dashboard_kind import answer_shape, asks_difference

KEEP_ALIVE = os.getenv("LOCAL_KEEP_ALIVE", "24h")   # 5분 쉬면 모델이 내려가서 다음 질문에 10초가 더 들었다
CRITERIA = ("특징", "장점", "단점", "이럴 때 좋음")   # 어떤 비교에도 맞는 기준 (프레임워크든 밥솥이든)
# 설명형 답 길이: CPU에서 초당 10토큰 안팎이라 길이가 곧 시간 (12/21 useEffect 답 50초) → expert 700→400, diff 600→350
ANSWER_TOKENS = {"general": 500, "expert": 400, "coding": 800, "compare": 450, "plan": 450, "diff": 350}

_BASE = ("당신은 사용자 한 사람만을 위한 개인 비서입니다. 한국어로 답하세요. "
         "모르는 것은 모른다고 하고, 숫자나 사실을 지어내지 마세요. 같은 문장을 되풀이하지 마세요. "
         "중국어나 한자는 쓰지 마세요.")
_KIND_RULE = {
    "general": "짧게, 두세 문장에서 한 문단으로 답하세요.",
    "expert": "핵심을 한두 문장으로 먼저 말하고, 필요하면 3~4개 짧은 항목으로 정리하세요. 자료가 있으면 자료를 먼저 쓰세요.",
    "coding": "먼저 한두 문장으로 답하고, 도움이 되면 짧은 코드 예시 하나를 ``` 블록으로 보여 주세요.",
    "diff": ("먼저 가장 큰 차이를 한 문장으로 말하고, 이어서 '- 기준: {a} …, {b} …' 모양의 짧은 항목 3~4개로 "
             "무엇이 다른지 설명하세요. 어느 쪽이 더 낫다고 고르지 말고, 마지막에 '이럴 때 씁니다:' 한 줄로 각각 쓰는 경우를 적으세요."),
}

# "A랑 B 중", "A vs B", "A와 B 비교" 에서 선택지 뽑기
_OPT_SPLIT_RE = _re.compile(r"\s*(?:\bvs\.?\b|VS|대|랑|이랑|하고|와|과|,|/)\s*")
_OPT_TAIL_RE = _re.compile(r"\s*(?:중(?:에서|에)?|둘 ?중|비교.*|차이.*|뭐가.*|어느.*|어떤.*|중 뭐.*)$")
_OPT_NOISE_RE = _re.compile(r"\s*(?:의\s*)?(?:장단점|장점|단점|특징|차이점?)(?:을|를|이|가|은|는)?.*$|(?:을|를)$|(?<=[A-Za-z0-9+#])(?:의|은|는)$|(?<=[가-힣]{2})(?:은|는)$")
_OPT_WORD_RE = _re.compile(r"[A-Za-z][\w.+#-]*|[가-힣A-Za-z0-9.+#-]{1,12}")


def options(query: str) -> list[str]:
    """비교 질문의 선택지 2~4개. 못 찾으면 []. (예: 'React랑 Vue 중 관리자 페이지 만들 때 뭐가 나아?' → React, Vue)"""
    q = (query or "").strip()
    m = _re.search(r"(.+?)\s*(?:중(?:에서|에)?\s|둘 ?중|비교|차이|뭐가|어느)", q)
    head = m.group(1) if m else q
    parts = [p.strip(" ?!.\"'") for p in _OPT_SPLIT_RE.split(head) if p.strip(" ?!.\"'")]
    if len(parts) < 2:
        return []
    out = []
    for p in parts[-4:]:
        p = _OPT_NOISE_RE.sub("", p).strip()   # '모놀리식 장단점을' → '모놀리식' (12/20 평가에서 봄)
        w = _OPT_WORD_RE.findall(p)
        if not w:
            return []
        # '사내 관리자 페이지에는 React'처럼 앞에 상황 말이 붙은 첫 선택지 → 마지막 낱말만 (12/20)
        ctx = _re.search(r"(?:에는|에서는?|에선|으로는?|로는|한테는?)\s", p)
        out.append(w[-1] if len(p) > 20 or ctx else p)
    return out if 2 <= len(out) <= 4 and len(set(out)) == len(out) else []


def kind_of(dept: str, query: str) -> str:
    if dept == "expert":
        shape = answer_shape(query)
        if shape == "compare" and options(query):
            return "diff" if asks_difference(query) else "compare"
        # '튜플이랑 리스트는 뭐가 달라?'는 '차이'·'비교' 말이 없어 비교 모양이 아니었다 (12/20 코딩 담당이 한 줄로 답함)
        if asks_difference(query) and options(query):
            return "diff"
        if shape == "plan":
            return "plan"
    return dept


_REFERS_RE = _re.compile(r"이거|그거|저거|그것|아까|방금|위에|앞에서|그때|다시|더\s*자세히|계속")


def prompt(kind: str, query: str, *, now_line: str = "", facts: str = "", history: str = "",
           context: str = "", helper: str = "") -> tuple[str, str]:
    """(지시문, 사용자 글). 지시문은 몇 줄로만. helper: 켜 둔 도우미의 방식 (own_helpers.rule_text)"""
    # 바뀌지 않는 줄을 앞에 둔다: 앞부분이 같으면 Ollama가 지난번 계산(KV 캐시)을 다시 쓴다.
    # 시간·기억·이전 대화처럼 매번 바뀌는 줄은 뒤로 (12-18: 지금은 시각 줄이 둘째 줄이라 매번 처음부터 읽었다)
    lines = [_BASE]
    if kind == "compare":
        opts = options(query)
        cols = " | ".join(opts)
        lines.append("아래 표의 빈칸을 질문에 맞게 짧은 말(10자 안팎)로 채우고, 표 아래에 '추천:' 줄 하나를 쓰세요. "
                     "표와 추천 줄 말고는 쓰지 마세요.")
        user = (f"질문: {query}\n\n| 기준 | {cols} |\n|---|{'---|' * len(opts)}\n"
                + "".join(f"| {c} |{' |' * len(opts)}\n" for c in CRITERIA)
                + "\n추천: (하나를 고르고 이유 한 문장)")
    elif kind == "plan":
        lines.append("질문에 맞는 계획을 '| 단계 | 할 일 | 기간 |' 표 하나(3~6줄)로 쓰고, 표 아래에 한 줄 요약을 쓰세요.")
        user = f"질문: {query}"
    elif kind == "diff":
        opts = options(query) or ["하나", "다른 하나"]
        lines.append(_KIND_RULE["diff"].format(a=opts[0], b=opts[1]))
        user = f"질문: {query}"
    else:
        if helper and kind != "coding":      # 도우미의 길이·모양이 담당의 기본 방식과 부딪치지 않게 바꿔 넣는다
            lines.append(helper)
        else:
            lines += [_KIND_RULE.get(kind, _KIND_RULE["general"]), *([helper] if helper else [])]
        user = f"질문: {query}"
    if now_line:
        lines.append(now_line)
    if facts:
        lines.append(f"[사용자에 대해 아는 것 — 질문에 필요할 때만 쓰기] {facts[:300]}")
    if history:
        # CPU의 3b는 읽는 데도 시간이 든다 (12/21 첫 글자까지 7초). 앞 대화를 가리키지 않는 설명형 질문은 앞 대화를 짧게
        keep = 600 if kind == "general" or _REFERS_RE.search(query or "") else 200
        lines.append(f"[이전 대화]\n{history[-keep:]}")
    if context:
        lines.append(f"[찾은 자료 — 질문과 관계없으면 무시]\n{context[:800 if kind in ('expert', 'diff') else 900]}")
    return "\n".join(lines), user


# ── 비교 질문: 3b는 칸만 JSON으로, 표는 코드가 그린다 ───────────────────────────
# 12-18 서버: 표 틀을 주었더니 3b가 표를 통째로 건너뛰고 "추천" 줄만 썼다(이유는 중국어 '理由'로).
# Ollama에 JSON 스키마를 주면 그 모양 밖의 글자는 쓸 수 없다 (constrained decoding).

def compare_schema(opts: list[str]) -> dict:
    cell = {"type": "string", "maxLength": 40}
    per_option = {"type": "object", "properties": {c: cell for c in CRITERIA}, "required": list(CRITERIA)}
    return {"type": "object",
            "properties": {**{o: per_option for o in opts},
                           "추천": {"type": "string", "enum": list(opts)},
                           "이유": {"type": "string", "maxLength": 80}},
            "required": [*opts, "추천", "이유"]}


def compare_prompt(query: str, opts: list[str]) -> tuple[str, str]:
    system = (_BASE + "\n질문의 선택지를 비교해 JSON으로만 답하세요. 각 칸은 한국어 짧은 말(15자 안팎). "
              f"선택지마다 {', '.join(CRITERIA)}을 쓰고, '추천'에는 선택지 이름 하나, '이유'에는 한국어 한 문장.")
    return system, f"질문: {query}\n선택지: {', '.join(opts)}"


def _cell(v) -> str:
    return _re.sub(r"[|\n]+", " ", str(v or "")).strip() or "-"


def compare_answer(data: dict, opts: list[str]) -> str:
    """JSON 칸으로 마크다운 표 + 추천 줄. 칸이 거의 비었으면 ''(→ 보통 답으로)."""
    if not isinstance(data, dict):
        return ""
    rows = [[c] + [_cell((data.get(o) or {}).get(c) if isinstance(data.get(o), dict) else "") for o in opts]
            for c in CRITERIA]
    filled = sum(1 for r in rows for v in r[1:] if v != "-")
    if filled < len(opts) * 2:
        return ""
    lines = ["| 기준 | " + " | ".join(opts) + " |", "|---|" + "---|" * len(opts)]
    lines += ["| " + " | ".join(r) + " |" for r in rows]
    pick = str(data.get("추천") or "").strip()
    why = _cell(data.get("이유")).rstrip(".")
    if pick in opts:
        lines += ["", f"**추천:** {pick}" + (f". {why}." if why != "-" else "")]
    return "\n".join(lines)


def repeat_cut(text: str, times: int = 3, window: int = 12) -> int | None:
    """같은 줄이 최근 window줄 안에 times번 나오면, 두 번째로 나온 줄 앞의 글자 위치를 돌려준다 (거기까지만 남긴다).
    표 구분선(|---|)과 빈 줄은 세지 않는다. 되풀이가 없으면 None."""
    lines = (text or "").split("\n")[:-1]     # 마지막 줄은 아직 쓰는 중
    if len(lines) < times:
        return None
    recent = lines[-window:]
    seen: dict[str, int] = {}
    for ln in recent:
        key = ln.strip()
        if not key or _re.fullmatch(r"[|\-:\s—]+", key):
            continue
        seen[key] = seen.get(key, 0) + 1
        if seen[key] >= times:
            pos, count = 0, 0
            for full in lines:
                if full.strip() == key:
                    count += 1
                    if count == 2:
                        return pos
                pos += len(full) + 1
    return None
