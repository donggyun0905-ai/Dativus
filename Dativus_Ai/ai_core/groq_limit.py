"""Groq 하루 한도를 다 썼는지 기억한다 (모델 없음, 테스트 있음).

분당 한도(잠깐 기다리면 풀림)와 하루 한도(몇 분~몇 시간)를 나눈다. 하루 한도가 끝나면
- 검수·대시보드·말투 같은 곁일은 로컬 모델로 대신하지 않고 건너뛴다 (작은 모델은 느리고 자주 틀린다)
- 답은 한도를 다 썼다고 밝힌 뒤 로컬 모델이 짧게만 한다
한도는 모델마다 따로라서 모델 이름별로 기억한다.
"""
from __future__ import annotations

import re
import threading
import time

NOTICE = "오늘 쓸 수 있는 AI 한도를 다 썼어요. 지금은 짧게만 답할게요."
ASK_LATER = "자세한 답은 한도가 풀린 뒤에 다시 물어봐 주세요."

_until: dict[str, float] = {}
_lock = threading.Lock()


class DailyLimit(RuntimeError):
    """하루 한도를 다 써서 외부 모델을 부를 수 없다."""


def is_daily(err: object) -> bool:
    e = str(err).lower()
    return ("rate_limit" in e or "rate limit" in e or "429" in e) and bool(re.search(r"per day|\b[rt]pd\b", e))


def wait_seconds(err: object) -> float:
    """'Please try again in 1h14m24.5s' → 초. 없으면 10분. 1분~1시간 안으로 맞춘다 (너무 오래 막지 않게)."""
    m = re.search(r"try again in\s+(?:(\d+)h)?(?:(\d+)m(?!s))?(?:([\d.]+)s)?", str(err))
    sec = sum(float(v) * k for v, k in zip(m.groups(), (3600, 60, 1)) if v) if m else 0
    return min(max(sec or 600, 60), 3600)


def note(model: str, err: object, now: float | None = None) -> bool:
    """하루 한도 오류면 적어 두고 True."""
    if not is_daily(err):
        return False
    with _lock:
        _until[model] = (now or time.time()) + wait_seconds(err)
    return True


def spent(model: str, now: float | None = None) -> bool:
    with _lock:
        return _until.get(model, 0) > (now or time.time())


def reset() -> None:
    with _lock:
        _until.clear()


def short_reply(text: str) -> str:
    """로컬 모델의 짧은 답 앞뒤에 안내를 붙인다. 한국어가 아니거나 비었으면 안내만."""
    t = (text or "").strip()
    if len(t) < 2 or not re.search(r"[가-힣]", t) or re.search(r"[\u3040-\u30ff\u4e00-\u9fff]", t):
        return f"{NOTICE}\n\n{ASK_LATER}"
    return f"{NOTICE}\n\n{t}\n\n{ASK_LATER}"
