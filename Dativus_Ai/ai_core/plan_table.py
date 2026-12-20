"""계획 질문: 모델은 JSON 칸(단계 이름·할 일·길이)만, 표와 기간은 코드가 만든다 (계획서 8번, 순수 함수, 테스트 있음).

12/20 서버에서 본 문제: 3b가 표를 직접 쓰면 '| Week 1-2 | … | 한 달 |'처럼 단계와 기간이 어긋났고,
"6개월 로드맵"에 지난 날짜(2026년 3월)와 6개월 밖의 분기(Q3)를 적었다.
그래서 질문에서 전체 기간을 읽고(3개월 → 13주), 모델이 준 단계 길이를 그 기간에 맞게 나눠 '1~3주차'로 적는다.
날짜는 적지 않는다.
"""
from __future__ import annotations

import re

MIN_STEPS, MAX_STEPS = 3, 5
_NUM = {"한": 1, "두": 2, "세": 3, "네": 4, "다섯": 5, "여섯": 6, "일곱": 7, "여덟": 8, "아홉": 9, "열": 10, "반": 0.5}
_SPAN_RE = re.compile(r"(\d+(?:\.\d+)?|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열|반)\s*(일|주|달|개월|분기|년)(?!차)")


def horizon(query: str) -> tuple[str, int] | None:
    """질문에 적힌 전체 기간 → (단위, 수). 단위는 '일'·'주'·'개월'. 없으면 None.
    '3개월' → ('주', 13), '6개월' → ('개월', 6), '2주' → ('일', 14), '1년' → ('개월', 12)."""
    m = _SPAN_RE.search(query or "")
    if not m:
        return None
    raw, unit = m.group(1), m.group(2)
    n = float(raw) if raw[0].isdigit() else _NUM[raw]
    days = n * {"일": 1, "주": 7, "달": 30, "개월": 30, "분기": 91, "년": 365}[unit]
    if days <= 0:
        return None
    if days <= 21:
        return "일", max(1, round(days))
    if days < 150:
        return "주", max(1, round(days / 7))
    return "개월", max(1, round(days / 30))


def unit_of(query: str) -> str:
    h = horizon(query)
    return h[0] if h else "주"


def step_range(query: str) -> tuple[int, int]:
    """단계 수. 전체가 3~5주(또는 일·개월)면 한 칸에 한 주씩 그 수만큼 (12/20 "토익 4주"가 3단계로 뭉뚱그려짐)."""
    h = horizon(query)
    if h and MIN_STEPS <= h[1] <= MAX_STEPS:
        return h[1], h[1]
    return MIN_STEPS, MAX_STEPS


def schema(unit: str, steps: tuple[int, int] = (MIN_STEPS, MAX_STEPS)) -> dict:
    """모델은 단계만 쓴다. 요약·먼저 할 일은 코드가 단계에서 만든다 (JSON이 짧을수록 빨리 끝난다: CPU에서 초당 10토큰 안팎)."""
    step = {"type": "object",
            "properties": {"이름": {"type": "string", "maxLength": 20},
                           "할 일": {"type": "string", "maxLength": 50},
                           "길이": {"type": "integer", "minimum": 1, "maximum": 30}},
            "required": ["이름", "할 일", "길이"]}
    return {"type": "object",
            "properties": {"단계": {"type": "array", "items": step, "minItems": steps[0], "maxItems": steps[1]}},
            "required": ["단계"]}


def prompt(query: str, base: str) -> tuple[str, str]:
    h = horizon(query)
    unit = h[0] if h else "주"
    total = f"전체 기간은 {h[1]}{'개월' if unit == '개월' else unit}입니다. " if h else ""
    lo, hi = step_range(query)
    count = (f"{lo}개(한 단계에 1{'개월' if unit == '개월' else unit}씩, 단계마다 다른 일)" if lo == hi
             else f"{lo}~{hi}개")
    system = (base + "\n계획을 JSON으로만 답하세요. "
              f"'단계'는 {count}, 각 단계에 '이름'(하는 일을 나타내는 짧은 말, 날짜·주차·분기는 쓰지 말 것), '할 일'(한 문장), '길이'({unit} 수, 정수). "
              f"{total}날짜는 쓰지 마세요.")
    return system, f"질문: {query}"


def spans(lengths: list[int], total: int | None) -> list[tuple[int, int]]:
    """단계 길이를 전체 기간에 맞춰 (시작, 끝) 구간으로. total이 없으면 모델 길이 그대로.
    단계 수가 전체보다 많으면 구간이 겹치지 않게 1씩."""
    lens = [max(1, int(x or 1)) for x in lengths]
    if total and total >= len(lens):
        s = sum(lens)
        scaled = [max(1, round(x * total / s)) for x in lens]
        diff = total - sum(scaled)
        i = len(scaled) - 1
        while diff and i >= 0:          # 반올림 오차는 뒤 단계부터 맞춘다 (1 밑으로는 안 줄인다)
            step = 1 if diff > 0 else -1
            if scaled[i] + step >= 1:
                scaled[i] += step
                diff -= step
            else:
                i -= 1
        lens = scaled
    out, start = [], 1
    for n in lens:
        out.append((start, start + n - 1))
        start += n
    return out


def _period(a: int, b: int, unit: str) -> str:
    suffix = {"일": "일차", "주": "주차", "개월": "개월차"}[unit]
    return f"{a}{suffix}" if a == b else f"{a}~{b}{suffix}"


# 단계 이름이 시간 말뿐이면 기간 칸과 어긋난다 ('주간 1'이 1일차, 6개월 안의 'Q4', 12/20 서버)
_TIME_NAME_RE = re.compile(r"^(?:Q\d|\d\s*분기|(?:주간|week|Week|WEEK|월|달|단계|step|Step)\s*\d+(?:\s*[-~]\s*\d+)?|\d+\s*(?:주|주차|개월|개월차|월|일|일차|단계)(?:\s*[-~]\s*\d+\s*\S*)?)$")


def _name(v, i: int) -> str:
    n = _cell(v)
    n = re.sub(r"^\s*(?:Q\d|\d\s*분기|(?:주간|Week|week)\s*\d+(?:\s*[-~]\s*\d+)?|\d+\s*(?:주차|개월차|일차))\s*[:·\-—]?\s*", "", n) or n
    return f"{i}단계" if not n or _TIME_NAME_RE.match(n) else n


def _span_text(n: int, unit: str) -> str:
    return f"{n}{'개월' if unit == '개월' else unit}"


def _cell(v) -> str:
    return re.sub(r"[|\n]+", " ", str(v or "")).strip()


def render(data: dict, query: str) -> str:
    """JSON 칸 → 요약 한 줄 + 단계 표 + 첫 할 일. 단계가 모자라면 ''(→ 보통 답으로)."""
    if not isinstance(data, dict):
        return ""
    steps, seen = [], set()
    for s in data.get("단계") or []:
        if not isinstance(s, dict) or not _cell(s.get("할 일")):
            continue
        key = re.sub(r"\W", "", _cell(s.get("이름")) + _cell(s.get("할 일")))
        if key in seen:      # 같은 단계가 두 번 (12/20 "토익 공부 시작"이 두 단계에)
            continue
        seen.add(key)
        steps.append(s)
    steps = steps[:MAX_STEPS]
    if len(steps) < MIN_STEPS:
        return ""
    h = horizon(query)
    unit = h[0] if h else "주"
    rng = spans([s.get("길이") if isinstance(s.get("길이"), int) else 1 for s in steps], h[1] if h else None)
    total = rng[-1][1]
    lines = [f"{len(steps)}단계 계획이에요 (전체 {_span_text(total, unit)}).", "",
             "| 단계 | 할 일 | 기간 |", "|---|---|---|"]
    for i, (s, (a, b)) in enumerate(zip(steps, rng), 1):
        name = _name(s.get("이름"), i)
        lines.append(f"| {i}. {name} | {_cell(s.get('할 일'))} | {_period(a, b, unit)} |")
    lines += ["", f"**먼저 할 일:** {_cell(steps[0].get('할 일')).rstrip('.')}."]
    return "\n".join(lines)


_TITLE_TAIL_RE = re.compile(r"\s*(?:을|를)?\s*(?:좀\s*)?(?:짜|세워|만들어|알려|정리해|추천해|부탁해|비교해)\S*\s*$|[?!.]+$")


def title(query: str, limit: int = 30) -> str:
    """캔버스 제목을 질문에서: '데이터 엔지니어 취업 준비 3개월 계획 세워줘' → '데이터 엔지니어 취업 준비 3개월 계획'."""
    t = re.sub(r"\s+", " ", (query or "").strip())
    for _ in range(2):
        t = _TITLE_TAIL_RE.sub("", t).strip()
    return (t[:limit - 1] + "…") if len(t) > limit else (t or "표")
