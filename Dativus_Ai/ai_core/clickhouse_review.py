"""ClickHouse 테이블 봐주기 — 일반 DB와 규칙이 달라서(기본 키가 하나뿐임을 지켜 주지 않음) erd_review와 따로 둔다 (순수 함수)."""
from __future__ import annotations

import re

from ai_core import erd
from ai_core.erd_review import _MONEY

_ENGINE = r"\bENGINE\s*=\s*(\w+)\s*(\((?:[^()]|\([^()]*\))*\))?"
_CHANGING = re.compile(r"^(?:status|state|updated_?at|modified_?at|inserted_?at|ingested_?at|version|ver|amount|price|quantity|qty|count|is_deleted|deleted)$|상태", re.I)
_UNIQUE_ID = re.compile(r"^(?:id|uuid|guid|event_?id|message_?id|request_?id|trace_?id|log_?id)$", re.I)
_TIME = re.compile(r"^(?:ts|at|time|timestamp|datetime|\w+_(?:at|time|ts|ms))$", re.I)
_FEW = re.compile(r"(?:^|_)(?:status|state|type|kind|category|country|device|os|browser|lang|gender|channel|platform|level)$", re.I)


def has_table(text: str) -> bool:
    return bool(erd.has_ddl(text) and re.search(r"\bENGINE\s*=\s*(?:Replicated)?(?:Shared)?(?:\w*MergeTree|Kafka|Memory|Log|TinyLog|StripeLog)\b", text, re.I))


def _clean(expr: str) -> list[str]:
    expr = expr.strip()
    if expr.startswith("(") and erd._body(expr, 1)[1] == len(expr):
        expr = expr[1:-1]
    return [p.strip(" `\"") for p in erd._split(expr) if p.strip()]


def _clause(tail: str, name: str) -> list[str] | None:
    """엔진 뒤의 ORDER BY·PARTITION BY 같은 절. 없으면 None."""
    m = re.search(rf"\b{name}\s+", tail, re.I)
    if not m:
        return None
    rest = tail[m.end():]
    stop = re.search(r"\b(?:PARTITION\s+BY|PRIMARY\s+KEY|ORDER\s+BY|SAMPLE\s+BY|TTL|SETTINGS|COMMENT|AS\s+SELECT)\b", rest, re.I)
    return _clean(rest[:stop.start()] if stop else rest)


def tables(sql: str) -> list[dict]:
    sql = erd._strip_comments(sql)
    out = []
    for m in erd._CREATE_RE.finditer(sql):
        body, end = erd._body(sql, m.end())
        tail = sql[end:]
        stop = re.search(r";|\bCREATE\s+(?:TABLE|MATERIALIZED|VIEW|DATABASE|OR)\b", tail, re.I)
        tail = tail[:stop.start()] if stop else tail
        e = re.search(_ENGINE, tail, re.I)
        if not e:
            continue
        cols = {}
        for part in erd._split(body):
            c = re.match(rf"\s*({erd._NAME})\s+([\s\S]+)", part)
            if c and not re.match(r"(?:INDEX|PROJECTION|CONSTRAINT|PRIMARY)\b", part.strip(), re.I):
                cols[erd._bare(c.group(1))] = c.group(2).strip()
        out.append({"name": erd._bare(m.group(1)), "cols": cols, "engine": e.group(1), "args": _clean(e.group(2) or ""), "order": _clause(tail[e.end():], r"ORDER\s+BY"),
                    "primary": _clause(tail[e.end():], r"PRIMARY\s+KEY"), "part": _clause(tail[e.end():], r"PARTITION\s+BY"), "ttl": bool(re.search(r"\bTTL\b", tail + body, re.I))})
    return out


def review(sql: str) -> list[tuple]:
    """[(level, 테이블, what, when, fix, why)]"""
    out = []
    ts = tables(sql)
    for t in ts:
        n, cols, engine, order = t["name"], t["cols"], t["engine"].lower(), t["order"] or t["primary"]
        add = lambda level, what, when, fix, why: out.append((level, n, what, when, fix, why))
        if engine == "memory":
            add("위험", "ClickHouse를 다시 켜면 비어 있어요", "Memory 엔진은 디스크에 쓰지 않아서 재시작하면 자료가 없어져요.", "ENGINE = MergeTree ORDER BY (…)", "잠깐 쓰는 중간 표면 괜찮아요.")
            continue
        if engine == "kafka":
            if not re.search(r"\bMATERIALIZED\s+VIEW\b", sql, re.I):
                add("주의", "이 표만으로는 저장되지 않아요", "Kafka 엔진 표는 토픽을 들여다보는 창이에요. 직접 SELECT하면 그 메시지는 읽은 것이 되어 다시 볼 수 없어요.", "저장할 MergeTree 표를 따로 만들고 CREATE MATERIALIZED VIEW … TO 저장표 AS SELECT … 로 잇기", "창에서 상자로 옮겨 담는 사람이 구체화 뷰예요. 이미 다른 파일에 있으면 넘어가세요.")
            continue
        if "mergetree" not in engine:
            continue
        plain = [k.lower() for k in order or []]
        if not order or plain == ["tuple()"]:
            add("위험", "찾을 때마다 전부 읽어요", "정렬 키가 없으면 '어제 자료만' 조회해도 표 전체를 읽어요. 자료가 쌓일수록 똑같이 느려져요.", "ORDER BY (자주 거르는 칸, …, 시각)", "ClickHouse에서 ORDER BY는 저장 순서예요. 일반 DB의 인덱스 역할을 해요.")
        elif _UNIQUE_ID.match(plain[0]) and engine in ("mergetree", "replicatedmergetree"):
            add("위험", "정렬 키가 조회에 도움이 안 돼요", f"맨 앞이 `{order[0]}`라 자료가 무작위로 흩어져요. '이 사용자의 지난주'를 찾아도 거의 모든 조각을 읽어요.", f"ORDER BY (user_id 같은 자주 거르는 칸, 시각, {order[0]})", "앞에는 WHERE에 늘 나오고 종류가 적은 칸, 뒤로 갈수록 종류가 많은 칸을 둬요.")
        elif len(plain) > 1 and _TIME.match(plain[0]):
            add("주의", "시각이 맨 앞이면 뒤의 칸은 쓸모가 없어요", f"`{order[0]}`은 거의 다 다른 값이라, 그 뒤의 `{order[1]}`로 찾을 때는 순서가 도움이 안 돼요.", f"ORDER BY ({order[1]}, {order[0]}) 또는 ORDER BY (toDate({order[0]}), {order[1]})", "전화번호부가 성·이름 순인 것과 같아요. 첫 글자가 모두 다르면 둘째 글자는 볼 일이 없어요. 늘 시간으로만 찾으면 지금도 좋아요.")
        low = next(((k, m.group(1)) for i, k in enumerate(plain) if (m := re.match(r"to(?:date|yyyymm\w*|startof\w+|monday)\(\s*`?(\w+)`?[^)]*\)$", k)) and m.group(1) in [x.strip("`") for x in plain[i + 1:]]), None)
        if low:
            add("주의", "앞의 날짜가 쓰이지 않을 수 있어요", f"정렬 키에 `{low[1]}`이 따로 있으면, `WHERE {low[1]} >= …` 조건은 뒤의 {low[1]}에만 걸리고 앞의 `{order[plain.index(low[0])]}`은 놀아요. 하루치를 물어도 다 읽어요.", f"ORDER BY에서 뒤의 {low[1]}을 빼거나, 물을 때 toDate({low[1]}) = … 조건을 함께 적기", "ClickHouse 25.8에서 재 보니 100만 줄 가운데 하루를 물었는데 전부 읽었어요. EXPLAIN indexes = 1로 읽는 묶음 수를 확인해 보세요.")
        part = " ".join(t["part"] or [])
        fine = part and not re.search(r"\bto(?:YYYYMM|StartOf(?:Month|Quarter|Year)|Year|Monday|Date|YYYYMMDD|StartOfDay|StartOfWeek|StartOfInterval)\b|^tuple\(\)$|toLastDayOfMonth", part, re.I)
        if part and (fine and re.search(r"_?id\b|user|time|_at\b|\bts\b|uuid|session", part, re.I) or re.search(r"toHour|toStartOf(?:Hour|Minute)|cityHash64\((?![^)]*\)\s*%)", part, re.I)):
            add("위험", "파티션이 너무 많이 생겨요", f"`PARTITION BY {part}`면 값마다 폴더가 하나씩 생겨요. 한 번 저장할 때 100개가 넘게 갈라지면 오류로 거부하고, 조각이 너무 많아져 조회도 느려져요.", "PARTITION BY toYYYYMM(시각)", "파티션은 빨리 찾으려고가 아니라 오래된 것을 통째로 지우려고 써요. 찾는 속도는 ORDER BY가 맡아요.")
        elif part and re.search(r"toDate\b|toYYYYMMDD\b|toStartOfDay", part, re.I):
            add("제안", "하루에 파티션 하나는 많을 수 있어요", "1년이면 365개예요. 하루 자료가 적으면 작은 조각만 잔뜩 생겨요. 지난 자료를 한꺼번에 넣을 때 100개 제한에도 걸려요.", "PARTITION BY toYYYYMM(시각)", "하루에 수억 건이거나 날짜별로 지워야 하면 하루 단위도 맞아요.")
        if "replacing" in engine:
            args = [a for a in t["args"] if not a.startswith("'")]
            bad = next((k for k in plain if _CHANGING.match(k) or args and k == args[0].lower()), None)
            if bad:
                add("위험", "바뀐 값이 합쳐지지 않아요", f"`{bad}`가 정렬 키에 있어서, 상태가 바뀐 줄은 '다른 줄'로 남아요. 같은 주문이 '결제'와 '취소' 두 줄로 영원히 있어요.", f"ORDER BY에서 {bad}를 빼고, 바뀌지 않는 키(예: order_id)만 두기", "ReplacingMergeTree는 ORDER BY가 모두 같은 줄끼리만 하나로 합쳐요.")
            if not args:
                add("주의", "어느 줄이 남을지 정하지 않았어요", "버전 칸이 없으면 나중에 들어온 줄이 남아요. 늦게 도착한 옛날 값이나 다시 넣은 자료가 새 값을 덮어요.", "ENGINE = ReplacingMergeTree(updated_at)", "버전이 가장 큰 줄을 남겨요. 바뀐 시각이나 순번이면 돼요. 늘 순서대로만 들어오면 없어도 돼요.")
            if t["part"] and not any(re.search(rf"\b{re.escape(k)}\b", part, re.I) for k in plain if re.fullmatch(r"\w+", k)):
                add("주의", "달이 다르면 합쳐지지 않아요", f"`{part}`가 다른 줄끼리는 다른 폴더에 있어서 합쳐지지 않아요. 11월 주문을 12월 시각으로 고쳐 넣으면 두 줄이 남아요.", "파티션 기준은 바뀌지 않는 시각(처음 만든 때)으로 두기", "합치기는 한 파티션 안에서만 일어나요. 이미 만든 시각으로 나눴으면 괜찮아요.")
            if not re.search(rf"\b{re.escape(n)}\s+(?:AS\s+\w+\s+)?FINAL\b|argMax", sql, re.I):
                add("제안", "합치기 전에는 두 줄이 보여요", "언제 합쳐질지는 정해져 있지 않아서, 방금 넣은 자료를 바로 세면 많게 나와요.", f"SELECT … FROM {n} FINAL  또는 argMax(값, 버전)으로 묶기", "이미 그렇게 조회하고 있으면 넘어가세요.")
        if "summing" in engine or "aggregating" in engine:
            add("제안", "조회할 때도 더해야 해요", "합치기 전 조각에는 같은 키가 여러 줄 남아 있어서, 그냥 SELECT하면 일부만 더한 값이 보여요.", "SELECT 키, sum(값) … GROUP BY 키" if "summing" in engine else "SELECT 키, sumMerge(값) … GROUP BY 키", "뒤에서 합치는 것은 줄을 줄여 주는 일이지, 결과를 약속하는 일이 아니에요.")
        money = [c for c, ty in cols.items() if _MONEY.search(c.lower()) and re.match(r"(?:Nullable\()?(?:Float|BFloat)", ty, re.I)] + [c for c, ty in cols.items() if re.fullmatch(r"revenue|sales", c, re.I) and re.match(r"Float", ty, re.I)]
        if money:
            add("주의", "돈을 어림값으로 저장해요", f"`{money[0]}`가 Float라 많이 더하면 몇 원씩 어긋나고, 돌릴 때마다 끝자리가 달라지기도 해요.", f"{money[0]} Decimal(18, 2)  -- 원 단위만 쓰면 Int64", "추정치나 비율이면 Float가 맞아요.")
        text = [c for c, ty in cols.items() if _FEW.search(c) and re.match(r"(?:Nullable\()?String", ty, re.I)]
        if text:
            add("제안", "종류가 적은 글자 칸은 더 작게 담을 수 있어요", f"{', '.join(f'`{c}`' for c in text[:4])}처럼 값이 몇 가지뿐인 칸을 String으로 두면 매번 글자를 통째로 읽어요.", f"{text[0]} LowCardinality(String)", "값의 목록을 따로 두고 번호만 저장해요. 종류가 1만 개를 넘지 않으면 대개 이득이에요.")
        null = [c for c, ty in cols.items() if re.match(r"Nullable\(", ty, re.I)]
        if len(null) >= 3:
            add("제안", "Nullable이 많아요", f"{len(null)}개 칸마다 '비었나'를 적는 파일이 하나씩 더 생겨서 느려져요.", "비어도 되는 뜻이 없으면 DEFAULT 0이나 DEFAULT '' 쓰기", "0과 '모름'을 구별해야 하는 칸에만 Nullable을 써요.")
        zone = [c for c, ty in cols.items() if re.match(r"DateTime(?:64)?(?:\(\s*\d*\s*\))?(?:\s|$)", ty, re.I)]
        if zone and part and re.search(r"toDate|toYYYYMMDD|toStartOfDay", part, re.I):
            add("주의", "'하루'가 아침 9시에 바뀔 수 있어요", f"`{zone[0]}`에 시간대가 없으면 서버 시간대를 따라요. 서버가 UTC면 한국 새벽 0시~9시 자료가 전날로 묶여요.", f"{zone[0]} DateTime('Asia/Seoul')", "저장된 값은 같고, 날짜로 바꿀 때의 기준만 달라져요.")
        if not t["ttl"] and re.search(r"log|event|raw|metric|trace|로그", n, re.I):
            add("제안", "언제 지울지 안 정했어요", "로그와 이벤트는 멈추지 않고 쌓여서, 몇 달 뒤 디스크가 차면 저장이 통째로 멈춰요.", f"TTL {next((c for c, ty in cols.items() if ty.lower().startswith('date')), '시각')} + INTERVAL 180 DAY", "정한 기간이 지난 것을 알아서 지워요. 계속 둘 원본이면 넘어가세요.")
    seen, kept = set(), []                          # 같은 제안이 표마다 되풀이되면 한 번만 말하고 나머지는 이름만
    for f in out:
        if f[0] == "제안" and f[2] in seen:
            continue
        seen.add(f[2])
        others = list(dict.fromkeys(x[1] for x in out if x[2] == f[2] and x[1] != f[1])) if f[0] == "제안" else []
        kept.append((*f[:3], f[3] + (f" ({', '.join(others[:3])}도 같아요)" if others else ""), *f[4:]))
    out = kept
    return sorted(out, key=lambda f: ("위험", "주의", "제안").index(f[0]))
