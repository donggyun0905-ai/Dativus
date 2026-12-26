"""분석용 표(스타 스키마) 봐주기 (모델 없음). fact_·dim_으로 이름 지은 표가 있는 ERD에서만 쓴다. 나머지 표는 erd_review가 본다.

서비스용 표와 좋은 모양이 다르다: 같은 글자가 되풀이되는 것은 괜찮고, 더했을 때 틀리는 것이 가장 나쁘다.
"""
from __future__ import annotations

import re

from ai_core.erd import _singular, snake

_FACT = re.compile(r"^(?:fact|fct|f)_|_(?:fact|fct)$|팩트")
_DIM = re.compile(r"^(?:dim|d)_|_dim$|차원")
_DATE = re.compile(r"date|calendar|day|날짜")
_MONEY = re.compile(r"price|amount|total|cost|fee|salary|revenue|sales|paid|discount|금액|매출|요금")
_NUM = re.compile(r"(?:BIG|SMALL|TINY|MEDIUM)?INT|DEC|NUM|FLOAT|DOUBLE|REAL|MONEY")
_WHEN = re.compile(r"DATE|TIMESTAMP")
_TEXT = re.compile(r"(?:N?VAR)?CHAR|TEXT|STRING|CLOB|CHARACTER")
_RATIO = re.compile(r"(?:^|_)(?:rate|ratio|percent|pct|avg|average|mean)(?:$|_)|비율|평균")
_LEFT = re.compile(r"stock|balance|inventory|remaining|재고|잔액")
_PRIVATE = re.compile(r"e?mail|phone|mobile|address$|birth|password|ssn|resident|이메일|전화|주소$|생일|주민")
_SPAN = re.compile(r"^(?:valid|effective|start|begin|expir\w*|end)_?(?:from|to|date|at|on)?$|^is_current$|^current_flag$|^(?:from|to)_date$")
_MANY = re.compile(r"_ids$|(?:^|_)(?:tags|keywords|codes|items|coupons|list)$")


def kinds(erd: dict) -> dict[str, str]:
    """{표: fact | dim}. 기록 표가 하나도 없으면 분석용 설계로 보지 않는다"""
    out = {}
    for t in erd["tables"]:
        n = snake(t["name"])
        if _FACT.search(n):
            out[t["name"]] = "fact"
        elif _DIM.search(n):
            out[t["name"]] = "dim"
    return out if "fact" in out.values() and (len(out) > 1 or len(erd["tables"]) == 1) else {}


def _stem(name: str) -> str:
    return _singular(re.sub(r"^(?:fact|fct|f|dim|d)_|_(?:fact|fct|dim)$", "", snake(name)))


def review(erd: dict, kind: dict[str, str]) -> list:
    from ai_core.erd_review import Finding
    out: list = []
    add = lambda *a: out.append(Finding(*a))
    tables = {t["name"]: t for t in erd["tables"]}
    links = {n: [r for r in erd["relations"] if r["from"] == n and r["to"] != n] for n in kind}
    dims = {n for n, k in kind.items() if k == "dim"}
    for n, k in kind.items():
        t = tables[n]
        cols = [(c, snake(c["name"]), (c.get("type") or "").upper()) for c in t["columns"]]
        linked = {r["column"].lower() for r in links[n]}
        pks = [c for c, _, _ in cols if c.get("pk")]
        whole = [frozenset(c["name"].lower() for c in pks), *(frozenset([c["name"].lower()]) for c, _, _ in cols if c.get("unique")), *(frozenset(x.lower() for x in u) for u in t.get("uniques", []))]
        whole = [s for s in whole if s]
        for c, low, ty in cols:
            if _MONEY.search(low) and re.match(r"FLOAT|DOUBLE|REAL", ty):
                add("위험", n, c["name"], "돈을 정확하지 않은 소수로 저장해요", "수만 줄을 더하면 몇 원씩 어긋나서, 회계 자료와 맞춰 볼 때 끝까지 안 맞아요.", f"ALTER TABLE {n} ALTER COLUMN {c['name']} TYPE NUMERIC(14,2);", "FLOAT은 0.1도 정확히 담지 못해요. 돈은 NUMERIC에 담아요.")
            if _MANY.search(low) and (_TEXT.match(ty) or ty.endswith("[]")) and c["name"].lower() not in linked:
                add("주의", n, c["name"], f"한 칸에 여러 개를 넣는 칸이에요", f"{c['name']} 하나하나로 나눠서 셀 수가 없어요. ‘쿠폰별 매출’ 같은 물음에 답하지 못해요.", "여러 개는 따로 이어 주는 표(bridge)에 한 줄씩 넣으세요. 이을 때 금액이 불어나니 금액은 이 표에서만 더해요.", "한 칸에는 값 하나가 원칙이에요.")
        if k == "fact":
            _fact(n, cols, linked, links[n], whole, dims, tables, kind, add)
        else:
            _dim(n, cols, links[n], whole, kind, add)
    rank = {"위험": 0, "주의": 1, "제안": 2}
    return sorted(out, key=lambda f: rank[f.level])


def _fact(n, cols, linked, links, whole, dims, tables, kind, add) -> None:
    to_date = [r for r in links if _DATE.search(snake(r["to"]))]
    when = [c for c, low, ty in cols if _WHEN.match(ty)]
    texty = [c for c, low, ty in cols if _TEXT.match(ty) and re.search(r"(?:_at|_date|_day|_month|_time|^date|날짜|일자)$", low)]
    keyed = [c for c, low, ty in cols if re.search(r"date_?(?:key|id|sk)$|^(?:date|ymd|yyyymmdd)$", low)]
    if texty:
        add("위험", n, texty[0]["name"], "날짜를 글자로 저장해요", "‘2026-2-1’과 ‘2026-10-01’처럼 섞이면 순서가 뒤바뀌고, 지난달이나 요일로 나눌 때마다 바꿔 써야 해요.", f"ALTER TABLE {n} ALTER COLUMN {texty[0]['name']} TYPE DATE USING {texty[0]['name']}::date;", "날짜 칸이나 날짜 표(dim_date)로 이으면 달·요일·주말로 바로 나눌 수 있어요.")
    elif not to_date and not when and not keyed:
        add("위험", n, "", "언제 일어났는지 알 수 없어요", "월별 매출도, 지난달과 견주기도 할 수 없어요. 하루치만 다시 채우는 일도 못 해요.", f"ALTER TABLE {n} ADD COLUMN date_key INT NOT NULL REFERENCES dim_date(date_key);", "기록 표에는 거의 언제나 날짜가 있어야 해요. 분석의 절반은 시간으로 나누는 일이에요.")
    for r in links:
        if kind.get(r["to"]) == "fact":
            add("위험", n, r["column"], f"기록 표끼리 이어져 있어요 ({n} → {r['to']})", f"{r['to']} 한 줄에 {n}이 여러 줄이면, 이어서 더할 때 {r['to']}의 금액이 줄 수만큼 되풀이돼요.", f"{n}에도 {r['to']}와 같은 설명 표(날짜, 회원 …)를 이어 주고, 두 표를 따로 더한 뒤에 합치세요. 번호는 이어 두지 말고 참고용 칸으로만 남겨도 돼요.", "기록 표는 서로 잇지 않고, 같은 설명 표를 나눠 쓰는 것이 원칙이에요.")
    nums = [(c, low, ty) for c, low, ty in cols if _NUM.match(ty) and not c.get("pk") and not c.get("fk") and not re.search(r"_(?:key|id|no|sk|code)$|^id$", low)]
    upper = {m.group(1) for c, low, _ in cols if (m := re.fullmatch(r"(\w+?)_(?:id|no|key)", low)) and not c.get("unique") and not c.get("pk") and c["name"].lower() not in linked}      # order_id: 위쪽 묶음의 번호
    grain = _stem(n)
    line = any(re.search(r"quantity|qty|unit_price|수량|단가", low) for _, low, _ in nums) or re.search(r"item|line|detail", grain)
    for c, low, _ in nums:
        own = re.match(r"(?:order|cart|payment|invoice|booking|basket|header)_(?:total|amount|price|discount|fee)", low)
        if _MONEY.search(low) and ((own and own.group(0).split("_")[0] not in grain.split("_")[-1:] and not re.search(rf"^{own.group(0).split('_')[0]}$", grain)) or (line and upper and re.search(r"shipping|delivery|배송", low))) and line:
            add("위험", n, c["name"], f"`{c['name']}`은 더하면 부풀려져요", "한 줄이 상품 하나인데 주문 전체의 금액이 들어 있어요. 상품이 세 개인 주문은 같은 금액이 세 번 더해져요.", f"이 칸을 빼고 주문 단위의 기록 표를 따로 두거나, 상품 줄마다 나눠서(안분해서) 넣으세요.", "기록 표의 숫자는 모두 ‘한 줄’과 같은 단위여야 해요.")
    ratios = [c for c, low, _ in nums if _RATIO.search(low)]
    if ratios:
        add("주의", n, ratios[0]["name"], "비율은 더하거나 평균 낼 수 없어요", "10건의 50%와 1,000건의 1%를 평균 내면 25.5%가 나와요. 실제로는 1.5%예요.", "비율 대신 위아래 숫자(할인 금액, 원래 금액)를 넣고, 볼 때 합계끼리 나누세요.", "나눗셈은 맨 마지막에 해요.")
    loose = [(c, low) for c, low, _ in cols if re.search(r"_(?:key|sk)$", low) and c["name"].lower() not in linked and not c.get("pk") and not re.search(r"date", low)]
    if loose:
        c, low = loose[0]
        d = next((x for x in dims if _stem(x) == _singular(re.sub(r"_(?:key|sk)$", "", low))), "")
        add("주의", n, c["name"], f"`{c['name']}`이 어느 표와도 이어져 있지 않아요", "없는 번호가 들어와도 모르고 지나가요. 나중에 이으면 그 줄들이 결과에서 사라져요.", f"ALTER TABLE {n} ADD FOREIGN KEY ({c['name']}) REFERENCES {d}({next((x['name'] for x in tables[d]['columns'] if x.get('pk')), c['name'])});" if d else "가리키는 설명 표를 만들고 이어 주세요.", "속도 때문에 외래 키를 안 거는 회사도 있어요. 그렇다면 채운 뒤에 짝이 있는지 검사해야 해요.")
    empty = [r["column"] for r in links if not next((c for c, _, _ in cols if c["name"] == r["column"]), {}).get("notnull") and not next((c for c, _, _ in cols if c["name"] == r["column"]), {}).get("pk")]
    if empty:
        add("주의", n, empty[0], f"`{empty[0]}`이 빌 수 있어요", "JOIN으로 이으면 비어 있는 줄이 통째로 사라져서, 표를 이을 때마다 매출 합계가 달라져요.", f"설명 표에 ‘모름’ 줄(-1번)을 하나 두고, 비어 있으면 -1을 넣으세요.\nALTER TABLE {n} ALTER COLUMN {empty[0]} SET NOT NULL;", "합계가 늘 같으려면 모든 줄에 짝이 있어야 해요.")
    if not whole:
        add("주의", n, "", "같은 줄이 두 번 들어가도 막지 못해요", "하루치를 다시 채우다 겹치면 매출이 두 배가 되는데, 무엇이 겹쳤는지 찾을 길이 없어요.", f"원본의 번호를 함께 넣고 겹치지 않게 하세요.\nALTER TABLE {n} ADD COLUMN {grain}_id BIGINT NOT NULL UNIQUE;", "원본 번호가 있으면 원본과 맞춰 볼 수도 있어요.")
    said = [c["name"] for c, low, ty in cols if _TEXT.match(ty) and re.search(r"name$|title$|category|city|region|brand|이름|도시|분류", low) and not re.search(r"status|state|type|method|channel", low)]
    if said:
        add("제안", n, said[0], f"설명하는 글자({', '.join(said[:3])})가 기록 표에 있어요", "이름이 바뀌면 수백만 줄을 고쳐야 하고, 줄마다 같은 글자가 되풀이돼서 표가 커져요.", "설명 표(dim)로 옮기고 번호로 이으세요.", "기록 표는 번호와 숫자로 가볍게, 설명은 설명 표에 두어요. 줄마다 다른 짧은 상태 값은 그대로 둬도 돼요.")
    left = [c["name"] for c, low, _ in nums if _LEFT.search(low)]
    if left and not re.search(r"daily|snapshot|monthly|stock|balance|inventory", grain):
        add("주의", n, left[0], f"`{left[0]}`은 날짜끼리 더하면 안 되는 숫자예요", "월요일 재고 10개와 화요일 재고 10개를 더해 20개라고 하면 틀려요.", "남은 양은 하루에 한 줄씩 적는 표(예: fact_daily_stock)로 따로 두고, 마지막 날의 값이나 평균을 보세요.", "그 순간의 양과 그동안 일어난 양은 다루는 법이 달라요.")


def _dim(n, cols, links, whole, kind, add) -> None:
    stem, is_date = _stem(n), bool(_DATE.search(snake(n)))
    if not is_date:
        surrogate = [c for c, low, _ in cols if re.search(r"_(?:key|sk)$", low)]
        natural = [c for c, low, _ in cols if re.search(r"(?:_|^)(?:id|no|code|number|nk)$|번호$", low) and not (c.get("pk") and not surrogate)]
        if surrogate and not natural:
            add("주의", n, "", "원래 번호가 없어요", f"내일 {stem}의 값이 바뀌었을 때 어느 줄을 고쳐야 하는지 알 수 없어요. 기록을 채울 때 짝을 찾지도 못해요.", f"ALTER TABLE {n} ADD COLUMN {stem}_id BIGINT;", "이 표만의 번호(key)와 원본의 번호(id)를 둘 다 두어요.")
        span = [low for _, low, _ in cols if _SPAN.match(low)]
        starts, ends = [x for x in span if re.search(r"from|start|begin|effective", x)], [x for x in span if re.search(r"_to$|^to_|end|expir|current", x)]
        if starts and not ends:
            add("위험", n, starts[0], "이력의 끝을 알 수 없어요", "한 사람이 두 줄이 되면 어느 줄이 그날의 값인지 정할 수 없어서, 이을 때 기록이 두 배로 불어나요.", f"ALTER TABLE {n} ADD COLUMN valid_to DATE NOT NULL DEFAULT '9999-12-31';\nALTER TABLE {n} ADD COLUMN is_current BOOLEAN NOT NULL DEFAULT true;", "언제부터 언제까지 맞는 값인지 둘 다 있어야 이력이 돼요 (SCD 2).")
        elif starts and ends and (only := next((c["name"] for c in natural if frozenset([c["name"].lower()]) in whole), "")):
            add("위험", n, only, "이력을 남기려는데 번호가 겹칠 수 없게 돼 있어요", f"값이 바뀌어 새 줄을 넣는 순간 `{only}`가 겹쳐서 저장이 실패해요.", f"{only}의 UNIQUE를 빼고, 지금 값만 하나가 되게 막으세요.\nCREATE UNIQUE INDEX ON {n} ({only}) WHERE is_current;" if any(x == "is_current" for x in span) else f"{only}의 UNIQUE를 빼고 ({only}, {starts[0]})로 묶어 막으세요.", "이력을 남기면 같은 사람이 여러 줄이 되는 것이 맞아요.")
        secret = [c["name"] for c, low, _ in cols if _PRIVATE.search(low)]
        if secret:
            add("주의", n, secret[0], f"개인정보({', '.join(secret[:3])})가 들어 있어요", "분석용 표는 서비스보다 훨씬 많은 사람이 봐요. 엑셀로 내려받아 퍼지기도 쉬워요.", "꼭 필요하지 않으면 빼세요. 나이는 연령대로, 주소는 시·도까지만 남기면 대부분의 분석은 돼요.", "사람 수를 세거나 나눠 보는 데는 번호만 있으면 돼요.")
        stale = [c["name"] for c, low, ty in cols if _NUM.match(ty) and re.search(r"^(?:total|sum|lifetime|cumulative)_|_(?:count|spent|orders|visits)$|누적|총", low)]
        if stale:
            add("주의", n, stale[0], f"세어 둔 숫자({', '.join(stale[:3])})는 곧 낡아요", "주문이 들어올 때마다 이 표도 고쳐야 맞아요. 하루만 빠져도 기록 표의 합계와 달라져요.", "기록 표에서 그때그때 더하거나, 하루에 한 번 만드는 요약 표로 따로 두세요.", "설명 표에는 ‘어떤 사람인가’를, 기록 표에는 ‘무슨 일이 있었나’를 두어요.")
    for r in links:
        if kind.get(r["to"]) == "dim" and not _DATE.search(snake(r["to"])):
            add("제안", n, r["column"], f"설명 표가 또 설명 표를 가리켜요 ({n} → {r['to']})", f"{_stem(r['to'])}별로 볼 때마다 표를 하나 더 이어야 하고, 쓰는 사람이 길을 외워야 해요.", f"{r['to']}의 칸을 {n}에 합치세요 (예: {_stem(r['to'])}_name).", "이 모양을 눈송이(snowflake)라고 해요. 저장 공간은 아끼지만, 분석용에서는 합쳐 두는 쪽이 보통 더 편해요.")
