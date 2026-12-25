import test from 'node:test';
import assert from 'node:assert/strict';
import * as P from './pipe.js';
import * as R from './pipeRun.js';
import { review } from './pipeReview.js';

const D = P.sample('2026-12-25'), day = R.parse('date', '2026-12-24');
const look = (doc) => review(doc, P.shape(doc), R.rehearse(doc, R.readSample(doc, R.samplesOf(doc)).sources, day)), rules = (doc) => look(doc).map(f => f.key), of = (doc, rule) => look(doc).find(f => f.key.includes(`:${rule}`));
const cols = (o) => Object.entries(o).map(([name, kind]) => ({ name, kind }));
function joined(how = 'left', rightKey = 'id') {
  let d = P.setConf(D, 'n1', { columns: [...D.nodes[0].conf.columns, { name: 'user_id', kind: 'int' }] });
  const u = P.addNode(d, 'table', { x: 0, y: 300 }); d = P.setConf(u.doc, u.id, { table: 'users', columns: cols({ id: 'int', team: 'int', name: 'text' }) });
  const j = P.addNode(d, 'join', { x: 0, y: 0 }); d = P.link(P.link(j.doc, 'n2', j.id, 'left').doc, u.id, j.id, 'right').doc; d = P.link(d, j.id, 'n3', 'in').doc;
  return { d: P.setConf(d, j.id, { how, leftKey: 'user_id', rightKey }), j: j.id, u: u.id };
}

test('예시 파이프라인에는 위험이 없다', () => { assert.deepEqual(look(D).filter(f => f.level === '위험'), []); });
test('저장 방법의 위험을 숫자로 말하고, 고치면 사라진다', () => {
  const bad = P.setConf(D, 'n4', { mode: 'append' }), f = of(bad, 'append');
  assert.match(f.when, /2줄이 3줄/);
  assert.equal(of(f.fix(bad), 'append'), undefined);
  assert.equal(f.fix(bad).nodes[3].conf.day, 'order_date');
  const wipe = P.setConf(D, 'n4', { mode: 'all' });
  assert.equal(of(of(wipe, 'wipe').fix(wipe), 'wipe'), undefined);
});
test('합치면서 불어나는 매출', () => {
  const { d, j } = joined('left', 'team'), f = of(d, 'fanout');
  assert.ok(f);
  const raw = { ...R.samplesOf(d), 'table:users': [{ id: '1', team: '1', name: 'a' }, { id: '2', team: '1', name: 'b' }] };
  const seen = review(d, P.shape(d), R.rehearse(d, R.readSample(d, raw).sources, day)).find(x => x.key === `${j}:fanout`);
  assert.equal(seen.level, '위험');
  assert.match(seen.when, /늘었어요/);
  const done = f.fix(d);
  assert.equal(of(done, 'fanout'), undefined);
  assert.ok(Object.values(P.shape(done).at).every(x => x.ready));
  assert.equal(of(joined().d, 'fanout'), undefined);                          // id로 이으면 말하지 않는다
});
test('사라지는 줄, 달별 묶기, 전부 읽기, 개인정보', () => {
  assert.match(of(joined('inner').d, 'inner').when, /사라졌어요/);
  const month = P.setConf(D, 'n3', { keys: [{ col: 'ordered_at', by: 'month', as: 'order_date' }] });
  assert.equal(of(month, 'month').level, '위험');
  assert.equal(of(of(month, 'month').fix(month), 'month'), undefined);
  assert.ok(of(P.setConf(D, 'n1', { day: '' }), 'whole'));
  let raw = P.dropNode(P.setConf(D, 'n1', { columns: cols({ id: 'int', status: 'text', email: 'text', ordered_at: 'time' }) }), 'n3'); raw = P.setConf(raw, 'n4', { day: 'ordered_at' });
  const fixed = of(raw, 'private').fix(raw);
  assert.equal(of(fixed, 'private'), undefined);
  assert.deepEqual(P.shape(fixed).at.n4.errors, []);
});
test('아무것도 안 남는 조건, 엉뚱한 중복 기준', () => {
  const never = P.setConf(D, 'n2', { rules: [{ col: 'status', op: '=', value: 'paid' }, { col: 'status', op: '=', value: 'ready' }] }), f = of(never, 'never');
  assert.equal(f.level, '위험');
  assert.deepEqual(P.shape(f.fix(never)).at.n2.errors, []);
  assert.equal(of(f.fix(never), 'never'), undefined);
  const a = P.addNode(D, 'dedupe', { x: 0, y: 0 }, 'n1'), coarse = P.setConf(a.doc, a.id, { keys: ['status'] });
  assert.match(of(coarse, 'coarse').when, /줄로 줄었어요/);
  assert.equal(of(of(coarse, 'coarse').fix(coarse), 'coarse'), undefined);
});
test('빈 키', () => {
  const d = P.setConf(P.dropNode(P.dropNode(D, 'n3'), 'n2'), 'n4', { mode: 'upsert', keys: ['total'] }), f = of(d, 'blank-total');
  assert.match(f.when, /1개/);
  assert.equal(of(f.fix(d), 'blank-total'), undefined);
});
test('고치기를 모두 눌러도 늘 돌아가는 그림이고, 끝난다', () => {
  for (const start of [D, P.setConf(D, 'n4', { mode: 'append' }), joined('inner', 'team').d, P.setConf(D, 'n1', { day: '' })]) {
    let d = start, left = 25;
    for (let f; left-- && (f = look(d).find(x => x.fix)); ) { d = f.fix(d); assert.deepEqual(Object.values(P.shape(d).at).flatMap(x => x.errors), [], f.key); }
    assert.ok(left > 0);
    assert.deepEqual(rules(d).filter(k => /append|wipe|fanout|month/.test(k)), []);
    assert.equal(R.rehearse(d, R.readSample(d, R.samplesOf(d)).sources, day).failed, null);
  }
});
