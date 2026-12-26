// 사고 실험실: 고른 표를 57일 치로 불려 놓고, 사고를 내 보고, 어떤 검사가 잡는지 본다. 원본 표는 건드리지 않고 lab 스키마의 사본을 쓴다.
import { choices, isInt, isNum, isText, keysOf, readForGym } from './gymErd.js';
import { ADD, NOT_ADD, calls, look, snake, typeIn } from './mart.js';
import { propose, withDay } from './quality.js';

const raw = (x) => x.tok.text, on = (d) => `${d} >= :'day'::date AND ${d} < :'day'::date + 1`;
const KIND = /(?:^|_)(?:method|channel|platform|category|type|kind|city|region|grade|level|status|state|gender|brand|country)$|수단|지역|도시|분류|종류|상태|등급/i;

/** 이 표에서 쓸 칸들 */
function parts(ddl, table, date) {
  const doc = readForGym(ddl), t = doc.tables.find(x => x.name === table), l = t && look(doc, t);
  if (!l?.when) return null;
  const cols = t.columns.map(c => c.col), at = cols.find(c => c.name === date) || l.when, links = keysOf(doc, t).filter(k => k.cols.length === 1 && k.to !== t), linked = new Set(links.map(k => k.cols[0].name)), own = new Set(keysOf(doc, t).filter(k => k.to === t).flatMap(k => k.cols.map(c => c.name)));      // 자기 표를 가리키는 칸은 예시에서 늘 비어 있다
  const kinds = cols.filter(c => !linked.has(c.name) && !c.pk && !isNum(typeIn(doc, c)) && (choices(doc, t, c) || KIND.test(snake(c.name))));
  return { doc, t, l, cols, at, links, T: raw(t), d: raw(at), pk: l.pk, money: l.nums.find(c => ADD.test(snake(c.name)) && !NOT_ADD.test(snake(c.name))) || null, kinds, blank: cols.find(c => !own.has(c.name) && !c.notnull && !c.pk && c !== at && !/^(?:updated|deleted|modified|cancel|return|end|finish|memo|note)/i.test(snake(c.name))) || null };
}

/** 사본을 만든다: 요일마다 다르고 조금씩 흔들리는 하루 120건쯤 */
export function labSetup(ddl, table, date, perDay = 120) {
  const p = parts(ddl, table, date); if (!p) return null;
  const col = (c) => {
    const type = typeIn(p.doc, c), n = raw(c);
    if (c === p.pk && (isInt(type) || isNum(type))) return `(100000 + ROW_NUMBER() OVER (ORDER BY n.qd_, n.qk_))::bigint AS ${n}`;
    if (c === p.at) return `(n.qd_ + n.qs_ * INTERVAL '1 second')::${/^DATE/i.test(type) ? 'date' : 'timestamp'} AS ${n}`;
    if ((c.pk || c.unique || c.uniqueElsewhere) && isText(type)) return `s.${n}::text || '-' || ROW_NUMBER() OVER (ORDER BY n.qd_, n.qk_) AS ${n}`;
    if (c === p.pk && /^UUID/i.test(type)) return `gen_random_uuid() AS ${n}`;
    if (p.kinds.includes(c) && isText(type) && !choices(p.doc, p.t, c)) return `(ARRAY['가', '나', '다', '라'])[1 + (s.qn_ % 4)::int] AS ${n}`;      // 값을 모르는 분류 칸은 네 가지로
    return `s.${n}`;
  };
  return [`CREATE SCHEMA lab`, `SELECT setseed(0.42)`, `CREATE TABLE lab.${p.T} AS
WITH s AS (SELECT o.*, ROW_NUMBER() OVER (ORDER BY o.ctid) AS qn_, COUNT(*) OVER () AS qc_ FROM shown.${p.T} o WHERE o.${p.d} IS NOT NULL),
g AS MATERIALIZED (SELECT x::date AS qd_, ROUND(${perDay} * (ARRAY[1.25, 0.9, 0.85, 0.9, 1, 1.15, 1.35])[EXTRACT(DOW FROM x)::int + 1] * (0.94 + 0.12 * random()))::int AS per FROM GENERATE_SERIES(:'day'::date - 57, :'day'::date, INTERVAL '1 day') x),
n AS MATERIALIZED (SELECT g.qd_, k AS qk_, FLOOR(random() * 86399) AS qs_, 1 + FLOOR(random() * (SELECT MAX(qc_) FROM s))::int AS pick FROM g, GENERATE_SERIES(1, g.per) k)
SELECT ${p.cols.map(col).join(', ')}
FROM n JOIN s ON s.qn_ = n.pick`, `SET LOCAL search_path TO lab, shown, public`];
}

/** 사고들. sql이 없으면 이 표에서는 낼 수 없는 사고 */
export const INCIDENTS = [
  { id: 'missing', title: '어제 것이 통째로 안 들어왔다', cause: '원본 서버가 늦게 열렸거나 접속이 끊겼는데, 작업은 “0줄을 옮기고 성공”으로 끝났어요.', first: '원본에는 그날 것이 있는지 먼저 보세요. 있으면 그날만 다시 돌리면 돼요.', sql: p => `DELETE FROM ${p.T} WHERE ${on(p.d)}` },
  { id: 'half', title: '오후부터 안 들어왔다', cause: '작업이 도는 시각에 원본이 아직 다 안 쌓였거나, 중간에 끊겼어요.', first: '시간대별 건수를 보세요. 어느 시각부터 0이면 늦게 들어온 거예요. 작업 시각을 늦추거나 지난 이틀을 함께 다시 채우세요.', sql: p => (/^DATE/i.test(typeIn(p.doc, p.at)) ? `DELETE FROM ${p.T} WHERE ${on(p.d)} AND random() < 0.55` : `DELETE FROM ${p.T} WHERE ${on(p.d)} AND ${p.d} >= :'day'::date + INTERVAL '11 hours'`) },
  { id: 'twice', title: '같은 것이 두 번 들어왔다', cause: '실패해서 다시 돌았는데, 먼저 넣은 것을 지우지 않고 뒤에 붙였어요.', first: '겹친 번호를 지우고, 저장 방법을 “그날 것을 지우고 다시 넣기”로 바꾸세요.', sql: p => `INSERT INTO ${p.T} SELECT * FROM ${p.T} WHERE ${on(p.d)}` },
  { id: 'unit', title: '금액의 단위가 바뀌었다', cause: '원본이 원 대신 전(1/100원)으로 보내기 시작했어요. 줄 수는 그대로예요.', first: '한 줄을 골라 원본과 견주세요. 언제부터 바뀌었는지 찾아 그날부터 다시 채우세요.', sql: p => p.money && `ALTER TABLE ${p.T} ALTER COLUMN ${raw(p.money)} TYPE NUMERIC; UPDATE ${p.T} SET ${raw(p.money)} = ${raw(p.money)} * 100 WHERE ${on(p.d)}` },
  { id: 'blank', title: '칸 하나가 비기 시작했다', cause: '앱이 새 판으로 바뀌면서 그 값을 다른 이름으로 보내기 시작했어요.', first: '비기 시작한 시각과 앱을 배포한 시각을 견주세요. 원본에 새 이름으로 들어와 있을 때가 많아요.', sql: p => p.blank && `UPDATE ${p.T} SET ${raw(p.blank)} = NULL WHERE ${on(p.d)} AND random() < 0.7` },
  { id: 'newvalue', title: '모르는 상태가 생겼다', cause: '서비스에 새 상태가 생겼는데 알려 주지 않았어요. 그 값을 모르는 보고서에서는 빠져요.', first: '서비스 담당자에게 무슨 뜻인지 묻고, 어디에 세어야 할지 정하세요. 짐작으로 넣지 마세요.', sql: p => p.kinds[0] && `ALTER TABLE ${p.T} ALTER COLUMN ${raw(p.kinds[0])} TYPE TEXT; UPDATE ${p.T} SET ${raw(p.kinds[0])} = 'PENDING_V2' WHERE ${on(p.d)} AND random() < 0.15` },
  { id: 'segment', title: '한 종류만 끊겼다', cause: '여러 곳에서 모으는데 한 곳의 연결만 끊겼어요. 전체로 보면 조금 줄어든 것처럼 보여요.', first: '“원인 찾기”로 어느 쪽이 줄었는지 보세요. 끊긴 곳만 다시 가져오면 돼요.', sql: p => p.kinds[0] && `DELETE FROM ${p.T} WHERE ${on(p.d)} AND ${raw(p.kinds[0])}::text = (SELECT ${raw(p.kinds[0])}::text FROM ${p.T} GROUP BY 1 HAVING COUNT(*) < (SELECT COUNT(*) * 0.8 FROM ${p.T}) ORDER BY COUNT(*) DESC LIMIT 1)` },
  { id: 'shift', title: '시각이 아홉 시간 밀렸다', cause: '한국 시각으로 바꾸는 일을 두 번 했어요. 저녁 기록이 다음 날로 넘어가요.', first: '원본의 한 줄과 시각을 견주세요. 시간대는 한 곳에서만 바꾸세요.', sql: p => (/^DATE/i.test(typeIn(p.doc, p.at)) ? null : `UPDATE ${p.T} SET ${p.d} = ${p.d} + INTERVAL '9 hours' WHERE ${on(p.d)}`) },
  { id: 'negative', title: '금액이 뒤집혔다', cause: '환불을 음수로 넣기 시작했거나, 빼는 차례가 바뀌었어요.', first: '음수인 줄이 모두 환불인지 보세요. 환불이라면 다른 칸이나 다른 표로 나누세요.', sql: p => p.money && `UPDATE ${p.T} SET ${raw(p.money)} = -1 * ${raw(p.money)} WHERE ${on(p.d)} AND random() < 0.25 AND ${raw(p.money)} > 0` },
  { id: 'renamed', title: '원본이 칸 이름을 바꿨다', cause: '서비스를 고치면서 이름을 정리했는데, 데이터를 쓰는 쪽에는 알리지 않았어요.', first: '새 이름과 짝을 맞추고, 작업의 칸 이름을 바꾸세요. 칸을 없애거나 바꿀 때 미리 알려 달라고 원본 담당자와 약속해 두세요.', sql: p => { const c = p.blank || p.kinds[0]; return c && `ALTER TABLE ${p.T} RENAME COLUMN ${raw(c)} TO ${raw(c).replace(/^"?(.*?)"?$/, '"$1_new"')}`; } },
  { id: 'gap', title: '나흘 전이 비어 있다', cause: '그날 작업이 실패했는데 아무도 몰랐고, 다음 날부터는 잘 돌았어요.', first: '그날만 다시 채우세요. 오늘 것만 보는 검사로는 찾을 수 없어요.', sql: p => `DELETE FROM ${p.T} WHERE ${p.d} >= :'day'::date - 4 AND ${p.d} < :'day'::date - 3` },
];
export const incidentsFor = (ddl, table, date) => { const p = parts(ddl, table, date); return p ? INCIDENTS.map(i => ({ ...i, sql: i.sql(p) })).filter(i => i.sql) : []; };

/** 검사들을 며칠 치 돌릴 차례. days: [날] → steps (tryMany에 넣는다). 결과는 날 × 검사 순 */
export const labSteps = (setup, incident, checks, days, day, hard) => [...setup.map(s => withDay(s, day)), ...(incident ? [withDay(incident.sql, day)] : []), ...days.flatMap(d => checks.map(c => ({ ask: withDay(c.sql, d, `${new Date(Date.parse(day) + 86400000).toISOString().slice(0, 10)} 06:00`), soft: !hard })))];
export const lastDays = (day, n) => Array.from({ length: n }, (_, i) => new Date(Date.parse(day) - (n - 1 - i) * 86400000).toISOString().slice(0, 10));

/** 어디서 줄었나(늘었나): 나눠 볼 수 있는 칸마다 오늘과 평소를 견주어, 전체의 변화보다 더 크게 바뀐 것부터. metric: '' 이면 건수 */
export function whereSql(ddl, table, date = '', metric = '') {
  const p = parts(ddl, table, date); if (!p) return null;
  const m = p.cols.find(c => c.name === metric), v = m ? `f.${raw(m)}` : '1', list = p.kinds.map(c => [c.name, `f.${raw(c)}::text`, '']);
  p.links.forEach((k, i) => { for (const c of k.to.columns.map(x => x.col)) if (list.length < 9 && !c.pk && !isNum(typeIn(p.doc, c)) && (choices(p.doc, k.to, c) || KIND.test(snake(c.name)))) list.push([`${calls(k.to)}의 ${c.name}`, `p${i}.${raw(c)}::text`, `LEFT JOIN ${raw(k.to)} p${i} ON p${i}.${raw(k.refs[0])} = f.${raw(k.cols[0])}`]); });
  if (!/^DATE/i.test(typeIn(p.doc, p.at))) list.push(['시간대', `LPAD((EXTRACT(HOUR FROM f.${p.d})::int / 3 * 3)::text, 2, '0') || '시부터 3시간'`, '']);
  if (!list.length) return null;
  const joins = [...new Set(list.map(x => x[2]).filter(Boolean))].join('\n  ');
  return `WITH f AS (  -- 그날과, 지난 4주의 같은 요일
  SELECT f.${p.d}::date AS d, ${v} AS v, v.dim, COALESCE(v.val, '(빈 값)') AS val
  FROM ${p.T} f
  ${joins}
  CROSS JOIN LATERAL (VALUES ${list.map(([n, x]) => `('${n.replaceAll("'", '')}', ${x})`).join(', ')}) v(dim, val)
  WHERE f.${p.d} >= :'day'::date - 28 AND f.${p.d} < :'day'::date + 1 AND EXTRACT(DOW FROM f.${p.d}) = EXTRACT(DOW FROM :'day'::date)
), x AS (
  SELECT dim, val, COALESCE(SUM(v) FILTER (WHERE d = :'day'::date), 0)::numeric AS today, COALESCE(SUM(v) FILTER (WHERE d < :'day'::date), 0)::numeric / 4 AS usual FROM f GROUP BY dim, val
), t AS (
  SELECT *, SUM(today) OVER (PARTITION BY dim) AS all_now, SUM(usual) OVER (PARTITION BY dim) AS all_was FROM x
)
SELECT dim AS "나눠 본 것", val AS "값", ROUND(today) AS "오늘", ROUND(usual) AS "평소", ROUND(today - usual) AS "차이", ROUND(100 * usual / all_was) AS "원래 몫 %",
  ROUND(100 * (today - usual) / NULLIF(all_now - all_was, 0)) AS "전체 변화의 몇 %"
FROM t
WHERE all_was > 0
ORDER BY ABS(today - usual * all_now / all_was) DESC, usual DESC
LIMIT 12`;
}
/** 원인 찾기 결과를 한마디로. 원래 큰 쪽은 두루 줄어도 많이 준 것처럼 보이므로 원래 몫과 견준다 */
export function tellWhere(rows) {
  if (!rows.length) return '견줄 기록이 없어요.';
  const [dim, val, now, was, diff, share, part] = rows[0], p = Number(part), total = p ? Number(diff) / p * 100 : 0;
  if (Math.abs(total) < 0.1 * Math.abs(Number(was)) && Math.abs(Number(diff)) < 0.3 * Number(was)) return '평소와 크게 다른 곳이 없어요.';
  return p >= 60 && p >= Number(share) + 0.4 * (100 - Number(share)) && Number(was) > 0 && Math.abs(Number(diff)) >= 0.4 * Number(was) ? `${total < 0 ? '줄어든' : '늘어난'} 것의 ${Math.min(p, 100)}%가 ${dim} “${val}”에서 나왔어요 (평소 ${Number(was).toLocaleString()} → 오늘 ${Number(now).toLocaleString()}). 여기부터 보세요.` : '한 곳에 몰려 있지 않고 두루 바뀌었어요. 특정한 곳보다 작업 전체(늦게 돌았나, 두 번 돌았나)를 먼저 의심하세요.';
}
export { propose };
