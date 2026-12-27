import test from 'node:test';
import assert from 'node:assert/strict';
import { layOut, lookClick, lz4Size, makeRows, readFor } from './clickSim.js';
import { toClickFiles, toSparkFiles } from './bigCode.js';
import { MISSIONS, reviewClick, reviewSpark, sizeBig } from './bigReview.js';
import { ICEBERG, lookLake, reviewLake } from './lakeSim.js';
import { reviewMerge, runMerge } from './mergeSim.js';
import { JOB, coalesce, countsOf, cutInto, hashInt, hashLong, packFiles, partial, runJob, spread } from './sparkSim.js';

const seen = new Map(), click = (c) => { const k = JSON.stringify(c); if (!seen.has(k)) seen.set(k, lookClick(c)); return seen.get(k); }, read = (r) => r.asks.map(a => a.grains);
test('ClickHouse 25.8에서 잰 것과 같다', () => {      // 진짜 서버의 EXPLAIN indexes=1에서 얻은 값
  assert.deepEqual(read(click({ order: ['user_id', 'ts'] })), [1, 123, 123, 123, 123]); assert.deepEqual(read(click({ order: ['day', 'user_id'] })), [8, 3, 42, 123, 123]); assert.deepEqual(read(click({ order: ['event', 'country', 'day', 'user_id'] })).slice(0, 3), [27, 19, 2]);
  assert.deepEqual(read(click({ order: ['ts'], by: 'month' })), [10, 2, 42, 124, 124]); assert.deepEqual(read(click({ order: ['day', 'user_id', 'ts'] })).slice(1, 2), [123]);
  const t = click({ order: ['user_id', 'ts'] }).total; assert.ok(Math.abs(t / 14.8e6 - 1) < 0.03, String(t));
});
test('읽지 않은 묶음에는 맞는 줄이 없다', () => {
  const rows = makeRows(60000); for (const order of [['user_id'], ['event', 'day'], ['country', 'user_id', 'ts'], ['page', 'event'], ['hour', 'user_id']]) for (const by of ['', 'month', 'user']) for (const where of [{ user_id: [7, 7] }, { country: [5, 5], event: [1, 1] }, { page: [3, 3], ts: [rows.ts[100], rows.ts[30000]] }]) {
    const lay = layOut(rows, order, by), r = readFor(lay, where, ['ts']); lay.parts.forEach((p, k) => p.rows.forEach((i, j) => { if (Object.entries(where).every(([c, [a, b]]) => rows[c][i] >= a && rows[c][i] <= b)) assert.ok(r.hit[k][Math.floor(j / 8192)], `${order} ${by}`); })); }
});
test('LZ4: 같은 값은 거의 사라지고 마구잡이는 그대로', () => { assert.ok(lz4Size(new Uint8Array(65536)) < 400); let s = 1; const b = new Uint8Array(65536).map(() => (s = (s * 48271) % 2147483647) & 255); assert.ok(lz4Size(b) > 65000); });
test('Spark 4에서 잰 것과 같다', () => {
  assert.deepEqual([1, 777].map(x => hashLong(x)), [-1712319331, 212433701]); assert.equal(hashInt(1), -559580957); const c = countsOf(0.3, 1e6, 20000); assert.equal(Math.max(...spread(c, 200)), 313225); assert.equal(Math.max(...spread(c, 37)), 329479);
  for (const [n, b, m, o, w] of [[40, 1500000, 1310720, 40960, 48], [400, 30000, 1310720, 40960, 22], [3, 9000000, 4000000, 400000, 7], [25, 700000, 4000000, 400000, 7]]) assert.equal(packFiles(Array(n).fill(b), 4, m, o).tasks, w);
  assert.equal(cutInto(313225 * 80, 20, 600 * 1024), 20); assert.equal(coalesce([10, 0, 10, 50, 0], 1, 25, 1).length, 2);
});
test('일의 앞뒤가 맞는다', () => { for (const c of [{}, { hot: 0.3 }, { hot: 0.3, salt: 16 }, { join: 'broadcast' }, { write: 'day' }, { files: 50000 }]) { const r = runJob(c); for (const s of r.stages) { assert.ok(s.end >= s.most - 1e-9 && s.end * r.job.cores >= s.tasks.reduce((a, b) => a + b, 0) - 1e-6); assert.ok(s.tasks.every(t => t > 0)); } const j = r.stages.find(s => s.id === 'join'); if (j) assert.ok(Math.abs(j.mb.reduce((a, b) => a + b, 0) - 12e9 / 1048576) < 1); } });
test('문제: 처음에는 틀리고, 풀 수 있다', () => {
  const FIX = { support: { order: ['user_id', 'ts'] }, both: { order: ['day', 'user_id'] }, trap: { order: ['day', 'user_id'] }, sales: { sum: true }, needle: { skip: 'event_id' }, disk: { order: ['user_id', 'ts'] }, skew: { aqe: true }, files: { write: 'day' }, spill: { shuffle: 200 }, oom: { join: 'auto' }, fast: { join: 'broadcast', write: 'day' }, tiny: { files: 100 }, group: { what: 'sum' }, merge: { version: true }, lake: { sort: 'user_id', by: 'month', group: 10000 } };
  for (const m of MISSIONS) { const run = (c) => ({ click, lake: lookLake, spark: runJob, merge: x => runMerge(x, m.acts) })[m.kind]({ ...m.start, ...c }); assert.equal(!!m.goal(run({})), false, `${m.id} 처음`); const r = run(FIX[m.id]); assert.equal(!!m.goal(r), true, `${m.id} 풀이 ${m.kind}`); assert.ok(Object.keys(FIX[m.id]).every(k => !m.lock.includes(k)), m.id); }
});
test('짚어 주는 대로 고치면 위험이 없어지고, 더 느려지지 않는다', () => {
  let s = 3; const R = (l) => l[(s = (s * 16807) % 2147483647) % l.length];
  for (let k = 0; k < 100; k++) { let c = { ...JOB, files: R([100, 1000, 50000]), shuffle: R([20, 200, 5000]), aqe: R([true, false]), join: R(['auto', 'shuffle', 'broadcast']), small: R([5, 60, 500, 2000]), hot: R([0, 0.1, 0.3]), salt: R([1, 16]), what: R(['join', 'join', 'sum', 'list']), write: R(['asis', 'day']), mem: R([2, 4, 8]) }; const was = JSON.stringify(c), before = runJob(c); let n = 0, f; while ((f = reviewSpark(c).find(x => x.fix)) && n++ < 12) c = { ...c, ...f.fix }; assert.ok(n < 12, was); assert.deepEqual(reviewSpark(c).filter(x => x.level === '위험').map(x => x.what), [], was); const after = runJob(c); assert.ok(before.failed || after.time <= before.time * 1.5, `${was} ${before.time} → ${after.time}`); }
  const K = ['event_id', 'ts', 'day', 'hour', 'user_id', 'event', 'country', 'page']; for (let k = 0; k < 200; k++) { let c = { order: [...new Set([R(K), R(K), R(K)])], by: R(['', 'month', 'day', 'user']), skip: R(['', 'event_id', 'page']), sum: false }, n = 0, f; const was = JSON.stringify(c); while ((f = reviewClick(c).find(x => x.fix)) && n++ < 12) c = { ...c, ...f.fix }; assert.deepEqual(reviewClick(c), [], was); }
});
test('셈', () => { const l = sizeBig({ perDay: 1e8, bytes: 100, days: 365, squeeze: 10, scan: 12, batch: 1000, speed: 2 }); assert.match(l[0].value, /36,500,000,000줄, 디스크 365GB/); assert.match(l[2].value, /69번 — 너무 잦아요/); assert.equal(l.length, 4); assert.equal(sizeBig({ perDay: 1e5, bytes: 100, days: 30, squeeze: 5, scan: 10, batch: 1000, speed: 1 }).length, 5); });
test('넣고 합치기: ClickHouse 25.8에서 240가지 순서로 확인한 규칙', () => {
  const go = (c, a) => { const r = runMerge(c, a); return [r.plain.n, r.final.n, r.final.sum === r.truth.sum, r.parts.length]; };
  assert.deepEqual(go({}, ['load', 'again']), [6, 3, true, 2]); assert.deepEqual(go({}, ['load', 'again', 'merge']), [3, 3, true, 1]); assert.deepEqual(go({ engine: 'plain' }, ['load', 'again', 'merge']), [6, 6, false, 1]); assert.equal(go({ version: false }, ['load', 'cancel', 'late'])[2], false); assert.equal(go({}, ['load', 'cancel', 'late', 'merge'])[2], true); assert.equal(go({ key: 'both' }, ['load', 'cancel', 'merge'])[1], 4); assert.deepEqual(go({ by: 'status' }, ['load', 'cancel', 'merge']), [4, 3, true, 2]);
  for (const engine of ['plain', 'replacing', 'summing']) for (const version of [true, false]) for (const key of ['id', 'both']) for (const by of ['', 'made', 'status']) { let c = { engine, version, key, by }, f, n = 0; while ((f = reviewMerge(c).find(x => x.fix)) && n++ < 8) c = { ...c, ...f.fix }; assert.deepEqual(reviewMerge(c), []); const r = runMerge(c, ['load', 'cancel', 'load', 'again', 'late', 'merge', 'again']); assert.equal(r.final.sum, r.truth.sum); assert.equal(r.final.n, r.truth.n); }
});
test('파일로 쌓기: 맞는 줄이 든 묶음은 꼭 읽는다, 짚는 말이 맴돌지 않는다', () => {
  const r = lookLake({ sort: 'user_id', by: 'month', group: 10000 }); assert.deepEqual(r.asks.slice(0, 2).map(a => [a.open, a.read]), [[1, 1], [1, 28]]); assert.ok(r.asks.every(a => a.read >= 1)); assert.ok(ICEBERG.includes('MERGE INTO'));
  for (const sort of ['', 'ts', 'user_id', 'country']) for (const by of ['', 'month', 'day', 'user']) for (const group of [1000, 10000, 100000, 1000000]) { let c = { sort, by, group }, f, n = 0; while ((f = reviewLake(c).find(x => x.fix)) && n++ < 8) c = { ...c, ...f.fix }; assert.ok(n < 8, JSON.stringify({ sort, by, group })); }
});
test('묶기: 더하기는 몰리지 않고, 목록은 몰린다 (Spark에서 잰 보낸 줄 수)', () => { let n = 0; for (const c of countsOf(0.3, 1e6, 20000)) if (c) n += partial(c, 20); assert.ok(Math.abs(n / 300152 - 1) < 0.02, String(n)); const [a, b] = ['sum', 'list'].map(what => runJob({ what, hot: 0.3 })); assert.ok(a.stages[1].most < a.stages[1].mid * 2 && b.stages[1].most > b.stages[1].mid * 50); });
test('코드: 고른 일대로 나온다', () => { for (const what of ['join', 'sum', 'list']) for (const salt of [1, 16]) for (const join of ['auto', 'broadcast']) for (const write of ['asis', 'day']) { const t = toSparkFiles({ what, salt, join, write }).filter(f => f.name !== 'run.sh').map(f => f.text).join(''); assert.ok(!/undefined|\$\{/.test(t)); assert.equal(t.includes('joined ='), what === 'join'); assert.equal(t.includes('collect_list'), what === 'list'); } assert.ok(toClickFiles({ order: [] })[0].text.includes('tuple()')); });
