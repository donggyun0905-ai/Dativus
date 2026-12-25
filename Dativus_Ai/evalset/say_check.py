"""말로 ERD 고치기 시험: 할 일이 정답과 같은가 (이름은 정규식으로, 순서는 상관없음).

docker exec -w /tmp/dv dativus-fastapi-1 python -m evalset.say_check [cases_erdsay_holdout.jsonl]
"""
from __future__ import annotations

import json
import re
import sys
import time
from pathlib import Path

from ai_core import erd_say


def same(got: list[dict], want: list) -> bool:
    left = list(got)
    if len(got) != len(want) + sum(len(w[3]) for w in want if w[0] == "addTable" and len(w) > 3):
        return False
    full = lambda pat, text: re.fullmatch(pat, text or "", re.I) is not None

    def take(ok) -> bool:
        hit = next((a for a in left if ok(a)), None)
        if hit:
            left.remove(hit)
        return hit is not None
    for op, *w in want:
        if op == "addTable":
            made = next((a for a in left if a["op"] == op and full(w[0], a["name"])), None)
            if not made or not all(any(full(p, c["name"]) for c in made["columns"]) for p in w[1]) or not made["columns"]:
                return False
            left.remove(made)
            if not all(take(lambda a, p=p: a["op"] == "relation" and a["table"] == made["name"] and a["to"] == p) for p in (w[2] if len(w) > 2 else [])):
                return False
            continue
        ok = {
            "add": lambda a: a["table"] == w[0] and full(w[1], a["column"]) and re.match(w[2], a["type"]), "dropTable": lambda a: a["table"] == w[0], "dropColumn": lambda a: (a["table"], a["column"]) == (w[0], w[1]), "renameTable": lambda a: (a["table"], a["name"]) == (w[0], w[1]),
            "rename": lambda a: (a["table"], a["column"], a["name"]) == tuple(w), "unique": lambda a: (a["table"], a["cols"]) == (w[0], [w[1]]), "notnull": lambda a: (a["table"], a["column"]) == (w[0], w[1]), "type": lambda a: (a["table"], a["column"]) == (w[0], w[1]) and re.match(w[2], a["type"]),
            "relation": lambda a: a["table"] == w[0] and full(w[1], a["to"]), "dropRelation": lambda a: a["id"].startswith(w[0] + ".") and a["id"].endswith(">" + w[1]),
        }[op]
        if not take(lambda a: a["op"] == op and ok(a)):
            return False
    return not left


def main() -> None:
    from ai_core.nodes import fill_blanks
    n = good = 0
    for line in (Path(__file__).parent / (sys.argv[1] if len(sys.argv) > 1 else "cases_erdsay.jsonl")).read_text(encoding="utf-8").splitlines():
        c, calls, t = json.loads(line), [], time.time()
        got = erd_say.plan(c["sql"], c["query"], c["picked"], lambda *a: calls.append(1) or fill_blanks(*a))
        ok = same(got["acts"], c["want"])
        n, good = n + 1, good + ok
        print(f"{c['id']} {'O' if ok else 'X'} {time.time() - t:.1f}s {'모델' if calls else '코드만'} | {c['query']} | {' / '.join(got['doing']) or got['note'][:30]}", flush=True)
    print(f"맞음 {good}/{n}")


if __name__ == "__main__":
    main()
