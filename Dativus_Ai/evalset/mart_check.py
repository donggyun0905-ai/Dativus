"""분석용 표 봐주기 채점: python -m evalset.mart_check. 심은 실수를 찾나, 문제없는 설계를 탓하지 않나(제안은 세지 않음)"""
import json
import re
from pathlib import Path

from ai_core import erd, erd_review

found = blamed = extra = n = 0
for line in (Path(__file__).parent / "mart_designs.jsonl").read_text(encoding="utf-8").splitlines():
    c = json.loads(line)
    got = erd_review.review(erd.parse_ddl(c["sql"]))
    if c["expect"]:
        n += 1
        ok = all(any(re.search(e, f.what) for f in got) for e in c["expect"])
        more = [f.what for f in got if f.level != "제안" and not any(re.search(e, f.what) for e in c["expect"])]
        found += ok
        extra += len(more)
        print(c["id"], "O" if ok else "X", c["expect"], "" if ok and not more else [f.what for f in got])
    else:
        bad = [f"{f.level} {f.table}.{f.column} {f.what}" for f in got if f.level != "제안"]
        blamed += bool(bad)
        print(c["id"], "O" if not bad else "탓함", bad)
print(f"심은 실수 {found}/{n} · 문제없는 설계를 탓함 {blamed} · 엉뚱한 지적 {extra}")
