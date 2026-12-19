"""링크 요약을 발췌 방식으로 — 코드가 원문에서 핵심 문장을 고르고, 모델은 그 문장만 줄인다.

3b 모델에 원문 4천 자를 통째로 주면 느리고(12/19 첫 글자 39.7초) 원문에 없는 말을 섞는다
("3.0은 2.x와 호환"). 그래서
  1) 원문을 문장으로 나누고, 낱말 빈도·질문과 겹침·앞쪽 위치로 점수를 매겨 6~8문장을 고른다 (모델 없음).
     비슷한 문장은 하나만 남긴다 (같은 말 되풀이 방지).
  2) 모델에게는 고른 문장만 주고 항목으로 줄이게 한다.
  3) 모델이 쓴 항목마다 숫자·영문이 원문에 있는지 확인한다. 없거나 어느 발췌 문장에서도 온 말이 아니면
     그 항목을 가장 가까운 원문 문장으로 바꾼다.
같은 링크는 한 시간 동안 다시 읽지 않는다.
순수 함수만 두고, 모델 호출은 summarize(…, write=콜백)로 받는다.
"""
from __future__ import annotations

import re
import time
from collections import Counter
from typing import Callable

from ai_core import attribution

PICK = 7               # 모델에게 줄 문장 수
SENT_MIN, SENT_MAX = 25, 300
SIMILAR = 0.6          # 낱말 겹침이 이보다 크면 같은 말로 본다
CACHE_TTL = 3600
CACHE_MAX = 32

_SPLIT = re.compile(r"(?<=[.!?。])\s+|(?<=다\.)\s*|(?<=요\.)\s*|\n+")
_BULLET = re.compile(r"^\s*(?:[-*•]|\d+[.)])\s+")
_READ_WORDS = re.compile(r"https?://\S+|요약|정리|읽어|읽고|알려|설명|해\s*줘|해주세요|주세요|핵심|내용|링크|이\s*글|이거|좀")

_cache: dict[str, tuple[float, object]] = {}


# ── 캐시 ─────────────────────────────────────────────

def cached(key: str, make: Callable[[], object], now: Callable[[], float] = time.time):
    hit = _cache.get(key)
    if hit and now() - hit[0] < CACHE_TTL:
        return hit[1]
    value = make()
    if len(_cache) >= CACHE_MAX:
        _cache.pop(min(_cache, key=lambda k: _cache[k][0]))
    _cache[key] = (now(), value)
    return value


# ── 고르기 ────────────────────────────────────────────

def split(text: str) -> list[str]:
    """본문 문장. 너무 짧은 줄(메뉴·제목)과 너무 긴 덩어리는 뺀다."""
    out = []
    for part in _SPLIT.split(text or ""):
        part = part.strip()
        if SENT_MIN <= len(part) <= SENT_MAX and not part.startswith("|"):
            out.append(part)
    return out


def _words(s: str) -> set[str]:
    k = attribution.keys(s)
    return set(attribution.ko_words(s)) | k["latin"] | k["nums"]


def focus(query: str) -> set[str]:
    """'요약해줘' 같은 말을 뺀, 사용자가 특별히 묻는 낱말."""
    return _words(_READ_WORDS.sub(" ", query or ""))


def pick(sentences: list[str], query: str = "", k: int = PICK) -> list[int]:
    """고른 문장 번호 (원래 순서). 점수 = 본문에 자주 나오는 낱말 + 질문 낱말 + 앞쪽 가산점."""
    if not sentences:
        return []
    bags = [_words(s) for s in sentences]
    df = Counter(w for b in bags for w in b)
    want = focus(query)
    n = len(sentences)
    scores = []
    for i, b in enumerate(bags):
        common = sum(min(df[w], 5) for w in b) / (len(b) ** 0.5 or 1)
        asked = 3.0 * len(b & want)
        early = 2.0 * (1 - i / n)
        scores.append(common + asked + early)
    chosen: list[int] = []
    for i in sorted(range(n), key=lambda i: -scores[i]):
        if len(chosen) >= k:
            break
        if any(_overlap(bags[i], bags[j]) > SIMILAR for j in chosen):
            continue
        chosen.append(i)
    return sorted(chosen)


def _overlap(a: set[str], b: set[str]) -> float:
    return len(a & b) / (min(len(a), len(b)) or 1)


# ── 모델에게 줄 글 ─────────────────────────────────────

def prompt(excerpts: list[str], query: str, title: str) -> str:
    lines = "\n".join(f"{i + 1}. {s}" for i, s in enumerate(excerpts))
    ask = "따로 묻는 것이 있으면 그것에 답하고, 없으면 핵심을 3~5개 항목으로 요약하세요."
    return (f"<웹페이지 발췌 제목=\"{title}\">\n{lines}\n</웹페이지 발췌>\n\n"
            f"질문: {query}\n\n{ask}\n"
            "발췌 문장에 있는 내용만 쓰세요. 숫자·연도·이름은 발췌에 적힌 그대로 쓰고, 새 사실을 더하지 마세요.\n"
            "항목은 '- '로 시작하는 한 줄씩, 한국어로 짧게 쓰세요.")


# ── 확인 ─────────────────────────────────────────────

def check(answer: str, excerpts: list[str], page: str, query: str = "") -> tuple[str, list[str]]:
    """모델 답의 항목마다 원문과 대조. 고친 답과, 바꾼 항목 목록(기록용)을 돌려준다.
    - 숫자·영문이 원문(또는 질문)에 없으면 → 가장 가까운 발췌 문장으로 바꾼다
    - 어느 발췌 문장과도 낱말이 거의 안 겹치면(지어낸 항목) → 같은 처리"""
    hay = (page or "") + "\n" + (query or "")
    bags = [_words(s) for s in excerpts]
    fixed, changed, used = [], [], set()
    for line in (answer or "").split("\n"):
        body = _BULLET.sub("", line).strip()
        if not body or not _BULLET.match(line):
            fixed.append(line)
            continue
        w = _words(body)
        best = max(range(len(excerpts)), key=lambda j: _overlap(w, bags[j]), default=None)
        missing = attribution._missing(attribution.keys(body), hay)
        stray = best is None or (w and _overlap(w, bags[best]) < 0.25)
        if (missing or stray) and best is not None:
            if best in used:            # 같은 원문 문장을 두 번 넣지 않는다
                changed.append(body)
                continue
            fixed.append(f"- {excerpts[best]}")
            changed.append(body)
            used.add(best)
        else:
            fixed.append(line)
            if best is not None:
                used.add(best)
    text = "\n".join(fixed).strip()
    if not any(_BULLET.match(l) for l in text.split("\n")):   # 항목이 하나도 안 남으면 발췌를 그대로
        text = "\n".join(f"- {s}" for s in excerpts[:5])
    return text, changed


def summarize(page: dict, query: str, write: Callable[[str], str]) -> dict:
    """{answer, excerpts, changed}. write(prompt) 가 모델 답을 돌려준다 (실패하면 예외 → 발췌를 그대로)."""
    sents = split(page["text"])
    excerpts = [sents[i] for i in pick(sents, query)] or [page["text"][:SENT_MAX]]
    try:
        raw = write(prompt(excerpts, query, page.get("title", "")))
    except Exception as e:  # 모델이 안 되면 고른 문장을 그대로 보인다
        print(f"🔗 [링크] 모델 실패, 발췌로 답함: {type(e).__name__}")
        raw = ""
    answer, changed = check(raw, excerpts, page["text"], query)
    return {"answer": answer, "excerpts": excerpts, "changed": changed}
