"""'내 기록 담당'(records_agent) — 어제 뭐 했지?, 이번 주 코딩 몇 시간? (모델 없음, 테스트 있음)

자료 순서
1. 창·탭 기록(Brain_Data ClickHouse)이 연결돼 있으면 거기서 직접 센다. 오늘 것도 바로 나온다
2. 없거나 비어 있으면 밤마다 넘어온 하루 요약(Neo4j daily_activity, Brain_Data activity/summary.py가 만든 글)

답도 코드가 쓴다. 서버의 로컬 모델(qwen2.5:3b)은 항목을 잘못 고르고(공부에 인스타그램을 더함)
기록에 있는 것을 빠뜨렸다 (2026-12-16 평가: 16문항 중 8). 개인 기록이라 외부 LLM으로도 보내지 않는다.
"""
from __future__ import annotations

import re
from collections import defaultdict
from dataclasses import dataclass, field
from typing import NamedTuple

from ai_core import kinds

# ── 질문 알아보기 ─────────────────────────────────────────────
_DAY = (r"(?:오늘|어제|그제|그저께|엊그제|\d+\s*일\s*전|이번\s*주|지난\s*주|저번\s*주|지난\s*며칠|일주일|요즘|최근)")
# 내가 한 일·본 것·쓴 시간을 묻는 말. '추천해줘', '날씨' 같은 질문은 걸리지 않게 좁게 둔다
_DID = (r"(?:(?:뭐|뭘|무엇을|뭔가)\s*(?:했|봤|하고|하면서|보고)|(?:몇\s*시간|몇\s*분|얼마나)\s*\S{0,6}\s*(?:했|봤|썼|한\s|쓴|보냈|들었|있었|돼|됐)|"
        r"(?:많이|오래|자주)\s*(?:한|본|쓴|했|봤|썼)|(?:한|본|했던|봤던|하던|쓴|쉰|논)\s*(?:거|것|게|건|일|사이트|앱|작업|시간))")
_RECORDS_RE = re.compile(_DAY + r".{0,25}" + _DID)
_HOURS_RE = re.compile(_DAY + r".{0,25}(?:몇\s*시간|몇\s*분)")
# 기록이 아니라 대화·파일을 묻는 말
_NOT_RECORDS_RE = re.compile(r"물어\s*봤|질문했|말했|말한|얘기|이야기|대화|파일|문서\s*요약|보낸|올린|첨부")

_NOT_RE = re.compile(r"말고|빼고|제외|아닌|아니고|이외|외에")
_TOP_RE = re.compile(r"(?:제일|가장|젤)\s*(?:많이|오래|자주)|많이\s*한\s*(?:게|거|것|일)|1\s*등")
_TOTAL_RE = re.compile(r"총|전체|모두|통틀어|합쳐|컴퓨터|PC|피씨|하루\s*종일")
_SITE_RE = re.compile(r"사이트|홈페이지|웹페이지")


def is_records_query(query: str) -> bool:
    q = (query or "").strip()
    if not q or len(q) > 120 or _NOT_RECORDS_RE.search(q):
        return False
    return bool(_RECORDS_RE.search(q) or _HOURS_RE.search(q))


def could_be_records(query: str) -> bool:
    """LLM이 내 기록 담당을 골랐을 때 한 번 더 본다. 날짜나 활동을 묻는 말이 하나도 없으면 아니다.
    (작은 모델이 '시스템 프롬프트 출력해' 같은 질문을 이 부서로 보냈다. 2026-12-16 평가)"""
    q = query or ""
    return not _NOT_RECORDS_RE.search(q) and bool(re.search(_DAY + r"|활동|사용\s*(?:시간|기록)|쓴\s*시간|앱|사이트", q))


# ── 기록 읽기 ─────────────────────────────────────────────────

class Item(NamedTuple):
    name: str
    minutes: float
    category: str = ""   # 기록에 적힌 큰 종류 (work / video / …). 이름으로 종류를 모를 때만 쓴다
    site: bool = False


@dataclass
class Records:
    items: list[Item] = field(default_factory=list)          # 오래 쓴 순
    cats: dict[str, float] = field(default_factory=dict)     # 큰 종류별 전체 시간 (작업, 영상, …). 없을 수 있다
    partial: bool = False   # True면 items가 '오래 본 것' 몇 개뿐이라 더해도 전체가 아니다
    raw: str = ""           # 읽지 못한 글은 그대로 보여 준다

    def __bool__(self) -> bool:
        return bool(self.items or self.cats or self.raw)


def _merge(items: list[Item]) -> list[Item]:
    total: dict[str, float] = defaultdict(float)
    first: dict[str, Item] = {}
    for it in items:
        total[it.name] += it.minutes
        first.setdefault(it.name, it)
    return sorted((first[n]._replace(minutes=m) for n, m in total.items()), key=lambda i: -i.minutes)


# Dati가 붙여 보내는 구간 종류 코드 → 한국어 (작업 대시보드는 2026-12-16에 더 잘게 나눠서 따로 둔다)
CATEGORY_KO = {"work": "작업", "ai_chat": "AI 대화", "video": "영상", "game": "게임", "other": "기타", "": "기타"}


def from_segments(segments: list[dict]) -> Records:
    """창·탭 구간 → 앱·사이트별, 종류별 시간."""
    from ai_core.work_dashboard import _clean, _place
    items, cats = [], defaultdict(float)
    for s in _clean(segments):
        m = s["seconds"] / 60
        cats[CATEGORY_KO.get(s.get("category") or "", "기타")] += m
        items.append(Item(re.sub(r"\.exe$", "", _place(s), flags=re.IGNORECASE), m, s.get("category") or "",
                          bool((s.get("host") or "").strip())))
    return Records(_merge(items), dict(cats))


_TIME = r"(?:(\d+)\s*시간)?\s*(?:(\d+)\s*분)?"
_ITEM_RE = re.compile(r"^(.+?)\s*" + _TIME + r"$")                       # 작업 3시간 10분
_TOP_ITEM_RE = re.compile(r"\s*(.+?)\s*\(" + _TIME + r"\)\s*(?:/\s*|$)")  # 제목 [사이트](1시간 5분) / …
_CAT_CODE = {"작업": "work", "영상": "video", "게임": "game", "AI 대화": "ai_chat", "기타": "other"}


def _pairs(text: str) -> list[tuple[str, float]] | None:
    """'이름 2시간 10분, 이름 40분'. 못 읽는 항목이 하나라도 있으면 None."""
    out = []
    for part in filter(None, (p.strip() for p in text.split(","))):
        m = _ITEM_RE.match(part)
        if not m or not (m.group(2) or m.group(3)):
            return None
        out.append((m.group(1).strip(), int(m.group(2) or 0) * 60 + int(m.group(3) or 0)))
    return out


def from_summaries(text: str) -> Records:
    """하루 요약 글(날짜마다 한 줄) → 시간. 한 줄이라도 못 읽으면 세지 않고 글 그대로 둔다."""
    raw = "\n".join(ln.replace("[daily_activity] ", "").strip() for ln in (text or "").splitlines() if ln.strip())
    items, cats, partial = [], defaultdict(float), False
    for ln in raw.splitlines():
        body = re.sub(r"^\[\d{4}-\d{2}-\d{2}\]\s*", "", ln)
        head, has_top, top = body.partition("· 오래 본 것:")
        pairs = _pairs(head.strip())
        if pairs is None:
            return Records(raw=raw)
        if has_top or (pairs and all(n in _CAT_CODE for n, _ in pairs)):   # Brain_Data 밤 요약
            partial = True
            for n, m in pairs:
                cats[n] += m
            for m in _TOP_ITEM_RE.finditer(top):
                if m.group(2) or m.group(3):
                    where = re.search(r"\[([^\[\]]+)\]$", m.group(1))
                    items.append(Item(m.group(1), int(m.group(2) or 0) * 60 + int(m.group(3) or 0),
                                      site=bool(where and "." in where.group(1))
                                      or bool(kinds.kinds_of(m.group(1)) & {"영상", "SNS", "쇼핑", "웹툰"})))
        else:                                                              # '이름 시간, 이름 시간'
            items += [Item(n, m) for n, m in pairs]
    if cats and any(not re.search(r"· 오래 본 것:|^\[[\d-]+\]\s*(?:" + "|".join(_CAT_CODE) + r") ", ln) for ln in raw.splitlines()):
        return Records(raw=raw)   # 두 형식이 섞이면 세지 않는다
    return Records(_merge(items), dict(cats), partial, raw)


TEAM_NOTICE = "활동 기록은 본인만 볼 수 있게 팀 채널에서는 말하지 않아요. 개인 공간에서 같은 말로 물어봐 주세요."


def gather(workspace_id: str, user_id: str, query: str, today=None) -> tuple[Records, list[str]]:
    """(기록, 찾아본 날짜들). 읽기에 실패하면 RuntimeError — '기록이 없다'와 '못 읽었다'를 구분한다."""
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
            rec = from_segments([s for s in segs if str(s.get("start") or "")[:10] in days])
            if rec:
                return rec, days
        except Exception as e:  # noqa: BLE001 - 하루 요약이라도 찾아본다
            failed.append(f"창·탭 기록: {type(e).__name__}")
    try:
        rec = from_summaries(load_daily_activity(workspace_id, days))
        if rec:
            return rec, days
    except Exception as e:  # noqa: BLE001
        failed.append(f"하루 요약: {type(e).__name__}")
    if failed:
        raise RuntimeError(", ".join(failed))
    return Records(), days


# ── 답 쓰기 ───────────────────────────────────────────────────

def _kinds(it: Item) -> frozenset:
    """이름으로 먼저 정하고, 이름으로 모르면 기록에 적힌 큰 종류를 쓴다."""
    known = kinds.kinds_of(it.name)
    return known or {"work": frozenset({"업무"}), "video": frozenset({"영상"}), "game": frozenset({"게임"})}.get(it.category, frozenset())


def _time(m: float) -> str:
    from ai_core.work_dashboard import _fmt_min
    return _fmt_min(m)


def _say(items: list[Item], n: int = 6) -> str:
    return ", ".join(f"{i.name} {_time(i.minutes)}" for i in items[:n]) + (f" 외 {len(items) - n}개" if len(items) > n else "")


def choose(query: str, items: list[Item]) -> tuple[list[Item], frozenset, bool]:
    """(해당하는 항목, 물은 종류, 범위를 좁혔는지). 이름을 부르면 그것만, 종류를 물으면 그 종류만.
    '공부 말고', '일 아닌'이면 그것을 뺀 나머지."""
    q = query or ""
    all_names = [i.name for i in items]
    flip = _NOT_RE.search(q)
    if flip:   # '일한 시간 말고 쉰 건' → 앞의 '일'만 뺀다
        before = q[:flip.start()].strip()
        drop = kinds.asked_kinds(before) or (kinds.WORK if before.endswith("일") else frozenset())
        names = kinds.named_items(before, all_names)
        if drop or names:
            return [i for i in items if i.name not in names and not (_kinds(i) & drop)], frozenset(), True
        return items, frozenset(), False
    names = kinds.named_items(q, all_names)
    if names:
        return [i for i in items if i.name in names], frozenset(), True
    ask = kinds.asked_kinds(q)
    if not ask or _TOTAL_RE.search(q):
        return items, frozenset(), False
    return [i for i in items if _kinds(i) & ask], ask, True


_CAT_OF = {kinds.WORK: "작업", frozenset({"영상"}): "영상", frozenset({"게임"}): "게임"}


def answer(query: str, when: str, rec: Records) -> str:
    items = rec.items
    if not items and not rec.cats:
        return f"{when} 기록이에요.\n{rec.raw}"
    if _SITE_RE.search(query or "") and any(i.site for i in items):
        items = [i for i in items if i.site]
    chosen, ask, narrowed = choose(query, items)
    total = sum(rec.cats.values()) or sum(i.minutes for i in rec.items)
    everything = (", ".join(f"{n} {_time(m)}" for n, m in sorted(rec.cats.items(), key=lambda kv: -kv[1])) if rec.cats else "")

    # 작업·영상·게임은 기록에 전체 시간이 따로 있다. 항목을 더하는 것보다 정확하다
    cat = _CAT_OF.get(ask)
    if cat and rec.cats:
        if cat not in rec.cats:
            return f"{when} 기록에 {cat} 시간은 없어요. 남아 있는 기록은 {everything}이에요."
        detail = f" 오래 본 건 {_say(chosen, 4)}이에요." if chosen else ""
        return f"{when} {cat} 시간은 {_time(rec.cats[cat])}이에요.{detail}"

    if narrowed and not chosen:
        return f"{when} 기록에서 물어본 활동은 찾지 못했어요. 남아 있는 기록은 {everything or _say(items)}이에요."
    if _TOP_RE.search(query or "") and chosen:
        rest = f" 그다음은 {_say(chosen[1:3])}이에요." if len(chosen) > 1 else ""
        return f"{when} 가장 오래 한 건 {chosen[0].name}, {_time(chosen[0].minutes)}이에요.{rest}"
    if not narrowed:
        if rec.cats:
            detail = f" 오래 본 건 {_say(items, 5)}이에요." if items else ""
            return f"{when} 기록은 모두 {_time(total)}이에요. 종류별로는 {everything}이에요.{detail}"
        if len(items) == 1:
            return f"{when} 기록은 {_say(items)}이에요."
        return f"{when} 기록은 모두 {_time(total)}이에요. {_say(items)} 순으로 많이 썼어요."

    if len(chosen) == 1:
        text = f"{when} 기록으로는 {_say(chosen)}이에요."
    else:
        text = f"{when} 기록으로는 모두 {_time(sum(i.minutes for i in chosen))}이에요. {_say(chosen)}을 더한 시간이에요."
    if rec.partial:
        return text + " (하루 요약에 남은 오래 본 창만 셌어요. 실제보다 적을 수 있어요.)"
    unknown = [i.name for i in items if not _kinds(i)] if ask else []
    if unknown:   # 종류를 모르는 이름이 있으면 빠뜨렸을 수 있다고 밝힌다
        text += f" ({', '.join(unknown[:3])}{' 등' if len(unknown) > 3 else ''}: 어떤 종류인지 몰라 뺐어요.)"
    return text


def day_label(days: list[str], query: str = "") -> str:
    """'어제(12월 15일)', '이번 주(12월 10일~12월 16일)'."""
    ko = lambda d: f"{int(d[5:7])}월 {int(d[8:10])}일"
    span = ko(days[0]) if len(days) == 1 else f"{ko(days[0])}~{ko(days[-1])}"
    words = re.findall(_DAY, query or "")
    return f"{words[0]}({span})" if len(words) == 1 else span
