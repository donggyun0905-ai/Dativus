"""자주 묻는 모양 가운데 sql_ask.py에 없던 것들 (12/26): 두 기간 견주기, 이동 평균, 무엇별 1인당, 정확히 N번, 조건에 맞는 비율.

k는 sql_ask._Ask. 읽을 수 없으면 None을 돌려주고 앞의 길로 넘어간다.
"""
from __future__ import annotations

import datetime as dt
import re

from ai_core import pipe_say
from ai_core.erd import _singular, snake

_CITY = re.compile(r"(?:서울|부산|대구|인천|광주|대전|울산|세종|수원|성남|용인|고양|창원|청주|전주|천안|제주|포항|김해|강남|홍대|판교|분당|일산|경기|강원|충북|충남|전북|전남|경북|경남)(?:시|도|구|특별시|광역시)?$")
_NOT_VALUE = re.compile(r"(?:신규|새|새로운|활성|탈퇴|휴면|우수|해외|국내|기존|장기|단골|최근|전체|모든|일반|유료|무료|온라인|모바일|해당|특정|각|총|우리|첫|마지막|주요|인기|평균|누적|하루|한|두|세|몇|어떤|어느)$")
_ENUM = re.compile(r"(?:^|_)(?:category|type|kind|grade|level|tier|brand|genre|city|region|area|gender|method|channel|platform|position|department|dept)$|분류|종류|등급|지역|도시")
_PLACE = re.compile(r"(?:^|_)(?:city|region|area|address|location|province)$|도시|지역")


# ── 값으로 거르기: "서울 고객", "한식 식당", "전자제품 카테고리" ────────

def values(k, text: str, chain: list[str]) -> list[tuple[str, str, str]]:
    """[(표, 칸, 값)]. 값이 어느 칸의 것인지 하나로 정해질 때만. 짐작이므로 꼭 말한다"""
    out, words = [], re.findall(r"[가-힣A-Za-z0-9_]+", text)
    for i, w in enumerate(words):
        m = re.fullmatch(r"(.+?)(?:에\s*)?(?:인|에)?", w)
        word, after = w, words[i + 1:i + 3]
        if after and re.fullmatch(r"사는|있는|위치한|속한", after[0]) and w.endswith("에"):       # "서울에 사는 고객"
            word, after = w[:-1], after[1:]
        elif re.search(r"[가-힣A-Za-z]인$", w) and not k.noun(w):
            word = w[:-1]
        if not after or not m or not _plain(k, word):
            continue
        near = re.sub(r"(?:별로?|마다)$|(?:에서|에게|에|만|의|들|은|는|이|가|을|를)+$", "", after[0])
        t = next((x for x in (k.noun(after[0]), k.noun(near)) if x in chain), "")
        shape = pipe_say._COLS.get(near, "")
        tagged = [h for h in k.tagged(near) if h[0] in chain]
        if tagged or shape:                                     # "전자제품 카테고리", "VIP 등급"
            hits = tagged or [(x, c) for x in chain for c in k.db.cols[x] if re.search(rf"(?:^|_)(?:{shape})$", snake(c)) and (x, c) not in k.db.links]
        elif t:
            cols = [c for c, ty in k.db.cols[t].items() if (t, c) not in k.db.links and not pipe_say._NUM.match(ty)]
            told = [c for c in cols if re.search(rf"(?<![A-Za-z가-힣]){re.escape(word)}(?![A-Za-z가-힣])", k.db.notes.get((t, c), ""))]
            place = [c for c in cols if _PLACE.search(snake(c))]
            kinds = [c for c in cols if _ENUM.search(snake(c)) and c not in place]
            hits = [(t, c) for c in (told or (place if _CITY.match(word) else kinds))]
        else:
            continue
        if len(hits) != 1:
            continue
        at = hits[0]
        out.append((*at, word.replace("'", "''")))
        k.used |= {w, word, *([after[0], near] if shape or tagged else []), *(["사는", "있는", "위치한", "속한"] if word != w and w.endswith("에") else [])}
        if not re.search(re.escape(word), k.db.notes.get(at, "")):
            k.note(f"“{word}”은(는) `{at[0]}.{at[1]}`의 값으로 봤어요. 실제로 저장된 글자와 똑같은지 확인해 주세요.")
    return out


def _plain(k, w: str) -> bool:
    """뜻을 모르는 이름씨인가: 표도, 칸도, 이미 아는 말도 아니다"""
    from ai_core import sql_ask
    if _CITY.match(w) and not k.noun(w):
        return True
    return bool(len(w) > 1 and not w.isdigit() and not k.noun(w) and not k.tagged(w) and not sql_ask._KNOWN.fullmatch(w) and not sql_ask._KNOWN.fullmatch(sql_ask._JOSA.sub("", w)) and w not in pipe_say._COLS and not _NOT_VALUE.match(w)
                and not any(x in w for x in pipe_say._VALUE) and not re.search(r"(?:별|별로|마다|한|된|는|은|던|할|을|를|이|가|의|에서|으로|보다|까지|부터|월|일|년|주|달|위|개|건|번|명|원|점|있는|없는)$", w))


# ── 두 기간 견주기 ──────────────────────────────────────────

_ONE = r"(?:\d{4}\s*년\s*)?\d{1,2}\s*월|지난\s*달|저번\s*달|이번\s*달|이달|지난\s*주|저번\s*주|이번\s*주|작년|지난\s*해|올해|어제|오늘"
_TWO = re.compile(rf"({_ONE})\s*(?:에\s*)?(?:이랑|하고|과|와|랑|보다|대비|,|vs\.?)?\s*(?:비교해서\s*)?((?:[가-힣]+\s+)?(?:[가-힣]+?(?:이랑|하고|과|와|랑)\s*)?)({_ONE})", re.I)


def two_periods(query: str, today: dt.date) -> list | None:
    """[(그 말, 시작, 끝 다음 날), …, 두 말을 뺀 글]"""
    from ai_core.sql_writer import period
    first = re.split(r"\n", query)[0]
    if not (m := _TWO.search(first)) or not re.search(r"비교|나란히|견주|차이|대비|보다|늘었|줄었|증감|각각", first):
        return None
    a, b = period(m.group(1), today), period(m.group(3), today)
    if not a or not b or a[1:] == b[1:] or len({(x[2] - x[1]).days > 40 for x in (a, b)}) > 1:
        return None
    return [*sorted((a, b), key=lambda x: x[1]), first[:m.start()] + " " + re.sub(r"(?:이랑|하고|과|와|랑)\s*$", " ", m.group(2)) + " " + first[m.end():]]


def compare(k, pair: list):
    from ai_core.sql_ask import Made, _head_of, _sort, _told
    a, b, rest = pair
    k.q = " ".join(re.sub(r"^\s*(?:에\s+)?|(?:을|를)?\s*(?:비교\S*|나란히|견주\S*|각각)(?:\s*보는)?|얼마나|몇\s*%|의\s*차이|차이|(?:늘|줄)었는지|(?:을|를)\s*$", " ", re.sub(r"(?:을|를)?\s*(?:보는|구하는|뽑는|비교하는|비교|알려주는|보여주는)?\s*(?:SQL|쿼리).*$", " ", rest, flags=re.I)).split())
    k.q = re.sub(r"^(?:에|의|은|는)\s+", "", k.q)
    k.need, k.span = set(), None
    unit, others, text = k.groups()
    if unit:
        return None
    k.parts = ("", others)
    ms = k.measures(re.sub(r"(?<=[가-힣])(?:이|가|은|는)(?=\s|$)", " ", text)) or _count_noun(k, text)
    if not ms or len(ms) > 2 or any(m["fn"] not in ("sum", "count", "distinct", "avg") for m in ms):
        return None
    base = k.base_of(ms)
    if any(m["t"] != base for m in ms):
        return None
    heads = [h for w in others for h in _head_of(k, base, w)]
    t, c = k.when(base)
    k.need.add(t)
    where = k.wheres(base, text)
    at, cols = k.col(t, c), []
    name = lambda p: f"{p[1]:%Y}" if (p[2] - p[1]).days > 300 else f"{p[1]:%Y_%m}" if (p[2] - p[1]).days > 8 else f"{p[1]:%m_%d}"
    for m in ms:
        got = []
        for p in (a, b):
            x = f"{k.value(m, base)} FILTER (WHERE {at} >= '{p[1]}' AND {at} < '{p[2]}')"
            got.append(f"COALESCE({x}, 0)" if m["fn"] == "sum" else x)
            cols.append((got[-1], f"{m['as']}_{name(p)}"))
        cols += [(f"{got[1]} - {got[0]}", f"{m['as']}_diff" if len(ms) > 1 else "diff"), (f"ROUND(100.0 * ({got[1]} - {got[0]}) / NULLIF({got[0]}, 0), 1)", f"{m['as']}_change_percent" if len(ms) > 1 else "change_percent")]
    where.append(f"{at} >= '{min(a[1], b[1])}' AND {at} < '{max(a[2], b[2])}'")
    body = ",\n  ".join(x if x.split(".")[-1] == n and re.fullmatch(r"\w+\.\w+", x) else f"{x} AS {n}" for x, n in [*heads, *cols])
    sql = f"SELECT\n  {body}\n{k.source(base, where)}" + (f"\nGROUP BY {', '.join(x for x, _ in heads)}\nORDER BY {', '.join(map(_sort, heads))}" if heads else "")
    k.used |= set(re.findall(r"[가-힣]+", rest)) & {"에", "비교", "차이", "나란히", "대비"}
    return Made(sql, f"{', '.join(_told(m) for m in ms)}을(를) {a[0]}({a[1]}부터)와 {b[0]}({b[1]}부터)로 나눠 나란히, 차이와 몇 % 달라졌는지", k.notes)


def _count_noun(k, text: str) -> list[dict]:
    about = [t for t in k.nouns(text) if k.db.up(t)]
    return [{"fn": "count", "t": about[0], "x": k.col(about[0], k.db.keys[about[0]]), "as": f"{_singular(snake(about[0]))}_count"}] if len(about) == 1 else []


# ── 이동 평균 ────────────────────────────────────────────────

def moving(k):
    from ai_core.sql_ask import Made, _head_of, _told
    m = re.search(r"(\d{1,3})\s*(일|주|개월|달)\s*(?:간\s*)?(?:의\s*)?이동\s*평균", k.q)
    if not m or not 1 < int(m.group(1)) <= 366:
        return None
    n, unit = int(m.group(1)), {"일": "day", "주": "week"}.get(m.group(2), "month")
    k.q = " ".join((k.q[:m.start()] + " " + k.q[m.end():]).split())
    said, others, text = k.groups()
    if said and said != unit or not k.db.keys:
        return None
    k.parts = (said, others)
    ms = k.measures(re.sub(r"(?<=[가-힣])의(?=\s|$)", " ", text))
    if len(ms) != 1 or ms[0]["fn"] not in ("sum", "count", "distinct"):
        return None
    base = ms[0]["t"]
    heads = [k.unit(base, unit)] + [h for w in others for h in _head_of(k, base, w)]
    where, a, by = k.wheres(base, text), ms[0]["as"], [x for _, x in heads[1:]]
    inner = ",\n    ".join(f"{x} AS {n_}" if x.split(".")[-1] != n_ else x for x, n_ in [*heads, (k.value(ms[0], base), a)])
    over = (f"PARTITION BY {', '.join(by)} " if by else "") + f"ORDER BY {unit} ROWS BETWEEN {n - 1} PRECEDING AND CURRENT ROW"
    k.note(f"자료가 하나도 없는 {'날' if unit == 'day' else '기간'}은 건너뛰고, 자료가 있는 최근 {n}개로 평균 내요. 맨 앞의 {n - 1}개는 앞이 모자라서 있는 것만으로 평균 냈어요.")
    names = ", ".join(x for _, x in heads)
    return Made(f"WITH base AS (\n  SELECT\n    {inner}\n  {k.source(base, where, '  ')}\n  GROUP BY {', '.join(x for x, _ in heads)}\n)\nSELECT\n  {names}, {a},\n  ROUND(AVG({a}) OVER ({over}), 2) AS moving_avg_{n}\nFROM base\nORDER BY {', '.join([*by, unit])}", f"{_told(ms[0])}을(를) 먼저 구하고, 그날까지 {n}{m.group(2)}의 평균", k.notes)


# ── 무엇별 1인당 ─────────────────────────────────────────────

def per_head(k, text: str, others: list[str], unit: str):
    """도시별 1인당 매출: 그 도시의 모든 회원으로 나눈다 (한 번도 안 산 회원까지)"""
    from ai_core.sql_ask import Made
    m = re.search(r"(?:([가-힣]+?)\s*)?(?:(?:1|한|하나)\s*(?:명|인|사람|건|개|곳)|\s하나)\s*당(?=\s|$)\s*(?:평균\s*)?", text)
    if not m or len(others) != 1 or unit:
        return None
    ms = k.measures(text.replace(m.group(0), " "))
    if len(ms) != 1 or ms[0]["fn"] not in ("sum", "count"):
        return None
    base = ms[0]["t"]
    ent = k.noun(m.group(1) or "") if m.group(1) else next(iter([t for t in k.above(base) if t != base and re.search(r"user|member|customer|client|student|patient|회원|고객", t.lower())]), "")
    path = k.way(base, ent) if ent else None
    if not path:
        return None
    t, c = k.key(ent, others[0])
    up = k.way(ent, t)
    if up is None or not c:
        return None
    k.need = {p[0] for p in path}
    where = k.wheres(base, text.replace(m.group(0), " "))
    fk = k.col(path[-1][0], path[-1][1])
    joins, seen = "", {ent}
    for here, col, p in up:
        if p not in seen:
            seen.add(p)
            joins += f"\nLEFT JOIN {p} {k.a[p]} ON {k.a[p]}.{k.db.keys[p]} = {k.a[here]}.{col}"
    k.note(f"`{base}`가 하나도 없는 `{ent}`도 사람 수에 넣었어요. 빼려면 `LEFT JOIN each_one`을 `JOIN each_one`으로 바꾸세요.")
    return Made(f"WITH each_one AS (\n  SELECT {fk} AS id, {k.value(ms[0], base)} AS total\n  {k.source(base, where, '  ')}\n  GROUP BY {fk}\n)\nSELECT\n  {k.col(t, c)},\n  COUNT(*) AS {_singular(snake(ent))}_count,\n  ROUND(1.0 * COALESCE(SUM(x.total), 0) / COUNT(*), 2) AS {ms[0]['as']}_per_{_singular(snake(ent))}\nFROM {ent} {k.a[ent]}{joins}\nLEFT JOIN each_one x ON x.id = {k.a[ent]}.{k.db.keys[ent]}\nGROUP BY {k.col(t, c)}\nORDER BY {k.col(t, c)}", f"{others[0]}별로 `{ent}` 한 명마다의 평균", k.notes)


# ── 조건에 맞는 비율: "3만원 이상인 주문 비율", "4점 이상 리뷰 비율" ──────

def share(k, text: str, others: list[str], unit: str):
    from ai_core.sql_ask import Made, _by, _head_of
    if not re.search(r"\d\S*\s*(?:이상|초과|이하|미만)", text) or not re.search(r"비율|비중|퍼센트", text):
        return None
    ask = re.split(r"(?:이상|초과|이하|미만)", text, maxsplit=1)[1]
    about = [t for t in k.nouns(ask) if k.db.up(t)] or [t for t in k.nouns(text) if k.db.up(t)]
    if len(set(about)) != 1:
        return None
    base = about[0]
    cond = k.wheres(base, text)
    where = [cond.pop()] if k.span else []
    if len(cond) != 1:
        return None
    heads = ([k.unit(base, unit)] if unit else []) + [h for w in others for h in _head_of(k, base, w)]
    cols = [*heads, (f"COUNT(*) FILTER (WHERE {cond[0]})", "matched"), ("COUNT(*)", "total"), (f"ROUND(100.0 * COUNT(*) FILTER (WHERE {cond[0]}) / COUNT(*), 1)", "rate_percent")]
    body = ",\n  ".join(f"{x} AS {n}" if x.split(".")[-1] != n else x for x, n in cols)
    return Made(f"SELECT\n  {body}\n{k.source(base, where)}{_by(heads)}", f"`{base}` 가운데 `{cond[0]}`인 것의 비율(%)", k.notes)
