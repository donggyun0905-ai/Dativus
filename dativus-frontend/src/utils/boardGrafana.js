// 대시보드 → Grafana 파일 (JSON) (순수 함수)
import { toClickSql } from './boardClick.js';
import { cardSql, factOf, fill, lastSql, limitOf, pickOf, titleOf, valuesSql } from './board.js';

/** 화면의 기간 자리를 Grafana의 것으로. 하루의 시작은 늘 한국 자정으로 맞춘다 */
export function forGrafana(sql, f, board) {
  const start = `DATE_TRUNC('day', $__timeFrom()::timestamptz AT TIME ZONE 'Asia/Seoul')`, end = `DATE_TRUNC('day', $__timeTo()::timestamptz AT TIME ZONE 'Asia/Seoul')${board.today ? " + INTERVAL '1 day'" : ''}`, zone = (x) => (f.when.zoned ? `((${x}) AT TIME ZONE 'Asia/Seoul')` : `(${x})`), slot = f.when.zoned ? sql.replaceAll(`', ${f.when.sql})`, `', ${f.when.sql} AT TIME ZONE 'Asia/Seoul')`) : sql;
  return slot.replaceAll(":'from'::timestamp", `(${start})`).replaceAll(":'to'::timestamp", `(${end})`).replaceAll(":'from'", zone(start)).replaceAll(":'to'", zone(end)).replaceAll(":'past'", zone(`${start} - (${end} - ${start})`));
}
/** ClickHouse 플러그인의 기간 자리로 */
export function clickTime(sql, board) { const start = "toStartOfDay($__fromTime, 'Asia/Seoul')", end = `(toStartOfDay($__toTime, 'Asia/Seoul')${board.today ? ' + INTERVAL 1 DAY' : ''})`; return sql.replaceAll(":'from'::DateTime", start).replaceAll(":'to'::DateTime", end).replaceAll(":'from'", start).replaceAll(":'to'", end).replaceAll(":'past'", `(${start} - INTERVAL dateDiff('day', ${start}, ${end}) DAY)`); }
const COLORS = ['#257de0', '#f47230', '#00b894'];
/** db: 'postgres'나 'click' */
export function toGrafana(ddl, board, title, db = 'postgres') {
  const click = db === 'click', kind = click ? 'grafana-clickhouse-datasource' : 'grafana-postgresql-datasource', source = { type: kind, uid: '${db}' }, say = (sql, f) => (click ? clickTime(toClickSql(sql), board) : forGrafana(sql, f, board)), panels = [], facts = new Map(), at = { x: 0, y: 0, h: 0 };
  const place = (w, h) => { if (at.x + w > 24) { at.x = 0; at.y += at.h; at.h = 0; } const p = { x: at.x, y: at.y, w, h }; at.x += w; at.h = Math.max(at.h, h); return p; }, target = (sql) => [click ? { refId: 'A', datasource: source, editorType: 'sql', queryType: 'table', format: 1, rawSql: sql } : { refId: 'A', datasource: source, format: 'table', rawQuery: true, editorMode: 'code', rawSql: sql }], F = (t) => { if (!facts.has(t)) facts.set(t, factOf(ddl, t)); return facts.get(t); };
  const only = board.only?.own ? { ...board.only, value: '__PICK__' } : null, cards = [...board.cards.filter(c => c.kind === 'number'), ...board.cards.filter(c => c.kind !== 'number')], n = cards.filter(c => c.kind === 'number').length, per = Math.max(4, Math.floor(24 / Math.min(Math.max(n, 1), 6)));
  for (const c of cards) {
    const f = F(c.fact), sql = f && cardSql(f, c, only, F); if (!sql) continue; const query = say(sql, f).replaceAll("'__PICK__'", '${pick:sqlstring}'), m = pickOf(f, c).m, decimals = m.id.startsWith('avg:') || m.id === 'again' ? 1 : 0, goal = c.goal === undefined || c.goal === null ? null : c.goal, thresholds = goal === null ? {} : { thresholds: { mode: 'absolute', steps: [{ color: c.under === false ? 'text' : 'orange', value: null }, { color: c.under === false ? 'orange' : 'text', value: goal }] } }, base = { id: panels.length + 1, title: c.title || titleOf(f, c), datasource: source };
    if (c.kind === 'number') panels.push({ ...base, type: 'stat', gridPos: place(per, 5), targets: target(query.replace(' AS now,', ' AS "지금",').replace(' AS before,', ' AS "앞 기간",').replace(/,\n {2}COUNT\(\*?\) FILTER \([^\n]*\) AS n\n/, '\n')), fieldConfig: { defaults: { unit: m.id === 'again' ? 'percent' : 'locale', decimals, ...(goal === null ? { color: { mode: 'fixed', fixedColor: 'text' } } : { color: { mode: 'thresholds' }, ...thresholds }) }, overrides: goal === null ? [] : [{ matcher: { id: 'byName', options: '앞 기간' }, properties: [{ id: 'color', value: { mode: 'fixed', fixedColor: 'text' } }] }] }, options: { reduceOptions: { values: false, calcs: ['lastNotNull'], fields: '' }, colorMode: goal === null ? 'none' : 'value', graphMode: 'none', textMode: 'value_and_name' } });
    else if (c.kind === 'funnel') panels.push({ ...base, type: 'barchart', gridPos: place(12, 9), targets: target(query.replace(/\nORDER BY step/, '\nORDER BY step')), transformations: [{ id: 'organize', options: { excludeByName: { step: true } } }], fieldConfig: { defaults: { unit: 'locale', decimals: 0, min: 0, color: { mode: 'fixed', fixedColor: COLORS[0] } }, overrides: [] }, options: { orientation: 'horizontal', xField: 'name', legend: { showLegend: false }, showValue: 'always' } });
    else if (c.kind === 'cohort') panels.push({ ...base, type: 'table', gridPos: place(12, 9), targets: target(query.replace('SELECT c.first AS cohort,', click ? 'SELECT toString(c.first) AS cohort,' : 'SELECT c.first::text AS cohort,')), transformations: [{ id: 'organize', options: { excludeByName: { n: true } } }, { id: 'groupingToMatrix', options: { columnField: 'later', rowField: 'cohort', valueField: 'value', emptyValue: 'empty' } }], fieldConfig: { defaults: { unit: 'percent', decimals: 0 }, overrides: [] }, options: {} });
    else if (c.kind === 'bar') panels.push({ ...base, type: 'barchart', gridPos: place(12, 9), targets: target(query.replace('SELECT name, value, n FROM y', 'SELECT name, value FROM y')), fieldConfig: { defaults: { unit: 'locale', decimals, color: { mode: 'fixed', fixedColor: COLORS[0] }, ...(c.zero === false ? {} : { min: 0 }) }, overrides: [] }, options: { orientation: 'horizontal', xField: 'name', legend: { showLegend: false }, showValue: 'always' } });
    else panels.push({ ...base, type: 'timeseries', gridPos: place(c.split ? 24 : 12, 9), targets: target(query.replace('SELECT days.d AS day,', click ? "SELECT toDateTime(days.d, 'Asia/Seoul') AS time," : "SELECT days.d::timestamp AT TIME ZONE 'Asia/Seoul' AS time,").replace('k.k AS name,', c.split ? 'k.k AS metric,' : '').replace("ORDER BY k.k = '그 밖', name, day", 'ORDER BY time')), ...(c.split ? { transformations: [{ id: 'partitionByValues', options: { fields: ['metric'], keepFields: false, naming: { asLabels: true } } }] } : {}), fieldConfig: { defaults: { unit: 'locale', decimals, custom: { lineWidth: 2, fillOpacity: 0, showPoints: 'auto', ...(goal === null ? {} : { thresholdsStyle: { mode: 'dashed' } }) }, ...thresholds, ...(c.split ? { color: { mode: 'palette-classic' }, displayName: '${__field.labels.metric}' } : { color: { mode: 'fixed', fixedColor: COLORS[0] } }), ...(c.zero === false ? {} : { min: 0 }) }, overrides: [] }, options: { legend: { showLegend: !!c.split, placement: 'bottom' }, tooltip: { mode: 'multi' } } });
  }
  const main = board.cards.map(c => F(c.fact)).find(Boolean);
  if (main) panels.push({ id: panels.length + 1, title: '자료가 들어온 마지막 날', type: 'stat', gridPos: place(24, 3), datasource: source, targets: target(click ? toClickSql(lastSql(main)).replace(/SELECT MAX\((.+?)\)::date AS last, COUNT\(\*\) AS n/, 'SELECT toString(toDate(max($1))) AS "마지막 날"') : lastSql(main).replace('::date AS last, COUNT(*) AS n', "::date::text AS \"마지막 날\"")), options: { reduceOptions: { values: false, calcs: ['lastNotNull'], fields: '/.*/' }, colorMode: 'none', graphMode: 'none' } });
  const at1 = only && [...facts.values()].find(f => f && limitOf(f, only)), picks = at1 && { name: 'pick', label: board.only.says, type: 'query', datasource: source, query: click ? { rawSql: toClickSql(valuesSql(at1, limitOf(at1, only))).replace(', COUNT(*) AS n', '').replace('ORDER BY 2 DESC, 1', 'ORDER BY 1') } : valuesSql(at1, limitOf(at1, only)).replace(', COUNT(*) AS n', '').replace('ORDER BY 2 DESC, 1', 'ORDER BY 1'), refresh: 1, current: { text: board.only.value, value: board.only.value } };
  return { title, uid: null, tags: ['dativus'], timezone: 'Asia/Seoul', schemaVersion: 41, refresh: '', time: { from: `now-${board.days}d/d`, to: 'now' }, templating: { list: [{ name: 'db', label: '데이터베이스', type: 'datasource', query: kind, current: {} }, ...(picks ? [picks] : [])] }, panels };
}
/** 카드마다의 SQL을 파일 하나로 */
export const toSqlFile = (ddl, board, r) => board.cards.map(c => { const f = factOf(ddl, c.fact), sql = f && cardSql(f, c, board.only, t => factOf(ddl, t)); return sql ? `-- ${c.title || titleOf(f, c)}\n${fill(sql, r)};\n` : ''; }).filter(Boolean).join('\n');

/** 목표를 건 카드 → Grafana 경보 파일(YAML). 날마다 아침 9시쯤 어제 값을 본다. 데이터 소스의 UID는 사람이 적는다 */
export function toAlerts(ddl, board, title) {
  const list = board.cards.filter(c => c.alert && c.goal !== null && c.goal !== undefined && (c.kind === 'number' || (c.kind === 'line' && !c.split))); if (!list.length) return '';
  const rules = list.map((c, i) => { const f = factOf(ddl, c.fact), card = { ...c, kind: 'number' }, day = c.kind === 'line', b = { ...board, days: day ? 1 : board.days, today: false }, sql = f && cardSql(f, card, board.only, t => factOf(ddl, t)); if (!sql) return ''; const end = "DATE_TRUNC('day', now() AT TIME ZONE 'Asia/Seoul')", zone = (x) => (f.when.zoned ? `((${x}) AT TIME ZONE 'Asia/Seoul')` : `(${x})`), q = sql.replace(/ AS before,\n {2}[^\n]* AS n\n/, ' AS before\n').replaceAll(":'from'", zone(`${end} - INTERVAL '${b.days} days'`)).replaceAll(":'to'", zone(end)).replaceAll(":'past'", zone(`${end} - INTERVAL '${2 * b.days} days'`)), one = `SELECT now FROM (\n${q}\n) x`; return `      - uid: dativus-${i + 1}
        title: ${JSON.stringify(`${title}: ${c.title || titleOf(f, c)}`)}
        condition: C
        for: 0s
        noDataState: Alerting        # 값이 안 나오는 것도 알려야 한다
        execErrState: Alerting
        annotations: { summary: ${JSON.stringify(`${day ? '어제' : `지난 ${b.days}일`} 값이 ${c.goal.toLocaleString()}보다 ${c.under === false ? '커졌어요' : '작아졌어요'}`)} }
        data:
          - refId: A
            datasourceUid: DATASOURCE_UID
            relativeTimeRange: { from: 86400, to: 0 }
            model: { refId: A, format: table, rawQuery: true, editorMode: code, rawSql: ${JSON.stringify(one)} }
          - refId: C
            datasourceUid: __expr__
            model: { refId: C, type: threshold, expression: A, conditions: [{ evaluator: { type: ${c.under === false ? 'gt' : 'lt'}, params: [${Number(c.goal)}] } }] }
`; }).join('');
  return `# Grafana 경보. 서버의 /etc/grafana/provisioning/alerting/ 에 넣고 다시 켠다
# DATASOURCE_UID 를 내 PostgreSQL 데이터 소스의 UID로 바꾸세요 (Connections → Data sources → 주소 끝의 글자)
# 알림을 어디로 보낼지는 Grafana의 Contact points에서 정한다
apiVersion: 1
groups:
  - orgId: 1
    name: dativus
    folder: Dativus
    interval: 1h
    rules:
${rules}`;
}
