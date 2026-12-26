import test from 'node:test';
import assert from 'node:assert/strict';
import { INCIDENTS, START, eventsOf, partitionOf, shareOut, simulate } from './stream.js';
import { MISSIONS, reviewStream, sizeUp, tellStream, tryMission } from './streamReview.js';
import { toStreamFiles } from './streamCode.js';
import { ownOf, ownTables } from './streamOwn.js';
import { SAMPLES, compareShapes } from './streamShape.js';

const SAFE = { sink: 'upsert', bad: 'dlq', from: 'outbox', guard: true };
test('나누기', () => { assert.deepEqual(shareOut(7, 3), [[0, 1, 2], [3, 4], [5, 6]]); assert.deepEqual(shareOut(2, 4), [[0], [1], [], []]); });
test('같은 설정이면 같은 결과', () => assert.deepEqual(simulate({ incident: 'kill' }), simulate({ incident: 'kill' })));
test('아무 일이 없으면 모두 맞다', () => { const r = simulate({}); assert.equal(r.sum, r.truth); assert.equal(r.lost + r.again + r.wrong + r.waiting, 0); });
test('안전한 설정은 어떤 사고에도 매출과 상태가 맞다', () => { for (const incident of Object.keys(INCIDENTS)) for (const partitions of [1, 3, 5]) for (const consumers of [1, 3, 6]) for (const sink of ['upsert', 'tx']) { const r = simulate({ ...SAFE, sink, incident, partitions, consumers, work: 20 }); assert.equal(r.sum, r.truth, JSON.stringify(r.cfg)); assert.equal(r.wrong + r.lost + r.waiting, 0); } });
test('사고마다 약한 설정에서 티가 난다', () => {
  assert.ok(simulate({ incident: 'kill', commit: 'auto' }).sum !== simulate({}).truth); assert.ok(simulate({ incident: 'kill', commit: 'before' }).lost > 0); assert.ok(simulate({ incident: 'poison' }).stuck); assert.ok(simulate({ incident: 'blip', idempotent: false }).counted > 0); assert.ok(simulate({ incident: 'leader', acks: '1' }).lost > 0); assert.ok(simulate({ key: 'none' }).wrong > 0); assert.ok(simulate({ incident: 'app' }).lostInApp > 0); assert.ok(simulate({ incident: 'app', from: 'outbox' }).sentTwice > 0); assert.ok(simulate({ incident: 'grow', work: 200 }).wrong > 0);
});
test('키가 있으면 순서가 지켜진다', () => { const n = 4, l = eventsOf(START); const at = new Map(); for (const e of l) { const p = partitionOf(`order-${e.order}`, n); assert.equal(at.get(e.order) ?? p, p); at.set(e.order, p); } });
test('문제: 처음에는 틀리고, 풀 수 있다', () => {
  const FIX = { twice: { sink: 'upsert' }, lost: { commit: 'after' }, order: { key: 'order' }, slow: { partitions: 6, consumers: 6 }, hot: { key: 'order' }, poison: { bad: 'dlq' }, broker: { acks: 'all' }, late: { time: 'event', wait: 60 }, dual: { from: 'outbox' }, grow: { guard: true }, burst: { partitions: 8, consumers: 8 }, all: { from: 'outbox', key: 'order', commit: 'after', sink: 'upsert', bad: 'dlq', acks: 'all', idempotent: true, time: 'event', named: true, partitions: 5, consumers: 5 } };
  for (const m of MISSIONS) { assert.equal(tryMission(m, {}).ok, false, `${m.id} 처음`); assert.equal(tryMission(m, FIX[m.id]).ok, true, `${m.id} 풀이 ${JSON.stringify(tellStream(tryMission(m, FIX[m.id]).r))}`); }
  assert.equal(tryMission(MISSIONS[0], { incident: '', commit: 'auto' }).ok, false); assert.equal(tryMission(MISSIONS.find(m => m.id === 'order'), { guard: true }).ok, true); assert.equal(tryMission(MISSIONS.find(m => m.id === 'poison'), { bad: 'skip' }).ok, false);
});
test('짚어 주는 대로 고치면 짚을 것이 없어진다', () => {
  let seed = 5; const R = (l) => l[(seed = (seed * 16807) % 2147483647) % l.length];
  for (let k = 0; k < 400; k++) { let c = { ...START, key: R(['none', 'order', 'shop']), commit: R(['before', 'after', 'auto']), sink: R(['append', 'upsert', 'tx']), bad: R(['stop', 'skip', 'dlq']), acks: R(['1', 'all']), idempotent: R([true, false]), guard: R([true, false]), partitions: R([1, 3, 6]), consumers: R([1, 3, 8]), work: R([20, 60, 200]), late: R([true, false]), skew: R([true, false]), time: R(['event', 'process']) }; const was = JSON.stringify(c); let n = 0, f; while ((f = reviewStream(c).find(x => x.fix)) && n++ < 20) c = { ...c, ...f.fix }; assert.deepEqual(reviewStream(c).filter(x => x.level === '위험'), [], was); assert.ok(n < 20, was); const r = simulate({ ...c, incident: R(Object.keys(INCIDENTS)) }); assert.equal(r.sum, r.truth, was); assert.equal(r.lost, 0, was); if (r.cfg.incident !== 'grow') assert.equal(r.wrong, 0, was); }
});
test('크기 셈', () => { const l = sizeUp({ perDay: 8_640_000, peak: 5, bytes: 500, days: 7, copies: 3, work: 20, down: 30 }); assert.match(l[0].value, /초당 100건, 몰릴 때 500건/); assert.equal(l[1].value, '15개'); assert.equal(l[2].value, '90.7GB'); assert.match(l[3].value, /180,000건 밀리고 4.6분/); });
test('코드: 고른 대로, 비밀값 없이', () => {
  for (const sink of ['append', 'upsert', 'tx']) for (const commit of ['before', 'after', 'auto']) for (const bad of ['stop', 'skip', 'dlq']) { const f = Object.fromEntries(toStreamFiles({ sink, commit, bad }).map(x => [x.name, x.text])); assert.ok(!Object.values(f).join('').includes('undefined')); assert.equal(f['consumer.py'].includes('orders.dlq'), bad === 'dlq'); assert.equal(f['tables.sql'].includes('read_upto'), sink === 'tx'); assert.equal((f['consumer.py'].match(/consumer\.commit/g) || []).length, sink === 'tx' || commit === 'auto' ? 0 : 1); }
});
test('하나가 죽으면 모두 멈추고, 이름표가 있으면 금방 이어진다', () => { const a = simulate({ ...SAFE, incident: 'kill' }), b = simulate({ ...SAFE, incident: 'kill', named: true }); assert.ok(a.seconds.some(s => s.wait) && !b.seconds.some(s => s.wait)); assert.ok(b.peak < a.peak && b.slowest < a.slowest); });
test('README: 되감기가 표 비우기보다 먼저다', () => { for (const named of [true, false]) { const t = toStreamFiles({ named, sink: 'upsert' }).find(f => f.name === 'README.md').text; assert.ok(t.indexOf('--reset-offsets') < t.indexOf('TRUNCATE')); assert.equal(t.includes('sleep 13'), named); } assert.ok(!toStreamFiles({ sink: 'tx' }).find(f => f.name === 'README.md').text.includes('--reset-offsets')); });
test('모양 바꾸기', () => {
  const go = (a, b) => compareShapes(JSON.stringify(a), JSON.stringify(b)), one = (a, b) => go(a, b).items.map(i => `${i.level} ${i.what}`);
  assert.deepEqual(go({ a: 1 }, { a: 2 }), { items: [], first: '', safe: true }); assert.equal(go({ a: 1 }, { a: 1, b: 2 }).first, '보내는 쪽'); assert.match(one({ a: 7 }, { b: 7 })[0], /위험 a → b/); assert.match(one({ a: 7 }, { b: 'x' }).join(), /위험 a: 칸을 없앴어요.*괜찮음 b/);
  assert.match(one({ a: 1 }, { a: '1' })[0], /위험 a: 정수에서 글자/); assert.match(one({ a: 1 }, { a: 1.5 })[0], /주의/); assert.match(one({ a: 1 }, { a: null })[0], /주의 a: 비어/); assert.match(one({ u: { id: 1, c: 2 } }, { u: { id: 1 } })[0], /위험 u\.c/); assert.equal(one({ u: { id: 1, c: 2 } }, {}).length, 1); assert.match(one({ l: [{ q: 1 }] }, { l: [{ q: 'a' }] })[0], /l\[\]\.q/);
  assert.match(one({ t: '2026-12-25T09:00:00+09:00' }, { t: '2026-12-25T09:00:00' })[0], /시간대 표시가 사라졌어요/); assert.match(one({ t: '2026-12-25' }, { t: '25/12/2026' })[0], /날짜의 모양/); assert.equal(compareShapes(SAMPLES.old, SAMPLES.now).safe, false); assert.throws(() => compareShapes('{', '{}'), /지금 메시지: JSON이 아니/); assert.throws(() => compareShapes('{}', '[1]'), /바꿀 메시지/);
});
test('내 ERD의 표: 종류를 옮기고, 정해진 값을 쓰고, 기본 키가 없으면 뺀다', () => {
  const ddl = `CREATE TABLE users (id BIGINT PRIMARY KEY, nm TEXT);\nCREATE TABLE "Pay" ("payId" SERIAL PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(id), method VARCHAR(10) NOT NULL CHECK (method IN ('card', 'cash')), meta JSONB, paid_at TIMESTAMP NOT NULL);\nCREATE TABLE no_pk (a INT, b INT);`;
  assert.deepEqual(ownTables(ddl).map(t => t.table), ['Pay', 'users']); const own = ownOf(ddl, 'Pay', 'user_id'); assert.equal(own.key.name, 'user_id'); assert.deepEqual(own.cols.map(c => c.pg), ['BIGINT', 'BIGINT', 'TEXT', 'JSONB', 'TIMESTAMPTZ']); assert.equal(ownOf(ddl, 'no_pk'), null);
  const f = Object.fromEntries(toStreamFiles({ sink: 'upsert', from: 'outbox', brokers: 3 }, own).map(x => [x.name, x.text])); assert.ok(f['producer.py'].includes('random.choice(["card","cash"])')); assert.ok(f['tables.sql'].includes('PRIMARY KEY ("payId")') && !f['tables.sql'].includes('REFERENCES')); assert.equal(f['compose.yml'].match(/\.:\/app:ro/g).length, 3); assert.ok(f['relay.py'] && f['compose.yml'].includes('kafka3:') && f['compose.yml'].includes('min.insync.replicas=2')); assert.ok(!Object.values(f).join('').includes('undefined'));
});
