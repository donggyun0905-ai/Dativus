"""비교 질문 — 표 칸을 모델이 채우지 않는다. 검색에서 찾은 문장을 코드가 장점·단점으로 나눠 선택지별 목록으로 보이고,
모델은 추천 한 줄만 쓴다.

12/19 "Vue는 초기 설정이 오래 걸림"처럼 3b가 기억으로 칸을 채웠다. 12/20 근거 번호를 주고 칸을 확인하게 해 보니
지어낸 칸은 막혔지만 3b가 칸의 뜻에 맞게 옮기지 못해 표가 쓸모없었다("이럴 때 좋음: 초등학생도 이해할 수 있음").
- 근거: 선택지마다 "{선택지} {주제} 장점 단점" 검색(ddgs, LLM 아님, 병렬) + 상위 결과 본문에서 장단점 문장 (못 읽으면 검색 요약).
- 목록: 문장을 장점/단점/특징 낱말로 코드가 나눈다. 문장은 원문 그대로(앞의 날짜만 뗌)라 지어낸 말이 없다.
- 추천: 모델이 선택지 하나(또는 "상황에 따라")와 이유·근거 번호를 고른다(온도 0, 번호는 enum).
  이유가 그 근거 줄과 맞지 않으면 이유를 뺀다. 같은 질문은 답째로 한 시간 캐시.
순수 함수만 두고 검색·본문 읽기·임베딩은 밖에서 넣는다.
"""
from __future__ import annotations

import re
from concurrent.futures import ThreadPoolExecutor
from typing import Callable, Sequence

from ai_core import attribution, link_digest

PER_OPTION = 3        # 선택지마다 근거 줄 수
BODY_CHARS = 200

_LINE = re.compile(r"^- (?P<title>[^:]{0,120}): (?P<body>.*?)(?: \((?P<url>https?://[^)]+)\))?$")
_FILLER = re.compile(r"[랑이와과]?\s*(?:중에?|vs\.?|VS|대|비교|해\s*줘|뭐가|어느\s*게|어떤\s*게|나아|좋아|골라|추천|\?|에는|에서는|에서|에)")
# 선택지 이름 바로 뒤에 붙은 조사 ('MySQL이랑', 'React와', 'Vue하고')
_PARTICLE = re.compile(r"^(?:이랑|랑|하고|이나|나|이며|와|과|이|가|은|는|을|를|의|도)(?=\s|$)")


def topic(query: str, opts: Sequence[str]) -> str:
    """질문에서 선택지 이름과 비교 말투를 뺀 주제 ('사내 관리자 페이지').
    12/20: 'MySQL이랑 PostgreSQL 중에 뭐가 나아?'의 주제가 '이'가 되어 'PostgreSQL 이 장점 단점'으로 검색했다."""
    q = query or ""
    for o in opts:
        q = re.sub(re.escape(o) + r"\s*(\S*)", lambda m: " " + _PARTICLE.sub("", m.group(1)) + " ", q, flags=re.I)
    q = _FILLER.sub(" ", q)
    q = " ".join(w for w in q.split() if not re.fullmatch(r"[가-힣]", w))   # 남은 한 글자 조각
    return q.strip()[:40]


def search_queries(query: str, opts: Sequence[str]) -> list[str]:
    t = topic(query, opts)
    return [f"{o} {t} 장점 단점".replace("  ", " ").strip() for o in opts]


def parse(text: str) -> list[dict]:
    """web_search.format_results 줄 → [{title, body, url}]"""
    out = []
    for line in (text or "").split("\n"):
        m = _LINE.match(line.strip())
        # 한글이 없는 결과는 광고·영문 글이 대부분이라 뺀다 (12/20 Datadog 광고가 React 특징으로 들어옴)
        if m and m.group("body") and re.search(r"[가-힣]", m.group("body")):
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
        if len(lines) - before < 2:      # 그래도 모자라면 다른 말로 한 번 더 (12/20 한쪽만 근거가 비었다)
            for r in parse(_safe(search)(retry_query(opt, t)))[:PER_OPTION]:
                add(opt, r["title"], r["body"], r["url"])
    return lines


def retry_query(opt: str, topic_text: str) -> str:
    return f"{opt} {topic_text} 장단점 특징".replace("  ", " ").strip()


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


# ── 장점·단점 나누기 (코드) ─────────────────────────────

PER_BUCKET = 2        # 선택지마다 장점·단점·특징 각각 최대 문장 수
SENT_CHARS = 160
# 검색 요약 앞의 날짜와, 그 앞에 잘려 붙은 제목 조각('네이...: Dec 5, 2026 · ')
_DATE_HEAD = re.compile(r"^(?:.{0,60}?:\s)?(?:[A-Z][a-z]{2,8}\.? \d{1,2}, \d{4}|\d{4}[.-]\s?\d{1,2}[.-]\s?\d{1,2}\.?)\s*[·\-–—]?\s*")
# 글을 여는 말·글 소개 (장단점 자체가 아니다)
_META = re.compile(r"설명합니다|알아봅니다|다룹니다|소개합니다|장단점|장점\S*\s*(?:과|와|및)\s*\S*단점|단점\S*\s*(?:과|와|및)\s*\S*장점|알아볼게|알아보겠|알아보자|살펴보|정리해\s*(?:드릴|보겠|봤)"
                   r"|소개합니다|궁금하시|이야기할 때|이 글에서|에 대해\s*(?:알아|정리)|출발점|보겠습니다|볼게요")
_CONS = re.compile(r"단점|어렵|어려|복잡|부족|느리|느려|불편|고생|문제|한계|비싸|무겁|떨어지|약하|번거|힘들|부담|적합하지")
_PROS = re.compile(r"장점|용이|쉽|쉬운|빠르|빠른|편리|가볍|유연|재사용|풍부|안정|강력|간단|간편|효율|좋|낮은 진입|넓")
_NAME_ALIASES = {"react": {"리액트", "react.js", "reactjs"}, "vue": {"뷰", "vue.js", "vuejs"}}
PICK_ANY = "상황에 따라"


# 글머리 조각: 'MySQL의 장점 1. 사용 및 학습 용이성 MySQL은…' 의 앞 '…의 장점 1.' / 앞 번호 '2) '
_HEAD_NUM = re.compile(r"^(?:\S+\s*(?:의\s*)?(?:장점|단점|특징)\s*)?\d{1,2}\s*[.)]\s+")
_BULLET = re.compile(r"\s[•▪●◦■]\s")          # 목록 여러 줄이 한 문장으로 붙은 것 ('… 보여줄 수 있음 • Component 개념 …')
_QUESTION_TAIL = re.compile(r"\s*(?:하지만|그렇다면|그럼|과연)?[^.!?]*(?:일까요|을까요|ㄹ까요|까요|나요)\?\s*$")


def clean(sentence: str) -> str:
    """앞의 날짜('Jul 15, 2026 · ')·글머리 번호를 떼고, 목록이 붙은 데서 끊고, 끝의 물음 문장을 빼고,
    길면 문장 끝에서 자른다 (12/20 서버에서 본 근거 줄)."""
    s = _DATE_HEAD.sub("", sentence.replace("\ufffd", "").strip()).strip(" ·-")
    s = _HEAD_NUM.sub("", s)
    s = _BULLET.split(" " + s + " ")[0].strip() if _BULLET.search(" " + s + " ") else s
    s = re.sub(r"^\[\d{1,3}\]\s*|\[\d{1,3}\]", "", s.lstrip("•▪●◦■ ")).strip()   # 위키백과 각주 '[2]'
    # 검색 요약의 생략 표시 ('... Redis는 …', 'Memcached ... Memcached (멤캐시디)는') — 12/20 서버
    s = re.sub(r"^(?:\.{3}|…)\s*", "", s)
    s = re.sub(r"^(\S+)\s+(?:\.{3}|…)\s+(?=\1)", "", s)
    s = re.sub(r"\s+(?:\.{3}|…)\s+", " ", s).strip()

    s = _QUESTION_TAIL.sub("", s).strip() or s
    if len(s) <= SENT_CHARS:
        return s
    cut = max(s.rfind(m, 0, SENT_CHARS) for m in (". ", "다.", "요.", ", "))
    return (s[:cut + 1] if cut > 40 else s[:SENT_CHARS]).rstrip(" ,") + ("" if cut > 40 else "…")


def kind(sentence: str) -> str:
    """'단점' / '장점' / '특징'. 단점·장점이라는 말이 직접 있으면 그것을, 아니면 낱말 수로."""
    if "단점" in sentence and "장점" not in sentence:
        return "단점"
    if "장점" in sentence and "단점" not in sentence:
        return "장점"
    cons, pros = len(_CONS.findall(sentence)), len(_PROS.findall(sentence))
    if cons > pros:
        return "단점"
    if pros > cons:
        return "장점"
    return "특징"


# 내용은 다음 줄에 있고 이 줄은 예고만 하는 문장 (12/20 'MySQL은 … 세 가지 주요 이점을 제공합니다.')
_TEASER = re.compile(r"다음과\s*같|다음의|아래와\s*같|아래의|(?:두|세|네|다섯|몇|\d+)\s*가지\s*(?:주요\s*)?(?:이점|장점|단점|특징|차이|이유)")


def _names(opt: str) -> set[str]:
    low = opt.lower()
    return {low, low.replace(" ", "")} | _NAME_ALIASES.get(low, set())


def mentions(sentence: str, opt: str) -> bool:
    low = sentence.lower()
    return any(n in low or n in low.replace(" ", "") for n in _names(opt))


def group(lines: list[dict], opts: Sequence[str]) -> dict:
    """{선택지: {'장점': [(문장, 번호)], '단점': [...], '특징': [...]}}. 정보 없는 문장(소개 인사 등)은 뺀다.
    장점·단점 말이 없는 '특징' 문장은 선택지 이름이 나와야 쓴다
    (12/20 Kafka 특징에 '1000명의 손님을 감당하려면 알바생이…' 비유가 들어옴). 물음으로 끝나는 문장도 뺀다."""
    out = {o: {"장점": [], "단점": [], "특징": []} for o in opts}
    for l in lines:
        s = clean(l["body"])
        if len(s) < 15 or _META.search(s) or s.rstrip().endswith(("?", ":")) or _TEASER.search(s):
            continue
        head = _HEAD_NUM.match(_DATE_HEAD.sub("", l["body"].strip()).strip(" ·-"))
        k = kind(head.group(0)) if head and re.search(r"장점|단점", head.group(0)) else kind(s)
        # 이름 없는 특징 문장은 그 선택지만 다루는 글에서 온 것만 (비교 글·딴 글의 비유는 뺀다).
        # 12/20 PR 58 뒤 'Redis' 글의 '인메모리 저장소…' 문장까지 빠져 Redis 근거가 비었다
        if k == "특징" and not mentions(s, l["opt"]) and not (
                mentions(l.get("title", ""), l["opt"])
                and not any(mentions(l.get("title", ""), o) for o in opts if o != l["opt"])):
            continue
        bucket = out[l["opt"]][k]
        if len(bucket) < (1 if k == "특징" else PER_BUCKET):
            bucket.append((s, l["n"]))
    return out


# ── 추천 한 줄 (모델) ──────────────────────────────────

def pick_schema(opts: Sequence[str], n: int) -> dict:
    return {"type": "object",
            "properties": {"추천": {"type": "string", "enum": [*opts, PICK_ANY]},
                           "이유": {"type": "string", "maxLength": 80},
                           "근거": {"type": "integer", "enum": list(range(0, n + 1))}},
            "required": ["추천", "이유", "근거"]}


def pick_prompt(query: str, opts: Sequence[str], grouped: dict, base: str) -> tuple[str, str]:
    system = (base + "\n아래 [근거]만 보고 질문에 맞는 선택지를 하나 고르세요. 근거로 고를 수 없으면 '상황에 따라'를 고르세요. "
              "'이유'는 근거에 있는 내용으로 한국어 한 문장, '근거'는 그 문장의 번호. JSON으로만 답하세요.")
    ev = []
    for o in opts:
        for k in ("장점", "단점", "특징"):
            ev += [f"[{n}] {o} {k}: {s}" for s, n in grouped[o][k]]
    return system, f"질문: {query}\n선택지: {', '.join(opts)}\n\n[근거]\n" + "\n".join(ev)


# ── 확인 ─────────────────────────────────────────────

REASON_CHARS = 90
SIM_OK = 0.5          # 이유와 근거 줄의 bge-m3 유사도 기준 (12/20 서버에서 잼: 선택지 이름만으로도 0.45~0.58)
COVER_OK = 0.5        # 이유의 낱말(선택지 이름 빼고) 중 근거 줄에 나오는 비율

Sim = Callable[[str, str], float]


def _short(text: str) -> str:
    """추천 이유는 한 문장, 길면 첫 문장만 (모델이 근거 글을 통째로 옮기는 일이 있다)."""
    first = re.split(r"(?<=[.!?])\s|(?<=다\.)|(?<=요\.)|,\s", text)[0].strip()
    return first[:REASON_CHARS].rstrip(" .")


def _supports(line: dict | None, opt: str, claim: str, sim: Sim) -> bool:
    """근거 줄이 그 선택지 이야기이고, 이유의 낱말이 줄에 나오고, 뜻도 가까워야 한다."""
    if not line or not claim.strip():
        return False
    text = f"{line['title']} {line['body']}"
    about = line["opt"] == opt or opt.lower() in text.lower()
    words = re.sub(re.escape(opt), " ", claim, flags=re.I)
    return (about and attribution.coverage(words, text) >= COVER_OK
            and not attribution._missing(attribution.keys(words), text)
            and sim(f"{opt} {claim}", text) >= SIM_OK)


def check_pick(data: dict, opts: Sequence[str], lines: list[dict], sim: Sim, grouped: dict | None = None) -> dict:
    """{pick, reason, ref}. 추천 이유가 근거 줄과 맞지 않으면 이유를 뺀다.
    목록에 근거가 하나도 없는 선택지를 고르면 '상황에 따라'로 바꾼다 (12/20 근거 없는 Vue를 추천함)."""
    pick = str((data or {}).get("추천") or "").strip()
    if pick not in (*opts, PICK_ANY):
        pick = PICK_ANY
    if grouped is not None and pick in opts and not any(grouped[pick].values()):
        pick = PICK_ANY
    reason = _short(re.sub(r"[|\n]+", " ", str((data or {}).get("이유") or "")).strip())
    ref = data.get("근거") if isinstance((data or {}).get("근거"), int) else 0
    line = next((l for l in lines if l["n"] == ref), None)
    if pick == PICK_ANY or not (reason and _supports(line, pick, reason, sim)):
        return {"pick": pick, "reason": "", "ref": None}
    return {"pick": pick, "reason": reason, "ref": ref}


# ── 그리기 ────────────────────────────────────────────

def render(grouped: dict, opts: Sequence[str], pick: dict, lines: list[dict]) -> str:
    """선택지별 장점·단점 목록 + 추천 + 근거 목록. 번호는 쓰인 근거만 목록 순서로 다시 매긴다."""
    by_n = {l["n"]: l for l in lines}
    used: dict[str, int] = {}      # 같은 글(주소)에서 나온 근거는 번호 하나 (12/20 같은 링크가 2·3·4번으로 세 번 나옴)
    first: dict[str, int] = {}

    def mark(ref: int | None) -> str:
        if ref is None or ref not in by_n:
            return ""
        l = by_n[ref]
        key = l["url"] or f"{l['title']}#{ref}"
        if key not in used:
            used[key] = len(used) + 1
            first[key] = ref
        return f" [{used[key]}]"

    out = []
    for o in opts:
        out.append(f"**{o}**")
        rows = [f"- {k}: {s}{mark(n)}" for k in ("장점", "단점", "특징") for s, n in grouped[o][k]]
        out += rows or ["- 찾은 근거가 없어요"]
        out.append("")
    if pick["pick"] == PICK_ANY:
        out.append("**추천:** 찾은 근거만으로는 하나를 고르기 어려워요. 위 장단점을 보고 상황에 맞게 골라 주세요.")
    else:
        why = (f". {pick['reason']}{mark(pick['ref'])}." if pick["reason"]
               else " — 근거에서 바로 확인되는 이유는 아니고 모델의 판단이에요. 위 장단점으로 확인해 주세요.")
        out.append(f"**추천:** {pick['pick']}{why}")
    if used:
        out += ["", "근거 (웹 검색)"]
        for key, k in sorted(used.items(), key=lambda kv: kv[1]):
            l = by_n[first[key]]
            out.append(f"{k}. {l['title']}" + (f" — {l['url']}" if l["url"] else ""))
    return "\n".join(out)


def list_part(grouped: dict, opts: Sequence[str], lines: list[dict]) -> str:
    """render 결과에서 추천 앞까지 (모델 없이 만들 수 있는 부분). 추천보다 먼저 화면에 보낸다.
    번호는 목록 순서로만 매겨지므로 추천이 무엇이든 render 의 앞부분과 같다."""
    full = render(grouped, opts, {"pick": PICK_ANY, "reason": "", "ref": None}, lines)
    return full[:full.index("**추천:**")]


def evidence(lines: list[dict]) -> list[dict]:
    """[CITES]용 자료 (attribution.from_node 가 읽는 모양)."""
    return [{"kind": "web", "label": l["title"] or l["opt"],
             "text": f"{l['title']}: {l['body']}" + (f" ({l['url']})" if l["url"] else "")} for l in lines]
