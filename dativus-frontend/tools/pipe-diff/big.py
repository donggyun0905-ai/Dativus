"""big.mjs가 만든 큰 파이프라인마다: 원본 표를 넣고, 나온 파이썬을 두 번 돌려 화면의 결과와 견준다. python big.py <폴더>"""
import collections, datetime, glob, importlib.util, json, os, sys, time
from sqlalchemy import create_engine, text
U = os.environ["DATABASE_URL"]; e = create_engine(U, connect_args={"options": "-c timezone=Asia/Seoul"}); ep = datetime.datetime(1970, 1, 1)
TY = {"int": "BIGINT", "num": "NUMERIC", "text": "TEXT", "bool": "BOOLEAN", "date": "DATE", "time": "TIMESTAMPTZ"}; q = lambda n: '"' + n + '"'
def norm(k, v):
    if v is None: return None
    if k == "num": v = float(v); return round(v, 6) if abs(v) < 1e6 else float(f"{v:.9g}")
    if k in ("date", "time") and not isinstance(v, (int, float)):
        if not isinstance(v, datetime.datetime): v = datetime.datetime(v.year, v.month, v.day)
        return int((v - ep).total_seconds() * 1000)
    return v
bag = lambda kinds, rows: collections.Counter(tuple(norm(k, v) for k, v in zip(kinds, r)) for r in rows)
good = bad = tables = lines = stops = 0; slow = 0
for d in sorted(glob.glob(sys.argv[1] + "/p*")):
    k, w = os.path.basename(d), json.load(open(d + "/want.json"))
    with e.begin() as db:
        db.execute(text("DROP SCHEMA public CASCADE")); db.execute(text("CREATE SCHEMA public"))
        for s in w["sources"]:
            db.execute(text(f"CREATE TABLE {q(s['table'])} (" + ",".join(f"{q(c['name'])} {TY[c['kind']]}" for c in s["columns"]) + ")"))
            db.execute(text(f"INSERT INTO {q(s['table'])} VALUES (" + ",".join(f"CAST(:c{i} AS {TY[c['kind']]})" for i, c in enumerate(s["columns"])) + ")"), [{f"c{i}": r[c["name"]] or None for i, c in enumerate(s["columns"])} for r in s["rows"]])
        for x in open(glob.glob(d + "/*_tables.sql")[0]).read().split(";"):
            if "CREATE" in x: db.execute(text(x))
    f = [x for x in glob.glob(d + "/*.py") if not x.endswith("_dag.py")][0]; s = importlib.util.spec_from_file_location(k, f); m = importlib.util.module_from_spec(s); s.loader.exec_module(m); wrong = []
    for turn in ("one", "two"):
        t = time.time()
        try: m.run("2026-12-24", U); er = ""
        except Exception as x: er = type(x).__name__ + " " + str(x)[:200]
        slow = max(slow, time.time() - t); stops += bool(er)
        if bool(er) != bool(w["failed"]): wrong.append(f"{turn} 파이썬 [{er}] 화면 [{w['failed']}]")
        with e.begin() as db:
            for x in w["saves"]:
                a, b = bag(x["kinds"], db.execute(text(f"SELECT * FROM {x['table']}"))), bag(x["kinds"], x[turn]); tables += 1; lines += sum(a.values())
                if a != b: wrong.append(f"{turn} {x['table']} 파이썬만 {list((a - b).items())[:1]} 화면만 {list((b - a).items())[:1]}")
    good += not wrong; bad += bool(wrong)
    if wrong and bad < 7: print("!!", k, f"상자 {w['nodes']}", "\n   ".join(x[:500] for x in wrong[:2]))
print(f"파이프라인 같음 {good} 다름 {bad} · 견준 표 {tables} · 줄 {lines} · 둘 다 멈춤 {stops} · 가장 오래 {slow:.1f}초")
