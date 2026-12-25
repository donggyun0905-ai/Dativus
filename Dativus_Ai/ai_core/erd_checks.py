"""ERD 봐주기의 두 번째 묶음 — 실제 설계를 다른 개발자들이 검토하며 짚은 것에서 모았다 (12/25, 순수 함수).

첫 묶음(erd_review.py)은 표 하나만 보면 아는 것이 많고, 여기는 표 사이·칸의 설명·인덱스를 함께 본다.
같은 문제가 여러 표에 있으면 처음부터 하나로 묶어 말한다. 큰 설계에서 목록이 길어지면 아무도 안 읽는다.
"""
from __future__ import annotations

import re

from ai_core.erd import _singular, snake

_AUDIT = re.compile(r"^(?:id|created|updated|modified|inserted|deleted)(?:_(?:at|on|by|date|time))?$|^(?:date_)?(?:created|modified)$|^version$")
_TRACE = re.compile(r"log|history|event|usage|audit|archive|backup|snapshot|이력|기록|로그")
_OUTSIDE = re.compile(r"^(?:tx|transaction|trx|event|trace|span|request|correlation|external|ext|session|group|batch|message|msg|token|family|key|device|client|api|google|facebook|kakao|naver|apple|github|stripe|paypal|pg|provider|oauth|social|"
                      r"chat|channel|thread|national|tax|unique|public|short|legacy|old|new|row|line|serial|doc|file|image|template|campaign|track(?:ing)?|order|invoice|receipt|reference|ref|source|target|aggregate|entity|object|resource|parent|root|owner|item|record)$|"
                      r"_key$|(?:_|^)(?:tx|trx|external|ext|provider|google|facebook|kakao|stripe|oauth|pg)(?:_|$)")
_HOLD = re.compile(r"\b(?:HOLD|HELD|LOCKED|RESERVED|PENDING_PAYMENT|PAYMENT_PENDING|AWAITING_PAYMENT)\b|선점|임시", re.I)
_UNTIL = re.compile(r"expir|until|deadline|valid_to|timeout|ttl|만료|기한")
_LINE = re.compile(r"^(?:order|reservation|booking|purchase|invoice|rental|contract|subscription|주문|예약)")


def _some(xs, n: int = 3) -> str:
    xs = list(dict.fromkeys(xs))
    return ", ".join(f"`{x}`" for x in xs[:n]) + (f" 외 {len(xs) - n}개" if len(xs) > n else "")


def _key(t: dict) -> list[str]:
    return [c["name"].lower() for c in t["columns"] if c.get("pk")]


def _one_only(t: dict) -> list[set]:
    return [s for s in [set(_key(t)), *({c["name"].lower()} for c in t["columns"] if c.get("unique")), *({x.lower() for x in u} for u in t.get("uniques", []))] if s]


def _find(t: dict, pat: str) -> dict | None:
    return next((c for c in t["columns"] if re.search(pat, snake(c["name"]))), None)


def check(erd: dict, tables: dict[str, dict], fks: dict[str, list], add) -> None:
    for rule in (_no_keys_at_all, _no_parent, _which_table, _idempotency, _paid_twice, _all_nullable, _held_forever, _same_twice, _crossed, _computed, _digits, _twins, _flag_and_date, _moving_key, _name_as_key, _blank, _indexes, _clock):
        rule(erd, tables, fks, add)


def _no_keys_at_all(erd, tables, fks, add):
    if len(tables) < 3 and not erd["relations"] or any(not r["guess"] for r in erd["relations"]):
        return
    r = next(iter(erd["relations"]), None)
    add("위험", r["from"] if r else next(iter(tables)), r["column"] if r else "", "외래 키가 하나도 없어요", "없는 회원의 주문이 들어가도 DB가 막지 않아요. 회원을 지우면 주인 없는 자료가 남고, 조인하면 조용히 사라져요.",
        f"ALTER TABLE {r['from']} ADD FOREIGN KEY ({r['column']}) REFERENCES {r['to']}({next(iter(_key(tables[r['to']])), 'id')});" if r else "이어지는 칸마다 FOREIGN KEY (칸) REFERENCES 표(기본 키)", "주석이나 이름으로만 적어 둔 관계는 DB가 지켜 주지 않아요. 일부러 뺐다면 대신 확인하는 작업이 필요해요.")


def _no_parent(erd, tables, fks, add):
    """여러 표가 같은 번호를 쓰는데 그 번호의 주인 표가 없다."""
    linked = {(r["from"], r["column"]) for r in erd["relations"]}
    own = {k for t in tables.values() for k in _key(t)[:1]}
    seen: dict[str, list[str]] = {}
    for n, t in tables.items():
        for c in t["columns"]:
            s = snake(c["name"])
            if s.endswith("_id") and s != "id" and not c.get("pk") and not c.get("joint") and (n, c["name"]) not in linked and not _OUTSIDE.search(s[:-3]) and c["name"].lower() not in own:
                seen.setdefault(s, []).append(n)
    for col, where in seen.items():
        if len(where) >= 2:
            add("주의", where[0], next(c["name"] for c in tables[where[0]]["columns"] if snake(c["name"]) == col), f"`{col}`가 가리키는 표가 없어요", f"{_some(where)}가 이 번호를 쓰는데, 번호의 주인이 누구인지 적어 둔 표가 없어요. 없는 번호가 들어가도 모르고, 이름이나 권한을 붙일 데도 없어요.",
                f"CREATE TABLE {col[:-3]}s ({col} … PRIMARY KEY, …);  -- 그리고 각 표에 외래 키", "다른 시스템이 관리하는 번호면 그대로 두고, 그렇다고 설명을 적어 두세요.")


def _which_table(erd, tables, fks, add):
    for n, t in tables.items():
        c = _find(t, r"^(?:ref|reference|target|object|entity|resource|related|subject|owner|parent_object)_id$")
        if c and not c.get("fk") and not c.get("pk") and _singular(snake(n)) != snake(c["name"])[:-3] and not any(_singular(snake(x)) == snake(c["name"])[:-3] for x in tables) and not _find(t, r"(?:ref|reference|target|object|entity|resource|related|subject|aggregate|owner)\w*_(?:type|kind|table)$"):
            add("주의", n, c["name"], "어느 표의 번호인지 알 수 없어요", f"`{c['name']}`가 5일 때 주문 5번인지 회원 5번인지 구별할 방법이 없어요.", "ref_type VARCHAR(20) NOT NULL CHECK (ref_type IN ('ORDER', 'USER'))  -- 쓰는 표 이름으로", "여러 표를 가리켜야 하면 종류를 함께 적고, 한 표만 가리키면 외래 키로 바꾸세요.")


def _idempotency(erd, tables, fks, add):
    for n, t in tables.items():
        c = _find(t, r"idempot|^request_key$|^client_key$|멱등")
        if c and {c["name"].lower()} in _one_only(t) and not c.get("pk") and fks[n]:
            who = fks[n][0]["column"]
            add("주의", n, c["name"], "다른 사람과 키가 겹치면 정상 요청이 거부돼요", "키는 보통 앱에서 만들어요. 서로 다른 두 사람의 앱이 같은 키를 만들면 나중 사람의 요청이 '이미 처리됨'으로 끝나요.", f"UNIQUE ({who}, {c['name']})", "중복을 막는 범위는 '요청한 사람 안에서'면 충분해요. 키를 서버가 만들거나 UUID면 겹칠 일이 거의 없어요.")


def _paid_twice(erd, tables, fks, add):
    for n, t in tables.items():
        if not re.search(r"payment|결제", snake(n)) or re.search(r"method|type|detail|item|plan|provider|gateway", snake(n)) or _TRACE.search(snake(n)):
            continue
        r = next((r for r in fks[n] if _LINE.search(snake(r["to"]))), None)
        if r and _find(t, r"status|state") and not any(s <= {r["column"].lower()} for s in _one_only(t)):
            add("위험", n, r["column"], f"{r['to']} 하나에 결제 승인이 두 번 될 수 있어요", "손님이 결제 버튼을 두 번 누르거나 앱이 다시 보내면, 키가 다른 두 요청이 모두 승인돼요. 돈이 두 번 나가요.",
                f"CREATE UNIQUE INDEX one_paid ON {n} ({r['column']}) WHERE status = 'APPROVED';  -- PostgreSQL. 승인된 것은 하나만", "실패한 시도는 여러 줄 남기고 승인만 하나로 막는 방법이에요. 나눠 내기를 받는 서비스면 넘어가세요.")


def _all_nullable(erd, tables, fks, add):
    rest = [(n, c) for n, t in tables.items() for c in t["columns"] if not c.get("pk") and not _AUDIT.search(snake(c["name"]))]
    if len(rest) < 8 or not any("notnull" in c for _, c in rest):
        return
    if sum(bool(c.get("notnull")) for _, c in rest) / len(rest) <= 0.12:
        must = [(n, c) for n, c in rest if not c.get("notnull") and (c.get("fk") or re.search(r"amount|price|total|status|email|name$", snake(c["name"])))] or rest
        n, c = must[0]
        listed = [a + '.' + b['name'] for a, b in must]
        add("주의", n, c["name"], "꼭 있어야 할 칸이 비어 있어도 저장돼요", f"{_some(listed, 4)}처럼 없으면 안 되는 값도 빈 채로 들어가요. 합계에서 조용히 빠지고, 누구 것인지 모르는 줄이 생겨요.",
            f"{c['name']} {c.get('type') or '…'} NOT NULL", "대부분의 칸에 NOT NULL이 없어요. 기본을 NOT NULL로 두고, 비어도 되는 칸만 빼는 편이 안전해요.")


def _held_forever(erd, tables, fks, add):
    for n, t in tables.items():
        c = next((c for c in t["columns"] if re.search(r"status|state|상태", snake(c["name"])) and _HOLD.search(f"{c.get('note', '')} {c.get('type', '')}")), None)
        if c and not _TRACE.search(snake(n)) and not _find(t, _UNTIL.pattern):
            word = _HOLD.search(f"{c.get('note', '')} {c.get('type', '')}").group(0)
            add("주의", n, c["name"], "잡아 둔 채로 안 풀릴 수 있어요", f"`{word}`로 잡아 놓고 손님이 창을 닫거나 서버가 죽으면, 언제 풀어야 하는지 적힌 데가 없어서 계속 잡혀 있어요.", "expires_at TIMESTAMP  -- 잡을 때 함께 적고, 지난 것은 다시 쓸 수 있게", "언제까지 유효한지가 자료에 있어야, 프로그램이 죽었다 살아나도 정리할 수 있어요.")


_PAIRS = re.compile(r"wait(?:ing_?)?list|wish_?list|favou?rite|bookmark|likes?$|follow|vote|subscri|enroll|membership|attend|participa|대기|찜|좋아요|수강|참가")


def _same_twice(erd, tables, fks, add):
    for n, t in tables.items():
        low, links = snake(n), [r["column"] for r in fks[n]]
        who = next((r["column"] for r in fks[n] if re.search(r"user|member|customer|student|person|account|player|회원", snake(r["to"]))), "")
        if _PAIRS.search(low) and who and len(set(links)) >= 2 and not _TRACE.search(low):
            what = next(x for x in links if x != who)
            if not any(s <= {x.lower() for x in links} for s in _one_only(t)):
                add("주의", n, what, f"같은 사람이 같은 {what}에 두 번 들어갈 수 있어요", "버튼을 두 번 누르면 같은 줄이 두 개 생겨서, 두 번 세거나 두 번 알려요.", f"ALTER TABLE {n} ADD UNIQUE ({who}, {what});", "끝난 것까지 함께 두는 표면, 살아 있는 것만 하나로 막으세요 (PostgreSQL은 WHERE status = …).")
        cur = _find(t, r"^currency(?:_code)?$")
        if cur and who and _find(t, r"balance") and not any(s <= {who.lower(), cur["name"].lower()} for s in _one_only(t)):
            add("주의", n, cur["name"], "한 사람에게 같은 통화의 지갑이 여러 개 생겨요", "가입이나 충전이 동시에 두 번 오면 지갑이 두 개 생기고, 잔액이 나뉘어 보여요.", f"ALTER TABLE {n} ADD UNIQUE ({who}, {cur['name']});", "일부러 여러 개를 두는 서비스면 지갑 이름처럼 구별할 칸을 넣으세요.")


def _crossed(erd, tables, fks, add):
    """A가 B와 C를 가리키고 B·C가 모두 D를 가리키면, A의 B와 C가 서로 다른 D의 것일 수 있다."""
    up = {n: {} for n in tables}
    for r in erd["relations"]:
        if r["from"] != r["to"]:
            up[r["from"]].setdefault(r["to"], []).append(r["column"])
    found = []
    for a, t in tables.items():
        if _TRACE.search(snake(a)) or any(c.get("joint") for c in t["columns"]):
            continue
        ps = [p for p in up[a] if len(up[a][p]) == 1]
        for i, b in enumerate(ps):
            for c in ps[i + 1:]:
                for d in up[b].keys() & up[c].keys():
                    if d in (a, b, c) or d in up[a] or len(up[b][d]) > 1 or len(up[c][d]) > 1 or re.search(r"type|categor|status|code|country|city|role|currency|station|lookup|address|location|language|person|department", snake(d)) or b in up[c] or c in up[b]:
                        continue
                    found.append((a, b, c, d))
    if found:
        a, b, c, d = found[0]
        more = f" ({', '.join(f'`{x}`' for x in list(dict.fromkeys(x[0] for x in found if x[0] != a))[:2])}도 살펴보세요)" if len({x[0] for x in found}) > 1 else ""
        add("제안", a, up[a][c][0], f"{b}와 {c}가 서로 다른 {d}의 것일 수 있어요", f"`{a}`는 `{b}`와 `{c}`를 따로 가리켜서, {d} 1번의 {_singular(b)}에 {d} 2번의 {_singular(c)}를 이어도 DB가 막지 않아요.{more}",
            f"{a}에 {up[b][d][0]}도 넣고, 두 외래 키를 ({up[b][d][0]}, …)로 함께 묶기", "프로그램에서만 확인하면 한 곳만 빠뜨려도 섞여요. 서로 달라도 되는 관계면 넘어가세요.")


def _computed(erd, tables, fks, add):
    for n, t in tables.items():
        c = _find(t, r"^(?:age|나이|years_of_\w+|\w*_?years_(?:old|worked)|current_age|gpa|current_gpa|cumulative_gpa)$")
        if c:
            gpa = "gpa" in snake(c["name"])
            add("주의", n, c["name"], "시간이 지나면 틀려지는 값이에요" if not gpa else "성적이 바뀌면 틀려지는 값이에요", f"`{c['name']}`는 " + ("생일이나 시작한 날에서 계산되는 값이라, 해가 바뀔 때 누가 고쳐 주지 않으면 틀려요." if not gpa else "성적표에서 계산되는 값이라, 성적을 고치면 따로 또 고쳐야 해요. 잊으면 둘이 달라요."),
                "birth_date DATE 처럼 바뀌지 않는 날을 저장하고, 보여 줄 때 계산하기" if not gpa else "저장하지 말고 성적 표에서 평균 내기 (느리면 VIEW)", "계산할 수 있는 값을 또 저장하면, 두 값이 어긋나는 날이 와요.")


def _digits(erd, tables, fks, add):
    bad = [(n, c["name"]) for n, t in tables.items() for c in t["columns"] if re.search(r"(?:^|_)(?:phone|mobile|cell|tel|telephone|fax|zip|zipcode|zip_code|postal|postal_code|postcode)(?:_?(?:no|num|number))?\d?$|전화|휴대폰|우편번호", snake(c["name"]))
           and re.match(r"(?:BIG|SMALL|MEDIUM)?INT|NUMBER|NUMERIC|DEC", c.get("type") or "")]
    if bad:
        n, c = bad[0]
        listed = [a + '.' + b for a, b in bad]
        add("위험", n, c, "번호를 숫자로 저장해서 앞자리 0이 사라져요", f"{_some(listed)}: 010-1234-5678이 1012345678이 되고, INT면 21억을 넘는 번호는 아예 안 들어가요.", f"{c} VARCHAR(20)", "더하거나 빼지 않는 번호는 글자예요. +82나 내선 번호도 적을 수 있어야 해요.")


def _twins(erd, tables, fks, add):
    sig = {n: {snake(c["name"]) for c in t["columns"] if not _AUDIT.search(snake(c["name"])) and not c.get("pk")} for n, t in tables.items() if not _TRACE.search(snake(n))}
    names = list(sig)
    for i, a in enumerate(names):
        for b in names[i + 1:]:
            both, every = sig[a] & sig[b], sig[a] | sig[b]
            if len(both) >= 4 and len(both) / len(every) >= 0.6:
                add("제안", a, "", f"{a}와 {b}가 거의 똑같아요", f"칸 {len(every)}개 가운데 {len(both)}개가 같아요. 세 번째 종류가 생기면 표를 또 만들어야 하고, 모두 합쳐 보려면 매번 UNION을 써야 해요.", f"한 표로 합치고 종류 칸 두기: kind VARCHAR(20) NOT NULL  -- '{a}', '{b}'", "하는 일이 정말 다르고 앞으로 서로 다르게 자랄 표면 따로 둬도 돼요.")
                return


def _flag_and_date(erd, tables, fks, add):
    for n, t in tables.items():
        for c in t["columns"]:
            m = re.fullmatch(r"(?:is_|has_)?(complete|finish|paid|pay|delete|cancel|verif|approve|publish|close|ship|deliver|return|read|expire)\w*", snake(c["name"]))
            if not m or not re.match(r"BOOL|TINYINT|BIT|CHAR\(1\)", c.get("type") or ""):
                continue
            when = next((d for d in t["columns"] if d is not c and re.match(rf"{m.group(1)[:5]}", snake(d["name"])) and re.search(r"_at$|_date$|_on$|_time$", snake(d["name"]))), None)
            if when:
                add("제안", n, c["name"], f"{c['name']}와 {when['name']}가 서로 어긋날 수 있어요", f"날짜는 비었는데 `{c['name']}`는 참인 줄이 언젠가 생겨요. 그때는 어느 쪽이 맞는지 몰라요.", f"{c['name']}를 빼고 `{when['name']} IS NOT NULL`로 판단하기", "같은 사실을 두 군데에 적으면 한쪽만 고치는 날이 와요.")
                return


def _moving_key(erd, tables, fks, add):
    for n, t in tables.items():
        keys = [c for c in t["columns"] if c.get("pk")]
        c = next((c for c in keys if len(keys) > 1 and re.search(r"^(?:x|y|z|status|state|price|amount|quantity|qty|position|balance|updated_at|pos_?[xyz]|[xyz]_?pos)$", snake(c["name"]))), None)
        if c:
            add("주의", n, c["name"], "바뀌는 값이 기본 키에 들어 있어요", f"`{c['name']}`가 바뀔 때마다 이 줄을 가리키는 다른 표도 모두 고쳐야 해요.", f"{_singular(snake(n))}_id BIGINT PRIMARY KEY 를 따로 두고, `{c['name']}`는 보통 칸으로", "기본 키는 태어날 때 정해져서 바뀌지 않는 것이어야 해요.")


def _name_as_key(erd, tables, fks, add):
    for n, t in tables.items():
        k = _key(t)
        c = next((c for c in t["columns"] if k == [c["name"].lower()]), None)
        kids = [r["from"] for r in erd["relations"] if r["to"] == n]
        if c and len(kids) >= 1 and re.search(r"(?:^|_)(?:name|title|email|username|nickname)$", snake(c["name"])) and re.match(r"(?:N?VAR)?CHAR|TEXT", c.get("type") or ""):
            add("제안", n, c["name"], "이름을 바꾸면 다른 표까지 고쳐야 해요", f"{_some(kids)}가 `{c['name']}`를 그대로 베껴 적고 있어요. 이름을 하나 바꾸면 그 줄들을 모두 함께 바꿔야 해요.", f"{_singular(snake(n))}_id BIGINT PRIMARY KEY, {c['name']} … UNIQUE", "번호로 이으면 이름은 한 곳에만 있어요. 거의 안 바뀌는 짧은 코드표면 괜찮아요.")


def _blank(erd, tables, fks, add):
    bad = [f"{n}.{c['name']}" for n, t in tables.items() for c in t["columns"] if c.get("blank") and c.get("notnull") and re.search(r"name|title|email|created_by|code", snake(c["name"]))]
    if bad:
        n, c = bad[0].split(".", 1)
        add("제안", n, c, "이름을 안 넣어도 빈 글자로 저장돼요", f"{_some(bad)}: NOT NULL이라 안전해 보이지만 기본값이 ''라서, 빠뜨려도 오류 없이 이름 없는 줄이 생겨요.", f"DEFAULT ''를 빼기", "꼭 있어야 하는 값이면 빠뜨렸을 때 오류가 나는 편이 나아요.")


def _indexes(erd, tables, fks, add):
    lead = lambda t: {next(iter(_key(t)), ""), *(x[0].lower() for x in [*t.get("uniques", []), *t.get("indexes", []), *t.get("partial", [])] if x), *(c["name"].lower() for c in t["columns"] if c.get("unique"))}
    if any("indexes" in t for t in tables.values()) and not erd.get("mysql"):
        bare = [f"{r['from']}.{r['column']}" for r in erd["relations"] if not r["guess"] and r["column"].lower() not in lead(tables[r["from"]])]
        total = sum(not r["guess"] for r in erd["relations"])
        if len(bare) >= 3 and len(bare) / total >= 0.5:
            n, c = bare[0].split(".", 1)
            add("제안", n, c, f"외래 키 {len(bare)}개에 인덱스가 없어요", f"{_some(bare, 4)}. '이 회원의 주문'을 찾을 때마다 표 전체를 읽고, 회원 한 명을 지울 때도 전체를 뒤져요.", f"CREATE INDEX ON {n} ({c});", "PostgreSQL·Oracle·SQL Server는 외래 키에 인덱스를 저절로 만들지 않아요 (MySQL은 만들어요). 작은 표면 없어도 괜찮아요.")
    for n, t in tables.items():
        if re.search(r"outbox|(?:^|_)(?:jobs?|queue|tasks?|waitlist|deliver(?:y|ies))$", snake(n)) and (c := _find(t, r"^status$|^state$|^sent_at$|^processed(?:_at)?$")) and "indexes" in t and c["name"].lower() not in {x.lower() for i in [*t["indexes"], *t.get("partial", []), *t.get("uniques", [])] for x in i}:
            add("제안", n, c["name"], "할 일을 찾을 때마다 끝난 것까지 다 읽어요", f"`{n}`는 '아직 안 한 것'만 몇 초마다 찾는 표인데, 끝난 줄이 쌓일수록 점점 느려져요.", f"CREATE INDEX ON {n} ({c['name']}, created_at);  -- PostgreSQL은 WHERE status = 'PENDING'으로 안 한 것만", "그리고 끝난 줄을 며칠 뒤 지우는 작업도 함께 두세요.")
    for n, t in tables.items():
        same = next((i for i in t.get("plain", []) if [x.lower() for x in i] == _key(t)), None)
        if same:
            add("제안", n, same[0], "기본 키에 인덱스를 또 만들었어요", "저장할 때마다 똑같은 목록을 두 번 고쳐요.", f"INDEX ({', '.join(same)}) 줄 지우기", "기본 키와 UNIQUE에는 인덱스가 저절로 생겨요.")
            break


def _clock(erd, tables, fks, add):
    if not erd.get("postgres"):
        return
    bad = [f"{n}.{c['name']}" for n, t in tables.items() for c in t["columns"] if re.fullmatch(r"TIMESTAMP(?:\(\d\))?(?:WITHOUTTIMEZONE)?", c.get("type") or "")]
    if len(bad) >= 2:
        n, c = bad[0].split(".", 1)
        add("제안", n, c, "어느 나라 시각인지 적혀 있지 않아요", f"{_some(bad)}. 서버의 시간대 설정이 바뀌거나 서버가 둘이 되면, 같은 숫자가 9시간 다른 뜻이 돼요.", f"{c} TIMESTAMPTZ", "PostgreSQL의 TIMESTAMPTZ는 세계 표준시로 저장하고 볼 때 바꿔 줘요. 모든 서버를 한 시간대로 정해 두었으면 괜찮아요.")
