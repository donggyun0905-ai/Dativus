"""비교표 칸마다 근거 — 웹 검색 결과에 번호를 매겨 주고, 모델은 칸마다 값과 근거 번호를 고른다.
코드가 그 근거 줄이 정말 그 선택지·그 내용을 말하는지 확인하고, 아니면 칸을 "근거 없음"으로 비운다.

12/19 "Vue는 초기 설정이 오래 걸림"처럼 3b가 기억으로 칸을 채우던 것을 막는다.
- 검색: 선택지마다 "{선택지} {주제} 장점 단점" (ddgs, LLM 아님, 병렬). 같은 질문은 한 시간 캐시.
- 근거 번호는 JSON 스키마의 enum이라 없는 번호는 쓸 수 없다. 틀린 번호는 코드가 거른다.
- 칸 확인: 근거 줄이 그 선택지 이야기이고, 값의 낱말 절반 이상이 그 줄에 있고, 숫자·영문이 그 줄에 있고, 뜻이 가까워야 한다.
- 추천은 모델이 고른다(온도 0). 이유가 근거와 안 맞으면 이유를 뺀다. 같은 질문은 답째로 한 시간 캐시 (온도 0이어도 Ollama 답이 조금씩 달라서).
순수 함수만 두고 검색·임베딩은 밖에서 넣는다.
"""
from __future__ import annotations

import re
from concurrent.futures import ThreadPoolExecutor
from typing import Callable, Sequence

from ai_core import attribution, link_digest

PER_OPTION = 3        # 선택지마다 근거 줄 수
BODY_CHARS = 200
SIM_OK = 0.5          # "선택지 기준: 값" 과 근거 줄의 bge-m3 유사도 기준 (12/20 서버에서 잼: 선택지 이름만으로도 0.45~0.58)
COVER_OK = 0.5        # 값의 낱말(선택지 이름 빼고) 중 근거 줄에 나오는 비율
NO_EVIDENCE = "근거 없음"

_LINE = re.compile(r"^- (?P<title>[^:]{0,120}): (?P<body>.*?)(?: \((?P<url>https?://[^)]+)\))?$")
_FILLER = re.compile(r"[랑이와과]?\s*(?:중에?|vs\.?|VS|대|비교|해\s*줘|뭐가|어느\s*게|어떤\s*게|나아|좋아|골라|추천|\?|에는|에서는|에서|에)")


def topic(query: str, opts: Sequence[str]) -> str:
    """질문에서 선택지 이름과 비교 말투를 뺀 주제 ('사내 관리자 페이지')."""
    q = query or ""
    for o in opts:
        q = re.sub(re.escape(o), " ", q, flags=re.I)
    q = _FILLER.sub(" ", q)
    return re.sub(r"\s+", " ", q).strip()[:40]


def search_queries(query: str, opts: Sequence[str]) -> list[str]:
    t = topic(query, opts)
    return [f"{o} {t} 장점 단점".replace("  ", " ").strip() for o in opts]


def parse(text: str) -> list[dict]:
    """web_search.format_results 줄 → [{title, body, url}]"""
    out = []
    for line in (text or "").split("\n"):
        m = _LINE.match(line.strip())
        if m and m.group("body"):
            out.append({"title": m.group("title").strip(), "body": m.group("body").strip()[:BODY_CHARS],
                        "url": m.group("url") or ""})
    return out


PAGES_PER_OPTION = 2  # 선택지마다 본문을 읽을 검색 결과 수
SENTS_PER_OPTION = 4  # 선택지마다 근거로 쓸 본문 문장 수
LINE_CHARS = 220
_JUDGE_WORDS = re.compile(r"장점|단점|특징|쉽|어렵|빠르|느리|편리|불편|생태계|학습|성능|확장|유지|비용|안정|복잡|간단|적합|부족|많|적")


def page_sentences(opt: str, page: dict, topic_text: str) -> list[str]:
    """본문에서 이 선택지의 장단점·특징을 말하는 문장 (2번 링크 발췌와 같은 고르기)."""
    names = {opt.lower()} | _NAME_ALIASES.get(opt.lower(), set())
    judged = [s for s in link_digest.split(page.get("text", "")) if _JUDGE_WORDS.search(s)]
    cands = [s for s in judged if any(n in s.lower() for n in names)]
    if len(cands) < 2:   # 이름이 문장마다 나오지 않는 글: 장단점 낱말만으로
        cands = judged
    return [cands[i][:LINE_CHARS] for i in link_digest.pick(cands, f"{opt} 장점 단점 특징 {topic_text}", k=SENTS_PER_OPTION)]


def gather(query: str, opts: Sequence[str], search: Callable[[str], str],
           read: Callable[[str], dict] | None = None) -> list[dict]:
    """선택지마다 검색 → (read가 있으면) 상위 결과 본문에서 장단점 문장을 뽑아 근거 줄로.
    본문을 못 읽으면 검색 요약 줄을 쓴다. [{n, opt, title, body, url}]. 검색이 안 되면 빈 목록.
    12/20: 검색 요약 200자만 근거로 주니 칸이 "API 호출 많음"처럼 조각났다."""
    qs = search_queries(query, opts)
    with ThreadPoolExecutor(max_workers=len(qs) or 1) as ex:
        results = [parse(t) for t in ex.map(_safe(search), qs)]
    pages: dict[str, dict] = {}
    if read:
        urls = list(dict.fromkeys(r["url"] for rows in results for r in rows[:PAGES_PER_OPTION] if r["url"]))
        with ThreadPoolExecutor(max_workers=len(urls) or 1) as ex:
            for url, page in zip(urls, ex.map(_safe_read(read), urls)):
                if page:
                    pages[url] = page
    t = topic(query, opts)
    lines, seen = [], set()

    def add(opt: str, title: str, body: str, url: str) -> None:
        key = re.sub(r"\s+", "", body)[:60]
        if key and key not in seen:
            seen.add(key)
            lines.append({"n": len(lines) + 1, "opt": opt, "title": title, "body": body, "url": url})

    for opt, rows in zip(opts, results):
        before = len(lines)
        for r in rows[:PAGES_PER_OPTION]:
            page = pages.get(r["url"])
            if not page:
                continue
            for sent in page_sentences(opt, page, t):
                if len(lines) - before >= SENTS_PER_OPTION:
                    break
                add(opt, page.get("title") or r["title"], sent, r["url"])
        if len(lines) - before < 2:      # 본문을 못 읽었거나 쓸 문장이 없으면 검색 요약으로 채운다
            for r in rows[:PER_OPTION]:
                add(opt, r["title"], r["body"], r["url"])
    return lines


def _safe_read(read: Callable[[str], dict]) -> Callable[[str], dict | None]:
    def run(url: str) -> dict | None:
        try:
            return read(url)
        except Exception as e:  # 못 읽는 페이지는 건너뛴다 (검색 요약으로 대신)
            print(f"🔎 [비교 근거] 본문 못 읽음: {type(e).__name__}")
            return None
    return run


def _safe(search: Callable[[str], str]) -> Callable[[str], str]:
    def run(q: str) -> str:
        try:
            return search(q) or ""
        except Exception as e:  # 검색이 안 되면 근거 없이 (칸은 비게 된다)
            print(f"🔎 [비교 근거] 검색 실패: {type(e).__name__}")
            return ""
    return run


# ── 모델에게 ──────────────────────────────────────────

def schema(opts: Sequence[str], criteria: Sequence[str], n: int) -> dict:
    ref = {"type": "integer", "enum": list(range(0, n + 1))}
    cell = {"type": "object", "properties": {"값": {"type": "string", "maxLength": 40}, "근거": ref},
            "required": ["값", "근거"]}
    per_option = {"type": "object", "properties": {c: cell for c in criteria}, "required": list(criteria)}
    return {"type": "object",
            "properties": {**{o: per_option for o in opts},
                           "추천": {"type": "string", "enum": list(opts)},
                           "이유": {"type": "string", "maxLength": 80},
                           "이유근거": ref},
            "required": [*opts, "추천", "이유", "이유근거"]}


def prompt(query: str, opts: Sequence[str], criteria: Sequence[str], lines: list[dict], base: str) -> tuple[str, str]:
    system = (base + "\n질문의 선택지를 아래 [근거] 줄만 보고 비교해 JSON으로만 답하세요. "
              f"선택지마다 {', '.join(criteria)} 칸에 '값'(한국어 짧은 말, 15자 안팎)과 '근거'(그 값을 말하는 근거 줄 번호)를 쓰세요. "
              "근거 줄에 없는 내용은 값을 비우고 근거를 0으로 쓰세요. "
              "'추천'에는 선택지 이름 하나, '이유'에는 근거에 있는 내용으로 한 문장, '이유근거'에는 그 줄 번호.")
    ev = "\n".join(f"[{l['n']}] ({l['opt']}) {l['title']}: {l['body']}" for l in lines)
    return system, f"질문: {query}\n선택지: {', '.join(opts)}\n\n[근거]\n{ev}"


# ── 확인 ─────────────────────────────────────────────

REASON_CHARS = 90


def _short(text: str) -> str:
    """추천 이유는 한 문장, 길면 첫 문장만 (모델이 근거 글을 통째로 옮기는 일이 있다)."""
    first = re.split(r"(?<=[.!?])\s|(?<=다\.)|(?<=요\.)|,\s", text)[0].strip()
    return first[:REASON_CHARS].rstrip(" .")

Sim = Callable[[str, str], float]


def placeholder(value: str, opt: str, criteria: Sequence[str]) -> bool:
    """모델이 칸 이름('값')이나 선택지 이름만 적은 것 (12/20 서버에서 봄)."""
    v = re.sub(r"[\s.·,]+", "", value).lower()
    return len(v) < 2 or v in {"값", "근거", "없음", "-"} or v in {c.replace(" ", "") for c in criteria} \
        or v == opt.lower().replace(" ", "") or v in _NAME_ALIASES.get(opt.lower(), set())


_NAME_ALIASES = {"react": {"리액트", "react.js", "reactjs"}, "vue": {"뷰", "vue.js", "vuejs"}}


def _supports(line: dict | None, opt: str, claim: str, sim: Sim) -> bool:
    """근거 줄이 그 선택지 이야기이고, 값의 낱말이 줄에 나오고, 뜻도 가까워야 한다."""
    if not line or not claim.strip():
        return False
    text = f"{line['title']} {line['body']}"
    about = line["opt"] == opt or opt.lower() in text.lower()
    words = re.sub(re.escape(opt), " ", claim, flags=re.I)
    return (about and attribution.coverage(words, text) >= COVER_OK
            and not attribution._missing(attribution.keys(words), text)
            and sim(f"{opt} {claim}", text) >= SIM_OK)


def verify(data: dict, opts: Sequence[str], criteria: Sequence[str], lines: list[dict], sim: Sim,
           query: str = "") -> dict:
    """{cells: {opt: {crit: (값, 번호|None)}}, pick, reason, reason_ref, kept, dropped}
    같은 값을 여러 칸에 되풀이하거나(12/20 '수정 도구가 없다'가 특징·단점·이럴 때 좋음에 모두) 질문의 주제를
    그대로 옮긴 값('사내 관리자 페이지 개발')은 정보가 없으니 비운다."""
    by_n = {l["n"]: l for l in lines}
    cells, kept, dropped = {}, 0, 0
    seen_values: set[str] = set()
    echo = topic(query, opts)
    for o in opts:
        row = data.get(o) if isinstance(data.get(o), dict) else {}
        cells[o] = {}
        for c in criteria:
            cell = row.get(c) if isinstance(row.get(c), dict) else {}
            value = re.sub(r"[|\n]+", " ", str(cell.get("값") or "")).strip()
            ref = cell.get("근거") if isinstance(cell.get("근거"), int) else 0
            norm = re.sub(r"\s+", "", value)
            repeated = norm in seen_values
            echoes = bool(echo) and attribution.coverage(value, echo) >= 0.8
            if (value and not repeated and not echoes and not placeholder(value, o, criteria)
                    and _supports(by_n.get(ref), o, value, sim)):
                cells[o][c] = (value, ref)
                seen_values.add(norm)
                kept += 1
            else:
                cells[o][c] = (NO_EVIDENCE, None)
                dropped += bool(value)
    pick = str(data.get("추천") or "").strip()
    pick = pick if pick in opts else ""
    reason = _short(re.sub(r"[|\n]+", " ", str(data.get("이유") or "")).strip())
    rref = data.get("이유근거") if isinstance(data.get("이유근거"), int) else 0
    if not (pick and reason and _supports(by_n.get(rref), pick, reason, sim)):
        reason, rref = "", None
    return {"cells": cells, "pick": pick, "reason": reason, "reason_ref": rref, "kept": kept, "dropped": dropped}


def render(v: dict, opts: Sequence[str], criteria: Sequence[str], lines: list[dict]) -> str:
    """표 + 추천 + 근거 목록. 쓰인 근거 줄만 목록에 싣고, 번호는 목록 순서로 다시 매긴다."""
    used: dict[int, int] = {}

    def mark(ref: int | None) -> str:
        if ref is None:
            return ""
        used.setdefault(ref, len(used) + 1)
        return f" [{used[ref]}]"

    out = ["| 기준 | " + " | ".join(opts) + " |", "|---|" + "---|" * len(opts)]
    for c in criteria:
        out.append("| " + c + " | " + " | ".join(v["cells"][o][c][0] + mark(v["cells"][o][c][1]) for o in opts) + " |")
    if v["pick"]:
        why = f". {v['reason']}{mark(v['reason_ref'])}." if v["reason"] else " (이유는 검색 근거에서 확인되지 않아 뺐어요)"
        out += ["", f"**추천:** {v['pick']}{why}"]
    by_n = {l["n"]: l for l in lines}
    if used:
        out += ["", "근거 (웹 검색)"]
        for ref, k in sorted(used.items(), key=lambda kv: kv[1]):
            l = by_n[ref]
            out.append(f"{k}. {l['title']}" + (f" — {l['url']}" if l["url"] else ""))
    return "\n".join(out)


def evidence(lines: list[dict]) -> list[dict]:
    """[CITES]용 자료 (attribution.from_node 가 읽는 모양)."""
    return [{"kind": "web", "label": l["title"] or l["opt"], "text": f"{l['title']}: {l['body']}"} for l in lines]
