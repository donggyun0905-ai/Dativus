// 내 ERD로 연습하기: CREATE TABLE을 읽어 표를 만들고 예시 줄을 채우고, 표의 모양에 맞는 문제를 낸다.
import { bare, dialectOf, findColumn, findTable, onlyCode, readDdl, same } from './ddlRead.js';

const rawName = (tok) => tok.text;
const q = (v) => (v === null ? 'NULL' : typeof v === 'number' || typeof v === 'boolean' ? String(v) : `'${String(v).replaceAll("'", "''")}'`);
export const isInt = (type) => /^(?:BIG|SMALL|TINY|MEDIUM)?INT(?:EGER|2|4|8)?\b|SERIAL/i.test(type), isNum = (type) => isInt(type) || /^(?:DEC|NUM|FLOAT|DOUBLE|REAL|MONEY)/i.test(type), isTime = (type) => /^(?:DATE|TIMESTAMP)/i.test(type), isText = (type) => /^(?:VAR)?CHAR|^CHARACTER|^TEXT/i.test(type);

/** 스키마 이름을 뗀다 (자료를 두 벌 만들려면 이름이 자유로워야 한다) */
function unqualified(ddl) {
  const doc = readDdl(ddl), owners = new Set(doc.tables.filter(t => t.full < t.tok.s).map(t => bare(ddl.slice(t.full, t.tok.s).replace(/\.\s*$/, '').trim()).toLowerCase()));
  for (const o of doc.others) if (o.toks[1]?.up === 'SCHEMA') { const n = o.toks.slice(2).find(x => !['IF', 'NOT', 'EXISTS'].includes(x.up)); if (n) owners.add(bare(n.text).toLowerCase()); }
  if (!owners.size) return { doc, ddl };
  const toks = doc.all.filter(t => t.kind !== 'comment'), cuts = toks.filter((t, i) => (t.kind === 'word' || t.kind === 'name') && toks[i + 1]?.text === '.' && owners.has(bare(t.text).toLowerCase()) && toks[i - 1]?.text !== '.').map(t => [t.s, toks[toks.indexOf(t) + 1].e]);
  for (const t of toks) if (t.kind === 'string') { const m = /^'(?:"([^"]+)"|([\w$]+))\./.exec(t.text); if (m && owners.has((m[1] || m[2]).toLowerCase())) cuts.push([t.s + 1, t.s + m[0].length]); }      // nextval('public.a_id_seq')
  cuts.sort((a, b) => a[0] - b[0]);
  const out = cuts.reverse().reduce((s, [a, b]) => s.slice(0, a) + s.slice(b), ddl);
  return { doc: readDdl(out), ddl: out };
}

/** 연습할 수 없는 까닭. 없으면 '' */
export function cannot(ddl) {
  const doc = readDdl(ddl);
  if (doc.errors.length) return `이 ERD의 SQL이 덜 끝났어요: ${doc.errors[0]}.`;
  if (!doc.tables.length) return '이 ERD에는 표가 없어요.';
  if (/ENGINE\s*=\s*\w*(?:MergeTree|Kafka)|\bLowCardinality\s*\(/i.test(ddl)) return 'ClickHouse로 적은 표는 아직 연습장에서 열지 못해요. 여기서 도는 것은 PostgreSQL이에요.';
  return '';
}
const ORACLE = /\b(?:N?VARCHAR2|NUMBER|SYSDATE|SYSTIMESTAMP|CLOB)\b/i, SIMPLE = /^[a-z_][a-z0-9_]*$/, RESERVED = /^(?:user|order|group|table|select|from|where|check|default|desc|asc|limit|offset|end|case|to|in|is|not|and|or|all|any|both|column|constraint|primary|references|unique|using|when|with)$/;
const RESERVED_MORE = /^(?:analyse|analyze|array|as|asymmetric|authorization|binary|cast|collate|collation|concurrently|create|cross|current_\w+|deferrable|distinct|do|else|except|false|fetch|for|foreign|freeze|full|grant|having|ilike|initially|inner|intersect|into|isnull|join|lateral|leading|left|like|localtime|localtimestamp|natural|notnull|null|on|only|outer|overlaps|placing|returning|right|session_user|similar|some|symmetric|tablesample|then|trailing|true|union|variadic|verbose|window)$/;
const quoted = (name) => { const low = name.toLowerCase(); return SIMPLE.test(low) && !RESERVED.test(low) && !RESERVED_MORE.test(low) ? low : `"${low.replaceAll('"', '""')}"`; };
/** MySQL·오라클의 종류 → PostgreSQL의 종류 */
function pgType(type, oracle) {
  const t = type.trim(), [, p, sc] = /\(\s*(\d+)[^,)]*(?:,\s*(\d+))?/.exec(t) || [], is = (re) => re.test(t);
  if (is(/^N?VARCHAR/i)) return p ? `VARCHAR(${p})` : 'TEXT';
  if (is(/^N?CHAR/i)) return `CHAR(${p || 1})`;
  if (is(/^NUMBER/i)) return sc > 0 ? `NUMERIC(${p},${sc})` : !p ? 'NUMERIC' : p <= 9 ? 'INTEGER' : p <= 18 ? 'BIGINT' : `NUMERIC(${p})`;
  if (is(/^(?:DEC|NUMERIC)/i)) return p ? `NUMERIC(${p},${sc || 0})` : 'NUMERIC';
  if (is(/^(?:TINYINT\s*\(\s*1\s*\)|BOOL|BIT)/i)) return 'BOOLEAN';
  if (is(/^(?:TINY|SMALL)INT/i)) return 'SMALLINT';
  if (is(/^BIGINT/i)) return 'BIGINT';
  if (is(/^(?:MEDIUM)?INT|^YEAR/i)) return 'INTEGER';
  if (is(/^(?:FLOAT|DOUBLE|REAL|BINARY_)/i)) return 'DOUBLE PRECISION';
  if (is(/^DATETIME|^TIMESTAMP/i) || (oracle && is(/^DATE/i))) return 'TIMESTAMP';                 // 오라클의 DATE에는 시각도 들어 있다
  if (is(/^(?:DATE|TIME)$|^TIME\b/i)) return is(/^DATE/i) ? 'DATE' : 'TIME';
  if (is(/BLOB|^RAW|BINARY/i)) return 'BYTEA';
  if (is(/^JSON/i)) return 'JSONB';
  if (is(/^INTERVAL/i)) return 'INTERVAL';
  return 'TEXT';
}

/** MySQL·오라클로 적은 것을 PostgreSQL로 옮긴다. 표·칸·키·정해진 값만 옮기고 나머지 조건은 뺀다. → {ddl, from} (옮길 것이 없으면 from은 '') */
export function forGym(source) {
  const oracle = ORACLE.test(onlyCode(source)), from = oracle ? '오라클' : dialectOf(source) === 'mysql' ? 'MySQL' : '';
  if (!from) return { ddl: source, from };
  const { doc } = unqualified(source), say = (note) => note.replace(/\s*\n\s*/g, ' ');
  const parts = doc.tables.map(t => {
    const pks = t.columns.filter(c => c.col.pk).map(c => quoted(c.col.name));
    const lines = t.columns.map(({ col }) => {
      const set = choices(doc, t, col, true), kind = doc.sql.slice(col.typeS, col.typeE), type = /^(?:ENUM|SET)/i.test(kind) ? 'TEXT' : pgType(kind, oracle);
      return [`  ${quoted(col.name)} ${type}${col.notnull && !col.pk ? ' NOT NULL' : ''}${col.unique || col.uniqueElsewhere ? ' UNIQUE' : ''}${set && type !== 'BOOLEAN' ? ` CHECK (${quoted(col.name)} IN (${set.map(q).join(', ')}))` : ''}`, say(col.note || '')];
    });
    if (pks.length) lines.push([`  PRIMARY KEY (${pks.join(', ')})`, '']);
    for (const c of t.constraints) if (c.con.type === 'unique' && c.con.cols.length > 1) lines.push([`  UNIQUE (${c.con.cols.map(x => quoted(x.name)).join(', ')})`, '']);
    return `CREATE TABLE ${quoted(t.name)} (${t.note ? `  -- ${say(t.note)}` : ''}\n${lines.map(([l, note], i) => l + (i < lines.length - 1 ? ',' : '') + (note ? `  -- ${note}` : '')).join('\n')}\n);`;
  });
  const links = doc.tables.flatMap(t => keysOf(doc, t).filter(k => k.cols.length === k.refs.length).map(k => `ALTER TABLE ${quoted(t.name)} ADD FOREIGN KEY (${k.cols.map(c => quoted(c.name)).join(', ')}) REFERENCES ${quoted(k.to.name)} (${k.refs.map(c => quoted(c.name)).join(', ')});`));
  return { ddl: [...parts, ...links].join('\n'), from };
}
export const readForGym = (ddl) => unqualified(ddl).doc;

/** 외래 키들: {cols: [내 칸], to: 표, refs: [저쪽 칸]} */
export function keysOf(doc, t) {
  const out = [], add = (cols, ref) => {
    const to = ref && findTable(doc, ref.table);
    if (!to) return;
    const refs = ref.cols.length ? ref.cols.map(c => c.name) : to.columns.filter(c => c.col.pk).map(c => c.col.name);
    if (refs.length === cols.length) out.push({ cols: cols.map(c => findColumn(t, c)?.col).filter(Boolean), to, refs: refs.map(r => findColumn(to, r)?.col).filter(Boolean) });
  };
  for (const c of t.columns) if (c.col.ref) add([c.col.name], c.col.ref);
  for (const c of t.constraints) if (c.con.type === 'fk') add(c.con.cols.map(x => x.name), c.con.ref);
  for (const a of doc.alters) if (same(a.table, t.name)) for (const x of a.adds) if (x.con?.type === 'fk') add(x.con.cols.map(y => y.name), x.con.ref);
  return out;
}

/** CHECK (칸 BETWEEN 0 AND 2), CHECK (칸 >= 1 AND 칸 <= 5) → [작은 값, 큰 값]. 숫자 조건이 없으면 null */
function rangeOf(doc, t, col) {
  let lo = null, hi = null;
  for (const toks of [...t.items.map(i => i.toks), ...doc.alters.filter(a => same(a.table, t.name)).flatMap(a => a.adds.map(x => x.toks))]) {
    const k0 = toks.findIndex(x => x.up === 'CHECK');
    for (let k = Math.max(k0, 0); k0 >= 0 && k < toks.length; k++) {
      if (!same(bare(toks[k].text), col.name) || !['word', 'name'].includes(toks[k].kind)) continue;
      const n = (i) => (toks[i]?.kind === 'num' ? Number(toks[i].text) : NaN), op = toks[k + 1]?.text, eq = toks[k + 2]?.text === '=', v = n(k + (eq ? 3 : 2));
      if (toks[k + 1]?.up === 'BETWEEN' && Number.isFinite(n(k + 2)) && Number.isFinite(n(k + 4))) { lo = n(k + 2); hi = n(k + 4); } else if (op === '>' && Number.isFinite(v)) lo = eq ? v : v + 1; else if (op === '<' && Number.isFinite(v)) hi = eq ? v : v - 1;
    }
  }
  return lo === null && hi === null ? null : [lo ?? Math.min(0, hi), hi ?? null];
}

/** CREATE DOMAIN으로 이름 붙인 종류 → 원래 종류 */
export function baseOf(doc, type) {
  const d = doc.others.find(o => o.toks[1]?.up === 'DOMAIN' && o.toks[2] && same(bare(o.toks[2].text), bare(type.trim())));
  if (!d) return type;
  const from = d.toks[3]?.up === 'AS' ? 4 : 3, open = d.toks[from + 1]?.text === '(' ? d.toks.findIndex((x, i) => i > from && x.text === ')') : from;
  return doc.sql.slice(d.toks[from].s, d.toks[open].e);
}

/** 부모 표가 앞에 오게 */
function inOrder(doc) {
  const out = [], left = [...doc.tables];
  while (left.length) {
    const i = left.findIndex(t => keysOf(doc, t).every(k => k.to === t || out.includes(k.to)));
    out.push(...left.splice(Math.max(i, 0), 1));                // 서로 물고 있으면 하나를 먼저 (못 넣으면 까닭을 말한다)
  }
  return out;
}

/** 정해진 값들: CHECK (칸 IN (…)), ENUM, "대기, 완료" 같은 설명, DEFAULT */
export function choices(doc, t, col, strict) {
  const type = col.type || doc.sql.slice(col.typeS, col.typeE), made = doc.others.find(o => o.toks[0].up === 'CREATE' && o.toks[1]?.up === 'TYPE' && o.toks.some(x => x.up === 'ENUM') && same(bare(o.toks[2].text), bare(type.trim())));
  if (/^ENUM/i.test(type)) { const l = [...type.matchAll(/'((?:[^']|'')*)'|"([^"]*)"/g)].map(m => m[2] ?? m[1].replaceAll("''", "'")); return l.length ? l : null; }
  if (made) return made.toks.filter(x => x.kind === 'string').map(x => x.text.slice(1, -1));
  for (const toks of [...t.items.map(i => i.toks), ...doc.alters.filter(a => same(a.table, t.name)).flatMap(a => a.adds.map(x => x.toks))]) {
    for (let i = 0; i < toks.length; i++) {
      if (toks[i].up !== 'IN' && toks[i].up !== 'ANY') continue;
      let k = i - 1;
      while (k >= 0 && ['=', ')', ':'].includes(toks[k].text) || ['TEXT', 'NOT'].includes(toks[k].up)) k--;
      if (toks[i - 1]?.up === 'NOT' || !toks[k] || !same(bare(toks[k].text), col.name)) continue;
      const list = [];
      for (let j = i + 1, d = 0; j < toks.length; j++) { if (toks[j].text === '(') d++; else if (toks[j].text === ')' && --d === 0) break; else if (toks[j].kind === 'string') list.push(toks[j].text.slice(1, -1).replaceAll("''", "'")); else if (toks[j].kind === 'num') list.push(Number(toks[j].text)); }
      if (list.length) return list;
    }
  }
  if (strict || !isText(type)) return null;
  const said = /(?:^|:\s*)([\p{L}\p{N}_]+(?:\s*[,/|]\s*[\p{L}\p{N}_]+)+)\s*$/u.exec(col.note || '');
  if (said && /stat|type|kind|role|level|grade|상태|종류|구분/i.test(col.name)) return said[1].split(/\s*[,/|]\s*/);
  if (/status|state|상태/i.test(col.name)) { const d = col.def && /^'([^']+)'/.exec(doc.sql.slice(col.def.valueS, col.def.e)); return [...new Set([d?.[1] || 'active', 'done', 'cancelled'])]; }
  return null;
}

const LAST = '김이박최정강조윤장임', FIRST = ['하나', '두리', '세찬', '나래', '다온', '마루', '바다', '지우'], CITY = ['서울', '부산', '대구', '인천'], WORDS = ['봄', '여름', '가을', '겨울', '바람', '구름', '햇살', '별'];

export const sizeOf = (type) => Number(/\(\s*(\d+)/.exec(type)?.[1]) || (/^(?:N?CHAR|CHARACTER)$/i.test(type.trim()) ? 1 : 0);
const within = (c, v, R) => (!c.range || c.only || typeof v !== 'number' || (v >= c.range[0] && (c.range[1] === null || v <= c.range[1])) ? v : c.range[1] === null ? c.range[0] + R(100) : c.range[0] + R(Math.floor(c.range[1] - c.range[0]) + 1));
/** 한 칸의 값 하나. n: 몇 번째 줄(1부터), only: 겹치면 안 되나 */
function valueOf(type, col, n, only, R, today) {
  const name = col.name.toLowerCase(), size = sizeOf(type);
  if (/\]\s*$|\bARRAY\b/i.test(type)) return '{}';
  if (isInt(type)) return only ? n : /rating|score|star|평점|별점/.test(name) ? 1 + R(5) : /quantity|qty|count|stock|수량|개수/.test(name) ? 1 + R(9) : /price|amount|total|cost|fee|salary|가격|금액|요금/.test(name) ? (1 + R(60)) * 500 : /year/.test(name) ? 2023 + R(4) : /month/.test(name) ? 1 + R(12) : /age|나이/.test(name) ? 18 + R(45) : 1 + R(100);
  if (isNum(type)) { const scale = Number(/,\s*(\d+)/.exec(type)?.[1]) || 0, top = size ? 10 ** Math.min(size - scale, 9) - 1 : 1e9; return only ? n : Math.min(/price|amount|total|cost|fee|salary|가격|금액/.test(name) ? (1 + R(60)) * 500 : /rate|ratio|rating|score/.test(name) ? 1 + R(5) : 1 + R(100), top); }
  if (/^BOOL/i.test(type)) return R(3) > 0;
  if (isTime(type)) { const d = new Date(Date.parse(`${today}T00:00:00Z`) - (only ? n : R(150)) * 86400000 - (/^DATE/i.test(type) ? 0 : (1 + R(1300)) * 60000)); return /^DATE/i.test(type) ? d.toISOString().slice(0, 10) : d.toISOString().slice(0, 19).replace('T', ' '); }
  if (/^TIME/i.test(type)) return `${String(8 + R(12)).padStart(2, '0')}:${String(R(60)).padStart(2, '0')}`;
  if (/^UUID/i.test(type)) return `00000000-0000-4000-8000-${String(only ? n : 1 + R(1e6)).padStart(12, '0')}`;
  if (/^JSON/i.test(type)) return '{}';
  if (/^BYTEA/i.test(type)) return `\\x${(only ? n : 1 + R(200)).toString(16).padStart(4, '0')}`;
  if (/^INTERVAL/i.test(type)) return `${1 + R(5)} days`;
  if (/^(?:INET|CIDR)/i.test(type)) return `10.0.${n >> 8}.${n & 255}`;
  if (!isText(type)) return col.notnull ? (/^XML/i.test(type) ? '<a/>' : '가') : null;
  const word = WORDS[R(WORDS.length)];
  let s = /mail/.test(name) ? `user${n}@example.com` : /phone|mobile|tel|전화/.test(name) ? `010-${String(1000 + n)}-${String(1000 + R(9000))}` : /city|region|지역|도시/.test(name) ? CITY[R(4)] : /addr|주소/.test(name) ? `${CITY[R(4)]} ${1 + R(99)}번지` : /url|link|image|photo/.test(name) ? `https://example.com/${n}` : /(?:user|member|customer|author|nick|full|real)_?name|^nick|이름/.test(name) || (/^name$/.test(name) && col.person) ? LAST[R(LAST.length)] + FIRST[R(FIRST.length)] : /content|body|memo|comment|description|내용|설명/.test(name) ? `${word}에 쓴 글 ${n}` : `${word} ${n}`;
  if (only && !s.includes(String(n))) s += n;
  if (size && s.length > size) s = only ? n.toString(36).padStart(Math.min(size, 6), '0').slice(-size) : s.slice(0, size);
  return s;
}

/** 표를 만들고 채운다. → {missed: [{table, why}], loose: [조건을 다 옮기지 못한 표]} */
export async function fillErd(db, source, seed, today) {
  const { doc, ddl } = unqualified(source), missed = [], loose = new Set();
  let s = seed * 7919 + 17;
  const R = (n) => { s = (s * 1103515245 + 12345) % 2147483648; return Math.floor((s / 2147483648) * n); };
  // 적힌 차례와 상관없이 만들 수 있는 것부터
  let todo = [...doc.tables.map(t => ({ s: t.s, e: t.e, table: t.name })), ...doc.alters, ...doc.indexes, ...doc.others.filter(o => o.toks[0].up === 'CREATE' && ['TYPE', 'DOMAIN', 'SEQUENCE'].includes(o.toks[1]?.up))].sort((a, b) => a.s - b.s);
  // 확장 기능의 흔한 함수는 PostgreSQL에 있는 것으로 대신한다
  await db.exec('CREATE OR REPLACE FUNCTION public.uuid_generate_v4() RETURNS uuid LANGUAGE sql AS $$ SELECT gen_random_uuid() $$; CREATE OR REPLACE FUNCTION public.uuid_generate_v1() RETURNS uuid LANGUAGE sql AS $$ SELECT gen_random_uuid() $$;');
  for (;;) {
    const again = [];
    for (const st of todo) { try { await db.exec(ddl.slice(st.s, st.e)); } catch (e) { again.push({ ...st, why: e.message }); } }
    if (!again.length || again.length === todo.length) { for (const x of again) if (doc.alters.some(a => a.s === x.s)) loose.add(x.table); else if (!x.toks) missed.push({ table: x.table, why: x.why }); break; }
    todo = again;
  }
  const lost = new Set(missed.map(m => m.table));
  for (const t of inOrder(doc)) {
    if (lost.has(t.name)) continue;
    const keys = keysOf(doc, t).filter(k => k.cols.length === k.refs.length && !lost.has(k.to.name)), pks = t.columns.filter(c => c.col.pk), full = rawName(t.tok), person = /user|member|customer|employee|student|author|회원|사용자/i.test(t.name);
    const parents = new Map();
    for (const k of keys) if (k.to !== t) parents.set(k, (await db.query(`SELECT ${k.refs.map(r => rawName(r.tok)).join(', ')} FROM ${rawName(k.to.tok)}`, [], { rowMode: 'array', parsers: { 17: v => v, 1082: v => v, 1114: v => v, 1184: v => v } })).rows);
    const cols = t.columns.filter(c => !/\bAS\s*\(/i.test(ddl.slice(c.s, c.e))).map(({ col }) => ({ ...col, person, type: ddl.slice(col.typeS, col.typeE), only: (col.pk && pks.length === 1) || col.unique || col.uniqueElsewhere, set: choices(doc, t, col) })).map(c => ({ ...c, type: baseOf(doc, c.type), range: rangeOf(doc, t, c), set: c.set?.some(x => String(x).length > (sizeOf(c.type) || 1e9)) ? null : c.set }));
    const count = keys.some(k => k.to !== t) ? 60 + R(15) : 18 + R(6), quiet = 0.8;
    let put = 0, why = '';
    for (let n = 1; n <= count; n++) {
      const row = new Map(cols.map(c => [c.name, c.set ? c.set[Math.floor((R(1000) / 1000) ** 1.5 * c.set.length)] : !c.notnull && !c.pk && !c.only && (R(7) === 0 || n === 5) ? null : within(c, valueOf(c.type, c, n, c.only, R, today), R)]));
      const starts = cols.find(c => isTime(c.type) && /start|begin|from|시작/i.test(c.name)), ends = cols.find(c => isTime(c.type) && /end|finish|until|expire|return|종료|끝/i.test(c.name));
      if (starts && ends && row.get(starts.name) && row.get(ends.name) && row.get(starts.name) > row.get(ends.name)) { const a = row.get(starts.name); row.set(starts.name, row.get(ends.name)); row.set(ends.name, a); }      // 끝이 시작보다 앞서지 않게
      const fixed = new Map();                               // 두 외래 키가 같은 칸을 나눠 쓰면 앞에서 고른 값에 맞는 부모만
      for (const k of keys) {
        const all = parents.get(k), tied = k.cols.map((c, i) => [i, c.name]).filter(([, c]) => fixed.has(c)), from = tied.length ? all.filter(r => tied.every(([i, c]) => String(r[i]) === String(fixed.get(c)))) : all, one = k.cols.length === 1 && cols.find(c => c.name === k.cols[0].name)?.only, free = k.cols.every(c => !c.notnull && !c.pk);
        const pick = k.to === t ? (n > 3 && k.cols.length === 1 && isInt(ddl.slice(k.cols[0].typeS, k.cols[0].typeE)) && pks.length === 1 ? [1 + R(3)] : null) : one ? from[n - 1] : free && R(8) === 0 ? null : from[R(Math.max(1, Math.ceil(from.length * (tied.length ? 1 : quiet))))];     // 뒤쪽 부모 몇은 짝이 없게 남긴다 (0건 연습)
        k.cols.forEach((c, i) => { row.set(c.name, pick ? pick[i] : null); if (pick) fixed.set(c.name, pick[i]); });
      }
      try { put += (await db.query(`INSERT INTO ${full} (${cols.map(c => rawName(c.tok)).join(', ')}) OVERRIDING SYSTEM VALUE VALUES (${cols.map(c => q(row.get(c.name) ?? null)).join(', ')}) ON CONFLICT DO NOTHING`)).affectedRows || 0; } catch (e) { why = e.message; if (n > 8 && !put) break; }
    }
    if (!put) missed.push({ table: t.name, why });
    for (const c of put ? pks : []) if (isInt(ddl.slice(c.col.typeS, c.col.typeE))) await db.exec(`SELECT setval(pg_get_serial_sequence(${q(full)}, ${q(c.col.tok.kind === 'name' ? c.col.name : c.col.name.toLowerCase())}), (SELECT MAX(${rawName(c.col.tok)}) FROM ${full}))`).catch(() => {});
  }
  return { missed, loose: [...loose].filter(t => !missed.some(m => same(m.table, t))) };
}

const HOW = ['orders|payments|sales|주문|결제', 'users|members|customers|회원|사용자'];
/** 표의 모양을 보고 낸 문제들 (모델 없음). 정답은 같은 틀에서 나온다 */
export function erdProblems(ddl, missed = []) {
  const { doc } = unqualified(ddl), lost = new Set(missed.map(m => m.table)), out = [], n = (x) => rawName(x.tok), typeOf = (c) => doc.sql.slice(c.typeS, c.typeE), tables = doc.tables.filter(t => !lost.has(t.name));
  const add = (kind, t, level, title, ask, cols, answer, hints, why, ordered) => out.push({ id: `${kind}:${t}`, level, title, ask, cols, answer, hints, why, ordered: !!ordered });
  const rank = (t) => { const i = HOW.findIndex(h => new RegExp(h, 'i').test(t.name)); return i < 0 ? HOW.length : i; }, timed = (t) => (t.columns.some(c => isTime(typeOf(c.col))) ? 0 : 1), sorted = [...tables].sort((a, b) => rank(a) - rank(b) || timed(a) - timed(b));
  const pk = (t) => { const p = t.columns.filter(c => c.col.pk); return p.length === 1 ? p[0].col : null; };
  const pick = (kind, most, test) => { let k = 0; for (const t of sorted) for (const { col } of t.columns) if (k < most && !col.pk && !col.fk && test(t, col)) { kind(t, col); k++; break; } };
  pick((t, c) => add('null', t.name, 0, `비어 있는 ${c.name}`, `${t.name} 표에서 ${c.name} 칸이 비어 있는 줄의 ${pk(t).name} 값을 뽑으세요.`, [pk(t).name], `SELECT ${n(pk(t))}\nFROM ${n(t)}\nWHERE ${n(c)} IS NULL;`, ['비어 있는 값은 = 로 찾을 수 없어요.', `${c.name} IS NULL`], 'NULL은 “모른다”는 뜻이라 무엇과 견줘도 참이 되지 않아요.'), 1, (t, c) => pk(t) && !c.notnull && !c.unique && !choices(doc, t, c) && !/\[/.test(typeOf(c)));
  pick((t, c) => add('top', t.name, 0, `${c.name} 값이 큰 5줄`, `${t.name} 표에서 ${c.name} 값이 가장 큰 5줄의 ${pk(t).name}, ${c.name} 값을 큰 순서로 뽑으세요. 비어 있는 줄은 빼고, 같으면 ${pk(t).name} 값이 작은 것이 먼저예요.`, [pk(t).name, c.name], `SELECT ${n(pk(t))}, ${n(c)}\nFROM ${n(t)}\nWHERE ${n(c)} IS NOT NULL\nORDER BY ${n(c)} DESC, ${n(pk(t))}\nLIMIT 5;`, ['ORDER BY로 줄을 세우고 LIMIT으로 잘라요.', 'PostgreSQL은 DESC로 세우면 빈 값이 맨 앞에 와요. IS NOT NULL로 먼저 빼세요.'], 'DESC에서 NULL이 맨 앞에 오는 것은 PostgreSQL의 규칙이에요. MySQL은 맨 뒤에 와요.', true), 1, (t, c) => pk(t) && isNum(typeOf(c)) && !choices(doc, t, c));
  pick((t, c) => add('split', t.name, 1, `${c.name}마다 몇 줄`, `${t.name} 표에서 ${c.name} 값마다 몇 줄인지 구하세요.`, [c.name, '줄 수'], `SELECT ${n(c)}, COUNT(*)\nFROM ${n(t)}\nGROUP BY ${n(c)};`, ['같은 값끼리 한 줄로 모으려면 GROUP BY를 써요.', `GROUP BY ${c.name}`], '묶으면 빈 값도 한 무리가 돼요.'), 2, (t, c) => choices(doc, t, c));
  pick((t, c) => add('month', t.name, 1, `달마다 ${t.name}`, `${t.name} 표에서 ${c.name} 기준으로 달마다 몇 줄인지 구하세요. 달은 그달 1일(DATE_TRUNC)로 나타내고, 비어 있는 줄은 빼세요.`, ['달', '줄 수'], `SELECT DATE_TRUNC('month', ${n(c)}), COUNT(*)\nFROM ${n(t)}\nWHERE ${n(c)} IS NOT NULL\nGROUP BY 1;`, [`DATE_TRUNC('month', ${c.name})은 날짜를 그달 1일로 바꿔요.`, '바꾼 값으로 묶어요.'], '달의 숫자만 뽑으면(EXTRACT) 작년과 올해의 같은 달이 섞여요.'), 2, (t, c) => isTime(typeOf(c)));
  let k = 0;
  for (const t of sorted) for (const key of keysOf(doc, t)) {
    if (k >= 3 || key.cols.length !== 1 || key.to === t || lost.has(key.to.name)) continue;
    const p = key.to, id = n(key.refs[0]), fk = n(key.cols[0]), own = keysOf(doc, t).filter(x => x.to === p).length > 1 ? ` (${key.cols[0].name} 기준)` : '', tag = `${t.name}.${key.cols[0].name}`; k++;
    add('zero', tag, 2, `${p.name}마다 ${t.name} 수`, `모든 ${p.name}의 ${key.refs[0].name} 값과, 그에 이어진 ${t.name}${own} 수를 구하세요. 없으면 0이에요.`, [key.refs[0].name, `${t.name} 수`], `SELECT p.${id}, COUNT(c.${fk})\nFROM ${n(p)} p\nLEFT JOIN ${n(t)} c ON c.${fk} = p.${id}\nGROUP BY p.${id};`, ['짝이 없는 줄도 남기려면 LEFT JOIN이에요.', `COUNT(*)는 짝이 없어도 1이 돼요. COUNT(c.${key.cols[0].name})로 세요.`], 'LEFT JOIN은 짝이 없으면 오른쪽 칸을 NULL로 채운 줄을 하나 남겨요.');
    add('none', tag, 2, `${t.name}이(가) 없는 ${p.name}`, `이어진 ${t.name}${own}이(가) 하나도 없는 ${p.name}의 ${key.refs[0].name} 값을 뽑으세요.`, [key.refs[0].name], `SELECT p.${id}\nFROM ${n(p)} p\nWHERE NOT EXISTS (\n  SELECT 1 FROM ${n(t)} c WHERE c.${fk} = p.${id}\n);`, ['“없다”는 NOT EXISTS로 적으면 가장 안전해요.', `WHERE NOT EXISTS (SELECT 1 FROM ${t.name} c WHERE …)`], 'NOT IN은 안쪽에 NULL이 하나라도 있으면 결과가 텅 비어요.');
    const when = t.columns.find(c => isTime(typeOf(c.col)))?.col, own1 = pk(t);
    if (when && own1) add('last', tag, 3, `${p.name}마다 가장 최근 ${t.name}`, `${t.name} 표에서 ${key.cols[0].name} 값마다 ${when.name} 값이 가장 늦은 줄의 ${key.cols[0].name}, ${own1.name} 값을 구하세요. ${key.cols[0].name}이나 ${when.name}이 비어 있는 줄은 빼고, 시각이 같으면 ${own1.name} 값이 큰 줄이에요.`, [key.cols[0].name, own1.name], `SELECT ${fk}, ${n(own1)}\nFROM (\n  SELECT *, ROW_NUMBER() OVER (PARTITION BY ${fk} ORDER BY ${n(when)} DESC, ${n(own1)} DESC) AS rn\n  FROM ${n(t)}\n  WHERE ${fk} IS NOT NULL AND ${n(when)} IS NOT NULL\n) t\nWHERE rn = 1;`, ['무리마다 번호를 매기고 1번만 남겨요.', `ROW_NUMBER() OVER (PARTITION BY ${key.cols[0].name} ORDER BY ${when.name} DESC, ${own1.name} DESC)`], '“무엇마다 마지막 하나”는 실무에서 가장 자주 나오는 모양이에요.');
  }
  return out.sort((a, b) => a.level - b.level);
}
