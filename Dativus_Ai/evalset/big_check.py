"""큰 ERD(표 20개 이상) 시험. 자료는 dativus-frontend/tools/big-erd가 만든다.

python -m evalset.big_check read <made 폴더> <결과 폴더>    서버가 읽은 표·칸·관계가 정답(없으면 화면이 읽은 것)과 같은지, 점검이 터지거나 느리지 않은지
PG=… python -m evalset.big_check ask <made 폴더> <결과 폴더> [model]    큰 ERD를 주고 SQL을 짜 달라고 한 뒤, 자료가 든 PostgreSQL에서 정답과 견준다
"""
from __future__ import annotations

import datetime as dt
import glob
import json
import os
import re
import sys
import time
from collections import Counter, defaultdict

from ai_core import erd, erd_fix, erd_review, sql_plan, sql_review


def _low(rows) -> dict:
    return {str(t).lower(): {str(c).lower() for c in cs} for t, cs in rows}


def read(made: str, out: str) -> None:
    n, bad, slow = 0, defaultdict(list), Counter()
    for f in sorted(glob.glob(f"{out}/*.out.json")):
        o = json.load(open(f))
        src = f"{made}/{o['id']}.json"
        m = json.load(open(src)) if os.path.exists(src) else {"sql": open(f"{made}/{o['id']}.sql").read()}
        view = o.get("view")
        if not view:
            continue
        n += 1
        truth = m.get("truth")
        want, rels = (_low((t["name"], t["columns"]) for t in truth["tables"]), truth["relations"]) if truth else (_low(view["tables"]), view["relations"])
        t0 = time.time()
        try:
            e = erd.parse_ddl(m["sql"])
            slow["읽기"] = max(slow["읽기"], time.time() - t0)
            got = _low((t["name"], [c["name"] for c in t["columns"]]) for t in e["tables"])
            if d := [f"{t}: 빠짐{sorted(want[t] - got.get(t, set()))[:4]} 더{sorted(got.get(t, set()) - want[t])[:4]}" for t in want if want[t] != got.get(t)] + [f"없는 표 {t}" for t in got if t not in want]:
                bad["표·칸"].append((o["id"], len(d), d))
            a, b = {f"{r['from']}.{r['column']}>{r['to']}".lower() for r in e["relations"] if not r.get("guess")}, {f"{x}.{y}>{z}".lower() for x, y, z in rels}
            if a != b:
                bad["관계"].append((o["id"], len(a ^ b), [f"없음 {x}" for x in sorted(b - a)] + [f"더 {x}" for x in sorted(a - b)]))
            t0 = time.time()
            found = erd_review.review(e)
            items = erd_fix.plan(e, found)
            slow["점검"] = max(slow["점검"], time.time() - t0)
            slow["지적 수(가장 많은)"] = max(slow["지적 수(가장 많은)"], len(items))
            for i in items:
                slow[f"지적 {i['level']}"] += 1
            t0 = time.time()
            db = sql_plan.read(m["sql"])
            slow["SQL용 읽기"] = max(slow["SQL용 읽기"], time.time() - t0)
            if not db and want:
                bad["SQL용으로 못 읽음"].append((o["id"], 1, []))
            for q in m.get("asks", []):                  # 맞는 SQL을 위험하다고 하면 안 된다
                if d := [f"{x.what} ← {q['reference']}" for x in sql_review.review(q["reference"], m["sql"]) if x.level == "위험"]:
                    bad["맞는 SQL을 위험하다고"].append((o["id"], len(d), d))
        except Exception as x:
            bad["터짐"].append((o["id"], 1, [f"{type(x).__name__} {x}"[:200]]))
    print(f"ERD {n}개", {k: round(v, 2) for k, v in slow.items()})
    for k, l in bad.items():
        print(f"\n[{k}] ERD {len(l)}개, {sum(x[1] for x in l)}건")
        for i, c, d in l[:6]:
            print(f"  {i} ({c})", " | ".join(d[:3])[:330])


def ask(made: str, out: str, model: bool) -> None:
    import psycopg2

    from ai_core import sql_writer as w
    from evalset.sqlask_check import WARN, same
    if model:
        from langchain_core.messages import HumanMessage, SystemMessage

        from ai_core.nodes import _sql_llm
        write = lambda s, u: _sql_llm.invoke([SystemMessage(content=s), HumanMessage(content=u)]).content
        fill = lambda s, u, f: _sql_llm.invoke([SystemMessage(content=s), HumanMessage(content=u)], format=f).content
    else:
        class Need(Exception):
            pass

        def write(*_a):
            raise Need()
        fill = write
    db = psycopg2.connect(os.environ["PG"])
    db.autocommit = True
    cur, by, ok, n, t_max = db.cursor(), defaultdict(Counter), Counter(), 0, 0.0
    ids = os.getenv("ONLY", "").split(",") if os.getenv("ONLY") else None
    for f in sorted(glob.glob(f"{made}/*.json")):
        m = json.load(open(f))
        if m["kind"] != "pg" or (ids and m["id"] not in ids):
            continue
        cur.execute("DROP SCHEMA public CASCADE; CREATE SCHEMA public")
        todo = [s for s in re.split(r";\s*(?:\n|$)", m["sql"]) if s.strip()]
        while todo:
            left = []
            for s in todo:
                try:
                    cur.execute(s)
                except psycopg2.Error:
                    left.append(s)
            if len(left) == len(todo):
                raise SystemExit(f"{m['id']}: 표를 못 만듦 {left[0][:80]}")
            todo = left
        cur.execute(open(f"{out}/{m['id']}.data.sql").read())
        for q in m["asks"]:
            cur.execute(q["reference"])
            want, t0 = cur.fetchall(), time.time()
            if not want:
                continue
            n += 1
            try:
                got = w.write(q["query"], write, m["sql"], today=dt.date(2026, 12, 26), fill=fill)
            except Exception as x:
                if type(x).__name__ != "Need":
                    raise
                by[q["shape"]]["모델이 필요"] += 1
                print(f"{m['id']} ? 모델 | {q['query']}")
                continue
            took = time.time() - t0
            t_max = max(t_max, took)
            try:
                cur.execute(got["sql"])
                rows, err = cur.fetchall(), ""
            except psycopg2.Error as e:
                rows, err = [], str(e).split("\n")[0]
            full = [r for r in rows if None not in r]         # 날짜가 빈 줄을 한 줄로 보여 준 것은 틀린 것이 아니다
            right, told = same(rows, want, "LIMIT" in q["reference"]) or bool(full) and full != rows and same(full, want, "LIMIT" in q["reference"]), bool(got["wrong"] or WARN.search(got["answer"]))
            how = "맞음" if right else "틀렸다고 알림" if told else "조용히 틀림"
            by[q["shape"]][how] += 1
            ok[how] += 1
            ok["맞는데 겁줌"] += right and told
            if not right or told:
                print(f"{m['id']} {how} {took:.0f}s {got.get('how', '')} | {q['query']} {err[:80]} {got.get('unmet') or ''}{[m.group(0) for m in [WARN.search(got['answer'])] if m]}\n     나온 것 {re.sub(chr(10), ' ', got['sql'])[:260]}\n     정답     {q['reference'][:200]}", flush=True)
    for k, c in by.items():
        print(f"{k}: {dict(c)}")
    print(f"질문 {n}개 · {dict(ok)} · 가장 오래 {t_max:.0f}초")


if __name__ == "__main__":
    read(sys.argv[2], sys.argv[3]) if sys.argv[1] == "read" else ask(sys.argv[2], sys.argv[3], "model" in sys.argv[4:])
