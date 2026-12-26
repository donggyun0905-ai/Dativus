// 데이터 지킴이의 계획: 처음 추천에서 무엇을 바꿨나만 저장한다. 그래서 ERD에 칸이 늘면 새 검사가 저절로 따라온다 (순수 함수)
import { isTime, keysOf, readForGym } from './gymErd.js';
import { look, typeIn } from './mart.js';
import { readers } from './pipeFlow.js';
import { propose, tablesOf, together } from './quality.js';
import { whereSql } from './qualityLab.js';

export const EMPTY = { at: '06:30', after: '', tables: {} };
const DAY = ":'day'::date";
const entry = (doc, table) => ({ date: '', on: {}, stop: {}, band: {}, own: [], ...doc.tables[table] });
export const withTable = (doc, table, change) => ({ ...doc, tables: { ...doc.tables, [table]: { ...entry(doc, table), ...change } } });

/** 처음에는 가장 중요해 보이는 표 하나만 켜 둔다 */
export const usedIn = (doc, table, tables) => doc.tables[table]?.use ?? (table === tables[0]?.table);
/** 이 표의 검사 모두: 추천한 것 + 직접 만든 것. on과 stop은 고른 대로 */
export function checksOf(ddl, doc, table) {
  const e = entry(doc, table);
  return [...propose(ddl, table, e.date, e.band || {}).map(c => ({ ...c, on: e.on[c.id] ?? c.on, stop: e.stop[c.id] ?? c.stop })), ...e.own.map(o => ({ ...o, kind: 'own', own: true, column: '', on: e.on[o.id] ?? true, stop: e.stop[o.id] ?? o.stop, why: o.id.startsWith('both:') ? '번호를 자동으로 매기면 다시 넣을 때마다 새 번호가 생겨요. 그래서 번호는 안 겹치는데 내용이 겹친 것을 찾아요.' : o.with ? `${o.with.split('|')[0]}에 있는 만큼 들어왔는지 날마다 견줘요. 다시 채울 때 빠지거나 겹친 것을 바로 알아요.` : '직접 만든 검사예요.' }))];
}
/** 코드로 만들 계획 */
export function planOf(ddl, doc) {
  const all = tablesOf(ddl), tables = all.filter(t => usedIn(doc, t.table, all)).map(t => ({ table: t.table, says: t.says, checks: checksOf(ddl, doc, t.table).filter(c => c.on).map(c => { const where = c.kind === 'volume' || c.kind === 'sum' ? whereSql(ddl, t.table, doc.tables[t.table]?.date || '', c.column) : null; return where ? { ...c, where } : c; }) })).filter(t => t.checks.length);
  return { at: doc.at, after: tables.some(t => t.table === doc.after) ? doc.after : '', tables };
}

/** 이 표의 날짜 칸들. 첫째가 추천 */
export function datesOf(ddl, table) {
  const doc = readForGym(ddl), t = doc.tables.find(x => x.name === table), first = t && look(doc, t).when;
  return first ? [first.name, ...t.columns.map(c => c.col).filter(c => c !== first && isTime(typeIn(doc, c))).map(c => c.name)] : [];
}
/** 줄 수를 견줄 수 있는 다른 표: 날짜가 있고, 이 표가 가리키는 표가 아닌 것 */
export function sourcesOf(ddl, table) {
  const doc = readForGym(ddl), t = doc.tables.find(x => x.name === table), up = new Set(t ? keysOf(doc, t).map(k => k.to.name) : []);
  return tablesOf(ddl).filter(x => x.table !== table && !up.has(x.table));
}
const NAME = /^[\p{L}_][\p{L}\p{N}_]*$/u, quoted = (n) => (/^[a-z_][a-z0-9_]*$/.test(n) ? n : `"${n}"`);
/** 견줄 원본. ERD의 표 이름이거나, ERD에 없으면 “표|날짜 칸” → [표, 날짜 칸] (SQL에 적을 모양) */
function sourceAt(doc, other) {
  const [name, day] = other.split('|'); if (day) return NAME.test(name) && NAME.test(day) ? [quoted(name), quoted(day)] : null;
  const t = doc.tables.find(x => x.name === name), l = t && look(doc, t); return l?.when ? [t.tok.text, l.when.tok.text] : null;
}
/** 원본 표와 그날의 줄 수가 같은가. 이름이 이상하면 null */
export function against(ddl, table, date, other) {
  const doc = readForGym(ddl), t = doc.tables.find(x => x.name === table), src = sourceAt(doc, other), d = (t.columns.map(c => c.col).find(c => c.name === date) || look(doc, t).when).tok.text, of = (T, D) => `(SELECT COUNT(*) FROM ${T} WHERE ${D} >= ${DAY} AND ${D} < ${DAY} + 1)`, name = other.split('|')[0];
  return src && { id: `same:${name}`.slice(0, 80), title: `${name}와 줄 수가 같은가`.slice(0, 120), with: other, stop: true, sql: `WITH x AS (\n  SELECT ${of(t.tok.text, d)} AS mine,\n    ${of(...src)} AS theirs\n)\nSELECT mine - theirs AS value, mine = theirs AS ok, '${name.replaceAll("'", "''")} ' || theirs || '줄, 여기 ' || mine || '줄' AS said\nFROM x` };
}
/** 실험실에서 견줄 원본: 사고가 나기 전의 사본과 줄 수가 같게 만든다 */
export function labOthers(ddl, table, checks) {
  const doc = readForGym(ddl), me = sourceAt(doc, table);
  return [...new Set(checks.map(c => c.with).filter(Boolean))].map(o => sourceAt(doc, o)).filter(Boolean).map(([T, d]) => `CREATE TABLE lab.${T} AS SELECT ${me[1]} AS ${d} FROM lab.${me[0]}`);
}
/** 여러 칸을 묶어 겹치지 않나 */
export function bothOf(ddl, table, date, cols) {
  const doc = readForGym(ddl), t = doc.tables.find(x => x.name === table), all = t.columns.map(c => c.col), d = (all.find(c => c.name === date) || look(doc, t).when).tok.text;
  return { id: `both:${cols.join('+')}`.slice(0, 80), title: `${cols.join(' + ')}: 묶어서 겹치지 않나`.slice(0, 120), with: '', stop: true, ...together(t.tok.text, d, cols.map(n => all.find(c => c.name === n).tok.text)) };
}
export const columnsOf = (ddl, table) => { const doc = readForGym(ddl), t = doc.tables.find(x => x.name === table), l = look(doc, t); return t.columns.map(c => c.col).filter(c => c !== l.pk).map(c => c.name); };
/** 이 표가 틀리면 함께 틀리는 파이프라인들. items는 파이프라인 흐름(/pipes/flow) */
export function hurtBy(items, table) {
  const out = [], line = readers(items, { id: '', saves: [table] }); while (line.length) { const x = line.shift(); if (out.includes(x)) continue; out.push(x); line.push(...readers(items, x)); } return out;
}
export const OWN_SQL = (ddl, table, date) => { const doc = readForGym(ddl), t = doc.tables.find(x => x.name === table), d = (t.columns.map(c => c.col).find(c => c.name === date) || look(doc, t).when).tok.text; return `-- value, ok, said 세 칸을 한 줄로 돌려주세요. ok가 거짓이면 알려요.\n-- :'day' 자리에 검사할 날이 들어가요.\nSELECT COUNT(*) AS value,\n  COUNT(*) > 0 AS ok,\n  '그날 ' || COUNT(*) || '줄' AS said\nFROM ${t.tok.text}\nWHERE ${d} >= ${DAY} AND ${d} < ${DAY} + 1`; };
/** 직접 만든 검사가 돌려준 것이 맞는 모양인가 → '' 이나 고칠 말 */
export function badOwn(r) {
  const names = r.cols.map(c => c.toLowerCase());
  if (['value', 'ok', 'said'].some((n, i) => names[i] !== n)) return `value, ok, said 세 칸을 이 차례로 돌려줘야 해요. 지금은 ${names.join(', ') || '아무것도 없어요'}.`;
  if (r.count !== 1) return `한 줄만 나와야 하는데 ${r.count}줄이 나왔어요. COUNT나 MAX처럼 한 줄로 모아 주세요.`;
  if (typeof r.rows[0][1] !== 'boolean') return 'ok 칸은 참이나 거짓이어야 해요 (예: COUNT(*) = 0). 자료가 없을 때 비지 않는지도 보세요.';
  return '';
}

/** quality.py --export 로 받은 기록 → [{day, table, id, title, value, ok, said}] 또는 던진다 */
export function readHistory(text) {
  let doc; try { doc = JSON.parse(text); } catch { throw new Error('JSON 파일이 아니에요. quality.py --export 로 만든 파일을 골라 주세요.'); }
  if (doc?.kind !== 'dq_history' || !Array.isArray(doc.rows)) throw new Error('데이터 지킴이의 기록 파일이 아니에요. quality.py --export 로 만든 파일을 골라 주세요.');
  return doc.rows.filter(r => /^\d{4}-\d\d-\d\d$/.test(r?.day) && typeof r.ok === 'boolean').map(r => ({ day: r.day, table: String(r.table), id: String(r.id), title: String(r.title), value: r.value === null || r.value === undefined ? null : Number(r.value), ok: r.ok, said: String(r.said || '') }));
}
