import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { DDL } from './gymData.js';
import { openShop, tryMany } from './gymRun.js';
import { compare } from './gymGrade.js';
import { toPipe } from './martPipe.js';
import { parse, readSample, runDay, sampleDay, samplesOf } from './pipeRun.js';
import { changeDemo, checksSql, compareSql, design, designMany, factsOf, summaryOf, withDay } from './mart.js';

const db = new PGlite(); await openShop(db);
const DAY = '2026-12-26', go = async (steps) => { const r = await tryMany(db, steps); assert.equal(r.error, undefined, r.error?.raw + '\n' + r.sql); return r.results; };

test('가게: 무엇을 기록 표로 볼지', () => { assert.equal(factsOf(DDL)[0].table, 'order_items'); assert.ok(!factsOf(DDL).some(f => ['users', 'products'].includes(f.table))); });
test('가게: 별 모양으로 바꾸고, 같은 답이 나온다', async () => {
  const m = design(DDL, 'order_items');
  assert.deepEqual([m.fact.table, m.dims.map(d => d.table), m.fact.links.map(l => l.n), m.total.n], ['fact_order_items', ['dim_user', 'dim_product'], ['user_key', 'product_key'], 'amount']);
  assert.ok(!/phone|김/.test(m.ddl)); assert.ok(m.notes.some(n => /unit_price/.test(n.text) && n.kind === '조심'));
  const c = compareSql(m), [a, b, ...checks] = await go([m.ddl, withDay(m.fill, DAY), { ask: c.before }, { ask: c.after }, ...checksSql(m).map(x => ({ ask: x.sql }))]);
  assert.ok(a.count > 5 && compare(b, a, true).ok); assert.ok(c.joins[0] >= 2);
  for (const r of checks) assert.equal(String(Number(r.rows[0][0])), String(Number(r.rows[0][1])));
});
test('하루치는 몇 번을 돌려도 같다', async () => {
  const m = design(DDL, 'order_items'), count = { ask: `SELECT COUNT(*), SUM(amount) FROM ${m.fact.table}` }, daily = withDay(m.daily, '2026-11-30'), [a, b] = await go([m.ddl, withDay(m.fill, DAY), count, daily, daily, count]);
  assert.deepEqual(a.rows, b.rows);
});
test('주문 금액처럼 위쪽 표의 숫자는 넣지 않고 까닭을 말한다', () => {
  const m = design(DDL.replace("status TEXT NOT NULL,", "status TEXT NOT NULL, total_price INT,"), 'order_items');
  assert.ok(m.notes.some(n => /total_price/.test(n.text) && /부풀려져요/.test(n.why))); assert.ok(!/total_price/.test(m.ddl));
});
test('이력을 남기면 지난 매출이 그대로, 덮어쓰면 함께 바뀐다', async () => {
  const d = changeDemo(DDL, 'order_items', {}, 'dim_user', DAY), keep = await go(d.keep), over = await go(d.over);
  assert.equal(d.col, 'city'); assert.deepEqual(keep[2].rows, keep[1].rows); assert.notDeepEqual(over[2].rows, over[1].rows); assert.equal(over[2].rows[0][1], over[1].rows[0][1]);
  assert.equal(keep[3].count, 2); assert.equal(over[3].count, 1);
});
test('합친 표의 번호는 남는다: 이름을 빼도 강사별로 볼 수 있다', async () => {
  const ddl = `CREATE TABLE teachers (id INT PRIMARY KEY, name TEXT NOT NULL);\nCREATE TABLE courses (id INT PRIMARY KEY, teacher_id INT NOT NULL REFERENCES teachers(id), title TEXT NOT NULL);\nCREATE TABLE members (id INT PRIMARY KEY);\nCREATE TABLE enrollments (id INT PRIMARY KEY, member_id INT REFERENCES members(id), course_id INT REFERENCES courses(id), paid_amount INT, enrolled_at TIMESTAMP);`;
  const m = design(ddl, 'enrollments'), d = m.dims.find(x => x.table === 'dim_course');
  assert.deepEqual(d.cols.map(c => c.n), ['title', 'teacher_id']); assert.deepEqual(d.dropped, ['teacher.name']);
});
test('펼칠지 따로 둘지 고를 수 있다', () => { const m = design(DDL, 'order_items', { roles: { orders: 'dim' } }); assert.deepEqual(m.dims.map(d => d.table), ['dim_order', 'dim_product']); });
test('파이프라인으로 옮긴 그림: 다 이어지고, 예시 데이터가 끝까지 간다', () => {
  const p = toPipe(design(DDL, 'order_items', { history: ['dim_user'] }), '2026-12-26'), day = parse('date', sampleDay(p.doc)), { sources } = readSample(p.doc, samplesOf(p.doc)), out = runDay(p.doc, sources, day);
  assert.equal(out.failed, null); assert.ok(out.db.fact_order_items.length >= 3); assert.ok(p.notes.some(n => /이력/.test(n)));
});
test('두 기록이 같은 설명 표를 나눠 쓴다. 바로 이으면 불어난다', async () => {
  const m = designMany(DDL, ['order_items', 'reviews']);
  assert.equal(m.ddl.match(/CREATE TABLE dim_user/g).length, 1); assert.deepEqual(m.bus.rows.map(r => r.uses.filter(Boolean).length), [2, 2, 2]);
  const [right, wrong, truth] = await go([m.ddl, withDay(m.fill, DAY), { ask: m.across.right }, { ask: m.across.wrong }, { ask: m.across.truth }]);
  assert.ok(right.count >= 5); assert.ok(Number(wrong.rows[0][0]) > 2 * Number(truth.rows[0][0]));
  assert.equal(right.rows.reduce((a, r) => a + Number(r[1] || 0), 0), Number(truth.rows[0][0]));
});
test('요약 표: 줄은 줄고 답은 같다. 사람 수는 더하면 틀린다', async () => {
  const m = design(DDL, 'order_items'), s = summaryOf(m), [size, big, small, people, a, b] = await go([m.ddl, withDay(m.fill, DAY), s.ddl, s.fill, { ask: s.sizes }, { ask: s.big }, { ask: s.small }, { ask: s.people.sql }, { ask: `SELECT SUM(amount), COUNT(*) FROM ${s.table}` }, withDay(s.daily, '2026-11-30'), withDay(s.daily, '2026-11-30'), { ask: `SELECT SUM(amount), COUNT(*) FROM ${s.table}` }]);
  assert.ok(size.rows[0][1] < size.rows[0][0]); assert.ok(compare(small, big, true).ok); assert.ok(people.rows.some(r => Number(r[1]) > Number(r[2]))); assert.deepEqual(a.rows, b.rows);
});
