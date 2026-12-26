// 분석용 표 설계 (스타 스키마). 서비스용 ERD → 기록 표(fact) 하나와 둘레의 설명 표(dim)들.
// 모두 규칙으로 정한다(모델 없음). 정한 까닭과 뺀 것을 함께 돌려준다. 맞는지는 mart.test.js와 tools/big-erd가 진짜 PostgreSQL에서 본다.
import { bare } from './ddlRead.js';
import { baseOf, choices, isNum, isText, isTime, keysOf, readForGym, sizeOf } from './gymErd.js';

export const snake = (s) => s.replace(/(?<=[a-z0-9])(?=[A-Z])/g, '_').toLowerCase(), name = (x) => x.tok.text;
const one = (n) => { const s = snake(n).replace(/^(?:tb|tbl|t)_/, ''); return /(?:ss|us|is|series|news)$/.test(s) ? s : /ies$/.test(s) && !/(?:mov|cook)ies$/.test(s) ? s.slice(0, -3) + 'y' : /(?:x|ch|sh|ss)es$/.test(s) ? s.slice(0, -2) : s.replace(/s$/, ''); };
const plain = (n) => { const s = n.toLowerCase(); return /^[a-z_][a-z0-9_]*$/.test(s) ? s : `"${s.replaceAll('"', '')}"`; };
const PEOPLE = /user|member|customer|client|employee|staff|student|patient|person|people|teacher|doctor|author|guest|agent|회원|고객|직원|학생|사용자/i;
const PRIVATE = /e?mail|phone|mobile|tel$|address|birth|password|passwd|ssn|resident|token|secret|이메일|전화|휴대폰|주소|생일|비밀번호|주민/i;
const LONG = /content|body|memo|message|descr|comment|reason|note$|url|image|photo|question|answer|내용|설명/i, AUDIT = /^(?:updated|modified|deleted)_?(?:at|on|date)?$|version$/i;
export const NOT_ADD = /unit|rate|ratio|score|rating|percent|balance|stock|level|age$|avg|average|temperature|value$|단가|잔액|재고|점수|비율/i;
export const ADD = /amount|price|total|fee|cost|qty|quantity|count|minutes|hours|pay$|salary|budget|discount|points?$|revenue|sales|bytes|kills|금액|수량|요금|비용|매출/i;
const LATE = /end|return|deliver|cancel|expire|due|until|arriv|close|finish/i;

export const typeIn = (doc, c) => baseOf(doc, doc.sql.slice(c.typeS, c.typeE)).replace(/\s+/g, ' ');
const stored = (type) => (/^SMALLSERIAL/i.test(type) ? 'SMALLINT' : /^BIGSERIAL/i.test(type) ? 'BIGINT' : /^SERIAL/i.test(type) ? 'INTEGER' : type);
/** 받침을 보고 고른다: j('주문', '은는') → 주문은 */
const j = (w, pair) => { const c = w.replace(/[`)\]]+$/, '').charCodeAt(w.replace(/[`)\]]+$/, '').length - 1); return w + (c >= 0xac00 && c <= 0xd7a3 ? ((c - 0xac00) % 28 ? pair[0] : pair[1]) : `${pair[0]}(${pair[1]})`); };
export const calls = (t) => (t.note ? t.note.split(/[:(,.]/)[0].trim().slice(0, 20) : '') || one(t.name);

/** 표 하나를 분석하는 눈으로 본 것 */
export function look(doc, t) {
  const keys = keysOf(doc, t).filter(k => k.cols.length === 1 && k.refs.length === 1), linked = new Set(keys.map(k => k.cols[0].name)), pks = t.columns.filter(c => c.col.pk).map(c => c.col), cols = t.columns.map(c => c.col).filter(c => !linked.has(c.name) && !(c.pk && pks.length === 1));
  const ups = keys.filter(k => k.to !== t), times = cols.filter(c => isTime(typeIn(doc, c)) && !AUDIT.test(snake(c.name)));
  const when = [...times].sort((a, b) => LATE.test(a.name) - LATE.test(b.name) || /^DATE/i.test(typeIn(doc, a)) - /^DATE/i.test(typeIn(doc, b)))[0] || null;
  return { t, ups, self: keys.length > ups.length, pk: pks.length === 1 ? pks[0] : null, cols, times, when, nums: cols.filter(c => isNum(typeIn(doc, c)) && !c.pk && !choices(doc, t, c)), state: cols.some(c => /status|state|상태/i.test(c.name)) };
}
/** 그 자체가 “일어난 일”인 표인가 (주문, 예약). 상품처럼 “무엇”인 표는 아니다 */
const isEvent = (l) => !!l.when && (new Set(l.ups.map(u => u.to)).size > 1 || (l.ups.length === 1 && (l.state || PEOPLE.test(l.ups[0].to.name)) && !PEOPLE.test(l.t.name)));

/** 분석할 만한 기록들, 좋은 것부터: [{table, says, score, why}] */
export function factsOf(ddl) {
  const doc = readForGym(ddl), all = new Map(doc.tables.map(t => [t, look(doc, t)])), kids = new Map(doc.tables.map(t => [t, 0]));
  for (const l of all.values()) for (const u of l.ups) kids.set(u.to, kids.get(u.to) + 1);
  const out = [];
  for (const [t, l] of all) {
    if (!l.ups.length) continue;
    const add = l.nums.filter(c => ADD.test(snake(c.name))), dated = l.when || l.ups.some(u => all.get(u.to).when && isEvent(all.get(u.to)));
    const score = 3 * Math.min(l.ups.length, 3) + (add.length ? 5 : 0) + (dated ? 5 : 0) + (isEvent(l) || l.ups.some(u => isEvent(all.get(u.to))) ? 3 : 0) - Math.min(kids.get(t), 3) - (/log|history|track|기록/i.test(t.name) ? 2 : 0) + (/order|sale|payment|주문|결제|매출/i.test(t.name) ? 2 : 0);
    if (!dated && !add.length && l.ups.length < 2) continue;
    out.push({ table: t.name, says: calls(t), score, why: [add.length ? `더할 숫자 ${add.length}개` : '건수를 셀 수 있음', dated ? '날짜 있음' : '날짜 없음', `이어진 표 ${l.ups.length}개`].join(' · ') });
  }
  return out.sort((a, b) => b.score - a.score || a.table.localeCompare(b.table));
}

/**
 * 설계한다. opts: {roles: {표: 'fold'|'dim'}, history: [이력을 남길 dim 이름]}
 * → {fact, dims, ddl, fill, daily, notes, compare, …} 만들 수 없으면 {why}
 */
export function design(ddl, table, opts = {}) {
  const doc = readForGym(ddl), t = doc.tables.find(x => x.name === table);
  if (!t) return { why: '그 표가 없어요.' };
  const seen = new Map(), L = (x) => { if (!seen.has(x)) seen.set(x, look(doc, x)); return seen.get(x); }, main = L(t), notes = [], say = (kind, text, why) => notes.push({ kind, text, why }), roles = {}, dims = [], taken = new Set(doc.tables.map(x => x.name.toLowerCase()));
  const fresh = (n) => { let x = n, i = 2; while (taken.has(x)) x = `${n}_${i++}`; taken.add(x); return x; }, factName = fresh(`fact_${snake(t.name).replace(/^(?:tb|tbl|t)_/, '')}`.slice(0, 50));
  const from = [{ t, a: 'f', join: '' }], links = [], used = new Set(['date_key']);
  const colName = (n) => { let x = plain(n), i = 2; while (used.has(x)) x = plain(`${bare(n)}_${i++}`); used.add(x); return x; };
  const dimFor = (x) => {
    let d = dims.find(y => y.t === x);
    if (d) return d;
    const l = L(x), out = [], dropped = [], lookups = [{ t: x, a: 's', join: '' }], names = new Set();
    const take = (own, lx, prefix) => { for (const c of lx.cols) {
      const type = typeIn(doc, c), low = snake(c.name);
      if (PRIVATE.test(low) || (PEOPLE.test(lx.t.name) && /^(?:(?:full|real|first|last|user|nick)_?)?name$|이름/i.test(low))) { dropped.push(prefix ? `${prefix}.${c.name}` : c.name); continue; }
      if (AUDIT.test(low) || LONG.test(low) || /JSON|BYTEA|XML|TSVECTOR|\[|\bARRAY\b/i.test(type)) continue;
      let n = plain(prefix && !low.startsWith(prefix) ? `${prefix}_${low}` : low);
      while (names.has(n)) n = plain(`${bare(n)}_2`);
      names.add(n); out.push({ n, type: stored(type), sql: `${own}.${name(c)}`, note: c.note || (prefix ? `${calls(lx.t)}의 ${c.name}` : ''), text: isText(type), size: sizeOf(type), set: choices(doc, lx.t, c), from: lx.t, col: c });
    } };
    const key = `${one(x.name)}_key`, natural = plain(`${one(x.name)}_id`); names.add(key); names.add(natural); for (const n of ['valid_from', 'valid_to', 'is_current']) names.add(n);
    take('s', l, '');
    const trail = (lx, a, been) => { for (const u of lx.ups) if (!been.has(u.to) && been.size < 6 && !(isEvent(L(u.to)))) { const b = `s${lookups.length}`; lookups.push({ t: u.to, a: b, up: a, join: `LEFT JOIN ${name(u.to)} ${b} ON ${b}.${name(u.refs[0])} = ${a}.${name(u.cols[0])}`, via: u });
      const said = snake(u.cols[0].name), n = plain(/_(?:id|no|code)$/.test(said) ? said : `${said}_id`);      // 합친 표의 번호는 남긴다: 이름을 개인정보로 뺐어도 강사별로 나눠 볼 수 있게
      if (!names.has(n)) { names.add(n); out.push({ n, type: stored(typeIn(doc, u.cols[0])), sql: `${a}.${name(u.cols[0])}`, note: `${calls(u.to)} 번호`, text: false, size: 0, set: null, from: lx.t, col: u.cols[0] }); }
      take(b, L(u.to), one(u.to.name)); trail(L(u.to), b, new Set([...been, u.to])); } };
    trail(l, 's', new Set([x]));
    d = { t: x, table: fresh(`dim_${one(x.name)}`), key, natural, id: l.pk, idType: stored(typeIn(doc, l.pk)), cols: out, lookups, says: calls(x), folded: lookups.slice(1).map(y => y.t.name), dropped, history: false };
    d.history = (opts.history || []).includes(d.table);
    dims.push(d);
    return d;
  };
  const measures = [], attrs = [], dates = [];
  /** 표 하나의 칸들을 기록 표로. deep: 위쪽(주문)에서 온 것이면 숫자는 넣지 않는다 */
  const absorb = (l, a, deep) => {
    const pre = deep ? `${one(l.t.name)}_` : '', named = (c) => colName(deep && !snake(c.name).startsWith(pre) ? pre + snake(c.name) : snake(c.name));
    if (l.pk) attrs.push({ n: colName(/^id$/i.test(l.pk.name) ? `${one(l.t.name)}_id` : snake(l.pk.name)), type: stored(typeIn(doc, l.pk)), sql: `${a}.${name(l.pk)}`, note: `${calls(l.t)} 번호`, id: true, own: !deep });
    for (const c of l.cols) {
      const type = typeIn(doc, c), low = snake(c.name), at = `${a}.${name(c)}`;
      if (PRIVATE.test(low)) { say('뺌', `\`${c.name}\`은(는) 개인정보라서 뺐어요.`, '분석용 표는 보는 사람이 더 많아요. 꼭 필요할 때만 넣으세요.'); continue; }
      if (l.nums.includes(c)) {
        if (deep) { if (ADD.test(low)) say('조심', `${calls(l.t)}의 \`${c.name}\`은(는) 넣지 않았어요.`, `한 줄이 ${calls(t)} 하나라서, ${calls(l.t)}의 금액을 넣으면 여러 줄에 되풀이돼요. 그대로 더하면 부풀려져요. ${calls(l.t)} 단위로 볼 때는 ${l.t.name}을(를) 따로 분석하세요.`); continue; }
        measures.push({ n: named(c), type, sql: at, add: ADD.test(low) && !NOT_ADD.test(low) ? true : NOT_ADD.test(low) ? false : null, col: c.name, note: c.note }); continue;
      }
      if (AUDIT.test(low) || (LONG.test(low) && !choices(doc, l.t, c)) || /JSON|BYTEA|XML|TSVECTOR|\[|\bARRAY\b/i.test(type)) continue;
      (isTime(type) ? dates : attrs).push({ n: named(c), type: stored(type), sql: at, note: c.note, when: c === l.when, deep });
    }
  };
  absorb(main, 'f', false);
  const walk = (l, a, been, depth) => { for (const u of l.ups) {
    const x = u.to, lx = L(x);
    if (been.has(x) || !lx.pk) { if (!lx.pk) say('뺌', `${x.name}은(는) 기본 키가 하나가 아니라서 잇지 못했어요.`, '한 줄을 가리키는 번호가 있어야 설명 표로 만들 수 있어요.'); continue; }
    const event = isEvent(lx) && u.refs[0].name === lx.pk.name;
    if (depth < 3) roles[x.name] ||= { role: opts.roles?.[x.name] || (event ? 'fold' : 'dim'), can: lx.ups.length > 0 };
    if (depth < 3 && roles[x.name].role === 'fold' && !from.some(y => y.t === x)) {
      const b = `h${from.length}`; from.push({ t: x, a: b, up: a, via: u, join: `LEFT JOIN ${name(x)} ${b} ON ${b}.${name(u.refs[0])} = ${a}.${name(u.cols[0])}` });
      absorb(lx, b, true); walk(lx, b, new Set([...been, x]), depth + 1); continue;
    }
    if (u.refs[0].name !== lx.pk.name) continue;
    const d = dimFor(x), said = snake(u.cols[0].name).replace(/_?(?:id|no|code)$/, '') || one(x.name), n = colName(`${links.some(y => y.d === d) && said === one(x.name) ? `${one(l.t.name)}_` : ''}${said}_key`);
    links.push({ d, n, sql: `${a}.${name(u.cols[0])}`, alias: `d${links.length}`, via: a === 'f' ? '' : l.t.name, optional: !u.cols[0].notnull });
  } };
  walk(main, 'f', new Set([t]), 0);

  // 날짜: 기록 자신의 것이 먼저, 없으면 펼쳐 넣은 표의 것
  const main_date = dates.find(x => x.when && !x.deep) || dates.find(x => x.when) || dates[0] || null;
  const apart = dims.find(d => isEvent(L(d.t)));
  if (!main_date && apart) say('조심', `날짜가 ${apart.t.name}에 있어서 월별로 바로 볼 수 없어요.`, `아래 “기록 안에 펼치기”에서 ${apart.t.name}을(를) 켜면 날짜와 상태가 기록 표에 들어와요.`);
  else if (!main_date) say('조심', '언제 일어났는지 적은 칸이 없어요.', '날짜가 없으면 월별·일별로 볼 수 없어요. 원본 표에 만든 시각을 남기는 것이 먼저예요.');
  const qty = measures.find(m => /^(?:.*_)?(?:quantity|qty|수량)$/.test(bare(m.n))), unit = measures.find(m => /unit|단가|^price$/.test(bare(m.n)));
  if (qty && unit && !measures.some(m => /^(?:.*_)?(?:amount|total)/.test(bare(m.n)))) { const n = colName('amount'); measures.push({ n, type: 'NUMERIC(18,2)', sql: `${qty.sql} * ${unit.sql}`, add: true, made: true, note: `${qty.n} × ${unit.n}` }); say('만듦', `\`${n}\` = \`${qty.n}\` × \`${unit.n}\` 칸을 새로 만들었어요.`, '자주 쓰는 계산을 미리 해 두면, 사람마다 다르게 계산하는 일이 없어져요.'); }
  for (const m of measures.filter(m => m.add === false)) say('조심', `\`${m.n}\`은(는) 더하면 안 되는 숫자예요.`, /balance|stock|잔액|재고/.test(m.n) ? '그 순간의 남은 양이라서, 날짜끼리 더하면 뜻이 없어져요. 마지막 날의 값이나 평균을 보세요.' : '한 개의 값이나 점수라서, 더하지 말고 평균을 내거나 수량을 곱해서 쓰세요.');
  for (const d of dims) { if (d.dropped.length) say('뺌', `${d.table}에서 ${d.dropped.map(x => `\`${x}\``).join(', ')}을(를) 뺐어요.`, '개인정보예요. 번호만 있으면 사람 수를 세거나 나눠 볼 수 있어요.'); if (d.folded.length) say('합침', `${d.folded.join(', ')}을(를) ${d.table} 안에 합쳤어요.`, '표를 하나 덜 이어도 돼요. 같은 글자가 되풀이되지만, 분석용 표에서는 읽기 쉬운 쪽이 더 나아요.'); }
  for (const x of from.slice(1)) say('합침', `${x.t.name}의 날짜와 상태를 기록 표 안에 펼쳐 넣었어요.`, `${calls(t)} 하나마다 ${j(calls(x.t), '은는')} 하나뿐이라 줄이 불어나지 않아요.`);
  const more = doc.tables.filter(x => x !== t && L(x).ups.some(u => u.to === t));
  if (more.length) say('따로', `${more.map(x => x.name).join(', ')}은(는) 넣지 않았어요.`, `${calls(t)} 하나에 여러 줄이 달릴 수 있어서, 이으면 금액이 불어나요. 그 기록은 따로 분석용 표를 만드세요.`);
  const twins = links.filter(l => links.some(o => o !== l && o.d === l.d));
  if (twins.length) say('합침', `${[...new Set(twins.map(l => l.d.table))].join(', ')} 하나를 ${twins.map(l => `\`${l.n}\``).join(', ')}(으)로 여러 번 이어요.`, '같은 설명 표를 다른 뜻으로 쓰는 거예요 (보낸 계좌, 받은 계좌). 표를 두 개 만들 필요가 없어요.');

  // ── SQL ──
  const day = main_date && `(${main_date.sql})::date`, dateKey = (x) => `COALESCE(TO_CHAR(${x}, 'YYYYMMDD')::int, -1)`, dimDate = main_date && fresh('dim_date'), line = (l) => l.map(([c, note], i) => `  ${c}${i < l.length - 1 ? ',' : ''}${note ? `  -- ${note.replace(/\s*\n\s*/g, ' ')}` : ''}`).join('\n');
  const own = (d) => [[`${d.key} BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY`, '이 표만의 번호'], [`${d.natural} ${d.idType}${d.history ? '' : ' UNIQUE'}`, `원래 표(${d.t.name})의 번호`], ...d.cols.map(c => [`${c.n} ${c.type}`, c.note]), ...(d.history ? [['valid_from DATE NOT NULL', '이 값이 맞기 시작한 날'], ['valid_to DATE NOT NULL', '이 날 전까지 맞음'], ['is_current BOOLEAN NOT NULL', '지금 값인가']] : [])];
  const DATE_COLS = [['date_key INT PRIMARY KEY', '20261226처럼 적은 날짜'], ['full_date DATE UNIQUE', ''], ['year INT', ''], ['quarter INT', ''], ['month INT', ''], ['month_start DATE', '그달 1일'], ['weekday INT', '1 월요일 … 7 일요일'], ['weekday_name TEXT', ''], ['is_weekend BOOLEAN', '']];
  const factCols = [...(main_date ? [[`date_key INT NOT NULL REFERENCES ${dimDate}(date_key)`, main_date.note || main_date.n]] : []), ...links.map(l => [`${l.n} BIGINT NOT NULL REFERENCES ${l.d.table}(${l.d.key})`, l.d.says]), ...attrs.map(c => [`${c.n} ${c.type}${c.own ? ' UNIQUE' : ''}`, c.own ? `${c.note} (같은 줄이 두 번 들어가지 않게)` : c.note]), ...dates.map(c => [`${c.n} ${c.type}`, c.note]), ...measures.map(m => [`${m.n} ${stored(m.type)}`, [m.note, m.add === false ? '더하지 말 것' : ''].filter(Boolean).join(' · ')])];
  const own_id = attrs.find(c => c.own), parts = { date: main_date ? `CREATE TABLE ${dimDate} (  -- 날짜\n${line(DATE_COLS)}\n);` : '', dims: Object.fromEntries(dims.map(d => [d.table, `CREATE TABLE ${d.table} (  -- ${d.says}${d.history ? ' (바뀐 이력 남김)' : ''}\n${line(own(d))}\n);`])), fact: `CREATE TABLE ${factName} (  -- 한 줄 = ${calls(t)} 하나\n${line(factCols)}\n);` };
  const create = [...(parts.date ? [parts.date] : []), ...Object.values(parts.dims), parts.fact].join('\n\n');
  const source = (d) => `FROM ${name(d.t)} s${d.lookups.slice(1).map(x => `\n${x.join}`).join('')}`, vals = (d) => [`s.${name(d.id)}`, ...d.cols.map(c => c.sql)], heads = (d) => [d.natural, ...d.cols.map(c => c.n)], unknown = (d) => `INSERT INTO ${d.table} (${[d.key, ...d.cols.filter(c => c.text && !c.set && !(c.size && c.size < 2)).slice(0, 1).map(c => c.n), ...(d.history ? ['valid_from', 'valid_to', 'is_current'] : [])].join(', ')}) VALUES (${['-1', ...d.cols.filter(c => c.text && !c.set && !(c.size && c.size < 2)).slice(0, 1).map(() => "'모름'"), ...(d.history ? ["'1900-01-01'", "'9999-12-31'", 'true'] : [])].join(', ')}) ON CONFLICT DO NOTHING;`;
  const loadDim = (d) => [`-- ${d.says}: ${d.history ? '바뀐 줄은 끝내고 새 줄을 더한다' : '있으면 고치고 없으면 넣는다'}\n${unknown(d)}`, ...(d.history ? [
    ...(d.cols.length ? [`UPDATE ${d.table} d SET valid_to = :'day', is_current = false\nFROM (SELECT ${vals(d).map((v, i) => `${v} AS c${i}`).join(', ')}\n${source(d)}) n\nWHERE d.${d.natural} = n.c0 AND d.is_current\n  AND (${d.cols.map(c => `d.${c.n}`).join(', ')}) IS DISTINCT FROM (${d.cols.map((_, i) => `n.c${i + 1}`).join(', ')});`] : []),
    `INSERT INTO ${d.table} (${heads(d).join(', ')}, valid_from, valid_to, is_current)\nSELECT ${vals(d).join(', ')},\n  CASE WHEN EXISTS (SELECT 1 FROM ${d.table} o WHERE o.${d.natural} = s.${name(d.id)}) THEN :'day'::date ELSE '1900-01-01' END, '9999-12-31', true\n${source(d)}\nWHERE NOT EXISTS (SELECT 1 FROM ${d.table} o WHERE o.${d.natural} = s.${name(d.id)} AND o.is_current);`]
    : [`INSERT INTO ${d.table} (${heads(d).join(', ')})\nSELECT ${vals(d).join(', ')}\n${source(d)}\nON CONFLICT (${d.natural}) DO ${d.cols.length ? `UPDATE SET ${d.cols.map(c => `${c.n} = EXCLUDED.${c.n}`).join(', ')}` : 'NOTHING'};`])].join('\n');
  const chain = from.map(x => (x.join ? `\n${x.join}` : `FROM ${name(x.t)} f`)).join('');
  const loadDate = main_date && `-- 날짜: 기록이 있는 날부터 있는 날까지 하루에 한 줄\nINSERT INTO ${dimDate} (date_key) VALUES (-1) ON CONFLICT DO NOTHING;\nINSERT INTO ${dimDate}\nSELECT TO_CHAR(d, 'YYYYMMDD')::int, d::date, EXTRACT(YEAR FROM d), EXTRACT(QUARTER FROM d), EXTRACT(MONTH FROM d), DATE_TRUNC('month', d)::date, EXTRACT(ISODOW FROM d), (ARRAY['월','화','수','목','금','토','일'])[EXTRACT(ISODOW FROM d)::int], EXTRACT(ISODOW FROM d) > 5\nFROM (SELECT MIN(${day}) AS a, MAX(${day}) AS b\n${chain}) r, GENERATE_SERIES(r.a::timestamp, r.b::timestamp, INTERVAL '1 day') d\nON CONFLICT DO NOTHING;`;
  const joins = links.map(l => `\nLEFT JOIN ${l.d.table} ${l.alias} ON ${l.alias}.${l.d.natural} = ${l.sql}${l.d.history ? (day ? ` AND ${day} >= ${l.alias}.valid_from AND ${day} < ${l.alias}.valid_to` : ` AND ${l.alias}.is_current`) : ''}`).join('');
  const insert = (where) => `INSERT INTO ${factName}\nSELECT ${[...(main_date ? [dateKey(main_date.sql)] : []), ...links.map(l => `COALESCE(${l.alias}.${l.d.key}, -1)`), ...attrs.map(c => c.sql), ...dates.map(c => c.sql), ...measures.map(m => m.sql)].join(',\n  ')}\n${chain}${joins}${where};`;
  const dimsSql = [...(loadDate ? [loadDate] : []), ...dims.map(loadDim)].join('\n\n');
    const factFill = `-- 기록: 비우고 전부 다시 넣는다 (처음 한 번)\nTRUNCATE ${factName};\n${insert('')}`;
  const factDaily = main_date ? `-- 기록: 그날 것만 지우고 다시 넣는다 (몇 번을 돌려도 같다)${own_id ? '. 날짜가 고쳐진 기록은 옛 날짜의 것도 지운다' : ''}\nDELETE FROM ${factName} WHERE date_key = TO_CHAR(:'day'::date, 'YYYYMMDD')::int${own_id ? `\n  OR ${own_id.n} IN (SELECT ${own_id.sql}\n${chain}\nWHERE ${day} = :'day')` : ''};\n${insert(`\nWHERE ${day} = :'day'`)}` : '';
  const daily = main_date ? `${dimsSql}\n\n${factDaily}` : '', fill = `${dimsSql}\n\n${factFill}`, fills = { date: loadDate || '', dims: Object.fromEntries(dims.map(d => [d.table, loadDim(d)])), fact: factFill, daily: factDaily };
  const total = measures.find(m => m.made) || measures.find(m => m.add) || null;
  return { doc, fact: { table: factName, says: calls(t), source: t.name, measures, attrs, dates, links, date: main_date }, dims, dimDate, roles, notes, from, parts, fills, ddl: create, fill, daily, total, chain, source: { sum: total && `SUM(${total.sql})` } };
}

export const withDay = (sql, day) => sql.replaceAll(":'day'", `'${day}'`);
const pretty = (d) => { const l = d.cols.filter(c => c.set || c.text); return l.find(c => c.set && c.from === d.t) || l.find(c => /city|region|categor|grade|level|type|kind|도시|분류|등급/.test(c.n)) || l[0] || null; };

/** 같은 물음을 두 방식으로: {ask, before, after, joins: [앞, 뒤]}. 나눠 볼 것이 없으면 날짜별 합계만 */
export function compareSql(m, linkName = '') {
  const l = m.fact.links.find(x => x.n === linkName) || [...m.fact.links].map(x => [x, pretty(x.d)]).filter(([, c]) => c).sort((a, b) => (b[0].via ? 1 : 0) + b[0].d.lookups.length - (a[0].via ? 1 : 0) - a[0].d.lookups.length)[0]?.[0], c = l && pretty(l.d), d = m.fact.date, sum = m.total ? m.source.sum : 'COUNT(*)', sum2 = m.total ? `SUM(f.${m.total.n})` : 'COUNT(*)', what = m.total ? `${m.total.note && !m.total.made ? m.total.note : m.total.n} 합계` : '건수';
  if (!c && !d) return null;
  const hop = c && l.d.lookups.slice(0, Math.max(1, l.d.lookups.findIndex(x => x.t === c.from) + 1)), need = [];
  if (c) { const last = hop.at(-1); for (let x = last; x?.via; x = l.d.lookups.find(y => x.join.endsWith(`= ${y.a}.${name(x.via.cols[0])}`))) need.unshift(x); }
  const soft = c?.text && !c.set && !(c.size && c.size < 2), said = (x) => (soft ? `COALESCE(${x}, '모름')` : x);      // 이어진 것이 없거나 비어 있으면 둘 다 ‘모름’으로
  const month = d && `DATE_TRUNC('month', ${d.sql})::date`, oldHeads = [...(d ? [`${month} AS month`] : []), ...(c ? [`${said(c.sql)} AS ${c.n}`] : [])];
  const usedHeads = m.chain.split('\n').slice(1).filter(j => { const a = /JOIN \S+ (h\d+) /.exec(j)?.[1]; return new RegExp(`\\b${a}\\.`).test([...oldHeads, sum, c ? l.sql : ''].join(' ')) || m.chain.split(`${a}.`).length > 2; });
  const before = `SELECT ${[...oldHeads, `${sum} AS total`].join(', ')}\n${m.chain.split('\n')[0]}${usedHeads.map(x => `\n${x}`).join('')}${c ? `\nLEFT JOIN ${name(l.d.t)} s ON s.${name(l.d.id)} = ${l.sql}${need.map(x => `\n${x.join}`).join('')}` : ''}\nGROUP BY ${oldHeads.map((_, i) => i + 1).join(', ')}\nORDER BY ${oldHeads.map((_, i) => i + 1).join(', ')};`;
  const after = `SELECT ${[...(d ? ['d.month_start AS month'] : []), ...(c ? [`${said(`x.${c.n}`)} AS ${c.n}`] : []), `${sum2} AS total`].join(', ')}\nFROM ${m.fact.table} f${d ? `\nJOIN ${m.dimDate} d ON d.date_key = f.date_key` : ''}${c ? `\nJOIN ${l.d.table} x ON x.${l.d.key} = f.${l.n}` : ''}\nGROUP BY ${oldHeads.map((_, i) => i + 1).join(', ')}\nORDER BY ${oldHeads.map((_, i) => i + 1).join(', ')};`;
  return { ask: [d && '달마다', c && `${l.d.says}의 ${c.note?.split(/[:(,]/)[0] || c.n}별로`, what].filter(Boolean).join(' '), before, after, joins: [before, after].map(s => (s.match(/JOIN/g) || []).length) };
}
/** 잘 옮겨졌나: [{what, sql}] 한 줄 두 칸(원본, 분석용) */
export function checksSql(m) {
  return [{ what: '줄 수', sql: `SELECT (SELECT COUNT(*) FROM ${m.chain.split('\n')[0].slice(5).replace(/ f$/, '')}), (SELECT COUNT(*) FROM ${m.fact.table})` }, ...m.fact.measures.filter(x => x.add).map(x => ({ what: `${x.n} 합계`, sql: `SELECT (SELECT COALESCE(SUM(${x.sql}), 0) ${m.chain.replaceAll('\n', ' ')}), (SELECT COALESCE(SUM(${x.n}), 0) FROM ${m.fact.table})` }))];
}
/** 설명이 바뀌면 지난 기록은 어떻게 되나: 가장 많이 나온 하나의 값을 바꾼 뒤 다시 채운다. 보여 줄 것이 없으면 null */
export function changeDemo(ddl, table, opts, dimTable, day) {
  const run = (history) => design(ddl, table, { ...opts, history: history ? [...new Set([...(opts.history || []), dimTable])] : (opts.history || []).filter(x => x !== dimTable) }), keep = run(true), over = run(false), l = keep.fact.links.find(x => x.d.table === dimTable), c = l && l.d.cols.filter(x => x.from === l.d.t && (x.set?.length > 1 && x.set.every(v => typeof v === 'string') || (x.text && !x.set && !(x.size && x.size < 6)))).sort((a, b) => (/city|region|grade|level|도시|등급/.test(b.n) ? 1 : 0) - (/city|region|grade|level|도시|등급/.test(a.n) ? 1 : 0) || (b.set ? 1 : 0) - (a.set ? 1 : 0))[0];
  if (!c || !keep.fact.date) return null;
  const sum = keep.total ? `SUM(f.${keep.total.n})` : 'COUNT(*)', id = `(SELECT d.${l.d.natural} FROM ${l.d.table} d JOIN ${keep.fact.table} f ON f.${l.n} = d.${l.d.key} WHERE d.${c.n} IS NOT NULL AND d.${l.d.key} > 0 GROUP BY 1 ORDER BY COUNT(*) DESC, 1 LIMIT 1)`;
  const other = c.set ? `CASE WHEN ${name(c.col)} = '${c.set[0]}' THEN '${c.set[1]}' ELSE '${c.set[0]}' END` : "'새로운값'";
  const next = new Date(Date.parse(day) + 86400000).toISOString().slice(0, 10);      // 다음 날 바뀐 것으로 본다
  const steps = (m) => [m.ddl, withDay(m.fill, day), `CREATE TEMP TABLE who ON COMMIT DROP AS SELECT ${id} AS id`, { ask: `SELECT id FROM who` }, { ask: `SELECT d.${c.n}, ${sum} AS total FROM ${m.fact.table} f JOIN ${l.d.table} d ON d.${l.d.key} = f.${l.n} WHERE d.${l.d.natural} = (SELECT id FROM who) GROUP BY 1` }, `UPDATE ${name(l.d.t)} SET ${name(c.col)} = ${other} WHERE ${name(l.d.id)} = (SELECT id FROM who)`, withDay(m.fill, next), { ask: `SELECT d.${c.n}, ${sum} AS total FROM ${m.fact.table} f JOIN ${l.d.table} d ON d.${l.d.key} = f.${l.n} WHERE d.${l.d.natural} = (SELECT id FROM who) GROUP BY 1 ORDER BY 1` }, { ask: `SELECT ${[l.d.key, l.d.natural, c.n, ...(m === keep ? ['valid_from', 'valid_to', 'is_current'] : [])].join(', ')} FROM ${l.d.table} WHERE ${l.d.natural} = (SELECT id FROM who) ORDER BY 1` }];
  return { col: c.n, says: l.d.says, keep: steps(keep), over: steps(over) };
}

// ── 여러 기록을 함께 (같은 설명 표를 나눠 쓴다) ─────────────────
/** → {marts, dims, ddl, fill, daily, bus: {facts, rows: [{dim, says, uses: [칸 이름 | '']}]}, across} 또는 {why} */
export function designMany(ddl, tables, opts = {}) {
  const marts = tables.map(t => design(ddl, t, opts));
  if (marts.some(m => m.why)) return { why: marts.find(m => m.why).why };
  const once = (pick) => { const seen = new Map(); for (const m of marts) for (const [k, v] of Object.entries(pick(m))) if (!seen.has(k)) seen.set(k, v); return [...seen.values()]; }, dims = [...new Map(marts.flatMap(m => m.dims).map(d => [d.table, d])).values()], dated = marts.filter(m => m.fact.date), join = (l) => l.filter(Boolean).join('\n\n');
  const rows = [...(dated.length ? [{ dim: dated[0].dimDate, says: '날짜', uses: marts.map(m => (m.fact.date ? 'date_key' : '')) }] : []), ...dims.map(d => ({ dim: d.table, says: d.says, uses: marts.map(m => m.fact.links.filter(l => l.d.table === d.table).map(l => l.n).join(', ')) }))].sort((a, b) => b.uses.filter(Boolean).length - a.uses.filter(Boolean).length);
  const loads = (f) => join([...dated.map(m => m.fills.date), ...once(m => m.fills.dims), ...marts.map(m => m.fills[f])]);
  return { marts, dims, ddl: join([dated[0]?.parts.date, ...once(m => m.parts.dims), ...marts.map(m => m.parts.fact)]), fill: loads('fact'), daily: dated.length === marts.length ? loads('daily') : '', bus: { facts: marts.map(m => ({ table: m.fact.table, says: m.fact.says })), rows }, across: acrossSql(marts, rows) };
}
/** 두 기록을 나란히 보는 법: 따로 더해서 합친다. 바로 이으면 불어난다는 것도 보여 준다. 함께 쓰는 설명 표가 없으면 null */
function acrossSql([a, b], rows) {
  const both = b && rows.find(r => r.says !== '날짜' && r.uses[0] && r.uses[1]); if (!b) return null;
  const sum = (m, x) => (m.total ? `SUM(${x}.${m.total.n})` : 'COUNT(*)'), said = (m) => `${m.fact.says} ${m.total ? m.total.n : '건수'}`, key = (m) => both && m.fact.links.find(l => l.d.table === both.dim).n;
  const right = a.fact.date && b.fact.date ? `WITH a AS (\n  SELECT d.month_start AS month, ${sum(a, 'f')} AS total\n  FROM ${a.fact.table} f JOIN ${a.dimDate} d ON d.date_key = f.date_key\n  GROUP BY 1\n), b AS (\n  SELECT d.month_start AS month, ${sum(b, 'f')} AS total\n  FROM ${b.fact.table} f JOIN ${b.dimDate} d ON d.date_key = f.date_key\n  GROUP BY 1\n)\nSELECT COALESCE(a.month, b.month) AS month, a.total AS ${a.fact.table}, b.total AS ${b.fact.table}\nFROM a FULL JOIN b ON b.month = a.month\nORDER BY 1;` : '';
  return { said: [said(a), said(b)], right, by: both?.says || '', wrong: both ? `SELECT ${sum(a, 'a')} AS ${a.fact.table}, ${sum(b, 'b')} AS ${b.fact.table}\nFROM ${a.fact.table} a\nJOIN ${b.fact.table} b ON b.${key(b)} = a.${key(a)};` : '', truth: `SELECT (SELECT ${sum(a, 'a')} FROM ${a.fact.table} a) AS ${a.fact.table}, (SELECT ${sum(b, 'b')} FROM ${b.fact.table} b) AS ${b.fact.table};` };
}

// ── 요약 표 ─────────────────────────────────────────────────
/** 하루에 한 번 미리 더해 두는 표. by: 나눠 볼 설명 표의 칸 [기록 표의 연결 이름]. 날짜가 없으면 null */
export function summaryOf(m, by) {
  if (!m.fact.date) return null;
  const picks = (by || [m.fact.links.map(l => [l, pretty(l.d)]).find(([, c]) => c)?.[0].n].filter(Boolean)).map(n => m.fact.links.find(l => l.n === n)).filter(Boolean).map((l, i) => ({ l, c: pretty(l.d), a: `x${i}` })).filter(x => x.c), adds = m.fact.measures.filter(x => x.add), people = m.fact.links.find(l => PEOPLE.test(l.d.t.name));
  const used = new Set(['date_key', 'row_count', ...adds.map(x => bare(x.n))]), heads = picks.map(p => { let n = bare(p.c.n), i = 2; while (used.has(n)) n = `${bare(p.c.n)}_${i++}`; used.add(n); const soft = p.c.text && !p.c.set && !(p.c.size && p.c.size < 2); return { ...p, n: plain(n), sql: soft ? `COALESCE(${p.a}.${p.c.n}, '모름')` : `${p.a}.${p.c.n}` }; });
  const table = `agg_daily_${bare(m.fact.table).replace(/^fact_/, '')}`.slice(0, 60), cols = [['date_key INT NOT NULL', '날짜'], ...heads.map(h => [`${h.n} ${h.c.type}`, h.l.d.says]), ['row_count BIGINT NOT NULL', '건수'], ...adds.map(x => [`${x.n} NUMERIC`, '합계'])];
  const make = (where) => `INSERT INTO ${table}\nSELECT f.date_key, ${[...heads.map(h => h.sql), 'COUNT(*)', ...adds.map(x => `SUM(f.${x.n})`)].join(', ')}\nFROM ${m.fact.table} f${heads.map(h => `\nJOIN ${h.l.d.table} ${h.a} ON ${h.a}.${h.l.d.key} = f.${h.l.n}`).join('')}${where}\nGROUP BY ${['f.date_key', ...heads.map((_, i) => i + 2)].join(', ')};`, key = `TO_CHAR(:'day'::date, 'YYYYMMDD')::int`;
  const what = m.total?.add ? m.total.n : '', head = heads.length ? `${heads[0].n}, ` : '', from = (t, h) => `SELECT d.month_start AS month, ${h}${what ? `SUM(t.${what})` : t === table ? 'SUM(t.row_count)' : 'COUNT(*)'} AS total\nFROM ${t} t\nJOIN ${m.dimDate} d ON d.date_key = t.date_key`;
  return { table, by: heads.map(h => h.l.n), says: ['날짜', ...heads.map(h => `${h.l.d.says}의 ${h.c.n}`)].join(' × '), ddl: `CREATE TABLE ${table} (  -- 하루 × ${heads.map(h => h.c.n).join(' × ') || '전체'}마다 한 줄\n${cols.map(([c, n], i) => `  ${c}${i < cols.length - 1 ? ',' : ''}  -- ${n}`).join('\n')}\n);`, fill: `TRUNCATE ${table};\n${make('')}`, daily: `-- 기록 표를 채운 다음에 돌린다\nDELETE FROM ${table} WHERE date_key = ${key};\n${make(`\nWHERE f.date_key = ${key}`)}`,
    sizes: `SELECT (SELECT COUNT(*) FROM ${m.fact.table}), (SELECT COUNT(*) FROM ${table})`, big: `${from(m.fact.table, heads.length ? `${heads[0].sql} AS ${heads[0].n}, ` : '')}${heads.length ? `\nJOIN ${heads[0].l.d.table} ${heads[0].a} ON ${heads[0].a}.${heads[0].l.d.key} = t.${heads[0].l.n}` : ''}\nGROUP BY ${heads.length ? '1, 2' : '1'}\nORDER BY ${heads.length ? '1, 2' : '1'};`, small: `${from(table, head)}\nGROUP BY ${heads.length ? '1, 2' : '1'}\nORDER BY ${heads.length ? '1, 2' : '1'};`,
    people: people ? { says: people.d.says, sql: `SELECT month, SUM(n) AS "날마다 센 것을 더함", MAX(m) AS "한 달을 통째로 셈"\nFROM (\n  SELECT d.month_start AS month, d.full_date, COUNT(DISTINCT f.${people.n}) AS n,\n    (SELECT COUNT(DISTINCT g.${people.n}) FROM ${m.fact.table} g JOIN ${m.dimDate} e ON e.date_key = g.date_key WHERE e.month_start = d.month_start) AS m\n  FROM ${m.fact.table} f JOIN ${m.dimDate} d ON d.date_key = f.date_key\n  WHERE d.full_date IS NOT NULL\n  GROUP BY 1, 2\n) x\nGROUP BY 1\nORDER BY 1;` } : null };
}
