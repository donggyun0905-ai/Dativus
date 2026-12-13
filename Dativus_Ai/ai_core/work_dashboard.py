"""작업 대시보드: Dati가 모은 창·탭 기록(Brain_Data ClickHouse activity_segments)으로 만드는 대시보드.

- 숫자는 전부 기록에서 직접 센다. LLM이 숫자를 지어내지 않는다 (기존 대시보드 노드의 약점)
- 창 제목은 화면 정보라 외부 LLM(Groq)으로 보내지 않는다. 이 모듈은 LLM을 아예 쓰지 않는다
- ClickHouse 주소(BRAIN_CLICKHOUSE_URL)가 없으면 꺼진다
- 차트 형식은 웹 CanvasArea가 그리는 형식 그대로 (pie / bar / progress / scorecard / table)
"""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import urllib.parse
import urllib.request
from collections import defaultdict

OWN_APPS = {"dati", "dativus-desktop"}
MIN_SECONDS = 15          # Dati 기준과 같다: 이보다 짧은 구간은 잠깐 지나간 창
TOP_N = 8
COLORS = ["#6366f1", "#8b5cf6", "#ec4899", "#f59e0b", "#10b981", "#06b6d4", "#ef4444", "#84cc16"]
# brain_bus.ACTIVITY_CATEGORIES 와 같은 이름
CATEGORY_KO = {"work": "작업", "ai_chat": "AI 대화", "video": "영상", "game": "게임", "other": "기타", "": "기타"}

_DASH_WORDS = r"(대시\s*보드|현황|한눈에|차트|그래프|통계|리포트|보고서)"
_WORK_WORDS = r"(작업|한\s*일|활동|뭐\s*했|무엇을\s*했|시간\s*(을|를)?\s*(썼|보냈)|집중)"


def is_work_dashboard_query(query: str) -> bool:
    """'오늘 작업 대시보드', '이번 주 활동 현황 보여 줘', '어제 뭐 했는지 차트로' 같은 질문"""
    q = query or ""
    return bool(re.search(_WORK_WORDS, q) and re.search(_DASH_WORDS, q))


def period_of(query: str, today: dt.date) -> tuple[dt.date, dt.date, str]:
    """질문 속 기간. 말이 없으면 오늘"""
    q = query or ""
    if re.search(r"이번\s*주|요즘|최근|일주일|7일", q):
        return today - dt.timedelta(days=6), today, "최근 7일"
    if "그제" in q or "그저께" in q:
        d = today - dt.timedelta(days=2)
        return d, d, "그제"
    if "어제" in q:
        d = today - dt.timedelta(days=1)
        return d, d, "어제"
    m = re.search(r"(\d+)\s*일\s*전", q)
    if m:
        d = today - dt.timedelta(days=int(m.group(1)))
        return d, d, f"{m.group(1)}일 전"
    return today, today, "오늘"


def _fmt_min(minutes: float) -> str:
    m = int(round(minutes))
    if m < 60:
        return f"{m}분"
    h, r = divmod(m, 60)
    return f"{h}시간 {r}분" if r else f"{h}시간"


def _place(seg: dict) -> str:
    """앱·사이트 이름: 브라우저면 사이트(host), 아니면 앱"""
    host = (seg.get("host") or "").strip()
    if host:
        return host[4:] if host.startswith("www.") else host
    return (seg.get("app") or "기타").strip() or "기타"


def _clean(segments: list[dict]) -> list[dict]:
    out, seen = [], set()
    for s in segments:
        app = (s.get("app") or "").lower()
        if app in OWN_APPS:
            continue
        sec = float(s.get("seconds") or 0)
        if sec < MIN_SECONDS:
            continue
        key = (s.get("app"), s.get("start"))
        if key in seen:
            continue
        seen.add(key)
        out.append({**s, "seconds": sec})
    return out


def build_dashboard(segments: list[dict], label: str) -> tuple[dict, str]:
    """(대시보드 JSON, 짧은 설명 글). segments: app, title, host, category, start('YYYY-MM-DD HH:MM:SS' 현지 시각), seconds"""
    segs = _clean(segments)
    if not segs:
        return {}, f"{label} Dati가 모은 작업 기록이 아직 없어요. Dati를 켜 두고 평소처럼 쓰면 쌓여요."

    total_min = sum(s["seconds"] for s in segs) / 60
    by_place: dict[str, float] = defaultdict(float)
    by_cat: dict[str, float] = defaultdict(float)
    by_hour: dict[int, float] = defaultdict(float)
    by_title: dict[tuple[str, str], float] = defaultdict(float)
    days = set()
    for s in segs:
        m = s["seconds"] / 60
        by_place[_place(s)] += m
        by_cat[CATEGORY_KO.get(s.get("category") or "", s.get("category") or "기타")] += m
        start = str(s.get("start") or "")
        if len(start) >= 13 and start[11:13].isdigit():
            by_hour[int(start[11:13])] += m
            days.add(start[:10])
        title = (s.get("title") or "").strip()
        if title:
            by_title[(title[:60], _place(s))] += m
    longest = max(segs, key=lambda s: s["seconds"])
    top_place = max(by_place.items(), key=lambda kv: kv[1])

    places = sorted(by_place.items(), key=lambda kv: -kv[1])[:TOP_N]
    cats = sorted(by_cat.items(), key=lambda kv: -kv[1])
    cat_total = sum(v for _, v in cats) or 1
    hours = range(min(by_hour), max(by_hour) + 1) if by_hour else []
    per_day = len(days) or 1
    titles = sorted(by_title.items(), key=lambda kv: -kv[1])[:5]

    charts = [
        {"id": "work_score", "chartType": "scorecard", "title": f"{label} 한눈에", "data": [
            {"name": "총 작업 시간" if per_day == 1 else "하루 평균", "value": _fmt_min(total_min / per_day)},
            {"name": "가장 오래 쓴 곳", "value": top_place[0]},
            {"name": "가장 긴 집중", "value": f"{_fmt_min(longest['seconds'] / 60)} ({_place(longest)})"},
            {"name": "창 전환", "value": f"{len(segs)}번"},
        ]},
        {"id": "work_places", "chartType": "bar", "title": "앱·사이트별 시간 (분)",
         "data": [{"name": n, "value": round(v)} for n, v in places]},
        {"id": "work_kinds", "chartType": "pie", "title": "종류별 비중 (%)",
         "data": [{"name": n, "value": round(v * 100 / cat_total), "color": COLORS[i % len(COLORS)]}
                  for i, (n, v) in enumerate(cats)]},
    ]
    if by_hour:
        charts.append({"id": "work_hours", "chartType": "bar",
                       "title": "시간대별 작업 (분)" if per_day == 1 else "시간대별 작업 (분, 기간 합계)",
                       "data": [{"name": f"{h}시", "value": round(by_hour.get(h, 0))} for h in hours]})
    if titles:
        charts.append({"id": "work_titles", "chartType": "table", "title": "가장 오래 본 창",
                       "columns": ["창", "곳", "시간"],
                       "data": [{"name": t, "place": p, "value": _fmt_min(v)} for (t, p), v in titles]})

    dashboard = {
        "title": f"{label} 작업 대시보드",
        "description": "Dati가 모은 창·탭 기록으로 센 값이에요 (15초 미만 창은 뺐어요).",
        "charts": charts,
    }
    text = (f"{label} 작업은 총 {_fmt_min(total_min)}이에요. "
            f"가장 오래 쓴 곳은 {top_place[0]}({_fmt_min(top_place[1])})이고, "
            f"가장 길게 집중한 건 {_place(longest)}에서 {_fmt_min(longest['seconds'] / 60)}이었어요. "
            "자세한 건 대시보드에 띄워 뒀어요.")
    return dashboard, text


# ── ClickHouse 읽기 ────────────────────────────────────────

def is_enabled() -> bool:
    return bool(os.getenv("BRAIN_CLICKHOUSE_URL", "").strip())


def fetch_segments(user_id: str, start: dt.date, end: dt.date, tz: str | None = None) -> list[dict]:
    """Brain_Data activity_segments에서 이 사용자의 기간 구간을 읽는다 (같은 구간을 여러 번 보낸 건 FINAL로 하나만)"""
    base = os.getenv("BRAIN_CLICKHOUSE_URL", "").rstrip("/")
    tz = tz or os.getenv("DATI_TZ", "Asia/Seoul")
    sql = (
        "SELECT app, title, host, category, "
        "toString(toTimeZone(start_at, {tz:String})) AS start, seconds "
        "FROM databrain.activity_segments FINAL "
        "WHERE user_id = {uid:String} "
        "AND toDate(toTimeZone(start_at, {tz:String})) BETWEEN {d0:Date} AND {d1:Date} "
        "ORDER BY start_at FORMAT JSONEachRow"
    )
    params = {"param_uid": user_id, "param_tz": tz, "param_d0": start.isoformat(), "param_d1": end.isoformat()}
    url = f"{base}/?{urllib.parse.urlencode(params)}"
    req = urllib.request.Request(url, data=sql.encode("utf-8"), method="POST", headers={
        "X-ClickHouse-User": os.getenv("BRAIN_CLICKHOUSE_USER", "databrain"),
        "X-ClickHouse-Key": os.getenv("BRAIN_CLICKHOUSE_PASSWORD", "databrain"),
    })
    with urllib.request.urlopen(req, timeout=10) as r:
        body = r.read().decode("utf-8")
    return [json.loads(line) for line in body.splitlines() if line.strip()]


def make(user_id: str, query: str, today: dt.date | None = None) -> tuple[dict, str]:
    """질문 → (대시보드, 설명). 꺼져 있거나 실패하면 ({}, 안내 글)"""
    if not is_enabled():
        return {}, "작업 기록 저장소(Brain_Data)가 연결돼 있지 않아서 작업 대시보드를 만들 수 없어요."
    today = today or dt.datetime.now(_tzinfo()).date()
    d0, d1, label = period_of(query, today)
    try:
        segs = fetch_segments(user_id, d0, d1)
    except Exception as e:  # noqa: BLE001 - 사용자에게는 짧게, 로그에는 자세히
        print(f"[WorkDashboard] ClickHouse 읽기 실패: {e}")
        return {}, "작업 기록을 읽지 못했어요. 잠시 뒤 다시 물어봐 주세요."
    return build_dashboard(segs, label)


def _tzinfo():
    try:
        from zoneinfo import ZoneInfo
        return ZoneInfo(os.getenv("DATI_TZ", "Asia/Seoul"))
    except Exception:  # noqa: BLE001
        return None
