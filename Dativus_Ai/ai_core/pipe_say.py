"""말로 파이프라인 그리기: "취소 빼고 날짜별 매출을 daily_sales에 저장해줘" → 상자와 선 (순수 함수. 모델을 부르는 일만 밖에서 받는다).

어느 표에서, 무엇을 거르고, 무엇별로, 무엇을 세서, 어떻게 저장할지는 코드가 말에서 읽는다. 모델은 "트레이너별"처럼 어느 표·칸인지
말로는 안 정해지는 것만 있는 이름 가운데서 고른다. 바로 그리지 않고, 어떻게 읽었는지 보여 준 뒤 사람이 적용한다.
상자의 뜻은 화면(dativus-frontend/src/utils/pipe.js)과 같다.
"""
from __future__ import annotations

import json
import re
from typing import Callable

from ai_core import sql_plan
from ai_core.erd import _singular, snake
from ai_core.sql_plan import Db, known

MAX_SAY = 500
_NOT = re.compile(r"뭐야|뭔가|무엇|차이|어때|왜\s|설명|뜻이|예측|머신\s*러닝|추천|날씨")
_GO = re.compile(r"만들|저장|집계|그려|넣어|세어|세서|구해|구하|내\s*줘|모아|계산|뽑|정리|파이프라인|별로?|매일|매주")
_MONEY = re.compile(r"amount|total|price|fee|cost|sales|revenue|금액|매출|가격")
_SCORE = re.compile(r"rating|score|star|point|별점|평점|점수")
_WHEN = re.compile(r"TIMESTAMP|DATE")
_NUM = re.compile(r"(?:BIG|SMALL|TINY|MEDIUM)?INT|SERIAL|DEC|NUM|FLOAT|DOUBLE|REAL")
_LABEL = re.compile(r"^(?:name|title|username|nickname|이름|제목)$|_(?:name|title)$", re.I)
_LATE = re.compile(r"end|return|deliver|cancel|updat|delet|expire|birth")
# "도시별"의 도시 → 칸 이름의 모양
_COLS = {"도시": r"city|region|area", "지역": r"region|city|area|province", "등급": r"grade|level|tier", "상태": r"status|state", "카테고리": r"category", "분류": r"category|type", "방법": r"method|way", "수단": r"method", "종류": r"type|kind|category", "성별": r"gender|sex", "나라": r"country|nation", "국가": r"country|nation", "브랜드": r"brand", "채널": r"channel", "플랫폼": r"platform", "부서": r"department|dept", "직급": r"position|rank"}
_VALUE = {"취소": "cancelled", "환불": "refunded", "완료": "completed", "결제 완료": "paid", "실패": "failed", "대기": "pending", "승인": "approved", "확정": "confirmed", "만료": "expired", "거절": "rejected", "반납": "returned"}
_TIMES = {"만": 10_000, "천": 1_000, "백": 100}
NONE = "없음"
_OUT = r"(?:은|는|을|를|도|만)?\s*(?:다\s*|모두\s*|전부\s*)?(?:빼(?!지)|제외|말고|거르|걸러|없애|제거)"
# 아직 못 하는 일: 말없이 빼먹지 않고 알린다
_CANNOT = ((r"요일\s*별|시간대?\s*별|분기\s*별|주\s*별|연도?\s*별", "요일별·시간별·주별·분기별·연도별 묶기는 아직 말로 못 해요. 날짜별로 그린 뒤 “칸 만들기” 상자로 나눠 주세요."),)
_SKIP = ((r"메일|슬랙|카톡|알림|문자", "메일이나 알림 보내기는 아직 못 해서 넣지 않았어요."), (r"차트|그래프|대시보드|시각화", "차트 그리기는 하지 않아요. 저장한 표를 차트 도구에 이어 주세요."), (r"상위|순위|많은\s*순|높은\s*순|top", "순위나 정렬은 저장하는 표에는 넣지 않았어요. 볼 때 정렬하면 돼요."),
         (r"매달|매월\s*\d|한\s*달에\s*한\s*번", "매달 도는 예약은 아직 없어서 매일로 했어요. Airflow 예약 파일의 schedule을 고치면 돼요."), (r"\d+\s*(?:번|건|회|명|개)\s*(?:이상|초과|이하|미만)", "“몇 번 이상”처럼 세고 난 뒤에 고르는 일은 넣지 않았어요. 묶은 뒤에 거르기 상자를 더해 주세요."))


def _eul(word: str) -> str:
    """을/를"""
    last = re.sub(r"[`)\s]+$", "", word)[-1:]
    return word + ("을" if "가" <= last <= "힣" and (ord(last) - 0xAC00) % 28 else "를" if "가" <= last <= "힣" else "을(를)")


class _No(Exception):
    """그릴 수 없다. 까닭을 사람에게 그대로 보여 준다"""


def kind_of(ty: str) -> str:
    ty = ty.upper()
    if re.match(r"BOOL|TINYINT\s*\(\s*1\s*\)", ty):
        return "bool"
    if re.match(r"(?:BIG|SMALL|TINY|MEDIUM)?INT|\w*SERIAL", ty):
        return "int"
    if re.match(r"DEC|NUM|FLOAT|DOUBLE|REAL|MONEY", ty):
        return "num"
    return "time" if re.match(r"TIMESTAMP|DATETIME", ty) else "date" if re.match(r"DATE\b", ty) else "text"


def tables_as_db(tables: list[dict]) -> Db | None:
    """그림에 이미 있는 읽기 상자들의 표 [{name, columns: [{name, kind}]}]"""
    ty = {"int": "BIGINT", "num": "NUMERIC", "text": "TEXT", "bool": "BOOLEAN", "date": "DATE", "time": "TIMESTAMP"}
    ddl = "\n".join(f"CREATE TABLE {t['name']} ({', '.join(c['name'] + ' ' + ty.get(c.get('kind'), 'TEXT') + (' PRIMARY KEY' if c['name'].lower() == 'id' else '') for c in t['columns'])});"
                    for t in tables if re.fullmatch(r"\w+", t["name"]) and t["columns"] and all(re.fullmatch(r"\w+", c["name"]) for c in t["columns"]))
    return sql_plan.read(ddl) if ddl else None


def folded(db: Db | None, sql: str) -> Db | None:
    """따옴표 없이 만든 이름은 PostgreSQL이 소문자로 바꾼다. MySQL이면 그대로 둔다"""
    if not db or "`" in sql:
        return db
    low = lambda n: n if f'"{n}"' in sql else n.lower()
    return Db({low(t): {low(c): ty for c, ty in cs.items()} for t, cs in db.cols.items()}, {low(t): low(k) for t, k in db.keys.items()}, {(low(t), low(c)): low(p) for (t, c), p in db.links.items()}, {(low(t), low(c)): n for (t, c), n in db.notes.items()}, {x: low(t) for x, t in db.labels.items()}, {x: [(low(t), low(c)) for t, c in l] for x, l in db.tags.items()})


class _Say:
    def __init__(self, say: str, db: Db):
        self.q, self.db, self.notes, self.blanks = say, db, [], {}

    def when(self, t: str) -> str:
        times = [c for c, ty in self.db.cols[t].items() if _WHEN.match(ty) and not _LATE.search(c)]
        return times[0] if times else ""

    def money(self, t: str) -> str:
        nums = [c for c, ty in self.db.cols[t].items() if _NUM.match(ty) and (t, c) not in self.db.links and _MONEY.search(snake(c))]
        return min(nums, key=lambda c: (not re.search(r"total|amount|금액", snake(c)), len(c)), default="")

    def score(self, t: str) -> str:
        return next((c for c, ty in self.db.cols[t].items() if _NUM.match(ty) and _SCORE.search(snake(c))), "")

    def link(self, t: str, parent: str) -> str:
        return next((c for c, p in self.db.up(t) if p == parent), "")


def _groups(q: str) -> tuple[bool, bool, list[str]]:
    """(날짜별인가, 월별인가, 그 밖의 "무엇별"의 무엇)"""
    day = bool(re.search(r"(?:날짜|일자|일)\s*별|매일매일|날마다|하루\s*(?:매출|건수|단위)", q))
    month = bool(re.search(r"(?:월|달)\s*별|매월|달마다", q))
    rest, before = [], ""
    for word in re.findall(r"[가-힣A-Za-z0-9_]+", q):
        m = re.fullmatch(r"([가-힣A-Za-z_]+?)(?:별(?:로)?|마다)", word)
        if m and not re.fullmatch(r"날짜|일자|일|월|달|요일|날|특|개|시간|주|분기|연|연도|하루|날", m.group(1)):
            pair = f"{before} {m.group(1)}" if before and not re.search(r"(?:별|별로|마다|만|에|로|은|는|을|를|이|가|고|서|한|된|시|분|의)$", before) else m.group(1)
            rest.append(pair)
        before = word
    return day, month, rest


def _number(text: str) -> int:
    """"3만 5천" → 35000, "만" → 10000"""
    return sum(int((n or "1").replace(",", "")) * _TIMES.get(u, 1) for n, u in re.findall(r"(\d[\d,]*)?\s*(만|천|백)?", text) if n or u)


def _measures(s: _Say) -> list[tuple[str, str]]:
    """[(계산, 말)]. 계산: sum mean count people max min"""
    q, out = s.q, []
    if re.search(r"평균", q):
        out.append(("mean", "score" if re.search(r"별점|평점|점수", q) else "money"))
    for how, word in (("max", r"최고|최대|가장\s*(?:큰|높은|비싼)"), ("min", r"최저|최소|가장\s*(?:작은|낮은|싼)")):
        if re.search(word, q):
            out.append((how, "score" if re.search(r"별점|평점|점수", q) else "money"))
    if not any(k in ("max", "min") for k, _ in out) and re.search(r"매출|금액|합계|총액|판매액|수익|비용", re.sub(r"평균\s*(?:\S+\s*)?(?:금액|매출|비용)", " ", q)):
        out.append(("sum", "money"))
    if m := re.search(r"(?:\S+(?:한|된|간|쓴|산|낸)\s+)([가-힣]+?)(?:이|가|은|는|의)?\s*(?:수(?=\s|를|가|$|도)|몇\s*명|인원)", q):
        if known(m.group(1), s.db):
            out.append(("people", m.group(1)))
    if not any(k == "people" for k, _ in out) and re.search(r"건수|횟수|개수|인원|몇\s*(?:건|개|명|번)|(?:^|\s)수(?:를|랑|와|만|도)?(?=\s|$)|[가-힣]\s?수(?:를|랑|와|만|도)?(?=\s|$)|세어|세서|카운트", q):
        out.append(("count", ""))
    order = {"count": r"건수|횟수|개수|\s수|세어", "people": r"명|수", "sum": r"매출|금액|합계|총액", "mean": r"평균", "max": r"최고|최대|가장", "min": r"최저|최소|가장"}
    return sorted(out, key=lambda x: (m.start() if (m := re.search(order[x[0]], q)) else 0))


def _source(s: _Say, by: list[str], measures: list[tuple[str, str]]) -> str:
    """기록이 쌓이는 표: 말에 나왔거나, 더할 금액이 있는 표"""
    q = re.sub(r"[가-힣A-Za-z_]+\s*별(?:로)?", " ", s.q)
    said = {t for t in s.db.cols if re.search(rf"(?<![A-Za-z0-9_]){re.escape(t)}(?![A-Za-z0-9_])", q, re.I)} | set(sql_plan.mentioned(q, s.db))
    said -= {known(noun, s.db) for k, noun in measures if k == "people"}
    points = {}
    for t in s.db.cols:
        need = [s.money(t) if what == "money" else s.score(t) if what == "score" else "ok" for _, what in measures]
        points[t] = 5 * (t in said) + (3 if all(need) else -6) + bool(s.when(t)) * 2 + bool(s.db.up(t))
    best = max(points.values(), default=0)
    top = [t for t, p in points.items() if p == best]
    if best <= 3 or not top:
        raise _No("어느 표에서 가져올지 모르겠어요. “주문에서 취소 빼고 날짜별 매출 만들어줘”처럼 표 이름을 넣어 주세요.")
    if len(top) > 1:
        s.blanks["읽을표"] = ("숫자를 셀 기록이 쌓이는 표", {"type": "string", "enum": top})
        return ""
    return top[0]


def _key(s: _Say, src: str, noun: str) -> tuple[str, str] | None:
    """"무엇별"의 무엇 → (표, 칸). 칸이 비면 그 표 하나하나로"""
    parents = {p: c for c, p in s.db.up(src)}
    last = noun.split()[-1]
    for t in (src, *parents):
        if c := next((c for c in s.db.cols[t] if c.lower() == last.lower()), ""):
            return t, c
    if (t := known(last, s.db)) and t in parents:
        return t, ""
    shape = "|".join(filter(None, [_COLS.get(last, ""), *sql_plan._WORD.get(last, "").split()]))
    for t in (src, *parents) if shape else ():
        hits = [c for c in s.db.cols[t] if re.search(rf"(?:^|_)(?:{shape})$", snake(c)) and (t, c) not in s.db.links]
        if len(hits) == 1:
            return t, hits[0]
    if shape:                                    # 뜻은 아는데 이 표에서 갈 수 없다. 비슷한 것을 짐작하지 않는다
        raise _No(f"`{src}` 표에서는 {last}별로 나눌 수 없어요. {last}{'으로' if (ord(last[-1]) - 0xAC00) % 28 not in (0, 8) else '로'} 이어지는 칸이 없어요.")
    return None


def _filters(s: _Say, src: str) -> list[dict]:
    q, out = re.sub(r"(?:\S+\s+)?\S*(?:빼|제외하|거르|걸러내|없애|버리)지\s*(?:말\S*|마\S*|않\S*)", " ", s.q), []      # "취소 빼지 말고"
    cols = s.db.cols[src]
    for m in re.finditer(r"(?<![A-Za-z0-9_])([A-Za-z_][A-Za-z0-9_]*)\s*(?:가|이|은|는)\s*['\"“‘]?([\w-]+?)['\"”’]?(?:인|이)?\s*(?:것|거|건|줄)\s*(?:만|(?:은|는|을|를|들)?\s*(빼|제외|말고))", q):
        if c := next((c for c in cols if c.lower() == m.group(1).lower()), ""):
            out.append({"col": c, "op": "!=" if m.group(3) else "=", "value": m.group(2)})
    status = next((c for c in cols if re.search(r"(?:^|_)(?:status|state|상태)$", snake(c))), "")
    told = len(out)

    def value(word: str) -> str:
        note = s.db.notes.get((src, status), "")
        real = re.search(rf"\b\w*(?:{sql_plan._STATE.get(word.split()[-1], word)})\w*\b", note, re.A)
        if not real:
            s.notes.append(f"`{status}`의 값은 `{_VALUE[word]}`라고 짐작했어요. 실제로 쓰는 값과 다르면 거르기 상자에서 고쳐 주세요.")
        return real.group(0) if real else _VALUE[word]

    def states(text: str) -> list[str]:
        hit = []
        for word in sorted(_VALUE, key=len, reverse=True):
            if word in text:
                hit.append(word)
                text = text.replace(word, " ")
        return hit
    at = 0
    for m in re.finditer(rf"{_OUT}[가-힣]*|만(?=\s)|(?<=[가-힣\s])(?:건수|횟수|수)(?=[를을랑와\s]|$)", q):
        part, at = q[at:m.start()], m.end()
        verb = m.group(0)
        if verb in ("건수", "횟수", "수"):          # "취소 건수" = 취소된 것만 센다
            words = states(" ".join(part.split()[-2:])) if re.search(r"(?:" + "|".join(_VALUE) + r")(?:된|한)?\s*(?:\S+\s*)?$", part) else []
        else:
            words = states(part)
        words = [w for w in words if status]
        if words:
            vals, op = [value(w) for w in words], "=" if verb == "만" or verb in ("건수", "횟수", "수") else "!="
            out += [{"col": status, "op": "in", "value": ", ".join(vals)}] if op == "=" and len(vals) > 1 else [{"col": status, "op": op, "value": v} for v in vals]
        elif told and re.search(r"[A-Za-z]", part):
            told -= 1
        elif verb not in ("건수", "횟수", "수", "만") and "중복" not in part:
            s.notes.append(f"“{' '.join(part.split()[-2:])} {verb.strip()}”는 무엇을 빼라는 것인지 몰라서 넣지 않았어요. 거르기 상자로 넣어 주세요.")
    if (m := re.search(r"((?:(?:\d[\d,]*\s*)?(?:만|천|백)\s*)+(?:\d[\d,]*)?|\d[\d,]*)\s*원\s*(이상|초과|이하|미만)", q)) and s.money(src):
        out.append({"col": s.money(src), "op": {"이상": ">=", "초과": ">", "이하": "<=", "미만": "<"}[m.group(2)], "value": str(_number(m.group(1)))})
    return out


def _schedule(q: str) -> dict:
    out = {"every": "week" if re.search(r"매주|주마다|일주일에", q) else "day"}
    if m := re.search(r"(새벽|아침|오전|오후|저녁|밤|낮)?\s*(\d{1,2})\s*시(?:\s*(\d{1,2})\s*분|\s*(반))?", q):
        h = int(m.group(2)) % 24
        h += 12 if h < 12 and m.group(1) in ("오후", "저녁", "밤", "낮") and not (m.group(1) == "낮" and h > 9) else 0
        out["at"] = f"{h:02d}:{30 if m.group(4) else min(int(m.group(3) or 0), 59):02d}"
    return out


def plan(say: str, dbs: list[Db], fill: Callable[[str, str, dict], str]) -> dict:
    """{doc, schedule, doing: [말], note}. doc이 없으면 note에 까닭"""
    q = " ".join((say or "").split())[:MAX_SAY]
    no = lambda why: {"doc": None, "schedule": {}, "doing": [], "note": why}
    help_ = "만들 것을 이렇게 말해 주세요. 예: “주문에서 취소 빼고 날짜별 매출을 daily_sales에 저장해줘”"
    if _NOT.search(q) or not _GO.search(q):
        return no(help_)
    if not dbs:
        return no("읽을 표를 몰라요. ERD를 먼저 만들어 두거나, “DB 표 읽기” 상자에 표를 적은 뒤 다시 말해 주세요.")
    whys = []
    for db in sorted(dbs, key=lambda d: -len(sql_plan.mentioned(q, d))):
        try:
            return _draw(_Say(q, db), fill)
        except _No as why:
            whys.append(str(why))
    return no(whys[0] if whys else help_)


_SYSTEM = "부탁에 맞는 것을 있는 이름 가운데서 고른다. JSON만 쓴다. 맞는 것이 없으면 '없음'.\n예) 부탁 '강사별 수업 수', 고를 것 [instructors, rooms, lessons.kind] → instructors"


def _draw(s: _Say, fill: Callable[[str, str, dict], str]) -> dict:
    q, db = s.q, s.db
    for pat, why in _CANNOT:
        if re.search(pat, q):
            raise _No(why)
    day, month, others = _groups(q)
    measures = _measures(s)
    if not measures:
        raise _No("무엇을 셀지 모르겠어요. “매출”, “건수”, “평균 별점”처럼 셀 것을 넣어 주세요.")

    def ask(name: str, question: str, options: list[str]) -> str:
        form = {"type": "object", "required": [name], "properties": {name: {"type": "string", "enum": options}}}
        try:
            got = json.loads(fill(_SYSTEM, f"[부탁] {q}\n[고를 것] {', '.join(options)}\n{name}: {question}", form))[name]
        except (ValueError, KeyError, TypeError):
            raise _No("이번에는 알아듣지 못했어요. 표와 칸의 이름을 조금 더 적어 주세요.") from None
        if got == NONE or got not in options:
            raise _No(f"{_eul(question)} 찾지 못했어요. 표나 칸의 이름을 그대로 적어 주세요.")
        return got

    src = _source(s, others, measures) or ask("읽을표", *(lambda b: (b[0], b[1]["enum"]))(s.blanks["읽을표"]))
    pk, at = db.keys[src], s.when(src)
    if not (day or month or others):
        if not at:
            raise _No("무엇별로 셀지 넣어 주세요. 예: “상태별 건수”")
        day = True
        if not re.search(r"매일|어제|오늘|하루", q):
            s.notes.append("무엇별인지 말하지 않아서 날짜별로 했어요.")
    if (day or month) and not at:
        raise _No(f"`{src}` 표에는 날짜 칸이 없어서 날짜별로 나눌 수 없어요.")

    # 무엇별
    need, joins, keys, words = {pk, at} - {""}, {}, [], []
    if day or month:
        by = "day" if day else "month"
        keys.append({"col": at, "by": by, "as": re.sub(r"_at$", "", at) + ("_date" if day else "_month")})
        words.append("날짜" if day else "달")
    parents = {p: c for c, p in db.up(src)}
    for noun in others:
        hit = _key(s, src, noun)
        if not hit:
            plain = [f"{t}.{c}" for t in (src, *parents) for c in db.cols[t] if c != db.keys[t] and (t, c) not in db.links and not _WHEN.match(db.cols[t][c])]
            got = ask("무엇별", f"‘{noun}별’의 {noun}", [*parents, *plain, NONE])
            hit = tuple(got.split(".", 1)) if "." in got else (got, "")
        t, c = hit
        words.append(noun)
        if t == src:
            need.add(c)
            keys.append({"col": c, "by": "", "as": ""})
            continue
        label = c or next((x for x in db.cols[t] if _LABEL.search(x)), "")
        need.add(parents[t])
        if label:
            joins.setdefault(t, []).append(label)
        if not c:
            keys.append({"col": parents[t], "by": "", "as": ""})
        if label:
            keys.append({"col": (t, label), "by": "", "as": ""})

    # 무엇을 세나
    aggs, told = [], []
    for how, what in measures:
        if how == "people":
            parent = known(what, db)
            col = s.link(src, parent)
            if not col:
                raise _No(f"`{src}` 표에 `{parent}`를 가리키는 칸이 없어요.")
            need.add(col)
            aggs.append({"fn": "nunique", "col": col, "as": f"{_singular(snake(parent))}_count"})
            told.append(f"{what} 수(겹치지 않게)")
        elif how == "count":
            aggs.append({"fn": "count", "col": "", "as": f"{_singular(snake(src))}_count"})
            told.append("건수")
        else:
            col = s.score(src) if what == "score" else s.money(src)
            need.add(col)
            aggs.append({"fn": how, "col": col, "as": f"{dict(mean='avg').get(how, how)}_{snake(col)}" if how != "sum" else "sales" if re.search(r"매출", q) else snake(col) if snake(col).startswith("total") else f"total_{snake(col)}"})
            told.append(f"`{col}` {dict(mean='평균', max='가장 큰 값', min='가장 작은 값').get(how, '합계')}")
    if len({k["as"] or (k["col"] if isinstance(k["col"], str) else k["col"][1]) for k in keys} | {a["as"] for a in aggs}) < len(keys) + len(aggs):
        for a in aggs:
            a["as"] += "_value"
    rules = _filters(s, src)
    s.notes += [why for pat, why in _SKIP if re.search(pat, q, re.I)]
    need |= {r["col"] for r in rules}
    if re.search(sql_plan._PERIOD, re.sub(r"어제|오늘|매월|매주", " ", q)):
        s.notes.append("“이번 달”, “12월” 같은 기간은 아직 못 알아들어서 넣지 않았어요. 거르기 상자로 넣어 주세요.")

    nodes, edges, doing = [], [], []

    def box(kind: str, name: str, conf: dict, port: str = "in", after: str | None = "", x: int | None = None, y: int = 80) -> str:
        i = f"n{len(nodes) + 1}"
        prev = after if after != "" else nodes[-1]["id"] if nodes else None
        nodes.append({"id": i, "kind": kind, "name": name, "x": len([n for n in nodes if n["y"] == 80]) * 310 if x is None else x, "y": y, "conf": conf})
        if prev:
            edges.append({"from": prev, "to": i, "port": port})
        return i
    columns = lambda t, names: [{"name": c, "kind": kind_of(ty)} for c, ty in db.cols[t].items() if c in names]
    last = box("table", f"{src} 읽기", {"table": src, "columns": columns(src, need), "day": at if day else ""}, after=None)
    doing.append(f"`{src}`에서 {'하루치만' if day else '전부'} 읽어요")
    if re.search(r"중복[가-힣]*\s*(?:[가-힣]+\s*)?(?:은|는|을|를)?\s*(?:빼|제거|없애|거르|걸러|제외)", q) and pk:
        last = box("dedupe", "중복 빼기", {"keys": [pk], "latest": at})
        doing.append(f"`{pk}`가 같은 줄은 하나만 남겨요")
    if rules:
        last = box("filter", "거르기", {"rules": rules})
        doing += [f"`{r['col']}`가 `{r['value']}`{'인 줄은 빼요' if r['op'] == '!=' else '인 줄만 남겨요' if r['op'] in ('=', 'in') else ' ' + {'>=': '이상', '>': '초과', '<=': '이하', '<': '미만'}[r['op']] + '인 줄만 남겨요'}" for r in rules]
    have = {c["name"] for c in nodes[0]["conf"]["columns"]}
    names: dict[tuple[str, str], str] = {}
    for t, labels in joins.items():
        x = len([n for n in nodes if n["y"] == 80]) * 310
        right = box("table", f"{t} 읽기", {"table": t, "columns": columns(t, {db.keys[t], *labels}), "day": ""}, after=None, x=x - 310 if x else 0, y=260)
        for lab in columns(t, set(labels)):
            names[(t, lab["name"])] = f"right_{lab['name']}" if lab["name"] in have else lab["name"]
            have.add(names[(t, lab["name"])])
        join = box("join", f"{t} 합치기", {"how": "left", "leftKey": parents[t], "rightKey": db.keys[t]}, port="left", after=last)
        edges.append({"from": right, "to": join, "port": "right"})
        last = join
        doing.append(f"`{t}`를 합쳐 {', '.join(f'`{x}`' for x in dict.fromkeys(labels))} 칸을 붙여요")
    keys = [{**k, "col": names[k["col"]] if isinstance(k["col"], tuple) else k["col"]} for k in keys]
    keys = [k for i, k in enumerate(keys) if k not in keys[:i]]
    last = box("group", f"{'·'.join(words)}별로 묶기", {"keys": keys, "aggs": aggs}, after=last)
    doing.append(f"{'·'.join(words)}별로 묶어 {_eul(', '.join(told))} 구해요")
    if re.search(r"검사|검증", q):
        last = box("check", "저장 전에 검사", {"rules": [{"col": "", "test": "rows", "value": "1"}, *({"col": a["as"], "test": "notnull", "value": ""} for a in aggs[:1])]}, after=last)
        doing.append("저장하기 전에 비어 있지 않은지 검사해요")
    said = re.search(r"(?<![A-Za-z0-9_])([A-Za-z_][A-Za-z0-9_]*)\s*(?:이라는|라는)?\s*(?:표|테이블)?\s*(?:에다가?|에|으로|로)\s*(?:저장|넣|담|만들|쌓|적재)", q)
    head = "daily" if day else "monthly" if month else _singular(snake((others or ["x"])[-1] if (others or [""])[-1].isascii() else keys[0]["col"]).replace("_id", ""))
    table = said.group(1) if said and said.group(1) not in db.cols else f"{head}_{'sales' if any(a['as'] == 'sales' for a in aggs) else snake(src)}"
    if said and said.group(1) in db.cols:
        s.notes.append(f"`{said.group(1)}`는 읽는 표라서, 덮어쓰지 않게 `{table}`에 저장해요.")
    if table in db.cols:
        table += "_summary"
    box("save", f"{table}에 저장", {"table": table, "mode": "day" if day else "all", "day": keys[0]["as"] if day else "", "keys": []}, after=last)
    doing.append(f"`{table}`에 {'그날 것만 갈아 끼워요' if day else '매번 새로 만들어요'}")
    when = _schedule(q)
    if "at" in when or when["every"] == "week":
        doing.append(f"{'매주 월요일' if when['every'] == 'week' else '매일'} {when.get('at', '06:00')}에 돌려요")
    return {"doc": {"nodes": nodes, "edges": edges}, "schedule": when, "doing": doing, "note": " ".join(dict.fromkeys(s.notes))}
