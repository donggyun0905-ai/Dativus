import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutErd, issueMarks } from './erdLayout.js';

const T = (name, n = 3) => ({ name, columns: Array.from({ length: n }, (_, i) => ({ name: i ? `c${i}` : 'id', pk: !i })) });
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test('부모는 왼쪽, 상자는 겹치지 않는다', () => {
  const tables = [T('items', 9), T('orders'), T('users', 5), T('products'), T('logs')];
  const rel = [{ from: 'orders', column: 'c1', to: 'users' }, { from: 'items', column: 'c1', to: 'orders' }, { from: 'items', column: 'c2', to: 'products' }];
  const { boxes, edges, width, height } = layoutErd(tables, rel);
  assert.ok(boxes.users.x < boxes.orders.x && boxes.orders.x < boxes.items.x);
  const all = Object.values(boxes);
  all.forEach((a, i) => all.slice(i + 1).forEach(b => assert.ok(!overlap(a, b))));
  all.forEach(b => assert.ok(b.x + b.w <= width && b.y + b.h <= height));
  assert.equal(edges.length, 3);
});
test('서로 물리거나 자기를 가리켜도 멈추지 않는다', () => {
  const r = layoutErd([T('a'), T('b')], [{ from: 'a', column: 'c1', to: 'b' }, { from: 'b', column: 'c1', to: 'a' }, { from: 'a', column: 'c2', to: 'a' }, { from: 'a', column: 'c1', to: '없음' }]);
  assert.equal(r.edges.length, 3);
});
test('빈 것과 많은 것', () => {
  assert.deepEqual(layoutErd([], []).edges, []);
  const many = Array.from({ length: 40 }, (_, i) => T(`t${i}`));
  const all = Object.values(layoutErd(many, []).boxes);
  assert.equal(all.length, 40);
  all.forEach((a, i) => all.slice(i + 1).forEach(b => assert.ok(!overlap(a, b))));
});
test('단계를 건너뛰는 선은 상자 위로 돌아간다', () => {
  const rel = [{ from: 'b', column: 'c1', to: 'a' }, { from: 'c', column: 'c1', to: 'b' }, { from: 'c', column: 'c2', to: 'a' }];
  const { boxes, edges } = layoutErd([T('a'), T('b'), T('c')], rel);
  const y = +edges[2].path.match(/V([\d.]+)/)[1];
  assert.ok(Object.values(boxes).every(b => y < b.y));
  assert.ok(!/V/.test(edges[0].path));
});
test('문제 표시는 가장 무거운 것으로', () => {
  const m = issueMarks([{ level: '제안', table: 'a', column: 'x', what: '가' }, { level: '위험', table: 'a', column: '', what: '나' }, { level: '주의', table: 'b', column: 'y', what: '다' }]);
  assert.deepEqual(m.a, { level: '위험', text: '나 외 1개' });
  assert.equal(m['a.x'].level, '제안');
  assert.equal(m.b.text, '다');
  assert.deepEqual(issueMarks(undefined), {});
});
