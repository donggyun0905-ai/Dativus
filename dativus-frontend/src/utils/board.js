// 대시보드: ERD에서 숫자와 나눠 볼 것을 찾고, 카드마다 SQL을 만든다 (순수 함수, 모델 없음)
// 모든 카드는 원본 줄에서 바로 센다. 요약한 것을 다시 요약하지 않으므로 평균의 평균 같은 일이 생기지 않는다.
import { choices, isNum, isText, isTime, readForGym } from './gymErd.js';
import { ADD, NOT_ADD, calls, look, snake, typeIn } from './mart.js';

const raw = (x) => x.tok.text, q = (v) => `'${String(v).replaceAll("'", "''")}'`, note = (c) => (c.note || '').split(/[:(,.]/)[0].trim().slice(0, 20);
const PEOPLE = /user|member|customer|client|patient|student|guest|회원|고객|학생|환자/i, PRIVATE = /e?mail|phone|mobile|tel$|address|birth|password|token|secret|ssn|이메일|전화|주소|생일|비밀번호|주민/i, KIND = /(?:^|_)(?:method|channel|platform|category|type|kind|city|region|grade|level|status|state|gender|brand|country)$|수단|지역|도시|분류|종류|상태|등급/i, GONE = /cancel|refund|fail|reject|void|delete|취소|환불|실패|반려/i;
const HUMAN = /user|member|customer|client|buyer|seller|guest|visitor|subscriber|account|contact|people|person|employee|staff|worker|manager|driver|student|teacher|tutor|instructor|professor|doctor|nurse|patient|author|writer|artist|player|candidate|applicant|tenant|owner|holder|profile|회원|고객|손님|구매자|판매자|이용자|사용자|직원|사원|담당자|기사|학생|수강생|강사|교사|선생|교수|의사|환자|작가|저자|선수|지원자|세입자|가입자|사람/i;      // 사람의 이름은 나눠 볼 것에 넣지 않는다
const KO = { city: '도시', region: '지역', country: '나라', category: '분류', type: '종류', kind: '종류', status: '상태', state: '상태', method: '수단', channel: '경로', platform: '플랫폼', grade: '등급', level: '단계', gender: '성별', brand: '브랜드', name: '이름', title: '이름', rating: '별점', score: '점수', quantity: '수량', qty: '수량', amount: '금액', price: '가격', total: '총액', fee: '요금', cost: '비용', salary: '급여', discount: '할인' };
export const GRAINS = { day: '날마다', week: '주마다', month: '달마다' }, KINDS = { number: '숫자', line: '선', bar: '막대', cohort: '다시 온 비율표', funnel: '단계별 전환' }, NEW_BOARD = { days: 28, today: false, only: null, cards: [] };

/** 표 하나에서 셀 수 있는 것 → {table, says, when, measures: [{id, says, unit, add}], dims: [{id, says, set}]} 날짜가 없으면 null */
export function factOf(ddl, table) {
  const doc = readForGym(ddl), t = doc.tables.find(x => x.name === table); if (!t) return null;
  const l = look(doc, t), joins = new Map(), cols = t.columns.map(c => c.col), say = (c) => (/[가-힣]/.test(note(c)) ? note(c) : KO[snake(c.name).split('_').at(-1)] || note(c) || c.name);
  const via = (from, key, path) => { const id = `${path}${key.cols[0].name}`; if (!joins.has(id)) joins.set(id, { a: `j${joins.size + 1}`, up: from, key, t: key.to }); return joins.get(id); };
  const ups = l.ups.filter((u, i, all) => all.findIndex(x => x.cols[0] === u.cols[0]) === i).slice(0, 6); let when = l.when && { a: 'f', c: l.when };
  if (!when) for (const u of ups) { const w = look(doc, u.to).when; if (w && look(doc, u.to).ups.length) { when = { a: via('f', u, '').a, c: w, need: `${u.cols[0].name}` }; break; } }
  if (!when) return null;
  const measures = [{ id: 'count', says: `${calls(t)} 수`, unit: '건', add: true, sql: 'COUNT(*)' }], nums = cols.filter(c => l.nums.includes(c)), qty = nums.find(c => /qty|quantity|수량/i.test(c.name)), unit = nums.find(c => /unit_?price|^price$|단가/i.test(snake(c.name)));
  if (qty && unit) measures.push({ id: `mul:${qty.name}*${unit.name}`, says: '금액', unit: '', add: true, sql: `SUM(f.${raw(qty)} * f.${raw(unit)})` });
  for (const c of nums) { const n = snake(c.name); if (ADD.test(n) && !NOT_ADD.test(n)) measures.push({ id: `sum:${c.name}`, says: `${say(c)} 합계`, unit: '', add: true, sql: `SUM(f.${raw(c)})` }); }
  for (const c of nums) { const n = snake(c.name); if (!/_?(?:id|no|seq|version)$/.test(n)) measures.push({ id: `avg:${c.name}`, says: `${say(c)} 평균`, unit: '', add: false, sql: `AVG(f.${raw(c)})` }); }
  let who = null; const dims = [], add = (a, own, c, path) => { const set = choices(doc, own, c); if (PRIVATE.test(snake(c.name)) || c.pk || isTime(typeIn(doc, c)) || (isNum(typeIn(doc, c)) && !set)) return; const named = isText(typeIn(doc, c)) && /(?:^|_)(?:name|title)$|이름|제목/i.test(snake(c.name)) && !HUMAN.test(`${own.name} ${calls(own)}`); if (!set && !KIND.test(snake(c.name)) && !named) return; dims.push({ own: `${own.name}.${c.name}`, id: `${path}${c.name}`, says: path ? (named && !set ? calls(own) : `${calls(own)}의 ${say(c)}`) : say(c), a, c, set, need: path, state: /status|state|상태/i.test(c.name) }); };
  const linked = new Set(ups.map(u => u.cols[0].name)); cols.filter(c => !linked.has(c.name)).forEach(c => add('f', t, c, ''));
  const walk = (from, u, path, deep) => { const j = via(from, u, path), at = `${path}${u.cols[0].name}.`, lu = look(doc, u.to), seen = new Set(lu.ups.map(x => x.cols[0].name)); if (PEOPLE.test(u.to.name) && !measures.some(m => m.id.startsWith('who:'))) who = { table: u.to.name, says: calls(u.to), a: from, sql: `${from}.${raw(u.cols[0])}`, need: path }, measures.push({ id: `who:${path}${u.cols[0].name}`, says: `${calls(u.to)} 수 (겹치지 않게)`, unit: '명', add: false, need: path, sql: `COUNT(DISTINCT ${from}.${raw(u.cols[0])})` }); u.to.columns.map(c => c.col).filter(c => !seen.has(c.name)).forEach(c => add(j.a, u.to, c, at)); if (deep < 2) lu.ups.filter(x => x.to !== t && x.to !== u.to).slice(0, 4).forEach(x => walk(j.a, x, at, deep + 1)); };
  ups.forEach(u => walk('f', u, '', 1)); if (who) measures.push({ id: 'again', says: `다시 온 ${who.says} 비율`, unit: '%', add: false, need: who.need, sql: '' });
  return { table: t.name, raw: raw(t), says: calls(t), when: { ...when, says: when.c.name, sql: `${when.a}.${raw(when.c)}`, zoned: /TZ|WITH TIME ZONE/i.test(typeIn(doc, when.c)) }, who, measures, dims: dims.slice(0, 24), joins: [...joins].map(([id, j]) => ({ id, a: j.a, sql: `LEFT JOIN ${raw(j.t)} ${j.a} ON ${j.a}.${raw(j.key.refs[0])} = ${j.up}.${raw(j.key.cols[0])}` })) };
}
/** 카드를 만들 수 있는 표들, 좋은 것부터 */
export function factTables(ddl) { const doc = readForGym(ddl); return doc.tables.map(t => { const l = look(doc, t); if (!l.when && !l.ups.some(u => look(doc, u.to).when && look(doc, u.to).ups.length)) return null; const money = l.nums.some(c => ADD.test(snake(c.name)) && !NOT_ADD.test(snake(c.name))); return { table: t.name, says: calls(t), n: 3 * Math.min(l.ups.length, 3) + 4 * money + (/order|sale|payment|주문|결제|매출/i.test(t.name) ? 4 : 0) - (/log|history|기록/i.test(t.name) ? 2 : 0) }; }).filter(Boolean).sort((a, b) => b.n - a.n || a.table.localeCompare(b.table)); }

/** 필요한 표만 잇는다 */
function joinsFor(f, needs) { const want = new Set(); for (const n of needs.filter(Boolean)) { const parts = n.replace(/\.$/, '').split('.'); parts.forEach((_, i) => { const id = parts.slice(0, i + 1).join('.'); want.add(i ? `${parts.slice(0, i).join('.')}.${parts[i]}` : id); }); } return f.joins.filter(j => want.has(j.id)); }
export const pickOf = (f, card) => ({ m: f.measures.find(x => x.id === card.measure) || f.measures[0], by: f.dims.find(d => d.id === card.by), split: f.dims.find(d => d.id === card.split), state: f.dims.find(d => d.state && !d.need) || f.dims.find(d => d.state) });
/** 대시보드 전체에 건 조건을 이 표에서는 어느 칸에 걸까. 없으면 undefined */
export const limitOf = (f, only) => (only?.own ? f.dims.find(d => d.own === only.own) : undefined);
/** 카드의 SQL. only: 전체 조건 {own: '표.칸', value}, other: 다른 기록 표를 여는 함수 (전환 카드). 자리: :'from', :'to' (to는 넣지 않음), :'past' (앞 기간의 처음). 돌려주는 칸은 종류마다 정해져 있다 */
export function cardSql(f, card, only = null, other = () => null) {
  const { m, by, split, state } = pickOf(f, card), skip = card.skip?.length && state ? state : null, on = (a, b) => `${f.when.sql} >= ${a} AND ${f.when.sql} < ${b}`, lim = limitOf(f, only), cut = `${skip ? `\n  AND COALESCE(${skip.a}.${raw(skip.c)}::text, '') NOT IN (${card.skip.map(q).join(', ')})` : ''}${lim ? `\n  AND ${lim.a}.${raw(lim.c)}::text = ${q(only.value)}` : ''}`, needs = [f.when.need, m.need, skip?.need, lim?.need], from = (more = []) => `FROM ${f.raw} f${joinsFor(f, [...needs, ...more]).map(j => `\n${j.sql}`).join('')}`, name = (d) => `COALESCE(${d.a}.${raw(d.c)}::text, '(빈 값)')`, zero = m.add || m.id.startsWith('who:') ? (x) => `COALESCE(${x}, 0)` : (x) => x;
  if (card.kind === 'funnel') {      // 앞 단계를 한 뒤에 다음 단계도 한 사람. 취소·환불은 단계마다 늘 뺀다
    const list = (card.steps?.length ? card.steps : [f.table]).map(t => (t === f.table ? f : other(t))).filter(x => x?.who && x.who.table === f.who?.table); if (list.length < 2) return null;
    const part = (x, i) => { const l = limitOf(x, only), st = pickOf(x, card).state, s = st && goneOf(x).length ? `\n  AND COALESCE(${st.a}.${raw(st.c)}::text, '') NOT IN (${goneOf(x).map(q).join(', ')})` : ''; return `s${i + 1} AS (  -- ${x.says}\n  SELECT ${x.who.sql} AS who, MIN(${x.when.sql}) AS t\n  FROM ${x.raw} f${joinsFor(x, [x.when.need, x.who.need, st?.need, l?.need]).map(j => `\n  ${j.sql}`).join('')}${i ? `\n  JOIN s${i} ON s${i}.who = ${x.who.sql} AND ${x.when.sql} >= s${i}.t` : ''}\n  WHERE ${x.when.sql} >= :'from' AND ${x.when.sql} < :'to' AND ${x.who.sql} IS NOT NULL${s}${l ? `\n  AND ${l.a}.${raw(l.c)}::text = ${q(only.value)}` : ''}\n  GROUP BY 1\n)`; };
    return `WITH ${list.map(part).join(', ')}\n${list.map((x, i) => `SELECT ${i + 1} AS step, ${q(x.says)} AS name, COUNT(*) AS value FROM s${i + 1}`).join('\nUNION ALL\n')}\nORDER BY step`;
  }
  if (card.kind === 'cohort' || (card.kind === 'number' && m.id === 'again')) {
    if (!f.who) return null; const g = card.grain === 'week' ? 'week' : 'month', back = g === 'week' ? '7 weeks' : '5 months', src = `FROM ${f.raw} f${joinsFor(f, [f.when.need, f.who.need, skip?.need, lim?.need]).map(j => `\n  ${j.sql}`).join('')}\n  WHERE ${f.when.sql} < :'to' AND ${f.who.sql} IS NOT NULL${cut}`;
    if (card.kind === 'number') return `WITH v AS (  -- 사람마다 이번과 앞 기간, 그보다 전에 왔었나\n  SELECT ${f.who.sql} AS who, BOOL_OR(${f.when.sql} >= :'from') AS a, BOOL_OR(${f.when.sql} >= :'past' AND ${f.when.sql} < :'from') AS b, BOOL_OR(${f.when.sql} < :'from') AS a0, BOOL_OR(${f.when.sql} < :'past') AS b0\n  ${src}\n  GROUP BY 1\n)\nSELECT 100.0 * COUNT(*) FILTER (WHERE a AND a0) / NULLIF(COUNT(*) FILTER (WHERE a), 0) AS now,\n  100.0 * COUNT(*) FILTER (WHERE b AND b0) / NULLIF(COUNT(*) FILTER (WHERE b), 0) AS before,\n  COUNT(*) FILTER (WHERE a) AS n\nFROM v`;
    return `WITH v AS (\n  SELECT DISTINCT ${f.who.sql} AS who, DATE_TRUNC('${g}', ${f.when.sql})::date AS d\n  ${src}\n), c AS (  -- 처음 온 ${g === 'week' ? '주' : '달'}\n  SELECT who, MIN(d) AS first FROM v GROUP BY 1\n), n AS (\n  SELECT first, COUNT(*) AS size FROM c GROUP BY 1\n)\nSELECT c.first AS cohort, ${g === 'week' ? '(v.d - c.first) / 7' : '(EXTRACT(YEAR FROM v.d) * 12 + EXTRACT(MONTH FROM v.d) - EXTRACT(YEAR FROM c.first) * 12 - EXTRACT(MONTH FROM c.first))::int'} AS later, ROUND(100.0 * COUNT(*) / MAX(n.size), 1) AS value, MAX(n.size) AS n\nFROM v JOIN c ON c.who = v.who JOIN n ON n.first = c.first\nWHERE c.first >= DATE_TRUNC('${g}', :'to'::timestamp - INTERVAL '1 second' - INTERVAL '${back}')\nGROUP BY 1, 2\nORDER BY 1, 2`;
  }
  if (card.kind === 'number') return `SELECT ${zero(`${m.sql} FILTER (WHERE ${f.when.sql} >= :'from')`)} AS now,\n  ${zero(`${m.sql} FILTER (WHERE ${f.when.sql} < :'from')`)} AS before,\n  COUNT(*) FILTER (WHERE ${f.when.sql} >= :'from') AS n\n${from()}\nWHERE ${on(":'past'", ":'to'")}${cut}`;
  if (card.kind === 'bar') {
    if (!by) return null; const top = card.top || 8;
    return `WITH x AS (  -- 큰 것부터 ${top}개만 이름을 남긴다\n  SELECT ${name(by)} AS k, ${m.sql} AS v ${from([by.need]).replaceAll('\n', '\n  ')}\n  WHERE ${on(":'from'", ":'to'")}${cut}\n  GROUP BY 1 ORDER BY v DESC NULLS LAST, k LIMIT ${top}\n), y AS (\n  SELECT CASE WHEN ${name(by)} IN (SELECT k FROM x) THEN ${name(by)} ELSE '그 밖' END AS name, ${m.sql} AS value, COUNT(*) AS n\n  ${from([by.need]).replaceAll('\n', '\n  ')}\n  WHERE ${on(":'from'", ":'to'")}${cut}\n  GROUP BY 1\n)\nSELECT name, value, n FROM y ORDER BY name = '그 밖', value DESC NULLS LAST, name`;
  }
  const g = GRAINS[card.grain] ? card.grain : 'day', slot = `DATE_TRUNC('${g}', ${f.when.sql})::date`, few = split && `CASE WHEN ${name(split)} IN (SELECT k FROM top) THEN ${name(split)} ELSE '그 밖' END`;
  return `WITH ${split ? `top AS (  -- 선은 셋까지만. 나머지는 하나로 모은다\n  SELECT ${name(split)} AS k ${from([split.need]).replaceAll('\n', '\n  ')}\n  WHERE ${on(":'from'", ":'to'")}${cut}\n  GROUP BY 1 ORDER BY ${m.sql} DESC NULLS LAST, 1 LIMIT 3\n), ` : ''}x AS (\n  SELECT ${slot} AS d, ${split ? few : "''"} AS k, ${m.sql} AS v\n  ${from([split?.need]).replaceAll('\n', '\n  ')}\n  WHERE ${on(":'from'", ":'to'")}${cut}\n  GROUP BY 1, 2\n), days AS (  -- 하나도 없던 날도 빠뜨리지 않는다\n  SELECT GENERATE_SERIES(DATE_TRUNC('${g}', :'from'::timestamp), :'to'::timestamp - INTERVAL '1 second', INTERVAL '1 ${g}')::date AS d\n)\nSELECT days.d AS day, k.k AS name, ${zero('x.v')} AS value\nFROM days CROSS JOIN (SELECT DISTINCT k FROM x) k LEFT JOIN x ON x.d = days.d AND x.k = k.k\nORDER BY k.k = '그 밖', name, day`;
}
const plus = (d, n) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);
/** today: 오늘 (아직 안 끝난 날). board.today면 오늘까지 넣는다 */
export const rangeOf = (board, today) => { const to = board.today ? plus(today, 1) : today, from = plus(to, -board.days); return { from, to, past: plus(from, -board.days) }; };
export const fill = (sql, r) => sql.replaceAll(":'from'", q(r.from)).replaceAll(":'to'", q(r.to)).replaceAll(":'past'", q(r.past));
/** 자료의 마지막 날. 예시 데이터에서는 이날을 어제로 친다 */
export const lastSql = (f) => `SELECT MAX(${f.when.sql})::date AS last, COUNT(*) AS n FROM ${f.raw} f${joinsFor(f, [f.when.need]).map(j => `\n${j.sql}`).join('')}`;
export const titleOf = (f, card) => { const { m, by, split } = pickOf(f, card); return card.kind === 'funnel' ? `${f.who?.says || ''}의 단계별 전환` : card.kind === 'cohort' ? `처음 온 ${card.grain === 'week' ? '주' : '달'}마다 다시 온 비율` : card.kind === 'number' ? m.says : card.kind === 'bar' ? `${by?.says || ''}별 ${m.says}` : `${GRAINS[card.grain] || GRAINS.day} ${m.says}${split ? ` (${split.says}별)` : ''}`; };
/** 상태가 있으면 취소·환불을 뺄 값들 */
export const goneOf = (f) => { const s = pickOf(f, {}).state; return s?.set ? s.set.filter(v => GONE.test(v)) : []; };

/** 처음 보여 줄 대시보드 */
export function suggest(ddl) {
  const t = factTables(ddl)[0], f = t && factOf(ddl, t.table); if (!f) return null;
  const main = f.measures.find(m => m.id.startsWith('mul:')) || f.measures.find(m => m.id.startsWith('sum:')) || f.measures[0], who = f.measures.find(m => m.id.startsWith('who:')), cat = f.dims.filter(d => !d.state), skip = goneOf(f), base = { fact: f.table, skip }, out = [{ kind: 'number', measure: main.id }, ...(main.id === 'count' ? [] : [{ kind: 'number', measure: 'count' }]), ...(who ? [{ kind: 'number', measure: who.id }] : []), { kind: 'line', measure: main.id, grain: 'day' }, ...cat.slice(0, 2).map(d => ({ kind: 'bar', measure: main.id, by: d.id })), ...(pickOf(f, {}).state ? [{ kind: 'bar', measure: 'count', by: pickOf(f, {}).state.id, skip: [] }] : [])];
  if (who) out.push({ kind: 'number', measure: 'again' });
  return { ...NEW_BOARD, cards: out.map((c, i) => ({ ...base, ...c, id: `c${i + 1}` })) };
}

/** 카드 봐주기 → [{level, what, why, fix, doing, board?}] fix는 카드에, board는 대시보드에 덮어쓴다. got: 돌린 결과 {rows} */
export function reviewCard(f, card, board, got) {
  if (board.only?.own && !limitOf(f, board.only)) return [{ level: '위험', what: '전체 조건이 걸리지 않은 카드예요', why: `“${board.only.says} = ${board.only.value}”를 이 기록에서는 알 수 없어서, 이 카드만 전체 숫자예요. 옆의 카드와 함께 보면 틀리게 읽혀요.`, fix: { only: null }, doing: '전체 조건 풀기', whole: true }];
  const out = [], { m, by, state } = pickOf(f, card), gone = goneOf(f), say = (level, what, why, fix, doing, whole) => out.push({ level, what, why, fix, doing, whole });
  if (board.today && card.kind === 'line') say('위험', '마지막 점은 아직 안 끝난 오늘이에요', '아침에 보면 매출이 뚝 떨어진 것처럼 보여요. 놀라서 원인을 찾는 사람이 꼭 나와요.', { today: false }, '오늘은 빼기', true);
  if (gone.length && !card.skip?.length && m.id !== 'count' && by !== state && m.add) say('위험', `${gone.join(', ')}도 함께 더하고 있어요`, '취소된 금액이 매출에 들어가요. 회계 숫자와 맞지 않아서 결국 아무도 안 믿게 돼요.', { skip: gone }, `${gone.join(', ')} 빼기`);
  if (card.kind === 'cohort') { say('제안', '마지막 칸은 아직 안 끝난 기간이에요', '대각선의 맨 끝은 며칠치만 들어 있어서 낮게 보여요. 그 앞 칸까지만 견주세요.', null, ''); const small = got?.rows.find(r => Number(r[3]) < 30); if (small) say('주의', '처음 온 사람이 서른 명도 안 되는 줄이 있어요', '한 사람이 3%를 넘게 움직여요. 주보다 달로 묶거나, 사람이 더 모인 뒤에 견주세요.', card.grain === 'week' ? { grain: 'month' } : null, '달마다로'); return out; }
  if (card.kind === 'funnel') { say('제안', '기간 끝에 시작한 사람은 다음 단계까지 갈 시간이 없었어요', '마지막 며칠에 첫 단계를 한 사람도 “안 넘어간 사람”으로 세어져요. 전환율이 실제보다 조금 낮게 나와요.', null, ''); return out; }
  if (card.goal !== undefined && card.goal !== null && card.kind === 'line' && card.grain !== 'day' && card.alert) say('주의', '경보는 날마다의 값에만 걸려요', '주나 달은 안 끝난 칸 때문에 늘 울려요.', { grain: 'day' }, '날마다로');
  if (card.zero === false && card.kind === 'bar') say('위험', '막대가 0에서 시작하지 않아요', '막대는 길이로 견주는 그림이에요. 밑을 자르면 5% 차이가 두 배로 보여요.', { zero: true }, '0부터 그리기');
  if (card.zero === false && card.kind === 'line') say('주의', '축이 0에서 시작하지 않아요', '선은 흐름을 보는 그림이라 잘라도 되지만, 작은 흔들림이 크게 보여요. 잘랐다면 제목에 적어 두세요.', { zero: true }, '0부터 그리기');
  if (card.kind === 'number' && board.days % 7) say('주의', `${board.days}일을 앞의 ${board.days}일과 견주면 주말 수가 달라요`, '주말에 많이 팔리는 가게라면, 아무 일이 없어도 오르내려요. 7의 배수로 견주면 요일이 같아져요.', { days: Math.max(7, Math.round(board.days / 7) * 7) }, `${Math.max(7, Math.round(board.days / 7) * 7)}일로`, true);
  if (card.kind === 'line' && card.grain !== 'day' && got?.rows.length) { const short = card.grain === 'week' ? board.days % 7 !== 0 || true : true; if (short) say('주의', `처음과 끝의 ${card.grain === 'week' ? '주' : '달'}가 잘렸을 수 있어요`, '기간이 주나 달의 가운데에서 시작하면, 첫 칸은 며칠치뿐이라 낮게 보여요. 날마다로 보면 이 문제가 없어요.', { grain: 'day' }, '날마다로'); }
  if (card.kind === 'line' && card.grain === 'day' && board.days > 120) say('제안', '날마다 점이 너무 많아요', '석 달이 넘으면 주말의 오르내림만 보여요. 주마다로 묶으면 흐름이 보여요.', { grain: 'week' }, '주마다로');
  if (m.id.startsWith('avg:') && card.kind === 'bar' && got) { const few = got.rows.filter(r => Number(r[2]) < 10).map(r => r[0]); if (few.length) say('주의', `${few.slice(0, 3).join(', ')}은(는) 열 건도 안 돼요`, '적은 수의 평균은 한두 건에 크게 흔들려요. 1등이나 꼴찌가 늘 이런 곳에서 나와요. 몇 건인지 함께 보여 주세요.', null, ''); }
  if (m.id.startsWith('who:') && card.kind !== 'number') say('제안', '더해도 전체 사람 수가 되지 않아요', '여러 날 온 사람은 날마다 한 번씩 세어져요. 전체 사람 수는 숫자 카드로 따로 보여 주세요.', null, '');
  if (card.kind === 'bar' && by && got && got.rows.length === 1) say('제안', '막대가 하나뿐이에요', '견줄 것이 없으면 숫자 하나가 더 잘 읽혀요.', { kind: 'number' }, '숫자로');
  const rank = { 위험: 0, 주의: 1, 제안: 2 }; return out.sort((a, b) => rank[a.level] - rank[b.level]);
}

const WORDS = [[/평균/, 'avg'], [/합계|합|총/, 'sum'], [/매출|금액|판매액/, 'money'], [/사람|명수|인원|고객 수|회원 수|이용자/, 'who'], [/건수|개수|몇 건|주문 수|횟수/, 'count']];
/** 말로 카드 만들기 → {card, heard: [], missed: ''} 알아듣지 못한 말은 돌려준다 */
export function sayCard(ddl, text, table = '') {
  const all = factTables(ddl), said = text.toLowerCase(), hit = all.find(t => said.includes(t.says.toLowerCase()) || said.includes(t.table.toLowerCase())), f = factOf(ddl, (hit || all.find(t => t.table === table) || all[0])?.table); if (!f) return null;
  let left = ` ${text} `; const heard = [], take = (re, what) => { const m = re.exec(left); if (!m) return false; left = left.replace(m[0], ' '); heard.push(what); return true; }, esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (hit) take(new RegExp(esc(said.includes(hit.says.toLowerCase()) ? hit.says : hit.table), 'i'), f.says);
  const dims = f.dims.map(d => [d, [d.says, d.says.split('의 ').at(-1), d.c.name, ...(/city|region/i.test(d.c.name) ? ['도시', '지역'] : []), ...(/category|type|kind/i.test(d.c.name) ? ['분류', '종류', '카테고리'] : []), ...(/status|state/i.test(d.c.name) ? ['상태'] : []), ...(/method/i.test(d.c.name) ? ['결제 수단', '수단'] : []), ...(/name|title/i.test(d.c.name) ? [d.says.split('의 ')[0]] : [])]]).flatMap(([d, l]) => l.map(w => [d, w])).sort((a, b) => b[1].length - a[1].length), found = []; for (const [d, w] of dims) if (!found.includes(d) && found.length < 2 && take(new RegExp(`${esc(w)}\\s*(?:별로|별|마다|에 따라|로 나눠|으로 나눠)`, 'i'), `${d.says}별`)) found.push(d);
  const grain = take(/일별|날짜별|날마다|매일|하루마다/, '날마다') ? 'day' : take(/주별|주간|매주|주마다/, '주마다') ? 'week' : take(/월별|달마다|매달|매월/, '달마다') ? 'month' : '', trend = take(/추이|흐름|변화|선으로|선 그래프|꺾은선/, '선'), bar = take(/막대(?:로|\s*그래프)?/, '막대'), num = take(/숫자(?:로|만)?|카드/, '숫자'); let measure = null; const wordOf = (m) => m.says.replace(/ (?:합계|평균|수.*)$/, '');
  for (const m of f.measures.filter(x => /^(?:sum|avg):/.test(x.id))) if (!measure && said.includes(wordOf(m).toLowerCase()) && wordOf(m).length > 1 && (m.id.startsWith('avg:') === /평균/.test(text))) { take(new RegExp(esc(wordOf(m)), 'i'), m.says); measure = m; }
  const more = /코호트|다시 온|재방문|재구매|리텐션/.exec(left); if (more && f.who) { left = left.replace(more[0], ' '); return { f, heard: [...heard, `다시 온 ${f.who.says}`], missed: '', days: 0, card: { fact: f.table, kind: /비율|숫자|퍼센트|%/.test(text) && !/표|코호트/.test(text) ? 'number' : 'cohort', measure: 'again', grain: grain === 'week' ? 'week' : 'month', skip: goneOf(f) } }; }
  const kinds = WORDS.filter(([re]) => re.test(left)); for (const [re, k] of kinds) { const m = f.measures.find(x => (k === 'money' ? /^(?:mul|sum):/.test(x.id) : k === 'count' ? x.id === 'count' : x.id.startsWith(`${k}:`))); if (!measure && m) { measure = m; take(re, m.says); } else if (measure && ((k === 'sum' && /^(?:mul|sum):/.test(measure.id)) || (k === 'avg' && measure.id.startsWith('avg:')))) take(re, measure.says); }
  const days = /(?:최근|지난)?\s*(\d+)\s*(일|주|달|개월)(?:간|치|동안)?/.exec(left), span = days ? Number(days[1]) * { 일: 1, 주: 7, 달: 28, 개월: 28 }[days[2]] : 0; if (days) { left = left.replace(days[0], ' '); heard.push(`${span}일`); }
  const top = /(?:상위|톱|top)\s*(\d+)\s*(?:개|곳)?/i.exec(left); if (top) { left = left.replace(top[0], ' '); heard.push(`위에서 ${top[1]}개`); }
  const kind = num ? 'number' : (grain || trend) && !bar ? 'line' : found.length ? 'bar' : bar ? 'bar' : 'number', m = measure || f.measures.find(x => x.id === 'count'); if (!measure) heard.push(`${m.says} (숫자를 말하지 않아 건수로)`);
  const missed = left.replace(/그려\s*줘|보여\s*줘|만들어\s*줘|알려\s*줘|해\s*줘|그래프|차트|카드|부탁|[을를이가은는의도와과로]?(?=\s)|[.,!?]/g, ' ').replace(/\s+/g, ' ').trim();
  if (kind === 'bar' && !found.length) return { f, heard, missed, why: `무엇별로 나눌지 알려 주세요. 나눌 수 있는 것: ${f.dims.slice(0, 6).map(d => d.says).join(', ') || '없음'}` };
  return { f, heard, missed, days: span, card: { fact: f.table, kind, measure: m.id, skip: m.id === 'count' ? [] : goneOf(f), ...(kind === 'line' ? { grain: grain || 'day', ...(found[0] ? { split: found[0].id } : {}) } : {}), ...(kind === 'bar' ? { by: found[0].id, ...(top ? { top: Math.min(20, Math.max(1, Number(top[1]))) } : {}) } : {}) } };
}
/** 전환 카드에 쓸 수 있는 다른 기록: 같은 사람이 한 일 */
export const stepsOf = (ddl, f) => (f.who ? factTables(ddl).map(t => factOf(ddl, t.table)).filter(x => x?.who?.table === f.who.table) : []);
/** 전체 조건으로 쓸 수 있는 것: 값이 정해져 있거나 종류가 적은 칸 → [{own, says}] */
export const limitsOf = (facts) => { const all = new Map(); for (const f of facts) for (const d of f.dims) all.set(d.own, { own: d.own, says: d.says, n: (all.get(d.own)?.n || 0) + 1, f, d }); return [...all.values()].sort((a, b) => b.n - a.n); };
export const valuesSql = (f, d) => `SELECT ${d.a}.${raw(d.c)}::text AS v, COUNT(*) AS n FROM ${f.raw} f${joinsFor(f, [d.need]).map(j => `\n${j.sql}`).join('')}\nWHERE ${d.a}.${raw(d.c)} IS NOT NULL GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 50`;
