import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { cardSql, factOf, factTables, fill, rangeOf, suggest } from './board.js';
import { DDL, shopSql } from './gymData.js';
import { forGym } from './gymErd.js';
import { applyChange, gapsOf, moveBoard, movePipe, movePlan, safeSteps, touches, whatIf } from './link.js';
import { sample, shape } from './pipe.js';
import { EMPTY, bothOf, checksOf, planOf, withTable } from './qualityPlan.js';
import { readDdl } from './ddlRead.js';

const board = (doc = suggest(DDL)) => ({ id: 'b1', title: '아침 보고', doc });
const world = (more = {}) => ({ sql: DDL, boards: [], plan: null, pipes: [], ...more });
const columns = readDdl(DDL).tables.flatMap(t => t.columns.map(c => ({ kind: 'rename', table: t.name, column: c.col.name, to: `${c.col.name}_v2` })));
const cards = factTables(DDL).flatMap(({ table }) => { const f = factOf(DDL, table); return [...f.measures.map(m => ({ kind: 'number', measure: m.id })), ...f.dims.map(d => ({ kind: 'bar', measure: 'count', by: d.id })), ...f.dims.slice(0, 3).map(d => ({ kind: 'line', measure: 'count', split: d.id, grain: 'day' }))].map((c, i) => ({ id: `${table}${i}`, fact: table, skip: [], ...c })); });

test('어떤 칸의 이름을 바꿔도: 고친 카드의 SQL은 이름만 다르거나, 못 고친다고 말한다', () => {
  let same = 0, told = 0;
  for (const c of columns) {
    const r = whatIf(world({ boards: [board({ ...suggest(DDL), cards })] }), c), after = forGym(r.sql).ddl, next = moveBoard(DDL, { cards }, c), left = new Set((r.broken[0]?.left || []).map(x => x.card));
    cards.forEach((k, i) => {
      const f = factOf(DDL, k.fact), g = factOf(after, next.cards[i].fact), a = f && cardSql(f, k), b = g && cardSql(g, next.cards[i]); if (!a) return;
      if (b && b.replaceAll(c.to, c.column) === a) same++; else { assert.ok(left.size, `${c.table}.${c.column}: ${k.fact} ${k.kind} ${k.measure} ${k.by || k.split || ''} 가 말없이 달라짐`); told++; }
    });
  }
  assert.ok(same > 500, `${same}`); assert.ok(told < same / 5, `${told}/${same}`);
});
test('고친 카드를 진짜로 돌리면 바꾸기 전과 같은 숫자가 나온다', async () => {
  const c = { kind: 'rename', table: 'orders', column: 'status', to: 'order_state' }, doc = suggest(DDL), db = await PGlite.create(); await db.exec(shopSql(1));
  const r = rangeOf(doc, '2026-12-26'), run = async (ddl, d) => { const out = []; for (const k of d.cards) { const f = factOf(ddl, k.fact), s = cardSql(f, k); if (s) out.push((await db.query(fill(s, r))).rows); } return out; };
  const before = await run(DDL, doc); await db.exec('ALTER TABLE orders RENAME COLUMN status TO order_state'); const w = whatIf(world({ boards: [board(doc)] }), c);
  assert.ok(before.flat().length > 20); assert.deepEqual(await run(forGym(w.sql).ddl, w.next.boards[0].doc), before); await db.close();
});
test('안 고치면 무엇이 틀어지는지 말한다', () => {
  const doc = suggest(DDL), r = whatIf(world({ boards: [board(doc)] }), { kind: 'drop', table: 'orders', column: 'status' }); assert.match(JSON.stringify(r.broken[0].items), /취소를 빼던 조건이 풀려/); assert.equal(r.next.boards.length, 0);
  const n = whatIf(world({ boards: [board(doc)] }), { kind: 'rename', table: 'orders', column: 'status', to: 'state2' }); assert.deepEqual(n.broken[0].left, []); assert.equal(n.next.boards.length, 1);
  assert.deepEqual(whatIf(world({ boards: [board(doc)] }), { kind: 'rename', table: 'users', column: 'phone', to: 'mobile' }).broken, []);
});
test('파이프라인: 읽은 바로 뒤에서 옛 이름으로 돌려놓고, 저장하는 모양은 그대로', () => {
  const doc = sample('2026-12-01'), out = (d) => { const { at } = shape(d); return d.nodes.filter(n => n.kind === 'save').map(n => at[n.id].cols); }, sql = 'CREATE TABLE orders (id BIGINT PRIMARY KEY, status TEXT, total NUMERIC, ordered_at TIMESTAMP);', w = { sql, boards: [], plan: null, pipes: [{ id: 'p', title: '매출', doc }] };
  for (const column of ['status', 'total', 'ordered_at']) { const r = whatIf(w, { kind: 'rename', table: 'orders', column, to: 'fresh' }); assert.match(r.broken[0].items[0].what, new RegExp(`${column} 칸이 없어서 읽다가`)); assert.deepEqual(r.broken[0].left, []); const d = r.next.pipes[0].doc; assert.deepEqual(out(d), out(doc)); assert.ok(d.nodes.every(n => shape(d).at[n.id].ready)); assert.equal(d.nodes.length, doc.nodes.length + 1); }
  assert.match(whatIf(w, { kind: 'type', table: 'orders', column: 'total', to: 'TEXT' }).broken[0].items[0].what, /숫자가 아니라서/);
  assert.match(whatIf(w, { kind: 'dropTable', table: 'orders' }).broken[0].items[0].what, /표가 없어서/);
  const to = whatIf(w, { kind: 'renameTable', table: 'orders', to: 'sales' }).next.pipes[0].doc; assert.equal(to.nodes[0].conf.table, 'sales');
  const target = { ...w, sql: 'CREATE TABLE daily_sales (order_date DATE PRIMARY KEY, sales NUMERIC, orders INT);' }, s = whatIf(target, { kind: 'rename', table: 'daily_sales', column: 'order_date', to: 'day' }); assert.deepEqual(s.broken[0].left, []); assert.deepEqual(out(s.next.pipes[0].doc)[0].map(c => c.name), ['day', 'sales', 'orders']); assert.equal(s.next.pipes[0].doc.nodes.find(n => n.kind === 'save').conf.day, 'day');
  assert.deepEqual(movePipe(doc, { kind: 'rename', table: 'users', column: 'id', to: 'x' }), doc); assert.ok(touches(sql, { reads: ['public.Orders'], saves: [] }));
});
test('지킴이: 꺼 둔 것, 세게 해 둔 것, 직접 만든 것이 따라간다', () => {
  const ids = checksOf(DDL, EMPTY, 'orders'), col = ids.find(c => c.kind === 'values')?.column || 'status', c = { kind: 'rename', table: 'orders', column: col, to: 'renamed' };
  const plan = withTable(EMPTY, 'orders', { on: { [`values:${col}`]: false }, own: [{ ...bothOf(DDL, 'orders', '', ['user_id', col]) }, { id: 'own:1', title: '내 검사', with: '', stop: false, sql: `SELECT COUNT(*) AS value, true AS ok, '' AS said FROM orders WHERE ${col} IS NULL` }] });
  const r = whatIf(world({ plan }), c), text = JSON.stringify(r.broken[0].items); assert.match(text, /정해 둔 것이 풀려요/); assert.match(text, /내 검사/);
  const n = r.next.plan; assert.equal(n.tables.orders.on['values:renamed'], false); assert.match(n.tables.orders.own[0].sql, /renamed/); assert.ok(r.broken[0].left.some(x => x.what.includes('내 검사')));
  assert.match(JSON.stringify(r.broken[0].left), /추천하던 검사가 빠져요/);
  const s = whatIf(world({ plan }), { ...c, to: 'pay_status' }), kinds = (d, p) => planOf(d, p).tables.map(t => [t.table, t.checks.map(x => x.kind)]); assert.deepEqual(kinds(forGym(s.sql).ddl, s.next.plan), kinds(DDL, plan));
});
test('어떤 표의 이름을 바꿔도 지키던 표는 그대로다', () => {
  for (const t of readDdl(DDL).tables) { const c = { kind: 'renameTable', table: t.name, to: `z_${t.name}` }, after = forGym(applyChange(DDL, c)).ddl, plan = withTable(EMPTY, 'reviews', { use: true }), was = planOf(DDL, plan).tables.map(x => (x.table === t.name ? c.to : x.table)).sort(); assert.deepEqual(planOf(after, movePlan(DDL, after, plan, c)).tables.map(x => x.table).sort(), was, t.name); }
});
test('받아 둔 코드', () => {
  const r = whatIf(world({ plan: EMPTY }), { kind: 'rename', table: 'orders', column: 'user_id', to: 'member_id' }), at = (t) => r.code.filter(x => x.tool === t).map(x => x.what).join(); assert.match(at('quality') + at('mart'), /./); assert.match(at('stream'), /받는 쪽부터/); assert.match(at('big'), /저장 순서에 든 칸/);
  assert.match(whatIf(world(), { kind: 'rename', table: 'orders', column: 'status', to: 's' }).code.find(x => x.tool === 'big').what, /RENAME COLUMN `status` TO `s`/);
});
test('멈추지 않고 바꾸는 차례를 진짜로 돌린다', async () => {
  const sql = 'CREATE TABLE orders (id BIGINT PRIMARY KEY, total INT, memo TEXT);';
  for (const c of [{ kind: 'rename', table: 'orders', column: 'total', to: 'amount' }, { kind: 'type', table: 'orders', column: 'total', to: 'NUMERIC(12,2)' }, { kind: 'drop', table: 'orders', column: 'memo' }, { kind: 'renameTable', table: 'orders', to: 'sales' }, { kind: 'dropTable', table: 'orders' }]) {
    const db = await PGlite.create(); await db.exec(`${sql} INSERT INTO orders VALUES (1, 100, 'a'), (2, NULL, 'b');`);
    for (const s of safeSteps(sql, c)) if (s.sql) { const r = await db.exec(s.sql); if (/^SELECT/.test(s.sql)) assert.equal(Number(r[0].rows[0].count), 0); }
    if (c.kind === 'rename') assert.deepEqual((await db.query('SELECT * FROM orders ORDER BY id')).rows, [{ id: 1, memo: 'a', amount: 100 }, { id: 2, memo: 'b', amount: null }]);
    await db.close();
  }
});
test('도구 사이의 빈틈', () => {
  const b = board({ ...suggest(DDL), cards: [{ id: 'c', fact: 'reviews', kind: 'number', measure: 'count', skip: [] }] }), pipe = (at) => ({ id: 'p', title: '채우기', doc: { ...sample('2026-12-01'), nodes: [{ id: 'n4', kind: 'save', name: '', x: 0, y: 0, conf: { table: 'orders', mode: 'day', day: 'ordered_at', keys: [] } }], edges: [], schedule: { every: 'day', at, start: '2026-12-01' } } });
  const g = gapsOf(world({ boards: [b], plan: EMPTY })); assert.equal(g.length, 1); assert.match(g[0].what, /reviews.*지키는 검사가 없어요/); const p = planOf(DDL, g[0].fix).tables.map(t => t.table); assert.ok(p.includes('reviews') && p.includes('orders')); assert.deepEqual(gapsOf(world({ boards: [b], plan: g[0].fix })), []);
  const early = gapsOf(world({ plan: EMPTY, pipes: [pipe('07:00')] })); assert.match(early[0].what, /채우기 전에/); assert.equal(planOf(DDL, early[0].fix).after, 'orders'); assert.deepEqual(gapsOf(world({ plan: early[0].fix, pipes: [pipe('07:00')] })), []); assert.deepEqual(gapsOf(world({ plan: EMPTY, pipes: [pipe('05:00')] })), []);
  assert.match(gapsOf(world({ plan: withTable(EMPTY, 'reviews', { use: true }), boards: [board({ ...b.doc, cards: [{ ...b.doc.cards[0], measure: 'sum:없는칸' }] })] }))[0].what, /이미 어긋나/);
});
test('다른 DB로 적은 ERD도', () => {
  const sql = 'CREATE TABLE `Orders` (`Id` BIGINT AUTO_INCREMENT PRIMARY KEY, `UserId` INT NOT NULL, `Total` DECIMAL(10,2), `Status` ENUM(\'paid\',\'cancelled\'), `CreatedAt` DATETIME, FOREIGN KEY (`UserId`) REFERENCES `Users`(`Id`)) ENGINE=InnoDB; CREATE TABLE `Users` (`Id` INT PRIMARY KEY, `City` VARCHAR(20));', ddl = forGym(sql).ddl, r = whatIf({ sql, boards: [board(suggest(ddl))], plan: EMPTY, pipes: [] }, { kind: 'rename', table: 'Orders', column: 'Status', to: 'State2' });
  const b = r.broken.find(x => x.tool === 'board'); assert.ok(b); assert.deepEqual(b.left, []); assert.match(r.sql, /`State2` ENUM/);
});
