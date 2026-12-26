"""SQL 짜 주기 — 모델이 쓴 초안을 그대로 내지 않는다 (12/24 성능 시험: 횟수·금액·월말이 모두 틀린 SQL을 냈다).

⓪ 표를 알려 줬으면 모델은 빈칸만 고르고 SQL은 코드가 조립한다 (sql_plan.py). 여기서 되면 아래 ①은 안 한다
① 조립으로 안 되는 부탁이면 모델이 초안을 쓴다 (표의 관계와 날짜 범위는 코드가 알려 준다)
② 코드가 검사하고(sql_review) 바꿔 끼울 수 있는 것은 직접 고친다
③ 위험이 남으면 까닭을 알려 주고 한 번 더 쓰게 한다. 둘 중 나은 쪽을 고른다
④ 메모리 속 작은 가짜 자료에서 실제로 돌려 본다
못 고친 것·못 돌려 본 것은 숨기지 않고 답에 적는다. 모델을 부르는 일만 밖에서 받는다 (ask).
"""
from __future__ import annotations

import datetime as dt
import json
import re
import sqlite3
from typing import Callable
from zoneinfo import ZoneInfo

from sqlglot import exp
from sqlglot.errors import SqlglotError
from sqlglot.optimizer.qualify import qualify

from ai_core import erd, sql_ask, sql_label, sql_plan, sql_review as sr, sql_shapes

_SQL = re.compile(r"\bSQL\b|쿼리|\bquery\b|(?:select|셀렉트)\s*문", re.I | re.A)
_MAKE = re.compile(r"짜\s*줘|짜\s*줄|짜\s*봐|짜\s*주|작성|만들어|써\s*줘|써\s*줄|뽑아\s*줘|구해\s*줘|부탁|필요해|알려\s*줘")
_NOT = re.compile(r"차이|설명|뜻|뭐야|왜|오류|에러|error|튜닝|최적화|느려|JPA|JPQL|query\s*dsl|mybatis|마이바티스|orm|sqlalchemy|django|파이썬|python|자바|java|코드|graphql|인젝션|injection|공부|"
                  r"테이블(?:을|를)?\s*(?:만드|만들|생성)|스키마|인덱스|프로시저|트리거|문법|방법|update|delete|insert|수정하는|지우는|삭제하는|넣는", re.I)


def wants(query: str) -> bool:
    """조회 SQL을 짜 달라는 말인가. 고치기·설명·다른 언어의 코드는 코딩 담당이 한다."""
    q = query or ""
    said = re.sub(r"CREATE\s+TABLE[\s\S]*?\)\s*;", " ", q, flags=re.I)
    return len(q) >= 6 and len(said) <= 2000 and bool(_SQL.search(said)) and bool(_MAKE.search(said)) and not _NOT.search(re.sub(r"\w+\s*\([^()]*\)", " ", said)) and not sr._WORK.search(said)


# ── 재료: 표와 날짜 ───────────────────────────────────────────

_SPEC = re.compile(r"\b([A-Za-z_]\w*)\s*\(\s*([A-Za-z_]\w*(?:\s+[A-Za-z]\w*(?:\(\d+(?:,\s*\d+)?\))?)?(?:\s*,\s*[A-Za-z_]\w*(?:\s+[A-Za-z]\w*(?:\(\d+(?:,\s*\d+)?\))?)?)+)\s*\)")
_FUNC = re.compile(r"^(?:count|sum|avg|min|max|coalesce|over|in|values|varchar|decimal|numeric|char|round|date|concat|key|references)$", re.I)


def ddl_of(query: str, earlier: str = "") -> str:
    """이 부탁에 쓸 표 정의. `users(id, name)`처럼 적은 것도 CREATE TABLE로 바꾼다."""
    if erd.has_ddl(query):
        return query
    made = []
    for m in _SPEC.finditer(query or ""):
        if _FUNC.match(m.group(1)):
            continue
        cols = []
        for part in erd._split(m.group(2)):
            name, _, ty = part.partition(" ")
            cols.append(f"{name} {ty.strip() or ('BIGINT' if name.lower() == 'id' or name.lower().endswith('_id') else erd.type_of(name.lower()))}{' PRIMARY KEY' if name.lower() == 'id' else ''}")
        made.append(f"CREATE TABLE {m.group(1)} ({', '.join(cols)});")
    return "\n".join(made) or (earlier if erd.has_ddl(earlier or "") else "")


def now() -> dt.date:
    return dt.datetime.now(ZoneInfo("Asia/Seoul")).date()


def _month(y: int, m: int) -> tuple[dt.date, dt.date]:
    y, m = y + (m - 1) // 12, (m - 1) % 12 + 1
    return dt.date(y, m, 1), dt.date(y + m // 12, m % 12 + 1, 1)


def period(query: str, today: dt.date) -> tuple[str, dt.date, dt.date] | None:
    """말 속의 기간 → (그 말, 시작, 끝 다음 날). 계산은 모델에게 맡기지 않는다."""
    q, day = query or "", dt.timedelta(days=1)
    if m := re.search(r"(?:(\d{4})\s*년\s*)?(\d{1,2})\s*월(?!\s*\d)", q):
        if 1 <= int(m.group(2)) <= 12:
            year = int(m.group(1) or (today.year if int(m.group(2)) <= today.month else today.year - 1))
            return (m.group(0).strip(), *_month(year, int(m.group(2))))
    if m := re.search(r"(?:최근|지난)\s*(\d{1,3})\s*일", q):
        return m.group(0), today - (int(m.group(1)) - 1) * day, today + day
    monday = today - today.weekday() * day
    for pat, make in ((r"이번\s*달|이달", lambda: _month(today.year, today.month)), (r"지난\s*달|저번\s*달", lambda: _month(today.year, today.month - 1)), (r"올해|이번\s*해", lambda: (dt.date(today.year, 1, 1), dt.date(today.year + 1, 1, 1))),
                      (r"작년|지난\s*해", lambda: (dt.date(today.year - 1, 1, 1), dt.date(today.year, 1, 1))), (r"이번\s*주", lambda: (monday, monday + 7 * day)), (r"지난\s*주|저번\s*주", lambda: (monday - 7 * day, monday)),
                      (r"어제", lambda: (today - day, today)), (r"오늘", lambda: (today, today + day))):
        if m := re.search(pat, q):
            return (m.group(0), *make())
    return None


def _facts(tables: dict[str, dict], ddl: str) -> list[str]:
    """모델이 틀리기 쉬운 관계를 말로."""
    out = []
    for r in erd.parse_ddl(ddl)["relations"] if ddl else []:
        child = tables.get(r["from"].lower())
        if child and r["from"] != r["to"] and not any(s <= {r["column"].lower()} for s in sr._unique_sets(child)):
            out.append(f"{r['to']} 1건에 {r['from']}가 0건이거나 여러 건 ({r['from']}.{r['column']} = {r['to']}.id)")
    return out


SYSTEM = """너는 SQL을 쓰는 사람이다. SQL 하나만 ```sql 블록으로 쓴다. 설명은 쓰지 않는다.
- 아래 표에 있는 이름만 쓴다. 표마다 별칭을 붙이고, 칸 앞에 별칭을 쓴다.
- 사람이나 물건은 이름이 아니라 id로 묶고, 이름도 함께 GROUP BY에 넣는다.
- 여러 건이 달리는 표를 세거나 더할 때는 COUNT(DISTINCT o.id)처럼 쓴다.
- "~별 마지막 1건"은 ROW_NUMBER() OVER (PARTITION BY … ORDER BY … DESC)로 번호를 붙이고 바깥에서 1번만 고른다.
- 기간은 준 날짜 그대로 `o.created_at >= '시작' AND o.created_at < '끝'`처럼 쓴다.
- 표와 칸 이름은 영어로 쓴다."""

_GUESS = """부탁한 SQL에 꼭 필요한 표만 정한다. 이름은 영어 소문자 복수형이다.
- 칸 이름은 영어 소문자. 첫 칸은 id. 다른 표에 달린 표에는 그 표의 단수형_id 칸을 넣는다.
- 일어난 시각은 created_at, 돈은 amount나 price, 사람과 물건은 name을 넣는다.
예) '손님별 상담 수' → {"표":[{"이름":"clients","칸":["id","name"]},{"이름":"consults","칸":["id","client_id","created_at"]}]}"""
_GUESS_FORM = {"type": "object", "required": ["표"], "properties": {"표": {"type": "array", "minItems": 1, "maxItems": 4, "items": {"type": "object", "required": ["이름", "칸"], "properties": {
    "이름": {"type": "string", "pattern": "^[a-z][a-z_]{1,24}$"}, "칸": {"type": "array", "minItems": 2, "maxItems": 7, "items": {"type": "string", "pattern": "^[a-z][a-z_]{1,24}$"}}}}}}}


def prompt(query: str, ddl: str, span, problems: list[str] = (), before: str = "") -> tuple[str, str]:
    said = re.sub(r"CREATE\s+TABLE[\s\S]*?\)\s*;", " ", query, flags=re.I).strip() if erd.has_ddl(query) else query
    tables = sr._schema(ddl)
    lines = []
    if tables:
        lines += ["[표]", *(f"{t['name']}({', '.join(c['name'] for c in t['columns'])})" for t in tables.values())]
        if facts := _facts(tables, ddl):
            lines += ["[관계]", *facts]
    if span:
        lines += [f"[기간] {span[0]} = '{span[1]}' 이상 '{span[2]}' 미만"]
    lines += [f"[부탁] {said}"]
    if problems:
        lines += ["[앞서 쓴 SQL]", before, "[고칠 것]", *(f"- {p}" for p in problems), "모두 고친 SQL만 다시 써라."]
    return SYSTEM, "\n".join(lines)


def extract(text: str) -> str:
    m = re.search(r"```(?:sql|\w*)[ \t]*\n([\s\S]*?)(?:```|$)", text or "", re.I)
    body = (m.group(1) if m else text or "").strip()
    start = sr._START.search(body)
    body = body[start.start():] if start else ""
    return body.split(";")[0].strip()


# ── 고치기 ────────────────────────────────────────────────────

_DONE = {   # 검사에서 나온 말 → 고친 뒤에 하는 말
    "NULL은 `=`로": "빈 값은 `IS NULL`로 찾게 바꿨어요.", "마지막 날의 자료가": "마지막 날 낮에 생긴 자료까지 들어오게 기간의 끝을 고쳤어요.", "마지막 하루가": "그달의 마지막 날이 빠지지 않게 기간의 끝을 고쳤어요.",
    "그날 0시 정각": "그날 하루 전체가 나오게 범위로 바꿨어요.", "글자 칸을 숫자와": "글자 칸은 글자와 비교하게 했어요.", "하나도 없는 쪽이": "하나도 없는 줄이 1이 아니라 0으로 세어지게 했어요.",
    "개수가 불어나요": "조인으로 늘어난 줄을 두 번 세지 않게 `DISTINCT`를 넣었어요.",
}


def repair(sql: str, ddl: str) -> tuple[str, list[str]]:
    """코드가 확실히 고칠 수 있는 것을 고친 (SQL, 고친 것)."""
    done: list[str] = []
    trees, dialect = sr.parse(sql)
    if len(trees) != 1 or not isinstance(trees[0], exp.Query):
        return sql, done
    tree = trees[0]
    for _ in range(5):
        swaps: list = []
        sr._look("", ddl, trees=[tree], dialect=dialect, swaps=swaps)
        changed = False
        for node, fix, what in swaps:
            try:
                new = exp.maybe_parse(fix, dialect=dialect)
            except SqlglotError:
                continue
            if node.parent is None or new == node:
                continue
            node.replace(exp.paren(new) if isinstance(new, exp.And) and isinstance(node.parent, (exp.Or, exp.Not)) else new)
            done.append(next(v for k, v in _DONE.items() if k in what))
            changed = True
            break                            # 나무가 바뀌었으니 처음부터 다시 본다
        changed = changed or _by_id(tree, ddl, done) or _keep_unmatched(tree, ddl, done) or _first_sum(tree, ddl, done) or _not_in(tree, done)
        if not changed:
            break
    return (tree.sql(dialect=dialect, pretty=True) if done else sql), list(dict.fromkeys(done))


def _selects(tree, ddl):
    tables = sr._schema(ddl)
    ctes = {c.alias.lower(): c.this for c in tree.find_all(exp.CTE)}
    return [sr._Select(s, tables, ctes) for s in tree.find_all(exp.Select)]


def _by_id(tree, ddl: str, done: list) -> bool:
    """이름으로만 묶은 것에 번호를 더한다."""
    for s in _selects(tree, ddl):
        group = s.sel.args.get("group")
        if not group or len(group.expressions) != 1 or not isinstance(col := group.expressions[0], exp.Column) or not sr._own_aggs(s.sel):
            continue
        h = s.home(col)
        if h and s.table(h) and re.search(r"name$|이름", col.name.lower()) and not s.unique(h, {col.name.lower()}) and (key := s.key(h)) != col.name:
            group.set("expressions", [exp.column(key, table=h), col.copy()])
            done.append(f"이름이 같은 {s.names[h]}가 한 줄로 합쳐지지 않게 `{key}`로 묶었어요.")
            return True
    return False


def _keep_unmatched(tree, ddl: str, done: list) -> bool:
    """대여를 세면서 결제를 그냥 JOIN하면 결제 없는 대여가 횟수에서 빠진다 → LEFT JOIN."""
    for s in _selects(tree, ddl):
        for j in s.joins:
            b = j.this.alias_or_name.lower()
            if j.side or (j.kind or "").upper() == "CROSS" or not j.args.get("on") or not s.base(b) or len([1 for (a, _x) in s.edges if a == b]) != 1:
                continue
            a = next(x for (y, x) in s.edges if y == b)
            on = {id(c) for c in j.args["on"].find_all(exp.Column)}
            uses = [c for c in sr._own(s.sel, exp.Column) if s.home(c) == b and id(c) not in on]
            counted = any(isinstance(g, exp.Count) and {s.home(c) for c in g.find_all(exp.Column)} == {a} for g in sr._own_aggs(s.sel))
            if counted and b in s.spread(a) and uses and all((g := c.find_ancestor(exp.AggFunc)) is not None and not sr._windowed(g) for c in uses):
                j.set("side", "LEFT")
                j.set("kind", None)
                done.append(f"`{s.names[b]}`가 없는 `{s.names[a]}`도 횟수에 들어가게 했어요.")
                return True
    return False


def _not_in(tree, done: list) -> bool:
    for n in tree.find_all(exp.Not):
        sub = n.this.args.get("query") if isinstance(n.this, exp.In) else None
        sel = sub.unnest() if sub is not None else None
        if not isinstance(sel, exp.Select) or len(sel.expressions) != 1 or not isinstance(col := sel.expressions[0].unalias(), exp.Column) or col.name.lower() == "id":
            continue
        if sel.args.get("where") and any(isinstance(x.this, exp.Is) and x.this.this == col for x in sel.args["where"].find_all(exp.Not)):
            continue
        sel.where(exp.not_(exp.Is(this=col.copy(), expression=exp.null())), copy=False)
        done.append("안쪽에 빈 값이 하나 있어도 결과가 텅 비지 않게 했어요.")
        return True
    return False


def _first_sum(tree, ddl: str, done: list) -> bool:
    """합계를 불리는 표를, 이어 붙이기 전에 한 줄로 묶는다: JOIN b ON b.k = a.j → JOIN (SELECT k, SUM(x) … GROUP BY k) b."""
    for s in _selects(tree, ddl):
        for agg in sr._own_aggs(s.sel):
            if not isinstance(agg, (exp.Sum, exp.Avg)) or isinstance(agg.this, exp.Distinct):
                continue
            refs = {s.home(c) for c in agg.find_all(exp.Column)}
            if len(refs) != 1 or "" in refs:
                continue
            for b in s.spread(next(iter(refs))):
                if b not in refs and _fold(s, b):
                    done.append(f"`{s.names[b]}`가 여러 건이어도 합계가 불어나지 않게, 먼저 한 줄로 묶은 뒤 이었어요.")
                    return True
    return False


def _fold(s, b: str) -> bool:
    join = next((j for j in s.joins if j.this.alias_or_name.lower() == b), None)
    links = [(a, c) for (a, x), (_ca, c) in s.edges.items() if x == b]
    if join is None or not s.base(b) or len(links) != 1 or join.args.get("using") or (join.side or "").upper() not in ("", "LEFT"):
        return False
    keys = sorted(links[0][1])
    on = {id(c) for c in join.args["on"].find_all(exp.Column)} if join.args.get("on") else set()
    if not on:
        return False
    inner, moved, wheres = {}, [], []
    for c in sr._conj(s.where):                       # b에만 걸린 조건은 안으로 옮긴다
        homes = {s.home(x) for x in c.find_all(exp.Column)}
        if homes == {b} and not c.find(exp.Query):
            wheres.append(c)
        elif b in homes:
            return False
    outside = {id(x) for w in wheres for x in w.find_all(exp.Column)} | on
    for c in sr._own(s.sel, exp.Column):
        if s.home(c) != b or id(c) in outside:
            continue
        agg = c.find_ancestor(exp.AggFunc)
        if agg is None or sr._windowed(agg) or not isinstance(agg, (exp.Sum, exp.Count, exp.Min, exp.Max)) or {s.home(x) for x in agg.find_all(exp.Column)} != {b}:
            return False
        if isinstance(agg.this, exp.Distinct) and [x.name.lower() for x in agg.this.expressions] != [s.key(b).lower()]:
            return False
        moved.append(agg)
    if wheres and (join.side or "").upper() == "LEFT":
        return False
    names = {}
    for agg in {id(a): a for a in moved}.values():
        text = agg.sql()
        if text not in names:
            names[text] = f"{b}_{type(agg).__name__.lower()}{len(names) + 1}"
            inner[names[text]] = agg.copy()
        col = exp.column(names[text], table=b)
        outer = exp.Coalesce(this=exp.Sum(this=col), expressions=[exp.Literal.number(0)]) if isinstance(agg, exp.Count) else type(agg)(this=col)
        agg.replace(outer)
    strip = lambda n: n.transform(lambda x: exp.column(x.name) if isinstance(x, exp.Column) else x)
    sub = exp.select(*(exp.column(k) for k in keys), *(exp.alias_(strip(a), n) for n, a in inner.items())).from_(exp.to_table(s.names[b])).group_by(*(exp.column(k) for k in keys))
    for w in wheres:
        sub = sub.where(strip(w.copy()))
    if wheres:
        rest = [c.copy() for c in sr._conj(s.where) if not any(c is w for w in wheres)]
        s.sel.set("where", exp.Where(this=exp.and_(*rest)) if rest else None)
    join.set("this", sub.subquery(b))
    return True


# ── 있는 칸만 썼나, 돌아가나 ─────────────────────────────────

def unknown(sql: str, ddl: str) -> str:
    """없는 표나 칸을 썼으면 그 말. 표 정의가 없으면 확인하지 않는다."""
    tables = sr._schema(ddl)
    trees, dialect = sr.parse(sql)
    if not tables or not trees:
        return ""
    ctes = {c.alias.lower() for c in trees[0].find_all(exp.CTE)}
    for t in trees[0].find_all(exp.Table):
        if isinstance(t.this, exp.Identifier) and t.name.lower() not in tables and t.name.lower() not in ctes:
            return f"`{t.name}`이라는 표는 없어요"
    try:
        qualify(trees[0].copy(), dialect=dialect, schema={t["name"].lower(): {c["name"].lower(): "text" for c in t["columns"]} for t in tables.values()}, validate_qualify_columns=True, quote_identifiers=False, identify=False)
    except (SqlglotError, ValueError, KeyError) as e:
        m = re.search(r"Column '?\"?([^'\"]+?)'?\"? (?:could not be resolved|.*ambiguous)|(?:Unknown column|Unknown table): '?\"?([\w.]+)", str(e))
        return f"`{(m.group(1) or m.group(2)).strip()}` 칸이 표에 없거나 어느 표 것인지 알 수 없어요" if m else ""
    return ""


ROWS = 40


def _fake(ddl: str, span) -> list[tuple[str, list[str], list[tuple]]]:
    """표마다 작은 가짜 자료. 달린 것이 없는 것·여러 건인 것, 월말 낮, 같은 이름, 빈 값이 섞이게."""
    e = erd.parse_ddl(ddl)
    plan_db = sql_plan.read(ddl)
    fk = plan_db.links if plan_db else {(r["from"], r["column"]): r["to"] for r in e["relations"]}
    start = span[1] if span else now().replace(day=1) - dt.timedelta(days=92)      # 월별·전월 대비도 모양이 보이게 여러 달
    days = max((span[2] - span[1]).days, 1) if span else 120
    out = []
    for t in e["tables"]:
        rows = []
        for i in range(1, ROWS + 1):
            row = []
            for k, c in enumerate(t["columns"]):
                n, ty = c["name"].lower(), (c.get("type") or "").upper()
                when = start + dt.timedelta(days=(i * 7) % days if i % 6 else days - 1 if i % 12 else -3)
                if (t["name"], c["name"]) in fk:
                    row.append(1 + (i * i + i * (3 + 2 * k)) % (ROWS // 2) if i % 5 else 1 + (i // 5 + k) % 4)
                elif c.get("pk"):
                    row.append(i)
                elif re.match(r"TIMESTAMP|DATETIME", ty) or re.search(r"_at$|_time$", n):
                    row.append(None if re.search(r"^(?:end|return|cancel|delet|deliver|finish)", n) and i % 3 == 0 else f"{when} 09:30:00")
                elif ty.startswith("DATE") or n.endswith("date"):
                    row.append(str(when))
                elif re.match(r"CHAR\(1\)", ty):
                    row.append("YN"[i % 2])
                elif re.match(r"(?:BIG|SMALL|TINY)?INT|DEC|NUM|FLOAT|DOUBLE|REAL|SERIAL|BIGSERIAL", ty):
                    row.append((i * 37) % 9 * 1000 + 500)
                elif ty.startswith("BOOL"):
                    row.append(i % 2)
                elif re.search(r"name$|이름", n):
                    row.append(f"{t['name']}{(i - 1) % (ROWS - 2) + 1}")
                else:
                    row.append(f"{n}{i % 4}")
            rows.append(tuple(row))
        first = {c["name"].lower(): i for i, c in reversed(list(enumerate(t["columns"])))}      # 같은 칸을 두 번 적은 표
        keep = sorted(first.values())
        out.append((t["name"], [t["columns"][i]["name"] for i in keep], [tuple(r[i] for i in keep) for r in rows]))
    return out


def _trunc(unit, v):
    """SQLite에 없는 DATE_TRUNC"""
    if v is None:
        return None
    d = dt.date.fromisoformat(str(v)[:10])
    u = str(unit).lower()
    d = {"month": d.replace(day=1), "year": d.replace(month=1, day=1), "quarter": d.replace(month=(d.month - 1) // 3 * 3 + 1, day=1), "week": d - dt.timedelta(days=d.weekday())}.get(u, d)
    return f"{d} {str(v)[11:13] or '00'}:00:00" if u == "hour" else str(d)


def _part(unit, v):
    """SQLite에 없는 EXTRACT"""
    if v is None:
        return None
    d, u = dt.date.fromisoformat(str(v)[:10]), str(unit).lower()
    return {"dow": (d.weekday() + 1) % 7, "isodow": d.isoweekday(), "hour": int(str(v)[11:13] or 0), "month": d.month, "year": d.year, "day": d.day, "quarter": (d.month - 1) // 3 + 1, "week": d.isocalendar()[1]}.get(u)


def _for_sqlite(tree):
    def swap(n):
        if isinstance(n, (exp.TimestampTrunc, exp.DateTrunc)):
            return exp.Anonymous(this="py_trunc", expressions=[exp.Literal.string(n.text("unit") or str(n.args.get("unit"))), n.this])
        if isinstance(n, exp.Extract):
            return exp.Anonymous(this="py_part", expressions=[exp.Literal.string(n.this.name), n.expression])
        return n
    return tree.copy().transform(swap)


def _db(ddl: str, span) -> sqlite3.Connection:
    db = sqlite3.connect(":memory:")
    db.create_function("py_trunc", 2, _trunc, deterministic=True)
    db.create_function("py_part", 2, _part, deterministic=True)
    q = lambda n: '"' + n.replace('"', "") + '"'
    for name, cols, rows in _fake(ddl, span):
        db.execute(f"CREATE TABLE {q(name)} ({', '.join(q(c) for c in dict.fromkeys(cols))})")
        db.executemany(f"INSERT INTO {q(name)} VALUES ({', '.join('?' * len(cols))})", rows)
    # 여기부터는 읽기만. 파일을 열거나 메모리를 채우는 길은 막는다
    ok = {sqlite3.SQLITE_SELECT, sqlite3.SQLITE_READ, sqlite3.SQLITE_FUNCTION, sqlite3.SQLITE_RECURSIVE}
    db.set_authorizer(lambda action, *_: sqlite3.SQLITE_OK if action in ok else sqlite3.SQLITE_DENY)
    db.setlimit(sqlite3.SQLITE_LIMIT_LENGTH, 1_000_000)
    left = [300]

    def tick():
        left[0] -= 1
        return left[0] < 0
    db.set_progress_handler(tick, 10_000)
    return db


def run(sql: str, ddl: str, span=None) -> dict:
    """가짜 자료에서 돌려 본 결과 {ok, columns, rows, error}. ok=None은 여기서 못 돌려 본 것(문법이 다른 함수 등)."""
    trees, dialect = sr.parse(sql)
    if not ddl or len(trees) != 1 or not isinstance(trees[0], exp.Query):
        return {"ok": None}
    try:
        db = _db(ddl, span)
        try:
            cur = db.execute(_for_sqlite(trees[0]).sql(dialect="sqlite"))
            rows = cur.fetchmany(200)
            return {"ok": True, "columns": [d[0] for d in cur.description], "rows": rows}
        finally:
            db.close()
    except sqlite3.Error as e:
        real = re.search(r"no such column|no such table|ambiguous column|misuse of aggregate|do not have the same number", str(e))
        return {"ok": False if real else None, "error": str(e)[:200]}
    except (SqlglotError, ValueError, OverflowError):
        return {"ok": None}


# ── 부탁과 맞나 ───────────────────────────────────────────────

def gaps(query: str, sql: str, ddl: str, span) -> list[str]:
    """부탁한 말과 SQL이 어긋난 곳 (확실한 것만)."""
    trees, _ = sr.parse(sql)
    if not trees:
        return ["SQL로 읽히지 않아요. SELECT 문 하나만 쓰세요"]
    tree, out = trees[0], []
    if not isinstance(tree, exp.Query):
        return ["자료를 바꾸지 않는 SELECT 문이어야 해요"]
    if (bad := unknown(sql, ddl)):
        out.append(bad)
    dates = {l.this[:10] for l in tree.find_all(exp.Literal) if l.is_string and re.match(r"\d{4}-\d{2}-\d{2}", l.this)}
    if span and not {str(span[1]), str(span[2])} <= dates:
        out.append(f"기간이 달라요. {span[0]}은 `칸 >= '{span[1]}' AND 칸 < '{span[2]}'`예요")
    if (m := re.search(r"(?:상위|top|많은|높은|큰)\s*(?:순\S*\s*)?(\d{1,3})\s*(?:명|개|건|곳|위)?|(\d{1,3})\s*(?:위까지|등까지)", query, re.I)) and (n := m.group(1) or m.group(2)):
        if not any(l.this == n for l in tree.find_all(exp.Literal)):
            out.append(f"{n}개만 뽑는 조건(ORDER BY … DESC LIMIT {n})이 없어요")
    if re.search(r"\S(?:별|마다)(?:로)?\s", sql_plan._head(query)) and not tree.find(exp.Group, exp.Window):
        out.append("'~별'로 나누라고 했는데 나누지 않았어요. GROUP BY가 필요해요")
    if _all(query) and not any((j.side or "").upper() in ("LEFT", "RIGHT", "FULL") for j in tree.find_all(exp.Join)) and tree.find(exp.Join):
        out.append("하나도 없는 쪽도 나와야 하니 LEFT JOIN을 쓰고, 기간 같은 조건은 ON에 넣으세요")
    return out


def _all(query: str) -> bool:
    return bool(re.search(r"없는\s*\S+\s*(?:도|까지)|0(?:건|회|번|명)?\s*(?:인|으로|도)|모든\s*\S+(?:의|별|마다)?|빠짐없이", query))


def _left_out(tree, ddl: str, query: str) -> str:
    """그냥 JOIN이라 짝이 없는 쪽이 빠진다는 것을 알려 줄 말."""
    if not re.search(r"별|마다", query) or not isinstance(tree, exp.Select):
        return ""
    s = _selects(tree, ddl)[-1] if tree.args.get("with_") or tree.args.get("with") else sr._Select(tree, sr._schema(ddl), {})
    group = tree.args.get("group")
    homes = {s.home(k) for k in group.expressions if isinstance(k, exp.Column)} if group else set()
    if len(homes) != 1 or "" in homes or not (h := next(iter(homes))) or not s.base(h) or not s.joins or any(j.side for j in s.joins):
        return ""
    other = next((a for (x, a), _ in s.edges.items() if x == h), "")
    return f"{f'`{s.names[other]}`가' if other else '이어진 자료가'} 하나도 없는 `{s.names[h]}`는 결과에 안 나와요. 0으로라도 보고 싶으면 “없는 것도 0으로”라고 말해 주세요." if other else ""


def _mixed_states(tree, ddl: str) -> str:
    """금액을 더하는 표에 상태 칸이 있는데 거르지 않았으면, 실패·취소한 것까지 더해진다."""
    tables = sr._schema(ddl)
    for s in _selects(tree, ddl):
        for agg in sr._own_aggs(s.sel):
            homes = {s.home(c) for c in agg.find_all(exp.Column)} if isinstance(agg, exp.Sum) else set()
            t = s.table(next(iter(homes))) if len(homes) == 1 and "" not in homes else None
            col = next((c for c in t["columns"] if re.search(r"^(?:status|state)$|_status$", erd.snake(c["name"]))), None) if t else None
            if col and tables and not any(x.name.lower() == col["name"].lower() and s.home(x) in homes for x in tree.find_all(exp.Column)):
                values = " / ".join(re.findall(r"\b[A-Z][A-Z_]{2,}\b", col.get("note", "")))[:80]
                return f"`{t['name']}`에는 `{col['name']}` 칸이 있어요{f' ({values})' if values else ''}. 실패하거나 취소한 것까지 더해지면 안 되면 조건을 말해 주세요. (예: “승인된 것만”)"
    return ""


# ── 이어 붙이기 ───────────────────────────────────────────────

def _judge(query: str, sql: str, ddl: str, span) -> dict:
    sql = sql_label.quote(sql, ddl)
    fixed, done = repair(sql, ddl)
    out = run(fixed, ddl, span)
    if done and out["ok"] is False and run(sql, ddl, span)["ok"]:      # 고치다 깨뜨렸으면 되돌린다
        fixed, done, out = sql, [], run(sql, ddl, span)
    found, guessed = sr._look(fixed, ddl) if sr.parse(fixed)[0] else ([], False)
    wrong = gaps(query, fixed, ddl, span)
    if out["ok"] is False and not wrong:
        wrong.append(f"돌려 보니 오류가 나요: {out['error']}")
    danger = [f for f in found if f.level == "위험"]
    return {"sql": fixed, "done": done, "run": out, "found": found, "wrong": wrong, "guessed": guessed, "score": (len(wrong), len(danger), sum(f.level == "주의" for f in found))}


def _guess(query: str, fill) -> str:
    """표를 안 알려 줬을 때, 필요한 표를 짐작해 적은 것. 답에 짐작이라고 밝힌다."""
    try:
        made = json.loads(fill(_GUESS, f"[부탁] {query}", _GUESS_FORM))["표"]
        spec = {t["이름"]: list(dict.fromkeys(["id", *t["칸"]])) for t in made}
    except (ValueError, TypeError, KeyError):
        return ""
    if not all(re.fullmatch(r"[a-z][a-z_]*", n) for t, cols in spec.items() for n in (t, *cols)):
        return ""
    return ddl_of(", ".join(f"{t}({', '.join(cols)})" for t, cols in spec.items()))


def _planned(query: str, ddl: str, span, fill) -> dict | None:
    """모델이 고른 빈칸으로 코드가 조립한 것. 안 되면 None."""
    db = sql_plan.read(ddl) if ddl else None
    if fill is None or db is None:
        return None
    query = sql_label.join(query, db)
    db, kind = sql_plan.focus(query, db), sql_plan.intent(query)
    sql, skip = None, ""
    for _ in range(2):
        try:
            plan = json.loads(fill(*sql_plan.prompt(query, db, kind, span), sql_plan.schema(db, kind, query, skip)))
        except (ValueError, TypeError):
            return None
        sql = sql_plan.build(query, db, kind, plan, span)
        skip = plan.get("무엇별", "")
        if sql or kind != "aggregate" or skip not in db.cols:       # 리뷰의 별점을 리뷰별로 평균 내는 식이면 그 표를 빼고 한 번 더
            break
    if not sql:
        return None
    got = _judge(query, sql, ddl, span)
    return {**got, "plan": plan, "reading": sql_plan.reading(query, kind, plan)} if got["score"][:2] == (0, 0) and got["run"]["ok"] is not False else None


def _asked(query: str, ddl: str, span, fill, today=None) -> dict | None:
    """질문의 모양을 코드가 읽어 조립한 것 (sql_ask.py). 다 못 읽었으면 None."""
    db = sql_plan.read(ddl) if ddl else None
    joined = sql_label.join(query, db) if db else query
    pair = sql_shapes.two_periods(joined, today or now())
    made = sql_ask.build(joined, db, span, fill, pair) if db else None
    if not made:
        return None
    got = _judge(query, made.sql, ddl, span)
    if got["run"]["ok"] is False or not sr.parse(made.sql)[0]:
        return None
    return {**got, "sql": sql_label.quote(made.sql, ddl), "done": [], "wrong": [], "reading": made.reading, "told": made.notes, "how": "모양", "unmet": made.left}


def write(query: str, ask: Callable[[str, str], str], earlier: str = "", today: dt.date | None = None, fill: Callable[[str, str, dict], str] | None = None) -> dict:
    """{sql, answer, tries, …}. ask(system, user) → 모델의 글. fill(system, user, JSON 스키마) → 빈칸을 채운 JSON."""
    ddl, span = ddl_of(query, earlier), period(query, today or now())
    guess = "" if ddl or fill is None else _guess(query, fill)
    if done := _asked(query, ddl or guess, span, fill, today):
        return {**done, "tries": 0, "answer": answer(query, done, ddl, None if sql_shapes.two_periods(query, today or now()) else span, guess)}
    if done := _planned(query, ddl or guess, span, fill):
        done |= {"how": "빈칸", "unmet": sql_ask.unmet(query, done["sql"])}
        return {**done, "tries": 0, "answer": answer(query, done, ddl, span, guess)}
    best = _judge(query, extract(ask(*prompt(query, ddl, span))), ddl, span)
    tries = 1
    if best["score"][:2] > (0, 0):
        problems = best["wrong"] + [f"{f.what} → {f.fix}" for f in best["found"] if f.level == "위험"]
        again = _judge(query, extract(ask(*prompt(query, ddl, span, problems, best["sql"]))), ddl, span)
        tries = 2
        if again["score"] < best["score"]:
            best = again
    best |= {"how": "통째", "unmet": sql_ask.unmet(query, best["sql"])}
    return {**best, "tries": tries, "answer": answer(query, best, ddl, span)}


def _table(out: dict) -> list[str]:
    cell = lambda v: "(빈 값)" if v is None else f"{v:,.10g}" if isinstance(v, float) else str(v).replace("|", "/")[:30]
    return ["| " + " | ".join(out["columns"]) + " |", "|" + "---|" * len(out["columns"]), *("| " + " | ".join(cell(v) for v in r) + " |" for r in out["rows"][:3])]


def answer(query: str, best: dict, ddl: str, span, guess: str = "") -> str:
    if not sr.parse(best["sql"])[0]:
        return "SQL을 제대로 쓰지 못했어요. 어떤 표에서 무엇을 뽑을지 `users(id, name)`처럼 표와 칸을 함께 적어 주시면 다시 해 볼게요."
    lines: list[str] = []                         # 주의는 SQL보다 먼저 (복사하기 전에 보이게)
    if best.get("unmet") and not best["wrong"]:
        lines += [f"**이 SQL은 부탁을 다 담지 못했어요.** {', '.join(f'“{x}”' for x in best['unmet'])}을(를) 반영하지 못했으니 그대로 쓰지 마세요. 나눠서 물어보시면 더 잘 써요.", ""]
    elif best.get("how") == "빈칸" and re.search(r"별|마다|평균|비율|상위|가장|합계|매출", query.split("\n")[0]) and not best["wrong"]:
        lines += ["**한 번 확인해 주세요.** 질문을 다 이해했는지 확신이 없어요. 아래 “이렇게 읽었어요”가 뜻하신 것과 같은지 봐 주세요.", ""]
    elif best.get("how") == "통째" and not best["wrong"]:
        lines += ["**꼭 확인하고 쓰세요.** 익숙한 모양의 질문이 아니라서 작은 AI가 통째로 쓴 SQL이에요. 결과가 틀릴 수 있어요.", ""]
    lines += [f"```sql\n{best['sql'].rstrip(';')};\n```", ""]
    if best["wrong"]:
        lines += ["⚠️ **그대로 쓰면 안 돼요.** 두 번 써 봤지만 이 문제를 고치지 못했어요.".replace("⚠️ ", ""), "", *(f"- {w}" for w in best["wrong"]), ""]
    if best["done"]:
        lines += ["**처음 쓴 것에서 고친 것**", "", *(f"- {d}" for d in best["done"]), ""]
    danger = [f for f in best["found"] if f.level in ("위험", "주의")]
    if danger:
        lines += ["**조심할 것**", "", *(f"- {sr._ICON[f.level]} {f.what} {f.when}" for f in danger[:3]), ""]
    out = best["run"]
    if out["ok"] and out["rows"]:
        lines += [f"**돌려 본 결과** — 지어낸 작은 자료로 돌려서 {len(out['rows'])}줄이 나왔어요. 모양만 보세요.", "", *_table(out), ""]
    elif out["ok"]:
        lines += ["지어낸 작은 자료로 돌려 봤는데 오류는 없지만 한 줄도 안 나왔어요. 조건의 값(상태 이름 등)이 실제 자료와 같은지 확인해 주세요.", ""]
    elif ddl and not best["wrong"]:
        lines += ["이 SQL은 여기서 돌려 보지 못했어요. 실제 DB에서 한 번 확인해 주세요.", ""]
    notes = []
    tree = sr.parse(best["sql"])[0][0]
    for word in (best.get("plan") or {}).get("못넣음", []):
        notes.append(f"**“{word}” 조건은 넣지 못했어요.** 상태 칸에 어떤 값이 들어가는지 몰라서예요. `WHERE 상태칸 = '값'`을 더해 주세요.")
    notes += best.get("told", [])
    if best.get("reading"):
        notes.append(f"이렇게 읽었어요: {best['reading']}. 다르면 말해 주세요.")
    if span:
        notes.append(f"{span[0]}은 {span[1]}부터 {span[2] - dt.timedelta(days=1)}까지로 봤어요.")
    if mixed := _mixed_states(tree, ddl or guess):
        notes.append(mixed)
    if left := _left_out(tree, ddl or guess, query):
        notes.append(left)
    if guess:
        shape = ", ".join(f"`{t['name']}({', '.join(c['name'] for c in t['columns'])})`" for t in sr._schema(guess).values())
        notes.insert(0, f"표를 알려 주지 않으셔서 이런 표라고 짐작하고 썼어요: {shape}. 실제 표를 이렇게 적어 주시면 맞춰 다시 쓸게요.")
    elif not ddl:
        names = list(dict.fromkeys(t.name for t in tree.find_all(exp.Table)))
        notes.append(f"표를 알려 주지 않으셔서 {', '.join(f'`{n}`' for n in names[:4])}와 칸 이름은 짐작이에요. `CREATE TABLE`이나 `users(id, name)`처럼 적어 주시면 맞춰 쓰고, 돌려 보기까지 할게요.")
    if notes:
        lines += ["**확인해 주세요**", "", *(f"- {n}" for n in notes)]
    return "\n".join(lines).strip()
