import test from 'node:test';
import assert from 'node:assert/strict';
import * as P from './pipe.js';
import * as R from './pipeRun.js';

const D = P.sample('2026-12-25'), day = R.parse('date', '2026-12-24'), go = (doc, raw = R.samplesOf(doc)) => R.rehearse(doc, R.readSample(doc, raw).sources, day);
const COLS = D.nodes[0].conf.columns, rows = (...l) => ({ 'table:orders': l.map(([id, status, total, ordered_at]) => ({ id, status, total, ordered_at })) });
const ORDERS = rows(['1', 'paid', '100', '2026-12-23 23:50'], ['2', 'paid', '18000', '2026-12-24 00:00'], ['3', 'cancelled', '45000', '2026-12-24 11:30'], ['4', '', '7500', '2026-12-24 23:59'], ['5', 'paid', '9', '2026-12-25 00:00']);

test('하루의 경계, 취소, 빈 상태', () => {
  const r = go(D, ORDERS);
  assert.deepEqual(r.at.n1.rows.map(x => x.id), [2, 3, 4]);
  assert.deepEqual(r.at.n2.rows.map(x => x.id), [2, 4]);                       // 상태가 빈 줄은 “아니다”에서 남는다
  assert.deepEqual(r.at.n3.rows, [{ order_date: day, sales: 25500, orders: 2 }]);
  assert.equal(r.at.n2.lost[0].id, 3);
});
test('저장 방법마다 두 번 돌린 결과', () => {
  const sizes = (mode) => go(P.setConf(D, 'n4', { mode }), ORDERS).tables.map(t => t.daily_sales.length), same = (mode) => { const t = go(P.setConf(D, 'n4', { mode }), ORDERS).tables; return R.sameRows(t[1].daily_sales, t[2].daily_sales); };
  assert.deepEqual([sizes('day'), same('day')], [[1, 2, 2], true]);
  assert.deepEqual([sizes('append'), same('append')], [[1, 2, 3], false]);
  assert.deepEqual([sizes('all'), same('all')], [[1, 1, 1], true]);              // 어제 줄이 사라진다
});
test('키가 비면 저장에 실패하고 아무것도 남지 않는다', () => {
  const doc = P.setConf(P.dropNode(P.dropNode(D, 'n3'), 'n2'), 'n4', { mode: 'upsert', keys: ['status'] }), r = go(doc, ORDERS);
  assert.match(r.failed.why, /status 칸이 비어/);
  assert.equal(R.sameRows(r.tables[0].daily_sales || [], r.tables[1].daily_sales || []), true);
});
test('만든 예시는 늘 같고, 모두 읽히고, 거르기의 앞뒤가 다르다', () => {
  assert.deepEqual(R.samplesOf(D), R.samplesOf(D));
  const { bad } = R.readSample(D, R.samplesOf(D)), r = go(D);
  assert.equal(bad.size, 0);
  assert.ok(r.at.n1.lost.length > 0 && r.at.n2.lost.length > 0 && r.at.n2.rows.length > 1);
  const odd = { ...D, nodes: [{ ...D.nodes[0], conf: { ...D.nodes[0].conf, columns: Object.keys(P.TYPES).flatMap(kind => ['a', '이름', 'user_id', 'x'].map(n => ({ name: n + kind, kind }))) } }], edges: [] };
  assert.equal(R.readSample(odd, R.samplesOf(odd)).bad.size, 0);
});
test('합칠 표가 있으면 짝이 있는 줄과 없는 줄이 섞인다', () => {
  let d = P.setConf(D, 'n1', { columns: [...COLS, { name: 'user_id', kind: 'int' }] });
  const u = P.addNode(d, 'table', { x: 0, y: 0 }); d = P.setConf(u.doc, u.id, { table: 'users', columns: [{ name: 'id', kind: 'int' }, { name: 'name', kind: 'text' }] });
  const j = P.addNode(d, 'join', { x: 0, y: 0 }, 'n1'); d = P.setConf(P.link(j.doc, u.id, j.id, 'right').doc, j.id, { leftKey: 'user_id', rightKey: 'id' });
  const out = go(d).at[j.id].rows;
  assert.ok(out.some(x => x.name) && out.some(x => x.name === null));
});
test('고친 예시와 못 읽는 칸', () => {
  const doc = { ...D, sample: { day: '2026-12-25', tables: rows(['x', 'paid', '1만', '어제']) } };
  assert.equal(R.sampleDay(doc), '2026-12-25');
  assert.deepEqual([...R.readSample(doc, R.samplesOf(doc)).bad].map(b => b.split('|')[2]), ['id', 'total', 'ordered_at']);
  assert.deepEqual([R.show('time', R.parse('time', '2026-12-24 09:05')), R.show('date', day), R.show('num', 0.1 + 0.2)], ['2026-12-24 09:05', '2026-12-24', '0.3']);
});
