// 대시보드 → Grafana 파일 (JSON) (순수 함수)
import { cardSql, factOf, fill, lastSql, pickOf, titleOf } from './board.js';

/** 화면의 기간 자리를 Grafana의 것으로. 하루의 시작은 늘 한국 자정으로 맞춘다 */
export function forGrafana(sql, f, board) {
  const start = `DATE_TRUNC('day', $__timeFrom()::timestamptz AT TIME ZONE 'Asia/Seoul')`, end = `DATE_TRUNC('day', $__timeTo()::timestamptz AT TIME ZONE 'Asia/Seoul')${board.today ? " + INTERVAL '1 day'" : ''}`, zone = (x) => (f.when.zoned ? `((${x}) AT TIME ZONE 'Asia/Seoul')` : `(${x})`), slot = f.when.zoned ? sql.replaceAll(`', ${f.when.sql})`, `', ${f.when.sql} AT TIME ZONE 'Asia/Seoul')`) : sql;
  return slot.replaceAll(":'from'::timestamp", `(${start})`).replaceAll(":'to'::timestamp", `(${end})`).replaceAll(":'from'", zone(start)).replaceAll(":'to'", zone(end)).replaceAll(":'past'", zone(`${start} - (${end} - ${start})`));
}
const COLORS = ['#257de0', '#f47230', '#00b894'];
export function toGrafana(ddl, board, title) {
  const source = { type: 'grafana-postgresql-datasource', uid: '${db}' }, panels = [], facts = new Map(), at = { x: 0, y: 0, h: 0 };
  const place = (w, h) => { if (at.x + w > 24) { at.x = 0; at.y += at.h; at.h = 0; } const p = { x: at.x, y: at.y, w, h }; at.x += w; at.h = Math.max(at.h, h); return p; }, target = (sql) => [{ refId: 'A', datasource: source, format: 'table', rawQuery: true, editorMode: 'code', rawSql: sql }], F = (t) => { if (!facts.has(t)) facts.set(t, factOf(ddl, t)); return facts.get(t); };
  const cards = [...board.cards.filter(c => c.kind === 'number'), ...board.cards.filter(c => c.kind !== 'number')], n = cards.filter(c => c.kind === 'number').length, per = Math.max(4, Math.floor(24 / Math.min(Math.max(n, 1), 6)));
  for (const c of cards) {
    const f = F(c.fact), sql = f && cardSql(f, c); if (!sql) continue; const query = forGrafana(sql, f, board), decimals = pickOf(f, c).m.id.startsWith('avg:') ? 1 : 0, base = { id: panels.length + 1, title: c.title || titleOf(f, c), datasource: source };
    if (c.kind === 'number') panels.push({ ...base, type: 'stat', gridPos: place(per, 5), targets: target(query.replace(' AS now,', ' AS "지금",').replace(' AS before,', ' AS "앞 기간",').replace(/,\n {2}COUNT\(\*\) FILTER \([^\n]*\) AS n\n/, '\n')), fieldConfig: { defaults: { unit: 'locale', decimals, color: { mode: 'fixed', fixedColor: 'text' } }, overrides: [] }, options: { reduceOptions: { values: false, calcs: ['lastNotNull'], fields: '' }, colorMode: 'none', graphMode: 'none', textMode: 'value_and_name' } });
    else if (c.kind === 'bar') panels.push({ ...base, type: 'barchart', gridPos: place(12, 9), targets: target(query.replace('SELECT name, value, n FROM y', 'SELECT name, value FROM y')), fieldConfig: { defaults: { unit: 'locale', decimals, color: { mode: 'fixed', fixedColor: COLORS[0] }, ...(c.zero === false ? {} : { min: 0 }) }, overrides: [] }, options: { orientation: 'horizontal', xField: 'name', legend: { showLegend: false }, showValue: 'always' } });
    else panels.push({ ...base, type: 'timeseries', gridPos: place(c.split ? 24 : 12, 9), targets: target(query.replace('SELECT days.d AS day,', "SELECT days.d::timestamp AT TIME ZONE 'Asia/Seoul' AS time,").replace('k.k AS name,', c.split ? 'k.k AS metric,' : '').replace("ORDER BY k.k = '그 밖', name, day", 'ORDER BY time')), ...(c.split ? { transformations: [{ id: 'partitionByValues', options: { fields: ['metric'], keepFields: false, naming: { asLabels: true } } }] } : {}), fieldConfig: { defaults: { unit: 'locale', decimals, custom: { lineWidth: 2, fillOpacity: 0, showPoints: 'auto' }, ...(c.split ? { color: { mode: 'palette-classic' }, displayName: '${__field.labels.metric}' } : { color: { mode: 'fixed', fixedColor: COLORS[0] } }), ...(c.zero === false ? {} : { min: 0 }) }, overrides: [] }, options: { legend: { showLegend: !!c.split, placement: 'bottom' }, tooltip: { mode: 'multi' } } });
  }
  const main = board.cards.map(c => F(c.fact)).find(Boolean);
  if (main) panels.push({ id: panels.length + 1, title: '자료가 들어온 마지막 날', type: 'stat', gridPos: place(24, 3), datasource: source, targets: target(lastSql(main).replace('::date AS last, COUNT(*) AS n', "::date::text AS \"마지막 날\"")), options: { reduceOptions: { values: false, calcs: ['lastNotNull'], fields: '/.*/' }, colorMode: 'none', graphMode: 'none' } });
  return { title, uid: null, tags: ['dativus'], timezone: 'Asia/Seoul', schemaVersion: 41, refresh: '', time: { from: `now-${board.days}d/d`, to: 'now' }, templating: { list: [{ name: 'db', label: '데이터베이스', type: 'datasource', query: 'grafana-postgresql-datasource', current: {} }] }, panels };
}
/** 카드마다의 SQL을 파일 하나로 */
export const toSqlFile = (ddl, board, r) => board.cards.map(c => { const f = factOf(ddl, c.fact), sql = f && cardSql(f, c); return sql ? `-- ${c.title || titleOf(f, c)}\n${fill(sql, r)};\n` : ''; }).filter(Boolean).join('\n');
