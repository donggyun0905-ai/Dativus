"""SQL 짜기 시험: 정답 SQL과 같은 가짜 자료에서 돌려 결과가 같은지 본다. 모델이 통째로 쓴 것과 지금 방식(빈칸 고르기 + 조립)을 나란히 잰다.

docker exec -w /tmp/dv dativus-fastapi-1 python -m evalset.sql_check [cases_sql_holdout.jsonl]
칸의 순서·이름·더 꺼낸 칸은 따지지 않는다. 정답의 칸이 모두 있고 줄이 같으면 맞음. 상위 N은 순위에 쓴 값만 본다(같은 값이 여럿이면 누가 뽑혀도 맞음).
"""
from __future__ import annotations

import datetime as dt
import itertools
import json
import re
import sys
import time
from collections import Counter
from pathlib import Path

from ai_core import sql_writer as w


def _norm(v):
    return round(float(v), 4) if isinstance(v, (int, float)) else "" if v is None else str(v)


def same(got: dict, want: dict, top: bool) -> bool:
    if not got.get("ok") or not want.get("ok") or len(got["rows"]) != len(want["rows"]):
        return False
    g = [[_norm(v) for v in col] for col in zip(*got["rows"])] if got["rows"] else []
    t = [[_norm(v) for v in col] for col in zip(*want["rows"])] if want["rows"] else []
    if top:
        return any(sorted(map(str, c)) == sorted(map(str, t[-1])) for c in g)
    if t and re.search(r"name|title", want["columns"][0]) is None and len(t) > 1 and not any(sorted(map(str, c)) == sorted(map(str, t[0])) for c in g):
        t = t[1:]                                    # 번호는 안 꺼내고 이름만 보여 줘도 된다
    rows = Counter(zip(*[map(str, c) for c in t]))
    return any(Counter(zip(*[map(str, g[i]) for i in pick])) == rows for pick in itertools.permutations(range(len(g)), len(t))) if len(g) <= 8 else False


def main() -> None:
    from ai_core.nodes import _sql_llm
    from langchain_core.messages import HumanMessage, SystemMessage
    ok = Counter()
    n = 0
    for line in (Path(__file__).parent / (sys.argv[1] if len(sys.argv) > 1 else "cases_sql.jsonl")).read_text(encoding="utf-8").splitlines():
        c = json.loads(line)
        today = dt.date.fromisoformat(c["today"])

        def ask(system, user):
            return _sql_llm.invoke([SystemMessage(content=system), HumanMessage(content=user)]).content

        def fill(system, user, form):
            return _sql_llm.invoke([SystemMessage(content=system), HumanMessage(content=user)], format=form).content
        ddl, span = w.ddl_of(c["query"]), w.period(c["query"], today)
        raw = w.extract(ask(*w.prompt(c["query"], ddl, span)))
        t0 = time.time()
        got = w.write(c["query"], ask, today=today, fill=fill)
        top = bool(re.search(r"LIMIT", c["reference"]))
        want = w.run(c["reference"], ddl, span)
        a, b = same(w.run(raw, ddl, span), want, top), same(w.run(got["sql"], ddl, span), want, top)
        warned = bool(got["wrong"] or [f for f in got["found"] if f.level == "위험"])
        n, ok["처음"], ok["고친 뒤"], ok["틀렸지만 알림"] = n + 1, ok["처음"] + a, ok["고친 뒤"] + b, ok["틀렸지만 알림"] + (not b and warned)
        print(f"{c['id']} {'O' if a else 'X'} → {'O' if b else 'X'} {time.time() - t0:.1f}s {'조립' if not got['tries'] else '모델 ' + str(got['tries']) + '번'} 정답 {len(want.get('rows', []))}줄 | {c['query'].splitlines()[0][:44]} | 고침 {len(got['done'])}{' | 알림 ' + '; '.join(got['wrong'])[:90] if got['wrong'] else ''}", flush=True)
        if not b:
            print("   ", json.dumps(got.get("plan"), ensure_ascii=False), "\n   ", re.sub(r"\s+", " ", got["sql"])[:400], flush=True)
    print(f"맞음: 모델이 통째로 {ok['처음']}/{n} → 지금 방식 {ok['고친 뒤']}/{n} · 틀렸는데 알린 것 {ok['틀렸지만 알림']}")


if __name__ == "__main__":
    main()
