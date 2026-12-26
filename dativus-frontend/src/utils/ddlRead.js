// SQL(CREATE TABLE …)을 읽는다. 어느 글자에서 어느 글자까지가 무엇인지 함께 기억해서, 그림에서 고친 것을 그 자리에만 반영할 수 있게 한다.
// 모르는 문장(트리거, INSERT …)은 건드리지 않고 그대로 둔다. 고치는 쪽은 ddlEdit.js.

// MySQL의 DELIMITER $$ … DELIMITER ; (프로시저)도 통째로 설명으로 본다
// 줄 맨 앞의 REM(오라클 도구)과 \로 시작하는 줄(psql 명령)도 설명으로 본다
const TOKEN = /(--[^\n]*|(?<=^|\n)[ \t]*(?:DELIMITER|delimiter)[ \t]+(?!;)\S[\s\S]*?(?:\n[ \t]*(?:DELIMITER|delimiter)[ \t]+;[^\n]*|$)|(?<=^|\n)[ \t]*(?:DELIMITER|delimiter)[ \t]+;[^\n]*|(?<=^|\n)[ \t]*#[^\n]*|(?<=^|\n)[ \t]*(?:REM(?:ARK)?(?=\s)|\\)[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|('(?:[^']|'')*'?|\$(\w*)\$[\s\S]*?(?:\$\3\$|$))|("(?:[^"]|"")*"?|`[^`]*`?|\[[A-Za-z_][^\]\n]*\])|([\p{L}_][\p{L}\p{N}_$]*)|(\d[\w.]*)|([^\s])/gu;

/** 글 → 낱말들. kind: comment | string | name(따옴표 친 이름) | word | num | punct */
export function tokenize(sql) {
  const out = [];
  for (const m of sql.matchAll(TOKEN)) {
    const kind = m[1] !== undefined ? 'comment' : m[2] !== undefined ? 'string' : m[4] !== undefined ? 'name' : m[5] !== undefined ? 'word' : m[6] !== undefined ? 'num' : 'punct';
    out.push({ kind, text: m[0], s: m.index, e: m.index + m[0].length, up: kind === 'word' ? m[0].toUpperCase() : '' });
  }
  return out;
}

export const bare = (text) => (/^["`[]/.test(text) ? text.slice(1, -1).replaceAll('""', '"') : text);
export const same = (a, b) => a.toLowerCase() === b.toLowerCase();
const isName = (t) => t && (t.kind === 'word' || t.kind === 'name');
const TYPES = /^(?:BIG|SMALL|TINY|MEDIUM)?INT(?:EGER|2|4|8)?$|^(?:BIG|SMALL)?SERIAL$|^N?(?:VAR)?CHAR2?$|^CHARACTER$|^(?:TINY|MEDIUM|LONG|N)?TEXT$|^DEC(?:IMAL)?$|^NUM(?:ERIC|BER)$|^FLOAT[48]?$|^DOUBLE$|^REAL$|^BOOL(?:EAN)?$|^BIT$|^DATE(?:TIME2?)?$|^TIME(?:STAMP|TZ|STAMPTZ)?$|^UUID$|^JSONB?$|^(?:TINY|MEDIUM|LONG)?BLOB$|^BYTEA$|^(?:VAR)?BINARY$|^ENUM$|^SET$|^MONEY$|^INET$|^CLOB$|^XML$|^TSVECTOR$|^VECTOR$|^YEAR$|^UNIQUEIDENTIFIER$|^INTERVAL$/;
const TYPE_MORE = new Set(['PRECISION', 'VARYING', 'UNSIGNED', 'SIGNED', 'ZEROFILL', 'WITH', 'WITHOUT', 'TIME', 'ZONE', 'LOCAL', 'ARRAY']);
const COLUMN_WORDS = new Set(['CONSTRAINT', 'PRIMARY', 'NOT', 'NULL', 'UNIQUE', 'REFERENCES', 'CHECK', 'DEFAULT', 'GENERATED', 'COLLATE', 'COMMENT', 'AUTO_INCREMENT', 'AUTOINCREMENT', 'IDENTITY', 'ON', 'KEY', 'FOREIGN', 'CHARACTER', 'CHARSET', 'AS', 'STORED', 'VIRTUAL', 'INVISIBLE', 'VISIBLE', 'ENCODE', 'COMPRESSION', 'STORAGE', 'DEFERRABLE', 'INITIALLY', 'MATCH', 'ENABLE', 'DISABLE']);

/** i가 여는 괄호일 때 짝이 맞는 닫는 괄호의 자리. 없으면 -1 */
export function closing(toks, i) {
  let depth = 0;
  for (let k = i; k < toks.length; k++) {
    if (toks[k].text === '(') depth++;
    else if (toks[k].text === ')' && --depth === 0) return k;
  }
  return -1;
}

/** 괄호 안의 이름들 [{name, tok}] (`(a, b DESC, c(10))` → a, b, c) */
export function namesIn(toks, open) {
  const end = closing(toks, open), out = [];
  let depth = 0, fresh = true;
  for (let k = open; k < end; k++) {
    const t = toks[k];
    if (t.text === '(') { depth++; continue; }
    if (t.text === ')') { depth--; continue; }
    if (depth !== 1) continue;
    if (t.text === ',') { fresh = true; continue; }
    if (fresh && isName(t)) out.push({ name: bare(t.text), tok: t });
    fresh = false;
  }
  return out;
}

/** toks[i]부터 `스키마.이름`을 읽어 마지막 이름 낱말의 자리를 돌려준다 */
export function lastName(toks, i) {
  while (isName(toks[i]) && toks[i + 1]?.text === '.' && isName(toks[i + 2])) i += 2;
  return isName(toks[i]) ? i : -1;
}

/** REFERENCES 자리에서 {table, tok, cols, end(마지막 낱말 자리)} */
function readRef(toks, i) {
  const n = lastName(toks, i + 1);
  if (n < 0) return null;
  const ref = { table: bare(toks[n].text), tok: toks[n], cols: [], at: i, end: n };
  if (toks[n + 1]?.text === '(' && closing(toks, n + 1) > 0) { ref.cols = namesIn(toks, n + 1); ref.end = closing(toks, n + 1); }
  for (let k = ref.end + 1; k < toks.length; k++) {            // ON DELETE CASCADE, DEFERRABLE … 까지가 한 덩어리
    const u = toks[k].up;
    if (u === 'ON' && ['DELETE', 'UPDATE'].includes(toks[k + 1]?.up)) {
      k += toks[k + 2]?.up === 'NO' || toks[k + 2]?.up === 'SET' ? 3 : 2;
    } else if (u === 'MATCH' || u === 'INITIALLY') k += 1;
    else if (u === 'NOT' && toks[k + 1]?.up === 'DEFERRABLE') k += 1;
    else if (u !== 'DEFERRABLE') break;
    ref.end = Math.min(k, toks.length - 1);
  }
  return ref;
}

/** 제약 한 줄: {type: pk|unique|fk|index|check|other, cols, ref} */
export function readConstraint(toks) {
  let i = 0;
  if (toks[0]?.up === 'CONSTRAINT') i = isName(toks[1]) && !['PRIMARY', 'FOREIGN', 'UNIQUE', 'CHECK'].includes(toks[1].up) ? 2 : 1;
  const u = toks[i]?.up, open = toks.findIndex((t, k) => k > i && t.text === '(');
  const list = open > 0 ? namesIn(toks, open) : [];
  if (u === 'PRIMARY') return { type: 'pk', cols: list, open };
  if (u === 'FOREIGN') {
    const r = toks.findIndex(t => t.up === 'REFERENCES');
    return { type: 'fk', cols: list, open, ref: r > 0 ? readRef(toks, r) : null };
  }
  if (u === 'UNIQUE') return { type: 'unique', cols: list, open };
  if (u === 'KEY' || u === 'INDEX' || u === 'FULLTEXT' || u === 'SPATIAL') return { type: 'index', cols: list, open };
  return { type: u === 'CHECK' ? 'check' : 'other', cols: [], open };
}

function looksLikeConstraint(toks) {
  const [a, b, c] = toks;
  if (a.kind !== 'word') return false;
  if (a.up === 'CONSTRAINT' || a.up === 'EXCLUDE' || a.up === 'LIKE') return true;
  if (a.up === 'PRIMARY' || a.up === 'FOREIGN') return b?.up === 'KEY';
  if (a.up === 'UNIQUE' || a.up === 'CHECK') return b?.text === '(' || b?.up === 'KEY' || b?.up === 'INDEX' || (isName(b) && c?.text === '(' && !TYPES.test(b.up));
  if (['KEY', 'INDEX', 'FULLTEXT', 'SPATIAL'].includes(a.up)) return b?.text === '(' || (isName(b) && (!TYPES.test(b.up) || (c?.text === '(' && isName(toks[3]))));      // KEY uuid (uuid)는 인덱스, key varchar(20)은 칸
  return false;
}

function readColumn(toks) {
  const col = { name: bare(toks[0].text), tok: toks[0], type: '', typeS: toks[0].e, typeE: toks[0].e, pk: false, notnull: false, unique: false, ref: null, def: null, marks: {} };
  let i = 1;
  if (isName(toks[1]) && !(toks[1].kind === 'word' && COLUMN_WORDS.has(toks[1].up) && toks[1].up !== 'CHARACTER')) {
    i = lastName(toks, 1) + 1;
    for (;;) {
      if (toks[i]?.text === '(' && closing(toks, i) > 0) i = closing(toks, i) + 1;
      else if (toks[i]?.text === '[' || toks[i]?.text === ']') i++;
      else if (TYPE_MORE.has(toks[i]?.up)) i++;
      else break;
    }
    col.typeS = toks[1].s; col.typeE = toks[i - 1].e;
  }
  let depth = 0;
  for (let k = i; k < toks.length; k++) {
    const t = toks[k];
    if (t.text === '(') depth++;
    if (t.text === ')') depth--;
    if (depth) continue;
    if (t.up === 'PRIMARY' && toks[k + 1]?.up === 'KEY') { col.pk = true; col.marks.pk = [t.s, toks[k + 1].e]; k++; }
    else if (t.up === 'NOT' && toks[k + 1]?.up === 'NULL') { col.notnull = true; col.marks.notnull = [t.s, toks[k + 1].e]; k++; }
    else if (t.up === 'NULL') col.marks.nullable = [t.s, t.e];
    else if (t.up === 'UNIQUE') { col.unique = true; const key = toks[k + 1]?.up === 'KEY'; col.marks.unique = [t.s, key ? toks[k + 1].e : t.e]; if (key) k++; }
    else if (t.up === 'DEFAULT') {
      let d = 0, j = k + 1;
      for (; j < toks.length; j++) {
        if (toks[j].text === '(') d++;
        else if (toks[j].text === ')') d--;
        else if (!d && j > k + 1 && toks[j].kind === 'word' && COLUMN_WORDS.has(toks[j].up)) break;
      }
      col.def = { s: t.s, e: toks[j - 1].e, valueS: toks[k + 1]?.s ?? t.e };
      k = j - 1;
    } else if (t.up === 'REFERENCES') {
      col.ref = readRef(toks, k);
      if (col.ref) {
        const named = toks[k - 2]?.up === 'CONSTRAINT' ? k - 2 : toks[k - 1]?.up === 'KEY' && toks[k - 2]?.up === 'FOREIGN' ? k - 2 : k;     // SQL Server: FOREIGN KEY REFERENCES
        col.marks.ref = [toks[named].s, toks[col.ref.end].e];
        k = col.ref.end;
      }
    } else if (t.up === 'COMMENT' && toks[k + 1]?.kind === 'string') col.marks.comment = [toks[k + 1].s, toks[k + 1].e];
  }
  return col;
}

/** 문장들로 나눈다. 세미콜론을 빠뜨린 `CREATE TABLE a (…) CREATE TABLE b (…)`도 나눈다 */
function statements(all) {
  const toks = all.filter(t => t.kind !== 'comment'), out = [];
  let cur = [], depth = 0;
  const flush = () => { if (cur.length) out.push(cur); cur = []; };
  for (const t of toks) {
    if (!cur.length && t.text === '/') continue;             // 오라클 스크립트에서 앞 문장을 돌리라는 표시
    if (!depth && cur.length && cur[0].up === 'CREATE' && t.up === 'CREATE' && (cur.at(-1).text === ')' || cur[1]?.up === 'SCHEMA')) flush();
    cur.push(t);
    if (t.text === '(') depth++;
    else if (t.text === ')') depth = Math.max(0, depth - 1);
    else if (t.text === ';' && !depth) flush();
  }
  flush();
  return { list: out, open: depth };
}

const skip = (toks, i, ...words) => { while (words.includes(toks[i]?.up)) i++; return i; };

const noteText = (text) => text.replace(/^--\s?|^\/\*\s?|\s?\*\/$/g, '').trim();

/** 표의 설명: 여는 괄호 뒤의 주석, MySQL의 COMMENT='…', 없으면 바로 위 한 줄. said는 고칠 자리 */
function tableNote(sql, all, toks, close, table, own) {
  table.note = '';
  table.said = null;
  const c = toks.findIndex((t, k) => k > close && t.up === 'COMMENT'), text = c > 0 ? toks[toks[c + 1]?.text === '=' ? c + 2 : c + 1] : null;
  if (text?.kind === 'string') { table.note = text.text.slice(1, -1).replaceAll("''", "'"); table.said = { kind: 'string', tok: text }; return; }
  if (own) { table.note = noteText(own.text); table.said = { kind: 'comment', tok: own }; return; }
  const start = sql.lastIndexOf('\n', table.s - 1) + 1;
  if (!start || /\S/.test(sql.slice(start, table.s))) return;
  const prev = sql.lastIndexOf('\n', start - 2) + 1, line = sql.slice(prev, start - 1), above = prev ? sql.slice(sql.lastIndexOf('\n', prev - 2) + 1, prev - 1) : '';
  if (!/^\s*--/.test(line) || /^\s*--/.test(above) || /[-=*#]{3}/.test(line) || !/\p{L}/u.test(line)) return;       // 여러 줄 설명이나 장식 줄은 표의 이름표가 아니다
  const tok = all.find(t => t.kind === 'comment' && t.s >= prev && t.s < start);
  if (tok) { table.note = noteText(tok.text); table.said = { kind: 'comment', tok, line: [prev, start] }; }
}

function readTable(sql, all, toks) {
  let i = skip(toks, 1, 'GLOBAL', 'LOCAL', 'TEMP', 'TEMPORARY', 'UNLOGGED');
  if (toks[i]?.up !== 'TABLE') return null;
  i = skip(toks, i + 1, 'IF', 'NOT', 'EXISTS');
  const n = lastName(toks, i);
  if (n < 0 || toks[n + 1]?.text !== '(') return null;
  const open = n + 1, close = closing(toks, open);
  if (close < 0) return { broken: bare(toks[n].text) };
  const table = { name: bare(toks[n].text), tok: toks[n], full: toks[i].s, s: toks[0].s, e: toks.at(-1).e, open: toks[open], close: toks[close], items: [], columns: [], constraints: [] };
  const inner = toks[open + 1], head = all.find(t => t.kind === 'comment' && t.s >= table.open.e && t.s < (inner?.s ?? table.close.s));
  const own = head && !/\n/.test(sql.slice(table.open.e, head.s)) && /^[ \t]*\n/.test(sql.slice(head.e)) ? head : null;       // `CREATE TABLE a (  -- 설명`
  table.edge = own ? own.e : table.open.e;
  tableNote(sql, all, toks, close, table, own);
  let part = [], depth = 0;
  const push = (comma) => {
    if (!part.length) return;
    const item = { toks: part, s: part[0].s, e: part.at(-1).e, comma: comma || null };
    const after = comma ? comma.e : item.e;
    const line = sql.indexOf('\n', after), lineEnd = line < 0 || line > toks[close].s ? toks[close].s : line;
    const tail = all.find(t => t.kind === 'comment' && t.s >= after && t.s < lineEnd && !/\S/.test(sql.slice(after, t.s)));       // 같은 줄 끝의 설명
    item.edge = tail ? tail.e : after;
    item.tail = tail || null;
    if (looksLikeConstraint(part)) { item.con = readConstraint(part); table.constraints.push(item); }
    else if (isName(part[0])) {
      item.col = readColumn(part);
      const c = item.col.marks.comment;
      item.col.note = c ? sql.slice(c[0] + 1, c[1] - 1).replaceAll("''", "'") : tail ? tail.text.replace(/^--\s?|^\/\*\s?|\s?\*\/$/g, '').trim() : '';
      table.columns.push(item);
    }
    table.items.push(item);
    part = [];
  };
  for (let k = open + 1; k < close; k++) {
    const t = toks[k];
    if (t.text === ',' && !depth) { push(t); continue; }
    if (t.text === '(') depth++;
    if (t.text === ')') depth--;
    part.push(t);
  }
  push(null);
  return table;
}

/** 오라클의 ADD (a INT, b INT)를 하나씩 */
function split(toks) {
  if (toks[0]?.text !== '(' || closing(toks, 0) !== toks.length - 1) return [toks];
  const out = [[]]; let depth = 0;
  for (const t of toks.slice(1, -1)) { if (t.text === '(') depth++; if (t.text === ')') depth--; if (t.text === ',' && !depth) out.push([]); else out.at(-1).push(t); }
  return out;
}
/** ALTER TABLE 한 문장에 든 ADD … 들 */
function readAlter(toks) {
  let i = skip(toks, 2, 'ONLY', 'IF', 'EXISTS');
  const n = lastName(toks, i);
  if (n < 0) return null;
  const end = toks.at(-1).text === ';' ? toks.length - 1 : toks.length;
  const parts = [];
  let depth = 0, from = n + 1;
  for (let k = n + 1; k <= end; k++) {
    if (k === end || (toks[k].text === ',' && !depth)) { if (k > from) parts.push(toks.slice(from, k)); from = k + 1; continue; }
    if (toks[k].text === '(') depth++;
    if (toks[k].text === ')') depth--;
  }
  const adds = parts.filter(p => p[0].up === 'ADD').flatMap(p => split(p.slice(1))).filter(p => p.length).map(p => {
    const con = looksLikeConstraint(p) ? readConstraint(p) : null, body = con ? null : p.slice(p[0].up === 'COLUMN' ? skip(p, 1, 'IF', 'NOT', 'EXISTS') : 0);
    return { toks: p, con, col: body?.length > 1 && isName(body[0]) && TYPES.test(body[1].up) ? { toks: body, s: body[0].s, e: body.at(-1).e, comma: null, edge: body.at(-1).e, tail: null, col: readColumn(body) } : null };
  });
  return { table: bare(toks[n].text), tok: toks[n], adds, parts: parts.filter(p => p[0].up !== 'ADD').length + adds.length, only: parts.length === 1 && adds.length === 1 };
}

/**
 * 전체를 읽는다.
 * tables: [{name, columns:[{name,type,pk,notnull,unique,fk,note}], …}], relations: [{id, from, column, to, how}], errors: 그림을 바꾸지 말아야 할 만큼 덜 쓴 곳
 */
export function readDdl(sql) {
  const all = tokenize(sql), { list, open } = statements(all);
  const doc = { sql, all, tables: [], alters: [], indexes: [], others: [], errors: [] };
  for (const toks of list) {
    const st = { toks, s: toks[0].s, e: toks.at(-1).e };
    if (toks[0].up === 'CREATE') {
      const t = readTable(sql, all, toks);
      if (t?.broken) { doc.errors.push(`${t.broken} 표의 괄호가 닫히지 않았어요`); continue; }
      if (t) { if (doc.tables.some(x => same(x.name, t.name))) doc.errors.push(`${t.name} 표가 두 번 있어요`); else doc.tables.push(t); continue; }
      const k = toks.findIndex(x => x.up === 'INDEX'), on = toks.findIndex(x => x.up === 'ON');
      if (k > 0 && k < 4 && on > k) {
        const n = lastName(toks, skip(toks, on + 1, 'ONLY')), p = toks.findIndex((x, j) => j > n && x.text === '(');
        if (n > 0 && p > 0) { doc.indexes.push({ ...st, table: bare(toks[n].text), tok: toks[n], cols: namesIn(toks, p), open: p, unique: toks[1].up === 'UNIQUE' && !toks.some(x => x.up === 'WHERE') }); continue; }
      }
    } else if (toks[0].up === 'ALTER' && toks[1]?.up === 'TABLE') {
      const a = readAlter(toks);
      if (a) { doc.alters.push({ ...st, ...a }); continue; }
    }
    doc.others.push(st);
  }
  const last = all.at(-1);
  if (open) doc.errors.push('괄호가 닫히지 않았어요');
  if (last && ((last.kind === 'string' && last.text[0] === "'" && (last.text.length < 2 || !last.text.endsWith("'"))) || (last.kind === 'comment' && last.text.startsWith('/*') && !last.text.endsWith('*/')))) doc.errors.push('따옴표나 주석이 닫히지 않았어요');
  for (const [n, a] of doc.alters.entries()) for (const x of a.adds) {      // 나중에 더한 칸도 그 표의 칸이다. late: 어느 문장에 있나
    const t = x.col && findTable(doc, a.table);
    if (t && !findColumn(t, x.col.col.name)) { x.col.col.note = x.col.col.marks.comment ? sql.slice(x.col.col.marks.comment[0] + 1, x.col.col.marks.comment[1] - 1) : ''; x.col.late = n; t.columns.push(x.col); }
  }
  relate(doc);
  for (const o of doc.others) {                             // COMMENT ON COLUMN 표.칸 IS '설명'
    if (o.toks[0].up !== 'COMMENT' || !['COLUMN', 'TABLE'].includes(o.toks[2]?.up)) continue;
    const is = o.toks.findIndex(t => t.up === 'IS'), names = o.toks.slice(3, is).filter(isName), text = o.toks[is + 1];
    if (o.toks[2].up === 'TABLE') {
      const t = names.length && text?.kind === 'string' && findTable(doc, bare(names.at(-1).text));
      if (t) { t.note = text.text.slice(1, -1).replaceAll("''", "'"); t.said = { kind: 'statement', st: o, tok: text }; }
      continue;
    }
    const c = names.length > 1 && text?.kind === 'string' && findColumn(findTable(doc, bare(names.at(-2).text)), bare(names.at(-1).text));
    if (c) { c.col.note = text.text.slice(1, -1).replaceAll("''", "'"); c.col.said = { st: o, tok: text }; }
  }
  return doc;
}

export const findTable = (doc, name) => doc.tables.find(t => same(t.name, name));
export const findColumn = (table, name) => table?.columns.find(i => same(i.col.name, name));

function relate(doc) {
  doc.relations = [];
  const add = (from, column, ref, how) => {
    const a = findTable(doc, from), b = ref && findTable(doc, ref.table);
    if (!a || !b || !column || !findColumn(a, column)) return;
    const name = findColumn(a, column).col.name, id = `${a.name}.${name}>${b.name}`;
    if (!doc.relations.some(r => r.id === id)) doc.relations.push({ id, from: a.name, column: name, to: b.name, how });
    findColumn(a, column).col.fk = b.name;
  };
  for (const t of doc.tables) {
    for (const i of t.columns) if (i.col.ref) add(t.name, i.col.name, i.col.ref, { kind: 'inline' });
    for (const i of t.constraints) {
      const { type, cols, ref } = i.con;
      if (type === 'pk') cols.forEach(c => { const x = findColumn(t, c.name); if (x) x.col.pk = true; });
      if (type === 'unique' && cols.length === 1) { const x = findColumn(t, cols[0].name); if (x) x.col.uniqueElsewhere = true; }
      if (type === 'fk') add(t.name, mainColumn(cols, ref), ref, { kind: 'constraint', item: t.items.indexOf(i) });
    }
  }
  doc.alters.forEach((a, n) => a.adds.forEach(p => {
    if (p.con?.type === 'pk') p.con.cols.forEach(c => { const x = findColumn(findTable(doc, a.table), c.name); if (x) x.col.pk = true; });
    if (p.con?.type === 'fk') add(a.table, mainColumn(p.con.cols, p.con.ref), p.con.ref, { kind: 'alter', alter: n });
  }));
  for (const x of doc.indexes) if (x.unique && x.cols.length === 1) { const c = findColumn(findTable(doc, x.table), x.cols[0].name); if (c) c.col.uniqueElsewhere = true; }
}

/** 여러 칸을 묶은 외래 키는 부모 이름이 든 칸을 대표로 */
function mainColumn(cols, ref) {
  const stem = (ref?.table || '').toLowerCase().replace(/s$/, '');
  return (cols.find(c => c.name.toLowerCase().includes(stem)) || cols[0])?.name;
}

/** 설명과 글자 값을 뺀 글. 설명에 적힌 `tinyint`를 보고 DB를 잘못 짐작하지 않게 */
export const onlyCode = (sql) => sql.replace(/--[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'/g, ' ');
/** MySQL이면 'mysql'. 표시가 없으면 PostgreSQL로 본다 */
export function dialectOf(source) {
  const sql = onlyCode(source);
  return /`|\bAUTO_INCREMENT\b|\bENGINE\s*=|\b(?:TINY|MEDIUM)INT\b|\bUNSIGNED\b/i.test(sql) ? 'mysql' : 'postgres';
}
