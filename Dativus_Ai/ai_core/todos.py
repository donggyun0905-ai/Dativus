"""할 일·알림 — 말 알아듣기와 답 문장 (모델 없음, DB 없음, 테스트 있음). 저장은 database/todo_store.py

'내일 3시에 회의 알려줘', '매일 아침 9시에 약 먹으라고 알려줘', '할 일 보여줘', '1번 끝'
날짜·시각은 코드가 읽는다. 답에는 알아들은 시각을 그대로 적어서, 잘못 읽었으면 바로 보이게 한다.
평범한 질문을 가로채지 않게 짧고 분명한 말만 본다. 아니면 None → 원래 길로.
"""
from __future__ import annotations

import datetime as dt
import re

WEEK = "월화수목금토일"
MAX_TEXT = 200
TEAM_NOTICE = "할 일·알림·브리핑은 나만 보는 거라 '개인 공간'에서 말해 주세요."

_NUM = {"한": 1, "두": 2, "세": 3, "네": 4, "다섯": 5, "여섯": 6, "일곱": 7, "여덟": 8, "아홉": 9, "열": 10, "열한": 11, "열두": 12}
_N = r"(\d{1,3}|열두|열한|" + "|".join(k for k in _NUM if k not in ("열한", "열두")) + ")"
_REL_DAY = {"오늘": 0, "내일": 1, "모레": 2, "글피": 3}
_PART_HOUR = {"아침": 9, "점심": 12, "정오": 12, "저녁": 18, "밤": 21, "자정": 0}

_AFTER_RE = re.compile(_N + r"\s*(시간|분)\s*(반)?\s*(?:뒤|후|있다가|이따가)(?:에)?")
_AFTER_DAY_RE = re.compile(_N + r"\s*(일|주일?|달|개월)\s*(?:뒤|후)(?:에)?")
_DAY_RE = re.compile(r"(오늘|내일|모레|글피)")
_WDAY_RE = re.compile(r"(이번\s*주|다음\s*주)?\s*([월화수목금토일])요일")
_MD_RE = re.compile(r"(\d{1,2})\s*월\s*(\d{1,2})\s*일")
_REPEAT_RE = re.compile(r"(매일|날마다|평일(?:마다|에)?|매주)")
_CLOCK_RE = re.compile(r"(오전|오후|아침|점심|저녁|밤|새벽)?\s*(?:(\d{1,2}):(\d{2})|" + _N + r"\s*시(?!간)\s*(?:(\d{1,2})\s*분|(반))?)")
_PART_RE = re.compile(r"(아침|점심|정오|저녁|밤|자정)(?=\s|에|까지|마다|$)")
_JOSA = r"\s*(?:에는|에|까지|마다|쯤|경)?"

_ALERT_RE = re.compile(r"\s*(?:좀\s*)?(?:알려\s*(?:줘|주라|주세요|줄래)|말해\s*줘|깨워\s*줘|알림\s*(?:좀\s*)?(?:해\s*줘|줘|설정\S*(?:\s*해?\s*줘)?|맞춰\s*줘)?|리마인드\s*(?:해\s*)?(?:줘)?|"
                       r"(?:잊지|까먹지)\s*않게\s*(?:해\s*)?(?:줘)?)\s*[.!~]*$")
_ADD_RE = re.compile(r"\s*(?:을|를|은|는|이|가)?\s*(?:내\s*)?(?:할\s*일|투두|todo)\s*(?:목록|리스트)?\s*(?:에|로|으로)?\s*(?:좀\s*)?"
                     r"(?:추가|저장|등록|넣어|적어|기록)\s*(?:해|둬|놔)?\s*(?:줘|주세요|둬|놔)?\s*[.!~]*$", re.I)
_ADD_HEAD_RE = re.compile(r"^\s*(?:할\s*일|투두|todo)\s*(?:추가|등록)?\s*[:：]\s*(.+)$", re.I)
_LIST_RE = re.compile(r"^\s*(?:내\s*)?(?:(오늘|내일|이번\s*주|남은|전체|지난)\s*)?(?:내\s*)?(?:할\s*일|투두|todo|알림)\s*(?:목록|리스트)?\s*(?:이|은|는|을|를|들)?\s*(?:좀\s*)?(?:다\s*)?"
                      r"(?:보여\s*줘?|알려\s*줘|뭐\s*(?:야|지|있\S*|남았\S*)?|뭐가\s*있\S*|있\S{0,3}|확인(?:해\s*줘)?|몇\s*개\S*)?\s*[?.!~]*$", re.I)
_NTH_RE = re.compile(r"^\s*(?:할\s*일\s*)?(\d{1,2})\s*번(?:째)?\s*(?:할\s*일\s*)?(?:은|는|을|를|거|것)?\s*(완료|끝\S*|다\s*했\S*|했어\S*|체크|지워|삭제|취소|빼)\s*(?:해|처리)?\s*(?:해\s*)?(?:줘|주세요|했어)?\s*[.!~]*$")
_DONE_RE = re.compile(r"^\s*(.{1,40}?)\s*(?:은|는|을|를)?\s*(?:할\s*일\s*)?(?:완료(?:\s*했어)?|끝냈어|끝났어|다\s*했어)\s*[.!~]*$")
# '알려줘'로 끝나도 알림이 아니라 물음인 말
_ASK_RE = re.compile(r"뭐|무엇|무슨|어떤|어떻게|어디|언제|누가|누구|왜|몇|날씨|방법|결과|순위|뉴스|차이|추천|요약|https?:|시간표|상영|환율|주가|경기|만드는|하는\s*법")


def _n(s: str) -> int:
    return _NUM[s] if s in _NUM else int(s)


class Past(ValueError):
    """이미 지난 시각을 말했다"""


def parse_when(q: str, now: dt.datetime) -> tuple[dt.datetime | None, bool, str, str]:
    """(언제, 시각까지 말했는지, 반복 ''|day|weekday|week, 시간 말을 뺀 나머지 글). 없는 날짜·지난 시각은 Past."""
    rest = q

    def cut(m: re.Match) -> None:
        nonlocal rest
        tail = re.match(_JOSA, rest[m.end():])
        rest = rest[:m.start()] + " " + rest[m.end() + tail.end():]

    if m := _AFTER_RE.search(rest):
        mins = _n(m.group(1)) * (60 if m.group(2) == "시간" else 1) + (30 if m.group(3) and m.group(2) == "시간" else 0)
        cut(m)
        return (now + dt.timedelta(minutes=mins)).replace(microsecond=0), True, "", rest

    day: dt.date | None = None
    repeat, said_today, wday = "", False, None
    if m := _REPEAT_RE.search(rest):
        repeat = "week" if m.group(1) == "매주" else "weekday" if m.group(1).startswith("평일") else "day"
        cut(m)
    if m := _AFTER_DAY_RE.search(rest):
        k = _n(m.group(1))
        day = now.date() + dt.timedelta(days=k * {"일": 1, "주": 7, "주일": 7, "달": 30, "개월": 30}[m.group(2)])
        cut(m)
    elif m := _MD_RE.search(rest):
        try:
            day = dt.date(now.year, int(m.group(1)), int(m.group(2)))
            if day < now.date():
                day = day.replace(year=now.year + 1)
        except ValueError:
            raise Past("없는 날짜예요")
        cut(m)
    elif m := _WDAY_RE.search(rest):
        wday = WEEK.index(m.group(2))
        monday = now.date() - dt.timedelta(days=now.weekday())
        if m.group(1) and m.group(1).startswith("다음"):
            day = monday + dt.timedelta(days=7 + wday)
        elif m.group(1):
            day = monday + dt.timedelta(days=wday)
            if day < now.date():
                raise Past("이미 지난 날이에요")
        else:
            day = now.date() + dt.timedelta(days=(wday - now.weekday()) % 7)
        cut(m)
    elif m := _DAY_RE.search(rest):
        day = now.date() + dt.timedelta(days=_REL_DAY[m.group(1)])
        said_today = m.group(1) == "오늘"
        cut(m)
    if repeat == "week" and wday is None:
        wday, day = now.weekday(), day or now.date()

    hour = minute = None
    part = ""
    if m := _CLOCK_RE.search(rest):
        part = m.group(1) or ""
        h = int(m.group(2)) if m.group(2) else _n(m.group(4))
        minute = int(m.group(3) or m.group(5) or (30 if m.group(6) else 0))
        if h > 24 or minute > 59:
            raise Past("없는 시각이에요")
        h %= 24
        if part in ("오후", "저녁", "밤", "점심") and h < 12 and not (part == "점심" and h == 11):
            h += 12
        if part in ("오전", "아침", "새벽") and h == 12:
            h = 0
        if part == "밤" and h == 12:              # '밤 12시'는 그날이 끝나는 자정
            h, day, said_today = 0, (day or now.date()) + dt.timedelta(days=1), False
        # 오전·오후를 말하지 않은 1~6시는 낮으로 본다 ('내일 3시 회의'). 오늘이면 아래에서 다음에 오는 그 시각
        if not part and not m.group(2) and 1 <= h <= 6 and (repeat or (day and day != now.date())):
            h += 12
        hour = h
        cut(m)
    elif m := _PART_RE.search(rest):
        hour, minute = _PART_HOUR[m.group(1)], 0
        if m.group(1) == "자정":
            day = (day or now.date()) + dt.timedelta(days=1)
        cut(m)

    if day is None and hour is None and not repeat:
        return None, False, "", q
    timed = hour is not None
    at = dt.datetime.combine(day or now.date(), dt.time(hour if timed else 9, minute or 0), now.tzinfo)
    if repeat:
        while at <= now or (repeat == "weekday" and at.weekday() > 4):
            at += dt.timedelta(days=7 if repeat == "week" else 1)
        return at, True, repeat, rest
    if timed and at <= now and at.date() == now.date():
        if not part and at.hour < 12 and at + dt.timedelta(hours=12) > now:
            at += dt.timedelta(hours=12)          # 오전·오후를 안 말했으면 다음에 오는 그 시각
        elif said_today or wday is not None:
            raise Past("이미 지난 시각이에요")
        else:
            at += dt.timedelta(days=1)
    return at, timed, "", rest


def next_time(at: dt.datetime, repeat: str, now: dt.datetime) -> dt.datetime:
    """반복 알림의 다음 시각 (지금보다 뒤)."""
    step = dt.timedelta(days=7 if repeat == "week" else 1)
    at += step
    while at <= now or (repeat == "weekday" and at.weekday() > 4):
        at += step
    return at


def _clean(text: str) -> str:
    t = re.sub(r"\s+", " ", text).strip(" ,.!~")
    t = re.sub(r"\s*(?:해야\s*(?:한다고|된다고|해|돼|하는\s*거)|하라고|한다고|있다고|있는\s*거|하는\s*거)$", "", t)
    # '약 먹으라고' → '약 먹기', '병원 가라고' → '병원 가기', '회의라고' → '회의'
    t = re.sub(r"(\S)(?:으라고|야\s*(?:한다고|된다고))$", r"\1기", t)
    t = re.sub(r"(가|오|사|보|내|주|쓰|자|리|기|치|우|꾸|끄)(?:라고|는\s*거)$", r"\1기", t)
    t = re.sub(r"이?라고$", "", t)
    t = re.sub(r"(?<=[가-힣])\s*(?:을|를)$", "", t).strip()
    return re.sub(r"^(?:나한테|나에게|저한테)\s*|\s*(?:나한테|나에게|저한테)$", "", t).strip()[:MAX_TEXT]


def parse(query: str, now: dt.datetime) -> dict | None:
    """{action: add|list|done|remove|done_text|error, …} 또는 None(할 일 말이 아님)."""
    q = re.sub(r"\s+", " ", (query or "")).strip()
    if not q or len(q) > 160:
        return None
    if m := _LIST_RE.match(q):
        return {"action": "list", "range": re.sub(r"\s", "", m.group(1) or "")}
    if m := _NTH_RE.match(q):
        return {"action": "remove" if re.match(r"지워|삭제|취소|빼", m.group(2)) else "done", "nth": int(m.group(1))}

    body, explicit = None, False
    if m := _ADD_HEAD_RE.match(q):
        body, explicit = m.group(1), True
    elif m := _ADD_RE.search(q):
        body, explicit = q[:m.start()], True
        if not body.strip():
            return {"action": "error", "text": "무엇을 할 일로 적을까요? “금요일까지 보고서 쓰기 할 일에 추가해줘”처럼 말해 주세요."}
    elif m := _ALERT_RE.search(q):
        body = q[:m.start()]
        strong = bool(re.search(r"알림|깨워|리마인드|않게", m.group(0)))
        if _ASK_RE.search(body):
            return None
        explicit = False
        if not body.strip():
            return None
    if body is None:
        m = _DONE_RE.match(q)
        return {"action": "done_text", "text": m.group(1).strip()} if m else None
    try:
        at, timed, repeat, rest = parse_when(body, now)
    except Past as e:
        return {"action": "error", "text": f"{e}. 다른 날짜나 시각으로 말해 주세요."}
    if not explicit and not (timed or repeat or (at and strong)):
        return None                       # '내일 회의 자료 알려줘'처럼 시각이 없으면 물음으로 본다
    text = _clean(rest)
    if not text:
        if explicit and not at:
            return None
        text = "알림"
    return {"action": "add", "text": text, "at": at, "timed": timed, "repeat": repeat}


# ── 답 문장 ───────────────────────────────────────────────────

def when_text(at: dt.datetime | None, timed: bool, repeat: str, now: dt.datetime) -> str:
    if at is None:
        return ""
    at = at.astimezone(now.tzinfo) if at.tzinfo and now.tzinfo else at
    clock = f"{'오전' if at.hour < 12 else '오후'} {at.hour % 12 or 12}시" + (f" {at.minute}분" if at.minute else "")
    if repeat:
        return {"day": "매일", "weekday": "평일마다", "week": f"매주 {WEEK[at.weekday()]}요일"}[repeat] + " " + clock
    gap = (at.date() - now.date()).days
    day = {0: "오늘", 1: "내일", -1: "어제"}.get(gap) or f"{at.month}월 {at.day}일({WEEK[at.weekday()]})"
    if at.year != now.year and abs(gap) > 1:
        day = f"{at.year}년 {day}"
    return f"{day} {clock}" if timed else day


def line(t: dict, now: dt.datetime) -> str:
    when = when_text(t.get("at"), t.get("timed", False), t.get("repeat", ""), now)
    late = " · 지남" if is_late(t, now) else ""
    return f"{t['text']}" + (f" ({when}{late})" if when else "")


def is_late(t: dict, now: dt.datetime) -> bool:
    at = t.get("at")
    if at is None or t.get("repeat"):
        return False
    return at < now if t.get("timed") else at.astimezone(now.tzinfo).date() < now.date()


def added(t: dict, now: dt.datetime) -> str:
    when = when_text(t["at"], t["timed"], t["repeat"], now)
    if not when:
        return f"할 일에 적어 뒀어요: **{t['text']}**"
    if t["timed"]:
        return f"알겠어요. **{when}**에 알려 드릴게요: **{t['text']}**\n\n알림은 Dativus 화면이 열려 있을 때 떠요."
    return f"할 일에 적어 뒀어요: **{t['text']}** ({when})"


def in_range(rows: list[dict], rng: str, now: dt.datetime) -> list[dict]:
    if rng not in ("오늘", "내일", "이번주", "지난"):
        return rows
    today = now.date()
    if rng == "지난":
        return [r for r in rows if is_late(r, now)]
    lo, hi = {"오늘": (None, today), "내일": (today + dt.timedelta(days=1),) * 2,
              "이번주": (None, today + dt.timedelta(days=6 - today.weekday()))}[rng]
    out = []
    for r in rows:
        d = r["at"].astimezone(now.tzinfo).date() if r.get("at") else None
        if d is None:
            if rng == "오늘":
                out.append(r)             # 날짜 없는 일은 오늘 목록에 같이
        elif d <= hi and (lo is None or d >= lo):
            out.append(r)
    return out


def listing(rows: list[dict], rng: str, now: dt.datetime) -> str:
    """번호는 전체 목록의 번호를 쓴다 ('2번 끝'이 어느 목록을 봤든 같은 일을 가리키게)."""
    nth = {r["id"]: i for i, r in enumerate(rows, 1)}
    shown = in_range(rows, rng, now)
    name = {"이번주": "이번 주 "}.get(rng, f"{rng} " if rng in ("오늘", "내일", "지난") else "")
    if not shown:
        extra = f" 다른 날 할 일은 {len(rows)}개 있어요." if rows else " “내일 3시에 회의 알려줘”처럼 말하면 적어 둘게요."
        return f"{name}할 일이 없어요.{extra}"
    body = "\n".join(f"- **{nth[r['id']]}번** {line(r, now)}" for r in shown)
    return f"{name}할 일 {len(shown)}개예요.\n\n{body}\n\n끝낸 일은 “{nth[shown[0]['id']]}번 끝”이라고 말해 주세요."


def match_text(rows: list[dict], text: str) -> dict | None:
    """'보고서 끝냈어' → 그 말이 든 할 일이 꼭 하나일 때만."""
    key = re.sub(r"\s", "", text)
    if len(key) < 2:
        return None
    hits = [r for r in rows if key in re.sub(r"\s", "", r["text"]) or re.sub(r"\s", "", r["text"]) in key]
    return hits[0] if len(hits) == 1 else None
