// 데이터 지킴이: 표를 보고 필요한 검사를 고르고, 검사 SQL을 만든다 (순수 함수, 모델 없음).
// 검사 SQL은 모두 한 줄을 돌려준다: value(잰 값), ok(괜찮은가), said(사람이 읽을 말). :'day'에 처리한 날, :'now'에 검사하는 때가 들어간다.
import { choices, isNum, isTime, keysOf, readForGym } from './gymErd.js';
import { ADD, NOT_ADD, calls, look, snake, typeIn } from './mart.js';

const bare = (n) => (n[0] === '"' ? n.slice(1, -1).replaceAll('""', '"') : n.toLowerCase()), raw = (x) => x.tok.text, KIND = /^(?:.*_)?(?:status|state|category|type|kind|method|channel|platform|grade|level|city|region|gender|country|brand|상태|분류|종류|지역|도시|등급|수단)$/i, DAY = ":'day'::date";
export const WHY = {
  fresh: ['데이터가 들어왔나', '가장 흔한 사고예요. 작업은 성공했다고 나오는데 원본이 비어 있던 날이 많아요.'], volume: ['줄 수가 평소와 비슷한가', '절반만 들어오거나 두 번 들어온 것을 찾아요. 오류가 나지 않아서 이 검사가 없으면 며칠 뒤에야 알아요.'],
  sum: ['합계가 평소와 비슷한가', '줄 수는 맞는데 금액이 이상한 것을 찾아요. 단위가 원에서 전으로 바뀌면 100배가 돼요.'], unique: ['같은 것이 두 번 들어오지 않았나', '작업이 다시 돌면서 겹쳐 쌓이면 매출이 두 배가 돼요.'],
  blank: ['빈 값이 갑자기 늘지 않았나', '앱이나 API가 바뀌면 칸 하나가 통째로 비기 시작해요. 줄 수는 그대로라 눈에 안 띄어요.'], values: ['모르는 값이 나타나지 않았나', '새 상태가 생기면 “결제됨만” 세던 보고서에서 말없이 빠져요.'],
  share: ['한쪽으로 쏠리거나 사라지지 않았나', '전체는 비슷한데 한 지점이나 한 결제 수단만 끊긴 것을 찾아요.'], negative: ['음수가 없나', '환불이 같은 칸에 섞이거나 계산이 뒤집힌 것을 찾아요.'], future: ['앞날의 기록이 없나', '시간대를 두 번 더하면 아홉 시간 뒤로 밀려요. 날짜별 매출이 하루씩 어긋나요.'], orphan: ['짝이 없는 번호가 없나', '없는 회원의 주문은 회원과 이을 때 사라져서 합계가 줄어요.'], schema: ['표의 모양이 그대로인가', '원본이 칸 이름을 바꾸거나 숫자를 글자로 바꾸면 뒤의 작업이 엉뚱한 곳에서 멈춰요. 모양이 바뀐 것부터 알면 바로 찾아요.'], gap: ['지난 2주에 빠진 날이 없나', '하루를 건너뛴 것은 오늘만 봐서는 모르고, 월말 합계에서야 드러나요.'],
};

/** 얼마나 벗어나면 울릴까: [적어도 이만큼, 평소 흔들림의 몇 배, 비율은 적어도 이만큼(%p), 비율은 몇 배] */
export const BANDS = { narrow: ['0.1', '3', '0.05', '4'], normal: ['0.2', '3.9', '0.1', '5'], wide: ['0.4', '6', '0.2', '8'] };
/** 날마다의 값이 평소(같은 요일의 가운데 값)에서 얼마나 벗어났나. 평소 들쭉날쭉한 만큼은 봐준다 */
const usual = (t, d, what, unit, [least, times]) => `WITH days AS (
  SELECT g::date AS d FROM GENERATE_SERIES(${DAY} - 56, ${DAY}, INTERVAL '1 day') g
), seen AS (
  SELECT ${d}::date AS d, ${what} AS v FROM ${t} WHERE ${d} >= ${DAY} - 56 AND ${d} < ${DAY} + 1 GROUP BY 1
), m AS (
  SELECT days.d, EXTRACT(DOW FROM days.d) AS dow, COALESCE(seen.v, 0)::numeric AS v FROM days LEFT JOIN seen USING (d)
), w AS (  -- 요일마다 평소의 값
  SELECT dow, PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY v)::numeric AS med, COUNT(*) AS weeks FROM m WHERE d < ${DAY} AND v <> 0 GROUP BY dow
), r AS (  -- 그날은 평소의 몇 배였나
  SELECT m.d, m.v / w.med AS r FROM m JOIN w USING (dow) WHERE m.d < ${DAY} AND m.v <> 0 AND w.med <> 0
), l AS (  -- 요즘은 예전보다 늘었나 줄었나
  SELECT PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY r)::numeric AS level FROM r WHERE d >= ${DAY} - 14
), e AS (  -- 늘거나 주는 흐름은 빼고 (앞뒤 한 주의 평균으로 나눈다)
  SELECT d, r / AVG(r) OVER (ORDER BY d ROWS BETWEEN 7 PRECEDING AND 7 FOLLOWING) - 1 AS off FROM r
), q AS (
  SELECT 1.4826 * PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY ABS(off))::numeric AS mad FROM e
), s AS (  -- 평소에 얼마나 들쭉날쭉한가 (지난 사고처럼 튄 날은 빼고)
  SELECT SQRT(AVG(off * off) FILTER (WHERE ABS(off) <= GREATEST(0.05, 3 * mad))) AS wobble, COUNT(*) AS n FROM e CROSS JOIN q
), x AS (
  SELECT m.v, w.med * l.level AS med, s.n, COALESCE(w.weeks, 0) AS weeks, (SELECT CEIL((${DAY} - MIN(d)) / 7.0) FROM m WHERE v <> 0) AS all_weeks,
    CASE WHEN s.n < 14 THEN 2 ELSE 1 END * GREATEST(${least}, ${times} * COALESCE(s.wobble, 0)) AS tol  -- 한 주에 한두 번뿐인 표는 두 배로 봐준다
  FROM m LEFT JOIN w USING (dow) CROSS JOIN l CROSS JOIN s WHERE m.d = ${DAY}
)
SELECT ROUND(v, 2) AS value,
  CASE WHEN v = 0 AND weeks * 2 < all_weeks THEN true WHEN n < 14 AND weeks < 5 THEN true WHEN med IS NULL THEN true ELSE v / med BETWEEN GREATEST(1 - tol, 0.1) AND 1 + tol END AS ok,
  CASE WHEN v = 0 AND weeks * 2 < all_weeks THEN '이 요일에는 원래 거의 없어요' WHEN n < 14 AND weeks < 5 THEN '지난 기록이 적어서 아직 견줄 수 없어요' WHEN med IS NULL THEN '원래 없던 요일인데 ' || ROUND(v) || '${unit} 들어왔어요'
    ELSE '평소 ' || ROUND(med) || '${unit}, 오늘 ' || ROUND(v) || '${unit} (' || ROUND(100 * v / med) || '%). 괜찮은 폭 ' || ROUND(100 * GREATEST(1 - tol, 0.1)) || '~' || ROUND(100 * (1 + tol)) || '%' END AS said
FROM x`;
const on = (d) => `${d} >= ${DAY} AND ${d} < ${DAY} + 1`, before = (d) => `${d} >= ${DAY} - 28 AND ${d} < ${DAY}`;

const SQL = {
  fresh: ({ t, d }) => `WITH days AS (
  SELECT DISTINCT ${d}::date AS d FROM ${t} WHERE ${d} >= ${DAY} - 100 AND ${d} < ${DAY} + 1
), g AS (  -- 원래 며칠 만에 한 번 들어오나
  SELECT d, d - LAG(d) OVER (ORDER BY d) AS gap FROM days WHERE d < ${DAY}
), x AS (
  SELECT (SELECT MAX(d) FROM days) AS last, COALESCE((SELECT MAX(gap) FROM g), 32) AS longest,
    (SELECT COUNT(*) FROM g WHERE EXTRACT(DOW FROM d) = EXTRACT(DOW FROM ${DAY}) AND d >= ${DAY} - 56) AS weeks,
    (SELECT LEAST(CEIL((${DAY} - MIN(d)) / 7.0), 8) FROM g) AS all_weeks
)
SELECT ${DAY} - last AS value,
  COALESCE(last = ${DAY} OR (${DAY} - last < longest AND weeks * 2 < all_weeks), false) AS ok,
  CASE WHEN last IS NULL THEN '최근 100일에 한 줄도 없어요' WHEN last = ${DAY} THEN '그날 것이 들어왔어요'
    WHEN ${DAY} - last < longest AND weeks * 2 < all_weeks THEN '원래 없는 날이에요. 가장 새것은 ' || last
    ELSE '가장 새것이 ' || last || ' (' || ${DAY} - last || '일 늦음)' END AS said
FROM x`,
  schema: ({ t, want }) => `WITH want(name, kind) AS (
  VALUES ${want.map(([n, k]) => `('${n.replaceAll("'", "''")}', '${k}')`).join(', ')}
), have AS (
  SELECT a.attname::text AS name, CASE WHEN y.typcategory IN ('N', 'D') THEN y.typcategory::text ELSE '' END AS kind
  FROM pg_attribute a JOIN pg_type y ON y.oid = a.atttypid WHERE a.attrelid = TO_REGCLASS('${t.replaceAll("'", "''")}') AND a.attnum > 0 AND NOT a.attisdropped
), x AS (
  SELECT (SELECT STRING_AGG(name, ', ' ORDER BY name) FROM want WHERE name NOT IN (SELECT name FROM have)) AS gone,
    (SELECT STRING_AGG(name, ', ' ORDER BY name) FROM have WHERE name NOT IN (SELECT name FROM want)) AS fresh,
    (SELECT STRING_AGG(w.name, ', ' ORDER BY w.name) FROM want w JOIN have h USING (name) WHERE w.kind <> '' AND h.kind <> w.kind) AS turned,
    (SELECT COUNT(*) FROM have) AS n
)
SELECT n AS value, gone IS NULL AND turned IS NULL AS ok,
  CONCAT_WS('. ', '사라진 칸: ' || gone, '종류가 바뀐 칸: ' || turned, '새로 생긴 칸: ' || fresh, CASE WHEN COALESCE(gone, turned, fresh) IS NULL THEN '칸 ' || n || '개 그대로예요' END) AS said
FROM x`,
  volume: ({ t, d, b }) => usual(t, d, 'COUNT(*)', '줄', b), sum: ({ t, d, c, b }) => usual(t, d, `SUM(${c})`, '', b),
  unique: ({ t, d, c }) => `SELECT COUNT(*) - COUNT(DISTINCT (${c})) AS value, COUNT(*) = COUNT(DISTINCT (${c})) AS ok,\n  CASE WHEN COUNT(*) = COUNT(DISTINCT (${c})) THEN '겹친 것이 없어요' ELSE '겹친 줄이 ' || COUNT(*) - COUNT(DISTINCT (${c})) || '개 있어요' END AS said\nFROM ${t} WHERE ${d} >= ${DAY} - 1 AND ${d} < ${DAY} + 1 AND (${c}) IS NOT NULL`,
  blank: ({ t, d, c, b }) => `WITH x AS (\n  SELECT COUNT(*) FILTER (WHERE ${on(d)}) AS n, AVG((${c} IS NULL)::int) FILTER (WHERE ${on(d)}) AS now, COALESCE(AVG((${c} IS NULL)::int) FILTER (WHERE ${before(d)}), 0) AS was\n  FROM ${t} WHERE ${d} >= ${DAY} - 28 AND ${d} < ${DAY} + 1\n)\nSELECT ROUND(100 * now, 1) AS value, n < 10 OR now <= was + GREATEST(${b[2]}, ${b[3] - 1} * SQRT(was * (1 - was) / n)) AS ok, '빈 값 ' || ROUND(100 * COALESCE(now, 0)) || '% (평소 ' || ROUND(100 * was) || '%)' AS said\nFROM x`,
  values: ({ t, d, c, set }) => `SELECT COUNT(*) AS value, COUNT(*) = 0 AS ok, COALESCE('처음 보는 값: ' || STRING_AGG(DISTINCT LEFT(${c}::text, 30), ', '), '아는 값만 있어요') AS said\nFROM ${t} WHERE ${on(d)} AND ${c} IS NOT NULL\n  AND ${set ? `${c}::text NOT IN (${set.map(v => `'${String(v).replaceAll("'", "''")}'`).join(', ')})` : `${c}::text NOT IN (SELECT p.${c}::text FROM ${t} p WHERE p.${d} >= ${DAY} - 28 AND p.${d} < ${DAY} AND p.${c} IS NOT NULL)\n  AND EXISTS (SELECT 1 FROM ${t} p WHERE p.${d} >= ${DAY} - 28 AND p.${d} < ${DAY} - 14)`}`,
  share: ({ t, d, c, b }) => `WITH x AS (\n  SELECT COALESCE(${c}::text, '(빈 값)') AS k, COUNT(*) FILTER (WHERE ${on(d)}) AS a, COUNT(*) FILTER (WHERE ${before(d)}) AS b FROM ${t} WHERE ${d} >= ${DAY} - 28 AND ${d} < ${DAY} + 1 GROUP BY 1\n), y AS (\n  SELECT k, a::numeric / NULLIF(SUM(a) OVER (), 0) AS now, b::numeric / NULLIF(SUM(b) OVER (), 0) AS was, SUM(a) OVER () AS n FROM x\n), z AS (  -- 우연히 흔들리는 폭의 ${b[3]}배, 적어도 ${b[2] * 100}%p\n  SELECT *, ABS(now - was) AS moved, GREATEST(${b[2]}, ${b[3]} * SQRT(was * (1 - was) / n)) AS tol, now = 0 AND was * n >= 12 AS gone FROM y WHERE n >= 30 AND was IS NOT NULL\n)\nSELECT COALESCE(ROUND(100 * MAX(moved), 1), 0) AS value, COALESCE(BOOL_AND(moved <= tol AND NOT gone), true) AS ok,\n  COALESCE((SELECT k || ' ' || ROUND(100 * was) || '% → ' || ROUND(100 * now) || '%' FROM z ORDER BY gone DESC, moved / tol DESC LIMIT 1), '견줄 만큼 많지 않아요') AS said\nFROM z`,
  negative: ({ t, d, c }) => `SELECT COUNT(*) AS value, COUNT(*) = 0 AS ok, CASE WHEN COUNT(*) = 0 THEN '음수가 없어요' ELSE '음수가 ' || COUNT(*) || '줄 있어요. 가장 작은 값 ' || MIN(${c}) END AS said\nFROM ${t} WHERE ${on(d)} AND ${c} < 0`,
  future: ({ t, d }) => `SELECT COUNT(*) AS value, COUNT(*) = 0 AS ok, CASE WHEN COUNT(*) = 0 THEN '앞날의 기록이 없어요' ELSE '검사하는 때보다 뒤의 기록이 ' || COUNT(*) || '줄 있어요' END AS said\nFROM ${t} WHERE ${d} > :'now'::timestamp`,
  orphan: ({ t, d, c, p, pk }) => `SELECT COUNT(*) AS value, COUNT(*) = 0 AS ok, CASE WHEN COUNT(*) = 0 THEN '모두 짝이 있어요' ELSE '${p}에 없는 번호가 ' || COUNT(*) || '줄 있어요' END AS said\nFROM ${t} WHERE ${on(d)} AND ${c} IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ${p} p WHERE p.${pk} = ${t}.${c})`,
  gap: ({ t, d }) => `WITH days AS (\n  SELECT g::date AS d FROM GENERATE_SERIES(${DAY} - 14, ${DAY} - 1, INTERVAL '1 day') g\n), had AS (\n  SELECT DISTINCT ${d}::date AS d FROM ${t} WHERE ${d} >= ${DAY} - 42 AND ${d} < ${DAY}\n), miss AS (  -- 다른 주의 같은 요일에는 두 번 넘게 있었는데 그날만 없는 것\n  SELECT days.d FROM days WHERE days.d NOT IN (SELECT d FROM had) AND (SELECT COUNT(*) FROM had h WHERE EXTRACT(DOW FROM h.d) = EXTRACT(DOW FROM days.d)) >= 3\n)\nSELECT COUNT(*) AS value, COUNT(*) = 0 AS ok, COALESCE('빠진 날: ' || STRING_AGG(d::text, ', ' ORDER BY d), '빠진 날이 없어요') AS said\nFROM miss`,
};

/** 틀린 줄을 직접 보는 SQL. 줄 하나를 짚을 수 있는 검사에만 있다 */
const ROWS = {
  unique: ({ t, d, c }) => `SELECT * FROM ${t}\nWHERE ${d} >= ${DAY} - 1 AND ${d} < ${DAY} + 1\n  AND (${c}) IN (SELECT ${c} FROM ${t} WHERE ${d} >= ${DAY} - 1 AND ${d} < ${DAY} + 1 GROUP BY ${c} HAVING COUNT(*) > 1)\nORDER BY ${c} LIMIT 20`,
  blank: ({ t, d, c }) => `SELECT * FROM ${t} WHERE ${on(d)} AND ${c} IS NULL ORDER BY ${d} LIMIT 20`, negative: ({ t, d, c }) => `SELECT * FROM ${t} WHERE ${on(d)} AND ${c} < 0 ORDER BY ${c} LIMIT 20`, future: ({ t, d }) => `SELECT * FROM ${t} WHERE ${d} > :'now'::timestamp ORDER BY ${d} DESC LIMIT 20`,
  values: (x) => SQL.values(x).replace(/^SELECT[\s\S]*?\nFROM/, 'SELECT *\nFROM') + `\nORDER BY ${x.d} LIMIT 20`, orphan: (x) => SQL.orphan(x).replace(/^SELECT[\s\S]*?\nFROM/, 'SELECT *\nFROM') + `\nORDER BY ${x.d} LIMIT 20`,
};
/** 여러 칸을 묶어서 겹치지 않나 (자동 번호는 다시 넣을 때마다 새로 생겨서, 겹쳐도 번호는 다르다) */
export const together = (t, d, cols) => ({ sql: SQL.unique({ t, d, c: cols.join(', ') }).replaceAll(`COUNT(DISTINCT (${cols.join(', ')}))`, `COUNT(DISTINCT ROW(${cols.join(', ')}))`).replace(`(${cols.join(', ')}) IS NOT NULL`, cols.map(c => `${c} IS NOT NULL`).join(' AND ')), rows: ROWS.unique({ t, d, c: cols.join(', ') }) });

/** 검사할 수 있는 표들: 날짜가 있는 것. 기록이 쌓이는 표부터 */
export function tablesOf(ddl) {
  const doc = readForGym(ddl);
  return doc.tables.map(t => [t, look(doc, t)]).filter(([, l]) => l.when).map(([t, l]) => ({ table: t.name, says: calls(t), date: l.when.name, score: 3 * Math.min(l.ups.length, 3) + 4 * l.nums.some(c => ADD.test(snake(c.name))) + (/order|sale|payment|fact_|주문|결제|매출/i.test(t.name) ? 4 : 0) - (/log|history|기록/i.test(t.name) ? 2 : 0) })).sort((a, b) => b.score - a.score || a.table.localeCompare(b.table));
}

/** 표 하나에 필요한 검사: [{id, kind, column, level, on, title, why, sql, stop}]. on: 처음부터 켜 둘까 */
export function propose(ddl, table, date = '', bands = {}) {
  const doc = readForGym(ddl), t = doc.tables.find(x => x.name === table), l = t && look(doc, t);
  if (!l?.when) return [];
  const at = t.columns.map(c => c.col).find(c => c.name === date && isTime(typeIn(doc, c))) || l.when, T = raw(t), d = raw(at), out = [], cols = t.columns.map(c => c.col), links = new Map(keysOf(doc, t).filter(k => k.cols.length === 1 && k.to !== t).map(k => [k.cols[0].name, k]));
  const made = (kind, id, x) => { const band = ['volume', 'sum', 'blank', 'share'].includes(kind) ? (BANDS[bands[id]] ? bands[id] : 'normal') : undefined, y = { ...x, b: BANDS[band] }; return { sql: SQL[kind](y), ...(band ? { band } : {}), ...(ROWS[kind] ? { rows: ROWS[kind](y) } : {}) }; };
  const add = (kind, level, c, more = {}, use = true) => out.push({ id: `${kind}${c ? `:${c.name}` : ''}`, kind, column: c?.name || '', level, stop: level === '위험', on: use, title: c ? `${c.name}: ${WHY[kind][0]}` : WHY[kind][0], why: WHY[kind][1], ...made(kind, `${kind}${c ? `:${c.name}` : ''}`, { t: T, d, c: c && raw(c), ...more }) });
  add('fresh', '위험'); add('volume', '위험');
  if (l.pk) add('unique', '위험', l.pk);
  const money = l.nums.filter(c => ADD.test(snake(c.name)) && !NOT_ADD.test(snake(c.name))).slice(0, 3); money.forEach((c, i) => add('sum', '주의', c, {}, i < 2));
  const kinds = cols.filter(c => !links.has(c.name) && !isNum(typeIn(doc, c)) && (choices(doc, t, c) || KIND.test(snake(c.name)))).slice(0, 4);
  for (const c of kinds) { const set = choices(doc, t, c), told = set?.length && /CHECK|ENUM|[,/|]/i.test(`${typeIn(doc, c)} ${c.note || ''} ${t.items.map(i => (i.toks ? doc.sql.slice(i.toks[0].s, i.toks.at(-1).e) : '')).join(' ')}`) && (c.note || /ENUM/i.test(typeIn(doc, c)) || t.items.some(i => /CHECK/i.test(doc.sql.slice(i.s, i.e)) && doc.sql.slice(i.s, i.e).includes(c.name))); add('values', '주의', c, { set: told ? set : null }); }
  kinds.slice(0, 2).forEach(c => add('share', '주의', c));
  const nullable = cols.filter(c => !c.notnull && !c.pk && c !== at && !/^(?:updated|deleted|modified|cancel|return|end|finish|memo|note)/i.test(snake(c.name))); nullable.slice(0, 4).forEach((c, i) => add('blank', '주의', c, {}, i < 3));
  money.forEach((c, i) => add('negative', '주의', c, {}, i < 1));
  add('schema', '주의', null, { want: cols.map(c => [bare(raw(c)), isNum(typeIn(doc, c)) ? 'N' : isTime(typeIn(doc, c)) ? 'D' : '']) });
  add('future', '주의'); add('gap', '주의');
  [...links].slice(0, 3).forEach(([, k]) => add('orphan', '주의', k.cols[0], { p: raw(k.to), pk: raw(k.refs[0]) }, false));      // DB가 외래 키로 막고 있으면 없어도 된다
  return out;
}
/** now: 검사하는 때. 안 적으면 다음 날 아침 6시 */
export const withDay = (sql, day, now = `${new Date(Date.parse(day) + 86400000).toISOString().slice(0, 10)} 06:00`) => sql.replaceAll(":'day'", `'${day}'`).replaceAll(":'now'", `'${now}'`);
