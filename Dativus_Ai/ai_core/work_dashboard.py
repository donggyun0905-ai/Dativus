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

# ── 종류 나누기 ─────────────────────────────────────────────
# Dati가 보낸 category(work/ai_chat/video/game/other)는 굵어서, 서버에서 앱·사이트·제목으로 한 번 더 나눈다.
# 작업 = 개발·문서·검색·AI 대화(+Dati가 작업으로 본 기타 앱), 쉬는 시간 = 영상·게임·메신저 (2026-12-14 사용자 피드백)
KIND_DEV, KIND_DOC, KIND_SEARCH, KIND_AI = "개발", "문서", "검색", "AI 대화"
KIND_VIDEO, KIND_GAME, KIND_CHAT, KIND_WORK, KIND_OTHER = "영상", "게임", "메신저", "기타 작업", "기타"
WORK_KINDS = {KIND_DEV, KIND_DOC, KIND_SEARCH, KIND_AI, KIND_WORK}
BREAK_KINDS = {KIND_VIDEO, KIND_GAME, KIND_CHAT}
KIND_COLORS = {KIND_DEV: "#6366f1", KIND_DOC: "#06b6d4", KIND_SEARCH: "#84cc16", KIND_AI: "#8b5cf6", KIND_WORK: "#10b981",
               KIND_VIDEO: "#ef4444", KIND_GAME: "#f59e0b", KIND_CHAT: "#ec4899", KIND_OTHER: "#9ca3af"}

DEV_APPS = {"code", "cursor", "idea64", "idea", "pycharm64", "pycharm", "webstorm64", "devenv", "windowsterminal", "powershell",
            "pwsh", "cmd", "datagrip64", "docker desktop", "postman", "github desktop", "sublime_text", "notepad++", "wsl"}
DOC_APPS = {"notion", "obsidian", "winword", "excel", "powerpnt", "hwp", "acrord32", "acrobat", "onenote"}
AI_APPS = {"chatgpt", "claude", "gemini"}
CHAT_APPS = {"kakaotalk", "discord", "telegram", "slack", "line", "whatsapp", "teams", "ms-teams"}
GAME_APPS = {"endfield", "arknights", "bluearchive", "nikke", "maplestory", "lostark", "leagueclient", "valorant", "overwatch",
             "genshinimpact", "starrail", "zenlesszonezero", "minecraft", "steam", "epicgameslauncher", "hoyoplay", "battle.net"}
DEV_HOSTS = ("github.com", "colab.research.google.com", "gitlab.com", "stackoverflow.com", "localhost", "127.0.0.1", "vercel.com", "hub.docker.com",
             "pypi.org", "npmjs.com", "developer.mozilla.org", "crates.io")
DOC_HOSTS = ("notion.so", "docs.google.com", "drive.google.com", "developers.google.com", "velog.io", "tistory.com", "wikipedia.org", "medium.com", "readthedocs", "confluence")
SEARCH_HOSTS = ("search.naver.com", "bing.com", "search.daum.net", "duckduckgo.com")
MAIL_HOSTS = ("mail.google.com", "calendar.google.com", "meet.google.com", "mail.naver.com", "outlook.live.com", "outlook.office.com")
AI_HOSTS = ("claude.ai", "chatgpt.com", "chat.openai.com", "gemini.google.com", "perplexity.ai", "wrtn.ai", "copilot.microsoft.com")
VIDEO_HOSTS = ("youtube.com", "netflix.com", "twitch.tv", "chzzk.naver.com", "tving.com", "laftel.net", "sooplive.co.kr")
CHAT_HOSTS = ("discord.com", "web.whatsapp.com", "web.telegram.org", "app.slack.com")


# Dati 0.2.3까지는 앱 이름이 실행 파일 이름이 아니라 설명으로 쌓였다 ("Microsoft Edge", "KakaoTalk(32-bit)", "HWP 2022")
APP_ALIASES = {"visual studio code": "code", "windows terminal": "windowsterminal", "windows terminal host": "windowsterminal",
               "windows powershell": "powershell", "windows command processor": "cmd", "intellij idea": "idea",
               "docker desktop launcher": "docker desktop", "microsoft excel": "excel", "microsoft word": "winword",
               "microsoft powerpoint": "powerpnt", "microsoft onenote": "onenote", "microsoft teams": "ms-teams",
               "adobe acrobat": "acrobat", "jetbrains_client64": "idea64"}


def _app_key(app: str) -> str:
    a = (app or "").split("\0")[0].strip().lower()
    if a.endswith(".exe"):
        a = a[:-4]
    if a in APP_ALIASES:
        return APP_ALIASES[a]
    a = re.sub(r"\s*\([^)]*\)\s*$", "", a)          # "kakaotalk(32-bit)" → "kakaotalk"
    a = re.sub(r"\s+\d+(\.\d+)*$", "", a).strip()    # "hwp 2022" → "hwp"
    return APP_ALIASES.get(a, a)


def _host_has(host: str, names: tuple[str, ...]) -> bool:
    return any(n in host for n in names)


def kind_of(seg: dict) -> str:
    """구간 하나의 종류 (KIND_*). 사이트 → 앱 → Dati category 순서로 본다"""
    app = _app_key(seg.get("app") or "")
    host = (seg.get("host") or "").lower()
    title = (seg.get("title") or "").lower()
    cat = seg.get("category") or ""
    if host:
        if _host_has(host, AI_HOSTS):
            return KIND_AI
        if _host_has(host, VIDEO_HOSTS):
            return KIND_VIDEO
        if _host_has(host, CHAT_HOSTS):
            return KIND_CHAT
        if _host_has(host, DEV_HOSTS) or host.startswith("docs.") or "/docs" in host:
            return KIND_DEV if _host_has(host, DEV_HOSTS) else KIND_DOC
        if _host_has(host, DOC_HOSTS):
            return KIND_DOC
        if _host_has(host, MAIL_HOSTS):
            return KIND_WORK
        # 구글은 검색 주소(google.com, www.google.co.kr)만 검색이다. 메일·지도 같은 하위 주소는 아니다
        if _host_has(host, SEARCH_HOSTS) or re.fullmatch(r"(www\.)?google(\.[a-z]{2,3}){1,2}", host) or "검색" in title:
            return KIND_SEARCH
    if app in GAME_APPS:
        return KIND_GAME
    if app in CHAT_APPS:
        return KIND_CHAT
    if app in AI_APPS:
        return KIND_AI
    if app in DEV_APPS:
        return KIND_DEV
    if app in DOC_APPS:
        return KIND_DOC
    return {"ai_chat": KIND_AI, "video": KIND_VIDEO, "game": KIND_GAME, "work": KIND_WORK}.get(cat, KIND_OTHER)

_DASH_WORDS = r"(대시\s*보드|현황|한눈에|차트|그래프|통계|리포트|보고서)"
_WORK_WORDS = r"(작업|한\s*일|활동|뭐\s*했|무엇을\s*했|시간\s*(을|를)?\s*(썼|보냈)|집중)"


def is_work_dashboard_query(query: str) -> bool:
    """'오늘 작업 대시보드', '이번 주 활동 현황 보여 줘', '어제 뭐 했는지 차트로' 같은 질문"""
    q = query or ""
    return bool(re.search(_WORK_WORDS, q) and re.search(_DASH_WORDS, q))


def period_of(query: str, today: dt.date) -> tuple[dt.date, dt.date, str]:
    """질문 속 기간. 말이 없으면 오늘"""
    q = query or ""
    if re.search(r"지난\s*주|저번\s*주", q):
        mon = today - dt.timedelta(days=today.weekday() + 7)
        return mon, mon + dt.timedelta(days=6), "지난주"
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


def previous_period(d0: dt.date, d1: dt.date) -> tuple[dt.date, dt.date]:
    """비교용 바로 앞 기간 (같은 길이)"""
    span = (d1 - d0).days + 1
    return d0 - dt.timedelta(days=span), d0 - dt.timedelta(days=1)


def _fmt_min(minutes: float) -> str:
    m = int(round(minutes))
    if m < 60:
        return f"{m}분"
    h, r = divmod(m, 60)
    return f"{h}시간 {r}분" if r else f"{h}시간"


# 화면에 보일 이름. 예전 기록("Visual Studio Code")과 새 기록("Code")이 한 줄로 합쳐진다
APP_LABELS = {"code": "VS Code", "pycharm64": "PyCharm", "pycharm": "PyCharm", "idea64": "IntelliJ", "idea": "IntelliJ",
              "windowsterminal": "터미널", "powershell": "PowerShell", "docker desktop": "Docker Desktop",
              "excel": "엑셀", "winword": "워드", "powerpnt": "파워포인트", "onenote": "OneNote", "hwp": "한글", "acrobat": "Acrobat",
              "kakaotalk": "카카오톡", "chrome": "Chrome", "google chrome": "Chrome", "msedge": "Edge", "microsoft edge": "Edge",
              "explorer": "파일 탐색기", "windows 탐색기": "파일 탐색기", "ms-teams": "Teams"}


def _place(seg: dict) -> str:
    """앱·사이트 이름: 브라우저면 사이트(host), 아니면 앱"""
    host = (seg.get("host") or "").strip()
    if host:
        return host[4:] if host.startswith("www.") else host
    app = (seg.get("app") or "").split("\0")[0].strip()
    return APP_LABELS.get(_app_key(app)) or app or "기타"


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


def _by_hour(start: str, seconds: float) -> dict[int, float]:
    """구간을 시간대별 분으로 나눈다. 9:30부터 2시간이면 9시 30분 + 10시 60분 + 11시 30분.
    자정을 넘기면 24, 25…로 이어 센다 (23시 다음에 새벽이 오게)"""
    try:
        t = dt.datetime.fromisoformat(start[:19])
    except ValueError:
        return {}
    out: dict[int, float] = defaultdict(float)
    end = t + dt.timedelta(seconds=seconds)
    day = t.date()
    while t < end:
        nxt = min(end, t.replace(minute=0, second=0, microsecond=0) + dt.timedelta(hours=1))
        out[t.hour + 24 * (t.date() - day).days] += (nxt - t).total_seconds() / 60
        t = nxt
    return out


FOCUS_GAP = 120        # 작업 창 사이가 이만큼(초) 안 벌어지면 한 번의 집중으로 본다
BREAK_LIMIT = 60       # 집중 중 쉬는 창(영상·게임·메신저)이 이보다 길면 집중이 끊긴다


def _start_dt(seg: dict) -> dt.datetime | None:
    try:
        return dt.datetime.strptime(str(seg.get("start") or "")[:19], "%Y-%m-%d %H:%M:%S")
    except ValueError:
        return None


def focus_blocks(segs: list[dict]) -> list[dict]:
    """작업 창이 이어진 구간을 하나의 집중으로 묶는다 (코드 → 문서 → 검색처럼 앱이 바뀌어도).
    짧은 메신저 확인(1분 이하)은 집중을 끊지 않지만 시간에는 넣지 않는다.
    돌려주는 값: [{"start", "end", "minutes", "places": {곳: 분}}] (긴 순서)"""
    timed = sorted((s for s in segs if _start_dt(s)), key=_start_dt)
    blocks: list[dict] = []
    cur = None
    for s in timed:
        st = _start_dt(s)
        en = st + dt.timedelta(seconds=s["seconds"])
        is_work = s.get("kind") in WORK_KINDS
        if cur and (st - cur["end"]).total_seconds() > FOCUS_GAP:
            cur = None
        if not is_work:
            if s["seconds"] > BREAK_LIMIT:
                cur = None
            elif cur:
                cur["end"] = max(cur["end"], en)
            continue
        if cur is None:
            cur = {"start": st, "end": en, "minutes": 0.0, "places": defaultdict(float)}
            blocks.append(cur)
        cur["end"] = max(cur["end"], en)
        cur["minutes"] += s["seconds"] / 60
        cur["places"][_place(s)] += s["seconds"] / 60
    for b in blocks:
        b["places"] = dict(b["places"])
    return sorted(blocks, key=lambda b: -b["minutes"])


def _delta(now: float, before: float | None) -> str:
    if before is None:
        return ""
    d = int(round(now - before))
    return f"이전보다 {_fmt_min(abs(d))} {'많음' if d > 0 else '적음'}" if d else "이전과 같음"


def _score(name: str, value: str, *notes: str) -> dict:
    """숫자는 크게, 덧붙이는 말(note)은 작게 그린다"""
    note = " · ".join(n for n in notes if n)
    return {"name": name, "value": value, **({"note": note} if note else {})}


def _hour_order(by_hour: dict[int, float]) -> list[int]:
    """여러 날을 합칠 때 시간 순서: 가장 길게 비는 시간 다음부터 (새벽까지 일하면 9시 … 23시, 0시)"""
    used = sorted(h for h, v in by_hour.items() if v > 0)
    if not used:
        return []
    _, first = max(((b - a) % 24 or 24, b) for a, b in zip([used[-1]] + used[:-1], used))
    last = max((h - first) % 24 for h in used)
    return [(first + i) % 24 for i in range(last + 1)]


def _sums(segs: list[dict]) -> tuple[float, float]:
    work = sum(s["seconds"] for s in segs if s["kind"] in WORK_KINDS) / 60
    brk = sum(s["seconds"] for s in segs if s["kind"] in BREAK_KINDS) / 60
    return work, brk


def build_dashboard(segments: list[dict], label: str, previous: list[dict] | None = None,
                    prev_until: str | None = None, period: tuple[dt.date, dt.date] | None = None) -> tuple[dict, str]:
    """(대시보드 JSON, 짧은 설명 글). segments: app, title, host, category, start('YYYY-MM-DD HH:MM:SS' 현지 시각), seconds
    previous: 바로 앞 같은 길이 기간의 구간 (있으면 '이전보다 +n분'을 붙인다. 기록이 없으면 비교하지 않는다)
    period: (첫날, 끝날). 있으면 기록이 없는 날도 날짜별 차트에 자리를 둔다
    prev_until: 'HH:MM:SS'. '오늘'처럼 아직 안 끝난 날은 어제도 같은 시각까지만 센다 (안 그러면 저녁 전엔 늘 '줄었어요')"""
    segs = _clean(segments)
    if not segs:
        return {}, f"{label} Dati가 모은 작업 기록이 아직 없어요. Dati를 켜 두고 평소처럼 쓰면 쌓여요."

    for s in segs:
        s["kind"] = kind_of(s)
    total_min = sum(s["seconds"] for s in segs) / 60
    work_min = sum(s["seconds"] for s in segs if s["kind"] in WORK_KINDS) / 60
    break_min = sum(s["seconds"] for s in segs if s["kind"] in BREAK_KINDS) / 60
    by_place: dict[str, float] = defaultdict(float)
    by_cat: dict[str, float] = defaultdict(float)
    by_hour: dict[int, float] = defaultdict(float)
    by_title: dict[tuple[str, str], float] = defaultdict(float)
    days = set()
    for s in segs:
        m = s["seconds"] / 60
        by_place[_place(s)] += m
        by_cat[s["kind"]] += m
        start = str(s.get("start") or "")
        if s["kind"] in WORK_KINDS:
            for h, v in _by_hour(start, s["seconds"]).items():
                by_hour[h] += v
        if len(start) >= 10:
            days.add(start[:10])
        title = (s.get("title") or "").strip()
        if title:
            by_title[(title[:60], _place(s))] += m
    blocks = focus_blocks(segs)
    if blocks:
        b = blocks[0]
        main_place = max(b["places"].items(), key=lambda kv: kv[1])[0]
        focus_min, focus_where = b["minutes"], main_place + (" 등" if len(b["places"]) > 1 else "")
        focus_when = f"{b['start']:%H:%M}~{b['end']:%H:%M}"
    else:
        longest = max(segs, key=lambda s: s["seconds"])
        focus_min, focus_where, focus_when = longest["seconds"] / 60, _place(longest), ""
    top_place = max(by_place.items(), key=lambda kv: kv[1])

    prev_work = prev_break = None
    prev = _clean(previous or [])
    if prev_until:
        prev = [s for s in prev if str(s.get("start") or "")[11:19] < prev_until]
    if prev:
        for s in prev:
            s["kind"] = kind_of(s)
        prev_work, prev_break = _sums(prev)

    places = sorted(by_place.items(), key=lambda kv: -kv[1])[:TOP_N]
    cats = sorted(by_cat.items(), key=lambda kv: -kv[1])
    cat_total = sum(v for _, v in cats) or 1
    per_day = len(days) or 1
    all_days = sorted(days)
    if period:
        all_days = [(period[0] + dt.timedelta(days=i)).isoformat() for i in range((period[1] - period[0]).days + 1)]
    many = len(all_days) > 1
    if many:
        folded: dict[int, float] = defaultdict(float)
        for h, v in by_hour.items():
            folded[h % 24] += v
        by_hour, hours = folded, _hour_order(folded)
    else:
        hours = list(range(min(by_hour), max(by_hour) + 1)) if by_hour else []
    if prev_work is not None:
        prev_days = len({str(s.get("start") or "")[:10] for s in prev}) or 1
        prev_work, prev_break = prev_work / prev_days, prev_break / prev_days
    titles = sorted(by_title.items(), key=lambda kv: -kv[1])[:5]

    charts = [
        {"id": "work_score", "chartType": "scorecard", "title": f"{label} 한눈에", "data": [
            _score("하루 평균 작업" if many else "작업 시간", _fmt_min(work_min / per_day),
                   _delta(work_min / per_day, prev_work), f"기록이 있는 {per_day}일 기준" if many else ""),
            _score("하루 평균 쉬는 시간" if many else "쉬는 시간", _fmt_min(break_min / per_day),
                   _delta(break_min / per_day, prev_break), "영상·게임·메신저"),
            _score("가장 긴 집중", _fmt_min(focus_min), focus_when, focus_where),
            _score("가장 오래 쓴 곳", top_place[0], _fmt_min(top_place[1])),
        ]},
        {"id": "work_places", "chartType": "bar", "title": "앱·사이트별 시간", "unit": "min",
         "data": [{"name": n, "value": round(v)} for n, v in places]},
        {"id": "work_kinds", "chartType": "pie", "title": "종류별 비중 (%)",
         "data": [{"name": n, "value": round(v * 100 / cat_total), "color": KIND_COLORS.get(n, COLORS[i % len(COLORS)])}
                  for i, (n, v) in enumerate(cats)]},
    ]
    if by_hour:
        charts.append({"id": "work_hours", "chartType": "bar", "unit": "min",
                       "title": "시간대별 작업 (기간 합계)" if many else "시간대별 작업 (쉬는 시간 제외)",
                       "data": [{"name": f"{h % 24}시", "value": round(by_hour.get(h, 0))} for h in hours]})
    if many:
        by_day: dict[str, list[float]] = defaultdict(lambda: [0.0, 0.0])
        for s in segs:
            day = str(s.get("start") or "")[:10]
            if s["kind"] in WORK_KINDS:
                by_day[day][0] += s["seconds"] / 60
            elif s["kind"] in BREAK_KINDS:
                by_day[day][1] += s["seconds"] / 60
        charts.append({"id": "work_days", "chartType": "bar", "title": "날짜별 작업과 쉬는 시간", "unit": "min",
                       "data": [{"name": f"{int(d[5:7])}/{int(d[8:10])}", "value": round(by_day[d][0]), "break": round(by_day[d][1]),
                                 **({} if d in days else {"empty": True})} for d in all_days]})
    if titles:
        charts.append({"id": "work_titles", "chartType": "table", "title": "가장 오래 본 창",
                       "columns": ["창", "곳", "시간"],
                       "data": [{"name": t, "place": p, "value": _fmt_min(v)} for (t, p), v in titles]})

    dashboard = {
        "title": f"{label} 작업 대시보드",
        "description": ("Dati가 모은 창·탭 기록으로 센 값이에요 (15초 미만 창은 뺐어요). "
                        f"Dati가 기록한 시간은 모두 {_fmt_min(total_min)}이고, Dati가 꺼져 있던 동안은 빠져 있어요."),
        "charts": charts,
    }
    compare = ""
    if prev_work is not None:
        d = int(round(work_min / per_day - prev_work))
        unit = "하루 평균 " if many else ""
        compare = (f"바로 전 기간보다 {unit}작업이 {_fmt_min(abs(d))} {'늘었어요' if d > 0 else '줄었어요'}. "
                   if d else "작업 시간은 바로 전 기간과 비슷해요. ")
    text = (f"{label} 작업은 {_fmt_min(work_min)}, 쉬는 시간(영상·게임·메신저)은 {_fmt_min(break_min)}이에요. "
            + compare +
            f"가장 오래 쓴 곳은 {top_place[0]}({_fmt_min(top_place[1])})이고, "
            f"가장 길게 집중한 건 {focus_where}에서 {_fmt_min(focus_min)}이었어요. "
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


TEAM_NOTICE = "작업 대시보드에는 본 창 제목까지 들어 있어서 팀 채널에서는 보여 드리지 않아요. 개인 공간에서 같은 말로 물어봐 주세요."


def is_activity(dashboard: dict | None) -> bool:
    """활동 기록으로 만든 대시보드인지"""
    return any(isinstance(c, dict) and c.get("id") == "work_score" for c in (dashboard or {}).get("charts") or [])


def make_for_chat(user_id: str, query: str, is_private: bool) -> tuple[dict, str]:
    """웹 채팅용. 팀 채널의 답과 대시보드는 팀원 모두에게 가므로 기록을 아예 읽지 않는다 (2026-12-16)"""
    return make(user_id, query) if is_private else ({}, TEAM_NOTICE)


def make(user_id: str, query: str, today: dt.date | None = None) -> tuple[dict, str]:
    """질문 → (대시보드, 설명). 꺼져 있거나 실패하면 ({}, 안내 글)"""
    if not is_enabled():
        return {}, "작업 기록 저장소(Brain_Data)가 연결돼 있지 않아서 작업 대시보드를 만들 수 없어요."
    now = dt.datetime.now(_tzinfo())
    today = today or now.date()
    d0, d1, label = period_of(query, today)
    try:
        segs = fetch_segments(user_id, d0, d1)
    except Exception as e:  # noqa: BLE001 - 사용자에게는 짧게, 로그에는 자세히
        print(f"[WorkDashboard] ClickHouse 읽기 실패: {e}")
        return {}, "작업 기록을 읽지 못했어요. 잠시 뒤 다시 물어봐 주세요."
    try:
        p0, p1 = previous_period(d0, d1)
        prev = fetch_segments(user_id, p0, p1)
    except Exception as e:  # noqa: BLE001 - 비교만 빠지고 대시보드는 그대로
        print(f"[WorkDashboard] 이전 기간 읽기 실패: {e}")
        prev = None
    until = now.strftime("%H:%M:%S") if d1 == now.date() else None   # 오늘이 들어간 기간: 같은 시각까지만 비교
    return build_dashboard(segs, label, prev, until, (d0, d1))


def _tzinfo():
    try:
        from zoneinfo import ZoneInfo
        return ZoneInfo(os.getenv("DATI_TZ", "Asia/Seoul"))
    except Exception:  # noqa: BLE001
        return None
