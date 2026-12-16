"""'내 기록 담당'(records_agent)의 자료 — 어제 뭐 했지?, 이번 주 코딩 몇 시간? (LLM 없음, 테스트 있음)

자료 순서
1. 창·탭 기록(Brain_Data ClickHouse)이 연결돼 있으면 거기서 직접 센다. 오늘 것도 바로 나온다
2. 없거나 비어 있으면 밤마다 넘어온 하루 요약(Neo4j daily_activity)

개인 기록이라 외부 LLM으로 보내지 않는다. 답은 로컬 모델이 쓴다 (cards.py private=True).
"""
from __future__ import annotations

import json
import re
from collections import defaultdict

_DAY = (r"(?:오늘|어제|그제|그저께|엊그제|\d+\s*일\s*전|이번\s*주|지난\s*주|저번\s*주|지난\s*며칠|일주일|요즘|최근)")
# 내가 한 일·본 것·쓴 시간을 묻는 말. '추천해줘', '날씨' 같은 질문은 걸리지 않게 좁게 둔다
_DID = (r"(?:(?:뭐|뭘|무엇을|뭔가)\s*(?:했|봤|하고|하면서|보고)|(?:몇\s*시간|몇\s*분|얼마나)\s*\S{0,6}\s*(?:했|봤|썼|한\s|쓴|보냈)|"
        r"(?:많이|오래|자주)\s*(?:한|본|쓴|했|봤|썼)|(?:한|본|했던|봤던|하던|쓴)\s*(?:거|것|일|사이트|앱|작업))")
_RECORDS_RE = re.compile(_DAY + r".{0,25}" + _DID)
_HOURS_RE = re.compile(_DAY + r".{0,25}(?:몇\s*시간|몇\s*분)")
# 기록이 아니라 대화·파일을 묻는 말
_NOT_RECORDS_RE = re.compile(r"물어\s*봤|질문했|말했|말한|얘기|이야기|대화|파일|문서\s*요약|보낸|올린|첨부")


def is_records_query(query: str) -> bool:
    q = (query or "").strip()
    if not q or len(q) > 120 or _NOT_RECORDS_RE.search(q):
        return False
    return bool(_RECORDS_RE.search(q) or _HOURS_RE.search(q))


def facts_from_segments(segments: list[dict]) -> str:
    """창·탭 구간 → 날짜별로 센 글. 숫자는 여기서 다 세고, LLM은 옮겨 말하기만 한다."""
    from ai_core.work_dashboard import CATEGORY_KO, _clean, _fmt_min, _place
    days: dict[str, list[dict]] = defaultdict(list)
    for s in _clean(segments):
        days[str(s.get("start") or "")[:10]].append(s)
    lines = []
    for day in sorted(d for d in days if d):
        place, kind, title = defaultdict(float), defaultdict(float), defaultdict(float)
        for s in days[day]:
            m = s["seconds"] / 60
            place[_place(s)] += m
            kind[CATEGORY_KO.get(s.get("category") or "", "기타")] += m
            t = (s.get("title") or "").strip()
            if t:
                title[t[:50]] += m
        top = lambda d, n: ", ".join(f"{k} {_fmt_min(v)}" for k, v in sorted(d.items(), key=lambda kv: -kv[1])[:n])
        lines.append(f"[{day}] 모두 {_fmt_min(sum(place.values()))}. 앱·사이트: {top(place, 6)}. "
                     f"종류: {top(kind, 5)}." + (f" 오래 본 창: {top(title, 4)}." if title else ""))
    if len(lines) > 1:   # 여러 날을 물으면 합계도 여기서 센다
        lines.append(total_line(items_from_segments(segments)[:6]))
    return "\n".join(lines)


_ITEM_RE = re.compile(r"^(.+?)\s*(?:(\d+)\s*시간)?\s*(?:(\d+)\s*분)?$")


def items_from_segments(segments: list[dict]) -> list[tuple[str, float]]:
    """(앱·사이트, 분) 오래 쓴 순."""
    from ai_core.work_dashboard import _clean, _place
    total: dict[str, float] = defaultdict(float)
    for s in _clean(segments):
        total[_place(s)] += s["seconds"] / 60
    return sorted(total.items(), key=lambda kv: -kv[1])


def items_from_summaries(text: str) -> list[tuple[str, float]]:
    """하루 요약들의 항목별 합. '이름 2시간 10분, 이름 40분' 꼴만 세고, 못 읽는 항목이 하나라도 있으면 빈 목록."""
    total: dict[str, float] = defaultdict(float)
    for ln in (text or "").splitlines():
        body = re.sub(r"^(?:\[[^\]]*\]\s*)+", "", ln.strip())
        for item in filter(None, (p.strip() for p in body.split(","))):
            m = _ITEM_RE.match(item)
            if not m or not (m.group(2) or m.group(3)):
                return []
            total[m.group(1).strip()] += int(m.group(2) or 0) * 60 + int(m.group(3) or 0)
    return sorted(total.items(), key=lambda kv: -kv[1])


def total_line(items: list[tuple[str, float]]) -> str:
    from ai_core.work_dashboard import _fmt_min
    return "[기간 합계] " + ", ".join(f"{k} {_fmt_min(v)}" for k, v in items) if items else ""


# ── 시간 계산은 코드가 한다 ─────────────────────────────────
# 로컬 모델은 '1시간 5분 + 50분'을 2시간 5분이라고 답했다 (2026-12-16 평가).
# 그래서 모델은 '어느 항목이 해당하는지'만 고르고, 더하기와 문장은 코드가 만든다.

def is_time_question(query: str) -> bool:
    return bool(re.search(r"몇\s*시간|몇\s*분|얼마나", query or ""))


def pick_prompt(query: str, items: list[tuple[str, float]]) -> str:
    rows = "\n".join(f"{i}. {name}" for i, (name, _) in enumerate(items, 1))
    return (f"사용자가 자기 활동 시간을 물었습니다. 질문이 묻는 종류에 해당하는 항목 번호를 모두 고르세요.\n"
            f"- 휴식·영상·SNS·메신저는 공부나 코딩이 아닙니다. 영상이나 특정 앱을 물으면 그 항목만 고릅니다.\n"
            f"- 전체 시간을 물으면 모두 고르고, 해당하는 것이 없으면 빈 목록입니다.\n"
            f"[질문] {query}\n[항목]\n{rows}\n"
            'JSON만 출력: {"items": [번호, ...]}')


def picked(raw: str, items: list[tuple[str, float]]) -> list[tuple[str, float]] | None:
    """모델 출력 → 고른 항목. 형식이 틀리면 None (→ 글로 답하기)."""
    try:
        nums = json.loads(raw)["items"]
        return [items[n - 1] for n in sorted({int(n) for n in nums}) if 1 <= int(n) <= len(items)]
    except Exception:  # noqa: BLE001
        return None


def time_answer(when: str, chosen: list[tuple[str, float]], items: list[tuple[str, float]]) -> str:
    from ai_core.work_dashboard import _fmt_min
    say = lambda xs: ", ".join(f"{n} {_fmt_min(m)}" for n, m in xs)
    if not chosen:
        return f"{when} 기록에서 물어본 활동은 찾지 못했어요. 남아 있는 기록은 {say(items[:5])}이에요."
    if len(chosen) == 1:
        return f"{when} 기록으로는 {say(chosen)}이에요."
    return f"{when} 기록으로는 모두 {_fmt_min(sum(m for _, m in chosen))}이에요. {say(chosen)}을 더한 시간이에요."


_TIME_RE = re.compile(r"(?:(\d+)\s*시간)?\s*(?:(\d+)\s*분)?")


def times_in(text: str) -> set[int]:
    return {int(h or 0) * 60 + int(m or 0) for h, m in _TIME_RE.findall(text or "") if h or m}


def made_up_times(answer: str, facts: str) -> set[int]:
    """답에 있는데 기록에는 없는 시간(분)."""
    return times_in(answer) - times_in(facts)


def gather(workspace_id: str, user_id: str, query: str, today=None) -> tuple[str, list[str], list[tuple[str, float]]]:
    """(기록 글, 찾아본 날짜들, [(항목, 분)]). 기록이 없으면 글이 빈 문자열.
    읽기에 실패하면 RuntimeError — '기록이 없다'와 '못 읽었다'를 구분한다."""
    import datetime as dt
    from ai_core import work_dashboard as wd
    from database.graph_store import load_daily_activity
    from database.memory import days_in_query
    today = today or dt.datetime.now(wd._tzinfo()).date()
    days = days_in_query(query, today) or [today.isoformat()]
    failed = []
    if wd.is_enabled() and user_id:
        try:
            segs = wd.fetch_segments(user_id, dt.date.fromisoformat(days[0]), dt.date.fromisoformat(days[-1]))
            segs = [s for s in segs if str(s.get("start") or "")[:10] in days]
            facts = facts_from_segments(segs)
            if facts:
                return facts, days, items_from_segments(segs)
        except Exception as e:  # noqa: BLE001 - 하루 요약이라도 찾아본다
            failed.append(f"창·탭 기록: {type(e).__name__}")
    try:
        daily = load_daily_activity(workspace_id, days).replace("[daily_activity] ", "")
        if daily:
            items = items_from_summaries(daily)
            many = total_line(items) if len(daily.splitlines()) > 1 else ""
            return "\n".join(filter(None, [daily, many])), days, items
    except Exception as e:  # noqa: BLE001
        failed.append(f"하루 요약: {type(e).__name__}")
    if failed:
        raise RuntimeError(", ".join(failed))
    return "", days, []


def day_label(days: list[str], query: str = "") -> str:
    """'어제(12월 15일)', '이번 주(12월 10일~16일)'. 모델이 날짜를 계산하지 않게 코드가 만든다."""
    ko = lambda d: f"{int(d[5:7])}월 {int(d[8:10])}일"
    span = ko(days[0]) if len(days) == 1 else f"{ko(days[0])}~{ko(days[-1])}"
    words = re.findall(_DAY, query or "")
    return f"{words[0]}({span})" if len(words) == 1 else span
