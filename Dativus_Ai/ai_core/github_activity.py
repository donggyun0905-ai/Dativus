"""GitHub 공개 활동 — '이번 주에 뭐 개발했지?'에 커밋까지 답한다 (모델 없음, 테스트 있음).

공개 저장소만, 키 없이 읽는다 (IP마다 1시간 60번). 그래서 10분 동안 기억하고 한 번에 최대 14번만 묻는다.
누구의 GitHub인지는 사용자별로 적는다: GITHUB_LOGINS="사용자번호:깃허브아이디,…" (비어 있으면 꺼짐)
올린(push) 커밋만 보인다. /users/…/events는 하루 가까이 늦고 순서도 섞여 있어(2026-12-16 확인) 저장소별 /activity를 쓴다.
"""
from __future__ import annotations

import datetime as dt
import os
import re
import time
from collections import Counter

API = "https://api.github.com"
CACHE_SEC = 600
MAX_REPOS = 4
MAX_HEADS = 9
_cache: dict[tuple, tuple[float, tuple]] = {}

_DIRECT_RE = re.compile(r"커밋|commit|깃\s*허브|깃헙|github|푸시|push", re.IGNORECASE)
_MADE_RE = re.compile(r"(?:뭐|뭘|무엇을)\s*(?:개발했|코딩했|만들었)")
_ASK_RE = re.compile(r"몇\s*(?:개|번)|뭐|뭘|무엇|얼마나|목록|정리|알려|보여|요약")
_TROUBLE_RE = re.compile(r"에러|오류|실패|왜|어떻게|안\s*(?:돼|되)|방법|하는\s*법")
_DEV_RE = re.compile(r"개발|코딩|프로그래밍|(?:뭐|뭘|무엇을)\s*(?:했|만들)|한\s*(?:일|작업)(?!\s*시간)|만든\s*(?:거|것)")


def clear_cache() -> None:
    _cache.clear()


def login_for(user_id) -> str:
    uid = str(user_id or "").strip()
    for pair in os.getenv("GITHUB_LOGINS", "").split(","):
        k, _, login = pair.strip().partition(":")
        if uid and k.strip() == uid and re.fullmatch(r"[A-Za-z0-9-]{1,39}", login.strip()):
            return login.strip()
    return ""


def is_direct(query: str) -> bool:
    """어느 기간에 만든 것·커밋을 콕 집어 묻는 질문. 깃허브 오류 상담은 아니다."""
    from database.memory import days_in_query
    q = query or ""
    if _TROUBLE_RE.search(q) or not days_in_query(q):
        return False
    return bool(_MADE_RE.search(q) or (_DIRECT_RE.search(q) and _ASK_RE.search(q)))


def is_relevant(query: str) -> bool:
    from ai_core.records import is_records_query
    return is_direct(query) or bool(is_records_query(query) and _DEV_RE.search(query or ""))


def _get(path: str, params: dict | None = None):
    import requests
    r = requests.get(API + path, params=params, timeout=6, headers={"Accept": "application/vnd.github+json", "User-Agent": "dativus"})
    if r.status_code != 200:
        raise RuntimeError(f"GitHub {r.status_code}")
    return r.json()


def _when(text: str) -> dt.datetime:
    return dt.datetime.fromisoformat(text.replace("Z", "+00:00"))


def commits(login: str, days: list[str]) -> tuple[list[dict], bool]:
    """(그 날짜들에 만든 커밋 [{repo, title, at}] 최근 것부터, 일부만 봤는지). 합치기(merge) 커밋은 뺀다."""
    from ai_core.work_dashboard import _tzinfo
    key = (login, tuple(days))
    hit = _cache.get(key)
    if hit and time.time() - hit[0] < CACHE_SEC:
        return hit[1]
    tz = _tzinfo() or dt.timezone.utc
    since = dt.datetime.combine(dt.date.fromisoformat(days[0]), dt.time(), tz)
    until = dt.datetime.combine(dt.date.fromisoformat(days[-1]), dt.time(), tz) + dt.timedelta(days=1)
    repos = [r["full_name"] for r in _get(f"/users/{login}/repos", {"sort": "pushed", "per_page": 30})
             if r.get("pushed_at") and _when(r["pushed_at"]) >= since]
    heads: list[tuple[dt.datetime, str, str]] = []
    for repo in repos[:MAX_REPOS]:
        seen = set()
        for a in _get(f"/repos/{repo}/activity", {"actor": login, "time_period": "month", "per_page": 100}):   # 최근 것부터
            at, ref, head = _when(a["timestamp"]), a.get("ref"), a.get("after") or ""
            if at < since or ref in seen:
                continue
            seen.add(ref)
            if head.strip("0"):      # 0만 있으면 지운 브랜치
                heads.append((at, repo, head))
    heads.sort(reverse=True)
    found: dict[tuple, dict] = {}
    for _at, repo, head in heads[:MAX_HEADS]:
        try:
            rows = _get(f"/repos/{repo}/commits", {"sha": head, "author": login, "since": since.isoformat(), "until": until.isoformat(), "per_page": 100})
        except RuntimeError as e:
            if re.search(r"404|409|422", str(e)):      # 사라진 커밋
                continue
            raise
        for c in rows:
            at = _when(c["commit"]["author"]["date"])
            title = c["commit"]["message"].splitlines()[0][:80]
            if len(c.get("parents") or []) < 2 and at.astimezone(tz).date().isoformat() in days:
                # 브랜치를 옮겨 붙이면(rebase) 번호가 바뀐다. 쓴 시각과 제목이 같으면 같은 커밋
                found[(repo, at, title)] = {"repo": repo.split("/")[-1], "title": title, "at": at}
    out = (sorted(found.values(), key=lambda c: c["at"], reverse=True), len(repos) > MAX_REPOS or len(heads) > MAX_HEADS)
    _cache[key] = (time.time(), out)
    return out


def sentence(when: str, rows: list[dict], partial: bool = False, n: int = 4) -> str:
    if not rows:
        return f"{when} GitHub에 올린 커밋은 찾지 못했어요. (공개 저장소만 봤어요.)"
    count = Counter(c["repo"] for c in rows)
    more = "개 이상을" if partial else "개를"
    if len(count) == 1:
        head = f"{when} GitHub에는 {rows[0]['repo']}에 커밋 {len(rows)}{more} 올렸어요."
    else:
        head = f"{when} GitHub에는 커밋 {len(rows)}{more} 올렸어요 ({', '.join(f'{r} {k}개' for r, k in count.most_common(4))})."
    items = "\n".join(f"- {c['title']}" + (f" ({c['repo']})" if len(count) > 1 else "") for c in rows[:n])
    return f"{head}\n{items}" + (f"\n- 그 밖에 {len(rows) - n}개" if len(rows) > n else "")
