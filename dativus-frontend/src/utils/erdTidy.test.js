import test from 'node:test';
import assert from 'node:assert/strict';
import * as t from './erdTidy.js';
import * as H from './erdHistory.js';
import { arrange, sizeOf } from './erdPlace.js';

const T = (name, note = '', cols = [['id', '']]) => ({ name, note, columns: cols.map(([n, k]) => ({ name: n, note: k, type: 'INT', pk: n === 'id' })) });
const M = { tables: [T('users', '회원', [['id', ''], ['email', '로그인에 씀']]), T('Orders', '주문', [['id', ''], ['user_id', '']]), T('pay', '')], relations: [{ from: 'Orders', column: 'user_id', to: 'users' }] };

test('묶음: 만들고, 옮기고, 이름을 바꿔도 따라가고, 없애도 표는 그대로', () => {
  const zero = t.tidy(undefined), { id, extra } = t.addGroup(zero, ['Orders', 'pay'], '결제');
  assert.deepEqual(t.tablesIn(extra, id, M), ['Orders', 'pay']);
  assert.equal(t.groupOf(extra, 'ORDERS').name, '결제');
  const two = t.addGroup(extra, ['pay']);
  assert.notEqual(two.extra.groups[1].color, two.extra.groups[0].color);
  assert.deepEqual(t.tablesIn(two.extra, id, M), ['Orders']);                  // 표는 한 묶음에만
  assert.equal(t.groupOf(t.renamed(extra, 'pay', 'Payments'), 'payments').id, id);
  assert.equal(t.groupOf(t.putIn(extra, ['pay'], ''), 'pay'), undefined);
  assert.deepEqual(t.dropGroup(extra, id), zero);
});
test('메모 번호는 겹치지 않는다', () => {
  let x = t.tidy(null);
  for (let i = 0; i < 3; i++) x = t.addMemo(x, { x: 1.4, y: 2 }).extra;
  x = t.addMemo(t.dropMemo(x, 'm1'), { x: 0, y: 0 }).extra;
  assert.equal(new Set(x.memos.map(m => m.id)).size, 3);
  assert.equal(t.setMemo(x, 'm2', { text: '가' }).memos.find(m => m.id === 'm2').text, '가');
});
test('찾기', () => {
  const x = t.addMemo(t.addGroup(t.tidy(null), ['pay'], '결제').extra, { x: 0, y: 0 }).extra, all = t.setMemo(x, 'm1', { text: '결제는 나중에' });
  const names = (q) => t.search(M, all, q).map(r => r.name);
  assert.deepEqual(names('회원'), ['users']);
  assert.equal(names('users')[0], 'users');
  assert.deepEqual(names('로그인'), ['users.email']);
  assert.deepEqual(names('주문 user'), ['Orders.user_id']);
  assert.deepEqual(names('결제'), ['결제', '결제는 나중에']);
  assert.deepEqual(names('  '), []);
  assert.deepEqual(names('없는말'), []);
});
test('줄 맞추기는 겹치지 않는다', () => {
  const at = { users: { x: 5, y: 50 }, Orders: { x: 90, y: 10 }, pay: { x: 400, y: 30 } };
  const c = t.align(M.tables, at, 'column', true);
  assert.deepEqual([c.Orders, c.users.x], [{ x: 5, y: 10 }, 5]);
  assert.ok(c.pay.y >= c.Orders.y + sizeOf(M.tables[1], true));
  const near = { users: { x: 0, y: 0 }, Orders: { x: 20, y: 150 }, pay: { x: 30, y: 300 } }, two = [M.tables[1], M.tables[2]];
  for (const how of ['column', 'row']) {
    const r = t.align(two, near, how, true, [M.tables[0]]), h = sizeOf(M.tables[0], true);
    assert.ok(Object.values(r).every(p => p.x >= 250 || p.y >= h), how);
  }
  assert.equal(t.align(M.tables, at, 'top').users.y, 10);
  assert.deepEqual(t.align([M.tables[0]], at, 'left'), {});
});
test('설명만큼 표가 길어진 것도 자리 정리가 안다', () => {
  assert.ok(sizeOf(M.tables[0], true) > sizeOf(M.tables[0], false));
  const long = { tables: [T('a', '가', Array.from({ length: 12 }, (_, i) => [`c${i}`, '설명'])), T('b')], relations: [] }, p = arrange(long, true);
  assert.ok(p.b.y >= p.a.y + sizeOf(long.tables[0], true) || p.b.x > p.a.x + 200);
});
test('메모와 묶음도 되돌려진다', () => {
  const x = t.tidy(null), h = H.commit(H.start({ sql: '', spots: {}, extra: x }), { sql: '', spots: {}, extra: t.addMemo(x, { x: 0, y: 0 }).extra });
  assert.equal(H.undo(h).now.extra.memos.length, 0);
});
