// 분석용 표 설계 → 파이프라인 그림, Airflow 예약. 그림에서는 이 표만의 번호(user_key) 대신 원래 번호(user_id)로 잇는다.
import { bare } from './ddlRead.js';
import { typeIn } from './mart.js';
import { MAX_NODES, addNode, arrange, blank, kindOf, link, setConf, setNode, shape } from './pipe.js';
import { py } from './pipeCode.js';

const real = (tok) => (/^["`[]/.test(tok.text) ? bare(tok.text) : tok.text.toLowerCase()), split = (sql) => { const i = sql.indexOf('.'), c = sql.slice(i + 1); return [sql.slice(0, i), /^"/.test(c) ? bare(c) : c.toLowerCase()]; };

/** design()의 결과 → {doc, notes: [말]} 또는 {why} */
export function toPipe(m, start) {
  let doc = blank(start); const put = (kind, conf, name, after) => { const r = addNode(doc, kind, { x: 0, y: 0 }); doc = setNode(setConf(r.doc, r.id, conf), r.id, { name }); if (after) doc = link(doc, after, r.id, 'in').doc; return r.id; };
  const kinds = (t) => Object.fromEntries(t.columns.map(({ col: c }) => [real(c.tok), kindOf(typeIn(m.doc, c))]));
  /** 이어진 표들을 차례로 읽고 합친다. steps: [{t, a, up, via}], want: [[별명, 칸]], day: [별명, 칸] → {id, at: (별명, 칸) → 지금 이름} */
  const gather = (steps, want, day) => {
    const cols = new Map(steps.map(s => [s.a, new Set()])), add = (a, c) => cols.get(a)?.add(c), used = new Set(want.filter(([a]) => a !== steps[0].a).map(([a]) => a));
    for (const s of [...steps].reverse()) if (used.has(s.a) && s.up) used.add(s.up);
    want.forEach(([a, c]) => add(a, c)); steps.slice(1).filter(s => used.has(s.a)).forEach(s => { add(s.up, real(s.via.cols[0].tok)); add(s.a, real(s.via.refs[0].tok)); });
    let id = '', now = []; const name = new Map();
    for (const s of steps) {
      if (s !== steps[0] && !used.has(s.a)) continue;
      const k = kinds(s.t), mine = [...cols.get(s.a)].map(c => ({ name: c, kind: k[c] || 'text' })), daily = day?.[0] === s.a, read = put('table', { table: real(s.t.tok), day: daily ? day[1] : '', columns: mine }, `${s.t.note?.split(/[:(,.]/)[0].trim().slice(0, 20) || real(s.t.tok)} 읽기`);
      if (!id) { id = read; now = mine.map(c => c.name); mine.forEach(c => name.set(`${s.a}.${c.name}`, c.name)); continue; }
      const key = real(s.via.refs[0].tok), left = name.get(`${s.up}.${real(s.via.cols[0].tok)}`), j = put('join', { how: daily ? 'inner' : 'left', leftKey: left, rightKey: key }, `${real(s.t.tok)} 붙이기`);
      doc = link(link(doc, id, j, 'left').doc, read, j, 'right').doc; id = j; name.set(`${s.a}.${key}`, left);
      for (const c of mine) { if (c.name === key) continue; let as = c.name; if (now.includes(as)) as = `right_${c.name}`; for (let i = 2; now.includes(as); i++) as = `right_${c.name}_${i}`; now.push(as); name.set(`${s.a}.${c.name}`, as); }
    }
    return { id, at: ([a, c]) => name.get(`${a}.${c}`), now };
  };
  for (const d of m.dims) {
    const items = [[split(`s.${d.id.tok.text}`), bare(d.natural)], ...d.cols.map(c => [split(c.sql), bare(c.n)])], g = gather(d.lookups, items.map(([x]) => x));
    const pick = put('select', { items: items.map(([x, as]) => ({ col: g.at(x), as: g.at(x) === as ? '' : as })) }, `${d.table}에 넣을 칸`, g.id);
    put('save', { table: bare(d.table), mode: 'upsert', day: '', keys: [bare(d.natural)] }, `${d.says} 표에 저장`, pick);
  }
  const f = m.fact, taken = new Set([...f.attrs, ...f.dates, ...f.measures].map(c => bare(c.n))), linkName = (l) => { let n = bare(l.n).replace(/_key(_\d+)?$/, '_id$1'); while (taken.has(n)) n = `${n}_ref`; taken.add(n); return n; };
  const items = [...f.links.map(l => [split(l.sql), linkName(l)]), ...f.attrs.map(c => [split(c.sql), bare(c.n)]), ...f.dates.map(c => [split(c.sql), bare(c.n)]), ...f.measures.filter(x => !x.made).map(x => [split(x.sql), bare(x.n)])], made = f.measures.find(x => x.made), day = f.date && split(f.date.sql);
  const g = gather(m.from, items.map(([x]) => x), day); let last = g.id; const cols = items.map(([x, as]) => ({ col: g.at(x), as: g.at(x) === as ? '' : as }));
  // 같은 칸을 두 이름으로 뽑을 수는 있지만, 계산한 칸은 이름이 겹치지 않아야 한다
  if (made) { const [a, b] = made.sql.split(' * ').map(s => g.at(split(s))); let as = bare(made.n); while (g.now.includes(as)) as = `new_${as}`; last = put('derive', { items: [{ op: '*', a, b, as }] }, `${made.note}`, last); cols.push({ col: as, as: as === bare(made.n) ? '' : bare(made.n) }); }
  last = put('select', { items: cols }, `${f.table}에 넣을 칸`, last);
  const id = f.attrs.find(c => c.own); if (id) last = put('check', { rules: [{ col: bare(id.n), test: 'notnull', value: '' }, { col: bare(id.n), test: 'unique', value: '' }] }, '번호가 비거나 겹치면 멈추기', last);
  put('save', { table: bare(f.table), mode: day ? 'day' : 'all', day: day ? bare(f.date.n) : '', keys: [] }, `${f.says} 기록 저장`, last);
  if (doc.nodes.length > MAX_NODES) return { why: `상자가 ${doc.nodes.length}개라서 한 그림에 담지 못해요 (${MAX_NODES}개까지). 기록 안에 펼친 표를 줄이거나 SQL 파일로 받아 주세요.` };
  const { at } = shape(doc), bad = doc.nodes.find(n => !at[n.id].ready);
  if (bad) return { why: `${bad.name}: ${at[bad.id].errors[0] || '앞 상자를 만들지 못했어요'}` };
  return { doc: arrange(doc), notes: ['설명 표를 원래 번호(예: user_id)로 이어요. 이 그림에는 자동 번호(user_key)와 날짜 표가 없어요.', ...(m.dims.some(d => d.history) ? ['바뀐 이력 남기기는 그림으로 옮기지 못해요. 이력이 필요하면 SQL 파일을 쓰세요.'] : [])] };
}

/** 매일 채우는 SQL(3_daily.sql)을 돌리는 Airflow 3 예약 */
export function toDag(m, start) {
  const [y, mo, d] = start.split('-').map(Number), slug = bare(m.fact.table).replace(/[^a-z0-9_]/g, '_');
  return `"""${m.fact.says.replace(/["\\]/g, ' ')} 분석용 표 — Airflow 3 예약

3_daily.sql과 함께 dags 폴더에 넣는다. DATABASE_URL 환경 변수가 있어야 한다 (postgresql://사용자:비밀번호@주소/DB).
표는 먼저 1_tables.sql로 만들고, 2_first_fill.sql로 한 번 채워 둔다.
"""
import os
from datetime import timedelta
from pathlib import Path

import pendulum
from airflow.sdk import Param, dag, task

TZ = "Asia/Seoul"
SQL = Path(__file__).with_name("3_daily.sql")


@dag(
    dag_id=${py(slug)},
    schedule="0 6 * * *",  # 매일 06:00. 어제 하루치를 처리한다
    start_date=pendulum.datetime(${y}, ${mo}, ${d}, tz=TZ),
    catchup=False,
    max_active_runs=1,  # 앞의 것이 끝나기 전에 겹쳐 돌지 않게
    default_args={"retries": 3, "retry_delay": timedelta(minutes=5)},
    params={"day": Param(None, type=["null", "string"], format="date", description="다시 채울 날 (비우면 어제)")},
)
def fill_mart():
    @task
    def fill(params=None, dag_run=None):
        import psycopg2

        now = pendulum.instance(dag_run.logical_date or dag_run.run_after).in_timezone(TZ)
        day = (pendulum.parse(params["day"]) if params["day"] else now.subtract(days=1)).to_date_string()
        db = psycopg2.connect(os.environ["DATABASE_URL"].replace("+psycopg2", ""), options=f"-c timezone={TZ}")
        try:
            with db, db.cursor() as cur:  # 하나라도 실패하면 모두 없던 일이 된다
                cur.execute(SQL.read_text(encoding="utf-8").replace(":'day'", f"'{day}'"))
                cur.execute(${py(`SELECT COUNT(*) FROM ${m.fact.table} WHERE date_key = `)} + day.replace("-", ""))
                return {"day": day, "rows": cur.fetchone()[0]}
        finally:
            db.close()

    fill()


fill_mart()
`;
}
