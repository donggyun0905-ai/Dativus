// 그림에서 고친 것을 SQL 글에 반영한다. 글을 새로 만들지 않고 바뀐 자리만 고친다 (주석·인덱스·모르는 문장은 그대로).
// 모든 함수: (sql, …) → {sql, note?}. 할 수 없으면 까닭을 담은 EditError를 던진다.
import { bare, closing, dialectOf, findColumn, findTable, namesIn, readDdl, same } from './ddlRead.js';

export class EditError extends Error {}
const fail = (msg) => { throw new EditError(msg); };

const RESERVED = new Set('ALL AND ANY AS ASC BY CASE CHECK COLUMN CONSTRAINT CREATE CROSS CURRENT DEFAULT DELETE DESC DISTINCT DROP ELSE END EXISTS FALSE FETCH FOR FOREIGN FROM FULL GRANT GROUP HAVING IN INDEX INNER INSERT INTO IS JOIN KEY LEFT LIKE LIMIT NATURAL NOT NULL OFFSET ON OR ORDER OUTER PRIMARY RANK READ REFERENCES RIGHT ROW ROWS SELECT SET TABLE THEN TO TRUE UNION UNIQUE UPDATE USER USING VALUES WHEN WHERE WINDOW WITH WRITE'.split(' '));

/** 겹치지 않는 고침 [{s, e, text}]을 뒤에서부터 적용 */
function splice(sql, edits) {
  let out = sql;
  for (const { s, e, text } of [...edits].sort((a, b) => b.s - a.s)) out = out.slice(0, s) + text + out.slice(e);
  return out;
}

export function cleanName(name) {
  const n = String(name ?? '').trim();
  if (!n) fail('이름을 적어 주세요');
  if (n.length > 60) fail('이름이 너무 길어요 (60자까지)');
  if (/["'`[\];,.()\n\r\t\\]|--|\/\*/.test(n)) fail('이름에는 따옴표·괄호·쉼표·점을 쓸 수 없어요');
  return n;
}

/** 이름을 SQL에 적을 모양으로. 예약어나 띄어쓰기가 있으면 따옴표. like: 원래 적혀 있던 모양 */
function quote(sql, name, like = '') {
  if (/^["`[]/.test(like)) return like[0] + name + { '"': '"', '`': '`', '[': ']' }[like[0]];
  if (/^[\p{L}_][\p{L}\p{N}_]*$/u.test(name) && !RESERVED.has(name.toUpperCase())) return name;
  return dialectOf(sql) === 'mysql' ? `\`${name}\`` : `"${name}"`;
}

function cleanType(type) {
  const t = String(type ?? '').trim().replace(/\s+/g, ' ');
  if (!t) fail('타입을 골라 주세요');
  let depth = 0;
  for (const c of t.replace(/'(?:[^']|'')*'/g, '')) { depth += (c === '(') - (c === ')'); if (depth < 0 || (c === ',' && !depth) || c === ';') fail('타입을 읽을 수 없어요'); }
  if (depth || !/^[\p{L}_"`]/u.test(t) || /--|\/\*/.test(t.replace(/'(?:[^']|'')*'/g, '')) || (t.match(/'/g) || []).length % 2) fail('타입을 읽을 수 없어요');
  return t;
}

const need = (doc, table) => findTable(doc, table) || fail(`${table} 표를 찾지 못했어요`);
const needColumn = (t, column) => findColumn(t, column) || fail(`${t.name} 표에 ${column} 칸이 없어요`);
const keysOf = (t) => t.columns.filter(i => i.col.pk).map(i => i.col);
const singular = (n) => n.replace(/ies$/i, 'y').replace(/(ss|x|ch|sh)es$/i, '$1').replace(/([^su])s$/i, '$1');

// ── 표 안의 줄 넣기·빼기 ─────────────────────────────────────

/** items[at] 뒤에 한 줄 넣기 (at = -1이면 맨 앞) */
function insertItem(sql, t, at, text) {
  const multi = !t.items.length || /\n/.test(sql.slice(t.open.e, t.items[0].s));
  if (!t.items.length) return splice(sql, [{ s: t.edge, e: t.close.s, text: `\n  ${text}\n` }]);
  const near = t.items[Math.max(at, 0)];
  const pad = multi ? '\n' + (sql.slice(0, near.s).match(/[ \t]*$/)?.[0] ?? '  ') : ' ';
  if (at < 0) return splice(sql, [{ s: near.s, e: near.s, text: `${text},${multi ? pad : ' '}` }]);
  if (near.comma) return splice(sql, [{ s: near.edge, e: near.edge, text: `${pad}${text},` }]);
  return near.tail
    ? splice(sql, [{ s: near.e, e: near.e, text: ',' }, { s: near.edge, e: near.edge, text: `${pad}${text}` }])
    : splice(sql, [{ s: near.e, e: near.e, text: `,${pad}${text}` }]);
}

function removeItem(sql, t, item) {
  const i = t.items.indexOf(item), before = t.items[i - 1];
  const start = before ? before.edge : t.edge;
  const edits = [{ s: start, e: item.edge, text: '' }];
  if (!item.comma && before?.comma) edits.push({ s: before.comma.s, e: before.comma.e, text: '' });
  return splice(sql, edits);
}

/** 괄호 안 목록에서 이름 하나를 뺀다. 비게 되면 null */
function removeFromList(sql, toks, open, column) {
  const names = namesIn(toks, open), i = names.findIndex(n => same(n.name, column));
  if (names.length < 2 || i < 0) return null;
  const at = (n) => toks.indexOf(n.tok), end = closing(toks, open);
  const from = i ? toks[at(names[i]) - 1].s : names[0].tok.s;                         // 앞의 쉼표부터, 맨 앞이면 다음 이름 앞까지
  const to = i ? (names[i + 1] ? toks[at(names[i + 1]) - 1].s : toks[end].s) : names[1].tok.s;
  return splice(sql, [{ s: from, e: to, text: '' }]);
}

/** 문장 하나를, 바로 위에 붙은 주석 줄과 함께 지운다 */
function removeStatement(sql, st) {
  let s = st.s, e = st.e;
  for (;;) {
    const lineStart = sql.lastIndexOf('\n', s - 1) + 1;
    if (/\S/.test(sql.slice(lineStart, s))) break;
    s = lineStart;
    const prev = sql.lastIndexOf('\n', s - 2) + 1;
    if (s > 0 && /^\s*--/.test(sql.slice(prev, s))) s = prev; else break;
  }
  const rest = sql.slice(e).match(/^[ \t]*(?:--[^\n]*)?\n?(?:[ \t]*\n)?/);
  e += rest ? rest[0].length : 0;
  return sql.slice(0, s) + sql.slice(e);
}

const appendStatement = (sql, text) => `${sql.replace(/\s+$/, '')}${/\S/.test(sql) ? '\n\n' : ''}${text}\n`;
/** 마지막 문장에 세미콜론이 없으면 붙인다 (뒤에 문장을 더하기 전에) */
function closeLast(sql) {
  const doc = readDdl(sql), last = [...doc.tables, ...doc.alters, ...doc.indexes, ...doc.others].sort((a, b) => b.e - a.e)[0];
  return last && sql[last.e - 1] !== ';' ? splice(sql, [{ s: last.e, e: last.e, text: ';' }]) : sql;
}

/** ALTER TABLE로 더한 칸들을 CREATE TABLE 안으로 옮긴다. 그림에서 고치려면 한자리에 있어야 한다. 없으면 그대로 */
export function tuckLate(sql) {
  for (let guard = 0; guard < 400; guard++) {
    const doc = readDdl(sql), t = doc.tables.find(x => x.columns.some(c => c.late !== undefined));
    if (!t) return sql;
    const item = t.columns.find(c => c.late !== undefined), a = doc.alters[item.late], n = a.adds.findIndex(x => x.col === item), ref = item.col.marks.ref, b = item.col.ref && findTable(doc, item.col.ref.table), later = ref && b && b.s > t.s;
    const text = sql.slice(item.s, item.e), body = later ? `${sql.slice(item.s, ref[0]).trimEnd()}${sql.slice(ref[1], item.e)}` : text, home = t.columns.filter(c => c.late === undefined).at(-1);
    // ALTER 문장에서는 빼거나, 아래에 있는 표를 가리키면 관계만 남긴다
    const link = later ? `ALTER TABLE ${fullName(sql, t)} ADD FOREIGN KEY (${sql.slice(item.col.tok.s, item.col.tok.e)}) ${sql.slice(ref[0], ref[1]).replace(/^CONSTRAINT\s+\S+\s+/i, '')};` : '';
    const rest = a.adds.filter((_, i) => i !== n), whole = a.adds.length === a.parts, others = rest.map(x => `ADD ${sql.slice(x.toks[0].s, x.toks.at(-1).e)}`);
    if (!whole) fail(`ALTER TABLE ${t.name} 문장에 여러 일이 섞여 있어서 그림에서는 고칠 수 없어요. SQL에서 나눠 적어 주세요.`);
    let out = rest.length || link ? splice(sql, [{ s: a.s, e: a.e, text: [rest.length ? `ALTER TABLE ${fullName(sql, t)} ${others.join(', ')};` : '', link].filter(Boolean).join('\n') }]) : removeStatement(sql, a);
    const now = need(readDdl(out), t.name);
    out = insertItem(out, now, home ? now.items.indexOf(now.columns.find(c => c.late === undefined && same(c.col.name, home.col.name))) : -1, body);
    sql = out;
  }
  return sql;
}

// ── 표 ───────────────────────────────────────────────────────

const idLine = (sql) => (dialectOf(sql) === 'mysql' ? 'id BIGINT AUTO_INCREMENT PRIMARY KEY' : 'id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY');

/** 다른 문장에서 이 표를 부를 이름. `public.users`로 만들었으면 그대로 */
const fullName = (sql, t) => sql.slice(t.full, t.tok.e);

export function addTable(sql, name, columns = []) {
  const n = cleanName(name);
  if (findTable(readDdl(sql), n)) fail(`${n} 표가 이미 있어요`);
  const last = readDdl(sql).tables.at(-1), home = last ? sql.slice(last.full, last.tok.s) : '';
  const lines = [idLine(sql), ...columns.map(c => `${quote(sql, cleanName(c.name))} ${cleanType(c.type)}${c.notnull ? ' NOT NULL' : ''}`)];
  return { sql: appendStatement(closeLast(sql), `CREATE TABLE ${home}${quote(sql, n)} (\n  ${lines.join(',\n  ')}\n);`) };
}

const leftover = (doc, name) => (doc.others.some(o => o.toks[0].up !== 'COMMENT' && o.toks.some(t => (t.kind === 'word' || t.kind === 'name') && same(bare(t.text), name))) ? `INSERT나 VIEW 같은 다른 문장에도 ${name}이(가) 있어요. 그 문장은 직접 확인해 주세요.` : undefined);

export function renameTable(sql, table, name) {
  const doc = readDdl(sql), t = need(doc, table), n = cleanName(name);
  if (n === t.name) return { sql };
  if (!same(n, t.name) && findTable(doc, n)) fail(`${n} 표가 이미 있어요`);
  const toks = [t.tok, ...doc.alters.filter(a => same(a.table, t.name)).map(a => a.tok), ...doc.indexes.filter(x => same(x.table, t.name)).map(x => x.tok)];
  for (const r of refs(doc)) if (same(r.table, t.name)) toks.push(r.tok);
  for (const c of comments(doc)) if (same(bare(c.table.text), t.name)) toks.push(c.table);
  return { sql: splice(sql, toks.map(k => ({ s: k.s, e: k.e, text: quote(sql, n, k.text) }))), note: leftover(doc, t.name) };
}

const refs = (doc) => [
  ...doc.tables.flatMap(t => [...t.columns.map(i => i.col.ref), ...t.constraints.map(i => i.con.ref)]),
  ...doc.alters.flatMap(a => a.adds.map(p => p.con?.ref)),
].filter(Boolean);

/** COMMENT ON TABLE t / COMMENT ON COLUMN t.c */
function comments(doc) {
  return doc.others.filter(o => o.toks[0].up === 'COMMENT' && o.toks[1]?.up === 'ON').flatMap(o => {
    const is = o.toks.findIndex(t => t.up === 'IS'), names = o.toks.slice(3, is).filter(t => t.text !== '.');
    if (o.toks[2]?.up === 'TABLE' && names.length) return [{ st: o, table: names.at(-1), column: null }];
    if (o.toks[2]?.up === 'COLUMN' && names.length > 1) return [{ st: o, table: names.at(-2), column: names.at(-1) }];
    return [];
  });
}

export function dropTable(sql, table) {
  const first = readDdl(sql), t = need(first, table), note = leftover(first, t.name);
  let out = sql;
  for (;;) {                                                    // 이 표를 가리키던 관계부터 (칸은 남긴다)
    const r = readDdl(out).relations.find(x => same(x.to, t.name) && !same(x.from, t.name));
    if (!r) break;
    out = dropRelation(out, r.id).sql;
  }
  for (;;) {
    const doc = readDdl(out);
    const st = doc.alters.find(a => same(a.table, t.name)) || doc.indexes.find(x => same(x.table, t.name)) || comments(doc).find(c => same(bare(c.table.text), t.name))?.st;
    if (!st) break;
    out = removeStatement(out, st);
  }
  return { sql: removeStatement(out, need(readDdl(out), t.name)), note };
}

// ── 칸 ───────────────────────────────────────────────────────

export function addColumn(sql, table, name, type, { notnull = false, after } = {}) {
  const t = need(readDdl(sql), table), n = cleanName(name);
  if (findColumn(t, n)) fail(`${t.name} 표에 ${n} 칸이 이미 있어요`);
  const last = after ? findColumn(t, after) : t.columns.at(-1);
  return { sql: insertItem(sql, t, last ? t.items.indexOf(last) : -1, `${quote(sql, n)} ${cleanType(type)}${notnull ? ' NOT NULL' : ''}`) };
}

export function renameColumn(sql, table, column, name) {
  const doc = readDdl(sql), t = need(doc, table), item = needColumn(t, column), n = cleanName(name), old = item.col.name;
  if (n === old) return { sql };
  if (!same(n, old) && findColumn(t, n)) fail(`${t.name} 표에 ${n} 칸이 이미 있어요`);
  const hits = new Set([item.col.tok]);
  const match = (k) => (k.kind === 'word' || k.kind === 'name') && same(bare(k.text), old);
  const within = (toks, ref) => toks.forEach((k, i) => {        // 제약 안의 칸 이름. 제약 이름과 REFERENCES 뒤는 남의 것
    if (match(k) && toks[i - 1]?.up !== 'CONSTRAINT' && !(ref && i >= ref.at)) hits.add(k);
  });
  for (const i of t.constraints) within(i.toks, i.con.ref);
  for (const i of t.columns) {
    const c = i.toks.findIndex(k => k.up === 'CHECK' || k.up === 'AS');
    if (c > 0 && i.toks[c + 1]?.text === '(') i.toks.slice(c + 1, closing(i.toks, c + 1)).filter(match).forEach(k => hits.add(k));
  }
  for (const x of doc.indexes) if (same(x.table, t.name)) x.toks.slice(x.open).filter(match).forEach(k => hits.add(k));
  for (const a of doc.alters) if (same(a.table, t.name)) a.adds.forEach(p => within(p.toks, p.con?.ref));
  for (const r of refs(doc)) if (same(r.table, t.name)) r.cols.filter(c => same(c.name, old)).forEach(c => hits.add(c.tok));
  for (const c of comments(doc)) if (c.column && same(bare(c.table.text), t.name) && match(c.column)) hits.add(c.column);
  return { sql: splice(sql, [...hits].map(k => ({ s: k.s, e: k.e, text: quote(sql, n, k.text) }))), note: leftover(doc, t.name) };
}

export function setType(sql, table, column, type) {
  const c = needColumn(need(readDdl(sql), table), column).col, ty = cleanType(type);
  return { sql: splice(sql, [{ s: c.typeS, e: c.typeE, text: c.typeS === c.typeE ? ` ${ty}` : ty }]) };
}

export function dropColumn(sql, table, column) {
  const t0 = need(readDdl(sql), table), name = needColumn(t0, column).col.name;
  if (t0.columns.length < 2) fail('칸이 하나는 있어야 해요. 표를 통째로 지우려면 “표 지우기”를 누르세요.');
  let out = sql, note = leftover(readDdl(sql), t0.name);
  const uses = (con) => con?.cols.some(c => same(c.name, name));
  for (let guard = 0; guard < 500; guard++) {                   // 이 칸에 기대던 것들을 하나씩 정리하고 다시 읽는다
    const doc = readDdl(out), t = need(doc, table);
    const inbound = doc.relations.find(r => same(r.to, t.name) && !(same(r.from, t.name) && same(r.column, name)) && pointsAt(doc, r, name));
    if (inbound) { out = dropRelation(out, inbound.id).sql; continue; }
    const item = t.constraints.find(i => uses(i.con) || (i.con.type === 'check' && i.toks.some(k => same(bare(k.text), name))));
    if (item) {
      const shorter = item.con.type === 'fk' || item.con.type === 'check' ? null : removeFromList(out, item.toks, item.con.open, name);
      out = shorter ?? removeItem(out, t, item);
      continue;
    }
    const index = doc.indexes.find(x => same(x.table, t.name) && x.toks.slice(x.open).some(k => (k.kind === 'word' || k.kind === 'name') && same(bare(k.text), name)));
    if (index) { out = removeStatement(out, index); continue; }
    const said = comments(doc).find(c => c.column && same(bare(c.table.text), t.name) && same(bare(c.column.text), name));
    if (said) { out = removeStatement(out, said.st); continue; }
    const alter = doc.alters.find(a => same(a.table, t.name) && a.adds.some(p => uses(p.con)));
    if (alter && alter.only) { out = removeStatement(out, alter); continue; }
    if (alter) note = `ALTER TABLE ${t.name} 문장에 ${name}이(가) 남아 있어요. 직접 지워 주세요.`;
    out = removeItem(out, t, findColumn(t, name));
    break;
  }
  return { sql: out, note };
}

/** 관계 r이 부모의 이 칸을 가리키나 (칸을 안 적었으면 기본 키) */
function pointsAt(doc, r, column) {
  const a = findTable(doc, r.from), h = r.how;
  const ref = h.kind === 'inline' ? findColumn(a, r.column).col.ref : h.kind === 'constraint' ? a.items[h.item].con.ref : doc.alters[h.alter].adds.find(p => p.con?.ref && same(p.con.ref.table, r.to))?.con.ref;
  return ref?.cols.length ? ref.cols.some(c => same(c.name, column)) : keysOf(findTable(doc, r.to)).some(c => same(c.name, column));
}

const cut = (sql, [s, e]) => { let a = s; while (/[ \t]/.test(sql[a - 1])) a--; return { s: a, e, text: '' }; };

export function setNotNull(sql, table, column, on) {
  const c = needColumn(need(readDdl(sql), table), column).col;
  if (on === c.notnull) return { sql };
  if (!on) return { sql: splice(sql, [cut(sql, c.marks.notnull)]) };
  const out = c.marks.nullable ? splice(sql, [cut(sql, c.marks.nullable)]) : sql;
  const now = needColumn(need(readDdl(out), table), column).col;
  return { sql: splice(out, [{ s: now.typeE, e: now.typeE, text: ' NOT NULL' }]) };
}

export function setUnique(sql, table, column, on) {
  const doc = readDdl(sql), t = need(doc, table), c = needColumn(t, column).col;
  if (on) return c.unique || c.uniqueElsewhere ? { sql } : { sql: splice(sql, [{ s: c.marks.notnull?.[1] ?? c.typeE, e: c.marks.notnull?.[1] ?? c.typeE, text: ' UNIQUE' }]) };
  if (c.unique) return setUnique(splice(sql, [cut(sql, c.marks.unique)]), table, column, false);
  const item = t.constraints.find(i => i.con.type === 'unique' && i.con.cols.length === 1 && same(i.con.cols[0].name, c.name));
  if (item) return { sql: removeItem(sql, t, item) };
  const index = doc.indexes.find(x => x.unique && same(x.table, t.name) && x.cols.length === 1 && same(x.cols[0].name, c.name));
  return { sql: index ? removeStatement(sql, index) : sql };
}

export function setPrimary(sql, table, column, on) {
  const doc = readDdl(sql), t = need(doc, table), c = needColumn(t, column).col;
  if (on === c.pk) return { sql };
  const alter = doc.alters.find(a => same(a.table, t.name) && a.adds.some(p => p.con?.type === 'pk'));
  const item = t.constraints.find(i => i.con.type === 'pk');
  const holder = item ? { toks: item.toks, open: item.con.open } : alter ? (() => { const p = alter.adds.find(x => x.con?.type === 'pk'); return { toks: p.toks, open: p.con.open }; })() : null;
  if (holder) {
    if (on) { const end = holder.toks[closing(holder.toks, holder.open)]; return { sql: splice(sql, [{ s: end.s, e: end.s, text: `, ${quote(sql, c.name, c.tok.text)}` }]) }; }
    return { sql: removeFromList(sql, holder.toks, holder.open, c.name) ?? (item ? removeItem(sql, t, item) : removeStatement(sql, alter)) };
  }
  if (!on) return { sql: splice(sql, [cut(sql, c.marks.pk)]) };
  const others = keysOf(t);
  if (!others.length) { const at = c.marks.notnull?.[1] ?? c.typeE; return { sql: splice(sql, [{ s: at, e: at, text: ' PRIMARY KEY' }]) }; }
  const out = splice(sql, others.filter(o => o.marks.pk).map(o => cut(sql, o.marks.pk)));       // 둘 이상이면 표 아래에 한 줄로 묶는다
  const now = need(readDdl(out), table);
  return { sql: insertItem(out, now, now.items.length - 1, `PRIMARY KEY (${[...others, c].map(o => quote(sql, o.name, o.tok.text)).join(', ')})`) };
}

export function setDefault(sql, table, column, value) {
  const c = needColumn(need(readDdl(sql), table), column).col, v = String(value ?? '').trim();
  if (/;|--|\/\*/.test(v.replace(/'(?:[^']|'')*'/g, '')) || (v.match(/'/g) || []).length % 2) fail('기본값을 읽을 수 없어요. 글자는 작은따옴표로 감싸 주세요.');
  if (!v) return { sql: c.def ? splice(sql, [cut(sql, [c.def.s, c.def.e])]) : sql };
  if (c.def) return { sql: splice(sql, [{ s: c.def.valueS, e: c.def.e, text: v }]) };
  const at = c.marks.notnull?.[1] ?? c.typeE;
  return { sql: splice(sql, [{ s: at, e: at, text: ` DEFAULT ${v}` }]) };
}

export function setNote(sql, table, column, text) {
  const item = needColumn(need(readDdl(sql), table), column), v = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (item.col.said) return { sql: v ? splice(sql, [{ s: item.col.said.tok.s, e: item.col.said.tok.e, text: `'${v.replaceAll("'", "''")}'` }]) : removeStatement(sql, item.col.said.st) };
  const m = item.col.marks.comment;
  if (m) return { sql: splice(sql, [{ s: m[0], e: m[1], text: `'${v.replaceAll("'", "''")}'` }]) };
  if (item.tail) return { sql: splice(sql, [v ? { s: item.tail.s, e: item.tail.e, text: `-- ${v}${/\n/.test(sql.slice(item.tail.e, item.tail.e + 2)) ? '' : '\n'}` } : cut(sql, [item.tail.s, item.tail.e])]) };
  if (!v) return { sql };
  const at = item.comma ? item.comma.e : item.e, more = sql.slice(at).match(/^[ \t]*\n/);
  return { sql: splice(sql, [{ s: at, e: at, text: `  -- ${v}${more ? '' : '\n'}` }]) };
}

/** 표의 설명. 이미 적힌 자리가 있으면 거기를, 없으면 여는 괄호 뒤에 `-- 설명` */
export function setTableNote(sql, table, text) {
  const t = need(readDdl(sql), table), v = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 200), at = t.said;
  if (v === t.note) return { sql };
  if (at?.kind === 'string' || at?.kind === 'statement') {
    if (!v && at.kind === 'statement') return { sql: removeStatement(sql, at.st) };
    const safe = dialectOf(sql) === 'mysql' ? v.replaceAll('\\', '/') : v;
    return { sql: splice(sql, [{ s: at.tok.s, e: at.tok.e, text: `'${safe.replaceAll("'", "''")}'` }]) };
  }
  if (at && v) return { sql: splice(sql, [{ s: at.tok.s, e: at.tok.e, text: `-- ${v}` }]) };
  if (at) return { sql: splice(sql, [at.line ? { s: at.line[0], e: at.line[1], text: '' } : cut(sql, [at.tok.s, at.tok.e])]) };
  const rest = sql.slice(t.open.e).match(/^[ \t]*\n/);
  return { sql: splice(sql, [{ s: t.open.e, e: rest ? t.open.e : t.open.e + sql.slice(t.open.e).match(/^[ \t]*/)[0].length, text: `  -- ${v}${rest ? '' : '\n  '}` }]) };
}

/** 칸의 자리를 옮긴다. to: 이 칸 앞으로 (없으면 맨 뒤) */
export function moveColumn(sql, table, column, step) {
  const t = need(readDdl(sql), table), i = t.columns.indexOf(needColumn(t, column)), j = i + step;
  if (j < 0 || j >= t.columns.length) return { sql };
  const [a, b] = i < j ? [t.columns[i], t.columns[j]] : [t.columns[j], t.columns[i]];
  const body = (x) => ({ code: sql.slice(x.s, x.e), tail: x.tail ? sql.slice(x.tail.s, x.tail.e) : '' });
  const A = body(a), B = body(b);                              // 쉼표는 제자리에 두고 내용과 설명만 바꾼다
  const put = (x, to) => [{ s: x.s, e: x.e, text: to.code }, ...(x.tail ? [to.tail ? { s: x.tail.s, e: x.tail.e, text: to.tail } : cut(sql, [x.tail.s, x.tail.e])]
    : to.tail ? [{ s: x.comma ? x.comma.e : x.e, e: x.comma ? x.comma.e : x.e, text: `  ${to.tail}${/^[ \t]*\n/.test(sql.slice(x.comma ? x.comma.e : x.e)) ? '' : '\n'}` }] : [])];
  const edits = [...put(a, B), ...put(b, A)];
  const last = edits.find(e => e.s === e.e && e.s === b.e);     // 마지막 칸(쉼표 없음)은 내용과 설명이 같은 자리에 붙는다
  if (last) { edits.splice(edits.indexOf(last), 1); edits.find(e => e.s === b.s).text += last.text; }
  return { sql: splice(sql, edits) };
}

// ── 관계 ─────────────────────────────────────────────────────

const KEY_TYPE = (type) => type.replace(/\bBIGSERIAL\b/i, 'BIGINT').replace(/\bSMALLSERIAL\b/i, 'SMALLINT').replace(/\bSERIAL\b/i, 'INT');

/** child의 column이 parent를 가리키게 한다. column이 없으면 `부모_id` 칸을 새로 만든다 */
export function addRelation(sql, child, column, parent) {
  const doc = readDdl(sql), a = need(doc, child), b = need(doc, parent), keys = keysOf(b);
  if (keys.length !== 1) fail(keys.length ? `${b.name}의 기본 키가 여러 칸이라 그림에서는 이을 수 없어요. SQL에 직접 적어 주세요.` : `${b.name}에 기본 키가 없어요. 먼저 기본 키를 정해 주세요.`);
  let out = sql, name = column, note;
  if (name) {
    const c = needColumn(a, name).col;
    if (doc.relations.some(r => same(r.from, a.name) && same(r.column, c.name))) fail(`${c.name} 칸은 이미 ${c.fk}와(과) 이어져 있어요`);
    const want = KEY_TYPE(sliceType(sql, keys[0])), flat = (x) => KEY_TYPE(x).toUpperCase().replace(/\s/g, '').replace(/^INTEGER/, 'INT').replace(/^INT\(\d+\)/, 'INT');
    if (flat(sliceType(sql, c)) !== flat(want)) { out = setType(out, a.name, c.name, want).sql; note = `이어지는 두 칸은 타입이 같아야 해서 ${c.name}를 ${want}로 바꿨어요.`; }
  } else {
    const camel = a.columns.some(i => /[a-z][A-Z]/.test(i.col.name)), stem = singular(b.name);
    const base = same(a.name, b.name) ? (camel ? 'parentId' : 'parent_id') : /id$/i.test(keys[0].name) && !same(keys[0].name, 'id') ? keys[0].name : camel ? `${stem[0].toLowerCase()}${stem.slice(1)}Id` : `${stem}_id`;
    name = base;
    for (let k = 2; findColumn(a, name); k++) name = `${base}${k}`;
    out = addColumn(out, a.name, name, KEY_TYPE(sliceType(sql, keys[0])), { notnull: !same(a.name, b.name) }).sql;
  }
  const now = readDdl(out), t = need(now, a.name), q = (n, like) => quote(sql, n, like);
  const ref = `REFERENCES ${fullName(sql, b)}(${q(keys[0].name, keys[0].tok.text)})`, col = needColumn(t, name).col;
  if (b.s > a.s && !same(a.name, b.name)) return { sql: appendStatement(closeLast(out), `ALTER TABLE ${fullName(out, t)} ADD FOREIGN KEY (${q(name, col.tok.text)}) ${ref};`), column: name, note };     // 아래에 있는 표는 그 표를 만든 뒤에야 가리킬 수 있다
  if (dialectOf(sql) === 'mysql') return { sql: insertItem(out, t, t.items.length - 1, `FOREIGN KEY (${q(name, col.tok.text)}) ${ref}`), column: name, note };              // MySQL은 칸 옆의 REFERENCES를 무시한다
  const item = findColumn(t, name);
  return { sql: splice(out, [{ s: item.e, e: item.e, text: ` ${ref}` }]), column: name, note };
}

const sliceType = (sql, c) => sql.slice(c.typeS, c.typeE) || 'BIGINT';

/** 관계만 끊는다. 칸은 남는다 */
export function dropRelation(sql, id) {
  const doc = readDdl(sql), r = doc.relations.find(x => x.id === id) || fail('관계를 찾지 못했어요');
  const a = findTable(doc, r.from);
  if (r.how.kind === 'inline') return { sql: splice(sql, [cut(sql, findColumn(a, r.column).col.marks.ref)]) };
  if (r.how.kind === 'constraint') return { sql: removeItem(sql, a, a.items[r.how.item]) };
  const alter = doc.alters[r.how.alter];
  if (!alter.only) fail('여러 가지를 한꺼번에 더하는 ALTER TABLE 문장이라 그림에서는 끊을 수 없어요. SQL에서 지워 주세요.');
  return { sql: removeStatement(sql, alter) };
}

/** 부모를 지울 때 자식을 어떻게 할지: CASCADE | SET NULL | RESTRICT | '' (적은 것을 뺀다) */
export function setOnDelete(sql, id, how) {
  const doc = readDdl(sql), r = doc.relations.find(x => x.id === id) || fail('관계를 찾지 못했어요'), a = findTable(doc, r.from), h = r.how;
  const own = h.kind === 'inline' ? findColumn(a, r.column) : h.kind === 'constraint' ? a.items[h.item] : doc.alters[h.alter].adds.find(p => p.con?.ref && same(p.con.ref.table, r.to) && p.con.cols.some(c => same(c.name, r.column)));
  const ref = own.col?.ref || own.con.ref, toks = own.toks, i = toks.findIndex((t, k) => k > ref.at && k <= ref.end && t.up === 'ON' && toks[k + 1]?.up === 'DELETE');
  if (i > 0) { const last = ['SET', 'NO'].includes(toks[i + 2]?.up) ? i + 3 : i + 2; return { sql: splice(sql, [how ? { s: toks[i].s, e: toks[last].e, text: `ON DELETE ${how}` } : cut(sql, [toks[i].s, toks[last].e])]) }; }
  if (!how) return { sql };
  const names = toks.findIndex((t, k) => k > ref.at && t.text === '('), at = names > 0 && names < ref.end ? closing(toks, names) : toks.indexOf(ref.tok);
  return { sql: splice(sql, [{ s: toks[at].e, e: toks[at].e, text: ` ON DELETE ${how}` }]) };
}

// ── 점검에서 온 "고치기" (ai_core/erd_fix.py의 할 일 목록) ───

/** 표 아래쪽에 제약 한 줄 */
function addConstraint(sql, table, text) {
  const t = need(readDdl(sql), table);
  return { sql: insertItem(sql, t, t.items.length - 1, text) };
}

const DO = {
  addId: (sql, a) => { const t = need(readDdl(sql), a.table); return { sql: insertItem(sql, t, -1, idLine(sql)) }; },
  primary: (sql, a) => ({ sql: a.cols.reduce((s, c) => setPrimary(s, a.table, c, true).sql, sql) }),
  type: (sql, a) => setType(sql, a.table, a.column, a.type),
  unique: (sql, a) => (a.cols.length === 1 ? setUnique(sql, a.table, a.cols[0], true) : (() => {
    const t = need(readDdl(sql), a.table);
    return addConstraint(sql, a.table, `UNIQUE (${a.cols.map(c => { const x = needColumn(t, c).col; return quote(sql, x.name, x.tok.text); }).join(', ')})`);
  })()),
  dropUnique: (sql, a) => setUnique(sql, a.table, a.column, false),
  check: (sql, a) => { const x = needColumn(need(readDdl(sql), a.table), a.column).col; return addConstraint(sql, a.table, `CHECK (${quote(sql, x.name, x.tok.text)} ${a.expr})`); },
  rename: (sql, a) => renameColumn(sql, a.table, a.column, a.name),
  renameTable: (sql, a) => renameTable(sql, a.table, a.name),
  notnull: (sql, a) => setNotNull(sql, a.table, a.column, true),
  relation: (sql, a) => addRelation(sql, a.table, a.column, a.to),
  add: (sql, a) => addColumn(sql, a.table, a.column, a.type),
  addTable: (sql, a) => addTable(sql, a.name, a.columns),
  dropTable: (sql, a) => dropTable(sql, a.table),
  dropColumn: (sql, a) => dropColumn(sql, a.table, a.column),
  dropRelation: (sql, a) => dropRelation(sql, a.id),
  cascade: (sql, a) => setOnDelete(sql, a.id, a.how),
  default: (sql, a) => setDefault(sql, a.table, a.column, a.value),
  index: (sql, a) => {
    const t = need(readDdl(sql), a.table), col = (c) => { const x = needColumn(t, c).col; return quote(sql, x.name, x.tok.text); };
    return { sql: appendStatement(closeLast(sql), `CREATE ${a.unique ? 'UNIQUE ' : ''}INDEX ${quote(sql, a.name)} ON ${fullName(sql, t)} (${a.cols.map(col).join(', ')})${a.where ? ` WHERE ${col(a.where[0])} ${a.where[1]}` : ''};`) };
  },
};

/** 할 일들을 차례로. 그사이 바뀌어서 못 하는 것은 건너뛰고 세어 둔다. 하나도 못 하면 던진다 */
export function applyActs(sql, acts) {
  let out = sql, done = 0, note, why;
  try { out = tuckLate(sql); } catch (e) { if (!(e instanceof EditError)) throw e; }
  const did = [];                                               // 할 일마다 했는지
  for (const a of acts) {
    did.push(false);
    try { const r = (DO[a.op] || fail('모르는 고침이에요'))(out, a); if (r.sql !== out) { done++; did[did.length - 1] = true; } out = r.sql; note = note || r.note; } catch (e) { if (!(e instanceof EditError)) throw e; why = why || e.message; }
  }
  if (!done) fail(why || '이미 고쳐져 있어요');
  return { sql: out, note: done < acts.length && why ? `${acts.length}가지 중 ${done}가지를 고쳤어요. ${why}` : note, done, did };
}

/** 줄 단위로 달라진 것: [{sign: '+' | '-' | '…', text}]. 줄 끝 쉼표만 바뀐 줄은 같은 줄로 친다 */
export function lineDiff(before, after) {
  const flat = (l) => l.trimEnd().replace(/,$/, '');
  const a = before.split('\n'), b = after.split('\n');
  let s = 0, e = 0;
  while (s < a.length && s < b.length && flat(a[s]) === flat(b[s])) s++;
  while (e < a.length - s && e < b.length - s && flat(a[a.length - 1 - e]) === flat(b[b.length - 1 - e])) e++;
  const x = a.slice(s, a.length - e), y = b.slice(s, b.length - e), out = [];
  const add = (sign, text) => { if (text.trim()) out.push({ sign, text }); };
  if (x.length * y.length > 1e6) { x.forEach(l => add('-', l)); y.forEach(l => add('+', l)); return out; }
  const w = y.length + 1, len = new Uint32Array((x.length + 1) * w);
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) len[i * w + j] = flat(x[i]) === flat(y[j]) ? len[(i + 1) * w + j + 1] + 1 : Math.max(len[(i + 1) * w + j], len[i * w + j + 1]);
  for (let i = 0, j = 0; i < x.length || j < y.length;) {
    if (i < x.length && j < y.length && flat(x[i]) === flat(y[j])) { if (out.length && out.at(-1).sign !== '…') out.push({ sign: '…', text: '' }); i++; j++; }
    else if (j >= y.length || (i < x.length && len[(i + 1) * w + j] >= len[i * w + j + 1])) add('-', x[i++]);
    else add('+', y[j++]);
  }
  while (out.at(-1)?.sign === '…') out.pop();
  return out;
}

/** 바뀐 표와 칸: {표: [새로 생기거나 달라진 칸]}. 표가 통째로 새것이면 'all' */
export function changedParts(before, after) {
  const out = {};
  for (const t of after.tables) {
    const old = before.tables.find(x => same(x.name, t.name));
    const cols = old && t.columns.filter(c => { const o = old.columns.find(x => x.name === c.name); return !o || JSON.stringify(o) !== JSON.stringify(c); }).map(c => c.name);
    if (!old) out[t.name] = 'all'; else if (cols.length || old.columns.length !== t.columns.length) out[t.name] = cols;
  }
  return out;
}

/** 두 모습 사이에 달라진 것을 말로: ['orders 표가 생겼어요', …] */
export function tellChanges(before, after) {
  const out = [], low = (m) => new Map(m.tables.map(t => [t.name.toLowerCase(), t])), A = low(before), B = low(after);
  for (const [k, t] of B) if (!A.has(k)) out.push(`${t.name} 표가 생겼어요 (칸 ${t.columns.length}개)`);
  for (const [k, t] of A) if (!B.has(k)) out.push(`${t.name} 표가 없어졌어요`);
  for (const [k, t] of B) {
    const o = A.get(k); if (!o) continue;
    const C = new Map(o.columns.map(c => [c.name.toLowerCase(), c])), D = new Map(t.columns.map(c => [c.name.toLowerCase(), c])), said = (l) => l.map(c => c.name).join(', ');
    const more = t.columns.filter(c => !C.has(c.name.toLowerCase())), less = o.columns.filter(c => !D.has(c.name.toLowerCase())), diff = t.columns.filter(c => { const x = C.get(c.name.toLowerCase()); return x && ['type', 'pk', 'notnull', 'unique', 'fk', 'def', 'note'].some(f => String(x[f] ?? '').toLowerCase() !== String(c[f] ?? '').toLowerCase()); });
    if (more.length) out.push(`${t.name}에 ${said(more)} 칸이 생겼어요`); if (less.length) out.push(`${t.name}에서 ${said(less)} 칸이 없어졌어요`); if (diff.length) out.push(`${t.name}의 ${said(diff)} 칸이 바뀌었어요`);
  }
  return out;
}

/** 그림이 쓰는 모양 (ErdCard와 같은 칸 이름) */
export function toModel(doc) {
  const type = (c) => doc.sql.slice(c.typeS, c.typeE).replace(/\s+/g, ' ');
  return {
    tables: doc.tables.map(t => ({ name: t.name, note: t.note, s: t.s, e: t.e, columns: t.columns.map(({ col: c }) => ({ name: c.name, type: type(c), pk: c.pk, notnull: c.notnull, unique: c.unique || !!c.uniqueElsewhere, fk: c.fk || '', note: c.note, def: c.def ? doc.sql.slice(c.def.valueS, c.def.e) : '' })) })),
    relations: doc.relations.map(({ id, from, column, to }) => ({ id, from, column, to, guess: false })),
    errors: doc.errors,
  };
}
