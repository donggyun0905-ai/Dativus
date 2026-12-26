"""ERD 봐주기 — "이렇게 하면 이럴 때 문제가 생길 수 있어요" (모델 없음, 순수 함수, 테스트 있음).

규칙마다 네 가지를 말한다: 무엇이 · 언제 문제가 되는지(장면) · 어떻게 고치는지(SQL) · 왜 그런지 한 줄.
확실한 것만 말한다. 짐작이 섞인 것은 '주의'나 '제안'으로 낮추고, 일부러 한 것이면 넘어가라고 한다.
입력은 erd.parse_ddl / erd.from_model의 결과 (칸: name, type, pk, fk, unique, check · 테이블: uniques).
"""
from __future__ import annotations

import re
from typing import NamedTuple

from ai_core import erd_checks, mart_review
from ai_core.erd import snake

LEVELS = ("위험", "주의", "제안")
SHOW = 3      # 채팅에는 무거운 것 몇 개만. 전부는 캔버스의 ERD 아래에 있다

_MONEY = re.compile(r"(?:^|_)(?:price|amount|total|cost|fee|salary|balance|pay|payment|money|won)(?:$|_)|금액|가격|잔액|요금|단가")
_FLOAT = re.compile(r"^(?:FLOAT|DOUBLE|REAL)")
_TEXTY = re.compile(r"^(?:VAR)?CHAR|^TEXT|^STRING|^NVARCHAR|^CLOB")
_DATEY = re.compile(r"(?:_at|_date|_time|^date|^birthday|^birth)$|일시$|날짜$")
_ORDER = re.compile(r"^(?:orders?|purchases?|carts?|sales|주문|구매|장바구니)$")
_PEOPLE = re.compile(r"^(?:users?|members?|customers?|accounts?|회원|사용자|고객)$")
_BOOKING = re.compile(r"reserv|booking|appointment|schedule|ticket|예약|예매")
_TRACE = re.compile(r"log|history|event|usage|outbox|audit|이력|기록|로그")      # 쌓기만 하는 기록: 같은 짝이 여러 번 나오고 바뀌지 않는 것이 맞다
_RENTAL = re.compile(r"rental|rent(?:s|$)|loan|borrow|lending|checkouts?$|대여|대출")
_PLACE = re.compile(r"station|place|branch|store|shop|location|warehouse|zone|대여소|지점|장소")
_LEFT = re.compile(r"^(?!is_|has_)(?:.*_)?(?:stock|inventory|balance|remaining|(?:seats|bikes|rooms|tickets|cars|units|items|slots|copies|qty|quantity|stock)_available|available_(?:seats|bikes|rooms|tickets|cars|units|items|slots|copies|qty|quantity|stock)|(?:user_|member_|reward_|bonus_)?points?|(?:user_|store_)?credits?_balance|seats_left)(?:_(?:quantity|count|qty|amount|balance))?$|재고|잔액|잔여|포인트")
_CODE = re.compile(r"^(?:coupon_?|promo_?|invite_?|voucher_?)?code$|^(?:sku|isbn|serial_(?:no|number)|order_(?:no|number)|쿠폰번호|주문번호)$")
_RESERVED = frozenset("order user group table select index key desc asc column check default rank row condition".split())


class Finding(NamedTuple):
    level: str
    table: str
    column: str
    what: str      # 무엇이
    when: str      # 언제 문제가 되는지
    fix: str       # 고친 SQL 또는 할 일
    why: str       # 한 줄 배경


def _has(t: dict, pat) -> str:
    return next((c["name"] for c in t["columns"] if re.search(pat, snake(c["name"]))), "")


def _unique_sets(t: dict) -> list[frozenset]:
    """하나뿐임이 보장되는 칸 묶음들 (기본 키 포함)."""
    pk = frozenset(c["name"].lower() for c in t["columns"] if c.get("pk"))
    return [s for s in [pk, *(frozenset([c["name"].lower()]) for c in t["columns"] if c.get("unique")),
                        *(frozenset(x.lower() for x in u) for u in t.get("uniques", []))] if s]


def _changes(t: dict) -> bool:
    """저장한 뒤에도 값이 바뀌는 테이블인지: 상태·재고가 있거나, 값이 매겨진 물건."""
    if _TRACE.search(t["name"].lower()):
        return False
    return bool(_has(t, r"(?:^|_)(?:status|state|stock)(?:$|_)|상태|재고") or (_has(t, r"^price$|_price$|가격") and not any(c.get("fk") for c in t["columns"])))


def _guarded(t: dict, cols: list[str]) -> bool:
    want = {c.lower() for c in cols}
    return any(s <= want for s in _unique_sets(t))


def _goods(erd: dict, name: str) -> dict | None:
    """값이 매겨진 물건을 가리키는 관계 (결제·쿠폰·배송은 아니다)."""
    tables = {t["name"]: t for t in erd["tables"]}
    return next((r for r in erd["relations"] if r["from"] == name and r["to"] != name and _has(tables[r["to"]], r"(?:^|_)price(?:$|_)|단가|가격")
                 and not _PEOPLE.match(r["to"].lower()) and not re.search(r"pay|coupon|ship|deliver|plan|order|주문|결제|쿠폰|배송", r["to"].lower())), None)


def review(erd: dict) -> list[Finding]:
    """분석용 표(fact_·dim_)는 좋은 모양이 달라서 mart_review가 보고, 나머지만 여기서 본다"""
    if kind := mart_review.kinds(erd):
        rest = {**erd, "tables": [t for t in erd["tables"] if t["name"] not in kind], "relations": [r for r in erd["relations"] if r["from"] not in kind and r["to"] not in kind]}
        both = [*mart_review.review(erd, kind), *(_review(rest) if len(rest["tables"]) > 1 else [])]
        return sorted(both, key=lambda f: LEVELS.index(f.level))
    return _review(erd)


def _review(erd: dict) -> list[Finding]:
    tables = {t["name"]: t for t in erd["tables"]}
    fks = {n: [r for r in erd["relations"] if r["from"] == n] for n in tables}
    children = {n: [r["from"] for r in erd["relations"] if r["to"] == n and r["from"] != n] for n in tables}
    out: list[Finding] = []
    add = lambda *a: out.append(Finding(*a))

    free: list[str] = []
    any_link = any(not r["guess"] for r in erd["relations"])
    for name, t in tables.items():
        low = snake(name)
        cols = t["columns"]
        ref = {r["column"].lower(): r["to"] for r in fks[name]}
        pks = [c for c in cols if c.get("pk")]

        if not pks:
            add("위험", name, "", "기본 키가 없어요", "똑같은 행이 두 번 들어가면 하나만 골라 고치거나 지울 수 없어요.",
                f"ALTER TABLE {name} ADD PRIMARY KEY ({', '.join(t['uniques'][0])});  -- 이미 하나뿐이게 막아 둔 묶음" if t.get("uniques") else f"ALTER TABLE {name} ADD COLUMN id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY;", "기본 키는 행 하나를 가리키는 이름표예요.")

        # 주문 하나에 상품 하나
        goods = _goods(erd, name)
        basket = re.search(r"cart|basket|장바구니", low) and len(fks[name]) > 1      # 장바구니는 한 줄이 상품 하나다
        if _ORDER.match(low) and not basket and goods and not any(_goods(erd, c) for c in children[name]):
            g = goods["to"]
            add("위험", name, goods["column"], f"주문 한 건에 {g} 하나만 담을 수 있어요", "손님이 두 가지를 한 번에 사면 주문이 두 건으로 쪼개지고, 배송비나 할인을 어디에 붙일지 애매해져요.",
                f"CREATE TABLE order_items (\n  order_id BIGINT NOT NULL REFERENCES {name}(id),\n  {goods['column']} BIGINT NOT NULL REFERENCES {g}(id),\n  quantity INT NOT NULL,\n  unit_price DECIMAL(12,2) NOT NULL,\n  PRIMARY KEY (order_id, {goods['column']})\n);",
                "주문과 상품은 다대다라서 가운데에 '주문 상품' 테이블이 필요해요. 한 번에 하나만 파는 서비스라면 그대로 둬도 돼요.")
        # 살 때의 가격
        elif goods and re.search(r"item|detail|line|상품|내역", low) and not _has(t, _MONEY):
            add("위험", name, goods["column"], "살 때의 가격이 남지 않아요", f"{goods['to']}의 가격을 올리면 지난달 주문 금액까지 같이 바뀌어서 매출이 틀려져요.",
                f"ALTER TABLE {name} ADD COLUMN unit_price DECIMAL(12,2) NOT NULL;", "바뀌는 값은 그 일이 일어난 순간의 값을 따로 적어 둬야 해요.")

        # 다대다 연결 테이블의 중복
        others = [c for c in cols if not c.get("pk") and c["name"].lower() not in ref and not _DATEY.search(snake(c["name"]))]
        if len(fks[name]) == 2 and len(others) <= 1 and not children[name] and not _TRACE.search(low) and not any(r["column"].lower().endswith("_code") for r in fks[name]) and not _ORDER.match(low) and not _BOOKING.search(low) and not re.search(r"repl(?:y|ies)$|answers?$|comments?$|messages?$|notes?$|답변|댓글", low):
            pair = [r["column"] for r in fks[name]]
            if pks and not _guarded(t, pair) and fks[name][0]["to"] != fks[name][1]["to"]:
                add("주의", name, pair[0], f"같은 {pair[0]}·{pair[1]} 짝이 두 번 들어갈 수 있어요", "버튼을 두 번 누르거나 재시도하면 같은 연결이 두 줄 생겨서, 조인한 합계가 두 배로 나와요.",
                    f"ALTER TABLE {name} ADD UNIQUE ({pair[0]}, {pair[1]});", "연결 테이블은 짝이 하나뿐임을 DB가 지키게 하는 게 안전해요. 여러 번이 맞는 기록이면 넘어가도 돼요.")

        # 예약 겹침
        if (slot := _booking_slot(erd, t)) and not _guarded(t, slot):
            if not erd.get("oracle") and _day_only(t, slot):       # 오라클의 DATE에는 시각도 들어 있다
                add("주의", name, slot[1], f"예약 날짜(`{slot[1]}`)만 있고 몇 시인지가 없어요", "같은 날 오전 예약과 오후 예약을 구별하지 못하고, 같은 시각에 두 번 예약되는 것도 막을 수 없어요.",
                    f"{slot[1]} TIMESTAMP", f"시각까지 적은 뒤 {slot[0]}와 짝지어 UNIQUE를 걸면 겹침을 막을 수 있어요. 하루에 한 건만 받는 예약이면 지금 칸 그대로 UNIQUE ({', '.join(slot)})를 걸면 돼요.")
            else:
                add("위험", name, slot[-1], "같은 시간에 두 사람이 예약될 수 있어요", "두 사람이 거의 동시에 누르면 둘 다 '비어 있음'을 보고 둘 다 저장돼요. 코드에서 먼저 확인해도 막지 못해요.",
                    f"ALTER TABLE {name} ADD UNIQUE ({', '.join(slot)});", "동시에 들어오는 요청은 DB의 제약만 확실히 막아요. 취소한 예약이나 시간이 겹치는 예약까지 다루려면 따로 더 필요해요.")

        # 빌려 간 것을 또 빌려 줌
        if (thing := _lent(erd, t)) and not _guarded(t, [thing]):
            back = _has(t, _BACK)
            add("위험", name, thing, f"같은 {_things(erd, name, thing)} 하나를 두 사람이 동시에 빌릴 수 있어요", "두 사람이 거의 동시에 누르면 둘 다 '빌릴 수 있음'을 보고 둘 다 저장돼요. 하나뿐인 물건에 빌린 기록이 두 줄 생겨요.",
                f"CREATE UNIQUE INDEX one_open_{name} ON {name} ({thing}) WHERE {back} IS NULL;  -- PostgreSQL", f"아직 돌려주지 않은 기록({back}이 빈 것)은 물건 하나에 한 줄뿐이라고 DB가 지키게 해요. MySQL은 WHERE가 없어서, 물건 테이블을 `UPDATE … SET status='rented' WHERE id=? AND status='free'`로 먼저 바꾸고 1행이 바뀌었을 때만 빌려 줘요.")
        code = _has(t, _CODE)
        if code and not _guarded(t, [code]) and not any(any(x.lower() == code.lower() for x in u) for u in t.get("uniques", [])) and not re.search(r"item|line|detail|내역", low) and not _TRACE.search(low):
            add("주의", name, code, f"같은 {code}가 두 개 생길 수 있어요", f"{code} 하나를 찾았는데 두 줄이 나와요. 어느 쪽을 쓸지 몰라서 할인이나 처리가 엉뚱한 데 붙어요.", f"ALTER TABLE {name} ADD UNIQUE ({code});", "사람이 쓰거나 보여 주는 번호는 하나뿐임을 DB가 지키게 하세요. 겹쳐도 되는 분류 코드면 넘어가도 돼요.")

        for c in cols:
            n, ty = c["name"], (c.get("type") or "").upper()
            l = snake(n)
            if _MONEY.search(l) and _FLOAT.match(ty):
                add("위험", name, n, f"돈을 {ty.split('(')[0]}로 저장해요", "0.1을 세 번 더해도 0.3이 안 되는 방식이라, 많이 더하면 정산이 몇 원씩 어긋나요.",
                    f"{n} DECIMAL(12,2)", "FLOAT은 어림값, DECIMAL은 정확한 값이에요.")
            if _MONEY.search(l) and _TEXTY.match(ty) and not re.search(r"currency|method|type|status|unit|note|memo|name|code|id$|token|key|_no$|number", l):
                add("위험", name, n, "금액을 글자로 저장해요", "'1,000'과 '1000원'이 섞여 들어가고, 더하거나 비교할 수 없어요. 글자로는 '9'가 '10'보다 커요.", f"{n} DECIMAL(12,2)", "숫자로 두면 이상한 값은 아예 못 들어와요. 통화가 여럿이면 currency 칸을 따로 두세요.")
            if re.search(r"^(?:file_?)?size$|^(?:quantity|qty|latitude|longitude|lat|lng|lon|weight|height|width|coordinates?)$|_(?:quantity|qty|count|size_bytes)$", l) and _TEXTY.match(ty):
                add("주의", name, n, "숫자를 글자로 저장해요", "크기순으로 늘어놓으면 '100'이 '9'보다 앞에 와요. 합계를 내거나 범위로 찾을 때마다 바꿔 줘야 해요.", f"{n} {'DECIMAL(9,6)  -- 위도와 경도를 따로' if re.search('lat|lng|lon|coord', l) else 'BIGINT'}", "계산하거나 비교할 값은 숫자로, 보여 주기만 할 값은 글자로 두면 돼요.")
            if _DATEY.search(l) and _TEXTY.match(ty):
                add("위험", name, n, "날짜를 글자로 저장해요", "'2026-1-5'와 '2026-01-05'가 섞이면 정렬과 기간 조회가 틀리고, 인덱스도 제 몫을 못 해요.",
                    f"{n} {'DATE' if re.search('date|birth|날짜', l) and not l.endswith('_at') else 'TIMESTAMP'}", "날짜 타입이면 이상한 날짜는 아예 들어오지 못해요.")
            if re.search(r"^(?:password|passwd|pwd|비밀번호)$", l):
                add("주의", name, n, "비밀번호를 그대로 넣는 칸처럼 보여요", "DB가 한 번 새면 모든 회원의 비밀번호가 그대로 드러나요.",
                    f"{n}_hash VARCHAR(255)  -- bcrypt나 argon2로 바꾼 값", "이미 해시를 넣고 있다면 이름만 바꿔 두면 다음 사람이 헷갈리지 않아요.")
            if re.search(r"resident|ssn|jumin|card_?(?:no|num|number)$|cvc|cvv|주민|카드번호", l):
                add("위험", name, n, "그대로 저장하면 안 되는 개인정보예요", "법으로 저장이 막히거나 암호화가 의무인 정보라, 유출되면 책임이 커요.",
                    "저장하지 말고 결제사·본인확인 업체가 주는 토큰만 저장하기", "안 가진 정보는 새지도 않아요.")
            if (re.search(r"(?:_ids|_list|_urls|_tags|_names|_images|_photos)$|^(?:tags|categories|images|photos|urls|links|files|attachments|options|hobbies)$", l) and _TEXTY.match(ty)):
                add("주의", name, n, "한 칸에 여러 값을 넣으려는 것 같아요", f"'1,5,12'처럼 넣으면 5가 든 행만 찾거나 5를 지우기가 어렵고, 없는 번호가 들어가도 몰라요.",
                    f"CREATE TABLE {name}_{re.sub(r'_(ids|list)$', '', l)} (…);  -- 값 하나에 한 줄", "한 칸에는 값 하나. 제1정규형이라고 불러요.")
            if c.get("fk") and c["fk"] in tables and ty:
                pk = next((p for p in tables[c["fk"]]["columns"] if p.get("pk")), None)
                kind = lambda x: re.sub(r"\(.*|UNSIGNED", "", (x or "").upper()).replace("INTEGER", "INT").replace("BIGSERIAL", "BIGINT").replace("SERIAL", "INT")
                if pk and pk.get("type") and not re.match(r"BOOL|DATE|TIME", ty) and kind(pk["type"]) != kind(ty):
                    declared = any(r["from"] == name and r["column"] == n and not r["guess"] for r in erd["relations"])
                    add("위험" if declared else "주의", name, n, f"가리키는 쪽과 타입이 달라요 ({kind(ty)} → {c['fk']}.{pk['name']} {kind(pk['type'])})", "외래 키가 안 만들어지거나, 번호가 21억을 넘는 날 저장이 멈춰요." if "INT" in kind(ty) else "외래 키가 안 만들어지고, 조인할 때마다 타입을 바꾸느라 느려져요.",
                        f"{n} {pk['type'].upper()}", "이어지는 두 칸은 타입이 똑같아야 해요.")
            if _LEFT.search(l) and re.match(r"(?:BIG|SMALL|TINY|MEDIUM)?INT|DEC|NUM|FLOAT|DOUBLE|REAL|$", ty) and "UNSIGNED" not in ty and not c.get("check") and not _TRACE.search(low):
                add("주의", name, n, f"{'재고' if re.search('stock|inventory|재고', l) else n}가 0 아래로 내려갈 수 있어요", "마지막 하나를 두 사람이 동시에 쓰면 둘 다 성공하고 -1이 돼요.",
                    f"ALTER TABLE {name} ADD CHECK ({n} >= 0);  -- 뺄 때는 UPDATE … WHERE {n} >= 수량", "'읽고 나서 빼기'는 동시에 오면 깨져요. DB가 한 번에 확인하고 빼게 하세요.")
            if re.fullmatch(r"(?:.*_)?(?:status|state)", l) and not (l.endswith("state") and _has(t, r"city|zip|postal|street|country")) and _TEXTY.match(ty) and not c.get("check"):
                free.append(f"{name}.{n}")
            if free and free[0] == f"{name}.{n}":
                add("제안", name, n, "아무 글자나 들어갈 수 있는 상태 칸이에요", "'paid'와 'PAID', '결제완료'가 섞이면 집계에서 조용히 빠져요.",
                    f"CHECK ({n} IN ('ready', 'paid', 'cancelled'))  -- 쓰는 값으로", "정해진 값만 받게 하면 오타를 저장할 때 잡아요.")

        # phone1, phone2 …
        stems: dict[str, list[str]] = {}
        for c in cols:
            if m := re.fullmatch(r"(.*?[^\d_])_?(\d)", c["name"].lower()):
                stems.setdefault(m.group(1), []).append(c["name"])
            elif m := re.fullmatch(r"(?:first|second|third|fourth)_(?!name)(\w+)", snake(c["name"])):
                stems.setdefault(m.group(1), []).append(c["name"])
            elif re.fullmatch(r"(?:mon|tues|wednes|thurs|fri|satur|sun)day|(?:jan|febr)uary|march|april|june|july|august|(?:septem|octo|novem|decem)ber", snake(c["name"])):
                stems.setdefault("day", []).append(c["name"])
        for stem, same in stems.items():
            if len(same) >= 2:
                add("주의", name, same[0], f"{', '.join(same[:3])}처럼 번호 붙은 칸이 있어요", f"{len(same) + 1}번째가 필요해지면 테이블을 고쳐야 하고, 찾을 때마다 모든 칸을 뒤져야 해요.",
                    f"CREATE TABLE {name}_{stem}s (…);  -- 하나에 한 줄", "개수가 늘 수 있는 것은 칸이 아니라 행으로 늘리는 게 좋아요.")

        mail = _has(t, r"^(?:email|e_mail|login_id|username|이메일)$")
        if _PEOPLE.match(low) and mail and not _guarded(t, [mail]):
            add("주의", name, mail, f"같은 {mail}로 두 번 가입할 수 있어요", "가입 버튼을 빠르게 두 번 누르면 계정이 두 개 생기고, 로그인할 때 어느 쪽인지 모르게 돼요.",
                f"ALTER TABLE {name} ADD UNIQUE ({mail});", "코드로 먼저 찾아보는 것만으로는 동시에 온 요청을 못 막아요.")
        if low in _RESERVED:
            add("주의", name, "", f"'{name}'은 SQL이 이미 쓰는 낱말이에요", f"SELECT * FROM {name} 이 문법 오류가 나거나, 엉뚱한 결과를 내는 DB가 있어요.", f"ALTER TABLE \"{name}\" RENAME TO {low}s;", "예약어를 피하면 따옴표를 붙일 일이 없어요.")
        if any_link and len(tables) > 2 and not fks[name] and not children[name] and not _TRACE.search(low):
            add("주의", name, "", "어디와도 이어져 있지 않아요", "이 테이블의 행이 누구 것인지, 무엇에 대한 것인지 찾을 방법이 없어요.", "이어질 테이블의 _id 칸을 더하기", "코드표나 로그처럼 홀로 있는 게 맞으면 넘어가도 돼요.")

    if len(free) > 1:                               # 상태 칸이 열 개면 열 번 말하지 않는다
        i = next(i for i, f in enumerate(out) if f.what == "아무 글자나 들어갈 수 있는 상태 칸이에요")
        out[i] = out[i]._replace(when=out[i].when + f" ({', '.join(f'`{x}`' for x in free[1:4])}{f' 등 모두 {len(free)}개' if len(free) > 4 else ''}도 같아요)")
    # 적히지 않은 외래 키는 한 번에
    loose = [r for r in erd["relations"] if r["guess"]]
    if loose and any_link:
        r = loose[0]
        more = f" (이런 칸이 {len(loose)}개예요)" if len(loose) > 1 else ""
        add("주의", r["from"], r["column"], f"{r['to']}와 이어지는 것 같은데 외래 키가 없어요{more}", f"{r['to']}의 행을 지워도 {r['from']}에는 남아서, 주인 없는 행이 쌓이고 조인하면 조용히 사라져요.",
            f"ALTER TABLE {r['from']} ADD FOREIGN KEY ({r['column']}) REFERENCES {r['to']}({next((c['name'] for c in tables[r['to']]['columns'] if c.get('pk')), 'id')});", "외래 키는 '없는 것을 가리키지 못하게' 막아 줘요. 성능 때문에 일부러 뺐다면 대신 확인하는 작업이 필요해요.")
    # 서로 물린 관계
    up = {n: {r["to"] for r in fks[n] if r["to"] != n} for n in tables}
    for a in up:
        for b in up[a]:
            if a < b and a in up.get(b, ()):
                add("주의", a, "", f"{a}와 {b}가 서로를 가리켜요", "처음 한 줄을 넣을 때 둘 다 상대가 먼저 있어야 해서 넣을 수가 없어요.", "한쪽 외래 키를 비울 수 있게 하거나 빼기", "보통은 '여럿' 쪽에만 외래 키를 둬요.")
    # 나중에 분석용으로 옮길 때
    moving = [n for n, t in tables.items() if _changes(t) and not _has(t, r"updat|modif|수정")]
    if moving:
        add("제안", moving[0], "", f"언제 바뀌었는지 알 수 없어요 ({', '.join(moving[:3])}{' 등' if len(moving) > 3 else ''})", "나중에 분석용 DB로 매일 옮길 때, 바뀐 행만 고를 수가 없어서 매번 통째로 옮겨야 해요.",
            f"ALTER TABLE {moving[0]} ADD COLUMN updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP;", "데이터 파이프라인은 updated_at으로 '어제부터 바뀐 것'을 가져가요. 저장할 때마다 갱신해야 하고, 지운 행은 이걸로도 못 찾아요.")
    erd_checks.check(erd, tables, fks, add)
    # 같은 말이 여러 테이블에 되풀이되면 하나로 묶는다
    for what in {f.what for f in out if not f.column}:
        same = [f for f in out if f.what == what]
        if len(same) >= 3:
            out[:] = [f for f in out if f.what != what]
            out.append(same[0]._replace(what=f"{what} ({', '.join(f.table for f in same[:4])}{f' 등 {len(same)}개' if len(same) > 4 else ''})"))
    seen, uniq = set(), []
    for f in sorted(out, key=lambda f: LEVELS.index(f.level)):
        if (f.table, f.what) not in seen:
            seen.add((f.table, f.what))
            also = list(dict.fromkeys(x.column for x in out if (x.table, x.what) == (f.table, f.what) and x.column != f.column))
            uniq.append(f._replace(when=f.when + (f" (`{'`, `'.join(also[:3])}`도 같아요)" if also else "")))
    return uniq


_BACK = re.compile(r"^(?:end|ended|return|returned|finish|finished|closed|completed)_(?:at|date|time|on)$|반납")


def _lent(erd: dict, t: dict) -> str:
    """빌려 가고 돌려받는 테이블에서, 한 번에 한 사람만 쓸 수 있는 물건을 가리키는 칸. 아니면 빈 글자."""
    low = t["name"].lower()
    if not _RENTAL.search(low) or _TRACE.search(low) and not re.search(r"record|기록$", low) or _PLACE.search(low) or not _has(t, _BACK):
        return ""
    things = [r["column"] for r in erd["relations"] if r["from"] == t["name"] and not _PEOPLE.match(r["to"].lower()) and not _PLACE.search(r["to"].lower()) and r["to"] != t["name"]
              and not re.search(r"pay|coupon|plan|policy|order|결제|쿠폰|요금", r["to"].lower())]
    return things[0] if len(things) == 1 else ""


def _things(erd: dict, table: str, column: str) -> str:
    to = next(r["to"] for r in erd["relations"] if r["from"] == table and r["column"] == column)
    return next((t.get("label") for t in erd["tables"] if t["name"] == to), "") or re.sub(r"s$", "", to)


def _booking_slot(erd: dict, t: dict) -> list[str] | None:
    """예약 테이블에서 겹치면 안 되는 칸들: [자리, 시각] 또는 [자리, 날짜, 시각]."""
    if not _BOOKING.search(t["name"].lower()) or _TRACE.search(t["name"].lower()):
        return None
    # 자리를 쓰는 시각만. held_at(잡은 때)·paid_at 같은 처리 시각은 아니다
    when = [c for c in t["columns"] if re.search(r"^start|_start|slot|^(?:date|time)$|(?:reserv|book|appoint|visit|use|check_?in|schedul)\w*_(?:at|date|time|for)$", c["name"].lower())
            and not re.search(r"creat|updat|delet|cancel|end", c["name"].lower())]
    what = [r["column"] for r in erd["relations"] if r["from"] == t["name"] and not _PEOPLE.match(r["to"].lower()) and not re.search(r"patient|환자", r["to"].lower())]
    if not when or not what:
        return None
    # 날짜 칸만 묶으면 하루에 한 건밖에 못 받는다. 시각 칸이 있으면 그쪽을 쓴다 (12/24)
    day = [c["name"] for c in when if _type(c) == "DATE"]
    clock = [c["name"] for c in when if _type(c) == "TIME"]
    full = [c["name"] for c in when if _type(c) not in ("DATE", "TIME")]
    if full:
        return [what[0], full[0]]
    return [what[0], *day[:1], *clock[:1]]


def _type(c: dict) -> str:
    return re.split(r"[\s(]", (c.get("type") or "").upper())[0]


def _day_only(t: dict, slot: list[str]) -> bool:
    """시각 없이 날짜만 있나. 숙박·대여의 시작일은 날짜가 맞다."""
    types = {c["name"]: _type(c) for c in t["columns"]}
    return all(types[n] == "DATE" for n in slot[1:]) and not re.search(r"check_?in|start", slot[1].lower())


def improve(erd: dict) -> list[str]:
    """Dati가 만든 초안을 내놓기 전에 고친다 (erd를 바꾼다). 넣은 것을 말로 돌려준다. 사용자의 SQL에는 쓰지 않는다."""
    done = []
    tables = {t["name"]: t for t in erd["tables"]}
    for name, t in list(tables.items()):
        goods = _goods(erd, name)
        kids = [r["from"] for r in erd["relations"] if r["to"] == name]
        if _ORDER.match(name.lower()) and goods and not any(_goods(erd, c) for c in kids) and "order_items" not in tables:
            fk, one = goods["column"], f"{re.sub('s$', '', name)}_id"
            moved = [c for c in t["columns"] if c["name"] in (fk, "quantity")]
            t["columns"] = [c for c in t["columns"] if c not in moved]
            erd["relations"].remove(goods)
            erd["tables"].append({"name": "order_items", "label": "주문 상품", "uniques": [[one, fk]], "columns": [
                {"name": "id", "type": "BIGINT", "pk": True, "fk": ""}, {"name": one, "type": "BIGINT", "pk": False, "fk": name},
                {"name": fk, "type": "BIGINT", "pk": False, "fk": goods["to"]}, {"name": "quantity", "type": "INT", "pk": False, "fk": ""},
                {"name": "unit_price", "type": "DECIMAL(12,2)", "pk": False, "fk": ""}]})
            erd["relations"] += [{"from": "order_items", "column": one, "to": name, "guess": False}, {"from": "order_items", "column": fk, "to": goods["to"], "guess": False}]
            done.append(f"한 주문에 여러 개를 담도록 `order_items`를 나눴어요. 살 때의 가격(`unit_price`)도 적어 둬요.")
        elif goods and re.search(r"item|detail|line|내역", name.lower()) and not _has(t, _MONEY):
            t["columns"].append({"name": "unit_price", "type": "DECIMAL(12,2)", "pk": False, "fk": ""})
            done.append(f"나중에 값이 바뀌어도 지난 금액이 그대로이게 `{name}.unit_price`를 넣었어요.")
        for c in t["columns"]:
            if re.fullmatch(r"password|passwd|pwd", c["name"]):
                c["name"], c["type"] = "password_hash", "VARCHAR(255)"
                done.append("비밀번호는 바꾼 값만 저장하도록 `password_hash`로 두었어요.")
            if c["name"] in ("stock", "stock_quantity", "inventory"):
                c["check"] = True
                done.append("동시에 사도 재고가 0 아래로 못 내려가게 막아 두었어요.")
        mail = _has(t, r"^email$")
        if _PEOPLE.match(name.lower()) and mail and not _guarded(t, [mail]):
            next(c for c in t["columns"] if c["name"] == mail)["unique"] = True
            done.append(f"같은 {mail}로 두 번 가입하지 못하게 했어요.")
        if slot := _booking_slot(erd, t):
            # 초안은 `…_date`(DATE) 옆의 `…_time`도 TIMESTAMP로 적는다. 날짜가 두 번 들어가지 않게 시각만 남긴다
            days = [c for c in t["columns"] if _type(c) == "DATE" and re.search(r"_date$|^date$", c["name"])]
            for c in t["columns"]:
                if c["name"] == slot[-1] and _type(c) == "TIMESTAMP" and re.search(r"_time$|^time$", c["name"]) and any(re.sub(r"date$", "", d["name"]) == re.sub(r"time$", "", c["name"]) for d in days):
                    c["type"] = "TIME"
            slot = _booking_slot(erd, t)
            if not _guarded(t, slot) and not _day_only(t, slot):
                t.setdefault("uniques", []).append(slot)
                done.append(f"같은 시각에 두 번 예약되지 않게 {', '.join(f'`{c}`' for c in slot)}를 묶어 하나로 막아 두었어요. 취소한 자리를 다시 받으려면 취소한 행은 지우거나 다른 표로 옮겨 주세요.")
        if _changes(t) and not _has(t, r"updat"):
            t["columns"].append({"name": "updated_at", "type": "TIMESTAMP", "pk": False, "fk": ""})
    if any(_has(t, r"^updated_at$") for t in erd["tables"]):
        done.append("나중에 바뀐 행만 골라 옮길 수 있게 `updated_at`을 넣었어요. 저장할 때마다 갱신해 주세요.")
    return done


_ICON = {"위험": "🔴", "주의": "🟡", "제안": "🔵"}


def text(found: list[Finding], all_: bool = False) -> str:
    if not found:
        return "**살펴본 결과** — 자주 생기는 문제는 보이지 않아요. 서비스의 규칙(누가 무엇을 몇 개까지)에 맞는지는 직접 확인해 주세요."
    count = {k: sum(f.level == k for f in found) for k in LEVELS}
    shown = found if all_ else found[:SHOW]
    lines = ["**살펴본 결과** — " + ", ".join(f"{_ICON[k]} {k} {n}개" for k, n in count.items() if n), ""]
    for i, f in enumerate(shown, 1):
        where = f"{f.table}.{f.column}" if f.column else f.table
        fix = f"```sql\n{f.fix}\n```" if re.search(r"ALTER|CREATE|CHECK \(|DECIMAL|DATE|TIMESTAMP|INT|CHAR", f.fix) else f.fix
        lines += [f"**{i}. {_ICON[f.level]} `{where}` {f.what}**", "", f"{f.when}", "", f"고치려면: {fix}" if "```" not in fix else f"고치려면:\n{fix}", "", f"왜 그런가: {f.why}", ""]
    if len(found) > len(shown):
        lines.append(f"그 밖에 {len(found) - len(shown)}개는 오른쪽 ERD 아래에서 볼 수 있어요. 일부러 그렇게 한 것이면 넘어가도 돼요.")
    return "\n".join(lines).rstrip()


def for_canvas(found: list[Finding]) -> list[dict]:
    return [f._asdict() for f in found]
