// 파이프라인 그림 → dbt 프로젝트 (순수 함수). 다듬는 일을 DB 안에서 SQL로 한다. 결과는 pipeCode.js의 파이썬과 같아야 한다.
import { KINDS, UNITS, joinNames, listOf, shape } from './pipe.js';
import { slugOf, sq } from './pipeCode.js';

const CAST = { int: 'bigint', num: 'numeric', text: 'text', bool: 'boolean', date: 'date', time: 'timestamp' };
const quote = (s) => `'${String(s).replaceAll("'", "''")}'`;
/** dbt는 {{ }}와 {% %}를 코드로 읽는다. 값에 들어 있으면 글자로 남게 한다 */
const plain = (s) => (/\{[{%#]/.test(s) ? `{% raw %}${s.replaceAll('{% endraw %}', '')}{% endraw %}` : s);
const literal = (kind, v) => { const t = String(v ?? '').trim(); return kind === 'int' || kind === 'num' ? t : kind === 'bool' ? t : kind === 'text' ? plain(quote(v ?? '')) : `${CAST[kind]} ${quote(t)}`; };
const say = (s) => plain(String(s).replace(/\s+/g, ' ').replaceAll('--', '-').trim());

const DAY = `{%- set day = var('day', (modules.datetime.datetime.now(modules.pytz.timezone('Asia/Seoul')) - modules.datetime.timedelta(days=1)).strftime('%Y-%m-%d')) -%}`;
const inDay = (c) => `${c} >= timestamp '{{ day }}' and ${c} < timestamp '{{ day }}' + interval '1 day'`;
const unit = { day: c => `date_trunc('day', ${c})::date`, month: c => `date_trunc('month', ${c})::date`, year: c => `extract(year from ${c})::bigint`, hour: c => `extract(hour from ${c})::bigint` };

/** 상자 하나 → [select 문 …]. 여럿이면 앞의 것이 뒤의 재료다. src: 재료의 이름 */
function selects(n, src, cols) {
  const c = n.conf, kind = (name) => cols.in?.find(x => x.name === name)?.kind, all = (list) => list.map(x => sq(x.name));
  const lines = (items, from, tail = '') => `select\n    ${items.join(',\n    ')}\nfrom ${from}${tail}`;
  switch (n.kind) {
    case 'table': return [lines(c.columns.map(x => `${sq(x.name)}::${CAST[x.kind]} as ${sq(x.name)}`), `{{ source(${quote(schemaOf(c.table))}, ${quote(c.table.split('.').at(-1))}) }}`, c.day ? `\nwhere ${inDay(sq(c.day))}` : '')];
    case 'filter': return [`select *\nfrom ${src.in}\nwhere ${c.rules.map(r => {
      const v = sq(r.col), k = kind(r.col);
      return r.op === 'null' ? `${v} is null` : r.op === 'notnull' ? `${v} is not null` : r.op === 'in' ? `${v} in (${listOf(r.value).map(x => literal(k, x)).join(', ')})` : r.op === '!=' ? `${v} is distinct from ${literal(k, r.value)}` : `${v} ${r.op} ${literal(k, r.value)}${k === 'text' ? ' collate "C"' : ''}`;
    }).join('\n  and ')}`];
    case 'derive': return c.items.map((d, i) => {
      const b = String(d.b ?? '').trim(), right = /^-?\d+(\.\d+)?$/.test(b) ? `(${b})` : sq(b), a = sq(d.a);
      const made = d.op in UNITS ? unit[d.op](a) : d.op === '/' ? `${a}::double precision / nullif(${right}, 0)` : `${a} ${d.op} ${right}`;
      return `select\n    *,\n    ${made} as ${sq(d.as)}\nfrom ${i ? '{prev}' : src.in}`;
    });
    case 'join': { const R = joinNames(cols.left, cols.right, c); return [lines([...all(cols.left).map(x => `l.${x}`), ...R.map(x => `r.${sq(x.name)} as ${sq(x.as)}`)], `${src.left} as l\n${c.how === 'inner' ? 'inner' : 'left'} join ${src.right} as r on l.${sq(c.leftKey)} = r.${sq(c.rightKey)}`)]; }
    case 'group': {
      const keys = c.keys.map(k => (k.by ? `${unit[k.by](sq(k.col))} as ${sq(k.as)}` : sq(k.col)));
      const aggs = c.aggs.map(g => { const v = sq(g.col), int = kind(g.col) === 'int'; return `${g.fn === 'count' ? 'count(*)' : g.fn === 'nunique' ? `count(distinct ${v})` : g.fn === 'sum' ? `coalesce(sum(${v}), 0)${int ? '::bigint' : ''}` : g.fn === 'mean' ? `avg(${v})` : `${g.fn}(${v})`} as ${sq(g.as)}`; });
      return [lines([...keys, ...aggs], src.in, `\ngroup by ${keys.map((_, i) => i + 1).join(', ')}`)];
    }
    case 'dedupe': return [`select\n    *,\n    row_number() over (partition by ${c.keys.map(sq).join(', ')} order by ${c.latest ? `${sq(c.latest)} desc nulls last` : '1'}) as "__nth"${c.latest ? '' : '  -- DB의 표에는 순서가 없어서 어느 줄이 남을지 정해져 있지 않다'}\nfrom ${src.in}`, lines(all(cols.in), '{prev}', '\nwhere "__nth" = 1')];
    case 'fill': return [lines(cols.in.map(x => { const f = c.items.filter(y => y.col === x.name)[0]; return f ? `coalesce(${sq(x.name)}, ${literal(x.kind, f.value)}) as ${sq(x.name)}` : sq(x.name); }), src.in)];
    case 'select': return [lines(c.items.map(s => (s.as && s.as !== s.col ? `${sq(s.col)} as ${sq(s.as)}` : sq(s.col))), src.in)];
    default: return [`select *\nfrom ${src.in}`];
  }
}
const schemaOf = (table) => (table.includes('.') ? table.split('.')[0] : 'public');

/** → {files: [{name, text}], main: 보여 줄 모델들, why: 만들 수 없으면 까닭} */
export function toDbt(title, doc) {
  const { order, at } = shape(doc), node = (id) => doc.nodes.find(n => n.id === id), saves = order.filter(id => node(id).kind === 'save' && at[id].ready);
  if (!saves.length) return { files: [], main: '-- 저장까지 이으면 여기에 dbt 모델이 생겨요\n', why: '' };
  const slug = slugOf(title, doc), sources = new Map(), files = [], tests = [];
  const above = (id, seen = []) => { Object.values(at[id].from).forEach(f => above(f, seen)); if (!seen.includes(id)) seen.push(id); return seen; };
  const outside = saves.flatMap(id => above(id)).map(node).find(n => KINDS[n.kind].group === '가져오기' && n.kind !== 'table');
  if (outside) return { files: [], main: `-- dbt는 이미 DB에 들어 있는 표만 다뤄요.\n-- “${say(outside.name || KINDS[outside.kind].name)}”처럼 밖에서 가져오는 일은 파이썬으로 하고,\n-- DB에 저장한 뒤부터 dbt로 다듬는 것이 보통이에요.\n`, why: '밖에서 가져오는 상자가 있어요' };

  for (const id of saves) {
    const n = node(id), c = n.conf, used = above(id).filter(x => x !== id), name = {}, ctes = [], model = c.table.split('.').at(-1), cols = at[id].cols;
    used.forEach((x, i) => {
      const m = node(x), from = at[x].from, src = Object.fromEntries(Object.entries(from).map(([p, f]) => [p, name[f]]));
      if (m.kind === 'check') { name[x] = src.in; m.conf.rules.forEach(r => tests.push({ model, rule: r, col: at[x].cols.find(k => k.name === r.col), kept: !r.col || cols.some(k => k.name === r.col), day: c.mode === 'day' ? c.day : '', title: m.name })); return; }
      const label = say(m.name || KINDS[m.kind].name), base = `${m.kind === 'table' ? `read_${m.conf.table.split('.').at(-1).toLowerCase().replace(/[^a-z0-9_]+/g, '_')}` : m.kind}_${i + 1}`;
      selects(m, src, Object.fromEntries(Object.entries(from).map(([p, f]) => [p, at[f].cols]))).forEach((text, k, all) => {
        const own = k === all.length - 1 ? base : `${base}_${k + 1}`;
        ctes.push(`${k ? '' : `-- ${label}\n`}${own} as (\n    ${text.replace('{prev}', `${base}_${k}`).replace(/\n/g, '\n    ')}\n)`);
        name[x] = own;
      });
      if (m.kind === 'table') { const s = schemaOf(m.conf.table); if (!sources.has(s)) sources.set(s, new Set()); sources.get(s).add(m.conf.table.split('.').at(-1)); }
    });
    const tz = `"set local timezone to 'Asia/Seoul'"`, wipe = `"{% if is_incremental() %} delete from {{ this }} where ${inDay(sq(c.day)).replaceAll('"', '\\"').replaceAll('{{ day }}', `" ~ day ~ "`)} {% endif %}"`;
    const conf = { day: `materialized='incremental', incremental_strategy='append', pre_hook=[${tz}, ${wipe}]`, append: `materialized='incremental', incremental_strategy='append', pre_hook=[${tz}]`, all: `materialized='table', pre_hook=[${tz}]`, upsert: `materialized='incremental', incremental_strategy='delete+insert', unique_key=[${(c.keys || []).map(k => quote(sq(k))).join(', ')}], pre_hook=[${tz}]` }[c.mode];
    const why = { day: '그날 것을 지우고 다시 넣는다', append: '뒤에 붙인다. 두 번 돌리면 두 번 쌓인다', all: '표를 통째로 새로 만든다', upsert: '키가 같은 줄은 새 값으로 바꾼다' }[c.mode];
    files.push({ name: `models/${model}.sql`, text: `-- ${say(title)}: ${say(n.name || KINDS.save.name)}. ${why}\n-- 하루치: dbt build --vars '{day: 2026-12-24}'  (안 적으면 어제)\n${DAY}\n{{ config(${conf}) }}\n\nwith ${ctes.join(',\n\n')}\n\nselect\n    ${cols.map(x => sq(x.name)).join(',\n    ')}\nfrom ${name[at[id].from.in]}${c.mode === 'day' ? `\nwhere ${inDay(sq(c.day))}` : ''}\n` });
  }
  tests.forEach((t, i) => {
    if (!t.kept) return;                                       // 저장할 때 없어진 칸은 저장한 표에서 검사할 수 없다
    const { rule: r } = t, v = r.col && sq(r.col), where = t.day ? `where ${inDay(sq(t.day))}` : 'where true', k = t.col?.kind, ref = `{{ ref(${quote(t.model)}) }}`;
    const text = r.test === 'rows' ? `select count(*) from ${ref} ${where} having count(*) < ${r.value}` : r.test === 'unique' ? `select ${v} from ${ref} ${where} and ${v} is not null group by ${v} having count(*) > 1`
      : `select * from ${ref} ${where} and ${{ notnull: `${v} is null`, min: `${v} < ${r.test === 'min' ? literal(k, r.value) : ''}`, max: `${v} > ${r.test === 'max' ? literal(k, r.value) : ''}`, in: r.test === 'in' ? `${v} not in (${listOf(r.value).map(x => literal(k, x)).join(', ')})` : '' }[r.test]}`;
    files.push({ name: `tests/${t.model}_${i + 1}_${r.test}.sql`, text: `${DAY}\n-- 한 줄이라도 나오면 실패한다. 파이썬과 달리 dbt는 저장한 뒤에 검사한다\n${text}\n` });
  });
  const main = files.map(f => (files.length > 1 ? `-- ▼ ${f.name}\n${f.text}` : f.text)).join('\n');
  files.push({ name: 'models/sources.yml', text: `version: 2\nsources:\n${[...sources].map(([s, list]) => `  - name: ${JSON.stringify(s)}\n    schema: ${JSON.stringify(s)}\n    tables:\n${[...list].map(t => `      - name: ${JSON.stringify(t)}\n        quoting: {identifier: true}`).join('\n')}`).join('\n')}\n` });
  files.push({ name: 'dbt_project.yml', text: `# pip install dbt-postgres 한 뒤 이 폴더에서: dbt build --profiles-dir .\nname: ${JSON.stringify(slug)}\nversion: "1.0.0"\nprofile: ${JSON.stringify(slug)}\nmodel-paths: ["models"]\ntest-paths: ["tests"]\n` });
  files.push({ name: 'profiles.yml', text: `# DB 주소와 비밀번호는 여기에 적지 않고 환경 변수로 준다\n${JSON.stringify(slug)}:\n  target: dev\n  outputs:\n    dev:\n      type: postgres\n      host: "{{ env_var('DB_HOST', 'localhost') }}"\n      port: "{{ env_var('DB_PORT', '5432') | as_number }}"\n      user: "{{ env_var('DB_USER', 'postgres') }}"\n      password: "{{ env_var('DB_PASSWORD') }}"\n      dbname: "{{ env_var('DB_NAME', 'postgres') }}"\n      schema: public\n      threads: 4\n` });
  return { files, main, why: '' };
}
