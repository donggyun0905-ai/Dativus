// 파이프라인 그림 → 파이썬 코드 (순수 함수). 파일: 하는 일(.py), Airflow 예약(_dag.py), 저장할 표(_tables.sql). 이름은 slugOf
import { AGGS, KINDS, SAVE_WHY, TESTS, joinNames, listOf, shape } from './pipe.js';

/** 파이썬 글자. JSON과 거의 같지만 유니코드 줄바꿈도 막는다 */
const ODD = new RegExp('[\\u007f-\\u009f\\u2028\\u2029\\ufeff]', 'g');
export const py = (s) => JSON.stringify(String(s)).replace(ODD, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
const say = (s) => String(s).replace(/\s+/g, ' ').replace(/\\/g, '/').replace(/"/g, "'").trim();
const list = (names) => `[${names.map(py).join(', ')}]`;
const RESERVED = new Set('all analyse analyze and any array as asc asymmetric authorization between binary both case cast check collate collation column concurrently constraint create cross current_date current_role current_time current_timestamp current_user default deferrable desc distinct do else end except false fetch for foreign freeze from full grant group having ilike in initially inner intersect into is isnull join lateral leading left like limit localtime localtimestamp natural not notnull null offset on only or order outer overlaps placing primary references returning right select session_user similar some symmetric system_user table tablesample then to trailing true union unique user using variadic verbose when where window with'.split(' '));
/** SQL 이름. 대문자·한글·예약어면 따옴표로 감싼다 */
export const sq = (n) => (/^[a-z_][a-z0-9_]*$/.test(n) && !RESERVED.has(n) ? n : `"${n}"`), sqTable = (t) => t.split('.').map(sq).join('.');
const KEYWORDS = new Set('and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with None True False match case type db day text pd os sys time requests get_json dig run_between run read insert fix_types'.split(' '));

function literal(kind, value) {
  const v = String(value).trim();
  if (kind === 'int') return String(BigInt(v));
  if (kind === 'num') return v.replace(/^(-?)0+(?=\d)/, '$1');
  if (kind === 'bool') return v === 'true' ? 'True' : 'False';
  return kind === 'text' ? py(value) : `pd.Timestamp(${py(v)})`;
}

/** 상자 이름 → 파이썬 함수 이름. 표 이름이 영어면 쓰고, 아니면 종류와 번호 */
function names(doc, order) {
  const used = new Set(KEYWORDS), out = {};
  order.forEach((id, i) => {
    const n = doc.nodes.find(x => x.id === id), t = String(n.kind === 'api' ? n.conf.url.replace(/^https?:\/\/|[?].*$/g, '').replace(/\{.*?\}/g, '').split('/')[0].split('.').slice(-2, -1)[0] : n.conf.table || n.conf.path || '').split(/[./]/).filter(x => x !== 'csv').at(-1) || '';
    const ascii = t.toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, ''), head = { table: 'read', csv: 'read', api: 'read', save: 'save' }[n.kind];
    const base = head && ascii ? `${head}_${ascii}` : `${{ table: 'read', csv: 'read', api: 'read', group: 'summarize', dedupe: 'drop_duplicates', check: 'check', fill: 'fill_blanks', select: 'pick_columns', derive: 'add_columns' }[n.kind] || n.kind}_${i + 1}`;
    let name = base;
    for (let k = 2; used.has(name); k++) name = `${base}_${k}`;
    used.add(name);
    out[id] = name;
  });
  return out;
}

const HELPERS = `

def fix_types(df, types):
    """빈 날에도, 빈 칸이 있어도 칸의 종류가 늘 같게 맞춘다."""
    for name, kind in types.items():
        col = df[name]
        if kind in ("int", "num"):
            df[name] = pd.to_numeric(col).astype("Int64" if kind == "int" else "Float64")
        elif kind == "bool":
            words = {"true": True, "t": True, "1": True, "y": True, "false": False, "f": False, "0": False, "n": False}
            df[name] = col.astype("string").str.lower().map(words).astype("boolean")
        elif kind in ("date", "time"):
            some = col.dropna().iloc[0] if len(col.dropna()) else None
            if isinstance(some, (str, int)):  # 글로 적힌 날짜: 2026-12-24, 20261224, 2026-12-24T00:00:00Z …
                col = col.map(lambda v: pd.Timestamp(str(v)), na_action="ignore").map(lambda t: t.tz_convert(TZ).tz_localize(None) if t.tzinfo else t, na_action="ignore")
            elif getattr(some, "tzinfo", None):
                col = pd.to_datetime(col, utc=True).dt.tz_convert(TZ).dt.tz_localize(None)
            df[name] = pd.to_datetime(col).astype("datetime64[us]")
        else:
            df[name] = col.astype("string")
    return df
`;
const API = `

def get_json(url, **more):
    """자료를 받는다. 잠깐 안 되는 것이면 두 번 더 해 본다. 주소에 든 열쇠가 기록에 남지 않게 오류에는 까닭만 적는다."""
    for wait in (2, 8, None):
        try:
            answer = requests.get(url, timeout=30, **more)
            if answer.ok:
                return answer.json()
            why, again = f"응답 {answer.status_code}", answer.status_code == 429 or answer.status_code >= 500
        except (requests.RequestException, ValueError) as e:
            why, again = type(e).__name__, not isinstance(e, ValueError)
        if wait is None or not again:
            raise RuntimeError(f"자료를 받지 못했어요: {why}")
        time.sleep(wait)


def dig(item, path):
    """“a.b”처럼 안쪽에 든 것을 꺼낸다. 없으면 빈 값."""
    for key in filter(None, path.split(".")):
        item = item.get(key) if isinstance(item, dict) else None
    return item
`;
const INSERT = `

def insert(db, table, df, tail=""):
    """df의 줄을 모두 넣는다. 값은 SQL에 이어 붙이지 않고 따로 보낸다."""
    cols = ", ".join(f'"{c}"' for c in df.columns)
    marks = ", ".join(f":c{i}" for i in range(len(df.columns)))
    values = df.astype(object).where(df.notna(), None).itertuples(index=False, name=None)
    rows = [{f"c{i}": v for i, v in enumerate(row)} for row in values]
    if rows:
        db.execute(text(f"INSERT INTO {table} ({cols}) VALUES ({marks}) {tail}"), rows)
    return len(rows)
`;

const at = (n) => `df[${py(n)}]`;
const inDay = (col) => `df = df[(${at(col)} >= day) & (${at(col)} < day + pd.Timedelta(days=1))]`;

/** 상자 하나 → 함수 몸통 줄들 */
function body(n, input) {
  const c = n.conf, cols = input.in || [], kind = (name, from = cols) => from.find(x => x.name === name)?.kind;
  switch (n.kind) {
    case 'table': {
      const types = `{${c.columns.map(x => `${py(x.name)}: ${py(x.kind)}`).join(', ')}}`, sql = `SELECT ${c.columns.map(x => sq(x.name)).join(', ')} FROM ${sqTable(c.table)}`;
      return c.day ? [`sql = ${py(sql)}`, `sql += ${py(` WHERE ${sq(c.day)} >= :day AND ${sq(c.day)} < :next`)}  # 하루치만`, 'df = pd.read_sql(text(sql), db, params={"day": day, "next": day + pd.Timedelta(days=1)})', `return fix_types(df, ${types})`]
        : [`df = pd.read_sql(text(${py(sql)}), db)`, `return fix_types(df, ${types})`];
    }
    case 'csv': return [`df = pd.read_csv(${py(c.path)}, usecols=${list(c.columns.map(x => x.name))}, dtype="string", encoding="utf-8-sig")`, `df = fix_types(df, {${c.columns.map(x => `${py(x.name)}: ${py(x.kind)}`).join(', ')}})`, ...(c.day ? [`${inDay(c.day)}  # 하루치만`] : []), `return df[${list(c.columns.map(x => x.name))}]`];
    case 'api': {
      const paged = c.url.includes('{page}'), head = c.auth === 'header' ? `, headers={${py(c.authName)}: ${/^authorization$/i.test(c.authName) ? '"Bearer " + ' : ''}os.environ["API_KEY"]}` : c.auth === 'query' ? `, params={${py(c.authName)}: os.environ["API_KEY"]}` : '';
      const fill = `.replace("{day}", f"{day:%Y-%m-%d}").replace("{day8}", f"{day:%Y%m%d}")`, get = (extra) => `dig(get_json(url${extra}${head}), ${py(c.path || '')}) or []`;
      return [
        `url = ${py(c.url)}${/\{day8?\}/.test(c.url) ? fill : ''}`,
        ...(paged ? ['items = []', 'for page in range(1, 1001):', `    part = ${get('.replace("{page}", str(page))')}`, '    items += [part] if isinstance(part, dict) else part', '    if not part:', '        break  # 빈 쪽이 나오면 끝', 'else:', '    raise RuntimeError("1,000쪽이 넘어요. 주소를 확인해 주세요")'] : [`items = ${get('')}`, 'items = [items] if isinstance(items, dict) else items  # 하나뿐이면 목록이 아닌 곳도 있다']),
        `rows = [{${c.columns.map(x => `${py(x.name)}: dig(item, ${py(x.from || x.name)})`).join(', ')}} for item in items]`,
        `df = pd.DataFrame(rows, columns=${list(c.columns.map(x => x.name))}, dtype="object")`,
        `df = fix_types(df, {${c.columns.map(x => `${py(x.name)}: ${py(x.kind)}`).join(', ')}})`,
        ...(c.day ? [`${inDay(c.day)}  # 하루치만`] : []), 'return df',
      ];
    }
    case 'filter': return [...c.rules.map(r => {
      const k = kind(r.col), v = at(r.col);
      if (r.op === 'null') return `df = df[${v}.isna()]`;
      if (r.op === 'notnull') return `df = df[${v}.notna()]`;
      if (r.op === 'in') return `df = df[${v}.isin([${listOf(r.value).map(x => literal(k, x)).join(', ')}])]`;
      return `df = df[(${v} ${r.op === '=' ? '==' : r.op} ${literal(k, r.value)}).fillna(${r.op === '!=' ? 'True' : 'False'})]${r.op === '!=' ? '  # 비어 있는 줄은 남긴다' : ''}`;
    }), 'return df'];
    case 'derive': return ['df = df.copy()', ...c.items.map(d => {
      const a = at(d.a), b = String(d.b ?? '').trim(), typed = /^-?\d+(\.\d+)?$/.test(b);
      const by = { day: '.dt.normalize()', month: '.dt.to_period("M").dt.to_timestamp()', year: '.dt.year.astype("Int64")', hour: '.dt.hour.astype("Int64")' }[d.op];
      if (by) return `df[${py(d.as)}] = ${a}${by}`;
      const right = typed ? literal(/\./.test(b) ? 'num' : 'int', b) : at(b);
      if (d.op === '/') return typed ? `df[${py(d.as)}] = (${a} / ${right}).astype("Float64")` : `df[${py(d.as)}] = (${a} / ${right}.where(${right} != 0)).astype("Float64")  # 0으로 나누는 줄은 비워 둔다`;
      return `df[${py(d.as)}] = ${a} ${d.op} ${right}`;
    }), 'return df'];
    case 'join': {
      const R = joinNames(input.left, input.right, c), renamed = R.filter(x => x.as !== x.name), key = '__key';
      return [
        `right = right.dropna(subset=[${py(c.rightKey)}])  # 빈 값끼리 서로 붙지 않게`,
        `right = right.rename(columns={${[[c.rightKey, key], ...renamed.map(x => [x.name, x.as])].map(([a, b]) => `${py(a)}: ${py(b)}`).join(', ')}})`,
        `df = left.merge(right, how=${py(c.how === 'inner' ? 'inner' : 'left')}, left_on=${py(c.leftKey)}, right_on=${py(key)})`,
        `return df[${list([...input.left.map(x => x.name), ...R.map(x => x.as)])}]`,
      ];
    }
    case 'group': {
      const made = c.keys.filter(k => k.by), keys = c.keys.map(k => (k.by ? k.as : k.col)), first = keys[0];
      const tmp = c.aggs.map((g, i) => `a${i}=(${g.fn === 'count' ? `${py(first)}, "size"` : `${py(g.col)}, ${py(g.fn)}`})`);
      return [
        ...(made.length ? ['df = df.copy()', ...made.map(k => `df[${py(k.as)}] = ${at(k.col)}${k.by === 'month' ? '.dt.to_period("M").dt.to_timestamp()' : '.dt.normalize()'}`)] : []),
        `df = df.groupby(${list(keys)}, dropna=False).agg(${tmp.join(', ')}).reset_index()  # ${c.aggs.map(g => `${say(g.as)}: ${AGGS[g.fn]}`).join(', ')}`,
        `return df.rename(columns={${c.aggs.map((g, i) => `"a${i}": ${py(g.as)}`).join(', ')}})`,
      ];
    }
    case 'dedupe': return [...(c.latest ? [`df = df.sort_values(${py(c.latest)}, kind="stable", na_position="first")  # 가장 나중 것이 남게`] : []), `return df.drop_duplicates(subset=${list(c.keys)}, keep=${c.latest ? '"last"' : '"first"'})`];
    case 'check': return ['problems = []', ...c.rules.flatMap(r => {
      if (r.test === 'rows') return [`if len(df) < ${literal('int', r.value)}:`, `    problems.append(f"줄이 {len(df)}개뿐이에요 (${literal('int', r.value)}개는 있어야 해요)")`];
      const k = kind(r.col), v = at(r.col), bad = { notnull: `${v}.isna()`, unique: `${v}.duplicated(keep=False) & ${v}.notna()`, min: `(${v} < ${r.test === 'min' ? literal(k, r.value) : ''}).fillna(False)`, max: `(${v} > ${r.test === 'max' ? literal(k, r.value) : ''}).fillna(False)`, in: r.test === 'in' ? `~${v}.isin([${listOf(r.value).map(x => literal(k, x)).join(', ')}]) & ${v}.notna()` : '' }[r.test];
      return [`bad = int((${bad}).sum())`, 'if bad:', `    problems.append(${py(`${r.col} 칸: “${TESTS[r.test]}”에 어긋나는 줄 `)} + str(bad))`];
    }), 'if problems:', '    raise ValueError("검사에서 멈췄어요. " + ", ".join(problems))', 'return df'];
    case 'fill': return [`return df.fillna({${c.items.map(f => `${py(f.col)}: ${literal(kind(f.col), f.value)}`).join(', ')}})`];
    case 'select': { const re = c.items.filter(s => s.as && s.as !== s.col); return [`df = df[${list([...new Set(c.items.map(s => s.col))])}]`, re.length ? `return df.rename(columns={${re.map(s => `${py(s.col)}: ${py(s.as)}`).join(', ')}})` : 'return df']; }
    case 'save': {
      const t = py(sqTable(c.table)), rest = cols.map(x => x.name).filter(x => !(c.keys || []).includes(x));
      if (c.mode === 'day') return [`${inDay(c.day)}  # 그날 것만`, `db.execute(text(${py(`DELETE FROM ${sqTable(c.table)} WHERE ${sq(c.day)} >= :day AND ${sq(c.day)} < :next`)}), {"day": day, "next": day + pd.Timedelta(days=1)})`, `return insert(db, ${t}, df)`];
      if (c.mode === 'all') return [`db.execute(text(${py(`DELETE FROM ${sqTable(c.table)}`)}))`, `return insert(db, ${t}, df)`];
      if (c.mode === 'upsert') return [`return insert(db, ${t}, df, ${py(`ON CONFLICT (${c.keys.map(sq).join(', ')}) DO ${rest.length ? `UPDATE SET ${rest.map(x => `${sq(x)} = EXCLUDED.${sq(x)}`).join(', ')}` : 'NOTHING'}`)})`];
      return [`return insert(db, ${t}, df)`];
    }
    default: return ['return df'];
  }
}

const SQL_TYPE = { int: 'BIGINT', num: 'NUMERIC', text: 'TEXT', bool: 'BOOLEAN', date: 'DATE', time: 'TIMESTAMP' };

/** → {files: [{name, text}], left: 코드에서 빠진 상자 수, lines: {상자 id: [첫 줄, 끝 줄]}} */
export function slugOf(title, doc) {
  const ascii = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 50);
  const a = [/[^ -~]/.test(title || '') ? '' : ascii(title), ...doc.nodes.filter(n => n.kind === 'save').map(n => ascii(n.conf.table))].find(x => x.length > 2) || 'my_pipeline';
  return /^\d/.test(a) || KEYWORDS.has(a) ? `p_${a}` : a;
}

export function toCode(title, doc) {
  const slug = slugOf(title, doc), { order, at: got } = shape(doc), nodes = Object.fromEntries(doc.nodes.map(n => [n.id, n])), fine = order.filter(id => got[id].ready);
  const f = names(doc, fine), saves = fine.filter(id => nodes[id].kind === 'save'), label = (n) => say(n.name || KINDS[n.kind].name);
  const out = [], lines = {};
  const emit = (text) => out.push(...text.split('\n'));
  const usesDb = fine.some(id => ['table', 'save'].includes(nodes[id].kind)), hasRead = fine.some(id => ['table', 'csv', 'api'].includes(nodes[id].kind)), hasApi = fine.some(id => nodes[id].kind === 'api'), hasKey = fine.some(id => nodes[id].kind === 'api' && (nodes[id].conf.auth || 'none') !== 'none');
  emit(`"""${say(title) || '파이프라인'}\n\n하루치를 처리한다:  python ${slug}.py 2026-12-24   (날짜를 안 적으면 어제)\n지난 날을 다시 채운다:  python ${slug}.py 2026-11-01 2026-11-30   (하루씩 차례로)\n필요한 것:  pip install pandas sqlalchemy psycopg2-binary${hasApi ? ' requests' : ''}\nDB 주소는 코드에 적지 않고 환경 변수로 준다:  DATABASE_URL=postgresql+psycopg2://사용자:비밀번호@주소/DB\n${hasKey ? 'API 열쇠도 환경 변수로:  API_KEY=받은 열쇠\n' : ''}"""`);
  emit(`import os\nimport sys\n${hasApi ? 'import time\n' : ''}\nimport pandas as pd\n${hasApi ? 'import requests\n' : ''}from sqlalchemy import create_engine, text\n\nTZ = "Asia/Seoul"  # "하루"를 나누는 기준`);
  if (hasRead) emit(HELPERS.replace(/\n$/, ''));
  if (hasApi) emit(API.replace(/\n$/, ''));
  if (saves.length) emit(INSERT.replace(/\n$/, ''));
  for (const id of fine) {
    const n = nodes[id], from = got[id].from, need = KINDS[n.kind].inputs, args = { table: 'db, day', csv: 'day', api: 'day', save: 'db, df, day', join: 'left, right' }[n.kind] || 'df';
    emit('\n');
    const start = out.length + 1;
    emit(`def ${f[id]}(${args}):\n    """${label(n)}${n.kind === 'save' ? `. ${SAVE_WHY[n.conf.mode]}` : ''}"""`);
    body(n, Object.fromEntries(need.map(p => [p, got[from[p]].cols]))).forEach(l => emit(`    ${l}`));
    lines[id] = [start, out.length];
  }
  emit('\n\ndef run(day, url=None):\n    """하루치를 처음부터 끝까지. 하나라도 실패하면 저장한 것도 모두 없던 일이 된다."""\n    day = pd.Timestamp(day).normalize()');
  if (!fine.length) emit('    return {}  # 아직 이어진 상자가 없어요');
  else {
    emit('    engine = create_engine(url or os.environ["DATABASE_URL"], connect_args={"options": f"-c timezone={TZ}"})');
    emit(`    with engine.begin() as db:`);
    const v = Object.fromEntries(fine.map((id, i) => [id, `step${i + 1}`]));
    for (const id of fine) {
      const n = nodes[id], from = got[id].from;
      const args = { table: 'db, day', csv: 'day', api: 'day', save: `db, ${v[from.in]}, day`, join: `${v[from.left]}, ${v[from.right]}` }[n.kind] || v[from.in];
      emit(`        ${v[id]} = ${f[id]}(${args})  # ${label(n)}`);
    }
    emit(`        return {${saves.map(id => `${py(nodes[id].conf.table)}: ${v[id]}`).join(', ')}}  # 표마다 넣은 줄 수`);
    if (!usesDb) emit('');
  }
  emit(`\n\ndef run_between(first, last, url=None):
    """first부터 last까지 하루씩. 하루가 실패하면 거기서 멈춘다 (앞의 날들은 저장된 채로)."""
    done = {}
    for day in pd.date_range(pd.Timestamp(first).normalize(), pd.Timestamp(last).normalize()):
        done[f"{day:%Y-%m-%d}"] = run(day, url)
        print(f"{day:%Y-%m-%d}", done[f"{day:%Y-%m-%d}"], flush=True)
    return done


if __name__ == "__main__":
    yesterday = pd.Timestamp.now(TZ).tz_localize(None) - pd.Timedelta(days=1)
    first = sys.argv[1] if len(sys.argv) > 1 else yesterday
    run_between(first, sys.argv[2] if len(sys.argv) > 2 else first)
`);
  return { files: [{ name: `${slug}.py`, text: out.join('\n') }, { name: `${slug}_dag.py`, text: dag(title, slug, doc.schedule, [...new Set(saves.map(id => nodes[id].conf.table))]) }, { name: `${slug}_tables.sql`, text: tables(saves.map(id => ({ ...nodes[id].conf, cols: got[id].cols }))) }], left: doc.nodes.length - fine.length, lines };
}

function dag(title, slug, s, saved = []) {
  const wait = s?.every === 'after' ? [...new Set(s.wait || [])] : [], asset = (t) => `Asset(${py(t)})`;
  const [h, m] = /^\d{2}:\d{2}$/.test(s?.at || '') ? s.at.split(':').map(Number) : [6, 0], cron = { day: `${m} ${h} * * *`, week: `${m} ${h} * * 1` }[s?.every];
  const [y, mo, d] = (/^\d{4}-\d{2}-\d{2}$/.test(s?.start || '') ? s.start : '2026-01-01').split('-').map(Number);
  const when = wait.length ? `# ${wait.join(', ')} 표가 ${wait.length > 1 ? '모두 ' : ''}새로 채워지면 바로 돈다` : !cron ? '# 저절로 돌지 않는다. Airflow 화면에서 직접 돌린다' : s.every === 'week' ? `# 매주 월요일 ${s.at}. 지난 7일을 하루씩 처리한다` : `# 매일 ${s.at}. 어제 하루치를 처리한다`;
  return `"""${say(title) || '파이프라인'} — Airflow 3 예약

${slug}.py와 함께 dags 폴더에 넣는다. DATABASE_URL 환경 변수가 있어야 한다.
"""
from datetime import timedelta

import pendulum
from airflow.sdk import ${saved.length || wait.length ? 'Asset, ' : ''}Param, dag, task

TZ = "Asia/Seoul"


@dag(
    dag_id=${py(slug)},
    schedule=${wait.length ? `[${wait.map(asset).join(', ')}]` : cron ? py(cron) : 'None'},  ${when}
    start_date=pendulum.datetime(${y}, ${mo}, ${d}, tz=TZ),
    catchup=False,  # 켜면 시작 날짜부터 밀린 것을 모두 돌린다
    max_active_runs=1,  # 앞의 것이 끝나기 전에 겹쳐 돌지 않게
    default_args={"retries": 3, "retry_delay": timedelta(minutes=5)},
    params={  # 지난 날을 다시 채울 때만 적는다. 비우면 예약대로
        "first": Param(None, type=["null", "string"], format="date", description="이 날부터"),
        "last": Param(None, type=["null", "string"], format="date", description="이 날까지 (비우면 하루만)"),
    },
)
def pipeline():
    @task
    def days(params=None, dag_run=None${wait.length ? ', triggering_asset_events=None' : ''}):
        if params["first"]:
            first, last = pendulum.parse(params["first"]), pendulum.parse(params["last"] or params["first"])
            return [first.add(days=n).to_date_string() for n in range((last - first).in_days() + 1)]
${wait.length ? `        told = {day for events in (triggering_asset_events or {}).values() for e in events for day in (e.extra or {}).get("days", [])}
        if told:  # 앞 파이프라인이 처리한 날들을 그대로 이어받는다
            return sorted(told)
` : ''}        now = pendulum.instance(dag_run.logical_date or dag_run.run_after).in_timezone(TZ)
        return [now.subtract(days=n).to_date_string() for n in ${s?.every === 'week' ? 'range(7, 0, -1)' : '(1,)'}]

    @task(max_active_tis_per_dagrun=1)
    def process(day):
        from ${slug} import run  # 여기서 불러야 DAG 파일을 읽을 때 느려지지 않는다

        return run(day)
${saved.length ? `
    @task(outlets=[${saved.map(asset).join(', ')}])
    def tell(days, outlet_events=None):
        for asset in (${saved.map(asset).join(', ')},):  # 이 표를 기다리는 파이프라인에게 알린다
            outlet_events[asset].extra = {"days": list(days)}

    todo = days()
    process.expand(day=todo) >> tell(todo)
` : `
    process.expand(day=days())
`}

pipeline()
`;
}

function tables(saves) {
  if (!saves.length) return '-- 저장하는 상자를 이으면 여기에 표를 만드는 SQL이 생겨요\n';
  const seen = new Set();
  return `-- 저장할 표. 처음 한 번만 실행한다\n${saves.filter(s => !seen.has(s.table) && seen.add(s.table)).map(s => {
    const same = saves.filter(x => x.table === s.table), keys = same.find(x => x.mode === 'upsert')?.keys || [], day = same.find(x => x.mode === 'day')?.day;
    const cols = s.cols.map(c => `  ${sq(c.name)} ${SQL_TYPE[c.kind]}${keys.includes(c.name) || c.name === day ? ' NOT NULL' : ''}`);
    return `\nCREATE TABLE IF NOT EXISTS ${sqTable(s.table)} (\n${[...cols, ...(keys.length ? [`  PRIMARY KEY (${keys.map(sq).join(', ')})`] : [])].join(',\n')}\n);${day && !(keys[0] === day) ? `\nCREATE INDEX IF NOT EXISTS ${sq(`ix_${s.table.replaceAll('.', '_')}_${day}`.slice(0, 63))} ON ${sqTable(s.table)} (${sq(day)});` : ''}`;
  }).join('\n')}\n`;
}
