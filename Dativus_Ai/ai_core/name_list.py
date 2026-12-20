"""추천 목록 — 이름을 모델이 지어내지 않게 (계획서 4번).

12/19 "친구랑 볼 영화 추천해줘"에 3b가 없는 영화("블랙 팬시", "미스터 위키")를 지어냈다.
작품·책·노래처럼 고유한 이름을 나열하는 답은 검색에서 찾은 이름만 쓴다.
- 후보: 질문으로 웹 검색(ddgs, LLM 아님) → 상위 결과 본문(못 읽으면 검색 요약)에서
  《》『』「」“” 안의 이름과 "1. 이름" 같은 번호 목록 머리를 코드가 뽑는다. 여러 출처에 나온 이름이 앞.
- 고르기: 모델은 후보 이름 중에서만 고른다(JSON enum, 온도 0). 이름이 아닌 문구는 고르지 말라고 한다.
- 설명: 그 이름이 나온 원문 문장을 그대로 붙인다(지어낸 설명 없음). 출처 번호와 목록을 단다.
- 후보가 없으면 "찾지 못했어요"라고 하고 목록을 비운다.
순수 함수만 두고 검색·본문 읽기·모델 호출은 밖에서 넣는다.
"""
from __future__ import annotations

import re
from concurrent.futures import ThreadPoolExecutor, wait
from typing import Callable, Sequence

from ai_core import compare_evidence

# 질문 낱말 → 화면에 쓸 종류 이름. 제품(노트북 등)은 모델명이 검색 요약에 잘 안 잡혀 아직 넣지 않는다.
_END = r"(?=\s|을|를|이|가|은|는|좀|으로|로|도|만|들|추천|목록|리스트|[,.?!]|$)"   # 낱말이 끝나는 자리 ("책임" 제외)
CATEGORIES = [
    (re.compile(r"영화" + _END), "영화"),
    (re.compile(r"(?:드라마|예능)" + _END), "드라마"),
    (re.compile(r"(?:애니|애니메이션)" + _END), "애니메이션"),
    (re.compile(r"(?:웹툰|만화)" + _END), "웹툰"),
    (re.compile(r"(?:책|도서|소설|에세이|필독서)" + _END), "책"),
    (re.compile(r"(?:노래|음악|곡|플레이리스트)" + _END), "노래"),
    (re.compile(r"게임" + _END), "게임"),
]
_ASK = re.compile(r"추천|골라|뭐\s*(?:볼|보지|읽|들을|듣지|할까)|볼\s*만한|읽을\s*만한|들을\s*만한|목록|리스트|BEST|베스트|순위|명작",
                  re.I)
_BACK_REF = re.compile(r"아까|방금|앞에서|위에서|말한|말했던|다시")

MAX_PICK = 5
MAX_CANDIDATES = 20
PAGES = 3             # 본문을 읽을 검색 결과 수 (한 번에)
READ_WAIT = 4.0       # 본문 읽기를 기다리는 최대 초 (한 번에)
NOTE_CHARS = 90


def category(query: str) -> str | None:
    """이름 목록을 달라는 질문이면 종류('영화'), 아니면 None."""
    q = query or ""
    if not _ASK.search(q) or _BACK_REF.search(q):
        return None
    for pat, name in CATEGORIES:
        if pat.search(q):
            return name
    return None


def wanted(query: str) -> int:
    """'세 권', '3곡', '다섯 편'처럼 개수를 말했으면 그 수(최대 MAX_PICK), 아니면 MAX_PICK."""
    words = {"한": 1, "하나": 1, "두": 2, "둘": 2, "세": 3, "셋": 3, "네": 4, "넷": 4, "다섯": 5}
    m = re.search(r"(\d+|한|하나|두|둘|세|셋|네|넷|다섯)\s*(?:권|편|곡|개|가지|작품|명)", query or "")
    if not m:
        return MAX_PICK
    n = int(m.group(1)) if m.group(1).isdigit() else words[m.group(1)]
    return max(1, min(n, MAX_PICK))


_COUNT = re.compile(r"(?:\d+|한|하나|두|둘|세|셋|네|넷|다섯)\s*(?:권|편|곡|개|가지|작품|명)")
_JOSA = re.compile(r"(?:이|가|을|를|은|는|의|에|에서|랑|이랑|과|와|도|로|으로)$")
_STOP = {"추천", "추천해", "읽을", "읽기", "볼", "보기", "들을", "듣기", "할", "때", "좋은", "같이", "함께", "주세요", "알려", "목록",
         "차", "좀", "나", "내가", "우리", "요즘", "준비할", "만한", "볼만한", "뭐", "볼까", "할까", "들을까", "읽을까"}


def search_queries(query: str, kind: str = "") -> list[str]:
    """[질문 그대로(말투만 뗌), 낱말 셋 + 종류 + 추천]. 긴 질문은 무료 검색이 빈 결과를 자주 준다(12/20)."""
    q = _COUNT.sub(" ", re.sub(r"(?:해\s*줘|해\s*주세요|해\s*줄래|줘|좀|\?)", " ", query or ""))
    q = re.sub(r"\s+", " ", q).strip()
    if "추천" not in q:
        q += " 추천"
    words = [_JOSA.sub("", w) if len(w) > 2 else w for w in re.findall(r"[가-힣A-Za-z0-9]+", q)]
    words = [w for w in words if w and w not in _STOP and not re.search(r"\d", w)
             and not any(p.search(w) for p, _ in CATEGORIES)]
    short = " ".join([*words[:3], kind or "", "추천"]).replace("  ", " ").strip()
    return list(dict.fromkeys([q, short]))


# ── 후보 이름 뽑기 (코드) ─────────────────────────────

_QUOTED = re.compile(r"[《『「〈“‘]([^》』」〉”’\n]{2,40})[》』」〉”’]")
_NUMBERED = re.compile(r"(?:^|\n|[·•]\s*|\s)\s*(?:\d{1,2}|[①-⑩])[.)]?\s+([^\n·•:|(\[]{2,40}?)\s*(?=\(\d{4}\)|\(|:|\||\n|·|•| - |$)")
# 노래: "가수 - 곡" (번호·재생 시각 뒤, 또는 줄 머리)
_SONG = re.compile(r"(?:^|\n|\d{1,2}:\d{2}\s+|\d{1,2}[.)]\s+)([가-힣A-Za-z0-9.&' ]{1,20}?)\s+[-–]\s+"
                   r"([^\n·|:#]{1,30}?)(?=\s+\d{1,2}:\d{2}|\.\s|\s*\n|\s*$|\s*\(|,|\s+\d{1,2}[.)]\s)")
# 글머리표 머리: "- 극한직업. 치킨집을 차린 …" / "• 기생충: …" (12/20 viewers.app 영화 목록)
_BULLET = re.compile(r"(?:^|\n)\s*[-•*▶■]\s+([^\n.:!?]{2,25})[.:]\s+\S")
_YEAR = re.compile(r"\s*\(?\d{4}\)?\s*$")
# 이름이 아닌 것: 글 제목·소제목·설명 문구
_NOT_NAME = re.compile(r"추천|BEST|베스트|TOP|목록|리스트|순위|방법|정리|소개|이유|결론|마무리|들어가|후기|리뷰|블로그|네이버"
                       r"|이런 분|도서 정보|관람 가능|줄거리|장르|평점|출연|감독|다음|이전|댓글|공유|광고"
                       r"|교보문고|YES24|알라딘|YouTube|유튜브|Spotify|멜론|Playlist|플레이리스트|items|saves", re.I)
_DATE = re.compile(r"^\d{1,2}월(?:\s*\d{1,2}일)?$|^\d{1,2}일$|^[\d\s.:,]+$")
_SENTENCE_END = re.compile(r"(?:다|요|죠|까|니다|세요)[.!?]?$")


def clean_name(raw: str) -> str:
    n = re.sub(r"[\U0001F300-\U0001FAFF☀-➿️]", "", raw or "")
    n = re.sub(r"^\s*\d{1,2}[.)]\s+", "", n)      # 앞에 붙은 번호 ("1. 이소라")
    n = _YEAR.sub("", n).strip(" -–—·:,.'\"")
    return re.sub(r"\s+", " ", n)


def is_name(n: str) -> bool:
    if not (2 <= len(n) <= 40) or _NOT_NAME.search(n) or _SENTENCE_END.search(n) or _DATE.search(n):
        return False
    return len(n.split()) <= 8 and bool(re.search(r"[가-힣A-Za-z0-9]", n))


def names_in(text: str, kind: str = "") -> list[str]:
    """글에서 이름처럼 보이는 것: 괄호·따옴표 안, 번호 목록 머리(노래는 "가수 - 곡"). 나온 순서대로, 겹침 없이."""
    return [n for n, _ in scored_names(text, kind)]


def scored_names(text: str, kind: str = "") -> list[tuple[str, int]]:
    """[(이름, 믿을 만한 정도)]. 《》『』·번호 목록·"가수 - 곡"은 2, 그냥 따옴표는 1
    (따옴표는 "그거 봤어"처럼 대사·강조에도 쓰여서, 12/20)."""
    text = text or ""
    found: list[tuple[str, int]] = []
    if kind == "노래":
        found += [(f"{clean_name(m.group(1))} - {clean_name(m.group(2))}", 2) for m in _SONG.finditer(text)]
    else:
        found += [(m.group(1), 2) for m in _NUMBERED.finditer(text)]
        found += [(m.group(1), 2) for m in _BULLET.finditer(text)]
    found += [(m.group(1), 2 if m.group(0)[0] in "《『「〈" else 1) for m in _QUOTED.finditer(text)]
    out: dict[str, int] = {}   # 처음 본 순서를 지킨다
    for raw, w in found:
        n = clean_name(raw)
        if is_name(n):
            out[n] = max(out.get(n, 0), w)
    return sorted(out.items(), key=lambda kv: -kv[1])   # 안정 정렬: 같은 정도면 처음 본 순서


def _key(name: str) -> str:
    return re.sub(r"[\W_]", "", name).lower()


def gather(query: str, search: Callable[[str], str], read: Callable[[str], dict] | None = None, kind: str = ""
           ) -> tuple[list[dict], list[dict]]:
    """(후보 [{name, src, note, hits}], 출처 [{n, title, url, text}]). 검색이 안 되면 둘 다 빈 목록."""
    qs = search_queries(query, kind)

    def run() -> list[dict]:
        with ThreadPoolExecutor(max_workers=len(qs)) as ex:
            return [r for t in ex.map(compare_evidence._safe(search), qs) for r in compare_evidence.parse(t)]
    rows = run() or run()   # 무료 검색이 가끔 빈 결과를 준다: 한 번 더
    rows = list({r["url"] or r["title"]: r for r in reversed(rows)}.values())[::-1]   # 같은 글은 한 번
    pages: dict[str, dict] = {}
    urls = [r["url"] for r in rows if r["url"]]
    ranked: list[dict] = []
    sources: list[dict] = []
    # 본문을 PAGES개씩 읽고, 이름이 안 나오면 다음 PAGES개를 한 번 더 (블로그는 못 읽는 일이 많다, 12/20)
    for start in (0, PAGES):
        batch = urls[start:start + PAGES] if read else []
        if start and not batch:
            break
        pages.update(_read_some(batch, read))
        ranked, sources = _rank(rows, pages, kind)
        if ranked or not read:
            break
    return ranked[:MAX_CANDIDATES], sources


def _read_some(urls: list[str], read: Callable[[str], dict] | None) -> dict[str, dict]:
    """본문을 함께 읽되 READ_WAIT초 안에 온 것만 쓴다 (느린 글 하나가 답 전체를 붙잡지 않게)."""
    if not (urls and read):
        return {}
    ex = ThreadPoolExecutor(max_workers=len(urls))
    futs = {ex.submit(compare_evidence._safe_read(read), u): u for u in urls}
    done, _ = wait(futs, timeout=READ_WAIT)
    ex.shutdown(wait=False, cancel_futures=True)   # 늦은 글은 기다리지 않는다 (끝나면 버려진다)
    out = {}
    for f in done:
        page = f.result()
        if page and page.get("text"):
            out[futs[f]] = page
    return out


def _rank(rows: list[dict], pages: dict[str, dict], kind: str) -> tuple[list[dict], list[dict]]:
    sources = []
    for r in rows:
        page = pages.get(r["url"])
        text = page["text"] if page else f"{r['title']}\n{r['body']}"
        sources.append({"n": len(sources) + 1, "title": (page or {}).get("title") or r["title"],
                        "url": r["url"], "text": text})
    cands: dict[str, dict] = {}
    for s in sources:
        for name, w in scored_names(s["text"], kind):
            k = _key(name)
            if not k:
                continue
            if k in cands:
                cands[k]["hits"] += w
            else:
                cands[k] = {"name": name, "src": s["n"], "note": note(name, s["text"]), "hits": w}
    ranked = sorted(cands.values(), key=lambda c: -c["hits"])   # 여러 출처·믿을 만한 표시가 앞. 같으면 나온 순서
    # 그냥 따옴표 안 문구는 대사·강조일 때가 많다("그거 봤어", "우정을 다룬 영화", 12/20): 두 군데 이상 나온 것만
    return [c for c in ranked if c["hits"] >= 2], sources


_DESC_END = re.compile(r"(?:다|요|죠)[.!]?$")


def _desc_ok(s: str) -> bool:
    """설명으로 쓸 만한 문장: 끝맺은 문장이고, 다른 이름을 줄줄이 늘어놓거나 태그·주소가 아님."""
    return (len(s) >= 15 and bool(_DESC_END.search(s)) and not re.match(r"[\[\-#•]", s)
            and "#" not in s and "http" not in s and len(_QUOTED.findall(s)) <= 1)


def _sentences(text: str) -> list[str]:
    """줄과 문장 끝으로 나눈다 (link_digest.split은 짧은 문장을 빼서 "이름. 짧은 설명"을 놓친다)."""
    return [p.strip() for line in (text or "").split("\n") for p in re.split(r"(?<=[.!?])\s+", line) if p.strip()]


def _cut(s: str) -> str:
    return s if len(s) <= NOTE_CHARS else s[:NOTE_CHARS].rstrip() + "…"


def note(name: str, text: str) -> str:
    """이름에 붙일 원문 설명 하나 (없으면 빈 문자열). 고치지 않고 그대로 자른다.
    먼저 "이름. 설명"처럼 이름 바로 뒤의 문장, 없으면 이름이 들어간 문장."""
    for line in (text or "").split("\n"):
        i = line.find(name)
        if i < 0:
            continue
        after = line[i + len(name):]
        rest = re.sub(r"^[\s)\]」』》”’]*[.:\-–—]\s+", "", after)
        if rest == after:   # "이름" 바로 뒤에 조사가 붙은 문장("》는 …")은 아래에서 문장째로
            continue
        first = _sentences(rest)[:1]
        if first and _desc_ok(first[0].strip()):
            return _cut(first[0].strip())
    for s in _sentences(text):
        if name in s and len(s) - len(name) >= 15 and _desc_ok(s):
            return _cut(s)
    return ""


# ── 모델: 후보 중에서 고르기 ─────────────────────────────

def pick_schema(names: Sequence[str], k: int) -> dict:
    return {"type": "object",
            "properties": {"고른": {"type": "array", "items": {"type": "string", "enum": list(names)},
                                   "minItems": 1, "maxItems": k}},
            "required": ["고른"]}


def pick_prompt(query: str, kind: str, names: Sequence[str], k: int, base: str) -> tuple[str, str]:
    system = (f"{base}\n아래 후보는 웹 검색 결과에 나온 {kind} 이름입니다. 질문에 맞는 {kind}{_eul(kind)} 후보 중에서만 "
              f"최대 {k}개 고르세요. 사람 이름·회사·글 제목처럼 {kind} 이름이 아닌 것은 고르지 마세요. JSON만 출력하세요.")
    user = f"질문: {query}\n후보:\n" + "\n".join(f"- {n}" for n in names)
    return system, user


def check_pick(data: dict, cands: Sequence[dict], k: int) -> list[dict]:
    """모델이 고른 이름 중 후보에 있는 것만, 겹침 없이 k개까지."""
    by_name = {c["name"]: c for c in cands}
    out: list[dict] = []
    for n in (data or {}).get("고른") or []:
        c = by_name.get(n)
        if c and c not in out:
            out.append(c)
    return out[:k]


# ── 답 ─────────────────────────────

def _eul(word: str) -> str:
    """받침에 맞는 목적격 조사 (영화를, 책을)."""
    ch = word[-1] if word else ""
    return "을" if "가" <= ch <= "힣" and (ord(ch) - 0xAC00) % 28 else "를"


def not_found(kind: str) -> str:
    return (f"검색에서 확인되는 {kind} 이름을 찾지 못했어요. 없는 이름을 지어내지 않으려고 목록은 비워 둘게요. "
            f"장르나 분위기, 좋아하는 {kind}{_eul(kind)} 알려 주시면 다시 찾아볼게요.")


def render(kind: str, picked: Sequence[dict], sources: Sequence[dict]) -> str:
    used: dict[int, int] = {}
    out = [f"검색 결과에 나온 {kind} 중에서 골랐어요."]
    for c in picked:
        used.setdefault(c["src"], len(used) + 1)
        line = f"- **{c['name']}** [{used[c['src']]}]"
        if c.get("note"):
            line += f" — {c['note']}"
        out.append(line)
    by_n = {s["n"]: s for s in sources}
    out += ["", "이름은 검색 결과에 있는 것만 썼어요. 설명은 원문 문장 그대로예요.", "", "출처 (웹 검색)"]
    for src, k in sorted(used.items(), key=lambda kv: kv[1]):
        s = by_n[src]
        out.append(f"{k}. {s['title']}" + (f" — {s['url']}" if s["url"] else ""))
    return "\n".join(out)


def evidence(sources: Sequence[dict]) -> list[dict]:
    """[CITES]용 자료."""
    return [{"kind": "web", "label": s["title"] or "웹 검색",
             "text": f"{s['title']}: {s['text'][:1500]}" + (f" ({s['url']})" if s["url"] else "")} for s in sources]
