"""말로 파이프라인 그리기 시험: 그린 상자의 뜻이 정답과 같은가.

docker exec -w /tmp/dv dativus-fastapi-1 python -m evalset.pipesay_check [cases_pipesay_holdout.jsonl]
"""
from __future__ import annotations

import json
import re
import sys
import time
from pathlib import Path

from ai_core import pipe_say, sql_plan
from ai_core.pipe_doc import Doc


def meaning(got: dict) -> dict | None:
    if not got["doc"]:
        return None
    Doc(**got["doc"])
    n = {}
    for x in got["doc"]["nodes"]:
        n.setdefault(x["kind"], []).append(x["conf"])
    g, s = n["group"][0], n["save"][0]
    return {"src": n["table"][0]["table"], "filter": [[r["col"], r["op"], r["value"]] for f in n.get("filter", []) for r in f["rules"]], "keys": [f"{k['by']}:{k['col']}" if k["by"] else k["col"] for k in g["keys"]], "aggs": [[a["fn"], a["col"]] for a in g["aggs"]],
            "mode": s["mode"], "day": bool(n["table"][0]["day"]), "dedupe": n["dedupe"][0]["keys"] if "dedupe" in n else None, "table": s["table"], "at": got["schedule"].get("at"), "every": got["schedule"]["every"], "check": "check" in n}


def same(got: dict | None, want: dict | None) -> bool:
    if not got or not want:
        return got is None and want is None
    if len(got["filter"]) != len(want.get("filter", [])) or bool(got["dedupe"]) != bool(want.get("dedupe")) or got["check"] != want.get("check", False):
        return False
    return all(g[:2] == w[:2] and re.fullmatch(w[2], g[2], re.I) for g, w in zip(got["filter"], want.get("filter", []))) and sorted(got["aggs"]) == sorted(want["aggs"]) and sorted(got["keys"]) == sorted(want["keys"]) and all(got[k] == v for k, v in want.items() if k not in ("filter", "aggs", "keys"))


def main() -> None:
    from ai_core.nodes import fill_blanks
    n = good = 0
    for line in (Path(__file__).parent / (sys.argv[1] if len(sys.argv) > 1 else "cases_pipesay.jsonl")).read_text(encoding="utf-8").splitlines():
        c, calls, t = json.loads(line), [], time.time()
        got = pipe_say.plan(c["query"], [sql_plan.read(c["sql"])], lambda *a: calls.append(1) or fill_blanks(*a))
        ok = same(m := meaning(got), c["want"])
        n, good = n + 1, good + ok
        print(f"{c['id']} {'O' if ok else 'X'} {time.time() - t:.1f}s {'모델' if calls else '코드만'} | {c['query']} | {' / '.join(got['doing']) or got['note'][:40]}" + ("" if ok else f"\n    {m}"), flush=True)
    print(f"맞음 {good}/{n}")


if __name__ == "__main__":
    main()
