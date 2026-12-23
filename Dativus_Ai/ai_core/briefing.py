"""아침 브리핑 — 어제 한 일, 오늘 할 일, 어제 GitHub (모델 없음, 테스트 있음).

이미 있는 기능(records·todos·github_activity)을 묶기만 한다. 한 가지가 늦거나 실패해도 나머지는 보여 준다.
데스크톱 Dati의 브리핑은 그 PC의 기록으로 따로 만든다 (dativus-desktop/src/engine/briefing.js).
"""
from __future__ import annotations

import datetime as dt
import re
from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import TimeoutError as FutureTimeout

from ai_core import todos

WAIT_SEC = 6.0      # GitHub이 늦어도 여기까지만 기다린다
MAX_TODOS = 6
_ASK_RE = re.compile(r"^\s*(?:(?:오늘|아침|모닝|하루)\s*(?:의\s*)?)*(?:브리핑)\s*(?:좀\s*)?(?:해\s*줘|해\s*줄래|보여\s*줘|알려\s*줘|시작|부탁해)?\s*[?.!~]*$")


def is_briefing(query: str) -> bool:
    return bool(_ASK_RE.match(query or ""))


def greeting(now: dt.datetime) -> str:
    h = now.hour
    word = "좋은 아침이에요" if 5 <= h < 11 else "안녕하세요" if h < 18 and h >= 11 else "오늘도 수고했어요"
    return f"{word}! {now.month}월 {now.day}일 {todos.WEEK[now.weekday()]}요일이에요."


def todo_lines(rows: list[dict], now: dt.datetime) -> list[str]:
    """지난 것 → 오늘 것(이른 순) → 날짜 없는 것."""
    today = todos.in_range(rows, "오늘", now)
    lines = [todos.line(r, now) for r in today[:MAX_TODOS]]
    if len(today) > MAX_TODOS:
        lines.append(f"그 밖에 {len(today) - MAX_TODOS}개")
    return lines


def build(now: dt.datetime, *, rows: list[dict] | None, yesterday: str, github: str) -> dict:
    """{greeting, sections: [{icon, title, lines}], empty}. rows가 None이면 할 일을 못 읽은 것."""
    sections = []
    if rows is None:
        sections.append({"icon": "✅", "title": "오늘 할 일", "lines": ["지금은 할 일을 읽지 못했어요."]})
    elif lines := todo_lines(rows, now):
        sections.append({"icon": "✅", "title": "오늘 할 일", "lines": lines})
    if yesterday:
        sections.append({"icon": "📅", "title": "어제 한 일", "lines": [yesterday]})
    if github:
        sections.append({"icon": "🐙", "title": "어제 올린 커밋", "lines": [re.sub(r"^- ", "", ln) for ln in github.split("\n")]})
    return {"greeting": greeting(now), "sections": sections, "empty": not sections}


def text(b: dict) -> str:
    if b["empty"]:
        return (f"{b['greeting']}\n\n아직 보여 드릴 것이 없어요. “내일 3시에 회의 알려줘”처럼 할 일을 적어 두거나, "
                "PC에서 Dati를 켜 두면 다음 날 브리핑에 나와요.")
    parts = [b["greeting"]]
    for s in b["sections"]:
        parts.append(f"{s['icon']} **{s['title']}**\n" + "\n".join(f"- {ln}" for ln in s["lines"]))
    return "\n\n".join(parts)


def _yesterday(workspace_id: str, user_id: str) -> str:
    from ai_core import records
    q = "어제 내가 뭐 했지?"
    rec, days = records.gather(workspace_id, user_id, q)
    return records.answer(q, "어제", rec) if rec else ""


def _github(user_id: str, now: dt.datetime) -> str:
    from ai_core import github_activity as gh
    login = gh.login_for(user_id)
    if not login:
        return ""
    rows, partial = gh.commits(login, [(now.date() - dt.timedelta(days=1)).isoformat()])
    return gh.sentence("어제", rows, partial) if rows else ""


def make(workspace_id: str, user_id: str, now: dt.datetime, open_items) -> dict:
    """세 가지를 한꺼번에 읽는다. open_items(user_id)는 할 일 목록."""
    ex = ThreadPoolExecutor(max_workers=3)
    jobs = {"rows": ex.submit(open_items, user_id), "yesterday": ex.submit(_yesterday, workspace_id, user_id),
            "github": ex.submit(_github, user_id, now)}
    got: dict = {"rows": None, "yesterday": "", "github": ""}
    end = dt.datetime.now().timestamp() + WAIT_SEC
    for name, job in jobs.items():
        try:
            got[name] = job.result(timeout=max(0.05, end - dt.datetime.now().timestamp()))
        except FutureTimeout:
            print(f"🌅 [브리핑] {name} 늦어서 뺌")
        except Exception as e:  # noqa: BLE001 - 한 가지가 안 되어도 나머지는 보여 준다
            print(f"🌅 [브리핑] {name} 실패: {type(e).__name__}")
    ex.shutdown(wait=False)
    return build(now, **got)
