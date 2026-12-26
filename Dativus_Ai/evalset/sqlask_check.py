"""SQL 짜기 시험 2: 실무에서 자주 묻는 모양(월별, 전월 대비, 누적, 비율, 무엇별 1등, 1건당 평균 …). 다섯 달치 자료를 넣은 진짜 PostgreSQL에서 정답과 견준다.

시험용 DB를 하나 띄우고: PG=postgresql://postgres:x@주소/postgres python -m evalset.sqlask_check [cases_sqlask_holdout.jsonl]
틀렸는데 아무 말도 안 한 것("조용히 틀림")을 따로 센다. 이것이 가장 나쁘다.
"""
from __future__ import annotations

import datetime as dt
import itertools
import json
import os
import re
import sys
import time
from collections import Counter
from decimal import Decimal
from pathlib import Path

import psycopg2

from ai_core import erd, sql_writer as w

WARN = re.compile(r"그대로 쓰면 안 돼요|통째로 쓴|반영하지 못|넣지 못|확신이 없")


def fill_tables(cur, ddl: str) -> None:
    """부모가 먼저인 순서로 적힌 표에 자료를 넣는다. 없는 짝, 빈 값, 같은 개수가 섞이지 않게 고르지 않은 분포로."""
    cur.execute("DROP SCHEMA public CASCADE; CREATE SCHEMA public")
    cur.execute(re.sub(r"--[^\n]*", "", ddl))
    e, size = erd.parse_ddl(ddl), {}
    fk = {(r["from"], r["column"]): r["to"] for r in e["relations"]}
    states = {"PAID": "PAID CANCELLED READY PAID PAID", "ACTIVE": "ACTIVE CANCELED DONE ACTIVE DONE"}
    for t in e["tables"]:
        name, up = t["name"], [c for c in t["columns"] if (t["name"], c["name"]) in fk]
        n = size[name] = 23 if not up else 14 if len(up) == 1 and not any("price" in c["name"] or c["name"].endswith("_at") for c in t["columns"]) else 157
        for i in range(1, n + 1):
            row = []
            for k, c in enumerate(t["columns"]):
                col, ty = c["name"], c["type"]
                if col == "id":
                    row.append(i)
                elif (name, col) in fk:                          # 몇몇 부모에는 아무것도 안 달린다
                    m = max(size[fk[(name, col)]] - 4, 2)
                    row.append(1 + int(((i * (37 + 16 * k) + k * 11) % 101 / 101) ** 1.7 * m))
                elif ty.startswith("TIMESTAMP"):
                    row.append(dt.datetime(2026, 8, 3, 0, 20) + dt.timedelta(hours=(i * 53 + k * 7) % 3290, minutes=i % 50))
                elif "status" in col:
                    row.append(next(v.split() for s, v in states.items() if s in ddl)[(i * 7) % 5])
                elif col == "rating":
                    row.append(1 + (i * i) % 5)
                elif col == "quantity":
                    row.append(1 + (i * 3) % 7)
                elif ty.startswith("DEC"):
                    row.append(1000 + (i * i * 173) % 48900)
                elif col in ("city", "region", "category"):
                    row.append("가나다라마"[(i * i + i // 3) % 5])
                else:
                    row.append(f"{name}{i}")
            cur.execute(f"INSERT INTO {name} VALUES ({','.join(['%s'] * len(row))})", row)


def _norm(v):
    if isinstance(v, (int, float, Decimal)):
        return round(float(v), 1)
    if isinstance(v, dt.datetime):
        return str(v.date()) if v.time() == dt.time(0) else str(v)
    return "" if v is None else str(v)


def _like(a, b) -> bool:
    """비율은 0.25로 내도 25.0으로 내도 맞다"""
    if isinstance(a, float) and isinstance(b, float):
        return abs(a - b) <= max(0.11, abs(b) * 0.002) or abs(a * 100 - b) <= 0.11 and abs(b) <= 1000
    if isinstance(a, str) and isinstance(b, str) and re.match(r"\d{4}-\d\d-01$", b):
        return a[:7] == b[:7]                                    # 월을 '2026-10'으로 적어도 된다
    return a == b


def same(got: list[tuple], want: list[tuple], top: bool = False) -> bool:
    if len(got) != len(want):
        return False
    if not want:
        raise SystemExit("정답이 한 줄도 안 나오는 문제는 채점할 수 없다")
    if top:                                      # 상위 N은 같은 값이 여럿이면 누가 뽑혀도 맞다. 순위에 쓴 값만 본다
        return any(sorted(map(_norm, c), key=str) == sorted((_norm(w[-1]) for w in want), key=str) for c in zip(*got))
    G, W = [[_norm(v) for v in c] for c in zip(*got)], [[_norm(v) for v in c] for c in zip(*want)]
    if len(G) > 9 or len(G) < len(W):
        return False
    raw = [[v for v in c] for c in zip(*got)]
    for pick in itertools.permutations(range(len(G)), len(W)):
        left = [tuple(raw[i][r] for i in pick) for r in range(len(got))]
        nice = [tuple(_norm(v) if not isinstance(v, (int, float, Decimal)) else float(v) for v in row) for row in left]
        rows, ok = list(nice), True
        for r in range(len(want)):
            target = [W[c][r] for c in range(len(W))]
            hit = next((x for x in rows if all(_like(a, b) for a, b in zip(x, target))), None)
            if hit is None:
                ok = False
                break
            rows.remove(hit)
        if ok:
            return True
    return False


def main() -> None:
    from langchain_core.messages import HumanMessage, SystemMessage

    from ai_core.nodes import _sql_llm
    ask = lambda s, u: _sql_llm.invoke([SystemMessage(content=s), HumanMessage(content=u)]).content
    fill = lambda s, u, f: _sql_llm.invoke([SystemMessage(content=s), HumanMessage(content=u)], format=f).content
    db = psycopg2.connect(os.environ["PG"])
    db.autocommit = True
    cur, seen, n, ok = db.cursor(), "", 0, Counter()
    for line in (Path(__file__).parent / (sys.argv[1] if len(sys.argv) > 1 else "cases_sqlask.jsonl")).read_text(encoding="utf-8").splitlines():
        c = json.loads(line)
        if c["sql"] != seen:
            fill_tables(cur, c["sql"])
            seen = c["sql"]
            if c.get("after"):                         # 도시·분류를 사람이 쓰는 값으로 (서울, 한식)
                cur.execute(c["after"])
        cur.execute(c["reference"])
        want, t = cur.fetchall(), time.time()
        wants = [want]
        for other in c.get("also", []):              # 뜻이 같은 다른 모양
            cur.execute(other)
            wants.append(cur.fetchall())
        got = w.write(c["query"], ask, c["sql"], today=dt.date.fromisoformat(c["today"]), fill=fill)
        try:
            cur.execute(got["sql"])
            rows, err = cur.fetchall(), ""
        except psycopg2.Error as e:
            rows, err = [], str(e).split("\n")[0]
        right, told = any(same(rows, x, bool(re.search(r"LIMIT", c["reference"]))) for x in wants), bool(got["wrong"] or WARN.search(got["answer"]))
        n += 1
        ok["맞음"] += right
        ok["조용히 틀림"] += not right and not told
        ok["맞는데 겁줌"] += right and told
        print(f"{c['id']} {'O' if right else 'x(알림)' if told else 'X'} {time.time() - t:.1f}s {got.get('how', '')} 정답 {len(want)}줄 나온 것 {len(rows)}줄 | {c['query'][:50]} {err[:90]}", flush=True)
        if not right:
            print("    ", re.sub(r"\s+", " ", got["sql"])[:330], flush=True)
    print(f"맞음 {ok['맞음']}/{n} · 조용히 틀림 {ok['조용히 틀림']} · 맞는데 겁줌 {ok['맞는데 겁줌']}")


if __name__ == "__main__":
    main()
