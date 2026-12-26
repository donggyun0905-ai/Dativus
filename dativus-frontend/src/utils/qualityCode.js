// 검사 → 매일 도는 파이썬, Airflow 예약, dbt 시험 (순수 함수)
import { py } from './pipeCode.js';

const block = (s) => `"""${s.replaceAll('\\', '\\\\').replaceAll('"""', '\\"\\"\\"')}\n"""`;

/** plan: {tables: [{table, says, checks: [{id, title, why, sql, stop}]}], at: '06:30', after: 표 이름이나 ''} */
export function toRunner(plan) {
  const all = plan.tables.flatMap(t => t.checks.map(c => ({ ...c, table: t.table })));
  return `"""데이터 지킴이: 어제 들어온 데이터가 평소와 다른지 보고, 다르면 알린다.

하루치를 본다:      python quality.py 2026-12-25   (안 적으면 어제)
지난 날을 본다:     python quality.py 2026-12-01 2026-12-25
쉬는 날 표시:       python quality.py --quiet 2026-12-25 orders "성탄절 휴무"   (그날 그 표는 울리지도 멈추지도 않는다)
틀린 줄 보기:       python quality.py --rows 2026-12-25 orders unique:id
알림 주소 시험:     python quality.py --test-alert
기록을 파일로:      python quality.py --export dq_history.json   (Dativus의 “지난 기록”에서 열기)
필요한 것:          pip install psycopg2-binary
환경 변수:          DATABASE_URL=postgresql://사용자:비밀번호@주소/DB
                    ALERT_WEBHOOK=디스코드나 슬랙의 웹훅 주소 (없으면 화면에만 적는다)

결과는 dq_results 표에 쌓인다. 원본 표는 읽기만 한다.
"""
import json
import os
import re
import sys
import urllib.request
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

import psycopg2

TZ = ZoneInfo("Asia/Seoul")
KEEP = """CREATE TABLE IF NOT EXISTS dq_results (
  day DATE NOT NULL, table_name TEXT NOT NULL, check_id TEXT NOT NULL, title TEXT NOT NULL,
  value NUMERIC, ok BOOLEAN NOT NULL, said TEXT NOT NULL, ran_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (day, table_name, check_id)
);
CREATE TABLE IF NOT EXISTS dq_quiet (
  day DATE NOT NULL, table_name TEXT NOT NULL, why TEXT NOT NULL, PRIMARY KEY (day, table_name)
)"""

# stop: 틀리면 뒤의 작업을 멈춘다. 아니면 알리기만 한다
CHECKS = [
${all.map(c => `    {"table": ${py(c.table)}, "id": ${py(c.id)}, "title": ${py(c.title)}, "stop": ${c.stop ? 'True' : 'False'}, "sql": ${block(c.sql)}${c.where ? `, "where": ${block(c.where)}` : ''}${c.rows ? `, "rows": ${block(c.rows)}` : ''}},`).join('\n')}
]


class Stop(RuntimeError):
    """멈춰야 하는 검사가 틀렸다"""


def tell(text):
    """웹훅으로 알린다. 알림이 실패해도 검사 결과는 남아 있으므로 멈추지 않는다. 주소는 기록에 남기지 않는다."""
    print(text, flush=True)
    url = os.environ.get("ALERT_WEBHOOK")
    if not url:
        return False
    body = {"text": text} if "slack.com" in url else {"content": text[:1900], "allowed_mentions": {"parse": []}}
    ask = urllib.request.Request(url, json.dumps(body).encode(), {"Content-Type": "application/json", "User-Agent": "data-quality/1.0"})
    try:
        with urllib.request.urlopen(ask, timeout=10):
            return True
    except Exception as e:
        print(f"알림을 보내지 못했어요: {type(e).__name__}", flush=True)
        return False


def fill(sql, day, now):
    return sql.replace(":'day'", f"'{day}'").replace(":'now'", f"'{now:%Y-%m-%d %H:%M:%S}'")


def whence(db, sql, day, now):
    """줄 수나 합계가 틀렸을 때, 한 곳에 몰려 있으면 그곳을 말한다. 두루 바뀌었으면 빈 글자."""
    try:
        with db, db.cursor() as cur:
            cur.execute("SET TRANSACTION READ ONLY")
            cur.execute("SET LOCAL statement_timeout = '120s'")
            cur.execute(fill(sql, day, now))
            row = cur.fetchone()
    except psycopg2.Error:
        return ""
    if not row or not row[6]:
        return ""
    dim, val, today, usual, diff, share, part = row[0], row[1], *map(float, row[2:])
    if part < 60 or part < share + 0.4 * (100 - share) or usual <= 0 or abs(diff) < 0.4 * usual:
        return ""
    return f"\\n\\u3000→ {'줄어든' if diff < 0 else '늘어난'} 것의 {min(part, 100):.0f}%가 {dim} “{val}”에서 ({usual:,.0f} → {today:,.0f})"


def look(db, check, day, now):
    """검사 하나. 표가 없거나 SQL이 틀리면 그것도 문제로 알린다."""
    try:
        with db, db.cursor() as cur:
            cur.execute("SET TRANSACTION READ ONLY")  # 검사가 자료를 바꾸는 일은 없게
            cur.execute("SET LOCAL statement_timeout = '120s'")
            cur.execute(fill(check["sql"], day, now))
            value, ok, said = cur.fetchone()
    except psycopg2.Error as e:
        return None, False, "검사를 돌리지 못했어요: " + str(e).strip().split("\\n")[0][:200]
    if not ok and "where" in check:
        said = (said or "") + whence(db, check["where"], day, now)
    return value, bool(ok), said or ""


def run(day, url=None, alert=True, now=None):
    day, now = date.fromisoformat(str(day)[:10]), now or datetime.now(TZ).replace(tzinfo=None)
    try:
        db = psycopg2.connect((url or os.environ["DATABASE_URL"]).replace("+psycopg2", ""), options=f"-c timezone={TZ.key}", connect_timeout=15)
    except psycopg2.OperationalError:  # 오류 글에는 주소와 사용자 이름이 들어 있어서 옮기지 않는다
        if alert:
            tell(f"**데이터 지킴이 · {day}**\\n🛑 데이터베이스에 접속하지 못해서 아무것도 검사하지 못했어요")
        raise
    try:
        with db, db.cursor() as cur:
            cur.execute(KEEP)
        results = [(c, *look(db, c, day, now)) for c in CHECKS]
        with db, db.cursor() as cur:
            cur.execute("SELECT table_name, day::text, why FROM dq_quiet WHERE day <= %s AND day >= %s", (day, day - timedelta(days=60)))
            quiet = {(t, d): why for t, d, why in cur.fetchall()}
            for n, (c, value, ok, said) in enumerate(results):
                off = quiet.get((c["table"], str(day)))
                holes = re.findall(r"\\d{4}-\\d\\d-\\d\\d", said) if c["id"] == "gap" else []
                if not ok and off:
                    results[n] = (c, value, True, f"쉬는 날로 표시함 ({off}). {said}")
                elif not ok and holes and all((c["table"], d) in quiet for d in holes):
                    results[n] = (c, value, True, "빠진 날은 모두 쉬는 날로 표시한 날이에요")
            cur.execute("SELECT table_name, check_id, ok FROM dq_results WHERE day = %s", (day,))
            seen = cur.fetchall()
            told = {(t, i) for t, i, ok in seen if not ok}  # 같은 날을 다시 볼 때 같은 말을 또 하지 않게
            for c, value, ok, said in results:
                cur.execute("INSERT INTO dq_results (day, table_name, check_id, title, value, ok, said) VALUES (%s, %s, %s, %s, %s, %s, %s) "
                            "ON CONFLICT (day, table_name, check_id) DO UPDATE SET title = EXCLUDED.title, value = EXCLUDED.value, ok = EXCLUDED.ok, said = EXCLUDED.said, ran_at = now()", (day, c["table"], c["id"], c["title"], value, ok, said))
            cur.execute("SELECT table_name, check_id, day, ok, said FROM dq_results WHERE day < %s AND day >= %s ORDER BY day DESC", (day, day - timedelta(days=30)))
            past = {}
            for t, i, d, ok, said in cur.fetchall():
                past.setdefault((t, i), []).append((d, ok, said))
    finally:
        db.close()
    bad, back = [], []
    for c, value, ok, said in results:
        key, days = (c["table"], c["id"]), 1
        before = past.get(key, [])
        while len(before) >= days and before[days - 1][:2] == (day - timedelta(days=days), False):
            days += 1
        if not ok:
            again = days > 1 and before[0][2] == said and days % 7 != 1  # 글자까지 같은 말은 날마다 하지 않고 7일에 한 번만
            bad.append((c, said, days, key in told or again))
        elif days > 1 or key in told:
            back.append(c)
    news = [b for b in bad if not b[3]]
    last = max((d for l in past.values() for d, *_ in l), default=None)
    idle = (day - last).days - 1 if last and not seen else 0  # 지킴이가 멈춰 있던 날
    if alert and (news or back or idle):
        lines = [f"**데이터 지킴이 · {day}**"]
        same = {}  # 표가 통째로 없을 때 같은 말을 여덟 번 하지 않게 묶는다
        for b in sorted(news, key=lambda b: not b[0]["stop"]):
            same.setdefault((b[0]["table"], b[1]) if b[1].startswith("검사를 돌리지") else (b[0]["table"], b[0]["id"]), []).append(b)
        for (c, said, days, _), *more in same.values():
            lines.append(f"{'🛑' if c['stop'] else '⚠️'} {c['table']} · {c['title']}" + (f" 외 {len(more)}개" if more else "") + f"\\n\\u3000{said}" + (f" ({days}일째)" if days > 1 else ""))
        lines += [f"✅ {c['table']} · {c['title']} — 다시 괜찮아요" for c in back]
        if idle:
            lines.append(f"⏸️ 그 앞 {idle}일은 검사를 돌리지 않았어요. {last + timedelta(days=1)}부터 다시 봐 주세요")
        cut = 0
        while len("\\n".join(lines)) > 1800 and len(lines) > 2:
            lines.pop()
            cut += 1
        tell("\\n".join(lines + ([f"…외 {cut}개. 모두 dq_results 표에 있어요"] if cut else [])))
    elif alert:
        print(f"{day}: 검사 {len(results)}개, 틀린 것 {len(bad)}개", flush=True)
    if stops := [c for c, *_ in bad if c["stop"]]:
        raise Stop(f"{day}: 멈춰야 하는 검사 {len(stops)}개가 틀렸어요 ({', '.join(c['table'] + ' ' + c['id'] for c in stops)})")
    return {"day": str(day), "checks": len(results), "bad": len(bad)}


def export(path, url=None):
    db = psycopg2.connect((url or os.environ["DATABASE_URL"]).replace("+psycopg2", ""))
    try:
        with db, db.cursor() as cur:
            cur.execute("SELECT day::text, table_name, check_id, title, value::float, ok, said FROM dq_results WHERE day >= CURRENT_DATE - 90 ORDER BY day, table_name, check_id")
            rows = [dict(zip(("day", "table", "id", "title", "value", "ok", "said"), r)) for r in cur.fetchall()]
    finally:
        db.close()
    with open(path, "w", encoding="utf-8") as f:
        json.dump({"kind": "dq_history", "rows": rows}, f, ensure_ascii=False)
    print(f"{len(rows)}줄을 {path}에 적었어요")


def connect():
    return psycopg2.connect(os.environ["DATABASE_URL"].replace("+psycopg2", ""), options=f"-c timezone={TZ.key}", connect_timeout=15)


def set_quiet(day, table, why):
    if table not in {c["table"] for c in CHECKS}:
        sys.exit(f"{table} 표는 지키고 있지 않아요. 지키는 표: {', '.join(sorted({c['table'] for c in CHECKS}))}")
    db = connect()
    with db, db.cursor() as cur:
        cur.execute(KEEP)
        cur.execute("INSERT INTO dq_quiet (day, table_name, why) VALUES (%s, %s, %s) ON CONFLICT (day, table_name) DO UPDATE SET why = EXCLUDED.why", (date.fromisoformat(day), table, why))
    db.close()
    print(f"{day} {table}: 쉬는 날로 적었어요")


def show_rows(day, table, check_id):
    """틀린 줄을 화면에만 보인다. 개인정보가 있을 수 있어서 알림에는 넣지 않는다."""
    check = next((c for c in CHECKS if c["table"] == table and c["id"] == check_id and "rows" in c), None)
    if not check:
        sys.exit("줄을 볼 수 있는 검사: " + ", ".join(f"{c['table']} {c['id']}" for c in CHECKS if "rows" in c))
    db = connect()
    with db, db.cursor() as cur:
        cur.execute("SET TRANSACTION READ ONLY")
        cur.execute(fill(check["rows"], date.fromisoformat(day), datetime.now(TZ)))
        print(*(d.name for d in cur.description), sep="\\t")
        for row in cur.fetchall():
            print(*("" if v is None else v for v in row), sep="\\t")
    db.close()


if __name__ == "__main__":
    if sys.argv[1:2] == ["--test-alert"]:
        if not os.environ.get("ALERT_WEBHOOK"):
            sys.exit("ALERT_WEBHOOK 환경 변수가 비어 있어요")
        sys.exit(0 if tell("**데이터 지킴이** · 시험 알림이에요. 이 글이 보이면 잘 이어진 거예요") else 1)
    if sys.argv[1:2] == ["--quiet"] and len(sys.argv) == 5:
        set_quiet(*sys.argv[2:])
        sys.exit()
    if sys.argv[1:2] == ["--rows"] and len(sys.argv) == 5:
        show_rows(*sys.argv[2:])
        sys.exit()
    if sys.argv[1:2] and sys.argv[1].startswith("--") and sys.argv[1] != "--export":
        sys.exit("모르는 명령이에요. 파일 맨 위의 설명을 봐 주세요")
    if sys.argv[1:2] == ["--export"]:
        export(sys.argv[2] if len(sys.argv) > 2 else "dq_history.json")
        sys.exit()
    first = date.fromisoformat(sys.argv[1]) if len(sys.argv) > 1 else datetime.now(TZ).date() - timedelta(days=1)
    last = date.fromisoformat(sys.argv[2]) if len(sys.argv) > 2 else first
    failed = False
    while first <= last:
        try:
            run(first)
        except Stop as e:
            print(e, flush=True)
            failed = True
        first += timedelta(days=1)
    sys.exit(1 if failed else 0)
`;
}

export function toQualityDag(plan, start) {
  const [h, m] = String(plan.at || '06:30').split(':').map(Number), [y, mo, d] = start.split('-').map(Number), after = plan.after;
  return `"""데이터 지킴이 — Airflow 3 예약. quality.py와 함께 dags 폴더에 넣는다. DATABASE_URL과 ALERT_WEBHOOK 환경 변수를 쓴다."""
import pendulum
from airflow.sdk import ${after ? 'Asset, ' : ''}Param, dag, task

TZ = "Asia/Seoul"


@dag(
    dag_id="data_quality",
    schedule=${after ? `[Asset(${py(after)})],  # ${after} 표가 새로 채워지면 바로 본다` : `"${m} ${h} * * *",  # 매일 ${plan.at || '06:30'}. 데이터를 채우는 작업이 끝난 뒤여야 한다`}
    start_date=pendulum.datetime(${y}, ${mo}, ${d}, tz=TZ),
    catchup=False,
    max_active_runs=1,
    params={"day": Param(None, type=["null", "string"], format="date", description="다시 볼 날 (비우면 어제)")},
)
def data_quality():
    @task(retries=0)  # 틀린 데이터는 다시 본다고 맞아지지 않는다. 접속이 안 되는 것도 바로 알아야 한다
    def look(params=None, dag_run=None${after ? ', triggering_asset_events=None' : ''}):
        from quality import run

${after ? `        told = {day for events in (triggering_asset_events or {}).values() for e in events for day in (e.extra or {}).get("days", [])}
        if told and not params["day"]:
            return [run(day) for day in sorted(told)]
` : ''}        now = pendulum.instance(dag_run.logical_date or dag_run.run_after).in_timezone(TZ)
        return run(params["day"] or now.subtract(days=1).to_date_string())

    look()


data_quality()
`;
}

/** dbt 시험: 한 줄이라도 나오면 실패. [{name, text}] */
const once = (names, name) => { let out = name, n = 1; while (names.has(out)) out = `${name}_${++n}`; names.add(out); return out; };      // 한글 칸은 이름이 같아질 수 있다
export const toDbtTests = (plan, names = new Set()) => plan.tables.flatMap(t => t.checks.map(c => ({ name: `dbt/tests/${once(names, `dq_${`${t.table}_${c.id}`.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')}`)}.sql`, text: `-- ${c.title}. ${c.why}\n-- dbt test --vars '{day: 2026-12-25}'  (안 적으면 어제)\n{%- set day = var('day', (modules.datetime.date.today() - modules.datetime.timedelta(days=1)) | string) %}\n{{ config(severity='${c.stop ? 'error' : 'warn'}') }}\nselect * from (\n${c.sql.replaceAll(":'day'", "'{{ day }}'").replaceAll(":'now'", "(now() at time zone 'Asia/Seoul')")}\n) checked\nwhere not ok\n` })));
export const toQualityFiles = (plan, start) => [{ name: 'quality.py', text: toRunner(plan) }, { name: 'quality_dag.py', text: toQualityDag(plan, start) }, ...toDbtTests(plan)];
