import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { SEEDS, shopSql, makeShop } from './gymData.js';
import { LEVELS, PROBLEMS } from './gymProblems.js';
import { compare, refuse } from './gymGrade.js';

const dbs = await Promise.all(SEEDS.map(async (s) => { const db = new PGlite(); await db.exec(shopSql(s)); return db; }));
const run = async (db, sql) => { const r = (await db.exec(sql, { rowMode: 'array' })).filter(x => x.fields.length).at(-1); return { cols: r.fields.map(f => f.name), rows: r.rows }; };

for (const p of PROBLEMS) test(`${LEVELS[p.level]} · ${p.title}`, async () => {
  assert.equal(p.hints.length, 2);
  let caught = p.traps.map(() => false);
  for (const db of dbs) {
    const want = await run(db, p.answer);
    assert.equal(want.cols.length, p.cols.length);
    assert.ok(want.rows.length > 0, '정답이 비어 있으면 안 된다');
    assert.ok(compare(want, want, p.ordered).ok);
    for (const [i, t] of p.traps.entries()) if (!compare(await run(db, t), want, p.ordered).ok) caught[i] = true;
  }
  assert.deepEqual(caught, p.traps.map(() => true), '흔한 실수를 맞다고 하면 안 된다');
});
test('번호가 겹치지 않고, 순서 문제는 문제에도 적혀 있다', () => {
  assert.equal(new Set(PROBLEMS.map(p => p.id)).size, PROBLEMS.length);
  for (const p of PROBLEMS) assert.equal(!!p.ordered, /순서로/.test(p.ask), p.id);
});
test('자료는 씨앗마다 같고 서로 다르다', () => {
  assert.deepEqual(makeShop(1), makeShop(1));
  assert.notDeepEqual(makeShop(1).orders, makeShop(2).orders);
});
test('무엇이 다른지 말한다', () => {
  const W = { cols: ['a', 'b'], rows: [[1, 'x'], [2, 'y']] };
  assert.ok(compare({ cols: ['b', 'a'], rows: [['y', '2'], ['x', 1n]] }, W).ok);                 // 칸·줄 순서와 숫자 모양은 달라도 된다
  assert.match(compare({ cols: ['a', 'b'], rows: [[2, 'y'], [1, 'x']] }, W, true).why, /순서만/);
  assert.match(compare({ cols: ['a'], rows: [[1], [2]] }, W).why, /칸이 2개/);
  assert.match(compare({ cols: ['a', 'b', 'c'], rows: [[1, 'x', 0], [2, 'y', 0]] }, W).why, /더 있어요/);
  assert.match(compare({ cols: ['a', 'b'], rows: [[1, 'x'], [2, 'y'], [1, 'x'], [2, 'y']] }, W).why, /불어났/);
  assert.match(compare({ cols: ['a', 'b'], rows: [] }, W).why, /하나도/);
  assert.match(compare({ cols: ['a', 'b'], rows: [[1, 'x'], [2, 'z']] }, W).why, /“b” 값이/);
  assert.match(compare({ cols: ['a', 'b'], rows: [[1, 'y'], [2, 'x']] }, W).why, /짝이/);
});
test('거래 문장만 거른다', () => {
  assert.match(refuse('  '), /적어/);
  assert.match(refuse('SELECT 1; COMMIT;'), /COMMIT/);
  assert.equal(refuse("SELECT 'commit' AS begin_at, x FROM t -- commit"), '');
  assert.equal(refuse('SELECT CASE WHEN a THEN 1\nEND FROM t'), '');
});
