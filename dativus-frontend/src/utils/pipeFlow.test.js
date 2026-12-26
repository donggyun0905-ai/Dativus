import test from 'node:test';
import assert from 'node:assert/strict';
import { sample } from './pipe.js';
import { toCode } from './pipeCode.js';
import { feeders, flowOf, readers } from './pipeFlow.js';

const P = (id, reads, saves, every = 'day', at = '06:00', wait) => ({ id, title: id, reads, saves, schedule: { every, at, start: '2026-12-01', ...(wait ? { wait } : {}) } });
const what = (items) => flowOf(items).issues.map(i => `${i.level} ${i.what}`);
test('이어지는 순서', () => {
  const l = [P('c', ['b_t'], ['c_t'], 'after', '06:00', ['b_t']), P('a', ['raw'], ['a_t']), P('b', ['public.A_t', 'raw'], ['b_t'], 'after', '06:00', ['public.a_t'])], f = flowOf(l);
  assert.deepEqual(f.levels, [['a'], ['b'], ['c']]); assert.deepEqual(f.issues, []); assert.deepEqual(feeders(l, l[2]).map(x => x.table), ['public.A_t']); assert.deepEqual(readers(l, l[1]).map(x => x.id), ['b']);
});
test('시각만으로 지킨 순서', () => {
  assert.match(what([P('a', [], ['t']), P('b', ['t'], [], 'day', '05:00')])[0], /^위험 채우기 전에/); assert.match(what([P('a', [], ['t']), P('b', ['t'], [], 'day', '06:00')])[0], /^위험/);
  const i = flowOf([P('a', [], ['t']), P('b', ['t'], [], 'day', '07:30')]).issues[0]; assert.match(i.what, /90분 뒤/); assert.deepEqual(i.fix, { id: 'b', schedule: { every: 'after', at: '07:30', start: '2026-12-01', wait: ['t'] } });
  assert.deepEqual(what([P('a', [], ['t']), { ...P('b', ['t'], []), ...i.fix, id: 'b', title: 'b' }]), []);
  assert.match(what([P('a', [], ['t'], 'week'), P('b', ['t'], [])])[0], /일주일에 한 번/); assert.match(what([P('a', [], ['t'], 'none'), P('b', ['t'], [])])[0], /저절로 돌지/);
});
test('물고 물림, 두 곳에서 채우기, 덜 기다림', () => {
  const loop = flowOf([P('a', ['y'], ['x']), P('b', ['x'], ['y'])]); assert.match(loop.issues[0].what, /서로 물고/); assert.equal(loop.levels.flat().length, 2);
  assert.match(what([P('a', [], ['t']), P('b', [], ['T'])])[0], /2개가 함께/); assert.match(what([P('a', [], ['t']), P('c', [], ['u']), P('b', ['t', 'u'], [], 'after', '06:00', ['t'])])[0], /u을\(를\) 기다리지/);
});
test('코드: 채우면 알리고, 기다리는 쪽은 그날들을 이어받는다', () => {
  const D = sample('2026-12-25'), dag = (s) => toCode('x', { ...D, schedule: s }).files[1].text;
  assert.match(dag(D.schedule), /outlets=\[Asset\("daily_sales"\)\]/); assert.match(dag({ ...D.schedule, every: 'after', wait: ['orders_clean', 'users_clean'] }), /schedule=\[Asset\("orders_clean"\), Asset\("users_clean"\)\][\s\S]*triggering_asset_events/);
});
