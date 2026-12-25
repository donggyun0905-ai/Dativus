import test from 'node:test';
import assert from 'node:assert/strict';
import * as H from './erdHistory.js';
import { arrange, placeTables, NODE_W } from './erdPlace.js';

const at = (sql) => ({ sql, spots: null });
test('되돌리기와 다시', () => {
  let h = H.start(at('a'));
  h = H.commit(h, at('b')); h = H.commit(h, at('c'));
  assert.equal(H.undo(h).now.sql, 'b');
  assert.equal(H.redo(H.undo(h)).now.sql, 'c');
  assert.equal(H.commit(H.undo(h), at('d')).next.length, 0);      // 되돌린 뒤 새로 고치면 '다시'는 없어진다
  assert.equal(H.undo(H.start(at('a'))).now.sql, 'a');
});
test('이어서 친 글자는 한 번에 되돌려진다', () => {
  let h = H.start(at(''));
  for (const s of ['x', 'xy', 'xyz']) h = H.commit(h, at(s), 'type');
  assert.equal(H.undo(h).now.sql, '');
  h = H.commit(H.seal(h), at('xyz!'), 'type');
  assert.equal(H.undo(h).now.sql, 'xyz');
});

const T = (name) => ({ name, columns: [{ name: 'id', pk: true }, { name: 'x' }] });
test('새 표는 있던 표를 밀지 않고 빈 자리에', () => {
  const model = { tables: [T('a'), T('B'), T('c')], relations: [] };
  const p = placeTables(model, { a: { x: 0, y: 0 }, b: { x: 400, y: 0 } });
  assert.deepEqual([p.a, p.B], [{ x: 0, y: 0 }, { x: 400, y: 0 }]);
  const hit = (q, r) => Math.abs(q.x - r.x) < NODE_W && Math.abs(q.y - r.y) < 100;
  assert.equal(hit(p.c, p.a) || hit(p.c, p.B), false);
  assert.equal(Object.keys(arrange(model)).length, 3);
});
