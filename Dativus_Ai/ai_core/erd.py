"""ERD 만들기 — SQL을 읽어 그리거나, 말로 부탁하면 모델이 이름만 채우고 나머지는 코드가 (순수 함수, 테스트 있음).

- CREATE TABLE이 있으면: 모델 없이 코드가 읽는다. 외래 키가 안 적혀 있으면 'user_id → users'처럼 이름으로 짐작하고 짐작이라 밝힌다
- 말로 부탁하면: 모델은 테이블·칼럼 이름과 '무엇에 딸렸는지'만 JSON으로. 기본 키·외래 키·자료형·SQL은 코드가 만든다
  (작은 모델에게 SQL을 통째로 맡기면 없는 테이블을 가리키거나 자료형이 빠진다)
그림은 화면이 그린다 (dativus-frontend/src/components/ErdCard.jsx). 여기서는 자료만 준다.
"""
from __future__ import annotations

import re

LIST_TABLES = 15                                 # 이보다 많으면 채팅에 표를 하나하나 적지 않는다
MAX_TABLES, MAX_COLUMNS = 200, 120
MAKE_TABLES, MAKE_COLUMNS = (3, 7), (2, 6)       # 모델에게 맡길 때

_WORD = r"(?:\bERD\b|이알디|(?:테이블|DB|디비|데이터베이스|데이터\s*베이스)\s*(?:관계도|설계도|구조도|다이어그램)|개체\s*관계도)"
_MAKE = r"(?:그려|그릴|만들|제작|짜\s*줘|짜\s*봐|설계|뽑아|작성|보여|생성|부탁|바꿔|변환|해\s*줘|로\s*줘)"
_NOT_RE = re.compile(r"(?:방법|하는\s*법|그리는\s*법|만드는\s*법|툴|도구|프로그램|사이트|추천|차이|뭐야|뭔지|무엇|이란|설명)")
_DDL_RE = re.compile(r"\bCREATE\s+TABLE\b", re.I)


def has_ddl(query: str) -> bool:
    return bool(_DDL_RE.search(query or ""))


def is_erd(query: str) -> bool:
    q = query or ""
    if has_ddl(q):
        said = _DDL_RE.split(q)[0] + " " + q.rsplit(")", 1)[-1]      # SQL 앞뒤의 말만 본다
        if re.search(r"오류|에러|error|안\s*돼|안\s*되", said, re.I):
            return False                                                # 돌아가지 않는 SQL은 코딩 담당이 본다
        return bool(re.search(_WORD, said, re.I) or re.search(r"그려|그림|관계도|다이어그램|시각화|봐\s*줘|봐\s*줄래|검토|리뷰|문제|괜찮|어때|설계|맞아|맞나", said)) or not said.strip(" ;`\n")
    return len(q) <= 300 and bool(re.search(_WORD, q, re.I)) and bool(re.search(_MAKE, q)) and not _NOT_RE.search(q)


# ── SQL 읽기 ──────────────────────────────────────────────────

_NAME = r"(?:`[^`]+`|\"[^\"]+\"|\[[^\]]+\]|[\w가-힣$]+)"
_QNAME = rf"(?:{_NAME}\s*\.\s*)*({_NAME})"
_CREATE_RE = re.compile(rf"CREATE\s+(?:TEMP(?:ORARY)?\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?{_QNAME}\s*\(", re.I)
_FK_RE = re.compile(rf"FOREIGN\s+KEY\s*(?:{_NAME}\s*)?\(([^)]+)\)\s*REFERENCES\s+{_QNAME}\s*(?:\(([^)]+)\))?", re.I)
_REF_RE = re.compile(rf"\bREFERENCES\s+{_QNAME}\s*(?:\(([^)]+)\))?", re.I)
_ALTER_RE = re.compile(rf"ALTER\s+TABLE\s+(?:ONLY\s+)?(?:IF\s+EXISTS\s+)?{_QNAME}\s+([^;]*)", re.I)
_UNIQUE_INDEX_RE = re.compile(rf"CREATE\s+UNIQUE\s+INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:{_NAME}\s+)?ON\s+{_QNAME}\s*(?:USING\s+\w+\s*)?\(([^()]+)\)", re.I)
_INDEX_RE = re.compile(rf"CREATE\s+(?:UNIQUE\s+)?(?:(?:NON)?CLUSTERED\s+)?INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?(?:{_NAME}\s+)?ON\s+(?:ONLY\s+)?{_QNAME}\s*(?:USING\s+\w+\s*)?\((.+?)\)\s*(;|$|WHERE[^;]*|INCLUDE|WITH|TABLESPACE|\n)", re.I | re.S)
_CONSTRAINT_RE = re.compile(rf"^(?:CONSTRAINT\s+{_NAME}\s+)?(PRIMARY\s+KEY|FOREIGN\s+KEY|UNIQUE|CHECK|KEY(?!\s+(?:N?VARCHAR2?|N?CHAR|TEXT|(?:BIG|SMALL|TINY)?INT|INTEGER|NUMBER|NUMERIC)\b\s*(?:\(\s*\d|NOT|NULL|DEFAULT|$))|INDEX|FULLTEXT|SPATIAL|EXCLUDE|LIKE)\b", re.I)


def _bare(name: str) -> str:
    return name.strip().strip("`\"'[]").strip()


def snake(name: str) -> str:
    """StudentId → student_id. 이름 짓는 방식이 달라도 같은 규칙으로 보게."""
    return re.sub(r"(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])", "_", name).lower()


_NOTE_RE = re.compile(rf"^\s*,?\s*({_NAME})\s+[A-Za-z][^\n]*?(?:--\s*|/\*\s*|\bCOMMENT\s+')([^\n]*?)(?:\*/|'|$)", re.I)


def _notes(sql: str) -> dict[tuple[str, str], str]:
    """(표, 칸) → 옆에 적은 설명 (`status VARCHAR(10), -- HOLD / SOLD`)."""
    out, table = {}, ""
    for line in sql.split("\n"):
        if m := _CREATE_RE.search(line + "("):
            table, line = _bare(m.group(1)).lower(), line[m.end():]
        head, dash, _ = line.partition("--")
        if dash and len(parts := [p for p in _split(head) if p.strip()]) > 1:      # 한 줄에 칸이 여럿이면 설명은 마지막 칸의 것
            line = f"{parts[-1].strip()}, {line[len(head):]}"
        if table and (n := _NOTE_RE.match(line)):
            out[(table, _bare(n.group(1)).lower())] = n.group(2).strip()
    return out


def _strip_comments(sql: str) -> str:
    out, i = [], 0
    for m in re.finditer(r"'(?:[^']|'')*'|/\*.*?\*/|--[^\n]*|(?m:^\s*#[^\n]*)", sql, re.S):
        out.append(sql[i:m.start()])
        out.append(m.group(0) if m.group(0).startswith("'") else " ")
        i = m.end()
    return "".join(out) + sql[i:]


def _body(sql: str, start: int) -> tuple[str, int]:
    """여는 괄호 바로 뒤에서 시작해 짝이 맞는 닫는 괄호까지. 안 닫혔으면 끝까지."""
    depth, quote = 1, False
    for i in range(start, len(sql)):
        c = sql[i]
        if c == "'":
            quote = not quote
        elif not quote and c == "(":
            depth += 1
        elif not quote and c == ")":
            depth -= 1
            if depth == 0:
                return sql[start:i], i + 1
    return sql[start:], len(sql)


def _split(body: str) -> list[str]:
    parts, depth, quote, cur = [], 0, False, ""
    for c in body:
        if c == "'":
            quote = not quote
        if not quote:
            depth += (c == "(") - (c == ")")
            if c == "," and depth == 0:
                parts.append(cur)
                cur = ""
                continue
        cur += c
    return [p.strip() for p in parts + [cur] if p.strip()]


def parse_ddl(sql: str) -> dict:
    """{tables: [{name, label, columns: [{name, type, pk, fk, unique, check}], uniques: [[칸…]]}], relations: [{from, column, to, guess}]}"""
    notes = _notes(sql or "")
    sql = _strip_comments(sql or "")
    tables, rels = [], []
    for m in list(_CREATE_RE.finditer(sql))[:MAX_TABLES]:
        name = _bare(m.group(1))
        cols, pk, uniques, checks, indexes, joint = [], set(), [], "", [], set()
        names = lambda s: [_bare(re.sub(r"\s+(ASC|DESC)$|\(\d+\)$", "", x.strip(), flags=re.I)) for x in s.split(",")]
        for part in _split(_body(sql, m.end())[0]):
            part = re.sub(r"\s+", " ", part)
            if c := _CONSTRAINT_RE.match(part):
                kind = re.sub(r"\s+", " ", c.group(1).upper())
                if kind == "PRIMARY KEY" and (k := re.search(r"\(([^)]*)\)", part)):
                    pk |= {_bare(re.sub(r"\s+(ASC|DESC)$", "", x.strip(), flags=re.I)) for x in k.group(1).split(",")}
                elif re.search(r"\bUNIQUE\b", part, re.I) and (k := re.search(r"\(((?:[^()]|\(\d+\))*)\)", part)):
                    uniques.append(names(k.group(1)))
                elif kind in ("KEY", "INDEX") and (k := re.search(r"\(((?:[^()]|\(\d+\))*)\)", part)):
                    indexes.append(names(k.group(1)))
                elif kind == "CHECK":
                    checks += " " + part
                elif kind == "FOREIGN KEY" and (f := _FK_RE.search(part)):
                    rels.append(_fk(name, f, joint))
                continue
            cm = re.match(rf"({_NAME}|'\w+')\s*([A-Za-z]\w*(?:\s+(?:VARYING|PRECISION|UNSIGNED))?\s*(?:\([^)]*\))?)?", part, re.I)
            if not cm or len(cols) >= MAX_COLUMNS:
                continue
            col = _bare(cm.group(1))
            rest = re.sub(r"'(?:[^']|'')*'", "", part[cm.end(1):])
            if re.search(r"\bPRIMARY\s+KEY\b", rest, re.I):
                pk.add(col)
            if r := _REF_RE.search(rest):
                rels.append({"from": name, "column": col, "to": _bare(r.group(1)), "guess": False})
            ty = re.sub(r"\s+", "", cm.group(2) or "").upper()
            cols.append({"name": col, "type": ty, "unique": bool(re.search(r"\bUNIQUE\b", rest, re.I)),
                         "check": bool(re.search(r"\bCHECK\b", rest, re.I)) or ty.startswith("ENUM"),
                         "notnull": bool(re.search(r"\bNOT\s+NULL\b", rest, re.I)), "blank": bool(re.search(r"\bDEFAULT\s+(?:N?'')", part, re.I)),
                         "note": " ".join([notes.get((name.lower(), col.lower()), ""), *re.findall(r"'([^']*)'", part)])})
        for c in cols:
            c["pk"] = c["name"] in pk or c["name"].lower() in {k.lower() for k in pk}
            c["joint"] = c["name"].lower() in joint
            if inside := re.search(rf"(?<!\w){re.escape(c['name'])}\"?\s+IN\s*\(([^)]*)\)", checks, re.I):
                c["note"] += " " + inside.group(1)
            c["check"] = c["check"] or bool(re.search(rf"(?<!\w){re.escape(c['name'])}(?!\w)", checks, re.I))
        if cols:
            tables.append({"name": name, "label": "", "columns": cols, "uniques": uniques, "indexes": indexes, "plain": list(indexes), "partial": []})
    pieces = {_bare(m.group(1)).lower() for m in re.finditer(rf"ATTACH\s+PARTITION\s+{_QNAME}", sql, re.I)}      # 나눠 담은 조각은 표 하나다
    tables = [t for t in tables if t["name"].lower() not in pieces]
    for m in _ALTER_RE.finditer(sql):             # 나중에 더한 칸: ADD COLUMN x INT, 오라클의 ADD (a INT, b INT)
        t = next((t for t in tables if t["name"].lower() == _bare(m.group(1)).lower()), None)
        for part in _split(m.group(2)) if t else []:
            if not (a := re.match(r"\s*ADD\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?([\s\S]*)$", part, re.I)):
                continue
            for one in _split(a.group(1).strip()[1:-1]) if a.group(1).strip().startswith("(") and a.group(1).strip().endswith(")") else [a.group(1)]:
                if not _CONSTRAINT_RE.match(one.strip()) and re.match(rf"\s*{_NAME}\s+[A-Za-z]", one):
                    late = parse_ddl(f"CREATE TABLE {m.group(1)} ({one});")
                    for c in (late["tables"] or [{"columns": []}])[0]["columns"]:
                        if c["name"].lower() not in {x["name"].lower() for x in t["columns"]}:
                            t["columns"].append(c)
                            if r := _REF_RE.search(one):
                                rels.append({"from": t["name"], "column": c["name"], "to": _bare(r.group(1)), "guess": False})
    for m in _ALTER_RE.finditer(sql):
        for f in _FK_RE.finditer(m.group(2)):
            joint: set[str] = set()
            rels.append(_fk(_bare(m.group(1)), f, joint))
            for t in tables:
                if joint and t["name"].lower() == rels[-1]["from"].lower():
                    for c in t["columns"]:
                        c["joint"] = c["joint"] or c["name"].lower() in joint
        if k := re.search(r"PRIMARY\s+KEY\s*\(([^()]+)\)", m.group(2), re.I):      # pg_dump는 기본 키를 표 밖에 따로 적는다
            keys = {_bare(x).lower() for x in k.group(1).split(",")}
            for t in tables:
                if t["name"].lower() == _bare(m.group(1)).lower():
                    for c in t["columns"]:
                        c["pk"] = c["pk"] or c["name"].lower() in keys
        if m2 := re.search(r"UNIQUE\s*(?:KEY|INDEX)?\s*(?:" + _NAME + r"\s*)?\(([^()]+)\)", m.group(2), re.I):
            for t in tables:
                if t["name"].lower() == _bare(m.group(1)).lower():
                    t["uniques"].append([_bare(x) for x in m2.group(1).split(",")])
    for m in _UNIQUE_INDEX_RE.finditer(sql):
        for t in tables:
            if t["name"].lower() == _bare(m.group(1)).lower():
                # Oracle은 조건을 CASE로 적는다: (CASE WHEN status = 'APPROVED' THEN reservation_id END)
                t["uniques"].append([_bare(re.sub(r"^.*\bTHEN\s+(\w+)\s+END\s*$", r"\1", x.strip(), flags=re.I | re.S)) for x in m.group(2).split(",")])
    for m in _INDEX_RE.finditer(sql):
        for t in tables:
            if t["name"].lower() == _bare(m.group(1)).lower():
                part = m.group(3).upper().startswith("WHERE") or re.search(r"\bCASE\b", m.group(2), re.I)
                t["partial" if part else "indexes"].append(re.findall(r"\w+", m.group(2) + (m.group(3) if part else "")))
                t["plain"] += [] if part or re.match(r"CREATE\s+UNIQUE", m.group(0), re.I) else [t["indexes"][-1]]
    done = _finish(tables, rels)
    done["dropped"] = max(0, len(_CREATE_RE.findall(sql)) - MAX_TABLES)
    done["oracle"] = bool(re.search(r"\bN?VARCHAR2\b|\bNUMBER\s*\(|\bSYSDATE\b", sql, re.I))
    done["mysql"] = bool(re.search(r"\bENGINE\s*=\s*InnoDB|AUTO_INCREMENT|`", sql, re.I))
    done["postgres"] = bool(re.search(r"\b(?:BIG)?SERIAL\b|\bJSONB\b|gen_random_uuid|uuid_generate|\bTIMESTAMPTZ\b|USING\s+btree|\bCREATE\s+TYPE\b", sql, re.I))
    return done


def _fk(table: str, m, joint: set) -> dict:
    """FOREIGN KEY 절 → 관계 하나. 여러 칸을 묶은 것은 부모의 이름이 든 칸(seat_id → seat)을 대표로 적고, 묶인 칸을 joint에 담는다."""
    cols, to = [_bare(x) for x in m.group(1).split(",")], _bare(m.group(2))
    if len(cols) > 1:
        joint |= {c.lower() for c in cols}
    main = next((c for c in cols if _singular(to) in snake(c)), cols[0])
    return {"from": table, "column": main, "to": to, "guess": False}


def _singular(name: str) -> str:
    n = name.lower()
    if re.search(r"(?:mov|cook|zomb|calor|rook|ser)ies$", n):      # movies는 movy가 아니다
        return n if n.endswith("series") else n[:-1]
    if n.endswith("ies") and len(n) > 4:
        return n[:-3] + "y"
    if re.search(r"(?:ss|x|ch|sh)es$", n):
        return n[:-2]
    return n[:-1] if n.endswith("s") and not n.endswith(("ss", "us", "is")) else n


def _finish(tables: list[dict], rels: list[dict]) -> dict:
    """이름을 맞추고, 없는 테이블을 가리키는 관계를 빼고, 적히지 않은 관계는 칼럼 이름으로 짐작한다."""
    seen: dict[str, dict] = {}
    for t in tables:
        seen.setdefault(t["name"].lower(), t)
    tables = list(seen.values())
    by_single = {_singular(k): t for k, t in seen.items()}
    out, used = [], set()
    for r in rels:
        a, b = seen.get(r["from"].lower()), seen.get(r["to"].lower())
        if not a or not b:
            continue
        col = next((c for c in a["columns"] if c["name"].lower() == r["column"].lower()), None)
        key = (a["name"], r["column"].lower())
        if col and key not in used:
            used.add(key)
            col["fk"] = b["name"]
            out.append({"from": a["name"], "column": col["name"], "to": b["name"], "guess": r["guess"]})
    for t in tables:
        for c in t["columns"]:
            c.setdefault("fk", "")
            m = re.fullmatch(r"(.+?)_?id", c["name"].lower())
            if c["fk"] or not m or not re.search(r"_id$|[a-z]Id$", c["name"]):
                continue
            to = by_single.get(_singular(re.sub(r"_$", "", m.group(1))))
            if not to:                       # 이름은 달라도 다른 표의 기본 키와 똑같은 칸 (session_id → auth_session.session_id)
                same = [] if re.search(r"event|message|trace|request", c["name"].lower()) else [x for x in tables if [k["name"].lower() for k in x["columns"] if k.get("pk")] == [c["name"].lower()]]
                to = same[0] if len(same) == 1 and c["name"].lower() != "id" else None
            if c.get("joint"):
                continue
            if to and to is not t:
                c["fk"] = to["name"]
                out.append({"from": t["name"], "column": c["name"], "to": to["name"], "guess": True})
    return {"tables": tables, "relations": out}


# ── 말로 부탁한 것: 모델은 이름만 ─────────────────────────────

def schema() -> dict:
    snake = {"type": "string", "pattern": "^[a-z][a-z0-9_]{1,24}$"}
    table = {"type": "object",
             "properties": {"name": snake, "korean": {"type": "string", "maxLength": 12},
                            "columns": {"type": "array", "items": snake, "minItems": MAKE_COLUMNS[0], "maxItems": MAKE_COLUMNS[1]},
                            "belongs_to": {"type": "array", "items": snake, "maxItems": 3}},
             "required": ["name", "korean", "columns", "belongs_to"]}
    return {"type": "object", "properties": {"tables": {"type": "array", "items": table, "minItems": MAKE_TABLES[0], "maxItems": MAKE_TABLES[1]}},
            "required": ["tables"]}


def prompt(query: str) -> tuple[str, str]:
    system = ("당신은 데이터베이스 설계자입니다. 질문에 맞는 테이블을 JSON으로만 답하세요.\n"
              "- name: 영어 복수형 소문자 (users, orders)\n- korean: 한국어 이름 (회원, 주문)\n"
              "- columns: 그 테이블만의 칼럼 이름, 영어. id와 다른 테이블을 가리키는 _id 칼럼은 쓰지 말 것\n"
              "- belongs_to: 이 테이블이 딸린 다른 테이블의 name. 없으면 []\n"
              "예: 블로그 → {\"tables\":[{\"name\":\"users\",\"korean\":\"회원\",\"columns\":[\"email\",\"nickname\"],\"belongs_to\":[]},"
              "{\"name\":\"posts\",\"korean\":\"글\",\"columns\":[\"title\",\"content\"],\"belongs_to\":[\"users\"]},"
              "{\"name\":\"comments\",\"korean\":\"댓글\",\"columns\":[\"content\"],\"belongs_to\":[\"posts\",\"users\"]}]}")
    return system, f"질문: {query[:300]}"


_TYPES = ((r"(?:_at|_time|datetime)$", "TIMESTAMP"), (r"(?:date|birthday|birth)$|_on$", "DATE"), (r"^(?:is|has|can)_", "BOOLEAN"),
          (r"(?:content|description|body|memo|comment|address|bio|message)$", "TEXT"), (r"(?:price|amount|total|cost|fee|salary|balance)$", "DECIMAL(12,2)"),
          (r"(?:rating|score|rate)$", "DECIMAL(3,1)"),
          (r"(?:count|limit|quantity|qty|stock|age|number|order|level|capacity|duration|year|point|points|views|size|floor)$", "INT"))


def type_of(col: str) -> str:
    if re.search(r"(?:phone|order|card|account|room|seat|tracking|serial)_number$", col):
        return "VARCHAR(50)"
    return next((t for pat, t in _TYPES if re.search(pat, col)), "VARCHAR(255)")


def from_model(data: dict) -> dict:
    """모델이 준 이름으로 테이블·관계를 만든다. 쓸 수 없으면 tables가 빈다."""
    raw, names = [], {}
    for t in (data.get("tables") if isinstance(data, dict) else None) or []:
        name = re.sub(r"[^a-z0-9_]", "", str(t.get("name") or "").lower()) if isinstance(t, dict) else ""
        if not name or _singular(name) in names:
            continue
        names[_singular(name)] = name
        raw.append((name, t))
    tables, rels = [], []
    for name, t in raw:
        cols = [{"name": "id", "type": "BIGINT", "pk": True}]
        for p in t.get("belongs_to") or []:
            to = names.get(_singular(str(p).lower()))
            fk = f"{_singular(to)}_id" if to else ""
            if to and to != name and all(c["name"] != fk for c in cols):
                cols.append({"name": fk, "type": "BIGINT", "pk": False})
                rels.append({"from": name, "column": fk, "to": to, "guess": False})
        for c in t.get("columns") or []:
            c = re.sub(r"[^a-z0-9_]", "", str(c).lower())
            ref = names.get(_singular(c[:-3])) if c.endswith("_id") else None
            if ref and ref != name and all(x["name"] != c for x in cols):      # 쓰지 말랬는데 쓴 외래 키도 살린다
                cols.append({"name": c, "type": "BIGINT", "pk": False})
                rels.append({"from": name, "column": c, "to": ref, "guess": False})
            elif c and not c.endswith("_id") and c != "id" and all(x["name"] != c for x in cols):
                cols.append({"name": c, "type": type_of(c), "pk": False})
        if all(c["name"] != "created_at" for c in cols):
            cols.append({"name": "created_at", "type": "TIMESTAMP", "pk": False})
        label = re.sub(r"[^가-힣A-Za-z0-9 ]", "", str(t.get("korean") or "")).strip()
        tables.append({"name": name, "label": label, "columns": cols})
    if len(tables) < 2:
        return {"tables": [], "relations": []}
    kept = _acyclic(rels)
    dropped = {(r["from"], r["column"]) for r in rels} - {(r["from"], r["column"]) for r in kept}
    for t in tables:
        t["columns"] = [c for c in t["columns"] if (t["name"], c["name"]) not in dropped]
    return _finish(tables, kept)


def _acyclic(rels: list[dict]) -> list[dict]:
    """서로 딸렸다고 한 것(users ↔ orders)은 한쪽만 남긴다. 그대로 두면 SQL을 만들 순서가 없다.
    사람 테이블은 보통 딸리는 쪽이 아니라서 맨 나중에 본다."""
    up: dict[str, set] = {}

    def reaches(a: str, b: str, seen=None) -> bool:
        seen = seen or set()
        return a == b or any(n not in seen and reaches(n, b, seen | {a}) for n in up.get(a, ()))
    kept = []
    for r in sorted(rels, key=lambda r: bool(re.match(r"(?:users?|members?|customers?|accounts?)$", r["from"]))):
        if not reaches(r["to"], r["from"]):
            up.setdefault(r["from"], set()).add(r["to"])
            kept.append(r)
    return kept


def to_sql(erd: dict) -> str:
    """부모 테이블부터 CREATE TABLE. _acyclic을 거친 것만 받는다."""
    fk = {(r["from"], r["column"]): r["to"] for r in erd["relations"]}
    left, done, out = list(erd["tables"]), set(), []
    while left:
        t = next((t for t in left if all(fk.get((t["name"], c["name"])) in (None, *done) for c in t["columns"])), left[0])
        left.remove(t)
        done.add(t["name"])
        lines = []
        for c in t["columns"]:
            to = fk.get((t["name"], c["name"]))
            lines.append(f"  {c['name']} {c['type']}" + (" PRIMARY KEY" if c.get("pk") else "")
                         + (" NOT NULL UNIQUE" if c.get("unique") else "")
                         + (f" NOT NULL REFERENCES {to}(id)" if to else "")
                         + (" DEFAULT CURRENT_TIMESTAMP" if c["name"] in ("created_at", "updated_at") else "")
                         + (f" CHECK ({c['name']} >= 0)" if c.get("check") else ""))
        lines += [f"  UNIQUE ({', '.join(u)})" for u in t.get("uniques", [])]
        out.append(f"CREATE TABLE {t['name']} (" + (f"  -- {t['label']}" if t["label"] else "") + "\n" + ",\n".join(lines) + "\n);")
    return "\n\n".join(out)


# ── 답 ────────────────────────────────────────────────────────

def _title(query: str) -> str:
    t = re.split(_WORD, _DDL_RE.split(query or "")[0], maxsplit=1, flags=re.I)[0]
    t = re.sub(r"\s*(?:의|용|을|를|에\s*대한|위한|좀|하나)?\s*$", "", re.sub(r"\s+", " ", t)).strip(" ,.;:`")
    return f"{t[:24]} ERD" if t else "ERD"


def source(erd: dict, query: str) -> str:
    """편집 화면에서 열 SQL. 붙여 넣은 것이면 원래 글 그대로, 말로 부탁한 것이면 초안."""
    if not has_ddl(query):
        return to_sql(erd)
    if fences := re.findall(r"```[ \t]*\w*[ \t]*\n([\s\S]*?)```", query):
        return "\n\n".join(f.strip() for f in fences if has_ddl(f))[:200_000]
    text = query[_DDL_RE.search(query).start():]
    return text[:max(text.rfind(";"), text.rfind(")")) + 1][:200_000]


def dashboard(erd: dict, query: str, issues: list[dict] = ()) -> dict:
    title = _title(query)
    return {"title": title, "description": "", "charts": [{"id": "erd", "chartType": "erd", "title": title, "data": [],
                                                           "tables": erd["tables"], "relations": erd["relations"], "issues": list(issues), "sql": source(erd, query) if erd["tables"] else ""}]}


def _say(name: str, label: str) -> str:
    return f"{name}({label})" if label else name


def answer(erd: dict, from_sql: bool, review: str = "", improved: list[str] = ()) -> str:
    tables, rels = erd["tables"], erd["relations"]
    label = {t["name"]: t["label"] for t in tables}
    lines = [f"테이블 {len(tables)}개, 관계 {len(rels)}개로 ERD를 그렸어요. 오른쪽 캔버스에서 볼 수 있어요.", ""]
    if erd.get("dropped"):
        lines += [f"표가 많아서 앞의 {MAX_TABLES}개만 읽었어요. 나머지 {erd['dropped']}개는 나눠서 붙여 넣어 주세요.", ""]
    big = len(tables) > LIST_TABLES                  # 큰 설계는 목록 대신, 많이 이어진 표만
    if big:
        links = {t["name"]: sum(t["name"] in (r["from"], r["to"]) for r in rels) for t in tables}
        hubs = sorted(links, key=lambda n: -links[n])[:5]
        lines += [f"가장 많이 이어진 표: {', '.join(f'**{_say(n, label[n])}** {links[n]}곳' for n in hubs)}", "", "캔버스에서 “크게 보기”를 누르고 표를 누르면, 그 표와 이어진 것만 도드라져 보여요."]
    for t in [] if big else tables:
        up = [r["to"] for r in rels if r["from"] == t["name"]]
        lines.append(f"- **{_say(t['name'], t['label'])}**" + (f" → {', '.join(_say(u, label[u]) for u in dict.fromkeys(up))}" if up else ""))
    if any(r["guess"] for r in rels):
        lines += ["", "점선은 외래 키가 SQL에 없어서 칼럼 이름으로 짐작한 관계예요."]
    if improved:
        lines += ["", "**미리 넣어 둔 것**", "", *[f"- {x}" for x in improved]]
    if review:
        lines += ["", review]
    if not from_sql:
        lines += ["", "```sql", to_sql(erd), "```", "",
                  "초안이에요. 이 SQL을 고쳐서 “ERD로 그려줘”와 함께 붙여 넣으면 다시 그려 드려요."]
    return "\n".join(lines)


NO_TABLE = "CREATE TABLE 문에서 테이블을 읽지 못했어요. 괄호가 빠지지 않았는지 확인해 주세요."
FAILED = "이번에는 테이블을 만들지 못했어요. 무엇을 저장할지 조금 더 적어 주시면 다시 해 볼게요. (예: 회원, 상품, 주문이 있는 쇼핑몰 ERD 그려줘)"
