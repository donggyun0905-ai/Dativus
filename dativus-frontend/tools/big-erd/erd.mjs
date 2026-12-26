// 큰 ERD 하나하나를 화면의 코드로 다뤄 보고, 진짜 PostgreSQL(PGlite)이 읽은 것과 견준다: node erd.mjs <결과 폴더> <파일 …>
// 파일은 make.mjs의 .json(정답이 들어 있음)이나 실제 프로그램의 .sql. 결과는 파일마다 <이름>.out.json
import fs from 'node:fs'; import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { readDdl, dialectOf } from '../../src/utils/ddlRead.js'; import * as E from '../../src/utils/ddlEdit.js'; import { layoutErd } from '../../src/utils/erdLayout.js'; import { toMarkdown, toXlsx } from '../../src/utils/erdExport.js';
import { tidy } from '../../src/utils/erdTidy.js'; import { cannot, erdProblems, forGym } from '../../src/utils/gymErd.js'; import { grade, openErd } from '../../src/utils/gymRun.js';
const [, , OUT, ...files] = process.argv, TODAY = '2026-12-26', low = s => s.toLowerCase();
const key = (tables) => new Map(tables.map(t => [low(t.name), t.columns.map(c => low(c.name ?? c)).sort().join(',')]));
/** 두 목록의 차이를 짧게 */
function gap(got, want) { const out = []; for (const [t, c] of want) { if (!got.has(t)) out.push(`표 없음 ${t}`); else if (got.get(t) !== c) { const a = new Set(got.get(t).split(',')), b = new Set(c.split(',')); out.push(`칸 다름 ${t} 빠짐[${[...b].filter(x => !a.has(x))}] 더[${[...a].filter(x => !b.has(x))}]`); } } for (const t of got.keys()) if (!want.has(t)) out.push(`없는 표 ${t}`); return out; }
/** 문장마다 따로 돌린다 (한 문장이 안 되어도 나머지는). 표와 상관없는 문장은 뺀다 */
async function real(sql) {
  const db = new PGlite(), doc = readDdl(sql); let failed = [], todo = [...doc.tables, ...doc.alters, ...doc.indexes, ...doc.others.filter(o => /^\s*(?:CREATE\s+(?:SCHEMA|TYPE|DOMAIN|SEQUENCE|EXTENSION)|COMMENT\s+ON\s+(?:TABLE|COLUMN)|SET\s+search_path)/i.test(sql.slice(o.s, o.e)))].sort((a, b) => a.s - b.s);
  for (let i = 0; i < 6 && todo.length; i++) { const again = []; for (const st of todo) try { await db.exec(sql.slice(st.s, st.e)); } catch (e) { again.push({ ...st, why: e.message }); } if (again.length === todo.length) { failed = again; break; } todo = again; failed = again; }
  const cols = (await db.query("SELECT c.relname t, a.attname c FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped WHERE c.relkind IN ('r','p') AND n.nspname NOT IN ('pg_catalog','information_schema')")).rows, tables = {}; for (const r of cols) (tables[r.t] ||= []).push(r.c);
  const fks = (await db.query("SELECT c.conrelid::regclass::text f, a.attname col, c.confrelid::regclass::text t, array_length(c.conkey,1) k FROM pg_constraint c JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=ANY(c.conkey) WHERE c.contype='f'")).rows;
  await db.close(); return { tables: Object.entries(tables).map(([name, columns]) => ({ name, columns })), fks, failed: failed.map(f => `${sql.slice(f.s, f.s + 60).replace(/\s+/g, ' ')} … ${f.why}`) };
}
let seed = 5; const I = n => Math.floor((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648 * n), pick = a => a[I(a.length)];
/** 아무 고침이나 n번. 고침마다 다시 읽어서, 고친 자리만 바뀌었는지 본다 */
function edits(sql, n) {
  try { sql = E.tuckLate(sql); } catch (e) { if (!(e instanceof E.EditError)) throw e; }
  const bad = [], types = ['BIGINT', 'VARCHAR(30)', 'TIMESTAMP', 'NUMERIC(12,2)']; let done = 0, slow = 0;
  for (let i = 0; i < n; i++) {
    const doc = readDdl(sql), t = pick(doc.tables), c = t.columns.length && pick(t.columns).col, u = pick(doc.tables), rel = doc.relations.length && pick(doc.relations), what = pick(['addColumn', 'renameColumn', 'renameTable', 'setType', 'dropColumn', 'dropTable', 'setNotNull', 'setUnique', 'setNote', 'setTableNote', 'addRelation', 'dropRelation', 'addTable', 'moveColumn', 'setDefault']), at = Date.now(); if (!c) continue;
    // 진짜 DB가 원래 거절하는 고침(키의 종류 바꾸기, 키에 기본값, 종류가 다른 칸 잇기)은 시험하지 않는다
    const typeOf = x => sql.slice(x.typeS, x.typeE).toUpperCase().replace(/BIGSERIAL/, 'BIGINT').replace(/\s+/g, ' '), tied = c.pk || c.fk || doc.relations.some(r => r.to === t.name && c.pk), up = u.columns.filter(x => x.col.pk); if ((['setType', 'setDefault'].includes(what) && tied) || (what === 'addRelation' && (up.length !== 1 || typeOf(up[0].col) !== typeOf(c) || c.fk || c.pk || u === t))) { continue; }
    const args = { addColumn: [t.name, `new_${i}`, pick(types), { notnull: I(2) > 0, after: I(2) ? c.name : undefined }], renameColumn: [t.name, c.name, `ren_${i}`], renameTable: [t.name, `tab_${i}`], setType: [t.name, c.name, 'TEXT'], dropColumn: [t.name, c.name], dropTable: [t.name], setNotNull: [t.name, c.name, !c.notnull], setUnique: [t.name, c.name, !c.unique], setNote: [t.name, c.name, `설명 ${i}`], setTableNote: [t.name, `표 설명 ${i}`], addRelation: [t.name, c.name, u.name], dropRelation: [rel?.id], addTable: [`made_${i}`], moveColumn: [t.name, c.name, pick([-1, 1])], setDefault: [t.name, c.name, 'NULL'] }[what];
    let r; try { r = E[what](sql, ...args); } catch (e) { if (!(e instanceof E.EditError)) bad.push(`${what} 터짐 ${e.message}`); continue; }
    slow = Math.max(slow, Date.now() - at); const now = readDdl(r.sql), hurt = now.errors.length > doc.errors.length;
    const want = { addTable: 1, dropTable: -1 }[what] || 0, count = now.tables.length - doc.tables.length, others = doc.tables.filter(x => x !== t && !['renameTable', 'dropTable', 'renameColumn', 'dropColumn', 'addRelation', 'dropRelation', 'setPrimary'].includes(what) && !now.tables.some(y => y.name === x.name && y.columns.map(z => z.col.name).join() === x.columns.map(z => z.col.name).join()));
    if (hurt || count !== want || others.length) bad.push(`${what} ${t.name}.${c.name}: ${now.errors[0] || ''} 표 ${count} 다른 표 ${others.map(o => o.name)}`); else { sql = r.sql; done++; }
  }
  return { sql, bad, done, slow };
}
fs.mkdirSync(OUT, { recursive: true });
for (const f of files) {
  const id = path.basename(f).replace(/\.\w+$/, ''), made = f.endsWith('.json') ? JSON.parse(fs.readFileSync(f, 'utf8')) : null, sql = made ? made.sql : fs.readFileSync(f, 'utf8'), out = { id, kind: made?.kind, bad: {}, ms: {} };
  const time = async (name, fn) => { const t = Date.now(); try { return await fn(); } catch (e) { (out.bad.crash ||= []).push(`${name}: ${e.message?.slice(0, 200)}`); return null; } finally { out.ms[name] = Date.now() - t; } }, note = (k, l) => { if (l?.length) out.bad[k] = l.slice(0, 12), out.bad[k + '#'] = l.length; };
  const doc = await time('read', () => readDdl(sql)); if (!doc) { fs.writeFileSync(`${OUT}/${id}.out.json`, JSON.stringify(out)); continue; }
  const model = E.toModel(doc); out.tables = model.tables.length; out.relations = model.relations.length; out.dialect = /VARCHAR2|NUMBER\s*\(/i.test(sql) ? 'oracle' : dialectOf(sql) === 'mysql' ? 'mysql' : 'pg'; out.view = { tables: model.tables.map(t => [t.name, t.columns.map(c => c.name)]), relations: model.relations.map(r => [r.from, r.column, r.to]) };
  note('errors', doc.errors);
  if (made) { note('read', gap(key(model.tables), key(made.truth.tables))); const a = new Set(model.relations.map(r => low(`${r.from}.${r.column}>${r.to}`))), b = made.truth.relations.map(r => low(`${r[0]}.${r[1]}>${r[2]}`)); note('relations', [...b.filter(x => !a.has(x)).map(x => '없음 ' + x), ...[...a].filter(x => !b.includes(x)).map(x => '더 ' + x)]); }
  const boxes = await time('layout', () => layoutErd(model.tables, model.relations).boxes); if (boxes) { const l = Object.entries(boxes), hit = []; for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) { const [n, a] = l[i], [m, b] = l[j]; if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) hit.push(`${n}/${m}`); } note('overlap', hit); if (l.some(([, b]) => !Number.isFinite(b.x + b.y))) note('nan', ['자리가 숫자가 아님']); if (l.length !== model.tables.length) note('lost', [`상자 ${l.length} 표 ${model.tables.length}`]); }
  const md = await time('markdown', () => toMarkdown('시험', sql, tidy())); if (md && model.tables.some(t => !md.includes(t.name))) note('markdown', ['빠진 표']); await time('xlsx', () => toXlsx('시험', sql, tidy()));
  if (out.dialect === 'pg' && !doc.errors.length) {
    const pg = await time('postgres', () => real(sql)); if (pg) { note('pgfail', pg.failed); const okNames = new Set(pg.tables.map(t => low(t.name))); note('vsPg', gap(new Map([...key(model.tables)].filter(([t]) => okNames.has(t))), key(pg.tables))); const strip = s => low(s.replaceAll('"', '').split('.').at(-1)), a = new Set(model.relations.map(r => low(`${r.from}.${r.column}>${r.to}`))); note('vsPgFk', pg.fks.filter(r => r.k === 1).map(r => `${strip(r.f)}.${low(r.col)}>${strip(r.t)}`).filter(x => !a.has(x))); }
  }
  const ed = doc.tables.length && await time('edits', () => edits(sql, sql.length > 60000 ? 20 : 60)); if (ed) { note('edits', ed.bad); out.edited = ed.done; out.slowEdit = ed.slow; if (made?.kind === 'pg') { const pg = await time('editedPg', () => real(ed.sql)); if (pg) note('editedPg', pg.failed); } }
  if (!cannot(sql)) { const { ddl, from } = forGym(sql), db = new PGlite(), log = [], tap = new Proxy(db, { get: (o, k) => (k === 'query' ? async (s, ...a) => { const r = await o.query(s, ...a); if (/^INSERT/.test(s) && r.affectedRows) log.push(s); return r; } : typeof o[k] === 'function' ? o[k].bind(o) : o[k]) }); let cut = 0;
    const got = await time('gym', async () => { const seen = []; const r = await openErd({ exec: async s => { if (/^CREATE SCHEMA hidden/.test(s)) cut = log.length; seen.push(1); return tap.exec(s); }, query: (...a) => tap.query(...a) }, ddl, TODAY); return r; });
    if (got) { note('gymMissed', got.missed.map(m => `${m.table}: ${m.why}`)); note('gymLoose', got.loose); const list = await time('problems', () => erdProblems(ddl, got.missed)) || []; out.problems = list.length; if (!list.length) note('noProblems', ['문제가 하나도 없음']); const wrong = [], empty = []; for (const p of list) { const g = await grade(db, p.answer, p); if (!g.verdict?.ok) wrong.push(`${p.id} ${g.error?.raw || g.verdict?.why}`); else if (!g.result.count && !p.id.startsWith('none')) empty.push(p.id); } note('gymWrong', wrong); note('gymEmpty', empty); if (made?.kind === 'pg') fs.writeFileSync(`${OUT}/${id}.data.sql`, log.slice(0, cut || undefined).join(';\n') + ';'); }
    await db.close();
  } else out.cannot = cannot(sql);
  fs.writeFileSync(`${OUT}/${id}.out.json`, JSON.stringify(out)); if (global.gc) global.gc();
}
