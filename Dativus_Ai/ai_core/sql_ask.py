"""자주 묻는 분석 질문 → SQL. 질문의 모양을 코드가 읽고 코드가 조립한다 (모델은 뜻을 모르는 "무엇별"의 이름만 고른다).

모양: 무엇별 집계(월별·요일별·여러 개), 비중, 누적, 앞 기간 대비, 상위 N, 무엇별 1등, 1건당·하루 평균, 비율(취소율·N번 이상 산 회원), N번 이상 한 회원, 첫·마지막 날, 중앙값.
다 읽지 못하면 None을 돌려준다. 짐작한 것은 notes에 적어 사람이 보게 한다. sql_plan.py가 하던 "한 번도 없는"·"마지막 1건"·목록은 그대로 거기서 한다.
"""
from __future__ import annotations

import json
import re
from typing import Callable, NamedTuple

from ai_core import pipe_say, sql_shapes
from ai_core.erd import _singular, snake
from ai_core.sql_plan import Db, _STATE as _MEANS, _aliases, known, states

NONE = "없음"
_UNIT = (("dow", r"요일\s*(?:별|마다)"), ("hour", r"시간\s*대?\s*(?:별|마다)"), ("quarter", r"분기\s*(?:별|마다)"), ("year", r"(?:연도?|년도?|해)\s*(?:별|마다)|매년"), ("week", r"(?<![가-힣])주\s*(?:별|마다)|매주|주간"), ("month", r"(?<![가-힣])(?:월|달)\s*(?:별|마다)|매월|매달"), ("day", r"(?:날짜|일자|(?<![가-힣])일)\s*(?:별|마다)|날마다|매일"))
_LABELS = {"dow": "요일", "hour": "시간대", "quarter": "분기", "year": "연도", "week": "주", "month": "월", "day": "날짜"}
_CMP = {"이상": ">=", "초과": ">", "이하": "<=", "미만": "<", "일치": "="}
_COUNT = r"(?:건수|횟수|개수|인원|(?<![건횟개])수)"
_NUMBER = {"하나": 1, "한": 1, "두": 2, "세": 3, "네": 4, "다섯": 5}
_PREV = r"(?:전\s*(월|달|일|주|년|분기)|지난\s*(달|주|해)|저번\s*(달|주)|(?<![가-힣])(어제|작년))\s*(?:에\s*)?(?:대비|보다|비교)"
_ZERO = r"0(?:건|회|번|명|개)?\s*(?:으로|도|이라도)\s*(?:나오게|나오도록|보이게|표시되게|표시해서|세서|포함해서|해서)?"
_UP = r"증감|증가|감소|성장|늘었|줄었|변화"
_STATE = "|".join(sorted(pipe_say._VALUE, key=len, reverse=True))


class Made(NamedTuple):
    sql: str
    reading: str
    notes: list[str]
    left: list[str] = []           # 부탁에는 있는데 SQL에 담지 못한 낱말


class _Stop(Exception):
    """이 틀로는 못 읽는다"""


def _same_words(q: str) -> str:
    """같은 뜻의 다른 말을 하나로: 넘는 → 초과, 몇 % → 비율, 정확히 두 번 → 2번 일치, 고객이 사는 도시 → 고객 도시"""
    q = re.sub(r"(원|점|건|번|회|개|명)(?:을|를|이|가)?\s*(?:넘는|넘게|넘은|넘긴|보다\s*(?:큰|비싼|많은|높은))", r"\1 초과", q)
    q = re.sub(r"(원|점|건|번|회|개|명)(?:이|가)?\s*(?:안\s*되는|못\s*되는|보다\s*(?:작은|싼|적은|낮은))", r"\1 미만", q)
    q = re.sub(r"(?:이|가|은|는)?\s*(?:전체의|전체에서|전체\s*중)?\s*몇\s*(?:%|퍼센트|프로)(?:인지|야|예요)?", " 비율", q)
    q = re.sub(r"([가-힣]+)(?:이|가)\s*(?:사는|있는)\s*(도시|지역|동네)", r"\1 \2", q)
    n = r"(\d+|한|두|세|네|다섯)"
    return re.sub(rf"(?:정확히|딱)\s*{n}\s*(번|건|회|개)(?:만)?|{n}\s*(번|건|회)만(?=\s)", lambda m: f"{m.group(1) or m.group(3)}{m.group(2) or m.group(4)} 일치", q)


class _Ask:
    def __init__(self, query: str, db: Db, span, fill: Callable | None):
        first = re.split(r"\n|[.?!](?:\s|$)", query)[0]
        self.whole, self.db, self.span, self.fill = query, db, span, fill
        self.q = " ".join(re.sub(r"(?:을|를)?\s*(?:함께\s*|같이\s*|각각\s*|월마다\s*)?(?:구하는|구해|뽑는|뽑아\S*(?:\s*줄)?|보는|세는|찾는|계산하는|보여주는|알려주는)?\s*(?:SQL|쿼리|query)(?:문)?(?:을|를)?\s*(?:하나\s*|좀\s*|한번\s*)*(?:짜|작성|만들|써|부탁|알려|뽑|줘|주세요).*$", lambda m: " 월마다" if "월마다" in m.group(0) else "", first, flags=re.I).split())
        self.q = _same_words(self.q)
        self.need: set[str] = set()
        self.used: set[str] = set()                 # 값으로 거르는 데 쓴 낱말
        self.a, self.notes, self.second = _aliases(db), [], ""       # second: 요일별 시간대별처럼 때를 둘로 나눌 때

    # ── 표와 길 ──
    def way(self, start: str, goal: str) -> list[tuple[str, str, str]] | None:
        """start에서 가리키는 쪽으로만 올라가는 길 [(표, 칸, 부모)]. 올라가는 조인은 줄을 불리지 않는다"""
        todo, seen = [(start, [])], {start}
        while todo:
            here, path = todo.pop(0)
            if here == goal:
                return path
            for c, p in self.db.up(here):
                if p not in seen:
                    seen.add(p)
                    todo.append((p, [*path, (here, c, p)]))
        return None

    def detour(self, start: str, goal: str, path: list) -> list | None:
        """같은 길이의 다른 길이 있으면 그 길 (출석 → 수강 신청 → 강의, 출석 → 수업 → 강의)"""
        todo = [(start, [])]
        while todo:
            here, went = todo.pop(0)
            if here == goal and went != path:
                return went
            if len(went) < len(path):
                todo += [(p, [*went, (here, c, p)]) for c, p in self.db.up(here) if p != start]
        return None

    def above(self, t: str) -> list[str]:
        return sorted((x for x in self.db.cols if self.way(t, x) is not None), key=lambda x: len(self.way(t, x)))

    def noun(self, word: str) -> str:
        w = re.sub(r"(?:들)?(?:을|를|이|가|은|는|의|에|와|과|랑|이랑|도|만)?$", "", word)
        for x in (word, w, re.sub(r"(?:한|된|하는|되는|할|쓴|남긴|받은|들은|하지)$", "", w)):
            if t := next((t for t in self.db.cols if t.lower() == x.lower()), "") or known(x, self.db):
                return t
        return ""

    def nouns(self, text: str) -> list[str]:
        return list(dict.fromkeys(t for w in re.findall(r"[가-힣A-Za-z_]+", text) if (t := self.noun(w))))

    def is_dim(self, t: str) -> bool:
        """누군가 가리키는 쪽 (회원, 상품)"""
        return any(p == t for p in self.db.links.values())

    def when(self, t: str) -> tuple[str, str]:
        """그 일이 일어난 때 (표, 칸). 내 표에 없으면 바로 위의 기록 표에서 (주문 상품 → 주문)"""
        for x in self.above(t):
            times = [c for c, ty in self.db.cols[x].items() if pipe_say._WHEN.match(ty) and not pipe_say._LATE.search(c)]
            if times and (x == t or self.db.up(x)):
                if named := [c for c in times if re.search(rf"\b{re.escape(c)}\b", self.whole, re.A)]:
                    return x, named[0]
                best = max(times, key=lambda c: self._fits(x, c))      # 같으면 먼저 적은 칸
                if len(times) > 1:
                    self.note(f"날짜는 `{best}` 기준이에요. {', '.join(f'`{c}`' for c in times if c != best)}(으)로 보려면 칸 이름을 말해 주세요.")
                return x, best
        raise _Stop("때를 적은 칸이 없다")

    def _fits(self, t: str, c: str) -> int:
        """그 일이 일어난 때를 적은 칸 같은 정도: 이름표가 표 이름으로 시작한다(예약 → 예약 시각), 시각까지 적는다, 예정일이 아니다"""
        mine = [x for x, own in self.db.labels.items() if own == t]
        tag = next((x for x, l in self.db.tags.items() if (t, c) in l), "")
        return 4 * any(tag.startswith(x[-2:]) or tag.startswith(x[:2]) for x in mine if tag) + 2 * bool(tag) + self.db.cols[t][c].startswith("TIMESTAMP") - 2 * bool(re.search(r"check_?(?:in|out)|start|due|open|expir|until|birth|visit|scheduled", snake(c)))

    def note(self, text: str) -> None:
        if text not in self.notes:
            self.notes.append(text)

    def tagged(self, word: str, want: str = "") -> list[tuple[str, str]]:
        """ERD에 그 이름으로 적힌 칸들. want="num"이면 숫자 칸만"""
        w = re.sub(r"(?:을|를|이|가|은|는|의|에|와|과|랑|이랑|도)?$", "", word)
        hits = self.db.tags.get(word) or self.db.tags.get(w) or []
        return [(t, c) for t, c in hits if t in self.db.cols and (t, c) not in self.db.links and (want != "num" or pipe_say._NUM.match(self.db.cols[t][c]))]

    def col(self, t: str, c: str) -> str:
        return f"{self.a[t]}.{c}"

    def items(self) -> tuple[str, str, str] | None:
        for t, cs in self.db.cols.items():
            qty = next((c for c in cs if re.search(r"^(?:quantity|qty|수량)$|_qty$|_quantity$", snake(c))), "")
            unit = next((c for c in cs if re.search(r"price|단가|가격", snake(c))), "")
            if qty and self.db.up(t):
                return t, qty, unit
        return None

    # ── 무엇을 세나 ──
    def money(self) -> dict:
        it = self.items()
        if it and it[2] and re.search(r"곱하|곱한|×|\*", self.whole):
            return {"fn": "sum", "t": it[0], "x": f"{self.col(it[0], it[1])} * {self.col(it[0], it[2])}", "as": "sales"}
        s = pipe_say._Say(self.whole, self.db)
        hits = [t for t in self.db.cols if s.money(t) and self.db.up(t)]
        said = [t for t in hits if t in self.nouns(self.q)]
        # 주문 상품의 단가 하나만 더하면 틀린다
        hits = [t for t in said or hits if not (it and t == it[0] and re.search(r"unit|단가|^price$", snake(s.money(t))))]
        if len(hits) == 1:
            return {"fn": "sum", "t": hits[0], "x": self.col(hits[0], s.money(hits[0])), "as": "sales"}
        if not hits and it and it[2]:
            self.notes.append(f"금액은 `{it[1]} × {it[2]}`로 계산했어요.")
            return {"fn": "sum", "t": it[0], "x": f"{self.col(it[0], it[1])} * {self.col(it[0], it[2])}", "as": "sales"}
        raise _Stop("금액 칸이 하나로 안 정해진다")

    def score(self) -> dict:
        s = pipe_say._Say(self.whole, self.db)
        hits = [t for t in self.db.cols if s.score(t)]
        if len(hits) != 1:
            raise _Stop("점수 칸")
        return {"fn": "avg", "t": hits[0], "x": self.col(hits[0], s.score(hits[0])), "as": f"avg_{s.score(hits[0])}"}

    def sold(self) -> dict:
        it = self.items()
        if not it:
            raise _Stop("수량 칸")
        return {"fn": "sum", "t": it[0], "x": self.col(it[0], it[1]), "as": "sold"}

    def count(self, phrase: str) -> dict:
        """"주문 건수", "주문한 회원 수", "신규 가입 회원 수" """
        words = re.findall(r"[가-힣A-Za-z_]+", re.sub(rf"(?:{_STATE})(?:된|한)?", " ", phrase)) or re.findall(r"[가-힣A-Za-z_]+", phrase)
        if not words:
            raise _Stop(phrase)
        last, before = self.noun(words[-1]), [t for w in words[:-1] if (t := self.noun(w))]
        if last and before and before[-1] != last and self.way(before[-1], last) is not None:
            path = self.way(before[-1], last)
            if len(path) == 1:
                return {"fn": "distinct", "t": before[-1], "x": self.col(before[-1], path[0][1]), "as": f"{_singular(snake(last))}_count"}
        t = last or (before[-1] if before else "")
        if not t:
            raise _Stop(f"{phrase}이(가) 어느 표인지")
        return {"fn": "count", "t": t, "x": self.col(t, self.db.keys[t] or next(iter(self.db.cols[t]))), "as": f"{_singular(snake(t))}_count"}

    def measures(self, text: str) -> list[dict]:
        """"건수와 매출"처럼 함께 물은 것을 하나씩 읽는다. 하나라도 못 읽으면 멈춘다 (말없이 빼먹지 않게)"""
        parts, out = [p for p in re.split(r"(?<=\S)(?:이랑|하고|와|과|랑)\s+|\s*,\s*|\s및\s", text) if p.strip()], []
        for part in parts:
            got = self._measures(part, text)
            if len(parts) > 1 and re.search(r"평균\s*(?:\S+\s*)?(?:금액|매출|가격|결제액)", part):
                got = [{**m, "fn": "avg", "as": f"avg_{m['x'].split('.')[-1]}"} if m["fn"] == "sum" and "*" not in m["x"] else m for m in got]
            if not got and len(parts) > 1 and not re.search(r"비율|비중|퍼센트|" + _UP, part):
                raise _Stop(part)
            out += [m for m in got if m not in out]
        plain = " ".join(w for w in text.split() if not self.tagged(w, "num") and _JOSA.sub("", w) not in self.db.labels)
        if re.search(r"[가-힣]+(?:비|료|요금)\s*(?:합계|총|평균|$)", re.sub(r"소비|준비|대비", " ", plain)):
            raise _Stop("따로 정한 금액")
        return out

    def _measures(self, text: str, whole: str) -> list[dict]:
        found: list[tuple[int, dict]] = []
        taken = text
        for m in re.finditer(r"[가-힣A-Za-z_]+", text):              # ERD에 적힌 칸 이름을 그대로 말했다
            if not (hits := self.tagged(m.group(0), "num")) or re.match(rf"\s*{_COUNT}", text[m.end():]):
                continue
            if len(hits) > 1:
                hits = [h for h in hits if h[0] in self.nouns(self.q)]
            if len(hits) != 1:
                raise _Stop(f"{m.group(0)}이(가) 여러 표에 있다")
            (t, c), near = hits[0], text[:m.start()][-6:] + " " + text[m.end():][:8]
            fn = next((f for f, pat in (("avg", r"평균"), ("max", r"최고|최대|가장\s*(?:큰|높)"), ("min", r"최저|최소|가장\s*(?:작|낮)")) if re.search(pat, near)), "sum")
            if fn == "sum" and not re.search(r"합|총|누적|비중|비율|대비|증감", self.q) and not pipe_say._MONEY.search(snake(c)):
                raise _Stop("더할지 평균 낼지")
            if fn == "sum" and re.search(r"unit|단가", snake(c) + m.group(0)):
                self.note(f"`{c}`는 한 개의 값이라 그대로 더했어요. 매출을 보려면 수량과 곱해야 해요.")
            found.append((m.start(), {"fn": fn, "t": t, "x": self.col(t, c), "as": f"{fn}_{snake(c)}"}))
            taken = taken[:m.start()] + " " * len(m.group(0)) + taken[m.end():]
        for m in re.finditer(r"(?:판매량|판매\s*수량|판매\s*개수|(?:많이|적게|안)\s*팔(?:린|렸\S*))", text):
            found.append((m.start(), self.sold()))
            taken = taken.replace(m.group(0), " " * len(m.group(0)))
        bare = " ".join(" " * len(w) if self.db.labels.get(_JOSA.sub("", w)) or w in self.db.labels else w for w in taken.split(" "))      # "시험 점수"가 표 이름이면 점수를 묻는 말이 아니다
        if m := re.search(r"별점|평점|점수", bare):
            if not re.search(r"(?:별점|평점|점수)[이가은는]?\s*\d", taken):
                found.append((m.start(), self.score()))
        if m := re.search(r"매출|금액|총액|판매액|수익|결제액|객단가", bare):
            found.append((m.start(), self.money()))
        for x in [x for x in self.db.labels if x.endswith("수")]:          # "시험점수 건수"의 "점수"에서 끊기지 않게
            if m := re.search(rf"(?<![가-힣]){re.escape(x)}\s*(?:건수|개수|횟수|수)(?=\s|$|[를을와과랑,이도로])", taken):
                found.append((m.start(), self.count(x)))
                taken = taken[:m.start()] + " " * len(m.group(0)) + taken[m.end():]
        for m in re.finditer(rf"((?:[가-힣A-Za-z_]+\s+){{0,2}}[가-힣A-Za-z_]+?)\s*{_COUNT}(?=\s|$|[를을와과랑,이도로])", taken):
            phrase = re.sub(r"^.*(?:별로?|마다|매출|금액|총액|평균|누적|상위|가장|이랑|하고|(?<=\S)(?:와|과|랑))(?=\s)", " ", m.group(1) + " ").strip()
            if phrase:
                found.append((m.start(1), self.count(phrase)))
        for m in re.finditer(r"([가-힣A-Za-z_]+)\s*몇\s*(?:명|건|개|번|곳|편)", taken):
            if self.noun(m.group(1)):                # 조사는 noun이 뗀다 ("대전참가"의 "가"는 조사가 아니다)
                found.append((m.start(), self.count(m.group(1))))
        if m := re.search(rf"(?:^|[와과랑,]\s*|이랑\s*){_COUNT}(?=\s|$|[를을와과랑,이도로])", taken.strip()):      # "매출이랑 건수": 무엇의 건수인지는 함께 센 것을 따른다
            about = [f["t"] for _, f in found] or [t for t in self.nouns(whole) if self.db.up(t)] or [m["t"] for p in re.split(r"(?:이랑|하고|와|과|랑)\s+", whole)[:-1] if re.search(r"매출|금액", p) for m in [self.money()]]
            if len(set(about)) != 1:
                raise _Stop("무엇의 건수")
            t = about[0]
            found.append((len(text), {"fn": "count", "t": t, "x": self.col(t, self.db.keys[t]), "as": f"{_singular(snake(t))}_count"}))
        if m := re.search(r"가장\s*많이\s*([가-힣]+)", taken):
            if t := self.noun(m.group(1)):
                found.append((m.start(), self.count(m.group(1))))
        if m := re.search(r"([가-힣]+)(?:이|가)\s*(?:가장\s*|제일\s*)?(?:많|적)은", taken):
            if t := self.noun(m.group(1)):
                found.append((m.start(), self.count(m.group(1))))
        if not found and (m := re.search(rf"([가-힣]+)을?를?\s*(?:가장\s*)?많이\s*한", taken)) and self.noun(m.group(1)):
            found.append((m.start(), self.count(m.group(1))))
        out = []
        for _, x in sorted(found, key=lambda f: f[0]):
            if x not in out:
                out.append(x)
        return out

    # ── 무엇별 ──
    def groups(self) -> tuple[str, list[str], str]:
        """(시간 단위, 그 밖의 무엇들, 그 말을 뺀 글)"""
        text, unit = self.q, ""
        for name, pat in _UNIT:
            if re.search(pat, text):
                if unit and not {unit, name} <= {"dow", "hour"}:
                    raise _Stop("때를 두 가지로 나눔")
                self.second = name if unit else ""
                unit, text = unit or name, re.sub(pat + r"(?:로)?", " ", text)
        others = []
        before, kept = "", []
        for word in text.split():
            m = re.fullmatch(r"([가-힣A-Za-z_]+?)(?:별(?:로)?|마다)", word)
            if not m or m.group(1) in ("특", "개"):
                kept.append(word)
                before = word
                continue
            alone = self.noun(m.group(1)) or self.tagged(m.group(1)) or m.group(1) in pipe_say._COLS or not before or re.search(r"(?:[을를이가은는에로한된의서고만]|별로?|마다)$", before)
            others.append(m.group(1) if alone else f"{before} {m.group(1)}")
            if before and self.noun(before) and kept and kept[-1] == before and not re.search(r"[을를이가은는만도]$", before):
                kept.pop()                       # "고객 도시별": 고객의 도시
                others[-1] = f"{before} {m.group(1)}"
            before = ""
        text = " ".join(kept)
        return unit, others, text

    def key(self, base: str, word: str) -> tuple[str, str]:
        """"무엇별"의 무엇 → (표, 칸). 칸이 비면 그 표 하나하나"""
        up, last = self.above(base), word.split()[-1]
        if len(word.split()) > 1 and (own := self.noun(word.split()[0])) in up:      # "고객 도시별"이면 고객 표의 도시
            up = [own]
        for t in up:
            if c := next((c for c in self.db.cols[t] if c.lower() == last.lower()), ""):
                return t, c
        if (t := self.noun(last)) and t in up:
            return t, ""
        if tags := [h for h in self.tagged(last) if h[0] in up]:
            tags = [h for h in tags if h[0] == base] or [h for h in tags if h[0] in self.nouns(self.q)] or tags
            near = [h for h in tags if h[0] == next(x for x in up if any(h[0] == x for h in tags))]
            if len(near) == 1:
                return near[0]
        shape = pipe_say._COLS.get(last, "")
        hits = [(t, c) for t in up for c in self.db.cols[t] if shape and re.search(rf"(?:^|_)(?:{shape})$", snake(c)) and (t, c) not in self.db.links]
        if len(hits) == 1:
            return hits[0]
        if hits and hits[0][0] == base:
            return hits[0]
        if shape or t or self.fill is None:
            raise _Stop(f"{word}별")
        options = [x for x in up if x != base] + [f"{t}.{c}" for t in up for c in self.db.cols[t] if c != self.db.keys[t] and (t, c) not in self.db.links and not pipe_say._WHEN.match(self.db.cols[t][c])]
        form = {"type": "object", "required": ["무엇별"], "properties": {"무엇별": {"type": "string", "enum": [*options, NONE]}}}
        try:
            got = json.loads(self.fill(pipe_say._SYSTEM, f"[부탁] {self.q}\n[고를 것] {', '.join(options)}\n무엇별: ‘{word}별’의 {word}", form))["무엇별"]
        except (ValueError, KeyError, TypeError):
            got = NONE
        if got not in options:
            raise _Stop(f"{word}별")
        self.notes.append(f"“{word}별”은 `{got}`로 나눴어요. 확신이 없으니 맞는지 봐 주세요.")
        t, _, c = got.partition(".")
        return t, c

    def heads(self, t: str, c: str) -> list[tuple[str, str]]:
        """[(식, 이름)]"""
        if c:
            return [(self.col(t, c), c)]
        label = next((x for x in self.db.cols[t] if pipe_say._LABEL.search(x)), "")
        one = _singular(snake(t))
        return [(self.col(t, self.db.keys[t]), f"{one}_id")] + ([(self.col(t, label), f"{one}_{label}" if not label.startswith(one) else label)] if label else [])

    def unit(self, base: str, unit: str) -> tuple[str, str]:
        t, c = self.when(base)
        self.need.add(t)
        x = self.col(t, c)
        return {"day": f"DATE({x})", "dow": f"EXTRACT(DOW FROM {x})", "hour": f"EXTRACT(HOUR FROM {x})"}.get(unit, f"DATE_TRUNC('{unit}', {x})"), {"dow": "weekday"}.get(unit, unit)

    # ── 거르기 ──
    def equals(self, text: str, chain: list[str]) -> list[tuple[str, str, str]]:
        """"티켓 상태가 USED인", "status가 PAID인" → [(표, 칸, 값)]. 값은 적힌 그대로 (ERD에 적힌 값이 있으면 그 가운데 하나여야 한다)"""
        out = []
        for m in re.finditer(r"([가-힣A-Za-z_]+?)(?:이|가|은|는)\s+['\"]?([A-Za-z][A-Za-z0-9_]*|[가-힣]+)['\"]?인(?=\s)", text):
            word, v = m.groups()
            hits = [h for h in self.tagged(word) if h[0] in chain] or [(t, c) for t in chain for c in self.db.cols[t] if c.lower() == word.lower()]
            if not hits:
                continue
            t, c = min(hits, key=lambda h: chain.index(h[0]))
            told = self.db.notes.get((t, c), "")
            if known_ := re.findall(rf"(?<![A-Za-z0-9_가-힣]){re.escape(v)}(?![A-Za-z0-9_가-힣])", told, re.I):
                v = known_[0]
            elif re.search(r"[A-Z]{2,}|[가-힣]+\s*[,/|]", told):
                self.note(f"`{c}`에 적힌 값 가운데 `{v}`은(는) 없어요. 값을 확인해 주세요.")
            out.append((t, c, v.replace("'", "''")))
        for word, pat in states(text):             # "확정된 예약": 상태 칸에 적힌 값 가운데 그 뜻인 것
            if re.search(rf"{word}\S*\s+(?:\S+\s+)?(?:빼|뺀|제외|말고)", text):
                continue
            for t in chain:
                hits = {(c, v) for (own, c), told in self.db.notes.items() if own == t and re.search(r"status|state|상태", snake(c)) for v in re.findall(r"[A-Za-z_]+", told) if re.match(pat, v, re.I)}
                if len(hits) == 1:
                    out.append((t, *hits.pop()))
                    break
        return out

    def wheres(self, base: str, text: str) -> list[str]:
        out = []
        chain = self.above(base)
        holder = next((t for t in chain if any(re.search(r"(?:^|_)(?:status|state|상태)$", snake(c)) for c in self.db.cols[t])), "")
        s = pipe_say._Say(text, self.db)
        for r in pipe_say._filters(s, holder or base):
            t = holder or base
            self.need.add(t)
            x, v = self.col(t, r["col"]), str(r["value"])
            lit = lambda y: y if pipe_say._NUM.match(self.db.cols[t][r["col"]]) and re.fullmatch(r"-?\d+(?:\.\d+)?", y) else "'" + y.replace("'", "''") + "'"
            out.append(f"{x} IN ({', '.join(lit(y.strip()) for y in v.split(','))})" if r["op"] == "in" else f"{x} IS DISTINCT FROM {lit(v)}" if r["op"] == "!=" else f"{x} {r['op']} {lit(v)}")
        for t, c, v in self.equals(text, chain):
            if any(self.col(t, c) in o for o in out):      # 위에서 이미 걸렀다
                continue
            self.need.add(t)
            out.append(f"{self.col(t, c)} = '{v}'")
        for t, c, v in sql_shapes.values(self, self.q, chain):
            if not any(self.col(t, c) + " " in o for o in out):
                self.need.add(t)
                out.append(f"{self.col(t, c)} = '{v}'")
        self.notes += [n.replace("거르기 상자에서 고쳐 주세요", "SQL의 값을 고쳐 주세요").replace("거르기 상자로 넣어 주세요", "조건을 더 자세히 말해 주세요").replace("넣지 않았어요", "넣지 못했어요") for n in s.notes]
        if m := re.search(r"(?:별점|평점|점수)[이가은는]?\s*(\d+(?:\.\d+)?)\s*점?\s*(이상|초과|이하|미만)", text):
            sc = self.score()
            if sc["t"] not in chain:
                raise _Stop("점수 조건")
            self.need.add(sc["t"])
            out.append(f"{sc['x']} {_CMP[m.group(2)]} {m.group(1)}")
        if self.span:
            t, c = self.when(base)
            self.need.add(t)
            out.append(f"{self.col(t, c)} >= '{self.span[1]}' AND {self.col(t, c)} < '{self.span[2]}'")
        return out

    # ── 조립 ──
    def base_of(self, ms: list[dict]) -> str:
        """재는 것들 가운데 가장 아래 표. 나머지는 모두 거기서 올라가 닿아야 한다"""
        for t in dict.fromkeys(m["t"] for m in ms):
            if all(self.way(t, m["t"]) is not None for m in ms):
                return t
        raise _Stop("함께 셀 수 없는 표들")

    def value(self, m: dict, base: str) -> str:
        if m["fn"] == "distinct" or m["fn"] == "count" and m["t"] != base:
            return f"COUNT(DISTINCT {m['x']})"
        if m["t"] != base:                       # 위쪽 표의 금액을 아래 표에서 더하면 불어난다
            raise _Stop("불어나는 합계")
        return "COUNT(*)" if m["fn"] == "count" else f"{m['fn'].upper()}({m['x']})"

    def source(self, base: str, where: list[str], pad: str = "") -> str:
        have, lines = {base}, [f"FROM {base} {self.a[base]}"]
        for t in sorted(self.need, key=lambda x: len(self.way(base, x) or [])):
            if (path := self.way(base, t)) and (other := self.detour(base, t, path)):
                self.note(f"`{base}`에서 `{t}`(으)로 가는 길이 둘이에요. `{'`·`'.join(c for _, c, _ in path)}` 칸으로 이었어요. `{'`·`'.join(c for _, c, _ in other)}`로 이으면 결과가 다를 수 있어요.")
            for here, c, p in self.way(base, t) or []:
                if p not in have:
                    have.add(p)
                    lines.append(f"JOIN {p} {self.a[p]} ON {self.a[p]}.{self.db.keys[p]} = {self.a[here]}.{c}")
        if where:
            lines.append("WHERE " + f"\n{pad}  AND ".join(where))
        return f"\n{pad}".join(lines)


def _top(text: str) -> int:
    if m := re.search(r"(?:상위|하위|top)\s*(\d{1,3})|(\d{1,3})\s*(?:위|등)(?:까지)?", text, re.I):
        return int(m.group(1) or m.group(2))
    if m := re.search(r"순(?:으로)?\s*(\d{1,3})\s*(?:명|개|곳|건|편)", text):
        return int(m.group(1))
    if not re.search(r"가장|제일|최다", text):
        return 0
    m = re.search(r"(\d{1,3}|하나|한|두|세|네|다섯)\s*(?:개|명|곳|건|편|가지|(?=씩))?\s*(?:씩|만)?\s*$", text)
    return (int(m.group(1)) if m.group(1).isdigit() else _NUMBER[m.group(1)]) if m else 1


def build(query: str, db: Db, span=None, fill: Callable | None = None, pair: list | None = None) -> Made | None:
    """pair: 견줄 두 기간 (sql_shapes.two_periods)"""
    try:
        ask = _Ask(query, db, span, fill)
        ask.pair = pair
        return _build(ask)
    except (_Stop, KeyError):
        return None


def _build(k: _Ask) -> Made | None:
    made = _shape(k)
    if made:
        made = made._replace(left=_left(k, made.sql))
    if made:                                      # "무엇별"이 몇 번 나왔는지 세어, 하나라도 빠뜨렸으면 내놓지 않는다
        asked = len(re.findall(r"[가-힣A-Za-z_](?:별(?:로)?|마다)(?=\s|$)", k.q)) - bool(re.search(r"보다.*월마다|대비.*월별", k.q))
        done = bool(k.parts[0]) + bool(k.second) + len(k.parts[1])
        if asked > done:
            return None
    return made


# 이 틀이 뜻을 알고 쓰는 말. 여기에도 없고 표 이름도 아닌 낱말은 SQL에 담기지 않은 것이다
_KNOWN = re.compile(r"(?:총|전체|모든|각|각각|합계|합|평균|매출|금액|총액|판매액|수익|결제액|객단가|판매량|판매|판매된|수량|별점|평점|점수|건수|횟수|개수|인원|수|건|번|회|개|명|곳|위|등|씩|편|종류|과목|비율|비중|점유율|퍼센트|차지하는|누적|상위|하위|순위|순서|순|가장|제일|많이|많은|적은|큰|높은|낮은|작은|최고|최대|최저|최소|"
                    r"하나|한|두|세|네|다섯|이상|초과|이하|미만|일치|빼고|뺀|제외|제외한|제외하고|말고|첫|첫번째|처음|최초|마지막|최근|최종|날|일|일자|일시|시각|날짜|중앙값|중간값|대비|보다|비교|증감|증감률|증감율|증가|증가율|감소|감소율|성장률|변화|얼마나|늘었는지|줄었는지|"
                    r"요일|시간대|시간|분기|연도|년|월|달|주|하루|매일|매월|매주|매년|월마다|당|인당|명당|건당|개당|회당|하나당|어떤|어느|몇|명인지|건인지|개인지|개씩|있는지|팔렸는지|제일|새로|것|거|만|중|중에|중에서|가운데|그리고|함께|같이|보고|싶어|싶어요|싶은데|좀|궁금해|목록|현황|통계|추이|자료|데이터|리스트|조회|표|결과|값|있는|적|적이|안|번도|기준|기준으로|기간|동안|팔린|팔리는|남긴|달린|들은|쓴|산|본|한|된|인|의|로|으로|에|에서|씩|하나씩|않은|듣는|받은|쓰는|이용한|사용한|보낸|올린|등록한|신청한|신청된|하지|구매한)")
_JOSA = re.compile(r"(?:들)?(?:이랑|에서|에게|으로|부터|까지|을|를|이|가|은|는|의|에|와|과|랑|도|로|만|인)?$")


def _left(k: _Ask, sql: str) -> list[str]:
    q, low, out = k.q, sql.lower(), []
    if k.span:
        q = q.replace(k.span[0], " ")
    q = re.sub(_PREV, " ", q)
    if "LEFT JOIN" in sql:
        q = re.sub(_ZERO, " ", q)
    if re.search(r"빼지\s*말고", q):
        q = re.sub(r"\S+(?:\s+\S+)?\s+빼지\s*말고", " ", q)
    for m in re.finditer(r"(\d[\d,]*\s*(?:(?:만|천|백)\s*)*|(?<![가-힣])(?:만|천|백)+(?=\s*원))\s*(원)?", q):      # 적은 숫자는 SQL 어딘가에 있어야 한다
        n = pipe_say._number(m.group(1))
        if not re.search(rf"(?<!\d){n}(?!\d)", low) and not re.match(r"\s*(?:건|명|인|개|회|곳)?\s*당", q[m.end():]) and not re.match(r"\s*(?:건|명|인|개|회|곳|사람)?\s*평균", q[m.end():]):
            out.append(m.group(0).strip())
    q = re.sub(r"(?:\d[\d,]*\s*)?(?:(?:만|천|백)\s*)+원|\d[\d,]*\s*(?:원|점|건|번|회|개|명|곳|위|등|인|편|종류|과목|사람)?", " ", q)
    if (m := re.search(r"\S*당(?=\s|$)", k.q)) and not k.noun(m.group(0)) and not re.search(r"\bper_|/ COUNT", sql):
        out.append(m.group(0))
    tokens = re.findall(r"[가-힣A-Za-z_]+", q)
    for i, word in enumerate(tokens):
        if tokens[i + 1:i + 2] and re.match(r"금액|총액", tokens[i + 1]) and (word in ("결제", "구매", "판매") or k.noun(word)) and not re.search(r"배송|배달|할인|환불|취소", word):
            continue                              # "결제 금액": 금액 칸이 하나뿐일 때만 여기까지 온다
        if (day := re.fullmatch(r"([가-힣]+?)(?:일|날)(?:과|와|을|를|이랑)?", word)) and re.search(r"MIN\(|MAX\(", sql) and k.noun(day.group(1)):
            continue
        stem = re.sub(r"(?:별(?:로)?|마다)$", "", word)
        forms = {stem, _JOSA.sub("", stem), re.sub(r"(?:된|한|하는|되는|인|하지|율|률)$", "", stem)}
        if any(f and _KNOWN.fullmatch(f) for f in forms):
            continue
        if re.search(r"\bper_|/ COUNT", sql) and any((t := k.noun(f)) and re.search(rf"\b{re.escape(t.lower())}\b|per_{re.escape(_singular(snake(t)))}\b", low) for f in forms):
            continue
        if (st := re.fullmatch(rf"({'|'.join(_MEANS)})(?:된|한|인|상태)?", stem)) and re.search(rf"= '\w*(?:{_MEANS[st.group(1)]})", sql, re.I):
            continue
        if word in k.used or stem in k.used or _JOSA.sub("", word) in k.used:
            continue
        if stem in ("없는", "없던") and re.search(r"not exists|left join", low) or stem.endswith("인") and f"= '{stem[:-1].lower()}'" in low:
            continue
        if any(re.search(rf"\b{re.escape(k.db.labels[f].lower())}\b", low) for f in forms if f in k.db.labels):
            continue
        if any(f in pipe_say._VALUE for f in forms) or re.fullmatch(rf"(?:{_STATE})(?:된|한|건|율|률)?", stem):
            if re.search(r"status|state|상태", low):
                continue
        elif any(f in pipe_say._COLS and re.search(pipe_say._COLS[f], low) for f in forms):
            continue
        elif (t := k.noun(stem)) and re.search(rf"\b{re.escape(t.lower())}\b|{re.escape(_singular(snake(t)))}_id", low):
            continue
        elif stem in ("신규", "가입", "새", "새로") and re.search(r"COUNT\(\*\)", sql) and (own := next((t for t in k.db.cols if re.search(rf"FROM {re.escape(t)}\b", sql)), "")) and k.noun((tokens[i + 1:] or [""])[0]) in (own, ""):
            continue
        elif any(re.search(rf"\b{re.escape(c.lower())}\b", low) for f in forms for _, c in k.db.tags.get(f, [])):
            continue
        elif any(stem.lower() == c.lower() for cs in k.db.cols.values() for c in cs) and stem.lower() in low:
            continue
        elif re.search(r"확신이 없으니", " ".join(k.notes)) and word.endswith(("별", "별로", "마다")):
            continue
        out.append(word)
    return list(dict.fromkeys(out))


def _shape(k: _Ask) -> Made | None:
    k.parts = ("", [])
    if k.pair:
        return sql_shapes.compare(k, k.pair)
    if re.search(r"이동\s*평균", k.q):
        return sql_shapes.moving(k)
    q, db = k.q, k.db
    if re.search(r"한\s*번도|하나도|적\s*(?:이\s*)?없는|안\s*팔린", q):
        return _never(k)
    if re.search(r"0(?:건|회|번|명|개)?\s*(?:으로|도|이라도)|없는\s*\S+(?:도|까지)", k.whole):
        return _zero(k)                           # 하나도 없는 쪽까지 0으로. 여기서 못 읽으면 sql_plan이 LEFT JOIN으로 한다
    if re.search(r"없는\s*\S+|코호트|리텐션|재방문|연속|이내에?\s*다시|안에\s*다시|기준으로\s*나눠", q) or not all(db.keys.values()):
        return None
    k.need = set()
    unit, others, text = k.groups()
    k.parts = (unit, others)
    tidy = lambda cols: ",\n  ".join(f"{x} AS {n}" if x.split(".")[-1] != n else x for x, n in cols)

    # 앞 기간 대비
    prev = re.search(_PREV, q) if re.search(_UP + r"|대비|보다|비교", q) else None
    if prev:
        word = next(g for g in prev.groups() if g)
        unit = {"월": "month", "달": "month", "일": "day", "어제": "day", "주": "week", "년": "year", "해": "year", "작년": "year", "분기": "quarter"}[word]
        text = re.sub(_PREV, " ", text)
        k.span = None if k.span and k.span[0].replace(" ", "") in ("지난달", "지난주", "작년", "지난해", "저번달", "어제") else k.span

    # 첫·마지막 날
    if m := re.search(r"(첫|처음|최초|마지막|최근|최종)\s*(?:번째\s*)?((?:[가-힣]+\s*)*?[가-힣]*?)(?:일자|일시|시각|날짜|날|일)(?:과|와|랑|\s|$|을|를|도)", text):
        if len(others) != 1:
            return None
        tables = [t for t in k.nouns(m.group(2)) if db.up(t)]
        ents = [t for t in [k.noun(others[0])] if t]
        if len(tables) != 1 or not ents or k.way(tables[0], ents[0]) is None:
            return None
        base, one = tables[0], ents[0]
        t, c = k.when(base)
        k.need |= {t, one}
        heads = k.heads(one, "")
        both = [("MIN", "first")] * bool(re.search(r"첫|처음|최초", text)) + [("MAX", "last")] * bool(re.search(r"마지막|최근|최종", text))
        where = k.wheres(base, q)
        cols = heads + [(f"{fn}({k.col(t, c)})", f"{n}_{c}") for fn, n in both]
        return Made(f"SELECT\n  {tidy(cols)}\n{k.source(base, where)}\nGROUP BY {', '.join(x for x, _ in heads)}\nORDER BY {heads[0][0]}", f"{others[0]}별로 `{base}`의 {'첫' if len(both) == 1 and both[0][0] == 'MIN' else '마지막' if len(both) == 1 else '첫·마지막'} 날", k.notes)

    # 중앙값
    if re.search(r"중앙값|중간값", text):
        m = k.money() if re.search(r"금액|매출|가격", text) else k.score()
        k.need |= {m["t"]}
        heads = [h for w in others for h in _head_of(k, m["t"], w)]
        where = k.wheres(m["t"], text)
        cols = [*heads, (f"PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY {m['x']})", "median")]
        return Made(f"SELECT\n  {tidy(cols)}\n{k.source(m['t'], where)}" + (f"\nGROUP BY {', '.join(x for x, _ in heads)}" if heads else ""), f"`{m['x']}`의 가운데 값", k.notes)

    if others and (made := sql_shapes.per_head(k, text, others, unit)):
        return made
    ratio = re.search(r"비율|비중|점유율|퍼센트|차지하는|%", text)
    if ratio and not re.search(r"\d+\s*(?:번|건|회|개|명|과목|편|종류|곳)\s*(?:이상|초과|이하|미만)", text) and (made := sql_shapes.share(k, text, others, unit)):
        return made
    # 취소율, 취소된 주문 비율
    if (m := re.search(rf"((?:[가-힣]+\s+)?)({_STATE})율|({_STATE})(?:된|한)?\s*([가-힣]*)\s*(?:의\s*)?비율", text)) and not re.search(r"빼|제외|말고", text):
        word, near = m.group(2) or m.group(3), (m.group(1) or m.group(4) or "").strip()
        tables = [t for t in k.nouns(near) + k.nouns(text) if any(re.search(r"status|state", snake(c)) for c in db.cols[t])] or [t for t in db.cols if any(re.search(r"(?:^|_)(?:status|state)$", snake(c)) for c in db.cols[t])]
        if len(set(tables)) != 1 and not (near and tables):
            return None
        base = tables[0]
        cond = k.wheres(base, f"{word}된 {near or '것'}만 ")
        if k.span:
            cond, where = cond[:-1], cond[-1:]
        else:
            where = []
        if len(cond) != 1:
            return None
        heads = ([k.unit(base, unit)] if unit else []) + [h for w in others for h in _head_of(k, base, w)]
        cols = [*heads, (f"COUNT(*) FILTER (WHERE {cond[0]})", "matched"), ("COUNT(*)", "total"), (f"ROUND(100.0 * COUNT(*) FILTER (WHERE {cond[0]}) / COUNT(*), 1)", "rate_percent")]
        sort = _by(heads)
        if heads and (how := re.search(r"(높|많|낮|적)은", text)):
            sort = re.sub(r"ORDER BY .*", f"ORDER BY rate_percent {'DESC' if how.group(1) in '높많' else 'ASC'}, {_sort(heads[0])}", sort) + (f"\nLIMIT {_top(text)}" if _top(text) else "")
        return Made(f"SELECT\n  {tidy(cols)}\n{k.source(base, where)}" + sort, f"`{base}` 가운데 {word}의 비율(%)", k.notes)

    # N번 이상 한 회원 (목록·비율), 한 적 있는 회원 비율
    who = re.search(r"([가-힣A-Za-z_]+?)(?:을|를|이|가)?\s*(\d+|한|두|세|네|다섯)\s*(?:번|건|회|개|명|과목|편|종류|곳)\s*(이상|초과|이하|미만|일치)\s*(?:인|한|산|본|들은|쓴|남긴|이용한|[가-힣]+한|[가-힣]+은|[가-힣]+된)?\s*([가-힣A-Za-z_]+)", text) or re.search(r"()(\d+|한|두|세|네|다섯)\s*(?:번|건|회|개)\s*(이상|초과|이하|미만|일치)\s*([가-힣]+한|[가-힣]+은|한)\s*([가-힣A-Za-z_]+)", text)
    did = re.search(r"([가-힣]+?)(?:을|를)?\s*(?:[가-힣]+(?:한|은|긴|쓴|린|산|본|된)|한\s*적\s*(?:이\s*)?있는|해\s*본)\s*([가-힣]+?)(?:의)?\s*비율", text) if ratio and not who else None
    if (who or did) and not others and not unit:
        if who:
            words = [w for w in who.groups() if w]
            ent = next((t for t in reversed(k.nouns(text[who.start(3):])) if k.is_dim(t)), "")
            act = [t for t in k.nouns(" ".join(words[:-1]) + " " + text) if t != ent and k.way(t, ent) is not None] if ent else []
            num = next(w for w in words if w.isdigit() or w in _NUMBER)
            op, n = _CMP[who.group(3)], int(num) if num.isdigit() else _NUMBER[num]
        else:
            ent, op, n = k.noun(did.group(2)), ">=", 1
            act = [t for t in k.nouns(did.group(1)) if ent and t != ent and k.way(t, ent) is not None]
        counted = ""
        if not ent:
            return None
        if not act:
            things = [t for t in k.nouns(text) if t != ent]
            facts = [t for t in db.cols if len(k.way(t, ent) or []) == 1 and things and len(k.way(t, things[0]) or []) == 1]
            if len(facts) > 1:                   # 돈이나 상태가 적힌 쪽이 그 일의 기록이다
                facts = [t for t in facts if any(re.search(r"status|price|amount", snake(c)) for c in db.cols[t])]
            if len(facts) != 1:
                return None
            act, counted = facts, k.way(facts[0], things[0])[0][1]
        base = act[0]
        path = k.way(base, ent)
        if len(path) != 1:
            return None
        fk = k.col(base, path[0][1])
        where = k.wheres(base, re.sub(r"\d+\s*(?:번|건|회|개)\s*(?:이상|초과|이하|미만|일치)", " ", q))
        tally = f"COUNT(DISTINCT {k.col(base, counted)})" if counted else "COUNT(*)"
        inner = f"  SELECT {fk}\n  {k.source(base, where, '  ')}\n  GROUP BY {fk}" + (f"\n  HAVING {tally} {op} {n}" if who else "")
        if ratio:
            return Made(f"WITH matched AS (\n{inner}\n)\nSELECT\n  (SELECT COUNT(*) FROM matched) AS matched,\n  COUNT(*) AS total,\n  ROUND(100.0 * (SELECT COUNT(*) FROM matched) / COUNT(*), 1) AS rate_percent\nFROM {ent}", f"모든 `{ent}` 가운데 `{base}`{f'가 {n}건 {who.group(3)}인' if who else '가 있는'} 비율(%)", k.notes)
        if re.search(rf"(?:수|인원|몇\s*명\S*)\s*(?:를|을)?\s*$", text) and any(k.noun(w) == ent for w in text.split()[-3:]):      # "두 번 산 회원 수": 목록이 아니라 몇 명인지
            return Made(f"SELECT COUNT(*) AS {_singular(snake(ent))}_count\nFROM (\n{inner}\n) matched", f"`{base}`가 {n}건 {'' if op == '=' else who.group(3)}인 `{ent}`가 몇인지", k.notes)
        k.need.add(ent)
        heads = k.heads(ent, "")
        return Made(f"SELECT\n  {tidy([*heads, (tally, f'{_singular(snake(things[0] if counted else base))}_count')])}\n{k.source(base, where)}\nGROUP BY {', '.join(x for x, _ in heads)}\nHAVING {tally} {op} {n}\nORDER BY {tally} DESC, {heads[0][0]}", f"`{base}`가 {n}건 {'' if op == '=' else who.group(3)}인 `{ent}`", k.notes)

    # 1건당·1인당·하루 평균
    each = next((m for m in re.finditer(r"([가-힣]+?)\s*(?:(?:1|한|하나)?\s*(?:건|명|인|개|회|곳|사람)|\s하나)?\s*당(?=\s|$)\s*(?:평균\s*)?", text) if k.noun(m.group(1)) and not k.noun(m.group(1) + "당")), None)
    if m := each or re.search(r"()(?<![가-힣])(하루|일|한\s*달|월|주)\s*평균\s*", text):
        rest = text.replace(m.group(0), " ")
        per = m.group(1)
        ms = k.measures(rest)
        if len(ms) != 1 or others or unit or ms[0]["fn"] == "avg":
            return None
        x = ms[0]
        base = x["t"]
        if per:
            ent = k.noun(per)
            path = k.way(base, ent) if ent else None
            if not path:
                return None
            fk = k.col(base, path[0][1]) if len(path) == 1 else k.col(path[-1][0], path[-1][1])
            k.need |= {p[0] for p in path}
            where = k.wheres(base, rest)
            inner = f"  SELECT {fk}, {k.value(x, base)} AS {x['as']}\n  {k.source(base, where, '  ')}\n  GROUP BY {fk}"
            if x["fn"] == "count" and k.is_dim(ent) and (not db.up(ent) or not where and len(path) == 1):
                k.notes.append(f"`{base}`가 하나도 없는 `{ent}`도 0으로 넣어 평균 냈어요.")
                return Made(f"SELECT ROUND(1.0 * (SELECT COUNT(*) {k.source(base, where).replace(chr(10), ' ')}) / COUNT(*), 2) AS avg_{x['as']}\nFROM {ent}", f"모든 `{ent}` 하나당 평균 `{base}` 수", k.notes)
            if not db.up(ent):
                k.notes.append(f"`{base}`가 하나도 없는 `{ent}`는 평균에서 빠져요. 모두 넣으려면 전체 합계를 `{ent}` 수로 나누면 돼요.")
            return Made(f"WITH per_{_singular(snake(ent))} AS (\n{inner}\n)\nSELECT ROUND(AVG({x['as']}), 2) AS avg_{x['as']}\nFROM per_{_singular(snake(ent))}", f"`{ent}` 하나마다 먼저 구한 뒤 평균", k.notes)
        u = {"하루": "day", "일": "day", "월": "month", "주": "week"}.get(m.group(2), "month")
        head = k.unit(base, u)
        where = k.wheres(base, rest)
        k.notes.append(f"`{base}`가 하나도 없는 {'날' if u == 'day' else '기간'}은 평균에서 빠져요.")
        return Made(f"WITH per_{u} AS (\n  SELECT {head[0]} AS {head[1]}, {k.value(x, base)} AS {x['as']}\n  {k.source(base, where, '  ')}\n  GROUP BY {head[0]}\n)\nSELECT ROUND(AVG({x['as']}), 2) AS avg_{x['as']}\nFROM per_{u}", f"{_LABELS[u]}마다 먼저 구한 뒤 평균", k.notes)

    # 집계
    n, want_max = _top(text), not re.search(r"가장\s*(?:적|낮|작)|하위", text)
    ms = k.measures(re.sub(r"\S*(?:금액|매출|가격)[이가은는]?\s*[\d,만천백\s]+원?\s*(?:이상|초과|이하|미만)", " ", text))
    if re.search(r"평균", text) and ms and not any(m["fn"] == "avg" and m["as"].startswith("avg_") for m in ms):
        if any(m["fn"] in ("count", "distinct") for m in ms) and any(m["fn"] == "sum" for m in ms):
            return None
        for m in ms:
            if m["fn"] == "sum":
                if "*" in m["x"] or not re.search(r"평균\s*(?:\S+\s*)?(?:금액|매출|가격)", text):
                    return None                  # 상품 한 줄의 평균인지 주문 한 건의 평균인지 모른다
                m |= {"fn": "avg", "as": "avg_amount"}
    if m := re.search(r"최고|최대|최저|최소", text):
        for x in ms:
            if x["fn"] == "sum":
                x |= {"fn": "max" if m.group(0) in ("최고", "최대") else "min", "as": "max_amount" if m.group(0) in ("최고", "최대") else "min_amount"}
    if not ms and others and re.search(r"세는|세어|세\s*줘|셀\s|세고", k.whole):      # "취소된 주문만 회원별로 세는": 센다는 말만 있고 건수라는 말이 없다
        about = [t for t in k.nouns(re.sub(r"\S+(?:이|가|은|는)\s+\S+인(?=\s)", " ", text)) if t not in {k.noun(w) for w in others}]
        if len(about) == 1:
            ms = [{"fn": "count", "t": about[0], "x": k.col(about[0], k.db.keys[about[0]]), "as": f"{_singular(snake(about[0]))}_count"}]
    if not ms and ratio and others:              # "티켓 상태별 비율": 셀 것을 따로 말하지 않았으면 그 표의 줄 수
        about = [t for t in k.nouns(text)] or list(dict.fromkeys(t for w in others for t, _ in k.tagged(w.split()[-1])))
        if len(about) == 1:
            t = about[0]
            ms = [{"fn": "count", "t": t, "x": k.col(t, k.db.keys[t]), "as": f"{_singular(snake(t))}_count"}]
    if not ms:
        return None
    for m in ms:                                  # "수강생이 가장 많은 강의": 학생과 강의를 함께 가리키는 기록에서 센다
        others_t = {t for w in others if (t := k.noun(w.split()[-1]))} | ({t for t in k.nouns(re.split(r"상위|가장|제일|\d+\s*위", text)[-1]) if k.is_dim(t) and t != m["t"]} if n else set())
        if m["fn"] == "count" and k.is_dim(m["t"]) and any(k.way(m["t"], t) is None for t in others_t):
            facts = [t for t in db.cols if len(k.way(t, m["t"]) or []) == 1 and all(k.way(t, x) is not None for x in others_t)]
            if len(facts) > 1:
                facts = [t for t in facts if any(re.search(r"status|price|amount", snake(c)) for c in db.cols[t])]
            if len(facts) != 1:
                return None
            m |= {"fn": "distinct", "t": facts[0], "x": k.col(facts[0], k.way(facts[0], m["t"])[0][1])}
    base = k.base_of(ms)
    if any(m["t"] != base for m in ms):            # 주문 수와 상품 금액처럼 표가 다르면, 짝 없는 쪽이 빠지지 않게 sql_plan이 한다
        return None
    part = None                                   # 무엇별 1등: 나누는 것(part)과 뽑을 것(ent)
    tail = re.split(r"상위|가장|제일|최다|\d+\s*위", re.sub(r"별점", " ", text))[-1]      # 뽑을 것은 "가장", "상위"의 뒤에 나온다
    if n and (others or unit):
        last = [t for t in k.nouns(tail) if t in k.above(base) and k.is_dim(t) and not (others and t == k.noun(others[0]))]
        if last:
            part = last[-1]
    elif n:
        last = [t for t in k.nouns(tail) or k.nouns(text) if t in k.above(base) and k.is_dim(t)]
        if not last:
            return None
        others = [_word_of(k, text, last[-1])]
    heads = [k.unit(base, u) for u in (unit, k.second) if u] + [h for w in others for h in _head_of(k, base, w)]
    if ratio and not heads:
        return None
    where = k.wheres(base, text)
    values = [(k.value(m, base), m["as"]) for m in ms]
    if len({a for _, a in values}) < len(values):
        return None
    how = f"{'·'.join(([_LABELS[unit]] if unit else []) + others)}{'별로 ' if heads else ''}{', '.join(_told(m) for m in ms)}"

    if part:
        ent = k.heads(part, "")
        k.need.add(part)
        rank = f"ROW_NUMBER() OVER (PARTITION BY {', '.join(x for x, _ in heads)} ORDER BY {values[0][0]} {'DESC' if want_max else 'ASC'}, {ent[0][0]})"
        cols = [*heads, *ent, *values, (rank, "rank_no")]
        body = "    " + tidy(cols).replace("\n", "\n  ")
        k.notes.append("값이 같은 것이 여럿이면 번호가 빠른 것만 나와요. 모두 보려면 `ROW_NUMBER`를 `RANK`로 바꾸세요.")
        return Made(f"WITH ranked AS (\n  SELECT\n{body}\n  {k.source(base, where, '  ')}\n  GROUP BY {', '.join(x for x, _ in [*heads, *ent])}\n)\nSELECT {', '.join(a for _, a in cols[:-1])}\nFROM ranked\nWHERE rank_no <= {n}\nORDER BY {', '.join(a for _, a in heads)}, rank_no", f"{'·'.join(([_LABELS[unit]] if unit else []) + others)}마다 {how.split('별로 ')[-1]}이(가) 가장 {'큰' if want_max else '작은'} `{part}` {n}개", k.notes)

    names = [a for _, a in heads]
    if prev or re.search(r"누적", q):
        timed = names[0] if unit else ""
        if not timed or unit in ("dow", "hour"):
            return None
        over = (f"PARTITION BY {', '.join(names[1:])} " if names[1:] else "") + f"ORDER BY {timed}"
        inner = f"WITH base AS (\n  SELECT\n    {tidy([*heads, *values]).replace(chr(10), chr(10) + '  ')}\n  {k.source(base, where, '  ')}\n  GROUP BY {', '.join(x for x, _ in heads)}\n)\n"
        more = []
        for _, a in values:
            if prev:
                more += [f"LAG({a}) OVER ({over}) AS prev_{a}", f"ROUND(100.0 * ({a} - LAG({a}) OVER ({over})) / NULLIF(LAG({a}) OVER ({over}), 0), 1) AS change_percent"]
            else:
                more.append(f"SUM({a}) OVER ({over}) AS cumulative_{a}")
        if prev:
            k.notes.append("맨 앞 기간은 견줄 앞 기간이 없어서 비어 있어요. 자료가 하나도 없는 기간은 건너뛰고 그 앞과 견줘요.")
        cols = ",\n  ".join([*names, *(a for _, a in values), *more])
        return Made(f"{inner}SELECT\n  {cols}\nFROM base\nORDER BY {', '.join(names)}", how + (", 앞 기간보다 몇 % 달라졌는지" if prev else ", 처음부터 더해 온 값"), k.notes)

    if ratio:
        values += [(f"ROUND(100.0 * {x} / SUM({x}) OVER (), 1)", f"{a}_percent") for x, a in values]
        how += ", 전체에서 차지하는 비율(%)"
    sql = f"SELECT\n  {tidy([*heads, *values])}\n{k.source(base, where)}" + (f"\nGROUP BY {', '.join(x for x, _ in heads)}" if heads else "")
    sized = re.search(r"큰|높은|많은|적은|낮은|작은|순위|순서|순(?:으로)?(?=\s|$)|상위|하위", text)
    if heads and (n or sized and not unit):
        way = "DESC" if want_max and not re.search(r"(?:적|낮|작)은\s*순", text) else "ASC"
        sql += f"\nORDER BY {values[0][1]} {way}, {_sort(heads[0])}"
    elif heads:
        sql += f"\nORDER BY {', '.join(map(_sort, heads))}"
    if n and heads:
        sql += f"\nLIMIT {n}"
        how += f", 상위 {n}개"
    if unit == "dow":
        k.notes.append("요일은 0이 일요일, 6이 토요일이에요.")
    return Made(sql, how, k.notes)


def _never(k: _Ask) -> Made | None:
    """한 번도 ~ 않은 것. 무엇을 안 했는지가 표 하나로 정해질 때만"""
    if k.span or re.search(r"별|마다|비율|수\s|동안|이후", k.q):
        return None
    seen = k.nouns(k.q)
    ent = next((t for w in reversed(re.findall(r"[가-힣A-Za-z_]+", k.q)) if (t := k.noun(w)) and k.is_dim(t)), "")
    acts = [t for t in seen if t != ent and k.db.up(t)] or ([it[0]] if (it := k.items()) and re.search(r"팔리|팔린|판매", k.q) else [])
    if not ent or len(acts) != 1:
        return None
    path = k.way(acts[0], ent)
    if not path or len(path) != 1:
        return None
    e, act = k.a[ent], acts[0]
    return Made(f"SELECT {', '.join(x for x, _ in k.heads(ent, ''))}\nFROM {ent} {e}\nWHERE NOT EXISTS (\n  SELECT 1 FROM {act} {k.a[act]} WHERE {k.col(act, path[0][1])} = {e}.{k.db.keys[ent]}\n)\nORDER BY {e}.{k.db.keys[ent]}", f"`{act}`가 하나도 없는 `{ent}`", k.notes)


def _zero(k: _Ask) -> Made | None:
    """"댓글이 없는 회원도 0으로 나오게 회원별 댓글 수": 바로 이어진 두 표에서 건수 하나만"""
    k.need = set()
    q = re.sub(r"\S+(?:이|가)\s*(?:하나도\s*)?없는\s*\S+(?:\s\S+)?(?:도|까지)(?=\s)|" + _ZERO, " ", k.q)
    left = [w for w in re.findall(r"[가-힣A-Za-z_]+", k.q) if w not in q.split()]
    k.q, whole = " ".join(q.split()), k.q
    unit, others, text = k.groups()
    k.q, k.parts = whole, (unit, others)
    ent = k.noun(others[0]) if len(others) == 1 else ""
    ms = k.measures(text) if ent and not unit and not k.span else []
    path = k.way(ms[0]["t"], ent) if len(ms) == 1 and ms[0]["fn"] == "count" else None
    if not path or len(path) != 1 or any(t not in (ent, ms[0]["t"]) for w in left if (t := k.noun(w))):
        return None
    if re.search(rf"빼고|제외|말고|이상|이하|초과|미만|(?:{_STATE})(?:된|한)", k.q) or k.equals(text, k.above(ms[0]["t"])):
        return None                               # 조건은 ON에 들어가야 해서 sql_plan에 맡긴다
    act, heads = ms[0]["t"], k.heads(ent, "")
    return Made(f"SELECT\n  {', '.join(x if x.split('.')[-1] == n else f'{x} AS {n}' for x, n in heads)},\n  COUNT({k.col(act, path[0][1])}) AS {ms[0]['as']}\nFROM {ent} {k.a[ent]}\nLEFT JOIN {act} {k.a[act]} ON {k.col(act, path[0][1])} = {k.a[ent]}.{k.db.keys[ent]}\nGROUP BY {', '.join(x for x, _ in heads)}\nORDER BY {k.a[ent]}.{k.db.keys[ent]}", f"모든 `{ent}`마다 `{act}` 수 (없으면 0)", k.notes)


def _head_of(k: _Ask, base: str, word: str) -> list[tuple[str, str]]:
    t, c = k.key(base, word)
    k.need.add(t)
    return k.heads(t, c)


def _word_of(k: _Ask, text: str, table: str) -> str:
    return next(w for w in re.findall(r"[가-힣A-Za-z_]+", text) if k.noun(w) == table)


def _by(heads: list[tuple[str, str]]) -> str:
    return f"\nGROUP BY {', '.join(x for x, _ in heads)}\nORDER BY {', '.join(map(_sort, heads))}" if heads else ""


def _sort(head: tuple[str, str]) -> str:
    """칸을 그대로 뽑았으면 표까지 적는다. 이은 표에 같은 이름의 칸이 또 있으면 어느 것인지 헷갈린다 (member_id)"""
    return head[0] if re.fullmatch(r"\w+\.\w+", head[0]) else head[1]


def _told(m: dict) -> str:
    return f"`{m['x']}` {dict(sum='합계', avg='평균', max='최댓값', min='최솟값').get(m['fn'], '')}" if m["fn"] in ("sum", "avg", "max", "min") else f"`{m['t']}` 수" if m["fn"] == "count" else f"`{m['x']}` 수(겹치지 않게)"


# ── 다른 길로 쓴 SQL이 부탁의 말을 다 담았나 ──────────────────

_MUST = (
    (r"비율|비중|점유율|퍼센트|\S율(?:\s|$|을)", r"/", "비율"), (r"누적", r"\bOVER\b", "누적"), (_PREV + r"|증감|증가율|성장률", r"\bLAG\b|\bLEAD\b", "앞 기간과 견주기"), (r"요일", r"\bDOW\b|ISODOW|DAYOFWEEK|WEEKDAY|'D(?:ay|y)?'|%w", "요일"),
    (r"시간대", r"\bHOUR\b|HH24|%H", "시간대"), (r"(?<![가-힣])(?:월|달)\s*(?:별|마다)|매달|매월", r"month|YYYY-MM|%Y-%m", "월별"), (r"(?:별|마다).*(?:가장|1위|상위).*(?:씩|1위|하나)", r"PARTITION BY|LATERAL|DISTINCT ON", "무엇별로 몇 개씩"),
    (r"당\s*평균|하루\s*평균", r"\(\s*SELECT|\bWITH\b|/", "하나당 평균"), (r"중앙값|중간값", r"PERCENTILE|MEDIAN", "중앙값"), (r"한\s*번도|하나도\s*없|\S+지\s*않은|안\s+\S+[ㄴ은된한]\s", r"NOT EXISTS|NOT IN|IS NULL|NOT\b.*\bIN\b|EXCEPT", "없는 것 찾기"), (r"빼고|제외|말고", r"<>|!=|NOT|IS DISTINCT", "빼는 조건"), (r"이동\s*평균", r"ROWS\s+BETWEEN|PRECEDING", "이동 평균"),
)


def unmet(query: str, sql: str) -> list[str]:
    q = re.split(r"\n", query)[0]
    return [name for pat, need, name in _MUST if re.search(pat, q) and not re.search(need, sql, re.I)]
