"""ERD에 적힌 우리말 설명으로 표와 칸을 찾는다 (`-- 휴가 신청`, COMMENT ON, MySQL COMMENT).

정해 둔 낱말(sql_plan._WORD)은 백 개 남짓이라 큰 ERD의 표를 다 알지 못한다. 만든 사람이 적어 둔 이름이 가장 정확하다.
여러 낱말로 된 이름은 질문에서 붙여 쓴다("휴가 신청 건수" → "휴가신청 건수"). 그러면 뒤의 코드는 낱말 하나로 본다.
"""
from __future__ import annotations

import re

from ai_core import erd

_ID = r'(?:`[^`]+`|"[^"]+"|[\w가-힣$]+)'
_OF = rf"(?:{_ID}\s*\.\s*)*({_ID})"
_TAIL = re.compile(r"(?:테이블|정보|목록|내역|마스터|마스타|관리)$")
_SHORT = frozenset("일 월 주 년 해 달 날 수 건 개 명 번 회 곳 때 값 총 합 위 등".split())      # 이 말들은 질문에서 다른 뜻으로 쓴다
_END = r"(?=(?:들)?(?:이랑|에서|에게|으로|부터|까지|을|를|이|가|은|는|의|에|와|과|랑|도|로|만|인|별로|별|마다|당)?(?:\s|$|[,?.!]))"
RESERVED = frozenset("all analyse analyze and any array as asc asymmetric both case cast check collate column constraint create current_date current_role current_time current_timestamp current_user default deferrable desc distinct do else end except false fetch for foreign from grant group having in initially intersect into lateral leading limit localtime localtimestamp not null offset on only or order placing primary references returning select session_user some symmetric table then to trailing true union unique user using variadic when where window with".split())
_MYSQL = RESERVED | frozenset("change character condition database databases describe div explain force function groups if ignore index insert interval keys key kill left like lines load lock match natural option outer partition range rank read recursive regexp release rename repeat replace require right row rows schema separator set show sql starting system trigger update usage use values write".split())


def clean(note: str) -> str:
    """설명 → 이름. "결제 수단: CARD, BANK" → "결제 수단". 이름이 아니라 문장이면 ''"""
    name = re.split(r"[:(（\[/|,.;=★]|\s[-–—]\s|--", note or "")[0].strip()
    return name if re.fullmatch(r"[가-힣A-Za-z0-9 ]{1,16}", name) and re.search(r"[가-힣]", name) and name not in _SHORT and len(name.split()) <= 3 and not re.search(r"(?:니다|해요|돼요|있음|없음)$", name) else ""


def labels(ddl: str, parsed: dict) -> tuple[dict[str, str], dict[str, list[tuple[str, str]]]]:
    """({붙여 쓴 이름: 표}, {붙여 쓴 이름: [(표, 칸)]}). 두 표가 같은 이름이면 뺀다"""
    real = {t["name"].lower(): t for t in parsed["tables"]}
    said: dict[str, set[str]] = {}
    cols: dict[str, list[tuple[str, str]]] = {}

    def table(name: str, note: str) -> None:
        if (t := real.get(erd._bare(name).lower())) and (x := clean(note).replace(" ", "")):
            said.setdefault(x, set()).add(t["name"])
            if (short := _TAIL.sub("", x)) != x and len(short) >= 2:
                said.setdefault(short, set()).add(t["name"])

    def column(t: str, c: str, note: str) -> None:
        if (own := real.get(erd._bare(t).lower())) and (name := next((x["name"] for x in own["columns"] if x["name"].lower() == erd._bare(c).lower()), "")) and (x := clean(note).replace(" ", "")):
            if (own["name"], name) not in cols.setdefault(x, []):
                cols[x].append((own["name"], name))
    for m in re.finditer(rf"(?:^|\n)(?:[ \t]*--[ \t]*([^\n]*)\n)?[ \t]*CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?{_OF}\s*\([ \t]*(?:--[ \t]*([^\n]*))?", ddl, re.I):
        table(m.group(2), m.group(3) or m.group(1) or "")
    for m in re.finditer(rf"COMMENT\s+ON\s+TABLE\s+{_OF}\s+IS\s+'((?:[^']|'')*)'", ddl, re.I):
        table(m.group(1), m.group(2))
    for m in re.finditer(rf"CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?{_OF}\s*\(", ddl, re.I):
        if note := re.match(r"[^;']*?\bCOMMENT\s*=?\s*'((?:[^']|'')*)'", ddl[erd._body(ddl, m.end())[1]:], re.I):
            table(m.group(1), note.group(1))
    for (t, c), note in erd._notes(ddl).items():
        column(t, c, note)
    for m in re.finditer(rf"COMMENT\s+ON\s+COLUMN\s+(?:{_ID}\s*\.\s*)?({_ID})\s*\.\s*({_ID})\s+IS\s+'((?:[^']|'')*)'", ddl, re.I):
        column(m.group(1), m.group(2), m.group(3))
    return {x: next(iter(ts)) for x, ts in said.items() if len(ts) == 1}, cols


def join(query: str, db) -> str:
    """여러 낱말로 된 이름을 붙여 쓴다. 긴 이름부터"""
    names = sorted({*db.labels, *db.tags}, key=len, reverse=True)
    if not names:
        return query
    any_ = "|".join(r"\s*".join(map(re.escape, n)) for n in names)
    first, nl, rest = query.partition("\n")
    return re.sub(rf"(?<![가-힣A-Za-z])(?:{any_}){_END}", lambda m: re.sub(r"\s", "", m.group(0)), first) + nl + rest


def quote(sql: str, ddl: str) -> str:
    """대문자나 예약어라서 따옴표로 적은 이름은 SQL에서도 따옴표가 있어야 돈다 (`userId` → `"userId"`)"""
    mysql = bool(re.search(r"\bENGINE\s*=|\bAUTO_INCREMENT\b|`", ddl, re.I))
    if mysql:
        names = {n for n in re.findall(r"`([^`\n]+)`", ddl) if n.lower() in _MYSQL or not re.fullmatch(r"[\w가-힣$]+", n)}
    else:
        code = re.sub(r"'(?:[^']|'')*'|--[^\n]*", " ", ddl)
        names = {n for n in re.findall(r'"([^"\n]+)"', code) if n != n.lower() or n in RESERVED or not re.fullmatch(r"[\w가-힣]+", n)}
    names = {n for n in names if re.fullmatch(r"[\w가-힣$]+", n)}      # 띄어쓰기가 든 이름은 SQL 글만 보고는 찾을 수 없다
    if not names:
        return sql
    q = "`" if mysql else '"'
    pat = re.compile(r"'(?:[^']|'')*'|\"[^\"]*\"|`[^`]*`|--[^\n]*|(?<![\w가-힣$])(" + "|".join(map(re.escape, sorted(names, key=len, reverse=True))) + r")(?![\w가-힣$]|\s*\()")
    return pat.sub(lambda m: f"{q}{m.group(1)}{q}" if m.group(1) else m.group(0), sql)
