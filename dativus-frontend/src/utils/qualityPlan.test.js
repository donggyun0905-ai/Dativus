import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { DDL } from './gymData.js';
import { openErd, openShop, tryMany } from './gymRun.js';
import { toDbtTests, toQualityDag, toQualityFiles, toRunner } from './qualityCode.js';
import { incidentsFor, labSetup, labSteps } from './qualityLab.js';
import { EMPTY, OWN_SQL, against, badOwn, bothOf, checksOf, datesOf, hurtBy, labOthers, planOf, readHistory, sourcesOf, withTable } from './qualityPlan.js';
import { withDay } from './quality.js';

const DAY = '2026-12-25';
test('처음에는 표 하나만, 바꾼 것만 저장한다', () => {
  const p = planOf(DDL, EMPTY); assert.deepEqual(p.tables.map(t => t.table), ['orders']);
  const doc = withTable(EMPTY, 'orders', { on: { gap: false }, stop: { future: true } }), l = checksOf(DDL, doc, 'orders');
  assert.equal(l.find(c => c.id === 'gap').on, false); assert.equal(l.find(c => c.id === 'future').stop, true); assert.equal(doc.tables.orders.use, undefined);
  assert.equal(planOf(DDL, doc).tables[0].checks.some(c => c.id === 'gap'), false); assert.deepEqual(EMPTY.tables, {});
  assert.deepEqual(planOf(DDL, withTable(EMPTY, 'orders', { use: false })).tables, []); assert.equal(planOf(DDL, withTable(EMPTY, 'orders', { use: null })).tables.length, 1);
});
test('지키지 않는 표를 기다리지 않는다', () => { assert.equal(planOf(DDL, { ...EMPTY, after: 'users' }).after, ''); assert.equal(planOf(DDL, { ...EMPTY, after: 'orders' }).after, 'orders'); });
test('원본과 줄 수 견주기: 멀쩡하면 조용하고, 두 번 들어오면 울린다', async () => {
  const other = sourcesOf(DDL, 'orders')[0].table, c = { ...against(DDL, 'orders', '', other), on: true }, s = labSetup(DDL, 'orders'), setup = [...s.slice(0, -1), ...labOthers(DDL, 'orders', [c]), s.at(-1)], db = await PGlite.create(); await openShop(db);
  assert.ok(!sourcesOf(DDL, 'orders').some(x => x.table === 'users'));
  const run = async (i) => { const r = await tryMany(db, labSteps(setup, i, [c], [DAY], DAY)); assert.ifError(r.error?.raw); assert.equal(badOwn(r.results[0]), ''); return r.results[0].rows[0]; };
  assert.equal((await run(null))[1], true); const bad = await run(incidentsFor(DDL, 'orders').find(i => i.id === 'twice')); assert.equal(bad[1], false); assert.match(bad[2], /줄, 여기/); await db.close();
});
test('직접 만들기의 보기 SQL은 그날 것만 센다', async () => {
  const db = await PGlite.create(); await openShop(db); const c = { sql: OWN_SQL(DDL, 'orders', '') }, run = async (i) => (await tryMany(db, labSteps(labSetup(DDL, 'orders'), i, [c], [DAY], DAY))).results[0];
  const fine = await run(null); assert.equal(badOwn(fine), ''); assert.ok(fine.rows[0][0] < 300); assert.equal((await run(incidentsFor(DDL, 'orders').find(i => i.id === 'missing'))).rows[0][1], false); await db.close();
});
test('직접 만든 검사의 모양', () => {
  assert.match(badOwn({ cols: ['a'], rows: [[1]], count: 1 }), /세 칸/); assert.match(badOwn({ cols: ['value', 'ok', 'said'], rows: [], count: 0 }), /한 줄만/); assert.match(badOwn({ cols: ['value', 'ok', 'said'], rows: [[1, null, 'x']], count: 1 }), /참이나 거짓/); assert.equal(badOwn({ cols: ['value', 'ok', 'said'], rows: [[1, true, 'x']], count: 1 }), '');
});
test('날짜 칸을 바꾸면 그 칸으로 검사한다', async () => {
  const ddl = 'CREATE TABLE pays (id BIGINT PRIMARY KEY, amount INT NOT NULL, created_at TIMESTAMP NOT NULL, paid_at TIMESTAMP NOT NULL);'; assert.deepEqual(datesOf(ddl, 'pays').sort(), ['created_at', 'paid_at']);
  const alt = datesOf(ddl, 'pays')[1], l = checksOf(ddl, withTable(EMPTY, 'pays', { date: alt }), 'pays'); assert.ok(l.find(c => c.id === 'volume').sql.includes(alt)); const db = await PGlite.create(); await openErd(db, ddl, '2026-12-26');
  const r = await tryMany(db, labSteps(labSetup(ddl, 'pays', alt), null, l, [DAY], DAY)); assert.ifError(r.error?.raw); assert.ok(r.results.every(x => x.rows[0][1]), JSON.stringify(r.results.map(x => x.rows[0]))); await db.close();
});
test('코드: 파이썬 글자를 깨뜨리지 않고, 비밀값을 적지 않는다', () => {
  const plan = { at: '07:05', after: '', tables: [{ table: 'a"b', checks: [{ id: 'own:1', title: "It's \"x\"", why: 'w', stop: true, sql: "SELECT '\\d\"\"\"' AS value, true AS ok, :'day' AS said" }] }] }, code = toRunner(plan);
  assert.ok(code.includes('\\\\d\\"\\"\\"')); assert.ok(code.includes('SET TRANSACTION READ ONLY')); assert.ok(!/https?:\/\//.test(code)); assert.ok(code.includes('접속하지 못해서') && code.includes('검사를 돌리지 않았어요')); assert.match(toQualityDag(plan, DAY), /"5 7 \* \* \*"/); assert.match(toQualityDag({ ...plan, after: 'orders' }, DAY), /\[Asset\("orders"\)\]/);
});
test('dbt: 한글 칸이라 이름이 같아져도 파일이 겹치지 않는다', () => {
  const c = (id) => ({ id, title: id, why: '', stop: false, sql: `SELECT 1 AS value, :'now'::timestamp > :'day'::date AS ok, '' AS said` }), l = toDbtTests({ tables: [{ table: '주문', checks: [c('blank:이름'), c('blank:주소')] }] });
  assert.equal(new Set(l.map(f => f.name)).size, 2); assert.ok(l.every(f => /^dbt\/tests\/[a-z0-9_]+\.sql$/.test(f.name) && !f.text.includes(":'"))); assert.ok(l[0].text.includes('Asia/Seoul')); assert.equal(toQualityFiles(planOf(DDL, EMPTY), DAY)[0].name, 'quality.py');
});
test('기록 파일 읽기', () => {
  assert.throws(() => readHistory('x'), /JSON/); assert.throws(() => readHistory('{"rows":[]}'), /기록 파일이 아니/); assert.throws(() => readHistory('null'), /기록 파일이 아니/);
  assert.deepEqual(readHistory(JSON.stringify({ kind: 'dq_history', rows: [{ day: DAY, table: 'a', id: 'x', title: 't', value: null, ok: false, said: 's' }, { day: 'bad' }, null] })), [{ day: DAY, table: 'a', id: 'x', title: 't', value: null, ok: false, said: 's' }]); assert.ok(withDay(":'day'", DAY) === `'${DAY}'`);
});
test('사고 실험실: 이미 비어 있는 칸(자기 표를 가리키는 칸)을 비우는 사고는 내지 않는다', () => {
  const ddl = 'CREATE TABLE staff (id BIGINT PRIMARY KEY, manager_id BIGINT REFERENCES staff(id), phone TEXT, hired_at TIMESTAMP NOT NULL);'; assert.match(incidentsFor(ddl, 'staff').find(i => i.id === 'blank').sql, /SET phone = NULL/);
  assert.equal(incidentsFor(ddl.replace(', phone TEXT', ''), 'staff').some(i => i.id === 'blank'), false);
});
test('묶어서 겹치지 않나: 번호가 새로 매겨져도 찾는다', async () => {
  const c = { ...bothOf(DDL, 'orders', '', ['user_id', 'ordered_at']), on: true }, db = await PGlite.create(); await openShop(db); const setup = labSetup(DDL, 'orders'), i = { sql: "INSERT INTO orders SELECT (x.id + 900000), (ARRAY[x.user_id])[1], x.status, x.ordered_at FROM orders x WHERE x.ordered_at >= :'day'::date" };
  const cols = (await tryMany(db, [...setup.map(s => withDay(s, DAY)), { ask: 'SELECT * FROM orders LIMIT 1' }])).results[0].cols; i.sql = `INSERT INTO orders SELECT ${cols.map(n => (n === 'id' ? 'id + 900000' : n)).join(', ')} FROM orders WHERE ordered_at >= :'day'::date`;
  const go = async (x) => { const r = await tryMany(db, labSteps(setup, x, [c, { sql: c.rows }], [DAY], DAY, true)); assert.ifError(r.error?.raw); return r.results; }; assert.equal((await go(null))[0].rows[0][1], true); const bad = await go(i); assert.equal(bad[0].rows[0][1], false); assert.ok(bad[1].count > 1); await db.close();
});
test('ERD에 없는 원본과 견주기, 이상한 이름은 막는다', () => { assert.ok(against(DDL, 'orders', '', 'src_orders|created').sql.includes('FROM src_orders WHERE created')); assert.equal(against(DDL, 'orders', '', 'a; DROP TABLE x|d'), null); assert.equal(labOthers(DDL, 'orders', [{ with: 'src_orders|created' }]).length, 1); });
test('함께 틀리는 파이프라인: 건너서도 찾고, 물고 있어도 끝난다', () => { const P = (id, reads, saves) => ({ id, title: id, reads, saves }); assert.deepEqual(hurtBy([P('a', ['orders'], ['daily']), P('b', ['daily'], ['monthly']), P('c', ['monthly'], ['daily']), P('d', ['users'], ['x'])], 'orders').map(x => x.id), ['a', 'b', 'c']); });
