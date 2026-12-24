"""SQL 봐주기 — 틀린 답이 나오거나, 느려지거나, 자료를 망가뜨리는 문장을 짚어 준다 (모델 없음, 순수 함수, 테스트 있음).

SQL은 sqlglot이 읽고, 여기서는 읽은 나무만 본다. CREATE TABLE이 함께 있으면(또는 앞 대화에 있으면) 기본 키·타입을 그대로 쓰고,
없으면 이름(`id`, `order_id`)으로 짐작한 뒤 짐작했다고 밝힌다. 확실하지 않은 것은 말하지 않는다.
"""
from __future__ import annotations

import datetime as dt
import re
from typing import NamedTuple

import sqlglot
from sqlglot import exp

from ai_core import erd
from ai_core.erd_review import _TEXTY, _ICON, LEVELS, _unique_sets

SHOW = 4
MAX_LEN = 20000

_START = re.compile(r"\b(?:WITH\s+(?:RECURSIVE\s+)?[\w가-힣\"`]+\s*(?:\([^)]*\)\s*)?AS\s*(?:NOT\s+MATERIALIZED\s*|MATERIALIZED\s*)?\(|SELECT\s|INSERT\s+(?:INTO|OVERWRITE)\s|UPDATE\s+[^\s;]+(?:\s+(?:AS\s+)?\w+)?\s+SET\s|DELETE\s+FROM\s|MERGE\s+INTO\s|CREATE\s+(?:TEMP(?:ORARY)?\s+)?TABLE\b)", re.I)
_WORK = re.compile(r"\bSELECT\s[\s\S]*?\bFROM\b|\bUPDATE\s+[^\s;]+(?:\s+(?:AS\s+)?\w+)?\s+SET\b|\bDELETE\s+FROM\b|\bINSERT\s+(?:INTO|OVERWRITE)\b|\bMERGE\s+INTO\b", re.I)
_ASK = re.compile(r"봐\s*줘|봐\s*줄|봐\s*주|검토|리뷰|느려|느린|느리|오래\s*걸|빠르게|최적화|튜닝|개선|문제|괜찮|어때|맞아|맞나|맞게|맞을까|틀린|틀렸|이상|두\s*배|중복|안\s*맞|왜")
_NOT = re.compile(r"오류|에러|error|exception|안\s*돼|안\s*되|설명해|무슨\s*뜻|바꿔\s*줘|변환|만들어|짜\s*줘|작성|추가해|번역", re.I)
_DRAW = re.compile(r"\bERD\b|이알디|관계도|그려|다이어그램", re.I)
_CODE = re.compile(r"\b(?:def|class|import|public|private|const|let|function|return)\s+\w|=>|\bString\s+\w+\s*=", re.M)


class Finding(NamedTuple):
    level: str
    where: str     # 문제가 되는 SQL 조각
    what: str
    when: str
    fix: str
    why: str


# ── 말에서 SQL 꺼내기 ─────────────────────────────────────────

def split(query: str) -> tuple[str, str]:
    """(SQL, 그 앞뒤의 말). SQL이 없으면 ("", 말)."""
    q = query or ""
    if fences := re.findall(r"```[ \t]*\w*[ \t]*\n?([\s\S]*?)```", q):
        body = ";\n".join(f.strip().rstrip(";") for f in fences if _START.search(f))
        if body:
            return body, re.sub(r"```[\s\S]*?```", " ", q)
    m = _START.search(q)
    if not m:
        return "", q
    head, body = q[:m.start()], q[m.start():]
    cut = _talk_at(body)
    return body[:cut].strip(), f"{head} {body[cut:]}"


def _talk_at(body: str) -> int:
    """SQL 뒤에 붙은 말("… 이거 왜 느려?")이 시작하는 곳. 따옴표·주석 안과 `AS 합계` 같은 이름은 말이 아니다."""
    masked = re.sub(r"'(?:[^']|'')*'|\"[^\"]*\"|`[^`]*`|--[^\n]*|/\*[\s\S]*?\*/", lambda m: "x" * len(m.group()), body)
    for m in re.finditer(r"(?:(?<=[\s;])|^)[가-힣]", masked):
        rest = masked[m.start():]
        if re.search(r"\b(?:AS|FROM|JOIN|BY|SELECT|WHERE|ON|AND|OR)\s*$|[,.(=]\s*$", masked[:m.start()], re.I):
            continue
        if _START.search(rest) or re.search(r"[(),=]|\b(?:FROM|WHERE|JOIN|GROUP|ORDER|AS)\b", rest, re.I):
            continue
        if _ASK.search(rest) or _NOT.search(rest) or re.search(r"[?줘요]\s*$", rest):
            return m.start()
    return len(body)


def is_sql(query: str) -> bool:
    """SQL을 붙여 넣고 봐 달라는 말인가. 설명·변환·오류 고치기는 코딩 담당이 한다."""
    q = query or ""
    if len(q) > MAX_LEN or not _WORK.search(q):
        return False
    sql, said = split(q)
    if not sql or not _WORK.search(sql) or _CODE.search(said) or _DRAW.search(said):
        return False
    if re.search(r"\b(?!sql|query)[a-z]+\s*$", q[:max(q.find(sql[:20]), 0)].rsplit('```', 1)[0], re.I):
        return False                                    # 영어 문장 속의 select·update
    if _NOT.search(said) or (said.strip(" \n;`:.") and not _ASK.search(said)):
        return False
    return bool(_work(parse(sql)[0]))


# ── 읽기 ──────────────────────────────────────────────────────

def _dialects(sql: str) -> list[str | None]:
    hints = ((r"MergeTree|\bto(?:Date|StartOf\w+|YYYYMM)\s*\(|\bFINAL\b|\buniq(?:Exact)?\s*\(", "clickhouse"),
             (r"\bNVL\s*\(|\bROWNUM\b|\bSYSDATE\b|\bSYSTIMESTAMP\b|\bVARCHAR2\b|\(\+\)", "oracle"),
             (r"`|\bDATE_SUB\s*\(|\bDATE_FORMAT\s*\(|\bIFNULL\s*\(|AUTO_INCREMENT|LIMIT\s+\d+\s*,\s*\d+", "mysql"),
             (r"::|\bILIKE\b|\bDISTINCT\s+ON\b|\bRETURNING\b|\bdate_trunc\s*\(|SERIAL\b|\bON\s+CONFLICT\b", "postgres"))
    first = [d for pat, d in hints if re.search(pat, sql, re.I)]
    return [*first, *(d for d in (None, "postgres", "mysql", "oracle", "clickhouse") if d not in first)]


def _plain(sql: str) -> str:
    """코드에서 옮겨 온 자리 표시를 SQL이 읽을 수 있는 `:p`로."""
    sql = re.sub(r"'\{\{[^}']*\}\}'|'[#$]?\{[^}']*\}'|\{\{[^}]*\}\}|[#$]\{[^}]*\}", ":p", sql)
    sql = re.sub(r"'[^'\n]*'", lambda m: re.sub(r"\{\w+\}", "x", m.group()), sql)      # 글자 안에 끼운 것은 글자로 둔다
    return re.sub(r"(?<![\w'%])%(?:\(\w+\)|\d+\$)?[sd]\b|(?<!\{)\{\w+\}|(?<![:\w]):\d+\b", ":p", re.sub(r"((?:FROM|JOIN|INTO|UPDATE|TABLE)\s+(?:\w+\.)?)[$]?\{\w+\}", r"\1p", sql, flags=re.I))


def parse(sql: str) -> tuple[list[exp.Expression], str | None]:
    text = _plain(sql)
    for d in _dialects(sql):
        try:
            trees = [t for t in sqlglot.parse(text, read=d) if t is not None]
        except Exception:  # noqa: BLE001 — 못 읽으면 다음 방언으로
            continue
        if trees and not any(isinstance(t, (exp.Command, exp.Column, exp.Alias)) for t in trees):
            return trees, d
    return [], None


def _work(trees: list[exp.Expression]) -> list[exp.Expression]:
    return [t for t in trees if isinstance(t, (exp.Query, exp.Insert, exp.Update, exp.Delete, exp.Merge)) or (isinstance(t, exp.Create) and isinstance(t.expression, exp.Query))]


def _schema(*texts: str) -> dict[str, dict]:
    """붙여 넣은 CREATE TABLE에서 이름 → 테이블. 뒤에 나온 것이 이긴다."""
    out: dict[str, dict] = {}
    for text in texts:
        if erd.has_ddl(text):
            try:
                out.update({t["name"].lower(): t for t in erd.parse_ddl(text)["tables"]})
            except Exception:  # noqa: BLE001
                continue
    return out


# ── 한 SELECT 안의 테이블과 관계 ──────────────────────────────

def _conj(node: exp.Expression | None) -> list[exp.Expression]:
    """AND로 이어진 조건들."""
    if node is None:
        return []
    node = node.unnest() if isinstance(node, exp.Paren) else node
    return _conj(node.this) + _conj(node.expression) if isinstance(node, exp.And) else [node]


def _own(node: exp.Expression, kind) -> list:
    """안쪽 SELECT로는 내려가지 않고 찾는다."""
    return [n for n in node.walk(prune=lambda n: isinstance(n, exp.Query) and n is not node) if isinstance(n, kind)]


def _alias_root(name: str) -> str:
    return erd._singular(name.lower())


class _Select:
    """SELECT 하나: 테이블(별칭), 어느 칸이 하나뿐인지, 무엇끼리 이어졌는지."""

    def __init__(self, sel: exp.Select, tables: dict[str, dict], ctes: dict[str, exp.Expression]):
        self.sel, self.tables = sel, tables
        self.guessed = False
        self.sources: dict[str, exp.Expression] = {}
        self.names: dict[str, str] = {}
        self.where = sel.args["where"].this if sel.args.get("where") else None
        self.joins = sel.args.get("joins") or []
        start = sel.args.get("from_") or sel.args.get("from")
        for src in [start.this if start else None, *(j.this for j in self.joins)]:
            if src is None:
                continue
            alias = (src.alias_or_name or f"?{len(self.sources)}").lower()
            inner = src.this if isinstance(src, exp.Subquery) else ctes.get(src.name.lower()) if isinstance(src, exp.Table) else src
            self.sources[alias] = inner if inner is not None else src
            self.names[alias] = src.name if isinstance(src, exp.Table) else alias
        self.edges: dict[tuple[str, str], tuple[set[str], set[str]]] = {}
        for c in [c for j in self.joins for c in _conj(j.args.get("on"))] + _conj(self.where):
            if isinstance(c, exp.EQ) and isinstance(c.this, exp.Column) and isinstance(c.expression, exp.Column):
                self._link(self.home(c.this), c.this.name.lower(), self.home(c.expression), c.expression.name.lower())
        seen = [next(iter(self.sources), "")]
        for j in self.joins:
            alias = j.this.alias_or_name.lower()
            for u in j.args.get("using") or []:
                self._link(seen[0], u.name.lower(), alias, u.name.lower())
            seen.append(alias)

    def _link(self, a, ca, b, cb):
        if a and b and a != b:
            for x, cx, y, cy in ((a, ca, b, cb), (b, cb, a, ca)):
                left, right = self.edges.setdefault((x, y), (set(), set()))
                left.add(cx)
                right.add(cy)

    def base(self, alias: str) -> bool:
        src = self.sources.get(alias)
        return isinstance(src, exp.Table) and isinstance(src.this, exp.Identifier)      # read_parquet(…) 같은 함수는 아니다

    def table(self, alias: str) -> dict | None:
        return self.tables.get(self.names.get(alias, "").lower()) if self.base(alias) else None

    def home(self, col: exp.Column) -> str:
        """이 칸이 어느 테이블 것인가. 모르면 빈 글자."""
        if col.table:
            return col.table.lower() if col.table.lower() in self.sources else ""
        if len(self.sources) == 1:
            return next(iter(self.sources))
        have = [a for a in self.sources if (t := self.table(a)) and any(c["name"].lower() == col.name.lower() for c in t["columns"])]
        return have[0] if len(have) == 1 and all(self.table(a) for a in self.sources) else ""

    def column(self, col: exp.Column) -> dict | None:
        t = self.table(self.home(col))
        return next((c for c in t["columns"] if c["name"].lower() == col.name.lower()), None) if t else None

    def unique(self, alias: str, cols: set[str]) -> bool | None:
        """이 칸들이 정해지면 한 행인가. 모르면 None."""
        src = self.sources.get(alias)
        if self.base(alias):
            if t := self.table(alias):
                return any(s <= cols for s in _unique_sets(t))
            self.guessed = True
            root = _alias_root(self.names[alias])
            if cols & {"id", f"{root}_id", f"{root}id"}:
                return True
            return False if any(c.endswith("_id") for c in cols) else None
        if isinstance(src, exp.Select):
            if group := src.args.get("group"):
                keys = _group_names(src, group)
                return keys <= cols if keys else None
            if _own_aggs(src):
                return True
        return None

    def key(self, alias: str) -> str:
        """짝이 있을 때만 채워지는 칸: 기본 키, 모르면 이은 칸, 그것도 모르면 id."""
        if t := self.table(alias):
            if pk := next((c["name"] for c in t["columns"] if c.get("pk")), ""):
                return pk
        joined = [sorted(cb)[0] for (a, b), (_ca, cb) in self.edges.items() if b == alias]
        return joined[0] if joined and self.table(alias) else "id"

    def one_row(self) -> bool:
        """키를 값으로 정해서 한 행만 나오는 조회인가."""
        fixed: dict[str, set[str]] = {}
        for c in _conj(self.where):
            if isinstance(c, exp.EQ) and isinstance(c.this, exp.Column) and _const(c.expression):
                fixed.setdefault(self.home(c.this), set()).add(c.this.name.lower())
        return any(a and self.unique(a, cols) for a, cols in fixed.items())

    def spread(self, start: str) -> dict[str, str]:
        """start의 한 행을 여러 행으로 불리는 테이블들: 별칭 → 그 직전 테이블."""
        out, seen, todo = {}, {start}, [(start, "")]
        while todo:
            here, by = todo.pop()
            for (a, b), (ca, cb) in self.edges.items():
                if a != here or b in seen:
                    continue
                seen.add(b)
                one, many = self.unique(a, ca), self.unique(b, cb) is False
                grows = many and (one or (self.table(a) is not None and self.table(b) is not None))
                if by or grows:
                    out[b] = by or a
                todo.append((b, by or (a if grows else "")))
        return out


def _own_aggs(sel: exp.Select) -> list[exp.AggFunc]:
    """이 SELECT가 스스로 묶는 집계 (창 함수·안쪽 SELECT 빼고)."""
    return [a for p in [*sel.expressions, *filter(None, [sel.args.get("having")])] for a in _own(p, exp.AggFunc) if not _windowed(a)]


def _windowed(node: exp.Expression) -> bool:
    p = node.parent
    while isinstance(p, (exp.Filter, exp.IgnoreNulls, exp.RespectNulls, exp.WithinGroup)):
        p = p.parent
    return isinstance(p, exp.Window)


def _group_names(sel: exp.Select, group: exp.Group) -> set[str]:
    """GROUP BY의 칸이 밖에서 불리는 이름들. 하나라도 모르면 빈 집합."""
    out = {}
    for g in group.expressions:
        if isinstance(g, exp.Literal) and g.is_int and int(g.this) <= len(sel.expressions):
            g = sel.expressions[int(g.this) - 1]
        shown = next((p.alias_or_name for p in sel.expressions if p.unalias() == g.unalias() or p.alias_or_name.lower() == g.alias_or_name.lower() != ""), "")
        if not shown:
            return set()
        out[shown.lower()] = 1
    return set(out)


# ── 규칙 ──────────────────────────────────────────────────────

_DAY = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_COUNTED = re.compile(r"^(?!is_|has_)(?:.*_)?(?:stock|inventory|balance|remaining|remain|available|points?|credits?|seats_left)(?:$|_)|재고|잔액|잔여")


def _next_day(day: str) -> str:
    try:
        return str(dt.date.fromisoformat(day) + dt.timedelta(days=1))
    except ValueError:
        return "다음 날"


def _month_end(day: str) -> bool:
    return _next_day(day).endswith("-01")


def _day(node) -> str:
    """날짜만 적은 값이면 그 글자."""
    if isinstance(node, (exp.Cast, exp.Date, exp.TsOrDsToDate, exp.StrToDate)):
        node = node.this
    return node.this if isinstance(node, exp.Literal) and node.is_string and _DAY.match(node.this) else ""


def _const(node) -> bool:
    return node is not None and not node.find(exp.Column, exp.Query)


def review(sql: str, *context: str) -> list[Finding]:
    """context: 앞 대화에 있던 CREATE TABLE."""
    return _look(sql, *context)[0]


# 고친 조각을 그 자리에 그대로 끼우면 되는 것 (sql_writer가 스스로 짠 SQL을 고칠 때 쓴다)
SWAPS = ("NULL은 `=`로", "마지막 날의 자료가", "마지막 하루가", "그날 0시 정각", "글자 칸을 숫자와", "하나도 없는 쪽이", "개수가 불어나요")


def _look(sql: str, *context: str, trees: list | None = None, dialect: str | None = None, swaps: list | None = None) -> tuple[list[Finding], bool]:
    """(찾은 것, 관계를 이름으로 짐작했나). swaps를 주면 (바꿀 노드, 고친 조각, 무엇이)를 담는다."""
    if trees is None:
        trees, dialect = parse(sql)
    tables = _schema(*context, sql)
    out: list[Finding] = []
    guessed = False

    def show(node) -> str:
        s = re.sub(r"\s+", " ", node.sql(dialect=dialect)) if isinstance(node, exp.Expression) else node
        return s if len(s) <= 90 else s[:88] + "…"

    def add(level, where, what, when, fix, why):
        out.append(Finding(level, show(where), what, when, fix, why))
        if swaps is not None and isinstance(where, exp.Expression) and any(s in what for s in SWAPS):
            swaps.append((where, fix, what))

    raw = re.compile(r"\$\{[^}]*\}|(?<![{#$])\{\w+\}(?!\})")
    value_at = re.compile(r"(?:[=<>]|\bLIKE|\bIN\s*\(|\bVALUES\s*\([^)]*)\s*'?%?$", re.I)
    pasted = [(m.group(), bool(value_at.search(sql[:m.start()])) and not m.group().strip("${}").isupper()) for m in raw.finditer(sql)]
    if value := next((p for p, is_value in pasted if is_value), None):
        add("위험", value, "값을 SQL 글자에 바로 끼워 넣어요", "누군가 값 자리에 `' OR 1=1 --` 같은 글자를 넣으면 SQL이 바뀌어서, 남의 자료가 보이거나 지워질 수 있어요.",
            "값은 자리 표시로 넘기기: `?`, `:name`, `%s`, MyBatis는 `#{ }`", "자리 표시로 넘긴 값은 SQL로 읽히지 않아요. 밖에서 들어오지 않는, 코드에 적어 둔 값이면 넘어가도 돼요.")
    elif pasted:
        add("주의", pasted[0][0], "테이블·칸 이름을 글자로 끼워 넣어요", "그 이름이 화면이나 주소에서 온 값이면, 엉뚱한 테이블을 읽거나 지우게 만들 수 있어요.",
            "코드에 적어 둔 이름 목록에 있을 때만 쓰기", "이름은 자리 표시(`?`)로 넘길 수 없어서 목록으로 막아야 해요. 이미 코드 안의 이름만 쓰고 있으면 괜찮아요.")

    works = _work(trees)
    wiped: set[str] = set()
    for tree in trees:
        ctes = {c.alias.lower(): c.this for c in tree.find_all(exp.CTE)}
        if isinstance(tree, (exp.Delete, exp.TruncateTable)):
            wiped |= {t.name.lower() for t in tree.find_all(exp.Table)}
        if tree not in works:
            continue
        _changes(tree, tables, wiped, add)
        _conditions(tree, dialect, add)
        for u in tree.find_all(exp.Union):
            if u.args.get("distinct") is not False:
                add("제안", "UNION", "UNION은 중복을 지우느라 전체를 한 번 더 비교해요", "양쪽이 크면 느려지고, 우연히 똑같은 두 행이 하나로 줄어 합계가 달라지기도 해요.",
                    "UNION ALL", "겹칠 일이 없거나 겹쳐도 다 세야 하면 UNION ALL이 맞아요. 중복을 지우려던 것이면 그대로 두세요.")
                break
        for sel in tree.find_all(exp.Select):
            s = _Select(sel, tables, ctes)
            _joins(s, add)
            _filters(s, dialect, add)
            _groups(s, dialect, add)
            _shape(s, tree, add)
            guessed |= s.guessed

    merged: dict[str, list[Finding]] = {}
    for f in out:
        merged.setdefault(f.what, []).append(f)
    kept = []
    for fs in merged.values():
        more = len({f.where for f in fs}) - 1
        kept.append(fs[0]._replace(where=fs[0].where, when=fs[0].when + (f" (같은 곳이 {more}군데 더 있어요)" if more else "")))
    return sorted(kept, key=lambda f: LEVELS.index(f.level)), guessed


def _changes(tree, tables, wiped, add):
    """자료를 바꾸는 문장."""
    if isinstance(tree, (exp.Update, exp.Delete)):
        name = tree.this.name if tree.this is not None else ""
        word = "지워" if isinstance(tree, exp.Delete) else "바뀌어"
        if not tree.args.get("where") and not any(tree.args.get(k) for k in ("from_", "from", "using", "limit")) and not (tree.this is not None and tree.this.args.get("joins")):
            add("위험", tree, f"WHERE가 없어서 `{name}`의 모든 행이 {word}져요" if word == "지워" else f"WHERE가 없어서 `{name}`의 모든 행이 바뀌어요", "한 건만 고치려다 전체를 덮어쓰는 사고가 가장 흔해요. 저장(COMMIT)한 뒤에는 백업에서 되돌려야 해요.",
                f"SELECT COUNT(*) FROM {name} WHERE …;  -- 몇 건인지 먼저 보고, 같은 WHERE로 실행", "전체를 바꾸려던 것이면 넘어가도 돼요. 그때도 트랜잭션 안에서 몇 행이 바뀌었는지 보고 저장하는 게 안전해요.")
    if isinstance(tree, exp.Update):
        t = tables.get(tree.this.name.lower()) if tree.this is not None else None
        for e in tree.expressions:
            if not isinstance(e, exp.EQ) or not isinstance(e.this, exp.Column) or not _COUNTED.search(e.this.name.lower()):
                continue
            n = e.this.name
            inside = [c.name.lower() for c in e.expression.find_all(exp.Column)]
            guarded = any(c.name.lower() == n.lower() for c in tree.args["where"].find_all(exp.Column)) if tree.args.get("where") else False
            checked = t and any(c["name"].lower() == n.lower() and c.get("check") for c in t["columns"])
            if n.lower() in inside and e.expression.find(exp.Sub) and not guarded and not checked:
                add("위험", e, f"`{n}`이 0 아래로 내려갈 수 있어요", "마지막 한 개를 두 사람이 동시에 사면 둘 다 빠져서 -1이 돼요.",
                    f"UPDATE … SET {e.sql()} WHERE … AND {n} >= {e.expression.find(exp.Sub).expression.sql()};  -- 바뀐 행이 0이면 부족한 것", "확인과 빼기를 한 문장에 넣어야 그 사이에 다른 사람이 끼어들지 못해요.")
            elif not inside and isinstance(e.expression, (exp.Placeholder, exp.Parameter)):
                add("주의", e, f"`{n}`을 계산한 값으로 덮어써요", "두 요청이 같은 값(10)을 읽고 각자 1을 빼서 9를 저장하면, 두 개가 나갔는데 하나만 줄어요.",
                    f"SET {n} = {n} - :수량", "읽고 → 계산하고 → 저장하는 사이에 다른 요청이 끼어들 수 있어요. 재고를 새로 세어 맞추는 것이면 그대로 두세요.")
    if isinstance(tree, exp.Insert):
        target = tree.this.this if isinstance(tree.this, exp.Schema) else tree.this
        name = target.name if target is not None else ""
        if not isinstance(tree.this, exp.Schema) and name:
            add("주의", f"INSERT INTO {name}", "넣을 칸 이름을 적지 않았어요", "나중에 칸을 하나 추가하거나 순서를 바꾸면 오류가 나거나, 값이 옆 칸으로 밀려 들어가요.",
                f"INSERT INTO {name} (칸1, 칸2, …)", "이름을 적어 두면 테이블이 바뀌어도 제자리에 들어가요.")
        body = tree.expression
        if isinstance(body, exp.Query) and any(t.name.lower() != "dual" for t in body.find_all(exp.Table)) and not (body.selects and isinstance(body.selects[0].unalias(), (exp.Placeholder, exp.Parameter))) and not tree.args.get("conflict") and not tree.args.get("overwrite") and name.lower() not in wiped \
                and not any(isinstance(n.this, (exp.Exists, exp.In)) for n in body.find_all(exp.Not)):
            add("주의", f"INSERT INTO {name} … SELECT", "두 번 돌리면 같은 자료가 두 번 들어가요", "배치가 중간에 실패해서 다시 돌리거나 스케줄러가 재시도하면, 그날 매출이 두 배로 잡혀요.",
                f"-- 한 트랜잭션 안에서\nDELETE FROM {name} WHERE 날짜 = :날짜;\nINSERT INTO {name} … SELECT … WHERE 날짜 = :날짜;", "몇 번을 돌려도 결과가 같은 것을 멱등성이라고 해요. 그 기간을 지우고 다시 넣거나, 유일한 키를 두고 ON CONFLICT·MERGE로 덮어쓰면 돼요. 한 번만 돌리는 것이면 넘어가도 돼요.")


def _conditions(tree, dialect, add):
    """어디에 있든 똑같이 틀리는 조건."""
    for c in tree.find_all(exp.EQ, exp.NEQ):
        if isinstance(c.parent, exp.Update) or c.find_ancestor(exp.When):
            continue
        if isinstance(c.expression, exp.Null) or isinstance(c.this, exp.Null):
            left = (c.this if isinstance(c.expression, exp.Null) else c.expression).sql(dialect=dialect)
            add("위험", c, "NULL은 `=`로 비교할 수 없어요", "값이 비어 있는 행이 있어도 한 건도 나오지 않아요. 오류도 안 나서 '자료가 없나 보다' 하고 넘어가기 쉬워요.",
                f"{left} IS {'NOT ' if isinstance(c, exp.NEQ) else ''}NULL", "NULL은 '모르는 값'이라서 무엇과 비교해도 참이 되지 않아요.")
    for n in tree.find_all(exp.Not):
        inside = n.this
        sub = inside.args.get("query") if isinstance(inside, exp.In) else None
        sel = sub.unnest() if sub is not None else None
        if not isinstance(sel, exp.Select) or not sel.expressions:
            continue
        col = sel.expressions[0].unalias()
        kept = any(isinstance(x.this, exp.Is) and x.this.this == col for x in (sel.args["where"].find_all(exp.Not) if sel.args.get("where") else []))
        kept = kept or bool(sel.args.get("where") and any(isinstance(x.expression, exp.Not) and x.this == col for x in sel.args["where"].find_all(exp.Is)))
        if isinstance(col, exp.Column) and col.name.lower() != "id" and not kept:
            add("위험", f"NOT IN ({sel.sql(dialect=dialect)})", "안쪽에 NULL이 하나라도 있으면 결과가 0건이 돼요", f"`{col.name}`이 비어 있는 행이 하나 생기는 날, 잘 나오던 목록이 갑자기 텅 비어요.",
                "WHERE NOT EXISTS (SELECT 1 FROM … WHERE 안쪽.키 = 바깥.키)", "NULL과는 '다르다'고 말할 수 없어서 전부 탈락해요. 그 칸이 NOT NULL이면 괜찮아요.")
    for w in tree.find_all(exp.Where):
        for o in w.find_all(exp.Or):
            if isinstance(o.this, exp.And) or isinstance(o.expression, exp.And):
                add("주의", o, "AND와 OR가 괄호 없이 섞여 있어요", "AND가 먼저 묶여서, 한쪽 조건은 OR 뒤쪽에만 걸려요. 지운 회원이나 남의 자료가 섞여 나올 수 있어요.",
                    "WHERE (조건1 OR 조건2) AND 조건3", "뜻한 순서대로 묶인 것이어도 괄호를 쳐 두면 다음에 고칠 때 안전해요.")
                break
    for x in tree.find_all(exp.Like, exp.ILike):
        first = next((l for l in x.expression.find_all(exp.Literal)), None) if x.expression else None
        if first is not None and first.is_string and first.this.startswith("%"):
            add("주의", x, "`%`로 시작하는 검색은 인덱스를 못 써요", "행이 수십만 개가 되면 검색할 때마다 처음부터 끝까지 다 읽어요.",
                "앞부분으로 찾기: LIKE '검색어%' · 가운데도 찾아야 하면 전문 검색(PostgreSQL은 pg_trgm 인덱스)", "인덱스는 사전처럼 앞 글자 순서라서, 첫 글자를 모르면 펼칠 곳을 못 찾아요. 작은 테이블이면 괜찮아요.")
    for w in tree.find_all(exp.Window):
        if isinstance(w.this, exp.LastValue) and w.args.get("order") and not w.args.get("spec"):
            add("위험", w, "LAST_VALUE가 마지막 값이 아니라 지금 행의 값을 줘요", "모든 행에서 자기 자신의 값이 나와서, 언뜻 보면 맞는 것 같지만 틀려요.",
                "LAST_VALUE(…) OVER (… ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING)", "범위를 안 적으면 '처음부터 지금 행까지'만 보거든요. 순서를 뒤집어 FIRST_VALUE를 써도 돼요.")
        if isinstance(w.this, (exp.RowNumber, exp.Lag, exp.Lead)) and not w.args.get("order"):
            add("주의", w, "순서를 안 정한 번호예요", "돌릴 때마다 다른 행이 1번이 돼서, '최신 한 건'이 매번 달라져요.", "OVER (PARTITION BY … ORDER BY 만든시각 DESC, id DESC)", "ORDER BY가 없으면 DB가 읽힌 대로 번호를 붙여요.")
    for d in tree.find_all(exp.Div):
        ints = lambda n: bool(n.find(exp.Count)) and not n.find(exp.Cast, exp.Avg, exp.TryCast) and not any(not l.is_string and "." in l.this for l in n.find_all(exp.Literal))
        if ints(d.this) and ints(d.expression) and dialect in (None, "postgres"):
            add("위험", d, "정수끼리 나눠서 소수점이 버려져요", "10명 중 3명이면 0.3이 아니라 0이 나와요. 비율이 전부 0이나 1로 보여요. (PostgreSQL·SQL Server 기준이고 MySQL·Oracle은 괜찮아요)",
                f"{d.this.sql(dialect=dialect)} * 1.0 / NULLIF({d.expression.sql(dialect=dialect)}, 0)", "정수 나누기 정수는 정수예요. 한쪽을 소수로 바꾸면 돼요.")
        elif d.expression.unnest().find(exp.Sum) and not d.expression.find(exp.Nullif, exp.Case):
            add("주의", d, "0으로 나누는 날이 올 수 있어요", "그날 자료가 0이면 이 줄 때문에 전체 조회가 오류로 끝나요. (MySQL은 NULL이 나와요)",
                f"{d.this.sql(dialect=dialect)} / NULLIF({d.expression.sql(dialect=dialect)}, 0)", "NULLIF는 0이면 NULL로 바꿔 줘서, 오류 대신 빈칸이 나와요.")


def _joins(s: _Select, add):
    sel, order = s.sel, s.sel.args.get("order")
    # 합계가 불어나는 조인
    filtered = {s.home(c.this) for c in _conj(s.where) + [c for j in s.joins for c in _conj(j.args.get("on"))]
                if isinstance(c, exp.EQ) and isinstance(c.this, exp.Column) and _const(c.expression)}
    for agg in _own_aggs(sel):
        if not isinstance(agg, (exp.Sum, exp.Avg, exp.Count)):
            continue
        refs = {s.home(c) for c in agg.find_all(exp.Column)}
        if isinstance(agg.this, exp.Distinct):
            if isinstance(agg, exp.Sum):
                add("위험", agg, "금액이 같은 두 건이 하나로 합쳐져요", "3만 원짜리 주문이 두 개면 6만 원이 아니라 3만 원으로 더해져요.", "먼저 테이블별로 SUM한 다음 조인하기", "SUM(DISTINCT)는 행이 아니라 값의 중복을 지워요. 조인으로 불어난 합계를 줄이려고 쓴 것이면 조인부터 고쳐야 해요.")
            continue
        if not refs or "" in refs:
            continue
        grown = [s.spread(r) for r in refs]
        for b in grown[0]:
            if b in refs or not all(b in g for g in grown):
                continue
            keys = ", ".join(sorted(s.edges[(grown[0][b], b)][1])) if (grown[0][b], b) in s.edges else "키"
            name, mine = s.names[b], s.names[next(iter(refs))]
            used = [p for p in [*sel.expressions, s.where, sel.args.get("group"), sel.args.get("having"), order] if p is not None and any(s.home(c) == b for c in p.find_all(exp.Column))]
            fix = f"JOIN (SELECT {keys}, COUNT(*) AS cnt FROM {name} GROUP BY {keys}) {b} ON …  -- 여기서 필요한 값도 함께 SUM" if used or len(grown[0]) > 1 \
                else f"여기서는 `{name}`의 칸을 쓰지 않으니 그 JOIN을 빼면 돼요. (`{name}`가 있는 것만 세려던 것이면 WHERE EXISTS로)"
            add("주의" if isinstance(agg, exp.Count) or b in filtered else "위험", agg, f"`{name}`를 조인해서 합계가 불어나요" if not isinstance(agg, exp.Count) else f"`{name}`를 조인해서 개수가 불어나요",
                f"`{mine}` 한 건에 `{name}`가 3건 달려 있으면 같은 `{mine}`가 3줄이 되고, 그 값이 세 번 세어져요.",
                f"COUNT(DISTINCT {agg.this.sql()})" if isinstance(agg, exp.Count) else fix,
                "조인은 짝이 맞는 만큼 줄을 늘려요. 먼저 한 줄로 묶은 다음 이어야 해요." if not isinstance(agg, exp.Count) else f"늘어난 줄의 수를 세려던 것이면 `COUNT(*)`라고 쓰는 편이 뜻이 분명해요.")
            break
    # LEFT JOIN을 WHERE가 되돌림
    for j in s.joins:
        if (j.side or "").upper() != "LEFT":
            continue
        a = j.this.alias_or_name.lower()
        for c in _conj(s.where):
            mine = [x for x in _own(c, exp.Column) if s.home(x) == a]
            if mine and not c.find(exp.Is, exp.Coalesce, exp.Or, exp.Query, exp.Case) and not isinstance(c, exp.Not):
                add("위험", c, "LEFT JOIN인데 짝이 없는 행이 사라져요", f"`{s.names[a]}`가 없는 행은 이 칸이 비어서 WHERE에서 걸러져요. `{s.names[a]}`가 하나도 없는 쪽까지 보려던 목록에서 그 줄들이 통째로 빠져요.",
                    f"LEFT JOIN {j.this.sql()} ON {' AND '.join(filter(None, [j.args['on'].sql() if j.args.get('on') else '', c.sql()]))}", "짝이 되는 조건은 ON에, 결과를 거르는 조건은 WHERE에 적어요. 빠지는 게 맞으면 그냥 JOIN으로 쓰는 편이 분명해요.")
                break
        else:
            later = next((k for k in s.joins[s.joins.index(j) + 1:] if (k.side or "").upper() not in ("LEFT", "FULL") and any(isinstance(c, exp.EQ) and a in {s.home(x) for x in c.find_all(exp.Column)} for c in _conj(k.args.get("on")))), None)
            if later is not None:
                add("위험", later, "LEFT JOIN인데 짝이 없는 행이 사라져요", f"뒤에 오는 JOIN이 `{s.names[a]}`의 칸을 요구해서, `{s.names[a]}`가 하나도 없는 줄은 여기서 빠져요.",
                    f"LEFT {later.sql()}", "LEFT JOIN으로 남긴 빈 줄을 끝까지 살리려면 거기에 이어지는 조인도 LEFT JOIN이어야 해요. 빠지는 게 맞으면 앞의 것도 그냥 JOIN으로 쓰세요.")
        if sel.args.get("group") and not any(s.home(x) == a for x in sel.args["group"].find_all(exp.Column)):
            star = next((x for x in _own_aggs(sel) if isinstance(x, exp.Count) and isinstance(x.this, exp.Star)), None)
            if star is not None and len(s.joins) == 1:
                add("위험", star, "하나도 없는 쪽이 0이 아니라 1로 세어져요", f"`{s.names[a]}`가 하나도 없어도 LEFT JOIN은 빈 줄을 하나 남기고, COUNT(*)는 그 줄도 세요.",
                    f"COUNT({a}.{s.key(a)})", "COUNT(칸)은 비어 있는 값을 세지 않아요. 짝이 있을 때만 채워지는 칸을 고르세요.")
    # 이어지지 않은 테이블
    names = [a for a in s.sources if isinstance(s.sources[a], (exp.Table, exp.Select))]
    crossed = any((j.kind or "").upper() == "CROSS" or (j.method or "").upper() == "NATURAL" or isinstance(j.this, (exp.Lateral, exp.Unnest)) for j in s.joins)
    if len(names) == len(s.sources) > 1 and not crossed and not any(isinstance(x, exp.Select) and _own_aggs(x) and not x.args.get("group") for x in s.sources.values()):
        conds = [*(j.args.get("on") for j in s.joins), s.where]
        cols = [c for x in conds if x is not None for c in x.find_all(exp.Column)]
        if all(c.table for c in cols) and not any(j.args.get("using") for j in s.joins):
            group = {a: a for a in names}
            def top(a):
                while group[a] != a:
                    a = group[a]
                return a
            for x in conds:
                for c in _conj(x):
                    linked = [h for h in {s.home(k) for k in c.find_all(exp.Column)} if h]
                    for h in linked[1:]:
                        group[top(h)] = top(linked[0])
            if len({top(a) for a in names}) > 1:
                odd = next(a for a in names if top(a) != top(names[0]))
                add("위험", f"{s.names[names[0]]}, {s.names[odd]}", f"`{s.names[odd]}`를 잇는 조건이 없어요", "모든 행끼리 짝지어져서 1만 행과 1만 행이 1억 행이 돼요. DB가 한참 멈추거나 합계가 터무니없이 커져요.",
                    f"JOIN {s.names[odd]} ON {names[0]}.… = {odd}.…", "일부러 모든 짝을 만드는 것이면 CROSS JOIN이라고 적어 두세요.")
    # DISTINCT로 가린 중복
    if sel.args.get("distinct") and not sel.args["distinct"].args.get("on") and s.joins and not _own_aggs(sel) and all(isinstance(p.unalias(), exp.Column) and s.home(p.unalias()) for p in sel.expressions):
        used = {s.home(p.unalias()) for p in sel.expressions}
        extra = [b for b in s.spread(next(iter(used))) if b not in used] if len(used) == 1 else []
        if extra:
            add("제안", "SELECT DISTINCT", f"조인으로 늘어난 줄을 DISTINCT로 지우고 있어요", f"`{s.names[extra[0]]}`가 많아질수록 줄을 잔뜩 만든 다음 다시 지우느라 느려져요.",
                f"WHERE EXISTS (SELECT 1 FROM {s.names[extra[0]]} WHERE …)", "'있는지'만 궁금할 때는 EXISTS가 하나만 찾고 멈춰서 빨라요.")


def _filters(s: _Select, dialect, add):
    conds = _conj(s.where) + [c for j in s.joins for c in _conj(j.args.get("on"))]
    q = lambda n: n.sql(dialect=dialect)
    for top in conds:
        for c in _own(top, (exp.EQ, exp.GT, exp.GTE, exp.LT, exp.LTE, exp.Between, exp.In)):
            left, right = c.this, c.args.get("expression")
            if _const(left) and isinstance(right, exp.Expression) and not _const(right):
                left, right = right, left
            # 시각이 있는 칸을 날짜로만 비교
            if isinstance(left, exp.Column) and (info := s.column(left), True)[1]:
                stamp = info["type"].upper().startswith(("TIMESTAMP", "DATETIME")) if info and info.get("type") else bool(re.search(r"_at$|_time$|timestamp$|datetime$", left.name.lower()))
                n = q(left)
                if stamp and isinstance(c, exp.Between) and (hi := _day(c.args.get("high"))):
                    lo = c.args["low"]
                    add("위험", c, "마지막 날의 자료가 빠져요", f"'{hi}'는 그날 0시 0분을 뜻해서, {hi} 오전 9시에 생긴 자료가 들어오지 않아요. 월말 매출이 하루치 모자라요.",
                        f"{n} >= {q(lo)} AND {n} < '{_next_day(hi)}'", "끝나는 날의 다음 날 '미만'으로 적으면 초·밀리초까지 빠짐없이 들어와요.")
                elif stamp and isinstance(c, exp.LTE) and left is c.this and (hi := _day(right)):
                    add("위험", c, "마지막 날의 자료가 빠져요", f"'{hi}'는 그날 0시 0분을 뜻해서, 그날 낮에 생긴 자료가 들어오지 않아요.", f"{n} < '{_next_day(hi)}'", "끝나는 날의 다음 날 '미만'으로 적으면 빠짐없이 들어와요.")
                elif stamp and isinstance(c, exp.EQ) and (day := _day(right)):
                    add("위험", c, "그날 0시 정각의 자료만 나와요", "시각까지 있는 칸이라 '그날 전체'가 아니라 0시 0분 0초와만 같아요. 거의 늘 0건이 나와요.", f"{n} >= '{day}' AND {n} < '{_next_day(day)}'", "하루를 뽑을 때는 시작과 끝을 범위로 적어요.")
                if isinstance(c, exp.LT) and left is c.this and (hi := _day(right)) and _month_end(hi) and any(isinstance(o, exp.GTE) and o.this == left and _day(o.expression).endswith("-01") for o in conds):
                    add("위험", c, "마지막 하루가 빠져요", f"`<`는 그날을 넣지 않아서 {hi} 하루치가 통째로 빠져요. 월말 매출이 모자라요.", f"{n} < '{_next_day(hi)}'", "한 달은 '1일 이상, 다음 달 1일 미만'으로 적으면 28일이든 31일이든 틀릴 일이 없어요. 일부러 마지막 날을 뺀 것이면 넘어가세요.")
                if info and isinstance(c, exp.EQ) and isinstance(right, exp.Literal) and not right.is_string and _TEXTY.match((info.get("type") or "").upper()):
                    add("주의", c, "글자 칸을 숫자와 비교해요", "MySQL은 모든 행을 숫자로 바꿔 보느라 인덱스를 못 쓰고, PostgreSQL은 오류가 나요. '010…'의 앞자리 0도 사라져요.", f"{n} = '{right.this}'", "칸의 타입과 같은 모양으로 적어야 인덱스를 그대로 써요.")
            # 칸을 함수로 감쌈
            elif isinstance(left, (exp.Func, exp.Cast)) and not isinstance(left, (exp.AggFunc, exp.Case, exp.And, exp.Or)) and dialect not in ("clickhouse",) and left.find(exp.Column) and not left.find(exp.Query) and _const(right if isinstance(right, exp.Expression) else exp.Null()):
                col = left.find(exp.Column)
                if not s.base(s.home(col)) and s.home(col):
                    continue
                n, fix = q(col), ""
                if isinstance(c, exp.EQ) and (day := _day(right)):
                    fix = f"{n} >= '{day}' AND {n} < '{_next_day(day)}'"
                elif isinstance(c, exp.Between) and (lo := _day(c.args.get("low"))) and (hi := _day(c.args.get("high"))):
                    fix = f"{n} >= '{lo}' AND {n} < '{_next_day(hi)}'"
                elif isinstance(c, exp.EQ) and isinstance(left, exp.Year) and isinstance(right, exp.Literal) and right.this.isdigit():
                    fix = f"{n} >= '{right.this}-01-01' AND {n} < '{int(right.this) + 1}-01-01'"
                elif isinstance(left, (exp.Lower, exp.Upper)):
                    fix = f"CREATE INDEX … ({q(left)});  -- 함수를 씌운 값으로 만든 인덱스"
                add("주의", c, f"칸을 함수로 감싸서 인덱스를 못 써요", f"`{col.name}`에 인덱스가 있어도 모든 행을 읽어 함수를 돌린 뒤에야 비교해요. 행이 늘어날수록 느려져요.",
                    fix or f"칸(`{n}`)은 그대로 두고, 비교하는 값 쪽을 바꾸거나 범위(>=, <)로 적기", "인덱스는 칸의 원래 값 순서로 정리돼 있어서, 값을 바꿔 버리면 찾을 수 없어요.")


def _groups(s: _Select, dialect, add):
    sel, group = s.sel, s.sel.args.get("group")
    aggs = _own_aggs(sel)
    if group and (any(group.args.get(k) for k in ("rollup", "cube", "grouping_sets", "all", "totals")) or not group.expressions):
        return
    if aggs or group:
        keys = []
        for g in group.expressions if group else []:
            if isinstance(g, exp.Literal) and g.is_int and 0 < int(g.this) <= len(sel.expressions):
                g = sel.expressions[int(g.this) - 1].unalias()
            keys.append(g)
        names = {k.name.lower() for k in keys if isinstance(k, exp.Column)}
        by_home: dict[str, set[str]] = {}
        for k in keys:
            if isinstance(k, exp.Column):
                by_home.setdefault(s.home(k), set()).add(k.name.lower())
        for p in sel.expressions:
            body = p.unalias()
            if body in keys or p.alias_or_name.lower() in names and p.alias:
                continue
            loose = next((c for c in _own(body, exp.Column) if not c.find_ancestor(exp.AggFunc, exp.Anonymous, exp.AnonymousAggFunc, exp.Window, exp.Filter) and not isinstance(c.this, exp.Star)
                          and c.name.lower() not in names and not any(k in (c, *_parents(c, body)) for k in keys)), None)
            if loose is None or (h := s.home(loose)) and by_home.get(h) and s.unique(h, by_home[h]):
                continue
            add("주의" if any(s.unique(h, c) for h, c in by_home.items() if h) else "위험", loose, f"`{loose.name}`을 묶지 않고 꺼내요", "PostgreSQL·Oracle은 오류가 나고, 설정이 느슨한 MySQL은 묶음 안의 아무 값이나 하나 줘요. 볼 때마다 이름이 바뀔 수 있어요.",
                f"GROUP BY {', '.join([*(k.sql(dialect=dialect) for k in keys), loose.sql(dialect=dialect)])}", "여러 줄을 한 줄로 묶을 때는, 어느 값을 보여 줄지 정해 줘야 해요. 묶는 칸에 넣거나 MAX() 등으로 고르세요.")
            break
        # 이름으로만 묶음
        plain = [k for k in keys if isinstance(k, exp.Column)]
        if aggs and len(plain) == len(keys) == 1 and re.search(r"^(?:name|user_?name|full_?name|nickname|이름)$|_name$", plain[0].name.lower()) and (h := s.home(plain[0])) and s.base(h) and re.search(r"user|member|customer|patient|student|employee|author|회원|고객|사용자", s.names[h].lower()) \
                and not s.unique(h, {plain[0].name.lower()}):
            add("주의", f"GROUP BY {plain[0].sql(dialect=dialect)}", "이름이 같은 사람이 하나로 합쳐져요", "'김민수'가 두 명이면 두 사람의 횟수와 금액이 한 줄에 더해져요.", f"GROUP BY {h}.id, {plain[0].sql(dialect=dialect)}", "사람은 이름이 아니라 번호(기본 키)로 구별해야 해요. 이름은 보여 주기만 하세요.")
    if having := sel.args.get("having"):
        shown = {p.alias.lower() for p in sel.expressions if p.alias}
        for c in _conj(having.this):
            cols = _own(c, exp.Column)
            if group and cols and not c.find(exp.AggFunc, exp.Anonymous) and not any(x.name.lower() in shown for x in cols):
                add("제안", c, "묶은 다음에 걸러요", "필요 없는 행까지 모두 묶은 뒤에 버려서 헛일이 많아요.", f"WHERE {c.sql(dialect=dialect)}", "집계와 상관없는 조건은 묶기 전에 WHERE로 줄이는 게 빨라요.")
                break


def _parents(node, stop) -> list:
    out = []
    while node is not None and node is not stop.parent:
        out.append(node)
        node = node.parent
    return out


def _shape(s: _Select, tree, add):
    sel = s.sel
    top = sel is tree or isinstance(tree, exp.Insert) and sel is tree.expression
    limit, order, offset = sel.args.get("limit") or sel.args.get("fetch"), sel.args.get("order"), sel.args.get("offset")
    for p in [] if s.one_row() else sel.expressions:
        for sub in _own(p, exp.Subquery):
            inner = sub.this
            if isinstance(inner, exp.Select) and any(c.table and c.table.lower() in s.sources and c.table.lower() not in _Select(inner, s.tables, {}).sources for c in inner.find_all(exp.Column)):
                add("주의", p, "행마다 안쪽 조회를 한 번씩 더 해요", "결과가 1만 줄이면 안쪽 SELECT도 1만 번 돌아요. 자료가 적을 때는 멀쩡하다가 어느 날 갑자기 느려져요.",
                    "LEFT JOIN (SELECT 키, COUNT(*) AS cnt FROM … GROUP BY 키) x ON x.키 = 바깥.키", "한 번에 묶어서 이으면 한 번만 읽어요. 몇 줄만 보여 주고 안쪽 칸에 인덱스가 있으면 괜찮아요.")
                break
    rownum = next((c for c in _own(s.where, (exp.Column, exp.Pseudocolumn)) if c.name.upper() == "ROWNUM"), None) if s.where is not None else None
    if rownum is not None and order:
        add("위험", "WHERE ROWNUM … ORDER BY", "정렬하기 전에 몇 줄만 먼저 잘라요", "'최신 10건'이 아니라 '아무 10건을 뽑아 정렬한 것'이 나와요.", "SELECT * FROM (SELECT … ORDER BY …) WHERE ROWNUM <= 10  -- 또는 ORDER BY … FETCH FIRST 10 ROWS ONLY", "Oracle은 WHERE의 ROWNUM을 ORDER BY보다 먼저 계산해요.")
    number = limit.args.get("expression") or limit.args.get("count") if limit is not None else None
    if limit is not None and not order and not sel.args.get("locks") and not (isinstance(number, exp.Literal) and number.this == "1") and not sel.find_ancestor(exp.Exists) and (group_or_rows := bool(s.sources)) and not (_own_aggs(sel) and not sel.args.get("group")):
        add("주의", limit, "순서를 안 정하고 몇 줄만 잘라요", "돌릴 때마다 다른 줄이 나올 수 있어요. 페이지를 넘기면 같은 글이 또 나오거나 빠져요.", "ORDER BY 만든시각 DESC, id DESC LIMIT …", "ORDER BY가 없으면 DB는 순서를 약속하지 않아요. 그냥 몇 줄 구경하는 것이면 괜찮아요.")
    if offset is not None:
        n = offset.args.get("expression")
        big = isinstance(n, exp.Literal) and n.this.isdigit() and int(n.this) >= 1000
        if big or isinstance(n, (exp.Placeholder, exp.Parameter)):
            add("주의" if big else "제안", offset, "뒤쪽 페이지로 갈수록 느려져요", "OFFSET 100000은 10만 줄을 읽고 버린 다음 10줄을 줘요.", "WHERE id < :마지막으로_본_id ORDER BY id DESC LIMIT 20", "마지막으로 본 곳을 기억했다가 거기서부터 읽으면 몇 번째 페이지든 빨라요. 앞쪽 몇 페이지만 보는 화면이면 그대로 둬도 돼요.")
    if top and any(isinstance(p, exp.Star) or isinstance(p, exp.Column) and isinstance(p.this, exp.Star) for p in sel.expressions) and any(s.base(a) for a in s.sources):
        add("제안", "SELECT *", "모든 칸을 가져와요", "칸이 늘어나면 안 쓰는 긴 글까지 매번 실어 오고, 비밀번호 같은 칸이 화면까지 따라 나갈 수 있어요.", "SELECT id, name, …  -- 쓰는 칸만", "필요한 칸이 인덱스에 다 있으면 테이블을 아예 안 읽고 끝나기도 해요. 직접 한번 들여다보는 조회면 괜찮아요.")


# ── 답 ────────────────────────────────────────────────────────

def _is_code(fix: str) -> bool:
    return not re.match(r"[가-힣]", fix)


def answer(query: str, *context: str) -> str:
    sql, said = split(query)
    trees, _ = parse(sql)
    if not _work(trees):
        return "SQL을 끝까지 읽지 못했어요. 문장이 중간에 잘렸거나 제가 모르는 문법일 수 있어요. SQL만 따로 붙여 넣어 주시면 다시 볼게요."
    found, guessed = _look(sql, *context)
    slow = re.search(r"느려|느린|느리|오래|빠르|최적화|튜닝", said)
    if not found:
        lines = ["**살펴본 결과** — 틀린 답이 나오거나 느려지기 쉬운 모양은 보이지 않아요."]
    else:
        count = {k: sum(f.level == k for f in found) for k in LEVELS}
        lines = ["**살펴본 결과** — " + ", ".join(f"{_ICON[k]} {k} {n}개" for k, n in count.items() if n), ""]
        for i, f in enumerate(found[:SHOW], 1):
            fix = f"고치려면:\n```sql\n{f.fix}\n```" if _is_code(f.fix) else f"고치려면: {f.fix}"
            lines += [f"**{i}. {_ICON[f.level]} {f.what}**", "", f"```sql\n{f.where}\n```", "", f.when, "", fix, "", f"왜 그런가: {f.why}", ""]
        if rest := found[SHOW:]:
            lines += ["**그 밖에**", "", *(f"- {_ICON[f.level]} {f.what}" for f in rest), ""]
    if slow:
        lines += ["", "정말 어디서 느린지는 자료 양과 인덱스에 달려 있어서 SQL만 보고는 다 알 수 없어요. SQL 앞에 `EXPLAIN`을 붙여 돌려 보면 어느 테이블을 통째로 읽는지 나와요."]
    if guessed:
        lines += ["", "테이블 정의가 없어서 어느 쪽이 여러 건인지는 칸 이름으로 짐작했어요. `CREATE TABLE`을 함께 붙여 넣으면 정확히 봐요."]
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()
