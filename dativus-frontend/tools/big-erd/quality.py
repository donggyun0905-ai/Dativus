"""“평소와 다르다”의 기준을 채점한다: 하루 건수가 저마다 다르게 흔들리는 가게 여럿에서, 멀쩡한 날에 울리지 않고 사고 난 날에 울리나.
python quality.py <volume.sql> <씨앗> <가게 수>. 표 t(id, at, amount), PG 환경 변수"""
import datetime, os, random, sys
import psycopg2
sql, seed, shops = open(sys.argv[1]).read(), int(sys.argv[2]), int(sys.argv[3])
R = random.Random(seed); db = psycopg2.connect(os.environ["PG"]); db.autocommit = True; cur = db.cursor()
D0 = datetime.date(2026, 10, 1); clean = rang = 0; far = [0, 0]; hit = {}; tot = {}; sizes = {}
def ask(day): cur.execute(sql.replace(":'day'", f"'{day}'")); return cur.fetchone()
for shop in range(shops):
    base = R.choice([40, 80, 150, 400, 1200]); week = [R.uniform(0.6, 1.4) for _ in range(7)] if R.random() < .7 else [1] * 7; grow = R.uniform(-.004, .006); noise = R.choice([.03, .08, .15]); closed = R.random() < .15
    cur.execute("DROP TABLE IF EXISTS t; CREATE TABLE t (id BIGINT, at TIMESTAMP, amount NUMERIC); CREATE INDEX ON t (at)")
    rows = []
    for d in range(75):
        lam = base * week[d % 7] * (1 + grow) ** d * max(.2, R.gauss(1, noise)); n = 0 if closed and d % 7 in (5, 6) else max(0, int(R.gauss(lam, lam ** .5)))
        rows.append(n)
    for d, n in enumerate(rows):
        if n: cur.execute("INSERT INTO t SELECT %s * 100000 + i, DATE '2026-10-01' + %s + random() * INTERVAL '86399 seconds', 1000 + (random() * random() * 50000)::int FROM generate_series(1, %s) i", (d, d, n))
    for d in range(60, 75):            # 멀쩡한 날들
        day = str(D0 + datetime.timedelta(d)); v, ok, said = ask(day); clean += 1; rang += not ok
        if not ok and "-v" in sys.argv: print("헛울림", base, noise, day, said)
    d = 74 if rows[74] else 71; day = str(D0 + datetime.timedelta(d)); z = .5 / (noise ** 2 + 1 / max(1, base * week[d % 7] * (1 + grow) ** d)) ** .5; w = f"at::date = '{day}'"
    for name, act in {"안 들어옴": f"DELETE FROM t WHERE {w}", "절반만": f"DELETE FROM t WHERE {w} AND id %% 2 = 0", "두 번": f"INSERT INTO t SELECT * FROM t WHERE {w}", "3분의 1 빠짐": f"DELETE FROM t WHERE {w} AND id %% 3 = 0"}.items():
        cur.execute("BEGIN"); cur.execute(act.replace("%%", "%")); v, ok, said = ask(day); cur.execute("ROLLBACK")
        tot[name] = tot.get(name, 0) + 1; hit[name] = hit.get(name, 0) + (not ok); 
        if name == '절반만' and z >= 6: far[0] += not ok; far[1] += 1
        k = (name, base); sizes.setdefault(k, [0, 0]); sizes[k][0] += not ok; sizes[k][1] += 1
        if ok and "-v" in sys.argv and name != "3분의 1 빠짐": print("놓침", name, base, noise, said)
print(f"멀쩡한 날 {clean}일 가운데 헛울림 {rang} ({100 * rang / clean:.1f}%) ·", {k: f"{hit[k]}/{tot[k]}" for k in tot}); print(f"우연과 구별되는 절반 사고(평소 흔들림의 6배 넘음): {far[0]}/{far[1]}"); print("하루 건수마다 절반만:", {k[1]: f"{v[0]}/{v[1]}" for k, v in sorted(sizes.items(), key=lambda x: x[0][1]) if k[0] == "절반만"})
