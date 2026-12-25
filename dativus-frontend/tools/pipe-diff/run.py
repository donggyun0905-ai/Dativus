import json,os,sys,glob,importlib.util,collections,datetime
from sqlalchemy import create_engine,text
U=os.environ["DATABASE_URL"]; e=create_engine(U,connect_args={"options":"-c timezone=Asia/Seoul"}); O=sys.argv[1]; raw=json.load(open(O+"/raw.json"))
with e.begin() as db:
    db.execute(text('DROP SCHEMA public CASCADE; CREATE SCHEMA public; CREATE TABLE orders(id BIGINT,user_id BIGINT,status TEXT,total NUMERIC,paid BOOLEAN,ordered_at TIMESTAMPTZ,ship_on DATE); CREATE TABLE users(id BIGINT,name TEXT,status TEXT,"Grade" TEXT,joined DATE)'))
    for t,rows in raw.items():
        for r in rows: db.execute(text(f'INSERT INTO {t} VALUES ('+",".join(":"+c for c in r)+")"),{k:(v or None) for k,v in r.items()})
ep=datetime.datetime(1970,1,1)
def norm(k,v):
    if v is None: return None
    if k=="num": v=float(v); return round(v,6) if abs(v)<1e6 else float(f"{v:.9g}")
    if k in("date","time") and not isinstance(v,(int,float)):
        if not isinstance(v,datetime.datetime): v=datetime.datetime(v.year,v.month,v.day)
        return int((v-ep).total_seconds()*1000)
    return v
def bag(kinds,rows): return collections.Counter(tuple(norm(k,v) for k,v in zip(kinds,r)) for r in rows)
good=bad=full=fails=0
if os.path.isdir(O+"/dbt"):      # dbt 모델을 한 프로젝트로 두 번 돌려 견준다
    import shutil,subprocess
    shutil.copytree(O+"/dbt","/tmp/dbt"); cases=[json.load(open(d+"/want.json")) for d in sorted(glob.glob(O+"/z*"))]
    for turn in ("one","two"):
        x=subprocess.run(["dbt","run","--profiles-dir",".","--vars","{day: 2026-12-24}"],cwd="/tmp/dbt",capture_output=True,text=True); print(x.stdout.strip().split("\n")[-1])
        if x.returncode: print("\n".join(l for l in x.stdout.split("\n") if "rror" in l)[:1500])
        for w in cases:
            with e.begin() as db: a=bag(w["kinds"],db.execute(text(f"SELECT * FROM {w['table']}")))
            b=bag(w["kinds"],w[turn]); good+=a==b; full+=bool(a)
            if a!=b:
                bad+=1
                if bad<5: print("!!",w["table"],turn,"\n dbt만",list((a-b).items())[:2],"\n 화면만",list((b-a).items())[:2],"\n ",[(n["kind"],n["conf"]) for n in w["doc"]["nodes"]])
    print("dbt 같음",good,"다름",bad,"| 줄 있음",full); sys.exit(bad>0)
for d in sorted(glob.glob(O+"/z*")):
    k=os.path.basename(d); w=json.load(open(d+"/want.json")); t=w["table"]
    with e.begin() as db:
        for q in open(glob.glob(d+"/*_tables.sql")[0]).read().split(";"):
            if "CREATE" in q: db.execute(text(q))
    f=[x for x in glob.glob(d+"/*.py") if not x.endswith("_dag.py")][0]; s=importlib.util.spec_from_file_location(k,f); m=importlib.util.module_from_spec(s); s.loader.exec_module(m)
    def go():
        try: m.run("2026-12-24",U); er=""
        except Exception as x: er=type(x).__name__+" "+str(x)[:160]
        with e.begin() as db: return bag(w["kinds"],db.execute(text(f"SELECT * FROM {t}"))),er
    a,ea=go(); b,eb=go(); ok=a==bag(w["kinds"],w["one"]) and b==bag(w["kinds"],w["two"]) and bool(ea)==bool(w["failed"])
    good+=ok; full+=bool(a); fails+=bool(ea)
    if not ok:
        bad+=1
        if bad<5: x=bag(w["kinds"],w["one"]); print("!!",k,ea,"|화면:",w["failed"],"\n 파이썬만",list((a-x).items())[:2],"\n 화면만",list((x-a).items())[:2],"\n ",[(n["kind"],n["conf"] if n["kind"]!="table" else (n["conf"]["table"],n["conf"]["day"])) for n in w["doc"]["nodes"]])
print("같음",good,"다름",bad,"| 줄 있음",full,"| 둘 다 저장 실패",fails)
