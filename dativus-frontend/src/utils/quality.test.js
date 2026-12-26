import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { DDL } from './gymData.js';
import { openShop, tryMany } from './gymRun.js';
import { propose, tablesOf } from './quality.js';
import { INCIDENTS, incidentsFor, labSetup, labSteps, lastDays, tellWhere, whereSql } from './qualityLab.js';
import { withDay } from './quality.js';

const db = new PGlite(); await openShop(db);
const DAY = '2026-12-25', setup = labSetup(DDL, 'orders'), checks = propose(DDL, 'orders'), run = async (steps) => { const r = await tryMany(db, steps); assert.equal(r.error, undefined, `${r.error?.raw}\n${r.sql}`); return r.results; };
const fails = async (incident) => (await run(labSteps(setup, incident, checks, [DAY], DAY))).map((r, i) => [checks[i].id, r.rows[0]]).filter(([, r]) => r[1] !== true).map(([id]) => id);
test('날짜가 있는 표만, 기록이 쌓이는 표부터', () => { assert.deepEqual(tablesOf(DDL).map(t => t.table).slice(0, 2).sort(), ['orders', 'reviews']); assert.ok(checks.length >= 7); assert.ok(checks.every(c => c.why && c.sql.includes(':'))); });
test('멀쩡한 2주에는 울리지 않는다', async () => { const days = lastDays(DAY, 14), r = await run(labSteps(setup, null, checks, days, DAY)); assert.deepEqual(r.map((x, i) => [days[Math.floor(i / checks.length)], checks[i % checks.length].id, ...x.rows[0]]).filter(x => x[3] !== true), []); });
const WANT = { missing: 'fresh', half: 'volume', twice: 'unique:id', newvalue: 'values:status', segment: 'share:status', shift: 'future', gap: 'gap' };
for (const i of incidentsFor(DDL, 'orders')) test(`사고: ${i.title}`, async () => { const f = await fails(i); assert.ok(f.includes(WANT[i.id]), `${i.id}: ${f}`); });
test('원인 찾기는 끊긴 쪽을 맨 위에', async () => {
  const seg = incidentsFor(DDL, 'orders').find(i => i.id === 'segment'), q = withDay(whereSql(DDL, 'orders'), DAY), [r, calm, half] = [await run([...labSteps(setup, seg, [], [], DAY), { ask: q }]), await run([...labSteps(setup, null, [], [], DAY), { ask: q }]), await run([...labSteps(setup, incidentsFor(DDL, 'orders').find(i => i.id === 'half'), [], [], DAY), { ask: q }])].map(x => x[0].rows);
  assert.deepEqual(r[0].slice(0, 2), ['status', 'paid']); assert.match(tellWhere(r), /paid/); assert.match(tellWhere(calm), /다른 곳이 없어요|몰려 있지 않고/); assert.equal(half[0][0], '시간대');
});
test('사고마다 까닭과 첫 할 일', () => { assert.equal(new Set(INCIDENTS.map(i => i.id)).size, 10); assert.ok(INCIDENTS.every(i => i.cause.length > 15 && i.first.length > 15)); });
