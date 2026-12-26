"""ERD 봐주기에서 찾은 것을 편집 화면의 "고치기" 단추로 바꾼다 (순수 함수).

돌려주는 것은 SQL이 아니라 할 일의 목록이다. 실행은 화면의 ddlEdit.js가 원래 글의 그 자리에만 한다.
답이 하나로 정해지는 것만 만든다. 표를 나누거나 칸을 지워야 하는 것처럼 사람이 정할 일이면 빈 목록 (단추 없음).

할 일: addId{table} · primary{table, cols} · type{table, column, type} · unique{table, cols} · dropUnique{table, column} · check{table, column, expr}
      rename{table, column, name} · notnull{table, column} · relation{table, column, to} · add{table, column, type} · default{table, column, value}
      index{table, cols, name, unique, where: [column, 조건]}
"""
from __future__ import annotations

import re

from ai_core import erd_checks as ck, erd_review as er
from ai_core.erd import snake

MAX_ACTS = 60


class _Made:
    def __init__(self, erd: dict):
        self.erd = erd
        self.tables = {t["name"]: t for t in erd["tables"]}
        self.mysql = bool(erd.get("mysql"))
        self.clock = "DATETIME" if self.mysql else "TIMESTAMPTZ" if erd.get("postgres") else "TIMESTAMP"

    def columns(self, table: str = ""):
        return [(n, c) for n, t in self.tables.items() if not table or n == table for c in t["columns"]]

    def key(self, table: str) -> str:
        ks = [c["name"] for c in self.tables[table]["columns"] if c.get("pk")]
        return ks[0] if len(ks) == 1 else ""

    def unique(self, table: str, *cols: str):
        return [{"op": "unique", "table": table, "cols": list(cols)}], f"{', '.join(cols)}가 {'함께 ' if len(cols) > 1 else ''}겹치지 않게 막아요"

    def retype(self, hits: list[tuple[str, str]], ty: str):
        return [{"op": "type", "table": t, "column": c, "type": ty} for t, c in hits], f"{ck._some([c for _, c in hits])}를 {ty}로 바꿔요"


def _index(table: str, column: str, name: str = "", unique: bool = False, where: list | None = None) -> dict:
    return {"op": "index", "table": table, "cols": [column], "name": (name or f"ix_{snake(table)}_{snake(column)}")[:60], "unique": unique, **({"where": where} if where else {})}


def _no_key(m, f):
    acts = []
    for n, t in m.tables.items():
        if not any(c.get("pk") for c in t["columns"]) and (n == f.table or f"({f.table}" in f.what):
            has = next((c["name"] for c in t["columns"] if c["name"].lower() == "id"), "")
            acts.append({"op": "primary", "table": n, "cols": t["uniques"][0]} if t.get("uniques") else {"op": "primary", "table": n, "cols": [has]} if has else {"op": "addId", "table": n})
    return acts, f"{ck._some([a['table'] for a in acts])}에 기본 키를 넣어요"


def _relations(m, f):
    loose = [r for r in m.erd["relations"] if r["guess"] and m.key(r["to"])]
    return [{"op": "relation", "table": r["from"], "column": r["column"], "to": r["to"]} for r in loose], f"{ck._some([r['from'] + '.' + r['column'] for r in loose])}에 외래 키를 걸어요 (짐작한 관계이니 맞는지 봐 주세요)"


def _same_type(m, f):
    hits = []
    for r in m.erd["relations"]:
        if r["from"] == f.table and r["column"] == f.column and (k := m.key(r["to"])):
            ty = next(c["type"] for c in m.tables[r["to"]]["columns"] if c["name"] == k)
            hits.append(re.sub(r"^BIGSERIAL$", "BIGINT", re.sub(r"^SERIAL$", "INT", ty)))
    return m.retype([(f.table, f.column)], hits[0]) if hits else ([], "")


def _all_money(pat):
    return lambda m, f: m.retype([(n, c["name"]) for n, c in m.columns(f.table) if er._MONEY.search(snake(c["name"])) and pat.match(c["type"])], "DECIMAL(12,2)")


def _dates(m, f):
    hits = [(n, c["name"]) for n, c in m.columns(f.table) if er._DATEY.search(snake(c["name"])) and er._TEXTY.match(c["type"])]
    day = [h for h in hits if re.search(r"date|birth|날짜", snake(h[1])) and not snake(h[1]).endswith("_at")]
    acts = [{"op": "type", "table": t, "column": c, "type": "DATE" if (t, c) in day else m.clock} for t, c in hits]
    return acts, f"{ck._some([c for _, c in hits])}를 날짜 타입으로 바꿔요"


def _numbers(m, f):
    return m.retype([(f.table, f.column)], "BIGINT") if not re.search(r"lat|lng|lon|coord|weight|height|width", snake(f.column)) else ([], "")


def _phones(m, f):
    names = re.findall(r"`([^`]+)\.([^`.]+)`", f.when)
    return m.retype([(n, c["name"]) for n, c in m.columns() if (n, c["name"]) in names], "VARCHAR(20)")


def _not_below_zero(m, f):
    return [{"op": "check", "table": f.table, "column": f.column, "expr": ">= 0"}], f"{f.column}가 0 이상인 값만 받게 해요"


def _password(m, f):
    return [{"op": "rename", "table": f.table, "column": f.column, "name": f"{f.column}{'_hash' if f.column == f.column.lower() else 'Hash'}"}], "해시를 넣는 칸이라고 이름을 바꿔요 (저장할 때 bcrypt·argon2로 바꾸는 것은 프로그램에서)"


def _pair(m, f):
    links = [r["column"] for r in m.erd["relations"] if r["from"] == f.table]
    return m.unique(f.table, *links) if len(links) == 2 else ([], "")


def _from_fix(m, f):
    """고치는 SQL이 `ADD UNIQUE (…)`로 이미 정해져 있는 것."""
    cols = re.search(r"ADD UNIQUE \(([^)]+)\)", f.fix)
    return m.unique(f.table, *(x.strip() for x in cols.group(1).split(","))) if cols else ([], "")


def _open_one(m, f):
    if m.mysql:
        return [], ""
    back = er._has(m.tables[f.table], er._BACK)
    return [_index(f.table, f.column, f"one_open_{snake(f.table)}", unique=True, where=[back, "IS NULL"])], "돌려주지 않은 기록은 물건 하나에 한 줄만 있게 막아요"


def _paid_once(m, f):
    status = next((c for _, c in m.columns(f.table) if re.search(r"status|state", snake(c["name"]))), None)
    word = re.search(r"\b\w*(?:APPROV|PAID|COMPLET|SUCCE|DONE)\w*\b", (status or {}).get("note", ""), re.I)
    if m.mysql or not word:
        return [], ""
    return [_index(f.table, f.column, f"one_paid_{snake(f.table)}", unique=True, where=[status["name"], f"= '{word.group(0)}'"])], f"{word.group(0)}인 결제는 하나만 있게 막아요"


def _key_scope(m, f):
    who = next((r["column"] for r in m.erd["relations"] if r["from"] == f.table), "")
    return ([{"op": "dropUnique", "table": f.table, "column": f.column}, *m.unique(f.table, who, f.column)[0]], f"{who}와 묶어서 겹치지 않게 바꿔요") if who else ([], "")


def _required(m, f):
    self_or_later = r"parent|assign|approv|cancel|offer|refund|end_|prev|next|manager|referr|supervis"      # 비어 있을 수 있는 관계
    must = {(r["from"], r["column"]) for r in m.erd["relations"] if r["from"] != r["to"] and not re.search(self_or_later, snake(r["column"]))}
    names = {(n, c["name"]) for n, c in m.columns() if not c.get("pk") and not c.get("notnull") and not ck._AUDIT.search(snake(c["name"]))
             and ((n, c["name"]) in must or re.search(r"^(?:amount|price|total_\w+|\w+_price|\w+_amount|status|email|name|title)$", snake(c["name"])))}
    return [{"op": "notnull", "table": n, "column": c} for n, c in sorted(names)], f"금액·상태·이름과 다른 표를 가리키는 칸처럼 꼭 있어야 할 칸 {len(names)}개를 비울 수 없게 해요"


def _changed_at(m, f):
    moving = [n for n, t in m.tables.items() if er._changes(t) and not er._has(t, r"updat|modif|수정")]
    ty = "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP" if m.mysql else f"{m.clock} NOT NULL DEFAULT CURRENT_TIMESTAMP"
    camel = lambda n: any(re.search(r"[a-z][A-Z]", c["name"]) for c in m.tables[n]["columns"])
    return [{"op": "add", "table": n, "column": "updatedAt" if camel(n) else "updated_at", "type": ty} for n in moving], f"{ck._some(moving)}에 updated_at을 넣어요" + ("" if m.mysql else " (고칠 때마다 갱신하는 것은 프로그램에서)")


def _indexes(m, f):
    lead = lambda t: {next(iter(ck._key(t)), ""), *(x[0].lower() for x in [*t.get("uniques", []), *t.get("indexes", []), *t.get("partial", [])] if x), *(c["name"].lower() for c in t["columns"] if c.get("unique"))}
    bare = [(r["from"], r["column"]) for r in m.erd["relations"] if not r["guess"] and r["column"].lower() not in lead(m.tables[r["from"]])]
    return [_index(t, c) for t, c in dict.fromkeys(bare)], f"외래 키 {len(set(bare))}개에 인덱스를 만들어요"


def _todo_index(m, f):
    return [_index(f.table, f.column)], f"{f.column}로 바로 찾을 수 있게 인덱스를 만들어요"


def _blank(m, f):
    hits = [(n, c["name"]) for n, c in m.columns() if c.get("blank") and c.get("notnull") and re.search(r"name|title|email|created_by|code", snake(c["name"]))]
    return [{"op": "default", "table": n, "column": c, "value": ""} for n, c in hits], f"{ck._some([c for _, c in hits])}의 빈 기본값을 빼요"


def _zones(m, f):
    return m.retype([(n, c["name"]) for n, c in m.columns() if re.fullmatch(r"TIMESTAMP(?:\(\d\))?(?:WITHOUTTIMEZONE)?", c["type"])], "TIMESTAMPTZ")


def _to_dim(m, f):
    stem = re.sub(r"_(?:key|sk)$", "", snake(f.column))
    to = next((n for n in m.tables if snake(n) in (f"dim_{stem}", f"{stem}_dim", f"dim_{stem}s") and m.key(n)), "")
    return ([{"op": "relation", "table": f.table, "column": f.column, "to": to}], f"{f.column}을 {to}에 이어요") if to else ([], "")


def _reserved(m, f):
    return [{"op": "renameTable", "table": f.table, "name": f"{f.table}s"}] if f"{f.table}s".lower() not in {n.lower() for n in m.tables} else [], f"표 이름을 {f.table}s로 바꿔요"


HOW = (
    (r"^기본 키가 없어요", _no_key), (r"외래 키가 하나도 없어요|이어지는 것 같은데", _relations), (r"^가리키는 쪽과 타입이", _same_type), (r"^돈을 .*로 저장", _all_money(er._FLOAT)), (r"^금액을 글자로", _all_money(er._TEXTY)),
    (r"^날짜를 글자로", _dates), (r"^숫자를 글자로", _numbers), (r"^번호를 숫자로", _phones), (r"0 아래로 내려갈", _not_below_zero), (r"^비밀번호를 그대로", _password), (r"짝이 두 번 들어갈", _pair),
    (r"두 번 가입할|두 번 들어갈 수|지갑이 여러 개|가 두 개 생길|두 사람이 예약될", _from_fix), (r"동시에 빌릴", _open_one), (r"결제 승인이 두 번", _paid_once), (r"키가 겹치면", _key_scope), (r"^꼭 있어야 할 칸", _required),
    (r"어느 표와도 이어져 있지 않아요$", _to_dim), (r"이 빌 수 있어요$", lambda m, f: ([{"op": "notnull", "table": f.table, "column": f.column}], f"{f.column}이 비지 않게 막아요. 비어 있는 줄에는 먼저 -1을 넣어야 해요")),
    (r"^이력의 끝을", lambda m, f: ([{"op": "add", "table": f.table, "column": "valid_to", "type": "DATE"}, {"op": "add", "table": f.table, "column": "is_current", "type": "BOOLEAN"}], "언제까지 맞는 값인지 적을 칸 둘을 넣어요")),
    (r"^살 때의 가격이", lambda m, f: ([{"op": "add", "table": f.table, "column": "unit_price", "type": "DECIMAL(12,2) NOT NULL"}], "살 때의 가격을 적을 unit_price 칸을 넣어요")),
    (r"^잡아 둔 채로", lambda m, f: ([{"op": "add", "table": f.table, "column": "expires_at", "type": m.clock}], "언제까지 잡아 두는지 적을 expires_at 칸을 넣어요")),
    (r"^어느 표의 번호인지", lambda m, f: ([{"op": "add", "table": f.table, "column": "ref_type", "type": "VARCHAR(20)"}], "무엇의 번호인지 적을 ref_type 칸을 넣어요")),
    (r"^언제 바뀌었는지", _changed_at), (r"인덱스가 없어요$", _indexes), (r"^할 일을 찾을 때마다", _todo_index), (r"빈 글자로 저장돼요", _blank), (r"^어느 나라 시각", _zones), (r"SQL이 이미 쓰는 낱말", _reserved),
)


def plan(erd: dict, found: list) -> list[dict]:
    """[{level, table, column, what, when, fix, why, acts, doing}] — acts가 비면 단추를 보이지 않는다."""
    m, out = _Made(erd), []
    for f in found:
        acts, doing = next((fn(m, f) for pat, fn in HOW if re.search(pat, f.what)), ([], ""))
        ok = 0 < len(acts) <= MAX_ACTS
        out.append({**f._asdict(), "acts": acts if ok else [], "doing": doing if ok else ""})
    return out
