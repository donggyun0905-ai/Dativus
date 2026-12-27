// 대시보드 SQL을 ClickHouse 말투로 (순수 함수). 표 이름과 칸 이름은 ERD 그대로라고 본다
/** final: 새것만 남기는 표(ReplacingMergeTree)를 합쳐진 모습으로 읽는다 */
export function toClickSql(sql, final = true) {
  const f = final ? ' FINAL' : '';
  return `${sql
    .replace(/GENERATE_SERIES\(DATE_TRUNC\('(\w+)', (.+?)\), (.+?) - INTERVAL '1 second', INTERVAL '1 \w+'\)::date AS d/, (_, g, a, b) => { const from = `toDate(date_trunc('${g}', ${a}))`, add = { day: 'addDays', week: 'addWeeks', month: 'addMonths' }[g]; return `arrayJoin(arrayMap(i -> ${add}(${from}, i), range(toUInt32(dateDiff('${g}', ${from}, toDate(${b} - INTERVAL 1 SECOND))) + 1))) AS d`; })
    .replace(/^(\s*)?FROM ((?:"[^"]+"|[\w$]+)) f$/gm, (_, s, t) => `${s || ''}FROM ${t} AS f${f}`).replace(/ FROM ((?:"[^"]+"|[\w$]+)) f(?=\n| )/g, (_, t) => ` FROM ${t} AS f${f}`).replace(/LEFT JOIN ((?:"[^"]+"|[\w$]+)) (j\d+) ON/g, (_, t, a) => `LEFT JOIN ${t} AS ${a}${f} ON`)
    .replaceAll('::text', '::Nullable(String)').replace(/DATE_TRUNC\('(\w+)', ([^()]+(?:\([^()]*\)[^()]*)*)\)::date/g, (_, g, x) => `toDate(date_trunc('${g}', ${x}))`).replaceAll('::timestamp', '::DateTime')
    .replaceAll('COUNT(*) FILTER', 'COUNT() FILTER').replace(/BOOL_OR\(/g, 'max(').replace(/INTERVAL '(\d+) (second|weeks|months)'/g, (_, n, u) => `INTERVAL ${n} ${u.replace(/s$/, '').toUpperCase()}`).replace(/COALESCE\(x\.v, 0\)/g, 'ifNull(x.v, 0)').replace(/::int\b/g, '::Int32')}\nSETTINGS join_use_nulls = 1`;
}
